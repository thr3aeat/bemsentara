'use strict';

/**
 * TMT ticket arşivi: ticket kanalları silinse bile konuşmalar sitedeki yönetim panelinde okunabilsin.
 *
 *  - Ticket kanalına yazılan her mesaj anında Mongo'ya kaydedilir (bot mesajları dahil).
 *  - Ticket kapanırken kanalın tüm geçmişi bir kez daha eksiksiz çekilir.
 *  - Açılışta, kanalı hâlâ duran ve henüz arşivlenmemiş TMT ticketleri bir kez arşive alınır.
 *
 * Koleksiyonlar: tmt_ticket_archive (ticket bilgisi), tmt_ticket_archive_msgs (mesajlar)
 */

const config = require('../../config');

const META = 'tmt_ticket_archive';
const MSGS = 'tmt_ticket_archive_msgs';
const MAX_HISTORY = 5000;

let indexesReady = false;
function db() {
  const mongoose = require('mongoose');
  const c = mongoose.connection;
  if (!c || c.readyState !== 1 || !c.db) return null;
  if (!indexesReady) {
    indexesReady = true;
    c.db.collection(MSGS).createIndex({ ticketId: 1, at: 1 }).catch(() => { indexesReady = false; });
    c.db.collection(META).createIndex({ lastActivityAt: -1 }).catch(() => {});
    c.db.collection(META).createIndex({ category: 1 }).catch(() => {});
  }
  return c.db;
}

const isTmtGuild = (id) => Boolean(id) && String(id) === String(config.TMT_GUILD_ID);

/** Components V2 / embed içindeki metinleri düz yazıya çevir. */
function collectText(raw, out) {
  if (!raw || typeof raw !== 'object') return;
  if (Array.isArray(raw)) { raw.forEach((x) => collectText(x, out)); return; }
  if (raw.type === 10 && raw.content) out.push(String(raw.content)); // TextDisplay
  if (raw.components) collectText(raw.components, out);
  if (raw.accessory) collectText(raw.accessory, out);
}

function serialize(message, ticketId) {
  const parts = [];
  if (message.content) parts.push(message.content);
  for (const e of message.embeds || []) {
    const t = [e.title, e.description, ...(e.fields || []).map((f) => `**${f.name}**\n${f.value}`)].filter(Boolean).join('\n');
    if (t) parts.push(t);
  }
  try {
    const comps = (message.components || []).map((c) => (typeof c.toJSON === 'function' ? c.toJSON() : c));
    const texts = [];
    collectText(comps, texts);
    if (texts.length) parts.push(texts.join('\n'));
  } catch (_) {}

  const author = message.author || {};
  return {
    _id: message.id,
    ticketId,
    at: new Date(message.createdTimestamp || Date.now()),
    authorId: author.id || null,
    authorName: message.member?.displayName || author.globalName || author.username || 'Bilinmiyor',
    avatar: typeof author.displayAvatarURL === 'function' ? author.displayAvatarURL({ size: 64, extension: 'png' }) : null,
    bot: Boolean(author.bot),
    webhook: Boolean(message.webhookId),
    content: parts.join('\n\n').slice(0, 8000),
    attachments: [...(message.attachments?.values?.() || [])].slice(0, 10).map((a) => ({
      name: a.name, url: a.url, contentType: a.contentType || null, size: a.size || 0,
    })),
  };
}

function metaFromTicket(ticket, channel) {
  return {
    ticketId: ticket.ticketId,
    guildId: ticket.guildId || null,
    channelId: ticket.channelId || channel?.id || null,
    channelName: channel?.name || ticket.channelName || null,
    userId: ticket.userId || null,
    userName: ticket.username || ticket.userTag || ticket.userName || null,
    category: ticket.category || null,
    subject: ticket.subject || null,
    description: ticket.description || null,
    status: ticket.status || 'open',
    source: ticket.source || 'discord',
    createdAt: ticket.createdAt ? new Date(ticket.createdAt) : null,
    closedAt: ticket.closedAt ? new Date(ticket.closedAt) : null,
    closedBy: ticket.closedBy || null,
    closedByName: ticket.closedByName || null,
    closeReason: ticket.closeReason || null,
    claimedBy: ticket.claimedBy || null,
    claimedByName: ticket.claimedByName || null,
    ratingScore: ticket.ratingScore ?? null,
    ratingNote: ticket.ratingNote || null,
  };
}

async function findTicketByChannel(channelId) {
  const Ticket = require('../../models/Ticket');
  return Ticket.findOne({ channelId }).catch(() => null);
}

/** Bir ticketin bilgisini arşivde güncelle (mesajlara dokunmaz). */
async function upsertMeta(ticket, channel, extra = {}) {
  const d = db();
  if (!d || !ticket?.ticketId) return;
  const meta = metaFromTicket(ticket, channel);
  if (!meta.channelName) delete meta.channelName;
  await d.collection(META).updateOne(
    { _id: ticket.ticketId },
    { $set: { ...meta, ...extra, updatedAt: new Date() }, $setOnInsert: { archivedAt: new Date() } },
    { upsert: true }
  );
}

async function countMessages(ticketId) {
  const d = db();
  if (!d) return 0;
  return d.collection(MSGS).countDocuments({ ticketId });
}

/** Mesaj işleyicisinden çağrılır: TMT ticket kanalındaki mesajı arşive yazar. */
async function recordMessage(message) {
  if (!message.guild || !isTmtGuild(message.guild.id)) return;
  const d = db();
  if (!d) return;
  const ticket = await findTicketByChannel(message.channel.id);
  if (!ticket) return;
  const doc = serialize(message, ticket.ticketId);
  await d.collection(MSGS).updateOne({ _id: doc._id }, { $set: doc }, { upsert: true });
  await upsertMeta(ticket, message.channel, { lastActivityAt: doc.at });
}

/** Kanalın tüm geçmişini çekip arşive yazar. */
async function syncChannel(ticket, channel) {
  const d = db();
  if (!d || !ticket?.ticketId || !channel?.messages) return 0;
  let before;
  let total = 0;
  let last = null;
  while (total < MAX_HISTORY) {
    const batch = await channel.messages.fetch({ limit: 100, ...(before ? { before } : {}) }).catch(() => null);
    if (!batch || !batch.size) break;
    const ops = [];
    for (const m of batch.values()) {
      const doc = serialize(m, ticket.ticketId);
      ops.push({ updateOne: { filter: { _id: doc._id }, update: { $set: doc }, upsert: true } });
      if (!last || doc.at > last) last = doc.at;
    }
    if (ops.length) await d.collection(MSGS).bulkWrite(ops, { ordered: false }).catch((err) => console.warn('[TMT Arşiv] yazma:', err.message));
    total += batch.size;
    before = batch.last().id;
    if (batch.size < 100) break;
  }
  await upsertMeta(ticket, channel, { syncedAt: new Date(), ...(last ? { lastActivityAt: last } : {}) });
  return total;
}

/** Ticket kapanırken çağrılır. */
async function archiveOnClose(ticket, channel) {
  try {
    if (!ticket || !isTmtGuild(ticket.guildId)) return;
    const n = await syncChannel(ticket, channel);
    console.log(`[TMT Arşiv] ${ticket.ticketId} kapandı, ${n} mesaj arşivlendi.`);
  } catch (err) {
    console.warn('[TMT Arşiv] kapanış arşivi:', err.message);
  }
}

/** Kanal silinince arşivde işaretle. */
async function onChannelDelete(channel) {
  try {
    if (!channel.guild || !isTmtGuild(channel.guild.id)) return;
    const ticket = await findTicketByChannel(channel.id);
    if (!ticket) return;
    await upsertMeta(ticket, channel, { channelDeleted: true, channelDeletedAt: new Date() });
  } catch (err) {
    console.warn('[TMT Arşiv] kanal silme:', err.message);
  }
}

/** Açılışta: kanalı duran TMT ticketlerini (bir kez) arşive al, kanalı olmayanları bilgi olarak ekle. */
async function backfill(client) {
  const d = db();
  if (!d) return;
  const Ticket = require('../../models/Ticket');
  const all = (await Ticket.find({}).catch(() => [])) || [];
  const list = all.filter((t) => isTmtGuild(t.guildId));
  const guild = await client.guilds.fetch(config.TMT_GUILD_ID).catch(() => null);
  let synced = 0;
  for (const t of list) {
    const existing = await d.collection(META).findOne({ _id: t.ticketId }, { projection: { syncedAt: 1 } }).catch(() => null);
    if (existing?.syncedAt) continue;
    const channel = guild && t.channelId ? await guild.channels.fetch(t.channelId).catch(() => null) : null;
    if (channel) {
      await syncChannel(t, channel).catch(() => {});
      synced += 1;
      await new Promise((r) => setTimeout(r, 1500));
    } else {
      await upsertMeta(t, null, { channelDeleted: true, noHistory: (await countMessages(t.ticketId)) === 0 });
    }
  }
  if (list.length) console.log(`[TMT Arşiv] Açılış taraması: ${list.length} ticket, ${synced} kanal arşivlendi.`);
}

module.exports = { recordMessage, archiveOnClose, onChannelDelete, backfill, syncChannel, upsertMeta };
