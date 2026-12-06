'use strict';

/**
 * TMT Ana Sunucusu (1514569307886063666) → TFD Sunucusu (1546319697526390806)
 * Tek Seferlik Tam Sunucu Klonlama ve Sistem Geçiş Servisi.
 *
 * Sırasıyla şunları yapar:
 *  1. Sunucu profili (isim, ikon, banner, açıklama, doğrulama & filtre ayarları)
 *  2. Tüm roller (isim, renk, hoist, mentionable, izinler, @everyone izinleri, hiyerarşi)
 *  3. Tüm kategoriler ve kanallar (isim, tip, açıklama/topic, slowmode, nsfw, ses ayarları,
 *     yeni rol ID'lerine eşlenmiş tüm kanal izinleri ve sıralama)
 *  4. Yeni rol/kanal eşlemelerini kalıcı olarak kaydedip bemsentara TMT sistemlerini günceller
 *  5. Kurallar, Otomod, Honeypot, Doğrulama Yardım, Destek, Transfer, Ses Paneli ve Log
 *     mesajlarını TFD sunucusuna tek seferlik gönderir.
 */

const axios = require('axios');
const { ChannelType, OverwriteType } = require('discord.js');
const {
  TMT_SOURCE_GUILD_ID,
  TMT_TARGET_GUILD_ID,
  getState,
  loadFromStore,
  loadFromMongo,
  claimDistributedLock,
  saveState,
} = require('../config/tmtIdMap');

let migrationInProgress = false;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function withTimeout(promise, ms, label = 'islem') {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${label} zaman aşımı (${ms}ms)`)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

// Paralel ama sınırlı eşzamanlılıkla çalıştır (discord.js 429'ları kendisi bekler)
async function runPool(items, limit, fn) {
  let idx = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (idx < items.length) {
      const item = items[idx++];
      await fn(item);
    }
  });
  await Promise.all(workers);
}

// Canlı ilerleme: !tmttfdgecir durum her bot örneğinden görebilsin diye 3 sn'de bir kaydedilir
let progress = null;
let progressSavedAt = 0;
function setProgress(phase, done = 0, total = 0, force = false) {
  progress = { phase, done, total, at: new Date().toISOString(), pid: process.pid };
  if (force || Date.now() - progressSavedAt > 3000) {
    progressSavedAt = Date.now();
    saveState({ progress });
  }
}

async function fetchImageBuffer(url) {
  if (!url) return null;
  try {
    const res = await axios.get(url, { responseType: 'arraybuffer', timeout: 15000 });
    return Buffer.from(res.data);
  } catch (err) {
    console.warn(`[TMT→TFD] Görsel indirilemedi (${url}):`, err.message);
    return null;
  }
}

function buildMappedOverwrites(sourceChannel, sourceGuildId, targetGuildId, roleMap) {
  const overwrites = [];
  if (!sourceChannel.permissionOverwrites?.cache) return overwrites;

  for (const ow of sourceChannel.permissionOverwrites.cache.values()) {
    if (ow.type === OverwriteType.Role) {
      const mappedId = ow.id === sourceGuildId ? targetGuildId : roleMap[ow.id];
      if (!mappedId) continue;
      overwrites.push({
        id: mappedId,
        type: OverwriteType.Role,
        allow: ow.allow.bitfield,
        deny: ow.deny.bitfield,
      });
    } else if (ow.type === OverwriteType.Member) {
      // Sadece hedef sunucuda mevcut üyelerin izinlerini taşı
      overwrites.push({
        id: ow.id,
        type: OverwriteType.Member,
        allow: ow.allow.bitfield,
        deny: ow.deny.bitfield,
      });
    }
  }
  return overwrites;
}

function resolveTargetChannelType(sourceType, targetFeatures) {
  const isCommunity = targetFeatures.has('COMMUNITY');
  if (sourceType === ChannelType.GuildAnnouncement && !isCommunity) return ChannelType.GuildText;
  if (sourceType === ChannelType.GuildForum && !isCommunity) return ChannelType.GuildText;
  if (sourceType === ChannelType.GuildMedia && !isCommunity) return ChannelType.GuildText;
  if (sourceType === ChannelType.GuildStageVoice && !isCommunity) return ChannelType.GuildVoice;
  const supported = new Set([
    ChannelType.GuildText,
    ChannelType.GuildVoice,
    ChannelType.GuildCategory,
    ChannelType.GuildAnnouncement,
    ChannelType.GuildStageVoice,
    ChannelType.GuildForum,
    ChannelType.GuildMedia,
  ]);
  return supported.has(sourceType) ? sourceType : ChannelType.GuildText;
}

async function cloneServerProfile(source, target) {
  // İsim ve ikon zaten TMT ile aynıysa PATCH /guilds/{id} 10 dakikalık rate limitine takılmamak için atla!
  if (target.name === source.name && (!source.icon || target.icon)) {
    console.log(`[TMT→TFD] ⏩ Sunucu profili zaten güncel (${target.name}), PATCH /guilds atlandı.`);
    return;
  }

  const iconBuf = await fetchImageBuffer(source.iconURL({ extension: 'png', size: 1024 }));
  const bannerBuf = source.bannerURL
    ? await fetchImageBuffer(source.bannerURL({ extension: 'png', size: 1024 }))
    : null;

  const baseEdit = {
    name: source.name,
    verificationLevel: source.verificationLevel,
    defaultMessageNotifications: source.defaultMessageNotifications,
    explicitContentFilter: source.explicitContentFilter,
  };
  if (iconBuf) baseEdit.icon = iconBuf;
  if (source.afkTimeout) baseEdit.afkTimeout = source.afkTimeout;

  try {
    await withTimeout(target.edit(baseEdit, 'TMT → TFD sunucu profili klonlandı'), 12000, 'sunucu profili');
    console.log(`[TMT→TFD] ✅ Sunucu profili güncellendi: ${source.name}`);
  } catch (err) {
    console.warn('[TMT→TFD] Sunucu profili düzenleme atlandı/zaman aşımı:', err.message);
  }

  if (bannerBuf && target.features?.includes('BANNER')) {
    await withTimeout(target.setBanner(bannerBuf), 10000, 'banner').catch((e) => console.warn('[TMT→TFD] Banner ayarlanamadı:', e.message));
  }
  if (source.description && target.features?.includes('COMMUNITY')) {
    await withTimeout(target.edit({ description: source.description }), 10000, 'açıklama').catch(() => {});
  }
}

async function cloneRoles(source, target, existingRoleMap = {}) {
  const roleMap = { ...existingRoleMap, [source.id]: target.id };
  const stats = { deleted: 0, skippedDelete: 0, created: 0, failedCreate: 0, reordered: false, rateLimited: false };

  setProgress('Roller çekiliyor', 0, 0, true);
  await source.roles.fetch();
  await target.roles.fetch();
  const me = await target.members.fetchMe();
  const botMaxPos = me.roles.highest?.position || 1;

  // @everyone izinlerini birebir kopyala
  setProgress('@everyone izinleri kopyalanıyor', 0, 0, true);
  try {
    await withTimeout(
      target.roles.everyone.setPermissions(
        source.roles.everyone.permissions,
        'TMT → TFD @everyone izinleri'
      ),
      15000,
      '@everyone izinleri'
    );
  } catch (err) {
    console.warn('[TMT→TFD] @everyone izinleri kopyalanamadı:', err.message);
  }

  // Eski TFD rollerini temizle (silinebilir ve yönetilmeyen roller)
  const targetRoles = [...target.roles.cache.values()].filter(
    (r) => r.id !== target.id && !r.managed
  );
  const deletable = targetRoles.filter((r) => r.editable && r.position < botMaxPos);
  stats.skippedDelete += targetRoles.length - deletable.length;
  let rolesDone = 0;
  if (deletable.length > 0) {
    setProgress('Eski roller siliniyor', 0, deletable.length, true);
  }
  await runPool(deletable, 5, async (role) => {
    try {
      await withTimeout(role.delete('TMT → TFD klonlama öncesi eski rol temizliği'), 15000, `rol sil (${role.name})`);
      stats.deleted++;
    } catch (err) {
      stats.skippedDelete++;
      console.warn(`[TMT→TFD] Eski rol silinemedi (${role.name}):`, err.message);
    }
    setProgress('Eski roller siliniyor', ++rolesDone, deletable.length);
  });

  // Kaynak TMT rollerini paralel oluştur (ardından tek istekte hiyerarşiye dizilir)
  const sourceRoles = [...source.roles.cache.values()]
    .filter((r) => r.id !== source.id && !r.managed)
    .sort((a, b) => a.position - b.position);

  const createdRolePairs = [];
  let consecutiveTimeouts = 0;
  let abortRoles = false;
  setProgress('Roller oluşturuluyor', 0, sourceRoles.length, true);
  await runPool(sourceRoles, 5, async (sRole) => {
    if (abortRoles) return;
    try {
      const payload = {
        name: sRole.name,
        color: sRole.color,
        hoist: sRole.hoist,
        mentionable: sRole.mentionable,
        permissions: sRole.permissions,
        reason: 'TMT → TFD rol klonlama',
      };
      const newRole = await withTimeout(target.roles.create(payload), 20000, `rol oluştur (${sRole.name})`);
      consecutiveTimeouts = 0;
      roleMap[sRole.id] = newRole.id;
      createdRolePairs.push({ sourcePos: sRole.position, newRole });
      stats.created++;
    } catch (err) {
      stats.failedCreate++;
      console.error(`[TMT→TFD] Rol oluşturulamadı (${sRole.name}):`, err.message);
      if (err.message?.includes('zaman aşımı') || err.status === 429) {
        consecutiveTimeouts++;
        if (consecutiveTimeouts >= 5) {
          abortRoles = true;
          stats.rateLimited = true;
          saveState({ lastError: `${new Date().toISOString()} Discord rol oluşturma hız sınırı (429/zaman aşımı) — ${stats.created}/${sourceRoles.length} rol oluşturuldu, kanallara geçildi.` });
        }
      }
    }
    setProgress('Roller oluşturuluyor', stats.created + stats.failedCreate, sourceRoles.length);
  });

  // Rol hiyerarşisini TMT ile aynı sıraya getir (botun en yüksek rolünün altında kalacak şekilde)
  try {
    await target.roles.fetch();
    const freshMe = await target.members.fetchMe();
    const maxAllowedPos = Math.max(1, (freshMe.roles.highest?.position || 1) - 1);
    const positionUpdates = [];
    // sourcePos küçükten büyüğe sıralı; 1..N aralığına sıkıştır
    createdRolePairs.sort((a, b) => a.sourcePos - b.sourcePos);
    const total = createdRolePairs.length;
    for (let i = 0; i < total; i++) {
      const targetPos = Math.min(i + 1, maxAllowedPos);
      positionUpdates.push({ role: createdRolePairs[i].newRole.id, position: targetPos });
    }
    if (positionUpdates.length > 0 && maxAllowedPos >= 2) {
      await target.roles.setPositions(positionUpdates);
      stats.reordered = true;
    }
  } catch (err) {
    console.warn('[TMT→TFD] Rol sıralaması tam uygulanamadı (Sentara rolü üstte olmayabilir):', err.message);
  }

  console.log(
    `[TMT→TFD] ✅ Roller klonlandı: +${stats.created} oluşturuldu, -${stats.deleted} eski silindi` +
    (stats.skippedDelete ? `, ${stats.skippedDelete} üst rol atlandı (bot rol pozisyonu: ${botMaxPos})` : '')
  );

  return { roleMap, stats, botMaxPos };
}

async function cloneChannels(source, target, roleMap, existingChannelMap = {}) {
  const channelMap = { ...existingChannelMap };
  const stats = { deleted: 0, categories: 0, channels: 0, failed: 0 };

  await source.channels.fetch();
  await target.channels.fetch();

  const targetFeatures = new Set(target.features || []);
  const protectedIds = new Set(
    [target.rulesChannelId, target.publicUpdatesChannelId, target.systemChannelId].filter(Boolean)
  );

  // 1) Korumasız eski TFD kanallarını sil (önce alt kanallar, sonra kategoriler)
  const oldChannels = [...target.channels.cache.values()];
  const oldChildren = oldChannels.filter((c) => c.type !== ChannelType.GuildCategory && !protectedIds.has(c.id));
  const oldCategories = oldChannels.filter((c) => c.type === ChannelType.GuildCategory && !protectedIds.has(c.id));

  const delTotal = oldChildren.length + oldCategories.length;
  let delDone = 0;
  for (const group of [oldChildren, oldCategories]) {
    await runPool(group, 8, async (ch) => {
      try {
        await ch.delete('TMT → TFD klonlama öncesi eski kanal temizliği');
        stats.deleted++;
      } catch (err) {
        console.warn(`[TMT→TFD] Eski kanal silinemedi (${ch.name}):`, err.message);
      }
      setProgress('Eski kanallar siliniyor', ++delDone, delTotal);
    });
  }

  // Üye overwrite'ları yalnızca hedef sunucuda bulunan üyeler için geçerlidir
  const sanitizeOverwrites = (overwrites) =>
    overwrites.filter((ow) => ow.type !== OverwriteType.Member || target.members.cache.has(ow.id));

  // 2) Kategorileri paralel klonla
  const sourceCategories = [...source.channels.cache.values()]
    .filter((c) => c.type === ChannelType.GuildCategory)
    .sort((a, b) => (a.rawPosition ?? a.position ?? 0) - (b.rawPosition ?? b.position ?? 0));

  await runPool(sourceCategories, 6, async (cat) => {
    try {
      const permissionOverwrites = sanitizeOverwrites(
        buildMappedOverwrites(cat, source.id, target.id, roleMap)
      );
      const created = await target.channels.create({
        name: cat.name,
        type: ChannelType.GuildCategory,
        position: cat.rawPosition ?? cat.position,
        permissionOverwrites,
        reason: 'TMT → TFD kategori klonlama',
      });
      channelMap[cat.id] = created.id;
      stats.categories++;
    } catch (err) {
      stats.failed++;
      console.error(`[TMT→TFD] Kategori oluşturulamadı (${cat.name}):`, err.message);
    }
    setProgress('Kategoriler oluşturuluyor', stats.categories, sourceCategories.length);
  });

  // 3) Alt kanalları (metin, duyuru, ses, sahne, forum) paralel klonla
  const sourceNonCategories = [...source.channels.cache.values()]
    .filter((c) => c.type !== ChannelType.GuildCategory && !c.isThread?.())
    .sort((a, b) => {
      const parentA = a.parent ? (a.parent.rawPosition ?? a.parent.position ?? 0) : -1;
      const parentB = b.parent ? (b.parent.rawPosition ?? b.parent.position ?? 0) : -1;
      if (parentA !== parentB) return parentA - parentB;
      return (a.rawPosition ?? a.position ?? 0) - (b.rawPosition ?? b.position ?? 0);
    });

  const maxBitrate = target.maximumBitrate || 96000;

  await runPool(sourceNonCategories, 8, async (ch) => {
    try {
      const targetType = resolveTargetChannelType(ch.type, targetFeatures);
      const permissionOverwrites = sanitizeOverwrites(
        buildMappedOverwrites(ch, source.id, target.id, roleMap)
      );

      const createOptions = {
        name: ch.name,
        type: targetType,
        parent: ch.parentId ? channelMap[ch.parentId] || null : null,
        permissionOverwrites,
        reason: 'TMT → TFD kanal klonlama',
      };

      if (
        targetType === ChannelType.GuildText ||
        targetType === ChannelType.GuildAnnouncement ||
        targetType === ChannelType.GuildForum ||
        targetType === ChannelType.GuildMedia
      ) {
        if (ch.topic) createOptions.topic = ch.topic;
        if (typeof ch.nsfw === 'boolean') createOptions.nsfw = ch.nsfw;
        if (typeof ch.rateLimitPerUser === 'number' && ch.rateLimitPerUser > 0) {
          createOptions.rateLimitPerUser = ch.rateLimitPerUser;
        }
        if (ch.defaultAutoArchiveDuration) {
          createOptions.defaultAutoArchiveDuration = ch.defaultAutoArchiveDuration;
        }
      }

      if (targetType === ChannelType.GuildVoice || targetType === ChannelType.GuildStageVoice) {
        if (typeof ch.bitrate === 'number') {
          createOptions.bitrate = Math.min(Math.max(ch.bitrate, 8000), maxBitrate);
        }
        if (typeof ch.userLimit === 'number') {
          createOptions.userLimit = ch.userLimit;
        }
        if (ch.rtcRegion) {
          createOptions.rtcRegion = ch.rtcRegion;
        }
        if (typeof ch.nsfw === 'boolean') createOptions.nsfw = ch.nsfw;
      }

      const created = await target.channels.create(createOptions);
      channelMap[ch.id] = created.id;
      stats.channels++;
    } catch (err) {
      stats.failed++;
      console.error(`[TMT→TFD] Kanal oluşturulamadı (${ch.name}):`, err.message);
    }
    setProgress('Kanallar oluşturuluyor', stats.channels, sourceNonCategories.length);
  });

  // 4) Sunucunun sistem / kurallar / topluluk güncelleme / AFK kanallarını yeni kanallara yönlendir
  const guildChannelPatch = {};
  if (source.rulesChannelId && channelMap[source.rulesChannelId]) {
    guildChannelPatch.rulesChannel = channelMap[source.rulesChannelId];
  }
  if (source.publicUpdatesChannelId && channelMap[source.publicUpdatesChannelId]) {
    guildChannelPatch.publicUpdatesChannel = channelMap[source.publicUpdatesChannelId];
  }
  if (source.systemChannelId && channelMap[source.systemChannelId]) {
    guildChannelPatch.systemChannel = channelMap[source.systemChannelId];
  }
  if (source.afkChannelId && channelMap[source.afkChannelId]) {
    guildChannelPatch.afkChannel = channelMap[source.afkChannelId];
  }

  if (Object.keys(guildChannelPatch).length > 0) {
    await target.edit(guildChannelPatch, 'TMT → TFD sistem/kurallar kanal bağlantıları').catch((err) => {
      console.warn('[TMT→TFD] Sistem/kurallar kanal bağlantıları güncellenemedi:', err.message);
    });
  }

  // 5) Artık korumasız kalan eski TFD sistem/kurallar kanallarını da sil
  for (const oldProtectedId of protectedIds) {
    if (Object.values(channelMap).includes(oldProtectedId)) continue;
    const oldCh = target.channels.cache.get(oldProtectedId);
    if (!oldCh) continue;
    try {
      await oldCh.delete('TMT → TFD eski sistem/kurallar kanalı temizliği');
      stats.deleted++;
    } catch (err) {
      console.warn(`[TMT→TFD] Eski korumalı kanal silinemedi (${oldCh.name}):`, err.message);
    }
  }

  // 6) Kategori ve kanal sıralamasını TMT ile birebir eşitle
  try {
    const posUpdates = [];
    for (const cat of sourceCategories) {
      if (channelMap[cat.id]) {
        posUpdates.push({ channel: channelMap[cat.id], position: cat.rawPosition ?? cat.position ?? 0 });
      }
    }
    for (const ch of sourceNonCategories) {
      if (channelMap[ch.id]) {
        posUpdates.push({
          channel: channelMap[ch.id],
          position: ch.rawPosition ?? ch.position ?? 0,
          parent: ch.parentId ? channelMap[ch.parentId] || null : null,
        });
      }
    }
    if (posUpdates.length > 0) {
      await target.channels.setPositions(posUpdates).catch((err) => {
        console.warn('[TMT→TFD] Kanal pozisyonları kısmen ayarlandı:', err.message);
      });
    }
  } catch (err) {
    console.warn('[TMT→TFD] Kanal sıralaması uygulanırken hata:', err.message);
  }

  console.log(
    `[TMT→TFD] ✅ Kanallar klonlandı: ${stats.categories} kategori, ${stats.channels} kanal, -${stats.deleted} eski silindi`
  );

  return { channelMap, stats };
}

async function postOneTimeTmtPanels(client) {
  const results = {};

  // 1) Kurallar + Otomod Kuralları + Discord AutoMod kuralları
  try {
    const { postTMTRules } = require('./tmtRulesService');
    results.rules = await postTMTRules(client, { clear: true });
  } catch (err) {
    results.rules = `Hata: ${err.message}`;
    console.error('[TMT→TFD] Kurallar gönderilirken hata:', err.message);
  }

  // 2) Honeypot paneli (eski TMT messageId'sini sıfırla ki yeni TFD kanalına atsın)
  try {
    const { appMeta, saveStoreNow } = require('../../models/Store');
    if (appMeta) {
      const hpMeta = appMeta.findOne({ key: 'tmtHoneypot' });
      if (hpMeta) {
        hpMeta.messageId = null;
        if (typeof hpMeta.save === 'function') hpMeta.save();
        if (typeof saveStoreNow === 'function') saveStoreNow();
      }
    }
    const { ensureHoneypotPanel } = require('./tmtHoneypotService');
    await ensureHoneypotPanel(client);
    results.honeypot = true;
  } catch (err) {
    results.honeypot = `Hata: ${err.message}`;
    console.error('[TMT→TFD] Honeypot paneli gönderilirken hata:', err.message);
  }

  // 3) Doğrulama yardım paneli
  try {
    const { ensureTMTVerifyHelpMessage } = require('./tmtVerifyHelpMessage');
    await ensureTMTVerifyHelpMessage(client);
    results.verifyHelp = true;
  } catch (err) {
    results.verifyHelp = `Hata: ${err.message}`;
    console.error('[TMT→TFD] Doğrulama yardım paneli hatası:', err.message);
  }

  // 4) Destek sistemi paneli
  try {
    const { ensureTMTSupportMessage } = require('./tmtSupportMessage');
    await ensureTMTSupportMessage(client);
    results.support = true;
  } catch (err) {
    results.support = `Hata: ${err.message}`;
    console.error('[TMT→TFD] Destek paneli hatası:', err.message);
  }

  // 5) Ordu transfer başvuru paneli (eski TMT messageId'sini sıfırla)
  try {
    const { appMeta, saveStoreNow } = require('../../models/Store');
    if (appMeta) {
      const trMeta = appMeta.findOne({ key: 'tmtTransferPanel' });
      if (trMeta) {
        trMeta.messageId = null;
        if (typeof trMeta.save === 'function') trMeta.save();
        if (typeof saveStoreNow === 'function') saveStoreNow();
      }
    }
    const { ensureTransferPanel } = require('./tmtTransferService');
    await ensureTransferPanel(client);
    results.transfer = true;
  } catch (err) {
    results.transfer = `Hata: ${err.message}`;
    console.error('[TMT→TFD] Transfer paneli hatası:', err.message);
  }

  // 6) Ses paneli (TMT ses paneli kanalı için)
  try {
    const config = require('../../config');
    const { ensureVoicePanelForGuild } = require('./voicePanelMessage');
    if (typeof ensureVoicePanelForGuild === 'function') {
      if (config.TMT_VOICE_PANEL_CHANNEL_ID) {
        await ensureVoicePanelForGuild(client, config.TMT_GUILD_ID, config.TMT_VOICE_PANEL_CHANNEL_ID);
      }
      if (
        config.TMT_VOICE_JOIN_CHANNEL_ID &&
        config.TMT_VOICE_JOIN_CHANNEL_ID !== config.TMT_VOICE_PANEL_CHANNEL_ID
      ) {
        await ensureVoicePanelForGuild(client, config.TMT_GUILD_ID, config.TMT_VOICE_JOIN_CHANNEL_ID);
      }
    }
    results.voicePanel = true;
  } catch (err) {
    results.voicePanel = `Hata: ${err.message}`;
    console.error('[TMT→TFD] Ses paneli hatası:', err.message);
  }

  // 7) TMT Gelişmiş Log Yönetim Sistemi embed'i
  try {
    const { ensureTMTLogEmbed } = require('./tmtLogger');
    await ensureTMTLogEmbed(client);
    results.logEmbed = true;
  } catch (err) {
    results.logEmbed = `Hata: ${err.message}`;
    console.error('[TMT→TFD] Log embed hatası:', err.message);
  }

  // 8) Roblox Grup Yönetimi menüsü (eğer kanal TMT içindeydiyse yeni klonlanmış kanala atılır)
  try {
    const { ensureRobloxManagementMenu } = require('./robloxGroupManager');
    await ensureRobloxManagementMenu(client);
    results.robloxMenu = true;
  } catch (err) {
    results.robloxMenu = `Hata: ${err.message}`;
    console.error('[TMT→TFD] Roblox grup yönetim menüsü hatası:', err.message);
  }

  console.log('[TMT→TFD] ✅ Tek seferlik panel/kural/honeypot gönderimi tamamlandı:', results);
  return results;
}

async function cloneEmojisAndStickers(source, target) {
  const stats = { emojisCreated: 0, emojisSkipped: 0, stickersCreated: 0, stickersSkipped: 0 };

  // 1) Özel Emojiler
  try {
    await source.emojis.fetch();
    await target.emojis.fetch();
    const existingNames = new Set(target.emojis.cache.map((e) => (e.name || '').toLowerCase()));

    for (const emoji of source.emojis.cache.values()) {
      if (!emoji.name || existingNames.has(emoji.name.toLowerCase())) {
        stats.emojisSkipped++;
        continue;
      }
      try {
        const url = emoji.imageURL({ extension: emoji.animated ? 'gif' : 'png', size: 256 });
        const buf = await fetchImageBuffer(url);
        if (!buf) continue;
        await target.emojis.create({
          attachment: buf,
          name: emoji.name,
          reason: 'TMT → TFD emoji klonlama',
        });
        existingNames.add(emoji.name.toLowerCase());
        stats.emojisCreated++;
        setProgress('Emojiler kopyalanıyor', stats.emojisCreated, source.emojis.cache.size);
      } catch (err) {
        stats.emojisSkipped++;
        // Slot doluysa (30008 / 30018) döngüyü uzatma
        if (err.code === 30008 || err.code === 30018) {
          console.warn('[TMT→TFD] Hedef sunucu emoji slot limiti doldu, kalan emojiler atlandı.');
          break;
        }
      }
    }
  } catch (err) {
    console.warn('[TMT→TFD] Emoji klonlama hatası:', err.message);
  }

  // 2) Özel Çıkartmalar (Stickers)
  try {
    await source.stickers.fetch();
    await target.stickers.fetch();
    const existingStickers = new Set(target.stickers.cache.map((s) => (s.name || '').toLowerCase()));

    for (const sticker of source.stickers.cache.values()) {
      if (!sticker.name || existingStickers.has(sticker.name.toLowerCase())) {
        stats.stickersSkipped++;
        continue;
      }
      try {
        const buf = await fetchImageBuffer(sticker.url);
        if (!buf) continue;
        await target.stickers.create({
          file: buf,
          name: sticker.name,
          tags: sticker.tags || 'tmt',
          description: sticker.description || '',
          reason: 'TMT → TFD çıkartma klonlama',
        });
        existingStickers.add(sticker.name.toLowerCase());
        stats.stickersCreated++;
        setProgress('Çıkartmalar kopyalanıyor', stats.stickersCreated, source.stickers.cache.size);
      } catch (err) {
        stats.stickersSkipped++;
        if (err.code === 30039) {
          console.warn('[TMT→TFD] Hedef sunucu çıkartma slot limiti doldu, kalan çıkartmalar atlandı.');
          break;
        }
      }
    }
  } catch (err) {
    console.warn('[TMT→TFD] Çıkartma klonlama hatası:', err.message);
  }

  console.log(
    `[TMT→TFD] ✅ Emojiler & Çıkartmalar: +${stats.emojisCreated} emoji, +${stats.stickersCreated} çıkartma`
  );
  return stats;
}

async function ensurePermanentInvite(target) {
  try {
    const config = require('../../config');
    const preferredIds = [
      config.TMT_RULES_CHANNEL_ID,
      config.TMT_VERIFY_HELP_CHANNEL_ID,
      target.rulesChannelId,
      target.systemChannelId,
    ].filter(Boolean);

    let inviteChannel = null;
    for (const cid of preferredIds) {
      const ch = target.channels.cache.get(cid) || await target.channels.fetch(cid).catch(() => null);
      if (ch && ch.type === ChannelType.GuildText) {
        inviteChannel = ch;
        break;
      }
    }
    if (!inviteChannel) {
      inviteChannel = target.channels.cache.find((c) => c.type === ChannelType.GuildText) || null;
    }
    if (!inviteChannel) return null;

    const invite = await inviteChannel.createInvite({
      maxAge: 0,
      maxUses: 0,
      unique: false,
      reason: 'TMT → TFD kalıcı davet bağlantısı',
    });
    console.log(`[TMT→TFD] ✅ Kalıcı davet linki oluşturuldu: ${invite.url}`);
    return invite.url;
  } catch (err) {
    console.warn('[TMT→TFD] Kalıcı davet linki oluşturulamadı:', err.message);
    return null;
  }
}

/**
 * Ana giriş noktası: Bot açılışında (veya !tmttfdgecir komutuyla) çalışır.
 * Tek seferliktir: tamamlandıktan sonra sonraki açılışlarda yalnızca kaydedilmiş ID eşlemelerini yükler.
 */
const FULL_RESYNC_VERSION = 2; // (eski) durum raporu uyumluluğu için

/**
 * Sunucu artık ELLE kopyalanıyor. Bot kanal/rol SİLMEZ ve OLUŞTURMAZ.
 * Eski TMT sunucusundaki her kanal/rolü yeni sunucuda İSMİNDEN bulup ID eşlemesi yapar.
 * Kanal: önce "kategori adı + kanal adı + tür grubu", bulunamazsa benzersiz kanal adı.
 * Rol: aynı isimli rol (aynı isim birden çoksa sırayla eşleşir).
 */
function channelGroup(type) {
  if (type === ChannelType.GuildCategory) return 'cat';
  if (type === ChannelType.GuildVoice || type === ChannelType.GuildStageVoice) return 'voice';
  return 'text';
}

async function mapByName(source, target) {
  const [sCh, tCh] = await Promise.all([source.channels.fetch(), target.channels.fetch()]);
  const [sRoles, tRoles] = await Promise.all([source.roles.fetch(), target.roles.fetch()]);

  const norm = (x) => String(x || '').trim().toLowerCase();
  const key = (c) => `${channelGroup(c.type)}|${norm(c.parent?.name)}|${norm(c.name)}`;
  const tList = [...tCh.values()].filter(Boolean);
  const byKey = new Map();
  const byName = new Map();
  for (const c of tList) {
    if (!byKey.has(key(c))) byKey.set(key(c), []);
    byKey.get(key(c)).push(c);
    const nk = `${channelGroup(c.type)}|${norm(c.name)}`;
    if (!byName.has(nk)) byName.set(nk, []);
    byName.get(nk).push(c);
  }

  const used = new Set();
  const channelMap = {};
  const missingChannels = [];
  for (const c of [...sCh.values()].filter(Boolean)) {
    const take = (arr) => arr && arr.find((x) => !used.has(x.id));
    let hit = take(byKey.get(key(c)));
    if (!hit) {
      const cands = (byName.get(`${channelGroup(c.type)}|${norm(c.name)}`) || []).filter((x) => !used.has(x.id));
      if (cands.length === 1) hit = cands[0];
    }
    if (hit) { used.add(hit.id); channelMap[c.id] = hit.id; } else missingChannels.push(c.name);
  }

  const roleMap = { [source.id]: target.id };
  const usedRoles = new Set();
  const missingRoles = [];
  for (const r of [...sRoles.values()].filter((r) => r.id !== source.id && !r.managed)) {
    const hit = [...tRoles.values()].find((t) => !usedRoles.has(t.id) && t.id !== target.id && norm(t.name) === norm(r.name));
    if (hit) { usedRoles.add(hit.id); roleMap[r.id] = hit.id; } else missingRoles.push(r.name);
  }

  return { channelMap, roleMap, missingChannels, missingRoles };
}

/**
 * KALDIĞI YERDEN DEVAM EDEN, SİLMEYEN KLON.
 * 1) Yeni sunucuda zaten olan kanal/rolleri isimden eşler.
 * 2) Yalnızca eksik rolleri oluşturur (Discord kilitliyse atlar, kanallara geçer).
 * 3) Eksik kategori ve kanalları açıklama/izin/ayarlarıyla oluşturur, sırayı eşitler.
 * 4) Hiçbir kanal/rol SİLİNMEZ. Eksik kalmadıysa paneller bir kez kurulur.
 */
async function resumeClone(source, target) {
  const stats = { rolesCreated: 0, rolesFailed: 0, rolesRateLimited: false, categories: 0, channels: 0, failed: 0 };
  setProgress('Mevcut kanal/rol isimden eşleniyor', 0, 0, true);
  const mapped = await mapByName(source, target);
  const roleMap = mapped.roleMap;
  const channelMap = mapped.channelMap;
  saveState({ roleMap, channelMap, mappedAt: new Date().toISOString() });

  await withTimeout(target.members.fetch(), 30000, 'üye listesi').catch(() => {});

  // ── @everyone izinleri (Discord rol kilidi varsa sonraki denemede yapılır) ──
  if (!getState().everyoneSynced) {
    try {
      await withTimeout(target.roles.everyone.setPermissions(source.roles.everyone.permissions, 'TMT → TFD @everyone'), 15000, '@everyone');
      saveState({ everyoneSynced: true });
    } catch (err) {
      console.warn('[TMT→TFD] @everyone izinleri şimdilik ayarlanamadı:', err.message);
    }
  }

  // ── Eksik roller ──
  const sRoles = [...source.roles.cache.values()]
    .filter((r) => r.id !== source.id && !r.managed && !roleMap[r.id])
    .sort((a, b) => a.position - b.position);
  let fails = 0;
  for (const r of sRoles) {
    if (stats.rolesRateLimited) break;
    try {
      const nr = await withTimeout(target.roles.create({
        name: r.name, color: r.color, hoist: r.hoist, mentionable: r.mentionable,
        permissions: r.permissions, reason: 'TMT → TFD rol (devam)',
      }), 15000, `rol oluştur (${r.name})`);
      roleMap[r.id] = nr.id;
      stats.rolesCreated++;
      fails = 0;
    } catch (err) {
      stats.rolesFailed++;
      if (++fails >= 3) {
        stats.rolesRateLimited = true;
        saveState({ lastError: `${new Date().toISOString()} Discord rol oluşturmayı kilitledi; ${sRoles.length - stats.rolesCreated} rol kaldı, kanallara geçildi. Kilit kalkınca !tmttfdgecir ile devam.` });
      }
    }
    setProgress('Eksik roller oluşturuluyor', stats.rolesCreated + stats.rolesFailed, sRoles.length);
  }
  saveState({ roleMap });

  // ── Eksik kategoriler ve kanallar ──
  const targetFeatures = new Set(target.features || []);
  const sanitize = (ows) => ows.filter((ow) => ow.type !== OverwriteType.Member || target.members.cache.has(ow.id));
  const pos = (c) => c.rawPosition ?? c.position ?? 0;
  const sAll = [...source.channels.cache.values()].filter((c) => c && !c.isThread?.());
  const missingCats = sAll.filter((c) => c.type === ChannelType.GuildCategory && !channelMap[c.id]).sort((a, b) => pos(a) - pos(b));
  const missingChs = sAll.filter((c) => c.type !== ChannelType.GuildCategory && !channelMap[c.id])
    .sort((a, b) => (a.parent ? pos(a.parent) : -1) - (b.parent ? pos(b.parent) : -1) || pos(a) - pos(b));
  const total = missingCats.length + missingChs.length;
  let done = 0;
  const maxBitrate = target.maximumBitrate || 96000;

  for (const cat of missingCats) {
    try {
      const created = await target.channels.create({
        name: cat.name, type: ChannelType.GuildCategory,
        permissionOverwrites: sanitize(buildMappedOverwrites(cat, source.id, target.id, roleMap)),
        reason: 'TMT → TFD kategori (devam)',
      });
      channelMap[cat.id] = created.id;
      stats.categories++;
    } catch (err) {
      stats.failed++;
      console.error(`[TMT→TFD] Kategori oluşturulamadı (${cat.name}):`, err.message);
    }
    setProgress('Eksik kategori/kanallar oluşturuluyor', ++done, total);
  }
  saveState({ channelMap });

  for (const ch of missingChs) {
    try {
      const type = resolveTargetChannelType(ch.type, targetFeatures);
      const opts = {
        name: ch.name, type,
        parent: ch.parentId ? channelMap[ch.parentId] || null : null,
        permissionOverwrites: sanitize(buildMappedOverwrites(ch, source.id, target.id, roleMap)),
        reason: 'TMT → TFD kanal (devam)',
      };
      if ([ChannelType.GuildText, ChannelType.GuildAnnouncement, ChannelType.GuildForum, ChannelType.GuildMedia].includes(type)) {
        if (ch.topic) opts.topic = ch.topic;
        if (typeof ch.nsfw === 'boolean') opts.nsfw = ch.nsfw;
        if (ch.rateLimitPerUser > 0) opts.rateLimitPerUser = ch.rateLimitPerUser;
        if (ch.defaultAutoArchiveDuration) opts.defaultAutoArchiveDuration = ch.defaultAutoArchiveDuration;
      }
      if (type === ChannelType.GuildVoice || type === ChannelType.GuildStageVoice) {
        if (typeof ch.bitrate === 'number') opts.bitrate = Math.min(Math.max(ch.bitrate, 8000), maxBitrate);
        if (typeof ch.userLimit === 'number') opts.userLimit = ch.userLimit;
        if (ch.rtcRegion) opts.rtcRegion = ch.rtcRegion;
      }
      const created = await target.channels.create(opts);
      channelMap[ch.id] = created.id;
      stats.channels++;
    } catch (err) {
      stats.failed++;
      console.error(`[TMT→TFD] Kanal oluşturulamadı (${ch.name}):`, err.message);
    }
    setProgress('Eksik kategori/kanallar oluşturuluyor', ++done, total);
    if (done % 10 === 0) saveState({ channelMap });
  }
  saveState({ channelMap });

  // ── Rol sırası (tüm roller varsa) ──
  if (!stats.rolesRateLimited && stats.rolesCreated > 0) {
    try {
      const me = await target.members.fetchMe();
      const maxPos = Math.max(1, (me.roles.highest?.position || 1) - 1);
      const ordered = [...source.roles.cache.values()]
        .filter((r) => r.id !== source.id && !r.managed && roleMap[r.id])
        .sort((a, b) => a.position - b.position);
      const updates = ordered.map((r, i) => ({ role: roleMap[r.id], position: Math.min(i + 1, maxPos) }));
      if (updates.length && maxPos >= 2) await withTimeout(target.roles.setPositions(updates), 20000, 'rol sırası');
    } catch (err) {
      console.warn('[TMT→TFD] Rol sırası şimdilik ayarlanamadı:', err.message);
    }
  }

  // ── TÜM eşlenmiş kanalların izin ve ayarlarını eski TMT ile eşitle (önceden açılmışlar dahil) ──
  const toSync = sAll.filter((c) => channelMap[c.id]);
  let synced = 0;
  stats.permSynced = 0;
  stats.permFailed = 0;
  await runPool(toSync, 4, async (c) => {
    const tc = target.channels.cache.get(channelMap[c.id]) || await target.channels.fetch(channelMap[c.id]).catch(() => null);
    if (tc) {
      const edit = { permissionOverwrites: sanitize(buildMappedOverwrites(c, source.id, target.id, roleMap)), reason: 'TMT → TFD izin/ayar eşitleme' };
      if (c.type !== ChannelType.GuildCategory) {
        edit.parent = c.parentId ? channelMap[c.parentId] || null : null;
        edit.lockPermissions = false;
      }
      if ('topic' in c && 'topic' in tc && c.topic !== tc.topic) edit.topic = c.topic || null;
      if ('nsfw' in c && 'nsfw' in tc && typeof c.nsfw === 'boolean') edit.nsfw = c.nsfw;
      if ('rateLimitPerUser' in c && 'rateLimitPerUser' in tc && typeof c.rateLimitPerUser === 'number') edit.rateLimitPerUser = c.rateLimitPerUser;
      if ('userLimit' in c && 'userLimit' in tc && typeof c.userLimit === 'number') edit.userLimit = c.userLimit;
      if ('bitrate' in c && 'bitrate' in tc && typeof c.bitrate === 'number') edit.bitrate = Math.min(Math.max(c.bitrate, 8000), maxBitrate);
      try {
        await withTimeout(tc.edit(edit), 30000, `kanal izinleri (${c.name})`);
        stats.permSynced++;
      } catch (err) {
        stats.permFailed++;
        console.warn(`[TMT→TFD] Kanal izinleri eşitlenemedi (${c.name}):`, err.message);
      }
    }
    setProgress('Kanal izinleri/ayarları eşitleniyor', ++synced, toSync.length);
  });

  // ── Sıralamayı eski TMT ile eşitle ──
  try {
    setProgress('Kanal sırası eşitleniyor', 0, 0, true);
    const updates = sAll.filter((c) => channelMap[c.id]).map((c) => ({
      channel: channelMap[c.id],
      position: pos(c),
      ...(c.type !== ChannelType.GuildCategory ? { parent: c.parentId ? channelMap[c.parentId] || null : null } : {}),
    }));
    if (updates.length) await withTimeout(target.channels.setPositions(updates), 30000, 'kanal sırası');
  } catch (err) {
    console.warn('[TMT→TFD] Kanal sırası tam ayarlanamadı:', err.message);
  }

  const missingChannelsLeft = sAll.filter((c) => !channelMap[c.id]).length;
  const missingRolesLeft = [...source.roles.cache.values()].filter((r) => r.id !== source.id && !r.managed && !roleMap[r.id]).length;
  return { stats, roleMap, channelMap, missingChannelsLeft, missingRolesLeft };
}

let retryTimer = null;
function scheduleRetry(client) {
  if (retryTimer) return;
  retryTimer = setTimeout(() => {
    retryTimer = null;
    runTmtToTfdMigration(client).catch((err) => console.error('[TMT→TFD] Otomatik tekrar hatası:', err.message));
  }, 30 * 60 * 1000);
  if (retryTimer.unref) retryTimer.unref();
}

/**
 * Açılışta ve !tmttfdgecir ile çalışır. Silmez; kaldığı yerden devam eder.
 * postPanels: kurallar/paneller/honeypot/loglar kurulsun (kanallar tamamsa açılışta bir kez otomatik).
 */
async function runTmtToTfdMigration(client, { force = false, panelsOnly = false, postPanels = false, mapOnly = false } = {}) {
  loadFromStore();
  await loadFromMongo();
  if (force || panelsOnly) postPanels = true;
  if (migrationInProgress) return { busy: true };

  const distLock = await claimDistributedLock('tmt_to_tfd_migration_run', 90 * 1000);
  if (!distLock.acquired) return { busy: true };

  migrationInProgress = true;
  try {
    await loadFromMongo();
    const source = await client.guilds.fetch(TMT_SOURCE_GUILD_ID).catch(() => null);
    const target = await client.guilds.fetch(TMT_TARGET_GUILD_ID).catch(() => null);
    if (!target) {
      saveState({ lastError: `${new Date().toISOString()} Yeni sunucu bulunamadı (bot sunucuda değil)` });
      return { ok: false, error: 'TARGET_GUILD_NOT_FOUND' };
    }
    if (!source) {
      saveState({ lastError: `${new Date().toISOString()} Eski TMT sunucusu bulunamadı (bot sunucuda değil)` });
      return { ok: false, error: 'SOURCE_GUILD_NOT_FOUND' };
    }
    await Promise.all([source.roles.fetch(), target.roles.fetch(), source.channels.fetch(), target.channels.fetch()]);

    let mapStats = null;
    let cloneStats = null;
    if (mapOnly || panelsOnly) {
      const res = await mapByName(source, target);
      saveState({ channelMap: res.channelMap, roleMap: res.roleMap, mappedAt: new Date().toISOString() });
      mapStats = { channels: Object.keys(res.channelMap).length, roles: Object.keys(res.roleMap).length - 1, missingChannels: res.missingChannels, missingRoles: res.missingRoles };
    } else {
      const res = await resumeClone(source, target);
      cloneStats = res.stats;
      const fresh = await mapByName(source, target);
      mapStats = { channels: Object.keys(res.channelMap).length, roles: Object.keys(res.roleMap).length - 1, missingChannels: fresh.missingChannels, missingRoles: fresh.missingRoles };
      saveState({
        serverCloned: res.missingChannelsLeft === 0,
        ...(res.missingChannelsLeft === 0 ? { clonedAt: new Date().toISOString() } : {}),
        lastSummary: { cloneStats, missingChannelsLeft: res.missingChannelsLeft, missingRolesLeft: res.missingRolesLeft },
      });
      // Kanallar tamamlandıysa sistemler bir kez otomatik kurulsun
      if (res.missingChannelsLeft === 0 && !getState().panelsPosted) postPanels = true;
    }

    let panelResults = null;
    if (postPanels && !mapOnly) {
      setProgress('Sistemler/paneller kuruluyor', 0, 0, true);
      panelResults = await postOneTimeTmtPanels(client);
      saveState({ panelsPosted: true, panelsPostedAt: new Date().toISOString() });
    }
    const rolesLeft = getState().lastSummary?.missingRolesLeft || 0;
    const everyoneOk = Boolean(getState().everyoneSynced);
    if (!mapOnly && !panelsOnly && (rolesLeft > 0 || !everyoneOk)) {
      setProgress(`Kanallar tamam; ${rolesLeft} rol Discord kilidi yüzünden bekliyor, 30 dk'da bir otomatik tekrar denenecek`, 0, 0, true);
      scheduleRetry(client);
    } else {
      setProgress('Tamamlandı', 1, 1, true);
    }
    return { ok: true, mapStats, cloneStats, panelResults, state: getState() };
  } catch (err) {
    console.error('[TMT→TFD] ❌ Hata:', err);
    saveState({ lastError: `${new Date().toISOString()} ${err.message}` });
    return { ok: false, error: err.message };
  } finally {
    migrationInProgress = false;
    await distLock.release().catch(() => {});
  }
}

/**
 * Durum raporu: kayıtlı geçiş adımları + kaynak/hedef sunucuların canlı karşılaştırması.
 */
async function getMigrationReport(client) {
  loadFromStore();
  await loadFromMongo().catch(() => {});
  const st = getState();
  const yn = (v) => (v ? '✅' : '❌');
  const lines = [
    '📊 **TMT → TFD Geçiş Durumu**',
    `• Şu an çalışıyor mu (bu örnekte): **${migrationInProgress ? 'Evet ⏳' : 'Hayır'}** (cevap veren süreç: ${require('os').hostname()}/${process.pid})`,
    st.progress
      ? `• Son aşama: **${st.progress.phase}**${st.progress.total ? ` ${st.progress.done}/${st.progress.total}` : ''} (${st.progress.at}, süreç ${st.progress.pid})`
      : '• Son aşama: henüz başlamadı',
    ...(st.lastError ? [`• ⚠️ Son hata: ${st.lastError}`] : []),
    ...(st.rateLimitNote ? [`• ⏱️ ${st.rateLimitNote}`] : []),
    `• ${yn(st.serverCloned)} Sunucu/rol/kanal klonu (${st.clonedAt || '-'})`,
    `• ${yn(st.assetsCloned)} Emoji/sticker + davet linki (${st.assetsClonedAt || '-'})`,
    `• ${yn(st.panelsPosted)} Paneller/kurallar/honeypot (${st.panelsPostedAt || '-'})`,
    `• Klon kaldığı yerden devam eder, hiçbir şey silinmez. Son eşleme: ${st.mappedAt || '-'}`,
    `• Eşlenen rol: \`${Object.keys(st.roleMap || {}).length}\` | Eşlenen kanal: \`${Object.keys(st.channelMap || {}).length}\``,
  ];

  const fetchGuild = (id) => client.guilds.fetch(id).catch(() => null);
  const [source, target] = await Promise.all([fetchGuild(TMT_SOURCE_GUILD_ID), fetchGuild(TMT_TARGET_GUILD_ID)]);

  const count = async (g) => {
    if (!g) return null;
    const [channels, roles, emojis, stickers] = await Promise.all([
      g.channels.fetch().catch(() => g.channels.cache),
      g.roles.fetch().catch(() => g.roles.cache),
      g.emojis.fetch().catch(() => g.emojis.cache),
      g.stickers.fetch().catch(() => g.stickers.cache),
    ]);
    const list = [...channels.values()].filter(Boolean);
    return {
      name: g.name,
      categories: list.filter((c) => c.type === ChannelType.GuildCategory).length,
      channels: list.filter((c) => c.type !== ChannelType.GuildCategory).length,
      roles: roles.filter((r) => !r.managed).size,
      emojis: emojis.size,
      stickers: stickers.size,
      members: g.memberCount,
      channelNames: new Set(list.map((c) => c.name)),
    };
  };

  const [s, t] = await Promise.all([count(source), count(target)]);
  lines.push('');
  lines.push('**Canlı karşılaştırma** (eski TMT → yeni sunucu)');
  if (!s) lines.push(`• ⚠️ Eski sunucu (${TMT_SOURCE_GUILD_ID}) bulunamadı / bot içinde değil`);
  if (!t) lines.push(`• ❌ Yeni sunucu (${TMT_TARGET_GUILD_ID}) bulunamadı / bot içinde değil`);
  if (s && t) {
    const row = (label, a, b) => `• ${b >= a ? '✅' : '⚠️'} ${label}: ${a} → ${b}`;
    lines.push(`• "${s.name}" → "${t.name}"`);
    lines.push(row('Kategori', s.categories, t.categories));
    lines.push(row('Kanal', s.channels, t.channels));
    lines.push(row('Rol', s.roles, t.roles));
    lines.push(row('Emoji', s.emojis, t.emojis));
    lines.push(row('Sticker', s.stickers, t.stickers));
    lines.push(`• Üye: ${s.members} → ${t.members}`);
    const missing = [...s.channelNames].filter((k) => !t.channelNames.has(k));
    if (missing.length) {
      const names = missing.slice(0, 15).map((k) => `\`${k}\``).join(', ');
      lines.push(`• ⚠️ Yeni sunucuda olmayan ${missing.length} kanal/kategori: ${names}${missing.length > 15 ? ' …' : ''}`);
    } else {
      lines.push('• ✅ Eski sunucudaki tüm kanal/kategori isimleri yeni sunucuda var');
    }
  }
  if (st.inviteUrl) lines.push(`• Davet: ${st.inviteUrl}`);
  return lines.join('\n').slice(0, 1990);
}

module.exports = {
  getMigrationReport,
  runTmtToTfdMigration,
  postOneTimeTmtPanels,
};
