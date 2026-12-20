/**
 * MongoDB bağlantı yöneticisi.
 * MONGODB_URI env değişkeni varsa MongoDB kullanır,
 * yoksa eski dosya tabanlı persistence devam eder.
 */

const mongoose = require("mongoose");

let connected = false;
let usesMongo = false;

const MONGODB_URI = process.env.MONGODB_URI || null;

// ── Mongoose şemaları ────────────────────────────────────────────────────────

const recordSchema = new mongoose.Schema(
  {
    _storeId: { type: String, required: true }, // InMemoryCollection'daki _id
    collection: { type: String, required: true, index: true },
    data: { type: mongoose.Schema.Types.Mixed, required: true },
  },
  { timestamps: true, suppressReservedKeysWarning: true }
);
recordSchema.index({ collection: 1, _storeId: 1 }, { unique: true });

let Record;

async function connectMongo() {
  if (!MONGODB_URI) return false;
  if (connected) return true;

  try {
    await mongoose.connect(MONGODB_URI, {
      serverSelectionTimeoutMS: 8000,
    });
    Record = mongoose.model("StoreRecord", recordSchema);
    
    const checkAndDropUniqueIndex = async () => {
      try {
        const db = mongoose.connection.db;
        if (!db) return;
        
        const collections = await db.listCollections({ name: "storerecords" }).toArray();
        if (collections.length === 0) return;

        const collection = db.collection("storerecords");
        const indexes = await collection.indexes();
        const storeIdIndex = indexes.find(idx => idx.name === "_storeId_1");
        if (storeIdIndex) {
          console.log("[db] Eski tekil _storeId_1 indeksi bulundu, siliniyor...");
          await collection.dropIndex("_storeId_1");
          console.log("[db] Eski tekil _storeId_1 indeksi başarıyla silindi!");
          await Record.createIndexes();
        }
      } catch (err) {
        console.error("[db] İndeks kontrol/silme hatası:", err.message);
      }
    };

    if (mongoose.connection.readyState === 1) {
      checkAndDropUniqueIndex();
    } else {
      mongoose.connection.once("open", checkAndDropUniqueIndex);
    }

    connected = true;
    usesMongo = true;
    console.log("[db] MongoDB bağlantısı kuruldu.");
    return true;
  } catch (err) {
    console.error("[db] MongoDB bağlanamadı, dosya sistemi kullanılacak:", err.message);
    return false;
  }
}

function isMongoActive() {
  return usesMongo && connected;
}

function getRecord() {
  return Record;
}

// ── Koleksiyon verilerini MongoDB'den yükle ──────────────────────────────────

async function loadCollectionFromMongo(collectionName) {
  if (!isMongoActive()) return null;
  try {
    const docs = await Record.find({ collection: collectionName }).lean();
    const result = {};
    for (const doc of docs) {
      result[doc._storeId] = doc.data;
    }
    return result;
  } catch (err) {
    console.error(`[db] ${collectionName} yüklenemedi:`, err.message);
    return null;
  }
}

// ── Tek kayıt kaydet/güncelle ────────────────────────────────────────────────


// Bir kaydı MongoDB'ye alan alan yazar (tüm 'data' nesnesini ezmez).
// Eski veriyle çalışan bir kopya (ikinci Render servisi, deploy sırasında eski örnek) kayıt yaptığında
// başka kopyanın eklediği Roblox bağlantısını boş değerle SİLEMEZ. Bilerek kaldırma (/auth/roblox/unlink)
// robloxUnlinkedAt ile işaretlenir ve 10 dk içinde yazılırsa kabul edilir.
const PROTECTED_USER_FIELDS = ['robloxId', 'robloxUsername'];
function isEmptyVal(v) {
  return v === null || v === undefined || v === '' || v === 'null' || v === 'undefined';
}
function buildDataUpdate(collectionName, clean) {
  const keys = Object.keys(clean);
  if (keys.some((k) => k.includes('.') || k.startsWith('$'))) return { $set: { data: clean } };
  const set = {};
  const allowClear = collectionName === 'users' && clean.robloxUnlinkedAt &&
    Date.now() - new Date(clean.robloxUnlinkedAt).getTime() < 10 * 60 * 1000;
  for (const k of keys) {
    if (collectionName === 'users' && PROTECTED_USER_FIELDS.includes(k) && isEmptyVal(clean[k]) && !allowClear) continue;
    set[`data.${k}`] = clean[k];
  }
  if (!Object.keys(set).length) return null;
  return { $set: set };
}

async function upsertRecord(collectionName, storeId, data) {
  if (!isMongoActive()) return;
  try {
    const clean = JSON.parse(JSON.stringify(data));
    delete clean.save;

    try {
      await Record.findOneAndUpdate(
        { collection: collectionName, _storeId: storeId },
        buildDataUpdate(collectionName, clean) || { $set: { 'data._id': storeId } },
        { upsert: true, new: true, session: null }
      );
    } catch (err) {
      if (err.code === 11000) {
        // Concurrency retry
        await Record.findOneAndUpdate(
          { collection: collectionName, _storeId: storeId },
          buildDataUpdate(collectionName, clean) || { $set: { 'data._id': storeId } },
          { upsert: true, new: true, session: null }
        );
      } else {
        throw err;
      }
    }
  } catch (err) {
    console.error(`[db] Kayıt güncellenemedi (${collectionName}/${storeId}):`, err.message);
  }
}

// ── Tek kayıt sil ───────────────────────────────────────────────────────────

async function deleteRecord(collectionName, storeId) {
  if (!isMongoActive()) return;
  try {
    await Record.deleteOne({ collection: collectionName, _storeId: String(storeId) });
  } catch (err) {
    console.error(`[db] Kayıt silinemedi (${collectionName}/${storeId}):`, err.message);
  }
}

// ── Tüm koleksiyonu toplu kaydet ─────────────────────────────────────────────

async function saveCollectionToMongo(collectionName, map) {
  if (!isMongoActive()) return;
  try {
    const ops = [];
    for (const [storeId, data] of map.entries()) {
      const clean = JSON.parse(JSON.stringify(data));
      delete clean.save;
      const update = buildDataUpdate(collectionName, clean);
      if (!update) continue;
      ops.push({
        updateOne: {
          filter: { collection: collectionName, _storeId: storeId },
          update,
          upsert: true,
        },
      });
    }
    if (ops.length > 0) {
      await Record.bulkWrite(ops, { ordered: false, session: null });
    }
  } catch (err) {
    console.error(`[db] Toplu kayıt hatası (${collectionName}):`, err.message);
  }
}

module.exports = {
  buildDataUpdate,
  connectMongo,
  isMongoActive,
  getRecord,
  loadCollectionFromMongo,
  upsertRecord,
  deleteRecord,
  saveCollectionToMongo,
};
