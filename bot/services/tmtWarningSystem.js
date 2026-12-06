const { EmbedBuilder } = require("discord.js");
const User = require("../../models/User");
const { saveStoreNow } = require("../../models/Store");

const { mapChannelId } = require("../config/tmtIdMap");
const RAW_TMT_WARN_LOG_CHANNEL_ID = "1514583180173381682";

// Yalnızca bu kurallar uyarı sayar. 1.0 (telefon), 1.2 (siyaset) ve 1.4 (etiket) sadece mesajı engeller.
const COUNTED_RULES = ["1.1", "1.3"];
// Son ihlalin üzerinden bu kadar zaman geçtiyse sayaç sıfırlanır.
const WARNING_RESET_MS = 7 * 24 * 60 * 60 * 1000;
// Kademeli ceza: ilk 3 ihlal sadece uyarı. Otomatik ban YOK; ağır durumlar moderatörlere kalır.
const PENALTIES = {
  4: { ms: 5 * 60 * 1000, label: "5 dakika" },
  5: { ms: 30 * 60 * 1000, label: "30 dakika" },
  6: { ms: 3 * 60 * 60 * 1000, label: "3 saat" }
};
const penaltyFor = (count) => PENALTIES[Math.min(count, 6)] || null;

async function handleTMTAutoModViolation(execution, client) {
  try {
    const { ruleId, userId, content, matchedKeyword } = execution;
    const guild = execution.guild;

    const rule = await guild.autoModerationRules.fetch(ruleId).catch(() => null);
    if (!rule) return;
    if (!COUNTED_RULES.some(id => rule.name.includes(` ${id} `))) return;

    const member = await guild.members.fetch(userId).catch(() => null);
    if (!member || member.user.bot) return;

    let dbUser = await User.findOne({ discordId: userId });
    if (!dbUser) {
      dbUser = new User({ discordId: userId, discordUsername: member.user.username });
    }

    const now = Date.now();
    const last = dbUser.tmtLastWarningAt ? new Date(dbUser.tmtLastWarningAt).getTime() : 0;
    if (!last || now - last > WARNING_RESET_MS) dbUser.tmtWarnings = 0;
    dbUser.tmtWarnings = (dbUser.tmtWarnings || 0) + 1;
    dbUser.tmtLastWarningAt = new Date(now);
    await dbUser.save();
    saveStoreNow();

    const warnCount = dbUser.tmtWarnings;
    const penalty = penaltyFor(warnCount);
    const ruleLabel = rule.name.replace(/^\[TMT\]\s*/, "");

    // Kısa, sakin bir DM — yalnızca ceza uygulandığında veya 3. uyarıda (her küfürde DM spamı yok)
    if (penalty || warnCount === 3) {
      const lines = [
        `**TMT · Otomod bildirimi**`,
        `Mesajın **${ruleLabel}** kuralı nedeniyle gönderilmedi.`,
        penalty
          ? `Son 7 günde ${warnCount}. ihlal olduğu için **${penalty.label}** susturuldun.`
          : `Son 7 günde 3. ihlal. Bir sonrakinde kısa süreli susturma uygulanacak.`,
        `-# Yanlışlıkla olduysa moderatörlere yazabilirsin. Sayaç 7 gün ihlalsiz geçince sıfırlanır.`
      ];
      await member.user.send(lines.join("\n")).catch(() => {});
    }

    if (penalty && member.moderatable) {
      await member.timeout(penalty.ms, `TMT Otomod: ${warnCount}. ihlal (${ruleLabel})`).catch(err => {
        console.error(`[TMT Warning] Timeout error:`, err.message);
      });
    }

    const warnChannel = await guild.channels.fetch(mapChannelId(RAW_TMT_WARN_LOG_CHANNEL_ID)).catch(() => null);
    if (warnChannel && warnChannel.isSendable()) {
      const logEmbed = new EmbedBuilder()
        .setAuthor({ name: `${member.user.username} · ${member.id}`, iconURL: member.user.displayAvatarURL({ size: 64 }) })
        .setColor(penalty ? 0xe67e22 : 0xf1c40f)
        .setDescription(`${member} · **${ruleLabel}** · ${warnCount}. ihlal (7 gün)`)
        .addFields(
          { name: "Yakalanan", value: matchedKeyword ? `\`${matchedKeyword}\`` : "—", inline: true },
          { name: "İşlem", value: penalty ? `${penalty.label} susturma` : "Sadece engellendi", inline: true },
          { name: "Mesaj", value: `\`\`\`${String(content || "—").slice(0, 900)}\`\`\``, inline: false }
        )
        .setFooter({ text: "TMT Otomod" })
        .setTimestamp();

      await warnChannel.send({ embeds: [logEmbed] }).catch(() => {});
    }

  } catch (error) {
    console.error("[TMT Warning System Error]", error);
  }
}

/**
 * Discord AutoMod'un yanlış pozitifini geri alır: uyarı yazmaz,
 * kullanıcıya bildirir ve engellenen mesajı kanala geri koyar.
 * Discord engelle ve sustur için ayrı olay gönderir; susturma her ikisinde de kaldırılır
 * (hangisinin önce geldiği belli değil), bildirim yalnızca engelleme olayında gönderilir.
 */
async function undoTMTFalsePositive(execution, verdict) {
  const { AutoModerationActionType } = require("discord.js");
  const { guild, userId, channelId, content } = execution;

  try {
    // Otomod artık kendiliğinden susturmadığı için burada susturma kaldırılmaz
    // (aksi hâlde bir moderatörün verdiği susturmayı yanlışlıkla kaldırabilirdi).
    if (execution.action?.type !== AutoModerationActionType.BlockMessage) return;
    console.log(`[TMT AutoMod] Yanlış pozitif geri alındı: ${userId} — "${String(content).slice(0, 100)}"`);

    const quoted = String(content).slice(0, 1700).split("\n").map(line => `> ${line}`).join("\n");
    const channel = channelId ? await guild.channels.fetch(channelId).catch(() => null) : null;
    if (channel?.isSendable?.()) {
      await channel.send({
        content: `<@${userId}> mesajın otomod tarafından yanlışlıkla engellendi, uyarı sayılmadı. Mesajın:\n${quoted}`,
        allowedMentions: { users: [userId] }
      }).catch(() => {});
    }

    const warnChannel = await guild.channels.fetch(mapChannelId(RAW_TMT_WARN_LOG_CHANNEL_ID)).catch(() => null);
    if (warnChannel?.isSendable?.()) {
      await warnChannel.send({
        embeds: [new EmbedBuilder()
          .setTitle("✅ TMT AutoMod Yanlış Pozitif — Otomatik Geri Alındı")
          .setColor(0x2ecc71)
          .addFields(
            { name: "Kullanıcı", value: `<@${userId}>\n\`${userId}\``, inline: true },
            { name: "Kural", value: verdict.ruleName, inline: true },
            { name: "Discord'un Yakaladığı", value: execution.matchedKeyword || execution.matchedContent || "?", inline: true },
            { name: "Mesaj İçeriği", value: `\`\`\`${String(content).slice(0, 1000)}\`\`\``, inline: false }
          )
          .setFooter({ text: "Yasaklı kelime mesajda tek başına geçmiyordu; uyarı sayılmadı." })
          .setTimestamp()]
      }).catch(() => {});
    }
  } catch (error) {
    console.error("[TMT AutoMod] Yanlış pozitif geri alma hatası:", error);
  }
}

module.exports = { handleTMTAutoModViolation, undoTMTFalsePositive };
