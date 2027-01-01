'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const axios = require('axios');
const noblox = require('noblox.js');
const { Collection } = require('discord.js');

const User = require('../models/User');
const gateway = require('../bot/services/robloxApprovalGateway');
const handler = require('../bot/handlers/robloxInteractionHandler');
const panel = require('../bot/services/tmtRankPanelService');

const MAIN = '11517908';
const ROLES = [[0, 'Misafir'], [5, 'Er'], [20, 'Albay'], [29, 'Yönetim Kurulu'], [30, 'YK Başkanı'], [32, 'Paşa'], [186, 'Stajyer Yönetim Kurulu'], [255, 'Sahip']]
  .map(([rank, name]) => ({ rank, name, id: 1000 + rank }));
const ranks = {}; // robloxId -> ana gruptaki rank
const setRanks = [];
axios.get = async (url) => {
  const rank = ranks[url.match(/users\/(\d+)/)[1]];
  return { data: { data: rank ? [{ group: { id: Number(MAIN) }, role: ROLES.find((r) => r.rank === rank) }] : [] } };
};
noblox.getRoles = async () => ROLES;
noblox.getIdFromUsername = async () => 2;
noblox.setRank = async (a) => { setRanks.push(a.rank.name); return a.rank; };
User.findOne = async () => ({ robloxId: '1' });
gateway.checkAndRecordOperatorAction = async () => ({ allowed: true });
gateway.requestRobloxCookieApproval = async () => { throw new Error('onay istenmemeli'); };

const client = { guilds: { cache: new Collection() }, users: { fetch: async () => null } };
const base = (customId, extra) => {
  const replies = [];
  const kind = (k) => () => extra.kind === k;
  return {
    customId, client, user: { id: '42' }, replies, deferReply: async () => {}, deferUpdate: async () => {},
    editReply: async (p) => { replies.push(JSON.stringify(p)); },
    isStringSelectMenu: kind('select'), isButton: kind('button'), isModalSubmit: kind('modal'), ...extra,
  };
};
async function submit(f) {
  const i = base(`${panel.IDS.modal}${MAIN}`, { kind: 'modal', fields: { getTextInputValue: (k) => ({ username: 'Ali', rank: '', ...f })[k] } });
  await handler.handleRobloxInteractions(i);
  return i.replies.at(-1);
}

test.beforeEach(() => { setRanks.length = 0; ranks[1] = 29; ranks[2] = 5; });

test('YK, geçerli sebeple onaysız ve tek adımda rütbe verir', async () => {
  assert.match(await submit({ reason: 'Eğitimi geçti', rank: 'albay' }), /Rütbe verildi/);
  assert.deepEqual(setRanks, ['Albay']);
});

test('listede yalnızca kendinden düşük rütbeler çıkar; seçim bir kez uygulanır', async () => {
  const reply = await submit({ reason: 'transfer' });
  assert.match(reply, /Albay/);
  assert.doesNotMatch(reply, /"label":"(Yönetim Kurulu|YK Başkanı|Sahip|Misafir)"/);
  const customId = reply.match(/roblox_rank_select_tmtrank_\w+/)[0];
  const pick = (extra = {}) => { const i = base(customId, { kind: 'select', values: ['1020'], ...extra }); return handler.handleRobloxInteractions(i).then(() => i.replies[0]); };
  assert.match(await pick({ user: { id: '99' } }), /süresi doldu/);
  assert.match(await pick(), /Rütbe verildi/);
  assert.match(await pick(), /süresi doldu/);
  assert.deepEqual(setRanks, ['Albay']);
});

test('seçim sırasında yetkisi düşen kişi rütbe veremez', async () => {
  const customId = (await submit({ reason: 'transfer' })).match(/roblox_rank_select_tmtrank_\w+/)[0];
  ranks[1] = 20;
  const i = base(customId, { kind: 'select', values: ['1005'] });
  await handler.handleRobloxInteractions(i);
  assert.match(i.replies[0], /İşlem yapılmadı/);
  assert.deepEqual(setRanks, []);
});

test('geçersiz sebep, YK altı, eşit/üst hedef ve üst rütbe reddedilir', async () => {
  assert.match(await submit({ reason: 'asdf', rank: 'albay' }), /Geçerli bir sebep/);
  ranks[1] = 20;
  assert.match(await submit({ reason: 'eğitim', rank: 'er' }), /Yönetim Kurulu ve üstü/);
  ranks[1] = 29; ranks[2] = 29;
  assert.match(await submit({ reason: 'emekli', rank: 'er' }), /aynı ya da senden yüksek/);
  ranks[2] = 5;
  await submit({ reason: 'terfi', rank: 'yk başkanı' });
  assert.deepEqual(setRanks, []);
});

test('YK branş grubunda Ordu Yönetimi altını yönetir', () => {
  const roles = [{ rank: 10, name: 'Er' }, { rank: 200, name: 'Ordu Yönetimi' }];
  const mk = (r) => new Map([[MAIN, { rank: r }]]);
  assert.equal(panel.rankCap({ ranks: mk(29), groupId: '33714381', roles }), 200);
  assert.equal(panel.rankCap({ ranks: mk(20), groupId: '33714381', roles }), 0);
});

test('yalnızca aktif ve üstün yönetim bilgilendirilir', () => {
  const { TMT_GUILD_ID } = require('../config');
  const { mapRoleId } = require('../bot/config/tmtIdMap');
  const yk = { id: mapRoleId('1579262454704246806'), position: 50 };
  const baskan = { id: mapRoleId('1579262456134500412'), position: 60 };
  const m = (id, ...r) => [id, { id, user: { bot: false }, roles: { cache: new Collection(r.map((x) => [x.id, x])) } }];
  const guild = {
    members: { cache: new Collection([m('42', yk), m('a', baskan), m('b', baskan), m('1388157299222122558', baskan), m('c', yk), m('d', { id: 'booster', position: 99 })]) },
    presences: { cache: new Collection([['a', { status: 'idle' }], ['1388157299222122558', { status: 'online' }], ['b', { status: 'offline' }], ['c', { status: 'online' }], ['d', { status: 'online' }]]) },
  };
  assert.deepEqual(panel.activeSuperiors({ guilds: { cache: new Collection([[TMT_GUILD_ID, guild]]) } }, '42'), ['a']);
});

test('panel: eskiler silinir, yeniden başlatmada yenisi atılmaz, geçmiş okunamazsa gönderilmez', async () => {
  const msgs = new Collection();
  let n = 0; let sends = 0;
  const add = (components, embeds = [], author = 'bot') => {
    const id = String(++n);
    const msg = { id, author: { id: author }, createdTimestamp: n, components, embeds, edit: async () => {}, pin: async () => {}, delete: async () => msgs.delete(id) };
    msgs.set(id, msg); return msg;
  };
  const old = [{ type: 1, components: [{ type: 3, custom_id: 'roblox_group_select' }] }];
  add(old); add(old); add([], [{ title: '🛡️ TMT Roblox Grup Yönetimi' }]);
  const human = add([], [], 'human'); const other = add([], [{ title: 'Duyuru' }]);
  const channel = { messages: { fetchPinned: async () => new Collection(), fetch: async () => msgs.clone() }, send: async (p) => { sends++; return add(p.components); } };
  const c = { user: { id: 'bot' } };
  assert.deepEqual(await panel.ensurePanel(c, channel), { sent: true, removed: 3 });
  assert.deepEqual(await panel.ensurePanel(c, channel), { sent: false, removed: 0 });
  assert.equal(sends, 1);
  assert.ok(msgs.has(human.id) && msgs.has(other.id) && msgs.size === 3);
  channel.messages.fetch = async () => { throw new Error('Missing Access'); };
  await assert.rejects(panel.ensurePanel(c, channel));
  assert.equal(sends, 1);
});

test('Discord yükleri geçerli', () => {
  for (const p of [panel.buildPanel(), panel.buildAdminMenu()]) assert.ok(p.components[0].toJSON());
  for (const id of Object.keys(panel.TMT_GROUPS)) panel.buildModal(id).toJSON();
});

test('Stajyer YK (rank 186) paneli kullanamaz; YK onu yönetebilir', async () => {
  ranks[1] = 186;
  assert.match(await submit({ reason: 'eğitim', rank: 'er' }), /Yönetim Kurulu ve üstü/);
  ranks[1] = 29; ranks[2] = 186;
  assert.match(await submit({ reason: 'tenzil', rank: 'er' }), /Rütbe verildi/);
  assert.deepEqual(setRanks, ['Er']);
});

test('aynı grupta birden çok rol varsa en yükseği sayılır', async () => {
  const original = axios.get;
  axios.get = async (url) => {
    const res = await original(url);
    res.data.data.push({ group: { id: Number(MAIN) }, role: ROLES.find((r) => r.rank === 5) });
    return res;
  };
  try {
    ranks[2] = 30; // üst rütbeli hedefin listesinde "Er" de var
    assert.match(await submit({ reason: 'tenzil', rank: 'er' }), /aynı ya da senden yüksek/);
    assert.deepEqual(setRanks, []);
  } finally { axios.get = original; }
});

test('Paşa (gamepass, rank 32) paneli kullanamaz', async () => {
  ranks[1] = 32;
  assert.match(await submit({ reason: 'eğitim', rank: 'er' }), /Yönetim Kurulu ve üstü/);
});
