'use strict';

const Ticket = require('../../models/Ticket');

const OWNER_PERMISSIONS = Object.freeze({
  ViewChannel: true,
  ReadMessageHistory: true,
  SendMessages: true,
  AttachFiles: true,
  EmbedLinks: true,
});

async function ensureTicketOwnerAccess(channel, userId) {
  if (!channel?.permissionOverwrites?.edit) throw new Error('Ticket kanalı izinleri güncellenemiyor');
  if (!userId) throw new Error('Ticket sahibi bulunamadı');
  // Kullanıcı önbellekte yoksa discord.js "not a User nor a Role" hatası veriyor: türü açıkça üye (1) olarak ver.
  await channel.permissionOverwrites.edit(userId, OWNER_PERMISSIONS, {
    reason: 'Ticket sahibinin erişimi yenilendi',
    type: 1,
  });
}

const UNKNOWN_CHANNEL = 10003;
const UNKNOWN_MEMBER = 10007;
const UNKNOWN_USER = 10013;

async function markChannelGone(ticket) {
  try {
    ticket.channelDeleted = true;
    if (ticket.status !== 'closed') {
      ticket.status = 'closed';
      ticket.closedAt = ticket.closedAt || new Date();
      ticket.closeReason = ticket.closeReason || 'Ticket kanalı Discord üzerinde silinmiş';
    }
    if (typeof ticket.save === 'function') await ticket.save();
  } catch (_) { }
}

async function reconcileTicketOwnerPermissions(client, dependencies = {}) {
  const findTickets = dependencies.findTickets || (() => Ticket.find({}));
  const logError = dependencies.logError || console.error;
  const tickets = await findTickets();
  const result = { checked: 0, repaired: 0, failed: 0 };

  for (const ticket of tickets) {
    // Kapalı ticketler sahibinden gizli kalır
    if (ticket?.channelDeleted || ticket?.status === 'closed' || !ticket?.channelId || !ticket?.userId) continue;
    result.checked += 1;

    try {
      let channel;
      if (ticket.guildId) {
        const cachedGuild = client?.guilds?.cache?.get?.(ticket.guildId);
        const guild = cachedGuild || await client.guilds.fetch(ticket.guildId);
        if (!guild) throw new Error('Sunucu bulunamadı');
        channel = await guild.channels.fetch(ticket.channelId);
      } else {
        channel = await client?.channels?.fetch?.(ticket.channelId);
      }
      if (!channel) {
        await markChannelGone(ticket);
        result.cleaned = (result.cleaned || 0) + 1;
        continue;
      }
      // Sahibi sunucudan ayrıldıysa izin vermeye çalışma
      const member = await channel.guild?.members?.fetch?.(ticket.userId).catch((e) => (e?.code === UNKNOWN_MEMBER || e?.code === UNKNOWN_USER ? null : undefined));
      if (member === null) { result.skipped = (result.skipped || 0) + 1; continue; }
      await ensureTicketOwnerAccess(channel, ticket.userId);
      result.repaired += 1;
    } catch (error) {
      if (error?.code === UNKNOWN_CHANNEL) {
        // Kanal silinmiş: ticketi kapalı işaretle, her döngüde tekrar hata verme
        await markChannelGone(ticket);
        result.cleaned = (result.cleaned || 0) + 1;
        continue;
      }
      if (error?.code === UNKNOWN_MEMBER || error?.code === UNKNOWN_USER) {
        result.skipped = (result.skipped || 0) + 1;
        continue;
      }
      result.failed += 1;
      logError(`[TicketOwnerPermissions] ticketId=${ticket.ticketId || 'unknown'} guildId=${ticket.guildId} channelId=${ticket.channelId} userId=${ticket.userId} error=${error?.message || String(error)}`);
    }
  }

  return result;
}

function canReopenTicket(ticket, userId, isStaff) {
  if (isStaff) return true;
  if (ticket?.lockReopen) return false;
  return ticket?.userId === userId || Boolean(ticket?.additionalUsers?.includes?.(userId));
}

module.exports = {
  OWNER_PERMISSIONS,
  ensureTicketOwnerAccess,
  reconcileTicketOwnerPermissions,
  canReopenTicket,
};
