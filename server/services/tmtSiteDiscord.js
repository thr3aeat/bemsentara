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
  if (!rest) rest = new REST({ version: '10' }).setToken(config.TOKEN || '');
  return rest;
}

const cache = new Map(); // key -> { value, until }
async function cached(key, ttlMs, fn) {
  const c = cache.get(key);
  if (c && c.until > Date.now()) return c.value;
  const value = await fn();
  if (cache.size > 20000) cache.clear();
  cache.set(key, { value, until: Date.now() + ttlMs });
  return value;
}

async function getGuild() {
  return cached('guild', 5 * 60 * 1000, async () => {
    try {
      return await api().get(Routes.guild(GUILD_ID()), { query: new URLSearchParams({ with_counts: 'true' }) });
    } catch (err) {
      console.warn('[TMTSite] Discord sunucu bilgisi alınamadı:', err.message);
      return null;
    }
  });
}

async function getRoles() {
  return cached('roles', 5 * 60 * 1000, async () => {
    try { return await api().get(Routes.guildRoles(GUILD_ID())); } catch (_) { return []; }
  });
}

async function getMember(discordId) {
  if (!/^\d{15,22}$/.test(String(discordId || ''))) return null;
  return cached(`member:${discordId}`, 60 * 1000, async () => {
    try { return await api().get(Routes.guildMember(GUILD_ID(), String(discordId))); } catch (_) { return null; }
  });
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

module.exports = { getMemberInfo, getGuildCounts, cached, isDiscordCdnUrl, freshDiscordCdnUrl };
