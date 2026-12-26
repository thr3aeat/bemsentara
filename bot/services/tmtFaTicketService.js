'use strict';

/**
 * TMT Ministry of Foreign Affairs — English Diplomatic Requests Ticket System
 *
 * Target Guild:   1585961402122768427 (| TMT | Foreign Affairs)
 * Target Channel: 1586373533900996749 (#diplomatic-requests)
 *
 * Automatically posts the English Diplomatic Requests panel as soon as Sentara
 * joins guild 1585961402122768427 (via guildCreate) or on bot startup (init).
 *
 * Button & Modal customIds (routed automatically via tmtx_b_* / tmtx_m_*):
 *   tmtx_b_fa_open_alliance | tmtx_b_fa_open_inquiry | tmtx_b_fa_open_report
 *   tmtx_m_fa_sub_alliance  | tmtx_m_fa_sub_inquiry  | tmtx_m_fa_sub_report
 *   tmtx_b_fa_claim         | tmtx_b_fa_close
 */

const {
  ChannelType,
  PermissionFlagsBits,
  EmbedBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
} = require('discord.js');

const FA_GUILD_ID = '1585961402122768427';
const FA_REQUESTS_CHANNEL_ID = '1586373533900996749';
const PANEL_MARKER = 'Ministry of Foreign Affairs — Diplomatic Requests';

const TICKET_TYPES = {
  alliance: {
    prefix: 'alliance',
    title: '🤝 Alliance Application',
    modalTitle: 'Alliance Application',
    color: 0x3b82f6,
    fields: [
      { id: 'org', label: 'Military / Organization Name', style: TextInputStyle.Short, max: 100, placeholder: 'e.g. Example Armed Forces' },
      { id: 'group', label: 'Roblox Group & Discord Invite Link', style: TextInputStyle.Short, max: 200, placeholder: 'https://www.roblox.com/communities/...' },
      { id: 'details', label: 'Member Count & Alliance Proposal', style: TextInputStyle.Paragraph, max: 900, placeholder: 'Briefly describe your organization, member count, and proposed terms.' },
    ],
  },
  inquiry: {
    prefix: 'diplomatic',
    title: '🕊️ Diplomatic Inquiry',
    modalTitle: 'Diplomatic Inquiry',
    color: 0x10b981,
    fields: [
      { id: 'org', label: 'Organization / Affiliation (Optional)', style: TextInputStyle.Short, max: 100, required: false, placeholder: 'Your group or community name' },
      { id: 'subject', label: 'Subject', style: TextInputStyle.Short, max: 120, placeholder: 'e.g. Joint Event / Diplomatic Visit' },
      { id: 'details', label: 'Inquiry Details', style: TextInputStyle.Paragraph, max: 900, placeholder: 'Please describe your diplomatic request in detail.' },
    ],
  },
  report: {
    prefix: 'report',
    title: '⚖️ Diplomatic Complaint / Report',
    modalTitle: 'Diplomatic Complaint / Report',
    color: 0xef4444,
    fields: [
      { id: 'subject', label: 'Involved Party / Subject', style: TextInputStyle.Short, max: 120, placeholder: 'Username, organization, or incident' },
      { id: 'details', label: 'Incident Details & Evidence Links', style: TextInputStyle.Paragraph, max: 900, placeholder: 'Explain what happened and include screenshot/evidence links if available.' },
    ],
  },
};

function buildPanelPayload() {
  const embed = new EmbedBuilder()
    .setColor(0x5865f2)
    .setTitle(`🕊️ ${PANEL_MARKER}`)
    .setDescription([
      'Welcome to the official **Diplomatic Requests Desk** of the **Ministry of Foreign Affairs | TMT Turkish Armed Forces**.',
      '',
      'Please select the appropriate category below to open a private diplomatic channel with our Foreign Affairs staff:',
      '',
      '• **🤝 Alliance Application** — Request an official alliance, strategic partnership, or joint-operations pact.',
      '• **🕊️ Diplomatic Inquiry** — General diplomatic questions, official visits, or inter-community coordination.',
      '• **⚖️ Complaint / Report** — Report treaty violations, impersonation, or diplomatic misconduct.',
      '',
      '*Please ensure all information provided is accurate and respectful. Our diplomatic corps will respond as soon as possible.*',
    ].join('\n'))
    .setFooter({ text: 'Ministry of Foreign Affairs • TMT Turkish Armed Forces' });

  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId('tmtx_b_fa_open_alliance').setLabel('Alliance Application').setEmoji('🤝').setStyle(ButtonStyle.Primary),
    new ButtonBuilder().setCustomId('tmtx_b_fa_open_inquiry').setLabel('Diplomatic Inquiry').setEmoji('🕊️').setStyle(ButtonStyle.Success),
    new ButtonBuilder().setCustomId('tmtx_b_fa_open_report').setLabel('Complaint / Report').setEmoji('⚖️').setStyle(ButtonStyle.Danger),
  );

  return { embeds: [embed], components: [row] };
}

async function ensurePanel(client) {
  if (!client) return false;
  const guild = client.guilds.cache.get(FA_GUILD_ID);
  if (!guild) return false;
  const ch = guild.channels.cache.get(FA_REQUESTS_CHANNEL_ID)
    || await guild.channels.fetch(FA_REQUESTS_CHANNEL_ID).catch(() => null);
  if (!ch || !ch.isTextBased?.()) return false;

  const recent = await ch.messages.fetch({ limit: 15 }).catch(() => null);
  const already = recent?.find((m) => m.author?.id === client.user?.id && m.embeds?.[0]?.title?.includes(PANEL_MARKER));
  if (already) return true;

  await ch.send(buildPanelPayload()).catch((e) => console.warn('[TMT FA Ticket] panel error:', e.message));
  console.log('✅ [TMT FA Ticket] English Diplomatic Requests panel posted to #diplomatic-requests.');
  return true;
}

function findFaStaffRoles(guild) {
  const STAFF_RE = /director|undersecretary|ambassador|diplomat|attach|minister|admin|staff|management|ordu yönetimi|yönetim/i;
  return [...guild.roles.cache.values()].filter((r) =>
    r.id !== guild.id && !r.managed && (r.permissions.has(PermissionFlagsBits.Administrator) || STAFF_RE.test(r.name || ''))
  );
}

function safeSlug(name) {
  return String(name || 'user').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 18) || 'user';
}

async function handleComponent(interaction) {
  const cid = String(interaction.customId || '');
  if (!cid.startsWith('tmtx_b_fa_') && !cid.startsWith('tmtx_m_fa_')) return false;

  // 1) Open modal when user clicks one of the 3 panel buttons
  if (interaction.isButton() && cid.startsWith('tmtx_b_fa_open_')) {
    const typeKey = cid.replace('tmtx_b_fa_open_', '');
    const cfg = TICKET_TYPES[typeKey];
    if (!cfg) return false;

    const modal = new ModalBuilder()
      .setCustomId(`tmtx_m_fa_sub_${typeKey}`)
      .setTitle(cfg.modalTitle);

    for (const f of cfg.fields) {
      const input = new TextInputBuilder()
        .setCustomId(f.id)
        .setLabel(f.label)
        .setStyle(f.style)
        .setMaxLength(f.max)
        .setRequired(f.required !== false);
      if (f.placeholder) input.setPlaceholder(f.placeholder);
      modal.addComponents(new ActionRowBuilder().addComponents(input));
    }

    await interaction.showModal(modal);
    return true;
  }

  // 2) Create private diplomatic ticket channel on modal submit
  if (interaction.isModalSubmit() && cid.startsWith('tmtx_m_fa_sub_')) {
    const typeKey = cid.replace('tmtx_m_fa_sub_', '');
    const cfg = TICKET_TYPES[typeKey];
    if (!cfg || !interaction.guild) return false;

    await interaction.deferReply({ flags: 64 }).catch(() => {});

    const guild = interaction.guild;
    const reqCh = guild.channels.cache.get(FA_REQUESTS_CHANNEL_ID)
      || await guild.channels.fetch(FA_REQUESTS_CHANNEL_ID).catch(() => null);
    const parentId = reqCh?.parentId || null;

    const staffRoles = findFaStaffRoles(guild);
    const overwrites = [
      { id: guild.id, deny: [PermissionFlagsBits.ViewChannel] },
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
      ...staffRoles.slice(0, 10).map((r) => ({
        id: r.id,
        allow: [
          PermissionFlagsBits.ViewChannel,
          PermissionFlagsBits.SendMessages,
          PermissionFlagsBits.ReadMessageHistory,
          PermissionFlagsBits.AttachFiles,
          PermissionFlagsBits.EmbedLinks,
          PermissionFlagsBits.ManageMessages,
        ],
      })),
    ];

    const chName = `${cfg.prefix}-${safeSlug(interaction.user.username)}`;
    const ticketCh = await guild.channels.create({
      name: chName,
      type: ChannelType.GuildText,
      parent: parentId || undefined,
      topic: `FA Diplomatic Ticket | Opened by ${interaction.user.tag} (${interaction.user.id}) | Type: ${typeKey}`,
      permissionOverwrites: overwrites,
    });

    const embedFields = cfg.fields.map((f) => ({
      name: f.label,
      value: String(interaction.fields.getTextInputValue(f.id) || '—').slice(0, 1000),
      inline: false,
    }));

    const embed = new EmbedBuilder()
      .setColor(cfg.color)
      .setTitle(cfg.title)
      .setDescription(`**Opened by:** <@${interaction.user.id}> (\`${interaction.user.tag}\`)\n**Status:** 🟡 Awaiting Foreign Affairs Staff`)
      .addFields(embedFields)
      .setFooter({ text: 'Ministry of Foreign Affairs • TMT Turkish Armed Forces' })
      .setTimestamp();

    const controls = new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId('tmtx_b_fa_claim').setLabel('Claim Ticket').setEmoji('🙋').setStyle(ButtonStyle.Primary),
      new ButtonBuilder().setCustomId('tmtx_b_fa_close').setLabel('Close Ticket').setEmoji('🔒').setStyle(ButtonStyle.Danger),
    );

    const mentionRoles = staffRoles.filter((r) => /director|undersecretary|ambassador|diplomat|minister/i.test(r.name)).slice(0, 4);
    await ticketCh.send({
      content: `<@${interaction.user.id}>${mentionRoles.length ? ' ' + mentionRoles.map((r) => `<@&${r.id}>`).join(' ') : ''}`,
      embeds: [embed],
      components: [controls],
      allowedMentions: { users: [interaction.user.id], roles: mentionRoles.map((r) => r.id) },
    });

    await interaction.editReply({ content: `✅ Your diplomatic ticket has been created: <#${ticketCh.id}>` });
    return true;
  }

  // 3) Claim Ticket button
  if (interaction.isButton() && cid === 'tmtx_b_fa_claim') {
    await interaction.reply({
      content: `🙋 **Ticket Claimed:** <@${interaction.user.id}> is now handling this diplomatic request.`,
      allowedMentions: { users: [] },
    });
    return true;
  }

  // 4) Close Ticket button
  if (interaction.isButton() && cid === 'tmtx_b_fa_close') {
    const ch = interaction.channel;
    await interaction.reply({ content: `🔒 This diplomatic ticket is being closed by <@${interaction.user.id}>. Deleting channel in 5 seconds...` });
    setTimeout(() => { ch?.delete(`Closed by ${interaction.user.tag}`).catch(() => {}); }, 5000);
    return true;
  }

  return false;
}

function init(client) {
  if (!client) return;
  ensurePanel(client).catch(() => {});
  client.on('guildCreate', (guild) => {
    if (guild.id === FA_GUILD_ID) {
      setTimeout(() => ensurePanel(client).catch(() => {}), 3000);
    }
  });
}

module.exports = {
  FA_GUILD_ID,
  FA_REQUESTS_CHANNEL_ID,
  ensurePanel,
  handleComponent,
  init,
};
