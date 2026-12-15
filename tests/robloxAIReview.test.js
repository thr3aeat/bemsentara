'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const ai = require('../bot/services/robloxAIReviewService');

const JOIN = { action: 'Roblox Gruba Katılım Onayı (TMT)', targetUser: '**Ali** (ID: `12345`)', reason: 'Yetkili: x | Grup ID: 1' };

function profileWith(outcomes, extra = {}) {
  const p = { approvalsCount: 0, rejectionsCount: 0, trusted: false, history: [], ...extra };
  const base = Date.now() - 3 * 24 * 60 * 60 * 1000;
  outcomes.forEach(([outcome, target], i) => {
    ai.appendHistory(p, { action: 'x', targetUser: target || '(ID: `999`)', outcome, at: base + i * 1000 });
    if (outcome === 'approved') p.approvalsCount += 1;
  });
  return p;
}

const fakeAI = (json) => ({ chatWithAI: async () => JSON.stringify(json), force: true });

test('context flags first time action on a target', () => {
  const ctx = ai.buildReviewContext(profileWith([['approved']]), JOIN);
  assert.equal(ctx.target.firstTimeForOperator, true);
  assert.equal(ctx.operator.approvals, 1);
  assert.equal(ctx.destructive, false);
});

test('context counts previous approved actions on the same target', () => {
  const p = profileWith([['approved', '(ID: `12345`)'], ['approved', '(ID: `12345`)']]);
  const ctx = ai.buildReviewContext(p, JOIN);
  assert.equal(ctx.target.firstTimeForOperator, false);
  assert.equal(ctx.target.previousApproved, 2);
});

test('parseAIDecision reads JSON inside text and rejects garbage', () => {
  assert.deepEqual(ai.parseAIDecision('ok {"decision":"approve","risk":12,"summary":"Temiz"}'), { decision: 'approve', risk: 12, summary: 'Temiz' });
  assert.equal(ai.parseAIDecision('evet onayla'), null);
  assert.equal(ai.parseAIDecision('{"decision":"yes"}'), null);
});

test('AI approval goes through for an operator with clean history', async () => {
  const p = profileWith([['approved'], ['approved'], ['approved'], ['approved']]);
  const r = await ai.reviewOperatorAction(p, JOIN, fakeAI({ decision: 'approve', risk: 10, summary: 'Olağan işlem' }));
  assert.equal(r.decision, 'approve');
  assert.equal(r.source, 'ai');
});

test('new operator always goes to human review even if AI approves', async () => {
  const r = await ai.reviewOperatorAction(profileWith([]), JOIN, fakeAI({ decision: 'approve', risk: 5, summary: 'ok' }));
  assert.equal(r.decision, 'review');
  assert.match(r.ruleNote, /Yeterli geçmiş yok/);
});

test('high rank and recent rejections force human review', async () => {
  const good = profileWith(Array(10).fill(['approved']));
  const high = await ai.reviewOperatorAction(good, { action: 'Roblox Rütbe Değiştirme', targetUser: '(ID: `1`)', reason: 'Yeni Rank ID: 120' }, fakeAI({ decision: 'approve', risk: 5 }));
  assert.equal(high.decision, 'review');

  const rejected = profileWith(Array(10).fill(['approved']));
  ai.appendHistory(rejected, { action: 'x', targetUser: '(ID: `5`)', outcome: 'rejected' });
  const r = await ai.reviewOperatorAction(rejected, JOIN, fakeAI({ decision: 'approve', risk: 5 }));
  assert.equal(r.decision, 'review');
});

test('destructive action needs more history', async () => {
  const p = profileWith(Array(4).fill(['approved']));
  const deny = { ...JOIN, action: 'Roblox Gruba Katılım Reddi (TMT)' };
  const r = await ai.reviewOperatorAction(p, deny, fakeAI({ decision: 'approve', risk: 5 }));
  assert.equal(r.decision, 'review');
});

test('high AI risk score forces review', async () => {
  const p = profileWith(Array(10).fill(['approved']));
  const r = await ai.reviewOperatorAction(p, JOIN, fakeAI({ decision: 'approve', risk: 80 }));
  assert.equal(r.decision, 'review');
});

test('AI failure falls back to human review', async () => {
  const p = profileWith(Array(10).fill(['approved']));
  const r = await ai.reviewOperatorAction(p, JOIN, { force: true, chatWithAI: async () => { throw new Error('down'); } });
  assert.equal(r.decision, 'review');
  assert.equal(r.source, 'fallback');
});

test('history is capped', () => {
  const p = {};
  for (let i = 0; i < 150; i++) ai.appendHistory(p, { action: 'a', targetUser: 't', outcome: 'approved' });
  assert.equal(p.history.length, 100);
});

const aff = require('../bot/services/robloxAffiliationService');

test('classifyGroups separates TMT, other military and risky groups', () => {
  const r = aff.classifyGroups([
    { group: { id: 11517908, name: 'TMT Turkish Armed Forces' }, role: { rank: 5 } },
    { group: { id: 2, name: 'Türk Silahlı Kuvvetleri | TSK' }, role: { rank: 1 } },
    { group: { id: 3, name: 'British Army' }, role: { rank: 1 } },
    { group: { id: 4, name: 'Raid Squad' }, role: { rank: 1 } },
    { group: { id: 5, name: 'Cafe Fans' }, role: { rank: 1 } },
  ], new Set(['11517908']));
  assert.equal(r.tmt.length, 1);
  assert.deepEqual(r.otherMilitary.map((g) => g.id), ['2', '3']);
  assert.deepEqual(r.risky.map((g) => g.id), ['4']);
  assert.equal(r.onlyTmtMilitary, false);
});

test('resolveRobloxFromDiscord falls back from Bloxlink to RoWifi only when keys exist', async () => {
  const r = await aff.resolveRobloxFromDiscord('1', '2', { http: { get: async () => ({ status: 200, data: {} }) } });
  assert.equal(r, null);
});
