'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');

test('AI yanıt kalitesi: model sırası, bekletme, doğruluk kuralları ve DM yedeği', async (t) => {
  const seen = [];
  let handler;
  const server = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => (raw += c));
    req.on('end', () => {
      const body = JSON.parse(raw);
      seen.push(body);
      const [status, content] = handler(body);
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(status === 200 ? { choices: [{ message: { content } }] } : { error: { message: 'hata' } }));
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => server.close());
  delete process.env.AI_MODEL;
  process.env.GROQ_BASE_URL = `http://127.0.0.1:${server.address().port}`;
  process.env.GROQ_API_KEY = 'test';
  const { chatWithAI } = require('../bot/services/aiService');
  const dm = require('../bot/ekoyildiz/services/aiService');

  handler = () => [200, 'Tamam.'];
  await chatWithAI('soru', 'Sistem', 'ticket', { max_tokens: 100 });
  assert.equal(seen[0].model, 'openai/gpt-oss-120b');
  assert.equal(seen[0].reasoning_effort, 'low');
  assert.ok(seen[0].max_tokens > 100);
  assert.match(seen[0].messages[0].content, /uydurma/);

  // Boş yanıt: yalnızca o istek yedeğe düşer, sıra değişmez
  seen.length = 0;
  handler = (b) => [200, b.model.includes('120b') ? '' : 'Yedek.'];
  assert.equal(await chatWithAI('soru'), 'Yedek.');
  handler = () => [200, 'Tamam.'];
  await chatWithAI('soru');
  assert.equal(seen.at(-1).model, 'openai/gpt-oss-120b');

  // DM: ilk mesajda karşılama, sonrakinde tekrar yok
  await dm.queryGroqAI('u1', 'a', 'merhaba');
  assert.match(seen.at(-1).messages[0].content, /ilk mesajı/);
  await dm.queryGroqAI('u1', 'a', 'video hakkında');
  assert.match(seen.at(-1).messages[0].content, /tekrarlama/);

  // Kota hatası: model bekletilir
  handler = (b) => (b.model.includes('120b') ? [429] : [200, 'Yedek.']);
  await chatWithAI('soru');
  seen.length = 0;
  await chatWithAI('soru');
  assert.equal(seen.length, 1);
  assert.notEqual(seen[0].model, 'openai/gpt-oss-120b');

  // AI tamamen kapalıyken "selam" rezervasyon açmaz, konu yazan açar
  handler = () => [500];
  assert.equal((await dm.queryGroqAI('u2', 'b', 'selam eko')).reservationTopic, null);
  assert.ok((await dm.queryGroqAI('u3', 'c', 'YouTube videosu için iş birliği')).reservationTopic);
});
