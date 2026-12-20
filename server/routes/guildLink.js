/**
 * Sunucuya özel hızlı doğrulama ve rol senkron sayfası (/baglan/tmt, /baglan/bem, /baglan/allied)
 * + Web doğrulama API uç noktaları (/api/roblox/verify/start, /api/roblox/verify/check, /api/verify/sync-roles)
 */
const express = require('express');
const axios = require('axios');
const router = express.Router();
const { BASE_URL, TMT_GUILD_ID, TARGET_GUILD_ID, ALLIED_GUILD_ID } = require('../../config');
const { resolveAuthOriginForRequest } = require('../services/tmtLoginOrigin');
const TMT_HOSTS = String(process.env.TMT_SITE_HOSTS || 'tmt.my.to').split(',').map((h) => h.trim().toLowerCase()).filter(Boolean);

const pendingWebBioCodes = new Map();

// Bekleyen doğrulama kodları MongoDB'de de saklanır: bot yeniden başlasa / başka kopyaya geçse de
// kullanıcının ürettiği kod 'süresi doldu' hatasına düşmez.
function pendingCol() {
  try {
    const db = require('mongoose').connection?.db;
    return db ? db.collection('web_verify_pending') : null;
  } catch (_) { return null; }
}
async function pendingGet(key) {
  const local = pendingWebBioCodes.get(key);
  if (local && local.expiresAt > Date.now()) return local;
  const col = pendingCol();
  if (!col) return null;
  const doc = await col.findOne({ _id: key }).catch(() => null);
  if (!doc || !(doc.expiresAt > Date.now())) return null;
  const { _id, ...v } = doc;
  pendingWebBioCodes.set(key, v);
  return v;
}
function pendingSet(key, value) {
  pendingWebBioCodes.set(key, value);
  const col = pendingCol();
  if (col) col.replaceOne({ _id: key }, { ...value, expireAtDate: new Date(value.expiresAt) }, { upsert: true }).catch(() => {});
}
function pendingDel(key) {
  pendingWebBioCodes.delete(key);
  const col = pendingCol();
  if (col) col.deleteOne({ _id: key }).catch(() => {});
}

function cleanupPending() {
  const now = Date.now();
  for (const [k, v] of pendingWebBioCodes) if (!v || v.expiresAt < now) pendingWebBioCodes.delete(k);
}

// Kullanıcıya ham hata (ör. "Request failed with status code 429") yerine anlaşılır mesaj
function friendlyError(err, fallback) {
  const status = err?.response?.status;
  if (status === 429) return 'Roblox şu an çok yoğun. Birkaç saniye bekleyip tekrar dene.';
  if (err?.code === 'ECONNABORTED' || /timeout/i.test(String(err?.message || ''))) return 'Roblox zamanında yanıt vermedi. Tekrar dene.';
  if (status >= 500) return 'Roblox servislerinde geçici bir sorun var. Biraz sonra tekrar dene.';
  return fallback || 'Beklenmeyen bir hata oluştu. Tekrar dene.';
}

// Geçici hatalarda (429/5xx/zaman aşımı) birkaç kez yeniden dener
async function robloxRequest(fn, tries = 3) {
  let lastErr;
  for (let i = 0; i < tries; i++) {
    try { return await fn(); } catch (err) {
      lastErr = err;
      const st = err?.response?.status;
      const transient = st === 429 || st >= 500 || !err?.response;
      if (!transient || i === tries - 1) break;
      await new Promise(r => setTimeout(r, 700 * (i + 1)));
    }
  }
  throw lastErr;
}

function cleanRobloxUsername(raw) {
  return String(raw || '').trim().replace(/^@+/, '');
}

const GUILD_META = {
  tmt: {
    key: 'tmt',
    title: 'TMT — Hızlı Doğrulama',
    subtitle: 'TMT | Turkish Armed Forces sunucusu için Discord ve Roblox hesabını bağla, rollerini saniyeler içinde al!',
    accent: '#dc143c',
    syncBody: { guild: 'tmt' },
    // TMT tamamen ayrı: Sentara paneline bağlantı yok, varsayılan en hızlı yöntem (tek tık Roblox girişi)
    standalone: true,
    badge: 'HIZLI DOĞRULAMA • TMT',
    defaultTab: 'oauth',
  },
  bem: {
    key: 'bem',
    title: 'BEM — Hızlı Doğrulama',
    subtitle: 'BEM sunucusu için Discord ve Roblox hesabını bağla, rütbe ve branş rollerini otomatik al!',
    accent: '#5865f2',
    syncBody: { guild: 'bem' },
  },
  allied: {
    key: 'allied',
    title: 'Müttefik Orduları — Hızlı Doğrulama',
    subtitle: 'Müttefik Orduları sunucusu için Discord ve Roblox hesabını bağla, grup rollerini senkronize et!',
    accent: '#00ff7f',
    syncBody: { guild: 'allied' },
  },
  eko: {
    key: 'tmt',
    title: 'Sentara — Hızlı Doğrulama',
    subtitle: 'Discord ve Roblox hesabını bağla, sunucu rollerini otomatik senkronize et!',
    accent: '#5865f2',
    syncBody: { guild: 'tmt' },
  },
};

function escapeHtml(s) {
  return String(s || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

// ── Backend API Endpoints for /baglan/:guild ────────────────────────────────
router.get('/api/me', async (req, res) => {
  res.set('Cache-Control', 'no-store');
  if (!req.user) {
    return res.status(401).json({ authenticated: false, error: 'Giriş yapılmadı.' });
  }
  try {
    const User = require('../../models/User');
    let dbUser = null;
    if (req.user._id) {
      dbUser = await User.findById(req.user._id).catch(() => null);
    }
    if (!dbUser && req.user.discordId) {
      dbUser = await User.findOne({ discordId: String(req.user.discordId) }).catch(() => null);
    }
    const u = dbUser || req.user;
    return res.json({
      authenticated: true,
      discordId: u.discordId ? String(u.discordId) : null,
      username: u.discordUsername || u.username || u.displayName || null,
      avatar: u.discordAvatar || u.avatar || null,
      robloxId: u.robloxId ? String(u.robloxId) : null,
      robloxUsername: u.robloxUsername || null,
      isAuthorized: Boolean(u.isAuthorized || u.robloxId),
    });
  } catch (err) {
    console.error('[baglan] /api/me:', err?.message);
    return res.json({
      authenticated: true,
      discordId: req.user.discordId ? String(req.user.discordId) : null,
      username: req.user.discordUsername || req.user.username || null,
      robloxId: req.user.robloxId ? String(req.user.robloxId) : null,
      robloxUsername: req.user.robloxUsername || null,
      isAuthorized: Boolean(req.user.isAuthorized || req.user.robloxId),
    });
  }
});

router.post('/api/roblox/verify/start', async (req, res) => {
  if (!req.user) return res.status(401).json({ success: false, error: 'Önce 1. Adımdan Discord hesabınla giriş yapmalısın.' });
  const username = cleanRobloxUsername(req.body?.username);
  const method = String(req.body?.method || 'friend').toLowerCase() === 'bio' ? 'bio' : 'friend';
  if (!username) return res.status(400).json({ success: false, error: 'Lütfen Roblox kullanıcı adını gir.' });
  if (!/^[A-Za-z0-9_]{3,20}$/.test(username)) {
    return res.status(400).json({ success: false, error: 'Roblox kullanıcı adı 3-20 karakter olmalı ve yalnızca harf, rakam ve _ içermeli (görünen ad değil, kullanıcı adı).' });
  }
  cleanupPending();

  try {
    const rbxRes = await robloxRequest(() => axios.post('https://users.roblox.com/v1/usernames/users', {
      usernames: [username],
      excludeBannedUsers: false,
    }, { timeout: 8000 }));
    const account = rbxRes.data?.data?.[0];
    if (!account?.id) {
      return res.status(404).json({ success: false, error: 'Bu Roblox kullanıcı adı bulunamadı. Görünen adını değil, @ ile başlayan kullanıcı adını yaz.' });
    }
    const robloxId = String(account.id);
    const resolvedUsername = account.name || username;

    if (method === 'bio') {
      // Aynı hesap için geçerli bir kod varsa onu tekrar ver (kullanıcı açıklamaya yazdıysa bozulmasın)
      const existing = await pendingGet(`${req.user.discordId}:${robloxId}`);
      if (existing && existing.expiresAt > Date.now()) {
        return res.json({ success: true, robloxId, username: resolvedUsername, code: existing.code });
      }
      const code = `EKO-${require('crypto').randomBytes(4).toString('hex').toUpperCase().slice(0, 6)}`;
      pendingSet(`${req.user.discordId}:${robloxId}`, {
        robloxId,
        username: resolvedUsername,
        code,
        expiresAt: Date.now() + 15 * 60 * 1000,
      });
      return res.json({ success: true, robloxId, username: resolvedUsername, code });
    }

    const { getFriendJar, getOrFetchFriendBotId } = require('../../bot/services/robloxGroupManager');
    const noblox = require('noblox.js');
    const friendJar = getFriendJar();
    if (friendJar) {
      await noblox.sendFriendRequest({ userId: Number(robloxId), jar: friendJar }).catch(() => {});
    }
    const botRobloxId = (await getOrFetchFriendBotId().catch(() => null)) || 11940372682;
    const botProfileUrl = `https://www.roblox.com/users/${botRobloxId}/profile`;
    pendingSet(`friend:${req.user.discordId}:${robloxId}`, {
      robloxId,
      username: resolvedUsername,
      expiresAt: Date.now() + 20 * 60 * 1000,
    });

    return res.json({
      success: true,
      robloxId,
      username: resolvedUsername,
      botProfileUrl,
    });
  } catch (err) {
    console.error('[baglan] verify/start:', err?.message);
    return res.status(502).json({ success: false, error: friendlyError(err) });
  }
});

router.post('/api/roblox/verify/check', async (req, res) => {
  if (!req.user) return res.status(401).json({ verified: false, error: 'Önce Discord hesabınla giriş yapmalısın.' });
  const robloxId = String(req.body?.robloxId || '').trim();
  const method = String(req.body?.method || 'friend').toLowerCase();
  if (!robloxId) return res.status(400).json({ verified: false, error: 'Roblox ID eksik.' });

  try {
    let resolvedUsername = null;
    if (method === 'bio') {
      const pending = await pendingGet(`${req.user.discordId}:${robloxId}`);
      if (!pending || pending.expiresAt < Date.now()) {
        return res.status(400).json({ verified: false, error: 'Doğrulama kodunun süresi doldu, tekrar Kod Oluştur butonuna bas.' });
      }
      const profile = await robloxRequest(() => axios.get(`https://users.roblox.com/v1/users/${encodeURIComponent(robloxId)}`, { timeout: 8000 }));
      const desc = String(profile.data?.description || '').toUpperCase();
      if (!desc.includes(pending.code)) {
        return res.status(400).json({ verified: false, error: `Kod (${pending.code}) profil açıklamanda bulunamadı. Açıklamayı kaydettiğinden emin ol; Roblox bazen güncellemeyi 1 dakika kadar geç gösterir, sonra tekrar dene.` });
      }
      resolvedUsername = pending.username || profile.data?.name;
      pendingDel(`${req.user.discordId}:${robloxId}`);
    } else {
      const { verifyViaFriendRequest, isFriendWithBot, unfriendUser } = require('../../bot/services/robloxGroupManager');
      const viaReq = await verifyViaFriendRequest(robloxId).catch(() => null);
      const isFriend = viaReq?.verified || (await isFriendWithBot(robloxId).catch(() => false));
      if (!isFriend) {
        return res.status(400).json({
          verified: false,
          error: 'Arkadaşlık isteği henüz bulunamadı. yildiznqt profiline arkadaşlık isteği gönderdiğinden emin ol ve tekrar dene.',
        });
      }
      const fPending = await pendingGet(`friend:${req.user.discordId}:${robloxId}`);
      if (fPending?.username) {
        resolvedUsername = fPending.username;
      } else {
        const profile = await axios.get(`https://users.roblox.com/v1/users/${encodeURIComponent(robloxId)}`, { timeout: 8000 }).catch(() => null);
        resolvedUsername = profile?.data?.name || `Roblox_${robloxId}`;
      }
      if (viaReq?.via !== 'request') {
        await unfriendUser(Number(robloxId)).catch(() => {});
      }
    }

    const User = require('../../models/User');
    const { saveStoreNow } = require('../../models/Store');
    let dbUser = await User.findById(req.user._id);
    if (!dbUser && req.user.discordId) {
      dbUser = await User.findOne({ discordId: String(req.user.discordId) });
    }
    if (!dbUser) {
      return res.status(404).json({ verified: false, error: 'Kullanıcı kaydı bulunamadı.' });
    }

    dbUser.robloxId = String(robloxId);
    dbUser.robloxUsername = resolvedUsername;
    dbUser.isAuthorized = true;
    await dbUser.save();
    saveStoreNow();
    req.user.robloxId = dbUser.robloxId;
    req.user.robloxUsername = dbUser.robloxUsername;

    return res.json({ verified: true, robloxId: dbUser.robloxId, robloxUsername: dbUser.robloxUsername });
  } catch (err) {
    console.error('[baglan] verify/check:', err?.message);
    return res.status(502).json({ verified: false, error: friendlyError(err) });
  }
});

router.post('/api/verify/sync-roles', async (req, res) => {
  if (!req.user) return res.status(401).json({ success: false, error: 'Önce Discord ile giriş yapmalısın.' });
  try {
    const User = require('../../models/User');
    const dbUser = (await User.findOne({ discordId: String(req.user.discordId) })) || req.user;
    if (!dbUser?.robloxId) {
      return res.status(400).json({ success: false, error: 'Önce Roblox hesabını doğrulamalısın.' });
    }

    const { getDiscordClient } = require('../../bot/discordClient');
    const client = getDiscordClient();
    if (!client || !client.isReady()) {
      return res.json({ success: true, message: 'Hesabın doğrulandı! Sunucuda /dogrula komutu ile rollerini alabilirsin.' });
    }

    const targetKey = String(req.body?.guild || 'tmt').toLowerCase();
    const robloxIdNum = parseInt(dbUser.robloxId, 10);

    if (targetKey === 'bem') {
      const { syncMemberRoles } = require('../../bot/services/roleSyncService');
      const guild = await client.guilds.fetch(TARGET_GUILD_ID).catch(() => null);
      const member = guild ? await guild.members.fetch(dbUser.discordId).catch(() => null) : null;
      if (!member) {
        return res.json({ success: true, message: 'Hesabın bağlandı! BEM sunucusuna katıldığında rollerin otomatik verilecek.' });
      }
      const result = await syncMemberRoles(guild, member, robloxIdNum, dbUser.robloxUsername);
      return res.json({
        success: true,
        message: result.message || 'BEM sunucu rollerin başarıyla senkronize edildi!',
        addedRoles: (result.added || []).map(r => r.name || r),
        removedRoles: (result.removed || []).map(r => r.name || r),
      });
    }

    if (targetKey === 'allied') {
      const { syncAlliedRoles } = require('../../bot/services/alliedRoleSyncService');
      const guild = await client.guilds.fetch(ALLIED_GUILD_ID).catch(() => null);
      if (!guild) {
        return res.json({ success: true, message: 'Hesabın bağlandı!' });
      }
      const result = await syncAlliedRoles(client, dbUser.discordId, robloxIdNum, guild);
      return res.json({
        success: true,
        message: result?.message || 'Müttefik Orduları rollerin senkronize edildi!',
        addedRoles: result?.addedRoles || [],
        removedRoles: result?.removedRoles || [],
      });
    }

    // Default: TMT
    const { syncTMTRoles } = require('../../bot/services/tmtRoleSyncService');
    const guild = await client.guilds.fetch(TMT_GUILD_ID).catch(() => null);
    const member = guild ? await guild.members.fetch(dbUser.discordId).catch(() => null) : null;
    if (!member) {
      return res.json({ success: true, message: 'Hesabın doğrulandı! TMT sunucusunda /dogrula yazarak rollerini alabilirsin.' });
    }
    const result = await syncTMTRoles(client, dbUser.discordId, robloxIdNum, member);
    return res.json({
      success: true,
      message: result?.message || 'TMT sunucu rollerin başarıyla senkronize edildi!',
      addedRoles: result?.addedRoles || [],
      removedRoles: result?.removedRoles || [],
    });
  } catch (err) {
    console.error('[baglan] sync-roles:', err?.message);
    return res.status(500).json({ success: false, error: 'Rollerin şu an eşitlenemedi. Biraz sonra tekrar dene ya da sunucuda /dogrula yaz.' });
  }
});

router.get('/baglan', (req, res) => {
  res.redirect('/baglan/tmt');
});

router.get('/baglan/:guild', (req, res) => {
  const g = String(req.params.guild || '').toLowerCase();
  const meta = GUILD_META[g] || GUILD_META.tmt;

  const returnPath = `/baglan/${meta.key}`;
  const authOrigin = resolveAuthOriginForRequest({
    reqHostname: req.hostname,
    baseUrl: BASE_URL,
    hosts: TMT_HOSTS,
  });
  const discordLoginUrl = `${authOrigin}/auth/discord?returnTo=${encodeURIComponent(returnPath)}`;
  const robloxOAuthUrl = `${authOrigin}/auth/roblox?returnTo=${encodeURIComponent(returnPath)}`;
  const dashUrl = `${BASE_URL || ''}/dashboard`;
  const standalone = Boolean(meta.standalone) && g === 'tmt';
  const defaultTab = (standalone && meta.defaultTab) || 'friend';
  const tabCls = (t) => (t === defaultTab ? ' active' : '');
  const backUrl = standalone ? `https://discord.com/channels/${TMT_GUILD_ID}` : dashUrl;
  const backLabel = standalone ? "Discord'a Dön" : 'Panele Git';

  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.send(`<!DOCTYPE html>
<html lang="tr">
<head>
  <meta charset="utf-8"/>
  <meta name="viewport" content="width=device-width, initial-scale=1"/>
  <meta name="robots" content="noindex"/>
  <title>${escapeHtml(meta.title)}</title>
  <style>
    :root { --accent: ${meta.accent}; --bg: #0b0d13; --card: #131722; --text: #f3f4f6; --muted: #9ca3af; --ok: #22c55e; --warn: #f59e0b; --err: #ef4444; }
    * { box-sizing: border-box; }
    body { margin: 0; min-height: 100vh; font-family: system-ui, -apple-system, Segoe UI, Roboto, sans-serif; background: radial-gradient(1100px 600px at 50% -10%, ${meta.accent}33, transparent), var(--bg); color: var(--text); padding: 24px 16px 56px; overflow-x: hidden; }
    #confetti-canvas { position: fixed; inset: 0; width: 100%; height: 100%; pointer-events: none; z-index: 9999; }
    .wrap { max-width: 580px; margin: 0 auto; position: relative; z-index: 2; }
    .badge { display: inline-flex; align-items: center; gap: 6px; background: rgba(255,255,255,.08); border: 1px solid rgba(255,255,255,.14); padding: 5px 12px; border-radius: 999px; font-size: 0.78rem; font-weight: 700; letter-spacing: .04em; color: #fff; margin-bottom: 10px; }
    h1 { font-size: 1.65rem; margin: 0 0 8px; letter-spacing: -0.02em; display: flex; align-items: center; gap: 8px; }
    .sub { color: var(--muted); font-size: 0.95rem; line-height: 1.5; margin-bottom: 22px; }
    .stepper { display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px; margin-bottom: 18px; }
    .step-pill { background: rgba(255,255,255,.04); border: 1px solid rgba(255,255,255,.08); border-radius: 10px; padding: 10px; text-align: center; font-size: 0.8rem; font-weight: 600; color: var(--muted); transition: all .25s; }
    .step-pill.active { border-color: var(--accent); color: #fff; background: rgba(255,255,255,.08); }
    .step-pill.done { border-color: rgba(34,197,94,.5); background: rgba(34,197,94,.12); color: #86efac; }
    .card { background: var(--card); border: 1px solid rgba(255,255,255,.09); border-radius: 16px; padding: 18px 20px; margin-bottom: 14px; box-shadow: 0 10px 30px rgba(0,0,0,.35); transition: border-color .25s, transform .2s; }
    .card.done-card { border-color: rgba(34,197,94,.4); }
    .ready-banner { display: none; background: linear-gradient(135deg, rgba(34,197,94,.22), rgba(16,185,129,.08)); border: 2px solid #22c55e; border-radius: 18px; padding: 24px 20px; margin-bottom: 18px; text-align: center; box-shadow: 0 0 40px rgba(34,197,94,.25); animation: popIn .45s cubic-bezier(.16,1,.3,1); }
    .ready-banner.show { display: block; }
    .ready-banner h2 { margin: 0 0 6px; font-size: 1.75rem; color: #4ade80; letter-spacing: -0.02em; }
    .ready-banner p { margin: 0; color: #d1fae5; font-size: 0.96rem; }
    @keyframes popIn { 0% { opacity: 0; transform: scale(.92); } 100% { opacity: 1; transform: scale(1); } }
    .step-head { display: flex; align-items: center; justify-content: space-between; gap: 10px; margin-bottom: 10px; }
    .step-title { font-weight: 700; font-size: 1.05rem; display: flex; align-items: center; gap: 8px; }
    .pill { font-size: 0.75rem; padding: 4px 10px; border-radius: 999px; font-weight: 700; }
    .pill.ok { background: rgba(34,197,94,.2); color: #86efac; border: 1px solid rgba(34,197,94,.35); }
    .pill.wait { background: rgba(245,158,11,.18); color: #fcd34d; border: 1px solid rgba(245,158,11,.35); }
    .btn { display: inline-flex; align-items: center; justify-content: center; gap: 8px; padding: 11px 18px; border-radius: 11px; font-weight: 700; font-size: 0.92rem; border: none; cursor: pointer; text-decoration: none; color: #fff; background: var(--accent); transition: transform .12s, filter .15s; }
    .btn:hover { filter: brightness(1.1); transform: translateY(-1px); }
    .btn.discord { background: #5865F2; }
    .btn.roblox { background: #00a2ff; }
    .btn.success { background: #16a34a; }
    .btn.secondary { background: rgba(255,255,255,.09); color: var(--text); border: 1px solid rgba(255,255,255,.14); }
    .btn:disabled { opacity: .45; cursor: not-allowed; transform: none; }
    .row { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 12px; }
    input[type="text"] { width: 100%; padding: 11px 13px; border-radius: 10px; border: 1px solid rgba(255,255,255,.16); background: rgba(0,0,0,.35); color: var(--text); font-size: 0.95rem; margin-top: 8px; outline: none; }
    input[type="text"]:focus { border-color: var(--accent); }
    .hint { font-size: 0.83rem; color: var(--muted); margin-top: 8px; line-height: 1.45; }
    .msg { margin-top: 10px; padding: 11px 13px; border-radius: 10px; font-size: 0.88rem; display: none; line-height: 1.45; }
    .msg.show { display: block; }
    .msg.ok { background: rgba(34,197,94,.15); color: #bbf7d0; border: 1px solid rgba(34,197,94,.35); }
    .msg.err { background: rgba(239,68,68,.15); color: #fecaca; border: 1px solid rgba(239,68,68,.35); }
    .tabs { display: flex; gap: 6px; margin-top: 12px; flex-wrap: wrap; }
    .tab { padding: 7px 12px; border-radius: 9px; font-size: 0.82rem; font-weight: 600; cursor: pointer; background: rgba(255,255,255,.06); border: 1px solid rgba(255,255,255,.1); color: var(--muted); }
    .tab.active { color: var(--text); border-color: var(--accent); background: rgba(255,255,255,.12); }
    .panel { display: none; margin-top: 12px; padding-top: 10px; border-top: 1px solid rgba(255,255,255,.07); }
    .panel.active { display: block; }
    code.inline { background: rgba(0,0,0,.45); padding: 3px 7px; border-radius: 6px; font-size: 0.86em; color: #fde047; }
    .foot { margin-top: 22px; font-size: 0.82rem; color: var(--muted); text-align: center; }
    .foot a { color: #93c5fd; text-decoration: none; }
    .btn.loading { pointer-events: none; opacity: .7; }
    .btn.loading::before { content: ""; width: 14px; height: 14px; border-radius: 50%; border: 2px solid rgba(255,255,255,.35); border-top-color: #fff; animation: spin .7s linear infinite; }
    @keyframes spin { to { transform: rotate(360deg); } }
    .num { display: inline-grid; place-items: center; width: 24px; height: 24px; border-radius: 7px; background: rgba(255,255,255,.08); border: 1px solid rgba(255,255,255,.14); font-size: .8rem; }
    .done-card .num { background: rgba(34,197,94,.2); border-color: rgba(34,197,94,.45); color: #86efac; }
    .copy { margin-left: 6px; padding: 3px 8px; font-size: .75rem; border-radius: 6px; border: 1px solid rgba(255,255,255,.18); background: rgba(255,255,255,.08); color: var(--text); cursor: pointer; }
    @media (max-width: 480px) { .row .btn { width: 100%; } .stepper { font-size: .72rem; } }
  </style>
</head>
<body>
  <canvas id="confetti-canvas"></canvas>
  <div class="wrap">
    <div class="badge">${escapeHtml((standalone && meta.badge) || 'HIZLI DOĞRULAMA • SENTARA')}</div>
    <h1>${escapeHtml(meta.title)}</h1>
    <p class="sub">${escapeHtml(meta.subtitle)}</p>

    <div class="stepper">
      <div id="sp1" class="step-pill active">1. Discord Doğrula</div>
      <div id="sp2" class="step-pill">2. Roblox Doğrula</div>
      <div id="sp3" class="step-pill">3. Hazırsın</div>
    </div>

    <div id="ready-banner" class="ready-banner">
      <h2>Artık hazırsın!</h2>
      <p id="ready-sub">Discord ve Roblox hesabın başarıyla doğrulandı, sunucu rollerin senkronize edildi!</p>
      <div class="row" style="justify-content:center;margin-top:14px;">
        <a class="btn success" href="${backUrl}">${backLabel}</a>
      </div>
    </div>

    <div id="card-discord" class="card">
      <div class="step-head">
        <span class="step-title"><span class="num">1</span> Discord Doğrula</span>
        <span id="st-discord" class="pill wait">Kontrol…</span>
      </div>
      <p id="tx-discord" class="hint">Discord hesabınla giriş yaparak doğrulamayı başlat.</p>
      <div class="row">
        <a id="btn-discord" class="btn discord" href="${discordLoginUrl}">Discord ile Giriş Yap</a>
      </div>
    </div>

    <div id="card-roblox" class="card">
      <div class="step-head">
        <span class="step-title"><span class="num">2</span> Roblox Doğrula</span>
        <span id="st-roblox" class="pill wait">Bekliyor</span>
      </div>
      <p id="tx-roblox" class="hint">Sana en uygun yöntemle Roblox hesabını doğrula:</p>
      <div class="tabs">
        ${standalone ? `<button type="button" class="tab${tabCls('oauth')}" data-tab="oauth">Roblox ile Giriş (Önerilen)</button>` : ''}
        <button type="button" class="tab${tabCls('friend')}" data-tab="friend">Arkadaşlık İsteği</button>
        ${standalone ? '' : `<button type="button" class="tab${tabCls('oauth')}" data-tab="oauth">Roblox ile Giriş</button>`}
        <button type="button" class="tab${tabCls('bio')}" data-tab="bio">Profil Açıklaması</button>
      </div>
      <div id="panel-friend" class="panel${tabCls('friend')}">
        <p class="hint">Roblox kullanıcı adını yaz, <strong>yildiznqt</strong> profiline arkadaşlık isteği gönder, sonra <strong>Arkadaşlığı Doğrula</strong> butonuna bas.</p>
        <input type="text" id="inp-rbx-user" placeholder="Roblox kullanıcı adın (örn. Builderman)" autocomplete="off" autocapitalize="off" spellcheck="false" maxlength="24"/>
        <div class="row">
          <button type="button" class="btn roblox" id="btn-friend-start">1. Kullanıcıyı Kontrol Et</button>
          <a id="btn-bot-profile" class="btn secondary" href="https://www.roblox.com/users/11940372682/profile" target="_blank" rel="noopener">2. yildiznqt Profilini Aç (İstek Gönder)</a>
          <button type="button" class="btn success" id="btn-friend-check" disabled>3. Arkadaşlığı Doğrula</button>
        </div>
        <div id="msg-friend" class="msg"></div>
      </div>
      <div id="panel-oauth" class="panel${tabCls('oauth')}">
        <p class="hint">Resmi Roblox giriş sayfası üzerinden tek tıkla güvenli bağlan.</p>
        <div class="row">
          <a id="btn-roblox-oauth" class="btn roblox" href="${robloxOAuthUrl}">Roblox ile Doğrula</a>
          <button type="button" class="btn secondary" onclick="document.querySelector('.tab[data-tab=friend]')?.click()">Arkadaşlık İsteği ile Doğrula</button>
        </div>
        <p class="hint">⚠️ Roblox sayfasında <strong>"rate limit / yavaşlayın"</strong> hatası alırsan VPN IP'sinden kaynaklıdır; <strong>Arkadaşlık İsteği</strong> veya <strong>Profil Açıklaması</strong> sekmesinden beklemeden doğrulayabilirsin.</p>
      </div>
      <div id="panel-bio" class="panel${tabCls('bio')}">
        <p class="hint">Roblox kullanıcı adını gir, verilen kodu Roblox profil <strong>About / Açıklama</strong> kısmına yapıştır ve doğrula.</p>
        <input type="text" id="inp-bio-user" placeholder="Roblox kullanıcı adın" autocomplete="off" autocapitalize="off" spellcheck="false" maxlength="24"/>
        <div class="row">
          <button type="button" class="btn secondary" id="btn-bio-start">Kod Oluştur</button>
          <button type="button" class="btn success" id="btn-bio-check" disabled>Açıklamayı Doğrula</button>
        </div>
        <p id="bio-code-box" class="hint" style="display:none;">Profil açıklamana eklenecek kod: <code class="inline" id="bio-code"></code><button type="button" class="copy" id="btn-copy">Kopyala</button></p>
        <div id="msg-bio" class="msg"></div>
      </div>
    </div>

    <div id="card-sync" class="card">
      <div class="step-head">
        <span class="step-title"><span class="num">3</span> Rol Senkronizasyonu</span>
        <span id="st-sync" class="pill wait">Hazır değil</span>
      </div>
      <p class="hint">Discord ve Roblox doğrulandığında rollerin otomatik olarak eşitlenir.</p>
      <div class="row">
        <button type="button" class="btn success" id="btn-sync" disabled>Rollerimi Şimdi Eşitle</button>
      </div>
      <div id="msg-sync" class="msg"></div>
    </div>

    ${standalone ? `<p class="foot">Doğrulama bitince <a href="${backUrl}">TMT Discord sunucusuna dön</a>.</p>` : `<p class="foot">Tam kontrol paneli: <a href="${dashUrl}">Dashboard</a></p>`}
  </div>

  <script>
    const SYNC_BODY = ${JSON.stringify(meta.syncBody)};
    let lastVerifyRobloxId = null;
    let bioRobloxId = null;
    let autoSyncedOnce = false;
    const $ = (id) => document.getElementById(id);

    // Tüm istekler: zaman aşımı, JSON olmayan yanıtlara dayanıklılık, geçici hatalarda yeniden deneme
    async function api(url, body, opts) {
      opts = opts || {};
      const retries = opts.retries == null ? 1 : opts.retries;
      for (let attempt = 0; ; attempt++) {
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), opts.timeout || 25000);
        try {
          const init = { credentials: 'same-origin', cache: 'no-store', signal: ctrl.signal };
          if (body !== undefined) {
            init.method = 'POST';
            init.headers = { 'Content-Type': 'application/json' };
            init.body = JSON.stringify(body);
          }
          const r = await fetch(url, init);
          const text = await r.text();
          let j = {};
          try { j = text ? JSON.parse(text) : {}; } catch (_) { j = {}; }
          if ((r.status === 502 || r.status === 503 || r.status === 504) && attempt < retries) throw new Error('retry');
          if (r.status === 401) j.error = j.error || 'Oturumun sona erdi. 1. adımdan Discord ile tekrar giriş yap.';
          if (!r.ok && !j.error) j.error = 'Sunucu şu an yanıt veremedi. Biraz sonra tekrar dene.';
          return { ok: r.ok, status: r.status, j: j };
        } catch (e) {
          if (attempt < retries) { await new Promise(res => setTimeout(res, 900 * (attempt + 1))); continue; }
          return { ok: false, status: 0, j: { error: e && e.name === 'AbortError'
            ? 'İstek zaman aşımına uğradı. Tekrar dene.'
            : 'Sunucuya bağlanılamadı. İnternetini kontrol edip tekrar dene.' } };
        } finally {
          clearTimeout(timer);
        }
      }
    }

    // Buton işlem sürerken kilitlenir (çift tıklama olmaz)
    async function busy(btn, fn) {
      if (!btn || btn.classList.contains('loading')) return;
      const label = btn.textContent;
      btn.classList.add('loading');
      btn.disabled = true;
      try { await fn(); } finally {
        btn.classList.remove('loading');
        btn.textContent = label;
        btn.disabled = false;
      }
    }

    function cleanName(v) { return String(v || '').trim().replace(/^@+/, ''); }
    function validName(v) { return /^[A-Za-z0-9_]{3,20}$/.test(v); }

    function launchConfetti() {
      const canvas = $('confetti-canvas');
      if (!canvas || !canvas.getContext) return;
      if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
      const ctx = canvas.getContext('2d');
      canvas.width = window.innerWidth;
      canvas.height = window.innerHeight;
      const colors = ['#22c55e', '#3b82f6', '#f59e0b', '#ec4899', '#a855f7', '#06b6d4', '#facc15'];
      const pieces = Array.from({ length: 120 }, () => ({
        x: Math.random() * canvas.width,
        y: Math.random() * -canvas.height * 0.5 - 10,
        w: 7 + Math.random() * 6, h: 10 + Math.random() * 8,
        color: colors[Math.floor(Math.random() * colors.length)],
        vx: (Math.random() - 0.5) * 5, vy: 3 + Math.random() * 5,
        rot: Math.random() * Math.PI * 2, vrot: (Math.random() - 0.5) * 0.2
      }));
      let frame = 0;
      function tick() {
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        let alive = false;
        for (const p of pieces) {
          p.x += p.vx; p.y += p.vy; p.vy += 0.05; p.rot += p.vrot;
          if (p.y < canvas.height + 30) alive = true;
          ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.rot);
          ctx.fillStyle = p.color; ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h); ctx.restore();
        }
        frame++;
        if (alive && frame < 240) requestAnimationFrame(tick);
        else ctx.clearRect(0, 0, canvas.width, canvas.height);
      }
      requestAnimationFrame(tick);
    }

    function showReadyBanner(customText) {
      const b = $('ready-banner');
      if (customText) $('ready-sub').textContent = customText;
      if (!b.classList.contains('show')) {
        b.classList.add('show');
        launchConfetti();
        try { b.scrollIntoView({ behavior: 'smooth', block: 'start' }); } catch (_) {}
      }
      $('sp3').className = 'step-pill done';
    }

    function showMsg(el, text, ok) {
      el.textContent = text;
      el.className = 'msg show ' + (ok ? 'ok' : 'err');
    }

    document.querySelectorAll('.tab').forEach(btn => {
      btn.addEventListener('click', () => {
        document.querySelectorAll('.tab').forEach(b => b.classList.remove('active'));
        document.querySelectorAll('.panel').forEach(p => p.classList.remove('active'));
        btn.classList.add('active');
        const p = $('panel-' + btn.getAttribute('data-tab'));
        if (p) p.classList.add('active');
      });
    });

    async function runRoleSync(silent) {
      const m = $('msg-sync');
      const stSync = $('st-sync');
      stSync.textContent = 'Eşitleniyor…';
      stSync.className = 'pill wait';
      if (!silent) m.className = 'msg';
      const res = await api('/api/verify/sync-roles', SYNC_BODY, { retries: 2, timeout: 45000 });
      const j = res.j;
      if (!res.ok || !j.success) {
        stSync.textContent = 'Tekrar dene';
        stSync.className = 'pill wait';
        showMsg(m, j.error || 'Rollerin eşitlenemedi. Tekrar dene ya da sunucuda /dogrula yaz.', false);
        if (res.status === 401) refreshMe();
        return false;
      }
      const extra = [
        j.addedRoles && j.addedRoles.length ? ('Eklenen: ' + j.addedRoles.join(', ')) : '',
        j.removedRoles && j.removedRoles.length ? ('Kaldırılan: ' + j.removedRoles.join(', ')) : '',
      ].filter(Boolean).join(' • ');
      stSync.textContent = 'Hazır ✓';
      stSync.className = 'pill ok';
      $('card-sync').classList.add('done-card');
      showMsg(m, (j.message || 'Rollerin güncellendi.') + (extra ? ' (' + extra + ')' : ''), true);
      showReadyBanner((j.message || 'Rollerin eşitlendi.') + (extra ? ' — ' + extra : ''));
      return true;
    }

    async function refreshMe() {
      const stD = $('st-discord'), txD = $('tx-discord'), btnD = $('btn-discord');
      const stR = $('st-roblox'), txR = $('tx-roblox');
      const stS = $('st-sync'), btnS = $('btn-sync');

      const res = await api('/api/me', undefined, { retries: 2, timeout: 15000 });
      if (res.status === 401 || res.status === 403) {
        stD.textContent = 'Giriş gerekli';
        stD.className = 'pill wait';
        txD.textContent = 'Discord hesabınla giriş yaparak doğrulamayı başlat.';
        btnD.textContent = 'Discord ile Giriş Yap';
        btnD.className = 'btn discord';
        $('card-discord').classList.remove('done-card');
        $('sp1').className = 'step-pill active';
        btnS.disabled = true;
        return;
      }
      if (!res.ok) {
        stD.textContent = 'Bağlantı sorunu';
        stD.className = 'pill wait';
        txD.textContent = 'Durum alınamadı. Birkaç saniye içinde yeniden denenecek.';
        setTimeout(refreshMe, 4000);
        return;
      }
      const me = res.j || {};
      stD.textContent = 'Doğrulandı ✓';
      stD.className = 'pill ok';
      txD.textContent = 'Discord: ' + (me.username || me.discordId || 'bağlı');
      btnD.textContent = 'Farklı hesapla giriş yap';
      btnD.className = 'btn secondary';
      $('card-discord').classList.add('done-card');
      $('sp1').className = 'step-pill done';
      $('sp2').className = 'step-pill active';

      if (me.robloxId) {
        stR.textContent = 'Doğrulandı ✓';
        stR.className = 'pill ok';
        txR.textContent = 'Roblox: ' + (me.robloxUsername || '') + ' (ID: ' + me.robloxId + ')';
        $('card-roblox').classList.add('done-card');
        $('sp2').className = 'step-pill done';
        stS.textContent = 'Hazır';
        stS.className = 'pill ok';
        btnS.disabled = false;
        if (!autoSyncedOnce) {
          autoSyncedOnce = true;
          await busy(btnS, () => runRoleSync(true));
        }
      } else {
        stR.textContent = 'Doğrulanmadı';
        stR.className = 'pill wait';
        stS.textContent = 'Önce Roblox doğrula';
        stS.className = 'pill wait';
        btnS.disabled = true;
      }
    }

    async function afterRobloxVerified(m) {
      showMsg(m, 'Roblox hesabın doğrulandı. Rollerin eşitleniyor…', true);
      autoSyncedOnce = false;
      await refreshMe();
    }

    $('btn-friend-start').addEventListener('click', (ev) => busy(ev.currentTarget, async () => {
      const inp = $('inp-rbx-user');
      const u = cleanName(inp.value);
      inp.value = u;
      const m = $('msg-friend');
      m.className = 'msg';
      if (!u) return showMsg(m, 'Lütfen Roblox kullanıcı adını yaz.', false);
      if (!validName(u)) return showMsg(m, 'Kullanıcı adı 3-20 karakter olmalı; yalnızca harf, rakam ve _ içerebilir (görünen ad değil).', false);
      const res = await api('/api/roblox/verify/start', { username: u, method: 'friend' }, { retries: 1 });
      if (!res.ok || !res.j.success) return showMsg(m, res.j.error || 'İşlem başarısız. Tekrar dene.', false);
      lastVerifyRobloxId = res.j.robloxId;
      if (res.j.botProfileUrl) $('btn-bot-profile').href = res.j.botProfileUrl;
      $('btn-friend-check').disabled = false;
      showMsg(m, (res.j.username || u) + ' bulundu. Şimdi "2. yildiznqt Profilini Aç" ile arkadaşlık isteği gönder, ardından "3. Arkadaşlığı Doğrula" butonuna bas.', true);
    }));
    $('inp-rbx-user').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('btn-friend-start').click(); });

    $('btn-friend-check').addEventListener('click', (ev) => busy(ev.currentTarget, async () => {
      const m = $('msg-friend');
      m.className = 'msg';
      if (!lastVerifyRobloxId) return showMsg(m, 'Önce "1. Kullanıcıyı Kontrol Et" adımını tamamla.', false);
      const res = await api('/api/roblox/verify/check', { robloxId: lastVerifyRobloxId, method: 'friend' }, { retries: 1, timeout: 40000 });
      if (!res.ok || !res.j.verified) return showMsg(m, res.j.error || 'Arkadaşlık isteği henüz görünmüyor. İsteği gönderip birkaç saniye sonra tekrar dene.', false);
      await afterRobloxVerified(m);
    }));

    $('btn-bio-start').addEventListener('click', (ev) => busy(ev.currentTarget, async () => {
      const inp = $('inp-bio-user');
      const u = cleanName(inp.value);
      inp.value = u;
      const m = $('msg-bio');
      m.className = 'msg';
      if (!u) return showMsg(m, 'Lütfen Roblox kullanıcı adını yaz.', false);
      if (!validName(u)) return showMsg(m, 'Kullanıcı adı 3-20 karakter olmalı; yalnızca harf, rakam ve _ içerebilir (görünen ad değil).', false);
      const res = await api('/api/roblox/verify/start', { username: u, method: 'bio' }, { retries: 1 });
      if (!res.ok || !res.j.success) return showMsg(m, res.j.error || 'İşlem başarısız. Tekrar dene.', false);
      bioRobloxId = res.j.robloxId;
      $('bio-code').textContent = res.j.code || '';
      $('bio-code-box').style.display = 'block';
      $('btn-bio-check').disabled = false;
      showMsg(m, 'Kodu Roblox profilinin "About / Hakkında" kısmına yapıştırıp kaydet, sonra "Açıklamayı Doğrula"ya bas.', true);
    }));
    $('inp-bio-user').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('btn-bio-start').click(); });

    $('btn-copy').addEventListener('click', () => {
      const code = $('bio-code').textContent;
      const done = () => { $('btn-copy').textContent = 'Kopyalandı'; setTimeout(() => { $('btn-copy').textContent = 'Kopyala'; }, 1500); };
      if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(code).then(done, () => {});
      else {
        const r = document.createRange(); r.selectNodeContents($('bio-code'));
        const sel = window.getSelection(); sel.removeAllRanges(); sel.addRange(r);
        try { document.execCommand('copy'); done(); } catch (_) {}
      }
    });

    $('btn-bio-check').addEventListener('click', (ev) => busy(ev.currentTarget, async () => {
      const m = $('msg-bio');
      m.className = 'msg';
      if (!bioRobloxId) return showMsg(m, 'Önce kod oluştur.', false);
      const res = await api('/api/roblox/verify/check', { robloxId: bioRobloxId, method: 'bio' }, { retries: 1 });
      if (!res.ok || !res.j.verified) return showMsg(m, res.j.error || 'Kod profil açıklamanda bulunamadı.', false);
      await afterRobloxVerified(m);
    }));

    $('btn-sync').addEventListener('click', (ev) => busy(ev.currentTarget, () => runRoleSync(false)));

    // Sekme geri açıldığında (ör. Roblox girişinden dönünce) durumu tazele
    document.addEventListener('visibilitychange', () => { if (!document.hidden) refreshMe(); });

    refreshMe();
  </script>
</body>
</html>`);
});

module.exports = router;
