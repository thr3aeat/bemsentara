'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

// ── Store ve AI servisini sahtele ────────────────────────────────────────────
const storePath = require.resolve(path.join(__dirname, '../models/Store'));
const metaDocs = new Map();
require.cache[storePath] = {
  id: storePath, filename: storePath, loaded: true,
  exports: {
    appMeta: {
      findOne: ({ key }) => metaDocs.get(key) || null,
      create: (doc) => { const d = { ...doc, save() {} }; metaDocs.set(doc.key, d); return d; },
    },
    saveStoreNow() {},
  },
};

let aiAnswer = { decision: 'approve', risk: 10, summary: 'Olağan işlem' };
const aiPath = require.resolve(path.join(__dirname, '../bot/services/aiService'));
require.cache[aiPath] = {
  id: aiPath, filename: aiPath, loaded: true,
  exports: {
    chatWithAI: async () => {
      if (aiAnswer instanceof Error) throw aiAnswer;
      return JSON.stringify(aiAnswer);
    },
    cleanAIResponse: (s) => s,
  },
};

const realAff = require('../bot/services/robloxAffiliationService');
let targetAff = null;
const affPath = require.resolve(path.join(__dirname, '../bot/services/robloxAffiliationService'));
require.cache[affPath].exports = {
  ...realAff,
  getGroupAffiliations: async () => targetAff,
  checkDiscordUser: async () => ({ linked: false }),
};

const gateway = require('../bot/services/robloxApprovalGateway');

function fakeClient() {
  const dms = [];
  return {
    dms,
    users: {
      fetch: async (id) => ({
        id,
        send: async (payload) => { dms.push({ id, payload }); return { id: `m${dms.length}`, channelId: 'dm' }; },
      }),
    },
    // Onaycılar çevrimiçi: istek yalnızca onlara gider (yedek kişiye değil)
    guilds: {
      cache: new Map([['g', { presences: { cache: { get: (id) => (gateway.APPROVER_USER_IDS || ['1031620522406072350', '1488566917387129045']).includes(String(id)) ? { status: 'online' } : null } } }]]),
      fetch: async () => null,
    },
  };
}

function seedHistory(uid, n) {
  const { profile } = gateway.getOperatorProfile(uid);
  profile.approvalsCount = n;
  profile.history = Array.from({ length: n }, (_, i) => ({ at: Date.now() - 86400000 * 3 - i, action: 'x', target: '999', outcome: 'approved' }));
}

const REQ = (uid, onRun) => ({
  action: 'Roblox Gruba Katılım Onayı (TMT)',
  targetUser: '**Ali** (ID: `12345`)',
  reason: 'Yetkili: test | Grup ID: 1',
  requesterId: uid,
  executeCallback: async () => { onRun(); },
});

test('new operator: AI cannot approve, request goes to both approvers with EkoAI note', async () => {
  const client = fakeClient();
  let ran = false;
  const res = await gateway.requestRobloxCookieApproval(client, REQ('200000000000000001', () => { ran = true; }));
  assert.equal(ran, false);
  assert.equal(res.pending, true);
  assert.equal(client.dms.length, gateway.APPROVER_USER_IDS.length);
  const embed = client.dms[0].payload.embeds[0].toJSON();
  assert.equal(embed.title, 'Onay gerekiyor');
  assert.ok(embed.fields.some((f) => f.name === 'EkoAI'));
  assert.ok(embed.fields.some((f) => f.name === 'Geçmiş' && /ilk kez/.test(f.value)));
});

test('operator with clean history: EkoAI approves and action runs without DM', async () => {
  const uid = '200000000000000002';
  seedHistory(uid, 4);
  aiAnswer = { decision: 'approve', risk: 10, summary: 'Olağan işlem' };
  const client = fakeClient();
  let ran = false;
  const res = await gateway.requestRobloxCookieApproval(client, REQ(uid, () => { ran = true; }));
  assert.equal(ran, true);
  assert.equal(res.pending, false);
  assert.match(res.message, /EkoAI/);
  assert.equal(client.dms.length, 0);
  const { profile } = gateway.getOperatorProfile(uid);
  assert.equal(profile.history.at(-1).outcome, 'ai_approved');
  assert.equal(profile.approvalsCount, 4, 'AI approvals must not count toward trust');
});

test('AI down: falls back to human approval', async () => {
  const uid = '200000000000000003';
  seedHistory(uid, 10);
  aiAnswer = new Error('groq down');
  const client = fakeClient();
  let ran = false;
  const res = await gateway.requestRobloxCookieApproval(client, REQ(uid, () => { ran = true; }));
  assert.equal(ran, false);
  assert.equal(res.pending, true);
  assert.equal(client.dms.length, gateway.APPROVER_USER_IDS.length);
});

test('join approvals are not treated as destructive by anti-abuse', async () => {
  const uid = '200000000000000004';
  seedHistory(uid, 4);
  aiAnswer = { decision: 'approve', risk: 5, summary: 'ok' };
  for (let i = 0; i < 3; i++) {
    const res = await gateway.requestRobloxCookieApproval(fakeClient(), REQ(uid, () => {}));
    assert.equal(res.success, true, res.message);
  }
  assert.equal(gateway.getOperatorProfile(uid).profile.revokedForAbuse, false);
});

test.after(() => {
  // Bekleyen 1 saatlik zaman aşımlarının testi açık tutmaması için
  setImmediate(() => process.exit(0));
});

test('bulk verification: 20 join approvals in a row are not abuse', async () => {
  const uid = '200000000000000005';
  const { profile } = gateway.getOperatorProfile(uid);
  profile.trusted = true;
  for (let i = 0; i < 20; i++) {
    const res = await gateway.requestRobloxCookieApproval(fakeClient(), {
      ...REQ(uid, () => {}),
      targetUser: `**U${i}** (ID: \`${1000 + i}\`)`,
    });
    assert.equal(res.success, true, res.message);
  }
  assert.equal(profile.revokedForAbuse, false);
});

test('mass kicks (raid) are still caught as abuse', async () => {
  const uid = '200000000000000006';
  const { profile } = gateway.getOperatorProfile(uid);
  profile.trusted = true;
  let last;
  for (let i = 0; i < 15; i++) {
    last = await gateway.requestRobloxCookieApproval(fakeClient(), {
      ...REQ(uid, () => {}),
      action: 'Roblox Gruptan Atma (TMT)',
      targetUser: `**K${i}** (ID: \`${2000 + i}\`)`,
    });
  }
  assert.equal(last.success, false);
  assert.equal(profile.revokedForAbuse, true);
});

test('target in a raid group: EkoAI approval is overridden, card shows groups', async () => {
  const uid = '200000000000000007';
  seedHistory(uid, 10);
  aiAnswer = { decision: 'approve', risk: 5, summary: 'ok' };
  targetAff = realAff.classifyGroups([
    { group: { id: 11517908, name: 'TMT Turkish Armed Forces' }, role: { rank: 1 } },
    { group: { id: 1, name: 'Nuke Raiders' }, role: { rank: 1 } },
  ], new Set(['11517908']));
  const client = fakeClient();
  let ran = false;
  const res = await gateway.requestRobloxCookieApproval(client, REQ(uid, () => { ran = true; }));
  targetAff = null;
  assert.equal(ran, false);
  assert.equal(res.pending, true);
  const fields = client.dms[0].payload.embeds[0].toJSON().fields;
  assert.ok(fields.some((f) => f.name === 'Kişinin grupları' && /riskli/.test(f.value)));
});
