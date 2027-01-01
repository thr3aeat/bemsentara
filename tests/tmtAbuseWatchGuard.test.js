'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { AuditLogEvent, PermissionsBitField, PermissionFlagsBits, Collection } = require('discord.js');

const store = require('../models/Store');
store.collections.tmtAbuseQuarantine = { create: (d) => ({ ...d, save() {} }), findOne: () => null };

const guard = require('../bot/services/tmtAbuseWatchGuard');
const { TMT_MAIN_GUILD_ID } = require('../bot/config/tmtSubServers');

let seq = 0;
function setup({ bot = false, joinedDaysAgo = 100 } = {}) {
  const userId = `90000000000000${++seq}`;
  const removed = [];
  const dms = [];
  const guild = { id: TMT_MAIN_GUILD_ID, name: 'TMT', ownerId: 'owner', roles: { cache: new Collection() } };
  const mk = (id, managed) => ({
    id, name: id, managed, guild, editable: true,
    permissions: new PermissionsBitField(PermissionFlagsBits.Administrator),
    setPermissions: async (p) => { removed.push(`${id}:${p}`); },
  });
  guild.roles.cache.set('admin', mk('admin', false));
  const roles = new Collection([['admin', guild.roles.cache.get('admin')]]);
  if (bot) roles.set('botrole', mk('botrole', true));
  const user = { id: userId, bot };
  const member = {
    id: userId, user, joinedTimestamp: Date.now() - joinedDaysAgo * 86400000,
    permissions: new PermissionsBitField(PermissionFlagsBits.Administrator),
    roles: { cache: roles, remove: async (r) => { removed.push(r.id); } },
  };
  guild.members = { fetch: async () => member };
  const client = {
    user: { id: 'self' },
    guilds: { cache: new Collection([[guild.id, guild]]) },
    users: { cache: new Collection([[userId, user]]), fetch: async (id) => ({ send: async (m) => dms.push({ ...m, to: id }) }) },
  };
  const act = (action, extra = {}) =>
    guard.handleAuditEntry(client, { action, executorId: userId, targetId: 't', changes: [], ...extra }, guild);
  const ping = () => guard.handleMessage(client, { guild, member, author: user, mentions: { everyone: true }, channel: { name: 'genel' } });
  return { userId, removed, dms, act, ping };
}

test('tekil işlemler ve rol verme / bot ekleme yetki aldırmaz', async () => {
  const s = setup();
  await s.act(AuditLogEvent.ChannelDelete);
  await s.act(AuditLogEvent.ChannelDelete);
  await s.act(AuditLogEvent.MemberBanAdd);
  await s.act(AuditLogEvent.MemberKick);
  await s.act(AuditLogEvent.RoleDelete);
  await s.act(AuditLogEvent.BotAdd);
  for (let i = 0; i < 5; i++) await s.act(AuditLogEvent.MemberRoleUpdate, { changes: [{ key: '$add', new: [{ id: 'admin' }] }] });
  await s.act(AuditLogEvent.GuildUpdate, { changes: [{ key: 'icon_hash' }] });
  await s.act(AuditLogEvent.GuildUpdate, { changes: [{ key: 'icon_hash' }] });
  await s.ping();
  await s.ping();
  assert.deepEqual(s.removed, []);
});

test('herhangi bir yöneticinin 3. kanal silmesinde yetki alınır, veren kişi bildirilir', async () => {
  const s = setup();
  await s.act(AuditLogEvent.MemberRoleUpdate, { executorId: '777', targetId: s.userId, changes: [{ key: '$add', new: [{ id: 'admin' }] }] });
  for (let i = 0; i < 3; i++) await s.act(AuditLogEvent.ChannelDelete);
  // hem kötüye kullanan hem de yetkiyi veren karantinaya alınır (her biri için yalnızca Eko’ya DM)
  assert.deepEqual(s.removed, ['admin', 'admin']);
  assert.deepEqual(s.dms.map((m) => m.to), Array(2).fill('1031620522406072350')); // Lejyon'a gitmez
  assert.match(s.dms[1].embeds[0].data.description, /Yetkili:\*\* <@777>/);
  assert.match(s.dms[0].embeds[0].data.description, /<@777>/);
});

test('3 everyone yetki aldırır', async () => {
  const s = setup();
  for (let i = 0; i < 3; i++) await s.ping();
  assert.deepEqual(s.removed, ['admin']);
});

test('sunucu adı + ikonu birlikte değişince yetki alınır', async () => {
  const s = setup();
  await s.act(AuditLogEvent.GuildUpdate, { changes: [{ key: 'name' }, { key: 'icon_hash' }] });
  assert.deepEqual(s.removed, ['admin']);
});

test('yeni bot 3 silmede durdurulur (kendi rolünün izinleri dahil), eski bot durdurulmaz', async () => {
  const fresh = setup({ bot: true, joinedDaysAgo: 0 });
  const old = setup({ bot: true });
  for (let i = 0; i < 3; i++) { await fresh.act(AuditLogEvent.ChannelDelete); await old.act(AuditLogEvent.ChannelDelete); }
  assert.deepEqual(fresh.removed, ['botrole:0', 'admin']);
  assert.deepEqual(old.removed, []);
});

test('sunucu sahibi, bot ve onay yetkilileri muaf; pencere dışı işlemler sayılmaz', () => {
  const client = { user: { id: 'self' } };
  for (const id of ['owner', 'self', ...guard.APPROVER_IDS]) assert.equal(guard.isExempt(client, { ownerId: 'owner' }, id), true);
  assert.equal(guard.isExempt(client, { ownerId: 'owner' }, '123'), false);
  const t = 1e12;
  assert.equal(guard.recordAction('g', 'u', 'CHANNEL_DELETE', 'a', { now: t }), null);
  assert.equal(guard.recordAction('g', 'u', 'CHANNEL_DELETE', 'b', { now: t }), null);
  assert.equal(guard.recordAction('g', 'u', 'CHANNEL_DELETE', 'c', { now: t + 6 * 60000 }), null);
});

test('tek tek, yavaş kanal silme de yakalanır', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  const s = setup();
  for (let i = 0; i < 5; i++) { await s.act(AuditLogEvent.ChannelDelete); t.mock.timers.tick(6 * 60000); }
  assert.deepEqual(s.removed, []);
  await s.act(AuditLogEvent.ChannelDelete);
  assert.deepEqual(s.removed, ['admin']);
});

test('kanal / kategori taşıma ve izin düzenleme serbest; toplu prune yakalanır', async () => {
  const s = setup();
  for (let i = 0; i < 60; i++) {
    await s.act(AuditLogEvent.ChannelUpdate, { changes: [{ key: 'parent_id' }] });
    await s.act(AuditLogEvent.ChannelOverwriteUpdate);
  }
  assert.deepEqual(s.removed, []);
  await s.act(AuditLogEvent.MemberPrune);
  assert.deepEqual(s.removed, ['admin']);
});
