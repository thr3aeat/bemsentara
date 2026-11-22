'use strict';

const express = require('express');
const router = express.Router();
const {
  sesekoVoiceBridge,
  createAccessToken,
  verifyAccessToken,
  fetchAnnouncementMp3,
} = require('../../bot/services/sesekoVoiceBridge');
const { renderSesekoPage, renderSesekoLoginPage } = require('../views/sesekoPage');

function isLocalRequest(req) {
  const host = String(req.headers.host || '').toLowerCase();
  const ip = String(req.ip || req.socket?.remoteAddress || '');
  return (
    host.startsWith('localhost') ||
    host.startsWith('127.0.0.1') ||
    ip === '127.0.0.1' ||
    ip === '::1' ||
    ip === '::ffff:127.0.0.1'
  );
}

function resolveSesekoAccess(req) {
  const rawToken =
    (req.headers && req.headers['x-seseko-token']) ||
    (req.query && req.query.token) ||
    '';

  if (rawToken) {
    const payload = verifyAccessToken(String(rawToken));
    if (payload) {
      return {
        authorized: true,
        source: 'token',
        token: String(rawToken),
        user: {
          discordId: payload.uid || '',
          discordUsername: payload.un || 'SesEko Kullanıcısı',
        },
        initialGuildId: payload.gid || '',
        initialChannelId: payload.cid || '',
      };
    }
  }

  if (req.user && !req.user.isBanned) {
    const issued = createAccessToken({
      userId: req.user.discordId || String(req.user._id || ''),
      username: req.user.discordUsername || req.user.username || 'Kullanıcı',
    });
    return {
      authorized: true,
      source: 'session',
      token: issued,
      user: req.user,
      initialGuildId: '',
      initialChannelId: '',
    };
  }

  if (isLocalRequest(req)) {
    const issued = createAccessToken({
      userId: 'localhost',
      username: 'Yerel Kullanıcı',
    });
    return {
      authorized: true,
      source: 'localhost',
      token: issued,
      user: { discordUsername: 'Yerel Kullanıcı' },
      initialGuildId: '',
      initialChannelId: '',
    };
  }

  return { authorized: false };
}

function requireSesekoApiAuth(req, res, next) {
  const access = resolveSesekoAccess(req);
  if (!access.authorized) {
    return res.status(401).json({
      ok: false,
      error: 'Erişim yetkisi gerekli. Lütfen giriş yapın veya Discord üzerinden /seseko komutunu kullanın.',
    });
  }
  req.sesekoAccess = access;
  return next();
}

// ── Ana /seseko Web Sayfası ──────────────────────────────────────────────────
router.get('/seseko', (req, res) => {
  const access = resolveSesekoAccess(req);
  if (!access.authorized) {
    return res.status(401).send(renderSesekoLoginPage());
  }

  const autoMic = req.query.auto === '1' || req.query.auto === 'true' || access.source === 'token';
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  return res.send(
    renderSesekoPage({
      user: access.user,
      token: access.token,
      autoMic,
      initialGuildId: access.initialGuildId,
      initialChannelId: access.initialChannelId,
    })
  );
});

// ── REST API: Ses Kanalları & Durum ──────────────────────────────────────────
router.get('/api/seseko/channels', requireSesekoApiAuth, (req, res) => {
  try {
    const guilds = sesekoVoiceBridge.listVoiceChannels();
    const status = sesekoVoiceBridge.getStatus();
    return res.json({ ok: true, guilds, status });
  } catch (err) {
    return res.status(500).json({ ok: false, error: err.message });
  }
});

router.get('/api/seseko/status', requireSesekoApiAuth, (req, res) => {
  try {
    return res.json({ ok: true, status: sesekoVoiceBridge.getStatus() });
  } catch (err) {
    return res.status(500).json({ ok: false, error: err.message });
  }
});

router.post('/api/seseko/join', requireSesekoApiAuth, async (req, res) => {
  try {
    const { guildId, channelId } = req.body || {};
    if (!guildId || !channelId) {
      return res.status(400).json({ ok: false, error: 'guildId ve channelId zorunludur.' });
    }
    const requester = req.sesekoAccess?.user?.discordUsername || req.sesekoAccess?.user?.username || 'Web';
    const status = await sesekoVoiceBridge.joinChannel(String(guildId), String(channelId), requester);
    return res.json({ ok: true, status });
  } catch (err) {
    return res.status(400).json({ ok: false, error: err.message || 'Ses kanalına bağlanılamadı.' });
  }
});

router.post('/api/seseko/leave', requireSesekoApiAuth, (req, res) => {
  try {
    const status = sesekoVoiceBridge.leaveChannel();
    return res.json({ ok: true, status });
  } catch (err) {
    return res.status(500).json({ ok: false, error: err.message });
  }
});

// ── Kurumsal Sesli Giriş Anonsu MP3 (Tarayıcı Fallback & Önizleme) ──────────
router.get('/api/seseko/announcement.mp3', requireSesekoApiAuth, async (req, res) => {
  try {
    const mp3Buf = await fetchAnnouncementMp3();
    res.set({
      'Content-Type': 'audio/mpeg',
      'Cache-Control': 'public, max-age=3600',
    });
    return res.end(mp3Buf);
  } catch (err) {
    return res.status(502).json({ ok: false, error: 'Anons sesi oluşturulamadı: ' + err.message });
  }
});

module.exports = router;
