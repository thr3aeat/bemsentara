'use strict';

/**
 * Web Destek Köprüsü
 *
 * Web sitesinden açılan destek / reklam / transfer talepleri için:
 *  - İlgili sunucuda (EkoYıldız, TMT, BEM) YALNIZCA yetkililerin gördüğü bir `ticket-...` kanalı açar.
 *    Kullanıcı bu kanalı görmez; konuşma sitede ayrı bir sohbet olarak görünür.
 *  - Yetkili kanala yazdığında mesaj sitedeki sohbete düşer (handlers/index.js senkronu). Kullanıcı o an
 *    sitede değilse DM ile "talebinden yeni mesaj geldi! DEVAM ET" bildirimi gönderilir.
 *  - Kullanıcı talebini DM Ticket'a (mesajlar DM üzerinden akar) ya da normal Sunucu Ticket'ına
 *    (kanalı görür, önerilmez) dönüştürebilir; istediği zaman web'e geri dönebilir.
 *
 * Teslim modu ticket.deliveryMode alanında tutulur: 'web' | 'dm' | 'server'.
 */

const {
  ChannelType,
  PermissionFlagsBits,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
  ContainerBuilder,
  TextDisplayBuilder,
  SeparatorBuilder,
  SeparatorSpacingSize,
  MessageFlags
} = require('discord.js');
const Ticket = require('../../models/Ticket');
const config = require('../../config');

const MODE_BUTTON_PREFIX = 'wtb_mode:';
const MODES = ['web', 'dm', 'server'];
const MODE_LABELS = {
  web: '🌐 Web Sohbeti',
  dm: '💬 DM Ticket',
  server: '🖥️ Sunucu Ticket'
};

// Kullanıcı sitede bilet sohbetini en son ne zaman açık tuttu: ticketId → timestamp
const ticketPresence = new Map();
// Aynı bilet için art arda DM bildirimi atmamak için: ticketId → timestamp
const lastNotifyAt = new Map();
const PRESENCE_WINDOW_MS = 20 * 1000;
const NOTIFY_COOLDOWN_MS = 2 * 60 * 1000;

// ── Sunucu hedefleri ─────────────────────────────────────────────────────────
const GUILD_TARGETS = {
  eko: {
    key: 'eko',
    name: 'EkoYıldız',
    guildId: config.GUILD2_ID,
    categoryId: config.GUILD2_TICKET_CATEGORY_ID
  },
  tmt: {
    key: 'tmt',
    name: 'TMT | Turkish Armed Forces',
    guildId: config.TMT_GUILD_ID,
    categoryId: null
  },
  bem: {
    key: 'bem',
    name: 'BEM | Bursa Emniyet Müdürlüğü',
    guildId: config.TARGET_GUILD_ID,
    categoryId: config.TARGET_CHANNEL_ID
  }
};

function resolveGuildKey(key) {
  const k = String(key || '').toLowerCase();
  return GUILD_TARGETS[k] ? k : 'eko';
}

function guildKeyFromId(guildId) {
  for (const t of Object.values(GUILD_TARGETS)) if (t.guildId === guildId) return t.key;
  return 'eko';
}

function publicBaseUrl() {
  return config.PUBLIC_SITE_URL || config.BASE_URL;
}

function ticketUrl(ticketId) {
  return `${publicBaseUrl()}/tickets/${encodeURIComponent(ticketId)}`;
}

function isReklamTicket(ticket) {
  return /reklam/i.test(String(ticket?.category || ''));
}

function getMode(ticket) {
  if (!ticket) return null;
  if (MODES.includes(ticket.deliveryMode)) return ticket.deliveryMode;
  // Köprüden önce açılmış web biletleri: kullanıcı kanalı zaten görüyordu.
  return ticket.source === 'web' ? 'server' : null;
}

// ── Kanal açma ───────────────────────────────────────────────────────────────

async function resolveParentId(guild, target) {
  if (target.categoryId) {
    const ch = await guild.channels.fetch(target.categoryId).catch(() => null);
    if (ch?.type === ChannelType.GuildCategory) return ch.id;
    if (ch?.type === ChannelType.GuildText && ch.parentId) return ch.parentId;
  }
  let cat = guild.channels.cache.find(
    (c) => c.type === ChannelType.GuildCategory && c.name.toLowerCase() === 'destek talepleri'
  );
  if (!cat) {
    cat = await guild.channels.create({ name: 'DESTEK TALEPLERİ', type: ChannelType.GuildCategory }).catch(() => null);
  }
  return cat?.id || null;
}

const STAFF_ALLOW = [
  PermissionFlagsBits.ViewChannel,
  PermissionFlagsBits.SendMessages,
  PermissionFlagsBits.ReadMessageHistory,
  PermissionFlagsBits.AttachFiles,
  PermissionFlagsBits.EmbedLinks
];

const USER_ALLOW = STAFF_ALLOW;

/**
 * Yalnızca yetkililerin görebileceği izinler: @everyone kapalı, kategorideki rol izinleri ve
 * moderasyon yetkisi olan roller açık. Kullanıcıya ayrıca izin verilmez.
 */
async function buildStaffOnlyOverwrites(guild, parentId) {
  const overwrites = new Map();
  overwrites.set(guild.id, { id: guild.id, deny: [PermissionFlagsBits.ViewChannel] });

  const botId = guild.members?.me?.id || guild.client?.user?.id;
  if (botId) {
    overwrites.set(botId, {
      id: botId,
      allow: [...STAFF_ALLOW, PermissionFlagsBits.ManageChannels, PermissionFlagsBits.ManageMessages, PermissionFlagsBits.ManageRoles]
    });
  }

  // Kategorideki rol izinlerini devral (yetkili rolleri genelde orada tanımlıdır)
  const parent = parentId ? guild.channels.cache.get(parentId) || await guild.channels.fetch(parentId).catch(() => null) : null;
  if (parent?.permissionOverwrites?.cache) {
    for (const ow of parent.permissionOverwrites.cache.values()) {
      if (ow.id === guild.id || ow.type !== 0) continue; // 0 = rol
      if (!ow.allow.has(PermissionFlagsBits.ViewChannel)) continue;
      overwrites.set(ow.id, { id: ow.id, allow: STAFF_ALLOW });
    }
  }

  // Yetkili rolleri (staffSystem) ve moderasyon yetkisi taşıyan roller
  try {
    const { STAFF_RANK_ROLES, MOD_ROLE_ID } = require('../utils/staffRoleGate');
    if (MOD_ROLE_ID && guild.roles.cache.has(MOD_ROLE_ID)) overwrites.set(MOD_ROLE_ID, { id: MOD_ROLE_ID, allow: STAFF_ALLOW });
    for (const roleId of Object.values(STAFF_RANK_ROLES || {})) {
      if (roleId && guild.roles.cache.has(roleId)) overwrites.set(roleId, { id: roleId, allow: STAFF_ALLOW });
    }
  } catch (_) { }

  const modPerms = [PermissionFlagsBits.ModerateMembers, PermissionFlagsBits.ManageMessages, PermissionFlagsBits.KickMembers];
  const modRoles = guild.roles.cache
    .filter((r) => r.id !== guild.id && !r.managed && !r.permissions.has(PermissionFlagsBits.Administrator) &&
      modPerms.some((p) => r.permissions.has(p)))
    .sort((a, b) => b.position - a.position)
    .first(25);
  for (const role of modRoles) overwrites.set(role.id, { id: role.id, allow: STAFF_ALLOW });

  return [...overwrites.values()].slice(0, 90);
}

function buildStaffIntroPayload(ticket, guildName) {
  const gap = () => new SeparatorBuilder().setSpacing(SeparatorSpacingSize.Small).setDivider(false);
  const reklam = isReklamTicket(ticket);
  const desc = String(ticket.description || '').slice(0, 1400);

  const container = new ContainerBuilder()
    .addTextDisplayComponents(new TextDisplayBuilder().setContent(
      `## ${reklam ? '📢 Web Reklam Talebi' : ticket.category === 'transfer' ? '🔄 Web Transfer Başvurusu' : '🌐 Web Destek Talebi'} · #${ticket.ticketId}`
    ))
    .addTextDisplayComponents(new TextDisplayBuilder().setContent(
      `> 🔒 **Bu kanalı kullanıcı görmez.** Buraya yazdığınız her mesaj kullanıcıya web sitesindeki sohbette iletilir. ` +
      `Kullanıcı sitede değilse DM ile bildirim alır. DM Ticket moduna geçerse mesajlar doğrudan DM'ine gider.`
    ))
    .addSeparatorComponents(gap())
    .addTextDisplayComponents(new TextDisplayBuilder().setContent(
      `**Kullanıcı:** <@${ticket.userId}> (\`${ticket.userId}\`)\n` +
      `**Sunucu:** ${guildName}\n` +
      `**Kategori:** ${ticket.category}\n` +
      `**Konu:** ${String(ticket.subject || '').slice(0, 200)}\n` +
      `**Mod:** ${MODE_LABELS[getMode(ticket)] || MODE_LABELS.web}`
    ))
    .addSeparatorComponents(gap())
    .addTextDisplayComponents(new TextDisplayBuilder().setContent(`**Talep:**\n${desc || '_(boş)_'}`))
    .addActionRowComponents(new ActionRowBuilder().addComponents(
      new ButtonBuilder().setURL(ticketUrl(ticket.ticketId)).setLabel('Web Sohbetini Aç').setEmoji('🌐').setStyle(ButtonStyle.Link)
    ));

  return { components: [container], flags: MessageFlags.IsComponentsV2, allowedMentions: { parse: [] } };
}

function buildStaffIntroEmbed(ticket, guildName) {
  const embed = new EmbedBuilder()
    .setColor(isReklamTicket(ticket) ? 0xff9f0a : 0x0071e3)
    .setTitle(`${isReklamTicket(ticket) ? '📢 Web Reklam Talebi' : ticket.category === 'transfer' ? '🔄 Web Transfer Başvurusu' : '🌐 Web Destek Talebi'} · #${ticket.ticketId}`)
    .setDescription(
      '🔒 **Bu kanalı kullanıcı görmez.** Buraya yazdığınız her mesaj kullanıcıya web sohbetinde iletilir; ' +
      'kullanıcı sitede değilse DM ile bildirim alır.\n\n' +
      `**Talep:**\n${String(ticket.description || '_(boş)_').slice(0, 3000)}`
    )
    .addFields(
      { name: 'Kullanıcı', value: `<@${ticket.userId}> (\`${ticket.userId}\`)`, inline: true },
      { name: 'Sunucu', value: String(guildName || '-'), inline: true },
      { name: 'Kategori', value: String(ticket.category || '-'), inline: true },
      { name: 'Konu', value: String(ticket.subject || '-').slice(0, 1000) }
    )
    .setTimestamp();
  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setURL(ticketUrl(ticket.ticketId)).setLabel('Web Sohbetini Aç').setEmoji('🌐').setStyle(ButtonStyle.Link)
  );
  return { embeds: [embed], components: [row], allowedMentions: { parse: [] } };
}

// Components V2 bilgi kartı; gönderilemezse (eski API / izin / doğrulama hatası) düz embed'e düşer.
async function sendStaffIntro(channel, ticket, guildName) {
  try {
    return await channel.send(buildStaffIntroPayload(ticket, guildName));
  } catch (err) {
    console.warn(`[webTicketBridge] #${ticket.ticketId} V2 bilgi kartı gönderilemedi (${err.code || ''} ${err.message}); embed deneniyor.`);
  }
  try {
    return await channel.send(buildStaffIntroEmbed(ticket, guildName));
  } catch (err) {
    console.error(`[webTicketBridge] #${ticket.ticketId} bilgi mesajı hiç gönderilemedi:`, err.code || '', err.message);
  }
  try {
    return await channel.send({ content: `🌐 Web talebi #${ticket.ticketId} — <@${ticket.userId}> — ${String(ticket.subject || '').slice(0, 150)}\n${ticketUrl(ticket.ticketId)}`, allowedMentions: { parse: [] } });
  } catch (_) { return null; }
}

/**
 * Web bileti için yalnızca yetkililere görünen kanal açar ve ticket'a bağlar.
 * @returns {Promise<import('discord.js').TextChannel|null>}
 */
async function provisionStaffChannel(client, ticket, guildKey) {
  if (!client?.isReady?.()) return null;
  const target = GUILD_TARGETS[resolveGuildKey(guildKey || ticket.guildKey)];
  const guild = await client.guilds.fetch(target.guildId).catch(() => null);
  if (!guild) return null;

  const parentId = await resolveParentId(guild, target);
  const permissionOverwrites = await buildStaffOnlyOverwrites(guild, parentId);
  const { resolveTicketChannelName } = require('./ticketChannelNamingService');
  const channelName = await resolveTicketChannelName({ ticket, guild, client });

  let channel = await guild.channels.create({
    name: channelName,
    type: ChannelType.GuildText,
    parent: parentId || undefined,
    topic: `🌐 Web talebi #${ticket.ticketId} • Kullanıcı: ${ticket.userId} • Yalnızca yetkililer görür`,
    permissionOverwrites
  }).catch((err) => {
    console.warn(`[webTicketBridge] ${target.key} kanalı kategori altında açılamadı:`, err.message);
    return null;
  });

  // Kategori doluysa (50 kanal) kategorisiz dene
  if (!channel) {
    channel = await guild.channels.create({
      name: channelName,
      type: ChannelType.GuildText,
      topic: `🌐 Web talebi #${ticket.ticketId} • Kullanıcı: ${ticket.userId} • Yalnızca yetkililer görür`,
      permissionOverwrites
    }).catch((err) => {
      console.warn(`[webTicketBridge] ${target.key} kanalı açılamadı:`, err.message);
      return null;
    });
  }
  if (!channel) return null;

  ticket.channelId = channel.id;
  ticket.channelName = channel.name;
  ticket.guildId = guild.id;
  ticket.guildKey = target.key;
  if (!MODES.includes(ticket.deliveryMode)) ticket.deliveryMode = 'web';

  await sendStaffIntro(channel, ticket, target.name);
  return channel;
}

// ── Kullanıcı varlığı (sitede mi?) ───────────────────────────────────────────

function markTicketViewed(ticketId) {
  if (ticketId) ticketPresence.set(String(ticketId), Date.now());
}

function isUserViewingTicket(ticketId) {
  const at = ticketPresence.get(String(ticketId));
  return !!at && Date.now() - at < PRESENCE_WINDOW_MS;
}

// ── DM yükleri ───────────────────────────────────────────────────────────────

function conversionButtons(ticket, { includeContinue = true } = {}) {
  const mode = getMode(ticket) || 'web';
  const row = new ActionRowBuilder();
  if (includeContinue) {
    row.addComponents(new ButtonBuilder().setURL(ticketUrl(ticket.ticketId)).setLabel('DEVAM ET').setEmoji('➡️').setStyle(ButtonStyle.Link));
  }
  if (mode !== 'dm') {
    row.addComponents(new ButtonBuilder().setCustomId(`${MODE_BUTTON_PREFIX}dm:${ticket.ticketId}`).setLabel('DM Ticket\'a Dönüştür').setEmoji('💬').setStyle(ButtonStyle.Primary));
  }
  if (mode !== 'server') {
    row.addComponents(new ButtonBuilder().setCustomId(`${MODE_BUTTON_PREFIX}server:${ticket.ticketId}`).setLabel('Sunucu Ticket (önerilmez)').setEmoji('🖥️').setStyle(ButtonStyle.Secondary));
  }
  if (mode !== 'web') {
    row.addComponents(new ButtonBuilder().setCustomId(`${MODE_BUTTON_PREFIX}web:${ticket.ticketId}`).setLabel('Web Sohbetine Dön').setEmoji('🌐').setStyle(ButtonStyle.Secondary));
  }
  return row;
}

function buildNewMessageNotice(ticket, { senderName, content }) {
  const kind = isReklamTicket(ticket) ? 'Reklam' : 'Destek';
  const snippet = String(content || '').replace(/\s+/g, ' ').trim().slice(0, 300) || '_(dosya / ek gönderildi)_';
  const embed = new EmbedBuilder()
    .setColor(isReklamTicket(ticket) ? 0xff9f0a : 0x0071e3)
    .setTitle(`📬 ${kind} talebinden yeni mesaj geldi!`)
    .setDescription(
      `**#${ticket.ticketId}** · ${String(ticket.subject || '').slice(0, 120)}\n\n` +
      `> **${senderName || 'Yetkili'}:** ${snippet}\n\n` +
      `**DEVAM ET:** ${ticketUrl(ticket.ticketId)}\n\n` +
      `Veya ticketini **DM Ticket**'a ya da **Normal Sunucu Ticket**'ına *(önerilmez)* dönüştürebilirsin.`
    )
    .setFooter({ text: 'EkoYıldız Destek • Bildirimler yalnızca sitede değilken gönderilir' })
    .setTimestamp();
  return { embeds: [embed], components: [conversionButtons(ticket)] };
}

function buildCreatedNotice(ticket) {
  const kind = isReklamTicket(ticket) ? 'Reklam talebin' : ticket.category === 'transfer' ? 'Transfer başvurun' : 'Destek talebin';
  const embed = new EmbedBuilder()
    .setColor(isReklamTicket(ticket) ? 0xff9f0a : 0x30d158)
    .setTitle(`📬 ${kind} alındı! #${ticket.ticketId}`)
    .setDescription(
      `**Konu:** ${String(ticket.subject || '').slice(0, 150)}\n\n` +
      `Konuşma web sitesinde, sana özel sohbette devam ediyor. Yetkili yazdığında sitede değilsen sana buradan haber veririz.\n\n` +
      `**DEVAM ET:** ${ticketUrl(ticket.ticketId)}\n\n` +
      `İstersen talebini **DM Ticket**'a (mesajlaşma buradan devam eder) ya da **Normal Sunucu Ticket**'ına *(önerilmez)* dönüştürebilirsin.`
    )
    .setTimestamp();
  return { embeds: [embed], components: [conversionButtons(ticket)] };
}

async function sendCreatedNotice(client, ticket) {
  const user = await client?.users?.fetch(ticket.userId).catch(() => null);
  if (!user) return false;
  return !!(await user.send(buildCreatedNotice(ticket)).catch(() => null));
}

// ── Yetkili kanal mesajı → kullanıcı ─────────────────────────────────────────

function attachmentLines(message) {
  if (!message?.attachments?.size) return '';
  return [...message.attachments.values()].slice(0, 8).map((a) => `📎 ${a.url}`).join('\n');
}

/**
 * handlers/index.js, ticket kanalındaki bir yetkili mesajını sohbete kaydettikten sonra çağırır.
 */
async function onStaffChannelMessage(ticket, message, client) {
  const mode = getMode(ticket);
  if (!mode || mode === 'server') return;

  const senderName = message.member?.displayName || message.author?.username || 'Yetkili';
  const user = await client.users.fetch(ticket.userId).catch(() => null);
  if (!user) return;

  if (mode === 'dm') {
    const embed = new EmbedBuilder()
      .setColor(0x7c6af7)
      .setAuthor({ name: `${senderName} (Yetkili)`, iconURL: message.author.displayAvatarURL() })
      .setDescription(message.content?.trim() ? message.content.slice(0, 4000) : '*(dosya gönderdi)*')
      .setFooter({ text: `#${ticket.ticketId} • Yanıtlamak için buraya yaz` })
      .setTimestamp();
    const payload = { embeds: [embed] };
    if (message.attachments?.size) payload.files = [...message.attachments.values()].map((a) => a.url).slice(0, 8);
    const sent = await user.send(payload).catch(() => null);
    await message.react(sent ? '✅' : '⚠️').catch(() => {});
    return;
  }

  // Web modu: kullanıcı sohbeti açık tutuyorsa bildirime gerek yok
  if (isUserViewingTicket(ticket.ticketId)) return;
  const last = lastNotifyAt.get(ticket.ticketId) || 0;
  if (Date.now() - last < NOTIFY_COOLDOWN_MS) return;
  lastNotifyAt.set(ticket.ticketId, Date.now());

  const content = [message.content || '', attachmentLines(message)].filter(Boolean).join('\n');
  const sent = await user.send(buildNewMessageNotice(ticket, { senderName, content })).catch(() => null);
  if (sent) await message.react('📨').catch(() => {});
}

/**
 * Web sohbetinden gelen yetkili mesajı (site üzerinden yazan yetkili) için de aynı bildirim.
 */
async function onStaffWebMessage(ticket, { senderName, content }, client) {
  const mode = getMode(ticket);
  if (!client?.isReady?.() || !mode || mode === 'server') return;
  const user = await client.users.fetch(ticket.userId).catch(() => null);
  if (!user) return;
  if (mode === 'dm') {
    const embed = new EmbedBuilder()
      .setColor(0x7c6af7)
      .setAuthor({ name: `${senderName || 'Yetkili'} (Yetkili)` })
      .setDescription(String(content || '').slice(0, 4000))
      .setFooter({ text: `#${ticket.ticketId} • Yanıtlamak için buraya yaz` })
      .setTimestamp();
    await user.send({ embeds: [embed] }).catch(() => {});
    return;
  }
  if (isUserViewingTicket(ticket.ticketId)) return;
  const last = lastNotifyAt.get(ticket.ticketId) || 0;
  if (Date.now() - last < NOTIFY_COOLDOWN_MS) return;
  lastNotifyAt.set(ticket.ticketId, Date.now());
  await user.send(buildNewMessageNotice(ticket, { senderName, content })).catch(() => {});
}

// ── Kullanıcı DM → yetkili kanalı (DM Ticket modu) ───────────────────────────

async function findDmModeTicket(userId) {
  const list = await Ticket.find({ userId, status: 'open', deliveryMode: 'dm' });
  const arr = Array.isArray(list) ? list : [];
  arr.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  return arr[0] || null;
}

/** DM'den gelen mesaj DM Ticket moduna ait bir talebe aitse yetkili kanalına iletir. */
async function handleUserDM(message, client) {
  const ticket = await findDmModeTicket(message.author.id);
  if (!ticket || !ticket.channelId) return false;

  const channel = await client.channels.fetch(ticket.channelId).catch(() => null);
  if (!channel) {
    await message.reply('📭 Bu DM ticket\'ın bağlı olduğu kanal artık yok. Talebine siteden devam edebilirsin: ' + ticketUrl(ticket.ticketId)).catch(() => {});
    ticket.deliveryMode = 'web';
    await ticket.save();
    return true;
  }

  const text = (message.content || '').trim();
  const files = message.attachments?.size ? [...message.attachments.values()].map((a) => a.url).slice(0, 8) : [];
  const embed = new EmbedBuilder()
    .setColor(0x4ade80)
    .setAuthor({ name: `${message.author.username} (DM)`, iconURL: message.author.displayAvatarURL() })
    .setDescription(text ? text.slice(0, 4000) : '*(dosya gönderdi)*')
    .setFooter({ text: `💬 DM Ticket • #${ticket.ticketId}` })
    .setTimestamp();
  await channel.send({ embeds: [embed], files }).catch(() => {});

  if (!Array.isArray(ticket.messages)) ticket.messages = [];
  const stored = [text, files.map((u) => `📎 ${u}`).join('\n')].filter(Boolean).join('\n');
  ticket.messages.push({
    id: `dm-${message.id}`,
    sender: 'user',
    senderName: message.author.username,
    content: stored.slice(0, 1500) || '(dosya)',
    createdAt: new Date(),
    via: 'dm'
  });

  // Yetkili henüz katılmadıysa web'deki gibi masadaki asistan yanıtlasın
  if (!ticket.staffJoined && !ticket.claimedBy && text) {
    try {
      const { answerAsTicketStaff, getStaffDisplayName } = require('../../server/services/ticketStaffAIService');
      const staffLabel = getStaffDisplayName(ticket);
      const aiReply = await answerAsTicketStaff({ ticket, userMessage: text });
      if (aiReply) {
        ticket.messages.push({ id: `ai-${Date.now()}`, sender: 'ekoai', senderName: staffLabel, content: aiReply, createdAt: new Date() });
        await channel.send(`💬 **${staffLabel}:** ${aiReply}`).catch(() => {});
        await message.author.send({
          embeds: [new EmbedBuilder().setColor(0x2997ff).setAuthor({ name: staffLabel }).setDescription(aiReply.slice(0, 4000)).setFooter({ text: `#${ticket.ticketId}` })]
        }).catch(() => {});
      }
    } catch (_) { }
  }

  await ticket.save();
  try { require('../../models/Store').saveStoreNow(); } catch (_) { }
  await message.react('📨').catch(() => {});
  return true;
}

// ── Mod dönüştürme ───────────────────────────────────────────────────────────

/**
 * @returns {Promise<{ok: boolean, error?: string, message?: string, channelUrl?: string}>}
 */
async function setDeliveryMode(client, ticket, mode, { actorName } = {}) {
  if (!MODES.includes(mode)) return { ok: false, error: 'Geçersiz mod.' };
  if (!ticket || ticket.status === 'closed') return { ok: false, error: 'Bu talep kapalı.' };
  if (getMode(ticket) === mode) return { ok: true, message: `Talebin zaten ${MODE_LABELS[mode]} modunda.` };
  if (!client?.isReady?.()) return { ok: false, error: 'Discord bağlantısı şu an hazır değil, birazdan tekrar dene.' };

  let channel = ticket.channelId ? await client.channels.fetch(ticket.channelId).catch(() => null) : null;
  if (!channel) {
    channel = await provisionStaffChannel(client, ticket, ticket.guildKey || guildKeyFromId(ticket.guildId));
    if (!channel) return { ok: false, error: 'Destek kanalı bulunamadı ve yeniden açılamadı.' };
  }

  const result = { ok: true };
  if (mode === 'server') {
    const member = await channel.guild.members.fetch(ticket.userId).catch(() => null);
    if (!member) {
      const invite = (config.SERVER_INVITE_LINKS || {})[channel.guild.id];
      return { ok: false, error: `Sunucu ticket'ı için ${channel.guild.name} sunucusunda olman gerekiyor.${invite ? ' Davet: ' + invite : ''}` };
    }
    await channel.permissionOverwrites.edit(ticket.userId, {
      ViewChannel: true, SendMessages: true, ReadMessageHistory: true, AttachFiles: true, EmbedLinks: true
    }).catch(() => {});
    result.channelUrl = `https://discord.com/channels/${channel.guild.id}/${channel.id}`;
    result.message = `🖥️ Talebin artık sunucu ticket'ı: ${result.channelUrl}`;
  } else {
    await channel.permissionOverwrites.delete(ticket.userId).catch(() => {});
    if (mode === 'dm') {
      // Aynı anda tek DM ticket: diğer DM modundaki talepleri web'e al
      const others = await Ticket.find({ userId: ticket.userId, status: 'open', deliveryMode: 'dm' });
      for (const t of others || []) {
        if (t.ticketId !== ticket.ticketId) { t.deliveryMode = 'web'; await t.save(); }
      }
      result.message = '💬 Talebin artık DM Ticket. Bu sohbete yazdığın her mesaj yetkililere iletilir.';
    } else {
      result.message = '🌐 Talebin web sohbetine taşındı: ' + ticketUrl(ticket.ticketId);
    }
  }

  ticket.deliveryMode = mode;
  if (!Array.isArray(ticket.messages)) ticket.messages = [];
  ticket.messages.push({
    id: `sys-${Date.now()}`,
    sender: 'system',
    senderName: 'Sistem',
    content: `Sohbet modu değişti: ${MODE_LABELS[mode]}${mode === 'server' ? ' (kullanıcı artık Discord kanalını görüyor)' : ''}.`,
    createdAt: new Date()
  });
  await ticket.save();
  try { require('../../models/Store').saveStoreNow(); } catch (_) { }

  await channel.send({
    content: `🔁 **Mod değişti:** ${MODE_LABELS[mode]}${actorName ? ` (${actorName})` : ''}` +
      (mode === 'server' ? ` — <@${ticket.userId}> artık bu kanalı görüyor.` :
        mode === 'dm' ? ' — buraya yazdıklarınız kullanıcının DM\'ine gider.' :
          ' — kullanıcı bu kanalı görmez, mesajlar web sohbetine gider.'),
    allowedMentions: { users: mode === 'server' ? [ticket.userId] : [] }
  }).catch(() => {});

  if (mode === 'dm') {
    const user = await client.users.fetch(ticket.userId).catch(() => null);
    await user?.send({
      embeds: [new EmbedBuilder()
        .setColor(0x7c6af7)
        .setTitle(`💬 DM Ticket aktif · #${ticket.ticketId}`)
        .setDescription('Artık bu talep DM üzerinden devam ediyor. Buraya yazdığın mesajlar ve dosyalar doğrudan yetkili ekibe iletilir; yanıtlar da buraya gelir. Sohbet geçmişin sitede de görünmeye devam eder.')
        .setTimestamp()],
      components: [conversionButtons(ticket, { includeContinue: true })]
    }).catch(() => {});
  }
  return result;
}

async function handleModeButton(interaction) {
  const rest = interaction.customId.slice(MODE_BUTTON_PREFIX.length);
  const [mode, ticketId] = rest.split(':');
  const ticket = await Ticket.findOne({ ticketId });
  if (!ticket) return interaction.reply({ content: '❌ Talep bulunamadı.', ephemeral: true });
  if (ticket.userId !== interaction.user.id) {
    return interaction.reply({ content: '❌ Bu talep sana ait değil.', ephemeral: true });
  }
  await interaction.deferReply({ ephemeral: true }).catch(() => {});
  const res = await setDeliveryMode(interaction.client, ticket, mode, { actorName: interaction.user.username });
  const content = res.ok
    ? res.message + (mode === 'server' ? '\n\n⚠️ Sunucu ticket\'ı önerilmez: yazışmalar diğer bildirimlerin arasında kaybolabilir. İstediğin zaman web\'e geri dönebilirsin.' : '')
    : '❌ ' + res.error;
  return interaction.editReply({ content, components: res.ok ? [conversionButtons(ticket)] : [] }).catch(() => {});
}

module.exports = {
  GUILD_TARGETS,
  MODES,
  MODE_LABELS,
  MODE_BUTTON_PREFIX,
  resolveGuildKey,
  getMode,
  ticketUrl,
  provisionStaffChannel,
  buildStaffOnlyOverwrites,
  markTicketViewed,
  isUserViewingTicket,
  sendCreatedNotice,
  onStaffChannelMessage,
  onStaffWebMessage,
  handleUserDM,
  setDeliveryMode,
  handleModeButton
};
