'use strict';

/**
 * TMT Roblox / Oyun Servisi
 *
 *  - Oyun yasakları: Roblox Open Cloud User Restrictions API
 *      PATCH/GET  /cloud/v2/universes/{u}/user-restrictions/{userId}
 *      GET        /cloud/v2/universes/{u}/user-restrictions:listLogs
 *    Env: ROBLOX_OPEN_CLOUD_API_KEY (universe.user-restriction:read + :write), ROBLOX_UNIVERSE_ID
 *  - Oyun yasağı istekleri önce onay kanalına düşer; yetkili onaylayınca uygulanır.
 *      TMT_GAME_BAN_APPROVAL_CHANNEL_ID   (yoksa Ana TMT sunucusunda "oyun-yasak-onay" bulunur/oluşturulur)
 *      TMT_GAME_BAN_APPROVER_ROLE_IDS     (onaylayabilen roller; Yönetici ve TMT ban yetkilileri her zaman onaylar)
 *  - Grup / rütbe işlemleri: robloxGroupManager.initializeRoblox() ile TMTCOOKIE oturumu açılmış noblox.
 *
 * customId'ler: tmtx_b_gban_ok_<id>, tmtx_m_gban_no_<id>, tmtx_s_gban_no_<id>
 */

const axios = require('axios');
const {
  ActionRowBuilder, ModalBuilder, TextInputBuilder, TextInputStyle,
  ButtonStyle, ChannelType, PermissionFlagsBits,
} = require('discord.js');
const C = require('../utils/componentsV2Factory');
const { TMT_SUB_SERVERS, MAIN_TMT_ROBLOX_GROUP_ID, TMT_MAIN_GUILD_ID } = require('../config/tmtSubServers');
const mod = require('./tmtModeration');

const OPEN_CLOUD = 'https://apis.roblox.com/cloud/v2';
const HTTP_TIMEOUT = 10000;

// ─── Gruplar ─────────────────────────────────────────────────────────────────

/** Kendi Roblox grubu olan branşlar (config'ten; ÖKK dahil). */
const BRANCH_GROUPS = TMT_SUB_SERVERS
  .filter((s) => s.category === 'brans' && s.robloxGroupId !== MAIN_TMT_ROBLOX_GROUP_ID)
  .map((s) => ({ id: s.robloxGroupId, name: s.name.replace(/\s*\(.*\)$/, ''), brans: true }))
  .filter((g, i, arr) => arr.findIndex((x) => x.id === g.id) === i);

/** Slash komutlarında seçilebilen TMT grupları (en fazla 25). */
const TMT_ROBLOX_GROUPS = [
  { id: MAIN_TMT_ROBLOX_GROUP_ID, name: 'TMT Ana Grup (Turkish Armed Forces)' },
  ...BRANCH_GROUPS,
  { id: 35212127, name: 'Genel Branş Komutanlığı' },
  { id: 35430592, name: 'Birimler Bölükler' },
  { id: 35212138, name: 'TMT Akademi' },
  { id: 5415548, name: 'Deniz Kuvvetleri Komutanlığı' },
].filter((g, i, arr) => arr.findIndex((x) => x.id === g.id) === i).slice(0, 25);

function groupName(id) {
  return TMT_ROBLOX_GROUPS.find((g) => g.id === Number(id))?.name || `Grup ${id}`;
}

function noblox() {
  return require('noblox.js');
}

// ─── Roblox kullanıcı ────────────────────────────────────────────────────────

/** Kullanıcı adı veya ID → { id, name, displayName } | null */
async function resolveRobloxUser(input) {
  const raw = String(input || '').trim();
  if (!raw) return null;
  try {
    if (/^\d{1,20}$/.test(raw)) {
      const { data } = await axios.get(`https://users.roblox.com/v1/users/${raw}`, { timeout: HTTP_TIMEOUT });
      return { id: Number(data.id), name: data.name, displayName: data.displayName };
    }
    const { data } = await axios.post('https://users.roblox.com/v1/usernames/users',
      { usernames: [raw.replace(/^@/, '')], excludeBannedUsers: false }, { timeout: HTTP_TIMEOUT });
    const u = data?.data?.[0];
    return u ? { id: Number(u.id), name: u.name, displayName: u.displayName } : null;
  } catch {
    return null;
  }
}

function profileUrl(id) {
  return `https://www.roblox.com/users/${id}/profile`;
}

async function getUserGroups(robloxId) {
  const { data } = await axios.get(`https://groups.roblox.com/v2/users/${robloxId}/groups/roles`, { timeout: HTTP_TIMEOUT });
  return (data?.data || []).map((g) => ({ id: Number(g.group.id), name: g.group.name, role: g.role.name, rank: g.role.rank, members: g.group.memberCount }));
}

async function getPresence(robloxId) {
  const { data } = await axios.post('https://presence.roblox.com/v1/presence/users', { userIds: [Number(robloxId)] }, { timeout: HTTP_TIMEOUT });
  const p = data?.userPresences?.[0];
  const types = ['⚫ Çevrimdışı', '🟢 Çevrimiçi (web)', '🎮 Oyunda', '🛠️ Studio\'da'];
  return { label: types[p?.userPresenceType ?? 0] || 'Bilinmiyor', location: p?.lastLocation || null, lastOnline: p?.lastOnline || null };
}

async function ownsGamepass(robloxId, gamepassId) {
  const { data } = await axios.get(`https://inventory.roblox.com/v1/users/${robloxId}/items/GamePass/${gamepassId}`, { timeout: HTTP_TIMEOUT });
  return Array.isArray(data?.data) && data.data.length > 0;
}

async function getGamepassInfo(gamepassId) {
  try {
    const { data } = await axios.get(`https://apis.roblox.com/game-passes/v1/game-passes/${gamepassId}/product-info`, { timeout: HTTP_TIMEOUT });
    return { name: data?.Name || data?.name || `Gamepass ${gamepassId}` };
  } catch {
    return { name: `Gamepass ${gamepassId}` };
  }
}

// ─── Rütbe / grup (noblox) ───────────────────────────────────────────────────

async function getRank(groupId, robloxId) {
  const nb = noblox();
  const [rank, role] = await Promise.all([nb.getRankInGroup(groupId, robloxId), nb.getRankNameInGroup(groupId, robloxId)]);
  return { rank, role };
}

async function setRank(groupId, robloxId, rankInput) {
  const nb = noblox();
  const roles = await nb.getRoles(groupId);
  const wanted = String(rankInput).trim();
  const role = /^\d+$/.test(wanted)
    ? roles.find((r) => r.rank === Number(wanted))
    : roles.find((r) => r.name.toLowerCase() === wanted.toLowerCase()) || roles.find((r) => r.name.toLowerCase().includes(wanted.toLowerCase()));
  if (!role) throw new Error(`"${wanted}" adlı/numaralı rütbe grupta yok.`);
  if (role.rank === 0 || role.rank === 255) throw new Error('Misafir (0) ve sahip (255) rütbesi atanamaz.');
  const before = await getRank(groupId, robloxId);
  if (before.rank === 0) throw new Error('Kullanıcı bu grubun üyesi değil.');
  await nb.setRank({ group: groupId, target: robloxId, rank: role }); // rol nesnesi: aynı numaralı rollerde doğru rol
  return { before, after: { rank: role.rank, role: role.name } };
}

async function shiftRank(groupId, robloxId, direction) {
  const nb = noblox();
  const before = await getRank(groupId, robloxId);
  if (before.rank === 0) throw new Error('Kullanıcı bu grubun üyesi değil.');
  const res = direction > 0 ? await nb.promote(groupId, robloxId) : await nb.demote(groupId, robloxId);
  const after = res?.newRole ? { rank: res.newRole.rank, role: res.newRole.name } : await getRank(groupId, robloxId);
  return { before, after };
}

async function exile(groupId, robloxId) {
  const before = await getRank(groupId, robloxId);
  if (before.rank === 0) return { skipped: true, before };
  await noblox().exile(groupId, robloxId);
  return { skipped: false, before };
}

async function listJoinRequests(groupId, limit = 10) {
  const res = await noblox().getJoinRequests(groupId, 'Desc', limit);
  return (res?.data || []).map((r) => ({ id: r.requester?.userId, name: r.requester?.username, at: r.created }));
}

async function handleJoinRequest(groupId, robloxId, accept) {
  await noblox().handleJoinRequest(groupId, robloxId, accept);
}

async function getGroupInfo(groupId) {
  const g = await noblox().getGroup(groupId);
  return { id: groupId, name: g?.name || groupName(groupId), members: g?.memberCount ?? null };
}

// ─── Open Cloud oyun yasakları ───────────────────────────────────────────────

function openCloudConfig() {
  const apiKey = process.env.ROBLOX_OPEN_CLOUD_API_KEY;
  const universeId = process.env.ROBLOX_UNIVERSE_ID;
  if (!apiKey || !universeId) throw new Error('ROBLOX_OPEN_CLOUD_API_KEY veya ROBLOX_UNIVERSE_ID tanımlı değil.');
  return { apiKey, universeId };
}

function openCloudError(err) {
  const status = err.response?.status;
  const msg = err.response?.data?.message || err.response?.data?.errors?.[0]?.message || err.message;
  if (status === 401 || status === 403) return new Error(`Open Cloud yetki hatası (${status}): API anahtarının universe.user-restriction izinlerini ve evrene erişimini kontrol edin. ${msg}`);
  return new Error(`Open Cloud hatası${status ? ` (${status})` : ''}: ${msg}`);
}

async function getGameRestriction(robloxId) {
  const { apiKey, universeId } = openCloudConfig();
  try {
    const { data } = await axios.get(`${OPEN_CLOUD}/universes/${universeId}/user-restrictions/${robloxId}`,
      { headers: { 'x-api-key': apiKey }, timeout: HTTP_TIMEOUT });
    return data?.gameJoinRestriction || { active: false };
  } catch (err) {
    if (err.response?.status === 404) return { active: false };
    throw openCloudError(err);
  }
}

/** durationMs null → kalıcı */
async function setGameRestriction(robloxId, { active, durationMs, privateReason, displayReason }) {
  const { apiKey, universeId } = openCloudConfig();
  const gameJoinRestriction = { active: Boolean(active) };
  if (active) {
    if (durationMs) gameJoinRestriction.duration = `${Math.round(durationMs / 1000)}s`;
    gameJoinRestriction.privateReason = String(privateReason || 'TMT oyun yasağı').slice(0, 1000);
    gameJoinRestriction.displayReason = String(displayReason || privateReason || 'TMT kurallarını ihlal ettiniz.').slice(0, 400);
    gameJoinRestriction.excludeAltAccounts = false;
  }
  try {
    const { data } = await axios.patch(
      `${OPEN_CLOUD}/universes/${universeId}/user-restrictions/${robloxId}`,
      { gameJoinRestriction },
      { params: { updateMask: 'gameJoinRestriction' }, headers: { 'x-api-key': apiKey, 'Content-Type': 'application/json' }, timeout: HTTP_TIMEOUT },
    );
    return data?.gameJoinRestriction || gameJoinRestriction;
  } catch (err) {
    throw openCloudError(err);
  }
}

async function listGameRestrictionLogs(robloxId, limit = 10) {
  const { apiKey, universeId } = openCloudConfig();
  try {
    const { data } = await axios.get(`${OPEN_CLOUD}/universes/${universeId}/user-restrictions:listLogs`, {
      params: { maxPageSize: limit, filter: `user == 'users/${robloxId}'` },
      headers: { 'x-api-key': apiKey },
      timeout: HTTP_TIMEOUT,
    });
    return data?.logs || [];
  } catch (err) {
    throw openCloudError(err);
  }
}

function describeRestriction(r) {
  if (!r?.active) return 'Aktif oyun yasağı yok.';
  const lines = ['**Durum:** ⛔ Yasaklı'];
  if (r.startTime) lines.push(`**Başlangıç:** <t:${Math.floor(Date.parse(r.startTime) / 1000)}:F>`);
  if (r.duration) {
    const ms = parseFloat(r.duration) * 1000;
    lines.push(`**Süre:** ${mod.formatDuration(ms)}`);
    if (r.startTime) lines.push(`**Bitiş:** <t:${Math.floor((Date.parse(r.startTime) + ms) / 1000)}:R>`);
  } else {
    lines.push('**Süre:** Kalıcı');
  }
  if (r.displayReason) lines.push(`**Oyuncuya gösterilen:** ${r.displayReason}`);
  if (r.privateReason) lines.push(`**İç sebep:** ${r.privateReason}`);
  return lines.join('\n');
}

// ─── Onay akışı ──────────────────────────────────────────────────────────────

function store() { return require('../../models/Store'); }
function requests() { return store().collections.tmtGameBans; }

function envIds(name) {
  return String(process.env[name] || '').split(',').map((s) => s.trim()).filter(Boolean);
}

async function canApproveGameBan(interaction) {
  const m = interaction.member;
  if (m?.permissions?.has?.(PermissionFlagsBits.Administrator)) return true;
  if (envIds('TMT_GAME_BAN_APPROVER_ROLE_IDS').some((r) => m?.roles?.cache?.has(r))) return true;
  return mod.canGlobalModerate(interaction.client, interaction.user.id);
}

async function getApprovalChannel(client) {
  const envId = process.env.TMT_GAME_BAN_APPROVAL_CHANNEL_ID;
  if (envId) {
    const ch = await client.channels.fetch(envId).catch(() => null);
    if (ch) return ch;
  }
  const guild = client.guilds.cache.get(TMT_MAIN_GUILD_ID);
  if (!guild) return null;
  await guild.channels.fetch().catch(() => {});
  const found = guild.channels.cache.find((c) => c.type === ChannelType.GuildText && /oyun-?yasa[gğ]?[ıi]?-?onay/i.test(c.name || ''));
  if (found) return found;
  return guild.channels.create({
    name: 'oyun-yasağı-onay',
    type: ChannelType.GuildText,
    reason: 'TMT oyun yasağı onay kanalı',
    permissionOverwrites: [
      { id: guild.id, deny: [PermissionFlagsBits.ViewChannel] },
      { id: client.user.id, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages] },
      ...envIds('TMT_GAME_BAN_APPROVER_ROLE_IDS').filter((r) => guild.roles.cache.has(r)).map((id) => ({ id, allow: [PermissionFlagsBits.ViewChannel] })),
    ],
  }).catch(() => null);
}

function buildRequestPayload(req) {
  const color = { pending: 0xf59e0b, approved: 0x22c55e, rejected: 0xef4444, failed: 0x6b7280 }[req.status] || 0xf59e0b;
  const label = { pending: '⏳ Onay bekliyor', approved: '✅ Onaylandı ve uygulandı', rejected: '❌ Reddedildi', failed: '⚠️ Uygulanamadı' }[req.status];
  const inner = [
    C.text(`## 🎮 Oyun Yasağı İsteği #${req.no} — ${label}`),
    C.separator(true),
    C.text([
      `**Oyuncu:** [${req.robloxName}](${profileUrl(req.robloxId)}) (\`${req.robloxId}\`)`,
      `**Süre:** ${mod.formatDuration(req.durationMs)}`,
      `**Sebep (iç):** ${req.reason}`,
      `**Oyuncuya gösterilecek:** ${req.displayReason || req.reason}`,
      `**İsteyen:** <@${req.requestedBy}> • <t:${Math.floor(req.at / 1000)}:R>`,
    ].join('\n')),
  ];
  if (req.status === 'pending') {
    inner.push(C.separator(true));
    inner.push(C.actionRow([
      { custom_id: `tmtx_b_gban_ok_${req._id}`, label: 'Onayla ve Uygula', style: ButtonStyle.Success, emoji: '✅' },
      { custom_id: `tmtx_m_gban_no_${req._id}`, label: 'Reddet', style: ButtonStyle.Danger, emoji: '❌' },
    ]));
  } else {
    inner.push(C.separator(true));
    inner.push(C.text([
      `**Karar veren:** <@${req.decidedBy}> • <t:${Math.floor(req.decidedAt / 1000)}:R>`,
      req.rejectReason ? `**Red sebebi:** ${req.rejectReason}` : null,
      req.error ? `**Hata:** ${req.error}` : null,
    ].filter(Boolean).join('\n')));
  }
  return { flags: C.FLAGS, components: [C.container(color, inner)], allowedMentions: { parse: [] } };
}

function nextRequestNo() {
  const { appMeta, saveStoreNow } = store();
  const meta = appMeta.findOne({ key: 'tmtGameBanCounter' });
  const next = (meta?.value || 0) + 1;
  if (meta) { meta.value = next; meta.save(); } else appMeta.create({ key: 'tmtGameBanCounter', value: next });
  saveStoreNow();
  return next;
}

/** /tmt oyun yasakla → onay kanalına istek düşürür. */
async function createGameBanRequest(interaction, { robloxUser, durationMs, reason, displayReason }) {
  openCloudConfig(); // yapılandırma yoksa isteği baştan reddet
  const pending = requests().findOne({ robloxId: robloxUser.id, status: 'pending' });
  if (pending) throw new Error(`Bu oyuncu için zaten bekleyen bir istek var (#${pending.no}).`);

  const channel = await getApprovalChannel(interaction.client);
  if (!channel) throw new Error('Onay kanalı bulunamadı. TMT_GAME_BAN_APPROVAL_CHANNEL_ID ayarlayın.');

  const req = requests().create({
    no: nextRequestNo(), status: 'pending', at: Date.now(),
    robloxId: robloxUser.id, robloxName: robloxUser.name,
    durationMs: durationMs || null, reason, displayReason: displayReason || null,
    requestedBy: interaction.user.id, guildId: interaction.guildId,
  });
  store().saveStoreNow();
  const msg = await channel.send(buildRequestPayload(req));
  requests().update({ _id: req._id }, { $set: { channelId: channel.id, messageId: msg.id } });
  store().saveStoreNow();
  return { req, url: msg.url };
}

async function editRequestMessage(interaction, req) {
  const payload = buildRequestPayload(req);
  delete payload.flags;
  await interaction.message?.edit(payload).catch(() => {});
}

async function decideGameBan(interaction, id, { approve, rejectReason }) {
  const req = requests().findOne({ _id: id });
  if (!req) return interaction.editReply('İstek bulunamadı.');
  if (req.status !== 'pending') return interaction.editReply('Bu istek zaten sonuçlandırılmış.');
  if (!(await canApproveGameBan(interaction))) return interaction.editReply('Oyun yasağı onaylama yetkin yok.');
  const isAdmin = interaction.member?.permissions?.has?.(PermissionFlagsBits.Administrator);
  if (approve && req.requestedBy === interaction.user.id && !isAdmin) return interaction.editReply('Kendi isteğini onaylayamazsın; başka bir yetkili onaylamalı.');

  requests().update({ _id: id }, { $set: { status: 'deciding' } });
  const update = { decidedBy: interaction.user.id, decidedAt: Date.now() };
  if (approve) {
    try {
      await setGameRestriction(req.robloxId, {
        active: true, durationMs: req.durationMs,
        privateReason: `[TMT #${req.no}] ${req.reason} | İsteyen: ${req.requestedBy} | Onaylayan: ${interaction.user.id}`,
        displayReason: req.displayReason || req.reason,
      });
      update.status = 'approved';
    } catch (err) {
      update.status = 'failed';
      update.error = err.message;
    }
  } else {
    update.status = 'rejected';
    update.rejectReason = rejectReason;
  }
  requests().update({ _id: id }, { $set: update });
  store().saveStoreNow();
  const updated = { ...req, ...update };
  await editRequestMessage(interaction, updated);

  const requester = await interaction.client.users.fetch(req.requestedBy).catch(() => null);
  requester?.send(`🎮 Oyun yasağı isteğin #${req.no} (${req.robloxName}): **${{ approved: 'onaylandı ve uygulandı', rejected: `reddedildi — ${rejectReason}`, failed: `onaylandı ama uygulanamadı — ${update.error}` }[update.status]}**`).catch(() => {});

  return interaction.editReply({ approved: '✅ Oyun yasağı uygulandı.', rejected: '❌ İstek reddedildi.', failed: `⚠️ Uygulanamadı: ${update.error}` }[update.status]);
}

async function handleGameBanComponent(interaction) {
  const id = interaction.customId;
  if (id.startsWith('tmtx_b_gban_ok_')) {
    await mod.ackEphemeral(interaction);
    await decideGameBan(interaction, id.slice('tmtx_b_gban_ok_'.length), { approve: true });
    return true;
  }
  if (id.startsWith('tmtx_m_gban_no_')) {
    if (!(await canApproveGameBan(interaction))) {
      await interaction.reply({ content: 'Oyun yasağı isteklerini sonuçlandırma yetkin yok.', flags: 64 });
      return true;
    }
    await interaction.showModal(new ModalBuilder()
      .setCustomId(`tmtx_s_gban_no_${id.slice('tmtx_m_gban_no_'.length)}`)
      .setTitle('Oyun Yasağı İsteğini Reddet')
      .addComponents(new ActionRowBuilder().addComponents(
        new TextInputBuilder().setCustomId('reason').setLabel('Red sebebi').setStyle(TextInputStyle.Paragraph).setRequired(true).setMaxLength(500)
      )));
    return true;
  }
  if (id.startsWith('tmtx_s_gban_no_')) {
    await interaction.deferReply({ flags: 64 });
    await decideGameBan(interaction, id.slice('tmtx_s_gban_no_'.length), { approve: false, rejectReason: interaction.fields.getTextInputValue('reason') });
    return true;
  }
  return false;
}

module.exports = {
  BRANCH_GROUPS,
  TMT_ROBLOX_GROUPS,
  groupName,
  resolveRobloxUser,
  profileUrl,
  getUserGroups,
  getPresence,
  ownsGamepass,
  getGamepassInfo,
  getRank,
  setRank,
  shiftRank,
  exile,
  listJoinRequests,
  handleJoinRequest,
  getGroupInfo,
  getGameRestriction,
  setGameRestriction,
  listGameRestrictionLogs,
  describeRestriction,
  canApproveGameBan,
  createGameBanRequest,
  handleGameBanComponent,
  buildRequestPayload,
};
