'use strict';

/**
 * TMT Moderasyon Servisi
 *
 *  - Normal ban  : yalnızca komutun yazıldığı TMT sunucusundan.
 *  - TMT ban     : bütün TMT sunucularından (35 sunucu). Ban Affı Sunucusu HARİÇ tutulur,
 *                  aksi halde banlanan kişi af talebi açamaz.
 *  - Banlanan kişiye Components V2 DM (sebep, yetkili, süre, Ban Affı Sunucusu davet butonu).
 *  - Süreli ban/TMT ban kayıtları `tmtCases` koleksiyonunda tutulur, süresi dolanlar otomatik kaldırılır.
 *  - e! prefix komutları yalnızca TMT sunucularında çalışır (bkz. handleTmtPrefixMessage).
 *
 * Ortam değişkenleri (opsiyonel):
 *  - TMT_GLOBAL_MOD_ROLE_IDS : Ana TMT sunucusunda TMT ban/unban yetkisi veren rol ID'leri (virgülle)
 *  - TMT_MOD_LOG_CHANNEL_ID  : Tüm TMT ceza kayıtlarının da düşeceği merkezi log kanalı
 *  - TMT_BAN_APPEAL_INVITE   : Ban Affı Sunucusu davet linki (yoksa bot kalıcı davet oluşturur)
 */

const { PermissionFlagsBits, ButtonStyle, ChannelType } = require('discord.js');
const C = require('../utils/componentsV2Factory');
const {
  TMT_ALL_SERVERS,
  TMT_MAIN_GUILD_ID,
  TMT_BAN_APPEAL_GUILD_ID,
  isTmtGuild,
  getTmtServer,
} = require('../config/tmtSubServers');

const PREFIX = 'e!';
const MAX_TIMEOUT_MS = 28 * 24 * 60 * 60 * 1000;
const SWEEP_INTERVAL_MS = 60 * 1000;

// ─── Veri ────────────────────────────────────────────────────────────────────

function store() {
  return require('../../models/Store');
}

function cases() {
  return store().collections.tmtCases;
}

function nextCaseNo() {
  const { appMeta, saveStoreNow } = store();
  const meta = appMeta.findOne({ key: 'tmtCaseCounter' });
  const next = (meta?.value || 0) + 1;
  if (meta) { meta.value = next; meta.save(); } else appMeta.create({ key: 'tmtCaseCounter', value: next });
  saveStoreNow();
  return next;
}

function createCase(data) {
  const doc = cases().create({ caseNo: nextCaseNo(), active: true, ...data, at: Date.now() });
  store().saveStoreNow();
  return doc;
}

function closeCases(query, extra = {}) {
  const n = cases().update(query, { $set: { active: false, closedAt: Date.now(), ...extra } });
  if (n) store().saveStoreNow();
  return n;
}

function getUserCases(userId) {
  return cases().find({ userId: String(userId) }).sort({ at: -1 });
}

// ─── Süre ────────────────────────────────────────────────────────────────────

const UNIT_MS = {
  sn: 1000, s: 1000,
  dk: 60e3, m: 60e3,
  sa: 3600e3, h: 3600e3,
  g: 86400e3, d: 86400e3,
  hf: 7 * 86400e3, w: 7 * 86400e3,
  ay: 30 * 86400e3,
};

/** "10dk", "2sa", "7g", "1hf", "1ay" (veya 10m/2h/7d/1w) → ms. Geçersizse null. */
function parseDuration(input) {
  const m = String(input || '').trim().toLowerCase().match(/^(\d+)\s*(sn|dk|sa|hf|ay|s|m|h|g|d|w)$/);
  if (!m) return null;
  const ms = Number(m[1]) * UNIT_MS[m[2]];
  return ms > 0 ? ms : null;
}

function formatDuration(ms) {
  if (!ms) return 'Kalıcı';
  const parts = [];
  const units = [['gün', 86400e3], ['saat', 3600e3], ['dakika', 60e3]];
  let rest = ms;
  for (const [label, size] of units) {
    const n = Math.floor(rest / size);
    if (n) { parts.push(`${n} ${label}`); rest -= n * size; }
  }
  return parts.join(' ') || `${Math.round(ms / 1000)} saniye`;
}

// ─── Yetki ───────────────────────────────────────────────────────────────────

function envIds(name) {
  return String(process.env[name] || '').split(',').map((s) => s.trim()).filter(Boolean);
}

/** TMT ban / TMT unban yetkisi: Ana TMT sunucusunda Yönetici, Üyeleri Yasakla veya env rolü. */
async function canGlobalModerate(client, userId) {
  const main = client.guilds.cache.get(TMT_MAIN_GUILD_ID);
  if (!main) return false;
  if (main.ownerId === userId) return true;
  const member = await main.members.fetch(userId).catch(() => null);
  if (!member) return false;
  if (member.permissions.has(PermissionFlagsBits.Administrator) || member.permissions.has(PermissionFlagsBits.BanMembers)) return true;
  const roles = envIds('TMT_GLOBAL_MOD_ROLE_IDS');
  return roles.some((r) => member.roles.cache.has(r));
}

/** Yetkili, hedefin üzerinde mi? (sahip her zaman; aksi halde en yüksek rol karşılaştırması) */
function outranks(executor, target) {
  if (!target) return true;
  if (executor.guild.ownerId === executor.id) return true;
  if (target.id === executor.guild.ownerId) return false;
  return executor.roles.highest.comparePositionTo(target.roles.highest) > 0;
}

function botOutranks(guild, target) {
  if (!target) return true;
  const me = guild.members.me;
  if (!me || target.id === guild.ownerId) return false;
  return me.roles.highest.comparePositionTo(target.roles.highest) > 0;
}

// ─── Ban Affı daveti ─────────────────────────────────────────────────────────

let cachedAppealInvite = null;

async function getAppealInvite(client) {
  if (process.env.TMT_BAN_APPEAL_INVITE) return process.env.TMT_BAN_APPEAL_INVITE;
  if (cachedAppealInvite) return cachedAppealInvite;
  const { appMeta, saveStoreNow } = store();
  const meta = appMeta.findOne({ key: 'tmtBanAppealInvite' });
  if (meta?.url) return (cachedAppealInvite = meta.url);

  const guild = client.guilds.cache.get(TMT_BAN_APPEAL_GUILD_ID);
  if (guild) {
    try {
      await guild.channels.fetch().catch(() => {});
      const channel = guild.rulesChannel || guild.systemChannel ||
        guild.channels.cache.find((c) => c.type === ChannelType.GuildText && c.permissionsFor(guild.members.me)?.has(PermissionFlagsBits.CreateInstantInvite));
      if (channel) {
        const invite = await channel.createInvite({ maxAge: 0, maxUses: 0, unique: false, reason: 'TMT Ban Affı kalıcı davet' });
        if (meta) { meta.url = invite.url; meta.save(); } else appMeta.create({ key: 'tmtBanAppealInvite', url: invite.url });
        saveStoreNow();
        return (cachedAppealInvite = invite.url);
      }
    } catch (err) {
      console.warn('[TMT Mod] Ban affı daveti oluşturulamadı:', err.message);
    }
  }
  return getTmtServer(TMT_BAN_APPEAL_GUILD_ID)?.inviteUrl || null;
}

// ─── DM ──────────────────────────────────────────────────────────────────────

const ACTION_META = {
  ban:     { title: 'Sunucudan Yasaklandınız', color: 0xef4444, icon: '🔨' },
  tmtban:  { title: 'TMT Genelinden Yasaklandınız', color: 0xb91c1c, icon: '⛔' },
  kick:    { title: 'Sunucudan Atıldınız', color: 0xf97316, icon: '👢' },
  mute:    { title: 'Susturuldunuz', color: 0xf59e0b, icon: '🔇' },
  warn:    { title: 'Uyarı Aldınız', color: 0xeab308, icon: '⚠️' },
  unban:   { title: 'Yasağınız Kaldırıldı', color: 0x22c55e, icon: '✅' },
  tmtunban:{ title: 'TMT Yasağınız Kaldırıldı', color: 0x22c55e, icon: '✅' },
  unmute:  { title: 'Susturmanız Kaldırıldı', color: 0x22c55e, icon: '🔊' },
};

async function sendPunishmentDm(client, user, { type, guildName, reason, moderator, durationMs, caseNo }) {
  const meta = ACTION_META[type] || ACTION_META.warn;
  const isBan = type === 'ban' || type === 'tmtban';
  const scope = type === 'tmtban' || type === 'tmtunban' ? 'Tüm TMT sunucuları' : guildName;

  const lines = [
    `**Kapsam:** ${scope}`,
    `**Sebep:** ${reason || 'Belirtilmedi'}`,
    `**Yetkili:** ${moderator ? `${moderator.tag || moderator.username} (\`${moderator.id}\`)` : 'Sistem'}`,
  ];
  if (['ban', 'tmtban', 'mute'].includes(type)) {
    lines.push(`**Süre:** ${formatDuration(durationMs)}${durationMs ? ` (bitiş <t:${Math.floor((Date.now() + durationMs) / 1000)}:R>)` : ''}`);
  }
  if (caseNo) lines.push(`**Kayıt No:** #${caseNo}`);

  const inner = [
    ...C.headerBlock(meta.title, meta.icon),
    C.text(lines.join('\n')),
  ];
  if (isBan) {
    const invite = await getAppealInvite(client);
    inner.push(C.separator(true));
    inner.push(C.text('Bu kararın hatalı olduğunu düşünüyorsanız **Ban Affı Sunucusu**na katılıp **Ban Affı Talebi Aç** butonuyla talep oluşturabilirsiniz.'));
    if (invite) inner.push(C.actionRow([{ label: 'Ban Affı Sunucusuna Katıl', style: ButtonStyle.Link, url: invite, emoji: '⚖️' }]));
  }
  inner.push(C.separator(false));
  inner.push(C.text(`-# TMT Moderasyon • <t:${Math.floor(Date.now() / 1000)}:F>`));

  try {
    await user.send({ flags: C.FLAGS, components: [C.container(meta.color, inner)] });
    return true;
  } catch {
    return false;
  }
}

// ─── Log ─────────────────────────────────────────────────────────────────────

async function findGuildLogChannel(guild) {
  await guild.channels.fetch().catch(() => {});
  return guild.channels.cache.find((c) => c.type === ChannelType.GuildText && /mod-?log|ceza-?log|moderasyon-?log/i.test(c.name || '')) || null;
}

async function logAction(client, guild, { type, target, moderator, reason, durationMs, caseNo, extra }) {
  const meta = ACTION_META[type] || ACTION_META.warn;
  const payload = {
    flags: C.FLAGS,
    components: [C.container(meta.color, [
      C.text(`### ${meta.icon} ${type.toUpperCase()} • #${caseNo || '-'}`),
      C.text([
        `**Kullanıcı:** <@${target.id}> (\`${target.id}\`)`,
        `**Yetkili:** <@${moderator.id}> (\`${moderator.id}\`)`,
        `**Sunucu:** ${guild?.name || '-'}`,
        `**Sebep:** ${reason || 'Belirtilmedi'}`,
        durationMs !== undefined ? `**Süre:** ${formatDuration(durationMs)}` : null,
        extra || null,
      ].filter(Boolean).join('\n')),
    ])],
    allowedMentions: { parse: [] },
  };
  const targets = [];
  if (guild) targets.push(findGuildLogChannel(guild));
  if (process.env.TMT_MOD_LOG_CHANNEL_ID) targets.push(client.channels.fetch(process.env.TMT_MOD_LOG_CHANNEL_ID).catch(() => null));
  const channels = [...new Set((await Promise.all(targets)).filter(Boolean))];
  await Promise.all(channels.map((ch) => ch.send(payload).catch(() => {})));
}

// ─── Çekirdek işlemler ───────────────────────────────────────────────────────

/**
 * Bu sistemin attığı banlar birkaç dakika işaretli tutulur: guildBanAdd olayında ban sebebi gelmez,
 * bu yüzden voiceHandler genel itiraz DM'ini bu işarete bakarak atlar (yoksa TMT ban'da 34 DM gider).
 */
const SYSTEM_BAN_WINDOW_MS = 5 * 60 * 1000;
const systemBans = new Map();
function markSystemBan(userId) {
  systemBans.set(String(userId), Date.now() + SYSTEM_BAN_WINDOW_MS);
}
function isSystemBan(userId) {
  const until = systemBans.get(String(userId));
  if (!until) return false;
  if (until < Date.now()) { systemBans.delete(String(userId)); return false; }
  return true;
}

/** Botun bulunmadığı TMT sunucuları. */
function getMissingTmtGuilds(client) {
  return TMT_ALL_SERVERS.filter((s) => !client.guilds.cache.has(s.guildId));
}

function tmtBanTargets(client) {
  return TMT_ALL_SERVERS
    .filter((s) => s.guildId !== TMT_BAN_APPEAL_GUILD_ID)
    .map((s) => client.guilds.cache.get(s.guildId))
    .filter(Boolean);
}

async function globalBan(client, userId, reason) {
  const guilds = tmtBanTargets(client);
  const results = await Promise.allSettled(guilds.map((g) => g.bans.create(userId, { reason: reason.slice(0, 500), deleteMessageSeconds: 0 })));
  const failed = guilds.filter((_, i) => results[i].status === 'rejected').map((g) => g.name);
  return { ok: guilds.length - failed.length, total: guilds.length, failed };
}

async function globalUnban(client, userId, reason) {
  const guilds = tmtBanTargets(client);
  const results = await Promise.allSettled(guilds.map((g) => g.bans.remove(userId, reason.slice(0, 500))));
  // "Unknown Ban" (10026) = zaten banlı değil; hata sayılmaz
  const failed = guilds.filter((_, i) => results[i].status === 'rejected' && results[i].reason?.code !== 10026).map((g) => g.name);
  const removed = results.filter((r) => r.status === 'fulfilled').length;
  return { removed, total: guilds.length, failed };
}

/** Kullanıcının TMT sunucularındaki aktif banları (Discord tarafı). */
async function findTmtBans(client, userId) {
  const guilds = TMT_ALL_SERVERS.map((s) => client.guilds.cache.get(s.guildId)).filter(Boolean);
  const res = await Promise.all(guilds.map((g) => g.bans.fetch({ user: userId, force: true }).then((b) => ({ guild: g, ban: b })).catch(() => null)));
  return res.filter(Boolean);
}

/**
 * Ban uygular. scope: 'local' | 'tmt'
 * @returns {{ok:boolean, message:string}}
 */
async function applyBan({ client, guild, moderator, user, reason, durationMs, scope }) {
  const type = scope === 'tmt' ? 'tmtban' : 'ban';
  const c = createCase({
    kind: type, guildId: guild.id, userId: user.id, moderatorId: moderator.id, reason,
    expiresAt: durationMs ? Date.now() + durationMs : null,
  });
  // DM, ban'dan ÖNCE gönderilir (ortak sunucu kalmayınca DM gitmeyebilir)
  const dmOk = await sendPunishmentDm(client, user, { type, guildName: guild.name, reason, moderator, durationMs, caseNo: c.caseNo });
  const fullReason = `[${type === 'tmtban' ? 'TMT BAN' : 'BAN'} #${c.caseNo}] ${reason} | Yetkili: ${moderator.tag || moderator.id}`;
  markSystemBan(user.id);

  let summary;
  if (scope === 'tmt') {
    const r = await globalBan(client, user.id, fullReason);
    if (!r.ok) { closeCases({ _id: c._id }, { error: 'ban_failed' }); return { ok: false, message: 'Hiçbir TMT sunucusunda ban uygulanamadı.' }; }
    summary = `${r.ok}/${r.total} TMT sunucusunda banlandı.${r.failed.length ? `\nBaşarısız: ${r.failed.join(', ')}` : ''}`;
  } else {
    try {
      await guild.bans.create(user.id, { reason: fullReason.slice(0, 500), deleteMessageSeconds: 0 });
    } catch (err) {
      closeCases({ _id: c._id }, { error: 'ban_failed' });
      return { ok: false, message: `Ban uygulanamadı: ${err.message}` };
    }
    summary = `**${guild.name}** sunucusundan banlandı.`;
  }
  await logAction(client, guild, { type, target: user, moderator, reason, durationMs: durationMs || 0, caseNo: c.caseNo });
  return { ok: true, caseNo: c.caseNo, message: `${summary}\nSüre: **${formatDuration(durationMs)}** • DM: ${dmOk ? 'iletildi' : 'iletilemedi'} • Kayıt #${c.caseNo}` };
}

async function applyUnban({ client, guild, moderator, userId, reason, scope, notify = true }) {
  const type = scope === 'tmt' ? 'tmtunban' : 'unban';
  const fullReason = `[${type.toUpperCase()}] ${reason} | Yetkili: ${moderator.tag || moderator.id}`;
  let summary;
  if (scope === 'tmt') {
    const r = await globalUnban(client, userId, fullReason);
    closeCases({ userId: String(userId), kind: 'tmtban', active: true }, { closedBy: moderator.id });
    closeCases({ userId: String(userId), kind: 'ban', active: true }, { closedBy: moderator.id });
    summary = `${r.removed}/${r.total} TMT sunucusunda ban kaldırıldı.${r.failed.length ? `\nBaşarısız: ${r.failed.join(', ')}` : ''}`;
  } else {
    try {
      await guild.bans.remove(userId, fullReason.slice(0, 500));
    } catch (err) {
      return { ok: false, message: err.code === 10026 ? 'Bu kullanıcı bu sunucuda banlı değil.' : `Ban kaldırılamadı: ${err.message}` };
    }
    closeCases({ userId: String(userId), kind: 'ban', guildId: guild.id, active: true }, { closedBy: moderator.id });
    summary = `**${guild.name}** sunucusundaki ban kaldırıldı.`;
  }
  const c = createCase({ kind: type, guildId: guild?.id || null, userId: String(userId), moderatorId: moderator.id, reason, active: false });
  const user = await client.users.fetch(userId).catch(() => null);
  if (user && notify) await sendPunishmentDm(client, user, { type, guildName: guild?.name, reason, moderator, caseNo: c.caseNo });
  await logAction(client, guild, { type, target: user || { id: userId }, moderator, reason, caseNo: c.caseNo });
  return { ok: true, caseNo: c.caseNo, message: summary };
}

/** Süresi dolan süreli banları kaldırır. */
async function sweepExpired(client) {
  const now = Date.now();
  const expired = cases().find({ active: true }).filter((c) => (c.kind === 'ban' || c.kind === 'tmtban') && c.expiresAt && c.expiresAt <= now);
  for (const c of expired) {
    const reason = `Süreli ban sona erdi (#${c.caseNo})`;
    try {
      if (c.kind === 'tmtban') {
        await globalUnban(client, c.userId, reason);
      } else {
        const g = client.guilds.cache.get(c.guildId);
        if (g) await g.bans.remove(c.userId, reason).catch(() => {});
      }
    } finally {
      closeCases({ _id: c._id }, { closedBy: 'system' });
    }
  }
}

let sweepTimer = null;
function startSweep(client) {
  if (sweepTimer) return;
  sweepTimer = setInterval(() => sweepExpired(client).catch((e) => console.error('[TMT Mod] sweep:', e.message)), SWEEP_INTERVAL_MS);
  sweepTimer.unref?.();
}

/**
 * Buton/komut için gizli (ephemeral) defer. handlers/index.js'teki 1.8 sn otomatik defer
 * önce davrandıysa onu bekler ve tekrar defer etmez; sonrasında editReply güvenle kullanılır.
 */
async function ackEphemeral(interaction) {
  if (interaction._deferPromise) await interaction._deferPromise.catch(() => {});
  if (interaction.deferred || interaction.replied) return;
  interaction._ackInFlight = true;
  await interaction.deferReply({ flags: 64 });
}

// ─── Prefix komutları ────────────────────────────────────────────────────────

function normalize(s) {
  return String(s || '').toLowerCase()
    .replace(/ı/g, 'i').replace(/ş/g, 's').replace(/ğ/g, 'g').replace(/ü/g, 'u').replace(/ö/g, 'o').replace(/ç/g, 'c');
}

async function resolveUser(client, raw) {
  const id = String(raw || '').replace(/[<@!>]/g, '');
  if (!/^\d{15,22}$/.test(id)) return null;
  return client.users.fetch(id).catch(() => null);
}

function v2Reply(message, color, title, body) {
  return message.reply({
    flags: C.FLAGS,
    components: [C.container(color, [C.text(`### ${title}`), C.text(body)])],
    allowedMentions: { repliedUser: false, parse: [] },
  }).catch(() => {});
}
const ok = (m, t, b) => v2Reply(m, 0x22c55e, `✅ ${t}`, b);
const fail = (m, b) => v2Reply(m, 0xef4444, '❌ İşlem yapılamadı', b);

/** Hedef üye kontrolleri (kendisi / bot / hiyerarşi). Hata metni ya da null döner. */
function checkTarget(message, user, member) {
  if (user.id === message.author.id) return 'Kendine işlem uygulayamazsın.';
  if (user.id === message.client.user.id) return 'Bota işlem uygulayamazsın.';
  if (member && !outranks(message.member, member)) return 'Bu kullanıcı senden yüksek ya da eşit role sahip.';
  if (member && !botOutranks(message.guild, member)) return 'Botun rolü bu kullanıcıyı yönetmek için yeterince yüksek değil.';
  return null;
}

/** "[süre] sebep..." → { durationMs, reason } */
function splitDurationReason(args) {
  const durationMs = parseDuration(args[0]);
  const rest = durationMs ? args.slice(1) : args;
  return { durationMs, reason: rest.join(' ').trim() || 'Belirtilmedi' };
}

const HELP_TEXT = [
  '`e!ban @kişi [süre] sebep` — Bu sunucudan banlar',
  '`e!tmtban @kişi [süre] sebep` — Tüm TMT sunucularından banlar',
  '`e!unban <id> [sebep]` • `e!tmtunban <id> [sebep]`',
  '`e!mute @kişi <süre> [sebep]` • `e!unmute @kişi`',
  '`e!kick @kişi [sebep]` • `e!uyar @kişi sebep`',
  '`e!uyarilar @kişi` • `e!uyarisil <kayıtNo>` • `e!sicil @kişi`',
  '`e!sil <1-100>` — Mesaj temizler',
  '`e!tmtdurum` — Botun bulunduğu/bulunmadığı TMT sunucuları',
  '',
  'Süre: `10dk` `2sa` `7g` `2hf` `1ay` (veya `10m` `2h` `7d` `1w`). Süre yazılmazsa ban kalıcıdır.',
].join('\n');

const COMMANDS = {
  async ban(message, args) { return banCommand(message, args, 'local'); },
  async tmtban(message, args) { return banCommand(message, args, 'tmt'); },
  async unban(message, args) { return unbanCommand(message, args, 'local'); },
  async tmtunban(message, args) { return unbanCommand(message, args, 'tmt'); },

  async mute(message, args) {
    if (!message.member.permissions.has(PermissionFlagsBits.ModerateMembers)) return fail(message, 'Bu komut için **Üyelere Zaman Aşımı Uygula** yetkisi gerekir.');
    const user = await resolveUser(message.client, args[0]);
    if (!user) return fail(message, 'Kullanım: `e!mute @kişi <süre> [sebep]`');
    const member = await message.guild.members.fetch(user.id).catch(() => null);
    if (!member) return fail(message, 'Kullanıcı bu sunucuda değil.');
    const err = checkTarget(message, user, member);
    if (err) return fail(message, err);
    const durationMs = parseDuration(args[1]);
    if (!durationMs) return fail(message, 'Geçerli bir süre yaz: `10dk`, `2sa`, `7g` …');
    if (durationMs > MAX_TIMEOUT_MS) return fail(message, 'Susturma en fazla 28 gün olabilir.');
    const reason = args.slice(2).join(' ') || 'Belirtilmedi';
    try {
      await member.timeout(durationMs, `${reason} | Yetkili: ${message.author.tag}`);
    } catch (e) { return fail(message, `Susturulamadı: ${e.message}`); }
    const c = createCase({ kind: 'mute', guildId: message.guild.id, userId: user.id, moderatorId: message.author.id, reason, expiresAt: Date.now() + durationMs, active: false });
    await sendPunishmentDm(message.client, user, { type: 'mute', guildName: message.guild.name, reason, moderator: message.author, durationMs, caseNo: c.caseNo });
    await logAction(message.client, message.guild, { type: 'mute', target: user, moderator: message.author, reason, durationMs, caseNo: c.caseNo });
    return ok(message, 'Susturuldu', `<@${user.id}> **${formatDuration(durationMs)}** susturuldu. Kayıt #${c.caseNo}`);
  },

  async unmute(message, args) {
    if (!message.member.permissions.has(PermissionFlagsBits.ModerateMembers)) return fail(message, 'Bu komut için **Üyelere Zaman Aşımı Uygula** yetkisi gerekir.');
    const user = await resolveUser(message.client, args[0]);
    const member = user && await message.guild.members.fetch(user.id).catch(() => null);
    if (!member) return fail(message, 'Kullanım: `e!unmute @kişi` (kişi sunucuda olmalı)');
    try { await member.timeout(null, `Susturma kaldırıldı | Yetkili: ${message.author.tag}`); } catch (e) { return fail(message, e.message); }
    await logAction(message.client, message.guild, { type: 'unmute', target: user, moderator: message.author, reason: 'Susturma kaldırıldı' });
    return ok(message, 'Susturma kaldırıldı', `<@${user.id}> artık konuşabilir.`);
  },

  async kick(message, args) {
    if (!message.member.permissions.has(PermissionFlagsBits.KickMembers)) return fail(message, 'Bu komut için **Üyeleri At** yetkisi gerekir.');
    const user = await resolveUser(message.client, args[0]);
    const member = user && await message.guild.members.fetch(user.id).catch(() => null);
    if (!member) return fail(message, 'Kullanım: `e!kick @kişi [sebep]` (kişi sunucuda olmalı)');
    const err = checkTarget(message, user, member);
    if (err) return fail(message, err);
    const reason = args.slice(1).join(' ') || 'Belirtilmedi';
    const c = createCase({ kind: 'kick', guildId: message.guild.id, userId: user.id, moderatorId: message.author.id, reason, active: false });
    await sendPunishmentDm(message.client, user, { type: 'kick', guildName: message.guild.name, reason, moderator: message.author, caseNo: c.caseNo });
    try { await member.kick(`${reason} | Yetkili: ${message.author.tag}`); } catch (e) { return fail(message, `Atılamadı: ${e.message}`); }
    await logAction(message.client, message.guild, { type: 'kick', target: user, moderator: message.author, reason, caseNo: c.caseNo });
    return ok(message, 'Atıldı', `<@${user.id}> sunucudan atıldı. Kayıt #${c.caseNo}`);
  },

  async uyar(message, args) {
    if (!message.member.permissions.has(PermissionFlagsBits.ModerateMembers)) return fail(message, 'Bu komut için **Üyelere Zaman Aşımı Uygula** yetkisi gerekir.');
    const user = await resolveUser(message.client, args[0]);
    if (!user) return fail(message, 'Kullanım: `e!uyar @kişi sebep`');
    const member = await message.guild.members.fetch(user.id).catch(() => null);
    const err = checkTarget(message, user, member);
    if (err) return fail(message, err);
    const reason = args.slice(1).join(' ');
    if (!reason) return fail(message, 'Uyarı sebebi yazmalısın.');
    const c = createCase({ kind: 'warn', guildId: message.guild.id, userId: user.id, moderatorId: message.author.id, reason });
    const total = cases().find({ userId: user.id, kind: 'warn', active: true }).length;
    await sendPunishmentDm(message.client, user, { type: 'warn', guildName: message.guild.name, reason, moderator: message.author, caseNo: c.caseNo });
    await logAction(message.client, message.guild, { type: 'warn', target: user, moderator: message.author, reason, caseNo: c.caseNo, extra: `**Aktif uyarı:** ${total}` });
    return ok(message, 'Uyarıldı', `<@${user.id}> uyarıldı. Aktif uyarı sayısı: **${total}** • Kayıt #${c.caseNo}`);
  },

  async uyarilar(message, args) {
    if (!message.member.permissions.has(PermissionFlagsBits.ModerateMembers)) return fail(message, 'Yetkin yok.');
    const user = await resolveUser(message.client, args[0]);
    if (!user) return fail(message, 'Kullanım: `e!uyarilar @kişi`');
    const list = getUserCases(user.id).filter((c) => c.kind === 'warn' && c.active);
    if (!list.length) return ok(message, 'Uyarılar', `<@${user.id}> için aktif uyarı yok.`);
    return ok(message, `Uyarılar (${list.length})`, list.slice(0, 15).map((c) => `**#${c.caseNo}** <t:${Math.floor(c.at / 1000)}:d> — ${c.reason} (<@${c.moderatorId}>)`).join('\n'));
  },

  async uyarisil(message, args) {
    if (!message.member.permissions.has(PermissionFlagsBits.ModerateMembers)) return fail(message, 'Yetkin yok.');
    const no = Number(String(args[0] || '').replace('#', ''));
    const c = no && cases().findOne({ caseNo: no });
    if (!c || c.kind !== 'warn') return fail(message, 'Kullanım: `e!uyarisil <kayıtNo>` (geçerli bir uyarı kaydı)');
    closeCases({ _id: c._id }, { closedBy: message.author.id });
    return ok(message, 'Uyarı silindi', `#${no} numaralı uyarı pasif hale getirildi.`);
  },

  async sicil(message, args) {
    if (!message.member.permissions.has(PermissionFlagsBits.ModerateMembers)) return fail(message, 'Yetkin yok.');
    const user = await resolveUser(message.client, args[0]);
    if (!user) return fail(message, 'Kullanım: `e!sicil @kişi`');
    const list = getUserCases(user.id);
    if (!list.length) return ok(message, 'Sicil', `<@${user.id}> için kayıt yok.`);
    return ok(message, `Sicil — ${user.tag} (${list.length})`, list.slice(0, 15).map((c) =>
      `**#${c.caseNo}** \`${c.kind}\`${c.active ? ' • aktif' : ''} <t:${Math.floor(c.at / 1000)}:d> — ${String(c.reason || '').slice(0, 80)}`).join('\n'));
  },

  async sil(message, args) {
    if (!message.member.permissions.has(PermissionFlagsBits.ManageMessages)) return fail(message, 'Bu komut için **Mesajları Yönet** yetkisi gerekir.');
    const n = Math.min(100, Math.max(1, Number(args[0]) || 0));
    if (!Number(args[0])) return fail(message, 'Kullanım: `e!sil <1-100>`');
    await message.delete().catch(() => {});
    const deleted = await message.channel.bulkDelete(n, true).catch(() => null);
    const note = await message.channel.send(`🧹 ${deleted?.size || 0} mesaj silindi.`).catch(() => null);
    if (note) setTimeout(() => note.delete().catch(() => {}), 5000);
  },

  async tmtdurum(message) {
    if (!(await canGlobalModerate(message.client, message.author.id))) return fail(message, 'Bu komut TMT ban yetkisi olanlara açıktır.');
    const missing = getMissingTmtGuilds(message.client);
    const body = missing.length
      ? `Bot **${TMT_ALL_SERVERS.length - missing.length}/${TMT_ALL_SERVERS.length}** TMT sunucusunda.\n\n**Eksik sunucular:**\n${missing.map((s) => `• ${s.name} (\`${s.guildId}\`)`).join('\n')}`
      : `Bot **${TMT_ALL_SERVERS.length}/${TMT_ALL_SERVERS.length}** TMT sunucusunun hepsinde. ✅`;
    return ok(message, 'TMT Sunucu Durumu', body);
  },

  async tmtyardim(message) {
    return v2Reply(message, 0x3b82f6, '📘 TMT Moderasyon Komutları', HELP_TEXT);
  },
};

const ALIASES = {
  yasakla: 'ban', tmtyasakla: 'tmtban', yasakkaldir: 'unban', tmtyasakkaldir: 'tmtunban',
  sustur: 'mute', timeout: 'mute', susturkaldir: 'unmute', untimeout: 'unmute',
  at: 'kick', warn: 'uyar', warns: 'uyarilar', uyarisi: 'uyarilar', unwarn: 'uyarisil', delwarn: 'uyarisil',
  temizle: 'sil', purge: 'sil', clear: 'sil', ceza: 'sicil', cezalar: 'sicil', tmthelp: 'tmtyardim',
};

async function banCommand(message, args, scope) {
  const usage = scope === 'tmt' ? '`e!tmtban @kişi [süre] sebep`' : '`e!ban @kişi [süre] sebep`';
  if (scope === 'tmt') {
    if (!(await canGlobalModerate(message.client, message.author.id))) return fail(message, 'TMT ban için Ana TMT sunucusunda **Üyeleri Yasakla** yetkisi (veya TMT ban rolü) gerekir.');
  } else if (!message.member.permissions.has(PermissionFlagsBits.BanMembers)) {
    return fail(message, 'Bu komut için **Üyeleri Yasakla** yetkisi gerekir.');
  }
  const user = await resolveUser(message.client, args[0]);
  if (!user) return fail(message, `Kullanım: ${usage}`);
  const member = await message.guild.members.fetch(user.id).catch(() => null);
  const err = checkTarget(message, user, member);
  if (err) return fail(message, err);
  if (scope === 'tmt' && (await canGlobalModerate(message.client, user.id))) return fail(message, 'TMT ban yetkisine sahip bir yetkili TMT genelinden banlanamaz.');
  const { durationMs, reason } = splitDurationReason(args.slice(1));
  const r = await applyBan({ client: message.client, guild: message.guild, moderator: message.author, user, reason, durationMs, scope });
  return r.ok ? ok(message, scope === 'tmt' ? 'TMT Ban uygulandı' : 'Ban uygulandı', `<@${user.id}> (\`${user.id}\`)\n${r.message}`) : fail(message, r.message);
}

async function unbanCommand(message, args, scope) {
  if (scope === 'tmt') {
    if (!(await canGlobalModerate(message.client, message.author.id))) return fail(message, 'TMT unban için Ana TMT sunucusunda **Üyeleri Yasakla** yetkisi (veya TMT ban rolü) gerekir.');
  } else if (!message.member.permissions.has(PermissionFlagsBits.BanMembers)) {
    return fail(message, 'Bu komut için **Üyeleri Yasakla** yetkisi gerekir.');
  }
  const id = String(args[0] || '').replace(/[<@!>]/g, '');
  if (!/^\d{15,22}$/.test(id)) return fail(message, `Kullanım: \`e!${scope === 'tmt' ? 'tmtunban' : 'unban'} <kullanıcıId> [sebep]\``);
  const reason = args.slice(1).join(' ') || 'Belirtilmedi';
  const r = await applyUnban({ client: message.client, guild: message.guild, moderator: message.author, userId: id, reason, scope });
  return r.ok ? ok(message, 'Ban kaldırıldı', `<@${id}> (\`${id}\`)\n${r.message}`) : fail(message, r.message);
}

/**
 * messageCreate'ten, diğer e!/s! işleyicilerinden ÖNCE çağrılır.
 * TMT sunucusunda tanınan bir TMT komutuysa işler ve true döner (mesaj tüketilir).
 */
async function handleTmtPrefixMessage(message) {
  if (!message.guild || message.author?.bot || !isTmtGuild(message.guild.id)) return false;
  const content = (message.content || '').trim();
  if (content.slice(0, PREFIX.length).toLowerCase() !== PREFIX) return false;
  const [rawCmd, ...args] = content.slice(PREFIX.length).trim().split(/\s+/);
  const key = normalize(rawCmd);
  const name = COMMANDS[key] ? key : ALIASES[key];
  if (!name) return false;

  // message.member bir getter'dır; üye önbellekte yoksa fetch ile önbelleğe alınır
  if (!message.member) await message.guild.members.fetch(message.author.id).catch(() => null);
  if (!message.member) return true;
  try {
    await COMMANDS[name](message, args.filter(Boolean));
  } catch (err) {
    console.error(`[TMT Mod] e!${name} hatası:`, err);
    await fail(message, `Beklenmeyen hata: ${err.message}`);
  }
  return true;
}

module.exports = {
  PREFIX,
  ackEphemeral,
  isSystemBan,
  markSystemBan,
  parseDuration,
  formatDuration,
  canGlobalModerate,
  getAppealInvite,
  sendPunishmentDm,
  getMissingTmtGuilds,
  findTmtBans,
  globalBan,
  globalUnban,
  applyBan,
  applyUnban,
  createCase,
  closeCases,
  getUserCases,
  sweepExpired,
  startSweep,
  handleTmtPrefixMessage,
  normalize,
  _COMMANDS: COMMANDS,
  _ALIASES: ALIASES,
};
