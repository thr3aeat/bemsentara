'use strict';

/**
 * Eski ticketlerden kısa örnek bağlam üretir (yerel, 0 API çağrısı).
 *
 * Not: Bu dosya 3094f76 commit'inde kullanılmaya başlanmış ama depoya eklenmemişti; eksik modül
 * yüzünden EkoAI ticket asistanı yüklenemiyordu. Bu sürüm, kapanmış ticketlerin arşivlenmiş
 * mesajlarından basit kelime eşleşmesiyle örnek bulur. Asıl sürüm eklenirse bunun yerine geçer.
 */

const mongoose = require('mongoose');

const INDEX_TTL_MS = 30 * 60 * 1000;
let index = [];
let indexAt = 0;
let building = null;

function normalizeTr(str) {
  return String(str || '')
    .toLocaleLowerCase('tr')
    .replace(/ı/g, 'i').replace(/ğ/g, 'g').replace(/ü/g, 'u').replace(/ş/g, 's').replace(/ö/g, 'o').replace(/ç/g, 'c')
    .normalize('NFKD').replace(/[\u0300-\u036f]/g, '');
}

const STOP = new Set(['ve', 'bir', 'bu', 'da', 'de', 'ben', 'sen', 'mi', 'mu', 'ne', 'icin', 'ile', 'var', 'yok', 'nasil', 'merhaba', 'selam']);
function tokens(str) {
  return normalizeTr(str).split(/[^a-z0-9]+/).filter((w) => w.length > 2 && !STOP.has(w));
}

async function warmKnowledgeIndex() {
  if (building) return building;
  building = (async () => {
    const db = mongoose.connection?.db;
    if (!db || mongoose.connection.readyState !== 1) return index;
    const tickets = await db.collection('tickets')
      .find({ status: 'closed' }, { projection: { ticketId: 1, subject: 1, description: 1, category: 1, guildId: 1, closeReason: 1, reason: 1 } })
      .sort({ _id: -1 }).limit(400).toArray().catch(() => []);
    index = tickets
      .map((t) => {
        const resolution = t.closeReason || t.reason || '';
        const text = `${t.subject || ''} ${t.description || ''}`.trim();
        return text && resolution
          ? { ticketId: t.ticketId, category: t.category, guildId: t.guildId, text, resolution, toks: new Set(tokens(text)) }
          : null;
      })
      .filter(Boolean);
    indexAt = Date.now();
    return index;
  })().finally(() => { building = null; });
  return building;
}

async function buildCompactKnowledgePromptBlock(opts = {}) {
  const { query = '', category, excludeTicketId, guildId, maxExamples = 3, maxTotalChars = 650 } = opts;
  if (Date.now() - indexAt > INDEX_TTL_MS) await warmKnowledgeIndex().catch(() => {});
  const q = new Set(tokens(query));
  if (!q.size || !index.length) return { block: '', examples: [], topConfidence: 0 };

  const scored = index
    .filter((e) => e.ticketId !== excludeTicketId && (!guildId || !e.guildId || String(e.guildId) === String(guildId)))
    .map((e) => {
      let hit = 0;
      for (const w of q) if (e.toks.has(w)) hit++;
      const score = hit / Math.max(q.size, 1) + (category && e.category === category ? 0.15 : 0);
      return { e, score };
    })
    .filter((x) => x.score >= 0.25)
    .sort((a, b) => b.score - a.score)
    .slice(0, maxExamples);

  if (!scored.length) return { block: '', examples: [], topConfidence: 0 };

  let block = 'Benzer eski talepler (yalnızca fikir için):\n';
  const examples = [];
  for (const { e, score } of scored) {
    const line = `- Soru: ${e.text.slice(0, 140)} → Çözüm: ${String(e.resolution).slice(0, 120)}\n`;
    if (block.length + line.length > maxTotalChars) break;
    block += line;
    examples.push({ ticketId: e.ticketId, score: Number(score.toFixed(2)) });
  }
  return { block: examples.length ? block.trim() : '', examples, topConfidence: scored[0].score };
}

module.exports = { normalizeTr, warmKnowledgeIndex, buildCompactKnowledgePromptBlock };
