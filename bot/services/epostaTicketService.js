'use strict';

const {
  EmbedBuilder, ChannelType, PermissionFlagsBits,
  ActionRowBuilder, ButtonBuilder, ButtonStyle
} = require('discord.js');
const Ticket = require('../../models/Ticket');
const { generateTicketId } = require('../../utils/ticketId');
const { GUILD2_ID, GUILD2_TICKET_CATEGORY_ID } = require('../../config');
const { ROLES } = require('./staffSystem');

const pendingUserReplyTimers = new Map();
const pendingModReplyTimers = new Map();

async function sendEkoTicketOpeningPanels(ticket, channel) {
  const { sendTicketPanels } = require('./ticketLifecycleService');
  return sendTicketPanels(ticket, channel);
}

/**
 * Handles support category select menu interception (Directly opens Form Modal)
 */
async function handleEpostaSupportSelect(interaction, category) {
  const targetGuild = interaction.guild || await interaction.client.guilds.fetch(GUILD2_ID).catch(() => null);
  const { canUserOpenTicket, getActiveTicketWarningMessage } = require('./ticketLimiter');
  const limitCheck = await canUserOpenTicket(interaction.user, targetGuild);
  if (!limitCheck.allowed) {
    return interaction.reply({
      content: getActiveTicketWarningMessage(limitCheck.channel),
      ephemeral: true
    });
  }

  const categoryNames = {
    kullanici_destek: "Kullanıcı Destek",
    diger_destek: "Diğer Destek"
  };
  const categoryName = categoryNames[category] || "Destek";

  const { ModalBuilder, TextInputBuilder, ActionRowBuilder, TextInputStyle } = require("discord.js");
  const modal = new ModalBuilder()
    .setCustomId(`ekoyildiz_eposta_form_modal_${category}`)
    .setTitle(`${categoryName} — Talep Formu`);

  const subjectInput = new TextInputBuilder()
    .setCustomId("eposta_konu")
    .setLabel("Talep Konusu (Kısa Başlık)")
    .setStyle(TextInputStyle.Short)
    .setPlaceholder("Örn: Rütbe sorunu / Hata bildirimi")
    .setRequired(true);

  const detailInput = new TextInputBuilder()
    .setCustomId("eposta_detay")
    .setLabel("Talep İçeriği (Detaylı Açıklama)")
    .setStyle(TextInputStyle.Paragraph)
    .setPlaceholder("Talebinizi veya sorununuzu detaylıca buraya yazın.")
    .setRequired(true);

  modal.addComponents(
    new ActionRowBuilder().addComponents(subjectInput),
    new ActionRowBuilder().addComponents(detailInput)
  );

  return interaction.showModal(modal);
}

/**
 * Shows the form modal when clicked
 */
async function triggerEpostaFormModal(interaction, category) {
  return handleEpostaSupportSelect(interaction, category);
}

/**
 * Handles submit of the support modal (Creates ONE single channel for User + Staff)
 */
async function handleEpostaModalSubmit(interaction, category) {
  const { deferTicketReply, replyToTicketInteraction } = require('./ticketInteractionReply');
  await deferTicketReply(interaction);

  const targetGuild = await interaction.client.guilds.fetch(GUILD2_ID).catch(() => interaction.guild);
  const { canUserOpenTicket, getActiveTicketWarningMessage } = require('./ticketLimiter');
  const limitCheck = await canUserOpenTicket(interaction.user, targetGuild);
  if (!limitCheck.allowed) {
    return replyToTicketInteraction(interaction, {
      content: getActiveTicketWarningMessage(limitCheck.channel),
      ephemeral: true
    });
  }

  const subject = interaction.fields.getTextInputValue("eposta_konu").trim();
  const description = interaction.fields.getTextInputValue("eposta_detay").trim();

  // Check if user is ticket-banned
  const User = require('../../models/User');
  const userRecord = await User.findOne({ discordId: interaction.user.id });
  if (userRecord?.ticketBanned) {
    return replyToTicketInteraction(interaction, {
      content: "🚫 **Ticket Yasaklısınız.**\nSpam/kötüye kullanım raporunuz yetkililerce onaylandığı için ticket sistemi erişiminiz engellendi. Bu konuda itirazınız varsa sunucu yöneticisiyle iletişime geçin.",
      ephemeral: true
    });
  }

  const ticketId = generateTicketId();

  try {
    const targetGuild = await interaction.client.guilds.fetch(GUILD2_ID);
    if (!targetGuild) throw new Error("Eko Yıldız sunucusu bulunamadı.");

    // Single Channel Overwrites: User + Bot + Staff Roles
    const botId = targetGuild.members?.me?.id || interaction.client?.user?.id;
    const permissionOverwrites = [
      { id: targetGuild.id, deny: [PermissionFlagsBits.ViewChannel] },
      {
        id: interaction.user.id,
        allow: [
          PermissionFlagsBits.ViewChannel,
          PermissionFlagsBits.SendMessages,
          PermissionFlagsBits.ReadMessageHistory,
          PermissionFlagsBits.AttachFiles,
          PermissionFlagsBits.EmbedLinks,
        ],
      },
      ...(botId ? [{
        id: botId,
        allow: [
          PermissionFlagsBits.ViewChannel,
          PermissionFlagsBits.SendMessages,
          PermissionFlagsBits.ReadMessageHistory,
          PermissionFlagsBits.AttachFiles,
          PermissionFlagsBits.EmbedLinks,
          PermissionFlagsBits.ManageChannels,
          PermissionFlagsBits.ManageMessages,
        ],
      }] : [])
    ];

    for (const roleId of Object.values(ROLES)) {
      if (roleId && targetGuild.roles.cache.has(roleId)) {
        permissionOverwrites.push({
          id: roleId,
          allow: [
            PermissionFlagsBits.ViewChannel,
            PermissionFlagsBits.SendMessages,
            PermissionFlagsBits.ReadMessageHistory,
            PermissionFlagsBits.AttachFiles,
            PermissionFlagsBits.EmbedLinks,
          ],
        });
      }
    }

    const { buildTicketChannelName } = require('../../utils/ticketId');
    const ticketChannelName = buildTicketChannelName({
      username: interaction.user.username,
      userTag: interaction.user.tag,
      displayName: interaction.user.globalName,
      userId: interaction.user.id,
    });

    const ticketChannel = await targetGuild.channels.create({
      name: ticketChannelName,
      type: ChannelType.GuildText,
      parent: GUILD2_TICKET_CATEGORY_ID || undefined,
      topic: `🎫 Destek Talebi: #${ticketId} — ${interaction.user.username} (${interaction.user.id})`,
      permissionOverwrites,
    });

    // Save ticket in DB
    const ticket = new Ticket({
      ticketId,
      userId: interaction.user.id,
      userName: interaction.user.username,
      category,
      subject,
      description,
      channelId: ticketChannel.id,
      channelName: ticketChannel.name,
      userChannelId: null,
      status: 'open',
      guildId: GUILD2_ID,
      source: 'eposta',
    });
    await ticket.save();

    await replyToTicketInteraction(interaction, {
      content: `📬 **Talebiniz başarıyla oluşturuldu!** Sizin için ${ticketChannel.toString()} kanalı açıldı.`,
      ephemeral: true
    });

    try {
      await sendEkoTicketOpeningPanels(ticket, ticketChannel);
    } catch (panelError) {
      ticket.deliveryState = 'pending_retry';
      ticket.deliveryError = panelError.message;
      ticket.deliveryErrorAt = new Date();
      await ticket.save();
      console.error('[epostaTicketService] Ticket panel delivery failed:', panelError.message);
    }

    // AI Smart Auto-Resolver check
    try {
      const { processTicketMessageForAutoResolution } = require('./ticketAIAutoResolver');
      await processTicketMessageForAutoResolution(ticket, { content: `${subject} ${description}`, author: { bot: false } }, interaction.client);
    } catch (_) {}

  } catch (err) {
    console.error("[epostaTicketService] Support setup failed:", err.message);
    await replyToTicketInteraction(interaction, { content: `❌ Ticket oluşturulamadı: ${err.message}`, ephemeral: true }).catch(() => {});
  }
}

/**
 * Single Channel: Forwarding is not needed because user and staff speak directly in the channel
 */
async function forwardUserToModChannel(message, client) {
  return false;
}

async function forwardModToUserChannel(message, client) {
  return false;
}

/**
 * Archives a single-channel ticket
 */
async function archiveEkoYildizTicket(ticket, interaction, reason) {
  const { EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, PermissionFlagsBits } = require("discord.js");
  const guild = await interaction.client.guilds.fetch(ticket.guildId).catch(() => null);
  if (!guild) return;

  const archiveCategoryId = "1525218080068730991";

  // Lock single ticket channel
  const channel = await guild.channels.fetch(ticket.channelId).catch(() => null);
  if (channel) {
    await channel.setParent(archiveCategoryId, { lockPermissions: false }).catch(() => {});
    // Kapalı talebi kullanıcı görmez; yeniden açılınca erişimi geri verilir
    await channel.permissionOverwrites.edit(ticket.userId, { ViewChannel: false }).catch(() => {});

    const closedEmbed = new EmbedBuilder()
      .setTitle("🔒 Destek Talebi Kapatıldı")
      .setDescription(
        `**Kapatan:** ${interaction.user.username}\n` +
        `**Sebep:** ${reason || 'Belirtilmedi'}\n\n` +
        `Talebi yeniden açmak için aşağıdaki butonu kullanabilirsiniz.`
      )
      .setColor(0x7f8c8d)
      .setTimestamp();

    const row = new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId(`reopen_ticket_${ticket.ticketId}`)
        .setLabel("🔓 Yeniden Aç")
        .setStyle(ButtonStyle.Success)
    );

    await channel.send({ embeds: [closedEmbed], components: [row] }).catch(() => {});
  }

  // Update DB status
  ticket.status = 'closed';
  ticket.closedAt = new Date();
  ticket.closedBy = interaction.user.id;
  ticket.closedByName = interaction.user.username;
  ticket.closeReason = reason || 'Belirtilmedi';
  await ticket.save();

  // Send DM rating / close notification to user
  try {
    const ticketOwner = await interaction.client.users.fetch(ticket.userId).catch(() => null);
    if (ticketOwner) {
      const dmEmbed = new EmbedBuilder()
        .setColor(0xed4245)
        .setTitle("🔒 Ticket'ınız Kapatıldı")
        .setDescription(
          `Destek talebiniz **${interaction.user.username}** tarafından kapatıldı.\n\n` +
          `**Sebep:** ${reason || 'Belirtilmedi'}\n\n` +
          `Destek talebini değerlendirmek için aşağıdaki butonları kullanabilirsiniz.`
        )
        .addFields(
          { name: "🎫 Ticket ID", value: `\`${ticket.ticketId}\``, inline: true },
          { name: "📋 Konu", value: ticket.subject || 'Belirtilmedi', inline: true }
        )
        .setFooter({ text: "Eko Yıldız Destek Sistemi" })
        .setTimestamp();

      const { buildReopenAndRateRow } = require("../embeds");
      const dmButtons = buildReopenAndRateRow(ticket.ticketId);
      await ticketOwner.send({ embeds: [dmEmbed], components: [dmButtons] }).catch(() => {});
    }
  } catch (dmErr) {
    console.warn("[archiveEkoYildizTicket] DM gönderilemedi:", dmErr.message);
  }
}

/**
 * Reopens a closed single-channel ticket
 */
async function reopenEkoYildizTicket(ticket, interaction) {
  const { PermissionFlagsBits } = require("discord.js");
  const guild = await interaction.client.guilds.fetch(ticket.guildId).catch(() => null);
  if (!guild) return;

  const ticketCategoryId = "1518716275239551046";

  const channel = await guild.channels.fetch(ticket.channelId).catch(() => null);
  if (channel) {
    await channel.setParent(ticketCategoryId, { lockPermissions: false }).catch(() => {});
    const { ensureTicketOwnerAccess } = require('./ticketOwnerPermissions');
    await ensureTicketOwnerAccess(channel, ticket.userId);

    await channel.send(`🔄 **Ticket Yeniden Açıldı.** (Açan: ${interaction.user.username})`);
  }

  if (!channel) throw new Error('Ticket kanalı bulunamadı');
  ticket.status = 'open';
  ticket.closedAt = null;
  ticket.closeReason = null;
  await ticket.save();
}

module.exports = {
  handleEpostaSupportSelect,
  triggerEpostaFormModal,
  handleEpostaModalSubmit,
  sendEkoTicketOpeningPanels,
  forwardUserToModChannel,
  forwardModToUserChannel,
  archiveEkoYildizTicket,
  reopenEkoYildizTicket,
  pendingUserReplyTimers,
  pendingModReplyTimers,
};

