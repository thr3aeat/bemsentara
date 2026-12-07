const config = require("../../config");
const { postTMTRules } = require("./tmtRulesService");
const { ensureTMTAutoMod } = require("./tmtAutomodService");

/**
 * Checks if TMT rule channels have the required rules, and if not, posts them.
 * Also ensures the Honeypot channel has the persistent warning message.
 */
const REPOST_COOLDOWN_MS = 12 * 60 * 60 * 1000;

/** Kuralların yeniden gönderimini tüm kopyalar arasında 12 saatte bire sınırla (Mongo kilidi). */
async function claimRepost() {
  try {
    const mongoose = require("mongoose");
    const db = mongoose.connection?.readyState === 1 ? mongoose.connection.db : null;
    if (!db) return false;
    const now = new Date();
    const res = await db.collection("tmt_rules_meta").findOneAndUpdate(
      { _id: "repost", $or: [{ at: { $lt: new Date(now.getTime() - REPOST_COOLDOWN_MS) } }, { at: { $exists: false } }] },
      { $set: { at: now } },
      { upsert: true, returnDocument: "after" }
    ).catch((err) => (err && err.code === 11000 ? null : Promise.reject(err)));
    return !!res;
  } catch (err) {
    console.warn("[TMT Rules] yeniden gönderim kilidi alınamadı:", err.message);
    return false;
  }
}

async function ensureTMTRules(client) {
  try {
    const { TMT_GUILD_ID, TMT_RULES_CHANNEL_ID, TMT_AUTOMOD_RULES_CHANNEL_ID } = config;
    const guild = await client.guilds.fetch(TMT_GUILD_ID).catch(() => null);
    if (!guild) return; // TMT guild bulunamadıysa çık
    let autoModSynced = false;

    // 1. Kurallar ve Otomod Kuralları
    if (TMT_RULES_CHANNEL_ID && TMT_AUTOMOD_RULES_CHANNEL_ID) {
      const rulesChannel = await guild.channels.fetch(TMT_RULES_CHANNEL_ID).catch(() => null);
      if (rulesChannel) {
        // Yalnızca botun kendi V2 kural mesajları sayılır. Kanala başkasının yazdığı mesajlar,
        // sabitleme bildirimleri vb. artık kanalın silinip kuralların yeniden atılmasına yol AÇMAZ.
        // Yeniden gönderim yalnızca botun kural mesajları eksik/fazlaysa yapılır ve 12 saatte en fazla bir kez.
        const { RULES_MESSAGE_COUNTS } = require("./tmtRulesService");
        const automodChannel = await guild.channels.fetch(TMT_AUTOMOD_RULES_CHANNEL_ID).catch(() => null);
        const countV2 = async (ch) => {
          const msgs = ch && await ch.messages.fetch({ limit: 100 }).catch(() => null);
          if (!msgs) return -1;
          return msgs.filter(m => m.author.id === client.user.id && m.flags?.has?.(32768)).size;
        };
        const rulesCount = await countV2(rulesChannel);
        const automodCount = await countV2(automodChannel);
        const broken = rulesCount !== -1 && automodCount !== -1 &&
          (rulesCount !== RULES_MESSAGE_COUNTS.rules || automodCount !== RULES_MESSAGE_COUNTS.automod);
        if (broken && await claimRepost()) {
          console.log(`[TMT Rules] Botun kural mesajları eksik/fazla (${rulesCount}/${automodCount}), V2 kurallar yeniden gönderiliyor...`);
          await postTMTRules(client, { clear: true }); // ensureTMTAutoMod'u da çalıştırır
          autoModSynced = true;
        } else if (broken) {
          console.log(`[TMT Rules] Kural mesajları farklı (${rulesCount}/${automodCount}) ama son 12 saatte zaten yeniden gönderildi; dokunulmadı.`);
        } else if (automodChannel) {
          // Kanal düzgünse otomod açıklamalarını yerinde güncelle (ceza metinleri vb. değiştiğinde)
          const { syncAutomodRulesInPlace } = require("./tmtRulesService");
          await syncAutomodRulesInPlace(automodChannel, client.user.id);
        }
      }
    }

    // Discord'daki AutoMod kurallarını her açılışta koddaki listelerle senkronize et.
    // Önceden yalnızca kural kanalları bozulunca çalışıyordu; bu yüzden kaldırılan "*am*" kalıbı
    // canlı kuralda kalıp "Selamün aleyküm" gibi mesajları engellemeye devam ediyordu.
    if (!autoModSynced) await ensureTMTAutoMod(client);

    // 2. Honeypot paneli (Components V2, görsel + "Yasaklananlar: N" butonu)
    await require("./tmtHoneypotService").ensureHoneypotPanel(client);
  } catch (error) {
    console.error("❌ ensureTMTRules çalıştırılırken hata:", error);
  }
}

module.exports = {
  ensureTMTRules
};
