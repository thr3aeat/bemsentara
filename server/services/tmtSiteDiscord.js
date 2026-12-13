'use strict';

/**
 * TMT sitesinin Discord bilgileri (rol, yetki, üye sayısı) — bot token'ıyla REST üzerinden.
 * Gateway'e (bot bağlantısına) ihtiyaç duymaz; hangi sunucu kopyası siteyi sunarsa sunsun çalışır.
 */

const { REST, Routes, PermissionsBitField } = require('discord.js');
const config = require('../../config');

const GUILD_ID = () => config.TMT_GUILD_ID;
let rest = null;
function api() {
  if (!rest) rest = new REST({ version: '10', timeout: 3500, retries: 0 }).setToken(config.TOKEN || '');
  return rest;
}

const DISCORD_CALL_TIMEOUT_MS = 2500;
const cache = new Map(); // key -> { value, until, staleUntil }
const inflight = new Map(); // key -> Promise

function withTimeout(promise, ms, fallback) {
  let timer;
  return Promise.race([
    promise,
    new Promise((resolve) => {
      timer = setTimeout(() => resolve(fallback), ms);
      if (timer.unref) timer.unref();
    }),
  ]).finally(() => clearTimeout(timer));
}

async function cached(key, ttlMs, fn, { staleMs = ttlMs * 3, timeoutMs = 0, fallback } = {}) {
  const now = Date.now();
  const c = cache.get(key);
  if (c && c.until > now) return c.value;

  const startRefresh = () => {
    if (inflight.has(key)) return inflight.get(key);
    const p = Promise.resolve()
      .then(() => fn())
      .then((value) => {
        if (cache.size > 20000) cache.clear();
        const ts = Date.now();
        cache.set(key, { value, until: ts + ttlMs, staleUntil: ts + Math.max(ttlMs, staleMs) });
        return value;
      })
      .finally(() => { inflight.delete(key); });
    inflight.set(key, p);
    return p;
  };

  // Süresi yeni dolmuş ama bayat pencerede olan değeri anında dön, arka planda tazele.
  if (c && c.staleUntil > now) {
    startRefresh().catch(() => {});
    return c.value;
  }

  const pending = startRefresh();
  if (timeoutMs > 0) {
    return withTimeout(pending, timeoutMs, c ? c.value : fallback);
  }
  return pending;
}

async function getGuild() {
  return cached('guild', 10 * 60 * 1000, async () => {
    try {
      return await api().get(Routes.guild(GUILD_ID()), { query: new URLSearchParams({ with_counts: 'true' }) });
    } catch (err) {
      console.warn('[TMTSite] Discord sunucu bilgisi alınamadı:', err.message);
      return null;
    }
  }, { staleMs: 30 * 60 * 1000, timeoutMs: DISCORD_CALL_TIMEOUT_MS, fallback: null });
}

async function getRoles() {
  return cached('roles', 10 * 60 * 1000, async () => {
    try { return await api().get(Routes.guildRoles(GUILD_ID())); } catch (_) { return []; }
  }, { staleMs: 30 * 60 * 1000, timeoutMs: DISCORD_CALL_TIMEOUT_MS, fallback: [] });
}

async function getMember(discordId) {
  if (!/^\d{15,22}$/.test(String(discordId || ''))) return null;
  return cached(`member:${discordId}`, 3 * 60 * 1000, async () => {
    try { return await api().get(Routes.guildMember(GUILD_ID(), String(discordId))); } catch (_) { return null; }
  }, { staleMs: 15 * 60 * 1000, timeoutMs: DISCORD_CALL_TIMEOUT_MS, fallback: null });
}

const norm = (s) => String(s || '').toLocaleLowerCase('tr').trim();

/** Üyenin TMT Discord'undaki durumu: yönetici mi, wiki rolü var mı, görünür roller. */
async function getMemberInfo(discordId) {
  const [guild, roles, member] = await Promise.all([getGuild(), getRoles(), getMember(discordId)]);
  if (!member) return { inGuild: false, isAdmin: false, isWikiRole: false, roles: [] };
  const byId = new Map(roles.map((r) => [r.id, r]));
  const memberRoles = (member.roles || []).map((id) => byId.get(id)).filter(Boolean);
  const ADMIN = PermissionsBitField.Flags.Administrator | PermissionsBitField.Flags.ManageGuild;
  const isOwner = guild && String(guild.owner_id) === String(discordId);
  const isAdmin = isOwner || memberRoles.some((r) => (BigInt(r.permissions || '0') & ADMIN) !== 0n);
  const isWikiRole = memberRoles.some((r) => norm(r.name).includes('wiki'));
  const visible = memberRoles
    .filter((r) => !r.managed && r.id !== GUILD_ID())
    .sort((a, b) => b.position - a.position)
    .slice(0, 12)
    .map((r) => ({ name: r.name, color: r.color ? `#${r.color.toString(16).padStart(6, '0')}` : null }));
  return { inGuild: true, isAdmin, isWikiRole, roles: visible, joinedAt: member.joined_at || null };
}

async function getGuildCounts() {
  const g = await getGuild();
  return g ? { members: g.approximate_member_count || null, online: g.approximate_presence_count || null, name: g.name } : null;
}

// ── Discord CDN ek linklerini yenileme ───────────────────────────────────────
// Discord ek (attachment) linkleri imzalıdır ve ~24 saatte süresi dolar (?ex=&is=&hm=).
// Görseli ekleyen kişi tarayıcı önbelleğinden görmeye devam eder, diğerleri 404 alır.
// Bot token'ıyla /attachments/refresh-urls çağrılarak taze imzalı link alınır.
const CDN_HOSTS = new Set(['cdn.discordapp.com', 'media.discordapp.net']);
const refreshCache = new Map(); // origin+path -> { url, until }

function parseDiscordCdn(raw) {
  let u;
  try { u = new URL(String(raw || '')); } catch (_) { return null; }
  if (u.protocol !== 'https:' || !CDN_HOSTS.has(u.hostname.toLowerCase())) return null;
  return u;
}
function isDiscordCdnUrl(raw) { return !!parseDiscordCdn(raw); }

function expiryMs(u) {
  const ex = parseInt(u.searchParams.get('ex') || '', 16);
  return Number.isFinite(ex) && ex > 0 ? ex * 1000 : 0;
}

/** Discord CDN linkini geçerli (süresi dolmamış) hale getirir. Discord dışı linkte null döner. */
async function freshDiscordCdnUrl(raw) {
  const u = parseDiscordCdn(raw);
  if (!u) return null;
  // Avatar, emoji, ikon vb. süresi dolmaz; yalnızca ekler imzalıdır
  if (!/^\/(?:ephemeral-)?attachments\//.test(u.pathname)) return u.toString();
  const key = `${u.hostname}${u.pathname}`;
  const hit = refreshCache.get(key);
  if (hit && hit.until > Date.now()) return hit.url;

  const remember = (url, exp) => {
    if (refreshCache.size > 5000) refreshCache.clear();
    const until = exp ? Math.min(exp - 10 * 60 * 1000, Date.now() + 12 * 60 * 60 * 1000) : Date.now() + 30 * 60 * 1000;
    refreshCache.set(key, { url, until: Math.max(until, Date.now() + 60 * 1000) });
    return url;
  };

  const exp = expiryMs(u);
  if (exp && exp - Date.now() > 30 * 60 * 1000) return remember(u.toString(), exp);

  const cdn = new URL(u.toString());
  cdn.hostname = 'cdn.discordapp.com';
  try {
    const res = await api().post('/attachments/refresh-urls', { body: { attachment_urls: [cdn.toString()] } });
    const fresh = res?.refreshed_urls?.[0]?.refreshed;
    if (fresh) {
      const fu = new URL(fresh);
      if (u.hostname === 'media.discordapp.net') fu.hostname = 'media.discordapp.net';
      return remember(fu.toString(), expiryMs(fu));
    }
  } catch (err) {
    console.warn('[TMTSite] Discord görsel linki yenilenemedi:', err.message);
  }
  return u.toString();
}

// ── Form yanıtlarını Discord kanalına gönderme (REST, gateway gerektirmez) ───
const FORM_RESPONSE_CHANNEL_ID = String(process.env.TMT_FORM_RESPONSE_CHANNEL_ID || '1579259673536897166').trim();
const FORM_ACCENT_COLORS = {
  grad: 0xc46fc0,
  purple: 0xa855f7,
  blue: 0x5b8def,
  rose: 0xec6b93,
  amber: 0xf5a85e,
  emerald: 0x3fbf7f,
};
const NON_ANSWERABLE_TYPES = new Set(['section', 'title_desc', 'image', 'video']);

function clipText(s, max) {
  const t = String(s ?? '').trim();
  return t.length > max ? `${t.slice(0, max - 1).trimEnd()}…` : t;
}

function formatFormAnswer(val) {
  if (val === undefined || val === null || val === '') return '—';
  if (Array.isArray(val)) return val.join(', ') || '—';
  if (typeof val === 'object') {
    const lines = Object.entries(val).map(([k, v]) => `• **${k}:** ${Array.isArray(v) ? v.join(', ') : v}`);
    return lines.join('\n') || '—';
  }
  return String(val);
}

/** Form gönderildiğinde veya güncellendiğinde TMT Discord kanalına @everyone ile yanıt özeti atar. */
async function sendFormResponseNotification({ form, response, updated = false, siteOrigin = '', responseCount = null } = {}) {
  if (!FORM_RESPONSE_CHANNEL_ID || !form || !response) return false;
  const formUrl = siteOrigin ? `${siteOrigin}/formlar/${encodeURIComponent(form._id)}/yanitlar` : '';
  const formTitle = clipText(form.title || 'TMT Form', 180);
  const who = response.userId
    ? `<@${response.userId}> (${clipText(response.userName || 'Kullanıcı', 64)})`
    : clipText(response.userName || 'Anonim Katılımcı', 64);

  const metaLines = [
    `**Gönderen:** ${who}`,
    ...(response.robloxName ? [`**Roblox:** ${clipText(response.robloxName, 64)}`] : []),
    ...(form.category ? [`**Kategori:** ${clipText(form.category, 50)}`] : []),
    ...(response.score ? [`**Puan:** ${response.score.earned} / ${response.score.total}`] : []),
    ...(formUrl ? [`**İncele:** [Yanıtlar Panelini Aç](${formUrl})`] : []),
  ];

  const fields = [];
  let charBudget = formTitle.length + metaLines.join('\n').length + 250;
  const answerable = (form.questions || []).filter((q) => !NON_ANSWERABLE_TYPES.has(q.type));
  let omitted = 0;

  for (let i = 0; i < answerable.length; i++) {
    const q = answerable[i];
    const name = clipText(`${i + 1}. ${q.title || 'Soru'}`, 240);
    const value = clipText(formatFormAnswer(response.answers?.[q.id]), 900);
    if (fields.length >= 24 || charBudget + name.length + value.length > 5400) {
      omitted = answerable.length - i;
      break;
    }
    fields.push({ name, value, inline: false });
    charBudget += name.length + value.length;
  }
  if (omitted > 0) {
    fields.push({
      name: 'Diğer sorular',
      value: formUrl ? `+${omitted} soru daha — [tümünü siteden görüntüle](${formUrl})` : `+${omitted} soru daha (siteden görüntüle)`,
      inline: false,
    });
  }

  const embed = {
    color: FORM_ACCENT_COLORS[form.accent] || FORM_ACCENT_COLORS.grad,
    title: clipText(`📋 ${formTitle}`, 250),
    ...(formUrl ? { url: formUrl } : {}),
    description: metaLines.join('\n'),
    fields,
    ...(response.avatar && /^https:\/\//.test(response.avatar) ? { thumbnail: { url: response.avatar } } : {}),
    footer: { text: `TMT Formlar${responseCount ? ` · Toplam ${responseCount} yanıt` : ''}` },
    timestamp: new Date(response.updatedAt || response.createdAt || Date.now()).toISOString(),
  };

  const content = updated
    ? `@everyone ✏️ **Form Yanıtı Güncellendi!** — **${formTitle}**`
    : `@everyone 📋 **Yeni Form Yanıtı!** — **${formTitle}**`;

  try {
    await api().post(Routes.channelMessages(FORM_RESPONSE_CHANNEL_ID), {
      body: {
        content,
        embeds: [embed],
        allowed_mentions: { parse: ['everyone'] },
      },
    });
    return true;
  } catch (err) {
    console.warn('[TMTSite] Form yanıtı Discord kanalına gönderilemedi:', err.message);
    return false;
  }
}

module.exports = {
  FORM_RESPONSE_CHANNEL_ID,
  getMemberInfo,
  getGuildCounts,
  cached,
  isDiscordCdnUrl,
  freshDiscordCdnUrl,
  sendFormResponseNotification,
};
