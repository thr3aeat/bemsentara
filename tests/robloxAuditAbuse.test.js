'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const noblox = require('noblox.js');

const MAIN = '11517908';
noblox.getRoles = async () => [[1, 'Er'], [20, 'Albay'], [29, 'Yönetim Kurulu'], [255, 'Sahip']].map(([rank, name]) => ({ id: 1000 + rank, rank, name }));
const poller = require('../bot/services/robloxAuditLogPoller');

// Roblox'un gerçek kayıt biçimi: rank numarası yok, yalnızca rol kimliği var
const rank = (actor, target, from, to) => ({
  created: new Date(), actor: { user: { userId: actor } },
  description: { TargetId: target, OldRoleSetId: 1000 + from, NewRoleSetId: 1000 + to },
});
async function check(entry, type = 'Change Rank') {
  await poller.addRanks([entry], MAIN);
  return poller.checkForAbuse(entry, MAIN, type);
}

test('rank numarası olmayan kayıtta YK verilmesi yakalanır ama otomatik ceza başlatmaz', async () => {
  const r = await check(rank(1, 100, 1, 29));
  assert.match(r[0], /Üst yönetim/);
  assert.equal(r.severe, false);
});

test('normal terfi ve üst yönetimden düşürme şüpheli değildir', async () => {
  assert.equal(await check(rank(2, 101, 1, 20)), null);
  assert.equal(await check(rank(2, 102, 255, 29)), null);
});

test('8 farklı kişinin rütbesini düşürmek yakalanır (varsayılan: yalnızca uyarı)', async () => {
  for (let i = 0; i < 7; i++) assert.equal(await check(rank(3, 200 + i, 20, 1)), null);
  const r = await check(rank(3, 300, 20, 1));
  assert.match(r[0], /8 farklı kişinin/);
  assert.equal(r.severe, false);
  // Eski ağır kurallar otomatik müdahaleyi korur
  assert.equal((await check({ created: new Date(), description: {} }, 'Change Owner')).severe, true);
});

test('5 kişiyi gruptan atmak yakalanır; farklı yetkililer karışmaz', async () => {
  const kick = (actor, target) => ({ created: new Date(), actor: { user: { userId: actor } }, description: { TargetId: target } });
  for (let i = 0; i < 4; i++) assert.equal(await check(kick(4, i + 1), 'Remove Member'), null);
  assert.equal(await check(kick(5, 9), 'Remove Member'), null);
  assert.match((await check(kick(4, 9), 'Remove Member'))[0], /5 kişi/);
});

test('son görülen kayıt yeniden başlatmada hatırlanır, en fazla 1 saat geriye gider', () => {
  const { appMeta } = require('../models/Store');
  const docs = [];
  appMeta.findOne = ({ key }) => docs.find((d) => d.key === key) || null;
  appMeta.create = (d) => { const x = { ...d, save() {} }; docs.push(x); return x; };
  assert.equal(poller.restoreLastSeen('1'), null);
  const recent = new Date(Date.now() - 5 * 60000);
  poller.saveLastSeen('1', recent);
  assert.equal(poller.restoreLastSeen('1').getTime(), recent.getTime());
  poller.saveLastSeen('1', new Date(Date.now() - 86400000));
  assert.ok(Date.now() - poller.restoreLastSeen('1').getTime() <= 3600000 + 1000);
});
