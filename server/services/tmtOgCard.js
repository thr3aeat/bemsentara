'use strict';

/**
 * TMT sitesi bağlantı önizleme kartları (1200x630 PNG, @napi-rs/canvas).
 * Discord / WhatsApp / X'te tmt.my.to bağlantısı paylaşılınca görünen büyük görsel.
 *  - wiki yazısı: kapak (yoksa TMT afişi) üstünde kategori, başlık, özet, yazar
 *  - profil: avatar, ad, rol, kısa bio
 * Üretilen kartlar bellekte önbelleklenir.
 */

const path = require('path');

const W = 1200, H = 630;
const FONT_DIR = path.join(__dirname, '..', 'assets', 'fonts');
const PUB = path.join(__dirname, '..', 'public', 'tmt');
const BANNER = path.join(PUB, 'og-banner.jpg');
const LOGO = path.join(PUB, 'logo.png');
const GRAD = ['#6e86d8', '#b06bc4', '#ec7aa0', '#f5a85e'];

let canvasLib = null;
function lib() {
  if (canvasLib) return canvasLib;
  canvasLib = require('@napi-rs/canvas');
  const reg = (file, family) => { try { canvasLib.GlobalFonts.registerFromPath(path.join(FONT_DIR, file), family); } catch (_) {} };
  reg('Inter-Regular.otf', 'TMT Regular');
  reg('Inter-SemiBold.otf', 'TMT SemiBold');
  reg('Inter-Bold.otf', 'TMT Bold');
  reg('Inter-ExtraBold.otf', 'TMT ExtraBold');
  return canvasLib;
}

const cache = new Map(); // key -> { buf, at }
const CACHE_MS = 6 * 60 * 60 * 1000;
const imgCache = new Map();

async function loadLocal(file) {
  if (imgCache.has(file)) return imgCache.get(file);
  const img = await lib().loadImage(file);
  imgCache.set(file, img);
  return img;
}

/** Uzak görseli güvenli biçimde indir (yalnızca https, 5 sn, en fazla 4 MB). */
async function loadRemote(url) {
  if (!/^https:\/\//.test(String(url || ''))) return null;
  try {
    // Süresi dolmuş Discord ek linklerini önce yenile
    try {
      const fresh = await require('./tmtSiteDiscord').freshDiscordCdnUrl(url);
      if (fresh) url = fresh;
    } catch (_) {}
    const r = await fetch(url, { signal: AbortSignal.timeout(5000), redirect: 'follow' });
    if (!r.ok) return null;
    const len = Number(r.headers.get('content-length') || 0);
    if (len > 4 * 1024 * 1024) return null;
    const buf = Buffer.from(await r.arrayBuffer());
    if (buf.length > 4 * 1024 * 1024) return null;
    return await lib().loadImage(buf);
  } catch (_) {
    return null;
  }
}

function rr(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
}

function wrapLines(ctx, text, maxW, maxLines) {
  const words = String(text || '').split(/\s+/).filter(Boolean);
  const lines = []; let cur = '';
  for (const w of words) {
    const t = cur ? `${cur} ${w}` : w;
    if (ctx.measureText(t).width <= maxW || !cur) cur = t; else { lines.push(cur); cur = w; }
  }
  if (cur) lines.push(cur);
  if (lines.length > maxLines) {
    const keep = lines.slice(0, maxLines);
    let last = keep[maxLines - 1];
    while (ctx.measureText(`${last}…`).width > maxW && last.length) last = last.slice(0, -1);
    keep[maxLines - 1] = `${last.trimEnd()}…`;
    return keep;
  }
  return lines;
}

function drawCover(ctx, img, alpha = 1) {
  const s = Math.max(W / img.width, H / img.height);
  const w = img.width * s, h = img.height * s;
  ctx.globalAlpha = alpha;
  ctx.drawImage(img, (W - w) / 2, (H - h) / 2, w, h);
  ctx.globalAlpha = 1;
}

function gradient(ctx, x0, y0, x1, y1) {
  const g = ctx.createLinearGradient(x0, y0, x1, y1);
  GRAD.forEach((c, i) => g.addColorStop(i / (GRAD.length - 1), c));
  return g;
}

async function baseCard(ctx, bgImage) {
  ctx.fillStyle = '#0b0c10';
  ctx.fillRect(0, 0, W, H);
  if (bgImage) drawCover(ctx, bgImage, 1);
  // Okunabilirlik için soldan koyulaşan perde
  const shade = ctx.createLinearGradient(0, 0, W, 0);
  shade.addColorStop(0, 'rgba(8,9,13,0.94)');
  shade.addColorStop(0.55, 'rgba(8,9,13,0.80)');
  shade.addColorStop(1, 'rgba(8,9,13,0.45)');
  ctx.fillStyle = shade;
  ctx.fillRect(0, 0, W, H);
  // Alt degrade şerit
  ctx.fillStyle = gradient(ctx, 0, 0, W, 0);
  ctx.fillRect(0, H - 10, W, 10);
  // Logo + marka
  try {
    const logo = await loadLocal(LOGO);
    ctx.drawImage(logo, 64, 52, 64, 64);
  } catch (_) {}
  ctx.fillStyle = '#ffffff';
  ctx.font = '30px "TMT ExtraBold"';
  ctx.textBaseline = 'middle';
  ctx.fillText('TMT', 142, 86);
}

function pill(ctx, text, x, y) {
  ctx.font = '22px "TMT SemiBold"';
  const w = ctx.measureText(text).width + 36;
  rr(ctx, x, y, w, 44, 22);
  ctx.fillStyle = gradient(ctx, x, y, x + w, y);
  ctx.fill();
  ctx.fillStyle = '#ffffff';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, x + 18, y + 23);
  return w;
}

function host(siteHost) {
  return String(siteHost || 'tmt.my.to').replace(/:\d+$/, '');
}

async function renderWikiCard(post, { siteHost } = {}) {
  const key = `wiki:${post._id}:${new Date(post.updatedAt || 0).getTime()}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.buf;

  const { createCanvas } = lib();
  const canvas = createCanvas(W, H);
  const ctx = canvas.getContext('2d');
  const bg = (post.cover && await loadRemote(post.cover)) || await loadLocal(BANNER).catch(() => null);
  await baseCard(ctx, bg);

  // Sağ üst: "WIKI" etiketi
  ctx.font = '22px "TMT Bold"';
  ctx.fillStyle = 'rgba(255,255,255,0.75)';
  ctx.textAlign = 'right';
  ctx.fillText('TMT WIKI', W - 64, 86);
  ctx.textAlign = 'left';

  let y = 170;
  if (post.category) { pill(ctx, post.category, 64, y); y += 74; } else y += 16;

  ctx.fillStyle = '#ffffff';
  ctx.textBaseline = 'top';
  ctx.font = '64px "TMT ExtraBold"';
  let lines = wrapLines(ctx, post.title, 860, 2);
  if (lines.length === 2 && ctx.measureText(lines[1]).width > 860) lines = wrapLines(ctx, post.title, 860, 2);
  for (const line of lines) { ctx.fillText(line, 64, y); y += 76; }

  if (post.summary) {
    y += 10;
    ctx.font = '28px "TMT Regular"';
    ctx.fillStyle = 'rgba(235,238,245,0.82)';
    for (const line of wrapLines(ctx, post.summary, 900, 2)) { ctx.fillText(line, 64, y); y += 40; }
  }

  // Alt satır: yazar · tarih · alan adı
  ctx.textBaseline = 'middle';
  ctx.font = '24px "TMT SemiBold"';
  ctx.fillStyle = 'rgba(255,255,255,0.92)';
  const date = new Date(post.updatedAt || post.createdAt || Date.now()).toLocaleDateString('tr-TR', { day: 'numeric', month: 'long', year: 'numeric' });
  ctx.fillText(`${post.authorName || 'TMT'}   ·   ${date}`, 64, H - 62);
  ctx.textAlign = 'right';
  ctx.fillStyle = 'rgba(255,255,255,0.65)';
  ctx.fillText(host(siteHost), W - 64, H - 62);
  ctx.textAlign = 'left';

  const buf = canvas.toBuffer('image/png');
  cache.set(key, { buf, at: Date.now() });
  if (cache.size > 500) cache.delete(cache.keys().next().value);
  return buf;
}

async function renderProfileCard(profile, { roleLabel, siteHost } = {}) {
  const key = `profil:${profile._id}:${profile.name}:${profile.avatar}:${(profile.bio || '').length}:${roleLabel || ''}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.buf;

  const { createCanvas } = lib();
  const canvas = createCanvas(W, H);
  const ctx = canvas.getContext('2d');
  await baseCard(ctx, await loadLocal(BANNER).catch(() => null));

  // Avatar halkası
  const cx = 64 + 110, cy = 330, r = 110;
  ctx.beginPath(); ctx.arc(cx, cy, r + 8, 0, Math.PI * 2); ctx.fillStyle = gradient(ctx, cx - r, cy - r, cx + r, cy + r); ctx.fill();
  const avatar = await loadRemote(profile.avatar) || await loadLocal(LOGO).catch(() => null);
  ctx.save();
  ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.closePath(); ctx.clip();
  ctx.fillStyle = '#1b1e27'; ctx.fillRect(cx - r, cy - r, r * 2, r * 2);
  if (avatar) ctx.drawImage(avatar, cx - r, cy - r, r * 2, r * 2);
  ctx.restore();

  const x = 340;
  let y = 220;
  if (roleLabel) { pill(ctx, roleLabel, x, y); y += 70; } else y += 20;
  ctx.fillStyle = '#ffffff';
  ctx.textBaseline = 'top';
  ctx.font = '62px "TMT ExtraBold"';
  for (const line of wrapLines(ctx, profile.name || 'TMT Üyesi', 780, 1)) { ctx.fillText(line, x, y); y += 74; }
  ctx.font = '28px "TMT Regular"';
  ctx.fillStyle = 'rgba(235,238,245,0.82)';
  for (const line of wrapLines(ctx, profile.bio || 'TMT topluluğunun bir üyesi.', 780, 3)) { ctx.fillText(line, x, y); y += 40; }

  ctx.textBaseline = 'middle';
  ctx.font = '24px "TMT SemiBold"';
  ctx.fillStyle = 'rgba(255,255,255,0.65)';
  ctx.textAlign = 'right';
  ctx.fillText(`${host(siteHost)}  ·  Profil`, W - 64, H - 62);
  ctx.textAlign = 'left';

  const buf = canvas.toBuffer('image/png');
  cache.set(key, { buf, at: Date.now() });
  if (cache.size > 500) cache.delete(cache.keys().next().value);
  return buf;
}

module.exports = { renderWikiCard, renderProfileCard };
