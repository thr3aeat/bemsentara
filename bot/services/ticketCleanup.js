/**
 * Ticket Cleanup Servisi
 * Kapatılan ticketları izler — 5 dakika içinde yeniden açılmazsa
 * kanalı siler ve log kanalına bildirim gönderir.
 *
 * Ayrıca: Yetkili cevap vermiş ama kullanıcı 1 saat yanıt vermemişse
 * kullanıcıya DM uyarısı gönderir. 5 dk içinde yanıt gelmezse kapatır.
 */

const { EmbedBuilder } = require("discord.js");
const { TARGET_GUILD_ID, TICKET_LOG_CHANNEL_ID } = require("../../config");
const { getDiscordClient } = require("../discordClient");
const CLEANUP_DELAY_MS    = 30 * 24 * 60 * 60 * 1000; // Kapalı ticketler 30 gün saklanır, yeniden açılmazsa silinir
const CHECK_INTERVAL_MS   = 30 * 1000;        // 30 saniyede bir kontrol
const INACTIVITY_CHECK_MS = 5 * 60 * 1000;   // İnaktivite 5 dk'da bir kontrol
const INACTIVITY_WARN_MS  = 60 * 60 * 1000;  // 1 saat cevap yok → uyar
const INACTIVITY_CLOSE_MS = 5 * 60 * 1000;   // Uyarıdan 5 dk sonra kapat

// ticketId → setTimeout handle
const pendingDeletions = new Map();
// ticketId → { warnedAt: Date, lastHumanMessageId: string, closeHandle: Timeout|null }
// Kapatma zamanlayıcısı bittikten sonra da kayıt tutulur: aynı mesaj için tekrar uyarı atılmaz.
const inactivityWarnings = new Map();

let checkInterval = null;
let inactivityInterval = null;

/**
 * Bot hazır olduğunda çağrılır — periyodik kontrol başlatır.
 */
function startCleanupScheduler() {
  if (inactivityInterval) return;
  inactivityInterval = setInterval(runInactivityCheck, INACTIVITY_CHECK_MS);
  console.log("[ticketCleanup] İnaktivite zamanlayıcısı başlatıldı; ticket kanalları kalıcı olarak korunuyor.");
}

/**
 * Ticket kapatıldığında çağrılır.
 * 5 dakika sonra silinmek üzere kuyruğa alır.
 * @param {string} ticketId
 */
function scheduleTicketDeletion(ticketId) {
  console.log(`[ticketCleanup] ${ticketId} → kanal korunuyor; otomatik silme devre dışı.`);
  return false;
}

/**
 * Ticket yeniden açıldığında çağrılır — silme işlemini iptal eder.
 * @param {string} ticketId
 */
function cancelTicketDeletion(ticketId) {
  if (pendingDeletions.has(ticketId)) {
    clearTimeout(pendingDeletions.get(ticketId));
    pendingDeletions.delete(ticketId);
    console.log(`[ticketCleanup] ${ticketId} → silme iptal edildi (yeniden açıldı).`);
  }
  // İnaktivite uyarısı da iptal et
  cancelInactivityWarning(ticketId);
}

/**
 * İnaktivite uyarısını iptal et (kullanıcı cevap verdi)
 */
function cancelInactivityWarning(ticketId) {
  const w = inactivityWarnings.get(ticketId);
  if (w) {
    clearTimeout(w.closeHandle);
    inactivityWarnings.delete(ticketId);
  }
}

function getLatestHumanMessage(messages) {
  if (!messages) return null;
  const values = typeof messages.values === 'function'
    ? Array.from(messages.values())
    : Array.isArray(messages) ? messages : [];

  return values
    .filter(message => !message?.author?.bot)
    .sort((a, b) => (b.createdTimestamp || b.createdAt?.getTime?.() || 0) - (a.createdTimestamp || a.createdAt?.getTime?.() || 0))[0] || null;
}

/**
 * Açık ticketlarda inaktivite kontrolü (Rate limit korumasıyla)
 * Kural: Son mesaj yetkiliden geldiyse ve üzerinden 1 saat geçtiyse → kullanıcıya DM uyarısı
 */
async function runInactivityCheck() {
  const Ticket = require("../../models/Ticket");
  const client = getDiscordClient();
  if (!client?.isReady()) return;

  const now = Date.now();
  const warnCutoff = new Date(now - INACTIVITY_WARN_MS); // 1 saat önce

  try {
    const openTickets = await Ticket.find({ status: "open" }).catch(err => {
      console.error('[ticketCleanup] Ticket fetch error in runInactivityCheck:', err.message);
      return [];
    });

    if (openTickets.length === 0) return;

    // ── Rate limiting: Sequential processing (max 3 concurrent) ──────────────
    const batchSize = 3;
    for (let i = 0; i < openTickets.length; i += batchSize) {
      const batch = openTickets.slice(i, i + batchSize);
      
      await Promise.all(
        batch.map(ticket => processInactivityCheck(ticket, client, warnCutoff).catch(err => {
          console.warn(`[ticketCleanup] Inactivity check error for ${ticket.ticketId}:`, err.message);
        }))
      );
      
      // Delay between batches to avoid rate limits
      if (i + batchSize < openTickets.length) {
        await new Promise(resolve => setTimeout(resolve, 500));
      }
    }
  } catch (err) {
    console.error("[ticketCleanup] runInactivityCheck error:", err.message);
  }
}

/**
 * Single ticket inactivity check
 */
async function processInactivityCheck(ticket, client, warnCutoff) {
  const Ticket = require("../../models/Ticket");

  // TMT: "ticketiniz uzun süredir açık" uyarısı / otomatik kapatma yok.
  if (require("./tmtTicketConfig").isTmtTicket(ticket)) return;

  // Kapatma zamanlayıcısı zaten çalışıyor mu?
  const previousWarning = inactivityWarnings.get(ticket.ticketId);
  if (previousWarning?.closeHandle) return;
  
  // Kanalı silinmiş mi?
  if (!ticket.channelId || ticket.channelDeleted) return;

  try {
    const guildId = ticket.guildId || TARGET_GUILD_ID;
    const guild = await client.guilds.fetch(guildId).catch(err => {
      console.debug(`[ticketCleanup] Guild ${guildId} not found:`, err.code);
      return null;
    });
    
    if (!guild) return;

    const channel = await guild.channels.fetch(ticket.channelId).catch(async err => {
      if (err?.code === 10003 || err?.code === 50001 || err?.status === 404) {
        ticket.channelDeleted = true;
        ticket.channelDeletedAt = new Date();
        await ticket.save().catch(() => {});
        console.log(`[ticketCleanup] Ticket ${ticket.ticketId} channel was deleted externally. Marked in DB.`);
      } else {
        console.debug(`[ticketCleanup] Channel ${ticket.channelId} fetch error:`, err?.message || err?.code);
      }
      return null;
    });
    
    if (!channel?.isTextBased?.()) return;

    // Son 25 mesajı çek (bot mesajları birikse bile son insan mesajı kaçmasın)
    const messages = await channel.messages.fetch({ limit: 25 }).catch(async err => {
      if (err?.code === 10003 || err?.code === 50001 || err?.code === 50013 || err?.status === 404) {
        ticket.channelDeleted = true;
        ticket.channelDeletedAt = new Date();
        await ticket.save().catch(() => {});
        console.log(`[ticketCleanup] Ticket ${ticket.ticketId} channel is inaccessible/missing permissions (${err?.code || err?.status}). Marked in DB.`);
      } else {
        console.debug(`[ticketCleanup] Message fetch error for ${ticket.ticketId}:`, err?.message || err?.code || err);
      }
      return null;
    });
    
    if (!messages || messages.size === 0) return;

    const lastMsg = getLatestHumanMessage(messages);
    if (!lastMsg) return;

    // Son mesaj kullanıcıdan mı geldi? → İnaktivite yok
    if (lastMsg.author?.id === ticket.userId) return;
    
    // 1 saat geçmedi mi? → Henüz uyar verme
    const lastMessageAt = lastMsg.createdAt || new Date(lastMsg.createdTimestamp);
    if (lastMessageAt > warnCutoff) return;

    // Bu mesaj için zaten uyarı gönderildiyse tekrar uyarma (spam önleme)
    if (previousWarning?.lastHumanMessageId === lastMsg.id) return;

    // ── 1 saat geçmiş, son mesaj yetkiliden — uyar ───────────────────────────
    console.log(`[ticketCleanup] ${ticket.ticketId} → inaktivite uyarısı gönderiliyor`);

    // Kullanıcıya DM
    try {
      const user = await client.users.fetch(ticket.userId).catch(err => {
        console.warn(`[ticketCleanup] User ${ticket.userId} not found:`, err.code);
        return null;
      });
      
      if (!user) return;

      const { GUILD2_ID } = require("../../config");
      const serverName = guildId === GUILD2_ID ? "Eko Yıldız" : "BEM Sentara";

      await user.send(
        `📬 **Ticket Uyarısı — ${ticket.ticketId}**\n\n` +
        `Lütfen **${serverName}** sunucusundaki ticket'ınıza bakın!\n` +
        `Yetkili size cevap verdi ancak henüz yanıtlamadınız.\n\n` +
        `⚠️ **5 dakika içinde yanıt vermezseniz ticket otomatik kapatılacak.**\n\n` +
        `Ticket kanalınız: https://discord.com/channels/${guildId}/${ticket.channelId}`
      ).catch(err => {
        console.warn(`[ticketCleanup] Cannot send DM to ${ticket.userId}:`, err.code);
      });
    } catch (dmErr) {
      console.warn(`[ticketCleanup] DM process error for ${ticket.userId}:`, dmErr.message);
    }

    // Kanala da bildirim
    await channel.send(
      `<@${ticket.userId}> ⏰ 1 saattir yanıt bekleniyor. **5 dakika içinde yanıt gelmezse ticket kapatılacak.**`
    ).catch(() => {});

    // 5 dakika sonra kapat
    const closeHandle = setTimeout(() => {
      closeInactiveTicket(ticket, guild, client, lastMsg).catch(err => {
        console.error(`[ticketCleanup] ${ticket.ticketId} → inaktivite kapatma hatası:`, err.message);
      }).finally(() => {
        const w = inactivityWarnings.get(ticket.ticketId);
        if (w?.closeHandle === closeHandle) w.closeHandle = null;
      });
    }, INACTIVITY_CLOSE_MS);

    inactivityWarnings.set(ticket.ticketId, {
      warnedAt: new Date(),
      lastHumanMessageId: lastMsg.id,
      closeHandle,
    });

  } catch (err) {
    console.warn(`[ticketCleanup] inaktivite kontrol hatası (${ticket.ticketId}):`, err.message);
  }
}

/**
 * Uyarıdan 5 dk sonra çalışır: kullanıcı hâlâ yanıt vermediyse ticket'ı kapatır.
 */
async function closeInactiveTicket(ticket, guild, client, lastMsg) {
  const Ticket = require("../../models/Ticket");

  // Hâlâ açık mı kontrol et
  const fresh = await Ticket.findOne({ ticketId: ticket.ticketId }).catch(() => null);
  if (!fresh || fresh.status !== "open") {
    inactivityWarnings.delete(ticket.ticketId);
    return;
  }

  // Son mesaj hâlâ yetkiliden mi?
  try {
    const ch = await guild.channels.fetch(ticket.channelId).catch(() => null);
    if (ch?.isTextBased()) {
      const msgs = await ch.messages.fetch({ limit: 25 }).catch(() => null);
      if (msgs) {
        const last = getLatestHumanMessage(msgs);
        // Uyarıdan sonra herhangi bir insan yanıtı geldiyse eski zamanlayıcıyla kapatma.
        if (!last || last.id !== lastMsg.id) return;
      }
    }
  } catch (_) {}

  // Ticket'ı kapat
  fresh.status = "closed";
  fresh.closedAt = new Date();
  fresh.closeReason = "İnaktivite — kullanıcı 1 saat yanıt vermedi";
  fresh.closedBy = "system";
  fresh.closedByName = "Sistem";
  await fresh.save();

  // Kullanıcıya DM
  try {
    const user2 = await client.users.fetch(ticket.userId);
    await user2.send(
      `🔒 **Ticket'ınız Kapatıldı — ${ticket.ticketId}**\n\n` +
      `5 dakika içinde yanıt vermediğiniz için ticket otomatik kapatıldı.\n` +
      `İstediğiniz zaman yeni bir destek talebi açabilirsiniz.`
    ).catch(() => {});
  } catch (_) {}

  // Kanala bildirim + 5dk sonra sil
  try {
    const ch = await guild.channels.fetch(ticket.channelId).catch(() => null);
    if (ch) {
      await ch.send("🔒 Ticket inaktivite nedeniyle kapatıldı ve Kapatılan Ticketler kategorisine taşındı.").catch(() => {});
      await require('./closedTicketArchive').archiveClosedTicket(ch, fresh);
    }
  } catch (_) {}

  inactivityWarnings.delete(ticket.ticketId);

  // Telegram köprüsündeki aktif eskalasyonu da temizle
  try { require('./ekoAITicketService').clearEscalation(ticket.ticketId); } catch (_) {}

  console.log(`[ticketCleanup] ${ticket.ticketId} → inaktivite ile kapatıldı`);
}

/**
 * Periyodik kontrol — restart sonrası bellekte olmayan eski kapalı ticketları yakalar.
 */
async function runCleanupCheck() {
  const Ticket = require("../../models/Ticket");
  const { GUILD2_ID } = require("../../config");
  const now = Date.now();
  const cutoff = new Date(now - CLEANUP_DELAY_MS);

  try {
    const closedTickets = await Ticket.find({ status: "closed" });

    for (const ticket of closedTickets) {
      // Kanal zaten silinmişse atla
      if (!ticket.channelId || ticket.channelDeleted) continue;

      // Eko Yıldız ticketları hiç silinmez — channelDeleted: true olarak işaretle ve atla
      if (ticket.guildId === GUILD2_ID) {
        ticket.channelDeleted = true;
        ticket.channelDeletedAt = ticket.channelDeletedAt || new Date();
        await ticket.save().catch(() => {});
        continue;
      }

      // Bellekte zaten kuyruktaysa atla (setTimeout zaten çalışıyor)
      if (pendingDeletions.has(ticket.ticketId)) continue;

      // 5 dakikadan önce kapandıysa atla
      const closedAt = ticket.closedAt ? new Date(ticket.closedAt) : null;
      if (!closedAt || closedAt > cutoff) continue;

      // 5 dakika geçmiş, bellekte kuyruk yok → hemen sil
      console.log(`[ticketCleanup] ${ticket.ticketId} → periyodik kontrol ile siliniyor.`);
      deleteTicketChannel(ticket.ticketId);
    }
  } catch (err) {
    console.warn("[ticketCleanup] Periyodik kontrol hatası:", err.message);
  }
}

/**
 * Ticket kanalını siler ve log kanalına bildirim gönderir.
 * @param {string} ticketId
 */
async function deleteTicketChannel(ticketId) {
  const Ticket = require("../../models/Ticket");
  const client = getDiscordClient();
  const { TARGET_GUILD_ID, GUILD2_ID } = require("../../config");

  if (!client?.isReady()) {
    console.warn(`[ticketCleanup] ${ticketId} → bot hazır değil, silme ertelendi.`);
    setTimeout(() => deleteTicketChannel(ticketId), 60_000);
    return;
  }

  try {
    const ticket = await Ticket.findOne({ ticketId }).catch(err => {
      console.error(`[ticketCleanup] DB error for ${ticketId}:`, err.message);
      return null;
    });
    
    if (!ticket) {
      console.log(`[ticketCleanup] ${ticketId} → DB'de bulunamadı`);
      return;
    }

    if (ticket.guildId === GUILD2_ID) {
      console.log(`[ticketCleanup] ${ticketId} is an Eko Yıldız ticket. Skipping deletion (archived instead).`);
      return;
    }
    
    if (ticket.status === "open") {
      console.log(`[ticketCleanup] ${ticketId} → yeniden açılmış, silme iptal.`);
      return;
    }
    if (ticket.channelDeleted) {
      console.log(`[ticketCleanup] ${ticketId} → zaten silinmiş olarak işaretlenmiş`);
      return;
    }

    // Ticket'ın hangi sunucuda olduğunu belirle
    const guildId = ticket.guildId || TARGET_GUILD_ID;
    const guild = await client.guilds.fetch(guildId).catch(err => {
      console.error(`[ticketCleanup] Guild ${guildId} bulunamadı:`, err.code);
      return null;
    });
    
    if (!guild) {
      console.error(`[ticketCleanup] ${ticketId} → Guild fetch başarısız`);
      return;
    }

    // Kanalı sil
    let channelDeleted = false;
    if (ticket.channelId) {
      try {
        const channel = await guild.channels.fetch(ticket.channelId).catch(() => null);
        if (channel) {
          await channel.delete(`Ticket ${ticketId} — 2 dakika içinde yeniden açılmadı`);
          channelDeleted = true;
          console.log(`[ticketCleanup] ${ticketId} → kanal silindi.`);
        } else {
          console.log(`[ticketCleanup] ${ticketId} → kanal bulunamadı (zaten silinmiş olabilir)`);
        }
      } catch (chErr) {
        console.error(`[ticketCleanup] ${ticketId} → Kanal silme hatası:`, chErr.code, chErr.message);
        // Devam et - yine de DB'de işaretle
      }
    }

    if (ticket.userChannelId) {
      try {
        const userChannel = await guild.channels.fetch(ticket.userChannelId).catch(() => null);
        if (userChannel) {
          await userChannel.delete(`Ticket ${ticketId} — 2 dakika içinde yeniden açılmadı`);
          console.log(`[ticketCleanup] ${ticketId} → kullanıcı özel e-posta kanalı da silindi.`);
        }
      } catch (chErr) {
        console.error(`[ticketCleanup] ${ticketId} → Kullanıcı kanalı silme hatası:`, chErr.message);
      }
    }

    // Ticket'ı güncelle
    ticket.channelDeleted = true;
    ticket.channelDeletedAt = new Date();
    await ticket.save().catch(err => {
      console.error(`[ticketCleanup] ${ticketId} → Save hatası:`, err.message);
    });

    // Log kanalına bildirim gönder
    const { TICKET_LOG_CHANNEL_ID, GUILD2_TICKET_LOG_ID } = require("../../config");
    const logChannelId = (guildId === GUILD2_ID && GUILD2_TICKET_LOG_ID)
      ? GUILD2_TICKET_LOG_ID
      : TICKET_LOG_CHANNEL_ID;

    if (logChannelId) {
      const logChannel = await guild.channels.fetch(logChannelId).catch(() => null);
      if (logChannel?.isSendable()) {
        const embed = new EmbedBuilder()
          .setColor(0x6b7280)
          .setTitle("🗑️ Ticket Kanalı Silindi")
          .addFields(
            { name: "Ticket ID",    value: `\`${ticket.ticketId}\``,                          inline: true },
            { name: "Açan",         value: `<@${ticket.userId}>`,                              inline: true },
            { name: "Kapatan",      value: ticket.closedBy ? `<@${ticket.closedBy}>` : ticket.closedByName || "—", inline: true },
            { name: "Konu",         value: ticket.subject || "—",                              inline: false },
            { name: "Kapanış Sebebi", value: ticket.closeReason || "Belirtilmedi",             inline: false },
            { name: "Kapatılma",    value: ticket.closedAt ? `<t:${Math.floor(new Date(ticket.closedAt).getTime() / 1000)}:R>` : "—", inline: true },
            { name: "Kanal Silindi", value: `<t:${Math.floor(Date.now() / 1000)}:R>`,          inline: true },
          )
          .setDescription("Ticket 5 dakika içinde yeniden açılmadığı için kanal otomatik silindi.")
          .setFooter({ text: "Sentara • Otomatik Temizlik" })
          .setTimestamp();

        await logChannel.send({ embeds: [embed] });
      }
    }
  } catch (err) {
    console.error(`[ticketCleanup] ${ticketId} silinirken hata:`, err.message);
  }
}

module.exports = {
  startCleanupScheduler,
  scheduleTicketDeletion,
  cancelTicketDeletion,
  cancelInactivityWarning,
  getLatestHumanMessage,
  runInactivityCheck,
};
