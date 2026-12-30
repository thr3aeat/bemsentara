'use strict';

/**
 * TMT sitesi — tmt.my.to (TMT_SITE_HOSTS) alan adında kök dizinde, ana sitede ise /tmtsite altında çalışır.
 *
 * Sayfalar tek bir HTML (server/public/tmt/index.html) + istemci tarafı uygulama ile sunulur.
 * API: <taban>/api/...  — içerik (admin panelinden düzenlenir), wiki, yorumlar, profiller, canlı destek.
 * Veriler MongoDB'de (tmt_site_*, tmt_wiki_*); Discord bilgileri bot token'ıyla REST üzerinden.
 *
 * Giriş: Discord OAuth ana alan adında (BASE_URL) yapılır; ardından tek kullanımlık imzalı bir
 * jetonla tmt.my.to oturumu açılır (/tmt-sso/devam → /giris/tamam).
 */

const express = require('express');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const mongoose = require('mongoose');
const config = require('../../config');
const { isEnvAdmin } = require('../../utils/adminCheck');
const guard = require('../services/tmtSiteGuard');
const discord = require('../services/tmtSiteDiscord');
const wikiSanitizer = require('../services/tmtWikiSanitizer');
const formValidator = require('../services/tmtFormValidator');

const router = express.Router();
const site = express.Router();

const HOSTS = String(process.env.TMT_SITE_HOSTS || 'tmt.my.to').split(',').map((h) => h.trim().toLowerCase()).filter(Boolean);
const PRIMARY_HOST = HOSTS[0];
const PATH_PREFIX = '/tmtsite';
const BASE_URL = String(config.BASE_URL || '').replace(/\/+$/, '');
const SSO_SECRET = String(config.SESSION_SECRET || process.env.SESSION_SECRET || 'tmt-site');
const ASSET_VERSION = Date.now().toString(36);
const INDEX_FILE = path.join(__dirname, '..', 'public', 'tmt', 'index.html');

function isTmtHost(req) {
  const host = String(req.hostname || '').toLowerCase();
  return HOSTS.includes(host);
}

// ─────────────────────────────────────────────────────────────────────────────
// Yardımcılar
// ─────────────────────────────────────────────────────────────────────────────

function db() {
  const c = mongoose.connection;
  if (!c || c.readyState !== 1 || !c.db) {
    const err = new Error('Veritabanı şu an kullanılamıyor, biraz sonra tekrar dene.');
    err.status = 503;
    throw err;
  }
  return c.db;
}
const col = (name) => db().collection(name);

let indexesReady = false;
async function ensureIndexes() {
  if (indexesReady) return;
  indexesReady = true;
  try {
    await Promise.all([
      col('tmt_wiki_posts').createIndex({ status: 1, updatedAt: -1 }),
      col('tmt_wiki_posts').createIndex({ authorId: 1, updatedAt: -1 }),
      col('tmt_wiki_comments').createIndex({ postId: 1, createdAt: -1 }),
      col('tmt_rank_wikis').createIndex({ order: 1, createdAt: 1 }),
      col('tmt_rank_wiki_posts').createIndex({ wikiId: 1, status: 1, pinned: -1, updatedAt: -1 }),
      col('tmt_forms').createIndex({ status: 1, pinned: -1, updatedAt: -1 }),
      col('tmt_forms').createIndex({ status: 1, updatedAt: -1 }),
      col('tmt_forms').createIndex({ authorId: 1, updatedAt: -1 }),
      col('tmt_form_responses').createIndex({ formId: 1, createdAt: -1 }),
      col('tmt_form_responses').createIndex({ formId: 1, userId: 1, createdAt: -1 }),
      col('tmt_form_responses').createIndex({ formId: 1, ipHash: 1 }),
      col('tmt_site_reports').createIndex({ resolved: 1, createdAt: -1 }),
      col('tmt_sso_nonces').createIndex({ at: 1 }, { expireAfterSeconds: 600 }),
      col('tmt_support_msgs').createIndex({ ticketId: 1 }),
    ]);
  } catch (err) {
    indexesReady = false;
    console.warn('[TMTSite] index oluşturulamadı:', err.message);
  }
}

const str = (v, max) => String(v ?? '').replace(/\u0000/g, '').trim().slice(0, max);
const digits = (v, max = 22) => String(v ?? '').replace(/\D/g, '').slice(0, max);
const oneOf = (v, list, def) => (list.includes(v) ? v : def);
const arr = (v, max, fn) => (Array.isArray(v) ? v.slice(0, max).map(fn) : []);

function safeUrl(v) {
  const s = str(v, 600);
  if (!s) return '';
  try {
    const u = new URL(s);
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.toString() : '';
  } catch (_) {
    return '';
  }
}
function imageUrl(v) {
  const s = str(v, 600);
  if (/^\/public\/[\w\-./]+$/.test(s) && !s.includes('..')) return s;
  if (/^(?:\/tmtsite)?\/api\/medya\/[a-f0-9]{16,32}$/.test(s)) return s;
  const u = safeUrl(s);
  return u.startsWith('https://') ? u : '';
}
function youtubeId(v) {
  const s = str(v, 300);
  const m = s.match(/(?:youtube\.com\/(?:watch\?(?:.*&)?v=|embed\/|shorts\/|live\/)|youtu\.be\/)([\w-]{11})/);
  return m ? m[1] : '';
}
const escapeRegex = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function httpError(status, message) {
  const err = new Error(message);
  err.status = status;
  return err;
}
const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

function publicUser(u) {
  if (!u) return null;
  return {
    id: String(u.discordId),
    name: u.discordGlobalName || u.discordUsername || u.username || 'Kullanıcı',
    avatar: u.discordAvatar || null,
  };
}

/** Oturumdaki kullanıcının site yetkileri (istek başına bir kez hesaplanır). */
async function access(req) {
  if (req._tmtAccess) return req._tmtAccess;
  const u = req.user;
  if (!u || !u.discordId) {
    req._tmtAccess = { loggedIn: false, admin: false, writer: false, banned: false };
    return req._tmtAccess;
  }
  const id = String(u.discordId);
  const [info, siteRole, ban] = await Promise.all([
    discord.getMemberInfo(id).catch(() => ({})),
    col('tmt_site_roles').findOne({ _id: id }).catch(() => null),
    col('tmt_site_bans').findOne({ _id: id }).catch(() => null),
  ]);
  const admin = isEnvAdmin(id) || siteRole?.role === 'admin' || !!info.isAdmin;
  const writer = admin || siteRole?.role === 'writer' || !!info.isWikiRole;
  req._tmtAccess = { loggedIn: true, admin, writer, banned: !!ban && !admin, banReason: ban?.reason || null, info };
  return req._tmtAccess;
}

const needLogin = wrap(async (req, res, next) => {
  const a = await access(req);
  if (!a.loggedIn) throw httpError(401, 'Bu işlem için giriş yapmalısın.');
  if (a.banned) throw httpError(403, `Hesabın TMT sitesinde kısıtlandı${a.banReason ? `: ${a.banReason}` : '.'}`);
  next();
});
const needWriter = wrap(async (req, res, next) => {
  const a = await access(req);
  if (!a.loggedIn) throw httpError(401, 'Bu işlem için giriş yapmalısın.');
  if (!a.writer || a.banned) throw httpError(403, 'Bu işlem için wiki yazarı olmalısın.');
  next();
});
const needAdmin = wrap(async (req, res, next) => {
  const a = await access(req);
  if (!a.admin) throw httpError(403, 'Bu alan yalnızca TMT yöneticilerine açık.');
  next();
});

async function touchProfile(user) {
  if (!user?.discordId) return;
  try {
    const p = publicUser(user);
    await col('tmt_profiles').updateOne(
      { _id: p.id },
      { $set: { name: p.name, avatar: p.avatar, lastSeenAt: new Date() }, $setOnInsert: { createdAt: new Date(), bio: '' } },
      { upsert: true },
    );
  } catch (_) { /* profil güncellemesi kritik değil */ }
}

// ─────────────────────────────────────────────────────────────────────────────
// Site içeriği (admin panelinden düzenlenir)
// ─────────────────────────────────────────────────────────────────────────────

const SOCIAL_TYPES = ['discord', 'youtube', 'instagram', 'tiktok', 'roblox', 'x', 'twitch', 'link'];
const PROJECT_STATUS = ['devam', 'yakinda', 'tamamlandi', 'iptal'];

const DEFAULT_CONTENT = {
  hero: {
    badge: "Roblox Türkiye'nin Askeri Topluluğu",
    title: 'Yeni evimiz, yeni TMT.',
    subtitle: 'Disiplinli, eğlenceli ve her geçen gün büyüyen Türk askeri rol yapma topluluğu. TMT Beta çok yakında!',
    image: '/public/tmt/hero.webp',
    trailerUrl: '',
  },
  announcement: { enabled: true, text: 'TMT Beta çok yakında! Duyurular için Discord sunucumuza katıl.', url: 'https://discord.gg/CYcCB9YsnQ' },
  about: {
    title: "TMT'nin Hikâyesi",
    year: '',
    body: "TMT, Roblox üzerinde askeri rol yapma tutkusuyla bir araya gelen oyuncuların topluluğudur.\n\nTFD olarak başlayan yolculuğumuza artık **TMT** adıyla devam ediyoruz. İsmimiz değişti; rütbelerimiz, emeğimiz ve birlikteliğimiz aynı kaldı. Yeni sunucumuzla daha güçlü, daha düzenli ve daha takviyeli bir yapıya kavuştuk.\n\nBranşlarımız, birimlerimiz ve departmanlarımızla her oyuncuya bir yer var. Wiki'mizde geçmişimizi ve güncel yapımızı okuyabilir, canlı destekten bize ulaşabilirsin.",
    highlights: [
      { title: 'Disiplin', text: 'Rütbe, eğitim ve görev sistemiyle gerçek bir askeri düzen.' },
      { title: 'Topluluk', text: 'Discord üzerinden oyuncularımızla birlikte büyüyoruz.' },
      { title: 'Gelişim', text: 'TMT Beta ile oyun deneyimini baştan ele alıyoruz.' },
    ],
  },
  socials: [{ type: 'discord', label: 'Discord', url: 'https://discord.gg/CYcCB9YsnQ' }],
  games: [],
  projects: [
    { title: 'TMT Beta', status: 'yakinda', description: 'TMT Beta, topluluğumuz için geliştirdiğimiz yeni oyun deneyimi. Gelişmeleri ve duyuruları Discord sunucumuzdan takip edebilirsin.', video: '', image: '' },
  ],
  videos: [],
  wikiCategories: ['Ana Wiki Kanalları', 'Branşlar', 'Birimler', 'Departmanlar', 'Olaylar'],
  discordInvite: 'https://discord.gg/CYcCB9YsnQ',
  robloxGroupId: '',
  footerText: 'TMT © Tüm hakları saklıdır.',
};

function sanitizeContent(c = {}) {
  const hero = c.hero || {};
  const about = c.about || {};
  const ann = c.announcement || {};
  return {
    hero: {
      badge: str(hero.badge, 80),
      title: str(hero.title, 120) || DEFAULT_CONTENT.hero.title,
      subtitle: str(hero.subtitle, 400),
      image: imageUrl(hero.image) || DEFAULT_CONTENT.hero.image,
      trailerUrl: youtubeId(hero.trailerUrl) ? safeUrl(hero.trailerUrl) : '',
    },
    announcement: { enabled: !!ann.enabled, text: str(ann.text, 200), url: safeUrl(ann.url) },
    about: {
      title: str(about.title, 120),
      year: str(about.year, 12),
      body: str(about.body, 10000),
      highlights: arr(about.highlights, 6, (h) => ({ title: str(h?.title, 60), text: str(h?.text, 240) })).filter((h) => h.title),
    },
    socials: arr(c.socials, 12, (s) => ({
      type: oneOf(s?.type, SOCIAL_TYPES, 'link'),
      label: str(s?.label, 40),
      url: safeUrl(s?.url),
    })).filter((s) => s.url),
    games: arr(c.games, 12, (g) => ({
      title: str(g?.title, 100),
      description: str(g?.description, 1500),
      placeId: digits(g?.placeId, 20),
      url: safeUrl(g?.url),
      image: imageUrl(g?.image),
    })).filter((g) => g.title),
    projects: arr(c.projects, 20, (p) => {
      const imgs = [...new Set(arr(p?.images, 12, imageUrl).filter(Boolean))];
      const single = imageUrl(p?.image);
      if (single && !imgs.includes(single)) imgs.unshift(single);
      return {
        title: str(p?.title, 100),
        status: oneOf(p?.status, PROJECT_STATUS, 'devam'),
        description: str(p?.description, 4000),
        video: youtubeId(p?.video) ? safeUrl(p?.video) : '',
        image: imgs[0] || '',
        images: imgs.slice(0, 12),
      };
    }).filter((p) => p.title),
    videos: arr(c.videos, 30, (v) => ({ title: str(v?.title, 120), url: safeUrl(v?.url) })).filter((v) => youtubeId(v.url)),
    wikiCategories: [...new Set(arr(c.wikiCategories, 20, (x) => str(x, 40)).filter(Boolean))],
    discordInvite: safeUrl(c.discordInvite) || DEFAULT_CONTENT.discordInvite,
    robloxGroupId: digits(c.robloxGroupId, 15),
    footerText: str(c.footerText, 200),
  };
}

let contentCache = null;
async function getContent() {
  if (contentCache && contentCache.until > Date.now()) return contentCache.value;
  let value = DEFAULT_CONTENT;
  try {
    const doc = await col('tmt_site_content').findOne({ _id: 'main' });
    if (doc?.data) value = { ...DEFAULT_CONTENT, ...doc.data };
  } catch (_) { /* varsayılan içerik */ }
  contentCache = { value, until: Date.now() + 30 * 1000 };
  return value;
}

// ─────────────────────────────────────────────────────────────────────────────
// Roblox istatistikleri (5 dk önbellek)
// ─────────────────────────────────────────────────────────────────────────────

async function fetchJson(url) {
  const r = await fetch(url, { signal: AbortSignal.timeout(6000), headers: { Accept: 'application/json' } });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r.json();
}

async function getStats() {
  const content = await getContent();
  return discord.cached(`stats:${content.robloxGroupId}:${content.games.map((g) => g.placeId).join(',')}`, 5 * 60 * 1000, async () => {
    const out = { discordMembers: null, discordOnline: null, groupMembers: null, playing: null, visits: null, games: {} };
    const counts = await discord.getGuildCounts().catch(() => null);
    if (counts) { out.discordMembers = counts.members; out.discordOnline = counts.online; }
    if (content.robloxGroupId) {
      try { out.groupMembers = (await fetchJson(`https://groups.roblox.com/v1/groups/${content.robloxGroupId}`)).memberCount ?? null; } catch (_) {}
    }
    const placeIds = content.games.map((g) => g.placeId).filter(Boolean);
    if (placeIds.length) {
      try {
        const universes = {};
        await Promise.all(placeIds.map(async (pid) => {
          try { universes[pid] = (await fetchJson(`https://apis.roblox.com/universes/v1/places/${pid}/universe`)).universeId; } catch (_) {}
        }));
        const ids = Object.values(universes).filter(Boolean);
        if (ids.length) {
          const data = (await fetchJson(`https://games.roblox.com/v1/games?universeIds=${ids.join(',')}`)).data || [];
          let playing = 0, visits = 0;
          for (const [pid, uid] of Object.entries(universes)) {
            const g = data.find((d) => String(d.id) === String(uid));
            if (g) {
              out.games[pid] = { playing: g.playing ?? null, visits: g.visits ?? null };
              playing += g.playing || 0;
              visits += g.visits || 0;
            }
          }
          out.playing = playing;
          out.visits = visits;
        }
      } catch (_) {}
    }
    return out;
  });
}

// ─────────────────────────────────────────────────────────────────────────────
// Giriş: ana alan adında Discord OAuth → tek kullanımlık jetonla TMT oturumu
// ─────────────────────────────────────────────────────────────────────────────

function signSso(userId) {
  const payload = Buffer.from(JSON.stringify({ u: String(userId), e: Date.now() + 90 * 1000, n: crypto.randomBytes(12).toString('hex') })).toString('base64url');
  const sig = crypto.createHmac('sha256', SSO_SECRET).update(`tmt-sso.${payload}`).digest('base64url');
  return `${payload}.${sig}`;
}
function verifySso(token) {
  const [payload, sig] = String(token || '').split('.');
  if (!payload || !sig) return null;
  const expected = crypto.createHmac('sha256', SSO_SECRET).update(`tmt-sso.${payload}`).digest('base64url');
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    return data.e > Date.now() ? data : null;
  } catch (_) {
    return null;
  }
}

// ── Giriş köprüsü ────────────────────────────────────────────────────────────
// Discord girişi ve Roblox bağlama ana alan adında (BASE_URL / TMT_LOGIN_ORIGIN, varsayılan eko.hs.vc) yapılır.
// Bilgiler, ortak MongoDB'deki tek kullanımlık jetonla (5 dk) tmt.my.to'ya taşınır.
const { resolveLoginOrigin } = require('../services/tmtLoginOrigin');
const LOGIN_ORIGIN = resolveLoginOrigin({ baseUrl: BASE_URL, hosts: HOSTS });
let ssoIndexReady = false;
async function putSsoToken(data) {
  const c = col('tmt_sso_tokens');
  if (!ssoIndexReady) { ssoIndexReady = true; c.createIndex({ at: 1 }, { expireAfterSeconds: 300 }).catch(() => { ssoIndexReady = false; }); }
  const _id = crypto.randomBytes(24).toString('hex');
  await c.insertOne({ _id, ...data, at: new Date() });
  return _id;
}
async function takeSsoToken(k, kind) {
  if (!/^[0-9a-f]{48}$/.test(String(k || ''))) return null;
  const res = await col('tmt_sso_tokens').findOneAndDelete({ _id: String(k), kind });
  const doc = res && Object.prototype.hasOwnProperty.call(res, 'value') && !res._id ? res.value : res;
  if (!doc || Date.now() - new Date(doc.at).getTime() > 5 * 60 * 1000) return null;
  return doc;
}
/** Bu serviste kullanıcıyı bul; yoksa jetondaki Discord bilgileriyle oluştur. */
async function localUser(discordId, info = {}) {
  const User = require('../../models/User');
  let user = await User.findOne({ discordId: String(discordId) });
  if (!user) {
    user = new User({ discordId: String(discordId), discordUsername: info.discordUsername || null, discordAvatar: info.discordAvatar || null });
    await user.save();
    try { require('../../models/Store').saveStoreNow(); } catch (_) {}
  } else if (info.discordUsername || info.discordAvatar) {
    if (info.discordUsername) user.discordUsername = info.discordUsername;
    if (info.discordAvatar) user.discordAvatar = info.discordAvatar;
    await user.save();
  }
  return user;
}
const ssoLimit = guard.limit('sso', 20, 60 * 1000);

// ana alan adı: Discord girişinden sonra tmt.my.to'ya giriş jetonu ile dön
router.get('/tmt-sso/devam', ssoLimit, wrap(async (req, res) => {
  if (!req.user) return res.redirect('/auth/discord?next=/tmt-sso/devam');
  const k = await putSsoToken({
    kind: 'login', discordId: String(req.user.discordId),
    discordUsername: req.user.discordUsername || null, discordAvatar: req.user.discordAvatar || null,
  });
  res.redirect(`https://${PRIMARY_HOST}/giris/tamam?k=${k}`);
}));

// ana alan adı: tmt.my.to'dan gelen kullanıcıyla Roblox bağlamayı başlat
router.get('/tmt-sso/roblox', ssoLimit, wrap(async (req, res) => {
  const back = `https://${PRIMARY_HOST}/hesap`;
  const tok = await takeSsoToken(req.query.k, 'roblox-start');
  if (!tok) return res.redirect(`${back}?hata=roblox`);
  const user = await localUser(tok.discordId, tok);
  req.login(user, (err) => {
    if (err) return res.redirect(`${back}?hata=roblox`);
    req.session.returnTo = '/tmt-sso/roblox-bitti';
    req.session.save(() => res.redirect('/auth/roblox?next=%2Ftmt-sso%2Froblox-bitti'));
  });
}));

// ana alan adı: Roblox bağlandı → bilgiyi jetonla tmt.my.to'ya taşı
router.get('/tmt-sso/roblox-bitti', ssoLimit, wrap(async (req, res) => {
  const back = `https://${PRIMARY_HOST}/hesap`;
  if (!req.user || !req.user.robloxId) return res.redirect(`${back}?hata=roblox`);
  const k = await putSsoToken({
    kind: 'roblox-done', discordId: String(req.user.discordId),
    robloxId: String(req.user.robloxId), robloxUsername: req.user.robloxUsername || null,
  });
  res.redirect(`https://${PRIMARY_HOST}/giris/roblox-tamam?k=${k}`);
}));

// ─────────────────────────────────────────────────────────────────────────────
// TMT sitesine yönlendirme: tmt.my.to kökte, ana sitede /tmtsite altında
// ─────────────────────────────────────────────────────────────────────────────

router.use((req, res, next) => {
  if (isTmtHost(req)) {
    if (
      req.path === '/api/me' ||
      req.path === '/baglan' ||
      req.path.startsWith('/baglan/') ||
      req.path.startsWith('/api/roblox/verify') ||
      req.path === '/api/verify/sync-roles'
    ) {
      return next();
    }
    req.tmtBase = '';
    return site(req, res, next);
  }
  if (req.path === PATH_PREFIX || req.path.startsWith(`${PATH_PREFIX}/`)) {
    req.tmtBase = PATH_PREFIX;
    const original = req.url;
    req.url = req.url.slice(PATH_PREFIX.length) || '/';
    return site(req, res, (err) => { req.url = original; next(err); });
  }
  next();
});

// ── Kopyalar arası iletim (canlı destek) ─────────────────────────────────────
// İki Render servisi var; Discord'a yalnızca biri bağlı. Bağlı olmayan servis canlı destek isteklerini,
// ortak MongoDB'de saklanan iç anahtarla bağlı olana iletir.
let internalKeyCache = null;
async function internalKey() {
  if (internalKeyCache) return internalKeyCache;
  const c = col('tmt_internal');
  await c.updateOne({ _id: 'key' }, { $setOnInsert: { key: crypto.randomBytes(32).toString('hex'), at: new Date() } }, { upsert: true }).catch(() => {});
  const doc = await c.findOne({ _id: 'key' });
  internalKeyCache = doc?.key || null;
  return internalKeyCache;
}
site.use(wrap(async (req, res, next) => {
  const given = req.get('x-tmt-internal');
  if (!given) return next();
  const key = await internalKey().catch(() => null);
  const a = Buffer.from(String(given)), b = Buffer.from(String(key || ''));
  if (!key || a.length !== b.length || !crypto.timingSafeEqual(a, b)) return res.status(403).json({ error: 'Yetkisiz.' });
  req.tmtInternal = true;
  const uid = digits(req.get('x-tmt-user'));
  req.user = uid ? await localUser(uid, {
    discordUsername: str(req.get('x-tmt-user-name'), 64) ? decodeURIComponent(req.get('x-tmt-user-name')) : null,
    discordAvatar: /^https:\/\//.test(req.get('x-tmt-user-avatar') || '') ? req.get('x-tmt-user-avatar') : null,
  }) : null;
  req._tmtAccess = null;
  next();
}));

site.use(guard.guardAll);
site.use(guard.securityHeaders);

// Giriş: Discord OAuth ana alan adında (LOGIN_ORIGIN) yapılır, jetonla tmt.my.to'ya dönülür.
const loginLimit = guard.limit('login', 15, 60 * 1000);

site.get('/giris/discord', loginLimit, (req, res) => {
  if (req.tmtBase) return res.redirect(`/auth/discord?next=${encodeURIComponent(`${req.tmtBase}/hesap`)}`);
  res.redirect(`${LOGIN_ORIGIN}/auth/discord?next=${encodeURIComponent('/tmt-sso/devam')}`);
});
// Eski geri dönüş adresleri: girişe yönlendir
site.get(['/auth/discord/callback', '/giris/discord/geri'], loginLimit, (req, res) => res.redirect(`${req.tmtBase || ''}/giris/discord`));

site.get('/giris/tamam', loginLimit, wrap(async (req, res) => {
  const base = req.tmtBase || '';
  const tok = await takeSsoToken(req.query.k, 'login');
  if (!tok) return res.redirect(`${base}/hesap?hata=giris`);
  const user = await localUser(tok.discordId, tok);
  req.login(user, (err) => {
    if (err) return res.redirect(`${base}/hesap?hata=giris`);
    touchProfile(user);
    if (req.session && typeof req.session.save === 'function') {
      return req.session.save(() => res.redirect(`${base}/hesap`));
    }
    res.redirect(`${base}/hesap`);
  });
}));

site.get('/giris/roblox', loginLimit, wrap(async (req, res) => {
  if (req.tmtBase) return res.redirect(`/auth/roblox?next=${encodeURIComponent(`${req.tmtBase}/hesap`)}`);
  if (!req.user) return res.redirect('/giris/discord');
  const k = await putSsoToken({
    kind: 'roblox-start', discordId: String(req.user.discordId),
    discordUsername: req.user.discordUsername || null, discordAvatar: req.user.discordAvatar || null,
  });
  res.redirect(`${LOGIN_ORIGIN}/tmt-sso/roblox?k=${k}`);
}));

site.get('/giris/roblox-tamam', loginLimit, wrap(async (req, res) => {
  const tok = await takeSsoToken(req.query.k, 'roblox-done');
  if (!tok) return res.redirect('/hesap?hata=roblox');
  const user = await localUser(tok.discordId);
  user.robloxId = tok.robloxId;
  user.robloxUsername = tok.robloxUsername;
  await user.save();
  try { require('../../models/Store').saveStoreNow(); } catch (_) {}
  if (req.user && String(req.user.discordId) === String(tok.discordId)) {
    req.user.robloxId = tok.robloxId;
    req.user.robloxUsername = tok.robloxUsername;
  }
  res.redirect('/hesap?roblox=1');
}));

// ─────────────────────────────────────────────────────────────────────────────
// API
// ─────────────────────────────────────────────────────────────────────────────

const apiRouter = express.Router();
site.use('/api', (req, res, next) => { ensureIndexes(); res.set('Cache-Control', 'no-store'); next(); }, apiRouter);

const readLimit = guard.limit('read', 150, 60 * 1000);
const writeLimit = guard.limit('write', 20, 60 * 1000, 'user');

apiRouter.get('/oturum', readLimit, wrap(async (req, res) => {
  const a = await access(req);
  if (a.loggedIn) touchProfile(req.user);
  let profile = null;
  let hasRankWiki = false;
  if (a.loggedIn) {
    profile = await col('tmt_profiles').findOne({ _id: String(req.user.discordId) }).catch(() => null);
    if (a.admin) {
      hasRankWiki = true;
    } else if (!a.banned && a.info?.rank?.order) {
      const sections = await getRankWikiSections().catch(() => []);
      hasRankWiki = sections.some((s) => canReadRankWiki(s, a));
    }
  }
  res.json({
    user: a.loggedIn ? {
      ...publicUser(req.user),
      bio: profile?.bio || '',
      roblox: req.user.robloxUsername ? { id: String(req.user.robloxId || ''), name: req.user.robloxUsername } : null,
      inGuild: !!a.info?.inGuild,
      rank: a.info?.rank || null,
    } : null,
    access: { admin: a.admin, writer: a.writer, banned: a.banned, hasRankWiki },
  });
}));

// ── Alternatif giriş yolları (kodla, DM onayıyla, Roblox arkadaşlık isteğiyle, Roblox profil koduyla) ──
const altLogin = require('../services/tmtAltLogin');
const altStartLimit = guard.limit('alt-login-start', 6, 10 * 60 * 1000);
const altPollLimit = guard.limit('alt-login-poll', 90, 60 * 1000);

function avatarFromMember(m) {
  const u = m?.user;
  if (!u?.id || !u.avatar) return null;
  return `https://cdn.discordapp.com/avatars/${u.id}/${u.avatar}.${u.avatar.startsWith('a_') ? 'gif' : 'png'}?size=256`;
}
async function resolveRobloxUser(name) {
  const clean = str(name, 20);
  if (!/^[A-Za-z0-9_]{3,20}$/.test(clean)) { const e = new Error('Geçerli bir Roblox kullanıcı adı yaz.'); e.status = 400; throw e; }
  const axios = require('axios');
  const r = await axios.post('https://users.roblox.com/v1/usernames/users', { usernames: [clean], excludeBannedUsers: true }, { timeout: 8000 })
    .catch(() => { const e = new Error('Roblox şu an yanıt vermiyor, biraz sonra tekrar dene.'); e.status = 502; throw e; });
  const acc = r.data?.data?.[0];
  if (!acc?.id) { const e = new Error('Bu adla bir Roblox hesabı bulunamadı.'); e.status = 404; throw e; }
  return { id: String(acc.id), name: acc.name || clean };
}
async function userByRoblox(robloxId) {
  const User = require('../../models/User');
  return (await User.findOne({ robloxId: String(robloxId) })) || (await User.findOne({ robloxId: Number(robloxId) })) || null;
}
function notLinked() {
  const e = new Error('Bu Roblox hesabı henüz bir Discord hesabına bağlı değil. Önce "Discord ile Giriş Yap" ile girip Hesabım sayfasından Roblox hesabını bağla; sonra Roblox ile de girebilirsin.');
  e.status = 404;
  return e;
}
async function startAlt(req, data) {
  if (req.session?.tmtAltLogin) await altLogin.remove(req.session.tmtAltLogin);
  const id = await altLogin.create(data);
  req.session.tmtAltLogin = id;
  await new Promise((r) => (typeof req.session.save === 'function' ? req.session.save(() => r()) : r()));
  return id;
}

// 1) Discord: kodu bota DM'den yaz
apiRouter.post('/giris/discord-kod', altStartLimit, wrap(async (req, res) => {
  const code = altLogin.makeCode();
  await startAlt(req, { kind: 'discord-kod', code });
  const bot = await discord.getBotUser().catch(() => null);
  res.json({
    code,
    botName: bot?.username || 'TMT botu',
    dmUrl: bot?.id ? `https://discord.com/users/${bot.id}` : null,
    expiresIn: altLogin.TTL_MS / 1000,
  });
}));

// 2) Discord: bot DM'den onay istesin (sayı eşleştirmeli)
apiRouter.post('/giris/discord-dm', altStartLimit, wrap(async (req, res) => {
  const q = str(req.body?.kullanici, 40);
  if (!q) return res.status(400).json({ error: 'Discord kullanıcı adını ya da ID\'ni yaz.' });
  const member = await discord.findGuildMember(q);
  if (!member?.user?.id) return res.status(404).json({ error: 'Bu kullanıcı TMT Discord sunucusunda bulunamadı. Kullanıcı adını (görünen ad değil) ya da Discord ID\'ni yaz.' });
  const discordId = String(member.user.id);
  const recent = await col('tmt_alt_logins').findOne({ kind: 'discord-dm', discordId, status: 'pending', at: { $gt: new Date(Date.now() - 2 * 60 * 1000) } }).catch(() => null);
  if (recent) return res.status(429).json({ error: 'Bu hesaba az önce onay isteği gönderildi. 2 dakika sonra tekrar dene.' });
  const number = 10 + crypto.randomInt(90);
  const id = await startAlt(req, {
    kind: 'discord-dm', discordId, number,
    discordUsername: member.user.username || null, discordAvatar: avatarFromMember(member),
  });
  const sent = await discord.sendUserDm(discordId, altLogin.buildApproveDm({ _id: id, number }, { siteHost: req.hostname || PRIMARY_HOST }));
  if (!sent) {
    await altLogin.remove(id);
    return res.status(400).json({ error: 'Sana DM gönderilemedi. Discord\'da "Sunucu üyelerinden DM al" ayarını açıp tekrar dene ya da kodla giriş yap.' });
  }
  res.json({ number, username: member.user.username, expiresIn: altLogin.TTL_MS / 1000 });
}));

// 3) Roblox: bot arkadaşlık isteği atar, kullanıcı kabul eder
apiRouter.post('/giris/roblox-arkadas', altStartLimit, wrap(async (req, res) => {
  const rbx = await resolveRobloxUser(req.body?.kullanici);
  const linked = await userByRoblox(rbx.id);
  if (!linked?.discordId) throw notLinked();
  const gm = require('../../bot/services/robloxGroupManager');
  const jar = gm.getFriendJar?.();
  if (!jar) return res.status(503).json({ error: 'Botun Roblox hesabı şu an bağlı değil. Profil koduyla girişi dene.' });
  try {
    await require('noblox.js').sendFriendRequest({ userId: Number(rbx.id), jar });
  } catch (err) {
    const msg = String(err?.message || err).toLowerCase();
    if (!/already|zaten|"code":\s*5|pending/.test(msg)) {
      return res.status(400).json({ error: 'Arkadaşlık isteği gönderilemedi. Roblox ayarlarında arkadaşlık isteklerini açıp tekrar dene ya da profil koduyla gir.' });
    }
  }
  await startAlt(req, { kind: 'roblox-arkadas', robloxId: rbx.id, robloxUsername: rbx.name, discordId: String(linked.discordId) });
  const botId = await gm.getOrFetchFriendBotId?.().catch(() => null);
  res.json({ robloxUsername: rbx.name, botProfileUrl: botId ? `https://www.roblox.com/users/${botId}/profile` : 'https://www.roblox.com/users/friends#!/friend-requests', expiresIn: altLogin.TTL_MS / 1000 });
}));

// 4) Roblox: kodu profil açıklamasına yaz
apiRouter.post('/giris/roblox-profil', altStartLimit, wrap(async (req, res) => {
  const rbx = await resolveRobloxUser(req.body?.kullanici);
  const linked = await userByRoblox(rbx.id);
  if (!linked?.discordId) throw notLinked();
  const code = altLogin.makeCode();
  await startAlt(req, { kind: 'roblox-profil', code, robloxId: rbx.id, robloxUsername: rbx.name, discordId: String(linked.discordId) });
  res.json({ code, robloxUsername: rbx.name, profileUrl: `https://www.roblox.com/users/${rbx.id}/profile`, expiresIn: altLogin.TTL_MS / 1000 });
}));

// Bekleyen girişin durumu: onaylandıysa oturumu aç
apiRouter.get('/giris/durum', altPollLimit, wrap(async (req, res) => {
  const id = req.session?.tmtAltLogin;
  if (!id) return res.json({ status: 'none' });
  let doc = await altLogin.get(id);
  if (!doc) { delete req.session.tmtAltLogin; return res.json({ status: 'expired' }); }
  if (doc.status === 'rejected') { await altLogin.remove(id); delete req.session.tmtAltLogin; return res.json({ status: 'rejected' }); }

  // Roblox yolları: sunucu kontrol eder (en fazla 4 sn'de bir)
  if (doc.status === 'pending' && (doc.kind === 'roblox-arkadas' || doc.kind === 'roblox-profil')) {
    if (doc.checkedAt && Date.now() - new Date(doc.checkedAt).getTime() < 4000) return res.json({ status: 'pending' });
    await altLogin.update(id, { checkedAt: new Date() });
    let ok = false;
    try {
      if (doc.kind === 'roblox-arkadas') {
        const gm = require('../../bot/services/robloxGroupManager');
        ok = await gm.isFriendWithBot(doc.robloxId);
        if (ok) gm.unfriendUser(Number(doc.robloxId)).catch(() => { });
      } else {
        const axios = require('axios');
        const p = await axios.get(`https://users.roblox.com/v1/users/${encodeURIComponent(doc.robloxId)}`, { timeout: 8000 });
        ok = String(p.data?.description || '').toUpperCase().includes(doc.code);
      }
    } catch (_) { ok = false; }
    if (!ok) return res.json({ status: 'pending' });
    doc = { ...doc, status: 'approved' };
  }

  if (doc.status !== 'approved' || !doc.discordId) return res.json({ status: 'pending' });

  await altLogin.remove(id);
  delete req.session.tmtAltLogin;
  const user = await localUser(doc.discordId, { discordUsername: doc.discordUsername, discordAvatar: doc.discordAvatar });
  await new Promise((resolve, reject) => req.login(user, (err) => (err ? reject(err) : resolve())));
  touchProfile(user);
  await new Promise((r) => (typeof req.session.save === 'function' ? req.session.save(() => r()) : r()));
  console.log(`[TMTSite] Alternatif giriş (${doc.kind}): ${doc.discordId}`);
  res.json({ status: 'done' });
}));

apiRouter.post('/giris/iptal', writeLimit, wrap(async (req, res) => {
  if (req.session?.tmtAltLogin) { await altLogin.remove(req.session.tmtAltLogin); delete req.session.tmtAltLogin; }
  res.json({ ok: true });
}));

apiRouter.post('/cikis', writeLimit, (req, res) => {
  const done = () => req.session ? req.session.destroy(() => res.json({ ok: true })) : res.json({ ok: true });
  if (typeof req.logout === 'function') req.logout(() => done());
  else done();
});

apiRouter.get('/icerik', readLimit, wrap(async (req, res) => {
  res.json(await getContent());
}));

apiRouter.get('/istatistik', readLimit, wrap(async (req, res) => {
  res.json(await getStats());
}));

// Discord CDN görselleri: süresi dolmuş ek linklerini yenileyip yönlendirir (herkes görebilsin).
// ── Site içi kalıcı görsel yükleme ve servisi (MongoDB tmt_site_media) ───────
apiRouter.get('/medya/:id', guard.limit('medya-oku', 300, 60 * 1000), wrap(async (req, res) => {
  const id = String(req.params.id || '').trim();
  if (!/^[a-f0-9]{16,32}$/.test(id)) return res.status(404).end();
  const doc = await col('tmt_site_media').findOne({ _id: id });
  if (!doc?.data) return res.status(404).end();
  const buf = Buffer.isBuffer(doc.data) ? doc.data : Buffer.from(doc.data.buffer || doc.data);
  res.set('Content-Type', doc.contentType || 'image/webp');
  res.set('Cache-Control', 'public, max-age=31536000, immutable');
  res.send(buf);
}));

apiRouter.post('/yonetim/medya', needAdmin, guard.limit('medya-yukle', 40, 10 * 60 * 1000, 'user'), wrap(async (req, res) => {
  const raw = String(req.body?.dataUrl || '');
  const m = raw.match(/^data:(image\/(?:png|jpeg|webp|gif));base64,([A-Za-z0-9+/=\s]+)$/);
  if (!m) throw httpError(400, 'Geçersiz görsel formatı (PNG, JPG, WebP veya GIF olmalı).');
  const contentType = m[1];
  const buf = Buffer.from(m[2].replace(/\s+/g, ''), 'base64');
  if (!buf.length || buf.length > 1500 * 1024) {
    throw httpError(400, 'Görsel boyutu en fazla 1.5 MB olabilir.');
  }
  const id = crypto.randomBytes(12).toString('hex');
  await col('tmt_site_media').insertOne({
    _id: id,
    contentType,
    size: buf.length,
    data: buf,
    uploadedBy: String(req.user.discordId),
    createdAt: new Date(),
  });
  res.json({ ok: true, id, url: `/api/medya/${id}` });
}));

apiRouter.get('/discord-gorsel', guard.limit('discord-gorsel', 200, 60 * 1000), wrap(async (req, res) => {
  const raw = str(req.query.u, 1200);
  if (!discord.isDiscordCdnUrl(raw)) return res.status(400).json({ error: 'Geçersiz görsel bağlantısı.' });
  const fresh = await discord.freshDiscordCdnUrl(raw);
  res.set('Cache-Control', 'public, max-age=1800');
  res.redirect(302, fresh || raw);
}));

// ── Yasal metinler ───────────────────────────────────────────────────────
apiRouter.get('/yasal', readLimit, (req, res) => {
  const legal = require('../services/tmtLegal');
  res.json({ updated: legal.UPDATED, docs: legal.list() });
});
apiRouter.get('/yasal/:slug', readLimit, (req, res) => {
  const legal = require('../services/tmtLegal');
  const doc = legal.get(str(req.params.slug, 40));
  if (!doc) throw httpError(404, 'Metin bulunamadı.');
  res.set('Cache-Control', 'public, max-age=300');
  res.json({ ...doc, updated: legal.UPDATED, docs: legal.list() });
});

// ── Profil ────────────────────────────────────────────────────────────────
apiRouter.get('/profil/:id', readLimit, wrap(async (req, res) => {
  const id = digits(req.params.id);
  if (!id) throw httpError(404, 'Profil bulunamadı.');
  const p = await col('tmt_profiles').findOne({ _id: id });
  if (!p) throw httpError(404, 'Bu kullanıcı TMT sitesine henüz giriş yapmamış.');
  const [info, posts, role] = await Promise.all([
    discord.getMemberInfo(id).catch(() => ({ roles: [] })),
    col('tmt_wiki_posts').find({ authorId: id, status: 'published' }, { projection: { content: 0 } }).sort({ updatedAt: -1 }).limit(20).toArray(),
    col('tmt_site_roles').findOne({ _id: id }),
  ]);
  const User = require('../../models/User');
  const u = await User.findOne({ discordId: id }).catch(() => null);
  res.json({
    id,
    name: p.name,
    avatar: p.avatar,
    bio: p.bio || '',
    createdAt: p.createdAt,
    roblox: u?.robloxUsername ? { id: String(u.robloxId || ''), name: u.robloxUsername } : null,
    discordRoles: info.roles || [],
    inGuild: !!info.inGuild,
    siteRole: isEnvAdmin(id) || info.isAdmin ? 'admin' : (role?.role || (info.isWikiRole ? 'writer' : null)),
    posts: posts.map(listPost),
  });
}));

apiRouter.put('/hesap/profil', needLogin, writeLimit, wrap(async (req, res) => {
  const bio = str(req.body?.bio, 300);
  await col('tmt_profiles').updateOne({ _id: String(req.user.discordId) }, { $set: { bio, updatedAt: new Date() } }, { upsert: true });
  res.json({ ok: true, bio });
}));

// ── Wiki ──────────────────────────────────────────────────────────────────
function listPost(p) {
  return {
    id: p._id, title: p.title, summary: p.summary, category: p.category || '', cover: p.cover || '',
    status: p.status, pinned: !!p.pinned, authorId: p.authorId, authorName: p.authorName,
    createdAt: p.createdAt, updatedAt: p.updatedAt, commentCount: p.commentCount || 0,
  };
}

async function sanitizePost(body, a) {
  const content = await getContent();
  const title = str(body?.title, 120);
  if (title.length < 3) throw httpError(400, 'Başlık en az 3 karakter olmalı.');
  const contentFormat = oneOf(body?.contentFormat, ['doc', 'markdown'], 'markdown');
  let text;
  if (contentFormat === 'doc') {
    text = wikiSanitizer.sanitizeDocHtml(body?.content, 200000);
    const plain = wikiSanitizer.extractPlainText(text);
    if (plain.length < 10 && !wikiSanitizer.hasRichMedia(text)) {
      throw httpError(400, 'İçerik çok kısa.');
    }
  } else {
    text = str(body?.content, 60000);
    if (text.length < 10) throw httpError(400, 'İçerik çok kısa.');
  }
  const category = str(body?.category, 40);
  return {
    title,
    summary: str(body?.summary, 240),
    category: content.wikiCategories.includes(category) ? category : '',
    cover: imageUrl(body?.cover),
    content: text,
    contentFormat,
    docSettings: contentFormat === 'doc' ? wikiSanitizer.sanitizeDocSettings(body?.docSettings) : null,
    status: oneOf(body?.status, ['published', 'draft'], 'published'),
    pinned: a.admin ? !!body?.pinned : undefined,
  };
}

apiRouter.get('/wiki', readLimit, wrap(async (req, res) => {
  const a = await access(req);
  const q = { status: 'published' };
  if (req.query.tum === '1' && a.admin) delete q.status;
  if (req.query.benim === '1' && a.loggedIn) { delete q.status; q.authorId = String(req.user.discordId); }
  const kategori = str(req.query.kategori, 40);
  if (kategori === '__yok') q.category = '';
  else if (kategori) q.category = kategori;
  const search = str(req.query.q, 60);
  if (search) q.$or = [{ title: { $regex: escapeRegex(search), $options: 'i' } }, { summary: { $regex: escapeRegex(search), $options: 'i' } }];
  const posts = await col('tmt_wiki_posts').find(q, { projection: { content: 0 } }).sort({ pinned: -1, updatedAt: -1 }).limit(100).toArray();
  res.json(posts.map(listPost));
}));

apiRouter.get('/wiki/:id', readLimit, wrap(async (req, res) => {
  const a = await access(req);
  const post = await col('tmt_wiki_posts').findOne({ _id: str(req.params.id, 64) });
  const own = post && a.loggedIn && post.authorId === String(req.user.discordId);
  if (!post || (post.status !== 'published' && !own && !a.admin)) throw httpError(404, 'Yazı bulunamadı.');
  const comments = await col('tmt_wiki_comments').find({ postId: post._id }).sort({ createdAt: -1 }).limit(200).toArray();
  res.json({
    ...listPost(post),
    content: post.content,
    contentFormat: post.contentFormat || 'markdown',
    docSettings: post.docSettings || null,
    canEdit: !!(a.admin || (own && a.writer)),
    comments: comments.map((c) => ({
      id: c._id, userId: c.userId, userName: c.userName, avatar: c.avatar, text: c.text, createdAt: c.createdAt,
      canDelete: !!(a.admin || (a.loggedIn && c.userId === String(req.user.discordId))),
    })),
  });
}));

apiRouter.post('/wiki', needWriter, guard.limit('wiki-yaz', 10, 60 * 60 * 1000, 'user'), wrap(async (req, res) => {
  const a = await access(req);
  const data = await sanitizePost(req.body, a);
  const now = new Date();
  const me = publicUser(req.user);
  const doc = { _id: crypto.randomUUID(), ...data, pinned: !!data.pinned, authorId: me.id, authorName: me.name, createdAt: now, updatedAt: now, commentCount: 0 };
  await col('tmt_wiki_posts').insertOne(doc);
  res.json({ ok: true, id: doc._id });
}));

apiRouter.put('/wiki/:id', needWriter, writeLimit, wrap(async (req, res) => {
  const a = await access(req);
  const post = await col('tmt_wiki_posts').findOne({ _id: str(req.params.id, 64) });
  if (!post) throw httpError(404, 'Yazı bulunamadı.');
  if (!a.admin && post.authorId !== String(req.user.discordId)) throw httpError(403, 'Bu yazıyı düzenleme yetkin yok.');
  const data = await sanitizePost(req.body, a);
  if (data.pinned === undefined) delete data.pinned;
  await col('tmt_wiki_posts').updateOne({ _id: post._id }, { $set: { ...data, updatedAt: new Date(), lastEditorId: String(req.user.discordId) } });
  res.json({ ok: true, id: post._id });
}));

apiRouter.delete('/wiki/:id', needWriter, writeLimit, wrap(async (req, res) => {
  const a = await access(req);
  const post = await col('tmt_wiki_posts').findOne({ _id: str(req.params.id, 64) });
  if (!post) throw httpError(404, 'Yazı bulunamadı.');
  if (!a.admin && post.authorId !== String(req.user.discordId)) throw httpError(403, 'Bu yazıyı silme yetkin yok.');
  await col('tmt_wiki_posts').deleteOne({ _id: post._id });
  await col('tmt_wiki_comments').deleteMany({ postId: post._id });
  res.json({ ok: true });
}));

apiRouter.post('/wiki/:id/yorum', needLogin,
  guard.limit('yorum', 3, 60 * 1000, 'user'),
  guard.limit('yorum-gun', 60, 24 * 60 * 60 * 1000, 'user'),
  wrap(async (req, res) => {
    const post = await col('tmt_wiki_posts').findOne({ _id: str(req.params.id, 64), status: 'published' });
    if (!post) throw httpError(404, 'Yazı bulunamadı.');
    const text = str(req.body?.text, 1000);
    if (text.length < 2) throw httpError(400, 'Yorum çok kısa.');
    const me = publicUser(req.user);
    const doc = { _id: crypto.randomUUID(), postId: post._id, userId: me.id, userName: me.name, avatar: me.avatar, text, createdAt: new Date() };
    await col('tmt_wiki_comments').insertOne(doc);
    await col('tmt_wiki_posts').updateOne({ _id: post._id }, { $inc: { commentCount: 1 } });
    res.json({ ok: true });
  }));

apiRouter.delete('/yorum/:id', needLogin, writeLimit, wrap(async (req, res) => {
  const a = await access(req);
  const c = await col('tmt_wiki_comments').findOne({ _id: str(req.params.id, 64) });
  if (!c) throw httpError(404, 'Yorum bulunamadı.');
  if (!a.admin && c.userId !== String(req.user.discordId)) throw httpError(403, 'Bu yorumu silemezsin.');
  await col('tmt_wiki_comments').deleteOne({ _id: c._id });
  await col('tmt_wiki_posts').updateOne({ _id: c.postId }, { $inc: { commentCount: -1 } });
  res.json({ ok: true });
}));

// ── Rütbeye Özel Wiki (Personel / Subay / Harp Akademisi vb.) ──────────────
let rankWikiSeeded = false;
async function getRankWikiSections() {
  let list = await col('tmt_rank_wikis').find({}).sort({ order: 1, createdAt: 1 }).limit(50).toArray();
  if (!rankWikiSeeded) {
    rankWikiSeeded = true;
    const now = new Date();
    const defaults = [
      {
        _id: 'subay-akademisi',
        name: 'Subay Akademisi',
        description: 'OF-1/A – OF-5 arası subaylar için saha görev protokolü, eğitim müfredatı ve disiplin rehberleri.',
        icon: '🎓',
        minRank: 80,  // OF-1/A Asteğmen
        maxRank: 110, // OF-5 Albay
        allowHigher: false,
        order: 0,
        createdBy: 'system',
        createdAt: now,
        updatedAt: now,
      },
      {
        _id: 'harp-akademisi',
        name: 'Harp Akademisi (General Wiki)',
        description: 'OF-6 – OF-9 arası generaller için saha komuta planı, denetim yönetimi ve Harp Akademisi dokümanları.',
        icon: '⚔️',
        minRank: 115, // OF-6 Tuğgeneral
        maxRank: 135, // OF-9 Orgeneral
        allowHigher: false,
        order: 1,
        createdBy: 'system',
        createdAt: now,
        updatedAt: now,
      },
    ];
    // Eski varsayılan general-wiki varsa Harp Akademisi ile çakışmasın diye yalnızca hiç kayıt yoksa veya ilgili kimlik yoksa ekle
    const hasOldGeneral = list.some((x) => x._id === 'general-wiki');
    for (const def of defaults) {
      if (def._id === 'harp-akademisi' && hasOldGeneral) continue;
      if (!list.some((x) => x._id === def._id)) {
        await col('tmt_rank_wikis').updateOne({ _id: def._id }, { $setOnInsert: def }, { upsert: true }).catch(() => {});
      }
    }
    const starterPosts = [
      {
        _id: 'subay-akademisi-saha-rehberi',
        wikiId: 'subay-akademisi',
        title: 'Subay Akademisi — Saha Görev ve Eğitim Protokolü',
        summary: 'Oyuna giren OF-1/A – OF-5 subayların boş kalmaması için günlük görev akışı, er eğitimi ve nöbet düzeni.',
        cover: '',
        contentFormat: 'markdown',
        content: [
          '# Subay Akademisi — Saha Görev ve Eğitim Protokolü',
          '',
          'Oyuna giren her subay (**Asteğmen – Albay / OF-1/A – OF-5**), karargâh düzeninin ve yeni erlerin oyunda kalmasının ana sorumlusudur. Oyunda boş beklenmez; aşağıdaki 4 görev döngüsünden biri mutlaka üstlenilir:',
          '',
          '## 1. Kapı / Nöbet ve Karşılama Kontrolü',
          '- Yeni giren misafir (`Guest`) ve **Acemi Er** oyuncularını karşıla, gruba ve Discord’a yönlendir.',
          '- Kapıda görev yapan er/astsubayların nöbet değişimini ve nizamını 15 dakikada bir kontrol et.',
          '',
          '## 2. Mini Eğitim & Tatbikat (10–15 Dakika)',
          '- En az 3 er/astsubay varsa kısa bir **Nizam / Yanaşık Düzen / Selamlaşma / Parkur** eğitimi başlat.',
          '- Eğitim sonunda katılanlara XP/₺ görevi ve olumlu geri bildirim ver; başarılı erleri üst rütbelere öner.',
          '',
          '## 3. Branş & Birim Koordinasyonu',
          '- Karargâhta aktif branş personeli varsa devriye, sınır kontrolü veya hava devriyesi planla.',
          '- Kural ihlali veya troll durumunda önce uyar, devam ederse kanıt alıp yetkiliye / As.İz.’e bildir.',
          '',
          '## 4. Subay Akademisi Terfi & Sınav Şartları',
          '- **Asteğmen → Teğmen / Üsteğmen:** Aktif saha eğitimi yönetmek ve disiplin kaydı temiz olmak.',
          '- **Yüzbaşı → Albay (Kıdemli Subay):** En az 2 alt rütbeli subaya mentorluk yapmak ve düzenli rapor vermek.',
        ].join('\n'),
        docSettings: null,
        status: 'published',
        pinned: true,
        authorId: '1031620522406072350',
        authorName: 'TMT Akademi Yönetimi',
        createdAt: now,
        updatedAt: now,
      },
      {
        _id: 'harp-akademisi-general-rehberi',
        wikiId: hasOldGeneral ? 'general-wiki' : 'harp-akademisi',
        title: 'Harp Akademisi — General Saha Komuta ve Denetim Rehberi',
        summary: 'OF-6 – OF-9 generallerin oyun içi komuta sorumlulukları, subay görev dağılımı ve tatbikat yönetimi.',
        cover: '',
        contentFormat: 'markdown',
        content: [
          '# Harp Akademisi — General Saha Komuta ve Denetim Rehberi',
          '',
          'Generaller (**Tuğgeneral – Orgeneral / OF-6 – OF-9**), oyun içi aktifliği ve ciddiyeti doğrudan belirleyen üst komuta kademesidir. Oyuna giriş yapıldığında aşağıdaki komuta akışı uygulanır:',
          '',
          '## 1. Anlık Saha Durum Tespiti (İlk 3 Dakika)',
          '- Oyundaki aktif subayları (`OF-1/A – OF-5`) ve branşları kontrol et.',
          '- Boşta bekleyen subay varsa derhal görevlendir: **Kapı Amiri**, **Eğitim Subayı** veya **Devriye Komutanı**.',
          '',
          '## 2. Plansız / Planlı Denetim ve Tatbikat',
          '- Sunucuda 8+ personel olduğunda 15–20 dakikalık **Genel İçtima**, **Alarm Tatbikatı** veya **Bölge Savunma Senaryosu** başlat.',
          '- Tatbikat sonunda en disiplinli subay ve eri belirleyip Discord üzerinden ödül/övgü için ilet.',
          '',
          '## 3. Subay Kadrosu Gözlemi (Harp Akademisi Değerlendirmesi)',
          '- Subayların gramer, üslup, erlere yaklaşım ve kriz yönetimini gözlemle.',
          '- Free/torpil veya ciddiyetsizlik tespit edilirse anında uyar ve üst yönetime raporla.',
          '',
          '## 4. Harp Akademisi İlerleme Kriterleri',
          '- **OF-6 Tuğgeneral → OF-7 Tümgeneral:** Düzenli saha komuta ve haftalık en az 2 organize etkinlik/tatbikat.',
          '- **OF-8 Korgeneral → OF-9 Orgeneral:** Branşlar arası koordinasyon, subay akademisi denetimi ve stratejik raporlama.',
        ].join('\n'),
        docSettings: null,
        status: 'published',
        pinned: true,
        authorId: '1031620522406072350',
        authorName: 'TMT Akademi Yönetimi',
        createdAt: now,
        updatedAt: now,
      },
    ];
    for (const sp of starterPosts) {
      await col('tmt_rank_wiki_posts').updateOne({ _id: sp._id }, { $setOnInsert: sp }, { upsert: true }).catch(() => {});
    }
    list = await col('tmt_rank_wikis').find({}).sort({ order: 1, createdAt: 1 }).limit(50).toArray();
  }
  return list;
}

function canReadRankWiki(section, a) {
  if (!section || !a?.loggedIn || a.banned) return false;
  if (a.admin) return true;
  const r = Number(a.info?.rank?.order || 0);
  if (!r) return false;
  if (section.allowHigher) return r >= Number(section.minRank || 0);
  return r >= Number(section.minRank || 0) && r <= Number(section.maxRank || 0);
}

function formatRankWikiSection(s, postCount = 0) {
  const minInfo = discord.getRankByOrder(s.minRank) || { order: s.minRank, code: String(s.minRank), name: String(s.minRank), label: String(s.minRank) };
  const maxInfo = discord.getRankByOrder(s.maxRank) || { order: s.maxRank, code: String(s.maxRank), name: String(s.maxRank), label: String(s.maxRank) };
  const rangeLabel = s.allowHigher
    ? `${minInfo.code}+`
    : (minInfo.order === maxInfo.order ? minInfo.code : `${minInfo.code} – ${maxInfo.code}`);
  return {
    id: s._id,
    name: s.name,
    description: s.description || '',
    icon: s.icon || '📁',
    minRank: s.minRank,
    maxRank: s.maxRank,
    minRankInfo: minInfo,
    maxRankInfo: maxInfo,
    rangeLabel,
    allowHigher: !!s.allowHigher,
    order: Number(s.order || 0),
    postCount,
    createdAt: s.createdAt,
    updatedAt: s.updatedAt,
  };
}

function sanitizeRankWikiSection(body) {
  const name = str(body?.name, 80);
  if (name.length < 2) throw httpError(400, 'Wiki bölüm adı en az 2 karakter olmalı.');
  const minRank = Number(body?.minRank);
  const maxRank = Number(body?.maxRank);
  if (!discord.getRankByOrder(minRank) || !discord.getRankByOrder(maxRank)) {
    throw httpError(400, 'Geçerli bir başlangıç ve bitiş rütbesi seç.');
  }
  if (minRank > maxRank) throw httpError(400, 'Başlangıç rütbesi bitiş rütbesinden büyük olamaz.');
  return {
    name,
    description: str(body?.description, 260),
    icon: str(body?.icon, 8) || '📁',
    minRank,
    maxRank,
    allowHigher: !!body?.allowHigher,
    order: Number.isFinite(Number(body?.order)) ? Math.max(0, Math.min(999, Math.floor(Number(body.order)))) : 0,
  };
}

function listRankPost(p) {
  return {
    id: p._id,
    wikiId: p.wikiId,
    title: p.title,
    summary: p.summary || '',
    cover: p.cover || '',
    status: p.status,
    pinned: !!p.pinned,
    authorId: p.authorId,
    authorName: p.authorName,
    createdAt: p.createdAt,
    updatedAt: p.updatedAt,
  };
}

async function sanitizeRankWikiPost(body) {
  const wikiId = str(body?.wikiId || body?.category, 64);
  if (!wikiId) throw httpError(400, 'Bu belgenin ekleneceği özel wiki bölümünü seç.');
  const section = await col('tmt_rank_wikis').findOne({ _id: wikiId });
  if (!section) throw httpError(404, 'Seçilen özel wiki bölümü bulunamadı.');
  const title = str(body?.title, 120);
  if (title.length < 3) throw httpError(400, 'Başlık en az 3 karakter olmalı.');
  const contentFormat = oneOf(body?.contentFormat, ['doc', 'markdown'], 'markdown');
  let text;
  if (contentFormat === 'doc') {
    text = wikiSanitizer.sanitizeDocHtml(body?.content, 200000);
    const plain = wikiSanitizer.extractPlainText(text);
    if (plain.length < 10 && !wikiSanitizer.hasRichMedia(text)) throw httpError(400, 'İçerik çok kısa.');
  } else {
    text = str(body?.content, 60000);
    if (text.length < 10) throw httpError(400, 'İçerik çok kısa.');
  }
  return {
    wikiId: section._id,
    title,
    summary: str(body?.summary, 240),
    cover: imageUrl(body?.cover),
    content: text,
    contentFormat,
    docSettings: contentFormat === 'doc' ? wikiSanitizer.sanitizeDocSettings(body?.docSettings) : null,
    status: oneOf(body?.status, ['published', 'draft'], 'published'),
    pinned: !!body?.pinned,
  };
}

apiRouter.get('/ozel-wiki/rutbeler', readLimit, (req, res) => {
  res.json(discord.TMT_RANKS);
});

apiRouter.get('/ozel-wiki/bolumler', needLogin, readLimit, wrap(async (req, res) => {
  const a = await access(req);
  const all = await getRankWikiSections();
  const visible = all.filter((s) => canReadRankWiki(s, a));
  const ids = visible.map((s) => s._id);
  const counts = new Map();
  if (ids.length) {
    const match = a.admin ? { wikiId: { $in: ids } } : { wikiId: { $in: ids }, status: 'published' };
    const agg = await col('tmt_rank_wiki_posts').aggregate([
      { $match: match },
      { $group: { _id: '$wikiId', count: { $sum: 1 } } },
    ]).toArray();
    agg.forEach((x) => counts.set(x._id, x.count));
  }
  res.json({
    userRank: a.info?.rank || null,
    canManage: !!a.admin,
    sections: visible.map((s) => formatRankWikiSection(s, counts.get(s._id) || 0)),
  });
}));

apiRouter.post('/ozel-wiki/bolumler', needAdmin, writeLimit, wrap(async (req, res) => {
  const data = sanitizeRankWikiSection(req.body);
  const now = new Date();
  const doc = { _id: crypto.randomUUID(), ...data, createdBy: String(req.user.discordId), createdAt: now, updatedAt: now };
  await col('tmt_rank_wikis').insertOne(doc);
  res.json({ ok: true, section: formatRankWikiSection(doc, 0) });
}));

apiRouter.put('/ozel-wiki/bolumler/:id', needAdmin, writeLimit, wrap(async (req, res) => {
  const id = str(req.params.id, 64);
  const existing = await col('tmt_rank_wikis').findOne({ _id: id });
  if (!existing) throw httpError(404, 'Özel wiki bölümü bulunamadı.');
  const data = sanitizeRankWikiSection(req.body);
  await col('tmt_rank_wikis').updateOne({ _id: id }, { $set: { ...data, updatedAt: new Date() } });
  const updated = await col('tmt_rank_wikis').findOne({ _id: id });
  res.json({ ok: true, section: formatRankWikiSection(updated, 0) });
}));

apiRouter.delete('/ozel-wiki/bolumler/:id', needAdmin, writeLimit, wrap(async (req, res) => {
  const id = str(req.params.id, 64);
  const existing = await col('tmt_rank_wikis').findOne({ _id: id });
  if (!existing) throw httpError(404, 'Özel wiki bölümü bulunamadı.');
  await col('tmt_rank_wikis').deleteOne({ _id: id });
  await col('tmt_rank_wiki_posts').deleteMany({ wikiId: id });
  res.json({ ok: true });
}));

apiRouter.get('/ozel-wiki/bolumler/:id/yazilar', needLogin, readLimit, wrap(async (req, res) => {
  const a = await access(req);
  const section = await col('tmt_rank_wikis').findOne({ _id: str(req.params.id, 64) });
  if (!section) throw httpError(404, 'Özel wiki bölümü bulunamadı.');
  if (!canReadRankWiki(section, a)) throw httpError(403, 'Bu özel wiki bölümünü görüntülemek için rütben uygun değil.');
  const q = { wikiId: section._id };
  if (!a.admin) q.status = 'published';
  const search = str(req.query.q, 60);
  if (search) q.$or = [{ title: { $regex: escapeRegex(search), $options: 'i' } }, { summary: { $regex: escapeRegex(search), $options: 'i' } }];
  const posts = await col('tmt_rank_wiki_posts').find(q, { projection: { content: 0 } }).sort({ pinned: -1, updatedAt: -1 }).limit(100).toArray();
  res.json({
    section: formatRankWikiSection(section, posts.length),
    posts: posts.map(listRankPost),
  });
}));

apiRouter.get('/ozel-wiki/yazilar/:id', needLogin, readLimit, wrap(async (req, res) => {
  const a = await access(req);
  const post = await col('tmt_rank_wiki_posts').findOne({ _id: str(req.params.id, 64) });
  if (!post || (post.status !== 'published' && !a.admin)) throw httpError(404, 'Belge bulunamadı.');
  const section = await col('tmt_rank_wikis').findOne({ _id: post.wikiId });
  if (!section || !canReadRankWiki(section, a)) throw httpError(403, 'Bu belgeyi görüntülemek için rütben uygun değil.');
  res.json({
    ...listRankPost(post),
    section: formatRankWikiSection(section, 0),
    content: post.content,
    contentFormat: post.contentFormat || 'markdown',
    docSettings: post.docSettings || null,
    canEdit: !!a.admin,
  });
}));

apiRouter.post('/ozel-wiki/yazilar', needAdmin, writeLimit, wrap(async (req, res) => {
  const data = await sanitizeRankWikiPost(req.body);
  const now = new Date();
  const me = publicUser(req.user);
  const doc = { _id: crypto.randomUUID(), ...data, authorId: me.id, authorName: me.name, createdAt: now, updatedAt: now };
  await col('tmt_rank_wiki_posts').insertOne(doc);
  res.json({ ok: true, id: doc._id, wikiId: doc.wikiId });
}));

apiRouter.put('/ozel-wiki/yazilar/:id', needAdmin, writeLimit, wrap(async (req, res) => {
  const id = str(req.params.id, 64);
  const post = await col('tmt_rank_wiki_posts').findOne({ _id: id });
  if (!post) throw httpError(404, 'Belge bulunamadı.');
  const data = await sanitizeRankWikiPost(req.body);
  await col('tmt_rank_wiki_posts').updateOne({ _id: id }, { $set: { ...data, updatedAt: new Date(), lastEditorId: String(req.user.discordId) } });
  res.json({ ok: true, id, wikiId: data.wikiId });
}));

apiRouter.delete('/ozel-wiki/yazilar/:id', needAdmin, writeLimit, wrap(async (req, res) => {
  const id = str(req.params.id, 64);
  const post = await col('tmt_rank_wiki_posts').findOne({ _id: id });
  if (!post) throw httpError(404, 'Belge bulunamadı.');
  await col('tmt_rank_wiki_posts').deleteOne({ _id: id });
  res.json({ ok: true });
}));

apiRouter.post('/bildir', needLogin, guard.limit('bildir', 5, 10 * 60 * 1000, 'user'), wrap(async (req, res) => {
  const type = oneOf(req.body?.type, ['post', 'comment', 'profile', 'form'], null);
  const targetId = str(req.body?.id, 64);
  if (!type || !targetId) throw httpError(400, 'Geçersiz bildirim.');
  await col('tmt_site_reports').insertOne({
    _id: crypto.randomUUID(), type, targetId, postId: str(req.body?.postId, 64),
    reason: str(req.body?.reason, 300), reporterId: String(req.user.discordId), reporterName: publicUser(req.user).name,
    createdAt: new Date(), resolved: false,
  });
  res.json({ ok: true });
}));

// ── Formlar (Google Forms benzeri anket / başvuru / sınav sistemi) ───────
function listForm(f, a, userId) {
  const own = userId && f.authorId === userId;
  const closedByDate = f.settings?.closeAt && new Date(f.settings.closeAt).getTime() <= Date.now();
  const closedByLimit = f.settings?.maxResponses && (f.responseCount || 0) >= f.settings.maxResponses;
  return {
    id: f._id,
    title: f.title,
    description: f.description || '',
    category: f.category || '',
    cover: f.cover || '',
    accent: f.accent || 'grad',
    status: f.status,
    acceptingResponses: f.acceptingResponses !== false && !closedByDate && !closedByLimit,
    pinned: !!f.pinned,
    isQuiz: !!f.settings?.isQuiz,
    requireLogin: f.settings?.requireLogin !== false,
    questionCount: f.questionCount || 0,
    responseCount: f.responseCount || 0,
    authorId: f.authorId,
    authorName: f.authorName,
    createdAt: f.createdAt,
    updatedAt: f.updatedAt,
    canEdit: !!(a && (a.admin || (own && a.writer))),
  };
}

function ipHashForForm(req, formId) {
  return crypto.createHmac('sha256', SSO_SECRET).update(`form:${formId}:${guard.clientIp(req)}`).digest('hex').slice(0, 32);
}

let publicFormsCache = null; // { value, until }
function invalidateFormsCache() { publicFormsCache = null; }
async function getPublishedFormsCached() {
  if (publicFormsCache && publicFormsCache.until > Date.now()) return publicFormsCache.value;
  const forms = await col('tmt_forms')
    .find({ status: 'published' }, { projection: { questions: 0 } })
    .sort({ pinned: -1, updatedAt: -1 })
    .limit(100)
    .toArray();
  publicFormsCache = { value: forms, until: Date.now() + 15 * 1000 };
  return forms;
}

apiRouter.get('/formlar', readLimit, wrap(async (req, res) => {
  const wantsAll = req.query.tum === '1';
  const wantsMine = req.query.benim === '1';
  const kategori = str(req.query.kategori, 40);
  const search = str(req.query.q, 60);
  const isDefaultPublic = !wantsAll && !wantsMine && !kategori && !search;

  let a;
  let forms;
  if (isDefaultPublic) {
    [a, forms] = await Promise.all([access(req), getPublishedFormsCached()]);
  } else if (!wantsAll && !wantsMine) {
    const q = { status: 'published' };
    if (kategori === '__yok') q.category = '';
    else if (kategori) q.category = kategori;
    if (search) q.$or = [{ title: { $regex: escapeRegex(search), $options: 'i' } }, { description: { $regex: escapeRegex(search), $options: 'i' } }];
    [a, forms] = await Promise.all([
      access(req),
      col('tmt_forms').find(q, { projection: { questions: 0 } }).sort({ pinned: -1, updatedAt: -1 }).limit(100).toArray(),
    ]);
  } else {
    a = await access(req);
    const uid = a.loggedIn ? String(req.user.discordId) : null;
    const q = { status: 'published' };
    if (wantsAll && a.admin) delete q.status;
    if (wantsMine && a.loggedIn) { delete q.status; q.authorId = uid; }
    if (kategori === '__yok') q.category = '';
    else if (kategori) q.category = kategori;
    if (search) q.$or = [{ title: { $regex: escapeRegex(search), $options: 'i' } }, { description: { $regex: escapeRegex(search), $options: 'i' } }];
    forms = await col('tmt_forms').find(q, { projection: { questions: 0 } }).sort({ pinned: -1, updatedAt: -1 }).limit(100).toArray();
  }

  const uid = a.loggedIn ? String(req.user.discordId) : null;
  res.json(forms.map((f) => listForm(f, a, uid)));
}));

apiRouter.get('/formlar/:id', readLimit, wrap(async (req, res) => {
  const formId = str(req.params.id, 64);
  const reqUid = req.user?.discordId ? String(req.user.discordId) : null;
  const [a, form, existingByUser] = await Promise.all([
    access(req),
    col('tmt_forms').findOne({ _id: formId }),
    reqUid
      ? col('tmt_form_responses').findOne({ formId, userId: reqUid }, { sort: { createdAt: -1 } }).catch(() => null)
      : Promise.resolve(null),
  ]);
  const uid = a.loggedIn ? String(req.user.discordId) : null;
  const own = form && uid && form.authorId === uid;
  const canEdit = !!(form && (a.admin || (own && a.writer)));
  if (!form || (form.status !== 'published' && !canEdit)) throw httpError(404, 'Form bulunamadı.');

  const closedByDate = form.settings?.closeAt && new Date(form.settings.closeAt).getTime() <= Date.now();
  const closedByLimit = form.settings?.maxResponses && (form.responseCount || 0) >= form.settings.maxResponses;
  let closedReason = null;
  if (form.status !== 'published') closedReason = 'Bu form henüz taslak durumunda.';
  else if (form.acceptingResponses === false) closedReason = 'Bu form şu an yeni yanıt kabul etmiyor.';
  else if (closedByDate) closedReason = 'Bu formun son başvuru/doldurma süresi doldu.';
  else if (closedByLimit) closedReason = 'Bu form maksimum yanıt kotasına ulaştı.';

  let myResponse = null;
  if (uid) {
    const existing = existingByUser;
    if (existing) {
      myResponse = { id: existing._id, answers: existing.answers || {}, score: existing.score || null, status: existing.status || 'new', createdAt: existing.createdAt, updatedAt: existing.updatedAt };
    }
  } else if (form.settings?.limitOneResponse) {
    const existingAnon = await col('tmt_form_responses').findOne({ formId: form._id, ipHash: ipHashForForm(req, form._id) });
    if (existingAnon) myResponse = { id: existingAnon._id, createdAt: existingAnon.createdAt };
  }

  const outForm = canEdit ? form : formValidator.stripCorrectAnswers(form);
  res.json({
    ...listForm(form, a, uid),
    settings: outForm.settings || {},
    questions: outForm.questions || [],
    closedReason,
    myResponse,
  });
}));

apiRouter.post('/formlar', needWriter, guard.limit('form-yaz', 12, 60 * 60 * 1000, 'user'), wrap(async (req, res) => {
  const a = await access(req);
  const content = await getContent();
  const data = formValidator.sanitizeForm(req.body, { categories: content.wikiCategories || [], isAdmin: a.admin });
  const now = new Date();
  const me = publicUser(req.user);
  const doc = {
    _id: crypto.randomUUID(),
    ...data,
    pinned: !!data.pinned,
    authorId: me.id,
    authorName: me.name,
    createdAt: now,
    updatedAt: now,
    responseCount: 0,
  };
  await col('tmt_forms').insertOne(doc);
  invalidateFormsCache();
  res.json({ ok: true, id: doc._id });
}));

apiRouter.put('/formlar/:id', needWriter, writeLimit, wrap(async (req, res) => {
  const a = await access(req);
  const form = await col('tmt_forms').findOne({ _id: str(req.params.id, 64) });
  if (!form) throw httpError(404, 'Form bulunamadı.');
  if (!a.admin && form.authorId !== String(req.user.discordId)) throw httpError(403, 'Bu formu düzenleme yetkin yok.');
  const content = await getContent();
  const data = formValidator.sanitizeForm(req.body, { categories: content.wikiCategories || [], isAdmin: a.admin });
  if (data.pinned === undefined) delete data.pinned;
  await col('tmt_forms').updateOne(
    { _id: form._id },
    { $set: { ...data, updatedAt: new Date(), lastEditorId: String(req.user.discordId) } },
  );
  invalidateFormsCache();
  res.json({ ok: true, id: form._id });
}));

apiRouter.delete('/formlar/:id', needWriter, writeLimit, wrap(async (req, res) => {
  const a = await access(req);
  const form = await col('tmt_forms').findOne({ _id: str(req.params.id, 64) });
  if (!form) throw httpError(404, 'Form bulunamadı.');
  if (!a.admin && form.authorId !== String(req.user.discordId)) throw httpError(403, 'Bu formu silme yetkin yok.');
  await col('tmt_forms').deleteOne({ _id: form._id });
  await col('tmt_form_responses').deleteMany({ formId: form._id });
  invalidateFormsCache();
  res.json({ ok: true });
}));

apiRouter.post('/formlar/:id/gonder',
  guard.limit('form-gonder', 8, 10 * 60 * 1000, 'user'),
  wrap(async (req, res) => {
    const a = await access(req);
    const form = await col('tmt_forms').findOne({ _id: str(req.params.id, 64) });
    if (!form || form.status !== 'published') throw httpError(404, 'Form bulunamadı veya yayında değil.');
    if (form.acceptingResponses === false) throw httpError(400, 'Bu form artık yeni yanıt kabul etmiyor.');
    if (form.settings?.closeAt && new Date(form.settings.closeAt).getTime() <= Date.now()) {
      throw httpError(400, 'Bu formun son doldurma süresi doldu.');
    }

    const requireLogin = form.settings?.requireLogin !== false;
    if (requireLogin && !a.loggedIn) throw httpError(401, 'Bu formu doldurmak için Discord hesabınla giriş yapmalısın.');
    if (a.loggedIn && a.banned) throw httpError(403, `Hesabın TMT sitesinde kısıtlandı${a.banReason ? `: ${a.banReason}` : '.'}`);

    const uid = a.loggedIn ? String(req.user.discordId) : null;
    const ipHash = ipHashForForm(req, form._id);

    let existing = null;
    if (form.settings?.limitOneResponse || form.settings?.allowEditResponse) {
      existing = uid
        ? await col('tmt_form_responses').findOne({ formId: form._id, userId: uid }, { sort: { createdAt: -1 } })
        : await col('tmt_form_responses').findOne({ formId: form._id, ipHash });
    }

    const canUpdateExisting = Boolean(existing && uid && form.settings?.allowEditResponse);
    if (existing && form.settings?.limitOneResponse && !canUpdateExisting) {
      throw httpError(409, 'Bu formu daha önce doldurdun (kişi başı 1 yanıt).');
    }
    if (!canUpdateExisting && form.settings?.maxResponses && (form.responseCount || 0) >= form.settings.maxResponses) {
      throw httpError(400, 'Bu form maksimum yanıt kotasına ulaştı.');
    }

    const { answers, score, grading } = formValidator.validateAndGradeSubmission(form, req.body?.answers);
    const now = new Date();
    const me = a.loggedIn ? publicUser(req.user) : null;

    if (canUpdateExisting) {
      const updatedUserName = me?.name || existing.userName;
      const updatedAvatar = me?.avatar || existing.avatar;
      await col('tmt_form_responses').updateOne(
        { _id: existing._id },
        { $set: { answers, score, updatedAt: now, userName: updatedUserName, avatar: updatedAvatar } },
      );
      discord.sendFormResponseNotification({
        form,
        response: { ...existing, userName: updatedUserName, avatar: updatedAvatar, robloxName: req.user?.robloxUsername || existing.robloxName || null, answers, score, updatedAt: now },
        updated: true,
        siteOrigin: origin(req),
        responseCount: form.responseCount || 1,
      }).catch(() => {});
      discord.sendFormReceiptDm({ form, response: existing, updated: true, siteOrigin: origin(req) }).catch(() => {});
      return res.json({
        ok: true,
        id: existing._id,
        updated: true,
        confirmationMessage: form.settings?.confirmationMessage || 'Yanıtınız güncellendi.',
        score: form.settings?.showScoreAfterSubmit ? score : null,
        grading: form.settings?.showScoreAfterSubmit ? grading : null,
      });
    }

    const doc = {
      _id: crypto.randomUUID(),
      formId: form._id,
      userId: me ? me.id : null,
      userName: me ? me.name : 'Anonim Katılımcı',
      avatar: me ? me.avatar : null,
      robloxName: req.user?.robloxUsername || null,
      ipHash,
      answers,
      score,
      status: 'new',
      reviewNote: '',
      createdAt: now,
      updatedAt: now,
    };
    await col('tmt_form_responses').insertOne(doc);
    await col('tmt_forms').updateOne({ _id: form._id }, { $inc: { responseCount: 1 } });
    invalidateFormsCache();

    discord.sendFormResponseNotification({
      form,
      response: doc,
      updated: false,
      siteOrigin: origin(req),
      responseCount: (form.responseCount || 0) + 1,
    }).catch(() => {});
    discord.sendFormReceiptDm({ form, response: doc, siteOrigin: origin(req) }).catch(() => {});

    res.json({
      ok: true,
      id: doc._id,
      updated: false,
      confirmationMessage: form.settings?.confirmationMessage || 'Yanıtınız kaydedildi. Teşekkürler!',
      score: form.settings?.showScoreAfterSubmit ? score : null,
      grading: form.settings?.showScoreAfterSubmit ? grading : null,
    });
  }));

// ── Değerlendirilmeyi bekleyen yanıtlar için 6 saatte bir yetkili hatırlatması ─
const PENDING_REMINDER_MS = 6 * 60 * 60 * 1000;
const PENDING_MIN_AGE_MS = 2 * 60 * 60 * 1000;
async function runPendingFormReminder() {
  try {
    const meta = col('tmt_meta');
    const last = await meta.findOne({ _id: 'formPendingReminder' }).catch(() => null);
    if (last && Date.now() - new Date(last.at).getTime() < PENDING_REMINDER_MS - 60000) return;
    const cutoff = new Date(Date.now() - PENDING_MIN_AGE_MS);
    const groups = await col('tmt_form_responses').aggregate([
      { $match: { $or: [{ status: 'new' }, { status: { $exists: false } }], createdAt: { $lt: cutoff } } },
      { $group: { _id: '$formId', count: { $sum: 1 }, oldest: { $min: '$createdAt' } } },
      { $sort: { oldest: 1 } },
    ]).toArray();
    await meta.updateOne({ _id: 'formPendingReminder' }, { $set: { at: new Date() } }, { upsert: true });
    if (!groups.length) return;
    const forms = await col('tmt_forms').find({ _id: { $in: groups.map((g) => g._id) } }, { projection: { title: 1 } }).toArray();
    const titles = new Map(forms.map((f) => [f._id, f.title]));
    const items = groups.filter((g) => titles.has(g._id)).map((g) => ({ formId: g._id, title: titles.get(g._id), count: g.count, oldest: g.oldest }));
    await discord.sendPendingReviewReminder(items, `https://${HOSTS[0] || 'tmt.my.to'}`);
  } catch (err) {
    console.warn('[TMTSite] Bekleyen form hatırlatması hatası:', err.message);
  }
}
setTimeout(() => {
  runPendingFormReminder();
  setInterval(runPendingFormReminder, 60 * 60 * 1000).unref?.();
}, 5 * 60 * 1000).unref?.();

apiRouter.get('/formlar/:id/yanitlar', needWriter, readLimit, wrap(async (req, res) => {
  const formId = str(req.params.id, 64);
  const [a, form, responses] = await Promise.all([
    access(req),
    col('tmt_forms').findOne({ _id: formId }),
    col('tmt_form_responses').find({ formId }).sort({ createdAt: -1 }).limit(500).toArray(),
  ]);
  if (!form) throw httpError(404, 'Form bulunamadı.');
  if (!a.admin && form.authorId !== String(req.user.discordId)) throw httpError(403, 'Bu formun yanıtlarını görme yetkin yok.');

  const analytics = formValidator.buildFormAnalytics(form, responses);
  res.json({
    form: {
      ...listForm(form, a, String(req.user.discordId)),
      settings: form.settings || {},
      questions: form.questions || [],
    },
    analytics,
    responses: responses.map((r) => ({
      id: r._id,
      userId: r.userId,
      userName: r.userName,
      avatar: r.avatar,
      robloxName: r.robloxName || null,
      answers: r.answers || {},
      score: r.score || null,
      status: r.status || 'new',
      reviewNote: r.reviewNote || '',
      createdAt: r.createdAt,
      updatedAt: r.updatedAt,
    })),
  });
}));

apiRouter.patch('/formlar/:id/yanitlar/:rid', needWriter, writeLimit, wrap(async (req, res) => {
  const a = await access(req);
  const form = await col('tmt_forms').findOne({ _id: str(req.params.id, 64) });
  if (!form) throw httpError(404, 'Form bulunamadı.');
  if (!a.admin && form.authorId !== String(req.user.discordId)) throw httpError(403, 'Bu yanıtı inceleme yetkin yok.');
  const { status, reviewNote } = formValidator.sanitizeReviewUpdate(req.body);
  const rid = str(req.params.rid, 64);
  const before = await col('tmt_form_responses').findOne({ _id: rid, formId: form._id });
  if (!before) throw httpError(404, 'Yanıt bulunamadı.');
  const reviewerId = String(req.user.discordId);
  await col('tmt_form_responses').updateOne(
    { _id: rid, formId: form._id },
    { $set: { status, reviewNote, reviewedBy: reviewerId, reviewedAt: new Date() } },
  );

  // Durum ya da not değiştiyse yanıtlayana DM, kanala "kim değerlendirdi" bilgisi.
  const changed = (before.status || 'new') !== status || (before.reviewNote || '') !== reviewNote;
  let notified = null;
  if (changed && status !== 'new') {
    notified = await discord.sendFormReviewNotifications({
      form, response: before, status, reviewNote, reviewerId, siteOrigin: origin(req),
    }).catch(() => null);
    if (notified) {
      await col('tmt_form_responses').updateOne(
        { _id: rid },
        { $set: { notifiedStatus: status, notifiedAt: new Date(), dmDelivered: !!notified.dm } },
      ).catch(() => {});
    }
  }
  res.json({ ok: true, status, reviewNote, dmSent: notified ? !!notified.dm : false });
}));

apiRouter.delete('/formlar/:id/yanitlar/:rid', needWriter, writeLimit, wrap(async (req, res) => {
  const a = await access(req);
  const form = await col('tmt_forms').findOne({ _id: str(req.params.id, 64) });
  if (!form) throw httpError(404, 'Form bulunamadı.');
  if (!a.admin && form.authorId !== String(req.user.discordId)) throw httpError(403, 'Bu yanıtı silme yetkin yok.');
  const del = await col('tmt_form_responses').deleteOne({ _id: str(req.params.rid, 64), formId: form._id });
  if (!del.deletedCount) throw httpError(404, 'Yanıt bulunamadı.');
  await col('tmt_forms').updateOne({ _id: form._id, responseCount: { $gt: 0 } }, { $inc: { responseCount: -1 } });
  invalidateFormsCache();
  res.json({ ok: true });
}));

// ── Canlı destek (TMT Discord ticket sistemiyle ortak) ───────────────────
const SUPPORT_CATEGORIES = {
  discord: { key: 'genel', label: 'Discord Destek' },
  oyun: { key: 'oyun', label: 'Oyun Destek' },
  ban: { key: 'ban', label: 'Ban Affı' },
  transfer: { key: 'transfer', label: 'Transfer Başvurusu' },
};

function readyClient() {
  try {
    const c = require('../../bot/discordClient').getDiscordClient();
    return c && c.isReady() ? c : null;
  } catch (_) {
    return null;
  }
}
function needClient() {
  const c = readyClient();
  if (!c) throw httpError(503, 'Canlı destek şu an bakımda. Discord sunucumuzdaki destek panelinden ticket açabilirsin.');
  return c;
}

async function ownTicket(req) {
  const a = await access(req);
  const Ticket = require('../../models/Ticket');
  const ticket = await Ticket.findOne({ ticketId: str(req.params.id, 40) });
  if (!ticket || String(ticket.guildId) !== String(config.TMT_GUILD_ID)) throw httpError(404, 'Talep bulunamadı.');
  if (ticket.userId !== String(req.user.discordId) && !a.admin) throw httpError(404, 'Talep bulunamadı.');
  return ticket;
}

// Bu kopya Discord'a bağlı değilse canlı destek isteklerini bağlı olan kopyaya ilet.
const proxyToGateway = wrap(async (req, res, next) => {
  if (req.tmtInternal || readyClient()) return next();
  const a = await access(req);
  if (!a.loggedIn) return next(); // needLogin kendi hatasını versin
  const target = await require('../../bot/services/gatewayLock').ownerUrl().catch(() => null);
  const key = target && await internalKey().catch(() => null);
  if (!target || !key) return next();
  const [fullPath, query] = req.originalUrl.split('?');
  const apiPath = fullPath.slice(fullPath.indexOf('/api/') + 4); // ör. /destek/TMT-1/mesajlar
  const qs = query ? `?${query}` : '';
  const hasBody = !['GET', 'HEAD'].includes(req.method);
  let r;
  try {
    r = await fetch(`${target}${PATH_PREFIX}/api${apiPath}${qs}`, {
      method: req.method,
      headers: {
        'content-type': 'application/json',
        'x-tmt-internal': key,
        'x-tmt-user': String(req.user.discordId),
        'x-tmt-user-name': encodeURIComponent(req.user.discordUsername || ''),
        'x-tmt-user-avatar': req.user.discordAvatar || '',
        'user-agent': 'tmt-site-internal',
      },
      body: hasBody ? JSON.stringify(req.body || {}) : undefined,
      signal: AbortSignal.timeout(15000),
    });
  } catch (err) {
    console.warn('[TMTSite] canlı destek iletimi başarısız:', err.message);
    return next();
  }
  const text = await r.text();
  res.status(r.status).type('json').send(text);
});
apiRouter.use(['/destek', '/yonetim/destek'], proxyToGateway);

apiRouter.get('/destek', needLogin, readLimit, wrap(async (req, res) => {
  const Ticket = require('../../models/Ticket');
  const list = (await Ticket.find({ userId: String(req.user.discordId), guildId: String(config.TMT_GUILD_ID) })) || [];
  list.sort((x, y) => new Date(y.createdAt) - new Date(x.createdAt));
  res.json({
    available: !!readyClient(),
    tickets: list.slice(0, 20).map((t) => ({ id: t.ticketId, subject: t.subject, category: t.category, status: t.status, createdAt: t.createdAt })),
  });
}));

// Ticket açmadan önce TMT kapanan ticket havuzu destekli AI ön inceleme
apiRouter.post('/destek/on-inceleme', needLogin,
  guard.limit('destek-ai', 10, 5 * 60 * 1000, 'user'),
  wrap(async (req, res) => {
    const category = str(req.body?.category, 30) || 'genel';
    const subject = str(req.body?.subject, 120);
    const description = str(req.body?.description, 1000);
    const question = str(req.body?.question, 800) || `${subject} ${description}`.trim();
    if (question.length < 3) throw httpError(400, 'Ön inceleme için konu veya kısa bir soru yaz.');
    const { answerTmtPreTicketQuestion } = require('../services/ticketStaffAIService');
    const result = await answerTmtPreTicketQuestion({ category, subject, description, question, mode: 'assist' });
    res.json({ ok: true, answer: result.answer, matchedExamples: result.matchedExamples || 0 });
  }));

apiRouter.post('/destek', needLogin,
  guard.limit('destek-ac', 2, 10 * 60 * 1000, 'user'),
  guard.limit('destek-ac-gun', 5, 24 * 60 * 60 * 1000, 'user'),
  wrap(async (req, res) => {
    const client = needClient();
    const cat = SUPPORT_CATEGORIES[req.body?.category];
    if (!cat) throw httpError(400, 'Bir kategori seç.');
    const subject = str(req.body?.subject, 100);
    const description = str(req.body?.description, 1500);
    if (subject.length < 3) throw httpError(400, 'Konu en az 3 karakter olmalı.');
    if (description.length < 10) throw httpError(400, 'Açıklama en az 10 karakter olmalı.');

    const Ticket = require('../../models/Ticket');
    const userId = String(req.user.discordId);
    const open = await Ticket.findOne({ userId, guildId: String(config.TMT_GUILD_ID), status: 'open' });
    if (open) return res.status(409).json({ error: 'Zaten açık bir talebin var.', ticketId: open.ticketId });

    const { ChannelType, PermissionFlagsBits } = require('discord.js');
    const tmt = require('../../bot/services/tmtTicketConfig');
    const guild = await client.guilds.fetch(config.TMT_GUILD_ID);
    await guild.roles.fetch().catch(() => {});
    const member = await guild.members.fetch(userId).catch(() => null);
    const USER_ALLOW = [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.ReadMessageHistory, PermissionFlagsBits.AttachFiles, PermissionFlagsBits.EmbedLinks];
    const overwrites = [
      { id: guild.id, deny: [PermissionFlagsBits.ViewChannel] },
      { id: client.user.id, allow: [...USER_ALLOW, PermissionFlagsBits.ManageChannels, PermissionFlagsBits.ManageMessages] },
      ...(member ? [{ id: userId, allow: USER_ALLOW }] : []),
      ...tmt.buildStaffOverwrites(guild, cat.key),
    ];
    const parentId = await tmt.resolveTicketParent(guild);
    const { generateTicketId, buildTicketChannelName } = require('../../utils/ticketId');
    const me = publicUser(req.user);
    const ticketId = generateTicketId();
    const channelName = buildTicketChannelName({
      username: member?.user?.username || req.user?.discordUsername || me.name,
      displayName: me.name,
      userId,
    });
    const channel = await guild.channels.create({
      name: channelName,
      type: ChannelType.GuildText,
      parent: parentId || undefined,
      topic: `🎫 TMT Destek Talebi: #${ticketId} — ${member?.user?.username || me.name} (${userId})`,
      permissionOverwrites: overwrites,
    });

    const ticket = new Ticket({
      ticketId, userId, userName: member?.user?.username || me.name, category: cat.key, subject, description,
      priority: cat.key === 'ban' ? 'high' : 'medium', channelId: channel.id, channelName: channel.name, guildId: String(config.TMT_GUILD_ID),
      source: 'tmt_site', createdAt: new Date(),
    });
    await ticket.save();

    try {
      const { sendTicketPanels } = require('../../bot/services/ticketLifecycleService');
      await sendTicketPanels(ticket, channel, (t) => [tmt.buildTmtTicketPanel(t, guild)]);
    } catch (err) {
      console.error('[TMTSite] destek paneli gönderilemedi:', err.message);
    }
    channel.send({
      content: `🌐 Bu talep **TMT sitesinden** açıldı (${cat.label}).${member ? '' : ' Kullanıcı Discord sunucusunda değil;'} Buraya yazdığınız mesajlar sitede canlı görünür.`,
      allowedMentions: { parse: [] },
    }).catch(() => {});
    try {
      require('../../bot/services/ticketLog').logTicketCreated(ticket, { source: 'TMT Sitesi', ticketChannelId: channel.id, guildId: String(config.TMT_GUILD_ID) });
    } catch (_) {}
    res.json({ ok: true, ticketId });
  }));

const msgCache = new Map(); // channelId -> { at, messages }
apiRouter.get('/destek/:id/mesajlar', needLogin, guard.limit('destek-oku', 40, 60 * 1000, 'user'), wrap(async (req, res) => {
  const ticket = await ownTicket(req);
  const base = { id: ticket.ticketId, subject: ticket.subject, category: ticket.category, status: ticket.status, createdAt: ticket.createdAt, description: ticket.description };
  const client = readyClient();
  if (!client || !ticket.channelId) return res.json({ ...base, available: !!client, messages: [] });

  let entry = msgCache.get(ticket.channelId);
  if (!entry || Date.now() - entry.at > 2500) {
    const channel = await client.channels.fetch(ticket.channelId).catch(() => null);
    if (!channel) return res.json({ ...base, available: true, messages: [], channelGone: true });
    const fetched = await channel.messages.fetch({ limit: 100 }).catch(() => null);
    const siteIds = new Map((await col('tmt_support_msgs').find({ ticketId: ticket.ticketId }).toArray()).map((m) => [m._id, m]));
    const messages = [];
    for (const m of [...(fetched?.values() || [])].reverse()) {
      const site = siteIds.get(m.id);
      if (site) {
        messages.push({ id: m.id, kind: 'user', name: site.userName, avatar: site.avatar, text: site.text, at: m.createdAt, via: 'site' });
        continue;
      }
      const text = String(m.content || '').trim();
      const files = [...m.attachments.values()].map((f) => ({ name: f.name, url: f.url, image: /^image\//.test(f.contentType || '') }));
      const embedText = m.embeds.map((e) => [e.title, e.description].filter(Boolean).join('\n')).filter(Boolean).join('\n\n');
      if (!text && !files.length && !embedText) continue; // panel vb.
      if (m.author.id === client.user.id) {
        messages.push({ id: m.id, kind: 'system', text: text || embedText, at: m.createdAt });
      } else {
        messages.push({
          id: m.id,
          kind: m.author.id === ticket.userId ? 'user' : 'staff',
          name: m.member?.displayName || m.author.globalName || m.author.username,
          avatar: m.author.displayAvatarURL({ size: 64 }),
          text: text || embedText, files, at: m.createdAt, via: 'discord',
        });
      }
    }
    entry = { at: Date.now(), messages };
    msgCache.set(ticket.channelId, entry);
    if (msgCache.size > 2000) msgCache.clear();
  }
  res.json({ ...base, available: true, messages: entry.messages });
}));

apiRouter.post('/destek/:id/mesaj', needLogin,
  guard.limit('destek-yaz', 8, 20 * 1000, 'user'),
  guard.limit('destek-yaz-gun', 300, 24 * 60 * 60 * 1000, 'user'),
  wrap(async (req, res) => {
    const ticket = await ownTicket(req);
    if (ticket.status !== 'open') throw httpError(400, 'Bu talep kapatılmış.');
    const text = str(req.body?.text, 1500);
    if (!text) throw httpError(400, 'Mesaj boş olamaz.');
    const client = needClient();
    const channel = await client.channels.fetch(ticket.channelId).catch(() => null);
    if (!channel) throw httpError(410, 'Talep kanalı bulunamadı.');
    const me = publicUser(req.user);
    const sent = await channel.send({ content: `🌐 **${me.name.replace(/[*_`~|>]/g, '')}** (site):\n${text}`, allowedMentions: { parse: [] } });
    await col('tmt_support_msgs').insertOne({ _id: sent.id, ticketId: ticket.ticketId, userId: me.id, userName: me.name, avatar: me.avatar, text, at: new Date() });
    msgCache.delete(ticket.channelId);
    res.json({ ok: true });
  }));

// ── Yönetim paneli ────────────────────────────────────────────────────────
const admin = express.Router();
apiRouter.use('/yonetim', needAdmin, admin);

admin.put('/icerik', guard.limit('icerik', 20, 60 * 1000, 'user'), wrap(async (req, res) => {
  const data = sanitizeContent(req.body || {});
  await col('tmt_site_content').updateOne(
    { _id: 'main' },
    { $set: { data, updatedAt: new Date(), updatedBy: String(req.user.discordId) } },
    { upsert: true },
  );
  contentCache = null;
  res.json({ ok: true, content: data });
}));

admin.get('/raporlar', wrap(async (req, res) => {
  res.json(await col('tmt_site_reports').find({ resolved: false }).sort({ createdAt: -1 }).limit(100).toArray());
}));
admin.post('/raporlar/:id/coz', wrap(async (req, res) => {
  await col('tmt_site_reports').updateOne({ _id: str(req.params.id, 64) }, { $set: { resolved: true, resolvedBy: String(req.user.discordId), resolvedAt: new Date() } });
  res.json({ ok: true });
}));

admin.get('/yorumlar', wrap(async (req, res) => {
  const list = await col('tmt_wiki_comments').find({}).sort({ createdAt: -1 }).limit(100).toArray();
  res.json(list.map((c) => ({ id: c._id, postId: c.postId, userId: c.userId, userName: c.userName, text: c.text, createdAt: c.createdAt })));
}));

admin.get('/yetkiler', wrap(async (req, res) => {
  const [roles, bans] = await Promise.all([
    col('tmt_site_roles').find({}).toArray(),
    col('tmt_site_bans').find({}).toArray(),
  ]);
  const ids = [...new Set([...roles, ...bans].map((r) => r._id))];
  const profiles = new Map((await col('tmt_profiles').find({ _id: { $in: ids } }).toArray()).map((p) => [p._id, p]));
  const withName = (r) => ({ ...r, id: r._id, name: profiles.get(r._id)?.name || null, avatar: profiles.get(r._id)?.avatar || null });
  res.json({ roles: roles.map(withName), bans: bans.map(withName) });
}));
admin.post('/yetkiler', wrap(async (req, res) => {
  const id = digits(req.body?.discordId);
  const role = oneOf(req.body?.role, ['admin', 'writer'], null);
  if (!id || !role) throw httpError(400, 'Discord ID ve yetki seç.');
  await col('tmt_site_roles').updateOne({ _id: id }, { $set: { role, by: String(req.user.discordId), at: new Date() } }, { upsert: true });
  res.json({ ok: true });
}));
admin.delete('/yetkiler/:id', wrap(async (req, res) => {
  await col('tmt_site_roles').deleteOne({ _id: digits(req.params.id) });
  res.json({ ok: true });
}));
admin.post('/ban', wrap(async (req, res) => {
  const id = digits(req.body?.discordId);
  if (!id) throw httpError(400, 'Discord ID gerekli.');
  if (isEnvAdmin(id)) throw httpError(400, 'Yöneticiler kısıtlanamaz.');
  await col('tmt_site_bans').updateOne({ _id: id }, { $set: { reason: str(req.body?.reason, 200), by: String(req.user.discordId), at: new Date() } }, { upsert: true });
  res.json({ ok: true });
}));
admin.delete('/ban/:id', wrap(async (req, res) => {
  await col('tmt_site_bans').deleteOne({ _id: digits(req.params.id) });
  res.json({ ok: true });
}));

admin.get('/destek', wrap(async (req, res) => {
  const Ticket = require('../../models/Ticket');
  const list = (await Ticket.find({ guildId: String(config.TMT_GUILD_ID), status: 'open' })) || [];
  list.sort((x, y) => new Date(y.createdAt) - new Date(x.createdAt));
  res.json(list.slice(0, 100).map((t) => ({
    id: t.ticketId, subject: t.subject, category: t.category, userId: t.userId, userName: t.userName,
    createdAt: t.createdAt, source: t.source || 'discord', channelId: t.channelId,
  })));
}));

// ── Ticket arşivi: kapanan / kanalı silinen tüm TMT ticketleri ve transferler ──
admin.get('/arsiv', wrap(async (req, res) => {
  const filter = {};
  const tur = oneOf(str(req.query.tur, 20), ['transfer', 'destek', ''], '');
  if (tur === 'transfer') filter.category = { $regex: 'transfer', $options: 'i' };
  else if (tur === 'destek') filter.category = { $not: /transfer/i };
  const durum = oneOf(str(req.query.durum, 20), ['kapali', 'acik', ''], '');
  if (durum === 'kapali') filter.status = 'closed';
  else if (durum === 'acik') filter.status = { $ne: 'closed' };
  const q = str(req.query.q, 60);
  if (q) {
    const rx = { $regex: escapeRegex(q), $options: 'i' };
    filter.$or = [{ _id: rx }, { subject: rx }, { userName: rx }, { claimedByName: rx }, { closedByName: rx }, { closeReason: rx }, { userId: q }];
  }
  const page = Math.max(0, Math.min(500, parseInt(req.query.sayfa, 10) || 0));
  const PER = 30;
  const c = col('tmt_ticket_archive');
  const [items, total] = await Promise.all([
    c.find(filter).sort({ closedAt: -1, lastActivityAt: -1, createdAt: -1 }).skip(page * PER).limit(PER).toArray(),
    c.countDocuments(filter),
  ]);
  res.json({
    total, page, perPage: PER,
    items: items.map((t) => ({
      id: t._id, subject: t.subject, category: t.category, status: t.status, source: t.source,
      userId: t.userId, userName: t.userName, claimedByName: t.claimedByName, closedByName: t.closedByName,
      closeReason: t.closeReason, ratingScore: t.ratingScore, createdAt: t.createdAt, closedAt: t.closedAt,
      lastActivityAt: t.lastActivityAt, channelDeleted: !!t.channelDeleted, noHistory: !!t.noHistory,
    })),
  });
}));

admin.get('/arsiv/:id', wrap(async (req, res) => {
  const id = str(req.params.id, 64);
  const t = await col('tmt_ticket_archive').findOne({ _id: id });
  if (!t) throw httpError(404, 'Arşiv kaydı bulunamadı.');
  const messages = await col('tmt_ticket_archive_msgs').find({ ticketId: id }).sort({ at: 1 }).limit(3000).toArray();
  res.json({
    id: t._id, subject: t.subject, description: t.description, category: t.category, status: t.status, source: t.source,
    userId: t.userId, userName: t.userName, claimedBy: t.claimedBy, claimedByName: t.claimedByName,
    closedBy: t.closedBy, closedByName: t.closedByName, closeReason: t.closeReason,
    ratingScore: t.ratingScore, ratingNote: t.ratingNote, createdAt: t.createdAt, closedAt: t.closedAt,
    channelName: t.channelName, channelDeleted: !!t.channelDeleted,
    messages: messages.map((m) => ({
      id: m._id, at: m.at, authorId: m.authorId, authorName: m.authorName, avatar: m.avatar,
      bot: !!m.bot || !!m.webhook, content: m.content, attachments: m.attachments || [],
    })),
  });
}));

// ── Tören aktarma: TMT oyununa girenleri açılış töreni alanına aktarma aç / kapa ──
admin.get('/toren-aktarim', wrap(async (req, res) => {
  res.json({ aktif: require('../../bot/services/tmtMadalyaService').torenAktarimAktif() });
}));
admin.post('/toren-aktarim', wrap(async (req, res) => {
  const svc = require('../../bot/services/tmtMadalyaService');
  await svc.torenAktarimAyarla(req.body?.aktif === true, req.tmtUser?.id || '');
  res.json({ aktif: svc.torenAktarimAktif() });
}));

// ── Açılış Töreni Bilgilendirme: DM gönderimi, RSVP grafikleri ve kişi kişi sonuçlar ──
admin.get('/acilis-toreni', wrap(async (req, res) => {
  const openingSvc = require('../../bot/services/tmtOpeningCeremonyService');
  const report = await openingSvc.getOpeningCeremonyReport();
  res.json(report);
}));

admin.post('/acilis-toreni/gonder', wrap(async (req, res) => {
  const openingSvc = require('../../bot/services/tmtOpeningCeremonyService');
  const client = require('../../bot/discordClient').getDiscordClient();
  const onlyMissing = req.body?.onlyMissing !== false;
  const segment = oneOf(str(req.body?.segment, 20), ['all', 'tmt_yk', 'transfer', 'normal'], 'all');
  const result = await openingSvc.sendOpeningCeremonyDms(client, { onlyMissing, segment });
  res.json(result);
}));

admin.post('/acilis-toreni/test', wrap(async (req, res) => {
  const openingSvc = require('../../bot/services/tmtOpeningCeremonyService');
  const client = require('../../bot/discordClient').getDiscordClient();
  const segment = oneOf(str(req.body?.segment, 20), ['tmt_yk', 'transfer', 'normal'], 'tmt_yk');
  const userId = req.tmtUser?.id;
  if (!userId) throw httpError(400, 'Kullanıcı kimliği bulunamadı.');
  const result = await openingSvc.sendTestOpeningDm(client, userId, segment);
  res.json(result);
}));

// Bot token doğrulamalı dahili tetikleyici (deployment sonrası otomatik DM başlatma ve durum kontrolü için)
function needBotBearer(req, res, next) {
  const auth = String(req.headers.authorization || '');
  const expected = `Bearer ${String(process.env.TOKEN || '')}`;
  if (!process.env.TOKEN || auth.length !== expected.length) return res.status(401).json({ error: 'Yetkisiz.' });
  try {
    if (!crypto.timingSafeEqual(Buffer.from(auth), Buffer.from(expected))) {
      return res.status(401).json({ error: 'Yetkisiz.' });
    }
  } catch (_) {
    return res.status(401).json({ error: 'Yetkisiz.' });
  }
  return next();
}

apiRouter.get('/internal/acilis-toreni', needBotBearer, wrap(async (req, res) => {
  const openingSvc = require('../../bot/services/tmtOpeningCeremonyService');
  const report = await openingSvc.getOpeningCeremonyReport();
  res.json({ summary: report.summary, bySegment: report.bySegment, job: report.job });
}));

apiRouter.post('/internal/acilis-toreni/gonder', needBotBearer, wrap(async (req, res) => {
  const openingSvc = require('../../bot/services/tmtOpeningCeremonyService');
  const client = require('../../bot/discordClient').getDiscordClient();
  const onlyMissing = req.body?.onlyMissing !== false;
  const segment = oneOf(str(req.body?.segment, 20), ['all', 'tmt_yk', 'transfer', 'normal'], 'all');
  const result = await openingSvc.sendOpeningCeremonyDms(client, { onlyMissing, segment });
  res.json(result);
}));

// ── Oyundan Sonra Bilgilendirme (Yarın Etkinlik + Açılış Töreni Yıldız & Yorum) ──
admin.get('/oyun-sonrasi', wrap(async (req, res) => {
  const postSvc = require('../../bot/services/tmtPostGameService');
  const report = await postSvc.getPostGameReport();
  res.json(report);
}));

admin.post('/oyun-sonrasi/gonder', wrap(async (req, res) => {
  const postSvc = require('../../bot/services/tmtPostGameService');
  const client = require('../../bot/discordClient').getDiscordClient();
  const onlyMissing = req.body?.onlyMissing !== false;
  const segment = oneOf(str(req.body?.segment, 20), ['all', 'tmt_yk', 'transfer', 'normal'], 'all');
  const result = await postSvc.sendPostGameDms(client, { onlyMissing, segment });
  res.json(result);
}));

admin.post('/oyun-sonrasi/test', wrap(async (req, res) => {
  const postSvc = require('../../bot/services/tmtPostGameService');
  const client = require('../../bot/discordClient').getDiscordClient();
  const userId = req.tmtUser?.id;
  if (!userId) throw httpError(400, 'Kullanıcı kimliği bulunamadı.');
  const result = await postSvc.sendTestPostGameDm(client, userId);
  res.json(result);
}));

apiRouter.get('/internal/oyun-sonrasi', needBotBearer, wrap(async (req, res) => {
  const postSvc = require('../../bot/services/tmtPostGameService');
  const report = await postSvc.getPostGameReport();
  res.json({ summary: report.summary, starDist: report.starDist, commentsCount: report.comments.length, job: report.job });
}));

apiRouter.post('/internal/oyun-sonrasi/gonder', needBotBearer, wrap(async (req, res) => {
  const postSvc = require('../../bot/services/tmtPostGameService');
  const client = require('../../bot/discordClient').getDiscordClient();
  const onlyMissing = req.body?.onlyMissing !== false;
  const segment = oneOf(str(req.body?.segment, 20), ['all', 'tmt_yk', 'transfer', 'normal'], 'all');
  const result = await postSvc.sendPostGameDms(client, { onlyMissing, segment });
  res.json(result);
}));

apiRouter.use((req, res) => res.status(404).json({ error: 'Bulunamadı.' }));

// ── Sayfalar: tek HTML, istemci tarafı yönlendirme ─────────────────────────
// Discord/WhatsApp/X önizlemeleri için her sayfaya özel og etiketleri basılır.
const ogCard = require('../services/tmtOgCard');
const legal = require('../services/tmtLegal');
const THEME_COLOR = '#c46fc0';

let indexTemplate = null;
function loadTemplate() {
  if (!indexTemplate || process.env.NODE_ENV !== 'production') indexTemplate = fs.readFileSync(INDEX_FILE, 'utf8');
  return indexTemplate;
}

const attr = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const oneLine = (s, max) => {
  const t = String(s || '').replace(/[#*_>`~\[\]()!|-]+/g, ' ').replace(/\s+/g, ' ').trim();
  return t.length > max ? `${t.slice(0, max - 1).trimEnd()}…` : t;
};

const hostOrigin = (req) => `${req.protocol}://${req.get('host')}`;
const origin = (req) => `${hostOrigin(req)}${req.tmtBase || ''}`;

async function pageMeta(req) {
  const o = origin(req);
  const p = req.path.replace(/\/+$/, '') || '/';
  const banner = `${hostOrigin(req)}/public/tmt/og-banner.jpg`;
  const m = { title: 'TMT', siteName: 'TMT', description: '', image: banner, type: 'website', url: `${o}${p === '/' ? '/' : p}` };
  const content = await getContent().catch(() => DEFAULT_CONTENT);

  let mm;
  if (p === '/') {
    m.title = `TMT — ${content.hero?.title || 'Yeni evimiz, yeni TMT.'}`;
    m.description = content.hero?.subtitle || '';
  } else if (p === '/ozel-wiki' || p.startsWith('/ozel-wiki/')) {
    m.title = 'TMT Özel Wiki';
    m.siteName = 'TMT Özel Wiki';
    m.description = 'Yetkili rütbe aralıklarına özel TMT bilgilendirme ve doküman arşivi.';
  } else if (p === '/wiki') {
    m.title = 'TMT Wiki';
    m.siteName = 'TMT Wiki';
    m.description = 'TMT topluluğunun geçmişi, branşları, birimleri ve departmanları. Topluluğun yazdığı TMT ansiklopedisi.';
  } else if ((mm = p.match(/^\/wiki\/([A-Za-z0-9_-]{1,64})$/)) && mm[1] !== 'yaz') {
    const post = await col('tmt_wiki_posts').findOne({ _id: mm[1], status: 'published' }, { projection: { content: 0 } }).catch(() => null);
    if (post) {
      m.title = post.title;
      m.siteName = `TMT Wiki${post.category ? ` · ${post.category}` : ''}`;
      m.description = post.summary || `${post.authorName || 'TMT'} tarafından yazıldı.`;
      m.image = `${o}/og/wiki/${encodeURIComponent(post._id)}.png?v=${new Date(post.updatedAt || 0).getTime().toString(36)}`;
      m.type = 'article';
      m.author = post.authorName || '';
    } else {
      m.title = 'TMT Wiki';
      m.siteName = 'TMT Wiki';
      m.description = 'Bu yazı bulunamadı veya henüz yayımlanmadı.';
    }
  } else if (p === '/formlar') {
    m.title = 'TMT Formlar';
    m.siteName = 'TMT Formlar';
    m.description = 'TMT topluluğu başvuruları, anketleri, etkinlik kayıtları ve bilgi sınavları.';
  } else if ((mm = p.match(/^\/formlar\/([A-Za-z0-9_-]{1,64})$/)) && mm[1] !== 'olustur') {
    const form = await col('tmt_forms').findOne({ _id: mm[1], status: 'published' }, { projection: { questions: 0 } }).catch(() => null);
    if (form) {
      m.title = form.title;
      m.siteName = `TMT Formlar${form.category ? ` · ${form.category}` : ''}`;
      m.description = form.description || `${form.authorName || 'TMT'} tarafından oluşturulan form.`;
      if (form.cover && /^https:\/\//.test(form.cover)) m.image = form.cover;
    } else {
      m.title = 'TMT Formlar';
      m.siteName = 'TMT Formlar';
      m.description = 'Bu form bulunamadı veya henüz yayımlanmadı.';
    }
  } else if ((mm = p.match(/^\/profil\/(\d{5,22})$/))) {
    const prof = await col('tmt_profiles').findOne({ _id: mm[1] }).catch(() => null);
    if (prof) {
      m.title = `${prof.name} — TMT Profili`;
      m.description = prof.bio || 'TMT topluluğunun bir üyesi.';
      m.image = `${o}/og/profil/${prof._id}.png?v=${oneLine(prof.avatar, 200).length.toString(36)}${String(prof.bio || '').length.toString(36)}`;
      m.type = 'profile';
    } else {
      m.title = 'TMT Profili';
      m.description = 'Bu kullanıcı TMT sitesine henüz giriş yapmamış.';
    }
  } else if (p.startsWith('/canli-destek')) {
    m.title = 'TMT Canlı Destek';
    m.description = "Sorunun mu var? Siteden canlı destek talebi aç, TMT ekibi Discord'daki talebinle aynı yerden sana yanıt versin.";
  } else if ((mm = p.match(/^\/yasal(?:\/([a-z0-9-]{1,40}))?$/))) {
    const doc = mm[1] ? legal.get(mm[1]) : null;
    m.title = doc ? `${doc.title} — TMT` : 'TMT Yasal Metinler';
    m.siteName = 'TMT Yasal';
    m.description = doc ? doc.summary : 'TMT hizmet şartları, gizlilik politikası, KVKK aydınlatma metni ve topluluk kuralları.';
  } else if (p === '/hesap') {
    m.title = 'Hesabım — TMT';
    m.description = 'Discord ve Roblox hesabınla TMT sitesine giriş yap.';
  } else if (p.startsWith('/yonetim')) {
    m.title = 'Yönetim — TMT';
    m.description = 'TMT site yönetim paneli.';
  }
  m.description = oneLine(m.description || content.hero?.subtitle || 'TMT — Roblox Türk askeri topluluğu.', 280);
  m.title = oneLine(m.title, 120) || 'TMT';
  return m;
}

function metaHtml(m) {
  const large = true;
  const tags = [
    `<meta name="description" content="${attr(m.description)}">`,
    `<meta name="theme-color" content="${THEME_COLOR}">`,
    `<meta property="og:type" content="${attr(m.type)}">`,
    `<meta property="og:site_name" content="${attr(m.siteName)}">`,
    `<meta property="og:title" content="${attr(m.title)}">`,
    `<meta property="og:description" content="${attr(m.description)}">`,
    `<meta property="og:url" content="${attr(m.url)}">`,
    `<meta property="og:image" content="${attr(m.image)}">`,
    `<meta property="og:image:width" content="1200">`,
    `<meta property="og:image:height" content="630">`,
    `<meta property="og:locale" content="tr_TR">`,
    `<meta name="twitter:card" content="${large ? 'summary_large_image' : 'summary'}">`,
    `<meta name="twitter:title" content="${attr(m.title)}">`,
    `<meta name="twitter:description" content="${attr(m.description)}">`,
    `<meta name="twitter:image" content="${attr(m.image)}">`,
  ];
  if (m.author) tags.push(`<meta property="article:author" content="${attr(m.author)}">`);
  return tags.join('\n  ');
}

// Dinamik önizleme görselleri
const ogLimit = guard.limit('og', 30, 60 * 1000);
function sendPng(res, buf) {
  res.set('Cache-Control', 'public, max-age=3600');
  res.type('png');
  res.end(buf);
}
function fallbackBanner(res) {
  res.set('Cache-Control', 'public, max-age=600');
  res.sendFile(path.join(__dirname, '..', 'public', 'tmt', 'og-banner.jpg'));
}

site.get('/og/wiki/:id.png', ogLimit, wrap(async (req, res) => {
  const post = await col('tmt_wiki_posts').findOne({ _id: str(req.params.id, 64), status: 'published' }, { projection: { content: 0 } });
  if (!post) return fallbackBanner(res);
  try {
    sendPng(res, await ogCard.renderWikiCard(post, { siteHost: req.get('host') }));
  } catch (e) {
    console.error('[TMTSite] og wiki:', e.message);
    fallbackBanner(res);
  }
}));

site.get('/og/profil/:id.png', ogLimit, wrap(async (req, res) => {
  const id = digits(req.params.id);
  const prof = id ? await col('tmt_profiles').findOne({ _id: id }) : null;
  if (!prof) return fallbackBanner(res);
  try {
    const [info, role] = await Promise.all([
      discord.getMemberInfo(id).catch(() => ({})),
      col('tmt_site_roles').findOne({ _id: id }).catch(() => null),
    ]);
    const siteRole = isEnvAdmin(id) || info.isAdmin ? 'admin' : (role?.role || (info.isWikiRole ? 'writer' : null));
    const roleLabel = siteRole === 'admin' ? 'TMT Yönetimi' : siteRole === 'writer' ? 'Wiki Yazarı' : (info.inGuild ? 'TMT Üyesi' : '');
    sendPng(res, await ogCard.renderProfileCard(prof, { roleLabel, siteHost: req.get('host') }));
  } catch (e) {
    console.error('[TMTSite] og profil:', e.message);
    fallbackBanner(res);
  }
}));

site.get('*', guard.limit('sayfa', 90, 60 * 1000), wrap(async (req, res) => {
  if (!req.accepts('html')) return res.status(404).end();
  const base = req.tmtBase || '';
  const m = await pageMeta(req).catch(() => ({ title: 'TMT', siteName: 'TMT', description: '', image: `${hostOrigin(req)}/public/tmt/og-banner.jpg`, type: 'website', url: origin(req) }));
  const html = loadTemplate()
    .replace(/%OG%/g, metaHtml(m))
    .replace(/%TITLE%/g, attr(m.title))
    .replace(/%BASE%/g, base)
    .replace(/%V%/g, ASSET_VERSION)
    .replace(/%DISCORD_GUILD%/g, String(config.TMT_GUILD_ID || ''));
  res.set('Cache-Control', 'no-cache');
  // res.send yerine res.end: ana sitenin og ara katmanı etiketleri ezmesin.
  res.status(200).type('html');
  res.end(html);
}));

site.use((req, res) => res.status(404).json({ error: 'Bulunamadı.' }));

// Hata yakalayıcı (TMT sitesine özel, ayrıntı sızdırmaz)
site.use((err, req, res, next) => { // eslint-disable-line no-unused-vars
  const status = err.status && err.status >= 400 && err.status < 600 ? err.status : 500;
  if (status >= 500 && status !== 503) console.error('[TMTSite]', req.method, req.path, err);
  res.status(status).json({ error: status === 500 ? 'Beklenmeyen bir hata oluştu.' : err.message });
});

module.exports = router;
module.exports.isTmtHost = isTmtHost;
module.exports.resolveLoginOrigin = resolveLoginOrigin;
module.exports.LOGIN_ORIGIN = LOGIN_ORIGIN;
