'use strict';

// Kapatılan ticketler "🔒 KAPATILAN TİCKETLER" kategorisine taşınır, sahibinden gizlenir ve
// 30 gün içinde yeniden açılmazsa ticketCleanup tarafından otomatik silinir.

const { ChannelType, PermissionFlagsBits } = require('discord.js');

const CATEGORY_NAME = '🔒 KAPATILAN TİCKETLER';

const CATEGORY_LIMIT = 50; // Discord: bir kategoride en fazla 50 kanal

function isClosedCategory(c) {
  return c?.type === ChannelType.GuildCategory && String(c.name || '').startsWith(CATEGORY_NAME);
}

// Dolu olmayan bir kapalı kategori döndürür; hepsi doluysa yenisini ("... 2", "... 3") açar.
async function getClosedCategory(guild) {
  const cats = [...guild.channels.cache.filter(isClosedCategory).values()]
    .sort((a, b) => a.name.localeCompare(b.name, 'tr'));
  const childCount = (cat) => guild.channels.cache.filter(ch => ch.parentId === cat.id).size;
  const free = cats.find(c => childCount(c) < CATEGORY_LIMIT);
  if (free) return free;
  const name = cats.length ? `${CATEGORY_NAME} ${cats.length + 1}` : CATEGORY_NAME;
  return guild.channels.create({
    name,
    type: ChannelType.GuildCategory,
    permissionOverwrites: [{ id: guild.roles.everyone.id, deny: [PermissionFlagsBits.ViewChannel] }],
    reason: 'Kapatılan ticket arşivi'
  }).catch((e) => { console.warn(`[closedTicketArchive] Kategori açılamadı: ${e?.message || e}`); return null; });
}

// Kanalı kapalı kategorisine taşır ve sahibinden gizler; yeniden açılınca dönülecek kategoriyi saklar.
async function archiveClosedTicket(channel, ticket, category = null) {
  if (!channel) return;
  const target = category || await getClosedCategory(channel.guild);
  if (target && !isClosedCategory(channel.parent)) {
    if (!ticket.openParentId) ticket.openParentId = channel.parentId || null;
    await channel.setParent(target.id, { lockPermissions: false })
      .catch((e) => console.warn(`[closedTicketArchive] ${ticket.ticketId} taşınamadı: ${e?.message || e}`));
  }
  if (ticket.userId) {
    await channel.permissionOverwrites.edit(ticket.userId, { ViewChannel: false }, { reason: 'Ticket kapatıldı' }).catch(() => {});
  }
  await ticket.save();
}

// Yeniden açılan ticketi eski kategorisine geri taşır.
async function restoreReopenedTicket(channel, ticket) {
  if (!channel || !ticket.openParentId) return;
  await channel.setParent(ticket.openParentId, { lockPermissions: false }).catch(() => {});
  ticket.openParentId = null;
  await ticket.save();
}

module.exports = { CATEGORY_NAME, isClosedCategory, getClosedCategory, archiveClosedTicket, restoreReopenedTicket };
