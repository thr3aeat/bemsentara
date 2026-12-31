const { EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, AuditLogEvent, PermissionFlagsBits } = require("discord.js");
const { SERVER_INVITE_LINKS, ADMIN_IDS, TMT_GUILD_ID } = require("../../config");

// ─── İzlenen sunucular ────────────────────────────────────────────────────────
const MONITORED_GUILDS = {
  [TMT_GUILD_ID]: "TMT | Turkish Armed Forces",
  "1514569307886063666": "TMT | Turkish Armed Forces (Eski)",
  "1367646464804655104": "EkoYıldız",
  "1414639355456389344": "BEM Sentara"
};

async function isMonitoredGuild(guildId) {
  if (MONITORED_GUILDS[guildId]) return true;
  try {
    const ServerSetup = require("../../models/ServerSetup");
    const doc = await ServerSetup.findOne({ guildId, status: "active" });
    return !!doc;
  } catch (_) {
    return false;
  }
}

// ─── Gece saatleri kontrol ────────────────────────────────────────────────────
function isNightHours() {
  const now = new Date();
  const hour = now.getHours();
  return hour >= 0 && hour < 8; // 00:00 - 08:00
}

// ─── Gece modu otomatik ban tracker ───────────────────────────────────────────
// `${guildId}_${userId}` → { timestamp, type, details }
const nightModePendingBans = new Map();

const aiPendingBans = new Map();

function cancelPendingAIBan(guildId, userId) {
  const key = `ai_${guildId}_${userId}`;
  if (aiPendingBans.has(key)) {
    const pending = aiPendingBans.get(key);
    if (pending.timeoutId) {
      clearTimeout(pending.timeoutId);
    }
    aiPendingBans.delete(key);
    console.log(`[AI-Autonom] ❌ ${key} için bekleyen otomatik AI banı iptal edildi.`);
    return true;
  }
  return false;
}

const daytimePendingActions = new Map();

function cancelPendingDaytimeAction(guildId, userId) {
  const key = `${guildId}_${userId}`;
  if (daytimePendingActions.has(key)) {
    const pending = daytimePendingActions.get(key);
    if (pending.timeoutId) {
      clearTimeout(pending.timeoutId);
    }
    daytimePendingActions.delete(key);
    console.log(`[DaytimeBackup] ❌ ${key} için bekleyen 5 dakikalık otonom yedek işlem iptal edildi.`);
    return true;
  }
  return false;
}

function cancelPendingNightBan(guildId, userId) {
  const key = `${guildId}_${userId}`;
  cancelPendingAIBan(guildId, userId);
  cancelPendingDaytimeAction(guildId, userId);
  if (nightModePendingBans.has(key)) {
    const pending = nightModePendingBans.get(key);
    if (pending.timeoutId) {
      clearTimeout(pending.timeoutId);
    }
    nightModePendingBans.delete(key);
    console.log(`[NightMode] ❌ ${key} için bekleyen otomatik ban iptal edildi.`);
    return true;
  }
  return false;
}

// ─── BAN LOG KANALI ───────────────────────────────────────────────────────────
const BAN_LOG_CHANNEL_ID = "1504201531551907941";

// ─── Tespit eşikleri ──────────────────────────────────────────────────────────
const MIN_2  = 2 * 60_000;
const MIN_5  = 5 * 60_000;
const MIN_10 = 10 * 60_000;
const MIN_15 = 15 * 60_000;
const DAY_1  = 24 * 60 * 60_000;
// Tek mesajda bu sayıdan fazla kullanıcı etiketlenirse ihlal sayılır
const MENTION_LIMIT = 10;
// Bu kadar (veya sunucunun %10'u kadar) üyesi olan rol "kalabalık rol" sayılır; pingi @everyone gibi işlenir
const BIG_ROLE_MIN_MEMBERS = 25;
const BIG_ROLE_GUILD_RATIO = 0.10;
const MASS_PING_TIMEOUT_MS = 24 * 60 * 60 * 1000;
// Eşikler bilinçli olarak yüksek: tek tük / küçük işlemler (birkaç ban, birkaç rol silme vb.)
// abuse sayılmaz. Sadece kısa sürede yapılan BÜYÜK / toplu işlemler abuse sayılır ve anında engellenir.
const THRESHOLDS = {
  BAN:             { count: 10, windowMs: MIN_2,  label: "🔨 Toplu Ban (10 / 2 Dakika)",                 color: 0xFF0000 },
  KICK:            { count: 10, windowMs: MIN_2,  label: "👢 Toplu Kick (10 / 2 Dakika)",                color: 0xFF4500 },
  CHANNEL_DELETE:  { count: 5,  windowMs: MIN_5,  label: "🗑️ Toplu Kanal Silme (5 / 5 Dakika)",          color: 0xFF6600 },
  ROLE_DELETE:     { count: 5,  windowMs: MIN_5,  label: "🗑️ Toplu Rol Silme (5 / 5 Dakika)",            color: 0xFF8800 },
  ROLE_CREATE:     { count: 25, windowMs: MIN_10, label: "➕ Toplu Rol Oluşturma (25 / 10 Dakika)",       color: 0x3498DB },
  CHANNEL_CREATE:  { count: 25, windowMs: MIN_10, label: "➕ Toplu Kanal Oluşturma (25 / 10 Dakika)",     color: 0x3498DB },
  WEBHOOK_CREATE:  { count: 6,  windowMs: MIN_5,  label: "🪝 Toplu Webhook Oluşturma (6 / 5 Dakika)",     color: 0xFFAA00 },
  EMOJI_DELETE:    { count: 10, windowMs: MIN_5,  label: "😶 Toplu Emoji Silme (10 / 5 Dakika)",          color: 0xFFAA00 },
  ROLE_PERMISSION: { count: 1,  windowMs: 0,      label: "🔑 Role Tehlikeli İzin Verme Koruması",        color: 0xFF0000 },
  ROLE_GIVE:       { count: 1,  windowMs: 0,      label: "🏷️ Tehlikeli Rol Verme Koruması",             color: 0xFF0000 },
  BOT_ADD:         { count: 1,  windowMs: 0,      label: "🤖 Tehlikeli Bot Ekleme Koruması",             color: 0xFF0000 },
  MASS_MENTION:    { count: 1,  windowMs: 0,      label: `📣 Toplu Etiket (${MENTION_LIMIT}+ kişi)`,     color: 0xFF2200 },
  EVERYONE_PING:   { count: 4,  windowMs: MIN_5,  label: "📣 Toplu Ping Spamı (@everyone/@here/kalabalık rol, 4 / 5 Dakika)", color: 0xFF2200 },
  REKLAM:          { count: 3,  windowMs: MIN_10, label: "📢 Reklam / Davet Spamı (3 / 10 Dakika)",      color: 0xFF5500 },
};

// Bir role/bota verilmesi koruma tetikleyen izinler
const DANGEROUS_PERMISSIONS = [
  PermissionFlagsBits.Administrator,
  PermissionFlagsBits.ManageGuild,
  PermissionFlagsBits.ManageRoles,
  PermissionFlagsBits.ManageChannels,
  PermissionFlagsBits.ManageWebhooks,
  PermissionFlagsBits.BanMembers,
  PermissionFlagsBits.KickMembers,
  // MentionEveryone bilinçli olarak yok: sıradan rollerde de bulunur, her rol vermede alarm üretiyordu
];
const hasDangerousPerm = (perms) => DANGEROUS_PERMISSIONS.some(p => perms.has(p));

// ─── Durum ───────────────────────────────────────────────────────────────────
// `${guildId}_${userId}_${type}` → [timestamp, ...]
const actionTracker = new Map();
// Aynı kişi/eylem için kısa sürede tekrar alert atmayı önle
const lastAlertSent = new Map();
const ALERT_COOLDOWN_MS = 25_000;

// ─── Moderatör DM Dismiss Sistemi ─────────────────────────────────────────────
// Moderatörlerin "BİLDİRİMİ KAPAT" butonuna tıklaması durumunda, o kişi için tekrar DM atılmaması
// `${guildId}_${executorId}` → true (dismissed)
const dismissedNotifications = new Map();

// ─── Sliding window tracker ───────────────────────────────────────────────────
/**
 * Bir eylemi kaydeder. Eşik aşılmışsa true döner.
 */
function trackAction(guildId, userId, type) {
  if (type === "MASS_MENTION") return true; // Her zaman hemen tetikle

  const cfg = THRESHOLDS[type];
  if (!cfg || cfg.enabled === false) return false;
  if (cfg.count <= 1) return true;

  const key  = `${guildId}_${userId}_${type}`;
  const now  = Date.now();

  if (!actionTracker.has(key)) actionTracker.set(key, []);
  const times    = actionTracker.get(key);
  times.push(now);

  // Pencere dışındakileri temizle
  const filtered = times.filter(t => now - t < cfg.windowMs);
  actionTracker.set(key, filtered);

  return filtered.length >= cfg.count;
}

/** Güvenilir değilse eylemi sayar; eşik aşıldıysa true döner. */
async function trackUntrusted(client, guild, executor, type) {
  if (!executor) return false;
  const member = await guild.members.fetch(executor.id).catch(() => null);
  if (isTrustedExecutor(client, guild, executor, member)) return false;
  return trackAction(guild.id, executor.id, type);
}

function recentCount(guildId, userId, type) {
  const cfg = THRESHOLDS[type];
  if (!cfg) return 0;
  const key    = `${guildId}_${userId}_${type}`;
  const times  = actionTracker.get(key) || [];
  const now    = Date.now();
  return times.filter(t => now - t < cfg.windowMs).length;
}

function canSendAlert(guildId, userId, type) {
  const key  = `${guildId}_${userId}_${type}`;
  const last = lastAlertSent.get(key) || 0;
  if (Date.now() - last < ALERT_COOLDOWN_MS) return false;
  lastAlertSent.set(key, Date.now());
  return true;
}

// ─── Audit log'dan işlemi yapan kişiyi bul ───────────────────────────────────
/**
 * Belirtilen eylem türü için son audit log girdisindeki executor'ı döndürür.
 * maxAgeSec: kaç saniye öncesine kadar geçerli kabul edilsin
 */
async function fetchExecutor(guild, auditLogEvent, targetId = null, maxAgeSec = 8) {
  try {
    const logs  = await guild.fetchAuditLogs({ type: auditLogEvent, limit: 5 });
    const now   = Date.now();

    for (const entry of logs.entries.values()) {
      const age = (now - entry.createdAt.getTime()) / 1000;
      if (age > maxAgeSec) continue;
      if (targetId && entry.target?.id !== targetId) continue;
      // İşlemi bir bot yaptıysa kimse suçlanmaz (eskiden bir sonraki insan girdisine yanlış yükleniyordu)
      if (entry.executor?.bot) return null;
      return entry.executor;
    }
  } catch (_) {}
  return null;
}

// ─── Alert mesajı gönder ──────────────────────────────────────────────────────
/**
 * @param {object} opts
 * @param {import('discord.js').Client} opts.client
 * @param {import('discord.js').Guild} opts.guild
 * @param {import('discord.js').User} opts.executor
 * @param {string} opts.type
 * @param {string[]} opts.detailLines
 */
// Sadece bu yıkıcı eylemler eşiği aşınca otomatik ceza (rol alma + timeout / ban) ve gece modu
// otomatik banı tetikler. Diğerleri (rol/kanal oluşturma, geri alınmış izin/rol/bot, reklam,
// etiket) yalnızca moderatörlere uyarı olarak gider.
const SEVERE_TYPES = new Set(["BAN", "KICK", "CHANNEL_DELETE", "ROLE_DELETE", "EMOJI_DELETE", "WEBHOOK_CREATE"]);

/**
 * Üst yetkililer abuse sistemlerinden tamamen muaf:
 * sunucu sahibi, botlar (bizim bot dahil), ADMIN_IDS (synx 1240705453584023753 dahil),
 * korumalı kullanıcılar (PROTECTED_USER_IDS — 1388157299222122558 dahil) ve Yönetici izni olanlar.
 */
function isTrustedExecutor(client, guild, executor, member) {
  if (!executor) return true;
  if (executor.bot) return true;
  if (executor.id === guild?.ownerId || executor.id === client?.user?.id) return true;
  if (ADMIN_IDS.includes(executor.id)) return true;
  try {
    if (require("./profanityAutomodService").isProtectedUser(executor.id)) return true;
  } catch (_) {}
  if (member && member.permissions?.has(PermissionFlagsBits.Administrator)) return true;
  return false;
}

/** AI cevabındaki "Risk Seviyesi:" satırını okur (şablondaki "DÜŞÜK / ORTA / YÜKSEK" yazısına kanmaz). */
function parseRiskLevel(aiResponse) {
  const text = String(aiResponse || "").toLocaleUpperCase("tr-TR");
  const m = text.match(/R[İI]SK SEV[İI]YES[İI][*:\s\[]*([^\n]*)/);
  if (!m) return "BİLİNMİYOR";
  const value = m[1].replace(/[*\]]/g, "").trim();
  if (value.includes("/")) return "BİLİNMİYOR";
  if (value.startsWith("ÇOK YÜKSEK") || value.startsWith("YÜKSEK")) return "YÜKSEK";
  if (value.startsWith("ORTA")) return "ORTA";
  if (value.startsWith("DÜŞÜK")) return "DÜŞÜK";
  return "BİLİNMİYOR";
}

async function sendDiscordAbuseAlert(client, { guild, executor, type, detailLines = [] }) {
  const member = await guild.members.fetch(executor.id).catch(() => null);
  // Sunucu sahibi, bot, adminler ve Yönetici izni olanlar korumalardan muaf
  if (isTrustedExecutor(client, guild, executor, member)) return;

  const hasRoles = member && member.roles.cache.filter(r => r.id !== guild.id).size > 0;

  // Hafif ihlallerde ağır abuse müdahalesi (rol alma, 28 gün timeout, ban) ve gece modu
  // otomatik banı uygulanmaz; sadece moderatörlere bilgi gider.
  const isLightViolation = !SEVERE_TYPES.has(type);

  if (hasRoles && !isLightViolation) {
    // Sunucuda any role'e sahip yetkili/üye ise direkt otomatik cezalandırma işlemini uygula!
    await executeImmediateAbuseAction(client, guild, member, type, detailLines);
    return;
  }

  if (!canSendAlert(guild.id, executor.id, type)) return;

  const isNight = !isLightViolation && isNightHours();
  const key = `${guild.id}_${executor.id}`;

  if (isNight && nightModePendingBans.has(key)) {
    return; // Zaten bu kişi için otomatik ban süreci işliyor
  }

  let alertCh = null;
  try {
    const alertGuild = client.guilds.cache.get("1483482948320891074");
    if (!alertGuild) return;
    alertCh = alertGuild.channels.cache.get("1514685613830574272");
    if (!alertCh || !alertCh.isTextBased()) return;
  } catch (_) { return; }

  const cfg     = THRESHOLDS[type];
  let gName = MONITORED_GUILDS[guild.id];
  if (!gName) {
    try {
      const ServerSetup = require("../../models/ServerSetup");
      const doc = await ServerSetup.findOne({ guildId: guild.id });
      gName = doc ? doc.guildName : guild.name;
    } catch (_) {
      gName = guild.name;
    }
  }
  const count   = recentCount(guild.id, executor.id, type);
  const unix    = Math.floor(Date.now() / 1000);

  const embed = new EmbedBuilder()
    .setTitle(isNight ? "🚨 GECE MODU: ABUSE ŞÜPHESİ VE OTOMATİK BAN SÜRECİ" : "🚨 DISCORD SUNUCU ABUSE ŞÜPHESİ")
    .setDescription(
      `**${gName}** sunucusunda şüpheli bir aktivite tespit edildi!\n\n` +
      `> **${cfg.label}**\n` +
      (count > 1 ? `> ⚡ Kısa sürede **${count} kez** gerçekleşti\n` : "") +
      (isNight 
        ? `\n⚠️ **GECE MODU AKTİF:** 1 dakika içerisinde yanıt gelmezse kullanıcı otomatik olarak banlanacak ve gruptan atılacaktır!\n🕒 **Kalan Süre:** <t:${unix + 60}:R>` 
        : `\n⚠️ Aşağıdaki butonlarla müdahale edebilirsiniz.`)
    )
    .setColor(cfg.color)
    .addFields(
      { name: "🏠 Sunucu",            value: `**${gName}**\nID: \`${guild.id}\``,                                                    inline: true  },
      { name: "👤 Şüpheli Kullanıcı", value: `${executor.toString()}\n\`${executor.tag}\`\nID: \`${executor.id}\``,                 inline: true  },
      { name: "⚠️ Tespit Edilen",     value: cfg.label,                                                                              inline: true  },
      { name: "🕐 Tespit Zamanı",     value: `<t:${unix}:F>\n(<t:${unix}:R>)`,                                                      inline: true  },
      { name: "🌐 Sunucu Bilgisi",    value: `Üye: **${guild.memberCount}**\nSunucu ID: \`${guild.id}\``,                           inline: true  },
      { name: "🔍 Şüpheli Kişi",      value: `Hesap: <@${executor.id}>\nTag: \`${executor.tag}\`\nID: \`${executor.id}\``,          inline: true  },
      { name: "🤖 Yapay Zeka Risk Analizi", value: "⏳ Analiz hazırlanıyor...", inline: false }
    )
    .setThumbnail(executor.displayAvatarURL({ dynamic: true }))
    .setTimestamp()
    .setFooter({ text: "Sentara Discord Abuse Tespit Sistemi", iconURL: client.user.displayAvatarURL() });

  if (detailLines.length > 0) {
    embed.addFields({
      name:  "📋 Tespit Detayları",
      value: detailLines.slice(0, 15).join("\n").slice(0, 1024),
      inline: false
    });
  }

  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(`disc_abuse_removeroles_${guild.id}_${executor.id}`)
      .setLabel("🗑️ Rolleri Al")
      .setStyle(ButtonStyle.Secondary)
      .setEmoji("🗑️"),
    new ButtonBuilder()
      .setCustomId(`disc_abuse_kick_${guild.id}_${executor.id}`)
      .setLabel("At")
      .setStyle(ButtonStyle.Danger)
      .setEmoji("👢"),
    new ButtonBuilder()
      .setCustomId(`disc_abuse_ban_${guild.id}_${executor.id}`)
      .setLabel("Banla")
      .setStyle(ButtonStyle.Danger)
      .setEmoji("🔨"),
    new ButtonBuilder()
      .setCustomId(`disc_abuse_ignore_${guild.id}_${executor.id}`)
      .setLabel(isNight ? "🚫 Yoksay (İptal Et)" : "🚫 Yoksay")
      .setStyle(ButtonStyle.Secondary)
      .setEmoji("🚫")
  );

  const alertMsg = await alertCh.send({ embeds: [embed], components: [row] }).catch(err => {
    console.error("[DiscordAbuseDetector] Alert gönderilemedi:", err.message);
    return null;
  });

  // Forward to setup archive channel if configured
  try {
    const ServerSetup = require("../../models/ServerSetup");
    const setupDoc = await ServerSetup.findOne({ guildId: guild.id, status: "active" });
    if (setupDoc && setupDoc.archiveChannelId) {
      const centralGuild = client.guilds.cache.get("1483482948320891074");
      if (centralGuild) {
        const archChan = centralGuild.channels.cache.get(setupDoc.archiveChannelId)
          || await centralGuild.channels.fetch(setupDoc.archiveChannelId).catch(() => null);
        if (archChan && archChan.isTextBased()) {
          await archChan.send({ embeds: [embed] }).catch(() => {});
        }
      }
    }
  } catch (err) {
    console.warn("[DiscordAbuseDetector] Archive channel alert forward error:", err.message);
  }

  console.log(`[DiscordAbuseDetector] 🚨 ${gName} — ${executor.tag} (${executor.id}) — ${cfg.label}`);

  try {
    const { notifyAdmins } = require("../../utils/notification");
    await notifyAdmins({
      title: isNight ? "🚨 GECE MODU: ABUSE ŞÜPHESİ" : "🚨 DISCORD SUNUCU ABUSE ŞÜPHESİ",
      message: `${gName} sunucusunda ${executor.tag} tarafından şüpheli aktivite tespit edildi: ${cfg.label}`,
      icon: "🚨"
    });
  } catch (err) {
    console.error("[DiscordAbuseDetector] Web panel abuse notification error:", err.message);
  }

  // ─── MODERATÖRLERİ DM'DE UYAR ──────────────────────────────────────────────
  if (alertMsg) {
    const NIGHT_ADMIN_IDS = ["1031620522406072350"]; // Sistem yöneticisini (Sentara owner) DM'de uyar
    
    for (const adminId of NIGHT_ADMIN_IDS) {
      try {
        const dismissKey = `${guild.id}_${executor.id}`;
        
        // Eğer bu kişi için zaten dismiss edilmişse, DM gönderme
        if (dismissedNotifications.has(dismissKey)) {
          console.log(`[AbuseAlert-DM] ⏭️ ${dismissKey} için DM gönderilmedi (dismiss edilmiş)`);
          continue;
        }
        
        const owner = await client.users.fetch(adminId);
        if (!owner) continue;

        // DM'de gönderilecek embed ve butonlar
        const dmEmbed = new EmbedBuilder()
          .setTitle("🚨 ABUSE ŞÜPHESİ UYARISI")
          .setDescription(
            `**${gName}** sunucusunda şüpheli bir aktivite tespit edildi!\n\n` +
            `> **${cfg.label}**\n` +
            (count > 1 ? `> ⚡ Kısa sürede **${count} kez** gerçekleşti\n` : "")
          )
          .setColor(cfg.color)
          .addFields(
            { name: "👤 Şüpheli Kullanıcı", value: `${executor.tag}\n\`${executor.id}\``, inline: true },
            { name: "🏠 Sunucu", value: `${gName}\n\`${guild.id}\``, inline: true },
            { name: "⚠️ Tespit Türü", value: cfg.label, inline: false },
            { name: "🕐 Zaman", value: `<t:${unix}:F>`, inline: false }
          )
          .setThumbnail(executor.displayAvatarURL({ dynamic: true }))
          .setTimestamp()
          .setFooter({ text: "Sentara Abuse Detection" });

        // DM butonları
        const dmRow = new ActionRowBuilder().addComponents(
          new ButtonBuilder()
            .setLabel("📋 Uyarı Kanalına Git")
            .setStyle(ButtonStyle.Link)
            .setURL(alertMsg.url),
          new ButtonBuilder()
            .setCustomId(`abuse_dismiss_${guild.id}_${executor.id}`)
            .setLabel("🚫 BİLDİRİMİ KAPAT")
            .setStyle(ButtonStyle.Danger)
            .setEmoji("🚫")
        );

        const dmMsg = await owner.send({ embeds: [dmEmbed], components: [dmRow] }).catch(err => {
          console.error(`[AbuseAlert-DM] DM gönderilemedi (${adminId}):`, err.message);
          return null;
        });

        if (dmMsg) {
          console.log(`[AbuseAlert-DM] ✅ ${owner.tag}'e DM gönderildi (${guild.name})`);
        }
      } catch (dmErr) {
        console.error(`[AbuseAlert-DM] Hata (${adminId}):`, dmErr.message);
      }
    }
  }

  if (alertMsg) {
    // ─── AI Analizi Entegrasyonu ─────────────────────────────────────────────
    const { chatWithAI } = require("./aiService");
    const aiPrompt = `Aşağıdaki Discord sunucu olaylarını analiz et ve bu olayların bir "abuse" (yetkiyi kötüye kullanma/sabotaj) olup olmadığını değerlendir.
Sunucu: ${gName}
Kullanıcı: ${executor.tag} (ID: ${executor.id})
Olay Türü: ${cfg.label}
Detaylar:
${detailLines.join("\n") || "Detay yok"}

Lütfen şu formatta kısa bir analiz yap (maksimum 3 cümle, Türkçe olsun):
**Risk Seviyesi:** [DÜŞÜK / ORTA / YÜKSEK]
**Analiz:** [Neden böyle düşündüğünü açıkla]`;

    chatWithAI([{ role: "user", content: aiPrompt }])
      .then(async (aiResponse) => {
        try {
          const freshMsg = await alertMsg.channel.messages.fetch(alertMsg.id);
          if (freshMsg) {
            const currentEmbed = freshMsg.embeds[0];
            if (currentEmbed) {
              const fields = currentEmbed.fields.map(f => {
                if (f.name === "🤖 Yapay Zeka Risk Analizi") {
                  return { name: "🤖 Yapay Zeka Risk Analizi", value: aiResponse.slice(0, 1024), inline: false };
                }
                return f;
              });
              const updatedEmbed = EmbedBuilder.from(currentEmbed).setFields(fields);
              await freshMsg.edit({ embeds: [updatedEmbed] });
            }
          }
        } catch (editErr) {
          console.warn("[DiscordAbuseDetector] AI analizi mesaja eklenemedi:", editErr.message);
        }

        // ─── AI OTONOM MÜDAHALE (Normal saatlerde Yüksek Risk ise) ───────────────
        // Otonom müdahale sadece yıkıcı eylemlerde ve AI açıkça YÜKSEK dediğinde
        const isHighRisk = SEVERE_TYPES.has(type) && parseRiskLevel(aiResponse) === "YÜKSEK";

        if (isHighRisk) {
          const { sendTelegramAlert, callTelegramUser } = require("./telegramService");
          const tgMessage = `🚨 <b>YAPAY ZEKA ABUSE UYARISI (DISCORD)</b>\n\n` +
            `<b>Sunucu:</b> ${gName}\n` +
            `<b>Şüpheli:</b> ${executor.tag} (<code>${executor.id}</code>)\n` +
            `<b>Olay:</b> ${cfg.label}\n\n` +
            `<b>AI Analizi:</b>\n${aiResponse}\n\n` +
            `Lütfen Discord üzerinden hemen kontrol ediniz!`;
          sendTelegramAlert(tgMessage).catch(e => console.error("[Telegram] Gönderme hatası:", e.message));

          // Sesli arama tetikle
          const callText = `Sentara sunucu abuse tespiti. ${gName} sunucusunda yuksek riskli abuse tespiti yapildi. Lutfen hemen kontrol edin.`;
          callTelegramUser(callText).catch(e => console.error("[Telegram Call] Arama hatası:", e.message));
        }

        if (isHighRisk && !isNight) {
          const aiKey = `ai_${guild.id}_${executor.id}`;
          cancelPendingAIBan(guild.id, executor.id);

          const ownerId = "1031620522406072350";
          try {
            const owner = await client.users.fetch(ownerId);
            const freshMsg = await alertMsg.channel.messages.fetch(alertMsg.id).catch(() => alertMsg);
            
            const dmEmbed = EmbedBuilder.from(freshMsg.embeds[0])
              .setTitle("⚠️ YAPAY ZEKA ABUSE UYARISI (DM)")
              .setDescription(
                `**${gName}** sunucusunda AI tarafından **YÜKSEK RİSKLİ** bulunan bir aktivite tespit edildi!\n\n` +
                `> **${cfg.label}**\n\n` +
                `⚠️ **OTONOM MÜDAHALE SÜRECİ:** 1 dakika içerisinde yanıt vermezseniz yapay zeka durumu teyit edip kullanıcıyı otomatik banlayacaktır!`
              );

            const dmMsg = await owner.send({ embeds: [dmEmbed], components: [row] });
            
            if (dmMsg) {
              const timeoutId = setTimeout(async () => {
                const pending = aiPendingBans.get(aiKey);
                if (!pending) return;

                const finalPrompt = `Sunucu: ${gName}, Şüpheli: ${executor.tag} (ID: ${executor.id}), Olay Tipi: ${cfg.label}. 
1 dakika boyunca yöneticiden yanıt gelmedi. Bu olaya acil engelleyici müdahale (banlama) yapılması kesin olarak gerekli midir? 
Lütfen cevabına sadece 'EVET' veya 'HAYIR' ile başla ve kısa bir açıklama ekle.`;
                
                try {
                  const finalResponse = await chatWithAI([{ role: "user", content: finalPrompt }]);
                  const finalUpper = finalResponse.toUpperCase();
                  if (finalUpper.startsWith("EVET") || finalUpper.includes("EVET")) {
                    await executeNightModeAutoBan(client, guild, executor, `${type} (AI Otonom Karar)`, detailLines);
                    
                    const disabledRow = new ActionRowBuilder().addComponents(
                      new ButtonBuilder().setCustomId(`disc_abuse_removeroles_${guild.id}_${executor.id}`).setLabel("🗑️ Rolleri Al").setStyle(ButtonStyle.Secondary).setDisabled(true),
                      new ButtonBuilder().setCustomId(`disc_abuse_kick_${guild.id}_${executor.id}`).setLabel("At").setStyle(ButtonStyle.Danger).setDisabled(true),
                      new ButtonBuilder().setCustomId(`disc_abuse_ban_${guild.id}_${executor.id}`).setLabel("Banla").setStyle(ButtonStyle.Danger).setDisabled(true),
                      new ButtonBuilder().setCustomId(`disc_abuse_ignore_${guild.id}_${executor.id}`).setLabel("🚫 AI Tarafından Banlandı").setStyle(ButtonStyle.Secondary).setDisabled(true)
                    );

                    const updatedDmEmbed = EmbedBuilder.from(dmMsg.embeds[0])
                      .setColor(0xFF0000)
                      .setTitle("🚨 AI OTONOM MÜDAHALE UYGULANDI")
                      .setDescription(
                        (dmMsg.embeds[0].description || "") +
                        `\n\n⛔ **Süre Doldu & AI Onayladı:** AI bu olayı kesin sabote olarak değerlendirdi ve kullanıcıyı otomatik banladı.\n\n**AI Son Değerlendirmesi:**\n${finalResponse}`
                      );
                    
                    await dmMsg.edit({ embeds: [updatedDmEmbed], components: [disabledRow] }).catch(() => {});

                    const freshAlertMsg = await alertMsg.channel.messages.fetch(alertMsg.id).catch(() => null);
                    if (freshAlertMsg) {
                      const updatedChannelEmbed = EmbedBuilder.from(freshAlertMsg.embeds[0])
                        .setColor(0xFF0000)
                        .setTitle("🚨 AI OTONOM MÜDAHALE UYGULANDI")
                        .setDescription(
                          (freshAlertMsg.embeds[0].description || "") +
                          `\n\n⛔ **AI Otonom:** Yönetici yanıtı gelmediği için AI teyidiyle kullanıcı otomatik banlandı.\n\n**AI Gerekçesi:**\n${finalResponse}`
                        );
                      await freshAlertMsg.edit({ embeds: [updatedChannelEmbed], components: [disabledRow] }).catch(() => {});
                    }
                  } else {
                    const updatedDmEmbed = EmbedBuilder.from(dmMsg.embeds[0])
                      .setColor(0xF39C12)
                      .setTitle("⚠️ AI OTONOM MÜDAHALE UYGULANMADI")
                      .setDescription(
                        (dmMsg.embeds[0].description || "") +
                        `\n\nℹ️ **Süre Doldu & AI Reddetti:** AI bu olayın otomatik ban gerektirmediğine karar verdi.\n\n**AI Son Değerlendirmesi:**\n${finalResponse}`
                      );
                    await dmMsg.edit({ embeds: [updatedDmEmbed] }).catch(() => {});
                  }
                } catch (finalErr) {
                  console.error("[discordAbuseDetector] AI otonom kararı alınırken hata:", finalErr.message);
                }
                aiPendingBans.delete(aiKey);
              }, 60_000);

              aiPendingBans.set(aiKey, {
                timestamp: Date.now(),
                timeoutId,
                messageId: dmMsg.id,
                channelId: dmMsg.channel.id
              });
            }
          } catch (dmErr) {
            console.error("[discordAbuseDetector] Sahibine DM gönderilemedi:", dmErr.message);
          }
        }
      })
      .catch((aiErr) => {
        console.warn("[DiscordAbuseDetector] AI analiz hatası:", aiErr.message);
      });

    // ─── GECE MODU: Otomatik ban zamanlayıcı başlat ────────────────────────────
    if (isNight) {
      const timeoutId = setTimeout(async () => {
        const pending = nightModePendingBans.get(key);
        if (!pending) return; // Bu sürede manuel işlem yapılmış veya yoksayılmış

        await executeNightModeAutoBan(client, guild, executor, type, detailLines);

        try {
          const freshMsg = await alertMsg.channel.messages.fetch(alertMsg.id);
          if (freshMsg) {
            const currentEmbed = freshMsg.embeds[0];
            if (currentEmbed) {
              const updatedEmbed = EmbedBuilder.from(currentEmbed)
                .setColor(0xFF0000)
                .setTitle("🚨 GECE MODU: OTOMATİK BAN UYGULANDI")
                .setDescription(
                  (currentEmbed.description || "") +
                  `\n\n⛔ **Süre Doldu:** 1 dakika içerisinde yanıt verilmediği için sistem kullanıcıyı otomatik olarak banladı ve Roblox grubundan çıkardı.`
                );

              const makeDisabledRow = () => {
                return new ActionRowBuilder().addComponents(
                  new ButtonBuilder().setCustomId(`disc_abuse_removeroles_${guild.id}_${executor.id}`).setLabel("🗑️ Rolleri Al").setStyle(ButtonStyle.Secondary).setDisabled(true),
                  new ButtonBuilder().setCustomId(`disc_abuse_kick_${guild.id}_${executor.id}`).setLabel("At").setStyle(ButtonStyle.Danger).setDisabled(true),
                  new ButtonBuilder().setCustomId(`disc_abuse_ban_${guild.id}_${executor.id}`).setLabel("Banla").setStyle(ButtonStyle.Danger).setDisabled(true),
                  new ButtonBuilder().setCustomId(`disc_abuse_ignore_${guild.id}_${executor.id}`).setLabel("🚫 Süre Doldu").setStyle(ButtonStyle.Secondary).setDisabled(true)
                );
              };

              await freshMsg.edit({ embeds: [updatedEmbed], components: [makeDisabledRow()] });
            }
          }
        } catch (err) {
          console.warn("[NightMode] Uyarı mesajı güncellenemedi:", err.message);
        }

        nightModePendingBans.delete(key);
      }, 60_000); // 1 dakika = 60000 ms

      nightModePendingBans.set(key, {
        timestamp: Date.now(),
        type,
        guild,
        executor,
        detailLines,
        client,
        timeoutId,
        messageId: alertMsg.id,
        channelId: alertMsg.channel.id
      });

      console.log(`[NightMode] ⏳ ${guild.name} — ${executor.tag} için 1 dakika bekleme başlandı`);
    } else if (!isLightViolation) {
      // ─── GÜNDÜZ MODU: 5 Dakikalık otonom yedek zamanlayıcı başlat ───────────
      // Sadece yıkıcı eylemlerde; reklam/ping/rol-kanal oluşturma gibi hafif olaylar otomatik banlanmaz.
      const timeoutId = setTimeout(async () => {
        const pending = daytimePendingActions.get(key);
        if (!pending) return;

        // Run AI decision or execute default
        let decisionUpper = "BAN";
        let aiDecision = "5 dakika boyunca yanıt gelmediği için otomatik yedek ban işlemi uygulandı.";
        try {
          const { chatWithAI } = require("./aiService");
          const finalPrompt = `Sunucu: ${guild.name}, Şüpheli: ${executor.tag} (ID: ${executor.id}), Olay Tipi: ${cfg.label}. 
5 dakika boyunca yöneticilerden bir yanıt/müdahale gelmedi. Bu durumda bota otonom yetki verilmiştir.
Lütfen bu kullanıcıya uygulanacak en uygun eylemi seç. Seçenekler: 'BAN', 'KICK', 'MUTE', 'JAIL'.
Yanıtının ilk kelimesi sadece bu seçeneklerden biri olsun (Örn: 'BAN' veya 'MUTE') ve ardından kısa bir gerekçe yaz (Türkçe olsun).`;
          
          aiDecision = await chatWithAI([{ role: "user", content: finalPrompt }]);
          decisionUpper = aiDecision.toUpperCase();
        } catch (err) {
          console.error("[DaytimeBackup] AI karar hatası:", err.message);
        }

        let actionLabel = "";
        let finalAction = "";

        if (decisionUpper.startsWith("BAN") || decisionUpper.includes("BAN")) {
          finalAction = "BAN";
          actionLabel = "🚫 Otomatik Banlandı";
          await guild.members.ban(executor.id, { reason: `Otonom Abuse Engelleme: 5 dk yanıtsız kaldı (${type})` }).catch(() => {});
        } else if (decisionUpper.startsWith("KICK") || decisionUpper.includes("KICK")) {
          finalAction = "KICK";
          actionLabel = "🚫 Otomatik Atıldı";
          const member = await guild.members.fetch(executor.id).catch(() => null);
          if (member) await member.kick(`Otonom Abuse Engelleme: 5 dk yanıtsız kaldı (${type})`).catch(() => {});
        } else if (decisionUpper.startsWith("JAIL") || decisionUpper.includes("JAIL")) {
          finalAction = "JAIL";
          actionLabel = "🚫 Otomatik Rol Alındı + Timeout";
          const member = await guild.members.fetch(executor.id).catch(() => null);
          if (member) {
            const removableRoles = member.roles.cache.filter(r =>
              r.id !== guild.id &&
              !r.managed &&
              guild.members.me?.roles.highest.comparePositionTo(r) > 0
            );
            if (removableRoles.size > 0) {
              await member.roles.remove(removableRoles, "Otonom Abuse Engelleme").catch(() => {});
            }
            await member.timeout(28 * 24 * 60 * 60 * 1000, "Otonom Abuse Engelleme").catch(() => {});
          }
        } else {
          finalAction = "MUTE";
          actionLabel = "🚫 Otomatik Mute";
          const member = await guild.members.fetch(executor.id).catch(() => null);
          if (member) {
            await member.timeout(24 * 60 * 60 * 1000, `Otonom Abuse Engelleme: 5 dk yanıtsız kaldı (${type})`).catch(() => {});
          }
        }

        // Update alert message
        try {
          const freshMsg = await alertMsg.channel.messages.fetch(alertMsg.id);
          if (freshMsg) {
            const currentEmbed = freshMsg.embeds[0];
            if (currentEmbed) {
              const updatedEmbed = EmbedBuilder.from(currentEmbed)
                .setColor(0xFF0000)
                .setTitle(`🚨 OTONOM MÜDAHALE SÜRESİ DOLDU`)
                .setDescription(
                  (currentEmbed.description || "") +
                  `\n\n⛔ **5 Dakika Süre Doldu:** Yönetici müdahalesi gelmediği için sistem otomatik olarak **${finalAction}** kararı aldı.\n\n**AI Gerekçesi:**\n${aiDecision}`
                );

              const disabledRow = new ActionRowBuilder().addComponents(
                new ButtonBuilder().setCustomId(`disc_abuse_removeroles_${guild.id}_${executor.id}`).setLabel("🗑️ Rolleri Al").setStyle(ButtonStyle.Secondary).setDisabled(true),
                new ButtonBuilder().setCustomId(`disc_abuse_kick_${guild.id}_${executor.id}`).setLabel("At").setStyle(ButtonStyle.Danger).setDisabled(true),
                new ButtonBuilder().setCustomId(`disc_abuse_ban_${guild.id}_${executor.id}`).setLabel("Banla").setStyle(ButtonStyle.Danger).setDisabled(true),
                new ButtonBuilder().setCustomId(`disc_abuse_ignore_${guild.id}_${executor.id}`).setLabel(actionLabel).setStyle(ButtonStyle.Secondary).setDisabled(true)
              );

              await freshMsg.edit({ embeds: [updatedEmbed], components: [disabledRow] });
            }
          }
        } catch (e) {
          console.warn("[DaytimeBackup] Mesaj güncellenirken hata:", e.message);
        }

        // Log to banLogChannel
        try {
          const banLogChannel = guild.channels.cache.get("1504201531551907941");
          if (banLogChannel && banLogChannel.isTextBased()) {
            const logEmbed = new EmbedBuilder()
              .setTitle("🚨 5 Dk Yanıtsız Abuse Otonom Müdahalesi")
              .setColor(0xFF0000)
              .setDescription(
                `**${executor.tag}** kullanıcısı için 5 dakika boyunca admin müdahalesi gelmediği için AI kararıyla otomatik işlem uygulandı.\n\n` +
                `**AI Kararı ve Gerekçesi:**\n*${aiDecision}*`
              )
              .addFields(
                { name: "👤 Cezalandırılan Üye", value: `${executor.toString()}\nTag: \`${executor.tag}\`\nID: \`${executor.id}\``, inline: true },
                { name: "⚠️ İhlal Türü", value: type, inline: true },
                { name: "🛠️ Uygulanan Ceza", value: actionLabel, inline: true }
              )
              .setThumbnail(executor.displayAvatarURL({ dynamic: true }))
              .setTimestamp();
            await banLogChannel.send({ embeds: [logEmbed] }).catch(() => {});
          }
        } catch (e) {}

        daytimePendingActions.delete(key);
      }, 5 * 60 * 1000); // 5 dakika

      daytimePendingActions.set(key, {
        timestamp: Date.now(),
        type,
        guild,
        executor,
        detailLines,
        client,
        timeoutId,
        messageId: alertMsg.id,
        channelId: alertMsg.channel.id
      });

      console.log(`[DaytimeBackup] ⏳ ${guild.name} — ${executor.tag} için 5 dakikalık otonom yedek bekleme başlandı`);
    }
  }
}

// ─── Olay işleyicileri ────────────────────────────────────────────────────────

async function handleBanAdd(client, ban) {
  if (!await isMonitoredGuild(ban.guild.id)) return;
  const executor = await fetchExecutor(ban.guild, AuditLogEvent.MemberBanAdd, ban.user.id);
  if (!executor) return;

  const exceeded = await trackUntrusted(client, ban.guild, executor, "BAN");
  if (!exceeded) return;

  await sendDiscordAbuseAlert(client, {
    guild:       ban.guild,
    executor,
    type:        "BAN",
    detailLines: [`• Banlanan: **${ban.user.tag}** (\`${ban.user.id}\`)`]
  });
}

async function handleChannelDelete(client, channel) {
  if (!channel.guild || !await isMonitoredGuild(channel.guild.id)) return;
  const executor = await fetchExecutor(channel.guild, AuditLogEvent.ChannelDelete, channel.id);
  if (!executor) return;

  const exceeded = await trackUntrusted(client, channel.guild, executor, "CHANNEL_DELETE");
  if (!exceeded) return;

  await sendDiscordAbuseAlert(client, {
    guild:       channel.guild,
    executor,
    type:        "CHANNEL_DELETE",
    detailLines: [`• Silinen Kanal: **#${channel.name}** (${channel.type === 0 ? "Metin" : "Ses"} Kanalı)`]
  });
}

async function handleRoleDelete(client, role) {
  if (!await isMonitoredGuild(role.guild.id)) return;
  const executor = await fetchExecutor(role.guild, AuditLogEvent.RoleDelete, role.id);
  if (!executor) return;

  const exceeded = await trackUntrusted(client, role.guild, executor, "ROLE_DELETE");
  if (!exceeded) return;

  await sendDiscordAbuseAlert(client, {
    guild:       role.guild,
    executor,
    type:        "ROLE_DELETE",
    detailLines: [`• Silinen Rol: **${role.name}** (\`${role.id}\`)`]
  });
}

async function handleMemberRemove(client, member) {
  if (!await isMonitoredGuild(member.guild.id)) return;
  // Ayrılma mı atılma mı kontrol et
  const executor = await fetchExecutor(member.guild, AuditLogEvent.MemberKick, member.id, 5);
  if (!executor) return; // Sadece ayrılma — atılma değil

  const exceeded = await trackUntrusted(client, member.guild, executor, "KICK");
  if (!exceeded) return;

  await sendDiscordAbuseAlert(client, {
    guild:       member.guild,
    executor,
    type:        "KICK",
    detailLines: [`• Atılan Üye: **${member.user.tag}** (\`${member.id}\`)`]
  });
}

/**
 * Mesajdaki toplu pingleri (@everyone, @here, kalabalık roller) döndürür.
 */
function getMassPingTargets(message) {
  const targets = [];
  const content = message.content || "";
  // mentions.everyone sadece ping gerçekten gittiyse true olur; denemeleri de yakalamak için içeriğe bak
  if (/@everyone\b/.test(content)) targets.push("@everyone");
  if (/@here\b/.test(content)) targets.push("@here");
  if (targets.length === 0 && message.mentions.everyone) targets.push("@everyone/@here");

  const guildSize = message.guild.memberCount || 0;
  const bigLimit = Math.max(BIG_ROLE_MIN_MEMBERS, Math.ceil(guildSize * BIG_ROLE_GUILD_RATIO));
  for (const role of message.mentions.roles.values()) {
    if (role.members.size >= bigLimit) targets.push(`@${role.name} (${role.members.size} üye)`);
  }
  return targets;
}

async function checkMassPingSpam(client, message, member) {
  const targets = getMassPingTargets(message);
  if (targets.length === 0) return false;

  const guild = message.guild;
  if (isTrustedExecutor(client, guild, message.author, member)) return false;

  const exceeded = trackAction(guild.id, message.author.id, "EVERYONE_PING");
  if (!exceeded) return false;

  const count = recentCount(guild.id, message.author.id, "EVERYONE_PING");
  await message.delete().catch(() => {});

  let action = "Mesaj silindi";
  if (member && member.moderatable) {
    const ok = await member.timeout(MASS_PING_TIMEOUT_MS, "Otomod: Toplu ping spamı (@everyone/@here/kalabalık rol)")
      .then(() => true).catch(() => false);
    if (ok) {
      action = "Mesaj silindi, 24 saat susturuldu";
      await message.author.send(
        "⚠️ **UYARI:** Kısa sürede birden fazla kez `@everyone` / `@here` veya kalabalık rol etiketlediğin için " +
        "mesajın silindi ve **24 saat** susturuldun."
      ).catch(() => {});
    }
  }

  await sendDiscordAbuseAlert(client, {
    guild,
    executor: message.author,
    type: "EVERYONE_PING",
    detailLines: [
      `• Son 5 dakikada **${count}** toplu ping`,
      `• Etiketlenen: ${targets.join(", ").slice(0, 300)}`,
      `• Uygulanan: ${action}`,
      `• Kanal: <#${message.channel.id}>`,
      `• Mesaj: ${(message.content || "").slice(0, 200)}`
    ]
  });
  return true;
}

async function handleMessageCreateAbuse(client, message) {
  if (!message.guild || !await isMonitoredGuild(message.guild.id)) return;
  if (message.author.bot) return;

  // Korumalı kullanıcı (eko) member bilgisi gelmese de muaf
  if (require("./profanityAutomodService").isProtectedUser(message.author.id)) return;

  const member = message.member;

  // Sunucu sahibi, ADMIN_IDS (synx dahil) ve Yöneticiler mesaj otomodundan tamamen muaf
  if (isTrustedExecutor(client, message.guild, message.author, member)) return;

  // 0. Toplu Ping Spamı: aynı kişi kısa sürede birkaç kez @everyone / @here / kalabalık rol
  // pinglerse hemen müdahale. Sadece sunucu sahibi, Yönetici ve ADMIN_IDS muaf
  // (Mesajları Yönet yetkisi olan yetkililer de dahil; ele geçirilmiş hesaplar böyle spam yapar).
  if (await checkMassPingSpam(client, message, member)) return;

  // Yetkililer (sunucu sahibi, Yönetici, Sunucuyu/Mesajları Yönet) mesaj otomodundan muaf
  if (member && (
    message.guild.ownerId === member.id ||
    member.permissions.has(PermissionFlagsBits.Administrator) ||
    member.permissions.has(PermissionFlagsBits.ManageGuild) ||
    member.permissions.has(PermissionFlagsBits.ManageMessages)
  )) return;

  let isAbuse = false;
  let type = null;
  const detailLines = [];

  // 1. Mass Mention Check (tek mesajda çok kullanıcı)
  const userMentions    = message.mentions.users.size;

  if (userMentions > MENTION_LIMIT) {
    isAbuse = true;
    type = "MASS_MENTION";
    detailLines.push(`• **${userMentions}** farklı kullanıcı tek mesajda etiketlendi (limit: ${MENTION_LIMIT})`);
  }

  // 2. Reklam/Invite Link Check
  // EXCEPTION: Forum kanallarında (isThread) ve özel kategoride (1521539351031578684) link paylaşımını izin ver
  const isForumChannel = message.channel.isThread?.() || false;
  const isTargetCategory = message.channel.parentId === "1521539351031578684" || message.channel.parent?.parentId === "1521539351031578684";
  const hasInviteLink = /(discord\.(gg|io|me|li)\/.+|discord(app)?\.com\/invite\/.+)/i.test(message.content);
  if (hasInviteLink && !isForumChannel && !isTargetCategory) {
    // Tek bir link küçük bir ihlal: sadece silinir ve uyarılır. Kısa sürede tekrar eden reklam spamı cezalanır.
    await message.delete().catch(() => {});
    const spam = trackAction(message.guild.id, message.author.id, "REKLAM");
    if (!spam) {
      await message.author.send("⚠️ Sunucuda reklam / davet linki paylaşmak yasaktır, mesajın silindi. Tekrarlarsan susturulursun.").catch(() => {});
      return;
    }
    if (member && member.moderatable) {
      await member.timeout(24 * 60 * 60 * 1000, "Otomod: Reklam / davet spamı").catch(() => {});
      await message.author.send("⚠️ **UYARI:** Kısa sürede tekrar tekrar reklam / davet linki paylaştığın için 24 saat susturuldun.").catch(() => {});
    }
    isAbuse = true;
    type = "REKLAM";
    detailLines.push("• Kısa sürede tekrarlanan reklam/davet linki. Mesaj silindi ve kullanıcıya 24 saat timeout uygulandı.");
  } else if (hasInviteLink && (isForumChannel || isTargetCategory)) {
    console.log(`[discordAbuseDetector] Forum kanalında veya izinli kategoride link paylaşımı izin verildi: ${message.author.tag}`);
  }

  if (!isAbuse) return;

  detailLines.push(`• Kanal: <#${message.channel.id}>`);
  detailLines.push(`• Mesaj: ${message.content.slice(0, 200)}`);

  await sendDiscordAbuseAlert(client, {
    guild:       message.guild,
    executor:    message.author,
    type,
    detailLines
  });
}

async function handleRoleCreate(client, role) {
  if (!await isMonitoredGuild(role.guild.id)) return;
  const executor = await fetchExecutor(role.guild, AuditLogEvent.RoleCreate, role.id);
  if (!executor) return;

  const exceeded = await trackUntrusted(client, role.guild, executor, "ROLE_CREATE");
  if (!exceeded) return;

  await sendDiscordAbuseAlert(client, {
    guild:       role.guild,
    executor,
    type:        "ROLE_CREATE",
    detailLines: [`• Oluşturulan Rol: **${role.name}** (\`${role.id}\`)`]
  });
}

async function handleChannelCreate(client, channel) {
  if (!channel.guild || !await isMonitoredGuild(channel.guild.id)) return;
  const executor = await fetchExecutor(channel.guild, AuditLogEvent.ChannelCreate, channel.id);
  if (!executor) return;

  const exceeded = await trackUntrusted(client, channel.guild, executor, "CHANNEL_CREATE");
  if (!exceeded) return;

  await sendDiscordAbuseAlert(client, {
    guild:       channel.guild,
    executor,
    type:        "CHANNEL_CREATE",
    detailLines: [`• Oluşturulan Kanal: **#${channel.name}** (${channel.type === 0 ? "Metin" : "Ses"} Kanalı)`]
  });
}

async function handleWebhookUpdate(client, channel) {
  if (!channel.guild || !await isMonitoredGuild(channel.guild.id)) return;
  const executor = await fetchExecutor(channel.guild, AuditLogEvent.WebhookCreate, null, 10);
  if (!executor) return;

  const exceeded = await trackUntrusted(client, channel.guild, executor, "WEBHOOK_CREATE");
  if (!exceeded) return;

  await sendDiscordAbuseAlert(client, {
    guild:       channel.guild,
    executor,
    type:        "WEBHOOK_CREATE",
    detailLines: [`• Webhook oluşturulan kanal: <#${channel.id}> (${channel.name})`]
  });
}

async function handleEmojiDelete(client, emoji) {
  if (!emoji.guild || !await isMonitoredGuild(emoji.guild.id)) return;
  const executor = await fetchExecutor(emoji.guild, AuditLogEvent.EmojiDelete, emoji.id);
  if (!executor) return;

  const exceeded = await trackUntrusted(client, emoji.guild, executor, "EMOJI_DELETE");
  if (!exceeded) return;

  await sendDiscordAbuseAlert(client, {
    guild:       emoji.guild,
    executor,
    type:        "EMOJI_DELETE",
    detailLines: [`• Silinen Emoji: **${emoji.name}** (\`${emoji.id}\`)`]
  });
}

// Bir role sonradan tehlikeli izin eklenirse izni geri al
async function handleRoleUpdate(client, oldRole, newRole) {
  if (!await isMonitoredGuild(newRole.guild.id)) return;
  if (hasDangerousPerm(oldRole.permissions) || !hasDangerousPerm(newRole.permissions)) return;
  const executor = await fetchExecutor(newRole.guild, AuditLogEvent.RoleUpdate, newRole.id);
  if (!executor) return;
  const execMember = await newRole.guild.members.fetch(executor.id).catch(() => null);
  if (isTrustedExecutor(client, newRole.guild, executor, execMember)) return;

  await newRole.setPermissions(oldRole.permissions, "Koruma: Role tehlikeli izin verildi").catch(() => {});
  await sendDiscordAbuseAlert(client, {
    guild:       newRole.guild,
    executor,
    type:        "ROLE_PERMISSION",
    detailLines: [`• Rol: **${newRole.name}** (\`${newRole.id}\`)`, "• Eklenen tehlikeli izin geri alındı."]
  });
}

// Bir üyeye tehlikeli izinli rol verilirse rolü geri al
async function handleMemberRoleGive(client, oldMember, newMember) {
  // TMT sunucularında rol vermek abuse sayılmaz; rolü alan yetkiyi kötüye kullanırsa tmtAbuseWatchGuard müdahale eder
  if (require("../config/tmtSubServers").isTmtGuild(newMember.guild.id)) return;
  if (!await isMonitoredGuild(newMember.guild.id)) return;
  const added = newMember.roles.cache.filter(r => !oldMember.roles.cache.has(r.id) && hasDangerousPerm(r.permissions));
  if (added.size === 0) return;
  const executor = await fetchExecutor(newMember.guild, AuditLogEvent.MemberRoleUpdate, newMember.id);
  if (!executor || executor.bot) return;
  const execMember = await newMember.guild.members.fetch(executor.id).catch(() => null);
  if (isTrustedExecutor(client, newMember.guild, executor, execMember)) return;

  await newMember.roles.remove(added, "Koruma: Tehlikeli rol verildi").catch(() => {});
  await sendDiscordAbuseAlert(client, {
    guild:       newMember.guild,
    executor,
    type:        "ROLE_GIVE",
    detailLines: [`• Rol verilen: **${newMember.user.tag}** (\`${newMember.id}\`)`, `• Geri alınan roller: ${added.map(r => r.name).join(", ")}`]
  });
}

// Tehlikeli izinlerle eklenen botu sunucudan at
async function handleBotAdd(client, member) {
  if (!member.user.bot || !await isMonitoredGuild(member.guild.id)) return;
  if (!hasDangerousPerm(member.permissions)) return;
  const executor = await fetchExecutor(member.guild, AuditLogEvent.BotAdd, member.id);
  if (!executor) return;
  const execMember = await member.guild.members.fetch(executor.id).catch(() => null);
  if (isTrustedExecutor(client, member.guild, executor, execMember)) return;

  await member.kick("Koruma: Tehlikeli izinli bot eklendi").catch(() => {});
  await sendDiscordAbuseAlert(client, {
    guild:       member.guild,
    executor,
    type:        "BOT_ADD",
    detailLines: [`• Eklenen bot: **${member.user.tag}** (\`${member.id}\`) — sunucudan atıldı.`]
  });
}

/**
 * Tüm Discord Abuse event listener'larını başlatır.
 */
function startDiscordAbuseDetector(client) {
  const gNames = Object.values(MONITORED_GUILDS).join(", ");
  console.log(`[DiscordAbuseDetector] Başlatıldı — İzlenen Sunucular: ${gNames}`);

  client.on("guildBanAdd",       (ban)     => handleBanAdd(client, ban).catch(e => console.error("[AbuseDetector] guildBanAdd:", e.message)));
  client.on("channelDelete",     (ch)      => handleChannelDelete(client, ch).catch(e => console.error("[AbuseDetector] channelDelete:", e.message)));
  client.on("roleDelete",        (role)    => handleRoleDelete(client, role).catch(e => console.error("[AbuseDetector] roleDelete:", e.message)));
  client.on("guildMemberRemove", (member)  => handleMemberRemove(client, member).catch(e => console.error("[AbuseDetector] guildMemberRemove:", e.message)));
  client.on("messageCreate",     (msg)     => handleMessageCreateAbuse(client, msg).catch(e => console.error("[AbuseDetector] messageCreateAbuse:", e.message)));
  
  client.on("roleCreate",        (role)    => handleRoleCreate(client, role).catch(e => console.error("[AbuseDetector] roleCreate:", e.message)));
  client.on("channelCreate",     (ch)      => handleChannelCreate(client, ch).catch(e => console.error("[AbuseDetector] channelCreate:", e.message)));
  client.on("webhooksUpdate",    (ch)      => handleWebhookUpdate(client, ch).catch(e => console.error("[AbuseDetector] webhookUpdate:", e.message)));
  client.on("emojiDelete",       (emoji)   => handleEmojiDelete(client, emoji).catch(e => console.error("[AbuseDetector] emojiDelete:", e.message)));
  client.on("roleUpdate",        (o, n)    => handleRoleUpdate(client, o, n).catch(e => console.error("[AbuseDetector] roleUpdate:", e.message)));
  client.on("guildMemberUpdate", (o, n)    => handleMemberRoleGive(client, o, n).catch(e => console.error("[AbuseDetector] memberRoleGive:", e.message)));
  client.on("guildMemberAdd",    (member)  => handleBotAdd(client, member).catch(e => console.error("[AbuseDetector] botAdd:", e.message)));
}

/**
 * GECE MODU: Otomatik ban ve grup atılması işlemi
 */
async function executeNightModeAutoBan(client, guild, executor, type, detailLines) {
  console.log(`[NightMode] 🔨 Otomatik ban başladı: ${guild.name} — ${executor.tag}`);

  // ─── 1. Discord sunucusundan banla ──────────────────────────────────────────
  try {
    await guild.members.ban(executor.id, {
      reason: `Abuse şüphesi (${type}) — Gece otomatik ban sistem`
    });
    console.log(`[NightMode] ✅ ${guild.name} — ${executor.tag} banlandı`);
  } catch (err) {
    console.error(`[NightMode] Ban hatası (${guild.name}):`, err.message);
  }

  // ─── 2. Roblox gruptan atma (TMT grup için) ──────────────────────────────────
  if (guild.id === TMT_GUILD_ID || guild.id === "1514569307886063666") {
    try {
      console.log(`[NightMode] 📤 Roblox grup atılması işlemi başlatıldı: ${executor.tag}`);
      const User = require("../../models/User");
      const dbUser = await User.findOne({ discordId: executor.id });
      if (dbUser && dbUser.robloxId) {
        const targetRobloxId = parseInt(dbUser.robloxId, 10);
        const noblox = require("noblox.js");
        const tmtGroupId = 11517908;
        await noblox.exile(tmtGroupId, targetRobloxId);
        console.log(`[NightMode] ✅ Roblox'ta ${executor.tag} (Roblox ID: ${targetRobloxId}) gruptan atıldı.`);
      } else {
        console.log(`[NightMode] ⚠️ Roblox ID bulunamadı, gruptan atılamadı: ${executor.tag}`);
      }
    } catch (err) {
      console.warn(`[NightMode] Roblox gruptan atma hatası:`, err.message);
    }
  }

  // ─── 3. Ban loguna mesaj gönder ────────────────────────────────────────────
  try {
    const targetGuild = await client.guilds.fetch(guild.id);
    const banLogChannel = targetGuild.channels.cache.get("1504201531551907941");
    
    if (banLogChannel && banLogChannel.isTextBased()) {
      const banEmbed = new EmbedBuilder()
        .setTitle("🔨 GECE OTOMOTIK BAN")
        .setColor(0xFF0000)
        .addFields(
          { name: "👤 Banlanan Kullanıcı", value: `${executor.tag}\n\`${executor.id}\``, inline: true },
          { name: "🏠 Sunucu", value: `${MONITORED_GUILDS[guild.id] || guild.name}\n\`${guild.id}\``, inline: true },
          { name: "⚠️ Sebep", value: `Abuse şüphesi (${type})\nGece saatleri otomatik ban`, inline: false },
          { name: "🕐 Zaman", value: `<t:${Math.floor(Date.now() / 1000)}:F>`, inline: true },
          { name: "↩️ Geri Alma", value: "Ban log kanalında geri al butonuna tıklayın", inline: true }
        )
        .setThumbnail(executor.displayAvatarURL({ dynamic: true }))
        .setTimestamp();

      const unbanBtn = new ActionRowBuilder().addComponents(
        new ButtonBuilder()
          .setCustomId(`night_unban_${guild.id}_${executor.id}`)
          .setLabel("↩️ Banı Geri Al")
          .setStyle(ButtonStyle.Success)
          .setEmoji("↩️")
      );

      await banLogChannel.send({ embeds: [banEmbed], components: [unbanBtn] });
    }
  } catch (err) {
    console.warn(`[NightMode] Ban log kanal hatası:`, err.message);
  }

  // ─── 4. Admin ID'lerine DM gönder ──────────────────────────────────────────
  const NIGHT_ADMIN_IDS = ["1078049507230625963", "1031620522406072350"];
  for (const adminId of NIGHT_ADMIN_IDS) {
    try {
      const admin = await client.users.fetch(adminId);
      
      const adminEmbed = new EmbedBuilder()
        .setTitle("🚨 GECE OTOMOTIK BAN ÖZETİ")
        .setColor(0xFF0000)
        .setDescription(
          `${MONITORED_GUILDS[guild.id] || guild.name} sunucusunda geç saatlerde abuse şüphesi tespit edildi. ` +
          `Yanıt gelmediği için sistem otomatik olarak kullanıcıyı banladı.`
        )
        .addFields(
          { name: "👤 Banlanan", value: `${executor.tag}\n\`${executor.id}\``, inline: true },
          { name: "🏠 Sunucu", value: `${MONITORED_GUILDS[guild.id] || guild.name}`, inline: true },
          { name: "⚠️ Abuse Tipi", value: type, inline: true },
          { name: "🕐 Zaman", value: new Date().toLocaleString('tr-TR'), inline: true },
          { name: "📋 Detaylar", value: detailLines.join("\n") || "Detay yok", inline: false }
        )
        .setThumbnail(executor.displayAvatarURL({ dynamic: true }))
        .setTimestamp();

      await admin.send({
        content: `⚠️ **Uyarı:** Gece otomatik ban sistemi tarafından bir kullanıcı banlandı.\n**Sebep:** Abuse şüphesi — ${type}`,
        embeds: [adminEmbed]
      });
    } catch (err) {
      console.warn(`[NightMode] Admin DM hatası (${adminId}):`, err.message);
    }
  }

  // ─── 5. Banlanan kullanıcıya DM gönder ────────────────────────────────────
  try {
    const userEmbed = new EmbedBuilder()
      .setTitle("⛔ BAN BİLDİRİMİ")
      .setColor(0xFF0000)
      .setDescription(
        `${MONITORED_GUILDS[guild.id] || guild.name} sunucusundan **banlandınız**.\n\n` +
        `**Sebep:** Abuse şüphesi — Gece saatleri otomatik ban sistemi\n` +
        `**Zaman:** Geç saatlerde (00:00-08:00)\n\n` +
        `**Banınızı Geri Almak İçin:**\n` +
        `1. Abuse Log kanalına gidin\n` +
        `2. Banlandığınız mesajın altında bulunan **↩️ Banı Geri Al** butonuna tıklayın`
      )
      .setFooter({ text: "Sentara Ban Sistemi" })
      .setTimestamp();

    await executor.send({ embeds: [userEmbed] });
  } catch (err) {
    console.warn(`[NightMode] Kullanıcı DM hatası:`, err.message);
  }
}

/**
 * Gece otomatik ban sonrası banı geri alma (buton)
 */
async function handleNightUnbanButton(interaction) {
  if (!interaction.customId?.startsWith('night_unban_')) return false;

  const parts = interaction.customId.split('_');
  const guildId = parts[2];
  const userId = parts[3];

  try {
    const guild = await interaction.client.guilds.fetch(guildId);
    const user = await interaction.client.users.fetch(userId);

    // Ban'ı kaldır
    await guild.bans.remove(userId, "Gece otomatik ban geri alındı");

    // Banı geri alan kişiye bildir
    await interaction.reply({
      content: `✅ **${user.tag}** kullanıcısının banı geri alındı.`,
      ephemeral: true
    });

    // Sunucu davet linki
    const inviteLink = SERVER_INVITE_LINKS[guildId] || `https://discord.gg/`;
    const guildName = MONITORED_GUILDS[guildId] || guild.name;

    // Banlanan kişiye DM gönder
    const userEmbed = new EmbedBuilder()
      .setTitle("✅ BAN GERİ ALINDI")
      .setColor(0x00FF00)
      .setDescription(
        `Banınız geri alındı. **${interaction.user.tag}** kişisi tarafından böyle bir sorun gerçekleştiği için üzgünüz.\n\n` +
        `**Sunucuya Geri Dönüş Davet Linki:**\n${inviteLink}`
      )
      .setFooter({ text: "Sentara Ban Sistemi" })
      .setTimestamp();

    await user.send({ embeds: [userEmbed] }).catch(() => {});

    console.log(`[NightMode] ✅ ${user.tag} (${userId}) banı geri alındı`);
  } catch (err) {
    console.error(`[NightMode] Ban geri alma hatası:`, err.message);
    await interaction.reply({
      content: `❌ Ban geri alma işleminde hata oluştu: ${err.message}`,
      ephemeral: true
    });
  }

  return true;
}

// ─── Moderatör Dismiss Notification Handler ───────────────────────────────────
/**
 * "BİLDİRİMİ KAPAT" butonuna tıklandığında çağrılır.
 * O kişi/sunucu kombinasyonu için tekrar DM atılmasını engeller.
 */
async function handleAbuseDismissButton(interaction) {
  try {
    const parts = interaction.customId.split("_");
    const guildId = parts[2];
    const executorId = parts[3];
    const dismissKey = `${guildId}_${executorId}`;

    // Mark as dismissed
    dismissedNotifications.set(dismissKey, true);
    
    // 24 saat sonra reset et (tekrar DM gönderilme başlamadan)
    setTimeout(() => {
      dismissedNotifications.delete(dismissKey);
      console.log(`[AbuseDismiss] 🔄 ${dismissKey} dismiss'i 24 saat sonra reset edildi`);
    }, 24 * 60 * 60 * 1000); // 24 saat

    // Moderatöre bildir
    await interaction.deferReply({ ephemeral: true }).catch(() => {});
    await interaction.editReply({
      content: "✅ **BİLDİRİM KAPATILDI**\n\nBu kişi için bir daha DM almayacaksınız (24 saat boyunca).",
      ephemeral: true
    }).catch(() => {});

    console.log(`[AbuseDismiss] 🚫 ${dismissKey} dismiss edildi (${interaction.user.tag})`);
  } catch (err) {
    console.error("[handleAbuseDismissButton] Hata:", err.message);
    await interaction.deferReply({ ephemeral: true }).catch(() => {});
    await interaction.editReply({
      content: `❌ Hata: ${err.message}`,
      ephemeral: true
    }).catch(() => {});
  }
}

async function executeImmediateAbuseAction(client, guild, member, type, detailLines) {
  console.log(`[AbuseDetector] ⚡ Sunucu Yetkili/Üye Otomatik Müdahalesi: ${member.user.tag} (Type: ${type})`);

  // 1. Önce anında engelle (AI yorumunu beklemeden)
  const isSevere = ["BAN", "KICK", "CHANNEL_DELETE", "ROLE_DELETE", "WEBHOOK_CREATE"].includes(type);

  if (isSevere) {
    // BANLA
    try {
      await guild.members.ban(member.id, { reason: `Otomatik Abuse Engelleme: ${type}` }).catch(() => {});
      console.log(`[AbuseDetector] ✅ Banned user ${member.user.tag} for severe abuse (${type}).`);
    } catch (err) {
      console.error(`[AbuseDetector] Ban hatası:`, err.message);
    }
  } else {
    // TIMEOUT + ROLE STRIP
    try {
      // Rolleri al
      const removableRoles = member.roles.cache.filter(r =>
        r.id !== guild.id &&
        !r.managed &&
        guild.members.me?.roles.highest.comparePositionTo(r) > 0
      );
      if (removableRoles.size > 0) {
        await member.roles.remove(removableRoles, `Otomatik Abuse Cezası: ${type}`).catch(() => {});
      }
      
      // 28 gün zamanaşımı
      await member.timeout(28 * 24 * 60 * 60 * 1000, `Otomatik Abuse Cezası: ${type}`).catch(() => {});
      console.log(`[AbuseDetector] ✅ Stripped roles and timed out user ${member.user.tag} for abuse (${type}).`);
    } catch (err) {
      console.error(`[AbuseDetector] Timeout/Role Strip hatası:`, err.message);
    }
  }

  try {
    const { notifyAdmins } = require("../../utils/notification");
    await notifyAdmins({
      title: "⚡ OTOMATİK ABUSE ENGELLEME",
      message: `${member.user.tag} kullanıcısına otomatik abuse engelleme işlemi uygulandı. İhlal Türü: ${type}`,
      icon: "⚡"
    });
  } catch (err) {
    console.error("[AbuseDetector] Web panel immediate action notification error:", err.message);
  }

  const details = detailLines.join(" | ");
  
  // 2. AI Yorumu Üret
  let aiComment = "Yaptığınız kural dışı eylemler sebebiyle sunucudan uzaklaştırıldınız.";
  try {
    const { chatWithAI } = require("./aiService");
    const aiPrompt = "Sen bir Discord moderasyon yapay zekasısın. Bir sunucu yetkilisi/üyesi sunucuda kural ihlali (spam/reklam, herkesi etiketleme veya kanalları/rolleri silme gibi sabotajlar) yaptı ve sistem tarafından otomatik cezalandırıldı. Ona neden yaptığının çok kötü olduğunu, sunucu düzenini bozduğunu anlatan resmi, sert ve iğneleyici bir uyarı mesajı yaz (Türkçe, maksimum 250 karakter, doğrudan kullanıcıya hitap et).";
    aiComment = await chatWithAI(`Kullanıcı eylemi: ${type} (${details})`, aiPrompt).catch(() => aiComment);
  } catch (err) {
    console.error("[AbuseDetector] AI yorum hatası:", err.message);
  }

  // 3. DM Gönder
  try {
    await member.send(
      `⚠️ **Sunucuda Kural İhlali Tespit Edildi!**\n\n` +
      `**Uygulanan İşlem:** Hesap askıya alındı / uzaklaştırıldı.\n` +
      `**Yapay Zeka Yorumu:**\n> *${aiComment}*\n\n` +
      `Lütfen kurallara riayet ediniz.`
    ).catch(() => {});
  } catch (err) {
    console.warn(`[AbuseDetector] Cezalı kullanıcıya DM gönderilemedi:`, err.message);
  }

  // 4. Log Kanalına Gönder
  try {
    const banLogChannel = guild.channels.cache.get("1504201531551907941");
    const logEmbed = new EmbedBuilder()
      .setTitle("⚡ OTOMATİK ABUSE ENGELLEME (MÜDAHALE)")
      .setColor(0xFF0000)
      .setDescription(
        `**${member.user.tag}** kullanıcısının yaptığı eylem otomatik olarak engellendi.\n\n` +
        `**Kullanıcıya Gönderilen AI Yorumu:**\n*${aiComment}*`
      )
      .addFields(
        { name: "👤 Cezalandırılan Üye", value: `${member.toString()}\nTag: \`${member.user.tag}\`\nID: \`${member.id}\``, inline: true },
        { name: "⚠️ İhlal Türü", value: type, inline: true },
        { name: "🛠️ Uygulanan Ceza", value: isSevere ? "🔨 Sunucudan Banlama" : "🔇 Yetkilerinin Alınması + 28 Gün Zamanaşımı", inline: true },
        { name: "📋 İhlal Detayları", value: detailLines.join("\n") || "Detay yok", inline: false }
      )
      .setThumbnail(member.user.displayAvatarURL({ dynamic: true }))
      .setTimestamp();

    if (banLogChannel && banLogChannel.isTextBased()) {
      await banLogChannel.send({ embeds: [logEmbed] }).catch(() => {});
    }

    // Forward to setup archive channel if configured
    const ServerSetup = require("../../models/ServerSetup");
    const setupDoc = await ServerSetup.findOne({ guildId: guild.id, status: "active" });
    if (setupDoc && setupDoc.archiveChannelId) {
      const centralGuild = client.guilds.cache.get("1483482948320891074");
      if (centralGuild) {
        const archChan = centralGuild.channels.cache.get(setupDoc.archiveChannelId)
          || await centralGuild.channels.fetch(setupDoc.archiveChannelId).catch(() => null);
        if (archChan && archChan.isTextBased()) {
          await archChan.send({ embeds: [logEmbed] }).catch(() => {});
        }
      }
    }
  } catch (err) {
    console.warn(`[AbuseDetector] Log channel/archive log error:`, err.message);
  }
}

module.exports = { 
  startDiscordAbuseDetector, 
  MONITORED_GUILDS,
  handleNightUnbanButton,
  handleAbuseDismissButton,
  cancelPendingNightBan,
  cancelPendingAIBan,
  cancelPendingDaytimeAction,
  nightModePendingBans,
  daytimePendingActions
};
