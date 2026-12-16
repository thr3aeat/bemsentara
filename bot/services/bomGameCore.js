'use strict';
// Bom oyunu (TMT + EkoYıldız) için ortak durum hesaplama.
// Bot Discord bağlantısı koptuğunda mesaj kaçırabiliyor; sayaç geride kalınca
// doğru yazılan her sayıyı "hatalı" diye siliyordu. Bu modül kanal geçmişini
// baştan oynatarak gerçek durumu bulur.

function trLower(str) {
  return String(str || '').toLocaleLowerCase('tr-TR').trim();
}

function isBomText(content) {
  return trLower(content).includes('bom');
}

function parseNumber(content) {
  const c = trLower(content);
  const n = parseInt(c, 10);
  return (!isNaN(n) && n > 0 && String(n) === c) ? n : null;
}

/** Beklenen sayı için mesaj doğru mu? */
function isCorrectFor(expected, content) {
  return expected % 5 === 0 ? isBomText(content) : parseNumber(content) === expected;
}

function botAccepted(msg) {
  const r = msg.reactions?.cache?.get('✅');
  return !!(r && r.me);
}

/**
 * Kanal geçmişinden { next, lastUser, toAccept } hesaplar.
 * - Botun ✅ verdiği en son mesaj kesin doğru kabul edilir (çapa).
 * - Çapadan sonra gelen ve kurala uyan mesajlar (bot o sırada çevrimdışıydı) oyuna sayılır.
 */
async function computeState(channel, excludeId, limit = 100) {
  const fetched = await channel.messages.fetch({ limit });
  const msgs = [...fetched.values()]
    .filter(m => m.id !== excludeId && !m.author?.bot)
    .sort((a, b) => a.createdTimestamp - b.createdTimestamp);

  // 1) Çapa: botun onayladığı son mesaj
  let anchorIdx = -1;
  for (let i = msgs.length - 1; i >= 0; i--) {
    if (botAccepted(msgs[i])) { anchorIdx = i; break; }
  }

  let next = null;
  let lastUser = null;

  if (anchorIdx >= 0) {
    const anchor = msgs[anchorIdx];
    const n = parseNumber(anchor.content);
    if (n) {
      next = n + 1;
    } else if (isBomText(anchor.content)) {
      // "bom" çapasının sayısını önceki onaylı/sayısal mesajdan bul
      for (let j = anchorIdx - 1; j >= 0; j--) {
        const p = parseNumber(msgs[j].content);
        if (p) { next = p + 2; break; }
      }
    }
    if (next) lastUser = anchor.author.id;
  }

  // 2) Çapa yoksa eski yöntem: son sayısal mesaj
  if (!next) {
    for (let i = msgs.length - 1; i >= 0; i--) {
      const n = parseNumber(msgs[i].content);
      if (n) { next = n + 1; lastUser = msgs[i].author.id; anchorIdx = i; break; }
      if (isBomText(msgs[i].content)) {
        for (let j = i - 1; j >= 0; j--) {
          const p = parseNumber(msgs[j].content);
          if (p) { next = p + 2; lastUser = msgs[i].author.id; anchorIdx = i; break; }
        }
        if (next) break;
      }
    }
  }

  if (!next) return { next: 1, lastUser: null, toAccept: [] };

  // 3) Çapadan sonra kuralına uygun gelen mesajları oyna (bot kaçırmışsa)
  const toAccept = [];
  for (let i = anchorIdx + 1; i < msgs.length; i++) {
    const m = msgs[i];
    if (m.author.id === lastUser) continue;
    if (isCorrectFor(next, m.content)) {
      if (!botAccepted(m)) toAccept.push(m);
      next++;
      lastUser = m.author.id;
    }
  }
  return { next, lastUser, toAccept };
}

/**
 * Durum nesnesi: { next, lastUser, syncedAt, syncPromise }
 * Hatalı görünen bir mesajda (en fazla 10 sn'de bir) geçmişten yeniden senkronize olur.
 */
function createBomState(tag) {
  const state = { next: null, lastUser: null, syncedAt: 0, syncPromise: null };

  async function sync(channel, excludeId, { force = false } = {}) {
    if (state.syncPromise) return state.syncPromise;
    if (!force && state.next !== null) return;
    if (force && Date.now() - state.syncedAt < 10_000) return;
    state.syncPromise = (async () => {
      try {
        const res = await computeState(channel, excludeId);
        const changed = res.next !== state.next;
        state.next = res.next;
        state.lastUser = res.lastUser;
        for (const m of res.toAccept) m.react('✅').catch(() => {});
        if (changed) console.log(`[${tag}] Bom senkronize edildi: sıradaki=${state.next}${res.toAccept.length ? `, kaçırılan ${res.toAccept.length} mesaj onaylandı` : ''}`);
      } catch (err) {
        console.error(`[${tag}] Bom senkronizasyon hatası:`, err.message);
        if (state.next === null) state.next = 1;
      } finally {
        state.syncedAt = Date.now();
        state.syncPromise = null;
      }
    })();
    return state.syncPromise;
  }

  /**
   * Mesajı değerlendirir. Dönen: { ok, reason: 'same_user'|'wrong', expected }
   * Durum kabulde senkron güncellenir (aynı anda gelen iki doğru mesaj ikisi de kabul edilmez).
   */
  async function judge(message) {
    await sync(message.channel, message.id);
    const evaluate = () => {
      if (message.author.id === state.lastUser) return { ok: false, reason: 'same_user', expected: state.next };
      if (isCorrectFor(state.next, message.content)) {
        state.next++;
        state.lastUser = message.author.id;
        return { ok: true, expected: state.next - 1 };
      }
      return { ok: false, reason: 'wrong', expected: state.next };
    };
    let res = evaluate();
    if (!res.ok) {
      // Bot mesaj kaçırmış olabilir: silmeden önce geçmişe bir daha bak
      await sync(message.channel, message.id, { force: true });
      res = evaluate();
    }
    return res;
  }

  return { state, sync, judge };
}

module.exports = { createBomState, computeState, isCorrectFor, parseNumber, isBomText };
