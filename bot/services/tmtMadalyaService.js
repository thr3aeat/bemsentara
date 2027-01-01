'use strict';

/**
 * TMT Madalya + Oyun Profili köprüsü (Roblox oyunu "Türk Askeri Oyunu" ↔ Bemsentara).
 *
 * Oyun → bot (x-api-key: TMT_BOT_KEY):
 *   GET  /api/tmt/profil/:robloxId   → { bagli, discordAd, sunucuda, aktif, sonMesaj, mesaj7g, booster, birimler:[{ad,rol}] }
 *   POST /api/tmt/madalya-log         → oyundaki madalya verme / geri alma kaydı, rütbe log kanalına düşer
 *
 * Bot → oyun (/tmt madalya ver):
 *   Open Cloud DataStore "TMTMadalyaBekleyen" u_<robloxId> listesine kayıt ekler,
 *   MessagingService "TMTMadalya" konusuna {"userId":<robloxId>} yayınlar → oyuncu oyundaysa hemen cutscene ile alır,
 *   değilse girince alır.
 *
 * Env:
 *   TMT_BOT_KEY                  oyunun bu API'ye gönderdiği gizli anahtar (Roblox Secrets'taki TMT_BOT_KEY ile aynı)
 *   TMT_MADALYA_API_KEY          Open Cloud anahtarı (universe-datastores.objects:read/create/update + universe-messaging-service:publish)
 *                                yoksa ROBLOX_OPEN_CLOUD_API_KEY kullanılır
 *   TMT_MADALYA_UNIVERSE_ID      varsayılan 7045938301 (Türk Askeri Oyunu)
 *
 * Madalya listesi oyundaki ReplicatedStorage.TMTMadalyalar ile AYNI olmalı (id'ler).
 */

const crypto = require('crypto');
const axios = require('axios');
const { isTmtGuild, TMT_ALL_SERVERS, TMT_MAIN_GUILD_ID, MAIN_TMT_ROBLOX_GROUP_ID } = require('../config/tmtSubServers');

const MADALYALAR = [
  { id: 'onur', ad: 'TMT Onur Nişanı' },
  { id: 'liyakat', ad: 'TMT Liyakat Madalyası' },
  { id: 'ustunhizmet', ad: 'Üstün Hizmet Madalyası' },
  { id: 'komuta', ad: 'Komuta Liyakat Nişanı' },
  { id: 'cesaret', ad: 'Cesaret ve Fedakârlık Madalyası' },
  { id: 'gazi', ad: 'Gazi Madalyası' },
  { id: 'harekat', ad: 'Harekât Madalyası' },
  { id: 'sinir', ad: 'Sınır Muhafız Madalyası' },
  { id: 'asayis', ad: 'Asayiş ve Disiplin Madalyası' },
  { id: 'egitim', ad: 'Eğitim Başarı Madalyası' },
  { id: 'deniz', ad: 'Deniz Kuvvetleri Hizmet Madalyası' },
  { id: 'hava', ad: 'Hava Kuvvetleri Hizmet Madalyası' },
  { id: 'aktiflik', ad: 'Aktiflik Madalyası' },
  { id: 'kidem', ad: 'Kıdem Madalyası' },
  { id: 'etkinlik', ad: 'Etkinlik Katılım Madalyası' },
];
const MADALYA_AD = new Map(MADALYALAR.map((m) => [m.id, m.ad]));
const YK_RUTBE = 29; // ana grupta Yönetim Kurulu ve üstü
const AKTIF_GUN = 3;
const HTTP_TIMEOUT = 10000;

// ─── Discord aktiflik takibi (TMT sunucuları) ────────────────────────────────
// Her mesajda diske yazmamak için bellekte biriktirilir, dakikada bir Store'a aktarılır.

function activity() { return require('../../models/Store').collections.tmtDiscordActivity; }
const pending = new Map(); // discordId → { last, days, activeMins, totalMsgs, swears, swearSamples, samples }
const gun = (t = Date.now()) => Math.floor(t / 86400000);

const SWEAR_RE = /(?:^|[\s.,!?;:()\[\]"'])(?:amk|aq|amq|oç|oc|orospu|piç|pic|sik(?:er|im|eyim|tir|tiğim|ik|iş)?|s2m|yarr?ak|göt(?:ün|ü|veren)?|ananı|anani|ananın|mk|sg|siktir|pezevenk|puşt|ibne|kahpe|kaltak|gavat|boktan|amına|amina|amcık|amcik|yavşak|yavsak)(?=$|[\s.,!?;:()\[\]"'])/i;

function trackMessage(message) {
  try {
    if (!message?.guild || message.author?.bot || !isTmtGuild(message.guild.id)) return;
    const id = message.author.id;
    const now = Date.now();
    const p = pending.get(id) || { last: 0, days: {}, activeMins: 0, totalMsgs: 0, swears: 0, swearSamples: [], samples: [] };
    const diffMs = p.last ? (now - p.last) : 999999;
    // Her aktif oturum aralığında tahmini aktif dakika ekle (spam şişmesini önler)
    if (diffMs >= 5 * 60 * 1000) p.activeMins += 5;
    else if (diffMs >= 60 * 1000) p.activeMins += 1;

    p.last = now;
    const d = gun(now);
    p.days[d] = (p.days[d] || 0) + 1;
    p.totalMsgs += 1;

    const raw = String(message.content || '').replace(/\s+/g, ' ').trim();
    if (raw) {
      if (SWEAR_RE.test(raw)) {
        p.swears += 1;
        p.swearSamples.push(raw.slice(0, 80));
        if (p.swearSamples.length > 5) p.swearSamples.shift();
      }
      // SentaraAI dil/gramer/üslup analizi için gerçek sohbet örneği topla
      const clean = raw.replace(/<@!?\d+>|<@&\d+>|<#\d+>|https?:\/\/\S+/g, '').trim();
      if (clean.length >= 6 && !/^[!/?.]/.test(clean)) {
        p.samples.push(clean.slice(0, 140));
        if (p.samples.length > 15) p.samples.shift();
      }
    }
    pending.set(id, p);
  } catch (_) { /* takip isteğe bağlı */ }
}

function flushActivity() {
  if (!pending.size) return;
  const col = activity();
  const sinir = gun() - 7;
  for (const [discordId, p] of pending) {
    let r = col.findOne({ discordId });
    if (!r) r = col.create({ discordId, last: 0, days: {}, activeMins: 0, totalMsgs: 0, swears: 0, swearSamples: [], samples: [] });
    const days = { ...(r.days || {}) };
    for (const [k, v] of Object.entries(p.days)) days[k] = (days[k] || 0) + v;
    for (const k of Object.keys(days)) if (Number(k) < sinir) delete days[k];
    r.days = days;
    r.last = Math.max(r.last || 0, p.last);
    r.activeMins = (Number(r.activeMins) || 0) + (p.activeMins || 0);
    r.totalMsgs = (Number(r.totalMsgs) || 0) + (p.totalMsgs || 0);
    r.swears = (Number(r.swears) || 0) + (p.swears || 0);
    if (p.swearSamples?.length) {
      r.swearSamples = [...(Array.isArray(r.swearSamples) ? r.swearSamples : []), ...p.swearSamples].slice(-6);
    }
    if (p.samples?.length) {
      r.samples = [...(Array.isArray(r.samples) ? r.samples : []), ...p.samples].slice(-18);
    }
    r.save();
  }
  pending.clear();
}

function activityOf(discordId) {
  const r = activity().findOne({ discordId: String(discordId) });
  const p = pending.get(String(discordId));
  const sinir = gun() - 7;
  let mesaj7g = 0;
  for (const src of [r?.days, p?.days]) for (const [k, v] of Object.entries(src || {})) if (Number(k) >= sinir) mesaj7g += v;
  const last = Math.max(r?.last || 0, p?.last || 0);
  return { sonMesaj: last ? Math.floor(last / 1000) : null, mesaj7g, aktif: last > 0 && Date.now() - last < AKTIF_GUN * 86400000 };
}

// ─── Profil (60 sn TTL önbellekli + paralel cache-first üye taraması) ────────

const PROFILE_CACHE = new Map(); // robloxId -> { exp, val }
const PROFILE_CACHE_MS = 60 * 1000;

async function buildProfile(client, robloxId) {
  const key = String(robloxId);
  const now = Date.now();
  const cached = PROFILE_CACHE.get(key);
  if (cached && cached.exp > now) return cached.val;

  const User = require('../../models/User');
  const u = await User.findOne({ robloxId: key });
  if (!u?.discordId) {
    const empty = { bagli: false };
    if (PROFILE_CACHE.size > 500) PROFILE_CACHE.clear();
    PROFILE_CACHE.set(key, { exp: now + 30 * 1000, val: empty });
    return empty;
  }
  const discordId = String(u.discordId);
  const out = { bagli: true, discordAd: u.discordUsername || null, sunucuda: false, booster: false, birimler: [], ...activityOf(discordId) };
  if (!client) return out;
  const results = await Promise.all(TMT_ALL_SERVERS.map(async (s) => {
    const g = client.guilds.cache.get(s.guildId);
    if (!g) return null;
    const m = g.members.cache.get(discordId) || await Promise.race([
      g.members.fetch(discordId).catch(() => null),
      new Promise((r) => setTimeout(() => r(null), 1500)),
    ]);
    return m ? { s, g, m } : null;
  }));
  for (const item of results) {
    if (!item) continue;
    const { s, g, m } = item;
    if (!out.discordAd) out.discordAd = m.user.username;
    // oyunda isim etiketinde BOOSTER ayrıcalığı: yalnız TMT ana sunucusuna takviye sayılır
    if (m.premiumSince && s.guildId === TMT_MAIN_GUILD_ID) out.booster = true;
    if (s.guildId === TMT_MAIN_GUILD_ID) { out.sunucuda = true; continue; }
    if (s.category === 'birim' || s.category === 'brans' || s.category === 'akademi' || s.category === 'departman') {
      out.birimler.push({ ad: s.name, rol: m.roles.highest?.id !== g.id ? m.roles.highest.name : 'Üye' });
    }
  }
  try {
    const kariyer = await require('./tmtKariyerService').buildKariyerSummary(client, robloxId);
    out.kariyer = kariyer;
    out.idariKurul = kariyer.idariKurul;
  } catch (_) { /* kariyer özeti isteğe bağlı */ }
  if (PROFILE_CACHE.size > 500) PROFILE_CACHE.clear();
  PROFILE_CACHE.set(key, { exp: Date.now() + PROFILE_CACHE_MS, val: out });
  return out;
}

// ─── Open Cloud (datastore + messaging) ──────────────────────────────────────

function cloud() {
  const apiKey = process.env.TMT_MADALYA_API_KEY || process.env.ROBLOX_OPEN_CLOUD_API_KEY;
  const universeId = process.env.TMT_MADALYA_UNIVERSE_ID || '7045938301';
  if (!apiKey) throw new Error('TMT_MADALYA_API_KEY (veya ROBLOX_OPEN_CLOUD_API_KEY) tanımlı değil.');
  return { apiKey, base: `https://apis.roblox.com/cloud/v2/universes/${universeId}` };
}

function cloudError(err) {
  const s = err?.response?.status;
  const m = err?.response?.data?.message || err?.message || 'bilinmeyen hata';
  if (s === 401 || s === 403) return new Error(`Open Cloud yetkisi yok (${s}): anahtara datastore + messaging izinleri ekle. ${m}`);
  return new Error(`Open Cloud hatası${s ? ` (${s})` : ''}: ${m}`);
}

async function queueMedal(robloxId, kayit) {
  const { apiKey, base } = cloud();
  const url = `${base}/data-stores/TMTMadalyaBekleyen/entries/u_${robloxId}`;
  for (let deneme = 0; deneme < 3; deneme++) {
    let list = [];
    let etag;
    try {
      const { data } = await axios.get(url, { headers: { 'x-api-key': apiKey }, timeout: HTTP_TIMEOUT });
      list = Array.isArray(data?.value) ? data.value : [];
      etag = data?.etag;
    } catch (err) {
      if (err?.response?.status !== 404) throw cloudError(err);
    }
    list.push(kayit);
    try {
      await axios.patch(url, etag ? { value: list, etag } : { value: list }, {
        params: { allowMissing: true },
        headers: { 'x-api-key': apiKey, 'Content-Type': 'application/json' },
        timeout: HTTP_TIMEOUT,
      });
      break;
    } catch (err) {
      const s = err?.response?.status;
      if ((s === 409 || s === 412) && deneme < 2) continue; // aynı anda oyun da yazdıysa tekrar dene
      throw cloudError(err);
    }
  }
  try {
    await axios.post(`${base}:publishMessage`, { topic: 'TMTMadalya', message: JSON.stringify({ userId: Number(robloxId) }) }, {
      headers: { 'x-api-key': apiKey, 'Content-Type': 'application/json' }, timeout: HTTP_TIMEOUT,
    });
  } catch (_) { /* yayın başarısızsa oyuncu bir sonraki girişte alır */ }
}

// ─── Discord komutu: /tmt madalya ───────────────────────────────────────────

async function canGiveMedal(interaction) {
  const { PermissionFlagsBits } = require('discord.js');
  if (interaction.member?.permissions?.has(PermissionFlagsBits.Administrator)) return true;
  const User = require('../../models/User');
  const u = await User.findOne({ discordId: String(interaction.user.id) });
  if (!u?.robloxId) return false;
  try {
    const { rank } = await require('./tmtGameService').getRank(MAIN_TMT_ROBLOX_GROUP_ID, Number(u.robloxId));
    return rank >= YK_RUTBE;
  } catch { return false; }
}

async function logChannelSend(client, card) {
  try {
    const id = require('../../config').TMT_ROBLOX_RANK_LOG_CHANNEL_ID;
    const ch = id && await client.channels.fetch(id).catch(() => null);
    if (ch) await ch.send(card);
  } catch (_) { /* log isteğe bağlı */ }
}

function medalChoices() {
  return MADALYALAR.map((m) => ({ name: m.ad, value: m.id }));
}

/** HANDLERS: tmtSystem'deki /tmt alt komutları ({ reply, replyOk, replyErr, card, game }) ile çalışır. */
// ─── Tören aktarma (TMT'ye girenleri açılış töreni alanına gönderir) ─────────
// Oyundaki ServerScriptService.TorenAktarim bu ayarı GET /api/tmt/toren-aktarim ile okur.
function ayarlar() { return require('../../models/Store').collections.tmtAyar; }
function torenAktarimAktif() {
  const r = ayarlar().findOne({ anahtar: 'torenAktarim' });
  return !!(r && r.aktif);
}
function torenAktarimAyarla(aktif, kim) {
  const col = ayarlar();
  let r = col.findOne({ anahtar: 'torenAktarim' });
  if (!r) r = col.create({ anahtar: 'torenAktarim', aktif: false });
  r.aktif = !!aktif;
  r.degistiren = String(kim || '');
  r.zaman = Date.now();
  return r.save();
}

function buildHandlers(h) {
  return {
    async 'madalya ver'(i) {
      if (!(await canGiveMedal(i))) return h.replyErr(i, 'Madalya vermek için TMT grubunda **Yönetim Kurulu** veya üstü olmalısın (Roblox hesabın bota bağlı olmalı).');
      const raw = i.options.getString('kullanici', true);
      const u = await h.game().resolveRobloxUser(raw);
      if (!u) return h.replyErr(i, `Roblox kullanıcısı bulunamadı: \`${raw}\``);
      const id = i.options.getString('madalya', true);
      if (!MADALYA_AD.has(id)) return h.replyErr(i, 'Geçersiz madalya.');
      const sebep = (i.options.getString('sebep', true) || '').slice(0, 120);
      const veren = i.member?.displayName || i.user.username;
      await queueMedal(u.id, { madalya: id, veren, sebep, kaynak: 'discord', verenDiscordId: String(i.user.id), nonce: crypto.randomUUID(), t: Math.floor(Date.now() / 1000) });
      await logChannelSend(i.client, h.card(0xf59e0b, '🎖️ Madalya Verildi (Discord)',
        `**Alan:** ${h.userLine(u)}\n**Madalya:** ${MADALYA_AD.get(id)}\n**Sebep:** ${sebep}\n**Veren:** <@${i.user.id}>`));
      return h.replyOk(i, 'Madalya gönderildi', `${h.userLine(u)} → **${MADALYA_AD.get(id)}**\nOyundaysa hemen, değilse oyuna girince cutscene ile alacak.\n**Sebep:** ${sebep}`);
    },
    async 'toren-aktarim ayarla'(i) {
      if (!(await canGiveMedal(i))) return h.replyErr(i, 'Bu ayar için TMT grubunda **Yönetim Kurulu** veya üstü olmalısın (Roblox hesabın bota bağlı olmalı).');
      const durum = i.options.getString('durum', true);
      if (durum === 'sorgu') {
        const r = ayarlar().findOne({ anahtar: 'torenAktarim' });
        return h.reply(i, '🎌 Tören Aktarma', `Durum: **${torenAktarimAktif() ? 'AÇIK' : 'KAPALI'}**${r?.degistiren ? `\nSon değiştiren: <@${r.degistiren}>` : ''}`);
      }
      const ac = durum === 'ac';
      await torenAktarimAyarla(ac, i.user.id);
      await logChannelSend(i.client, h.card(ac ? 0x22c55e : 0xef4444, '🎌 Tören Aktarma',
        `**Durum:** ${ac ? 'AÇILDI' : 'KAPATILDI'}\n**Değiştiren:** <@${i.user.id}>`));
      return h.replyOk(i, `Tören aktarma ${ac ? 'açıldı' : 'kapatıldı'}`,
        ac ? 'TMT\'ye giren oyuncular (easter egg ile dönenler hariç) tören alanına aktarılacak. Açık sunucular ~20 sn içinde algılar.'
          : 'TMT artık kimseyi tören alanına aktarmıyor. Açık sunucular ~20 sn içinde algılar.');
    },
    async 'madalya liste'(i) {
      return h.reply(i, '🎖️ TMT Madalyaları', MADALYALAR.map((m) => `• **${m.ad}** — \`${m.id}\``).join('\n'));
    },
  };
}

function addSlashGroup(builder) {
  return builder.addSubcommandGroup((g) => g.setName('madalya').setDescription('TMT madalyaları (oyuna gönderilir)')
    .addSubcommand((s) => s.setName('ver').setDescription('Oyuncuya madalya verir (YK+)')
      .addStringOption((o) => o.setName('kullanici').setDescription('Roblox kullanıcı adı veya ID').setRequired(true))
      .addStringOption((o) => o.setName('madalya').setDescription('Madalya').setRequired(true).addChoices(...medalChoices()))
      .addStringOption((o) => o.setName('sebep').setDescription('Sebep (oyunda ve logda görünür)').setRequired(true).setMaxLength(120)))
    .addSubcommand((s) => s.setName('liste').setDescription('Tüm TMT madalyalarını listeler')))
    .addSubcommandGroup((g) => g.setName('toren-aktarim').setDescription('TMT → açılış töreni otomatik aktarma')
      .addSubcommand((s) => s.setName('ayarla').setDescription('Oyuna girenleri tören alanına aktarmayı açar / kapatır (YK+)')
        .addStringOption((o) => o.setName('durum').setDescription('Durum').setRequired(true)
          .addChoices({ name: 'Aç', value: 'ac' }, { name: 'Kapat', value: 'kapat' }, { name: 'Sorgula', value: 'sorgu' }))));
}

// ─── HTTP (server/app.js'e bağlanır) ─────────────────────────────────────────

function checkKey(req, res) {
  const want = process.env.TMT_BOT_KEY;
  const got = String(req.get('x-api-key') || '');
  if (!want || got.length !== want.length || !crypto.timingSafeEqual(Buffer.from(got), Buffer.from(want))) {
    res.status(401).json({ error: 'yetkisiz' });
    return false;
  }
  return true;
}

function buildRouter() {
  const express = require('express');
  const router = express.Router();
  const client = () => { try { return require('../discordClient').getDiscordClient(); } catch { return null; } };

  router.get('/api/tmt/profil/:robloxId', async (req, res) => {
    if (!checkKey(req, res)) return;
    const id = String(req.params.robloxId || '');
    if (!/^\d{1,20}$/.test(id)) return res.status(400).json({ error: 'geçersiz id' });
    try {
      res.json(await buildProfile(client(), id));
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  router.get('/api/tmt/toren-aktarim', (req, res) => {
    if (!checkKey(req, res)) return;
    res.json({ aktif: torenAktarimAktif() });
  });

  router.post('/api/tmt/madalya-log', async (req, res) => {
    if (!checkKey(req, res)) return;
    const k = req.body || {};
    const c = client();
    if (c) {
      const C = require('../utils/componentsV2Factory');
      const gerial = k.islem === 'gerial';
      const body = [
        `**İşlem:** ${gerial ? 'Geri alındı' : 'Verildi'}${k.bekliyor ? ' (oyuncu oyunda değil, girince alacak)' : ''}`,
        `**Alan:** ${String(k.alan || '-').slice(0, 40)} (\`${Number(k.alanId) || '-'}\`)`,
        `**Madalya:** ${MADALYA_AD.get(String(k.madalya)) || String(k.madalya || '-').slice(0, 40)}`,
        `**Veren:** ${String(k.veren || '-').slice(0, 40)} • ${k.kaynak === 'otomatik' ? 'Otomatik' : 'Oyun içi'}`,
        `**Sebep:** ${String(k.sebep || '-').slice(0, 200)}`,
      ].join('\n');
      await logChannelSend(c, { flags: C.FLAGS, components: [C.container(gerial ? 0xef4444 : 0xf59e0b, [C.text(`### 🎖️ Madalya (Oyun)`), C.text(body)])], allowedMentions: { parse: [] } });
    }
    res.json({ ok: true });
  });

  // ── Genel Branş Denetimi (oyundaki tablet > DENETİM PROSEDÜRÜ) ──
  router.post('/api/tmt/denetim-duyuru', async (req, res) => {
    if (!checkKey(req, res)) return;
    const k = req.body || {};
    const saat = String(k.saat || '').replace(/[^\d.:]/g, '').slice(0, 5);
    const ch = await denetimKanali(client());
    if (!ch) return res.status(503).json({ error: 'duyuru kanalı bulunamadı' });
    const roller = denetimRolleri();
    await ch.send({
      content: `Saat ${saat}'de **Genel Branş Denetimi** olacaktır. ${roller.map((r) => `<@&${r}>`).join(' ')}\n-# Host: ${String(k.host || '-').slice(0, 40)} • oyun içinden duyuruldu`,
      allowedMentions: { roles: roller },
    }).catch(() => null);
    res.json({ ok: true });
  });

  router.post('/api/tmt/denetim-rapor', async (req, res) => {
    if (!checkKey(req, res)) return;
    const k = req.body || {};
    const ch = await denetimKanali(client());
    if (!ch) return res.status(503).json({ error: 'duyuru kanalı bulunamadı' });
    const sira = Array.isArray(k.sira) ? k.sira.slice(0, 10) : [];
    const sayim = k.sayim || {};
    const ist = k.istekler || {};
    const t = (s) => String(s ?? '').slice(0, 200);
    const satirlar = [
      `**Denetim hostu:** ${t(k.host)}`,
      `**Toplam personel sayısı:** ${Number(k.toplam) || 0}`,
      '',
      '**Branşlar:**',
      ...sira.map((b) => `${t(b.ad)}: ${sayim[b.kod] ? Number(sayim[b.kod].alanda) || 0 : 0}`),
      '',
      '**İstek ve Şikayetler:**',
      ...sira.map((b) => `${t(b.kod)} İstek/Şikayet: ${t(ist[b.kod]) || '-'}`),
      '',
      'Katılanlara teşekkür ediyorum.',
    ];
    await ch.send({ content: satirlar.join('\n').slice(0, 1990), allowedMentions: { parse: [] } }).catch(() => null);
    res.json({ ok: true });
  });

  // ── XP + Para + Kariyer + İdari Kurul köprüsü ──
  require('./tmtKariyerService').mountRoutes(router, { checkKey, client });

  return router;
}

// TMT ana sunucusunda #personel-duyuru (env TMT_DENETIM_DUYURU_CHANNEL_ID ile değiştirilebilir)
async function denetimKanali(c) {
  if (!c) return null;
  const id = process.env.TMT_DENETIM_DUYURU_CHANNEL_ID;
  if (id) return c.channels.fetch(id).catch(() => null);
  const g = c.guilds.cache.get(TMT_MAIN_GUILD_ID);
  return g?.channels.cache.find((ch) => ch.isTextBased?.() && /personel-duyuru/i.test(ch.name)) || null;
}

// @Ordu Personeli @Branşlı Personel @Branşsız Personel (env TMT_DENETIM_ROLE_IDS ile değiştirilebilir)
function denetimRolleri() {
  const env = String(process.env.TMT_DENETIM_ROLE_IDS || '').split(',').map((s) => s.trim()).filter(Boolean);
  return env.length ? env : ['1579262356972642475', '1579262350505017415', '1579262351276904528'];
}

let flushTimer = null;
function init() {
  if (flushTimer) return;
  flushTimer = setInterval(() => { try { flushActivity(); } catch (e) { console.error('[TMT Madalya] aktiflik:', e.message); } }, 60000);
  flushTimer.unref?.();
}

module.exports = { MADALYALAR, torenAktarimAktif, torenAktarimAyarla, trackMessage, flushActivity, activityOf, buildProfile, queueMedal, buildHandlers, addSlashGroup, buildRouter, init };
