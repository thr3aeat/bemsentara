'use strict';

/**
 * haBoot.js — HA başlatıcısı. `index.js` de başlangıçta buraya devreder; yani sunucuda süreç
 * `npm start`, `node index.js` ya da `node haBoot.js` ile açılsa da aynı yol izlenir.
 *
 * HA şu durumda açıktır: MONGODB_URI tanımlı ve HA_ENABLED=0 DEĞİL. Açıkken önce liderlik kirası
 * alınır. Kira başka makinedeyse bu makine YEDEK modda bekler (yalnızca /api/health cevaplar) ve lider
 * düşünce devralır. Devralmada (veya taze/geçici diskte) data/*.json dosyaları MongoDB'deki kopyadan
 * geri yüklenir. HA kapalıysa doğrudan index.js çalışır.
 *
 * Roller (HA_ROLE=primary|standby, varsayılan: Render'da standby, diğer her yerde primary):
 *  - standby: MongoDB'ye ulaşamazsa asla lider olmaz (çift bot riskine karşı güvenli taraf).
 *  - primary: MongoDB'ye HA_BOOT_FAILOPEN_MS (varsayılan 120 sn) boyunca ulaşamazsa kirasız başlar,
 *    böylece MongoDB kesintisi tek başına botu düşürmez. MongoDB geri gelince kira alınır; kira başka
 *    makinedeyse bu süreç kendini kapatır (fencing).
 *
 * Lider, kirayı yenilerken başkasına geçtiğini öğrenirse kendini kapatır (iki lider olmaz). Çıkarken
 * (deploy/yeniden başlatma) son veri kopyası yazılır ve kira bırakılır; aynı makine liderliği hemen geri alır.
 */

require('dotenv').config();

const http = require('http');
const os = require('os');
const path = require('path');

// Yalnızca açıkça istenirse (HA_ENABLED=1). Otomatik açılma, aynı makinede iki süreç varken
// yedek sürecin portu tutup lideri engellemesine (site kapanması) yol açtı.
// Ana ve yedek Render servisleri istisna: orada HA koddan açıktır (bot/config/haServices.js).
const haServices = require('./bot/config/haServices');
const HA_ENABLED = haServices.haEnabled();

// index.js giriş modülüyken HA'ya devredip erken döndüyse modül önbellekte durur ve yeniden
// çalıştırılmaz; bu yüzden önbellekten silip asıl uygulamayı gerçekten çalıştırırız.
function loadApp() {
  delete require.cache[require.resolve('./index')];
  require('./index');
}

// Pasif servisler (başka Render hesabındaki ikinci kopya): bot/veri/liderlik YOK, yalnızca ana siteye yönlendirir.
// O hesapta servis durdurulamadığı için kopya kodda kapatılır. Kapatmayı geri almak için PASSIVE_OVERRIDE=1.
const PASSIVE_SERVICE_IDS = String(process.env.PASSIVE_SERVICE_IDS || 'srv-d9s59g67bikc738tq910').split(',').map((x) => x.trim()).filter(Boolean);
const IS_PASSIVE = !!process.env.RENDER_SERVICE_ID && PASSIVE_SERVICE_IDS.includes(process.env.RENDER_SERVICE_ID) && process.env.PASSIVE_OVERRIDE !== '1';

if (IS_PASSIVE) {
  const target = (process.env.PRIMARY_BASE_URL || 'https://eko.hs.vc').replace(/\/$/, '');
  const port = Number(process.env.PORT) || 3000;
  http.createServer((req, res) => {
    if (req.url === '/health' || req.url === '/healthz') { res.writeHead(200, { 'Content-Type': 'text/plain' }); return res.end('ok'); }
    res.writeHead(302, { Location: target + (req.url || '/') });
    res.end();
  }).listen(port, () => console.log(`[Pasif] Bu servis (${process.env.RENDER_SERVICE_ID}) pasif: bot çalışmıyor, istekler ${target} adresine yönlendiriliyor.`));
} else if (!HA_ENABLED) {
  if (process.env.HA_ENABLED === '1') console.warn('[HA] HA_ENABLED=1 ama MONGODB_URI yok; HA devre dışı, normal başlatılıyor.');
  process.env.HA_BOOTED = '1';
  loadApp();
} else {
  process.env.HA_BOOTED = '1';
  runHa().catch((err) => {
    console.error('[HA] Başlatıcı hatası:', err && err.stack || err);
    process.exit(1);
  });
}

async function runHa() {
  const mongoose = require('mongoose');
  const { MongoLeaseBackend, waitForLeadership, startRenewal, newHolderId } = require('./bot/services/haLeaseService');
  const { handOffOnListen } = require('./bot/services/standbyHandoff');
  const { restoreSnapshots, startSnapshotPusher, needsRestore, markLeader } = require('./bot/services/dataSnapshotService');

  // Render'da düğüm adı servis kimliğini içerir: başka hesaptaki ikinci servis (aynı MongoDB) bu servisin
// kirasını 'aynı makine' sanıp çalamaz.
  // Ortamda iki servise aynı HA_NODE_NAME verilmiş olabilir; kimlik her zaman eklenir.
  const svcId = process.env.RENDER ? (process.env.RENDER_SERVICE_ID || 'x') : '';
  const node = [process.env.HA_NODE_NAME || (svcId ? 'render' : os.hostname()), svcId].filter(Boolean).join(':');
  // Tercih edilen (ana) servis, kirayı başka servisten de beklemeden devralır.
  const preemptAny = !!process.env.RENDER && haServices.isMain();
  const role = process.env.HA_ROLE || (process.env.RENDER ? 'standby' : 'primary');
  // Render'da işlemci paylaşımlı: açılışta olay döngüsü 35 sn'den uzun kilitlenebiliyor ve kira düşüp kopyalar
  // birbirini deviriyordu. Temiz kapanışta kira hemen bırakıldığından bu süre yalnızca ani çökmede beklenir.
  const ttlMs = Number(process.env.HA_LEASE_TTL_OVERRIDE_MS) || (process.env.RENDER ? 180000 : Number(process.env.HA_LEASE_TTL_MS) || 35000);
  const renewMs = Number(process.env.HA_RENEW_MS) || Math.min(10000, Math.floor(ttlMs / 3.5)); // TTL'nin çok altında yenile
  const snapshotMs = Number(process.env.HA_SNAPSHOT_INTERVAL_MS) || 30000;
  const failOpenMs = process.env.HA_BOOT_FAILOPEN_MS !== undefined ? Number(process.env.HA_BOOT_FAILOPEN_MS) : 120000;
  const port = Number(process.env.PORT) || 3000;
  const dataDir = path.join(__dirname, 'data');
  const log = (msg) => console.log(`[HA ${node}] ${msg}`);
  const sleep = (ms) => new Promise(r => setTimeout(r, ms));

  // Çıkış kancası için ortak durum
  const ctx = { backend: null, holder: null, pusher: null, renewal: null, fenced: false };

  const installExitHook = () => {
    const realExit = process.exit.bind(process);
    let exiting = false;
    process.exit = (code) => {
      if (exiting) return realExit(code);
      exiting = true;
      if (ctx.renewal) ctx.renewal.stop();
      const finish = () => realExit(code);
      setTimeout(finish, 4000).unref(); // takılırsa yine de çık
      (async () => {
        // Discord bağlantısını kapat ve kilidi HEMEN bırak: yeni kopya ~50 sn kilit süresini beklemesin
        // (o arada komutlar 'Uygulama yanıt vermedi' alıyordu).
        try {
          const gl = require.cache[require.resolve('./bot/services/gatewayLock')] ? require('./bot/services/gatewayLock') : null;
          if (gl && gl.isGatewayOwner && gl.isGatewayOwner()) {
            try { const dc = require('./bot/discordClient'); const c = dc.getDiscordClient && dc.getDiscordClient(); if (c) await Promise.race([c.destroy(), sleep(1500)]); } catch (_) {}
            await Promise.race([gl.releaseGateway(), sleep(1500)]);
            log('Çıkış: Discord kilidi bırakıldı.');
          }
        } catch (_) { /* en iyi çaba */ }
        try {
          if (!ctx.fenced && ctx.backend && ctx.holder) {
            if (ctx.pusher) await ctx.pusher.flush();
            await ctx.backend.release({ holder: ctx.holder, now: Date.now() });
            log('Çıkış: son veri kopyası yazıldı, liderlik kirası bırakıldı.');
          }
        } catch (_) { /* en iyi çaba */ }
        finish();
      })();
    };
    process.once('SIGTERM', () => process.exit(0));
    process.once('SIGINT', () => process.exit(0));
  };

  const fence = (reason) => {
    ctx.fenced = true;
    log(`LİDERLİK KAYBEDİLDİ (${reason}). Çift lider olmaması için süreç kapatılıyor; yeniden açılınca yedek modda bekleyecek.`);
    process.exit(0);
  };

  // Yedek süreç de kod güncellemelerini alsın (yoksa eski kodda takılı kalır).
  try { require('./bot/services/gitAutoDeployWatcher').startGitAutoDeployWatcher(30000); } catch (_) { /* git yoksa önemsiz */ }

  // Render ücretsiz planı 15 dk istek gelmezse servisi uyutur; uyuyan yedek devralamaz. Kendi dış
  // adresimize düzenli istek atarak uyanık kalırız (istek Render'ın vekil sunucusundan geçmeli).
  if (process.env.RENDER && process.env.RENDER_EXTERNAL_URL && process.env.HA_KEEPALIVE !== '0') {
    const pingUrl = `${process.env.RENDER_EXTERNAL_URL.replace(/\/+$/, '')}/api/health`;
    setInterval(() => { fetch(pingUrl, { signal: AbortSignal.timeout(20000) }).catch(() => {}); }, 10 * 60 * 1000).unref();
  }

  // Ana ve yedek birbirini de uyanık tutar: biri uyursa kendi kendine uyanamaz.
  for (const url of haServices.peerUrls()) {
    setInterval(() => { fetch(`${url}/api/health`, { signal: AbortSignal.timeout(20000) }).catch(() => {}); }, 7 * 60 * 1000).unref();
  }

  // Alan adı yönlendirmesi (eko.hs.vc) statik DNS üzerinden yönetilir.
  const claimDomain = () => {};

  // 1) Yedek modda sağlık ucu YALNIZCA Render'da: Render bir port dinlenmesini bekler. Aynı makinede
  //    (VDS) portu tutarsa lider süreç siteyi açamaz, bu yüzden orada port tutulmaz.
  const bindStandbyPort = !!process.env.RENDER || process.env.HA_STANDBY_HTTP === '1';
  const primaryBaseUrl = (() => {
    try {
      const raw = String(process.env.BASE_URL || '').trim().replace(/\/+$/, '');
      if (!raw || !/^https?:\/\//i.test(raw)) return null;
      const parsed = new URL(raw);
      if (parsed.hostname.toLowerCase().endsWith('.duckdns.org')) return new URL('https://eko.hs.vc');
      return parsed;
    } catch (_) { return null; }
  })();
  let leading = false; // kira alındı, uygulama yükleniyor
  let leader = null; // teşhis: kirayı tutan düğüm
  const standby = !bindStandbyPort ? null : http.createServer((req, res) => {
    const reqUrl = req.url || '/';
    const isHealth = reqUrl.startsWith('/api/health');
    if (isHealth) {
      res.statusCode = 200;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      return res.end(JSON.stringify({ status: leading ? 'starting' : 'standby', mode: leading ? 'starting' : 'standby', node, leader }));
    }

    const reqHost = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(':')[0].toLowerCase();
    const isApi = reqUrl.startsWith('/api/') || String(req.headers.accept || '').includes('application/json');

    // Kullanıcı yedek Render adresine (*.onrender.com) girdiyse ve BASE_URL farklı bir alan adıysa
    // (ör. eko.hs.vc), aktif düğüme yönlendir.
    if (!isApi && primaryBaseUrl && reqHost && reqHost !== primaryBaseUrl.hostname.toLowerCase()) {
      res.statusCode = 302;
      res.setHeader('Location', `${primaryBaseUrl.origin}${reqUrl}`);
      res.setHeader('Cache-Control', 'no-store');
      return res.end();
    }

    res.statusCode = 503;
    res.setHeader('Retry-After', '5');
    res.setHeader('Cache-Control', 'no-store');
    if (isApi) {
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      return res.end(JSON.stringify({
        error: 'Site birkaç saniyeliğine güncelleniyor, lütfen tekrar dene.',
        activeUrl: primaryBaseUrl ? primaryBaseUrl.origin : null,
      }));
    }

    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    const targetHref = primaryBaseUrl ? `${primaryBaseUrl.origin}${reqUrl}` : reqUrl;
    res.end(`<!doctype html><html lang="tr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="refresh" content="3"><title>EkoYıldız · Güncelleniyor</title><style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#000;color:#f5f5f7;font-family:-apple-system,BlinkMacSystemFont,"SF Pro Display",sans-serif;text-align:center;padding:24px}.card{max-width:460px;padding:32px;border-radius:24px;background:rgba(28,28,30,.9);border:1px solid rgba(255,255,255,.12)}h1{font-size:22px;margin:0 0 10px}p{font-size:15px;color:#a1a1a6;line-height:1.5;margin:0 0 20px}.btn{display:inline-block;padding:12px 22px;border-radius:999px;background:#0a84ff;color:#fff;text-decoration:none;font-weight:600;font-size:14px}</style></head><body><div class="card"><h1>Site güncelleniyor</h1><p>Birkaç saniye içinde açılacak. Sayfa otomatik olarak yenilenecek, bir şey yapmana gerek yok.</p><a class="btn" href="${targetHref.replace(/"/g, '&quot;')}">Yenile</a></div></body></html>`);
  });
  if (standby) {
    await new Promise((resolve) => {
      standby.once('error', (err) => { log(`Yedek sağlık ucu açılamadı (${err.code || err.message}), portsuz bekleniyor.`); resolve(); });
      standby.listen(port, () => { log(`Yedek sağlık ucu :${port} üzerinde dinleniyor (rol: ${role}).`); resolve(); });
    });
  } else {
    log(`Yedek modda portsuz bekleniyor (rol: ${role}).`);
  }
  const refreshLeader = async (b) => {
    const doc = await b.current().catch(() => null);
    leader = doc && doc.expiresAt > Date.now() ? { node: doc.node, svc: doc.svc || null } : null;
  };
  const closeStandby = () => new Promise((resolve) => {
    if (!standby || !standby.listening) return resolve();
    if (typeof standby.closeAllConnections === 'function') standby.closeAllConnections();
    standby.close(() => resolve());
  });

  const connect = () => mongoose.createConnection(process.env.MONGODB_URI, { serverSelectionTimeoutMS: 8000 }).asPromise();

  // 2) Ortak MongoDB bağlantısı. Birincil düğüm sınırlı süre dener; yedek düğüm sonsuza dek bekler.
  const startedAt = Date.now();
  let conn = null;
  for (;;) {
    try { conn = await connect(); break; } catch (err) {
      const waited = Date.now() - startedAt;
      if (role === 'primary' && waited >= failOpenMs) break;
      log(`MongoDB'ye ulaşılamadı (${err.message}), yedek modda yeniden denenecek.`);
      await sleep(10000);
    }
  }

  // 2b) Birincil düğüm, MongoDB yokken kirasız başlar; MongoDB gelince kira alınır veya süreç kapanır.
  if (!conn) {
    log(`MongoDB ${Math.round(failOpenMs / 1000)} sn'dir yok: birincil düğüm kirasız başlatılıyor (MongoDB gelince kira kontrol edilecek).`);
    await closeStandby();
    installExitHook();
    claimDomain();
    loadApp();
    (async () => {
      let c;
      for (;;) { try { c = await connect(); break; } catch (_) { await sleep(10000); } }
      const backend = new MongoLeaseBackend(c.db.collection('ha_lease'));
      const holder = newHolderId(node);
      const res = await backend.acquire({ holder, node, ttlMs, now: Date.now() }).catch(() => ({ acquired: true }));
      if (!res.acquired) return fence('MongoDB geri geldi, kira başka düğümde');
      Object.assign(ctx, { backend, holder });
      ctx.pusher = startSnapshotPusher({ collection: c.db.collection('ha_file_snapshots'), dir: dataDir, intervalMs: snapshotMs, log });
      ctx.renewal = startRenewal({ backend, node, holder, ttlMs, intervalMs: renewMs, log, onLost: fence });
      log('MongoDB geri geldi, liderlik kirası alındı.');
    })().catch(() => {});
    return;
  }

  const backend = new MongoLeaseBackend(conn.db.collection('ha_lease'));
  const snapshots = conn.db.collection('ha_file_snapshots');

  // 3) Lider olana kadar bekle
  // Render deploy'unda yeni örnek, aynı adlı (render) eski örneğin kirasını beklemeden devralır;
  // aksi halde 30-40 sn boyunca kullanıcılar 'Bu düğüm yedek modda' sayfası görüyordu.
  const preemptSameNode = process.env.HA_PREEMPT_SAME_NODE
    ? process.env.HA_PREEMPT_SAME_NODE === '1'
    : !!process.env.RENDER;
  refreshLeader(backend);
  const leaderTimer = standby ? setInterval(() => refreshLeader(backend), 15000) : null;
  const { holder, takeover, firstEver } = await waitForLeadership({ backend, node, ttlMs, pollMs: Math.min(renewMs, 3000), log, preemptSameNode, preemptAny });
  log(`LİDER oldum (${firstEver ? 'ilk lider' : takeover ? 'devralma' : 'aynı makine yeniden başladı'}).`);
  clearInterval(leaderTimer);
  leading = true;

  // Kirayı HEMEN yenilemeye başla: veri geri yükleme (60 sn sürebiliyor) ve uygulama yüklemesi
  // sırasında kira düşerse başka kopya araya giriyor ve kopyalar birbirini sonsuza dek düşürüyordu.
  Object.assign(ctx, { backend, holder });
  ctx.renewal = startRenewal({ backend, node, holder, ttlMs, intervalMs: renewMs, log, onLost: fence });
  installExitHook();

  // 4) Devralmada veya yerel disk taze/geçici ise (Render), güncel dosya verisini MongoDB'den geri yükle.
  //    index.js dosyaları okumadan önce yapılmalı.
  if (needsRestore({ takeover, dir: dataDir })) {
    try {
      const restored = await restoreSnapshots({ collection: snapshots, dir: dataDir });
      log(`${restored.length} veri dosyası MongoDB'den geri yüklendi (${takeover ? 'devralma' : 'taze disk'}).`);
    } catch (err) {
      log(`Veri geri yükleme hatası (yerel dosyalarla devam): ${err.message}`);
    }
  }
  markLeader({ dir: dataDir, node });

  // 5) Dosya verisini düzenli yansıt (geri yükleme bittikten SONRA: eksik dosyalar kopyayı ezmesin)
  ctx.pusher = startSnapshotPusher({ collection: snapshots, dir: dataDir, intervalMs: snapshotMs, log });
  claimDomain();

  // 6) Asıl uygulama (sağlık ucu, uygulama portu dinleyene kadar açık kalır)
  handOffOnListen({ standby, port, close: closeStandby });
  loadApp();
}
