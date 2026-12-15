'use strict';

/**
 * Roblox Grup Bağlantısı Kontrolü
 *
 * - Discord → Roblox hesabı: Bloxlink (BLOXLINK_API_KEY) ve RoWifi (ROWIFI_API_KEY) API'leri.
 * - Roblox → gruplar: Roblox'un herkese açık grup API'si (anahtar gerekmez).
 *
 * Kişinin yalnızca TMT gruplarında mı, başka askeri gruplarda mı, yoksa
 * raid/DDoS/exploit gibi riskli gruplarda mı olduğunu çıkarır.
 *
 * Not: Discord'un herkese açık API'si bir kişinin hangi Discord sunucularında
 * olduğunu göstermez; bu kontrol Roblox grupları üzerinden yapılır.
 */

const axios = require('axios');

const BLOXLINK_API_KEY = process.env.BLOXLINK_API_KEY || '';
const ROWIFI_API_KEY = process.env.ROWIFI_API_KEY || '';
const HTTP_TIMEOUT_MS = 6000;
const CACHE_TTL_MS = 30 * 60 * 1000;

const MILITARY_RE = /(ordu|asker|askeri|kuvvet|komutan|jandarma|tsk|t\.s\.k|silahl[ıi]|harbiye|inzibat|bölük|tabur|alay|tümen|kolordu|army|military|armed forces|navy|air force|marine|corps|regiment|battalion|brigade|division|legion|militia|special forces|\bspec ?ops\b|\bmp\b)/i;
const RISKY_RE = /(raid|raider|ddos|d\.d\.o\.s|exploit|hack|nuke|nuker|beam|beamer|scam|condo|leak|griefer|bypass|stresser|booter)/i;

const extraRiskyIds = new Set(
  String(process.env.ROBLOX_RISKY_GROUP_IDS || '')
    .split(/[\s,]+/)
    .filter(Boolean)
);

const cache = new Map();

function cached(key, ttl, loader) {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < ttl) return hit.promise;
  const promise = loader().catch((err) => {
    cache.delete(key);
    throw err;
  });
  cache.set(key, { at: Date.now(), promise });
  return promise;
}

function ownGroupIds() {
  try {
    return new Set(Object.keys(require('./robloxGroupManager').ROBLOX_GROUPS || {}));
  } catch (_) {
    return new Set();
  }
}

// ── Discord → Roblox ─────────────────────────────────────────────────────────
async function fromBloxlink(discordId, guildId, http) {
  if (!BLOXLINK_API_KEY || !guildId) return null;
  const res = await http.get(
    `https://api.blox.link/v4/public/guilds/${guildId}/discord-to-roblox/${discordId}`,
    { headers: { Authorization: BLOXLINK_API_KEY }, timeout: HTTP_TIMEOUT_MS, validateStatus: () => true }
  );
  const id = res.status === 200 && res.data && (res.data.robloxID || res.data.robloxId);
  return id ? String(id) : null;
}

async function fromRoWifi(discordId, guildId, http) {
  if (!ROWIFI_API_KEY || !guildId) return null;
  const res = await http.get(
    `https://api.rowifi.xyz/v3/guilds/${guildId}/members/${discordId}`,
    { headers: { Authorization: `Bot ${ROWIFI_API_KEY}` }, timeout: HTTP_TIMEOUT_MS, validateStatus: () => true }
  );
  const id = res.status === 200 && res.data && (res.data.roblox_id || res.data.robloxId);
  return id ? String(id) : null;
}

/**
 * Discord kullanıcısının bağlı Roblox hesabını bulur.
 * @returns {Promise<{robloxId: string, source: 'bloxlink'|'rowifi'}|null>}
 */
async function resolveRobloxFromDiscord(discordId, guildId, deps = {}) {
  const http = deps.http || axios;
  for (const [source, fn] of [['bloxlink', fromBloxlink], ['rowifi', fromRoWifi]]) {
    try {
      const robloxId = await fn(String(discordId), guildId && String(guildId), http);
      if (robloxId) return { robloxId, source };
    } catch (err) {
      console.warn(`[robloxAffiliation] ${source} hatası:`, err.message);
    }
  }
  return null;
}

// ── Roblox → Gruplar ─────────────────────────────────────────────────────────
/**
 * Grup listesini sınıflandırır. Saf fonksiyon.
 * @param {Array<{group:{id,name,memberCount}, role:{rank,name}}>} memberships
 */
function classifyGroups(memberships, own = ownGroupIds()) {
  const list = Array.isArray(memberships) ? memberships : [];
  const tmt = [];
  const otherMilitary = [];
  const risky = [];
  for (const m of list) {
    const g = m && m.group;
    if (!g || g.id == null) continue;
    const id = String(g.id);
    const item = { id, name: String(g.name || id), rank: m.role?.rank ?? null, role: m.role?.name || null, members: g.memberCount ?? null };
    if (own.has(id)) {
      tmt.push(item);
      continue;
    }
    if (extraRiskyIds.has(id) || RISKY_RE.test(item.name)) risky.push(item);
    else if (MILITARY_RE.test(item.name)) otherMilitary.push(item);
  }
  return {
    totalGroups: list.length,
    tmt,
    otherMilitary,
    risky,
    onlyTmtMilitary: tmt.length > 0 && otherMilitary.length === 0,
  };
}

/**
 * Roblox kullanıcısının grup bağlantılarını getirir (30 dk önbellek).
 */
function getGroupAffiliations(robloxId, deps = {}) {
  const id = String(robloxId || '').replace(/\D/g, '');
  if (!id) return Promise.resolve(null);
  const http = deps.http || axios;
  const load = async () => {
    const res = await http.get(`https://groups.roblox.com/v2/users/${id}/groups/roles`, {
      timeout: HTTP_TIMEOUT_MS,
      validateStatus: () => true,
    });
    if (res.status !== 200 || !res.data) throw new Error(`Roblox grup API ${res.status}`);
    return { robloxId: id, ...classifyGroups(res.data.data, deps.ownGroups || ownGroupIds()) };
  };
  return deps.http ? load() : cached(`groups:${id}`, CACHE_TTL_MS, load);
}

/**
 * Discord kullanıcısından başlayıp grup bağlantılarına kadar tam kontrol.
 */
async function checkDiscordUser(discordId, guildId, deps = {}) {
  const link = await resolveRobloxFromDiscord(discordId, guildId, deps);
  if (!link) return { linked: false };
  const aff = await getGroupAffiliations(link.robloxId, deps).catch(() => null);
  return { linked: true, source: link.source, ...(aff || { robloxId: link.robloxId }) };
}

/**
 * Yapay zekâya verilecek kısa özet.
 */
function summarizeForAI(aff) {
  if (!aff) return null;
  const names = (arr) => arr.slice(0, 5).map((g) => g.name);
  return {
    inTmtGroups: aff.tmt.length,
    otherMilitaryGroups: aff.otherMilitary.length,
    otherMilitaryNames: names(aff.otherMilitary),
    riskyGroups: aff.risky.length,
    riskyNames: names(aff.risky),
    onlyTmtMilitary: aff.onlyTmtMilitary,
  };
}

/**
 * İnsan için tek satırlık özet.
 */
function describe(aff) {
  if (!aff) return 'Grup bilgisi alınamadı';
  const parts = [];
  parts.push(aff.tmt.length ? `${aff.tmt.length} TMT grubu` : 'TMT grubunda değil');
  if (aff.otherMilitary.length) {
    parts.push(`${aff.otherMilitary.length} başka askeri grup (${aff.otherMilitary.slice(0, 3).map((g) => g.name).join(', ')})`);
  } else {
    parts.push('başka askeri grup yok');
  }
  if (aff.risky.length) parts.push(`⚠ ${aff.risky.length} riskli grup (${aff.risky.slice(0, 3).map((g) => g.name).join(', ')})`);
  return parts.join(' · ');
}

module.exports = {
  resolveRobloxFromDiscord,
  getGroupAffiliations,
  checkDiscordUser,
  classifyGroups,
  summarizeForAI,
  describe,
  MILITARY_RE,
  RISKY_RE,
};
