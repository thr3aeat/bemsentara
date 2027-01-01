'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const axios = require('axios');
const express = require('express');
const { Collection } = require('discord.js');

// Gerçek veri dosyasına yazılmasın
const tablolar = {};
const sahteTablo = (ad) => {
  const rows = (tablolar[ad] = tablolar[ad] || []);
  const uyar = (r, q) => Object.entries(q).every(([k, v]) => String(r[k]) === String(v));
  return {
    create(d) { const r = { ...d, save() {} }; rows.push(r); return r; },
    findOne: (q) => rows.find((r) => uyar(r, q)) || null,
    find: (q) => rows.filter((r) => uyar(r, q)),
  };
};
const storePath = require.resolve('../models/Store');
const koleksiyonlar = new Proxy({}, { get: (_, ad) => sahteTablo(String(ad)) });
require.cache[storePath] = { id: storePath, filename: storePath, loaded: true, exports: new Proxy({ collections: koleksiyonlar, saveStoreNow() {} }, { get: (t, k) => t[k] ?? sahteTablo(String(k)) }) };
const userPath = require.resolve('../models/User');
require.cache[userPath] = { id: userPath, filename: userPath, loaded: true, exports: { findOne: async () => null, find: async () => [] } };

// Gerçek yapay zekâ çağrısı yapılmasın
const aiPath = require.resolve('../bot/services/aiService');
require.cache[aiPath] = { id: aiPath, filename: aiPath, loaded: true, exports: { chatWithAI: async () => '{}' } };

const kariyer = require('../bot/services/tmtKariyerService');
const { hasYkAuthority } = require('../bot/utils/tmtYkAuthority');
const roleSync = require('../bot/services/tmtRoleSyncService');
const { RANK_ROLES, CATEGORY_ROLES } = require('../bot/config/tmtRoleSync');

test('liderlik rotası :robloxId rotasına takılmaz', async () => {
  const router = express.Router();
  kariyer.mountRoutes(router, { checkKey: () => true, client: () => null });
  const server = express().use(router).listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  try {
    const res = await fetch(`http://127.0.0.1:${server.address().port}/api/tmt/kariyer/liderlik?tip=xp`);
    assert.equal(res.status, 200);
    assert.ok(Array.isArray((await res.json()).liste));
  } finally { server.close(); server.closeAllConnections?.(); }
});

test('Discord\'dan düşülen XP oyun senkronunda geri gelmez, yeni kazanılan XP eklenir', () => {
  const senkron = (xp) => kariyer.applyDelta({ robloxId: 1, xpSnapshot: xp }).rec.xp;
  assert.equal(senkron(1000), 1000);
  assert.equal(kariyer.applyDelta({ robloxId: 1, xpDelta: -300 }).rec.xp, 700);
  assert.equal(senkron(1000), 700);
  assert.equal(senkron(1050), 750);
  // Ödül önce bota, sonra oyuna yazılır; iki kez sayılmaz
  assert.equal(kariyer.applyDelta({ robloxId: 1, xpDelta: 100 }).rec.xp, 850);
  assert.equal(senkron(1150), 850);
  // Eldekinden fazlası düşülürse yalnızca gerçekten düşülen miktar sayılır
  assert.equal(kariyer.applyDelta({ robloxId: 1, xpDelta: -5000 }).rec.xp, 0);
  assert.equal(senkron(1160), 10);
});

test('YK yetkisi: stajyer, Paşa ve Designer geçemez; YK ve üstü geçer', async () => {
  const eski = axios.get;
  const dene = async (...roller) => {
    axios.get = async () => ({ data: { data: roller.map(([rank, name]) => ({ group: { id: 11517908 }, role: { rank, name } })) } });
    return hasYkAuthority(1);
  };
  try {
    for (const r of [[186, 'Stajyer Yönetim Kurulu'], [32, 'Paşa'], [35, 'Designer'], [28, 'Yüksek Askerî Şûra']]) assert.equal(await dene(r), false, r[1]);
    for (const r of [[29, 'Yönetim Kurulu'], [31, 'Yönetim Kurulu Başkanı'], [100, 'Mareşal'], [255, 'Geliştirici Ekibi']]) assert.equal(await dene(r), true, r[1]);
    assert.equal(await dene([32, 'Paşa'], [29, 'Yönetim Kurulu']), true);
  } finally { axios.get = eski; }
});

test('Genelkurmay ve Stajyer YK rolleri ID ile verilir; silinmiş rolde ada bakılır', async () => {
  const roller = (...r) => ({ roles: { cache: new Collection(r.map((x) => [x.id, x])) } });
  for (const ad of ['Genelkurmay', 'Genelkurmay Başkanı', 'Stajyer Yönetim Kurulu']) {
    assert.ok(RANK_ROLES[ad], ad);
    const eksik = [];
    const ids = await roleSync.computeTMTRoles(roller({ id: RANK_ROLES[ad], name: 'farklı ad' }), { rank: 1, roleName: ad }, [], eksik);
    assert.ok(ids.has(RANK_ROLES[ad]) && ids.has(CATEGORY_ROLES.kidemliorduGenerali), ad);
    assert.deepEqual(eksik, []);
  }
  const yedek = await roleSync.computeTMTRoles(roller({ id: '77', name: 'Genelkurmay' }), { rank: 26, roleName: 'Genelkurmay' }, []);
  assert.ok(yedek.has('77') && !yedek.has(RANK_ROLES.Genelkurmay));
  const designer = await roleSync.computeTMTRoles(roller({ id: '88', name: 'Designer' }), { rank: 35, roleName: 'Designer' }, []);
  assert.ok(designer.has('88') && !designer.has(CATEGORY_ROLES.kidemliorduGenerali));
});

test('/genelsorgu mareşal modunda hiçbir sayfada custom_id tekrar etmez', async () => {
  const sorgu = require('../bot/services/tmtGenelSorguService');
  const rol = { id: '1579262362312122430', name: 'OF-5 Albay' };
  const uyeler = new Collection(Array.from({ length: 12 }, (_, i) => {
    const id = String(100 + i);
    return [id, { id, displayName: `u${i}`, user: { id, username: `u${i}`, bot: false }, roles: { cache: new Collection([[rol.id, rol]]) } }];
  }));
  const guild = { id: '1546319697526390806', name: 'TMT', members: { fetch: async () => uyeler, cache: uyeler }, channels: { cache: new Collection() } };
  const client = { guilds: { cache: new Collection([[guild.id, guild]]) } };
  for (const activeTier of ['subay', 'general']) {
    for (const page of [0, 1, 2]) {
      const p = await sorgu.buildReportPayload({ guild, client, activeTier, isMarshalMode: true, page });
      const ids = [...JSON.stringify(p).matchAll(/"custom_id":"([^"]+)"/g)].map((m) => m[1]);
      assert.ok(ids.length >= 4);
      assert.equal(new Set(ids).size, ids.length, `${activeTier}/${page}: ${ids}`);
    }
  }
});
