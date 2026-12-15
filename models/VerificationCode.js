// VerificationCode model - bot doğrulama kodları.
//
// Kodlar hem bellekte hem MongoDB'de (verification_codes) tutulur. Bot birden fazla
// Render kopyasında çalıştığı için kodu üreten kopya (Discord'a bağlı olan) ile
// /verify sayfasını sunan kopya farklı olabilir; Mongo kaydı sayesinde kod her
// kopyada geçerlidir.

const crypto = require("crypto");

const codes = new Map();
const TTL_MS = 30 * 60 * 1000;
const COLLECTION = "verification_codes";
const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // karışan harfler (I/O/0/1) yok

let indexReady = false;
function col() {
  try {
    const mongoose = require("mongoose");
    const c = mongoose.connection;
    if (!c || c.readyState !== 1 || !c.db) return null;
    const collection = c.db.collection(COLLECTION);
    if (!indexReady) {
      indexReady = true;
      collection.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }).catch(() => { indexReady = false; });
      collection.createIndex({ discordId: 1 }).catch(() => {});
      collection.createIndex({ pendingApply: 1 }, { sparse: true }).catch(() => {});
    }
    return collection;
  } catch (_) {
    return null;
  }
}

function newCode() {
  const bytes = crypto.randomBytes(6);
  let s = "";
  for (let i = 0; i < 6; i++) s += ALPHABET[bytes[i] % ALPHABET.length];
  return s;
}

function fromDoc(doc) {
  if (!doc) return null;
  return {
    code: doc._id,
    discordId: doc.discordId,
    createdAt: doc.createdAt,
    expiresAt: doc.expiresAt,
    verified: !!doc.verified,
    verifiedAt: doc.verifiedAt || null,
  };
}

class VerificationCodeStore {
  // Yeni kod üret (senkron döner; Mongo'ya arka planda yazılır)
  static create(discordId) {
    let code = newCode();
    while (codes.has(code)) code = newCode();
    const entry = {
      code,
      discordId: String(discordId),
      createdAt: new Date(),
      expiresAt: new Date(Date.now() + TTL_MS),
      verified: false,
      verifiedAt: null,
    };
    codes.set(code, entry);
    const c = col();
    if (c) {
      c.insertOne({ _id: code, discordId: entry.discordId, createdAt: entry.createdAt, expiresAt: entry.expiresAt, verified: false })
        .catch((err) => console.warn("[VerificationCode] Mongo yazılamadı:", err.message));
    }
    return code;
  }

  static async findOne(query) {
    const now = new Date();
    if (query.code) {
      const code = String(query.code);
      const entry = codes.get(code);
      if (entry && entry.expiresAt > now) return entry;
      const c = col();
      if (!c) return null;
      const doc = await c.findOne({ _id: code, expiresAt: { $gt: now } }).catch(() => null);
      return fromDoc(doc);
    }
    if (query.discordId) {
      for (const entry of codes.values()) {
        if (entry.discordId === query.discordId && !entry.verified && entry.expiresAt > now) return entry;
      }
      const c = col();
      if (!c) return null;
      const doc = await c.findOne({ discordId: String(query.discordId), verified: false, expiresAt: { $gt: now } }).catch(() => null);
      return fromDoc(doc);
    }
    return null;
  }

  /**
   * Kodu doğrulandı olarak işaretle.
   * pendingApply: true → kullanıcı kaydını Discord'a bağlı kopya işleyecek (applyPending).
   */
  static async verify(code, { pendingApply = false } = {}) {
    const verifiedAt = new Date();
    const entry = codes.get(code);
    if (entry) { entry.verified = true; entry.verifiedAt = verifiedAt; }
    const c = col();
    if (c) {
      const set = { verified: true, verifiedAt };
      if (pendingApply) set.pendingApply = true;
      await c.updateOne({ _id: String(code) }, { $set: set }).catch(() => {});
    }
    return entry || { code, verified: true, verifiedAt };
  }

  /** Bu Discord hesabı için onaylanmış (süresi dolmamış) bir kod var mı? */
  static async hasVerified(discordId) {
    const id = String(discordId);
    for (const entry of codes.values()) {
      if (entry.discordId === id && entry.verified) return true;
    }
    const c = col();
    if (!c) return false;
    const doc = await c.findOne({ discordId: id, verified: true }).catch(() => null);
    return !!doc;
  }

  /** Başka kopyada onaylanmış ama kullanıcı kaydına henüz işlenmemiş kodları al (atomik). */
  static async claimPending() {
    const c = col();
    if (!c) return [];
    const out = [];
    for (let i = 0; i < 25; i++) {
      const res = await c.findOneAndUpdate(
        { pendingApply: true },
        { $unset: { pendingApply: "" } },
        { returnDocument: "before" }
      ).catch(() => null);
      const doc = res && Object.prototype.hasOwnProperty.call(res, "value") ? res.value : res;
      if (!doc) break;
      out.push(fromDoc(doc));
    }
    return out;
  }

  static cleanExpired() {
    const now = Date.now();
    for (const [code, entry] of codes) {
      if (entry.expiresAt.getTime() < now) codes.delete(code);
    }
  }

  static getAll() {
    return Array.from(codes.values());
  }
}

setInterval(() => VerificationCodeStore.cleanExpired(), 5 * 60 * 1000).unref?.();

module.exports = VerificationCodeStore;
