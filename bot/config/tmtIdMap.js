'use strict';

const fs = require('fs');
const path = require('path');
const os = require('os');
const mongoose = require('mongoose');

// Kaynak TMT ana sunucusu (klonlanacak) ve hedef TFD sunucusu (yeni TMT ana sunucusu)
const TMT_SOURCE_GUILD_ID = '1514569307886063666';
const TMT_TARGET_GUILD_ID = '1546319697526390806';

const META_KEY = 'tmt_to_tfd_migration_v1';
const MONGO_COL = 'tmt_tfd_migration_state';
const MONGO_DOC_ID = 'tmt_to_tfd_v1';

function getMigrationFilePath() {
  const dataDir = process.env.DATA_DIR || path.join(__dirname, '..', '..', 'data');
  return path.join(dataDir, 'tmt_to_tfd_migration.json');
}

let state = {
  sourceGuildId: TMT_SOURCE_GUILD_ID,
  targetGuildId: TMT_TARGET_GUILD_ID,
  serverCloned: false,
  assetsCloned: false,
  panelsPosted: false,
  roleMap: {},
  channelMap: {},
  inviteUrl: null,
  clonedAt: null,
  assetsClonedAt: null,
  panelsPostedAt: null,
  lastSummary: null,
};

const listeners = new Set();

function loadFromDisk() {
  try {
    const filePath = getMigrationFilePath();
    if (!fs.existsSync(filePath)) return false;
    const raw = fs.readFileSync(filePath, 'utf8');
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object') {
      state = {
        ...state,
        ...parsed,
        roleMap: { ...(state.roleMap || {}), ...(parsed.roleMap || {}) },
        channelMap: { ...(state.channelMap || {}), ...(parsed.channelMap || {}) },
      };
      return true;
    }
  } catch (err) {
    console.warn('[tmtIdMap] Diskten okuma hatası:', err.message);
  }
  return false;
}

function loadFromStore() {
  try {
    const { appMeta } = require('../../models/Store');
    if (!appMeta) return false;
    const doc = appMeta.findOne({ key: META_KEY });
    if (doc && typeof doc === 'object') {
      const { _id, updatedAt, ...docFields } = doc;
      state = {
        ...state,
        ...docFields, // ilerleme, son hata, fullResyncVersion vb. tüm örneklerde ortak görünsün
        fullResyncVersion: Math.max(Number(doc.fullResyncVersion) || 0, Number(state.fullResyncVersion) || 0) || undefined,
        serverCloned: Boolean(doc.serverCloned || state.serverCloned),
        assetsCloned: Boolean(doc.assetsCloned || state.assetsCloned),
        panelsPosted: Boolean(doc.panelsPosted || state.panelsPosted),
        roleMap: { ...(doc.roleMap || {}), ...(state.roleMap || {}) },
        channelMap: { ...(doc.channelMap || {}), ...(state.channelMap || {}) },
        inviteUrl: doc.inviteUrl || state.inviteUrl,
        clonedAt: doc.clonedAt || state.clonedAt,
        assetsClonedAt: doc.assetsClonedAt || state.assetsClonedAt,
        panelsPostedAt: doc.panelsPostedAt || state.panelsPostedAt,
        lastSummary: doc.lastSummary || state.lastSummary,
      };
      notifyListeners();
      return true;
    }
  } catch (_) {}
  return false;
}

function notifyListeners() {
  for (const fn of listeners) {
    try {
      fn(state);
    } catch (err) {
      console.error('[tmtIdMap] Listener hatası:', err.message);
    }
  }
}

async function loadFromMongo() {
  try {
    const conn = mongoose.connection;
    if (!conn || conn.readyState !== 1 || !conn.db) return false;
    const doc = await conn.db.collection(MONGO_COL).findOne({ _id: MONGO_DOC_ID });
    if (doc && typeof doc === 'object') {
      const { _id, updatedAt, ...docFields } = doc;
      state = {
        ...state,
        ...docFields, // ilerleme, son hata, fullResyncVersion vb. tüm örneklerde ortak görünsün
        fullResyncVersion: Math.max(Number(doc.fullResyncVersion) || 0, Number(state.fullResyncVersion) || 0) || undefined,
        serverCloned: Boolean(doc.serverCloned || state.serverCloned),
        assetsCloned: Boolean(doc.assetsCloned || state.assetsCloned),
        panelsPosted: Boolean(doc.panelsPosted || state.panelsPosted),
        roleMap: { ...(doc.roleMap || {}), ...(state.roleMap || {}) },
        channelMap: { ...(doc.channelMap || {}), ...(state.channelMap || {}) },
        inviteUrl: doc.inviteUrl || state.inviteUrl,
        clonedAt: doc.clonedAt || state.clonedAt,
        assetsClonedAt: doc.assetsClonedAt || state.assetsClonedAt,
        panelsPostedAt: doc.panelsPostedAt || state.panelsPostedAt,
        lastSummary: doc.lastSummary || state.lastSummary,
      };
      notifyListeners();
      return true;
    }
  } catch (err) {
    console.warn('[tmtIdMap] MongoDB okuma hatası:', err.message);
  }
  return false;
}

const BOOT_ID = `${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

async function claimDistributedLock(lockId, ttlMs = 15 * 60 * 1000) {
  try {
    const conn = mongoose.connection;
    if (!conn || conn.readyState !== 1 || !conn.db) {
      return { acquired: true, release: async () => {} };
    }
    const col = conn.db.collection('tmt_tfd_locks');
    const now = new Date();
    const expiredBefore = new Date(Date.now() - ttlMs);
    // Her pod/makine için ayrı (Render'daki tüm servisler 'render' olduğundan hostname eklenir)
    const myNode = `${process.env.HA_NODE_NAME || (process.env.RENDER ? 'render' : 'host')}:${os.hostname()}`;
    await col.deleteMany({ _id: lockId, at: { $lt: expiredBefore } }).catch(() => {});
    // Aynı makinede ölmüş (yeniden başlatılmış) bir süreçten kalan kilidi hemen devral
    const held = await col.findOne({ _id: lockId }).catch(() => null);
    if (held && held.node === myNode && held.bootId !== BOOT_ID) {
      let alive = false;
      if (held.pid && held.pid !== process.pid) {
        try { process.kill(held.pid, 0); alive = true; } catch (e) { alive = e.code === 'EPERM'; }
      }
      if (!alive) await col.deleteOne({ _id: lockId, bootId: held.bootId }).catch(() => {});
    }
    await col.insertOne({
      _id: lockId,
      node: myNode,
      pid: process.pid,
      bootId: BOOT_ID,
      at: now,
    });
    // İşlem sürdükçe kilidi yenile; süreç ölürse TTL sonunda başka örnek devralır
    const renewTimer = setInterval(() => {
      col.updateOne({ _id: lockId, bootId: BOOT_ID }, { $set: { at: new Date() } }).catch(() => {});
    }, Math.max(5000, Math.floor(ttlMs / 3)));
    if (renewTimer.unref) renewTimer.unref();
    return {
      acquired: true,
      release: async () => {
        clearInterval(renewTimer);
        await col.deleteOne({ _id: lockId, bootId: BOOT_ID }).catch(() => {});
      },
    };
  } catch (err) {
    if (err && err.code === 11000) {
      return { acquired: false, release: async () => {} };
    }
    return { acquired: true, release: async () => {} };
  }
}

function saveState(patch = {}) {
  state = {
    ...state,
    ...patch,
    roleMap: patch.roleMap ? { ...(state.roleMap || {}), ...patch.roleMap } : state.roleMap,
    channelMap: patch.channelMap ? { ...(state.channelMap || {}), ...patch.channelMap } : state.channelMap,
  };

  try {
    const filePath = getMigrationFilePath();
    const dir = path.dirname(filePath);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(filePath, JSON.stringify(state, null, 2), 'utf8');
  } catch (err) {
    console.warn('[tmtIdMap] Diske yazma hatası:', err.message);
  }

  try {
    const { appMeta, saveStoreNow } = require('../../models/Store');
    if (appMeta) {
      let doc = appMeta.findOne({ key: META_KEY });
      if (doc) {
        Object.assign(doc, {
          sourceGuildId: state.sourceGuildId,
          targetGuildId: state.targetGuildId,
          serverCloned: state.serverCloned,
          assetsCloned: state.assetsCloned,
          panelsPosted: state.panelsPosted,
          roleMap: state.roleMap,
          channelMap: state.channelMap,
          inviteUrl: state.inviteUrl,
          clonedAt: state.clonedAt,
          assetsClonedAt: state.assetsClonedAt,
          panelsPostedAt: state.panelsPostedAt,
          lastSummary: state.lastSummary,
        });
        if (typeof doc.save === 'function') doc.save();
      } else {
        appMeta.create({ key: META_KEY, ...state });
      }
      if (typeof saveStoreNow === 'function') saveStoreNow();
    }
  } catch (err) {
    console.warn('[tmtIdMap] Store yazma hatası:', err.message);
  }

  try {
    const conn = mongoose.connection;
    if (conn && conn.readyState === 1 && conn.db) {
      conn.db.collection(MONGO_COL).updateOne(
        { _id: MONGO_DOC_ID },
        { $set: { ...state, updatedAt: new Date() } },
        { upsert: true }
      ).catch((err) => console.warn('[tmtIdMap] MongoDB yazma hatası:', err.message));
    }
  } catch (_) {}

  notifyListeners();
  return state;
}

function getState() {
  return state;
}

function mapChannelId(oldId) {
  if (!oldId) return oldId;
  const key = String(oldId);
  return (state.channelMap && state.channelMap[key]) || key;
}

function mapRoleId(oldId) {
  if (!oldId) return oldId;
  const key = String(oldId);
  return (state.roleMap && state.roleMap[key]) || key;
}

function onUpdate(listener) {
  if (typeof listener === 'function') listeners.add(listener);
  return () => listeners.delete(listener);
}

// İlk yüklemede diskten eşlemeleri oku
loadFromDisk();

module.exports = {
  TMT_SOURCE_GUILD_ID,
  TMT_TARGET_GUILD_ID,
  META_KEY,
  getState,
  loadFromDisk,
  loadFromStore,
  loadFromMongo,
  claimDistributedLock,
  saveState,
  mapChannelId,
  mapRoleId,
  onUpdate,
};
