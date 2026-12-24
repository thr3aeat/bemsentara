'use strict';

/**
 * TMT Ban Affı Sistemi (Ban Affı Sunucusu: TMT_BAN_APPEAL_GUILD_ID)
 *
 * Akış:
 *  1) Bot, Ban Affı sunucusundaki panel kanalına bir kez "Ban Affı Talebi Aç" paneli atar.
 *  2) Buton → modal (Roblox adı, ban sebebi, neden affedilmeli, ek bilgi).
 *  3) Modal → kullanıcıya özel talep (ticket) kanalı açılır, içine Onayla/Reddet butonlu özet düşer.
 *  4) Onay → ban, TÜM TMT sunucularından kaldırılır ve kullanıcıya DM gider. Red → sebep modalı + DM.
 *
 * Mevcut bot/services/banAppeal.js (Müttefik Orduları) form alanları ve karar akışı örnek alındı;
 * o dosya sabit bir sunucu/kanala bağlı olduğu için doğrudan çağrılmaz, ona dokunulmaz.
 *
 * customId düzeni (tmtSystem yönlendirir):
 *   tmtx_m_appeal_open          → modal açan panel butonu
 *   tmtx_s_appeal               → başvuru modal submit
 *   tmtx_b_appeal_ok_<id>       → onay
 *   tmtx_m_appeal_no_<id>       → red sebebi modalını açar
 *   tmtx_s_appeal_no_<id>       → red modal submit
 *
 * Ortam değişkenleri (opsiyonel):
 *   TMT_APPEAL_PANEL_CHANNEL_ID  : panel kanalı (yoksa "ban-affı-talebi" bulunur/oluşturulur)
 *   TMT_APPEAL_STAFF_ROLE_IDS    : talepleri görebilen/karar veren roller (virgülle)
 */

const {
  ActionRowBuilder,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
  ButtonStyle,
  ChannelType,
  PermissionFlagsBits,
} = require('discord.js');
const C = require('../utils/componentsV2Factory');
const { TMT_BAN_APPEAL_GUILD_ID, TMT_MAIN_GUILD_ID } = require('../config/tmtSubServers');
const mod = require('./tmtModeration');

const PANEL_META_KEY = 'tmtBanAppealPanel';
const PANEL_CHANNEL_NAME = 'ban-affı-talebi';
const CATEGORY_NAME = 'Ban Affı Talepleri';

function store() { return require('../../models/Store'); }
function appeals() { return store().collections.tmtAppeals; }

function envIds(name) {
  return String(process.env[name] || '').split(',').map((s) => s.trim()).filter(Boolean);
}

function staffRoleIds(guild) {
  const fromEnv = envIds('TMT_APPEAL_STAFF_ROLE_IDS').filter((id) => guild.roles.cache.has(id));
  if (fromEnv.length) return fromEnv;
  return guild.roles.cache
    .filter((r) => !r.managed && r.id !== guild.id && (r.permissions.has(PermissionFlagsBits.BanMembers) || r.permissions.has(PermissionFlagsBits.Administrator)))
    .map((r) => r.id);
}

/**
 * Karar yetkisi. Ban Affı Sunucusu'ndaki "Üyeleri Yasakla" yetkisi TEK BAŞINA yetmez (yasaklı kişi orada rol taşıyabilir):
 * Ana TMT sunucusunda ban yetkilisi ya da TMT_APPEAL_STAFF_ROLE_IDS rolü gerekir; Ana TMT'de yasaklı olan karar veremez.
 */
async function isAppealStaff(interaction) {
  const member = interaction.member;
  if (!member) return false;
  if (await mod.canGlobalModerate(interaction.client, interaction.user.id)) return true;
  if (!envIds('TMT_APPEAL_STAFF_ROLE_IDS').some((r) => member.roles?.cache?.has(r))) return false;
  const main = interaction.client.guilds.cache.get(TMT_MAIN_GUILD_ID);
  return !(await main?.bans.fetch({ user: interaction.user.id, force: true }).catch(() => null));
}

// ─── Panel ───────────────────────────────────────────────────────────────────

function buildPanelPayload() {
  return {
    flags: C.FLAGS,
    components: [C.container(0x3b82f6, [
      ...C.headerBlock('TMT Ban Affı Talebi', '⚖️'),
      C.text(
        'TMT sunucularından banlandıysan ve kararın yeniden değerlendirilmesini istiyorsan aşağıdaki butonla talep oluştur.\n\n' +
        '• Formu **dürüst ve eksiksiz** doldur.\n' +
        '• Talebin için sana özel bir kanal açılır; yetkililer orada sana dönüş yapar.\n' +
        '• Aynı anda yalnızca **bir** açık talebin olabilir.'
      ),
      C.separator(true),
      C.actionRow([{ custom_id: 'tmtx_m_appeal_open', label: 'Ban Affı Talebi Aç', style: ButtonStyle.Primary, emoji: '📝' }]),
      C.text('-# Onaylanan taleplerde ban tüm TMT sunucularından kaldırılır.'),
    ])],
  };
}

async function findOrCreatePanelChannel(guild) {
  await guild.channels.fetch().catch(() => {});
  const envId = process.env.TMT_APPEAL_PANEL_CHANNEL_ID;
  if (envId && guild.channels.cache.has(envId)) return guild.channels.cache.get(envId);
  const existing = guild.channels.cache.find((c) => c.type === ChannelType.GuildText && /ban-?aff[ıi]|af-?talebi|ban-?itiraz/i.test(c.name || ''));
  if (existing) return existing;
  return guild.channels.create({
    name: PANEL_CHANNEL_NAME,
    type: ChannelType.GuildText,
    reason: 'TMT Ban Affı paneli',
    permissionOverwrites: [{ id: guild.id, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.ReadMessageHistory], deny: [PermissionFlagsBits.SendMessages] }],
  });
}

/** Panel mesajını bir kez gönderir; silinmişse yeniden gönderir. */
async function ensureAppealPanel(client) {
  const guild = client.guilds.cache.get(TMT_BAN_APPEAL_GUILD_ID);
  if (!guild) return { ok: false, reason: 'not_in_guild' };
  const { appMeta, saveStoreNow } = store();
  const meta = appMeta.findOne({ key: PANEL_META_KEY });

  if (meta?.channelId && meta?.messageId) {
    const ch = await guild.channels.fetch(meta.channelId).catch(() => null);
    const msg = ch && await ch.messages.fetch(meta.messageId).catch(() => null);
    if (msg) return { ok: true, created: false };
  }

  const channel = await findOrCreatePanelChannel(guild).catch((e) => { console.warn('[TMT Appeal] panel kanalı:', e.message); return null; });
  if (!channel) return { ok: false, reason: 'no_channel' };
  const sent = await channel.send(buildPanelPayload()).catch((e) => { console.warn('[TMT Appeal] panel gönderilemedi:', e.message); return null; });
  if (!sent) return { ok: false, reason: 'send_failed' };

  if (meta) { meta.channelId = channel.id; meta.messageId = sent.id; meta.save(); }
  else appMeta.create({ key: PANEL_META_KEY, channelId: channel.id, messageId: sent.id });
  saveStoreNow();
  console.log(`✅ [TMT Appeal] Ban affı paneli gönderildi: #${channel.name}`);
  return { ok: true, created: true };
}

// ─── Başvuru ─────────────────────────────────────────────────────────────────

function buildAppealModal() {
  const field = (id, label, style, required, max, placeholder) => new ActionRowBuilder().addComponents(
    new TextInputBuilder().setCustomId(id).setLabel(label).setStyle(style).setRequired(required).setMaxLength(max).setPlaceholder(placeholder)
  );
  return new ModalBuilder()
    .setCustomId('tmtx_s_appeal')
    .setTitle('TMT Ban Affı Talebi')
    .addComponents(
      field('roblox', 'Roblox kullanıcı adın', TextInputStyle.Short, true, 50, 'Örn: Ahmet_123'),
      field('ban_reason', 'Neden banlandın?', TextInputStyle.Paragraph, true, 600, 'Bildiğin kadarıyla ban sebebini yaz'),
      field('why', 'Neden affedilmelisin?', TextInputStyle.Paragraph, true, 1000, 'Kararın neden yeniden değerlendirilmesi gerektiğini açıkla'),
      field('extra', 'Ek bilgi / kanıt (opsiyonel)', TextInputStyle.Paragraph, false, 500, 'Ekran görüntüsü linki vb.'),
    );
}

function statusLabel(status) {
  return { pending: '⏳ Beklemede', approved: '✅ Onaylandı', rejected: '❌ Reddedildi' }[status] || status;
}

function buildTicketPayload(appeal, banInfo) {
  const color = { pending: 0xf59e0b, approved: 0x22c55e, rejected: 0xef4444 }[appeal.status];
  const inner = [
    C.text(`## ⚖️ Ban Affı Talebi #${appeal.no} — ${statusLabel(appeal.status)}`),
    C.separator(true),
    C.text([
      `**Kullanıcı:** <@${appeal.userId}> (\`${appeal.userId}\`)`,
      `**Roblox:** ${appeal.roblox}`,
      `**Açılış:** <t:${Math.floor(appeal.at / 1000)}:F>`,
      banInfo ? `**Bot kaydı:** ${banInfo}` : null,
    ].filter(Boolean).join('\n')),
    C.separator(true),
    C.text(`**Ban sebebi (kullanıcıya göre):**\n${appeal.banReason}`),
    C.text(`**Neden affedilmeli:**\n${appeal.why}`),
    C.text(`**Ek bilgi:**\n${appeal.extra || 'Yok'}`),
  ];
  if (appeal.status === 'pending') {
    inner.push(C.separator(true));
    inner.push(C.actionRow([
      { custom_id: `tmtx_b_appeal_ok_${appeal._id}`, label: 'Onayla', style: ButtonStyle.Success, emoji: '✅' },
      { custom_id: `tmtx_m_appeal_no_${appeal._id}`, label: 'Reddet', style: ButtonStyle.Danger, emoji: '❌' },
    ]));
  } else {
    inner.push(C.separator(true));
    inner.push(C.text([
      `**Karar veren:** <@${appeal.decidedBy}>`,
      `**Karar zamanı:** <t:${Math.floor(appeal.decidedAt / 1000)}:F>`,
      appeal.rejectReason ? `**Red sebebi:** ${appeal.rejectReason}` : null,
      appeal.unbanSummary ? `**Sonuç:** ${appeal.unbanSummary}` : null,
    ].filter(Boolean).join('\n')));
  }
  return { flags: C.FLAGS, components: [C.container(color, inner)], allowedMentions: { users: [appeal.userId] } };
}

async function getOrCreateCategory(guild) {
  const existing = guild.channels.cache.find((c) => c.type === ChannelType.GuildCategory && c.name === CATEGORY_NAME);
  if (existing) return existing;
  return guild.channels.create({
    name: CATEGORY_NAME,
    type: ChannelType.GuildCategory,
    permissionOverwrites: [{ id: guild.id, deny: [PermissionFlagsBits.ViewChannel] }],
  });
}

function nextAppealNo() {
  const { appMeta, saveStoreNow } = store();
  const meta = appMeta.findOne({ key: 'tmtAppealCounter' });
  const next = (meta?.value || 0) + 1;
  if (meta) { meta.value = next; meta.save(); } else appMeta.create({ key: 'tmtAppealCounter', value: next });
  saveStoreNow();
  return next;
}

async function handleAppealSubmit(interaction) {
  await interaction.deferReply({ flags: 64 });
  const guild = interaction.guild;
  if (!guild || guild.id !== TMT_BAN_APPEAL_GUILD_ID) return interaction.editReply('Bu form yalnızca Ban Affı Sunucusunda kullanılabilir.');

  const open = appeals().findOne({ userId: interaction.user.id, status: 'pending' });
  if (open) return interaction.editReply(`Zaten açık bir talebin var: <#${open.channelId}>`);

  const f = (id) => (interaction.fields.getTextInputValue(id) || '').trim();
  const activeBan = mod.getUserCases(interaction.user.id).find((c) => c.active && (c.kind === 'tmtban' || c.kind === 'ban'));
  const banInfo = activeBan
    ? `#${activeBan.caseNo} \`${activeBan.kind}\` — ${activeBan.reason} (<@${activeBan.moderatorId}>)`
    : 'Botta aktif ban kaydı bulunamadı (manuel ban olabilir).';

  await guild.channels.fetch().catch(() => {});
  let channel;
  try {
    const category = await getOrCreateCategory(guild);
    const staff = staffRoleIds(guild);
    const no = nextAppealNo();
    channel = await guild.channels.create({
      name: `af-${no}-${interaction.user.username}`.toLowerCase().replace(/[^a-z0-9ğüşıöç-]/g, '').slice(0, 90),
      type: ChannelType.GuildText,
      parent: category.id,
      topic: `TMT Ban Affı Talebi #${no} • ${interaction.user.id}`,
      permissionOverwrites: [
        { id: guild.id, deny: [PermissionFlagsBits.ViewChannel] },
        { id: interaction.user.id, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.ReadMessageHistory, PermissionFlagsBits.AttachFiles] },
        { id: interaction.client.user.id, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.ManageChannels, PermissionFlagsBits.ReadMessageHistory] },
        ...staff.map((id) => ({ id, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.ReadMessageHistory] })),
      ],
      reason: `TMT Ban Affı Talebi #${no}`,
    });

    const appeal = appeals().create({
      no, userId: interaction.user.id, channelId: channel.id, status: 'pending', at: Date.now(),
      roblox: f('roblox'), banReason: f('ban_reason'), why: f('why'), extra: f('extra'),
      banCaseNo: activeBan?.caseNo || null,
    });
    store().saveStoreNow();

    const msg = await channel.send(buildTicketPayload(appeal, banInfo));
    appeals().update({ _id: appeal._id }, { $set: { messageId: msg.id, banInfo } });
    store().saveStoreNow();
  } catch (err) {
    console.error('[TMT Appeal] talep kanalı açılamadı:', err);
    if (channel) await channel.delete().catch(() => {});
    return interaction.editReply('Talep kanalı oluşturulamadı. Lütfen bir yetkiliye bildir.');
  }
  return interaction.editReply(`✅ Talebin oluşturuldu: <#${channel.id}>`);
}

// ─── Karar ───────────────────────────────────────────────────────────────────

async function lockTicket(channel, userId, status) {
  if (!channel) return;
  await channel.permissionOverwrites.edit(userId, { SendMessages: false }).catch(() => {});
  await channel.setName(`${status === 'approved' ? 'onaylandi' : 'reddedildi'}-${channel.name.replace(/^af-/, '')}`.slice(0, 95)).catch(() => {});
}

async function updateTicketMessage(interaction, appeal) {
  const payload = buildTicketPayload(appeal, appeal.banInfo);
  delete payload.flags; // mesaj zaten V2; düzenlemede flag tekrar gönderilmez
  if (interaction.message) await interaction.message.edit(payload).catch(() => {});
}

async function decide(interaction, appealId, { approve, rejectReason }) {
  const appeal = appeals().findOne({ _id: appealId });
  if (!appeal) return interaction.editReply('Talep kaydı bulunamadı.');
  if (String(appeal.userId) === String(interaction.user.id)) return interaction.editReply('Kendi ban affı talebini sonuçlandıramazsın.');
  if (appeal.status !== 'pending') return interaction.editReply(`Bu talep zaten sonuçlandırılmış (${statusLabel(appeal.status)}).`);
  // Aynı anda iki yetkilinin basmasına karşı önce durumu kilitle
  appeals().update({ _id: appealId }, { $set: { status: 'deciding' } });

  const client = interaction.client;
  let unbanSummary = null;
  if (approve) {
    try {
      const r = await mod.applyUnban({
        client, guild: null, moderator: interaction.user, userId: appeal.userId,
        reason: `Ban affı talebi #${appeal.no} onaylandı`, scope: 'tmt', notify: false,
      });
      unbanSummary = r.message;
    } catch (err) {
      appeals().update({ _id: appealId }, { $set: { status: 'pending' } });
      return interaction.editReply(`Ban kaldırılırken hata oluştu, talep beklemeye alındı: ${err.message}`);
    }
  }

  const update = {
    status: approve ? 'approved' : 'rejected',
    decidedBy: interaction.user.id,
    decidedAt: Date.now(),
    rejectReason: rejectReason || null,
    unbanSummary,
  };
  appeals().update({ _id: appealId }, { $set: update });
  store().saveStoreNow();
  const updated = { ...appeal, ...update };

  const user = await client.users.fetch(appeal.userId).catch(() => null);
  if (user) {
    const body = approve
      ? `Ban affı talebin (#${appeal.no}) **onaylandı**. Banın tüm TMT sunucularından kaldırıldı; sunuculara yeniden katılabilirsin.\n\nLütfen kurallara uymaya devam et.`
      : `Ban affı talebin (#${appeal.no}) **reddedildi**.\n\n**Sebep:** ${rejectReason}`;
    await user.send({
      flags: C.FLAGS,
      components: [C.container(approve ? 0x22c55e : 0xef4444, [
        ...C.headerBlock(approve ? 'Ban Affın Onaylandı' : 'Ban Affın Reddedildi', approve ? '✅' : '❌'),
        C.text(body),
        C.text(`-# Karar veren: ${interaction.user.tag}`),
      ])],
    }).catch(() => {});
  }

  await updateTicketMessage(interaction, updated);
  const channel = interaction.guild?.channels.cache.get(appeal.channelId);
  await lockTicket(channel, appeal.userId, updated.status);
  return interaction.editReply(approve ? `✅ Talep onaylandı. ${unbanSummary}` : '❌ Talep reddedildi, kullanıcıya bildirildi.');
}

/** tmtx_*appeal* bileşenlerini işler. İşlediyse true. */
async function handleAppealComponent(interaction) {
  const id = interaction.customId;

  if (id === 'tmtx_m_appeal_open') {
    if (interaction.guildId !== TMT_BAN_APPEAL_GUILD_ID) {
      await interaction.reply({ content: 'Bu buton yalnızca Ban Affı Sunucusunda kullanılabilir.', flags: 64 });
      return true;
    }
    const open = appeals().findOne({ userId: interaction.user.id, status: 'pending' });
    if (open) {
      await interaction.reply({ content: `Zaten açık bir talebin var: <#${open.channelId}>`, flags: 64 });
      return true;
    }
    await interaction.showModal(buildAppealModal());
    return true;
  }

  if (id === 'tmtx_s_appeal') {
    await handleAppealSubmit(interaction);
    return true;
  }

  if (id.startsWith('tmtx_b_appeal_ok_')) {
    await mod.ackEphemeral(interaction);
    if (!(await isAppealStaff(interaction))) { await interaction.editReply('Bu talebi sonuçlandırma yetkin yok.'); return true; }
    await decide(interaction, id.slice('tmtx_b_appeal_ok_'.length), { approve: true });
    return true;
  }

  if (id.startsWith('tmtx_m_appeal_no_')) {
    if (!(await isAppealStaff(interaction))) {
      await interaction.reply({ content: 'Bu talebi sonuçlandırma yetkin yok.', flags: 64 });
      return true;
    }
    await interaction.showModal(new ModalBuilder()
      .setCustomId(`tmtx_s_appeal_no_${id.slice('tmtx_m_appeal_no_'.length)}`)
      .setTitle('Ban Affını Reddet')
      .addComponents(new ActionRowBuilder().addComponents(
        new TextInputBuilder().setCustomId('reason').setLabel('Red sebebi (kullanıcıya iletilir)').setStyle(TextInputStyle.Paragraph).setRequired(true).setMaxLength(800)
      )));
    return true;
  }

  if (id.startsWith('tmtx_s_appeal_no_')) {
    await interaction.deferReply({ flags: 64 });
    if (!(await isAppealStaff(interaction))) { await interaction.editReply('Bu talebi sonuçlandırma yetkin yok.'); return true; }
    await decide(interaction, id.slice('tmtx_s_appeal_no_'.length), { approve: false, rejectReason: interaction.fields.getTextInputValue('reason') });
    return true;
  }

  return false;
}

module.exports = {
  ensureAppealPanel,
  handleAppealComponent,
  buildPanelPayload,
  buildTicketPayload,
};
