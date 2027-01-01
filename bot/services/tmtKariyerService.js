'use strict';

/**
 * TMT XP + Para (₺) + Kariyer + İdari Kurul Entegrasyon Servisi
 *
 * Mevcut İdari Kurul (1565439268208377966) düzenini, kanallarını ve rollerini
 * HİÇ BOZMADAN, bemsentara'nın mevcut Discord ↔ Roblox (TMT_BOT_KEY + Open Cloud)
 * köprüsü üzerinden XP, Para (₺) ve Kariyer sistemini tek çatı altında senkronize eder.
 *
 * Oyun → Bot (x-api-key: TMT_BOT_KEY):
 *   GET  /api/tmt/kariyer/:robloxId
 *   POST /api/tmt/kariyer/sync
 *   GET  /api/tmt/kariyer/liderlik?tip=xp|para|kariyer&limit=20
 *   (Ayrıca GET /api/tmt/profil/:robloxId çıktısına `kariyer` + `idariKurul` eklenir.)
 *
 * Bot / İdari Kurul → Oyun:
 *   Open Cloud DataStore "TMTKariyerBekleyen" (u_<robloxId>) +
 *   MessagingService "TMTKariyer" konusu → oyuncu oyundaysa anında, değilse girişte alır.
 */

const crypto = require('crypto');
const axios = require('axios');
const { PermissionFlagsBits } = require('discord.js');

const IDARI_KURUL_GUILD_ID = '1565439268208377966';
const HTTP_TIMEOUT = 10000;
const REPORT_COOLDOWN_MS = 10 * 60 * 1000; // 10 dk anti-farm cooldown

// Kariyer kademeleri (toplam kariyer puanına göre)
const KARIYER_KADEMELERI = [
  { min: 0, ad: 'Yeni Personel' },
  { min: 150, ad: 'Aktif Görevli' },
  { min: 450, ad: 'Kıdemli Personel' },
  { min: 1000, ad: 'Uzman Kadro' },
  { min: 2000, ad: 'Seçkin Komuta' },
  { min: 3500, ad: 'Kurmay Adayı' },
  { min: 6000, ad: 'Üst Kurmay' },
  { min: 10000, ad: 'Efsane Komutan' },
];

// İdari Kurul rapor kanalı -> otomatik ödül tablosu (sessiz kredi, kanala spam yok)
const IDARI_RAPOR_ODULLERI = [
  { test: /patrol/i, tip: 'patrol', xp: 35, para: 150, kariyer: 25, etiket: 'İdari Kurul Patrol Raporu' },
  { test: /doğru-yanlış|sword|etkinlik/i, tip: 'etkinlik', xp: 45, para: 200, kariyer: 35, etiket: 'İdari Kurul Etkinlik Raporu' },
  { test: /denetim|denetleme/i, tip: 'denetim', xp: 60, para: 250, kariyer: 50, etiket: 'İdari Kurul Denetim Raporu' },
  { test: /eğitim-rapor|eğitim-denetleme/i, tip: 'egitim', xp: 50, para: 200, kariyer: 40, etiket: 'İdari Kurul Eğitim Raporu' },
  { test: /aktiflik-rapor|akti̇fli̇k-rapor|sayım-rapor/i, tip: 'aktiflik', xp: 30, para: 120, kariyer: 20, etiket: 'İdari Kurul Aktiflik/Sayım Raporu' },
  { test: /icraat|rütbe-rapor|yaş-rapor|toplantı-rapor/i, tip: 'icraat', xp: 40, para: 175, kariyer: 30, etiket: 'İdari Kurul İcraat Raporu' },
];

const reportCooldowns = new Map(); // discordId -> lastMs

function storeCol() {
  return require('../../models/Store').collections.tmtKariyer;
}

function calcLevel(xp) {
  const safeXp = Math.max(0, Math.floor(Number(xp) || 0));
  // Seviye eğrisi: L1=0, L2=100, L3=250, L4=450, ... (50 * L * (L - 1) + 50*(L-1))
  let seviye = 1;
  while (xpForLevel(seviye + 1) <= safeXp && seviye < 200) {
    seviye++;
  }
  const mevcutTaban = xpForLevel(seviye);
  const sonraki = xpForLevel(seviye + 1);
  return {
    seviye,
    mevcutSeviyeXp: safeXp - mevcutTaban,
    sonrakiSeviyeGereken: Math.max(1, sonraki - mevcutTaban),
    sonrakiSeviyeToplamXp: sonraki,
  };
}

function xpForLevel(level) {
  const l = Math.max(1, Math.floor(level));
  if (l <= 1) return 0;
  return (l - 1) * 100 + ((l - 1) * (l - 2) * 25);
}

function calcKariyerUnvan(kariyerPuani) {
  const p = Math.max(0, Number(kariyerPuani) || 0);
  let unvan = KARIYER_KADEMELERI[0].ad;
  for (const k of KARIYER_KADEMELERI) {
    if (p >= k.min) unvan = k.ad;
  }
  return unvan;
}

function getOrCreateRecord(robloxId, discordId = null) {
  const col = storeCol();
  const rid = String(robloxId);
  let rec = col.findOne({ robloxId: rid });
  if (!rec) {
    rec = col.create({
      robloxId: rid,
      discordId: discordId ? String(discordId) : null,
      xp: 0,
      para: 0,
      kariyerPuani: 0,
      toplamDenetim: 0,
      toplamEgitim: 0,
      toplamPatrol: 0,
      toplamEtkinlik: 0,
      toplamIdariRapor: 0,
      processedNonces: [],
      gecmis: [],
      sonGuncelleme: Date.now(),
    });
  } else if (discordId && !rec.discordId) {
    rec.discordId = String(discordId);
    rec.save();
  }
  return rec;
}

// ─── İdari Kurul Salt-Okunur Rol / Tabur / Madalya Tespiti (TTL önbellekli) ──

const IDARI_CACHE = new Map(); // discordId -> { exp, val }
const IDARI_CACHE_MS = 3 * 60 * 1000;
const USER_LINK_CACHE = new Map(); // robloxId -> { exp, discordId }
const USER_LINK_CACHE_MS = 3 * 60 * 1000;

async function resolveDiscordIdCached(robloxId) {
  const key = String(robloxId);
  const now = Date.now();
  const hit = USER_LINK_CACHE.get(key);
  if (hit && hit.exp > now) return hit.discordId;
  const User = require('../../models/User');
  const u = await User.findOne({ robloxId: key }).catch(() => null);
  const discordId = u?.discordId ? String(u.discordId) : null;
  if (USER_LINK_CACHE.size > 500) USER_LINK_CACHE.clear();
  USER_LINK_CACHE.set(key, { exp: now + USER_LINK_CACHE_MS, discordId });
  return discordId;
}

async function inspectIdariKurul(client, discordId) {
  const empty = { uye: false, rol: null, tabur: null, madalyalar: [] };
  if (!client || !discordId) return empty;
  const key = String(discordId);
  const now = Date.now();
  const cached = IDARI_CACHE.get(key);
  if (cached && cached.exp > now) return cached.val;

  const g = client.guilds.cache.get(IDARI_KURUL_GUILD_ID);
  if (!g) return empty;
  const m = g.members.cache.get(key) || await g.members.fetch(key).catch(() => null);
  let val = empty;
  if (m) {
    const roles = [...m.roles.cache.values()].filter((r) => r.id !== g.id).sort((a, b) => b.position - a.position);
    const highest = roles[0]?.name || 'Üye';
    const taburRole = roles.find((r) => /tabur\s*[1-4]|genelkurmay|yüksek asker[iî]\s*ş[uû]ra|yaş|stajyer/i.test(r.name));
    const madalyalar = roles
      .filter((r) => /madalya|nişan|belge|üstün|liyakat|onur/i.test(r.name))
      .map((r) => r.name)
      .slice(0, 8);
    val = {
      uye: true,
      rol: highest,
      tabur: taburRole ? taburRole.name : null,
      madalyalar,
    };
  }
  if (IDARI_CACHE.size > 500) IDARI_CACHE.clear();
  IDARI_CACHE.set(key, { exp: now + IDARI_CACHE_MS, val });
  return val;
}

// ─── Birleşik Kariyer Özeti ──────────────────────────────────────────────────

async function buildKariyerSummary(client, robloxId) {
  const discordId = await resolveDiscordIdCached(robloxId);
  const rec = getOrCreateRecord(robloxId, discordId);
  const lvl = calcLevel(rec.xp);
  const idariKurul = await inspectIdariKurul(client, discordId);

  return {
    robloxId: String(robloxId),
    discordId,
    xp: Math.max(0, Math.floor(Number(rec.xp) || 0)),
    seviye: lvl.seviye,
    mevcutSeviyeXp: lvl.mevcutSeviyeXp,
    sonrakiSeviyeGereken: lvl.sonrakiSeviyeGereken,
    para: Math.max(0, Math.floor(Number(rec.para) || 0)),
    kariyerPuani: Math.max(0, Math.floor(Number(rec.kariyerPuani) || 0)),
    unvan: calcKariyerUnvan(rec.kariyerPuani),
    idariKurul,
    istatistik: {
      denetim: Number(rec.toplamDenetim) || 0,
      egitim: Number(rec.toplamEgitim) || 0,
      patrol: Number(rec.toplamPatrol) || 0,
      etkinlik: Number(rec.toplamEtkinlik) || 0,
      idariRapor: Number(rec.toplamIdariRapor) || 0,
    },
    sonIslemler: Array.isArray(rec.gecmis) ? rec.gecmis.slice(-8).reverse() : [],
    sonGuncelleme: rec.sonGuncelleme || Date.now(),
  };
}

// ─── Open Cloud Kuyruğu (Discord/İdari Kurul → Roblox Oyun) ──────────────────

function cloudConfig() {
  const apiKey = process.env.TMT_MADALYA_API_KEY || process.env.ROBLOX_OPEN_CLOUD_API_KEY;
  const universeId = process.env.TMT_MADALYA_UNIVERSE_ID || process.env.ROBLOX_UNIVERSE_ID || '10771538220';
  if (!apiKey) return null;
  return { apiKey, base: `https://apis.roblox.com/cloud/v2/universes/${universeId}` };
}

async function queueGameCareerReward(robloxId, payload) {
  const cfg = cloudConfig();
  if (!cfg) return false;
  const url = `${cfg.base}/data-stores/TMTKariyerBekleyen/entries/u_${robloxId}`;
  for (let deneme = 0; deneme < 3; deneme++) {
    let list = [];
    let etag;
    try {
      const { data } = await axios.get(url, { headers: { 'x-api-key': cfg.apiKey }, timeout: HTTP_TIMEOUT });
      list = Array.isArray(data?.value) ? data.value : [];
      etag = data?.etag;
    } catch (err) {
      if (err?.response?.status !== 404) return false;
    }
    list.push(payload);
    if (list.length > 50) list = list.slice(-50);
    try {
      await axios.patch(url, etag ? { value: list, etag } : { value: list }, {
        params: { allowMissing: true },
        headers: { 'x-api-key': cfg.apiKey, 'Content-Type': 'application/json' },
        timeout: HTTP_TIMEOUT,
      });
      break;
    } catch (err) {
      const s = err?.response?.status;
      if ((s === 409 || s === 412) && deneme < 2) continue;
      return false;
    }
  }
  try {
    await axios.post(
      `${cfg.base}:publishMessage`,
      { topic: 'TMTKariyer', message: JSON.stringify({ userId: Number(robloxId) }) },
      { headers: { 'x-api-key': cfg.apiKey, 'Content-Type': 'application/json' }, timeout: HTTP_TIMEOUT }
    );
  } catch (_) {
    /* oyuncu oyunda değilse girişte DataStore'dan çeker */
  }
  return true;
}

// ─── XP / Para / Kariyer Mutasyon Motoru (Idempotent) ────────────────────────

function applyDelta({
  robloxId,
  discordId = null,
  xpDelta = 0,
  paraDelta = 0,
  kariyerDelta = null,
  tip = 'diger',
  kaynak = 'oyun',
  sebep = '',
  nonce = null,
  paraSnapshot = null,
  xpSnapshot = null,
}) {
  const rec = getOrCreateRecord(robloxId, discordId);
  const nonces = Array.isArray(rec.processedNonces) ? [...rec.processedNonces] : [];
  if (nonce && nonces.includes(String(nonce))) {
    return { duplicate: true, rec, leveledUp: false };
  }

  const prevLevel = calcLevel(rec.xp).seviye;
  const dXp = Math.max(-50000, Math.min(50000, Math.trunc(Number(xpDelta) || 0)));
  const dPara = Math.max(-500000, Math.min(500000, Math.trunc(Number(paraDelta) || 0)));
  const autoKariyer = kariyerDelta !== null && kariyerDelta !== undefined
    ? Math.max(-10000, Math.min(10000, Math.trunc(Number(kariyerDelta) || 0)))
    : Math.max(0, Math.floor(dXp * 0.6));

  if (xpSnapshot !== null && xpSnapshot !== undefined && Number.isFinite(Number(xpSnapshot))) {
    // Oyun XP düşüremez; Discord'dan düşülen miktar oyunun bildirdiği toplamdan çıkarılır, yoksa geri gelirdi
    const oyunXp = Math.max(0, Math.floor(Number(xpSnapshot)) - (Number(rec.xpKesinti) || 0));
    rec.xp = Math.max(Number(rec.xp) || 0, oyunXp);
  } else {
    const oncekiXp = Number(rec.xp) || 0;
    rec.xp = Math.max(0, oncekiXp + dXp);
    if (dXp < 0) rec.xpKesinti = (Number(rec.xpKesinti) || 0) + (oncekiXp - rec.xp);
  }

  if (paraSnapshot !== null && paraSnapshot !== undefined && Number.isFinite(Number(paraSnapshot))) {
    rec.para = Math.max(0, Math.floor(Number(paraSnapshot)));
  } else {
    rec.para = Math.max(0, (Number(rec.para) || 0) + dPara);
  }

  rec.kariyerPuani = Math.max(0, (Number(rec.kariyerPuani) || 0) + autoKariyer);

  if (tip === 'denetim') rec.toplamDenetim = (Number(rec.toplamDenetim) || 0) + 1;
  else if (tip === 'egitim') rec.toplamEgitim = (Number(rec.toplamEgitim) || 0) + 1;
  else if (tip === 'patrol') rec.toplamPatrol = (Number(rec.toplamPatrol) || 0) + 1;
  else if (tip === 'etkinlik') rec.toplamEtkinlik = (Number(rec.toplamEtkinlik) || 0) + 1;
  else if (tip === 'idari' || tip === 'icraat') rec.toplamIdariRapor = (Number(rec.toplamIdariRapor) || 0) + 1;

  if (nonce) {
    nonces.push(String(nonce));
    rec.processedNonces = nonces.slice(-60);
  }

  const gecmis = Array.isArray(rec.gecmis) ? [...rec.gecmis] : [];
  if (dXp !== 0 || dPara !== 0 || autoKariyer !== 0) {
    gecmis.push({
      t: Math.floor(Date.now() / 1000),
      kaynak: String(kaynak).slice(0, 24),
      tip: String(tip).slice(0, 24),
      xp: dXp,
      para: dPara,
      kariyer: autoKariyer,
      sebep: String(sebep || '').slice(0, 120),
    });
    rec.gecmis = gecmis.slice(-25);
  }

  rec.sonGuncelleme = Date.now();
  rec.save();

  const nextLevel = calcLevel(rec.xp).seviye;
  return { duplicate: false, rec, prevLevel, nextLevel, leveledUp: nextLevel > prevLevel };
}

// ─── İdari Kurul Rapor Kanalları Otomatik Sessiz Ödül Dinleyicisi ────────────

async function trackIdariReport(message) {
  try {
    if (!message?.guild || message.author?.bot) return;
    if (message.guild.id !== IDARI_KURUL_GUILD_ID) return;
    const chName = String(message.channel?.name || '');
    const rule = IDARI_RAPOR_ODULLERI.find((r) => r.test.test(chName));
    if (!rule) return;

    // Kısa "selam", "." gibi mesajları rapor sayma (en az 25 karakter veya ek görsel)
    const contentLen = String(message.content || '').trim().length;
    const hasAttachment = message.attachments?.size > 0;
    if (contentLen < 25 && !hasAttachment) return;

    const discordId = String(message.author.id);
    const now = Date.now();
    if (now - (reportCooldowns.get(discordId) || 0) < REPORT_COOLDOWN_MS) return;

    const User = require('../../models/User');
    const u = await User.findOne({ discordId });
    if (!u?.robloxId) return;

    reportCooldowns.set(discordId, now);
    const nonce = `idari_${message.id}`;
    const res = applyDelta({
      robloxId: u.robloxId,
      discordId,
      xpDelta: rule.xp,
      paraDelta: rule.para,
      kariyerDelta: rule.kariyer,
      tip: rule.tip,
      kaynak: 'idari_kurul',
      sebep: `${rule.etiket} (#${chName})`,
      nonce,
    });

    if (!res.duplicate) {
      queueGameCareerReward(u.robloxId, {
        xp: rule.xp,
        para: rule.para,
        kariyer: rule.kariyer,
        kaynak: 'idari_kurul',
        sebep: rule.etiket,
        nonce,
        t: Math.floor(now / 1000),
      }).catch(() => {});
    }
  } catch (_) {
    /* İdari Kurul mesaj akışını asla engellemez */
  }
}

// ─── Liderlik Tablosu ────────────────────────────────────────────────────────

function getLeaderboard(tip = 'kariyer', limit = 10) {
  const field = tip === 'xp' ? 'xp' : tip === 'para' ? 'para' : 'kariyerPuani';
  const rows = storeCol().find({});
  const lim = Math.max(1, Math.min(25, Number(limit) || 10));
  return rows
    .slice()
    .sort((a, b) => (Number(b[field]) || 0) - (Number(a[field]) || 0))
    .slice(0, lim)
    .map((r, idx) => ({
      sira: idx + 1,
      robloxId: r.robloxId,
      discordId: r.discordId || null,
      xp: Number(r.xp) || 0,
      seviye: calcLevel(r.xp).seviye,
      para: Number(r.para) || 0,
      kariyerPuani: Number(r.kariyerPuani) || 0,
      unvan: calcKariyerUnvan(r.kariyerPuani),
    }));
}

// ─── HTTP Rotaları (tmtMadalyaService.buildRouter'a bağlanır) ──────────────────

function mountRoutes(router, { checkKey, client }) {
  // ':robloxId' rotasından önce durmalı, yoksa 'liderlik' kullanıcı ID'si sanılır
  router.get('/api/tmt/kariyer/liderlik', (req, res) => {
    if (!checkKey(req, res)) return;
    const tip = String(req.query.tip || 'kariyer');
    const limit = Number(req.query.limit) || 15;
    res.json({ tip, liste: getLeaderboard(tip, limit) });
  });

  router.get('/api/tmt/kariyer/:robloxId', async (req, res) => {
    if (!checkKey(req, res)) return;
    const id = String(req.params.robloxId || '');
    if (!/^\d{1,20}$/.test(id)) return res.status(400).json({ error: 'geçersiz id' });
    try {
      res.json(await buildKariyerSummary(client(), id));
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  router.post('/api/tmt/kariyer/sync', async (req, res) => {
    if (!checkKey(req, res)) return;
    const k = req.body || {};
    const id = String(k.robloxId || k.userId || '');
    if (!/^\d{1,20}$/.test(id)) return res.status(400).json({ error: 'geçersiz robloxId' });
    try {
      const discordId = await resolveDiscordIdCached(id);
      const result = applyDelta({
        robloxId: id,
        discordId,
        xpDelta: k.xpDelta,
        paraDelta: k.paraDelta,
        kariyerDelta: k.kariyerDelta,
        tip: k.tip || 'oyun',
        kaynak: k.kaynak || 'oyun',
        sebep: k.sebep || '',
        nonce: k.nonce || null,
        paraSnapshot: k.paraSnapshot,
        xpSnapshot: k.xpSnapshot,
      });
      const summary = await buildKariyerSummary(client(), id);
      res.json({ ok: true, duplicate: result.duplicate, leveledUp: result.leveledUp, kariyer: summary });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });
}

// ─── Discord /tmt kariyer Komutları ──────────────────────────────────────────

async function canGrantCareer(interaction) {
  if (interaction.member?.permissions?.has(PermissionFlagsBits.Administrator)) return true;
  if (interaction.guildId === IDARI_KURUL_GUILD_ID && interaction.member?.permissions?.has(PermissionFlagsBits.ManageRoles)) {
    return true;
  }
  const User = require('../../models/User');
  const u = await User.findOne({ discordId: String(interaction.user.id) });
  if (!u?.robloxId) return false;
  try {
    return await require('../utils/tmtYkAuthority').hasYkAuthority(u.robloxId);
  } catch {
    return false;
  }
}

function addSlashGroup(builder) {
  return builder.addSubcommandGroup((g) => g.setName('kariyer').setDescription('TMT XP, Para (₺) ve Kariyer sistemi (İdari Kurul entegreli)')
    .addSubcommand((s) => s.setName('bak').setDescription('Oyuncunun XP, Para, Kariyer ve İdari Kurul profilini gösterir')
      .addStringOption((o) => o.setName('kullanici').setDescription('Roblox kullanıcı adı veya ID (boşsa kendin)').setRequired(false)))
    .addSubcommand((s) => s.setName('ekle').setDescription('Oyuncuya XP / Para ekler veya düşer ve oyuna senkronize eder (YK+ / İdari)')
      .addStringOption((o) => o.setName('kullanici').setDescription('Roblox kullanıcı adı veya ID').setRequired(true))
      .addIntegerOption((o) => o.setName('xp').setDescription('Eklenecek/düşülecek XP').setRequired(false))
      .addIntegerOption((o) => o.setName('para').setDescription('Eklenecek/düşülecek Para (₺)').setRequired(false))
      .addStringOption((o) => o.setName('sebep').setDescription('Sebep').setRequired(false).setMaxLength(120)))
    .addSubcommand((s) => s.setName('siralama').setDescription('TMT XP / Para / Kariyer liderlik tablosunu gösterir')
      .addStringOption((o) => o.setName('tip').setDescription('Sıralama türü').setRequired(false)
        .addChoices({ name: 'Kariyer Puanı', value: 'kariyer' }, { name: 'XP / Seviye', value: 'xp' }, { name: 'Para (₺)', value: 'para' }))));
}

function buildHandlers(h) {
  return {
    async 'kariyer bak'(i) {
      const raw = i.options.getString('kullanici');
      let rbUser = null;
      if (raw) {
        rbUser = await h.game().resolveRobloxUser(raw);
        if (!rbUser) return h.replyErr(i, `Roblox kullanıcısı bulunamadı: \`${raw}\``);
      } else {
        const User = require('../../models/User');
        const self = await User.findOne({ discordId: String(i.user.id) });
        if (!self?.robloxId) return h.replyErr(i, 'Roblox hesabın bota bağlı değil. Kullanıcı adı girerek sorgulayabilir veya `/dogrula` ile bağlayabilirsin.');
        rbUser = await h.game().resolveRobloxUser(self.robloxId) || { id: Number(self.robloxId), name: self.robloxUsername || String(self.robloxId) };
      }

      const k = await buildKariyerSummary(i.client, rbUser.id);
      const idariTxt = k.idariKurul.uye
        ? `✅ **${k.idariKurul.rol}**${k.idariKurul.tabur ? ` • ${k.idariKurul.tabur}` : ''}${k.idariKurul.madalyalar.length ? `\n🏅 ${k.idariKurul.madalyalar.join(', ')}` : ''}`
        : '— İdari Kurul üyesi değil';

      const body = [
        `**Oyuncu:** ${h.userLine(rbUser)}${k.discordId ? ` • <@${k.discordId}>` : ''}`,
        `**Kariyer Unvanı:** 🎖️ ${k.unvan} (**${k.kariyerPuani.toLocaleString('tr-TR')}** puan)`,
        `**Seviye & XP:** ⭐ Seviye **${k.seviye}** (${k.mevcutSeviyeXp}/${k.sonrakiSeviyeGereken} XP • Toplam **${k.xp.toLocaleString('tr-TR')} XP**)`,
        `**Bakiye:** 💵 **₺${k.para.toLocaleString('tr-TR')}**`,
        '',
        `**İdari Kurul:** ${idariTxt}`,
        `**İstatistik:** Denetim \`${k.istatistik.denetim}\` • Eğitim \`${k.istatistik.egitim}\` • Patrol \`${k.istatistik.patrol}\` • Etkinlik \`${k.istatistik.etkinlik}\` • İdari Rapor \`${k.istatistik.idariRapor}\``,
      ].join('\n');
      return h.reply(i, '📊 TMT Kariyer & Ekonomi Profili', body, 0x10b981);
    },

    async 'kariyer ekle'(i) {
      if (!(await canGrantCareer(i))) {
        return h.replyErr(i, 'XP/Para düzenlemek için **Yönetim Kurulu+** veya **İdari Kurul** yetkilisi olmalısın.');
      }
      const raw = i.options.getString('kullanici', true);
      const rbUser = await h.game().resolveRobloxUser(raw);
      if (!rbUser) return h.replyErr(i, `Roblox kullanıcısı bulunamadı: \`${raw}\``);

      const xp = i.options.getInteger('xp') || 0;
      const para = i.options.getInteger('para') || 0;
      if (xp === 0 && para === 0) return h.replyErr(i, 'En az bir değer gir (`xp` veya `para`).');

      const sebep = i.options.getString('sebep') || `Discord yetkili işlemi (${i.user.username})`;
      const nonce = crypto.randomUUID();
      const User = require('../../models/User');
      const linked = await User.findOne({ robloxId: String(rbUser.id) });

      applyDelta({
        robloxId: rbUser.id,
        discordId: linked?.discordId || null,
        xpDelta: xp,
        paraDelta: para,
        tip: 'idari',
        kaynak: 'discord',
        sebep,
        nonce,
      });

      const pushed = await queueGameCareerReward(rbUser.id, {
        xp,
        para,
        kariyer: Math.max(0, Math.floor(xp * 0.6)),
        kaynak: 'discord',
        sebep,
        veren: i.member?.displayName || i.user.username,
        nonce,
        t: Math.floor(Date.now() / 1000),
      });

      const k = await buildKariyerSummary(i.client, rbUser.id);
      return h.replyOk(
        i,
        'Kariyer / XP / Para güncellendi',
        `${h.userLine(rbUser)}\n**İşlem:** ${xp >= 0 ? `+${xp}` : xp} XP • ${para >= 0 ? `+₺${para}` : `-₺${Math.abs(para)}`}\n**Yeni Durum:** Sv.${k.seviye} (**${k.xp} XP**) • **₺${k.para}** • ${k.unvan}\n**Oyun Senkronu:** ${pushed ? '✅ Open Cloud kuyruğuna gönderildi' : '⚠️ Lokal kaydedildi (oyun girişte API\'den çeker)'}\n**Sebep:** ${sebep}`
      );
    },

    async 'kariyer siralama'(i) {
      const tip = i.options.getString('tip') || 'kariyer';
      const rows = getLeaderboard(tip, 10);
      if (!rows.length) return h.reply(i, '🏆 TMT Kariyer Sıralaması', 'Henüz kayıt yok.');
      const etiket = tip === 'xp' ? 'XP' : tip === 'para' ? 'Para (₺)' : 'Kariyer Puanı';
      const lines = rows.map((r) => {
        const who = r.discordId ? `<@${r.discordId}> (\`${r.robloxId}\`)` : `\`${r.robloxId}\``;
        return `**${r.sira}.** ${who} — **Sv.${r.seviye}** (${r.xp} XP) • **₺${r.para}** • ${r.unvan} (${r.kariyerPuani}p)`;
      });
      return h.reply(i, `🏆 TMT Liderlik Tablosu (${etiket})`, lines.join('\n'), 0xf59e0b);
    },
  };
}

module.exports = {
  IDARI_KURUL_GUILD_ID,
  calcLevel,
  calcKariyerUnvan,
  buildKariyerSummary,
  applyDelta,
  queueGameCareerReward,
  trackIdariReport,
  getLeaderboard,
  mountRoutes,
  addSlashGroup,
  buildHandlers,
};
