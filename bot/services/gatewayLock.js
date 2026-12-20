'use strict';

/**
 * Discord bağlantı kilidi — aynı bot token'ı birden fazla yerde (ör. iki Render hesabı) çalışsa bile
 * Discord'a YALNIZCA BİR süreç bağlanır. Böylece mesajlar, DM'ler, paneller 2-3 kez gitmez.
 *
 * MongoDB'de tek bir kira belgesi tutulur (discord_gateway_lock / main). Kirayı alan süreç Discord'a
 * bağlanır ve kirayı düzenli yeniler; diğerleri yedekte bekler (web sitesi yine çalışır). Lider
 * çökerse / kapanırsa kira LEASE_TTL_MS içinde düşer ve yedek devralır.
 *
 * Kira yenilenemezse (başkası almışsa ya da süresi dolmuşsa) bu süreç Discord bağlantısını kapatır
 * ve tekrar yedeğe geçer — iki bağlantı aynı anda açık kalmaz.
 *
 * GATEWAY_LOCK=0 ile kapatılabilir (tek kopya çalıştırılan yerler için).
 */

const os = require('os');
const crypto = require('crypto');
const mongoose = require('mongoose');

const COL = 'discord_gateway_lock';
const DOC_ID = process.env.GATEWAY_LOCK_ID || 'main';
const LEASE_TTL_MS = Number(process.env.GATEWAY_LOCK_TTL_MS) || 40000;
const RENEW_MS = Math.max(3000, Math.floor(LEASE_TTL_MS / 4));
const WAIT_POLL_MS = 10000;
const ENABLED = process.env.GATEWAY_LOCK !== '0';

// Tercih edilen servis: Discord bağlantısı normalde burada durur. Diğer kopyalar yalnızca bu servis
// kapalıyken (kira süresi dolunca) devralır; tercih edilen servis geri gelince düzgünce devir ister.
const MY_SVC = process.env.RENDER_SERVICE_ID || process.env.GATEWAY_NODE_ID || os.hostname();
const PREFERRED_SVC = process.env.GATEWAY_PREFERRED_SERVICE_ID || 'srv-dcg0186gekts73ejp1pg';
const IS_PREFERRED = MY_SVC === PREFERRED_SVC;
const PREFERRED_POLL_MS = 3000;

const HOLDER = [
  process.env.RENDER_SERVICE_NAME || process.env.RENDER_SERVICE_ID || '',
  process.env.RENDER_INSTANCE_ID || os.hostname(),
  process.pid,
  crypto.randomBytes(4).toString('hex'),
].filter(Boolean).join('|');

// Bu kopyanın dışarıdan erişilebilen adresi (Render bunu otomatik verir). Diğer kopya, Discord'a
// bağlı olmadığında canlı destek gibi istekleri bu adrese iletir.
const PUBLIC_URL = String(process.env.RENDER_EXTERNAL_URL || process.env.BASE_URL || '').replace(/\/+$/, '');

let owner = !ENABLED; // kilit kapalıysa her zaman sahibiz
let yieldBackoffUntil = 0; // devir yaptıktan sonra tercih edilen servise alma fırsatı tanı
let leaseUntil = 0;
let renewTimer = null;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = (msg) => console.log(`[GatewayLock ${HOLDER}] ${msg}`);

function col() {
  const conn = mongoose.connection;
  if (!conn || conn.readyState !== 1 || !conn.db) return null;
  return conn.db.collection(COL);
}

/** Kirayı almayı / yenilemeyi dener. true → kira bizde. */
async function tryAcquire() {
  const c = col();
  if (!c) return false;
  const now = Date.now();
  try {
    await c.updateOne(
      { _id: DOC_ID, $or: [{ holder: HOLDER }, { expiresAt: { $lt: now } }] },
      { $set: { holder: HOLDER, svc: MY_SVC, url: PUBLIC_URL, expiresAt: now + LEASE_TTL_MS, renewedAt: new Date(now) }, $unset: { yieldTo: '' }, $setOnInsert: { since: new Date(now) } },
      { upsert: true },
    );
    leaseUntil = now + LEASE_TTL_MS;
    return true;
  } catch (err) {
    if (err && err.code === 11000) return false; // belge başkasında ve süresi dolmamış
    throw err;
  }
}

/** Discord bağlantısı şu an hangi kopyadaysa onun genel adresi (kira süresi dolmamışsa). */
async function ownerUrl() {
  const c = col();
  if (!c) return null;
  const doc = await c.findOne({ _id: DOC_ID }).catch(() => null);
  if (!doc || !doc.url || doc.expiresAt < Date.now() || doc.holder === HOLDER) return null;
  return doc.url;
}

async function currentHolder() {
  const c = col();
  if (!c) return null;
  const doc = await c.findOne({ _id: DOC_ID }).catch(() => null);
  return doc ? { holder: doc.holder, expiresAt: doc.expiresAt } : null;
}

function isGatewayOwner() {
  return owner;
}

/**
 * Kira alınana kadar bekler (Discord'a bağlanmadan önce çağrılır).
 * onLost: kira kaybedilince çağrılır (Discord bağlantısını kapatmak için).
 */
/** Tercih edilen servis: başka serviste duran kilidin devrini ister (holder bir sonraki yenilemede bırakır). */
async function requestYield() {
  const c = col();
  if (!c) return;
  await c.updateOne(
    { _id: DOC_ID, svc: { $ne: MY_SVC }, holder: { $ne: HOLDER } },
    { $set: { yieldTo: HOLDER, yieldAt: new Date() } }
  ).catch(() => {});
}

/** Kilit bizdeyken: tercih edilen servis devir istemişse bırakmalı mıyız? */
async function shouldYield() {
  if (IS_PREFERRED) return false;
  const c = col();
  if (!c) return false;
  const doc = await c.findOne({ _id: DOC_ID }).catch(() => null);
  return !!(doc && doc.holder === HOLDER && doc.yieldTo && doc.yieldTo !== HOLDER);
}

async function waitForGateway({ onLost } = {}) {
  if (!ENABLED) return;
  let lastLog = 0;
  for (;;) {
    try {
      if (Date.now() < yieldBackoffUntil) { await sleep(WAIT_POLL_MS); continue; }
      if (await tryAcquire()) break;
      if (IS_PREFERRED) await requestYield();
    } catch (err) {
      if (Date.now() - lastLog > 60000) log(`Kira denenemedi: ${err.message}`);
    }
    if (Date.now() - lastLog > 60000) {
      lastLog = Date.now();
      const h = await currentHolder();
      log(h
        ? `YEDEK MOD: Discord bağlantısı başka bir kopyada (${h.holder}). O kapanırsa devralınacak.`
        : 'MongoDB bekleniyor; bağlanınca Discord kilidi alınacak.');
    }
    await sleep(IS_PREFERRED ? PREFERRED_POLL_MS : WAIT_POLL_MS);
  }

  owner = true;
  log('Discord kilidi alındı — bu kopya Discord\'a bağlanıyor.');

  if (renewTimer) clearInterval(renewTimer);
  renewTimer = setInterval(async () => {
    let ok = false;
    try {
      if (await shouldYield()) {
        clearInterval(renewTimer);
        renewTimer = null;
        log('Tercih edilen servis geri geldi — Discord bağlantısı ona devrediliyor.');
        yieldBackoffUntil = Date.now() + 45000;
        try { if (onLost) await onLost(); } catch (err) { log(`Bağlantı kapatma hatası: ${err.message}`); }
        owner = false;
        // Bağlantı kapandıktan SONRA kirayı bırak: iki bağlantı aynı anda açık kalmasın
        const c = col();
        if (c) await c.updateOne({ _id: DOC_ID, holder: HOLDER }, { $set: { expiresAt: Date.now() - 1 } }).catch(() => {});
        return;
      }
      ok = await tryAcquire();
    } catch (_) {
      // MongoDB geçici hatası: kira süresi dolana kadar devam; dolduysa başkası alabilir → bırak.
      ok = Date.now() < leaseUntil - RENEW_MS;
    }
    if (ok) return;
    clearInterval(renewTimer);
    renewTimer = null;
    owner = false;
    const h = await currentHolder();
    log(`Discord kilidi KAYBEDİLDİ${h ? ` (şimdi: ${h.holder})` : ''} — çift bağlantı olmaması için Discord bağlantısı kapatılıyor.`);
    try { if (onLost) await onLost(); } catch (err) { log(`Bağlantı kapatma hatası: ${err.message}`); }
  }, RENEW_MS);
  if (renewTimer.unref) renewTimer.unref();
}

/** Kapanırken kirayı bırak ki yeni deploy beklemeden devralsın (en iyi çaba). */
async function releaseGateway() {
  if (!ENABLED || !owner) return;
  owner = false;
  if (renewTimer) clearInterval(renewTimer);
  const c = col();
  if (c) await c.deleteOne({ _id: DOC_ID, holder: HOLDER }).catch(() => {});
}

module.exports = { waitForGateway, isGatewayOwner, releaseGateway, ownerUrl, HOLDER, PUBLIC_URL, IS_PREFERRED };
