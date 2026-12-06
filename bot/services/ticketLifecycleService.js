'use strict';

const { buildTicketPanel, buildTicketFallbackPanel } = require('./ticketPanelService');

function formatPanelError(ticket, error) {
  return `[TICKET_PANEL_SEND_FAILED] ticketId=${ticket?.ticketId || 'unknown'} guildId=${ticket?.guildId || 'unknown'} channelId=${ticket?.channelId || 'unknown'} userId=${ticket?.userId || 'unknown'} error=${error?.message || String(error)}`;
}

async function sendTicketPanels(ticket, channel, buildPanels) {
  const panels = buildPanels ? buildPanels(ticket) : [buildTicketPanel(ticket)];
  const messages = [];
  let deliveryWarning = null;
  for (let index = 0; index < panels.length; index += 1) {
    try {
      messages.push(await channel.send(panels[index]));
    } catch (error) {
      if (buildPanels || index !== 0) throw error;
      deliveryWarning = `Components V2 combined panel fallback used: ${error?.message || String(error)}`;
      messages.push(await channel.send(buildTicketFallbackPanel(ticket)));
    }
  }
  ticket.panelMessageId = messages[0]?.id || null;
  ticket.staffPanelMessageId = null;
  ticket.panelDeliveredAt = new Date();
  ticket.deliveryState = 'delivered';
  ticket.deliveryWarning = deliveryWarning;
  ticket.deliveryError = null;
  ticket.deliveryErrorAt = null;
  await ticket.save();
  return messages;
}

async function createTicketLifecycle(input, dependencies) {
  const { Ticket, createChannel, buildPanels, logError = console.error } = dependencies;
  const ticket = new Ticket({
    ...input,
    status: input.status || 'open',
    deliveryState: 'pending_delivery',
    createdAt: input.createdAt || new Date()
  });
  await ticket.save();

  try {
    const channel = await createChannel(ticket);
    ticket.channelId = channel.id;
    ticket.guildId = channel.guild?.id || ticket.guildId || null;
    await ticket.save();
    await sendTicketPanels(ticket, channel, buildPanels);
  } catch (error) {
    ticket.deliveryState = 'pending_retry';
    ticket.deliveryError = error?.message || String(error);
    ticket.deliveryErrorAt = new Date();
    await ticket.save();
    logError(formatPanelError(ticket, error));
  }

  return ticket;
}

async function retryTicketPanel(ticket, dependencies) {
  const { client, buildPanels, logError = console.error } = dependencies;
  try {
    const guild = await client.guilds.fetch(ticket.guildId);
    const channel = await guild.channels.fetch(ticket.channelId);
    await sendTicketPanels(ticket, channel, buildPanels);
    return { delivered: true, ticket };
  } catch (error) {
    ticket.deliveryState = 'pending_retry';
    ticket.deliveryError = error?.message || String(error);
    ticket.deliveryErrorAt = new Date();
    await ticket.save();
    logError(formatPanelError(ticket, error));
    return { delivered: false, ticket };
  }
}

/**
 * Açılışta: paneli hiç gönderilememiş (veya kaydı olmayan) açık ticketlere sade paneli bir kez gönder.
 * Kanalda zaten bot paneli varsa dokunmaz.
 */
async function retryMissingTicketPanels(client) {
  let Ticket;
  try { Ticket = require('../../models/Ticket'); } catch (_) { return { delivered: 0 }; }
  const open = await Ticket.find({ status: 'open' }).catch(() => []);
  let delivered = 0;
  for (const ticket of open || []) {
    if (!ticket.channelId || !ticket.guildId) continue;
    if (ticket.deliveryState === 'delivered' && ticket.panelMessageId) continue;
    try {
      const guild = await client.guilds.fetch(ticket.guildId).catch(() => null);
      const channel = guild && await guild.channels.fetch(ticket.channelId).catch(() => null);
      if (!channel || !channel.isTextBased?.()) continue;
      const recent = await channel.messages.fetch({ limit: 30 }).catch(() => null);
      const hasPanel = recent && [...recent.values()].some((m) => m.author.id === client.user.id &&
        (m.components?.length || 0) > 0 && JSON.stringify(m.components).includes(`_${ticket.ticketId}`));
      if (hasPanel) continue;
      const res = await retryTicketPanel(ticket, { client });
      if (res.delivered) delivered++;
    } catch (_) { /* tek ticket hatası diğerlerini durdurmasın */ }
  }
  if (delivered) console.log(`[Ticket] ✅ Paneli eksik ${delivered} açık ticket'a panel gönderildi.`);
  return { delivered };
}

module.exports = { createTicketLifecycle, retryTicketPanel, retryMissingTicketPanels, sendTicketPanels, formatPanelError };
