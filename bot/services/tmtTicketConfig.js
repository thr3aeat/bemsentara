'use strict';

// TMT ticket sistemi: tamamen ayrı ve sade.
// - Tüm TMT destek ve transfer ticketleri TMT_TICKET_PARENT_ID altında açılır (eski açık ticketler de oraya taşınır).
// - Transfer ticketlerini yalnızca "Transfer Yetkilisi" rolü görür; destek ticketlerini moderasyon yetkili roller görür.
// - AI / "ticketiniz uzun zamandır açık" gibi otomatik mesajlar TMT ticketlerinde çalışmaz.
// - Yetkili paneli sade: Üstlen, Kapat, Transkript.

const {
  ChannelType,
  PermissionFlagsBits,
  ContainerBuilder,
  TextDisplayBuilder,
  SeparatorBuilder,
  SeparatorSpacingSize,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  MessageFlags,
} = require('discord.js');
const config = require('../../config');

const TMT_TICKET_PARENT_ID = '1579259490061000805';
const TRANSFER_ROLE_NAME = 'transfer yetkilisi';

const norm = (s) => String(s || '').toLocaleLowerCase('tr').trim();

function isTmtGuildId(guildId) {
  return Boolean(guildId) && String(guildId) === String(config.TMT_GUILD_ID);
}

function isTmtTicket(ticket) {
  return Boolean(ticket) && isTmtGuildId(ticket.guildId);
}

/** EkoYıldız sistemleri için: TMT ticket'larını listeden çıkarır (TMT tamamen ayrı). */
function withoutTmt(list) {
  return (Array.isArray(list) ? list : []).filter((t) => !isTmtTicket(t));
}

// Kategori 'transfer' veya (eski ayrıştırma yüzünden) 'tmt_transfer' olarak gelebilir
function isTransferCategory(category) {
  return norm(category).replace(/^tmt_/, '') === 'transfer';
}

function isTransferTicket(ticket) {
  return isTransferCategory(ticket?.category);
}

/** Ticketlerin açılacağı kategori: verilen ID kategori ise o, metin kanalı ise onun kategorisi. */
async function resolveTicketParent(guild) {
  const ch = guild.channels.cache.get(TMT_TICKET_PARENT_ID) || await guild.channels.fetch(TMT_TICKET_PARENT_ID).catch(() => null);
  if (!ch) return null;
  if (ch.type === ChannelType.GuildCategory) return ch.id;
  return ch.parentId || null;
}

function findTransferRole(guild) {
  return guild.roles.cache.find((r) => norm(r.name) === TRANSFER_ROLE_NAME)
    || guild.roles.cache.find((r) => norm(r.name).includes('transfer') && norm(r.name).includes('yetkili'))
    || null;
}

/** Üye Transfer Yetkilisi rolüne sahip mi? */
function isTransferOfficer(member) {
  if (!member?.guild) return false;
  const role = findTransferRole(member.guild);
  return Boolean(role && member.roles?.cache?.has(role.id));
}

/**
 * TMT transfer ticketi: Transfer Yetkilisi rolündeki ilk kişi ticketi üstlenir.
 * Kanala ilk yazan transfer yetkilisi otomatik üstlenmiş olur. Üstlenildiyse true döner.
 */
async function autoClaimTransferTicket(message) {
  if (!message.guild || message.author?.bot || !isTmtGuildId(message.guild.id)) return false;
  if (!isTransferOfficer(message.member)) return false;
  const Ticket = require('../../models/Ticket');
  const ticket = await Ticket.findOne({ channelId: message.channel.id }).catch(() => null);
  if (!ticket || ticket.status === 'closed' || !isTransferTicket(ticket)) return false;
  if (ticket.claimedBy || String(ticket.userId) === message.author.id) return false;

  ticket.claimedBy = message.author.id;
  ticket.claimedByName = message.member.displayName || message.author.username;
  ticket.claimedAt = new Date();
  ticket.staffJoined = true;
  ticket.staffJoinedBy = ticket.claimedByName;
  await ticket.save();

  await message.channel.send({
    content: `🙋 **Transfer başvurusu üstlenildi.** Bu başvuruyla <@${message.author.id}> ilgileniyor.`,
    allowedMentions: { users: [] },
  }).catch(() => {});

  try {
    if (ticket.panelMessageId) {
      const panel = await message.channel.messages.fetch(ticket.panelMessageId).catch(() => null);
      if (panel) {
        const { buildTicketPanelForMessage } = require('./ticketPanelService');
        await panel.edit(buildTicketPanelForMessage(ticket, panel)).catch(() => {});
      }
    }
  } catch (_) {}
  console.log(`[TMT Ticket] ${ticket.ticketId} transfer ticketi ${ticket.claimedByName} tarafından otomatik üstlenildi.`);
  return true;
}

/** Destek ticketlerini görecek moderasyon rolleri (bot/entegrasyon rolleri ve @everyone hariç). */
function findModRoles(guild) {
  const MOD = PermissionFlagsBits.ModerateMembers | PermissionFlagsBits.KickMembers | PermissionFlagsBits.BanMembers | PermissionFlagsBits.ManageMessages;
  return [...guild.roles.cache.values()].filter((r) =>
    r.id !== guild.id && !r.managed && !r.permissions.has(PermissionFlagsBits.Administrator) && (r.permissions.bitfield & MOD) !== 0n
  );
}

const STAFF_ALLOW = [
  PermissionFlagsBits.ViewChannel,
  PermissionFlagsBits.SendMessages,
  PermissionFlagsBits.ReadMessageHistory,
  PermissionFlagsBits.AttachFiles,
  PermissionFlagsBits.EmbedLinks,
];

/** Ticket kanalı için yetkili izinleri: transfer → Transfer Yetkilisi, destek → moderasyon rolleri. */
function buildStaffOverwrites(guild, category) {
  const roles = isTransferCategory(category)
    ? [findTransferRole(guild)].filter(Boolean)
    : findModRoles(guild);
  return roles.map((r) => ({ id: r.id, allow: STAFF_ALLOW }));
}

/** Sade TMT ticket paneli (Components V2). */
function buildTmtTicketPanel(ticket, guild = null) {
  const id = ticket?.ticketId || 'BILINMIYOR';
  const transfer = isTransferTicket(ticket);
  const created = Math.floor(new Date(ticket?.createdAt || Date.now()).getTime() / 1000);
  const transferRole = transfer && guild ? findTransferRole(guild) : null;
  const gap = () => new SeparatorBuilder().setSpacing(SeparatorSpacingSize.Small).setDivider(true);

  const lines = [
    ...(transferRole ? [`<@&${transferRole.id}>`] : []),
    `**Açan:** <@${ticket?.userId || '0'}>`,
    `**Konu:** ${String(ticket?.subject || '-').slice(0, 200)}`,
    `**Ticket:** \`${id}\` · <t:${created}:R>`,
    `**Durum:** ${ticket?.claimedByName ? `🟢 ${ticket.claimedByName} ilgileniyor` : '🟡 Yetkili bekleniyor'}`,
  ];

  const container = new ContainerBuilder()
    .addTextDisplayComponents(new TextDisplayBuilder().setContent(
      transfer ? '## 🔄 TMT Transfer Başvurusu' : '## 🎫 TMT Destek Talebi'
    ))
    .addTextDisplayComponents(new TextDisplayBuilder().setContent(lines.join('\n')))
    .addSeparatorComponents(gap())
    .addTextDisplayComponents(new TextDisplayBuilder().setContent(
      String(ticket?.description || 'Açıklama yok.').slice(0, 1500)
    ))
    .addSeparatorComponents(gap());

  if (transfer) {
    const flow = require('./tmtTransferFlowService');
    const statusLine = {
      accepted: `✅ **Kabul edildi** · Rütbe: ${ticket.transferRank || '-'} · Rütbe teslimi bekleniyor`,
      ranked: `🎖️ **Rütbe verildi** · ${ticket.transferRank || '-'}`,
      rejected: '❌ **Reddedildi**',
    }[ticket?.transferStatus];
    container.addTextDisplayComponents(new TextDisplayBuilder().setContent(
      (statusLine ? `${statusLine}\n\n` : '') + flow.guideText()
    ));
    container.addSeparatorComponents(gap());
    container.addActionRowComponents(flow.staffRow(id, ticket || {}));
  }

  container.addActionRowComponents(new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId(`ticket_user_close_${id}`).setLabel('Ticketi Kapat').setEmoji('🔒').setStyle(ButtonStyle.Danger),
      new ButtonBuilder().setCustomId(`ticket_staff_panel_${id}`).setLabel('Yetkili Paneli').setEmoji('🛡️').setStyle(ButtonStyle.Secondary)
    ));

  // Bildirim yalnızca talep sahibine ve (transferde) Transfer Yetkilisi rolüne gider
  return {
    components: [container],
    flags: MessageFlags.IsComponentsV2,
    allowedMentions: { roles: transferRole ? [transferRole.id] : [], users: [ticket?.userId].filter(Boolean) },
  };
}

/**
 * Yeni sunucudaki açık TMT ticketlerini TMT_TICKET_PARENT_ID kategorisine taşır.
 * Zaten oradaysa dokunmaz. Eski TMT sunucusundaki kanallar sunucular arası taşınamaz.
 */
async function moveOpenTmtTicketsToParent(client) {
  // Tek seferlik: tüm bot örneklerinde ortak bayrak (MongoDB) ile bir kez çalışır
  const idMap = require('../config/tmtIdMap');
  await idMap.loadFromMongo().catch(() => {});
  if (idMap.getState().tmtTicketsMovedV1) return { moved: 0, skipped: true };
  const guild = await client.guilds.fetch(config.TMT_GUILD_ID).catch(() => null);
  if (!guild) return { moved: 0 };
  const parentId = await resolveTicketParent(guild);
  if (!parentId) {
    console.warn(`[TMT Ticket] Ticket kategorisi bulunamadı (${TMT_TICKET_PARENT_ID}); taşıma atlandı.`);
    return { moved: 0 };
  }
  await guild.channels.fetch().catch(() => {});
  await guild.roles.fetch().catch(() => {});

  let tickets = [];
  try {
    const Ticket = require('../../models/Ticket');
    tickets = await Ticket.find({ status: 'open', guildId: String(guild.id) });
  } catch (err) {
    console.warn('[TMT Ticket] Açık ticketler okunamadı:', err.message);
  }

  const known = new Set(tickets.map((t) => t.channelId).filter(Boolean));
  // Kayıtta olmasa da "ticket-" ile başlayan kanallar (ör. DESTEK TALEPLERİ altında kalanlar)
  const strays = [...guild.channels.cache.values()].filter((c) =>
    c && c.type === ChannelType.GuildText && /^ticket-/i.test(c.name) && !known.has(c.id)
  );

  let moved = 0;
  const targets = [
    ...tickets.map((t) => ({ channelId: t.channelId, ticket: t })),
    ...strays.map((c) => ({ channelId: c.id, ticket: null })),
  ];
  for (const { channelId, ticket } of targets) {
    const ch = guild.channels.cache.get(channelId);
    if (!ch || ch.parentId === parentId) continue;
    try {
      await ch.setParent(parentId, { lockPermissions: false, reason: 'TMT ticketleri tek kategoride toplanıyor' });
      if (ticket) {
        for (const ow of buildStaffOverwrites(guild, ticket.category)) {
          await ch.permissionOverwrites.edit(ow.id, { ViewChannel: true, SendMessages: true, ReadMessageHistory: true, AttachFiles: true, EmbedLinks: true }).catch(() => {});
        }
      }
      moved++;
    } catch (err) {
      console.warn(`[TMT Ticket] Ticket taşınamadı (${ch.name}):`, err.message);
    }
  }
  if (moved) console.log(`[TMT Ticket] ✅ ${moved} açık ticket ${parentId} kategorisine taşındı.`);
  idMap.saveState({ tmtTicketsMovedV1: true, tmtTicketsMovedAt: new Date().toISOString(), tmtTicketsMovedCount: moved });
  return { moved };
}

// ── Kapanış DM'i ve transfer değerlendirmesi (EkoYıldız personel sistemiyle bağlantısız) ──

function clip(text, max) {
  const s = String(text || '');
  return s.length > max ? s.slice(0, max - 3) + '...' : s;
}

/** TMT ticket'ı kapanınca kullanıcıya DM. Transfer → değerlendirme + geri bildirim butonu; normal → bilgilendirme. */
function buildTmtCloseDM(ticket, closedByName, reason) {
  const { EmbedBuilder } = require('discord.js');
  const transfer = isTransferTicket(ticket);
  const by = clip(closedByName || 'Yetkili', 80);
  const embed = new EmbedBuilder()
    .setColor(transfer ? 0x5865f2 : 0xed4245)
    .setTitle(transfer ? '🔄 Transfer Başvurunuz Sonuçlandı' : '🔒 TMT Destek Talebiniz Kapatıldı')
    .setDescription(
      (transfer
        ? `Transfer başvurunuz **${by}** tarafından sonuçlandırıldı ve ticket kapatıldı.`
        : `Destek talebiniz **${by}** tarafından kapatıldı.`) +
      `\n\n**Sebep / Sonuç:** ${clip(reason || 'Belirtilmedi', 1000)}` +
      (transfer
        ? '\n\n⭐ Transfer sürecini **1-5** arası puanlayıp geri bildiriminizi yazmak için aşağıdaki butonu kullanın.'
        : '\n\n⭐ Size yardımcı olan yetkiliyi **1-5** arası puanlayıp geri bildiriminizi aşağıdaki butondan yazabilirsiniz.' +
          '\nYeni bir sorununuz olursa TMT sunucusundaki destek panelinden tekrar ticket açabilirsiniz.')
    )
    .addFields(
      { name: '🎫 Ticket', value: `\`${ticket.ticketId}\``, inline: true },
      { name: '📋 Konu', value: clip(ticket.subject || 'Belirtilmedi', 200), inline: true },
    )
    .setFooter({ text: 'TMT Destek' })
    .setTimestamp();

  const payload = { embeds: [embed], components: [] };
  {
    payload.components.push(new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId(`rate_ticket_${ticket.ticketId}`)
        .setLabel('Değerlendir & Geri Bildirim')
        .setEmoji('⭐')
        .setStyle(ButtonStyle.Primary),
    ));
  }
  return payload;
}

/** Transfer değerlendirme modal'ı: puan + zorunlu geri bildirim. customId/alan adları genel akışla aynı. */
function buildTmtRatingModal(ticketId) {
  const { ModalBuilder, TextInputBuilder, TextInputStyle } = require('discord.js');
  return new ModalBuilder()
    .setCustomId(`rating_modal_${ticketId}`)
    .setTitle('TMT Değerlendirmesi')
    .addComponents(
      new ActionRowBuilder().addComponents(
        new TextInputBuilder()
          .setCustomId('rating_score')
          .setLabel('Yetkiliye / sürece puanınız (1-5)')
          .setStyle(TextInputStyle.Short)
          .setPlaceholder('1, 2, 3, 4 veya 5')
          .setRequired(true)
          .setMinLength(1)
          .setMaxLength(1),
      ),
      new ActionRowBuilder().addComponents(
        new TextInputBuilder()
          .setCustomId('rating_note')
          .setLabel('Geri bildiriminiz')
          .setStyle(TextInputStyle.Paragraph)
          .setPlaceholder('Süreç nasıldı? Neyi daha iyi yapabiliriz?')
          .setRequired(true)
          .setMinLength(3)
          .setMaxLength(1000),
      ),
    );
}

/** TMT değerlendirmesini TMT ticket log kanalına yazar. Coin / mod puanı / personel istatistiği yok. */
async function logTmtRating(ticket, { score, note, userTag }) {
  try {
    const { EmbedBuilder } = require('discord.js');
    const { resolveLogChannel } = require('./ticketLog');
    const channel = await resolveLogChannel(ticket);
    if (!channel) return false;
    const stars = '⭐'.repeat(score) + '☆'.repeat(5 - score);
    const staffId = ticket.claimedBy || ticket.closedBy;
    const embed = new EmbedBuilder()
      .setColor(0xf59e0b)
      .setTitle(isTransferTicket(ticket) ? '⭐ Transfer Değerlendirmesi' : '⭐ Ticket Değerlendirmesi')
      .addFields(
        { name: 'Ticket', value: `\`${ticket.ticketId}\``, inline: true },
        { name: 'Kullanıcı', value: `<@${ticket.userId}>${userTag ? ` (${clip(userTag, 60)})` : ''}`, inline: true },
        { name: 'Yetkili', value: staffId ? `<@${staffId}>` : '—', inline: true },
        { name: 'Puan', value: `${stars} (${score}/5)` },
        { name: 'Geri Bildirim', value: clip(note || 'Yazılmadı', 1000) },
      )
      .setTimestamp();
    await channel.send({ embeds: [embed], allowedMentions: { parse: [] } });
    return true;
  } catch (err) {
    console.warn('[TMT Ticket] Değerlendirme logu gönderilemedi:', err.message);
    return false;
  }
}

module.exports = {
  TMT_TICKET_PARENT_ID,
  buildTmtCloseDM,
  buildTmtRatingModal,
  logTmtRating,
  isTmtGuildId,
  isTmtTicket,
  withoutTmt,
  isTransferTicket,
  resolveTicketParent,
  findTransferRole,
  isTransferOfficer,
  findModRoles,
  autoClaimTransferTicket,
  buildStaffOverwrites,
  buildTmtTicketPanel,
  moveOpenTmtTicketsToParent,
};
