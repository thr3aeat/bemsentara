'use strict';

/**
 * TMT Transfer Takibi
 *
 * Transfer başvurusu gelince:
 *   - Roblox kullanıcı adını ID'ye çevirir, gruplarını çeker.
 *   - Başvuruda yazılan orduyu (grup linki / adı) Roblox'ta doğrular: gerçekten o grupta mı, rütbesi ne?
 *   - Başka askeri grupları ve raid/DDoS/exploit gibi riskli grupları listeler.
 *   - Hangi ordudan kaç kişinin geldiğini kaydeder (kamp istatistiği).
 * Sonucu ticket kanalına sade bir kart olarak yazar.
 */

const axios = require('axios');
const { appMeta, saveStoreNow } = require('../../models/Store');
const affiliation = require('./robloxAffiliationService');

const STATS_KEY = 'tmtTransferStats_v1';
const HTTP_TIMEOUT_MS = 6000;

// ── Saf yardımcılar ──────────────────────────────────────────────────────────
function parseGroupId(text) {
  const m = String(text || '').match(/roblox\.com\/(?:[a-z]{2}\/)?(?:groups|communities)\/(\d+)/i)
    || String(text || '').match(/(?:grup|group)\s*(?:id)?\s*[:#]?\s*(\d{4,})/i);
  return m ? m[1] : null;
}

function normalizeName(s) {
  return String(s || '')
    .toLocaleLowerCase('tr-TR')
    .replace(/https?:\/\/\S+/g, ' ')
    .replace(/[^a-z0-9çğıöşü ]+/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Başvuruda yazılan orduyu kişinin gruplarında arar.
 * @param {string} armyText - "Geldiğin ordu (isim ve grup linki)"
 * @param {Array} groups - classifyGroups çıktısındaki tüm gruplar (tmt + otherMilitary + risky + diğer)
 */
function matchClaimedArmy(armyText, groups) {
  const list = Array.isArray(groups) ? groups : [];
  const gid = parseGroupId(armyText);
  if (gid) {
    const hit = list.find((g) => String(g.id) === gid);
    return { claimedGroupId: gid, found: !!hit, group: hit || null, by: 'link' };
  }
  const want = normalizeName(armyText);
  if (want.length < 3) return { claimedGroupId: null, found: false, group: null, by: 'none' };
  const hit = list.find((g) => {
    const n = normalizeName(g.name);
    return n && (n.includes(want) || want.includes(n));
  });
  return { claimedGroupId: hit ? String(hit.id) : null, found: !!hit, group: hit || null, by: 'name' };
}

function sourceKey(match, armyText) {
  if (match.group) return `g:${match.group.id}`;
  if (match.claimedGroupId) return `g:${match.claimedGroupId}`;
  return `n:${normalizeName(armyText).slice(0, 60) || 'bilinmiyor'}`;
}

// ── Roblox ───────────────────────────────────────────────────────────────────
async function resolveRobloxUser(username, http = axios) {
  const name = String(username || '').trim().replace(/^@/, '');
  if (!name) return null;
  const res = await http.post(
    'https://users.roblox.com/v1/usernames/users',
    { usernames: [name], excludeBannedUsers: false },
    { timeout: HTTP_TIMEOUT_MS, validateStatus: () => true }
  );
  const u = res.status === 200 && res.data?.data?.[0];
  return u ? { id: String(u.id), name: u.name, displayName: u.displayName } : null;
}

async function getAllGroups(robloxId, http = axios) {
  const res = await http.get(`https://groups.roblox.com/v2/users/${robloxId}/groups/roles`, {
    timeout: HTTP_TIMEOUT_MS,
    validateStatus: () => true,
  });
  if (res.status !== 200) throw new Error(`Roblox grup API ${res.status}`);
  return res.data?.data || [];
}

// ── İstatistik ───────────────────────────────────────────────────────────────
function getStats() {
  const empty = { sources: {}, total: 0 };
  if (!appMeta) return { doc: null, data: (getStats._mem ||= empty) };
  let doc = appMeta.findOne({ key: STATS_KEY });
  if (!doc) doc = appMeta.create({ key: STATS_KEY, ...empty });
  if (!doc.sources) doc.sources = {};
  if (doc.total == null) doc.total = 0;
  return { doc, data: doc };
}

function recordSource(key, name, verified, now = Date.now()) {
  const { doc, data } = getStats();
  const s = (data.sources[key] ||= { name, count: 0, verified: 0, firstAt: now, lastAt: now });
  s.name = name || s.name;
  s.count += 1;
  if (verified) s.verified += 1;
  s.lastAt = now;
  data.total += 1;
  try {
    if (doc && typeof doc.save === 'function') doc.save();
    if (typeof saveStoreNow === 'function') saveStoreNow();
  } catch (_) {}
  return s;
}

function topSources(n = 5) {
  const { data } = getStats();
  return Object.values(data.sources)
    .sort((a, b) => b.count - a.count)
    .slice(0, n);
}

// ── Analiz ───────────────────────────────────────────────────────────────────
/**
 * @param {{roblox: string, army: string}} form
 */
async function analyzeTransfer(form, deps = {}) {
  const http = deps.http || axios;
  const user = await resolveRobloxUser(form.roblox, http).catch(() => null);
  if (!user) return { ok: false, reason: `Roblox kullanıcısı bulunamadı: ${form.roblox}` };

  const raw = await getAllGroups(user.id, http).catch(() => null);
  if (!raw) return { ok: false, user, reason: 'Roblox grupları alınamadı' };

  const classified = affiliation.classifyGroups(raw, deps.ownGroups);
  const allGroups = raw
    .filter((m) => m && m.group)
    .map((m) => ({ id: String(m.group.id), name: String(m.group.name || ''), rank: m.role?.rank ?? null, role: m.role?.name || null }));
  const match = matchClaimedArmy(form.army, allGroups);
  const key = sourceKey(match, form.army);
  const sourceName = match.group ? match.group.name : String(form.army || '').replace(/https?:\/\/\S+/g, '').trim().slice(0, 80) || 'Bilinmiyor';

  return { ok: true, user, classified, match, sourceKey: key, sourceName };
}

function describeAnalysis(a, sourceStat) {
  const rows = [];
  if (!a.ok) {
    rows.push(['Durum', a.reason, true]);
    return rows;
  }
  rows.push(['Roblox', `[${a.user.name}](https://www.roblox.com/users/${a.user.id}/profile) · \`${a.user.id}\``]);
  if (a.match.found) {
    rows.push(['Geldiği ordu', `Doğrulandı · ${a.match.group.name}\nRütbe: ${a.match.group.role || '?'} (${a.match.group.rank ?? '?'})`]);
  } else if (a.match.claimedGroupId) {
    rows.push(['Geldiği ordu', `Doğrulanamadı · \`${a.match.claimedGroupId}\` grubunda değil`]);
  } else {
    rows.push(['Geldiği ordu', 'Doğrulanamadı · grup linki yok ya da adı gruplarında eşleşmedi']);
  }
  const c = a.classified;
  const others = c.otherMilitary.filter((g) => !a.match.group || g.id !== String(a.match.group.id));
  rows.push(['TMT grupları', c.tmt.length ? c.tmt.slice(0, 4).map((g) => g.name).join(', ') : 'Yok']);
  rows.push([
    'Başka askeri gruplar',
    others.length ? others.slice(0, 6).map((g) => `${g.name} (${g.role || g.rank})`).join('\n') : 'Yok',
    true,
  ]);
  if (c.risky.length) rows.push(['⚠ Riskli gruplar', c.risky.slice(0, 6).map((g) => g.name).join('\n'), true]);
  if (sourceStat) {
    rows.push(['Kamp istatistiği', `Bu ordudan gelen ${sourceStat.count}. başvuru · toplam ${getStats().data.total}`, true]);
  }
  return rows;
}

/**
 * Transfer ticketi açıldıktan sonra çağrılır: analiz eder, kaydeder, ticket kanalına kart yazar.
 */
async function runTransferCheck(client, { userId, roblox, army }, deps = {}) {
  const analysis = await analyzeTransfer({ roblox, army }, deps);
  const stat = analysis.ok ? recordSource(analysis.sourceKey, analysis.sourceName, analysis.match.found) : null;

  const tone = !analysis.ok ? 'gray' : analysis.classified.risky.length ? 'red' : analysis.match.found ? 'green' : 'orange';
  const ui = require('./robloxApprovalUI');
  const embed = ui.card({
    tone,
    title: 'Transfer kontrolü',
    subtitle: analysis.ok
      ? analysis.classified.risky.length
        ? 'Başvuran riskli gruplarda görünüyor, dikkatli değerlendirin.'
        : analysis.match.found
          ? 'Başvurudaki ordu Roblox gruplarında doğrulandı.'
          : 'Başvurudaki ordu Roblox gruplarında bulunamadı, kanıtı kontrol edin.'
      : 'Otomatik kontrol tamamlanamadı.',
    rows: describeAnalysis(analysis, stat),
  });

  const channel = deps.channel || await findTransferTicketChannel(client, userId);
  if (channel) await channel.send({ embeds: [embed] }).catch((e) => console.warn('[TransferCheck] kart gönderilemedi:', e.message));
  return { analysis, channelFound: !!channel };
}

async function findTransferTicketChannel(client, userId) {
  try {
    const Ticket = require('../../models/Ticket');
    const list = await Ticket.find({ userId: String(userId) });
    const t = (Array.isArray(list) ? list : [])
      .filter((x) => x.status === 'open' && /transfer/i.test(String(x.category || '')))
      .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt))[0];
    if (!t || !t.channelId) return null;
    return await client.channels.fetch(t.channelId).catch(() => null);
  } catch (_) {
    return null;
  }
}

module.exports = {
  parseGroupId,
  matchClaimedArmy,
  analyzeTransfer,
  runTransferCheck,
  recordSource,
  topSources,
  describeAnalysis,
};
