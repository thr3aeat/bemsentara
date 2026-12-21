'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { isProtectedRole, highestMemberships } = require('../bot/utils/roleSyncGuards');

test('SM Şef / SM Lider rolü yazımı ne olursa olsun korunur', () => {
  for (const name of ['SM Şef', 'sm şef', '「SM」 Şef', '★ SM ŞEF', 'SM Lider', 'Sınır Müfettişleri Lideri']) assert.equal(isProtectedRole({ name }), true, name);
  for (const name of ['Bölge Şefi', 'Sınır Müfettişleri', '']) assert.equal(isProtectedRole({ name }), false, name);
  assert.equal(isProtectedRole(undefined), false);
});

test('aynı grupta birden çok rol varsa en yükseği alınır', () => {
  const m = (id, rank) => ({ group: { id }, role: { rank } });
  assert.deepEqual(highestMemberships([m(1, 1), m(1, 85), m(2, 5), m(1, 20)]), [m(1, 85), m(2, 5)]);
  assert.deepEqual(highestMemberships(undefined), []);
});

test('Roblox hatasında TMT senkronu hiçbir role dokunmaz', async (t) => {
  const axios = require('axios');
  t.mock.method(axios, 'get', async () => { throw new Error('429'); });
  const { syncTMTRoles } = require('../bot/services/tmtRoleSyncService');
  let touched = 0;
  const member = { user: { tag: 'x' }, roles: { cache: new Map(), add: async () => { touched++; }, remove: async () => { touched++; } } };
  const client = { guilds: { fetch: async () => ({ roles: { cache: new Map() } }) } };
  const result = await syncTMTRoles(client, '1', '2', member);
  assert.equal(result.success, false);
  assert.equal(result.error, 'roblox_api');
  assert.equal(touched, 0);
});
