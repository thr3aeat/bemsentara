'use strict';

/**
 * Kapanmış ticket havuzundan (hem `tickets` hem TMT `tmt_ticket_archive` + `tmt_ticket_archive_msgs`)
 * yerel, 0-API-çağrılı, PII'den arındırılmış ve sunucu bazlı izole bilgi indeksi üretir.
 *
 * TMT ticketleri yalnızca TMT havuzundan öğrenir; EkoYıldız ticketleri TMT'ye asla sızmaz.
 */

function getMongoose() {
  try {
    return require('mongoose');
  } catch (_) {
    return null;
  }
}

const INDEX_TTL_MS = 30 * 60 * 1000;
const MAX_KNOWLEDGE_ENTRIES = 250;
const DEFAULT_MAX_TOTAL_CHARS = 650;

let cachedIndex = { entries: [], builtAt: 0 };
let building = null;

function normalizeTr(str) {
  return String(str || '')
    .toLocaleLowerCase('tr')
    .replace(/ı/g, 'i')
    .replace(/ğ/g, 'g')
    .replace(/ü/g, 'u')
    .replace(/ş/g, 's')
    .replace(/ö/g, 'o')
    .replace(/ç/g, 'c')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '');
}

const STOP_WORDS = new Set([
  've', 'veya', 'bir', 'bu', 'su', 'o', 'da', 'de', 'ki', 'ben', 'sen', 'biz', 'siz',
  'mi', 'mu', 'mı', 'ne', 'icin', 'ile', 'var', 'yok', 'nasil', 'neden', 'merhaba',
  'selam', 'slm', 'sa', 'as', 'iyi', 'gunler', 'aksamlar', 'lutfen', 'tesekkur',
  'ederim', 'tamam', 'olur', 'evet', 'hayir', 'ya', 'yani', 'ama', 'fakat', 'gibi',
  'cok', 'az', 'daha', 'en', 'her', 'sey', 'bi', 'hocam', 'pasam', 'yetkili',
]);

function tokenize(str) {
  return normalizeTr(str)
    .split(/[^a-z0-9/]+/)
    .map((w) => w.replace(/^\/+|\/+$/g, (m) => (m.startsWith('/') ? '/' : '')))
    .filter((w) => w.length > 2 && !STOP_WORDS.has(w));
}

function scrubSensitiveData(input) {
  let s = String(input || '');
  // Discord kullanıcı/rol/kanal etiketleri
  s = s.replace(/<@[!&]?\d{15,22}>/g, '[kullanıcı]');
  s = s.replace(/<#\d{15,22}>/g, '[kanal]');
  // IBAN (TR...)
  s = s.replace(/\bTR\d{2}(?:[\s-]?\d{4}){5}[\s-]?\d{2}\b/gi, '[iban]');
  s = s.replace(/\bTR\d{2}[\s\d-]{12,30}\b/gi, '[iban]');
  // E-posta
  s = s.replace(/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi, '[eposta]');
  // URL / linkler
  s = s.replace(/https?:\/\/[^\s)>\]"']+/gi, '[link]');
  // Türkiye telefon numaraları
  s = s.replace(/(?:\+?90|0)\s*5\d{2}[\s.-]?\d{3}[\s.-]?\d{2}[\s.-]?\d{2}\b/g, '[telefon]');
  // Ham Discord snowflake ID'leri
  s = s.replace(/\b\d{17,20}\b/g, '[id]');
  return s.replace(/\s+/g, ' ').trim();
}

const NOISE_CLOSE_RE = /^(?:inaktivite|i̇naktivite|kullanıcı.*yanıt vermedi|işlemi?\s*(?:bitti|tamamland[ıi])|bitti|kapal[ıi]|hall\s*edildi|halledildi|çözüldü|cozuldu|red|ret|transfer\s*red|vazgeçtim|vazgectim|sunucudan\s*çıktı|quit|bakılmadı|iptal|\.+|-+)$/i;
const NOISE_STAFF_MSG_RE = /^(?:selam(?:lar)?|merhaba|hoş\s*geldin(?:iz)?|buyu?run|efendim|tamam(?:dır)?|olur|bakalım|bekleyin|evet|hayır|onay\s*\/\s*red|\.+)$/i;
const POISONED_LEGACY_AI_RE = /EkoYıldız Yetkili|İtemSatış linkinde sizi biraz bekleteceğiz|Eko\s*Yıldız destek ekibi/i;

function isSubstantiveText(text, minLen = 18) {
  const clean = String(text || '').trim();
  if (clean.length < minLen) return false;
  if (NOISE_STAFF_MSG_RE.test(clean)) return false;
  if (POISONED_LEGACY_AI_RE.test(clean)) return false;
  return true;
}

function isSubstantiveCloseReason(text) {
  const clean = String(text || '').trim();
  if (clean.length < 20) return false;
  if (/inaktivite|yanıt vermedi|otomatik kapat/i.test(clean)) return false;
  if (NOISE_CLOSE_RE.test(clean)) return false;
  return true;
}

function buildKnowledgeIndexFromTickets(tickets = []) {
  const list = Array.isArray(tickets) ? tickets : [];
  const sorted = list.slice().sort((a, b) => {
    const ta = new Date(a?.closedAt || a?.updatedAt || a?.createdAt || 0).getTime();
    const tb = new Date(b?.closedAt || b?.updatedAt || b?.createdAt || 0).getTime();
    return tb - ta;
  });

  const entries = [];
  const seenIds = new Set();

  for (const t of sorted) {
    if (!t || t.status !== 'closed') continue;
    const tid = String(t.ticketId || t._id || '').trim();
    if (tid && seenIds.has(tid)) continue;

    // Düşük puanlı biletleri eğitim havuzuna alma
    if (typeof t.ratingScore === 'number' && t.ratingScore > 0 && t.ratingScore <= 2) continue;

    const msgs = Array.isArray(t.messages) ? t.messages : [];
    const userMsgs = msgs
      .filter((m) => m && m.sender === 'user' && m.content)
      .map((m) => scrubSensitiveData(m.content))
      .filter((c) => c.length >= 4)
      .slice(0, 3);

    const staffMsgs = msgs
      .filter((m) => m && m.sender === 'staff' && m.content && !POISONED_LEGACY_AI_RE.test(String(m.content)))
      .map((m) => scrubSensitiveData(m.content))
      .filter((c) => isSubstantiveText(c, 18));

    let answer = '';
    let source = null;

    if (staffMsgs.length > 0) {
      answer = staffMsgs.slice(0, 2).join(' ').slice(0, 260);
      source = 'staff_reply';
    } else {
      const reason = scrubSensitiveData(t.closeReason || t.reason || '');
      if (isSubstantiveCloseReason(reason)) {
        answer = reason.slice(0, 240);
        source = 'close_reason';
      }
    }

    if (!answer || !source) continue;

    const questionParts = [
      scrubSensitiveData(t.subject || ''),
      scrubSensitiveData(t.description || ''),
      ...userMsgs,
    ].filter(Boolean);
    const question = questionParts.join(' · ').slice(0, 260);
    if (!question || question.length < 4) continue;

    const toks = new Set(tokenize(`${question} ${t.category || ''}`));
    if (!toks.size) continue;

    if (tid) seenIds.add(tid);
    entries.push({
      ticketId: tid || `anon-${entries.length}`,
      guildId: t.guildId ? String(t.guildId) : '',
      category: String(t.category || 'other').toLowerCase().replace(/^tmt_/, ''),
      question,
      answer,
      source,
      tokens: toks,
      updatedAt: t.closedAt || t.updatedAt || t.createdAt || null,
    });

    if (entries.length >= MAX_KNOWLEDGE_ENTRIES) break;
  }

  return { entries, builtAt: Date.now() };
}

async function warmKnowledgeIndex() {
  if (building) return building;
  building = (async () => {
    const mongoose = getMongoose();
    const db = mongoose?.connection?.db;
    if (!db || mongoose.connection.readyState !== 1) return cachedIndex;

    const combined = [];

    // 1) Ana tickets koleksiyonundan kapanmış biletler
    const mainTickets = await db.collection('tickets')
      .find(
        { status: 'closed' },
        {
          projection: {
            ticketId: 1, subject: 1, description: 1, category: 1,
            guildId: 1, closeReason: 1, reason: 1, ratingScore: 1,
            messages: 1, closedAt: 1, updatedAt: 1, createdAt: 1,
          },
        }
      )
      .sort({ closedAt: -1, _id: -1 })
      .limit(250)
      .toArray()
      .catch(() => []);
    combined.push(...mainTickets);

    // 2) TMT kapanmış ticket arşivi (tmt_ticket_archive + tmt_ticket_archive_msgs)
    const tmtArchive = await db.collection('tmt_ticket_archive')
      .find({ status: 'closed' })
      .sort({ closedAt: -1, lastActivityAt: -1 })
      .limit(200)
      .toArray()
      .catch(() => []);

    if (tmtArchive.length > 0) {
      let tmtGuildId = '1546319697526390806';
      try {
        tmtGuildId = String(require('../../config').TMT_GUILD_ID || tmtGuildId);
      } catch (_) {}

      const ids = tmtArchive.map((t) => String(t.ticketId || t._id)).filter(Boolean);
      const allMsgs = await db.collection('tmt_ticket_archive_msgs')
        .find(
          { ticketId: { $in: ids }, bot: { $ne: true }, webhook: { $ne: true } },
          { projection: { ticketId: 1, authorId: 1, content: 1, at: 1 } }
        )
        .sort({ at: 1 })
        .limit(4000)
        .toArray()
        .catch(() => []);

      const msgsByTicket = new Map();
      for (const m of allMsgs) {
        const k = String(m.ticketId || '');
        if (!k || !m.content) continue;
        if (!msgsByTicket.has(k)) msgsByTicket.set(k, []);
        msgsByTicket.get(k).push(m);
      }

      for (const t of tmtArchive) {
        const tid = String(t.ticketId || t._id);
        const rawMsgs = msgsByTicket.get(tid) || [];
        const mappedMsgs = rawMsgs.map((m) => ({
          sender: String(m.authorId || '') === String(t.userId || '') ? 'user' : 'staff',
          content: String(m.content || ''),
        }));
        combined.push({
          ticketId: tid,
          status: 'closed',
          guildId: String(t.guildId || tmtGuildId),
          category: t.category || 'other',
          subject: t.subject || '',
          description: t.description || '',
          closeReason: t.closeReason || '',
          ratingScore: t.ratingScore ?? null,
          messages: mappedMsgs,
          closedAt: t.closedAt || t.lastActivityAt || t.createdAt,
        });
      }
    }

    cachedIndex = buildKnowledgeIndexFromTickets(combined);
    return cachedIndex;
  })().finally(() => {
    building = null;
  });
  return building;
}

async function buildCompactKnowledgePromptBlock(opts = {}, extra = {}) {
  const {
    query = '',
    category = '',
    subject = '',
    description = '',
    excludeTicketId = '',
    guildId = '',
    maxExamples = 3,
    maxTotalChars = DEFAULT_MAX_TOTAL_CHARS,
  } = opts;

  let idx = extra?.indexOverride || cachedIndex;
  if (!extra?.indexOverride && (!idx.entries.length || Date.now() - idx.builtAt > INDEX_TTL_MS)) {
    idx = await warmKnowledgeIndex().catch(() => cachedIndex);
  }

  const normCat = String(category || '').toLowerCase().replace(/^tmt_/, '');
  const qToks = new Set(tokenize(`${query} ${subject} ${description}`));
  if (!qToks.size || !idx?.entries?.length) {
    return { block: '', examples: [], topConfidence: 0 };
  }

  const scored = [];
  for (const entry of idx.entries) {
    if (excludeTicketId && String(entry.ticketId) === String(excludeTicketId)) continue;
    // Sunucu izolasyonu: guildId verildiyse farklı sunucunun biletleri kesinlikle karışmaz
    if (guildId && entry.guildId && String(entry.guildId) !== String(guildId)) continue;

    let hit = 0;
    for (const w of qToks) {
      if (entry.tokens.has(w)) hit++;
    }
    if (hit === 0) continue;

    const overlap = hit / Math.max(Math.min(qToks.size, entry.tokens.size), 1);
    const catBonus = normCat && entry.category === normCat ? 0.15 : 0;
    const score = Math.min(1, overlap + catBonus);
    if (score >= 0.25) {
      scored.push({ entry, score: Number(score.toFixed(2)) });
    }
  }

  scored.sort((a, b) => b.score - a.score);
  const top = scored.slice(0, maxExamples);
  if (!top.length) {
    return { block: '', examples: [], topConfidence: 0 };
  }

  const header = 'GEÇMİŞ ÇÖZÜLMÜŞ TİCKET ÖRNEKLERİ (yalnızca çözüm mantığı için):';
  let block = header;
  const used = [];

  for (const item of top) {
    const qShort = item.entry.question.slice(0, 95);
    const aShort = item.entry.answer.slice(0, 130);
    const line = `\n- Konu: ${qShort} → Çözüm: ${aShort}`;
    if (block.length + line.length > maxTotalChars) {
      if (used.length === 0) {
        const room = Math.max(40, maxTotalChars - block.length - 1);
        block += `\n${line.slice(1, room)}`;
        used.push(item);
      }
      break;
    }
    block += line;
    used.push(item);
  }

  return {
    block: used.length ? block.slice(0, maxTotalChars) : '',
    examples: used,
    topConfidence: used.length ? used[0].score : 0,
  };
}

module.exports = {
  MAX_KNOWLEDGE_ENTRIES,
  DEFAULT_MAX_TOTAL_CHARS,
  normalizeTr,
  scrubSensitiveData,
  buildKnowledgeIndexFromTickets,
  warmKnowledgeIndex,
  buildCompactKnowledgePromptBlock,
};
