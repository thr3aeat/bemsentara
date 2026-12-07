'use strict';

/**
 * TMT sitesi kötüye kullanım / DDoS kalkanı (uygulama katmanı).
 *
 * - IP ve kullanıcı başına kayan pencere limitleri (okuma, yazma, yorum, destek…).
 * - Limiti defalarca aşan IP'ler bir süre tamamen engellenir (ceza kutusu).
 * - Bellek şişirme saldırısına karşı tablo boyutu sınırlı.
 * - Sıkı güvenlik başlıkları (CSP: yalnızca kendi dosyalarımız + YouTube gömme).
 *
 * Not: Bu katman uygulamayı korur; ağ seviyesindeki büyük (L3/L4) saldırıları ancak
 * Cloudflare gibi bir vekil durdurabilir.
 */

const buckets = new Map();   // key -> { n, reset }
const strikes = new Map();   // ip  -> { n, reset }
const jailed = new Map();    // ip  -> until
const MAX_KEYS = 200000;

const STRIKE_WINDOW_MS = 10 * 60 * 1000;
const STRIKES_TO_JAIL = 25;
const JAIL_MS = 30 * 60 * 1000;

setInterval(() => {
  const now = Date.now();
  for (const [k, b] of buckets) if (b.reset < now) buckets.delete(k);
  for (const [k, s] of strikes) if (s.reset < now) strikes.delete(k);
  for (const [k, until] of jailed) if (until < now) jailed.delete(k);
}, 60 * 1000).unref();

function clientIp(req) {
  return String(req.ip || req.socket?.remoteAddress || 'bilinmiyor');
}

function hit(key, max, windowMs) {
  const now = Date.now();
  if (buckets.size > MAX_KEYS) buckets.clear(); // bellek saldırısına karşı emniyet
  let b = buckets.get(key);
  if (!b || b.reset < now) {
    b = { n: 0, reset: now + windowMs };
    buckets.set(key, b);
  }
  b.n += 1;
  return { ok: b.n <= max, retryMs: b.reset - now };
}

function strike(ip) {
  const now = Date.now();
  let s = strikes.get(ip);
  if (!s || s.reset < now) {
    s = { n: 0, reset: now + STRIKE_WINDOW_MS };
    strikes.set(ip, s);
  }
  s.n += 1;
  if (s.n >= STRIKES_TO_JAIL) {
    jailed.set(ip, now + JAIL_MS);
    strikes.delete(ip);
    console.warn(`[TMTSiteGuard] ${ip} ${JAIL_MS / 60000} dk engellendi (limit ihlalleri).`);
  }
}

function isJailed(ip) {
  const until = jailed.get(ip);
  if (!until) return false;
  if (until < Date.now()) { jailed.delete(ip); return false; }
  return true;
}

/** Tüm TMT site isteklerinin önünde: ceza kutusu + genel IP limiti. */
function guardAll(req, res, next) {
  const ip = clientIp(req);
  if (isJailed(ip)) {
    res.set('Retry-After', String(Math.ceil(JAIL_MS / 1000)));
    return res.status(429).type('text/plain').send('Çok fazla istek gönderdiniz. Lütfen daha sonra tekrar deneyin.');
  }
  // Genel tavan: dakikada 240 istek (sayfa + API + polling rahat sığar)
  const r = hit(`all|${ip}`, 240, 60 * 1000);
  if (!r.ok) {
    strike(ip);
    res.set('Retry-After', String(Math.ceil(r.retryMs / 1000)));
    return res.status(429).json({ error: 'Çok fazla istek. Biraz yavaşla.' });
  }
  next();
}

/**
 * Belirli bir uç için limit. by: 'ip' | 'user' (kullanıcı yoksa IP'ye düşer).
 * Örn. limit('yorum', 3, 60_000, 'user')
 */
function limit(name, max, windowMs, by = 'ip') {
  return (req, res, next) => {
    const ip = clientIp(req);
    const who = by === 'user' && req.user?.discordId ? `u:${req.user.discordId}` : `ip:${ip}`;
    const r = hit(`${name}|${who}`, max, windowMs);
    if (!r.ok) {
      strike(ip);
      res.set('Retry-After', String(Math.ceil(r.retryMs / 1000)));
      const sec = Math.ceil(r.retryMs / 1000);
      return res.status(429).json({ error: `Çok hızlı gidiyorsun. ${sec > 90 ? Math.ceil(sec / 60) + ' dk' : sec + ' sn'} sonra tekrar dene.` });
    }
    next();
  };
}

const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self' https: data:",
  "font-src 'self'",
  "connect-src 'self'",
  "frame-src https://www.youtube-nocookie.com https://www.youtube.com",
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "object-src 'none'",
].join('; ');

function securityHeaders(req, res, next) {
  res.set('Content-Security-Policy', CSP);
  res.set('X-Frame-Options', 'DENY');
  res.set('X-Content-Type-Options', 'nosniff');
  res.set('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.set('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=()');
  next();
}

module.exports = { guardAll, limit, securityHeaders, clientIp };
