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

// ── TMT Resmî Rütbe Hiyerarşisi (OR-1/A → OF-10 Mareşal) ─────────────────────
let SYNC_RANK_ROLES = {};
try {
  SYNC_RANK_ROLES = require('../../bot/config/tmtRoleSync').RANK_ROLES || {};
} catch (_) { /* yedek: yalnızca rol adından eşleştir */ }

const TMT_RANKS = [
  { order: 5, code: 'OR-1/A', name: 'Acemi Er', roleKey: 'OR-1/A', aliases: ['or-1/a', 'acemi er'] },
  { order: 6, code: 'OR-1/B', name: 'Er', roleKey: 'OR-1/B', aliases: ['or-1/b'] },
  { order: 10, code: 'OR-1/C', name: 'Sözleşmeli Er', roleKey: 'OR-1/C', aliases: ['or-1/c', 'sözleşmeli er'] },
  { order: 20, code: 'OR-2', name: 'Onbaşı', roleKey: 'OR-2', aliases: ['or-2', 'onbaşı'] },
  { order: 25, code: 'OR-3', name: 'Çavuş', roleKey: 'OR-3', aliases: ['or-3', 'çavuş'] },
  { order: 30, code: 'OR-4', name: 'Uzman Onbaşı', roleKey: 'OR-4', aliases: ['or-4', 'uzman onbaşı'] },
  { order: 35, code: 'OR-5', name: 'Uzman Çavuş', roleKey: 'OR-5', aliases: ['or-5', 'uzman çavuş'] },
  { order: 40, code: 'OR-6', name: 'Astsubay Çavuş', roleKey: 'OR-6', aliases: ['or-6', 'astsubay çavuş', 'astsubay kıdemli çavuş'] },
  { order: 50, code: 'OR-7', name: 'Astsubay Üstçavuş', roleKey: 'OR-7', aliases: ['or-7', 'astsubay üstçavuş', 'astsubay kıdemli üstçavuş'] },
  { order: 60, code: 'OR-8', name: 'Astsubay Başçavuş', roleKey: 'OR-8', aliases: ['or-8', 'astsubay başçavuş'] },
  { order: 65, code: 'OR-9', name: 'Astsubay Kd. Başçavuş', roleKey: 'OR-9', aliases: ['or-9', 'or-9/a', 'astsubay kıdemli başçavuş'] },
  { order: 75, code: 'Emekli', name: 'Emekli Personel', roleKey: 'Emekli Personel', aliases: ['emekli personel', 'emekli subay'] },
  { order: 80, code: 'OF-1/A', name: 'Asteğmen', roleKey: 'OF-1/A', aliases: ['of-1/a', 'asteğmen'] },
  { order: 85, code: 'OF-1/B', name: 'Teğmen', roleKey: 'OF-1/B', aliases: ['of-1/b', 'teğmen'] },
  { order: 90, code: 'OF-1/C', name: 'Üsteğmen', roleKey: 'OF-1/C', aliases: ['of-1/c', 'üsteğmen'] },
  { order: 95, code: 'OF-2', name: 'Yüzbaşı', roleKey: 'OF-2', aliases: ['of-2', 'yüzbaşı'] },
  { order: 100, code: 'OF-3', name: 'Binbaşı', roleKey: 'OF-3', aliases: ['of-3', 'binbaşı'] },
  { order: 105, code: 'OF-4', name: 'Yarbay', roleKey: 'OF-4', aliases: ['of-4', 'yarbay'] },
  { order: 110, code: 'OF-5', name: 'Albay', roleKey: 'OF-5', aliases: ['of-5', 'albay'] },
  { order: 115, code: 'OF-6', name: 'Tuğgeneral', roleKey: 'OF-6', aliases: ['of-6', 'tuğgeneral'] },
  { order: 120, code: 'OF-7', name: 'Tümgeneral', roleKey: 'OF-7', aliases: ['of-7', 'tümgeneral'] },
  { order: 125, code: 'OF-8', name: 'Korgeneral', roleKey: 'OF-8', aliases: ['of-8', 'korgeneral'] },
  { order: 135, code: 'OF-9', name: 'Orgeneral', roleKey: 'OF-9', aliases: ['of-9', 'orgeneral'] },
  { order: 150, code: 'Paşa', name: 'Paşa', roleKey: 'Paşa', aliases: ['paşa'] },
  { order: 230, code: 'GK', name: 'Genelkurmay', roleKey: 'Genelkurmay', aliases: ['genelkurmay', 'genelkurmay başkan yardımcısı'] },
  { order: 235, code: 'GKB', name: 'Genelkurmay Başkanı', roleKey: 'Genelkurmay Başkanı', aliases: ['genelkurmay başkanı'] },
  { order: 240, code: 'YAŞ', name: 'Yüksek Askerî Şûra', roleKey: 'Yüksek Askerî Şûra', aliases: ['yüksek askerî şûra', 'yüksek askeri şura', 'yaş'] },
  { order: 250, code: 'YK', name: 'Yönetim Kurulu', roleKey: 'Yönetim Kurulu', aliases: ['yönetim kurulu'] },
  { order: 251, code: 'YKBY', name: 'Yönetim Kurulu Bşk. Yrd.', roleKey: 'Yönetim Kurulu Başkan Y.', aliases: ['yönetim kurulu başkan y.', 'yönetim kurulu başkan yardımcısı'] },
  { order: 252, code: 'YKB', name: 'Yönetim Kurulu Başkanı', roleKey: 'Yönetim Kurulu Başkanı', aliases: ['yönetim kurulu başkanı'] },
  { order: 255, code: 'OF-10', name: 'Mareşal', roleKey: 'OF-10 Mareşal', aliases: ['of-10', 'mareşal'] },
].map((r) => ({
  order: r.order,
  code: r.code,
  name: r.name,
  label: r.code === r.name ? r.name : `${r.code} ${r.name}`,
  roleId: SYNC_RANK_ROLES[r.roleKey] || null,
  aliases: r.aliases,
}));

const RANK_BY_ORDER = new Map(TMT_RANKS.map((r) => [r.order, r]));
const RANK_BY_ROLE_ID = new Map(TMT_RANKS.filter((r) => r.roleId).map((r) => [String(r.roleId), r]));

function getRankByOrder(order) {
  const r = RANK_BY_ORDER.get(Number(order));
  return r ? { order: r.order, code: r.code, name: r.name, label: r.label } : null;
}

function resolveMemberRank(memberRoles) {
  let best = null;
  for (const role of memberRoles || []) {
    let matched = RANK_BY_ROLE_ID.get(String(role.id)) || null;
    if (!matched) {
      const rn = norm(role.name);
      for (const r of TMT_RANKS) {
        if (rn === norm(r.name) || rn === norm(r.label) || rn === norm(r.code)
          || r.aliases.some((a) => rn === a || rn.startsWith(`${a} `) || rn.includes(`[${a}]`))) {
          matched = r;
          break;
        }
      }
    }
    if (matched && (!best || matched.order > best.order)) best = matched;
  }
  return best ? { order: best.order, code: best.code, name: best.name, label: best.label } : null;
}

/** Üyenin TMT Discord'undaki durumu: yönetici mi, wiki rolü var mı, rütbesi, görünür roller. */
async function getMemberInfo(discordId) {
  const [guild, roles, member] = await Promise.all([getGuild(), getRoles(), getMember(discordId)]);
  if (!member) return { inGuild: false, isAdmin: false, isWikiRole: false, rank: null, roles: [] };
  const byId = new Map(roles.map((r) => [r.id, r]));
  const memberRoles = (member.roles || []).map((id) => byId.get(id)).filter(Boolean);
  const ADMIN = PermissionsBitField.Flags.Administrator | PermissionsBitField.Flags.ManageGuild;
  const isOwner = guild && String(guild.owner_id) === String(discordId);
  const isAdmin = isOwner || memberRoles.some((r) => (BigInt(r.permissions || '0') & ADMIN) !== 0n);
  const isWikiRole = memberRoles.some((r) => norm(r.name).includes('wiki'));
  const rank = resolveMemberRank(memberRoles);
  const visible = memberRoles
    .filter((r) => !r.managed && r.id !== GUILD_ID())
    .sort((a, b) => b.position - a.position)
    .slice(0, 12)
    .map((r) => ({ name: r.name, color: r.color ? `#${r.color.toString(16).padStart(6, '0')}` : null }));
  return { inGuild: true, isAdmin, isWikiRole, rank, roles: visible, joinedAt: member.joined_at || null };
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

// Form başlığı/kategorisine göre otomatik sorumlu yetkili rollerini seçer
const FORM_ROLE_MAP = {
  YK: '1579262454704246806',
  YK_BY: '1579262455853482096',
  ORDU_YONETIM: '1579262456285634660',
  YONETIM_EKIBI: '1579262448622370927',
  MEDYA_DIR: '1579262441601237162',
  MEDYA_YETKILI: '1579262441173426356',
  DISISLERI: '1579262267743015043',
  SINAV: '1579262440586088448',
};

function resolveFormStaffRoles(form) {
  const hay = `${form?.title || ''} ${form?.category || ''}`.toLocaleLowerCase('tr');
  const set = new Set();
  if (/medya/.test(hay)) {
    set.add(FORM_ROLE_MAP.MEDYA_DIR);
    set.add(FORM_ROLE_MAP.MEDYA_YETKILI);
  }
  if (/foreign|dışişleri|disisleri|diplomasi/.test(hay)) {
    set.add(FORM_ROLE_MAP.DISISLERI);
  }
  if (/sınav|sinav|test|eğitim|egitim/.test(hay)) {
    set.add(FORM_ROLE_MAP.SINAV);
  }
  if (/general|subay|şef|sef|branş|brans|komutan/.test(hay)) {
    set.add(FORM_ROLE_MAP.YK);
    set.add(FORM_ROLE_MAP.YK_BY);
    set.add(FORM_ROLE_MAP.ORDU_YONETIM);
  }
  if (!set.size) {
    set.add(FORM_ROLE_MAP.YK);
    set.add(FORM_ROLE_MAP.YONETIM_EKIBI);
  } else {
    set.add(FORM_ROLE_MAP.YK);
  }
  return [...set];
}

/** Form gönderildiğinde veya güncellendiğinde TMT Discord kanalına ilgili yetkili rolleriyle yanıt özeti atar. */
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

  const staffRoles = resolveFormStaffRoles(form);
  const roleMentions = staffRoles.map((id) => `<@&${id}>`).join(' ');
  const content = updated
    ? `@everyone ${roleMentions}\n✏️ **Form Yanıtı Güncellendi!** — **${formTitle}**`
    : `@everyone ${roleMentions}\n📋 **Yeni Form Yanıtı! İlgilenilmesi Gerekiyor:** **${formTitle}**`;

  const components = formUrl
    ? [{ type: 1, components: [{ type: 2, style: 5, label: '📋 Yanıtlar Panelini Aç', url: formUrl }] }]
    : undefined;

  try {
    await api().post(Routes.channelMessages(FORM_RESPONSE_CHANNEL_ID), {
      body: {
        content,
        embeds: [embed],
        ...(components ? { components } : {}),
        allowed_mentions: { parse: ['everyone'], roles: staffRoles },
      },
    });
    return true;
  } catch (err) {
    console.warn('[TMTSite] Form yanıtı Discord kanalına gönderilemedi:', err.message);
    return false;
  }
}

// ── Form yanıtlayanına DM ve değerlendirme bildirimleri ─────────────────────
const REVIEW_LABELS = {
  new: { text: 'Beklemede', color: 0x95a5a6, emoji: '🕒' },
  reviewed: { text: 'İncelendi', color: 0x5865f2, emoji: '👀' },
  approved: { text: 'Onaylandı', color: 0x2ecc71, emoji: '✅' },
  rejected: { text: 'Reddedildi', color: 0xe74c3c, emoji: '❌' },
};

async function sendUserDm(userId, body) {
  if (!/^\d{5,22}$/.test(String(userId || ''))) return false;
  try {
    const dm = await api().post(Routes.userChannels(), { body: { recipient_id: String(userId) } });
    await api().post(Routes.channelMessages(dm.id), { body: { allowed_mentions: { parse: [] }, ...body } });
    return true;
  } catch (err) {
    console.warn(`[TMTSite] Form DM gönderilemedi (${userId}):`, err.message);
    return false;
  }
}

/** Yanıt gönderilince: "yanıtın alındı, değerlendirilecek". */
async function sendFormReceiptDm({ form, response, updated = false, siteOrigin = '' } = {}) {
  if (!form || !response?.userId) return false;
  const formTitle = clipText(form.title || 'TMT Form', 180);
  const url = siteOrigin ? `${siteOrigin}/formlar/${encodeURIComponent(form._id)}` : '';
  return sendUserDm(response.userId, {
    embeds: [{
      color: 0x5865f2,
      title: updated ? '✏️ Form yanıtın güncellendi' : '📨 Form yanıtın alındı',
      description:
        `**${formTitle}** formuna verdiğin yanıt yetkililere iletildi.\n` +
        `Yanıtın değerlendirildiğinde sonucu sana buradan DM ile bildireceğiz.` +
        (url ? `\n\n[Formu görüntüle](${url})` : ''),
      footer: { text: 'TMT Formlar' },
      timestamp: new Date().toISOString(),
    }],
  });
}

/** Değerlendirme yapılınca: yanıtlayana sonucu DM'le, kanala kimin baktığını yaz. */
async function sendFormReviewNotifications({ form, response, status, reviewNote = '', reviewerId, siteOrigin = '' } = {}) {
  if (!form || !response) return { dm: false, channel: false };
  const label = REVIEW_LABELS[status] || REVIEW_LABELS.reviewed;
  const formTitle = clipText(form.title || 'TMT Form', 180);
  const note = clipText(reviewNote, 400);

  let dm = false;
  if (response.userId && status !== 'new') {
    const lines = {
      reviewed: 'Yanıtın bir yetkili tarafından incelendi. Nihai sonuç belli olunca tekrar bildireceğiz.',
      approved: 'Tebrikler! Yanıtın **onaylandı**.',
      rejected: 'Yanıtın bu sefer **reddedildi**. Tekrar başvurabilir veya yetkililere danışabilirsin.',
    };
    dm = await sendUserDm(response.userId, {
      embeds: [{
        color: label.color,
        title: `${label.emoji} Form yanıtın değerlendirildi: ${label.text}`,
        description: `**${formTitle}**\n\n${lines[status] || lines.reviewed}` + (note ? `\n\n**Yetkili notu:** ${note}` : ''),
        footer: { text: 'TMT Formlar' },
        timestamp: new Date().toISOString(),
      }],
    });
  }

  let channel = false;
  if (FORM_RESPONSE_CHANNEL_ID) {
    const url = siteOrigin ? `${siteOrigin}/formlar/${encodeURIComponent(form._id)}/yanitlar` : '';
    const who = response.userId ? `<@${response.userId}>` : clipText(response.userName || 'Anonim', 64);
    try {
      await api().post(Routes.channelMessages(FORM_RESPONSE_CHANNEL_ID), {
        body: {
          allowed_mentions: { parse: [] },
          embeds: [{
            color: label.color,
            description:
              `${label.emoji} **${formTitle}** · ${who} yanıtı **${label.text}**\n` +
              `Değerlendiren: <@${reviewerId}>` +
              (response.userId ? ` · Kullanıcıya DM: ${dm ? 'gönderildi' : 'gönderilemedi (DM kapalı olabilir)'}` : ' · Anonim yanıt, DM yok') +
              (note ? `\nNot: ${note}` : '') +
              (url ? `\n[Yanıtlar paneli](${url})` : ''),
            timestamp: new Date().toISOString(),
          }],
        },
      });
      channel = true;
    } catch (err) {
      console.warn('[TMTSite] Değerlendirme kanala yazılamadı:', err.message);
    }
  }
  return { dm, channel };
}

/** Bekleyen (değerlendirilmemiş) yanıtlar için kanala özet hatırlatma. */
async function sendPendingReviewReminder(items, siteOrigin = '') {
  if (!FORM_RESPONSE_CHANNEL_ID || !items.length) return false;
  const lines = items.slice(0, 15).map((it) => {
    const url = siteOrigin ? `${siteOrigin}/formlar/${encodeURIComponent(it.formId)}/yanitlar` : '';
    const t = clipText(it.title || 'Form', 80);
    return `• ${url ? `[${t}](${url})` : `**${t}**`} — **${it.count}** yanıt bekliyor (en eskisi <t:${Math.floor(new Date(it.oldest).getTime() / 1000)}:R>)`;
  });
  if (items.length > 15) lines.push(`… ve ${items.length - 15} form daha`);
  const roleSet = new Set();
  for (const it of items) {
    for (const rid of resolveFormStaffRoles({ title: it.title })) roleSet.add(rid);
  }
  const staffRoles = [...roleSet];
  const formListUrl = siteOrigin ? `${siteOrigin}/formlar` : 'https://tmt.my.to/formlar';
  try {
    await api().post(Routes.channelMessages(FORM_RESPONSE_CHANNEL_ID), {
      body: {
        content: `@everyone ${staffRoles.map((id) => `<@&${id}>`).join(' ')} ⏰ Değerlendirilmeyi bekleyen form başvuruları var!`,
        allowed_mentions: { parse: ['everyone'], roles: staffRoles },
        embeds: [{
          color: 0xf1c40f,
          title: '⏰ Değerlendirilmeyi bekleyen form yanıtları',
          description: lines.join('\n') + '\n\nYanıtlayanlar sonucu bekliyor; değerlendirildiğinde kendilerine otomatik DM gider.',
          timestamp: new Date().toISOString(),
        }],
        components: [{
          type: 1,
          components: [{ type: 2, style: 5, label: '📋 Form Yanıtlarını İncele', url: formListUrl }],
        }],
      },
    });
    return true;
  } catch (err) {
    console.warn('[TMTSite] Bekleyen yanıt hatırlatması gönderilemedi:', err.message);
    return false;
  }
}

/** TMT sunucusunda kullanıcı adı / ID ile üye bul (alternatif giriş için). */
async function findGuildMember(query) {
  const q = String(query || '').trim().replace(/^@/, '');
  if (!q) return null;
  if (/^\d{15,22}$/.test(q)) return getMember(q);
  try {
    const list = await withTimeout(api().get(Routes.guildMembersSearch(GUILD_ID()), { query: new URLSearchParams({ query: q, limit: '10' }) }), 3500, []);
    const n = norm(q);
    return (list || []).find((m) => norm(m.user?.username) === n)
      || (list || []).find((m) => norm(m.user?.global_name) === n || norm(m.nick) === n)
      || null;
  } catch (_) { return null; }
}

/** Botun Discord kullanıcısı (DM bağlantısı için). */
async function getBotUser() {
  return cached('bot-user', 60 * 60 * 1000, async () => {
    try { return await api().get(Routes.user()); } catch (_) { return null; }
  }, { timeoutMs: DISCORD_CALL_TIMEOUT_MS, fallback: null });
}

module.exports = {
  TMT_RANKS: TMT_RANKS.map(({ order, code, name, label }) => ({ order, code, name, label })),
  getRankByOrder,
  findGuildMember,
  getBotUser,
  sendUserDm,
  FORM_RESPONSE_CHANNEL_ID,
  getMemberInfo,
  getGuildCounts,
  cached,
  isDiscordCdnUrl,
  freshDiscordCdnUrl,
  sendFormResponseNotification,
  sendFormReceiptDm,
  sendFormReviewNotifications,
  sendPendingReviewReminder,
};
