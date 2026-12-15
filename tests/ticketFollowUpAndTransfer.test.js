'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

// Store sahte (kalıcı dosyaya yazmasın)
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
const ticketPath = require.resolve(path.join(__dirname, '../models/Ticket'));
require.cache[ticketPath] = {
  id: ticketPath, filename: ticketPath, loaded: true,
  exports: { find: async () => [], findOne: async () => null },
};

const fu = require('../bot/services/ticketFollowUpService');
const tr = require('../bot/services/tmtTransferCheckService');

const OWNER = '111';
const convo = (lines) => lines.map(([who, content]) => ({ authorId: who === 'u' ? OWNER : '222', bot: false, content }));
const ticket = (id, extra = {}) => ({ ticketId: id, userId: OWNER, channelId: 'c' + id, guildId: null, subject: 'Rütbe güncellenmedi', ...extra });

function fakeClient(sent) {
  return { users: { fetch: async () => ({ send: async (p) => { sent.push(p); } }) } };
}

test('schedule skips staff-insisted closes, inactivity and owner closes', () => {
  assert.equal(fu.scheduleTicketFollowUp(ticket('A1'), { closedBy: '222', reason: 'Lütfen kapatın, konu bitti' }), 'skip_reason');
  assert.equal(fu.scheduleTicketFollowUp(ticket('A2'), { closedBy: '222', reason: 'x', source: 'İnaktivite' }), 'skip_source');
  assert.equal(fu.scheduleTicketFollowUp(ticket('A3'), { closedBy: OWNER, reason: 'tamam' }), 'closed_by_owner');
  assert.equal(fu.scheduleTicketFollowUp(ticket('A4'), { closedBy: '222', reason: 'Çözüldü' }), 'queued');
  assert.equal(fu.scheduleTicketFollowUp(ticket('A4'), { closedBy: '222', reason: 'Çözüldü' }), 'duplicate');
});

test('shouldSend: hostile user or resolved ticket gets no DM, rude staff does', () => {
  const base = { resolved: false, userHostile: false, staffAskedNoFollowup: false, staffRude: false, confidence: 90, message: 'Rütbe güncellemen hâlâ sorun çıkarıyor mu? Yardım edebiliriz.' };
  assert.equal(fu.shouldSend({ ...base, userHostile: true }).send, false);
  assert.equal(fu.shouldSend({ ...base, resolved: true }).send, false);
  assert.equal(fu.shouldSend({ ...base, staffAskedNoFollowup: true }).send, false);
  assert.equal(fu.shouldSend({ ...base, confidence: 40 }).send, false);
  assert.deepEqual(fu.shouldSend({ ...base, staffRude: true, staffAskedNoFollowup: true }), { send: true, why: 'staff_rude' });
  assert.equal(fu.shouldSend(null).send, false);
});

test('transcript labels and trims, counts user messages', () => {
  const { text, userMessages } = fu.buildTranscript(convo([['u', 'merhaba'], ['s', 'buyrun'], ['u', 'rütbem gelmedi'], ['u', 'hala yok']]), OWNER);
  assert.equal(userMessages, 3);
  assert.match(text, /^Kullanıcı: merhaba\nYetkili: buyrun/);
});

test('processDue: sends one DM for unresolved ticket, respects cooldown and daily cap', async () => {
  const now = Date.now();
  fu.scheduleTicketFollowUp(ticket('B1'), { closedBy: '222', reason: 'Yetkili kapattı' }, now - 3 * 3600e3);
  fu.scheduleTicketFollowUp(ticket('B2'), { closedBy: '222', reason: 'Yetkili kapattı' }, now - 3 * 3600e3);
  const sent = [];
  let calls = 0;
  const deps = {
    messages: convo([['u', 'rütbem gelmedi'], ['s', 'bakıyoruz'], ['u', 'ne oldu?'], ['u', 'hala yok']]),
    previous: [],
    cleanAIResponse: (s) => s,
    chatWithAI: async () => { calls++; return JSON.stringify({ resolved: false, userHostile: false, staffAskedNoFollowup: false, staffRude: false, confidence: 85, message: 'Rütbe güncellemen hâlâ gelmedi mi? İstersen ticketını yeniden açabiliriz.' }); },
  };
  const results = await fu.processDue(fakeClient(sent), now, deps);
  const byId = Object.fromEntries(results.map((r) => [r.ticketId, r.outcome]));
  assert.equal(sent.length, 1, 'only one DM per user per week');
  assert.equal(byId.B1 === 'sent' || byId.A4 === 'sent', true);
  assert.ok(Object.values(byId).includes('user_cooldown'));
  const dm = sent[0].embeds[0].toJSON();
  assert.equal(dm.title, 'Sorunun çözüldü mü?');
  const ids = sent[0].components[0].toJSON().components.map((c) => c.custom_id);
  assert.ok(ids.some((id) => id.startsWith('reopen_ticket_')));
  assert.ok(calls <= 3);
});

test('transfer: claimed army is verified by link and by name; risky groups surface', async () => {
  const groups = [
    { group: { id: 5000, name: 'Osmanlı Ordusu' }, role: { rank: 50, name: 'Yüzbaşı' } },
    { group: { id: 11517908, name: 'TMT Turkish Armed Forces' }, role: { rank: 1, name: 'Er' } },
    { group: { id: 6000, name: 'Raid Team' }, role: { rank: 1, name: 'Member' } },
  ];
  const http = {
    post: async () => ({ status: 200, data: { data: [{ id: 42, name: 'ali', displayName: 'Ali' }] } }),
    get: async () => ({ status: 200, data: { data: groups } }),
  };
  const own = new Set(['11517908']);
  const byLink = await tr.analyzeTransfer({ roblox: 'ali', army: 'Osmanlı https://www.roblox.com/communities/5000/osmanli' }, { http, ownGroups: own });
  assert.equal(byLink.match.found, true);
  assert.equal(byLink.match.group.role, 'Yüzbaşı');
  const byName = await tr.analyzeTransfer({ roblox: 'ali', army: 'osmanlı ordusu' }, { http, ownGroups: own });
  assert.equal(byName.match.found, true);
  const wrong = await tr.analyzeTransfer({ roblox: 'ali', army: 'https://www.roblox.com/groups/777/x' }, { http, ownGroups: own });
  assert.equal(wrong.match.found, false);
  const rows = tr.describeAnalysis(byLink, { count: 3 }).map((r) => r[0]);
  assert.ok(rows.includes('⚠ Riskli gruplar'));
});

test('transfer stats count sources', () => {
  tr.recordSource('g:5000', 'Osmanlı Ordusu', true);
  tr.recordSource('g:5000', 'Osmanlı Ordusu', false);
  tr.recordSource('g:7000', 'Başka Ordu', true);
  const top = tr.topSources(2);
  assert.equal(top[0].name, 'Osmanlı Ordusu');
  assert.equal(top[0].count, 2);
});
