'use strict';

/**
 * TMT Hiyerarşi & SentaraAI Personel Analiz Sistemi (/genelsorgu)
 *
 * The Altay'ın istediği birebir rapor formatı:
 *   1. OyuncuAdı [En İyi Subay]
 *   Oyun içi aktiflik süresi: ...
 *   Discord'da aktiflik süresi: ...
 *   Toplam Discord sunucularında (olduğu branşlar dahil) mesaj sayısı: ...
 *   Var olduğu Roblox grupları: ...
 *   Ettiği küfürler: ...
 *   Var olduğu Discord sunucuları: ...
 *   SentaraAI: (10/7.5 kişi oldukça etkin, saygılı ve aktif bir subay.)
 *
 * Kanallara göre otomatik kapsam:
 *  - #subay-takip        → Subaylar (OF-1/A – OF-5)                    [Genelkurmay+]
 *  - #general-takip      → Generaller (OF-6 – OF-9)                    [Genelkurmay+]
 *  - #yönetim-takip      → Yönetim & Üst Generaller (Genelkurmay–YK)   [Genelkurmay+]
 *  - #üst-yönetim-takip  → Üst Yönetim (YKB-Y, YKB, Holder, Mareşal)   [YKB+]
 *  - #mareşal-takip      → TÜM 4 KADEME + Kademe Geçiş Butonları       [Yalnızca Eko & The Altay]
 */

const { SlashCommandBuilder, PermissionFlagsBits, ButtonStyle } = require('discord.js');
const C = require('../utils/componentsV2Factory');
const { TMT_ALL_SERVERS } = require('../config/tmtSubServers');

const TMT_MAIN_GUILD_ID = '1546319697526390806';
const EKO_ID = '1031620522406072350';
const ALTAY_ID = '1488566917387129045';
const SYNX_ID = '1240705453584023753';

const PER_PAGE = 5;

const SWEAR_RE = /(?:^|[\s.,!?;:()\[\]"'])(?:amk|aq|amq|oç|oc|orospu|piç|pic|sik(?:er|im|eyim|tir|tiğim|ik|iş)?|s2m|yarr?ak|göt(?:ün|ü|veren)?|ananı|anani|ananın|mk|sg|siktir|pezevenk|puşt|ibne|kahpe|kaltak|gavat|boktan|amına|amina|amcık|amcik|yavşak|yavsak)(?=$|[\s.,!?;:()\[\]"'])/i;

const CHANNEL_SCOPE = {
  '1588584302503919747': 'subay',       // #subay-takip
  '1588584305700110356': 'general',     // #general-takip
  '1588584308891717813': 'yonetim',     // #yönetim-takip
  '1588584312461070567': 'ust_yonetim', // #üst-yönetim-takip
  '1588584319646048256': 'tumu',        // #mareşal-takip
};

const CHANNEL_NAME_SCOPE = {
  'subay-takip': 'subay',
  'general-takip': 'general',
  'yönetim-takip': 'yonetim',
  'üst-yönetim-takip': 'ust_yonetim',
  'mareşal-takip': 'tumu',
};

const TIERS = {
  subay: {
    key: 'subay',
    title: '🎖️ Subay Kadrosu (OF-1/A – OF-5)',
    short: 'Subaylar',
    bestBadge: 'En İyi Subay',
    noun: 'subay',
    roleIds: [
      '1579262362312122430', // OF-5 Albay
      '1579262361301426266', // OF-4 Yarbay
      '1579262361091579925', // OF-3 Binbaşı
      '1579262360038670457', // OF-2 Yüzbaşı
      '1579262359556329492', // OF-1/C Üsteğmen
      '1579262359149609091', // OF-1/B Teğmen
      '1579262359208460391', // OF-1/A Asteğmen
    ],
  },
  general: {
    key: 'general',
    title: '⭐ General Kadrosu (OF-6 – OF-9)',
    short: 'Generaller',
    bestBadge: 'En İyi General',
    noun: 'general',
    roleIds: [
      '1579262363842912419', // OF-9 Orgeneral
      '1579262363863875624', // OF-8 Korgeneral
      '1579262363725594735', // OF-7 Tümgeneral
      '1579262363268284570', // OF-6 Tuğgeneral
    ],
  },
  yonetim: {
    key: 'yonetim',
    title: '🏛️ Yönetim & Üst General Kadrosu (Genelkurmay – YK)',
    short: 'Yönetim',
    bestBadge: 'En İyi Yönetici',
    noun: 'yönetici',
    roleIds: [
      '1579262454704246806', // Yönetim Kurulu
      '1579262455060889640', // Stajyer Yönetim Kurulu
      '1579262432663179286', // Kıdemli Ordu Generali
      '1579262365969424484', // Yüksek Askerî Şûra
      '1579262365931675678', // Genelkurmay Başkanı
      '1579262365495591002', // Genelkurmay Başkan Yardımcısı
      '1579262364908396584', // Genelkurmay
    ],
  },
  ust_yonetim: {
    key: 'ust_yonetim',
    title: '👑 Üst Yönetim Kadrosu (YKB-Y – Mareşal)',
    short: 'Üst Yönetim',
    bestBadge: 'En İyi Üst Yönetici',
    noun: 'üst yönetici',
    roleIds: [
      '1579262463537447112', // Mareşal
      '1579262462551920691', // Holder
      '1579262457040605205', // Ordu Yönetimi Başkanlığı
      '1579262456134500412', // Yönetim Kurulu Başkanı
      '1579262456285634660', // Ordu Yönetimi
      '1579262455853482096', // Yönetim Kurulu Başkan Y.
    ],
  },
};

const GENELKURMAY_PLUS_SET = new Set([
  ...TIERS.yonetim.roleIds,
  ...TIERS.ust_yonetim.roleIds,
]);

const YKB_PLUS_SET = new Set([
  '1579262456134500412',
  '1579262457040605205',
  '1579262462551920691',
  '1579262463537447112',
]);

// Kısa süreli önbellekler (sayfa geçişleri anlık olsun, rate-limit yemesin)
const ROBLOX_GROUPS_CACHE = new Map(); // robloxId -> { exp, summary, tmtCount, totalCount, hasRival }
const LIVE_SCAN_CACHE = { exp: 0, byUser: new Map() }; // discordId -> { msgs, swears, samples: [] }
const AI_EVAL_CACHE = new Map(); // `${discordId}:${tier}` -> { exp, score, note }

function buildSlashCommand() {
  return new SlashCommandBuilder()
    .setName('genelsorgu')
    .setDescription('TMT Subay, General, Yönetim ve Üst Yönetim SentaraAI detaylı analiz raporu')
    .addStringOption((o) => o
      .setName('kademe')
      .setDescription('Boş bırakılırsa bulunduğun takip kanalına göre otomatik seçilir')
      .setRequired(false)
      .addChoices(
        { name: 'Subaylar (OF-1/A – OF-5)', value: 'subay' },
        { name: 'Generaller (OF-6 – OF-9)', value: 'general' },
        { name: 'Yönetim / Üst Generaller (Genelkurmay – YK)', value: 'yonetim' },
        { name: 'Üst Yönetim (YKB-Y – Mareşal)', value: 'ust_yonetim' },
        { name: 'Tümü — Mareşal Toplu Analiz (Eko & The Altay)', value: 'tumu' },
      ))
    .addUserOption((o) => o
      .setName('kullanici')
      .setDescription('Opsiyonel: Tek bir personeli detaylı sorgula')
      .setRequired(false));
}

function hasAccess(member, userId, scope) {
  if (userId === EKO_ID || userId === ALTAY_ID) return true;
  if (scope === 'tumu') return false;
  const roles = member?.roles?.cache;
  if (!roles) return false;
  if (scope === 'ust_yonetim') {
    if (userId === SYNX_ID) return true;
    return roles.some((r) => YKB_PLUS_SET.has(r.id));
  }
  if (member.permissions?.has(PermissionFlagsBits.Administrator)) return true;
  return roles.some((r) => GENELKURMAY_PLUS_SET.has(r.id));
}

function getDiscordActivityMap() {
  const out = new Map();
  try {
    const col = require('../../models/Store').collections.tmtDiscordActivity;
    const all = col && typeof col.find === 'function' ? col.find({}) : [];
    const nowDay = Math.floor(Date.now() / 86400000);
    const minDay = nowDay - 7;
    for (const r of (Array.isArray(all) ? all : [])) {
      let msg7g = 0;
      let activeDays = 0;
      for (const [k, v] of Object.entries(r.days || {})) {
        if (Number(k) >= minDay && Number(v) > 0) {
          msg7g += Number(v) || 0;
          activeDays += 1;
        }
      }
      out.set(String(r.discordId), {
        msg7g,
        activeDays,
        totalMsgs: Math.max(msg7g, Number(r.totalMsgs) || 0),
        activeMins: Number(r.activeMins) || 0,
        swears: Number(r.swears) || 0,
        swearSamples: Array.isArray(r.swearSamples) ? r.swearSamples : [],
        samples: Array.isArray(r.samples) ? r.samples : [],
        lastDc: Number(r.last) || 0,
      });
    }
  } catch (_) {}
  return out;
}

function getKariyerMaps() {
  const byDiscord = new Map();
  const byRoblox = new Map();
  try {
    const col = require('../../models/Store').collections.tmtKariyer;
    const all = col && typeof col.find === 'function' ? col.find({}) : [];
    for (const r of (Array.isArray(all) ? all : [])) {
      const entry = {
        xp: Math.max(0, Math.floor(Number(r.xp) || 0)),
        kariyer: Math.max(0, Math.floor(Number(r.kariyerPuani) || 0)),
        denetim: Number(r.toplamDenetim) || 0,
        egitim: Number(r.toplamEgitim) || 0,
        patrol: Number(r.toplamPatrol) || 0,
        etkinlik: Number(r.toplamEtkinlik) || 0,
        lastGame: Number(r.sonGuncelleme) || 0,
      };
      if (r.discordId) byDiscord.set(String(r.discordId), entry);
      if (r.robloxId) byRoblox.set(String(r.robloxId), entry);
    }
  } catch (_) {}
  return { byDiscord, byRoblox };
}

async function getDiscordToRobloxMap(discordIds) {
  const map = new Map();
  if (!discordIds.length) return map;
  try {
    const User = require('../../models/User');
    const docs = await User.find({ discordId: { $in: discordIds } }).catch(() => []);
    for (const d of (Array.isArray(docs) ? docs : [])) {
      if (d?.discordId && d?.robloxId) map.set(String(d.discordId), String(d.robloxId));
    }
  } catch (_) {}
  return map;
}

function calcLevel(xp) {
  const s = Math.max(0, Number(xp) || 0);
  let lvl = 1;
  while (((lvl) * 100 + (lvl) * (lvl - 1) * 25) <= s && lvl < 200) lvl++;
  return lvl;
}

function formatDurationMins(totalMins) {
  const mins = Math.max(0, Math.round(Number(totalMins) || 0));
  if (mins <= 0) return '0 dk';
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  if (h === 0) return `${m} dk`;
  if (m === 0) return `${h} saat`;
  return `${h} saat ${m} dk`;
}

function formatAgo(ms) {
  if (!ms) return 'yok';
  const diffH = Math.floor((Date.now() - ms) / 3600000);
  if (diffH < 1) return '<1s önce';
  if (diffH < 24) return `${diffH}s önce`;
  const days = Math.floor(diffH / 24);
  return `${days}g önce`;
}

/**
 * Ana TMT aktif kanallarından son mesaj örneklerini & küfür sayısını hızlıca tarar (5 dk önbellekli).
 * Böylece tmtDiscordActivity.samples henüz dolmadan ilk günde bile SentaraAI gerçek mesajları görür.
 */
async function scanRecentGuildMessages(guild) {
  const now = Date.now();
  if (LIVE_SCAN_CACHE.exp > now && LIVE_SCAN_CACHE.byUser.size > 0) {
    return LIVE_SCAN_CACHE.byUser;
  }

  const byUser = new Map();
  try {
    const channels = Array.from(guild.channels.cache.values())
      .filter((c) => c && c.isTextBased?.() && !c.isThread?.() && c.viewable)
      .filter((c) => /sohbet|genel|duyuru|denetim|öneri|subay|general|rapor|akademi|görev/i.test(c.name))
      .slice(0, 8);

    await Promise.all(channels.map(async (ch) => {
      try {
        const fetched = await ch.messages.fetch({ limit: 60 }).catch(() => null);
        if (!fetched) return;
        for (const msg of fetched.values()) {
          if (msg.author?.bot) continue;
          const uid = String(msg.author.id);
          const rec = byUser.get(uid) || { msgs: 0, swears: 0, samples: [] };
          rec.msgs += 1;
          const raw = String(msg.content || '').replace(/\s+/g, ' ').trim();
          if (raw) {
            if (SWEAR_RE.test(raw)) rec.swears += 1;
            const clean = raw.replace(/<@!?\d+>|<@&\d+>|<#\d+>|https?:\/\/\S+/g, '').trim();
            if (clean.length >= 6 && !/^[!/?.]/.test(clean) && rec.samples.length < 10) {
              rec.samples.push(clean.slice(0, 120));
            }
          }
          byUser.set(uid, rec);
        }
      } catch (_) {}
    }));
  } catch (_) {}

  LIVE_SCAN_CACHE.byUser = byUser;
  LIVE_SCAN_CACHE.exp = now + 5 * 60 * 1000;
  return byUser;
}

/**
 * Kullanıcının Roblox gruplarını çeker (10 dk önbellekli).
 */
async function fetchRobloxGroupsSummary(robloxId) {
  if (!robloxId) return { text: 'Roblox hesabı bağlı değil', hasRival: false };
  const key = String(robloxId);
  const now = Date.now();
  const cached = ROBLOX_GROUPS_CACHE.get(key);
  if (cached && cached.exp > now) return cached.val;

  try {
    const res = await fetch(`https://groups.roblox.com/v2/users/${encodeURIComponent(key)}/groups/roles`, {
      signal: AbortSignal.timeout(4500),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const json = await res.json();
    const list = Array.isArray(json?.data) ? json.data : [];
    const tmtGroups = list.filter((g) => /tmt|turkish military|türk.*asker|özel kuvvet|hava kuvvet|kara kuvvet|jandarma|askeri inzibat|hudut|foreign affairs/i.test(g.group?.name || '') && (g.group?.id === 11517908 || /tmt/i.test(g.group?.name || '')));
    const rivalGroups = list.filter((g) => !/tmt/i.test(g.group?.name || '') && (g.group?.memberCount || 0) >= 25 && /türk|tsk|tpt|tma|tms|tnc|tta|btk|itm|asker|ordu|silahlı|jandarma|mil.?sim|kamp/i.test(g.group?.name || ''));
    const tmtNames = tmtGroups.slice(0, 4).map((g) => `${String(g.group.name).replace(/^\|\s*TMT\s*\|\s*/i, '').slice(0, 22)} (${g.role?.name || '?'})`);
    const extraCount = Math.max(0, list.length - tmtGroups.length);
    let text = tmtNames.length ? tmtNames.join(', ') : `${list.length} grup`;
    if (tmtNames.length && extraCount > 0) text += ` (+${extraCount} diğer)`;
    if (rivalGroups.length) {
      text += ` ⚠️ Harici: ${rivalGroups.slice(0, 2).map((g) => g.group.name.slice(0, 20)).join(', ')}`;
    }
    const val = { text: text || 'Grup yok', hasRival: rivalGroups.length > 0 };
    if (ROBLOX_GROUPS_CACHE.size > 400) ROBLOX_GROUPS_CACHE.clear();
    ROBLOX_GROUPS_CACHE.set(key, { exp: now + 10 * 60 * 1000, val });
    return val;
  } catch (_) {
    return { text: 'Roblox grubu sorgulanamadı', hasRival: false };
  }
}

/**
 * Kullanıcının bulunduğu TMT Discord sunucularını listeler (cache-first, hızlı).
 */
function getUserTmtDiscordServers(client, discordId) {
  const uid = String(discordId);
  const found = [];
  if (!client?.guilds?.cache) return found;
  for (const s of TMT_ALL_SERVERS) {
    if (s.guildId === '1514569307886063666') continue; // Eski TMT hariç
    const g = client.guilds.cache.get(s.guildId);
    if (!g) continue;
    if (g.members?.cache?.has(uid)) {
      found.push(s.name.replace(/^TMT\s+/i, ''));
    }
  }
  return found;
}

/**
 * Sayfadaki personeller (en fazla 5 kişi) için tek seferde SentaraAI değerlendirmesi üretir.
 * Yazım/gramer uyumu, üslup/saygı, küfür durumu ve oyun+DC aktifliğini puanlar (10/X.X).
 */
async function evaluateWithSentaraAI(rows, tierNoun) {
  const now = Date.now();
  const out = new Map();
  const toEval = [];

  for (const r of rows) {
    const ck = `${r.id}:${tierNoun}`;
    const cached = AI_EVAL_CACHE.get(ck);
    if (cached && cached.exp > now) {
      out.set(r.id, cached.val);
    } else {
      toEval.push(r);
    }
  }

  // Deterministik yedek değerlendirme (AI yavaş/hatalı olursa bile 100% temiz görünür)
  const buildFallback = (r) => {
    let sc = 2.0;
    if (r.msg7g >= 40) sc += 2.8;
    else if (r.msg7g >= 15) sc += 2.0;
    else if (r.msg7g >= 5) sc += 1.0;

    if (r.gameMins >= 120) sc += 2.7;
    else if (r.gameMins >= 30) sc += 1.8;
    else if (r.xp > 0) sc += 0.9;

    if (r.swears === 0) sc += 1.2;
    else sc -= Math.min(3.5, r.swears * 1.2);

    if (r.hasRival) sc -= 1.0;
    sc = Math.max(1.0, Math.min(9.8, Math.round(sc * 10) / 10));

    let note;
    if (r.swears >= 2) {
      note = `kişi üslubuna ve küfür kullanımına dikkat etmeli (${r.swears} ihlal), ${r.msg7g >= 10 ? 'aktif fakat disiplini zayıf' : 'inaktif ve saygısız'} bir ${tierNoun}.`;
    } else if (sc >= 7.0) {
      note = `kişi oldukça etkin, saygılı, temiz üsluplu ve aktif bir ${tierNoun}.`;
    } else if (sc >= 4.5) {
      note = `kişi saygın ve düzenli üsluplu ancak ${r.gameMins < 30 ? 'oyun içi aktifliği düşük' : 'aktifliği orta seviyede'} bir ${tierNoun}.`;
    } else {
      note = `kişi oldukça inaktif, son dönemde belirgin bir katılımı görünmeyen bir ${tierNoun}.`;
    }
    return { score: sc, note };
  };

  if (!toEval.length) return out;

  try {
    const { chatWithAI } = require('./aiService');
    const payload = toEval.map((r) => ({
      id: r.id,
      ad: r.name,
      rutbe: r.rank,
      kademe: tierNoun,
      oyunSuresi: r.gameDurationText,
      dcSuresi: r.dcDurationText,
      dcMesaj7g: r.msg7g,
      dcMesajToplam: r.totalMsgs,
      kufurSayisi: r.swears,
      hariciKampRiski: r.hasRival,
      ornekMesajlar: r.samples.slice(-8),
    }));

    const sysPrompt =
      `Sen TMT (Turkish Military Team) ordusunun resmi yapay zeka kurmay değerlendiricisi SentaraAI'sin.\n` +
      `Sana verilen her personel için JSON formatında 10 üzerinden puan (örn: 7.5, 5, 2.5) ve KISA (tek cümle, max 110 karakter) Türkçe değerlendirme yaz.\n` +
      `Değerlendirmede mutlaka şunları dikkate al:\n` +
      `1) Örnek Discord mesajlarındaki yazım şekli, Türkçe gramer uyumu, konuşma üslubu ve saygı düzeyi\n` +
      `2) Küfür sayısı (küfür varsa puanı ciddi düşür ve belirt)\n` +
      `3) Oyun içi + Discord aktiflik dengesi (örnek mesaj yoksa bunu aktiflik verisiyle dengeli yaz)\n` +
      `4) Üslup birebir şu tarzda olsun: "kişi oldukça etkin, gramerine dikkat eden, saygılı ve aktif bir subay." veya "kişi saygın ancak aktif pek olmuyor." veya "kişi oldukça saygısız, inaktif."\n` +
      `SADECE geçerli bir JSON objesi döndür, başka hiçbir metin veya markdown ekleme:\n` +
      `{"<id>":{"score":7.5,"note":"kişi ..."}}`;

    const raw = await Promise.race([
      chatWithAI(
        [{ role: 'user', content: JSON.stringify(payload) }],
        sysPrompt,
        'ticket',
        { max_tokens: 700, temperature: 0.35 }
      ),
      new Promise((_, rej) => setTimeout(() => rej(new Error('AI timeout')), 12000)),
    ]);

    const jsonMatch = String(raw || '').match(/\{[\s\S]*\}/);
    const parsed = jsonMatch ? JSON.parse(jsonMatch[0]) : null;
    if (parsed && typeof parsed === 'object') {
      for (const r of toEval) {
        const item = parsed[r.id];
        if (item && typeof item.note === 'string' && item.note.trim()) {
          const scNum = Number(item.score);
          const sc = Number.isFinite(scNum) ? Math.max(0.5, Math.min(10, Math.round(scNum * 10) / 10)) : buildFallback(r).score;
          const cleanNote = item.note.trim().replace(/^["'(]+|["')]+$/g, '').slice(0, 145);
          const val = { score: sc, note: cleanNote };
          out.set(r.id, val);
          AI_EVAL_CACHE.set(`${r.id}:${tierNoun}`, { exp: now + 15 * 60 * 1000, val });
        }
      }
    }
  } catch (err) {
    console.warn('[GenelSorgu] SentaraAI fallback kullanıldı:', err?.message || err);
  }

  for (const r of toEval) {
    if (!out.has(r.id)) {
      const fb = buildFallback(r);
      out.set(r.id, fb);
      AI_EVAL_CACHE.set(`${r.id}:${tierNoun}`, { exp: now + 5 * 60 * 1000, val: fb });
    }
  }
  return out;
}

function rankTierMembers(tierKey, members, excludeHigherSet, dcMap, liveScanMap, kariyerMaps, d2r, client, singleUserId = null) {
  const tier = TIERS[tierKey];
  const roleOrder = tier ? new Map(tier.roleIds.map((id, idx) => [id, idx])) : null;
  const rows = [];
  const now = Date.now();

  for (const m of members.values()) {
    if (m.user?.bot) continue;
    const uid = String(m.user.id);
    if (singleUserId && uid !== singleUserId) continue;

    let bestRankName = null;
    if (!singleUserId) {
      if (excludeHigherSet && m.roles.cache.some((r) => excludeHigherSet.has(r.id))) continue;
      let bestIdx = 999;
      for (const r of m.roles.cache.values()) {
        const idx = roleOrder.get(r.id);
        if (idx !== undefined && idx < bestIdx) {
          bestIdx = idx;
          bestRankName = r.name.replace(/^OF-\d+(?:\/[A-C])?\s+/, '').trim();
        }
      }
      if (bestRankName === null) continue;
    } else {
      // Tek kullanıcı sorgusunda en yüksek TMT rütbesini bul
      const allOrdered = [...TIERS.ust_yonetim.roleIds, ...TIERS.yonetim.roleIds, ...TIERS.general.roleIds, ...TIERS.subay.roleIds];
      const topRole = allOrdered.map((id) => m.roles.cache.get(id)).find(Boolean);
      bestRankName = topRole ? topRole.name.replace(/^OF-\d+(?:\/[A-C])?\s+/, '').trim() : 'Personel';
    }

    const dc = dcMap.get(uid) || { msg7g: 0, activeDays: 0, totalMsgs: 0, activeMins: 0, swears: 0, samples: [], lastDc: 0 };
    const live = liveScanMap.get(uid) || { msgs: 0, swears: 0, samples: [] };
    const rbId = d2r.get(uid) || null;
    const kar = kariyerMaps.byDiscord.get(uid) || (rbId ? kariyerMaps.byRoblox.get(rbId) : null) || {
      xp: 0, kariyer: 0, denetim: 0, egitim: 0, patrol: 0, etkinlik: 0, lastGame: 0,
    };

    const msg7g = Math.max(dc.msg7g, live.msgs);
    const totalMsgs = Math.max(dc.totalMsgs, msg7g);
    const swears = dc.swears + (dc.samples.length === 0 ? live.swears : 0);
    const samples = [...new Set([...dc.samples, ...live.samples])].slice(-12);

    // Oyun içi aktiflik süresi: XP & görevlere dayalı tahmini oyun süresi (oyunda ~10 XP/dk baz)
    const estGameMins = kar.xp > 0 ? Math.max(5, Math.round(kar.xp / 18)) : 0;
    const estDcMins = dc.activeMins > 0 ? dc.activeMins : (msg7g > 0 ? Math.max(5, msg7g * 3) : 0);

    const recentDcBonus = dc.lastDc && (now - dc.lastDc) < 3 * 86400000 ? 15 : 0;
    const recentGameBonus = kar.lastGame && (now - kar.lastGame) < 4 * 86400000 ? 25 : 0;
    const activityOps = kar.denetim + kar.egitim + kar.patrol + kar.etkinlik;
    const score = (msg7g * 2) + Math.floor(kar.kariyer / 12) + Math.floor(kar.xp / 80) + (activityOps * 6) + recentDcBonus + recentGameBonus - (swears * 25);

    const tmtServers = getUserTmtDiscordServers(client, uid);

    rows.push({
      id: uid,
      name: (m.displayName || m.user.username).slice(0, 24),
      username: m.user.username,
      rank: bestRankName,
      robloxId: rbId,
      msg7g,
      totalMsgs,
      activeDays: dc.activeDays,
      lastDc: dc.lastDc,
      dcMins: estDcMins,
      dcDurationText: estDcMins > 0
        ? `~${formatDurationMins(estDcMins)} (7g: ${dc.activeDays || (msg7g > 0 ? 1 : 0)} gün · Son: ${formatAgo(dc.lastDc)})`
        : `Kayıt yok (Son: ${formatAgo(dc.lastDc)})`,
      xp: kar.xp,
      lvl: calcLevel(kar.xp),
      gameMins: estGameMins,
      gameDurationText: estGameMins > 0
        ? `~${formatDurationMins(estGameMins)} (Sv.${calcLevel(kar.xp)} · ${kar.xp} XP · Son: ${formatAgo(kar.lastGame)})`
        : '0 dk (Kayıt yok)',
      ops: activityOps,
      swears,
      samples,
      tmtServers,
      score,
      robloxGroupsText: 'Yükleniyor...',
      hasRival: false,
    });
  }

  rows.sort((a, b) => b.score - a.score || b.msg7g - a.msg7g || b.xp - a.xp);
  return rows;
}

async function buildReportPayload({ guild, client, activeTier, isMarshalMode, page = 0, singleUserId = null }) {
  const members = await guild.members.fetch();
  const [dcMap, liveScanMap] = await Promise.all([
    Promise.resolve(getDiscordActivityMap()),
    scanRecentGuildMessages(guild),
  ]);
  const kariyerMaps = getKariyerMaps();

  const allTierRoleIds = new Set([
    ...TIERS.subay.roleIds,
    ...TIERS.general.roleIds,
    ...TIERS.yonetim.roleIds,
    ...TIERS.ust_yonetim.roleIds,
  ]);
  const relevantIds = singleUserId ? [singleUserId] : [];
  if (!singleUserId) {
    for (const m of members.values()) {
      if (!m.user?.bot && m.roles.cache.some((r) => allTierRoleIds.has(r.id))) {
        relevantIds.push(String(m.user.id));
      }
    }
  }
  const d2r = await getDiscordToRobloxMap(relevantIds);

  const higherForGeneral = new Set([...TIERS.yonetim.roleIds, ...TIERS.ust_yonetim.roleIds]);
  const higherForSubay = new Set([...TIERS.general.roleIds, ...higherForGeneral]);
  const higherForYonetim = new Set(TIERS.ust_yonetim.roleIds);

  const getExcl = (k) => (k === 'subay' ? higherForSubay : k === 'general' ? higherForGeneral : k === 'yonetim' ? higherForYonetim : null);

  const tierKey = singleUserId ? 'subay' : activeTier;
  const tierInfo = TIERS[tierKey] || TIERS.subay;
  const rows = rankTierMembers(tierKey, members, singleUserId ? null : getExcl(tierKey), dcMap, liveScanMap, kariyerMaps, d2r, client, singleUserId);

  const totalPages = Math.max(1, Math.ceil(rows.length / PER_PAGE));
  const safePage = Math.max(0, Math.min(totalPages - 1, page));
  const start = safePage * PER_PAGE;
  const pageRows = rows.slice(start, start + PER_PAGE);

  // Sayfadaki 5 kişi için Roblox gruplarını paralel çek
  await Promise.all(pageRows.map(async (r) => {
    const gInfo = await fetchRobloxGroupsSummary(r.robloxId);
    r.robloxGroupsText = gInfo.text;
    r.hasRival = gInfo.hasRival;
  }));

  // Sayfadaki 5 kişi için SentaraAI analizini çalıştır
  const aiMap = await evaluateWithSentaraAI(pageRows, singleUserId ? 'personel' : tierInfo.noun);

  const nowUnix = Math.floor(Date.now() / 1000);
  const blocks = [];

  if (singleUserId) {
    blocks.push(C.text(
      `## 📊 TMT Genel Sorgu — Personel Analizi\n` +
      `-# Analiz Zamanı: <t:${nowUnix}:f> · SentaraAI Mesaj, Üslup & Aktiflik Değerlendirmesi`,
    ));
  } else if (isMarshalMode) {
    const sCnt = rankTierMembers('subay', members, higherForSubay, dcMap, liveScanMap, kariyerMaps, d2r, client).length;
    const gCnt = rankTierMembers('general', members, higherForGeneral, dcMap, liveScanMap, kariyerMaps, d2r, client).length;
    const yCnt = rankTierMembers('yonetim', members, higherForYonetim, dcMap, liveScanMap, kariyerMaps, d2r, client).length;
    const uCnt = rankTierMembers('ust_yonetim', members, null, dcMap, liveScanMap, kariyerMaps, d2r, client).length;
    blocks.push(C.text(
      `## 📊 TMT Mareşal Genel Sorgu — ${tierInfo.title}\n` +
      `-# Analiz: <t:${nowUnix}:f> · Kadro: Subay **${sCnt}** · General **${gCnt}** · Yönetim **${yCnt}** · Üst Yönetim **${uCnt}** · Sayfa **${safePage + 1}/${totalPages}**`,
    ));
  } else {
    blocks.push(C.text(
      `## 📊 TMT Genel Sorgu — ${tierInfo.title}\n` +
      `-# Analiz Zamanı: <t:${nowUnix}:f> · Toplam **${rows.length}** personel · Sayfa **${safePage + 1}/${totalPages}**`,
    ));
  }

  blocks.push(C.separator(true));

  if (!pageRows.length) {
    blocks.push(C.text('-# Bu kademede kayıtlı personel bulunamadı.'));
  } else {
    for (let i = 0; i < pageRows.length; i++) {
      const r = pageRows[i];
      const rankPos = start + i + 1;
      const ai = aiMap.get(r.id) || { score: 5, note: `kişi orta düzeyde aktif bir ${tierInfo.noun}.` };
      const bestTag = (!singleUserId && rankPos === 1) ? ` **[${tierInfo.bestBadge}]**` : '';
      const swearText = r.swears > 0 ? `⚠️ **${r.swears} adet** tespit edildi` : '0 (Temiz)';
      const srvText = r.tmtServers.length
        ? r.tmtServers.slice(0, 6).join(', ') + (r.tmtServers.length > 6 ? ` (+${r.tmtServers.length - 6})` : '')
        : 'Ana TMT';

      const card =
        `**${rankPos}. <@${r.id}>** (\`${r.username}\` · ${r.rank})${bestTag}\n` +
        `• **Oyun içi aktiflik süresi:** ${r.gameDurationText}\n` +
        `• **Discord'da aktiflik süresi:** ${r.dcDurationText}\n` +
        `• **Toplam Discord sunucularında (branşlar dahil) mesaj sayısı:** **${r.totalMsgs}** mesaj (son 7g: ${r.msg7g})\n` +
        `• **Var olduğu Roblox grupları:** ${r.robloxGroupsText}\n` +
        `• **Ettiği küfürler:** ${swearText}\n` +
        `• **Var olduğu Discord sunucuları:** ${srvText}\n` +
        `• **SentaraAI:** \`(10/${ai.score} ${ai.note})\``;

      blocks.push(C.text(card));
      if (i < pageRows.length - 1) blocks.push(C.separator(false));
    }
  }

  // Buton satırları
  const mFlag = isMarshalMode ? '1' : '0';
  // Son ek (geri/ileri) custom_id'leri kademe butonlarından ayırır; aynı sayfayı gösterseler de ID tekrar edemez
  if (!singleUserId && totalPages > 1) {
    blocks.push(C.separator(true));
    blocks.push(C.actionRow([
      { custom_id: `tmt_gs_p:${tierKey}:${mFlag}:${Math.max(0, safePage - 1)}:geri`, label: '◀️ Önceki', style: ButtonStyle.Secondary, disabled: safePage <= 0 },
      { custom_id: `tmt_gs_noop:${safePage}`, label: `Sayfa ${safePage + 1} / ${totalPages}`, style: ButtonStyle.Secondary, disabled: true },
      { custom_id: `tmt_gs_p:${tierKey}:${mFlag}:${Math.min(totalPages - 1, safePage + 1)}:ileri`, label: 'Sonraki ▶️', style: ButtonStyle.Secondary, disabled: safePage >= totalPages - 1 },
    ]));
  }

  if (isMarshalMode && !singleUserId) {
    blocks.push(C.actionRow([
      { custom_id: 'tmt_gs_p:subay:1:0', label: '🎖️ Subaylar', style: tierKey === 'subay' ? ButtonStyle.Primary : ButtonStyle.Secondary },
      { custom_id: 'tmt_gs_p:general:1:0', label: '⭐ Generaller', style: tierKey === 'general' ? ButtonStyle.Primary : ButtonStyle.Secondary },
      { custom_id: 'tmt_gs_p:yonetim:1:0', label: '🏛️ Yönetim', style: tierKey === 'yonetim' ? ButtonStyle.Primary : ButtonStyle.Secondary },
      { custom_id: 'tmt_gs_p:ust_yonetim:1:0', label: '👑 Üst Yönetim', style: tierKey === 'ust_yonetim' ? ButtonStyle.Primary : ButtonStyle.Secondary },
    ]));
  }

  return {
    flags: C.FLAGS,
    components: [C.container(blocks)],
    allowedMentions: { parse: [] },
  };
}

async function handleSlash(interaction) {
  if (!interaction.guild || interaction.guild.id !== TMT_MAIN_GUILD_ID) {
    return interaction.reply({ content: '❌ `/genelsorgu` yalnızca **Ana TMT Sunucusu**nda kullanılabilir.', flags: 64 });
  }

  const targetUser = interaction.options.getUser('kullanici') || null;
  const chScope = CHANNEL_SCOPE[interaction.channelId] || CHANNEL_NAME_SCOPE[String(interaction.channel?.name || '').toLowerCase()] || null;
  const optScope = interaction.options.getString('kademe') || null;
  const scope = optScope || chScope || (targetUser ? 'subay' : null);

  if (!scope) {
    return interaction.reply({
      content: '❌ Bu komutu takip kanallarından birinde (`#subay-takip`, `#general-takip`, `#yönetim-takip`, `#üst-yönetim-takip`, `#mareşal-takip`) kullan veya `kademe` / `kullanici` seç.',
      flags: 64,
    });
  }

  if (!hasAccess(interaction.member, interaction.user.id, scope)) {
    const reqText = scope === 'tumu'
      ? '**Yalnızca Eko ve The Altay**'
      : scope === 'ust_yonetim'
        ? '**YKB+**'
        : '**Genelkurmay+**';
    return interaction.reply({ content: `❌ Bu kademeyi sorgulamak için ${reqText} yetkisi gerekir.`, flags: 64 });
  }

  await interaction.deferReply();

  try {
    const isMarshalMode = scope === 'tumu';
    const activeTier = isMarshalMode ? 'subay' : scope;
    const payload = await buildReportPayload({
      guild: interaction.guild,
      client: interaction.client,
      activeTier,
      isMarshalMode,
      page: 0,
      singleUserId: targetUser ? String(targetUser.id) : null,
    });
    return interaction.editReply(payload);
  } catch (err) {
    console.error('[GenelSorgu] hata:', err);
    return interaction.editReply({ content: `❌ Analiz oluşturulurken hata oluştu: \`${err?.message || err}\`` }).catch(() => {});
  }
}

async function handleButton(interaction) {
  if (!interaction.guild || interaction.guild.id !== TMT_MAIN_GUILD_ID) return;
  const parts = String(interaction.customId || '').split(':');
  if (parts[0] !== 'tmt_gs_p') {
    return interaction.deferUpdate().catch(() => {});
  }

  const tierKey = parts[1];
  const isMarshalMode = parts[2] === '1';
  const page = Number(parts[3]) || 0;
  const accessScope = isMarshalMode ? 'tumu' : tierKey;

  if (!hasAccess(interaction.member, interaction.user.id, accessScope)) {
    return interaction.reply({ content: '❌ Bu sorgu sayfasını görüntüleme yetkin yok.', flags: 64 });
  }

  await interaction.deferUpdate();
  try {
    const payload = await buildReportPayload({
      guild: interaction.guild,
      client: interaction.client,
      activeTier: tierKey,
      isMarshalMode,
      page,
    });
    return interaction.editReply(payload);
  } catch (err) {
    console.error('[GenelSorgu] sayfa geçiş hatası:', err);
  }
}

module.exports = {
  buildSlashCommand,
  buildReportPayload,
  handleSlash,
  handleButton,
  CHANNEL_SCOPE,
};
