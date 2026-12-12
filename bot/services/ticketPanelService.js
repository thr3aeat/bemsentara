'use strict';
const { PUBLIC_SITE_URL: SITE_URL } = require('../../config');

const { EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, MessageFlags } = require('discord.js');
const { resolveTicketGuide } = require('./ticketGuideResolver');

function buildTicketUserPanel(ticket) {
  const guide = resolveTicketGuide(ticket?.category);
  const id = ticket?.ticketId || 'BILINMIYOR';
  const userId = ticket?.userId || '0';
  const createdAt = ticket?.createdAt ? new Date(ticket.createdAt) : new Date();
  const timestamp = Math.floor(createdAt.getTime() / 1000);
  const embed = new EmbedBuilder()
    .setColor(0x5865f2)
    .setTitle('EkoYıldız Destek Merkezi')
    .setDescription(
      `Merhaba <@${userId}>, destek talebiniz başarıyla oluşturuldu.\n\n` +
      `Bir ekip üyesi mümkün olan en kısa sürede sizinle ilgilenecektir. Sürecin daha hızlı ilerlemesi için yaşadığınız problemi mümkün olduğunca detaylı anlatabilirsiniz.\n\n` +
      `ℹ️ [Yetkili Günlüğü & Ticket Açarken Bilinmesi Gerekenler](${SITE_URL}/blog/gece-3te-acilan-efsanevi-ticketlar)`
    )
    .addFields(
      { name: 'Ticket ID', value: `\`${id}\``, inline: true },
      { name: 'Durum', value: '🟡 Yetkili bekleniyor', inline: true },
      { name: 'Açılış', value: `<t:${timestamp}:R>`, inline: true }
    )
    .setFooter({ text: 'EkoYıldız Support · Güvenli destek için kod ve şifre paylaşmayın.' })
    .setTimestamp(createdAt);

  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(`ticket_user_close_${id}`).setLabel('Ticketi Kapat').setEmoji('🔒').setStyle(ButtonStyle.Danger),
    new ButtonBuilder().setCustomId(`ticket_staff_call_${id}`).setLabel('Personel Çağır').setEmoji('🔔').setStyle(ButtonStyle.Primary),
    new ButtonBuilder().setCustomId(`ticket_owner_info_${id}`).setLabel('Ticket Bilgileri').setEmoji('ℹ️').setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setURL(guide.url).setLabel('Yardım Dokümanı').setEmoji('🛡️').setStyle(ButtonStyle.Link)
  );

  return { embeds: [embed], components: [row] };
}

function buildTicketPanel(ticket) {
  const tmt = require('./tmtTicketConfig');
  if (tmt.isTmtTicket(ticket)) return tmt.buildTmtTicketPanel(ticket);
  const { buildTicketV2 } = require('../embeds');
  return buildTicketV2(ticket);
}

function buildTicketStaffPanel(ticket) {
  return buildTicketPanel(ticket);
}

function buildTicketFallbackPanel(ticket) {
  const { buildTicketEmbed } = require('../embeds');
  const id = ticket?.ticketId || 'BILINMIYOR';
  const embed = buildTicketEmbed(ticket);
  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(`ticket_user_close_${id}`).setLabel('Ticketi Kapat').setEmoji('🔒').setStyle(ButtonStyle.Danger),
    new ButtonBuilder().setCustomId(`ticket_staff_panel_${id}`).setLabel('Yetkili Paneli').setEmoji('🛡️').setStyle(ButtonStyle.Secondary)
  );
  return { embeds: [embed], components: [row] };
}

/** Yetkili Paneli: yalnızca butona basan yetkiliye (ephemeral) gösterilen tüm yetkili butonları. */
function buildStaffPanelReply(ticket) {
  const id = ticket?.ticketId || 'BILINMIYOR';
  const claimed = Boolean(ticket?.claimedBy);
  const claimBtn = new ButtonBuilder()
    .setCustomId(claimed ? `claimed_ticket_disabled_${id}` : `claim_ticket_${id}`)
    .setLabel(claimed ? `Üstlendi: ${ticket.claimedByName || ticket.claimedBy}`.slice(0, 80) : 'Üstlen')
    .setEmoji('🙋').setStyle(claimed ? ButtonStyle.Secondary : ButtonStyle.Success).setDisabled(claimed);
  const closeBtn = new ButtonBuilder().setCustomId(`close_ticket_${id}`).setLabel('Kapat').setEmoji('🔒').setStyle(ButtonStyle.Danger);
  const transcriptBtn = new ButtonBuilder().setCustomId(`ticket_save_transcript_${id}`).setLabel('Transkript').setEmoji('📜').setStyle(ButtonStyle.Secondary);

  const tmt = require('./tmtTicketConfig');
  if (tmt.isTmtTicket(ticket)) {
    // TMT sade: Üstlen, Kapat, Transkript
    return { content: `🛡️ **Yetkili Paneli** · \`${id}\``, components: [new ActionRowBuilder().addComponents(claimBtn, closeBtn, transcriptBtn)], ephemeral: true };
  }
  const b = (cid, label, emoji) => new ButtonBuilder().setCustomId(`${cid}${id}`).setLabel(label).setEmoji(emoji).setStyle(ButtonStyle.Secondary);
  return {
    content: `🛡️ **Yetkili Paneli** · \`${id}\``,
    components: [
      new ActionRowBuilder().addComponents(claimBtn, closeBtn, transcriptBtn, b('ticket_notify_user_', 'DM Bildirimi', '🔔')),
      new ActionRowBuilder().addComponents(b('ticket_user_info_', 'Kullanıcı Sicili', '👤'), b('ticket_add_note_', 'Yetkili Notu', '📝'), b('ticket_toggle_slowmode_', 'Yavaş Mod', '⏱️'), b('ticket_lock_chat_', 'Yazma Kilidi', '🔇')),
      new ActionRowBuilder().addComponents(b('ticket_add_user_prompt_', 'Kullanıcı Ekle', '👥'), b('ticket_change_priority_', 'Öncelik', '📌'), b('ticket_change_category_', 'Tür Değiştir', '🔄'), b('ticket_ai_dispute_', 'AI İhtilaf', '🚨')),
    ],
    ephemeral: true,
  };
}

/** Yetkili mi? Yönetici/moderasyon izni, sunucu sahibi, ticketı üstlenen kişi ya da ticket kanalında izinli bir role sahip olmak. */
function isTicketStaff(member, channel, ticket) {
  const { PermissionFlagsBits, OverwriteType } = require('discord.js');
  if (!member) return false;
  if (ticket && member.id && member.id === ticket.userId) return false;
  if (ticket && ticket.claimedBy && member.id && member.id === ticket.claimedBy) return true;
  const p = member.permissions;
  if (
    p?.has?.(PermissionFlagsBits.Administrator) ||
    p?.has?.(PermissionFlagsBits.ManageMessages) ||
    p?.has?.(PermissionFlagsBits.ModerateMembers) ||
    p?.has?.(PermissionFlagsBits.KickMembers) ||
    p?.has?.(PermissionFlagsBits.BanMembers)
  ) return true;
  if (channel?.guild?.ownerId && member.id && member.id === channel.guild.ownerId) return true;
  const overwrites = channel?.permissionOverwrites?.cache;
  if (overwrites) {
    const allowedByRole = [...overwrites.values()].some((ow) =>
      ow.type === OverwriteType.Role &&
      ow.id !== channel.guild?.id &&
      ow.allow?.has?.(PermissionFlagsBits.ViewChannel) &&
      member.roles?.cache?.has?.(ow.id)
    );
    if (allowedByRole) return true;
  }
  if (ticket) {
    try {
      const tmt = require('./tmtTicketConfig');
      if (tmt.isTmtTicket(ticket) && tmt.isTransferTicket(ticket) && tmt.isTransferOfficer(member)) return true;
    } catch (_) {}
  }
  return false;
}

function buildTicketPanelForMessage(ticket, message) {
  const flags = message?.flags;
  const isComponentsV2 = Boolean(flags?.has?.(MessageFlags.IsComponentsV2)) ||
    (typeof flags === 'number' && (flags & MessageFlags.IsComponentsV2) !== 0) ||
    (typeof flags?.bitfield === 'number' && (flags.bitfield & MessageFlags.IsComponentsV2) !== 0);
  return isComponentsV2 ? buildTicketPanel(ticket) : buildTicketFallbackPanel(ticket);
}

const buildTicketStaffFallbackPanel = buildTicketFallbackPanel;

module.exports = {
  buildTicketPanel,
  buildTicketFallbackPanel,
  buildTicketPanelForMessage,
  buildStaffPanelReply,
  isTicketStaff,
  buildTicketUserPanel,
  buildTicketStaffPanel,
  buildTicketStaffFallbackPanel,
};
