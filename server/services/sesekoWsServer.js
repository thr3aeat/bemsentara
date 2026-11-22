'use strict';

const { URL } = require('url');
const { sesekoVoiceBridge, verifyAccessToken } = require('../../bot/services/sesekoVoiceBridge');
const { SESSION_SECRET } = require('../../config');
const { COOKIE_NAME, verifyRecoveryToken, readCookie } = require('./sessionRecovery');
const logger = require('../../utils/logger');

let WebSocketServer = null;
try {
  ({ WebSocketServer } = require('ws'));
} catch (err) {
  logger.warn(`[SesekoWS] 'ws' paketi bulunamadı: ${err.message}`);
}

function isLocalReq(req) {
  const host = String(req.headers.host || '').toLowerCase();
  const ip = String(req.socket?.remoteAddress || '');
  return (
    host.startsWith('localhost') ||
    host.startsWith('127.0.0.1') ||
    ip === '127.0.0.1' ||
    ip === '::1' ||
    ip === '::ffff:127.0.0.1'
  );
}

function authenticateUpgrade(req, parsedUrl) {
  // 1. Token ile doğrulama (/seseko komutu veya API ile üretilmiş)
  const token = parsedUrl.searchParams.get('token');
  if (token) {
    const payload = verifyAccessToken(token);
    if (payload) {
      return {
        ok: true,
        userId: payload.uid || 'token-user',
        username: payload.un || 'SesEko Kullanıcısı',
        guildId: payload.gid || '',
        channelId: payload.cid || '',
      };
    }
  }

  // 2. Site oturumu recovery cookie ile doğrulama
  try {
    const cookieHeader = req.headers.cookie || '';
    const rec = verifyRecoveryToken(readCookie(cookieHeader, COOKIE_NAME), SESSION_SECRET);
    if (rec && (rec.uid || rec.did)) {
      return {
        ok: true,
        userId: String(rec.did || rec.uid),
        username: 'Site Kullanıcısı',
        guildId: '',
        channelId: '',
      };
    }
  } catch (_) {}

  // 3. Yerel geliştirme ortamı (localhost)
  if (isLocalReq(req)) {
    return {
      ok: true,
      userId: 'localhost',
      username: 'Yerel Kullanıcı',
      guildId: '',
      channelId: '',
    };
  }

  return { ok: false };
}

let attachedServer = null;

function attachSesekoWebSocket(httpServer) {
  if (!WebSocketServer) {
    logger.warn('[SesekoWS] WebSocket sunucusu başlatılamadı (ws eksik).');
    return null;
  }
  if (attachedServer === httpServer) {
    return null;
  }
  attachedServer = httpServer;

  const wss = new WebSocketServer({ noServer: true, maxPayload: 1024 * 256 });
  const clients = new Set();

  // Bridge olaylarını bağlı tüm istemcilere yayınla
  const sendJson = (ws, obj) => {
    if (ws.readyState === 1) {
      try {
        ws.send(JSON.stringify(obj));
      } catch (_) {}
    }
  };

  sesekoVoiceBridge.onStatus((status) => {
    const payload = JSON.stringify({ type: 'status', data: status });
    for (const c of clients) {
      if (c.readyState === 1) {
        try { c.send(payload); } catch (_) {}
      }
    }
  });

  sesekoVoiceBridge.onSpeakerChange((info) => {
    const payload = JSON.stringify({ type: 'speaking', data: info });
    for (const c of clients) {
      if (c.readyState === 1) {
        try { c.send(payload); } catch (_) {}
      }
    }
  });

  sesekoVoiceBridge.onDiscordAudio((monoPcmBuf) => {
    for (const c of clients) {
      if (c.readyState === 1 && c._sesekoListen && c.bufferedAmount < 65536) {
        try {
          c.send(monoPcmBuf, { binary: true });
        } catch (_) {}
      }
    }
  });

  sesekoVoiceBridge.onAnnouncement((info) => {
    let assignedFallback = false;
    for (const c of clients) {
      if (c.readyState !== 1) continue;
      const shouldPlay = Boolean(info.needsClientPlayback && !assignedFallback);
      if (shouldPlay) assignedFallback = true;
      sendJson(c, {
        type: 'announcement',
        text: info.text,
        playViaClient: shouldPlay,
      });
    }
  });

  httpServer.on('upgrade', (req, socket, head) => {
    let parsedUrl;
    try {
      parsedUrl = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
    } catch (_) {
      return;
    }

    if (parsedUrl.pathname !== '/ws/seseko') {
      return; // Başka upgrade handler'ları varsa dokunma
    }

    const auth = authenticateUpgrade(req, parsedUrl);
    if (!auth.ok) {
      socket.write('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }

    wss.handleUpgrade(req, socket, head, (ws) => {
      ws._sesekoAuth = auth;
      ws._sesekoListen = true;
      ws._sesekoMicActive = false;
      ws._isAlive = true;
      wss.emit('connection', ws, req);
    });
  });

  wss.on('connection', (ws) => {
    clients.add(ws);
    logger.info(`[SesekoWS] İstemci bağlandı (${ws._sesekoAuth?.username || 'Anonim'}) — aktif: ${clients.size}`);

    // İlk bağlantı durumu
    sendJson(ws, {
      type: 'welcome',
      user: ws._sesekoAuth,
      status: sesekoVoiceBridge.getStatus(),
      clientsCount: clients.size,
    });

    ws.on('pong', () => {
      ws._isAlive = true;
    });

    ws.on('message', async (data, isBinary) => {
      if (isBinary) {
        // Tarayıcıdan gelen canlı 48kHz Mono Int16 PCM mikrofon sesi -> Discord'a ilet
        const buf = Buffer.isBuffer(data) ? data : Buffer.from(data);
        sesekoVoiceBridge.writeMonoPcm(buf);
        return;
      }

      let msg = null;
      try {
        msg = JSON.parse(data.toString('utf8'));
      } catch (_) {
        return;
      }
      if (!msg || typeof msg !== 'object') return;

      try {
        switch (msg.type) {
          case 'ping':
            sendJson(ws, { type: 'pong', t: msg.t, serverTime: Date.now() });
            break;

          case 'listen':
            ws._sesekoListen = Boolean(msg.enabled);
            break;

          case 'micState':
            ws._sesekoMicActive = Boolean(msg.active);
            break;

          case 'volume': {
            const vol = sesekoVoiceBridge.setOutputVolume(msg.value);
            sendJson(ws, { type: 'volumeUpdated', value: vol });
            break;
          }

          case 'join': {
            if (!msg.guildId || !msg.channelId) {
              sendJson(ws, { type: 'error', message: 'Sunucu ve ses kanalı seçilmelidir.' });
              break;
            }
            const status = await sesekoVoiceBridge.joinChannel(
              String(msg.guildId),
              String(msg.channelId),
              ws._sesekoAuth?.username || 'Web'
            );
            sendJson(ws, { type: 'status', data: status });
            break;
          }

          case 'leave': {
            const status = sesekoVoiceBridge.leaveChannel();
            sendJson(ws, { type: 'status', data: status });
            break;
          }

          case 'getStatus':
            sendJson(ws, { type: 'status', data: sesekoVoiceBridge.getStatus() });
            break;

          default:
            break;
        }
      } catch (err) {
        sendJson(ws, { type: 'error', message: err && err.message ? err.message : 'İşlem başarısız.' });
      }
    });

    ws.on('close', () => {
      clients.delete(ws);
      logger.info(`[SesekoWS] İstemci ayrıldı — aktif: ${clients.size}`);
    });

    ws.on('error', () => {
      clients.delete(ws);
    });
  });

  // Bağlantı canlılık kontrolü (30sn)
  const heartbeat = setInterval(() => {
    for (const ws of clients) {
      if (ws._isAlive === false) {
        clients.delete(ws);
        try { ws.terminate(); } catch (_) {}
        continue;
      }
      ws._isAlive = false;
      try { ws.ping(); } catch (_) {}
    }
  }, 30000);
  if (typeof heartbeat.unref === 'function') heartbeat.unref();

  logger.success('[SesekoWS] Canlı ses köprüsü WebSocket sunucusu hazır (/ws/seseko)');
  return wss;
}

module.exports = {
  attachSesekoWebSocket,
};
