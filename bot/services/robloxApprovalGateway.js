'use strict';

const { EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, PermissionFlagsBits } = require('discord.js');
const { appMeta, saveStoreNow } = require('../../models/Store');
const config = require('../../config');

// ── Onaylayıcı Üst Yetkililer (DM istekleri ikisine birden gider) ────────────
const APPROVER_USER_IDS = ['1031620522406072350', '1488566917387129045'];
const APPROVER_USER_ID = APPROVER_USER_IDS[0]; // Geriye dönük uyumluluk

const pendingRequests = new Map();

// 1 saatlik zaman aşımı (ms)
const REQUEST_TIMEOUT_MS = 60 * 60 * 1000;

// ── Güvenilir Kişi & Anti-Abuse Eşikleri ─────────────────────────────────────
const TRUST_META_KEY = 'robloxTrustedOperators_v1';
const TRUST_MANUAL_THRESHOLD = 8;      // 8+ manuel onay -> otomatik Güvenilir Kişi
const TRUST_AUTOACCEPT_THRESHOLD = 5;  // 1 saat onay modunda 5+ sorunsuz işlem -> otomatik Güvenilir Kişi

// Abuse tespit pencereleri (güvenilir kişi / 1 saat modunda anında yetki alma)
const ABUSE_BURST_WINDOW_MS = 2 * 60 * 1000;   // 2 dk içinde >= 6 işlem
const ABUSE_BURST_LIMIT = 6;
const ABUSE_SUSTAIN_WINDOW_MS = 10 * 60 * 1000; // 10 dk içinde >= 12 işlem
const ABUSE_SUSTAIN_LIMIT = 12;
const ABUSE_DESTRUCTIVE_WINDOW_MS = 5 * 60 * 1000; // 5 dk içinde >= 3 atma/red/tenzil
const ABUSE_DESTRUCTIVE_LIMIT = 3;
const ABUSE_HIGHRANK_WINDOW_MS = 5 * 60 * 1000; // 5 dk içinde >= 2 üst rütbe (>=80) değişikliği
const ABUSE_HIGHRANK_LIMIT = 2;

// ── Kalıcı Güvenilir Kişi Deposu ─────────────────────────────────────────────
function getTrustStore() {
  if (!appMeta) return {};
  let doc = appMeta.findOne({ key: TRUST_META_KEY });
  if (!doc) {
    doc = appMeta.create({ key: TRUST_META_KEY, operators: {} });
    if (typeof saveStoreNow === 'function') saveStoreNow();
  }
  if (!doc.operators || typeof doc.operators !== 'object') doc.operators = {};
  return doc;
}

function getOperatorProfile(userId) {
  const uid = String(userId || '').trim();
  const doc = getTrustStore();
  const ops = doc.operators || {};
  if (!ops[uid]) {
    ops[uid] = {
      approvalsCount: 0,
      autoAcceptCount: 0,
      rejectionsCount: 0,
      trusted: false,
      trustedSince: null,
      trustedReason: null,
      revokedForAbuse: false,
      revokedAt: null,
      revokedReason: null,
      recentActions: [],
    };
  }
  return { doc, profile: ops[uid] };
}

function saveTrustDoc(doc) {
  try {
    if (doc && typeof doc.save === 'function') doc.save();
    if (typeof saveStoreNow === 'function') saveStoreNow();
  } catch (err) {
    console.warn('[robloxApprovalGateway] Trust store kayıt hatası:', err.message);
  }
}

function isApprover(userId) {
  return APPROVER_USER_IDS.includes(String(userId || '').trim());
}

// ── Otomatik Mod (Auto-Accept / Auto-Reject) ─────────────────────────────────
let autoMode = null;

function clearAutoMode() {
  if (autoMode?.timeoutHandle) clearTimeout(autoMode.timeoutHandle);
  autoMode = null;
}

function setAutoMode(mode, activatedBy = null) {
  clearAutoMode();
  const expiresAt = Date.now() + REQUEST_TIMEOUT_MS;
  const timeoutHandle = setTimeout(() => {
    autoMode = null;
    console.log(`[robloxApprovalGateway] Auto-${mode} mode expired.`);
  }, REQUEST_TIMEOUT_MS);
  autoMode = { mode, expiresAt, timeoutHandle, activatedBy };
  console.log(`[robloxApprovalGateway] Auto-${mode} mode activated for 1 hour.`);
}

function getAutoMode() {
  if (!autoMode) return null;
  if (Date.now() > autoMode.expiresAt) {
    clearAutoMode();
    return null;
  }
  return autoMode;
}

// ── Log & Üst Yetkili Bildirim Yardımcıları ──────────────────────────────────
async function sendAlertToApproversAndLog(client, embed, components = []) {
  for (const uid of APPROVER_USER_IDS) {
    try {
      const u = await client.users.fetch(uid).catch(() => null);
      if (u) await u.send({ embeds: [embed], components }).catch(() => {});
    } catch (_) {}
  }
  try {
    const guild = client.guilds.cache.get(config.TMT_GUILD_ID) || await client.guilds.fetch(config.TMT_GUILD_ID).catch(() => null);
    const logCh = guild && (guild.channels.cache.get(config.TMT_ROBLOX_RANK_LOG_CHANNEL_ID) || await guild.channels.fetch(config.TMT_ROBLOX_RANK_LOG_CHANNEL_ID).catch(() => null));
    if (logCh && logCh.isTextBased()) {
      await logCh.send({ embeds: [embed] }).catch(() => {});
    }
  } catch (_) {}
}

// ── Abuse Tespiti & Direkt Yetki Alma ────────────────────────────────────────
function isDestructiveAction(action, reason) {
  const s = `${action || ''} ${reason || ''}`.toLocaleLowerCase('tr-TR');
  return /red|exile|kick|atıl|tenzil|düşür|toplu red|deny/i.test(s);
}

function isHighRankAction(action, reason) {
  const s = `${action || ''} ${reason || ''}`;
  const m = s.match(/Rank ID:\s*(\d+)/i);
  if (m && parseInt(m[1], 10) >= 80) return true;
  return /mareşal|yönetim kurulu|ordu yönetimi|genelkurmay|paşa/i.test(s);
}

async function revokeAbuserAuthority(client, userId, abuseReason, action, targetUser) {
  const uid = String(userId);
  const { doc, profile } = getOperatorProfile(uid);
  profile.trusted = false;
  profile.revokedForAbuse = true;
  profile.revokedAt = new Date().toISOString();
  profile.revokedReason = abuseReason;
  saveTrustDoc(doc);

  // Eğer 1 saat otomatik kabul modu açıksa hemen kapat
  if (getAutoMode()?.mode === 'accept') {
    clearAutoMode();
  }

  // TMT sunucusundaki yetkili / yönetici rollerini direkt al
  const strippedRoleNames = [];
  try {
    const guild = client.guilds.cache.get(config.TMT_GUILD_ID) || await client.guilds.fetch(config.TMT_GUILD_ID).catch(() => null);
    if (guild) {
      const member = await guild.members.fetch(uid).catch(() => null);
      const me = guild.members.me || await guild.members.fetchMe().catch(() => null);
      const botMaxPos = me?.roles?.highest?.position || 1;
      if (member && botMaxPos > 1) {
        const DANGEROUS_BITS =
          PermissionFlagsBits.Administrator |
          PermissionFlagsBits.ManageGuild |
          PermissionFlagsBits.ManageRoles |
          PermissionFlagsBits.BanMembers |
          PermissionFlagsBits.KickMembers |
          PermissionFlagsBits.ModerateMembers;

        const rolesToStrip = [...member.roles.cache.values()].filter((r) => {
          if (r.id === guild.id || r.managed || r.position >= botMaxPos) return false;
          if ((r.permissions.bitfield & DANGEROUS_BITS) !== 0n) return true;
          return /yönetim|moderatör|yetkili|lider|direktör|kurul|admin|geliştirici/i.test(r.name || '');
        });

        if (rolesToStrip.length > 0) {
          await member.roles.remove(rolesToStrip.map((r) => r.id), `TMT Roblox Anti-Abuse: ${abuseReason}`).catch((err) => {
            console.warn(`[robloxApprovalGateway] Abuse rol alma hatası (${uid}):`, err.message);
          });
          for (const r of rolesToStrip) strippedRoleNames.push(r.name);
        }
      }
    }
  } catch (err) {
    console.error('[robloxApprovalGateway] Abuse yetki alma hatası:', err.message);
  }

  const alertEmbed = new EmbedBuilder()
    .setColor(0xe74c3c)
    .setTitle('🚨 ROBLOX GRUP YÖNETİMİ ABUSE ALGILANDI — YETKİ DİREKT ALINDI')
    .setDescription(
      `<@${uid}> (\`${uid}\`) kullanıcısında **abuse (kötüye kullanım)** tespit edildi!\n` +
      `• **Güvenilir Kişi** statüsü ve Roblox yönetim erişimi **anında iptal edildi**.\n` +
      `• İşlem engellendi ve 1 saatlik otomatik kabul modu kapatıldı.`
    )
    .addFields(
      { name: '⚠️ Tespit Sebebi', value: abuseReason, inline: false },
      { name: '🔧 Engellenen Son İşlem', value: `${action || '—'}\nHedef: ${targetUser || '—'}`, inline: false },
      {
        name: '🛡️ Alınan Sunucu Rolleri',
        value: strippedRoleNames.length ? strippedRoleNames.map((n) => `\`${n}\``).join(', ').slice(0, 1000) : 'Alınabilecek yetkili rol bulunamadı (veya bot rolünün üstünde)',
        inline: false,
      }
    )
    .setFooter({ text: 'TMT Anti-Abuse & Güvenilir Kişi Koruma Sistemi' })
    .setTimestamp();

  const restoreRow = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(`rbx_appr_trustrestore_${uid}`)
      .setLabel('🔓 Engeli Kaldır (Güveni Sıfırla)')
      .setStyle(ButtonStyle.Secondary)
  );

  await sendAlertToApproversAndLog(client, alertEmbed, [restoreRow]);
  console.warn(`🚨 [robloxApprovalGateway] ABUSE engellendi & yetki alındı: ${uid} — ${abuseReason}`);
}

async function checkAndRecordOperatorAction(client, userId, action, targetUser, reason) {
  if (!userId || isApprover(userId)) return { allowed: true };

  const { doc, profile } = getOperatorProfile(userId);
  if (profile.revokedForAbuse) {
    return {
      allowed: false,
      message: `🚫 **Erişim Engellendi (Anti-Abuse):** Önceki şüpheli/abuse işlemleriniz nedeniyle Roblox grup yönetimi yetkiniz iptal edilmiştir. Yalnızca üst yönetim (<@${APPROVER_USER_IDS[0]}> / <@${APPROVER_USER_IDS[1]}>) engeli kaldırabilir.`,
    };
  }

  const now = Date.now();
  const recent = (Array.isArray(profile.recentActions) ? profile.recentActions : [])
    .filter((a) => now - a.at <= ABUSE_SUSTAIN_WINDOW_MS);

  const entry = {
    at: now,
    action: String(action || ''),
    destructive: isDestructiveAction(action, reason),
    highRank: isHighRankAction(action, reason),
  };
  recent.push(entry);
  profile.recentActions = recent.slice(-30);
  saveTrustDoc(doc);

  const burstCount = recent.filter((a) => now - a.at <= ABUSE_BURST_WINDOW_MS).length;
  const sustainCount = recent.length;
  const destructiveCount = recent.filter((a) => a.destructive && now - a.at <= ABUSE_DESTRUCTIVE_WINDOW_MS).length;
  const highRankCount = recent.filter((a) => a.highRank && now - a.at <= ABUSE_HIGHRANK_WINDOW_MS).length;

  let abuseReason = null;
  if (burstCount >= ABUSE_BURST_LIMIT) {
    abuseReason = `2 dakika içinde ${burstCount} hızlı Roblox grup işlemi (seri spam/abuse)`;
  } else if (sustainCount >= ABUSE_SUSTAIN_LIMIT) {
    abuseReason = `10 dakika içinde ${sustainCount} aşırı Roblox grup işlemi`;
  } else if (destructiveCount >= ABUSE_DESTRUCTIVE_LIMIT) {
    abuseReason = `5 dakika içinde ${destructiveCount} toplu red/atma/tenzil işlemi`;
  } else if (highRankCount >= ABUSE_HIGHRANK_LIMIT) {
    abuseReason = `5 dakika içinde ${highRankCount} üst düzey rütbe (Rank >= 80) müdahalesi`;
  }

  if (abuseReason) {
    await revokeAbuserAuthority(client, userId, abuseReason, action, targetUser);
    return {
      allowed: false,
      message: `🚨 **ABUSE ALGILANDI — İŞLEM ENGELLENDİ!**\nSebep: \`${abuseReason}\`\nYetkileriniz ve güvenilir kişi statünüz otomatik olarak alındı, üst yönetime bildirildi.`,
    };
  }

  return { allowed: true };
}

async function recordApprovedAndCheckTrust(client, requesterId, { viaAutoAccept = false } = {}) {
  if (!requesterId || isApprover(requesterId)) return;
  const { doc, profile } = getOperatorProfile(requesterId);
  if (profile.revokedForAbuse) return;

  profile.approvalsCount = (profile.approvalsCount || 0) + 1;
  if (viaAutoAccept) profile.autoAcceptCount = (profile.autoAcceptCount || 0) + 1;

  let promoted = false;
  if (!profile.trusted) {
    if (profile.approvalsCount >= TRUST_MANUAL_THRESHOLD) {
      profile.trusted = true;
      profile.trustedSince = new Date().toISOString();
      profile.trustedReason = `${profile.approvalsCount} onaylı işlem`;
      promoted = true;
    } else if (profile.autoAcceptCount >= TRUST_AUTOACCEPT_THRESHOLD) {
      profile.trusted = true;
      profile.trustedSince = new Date().toISOString();
      profile.trustedReason = `1 saat onay modunda ${profile.autoAcceptCount} sorunsuz işlem`;
      promoted = true;
    }
  }
  saveTrustDoc(doc);

  if (promoted) {
    const embed = new EmbedBuilder()
      .setColor(0x2ecc71)
      .setTitle('🛡️ YENİ GÜVENİLİR KİŞİ OTOMATİK TANIMLANDI')
      .setDescription(
        `<@${requesterId}> (\`${requesterId}\`) çok sayıda onaylı işlem yaptığı için **Güvenilir Kişi** olarak algılandı.\n\n` +
        `• Bundan sonra normal işlemleri onay beklemeden çalışır.\n` +
        `• **Anti-Abuse koruması 7/24 aktiftir:** Şüpheli/seri işlem algılanırsa yetkisi anında alınır.`
      )
      .addFields(
        { name: '📊 Sebep', value: profile.trustedReason, inline: true },
        { name: '✅ Toplam Onay', value: `\`${profile.approvalsCount}\``, inline: true }
      )
      .setFooter({ text: 'TMT Güvenilir Kişi & Anti-Abuse Sistemi' })
      .setTimestamp();

    const row = new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId(`rbx_appr_trustrevoke_${requesterId}`)
        .setLabel('🚫 Güvenilir Statüsünü Kaldır')
        .setStyle(ButtonStyle.Danger)
    );
    await sendAlertToApproversAndLog(client, embed, [row]);
  }
}

// ── 4 Butonlu Row Builder ────────────────────────────────────────────────────
function buildApprovalRow(reqId) {
  const row1 = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(`rbx_appr_accept_${reqId}`)
      .setLabel('✅ Kabul Et')
      .setStyle(ButtonStyle.Success),
    new ButtonBuilder()
      .setCustomId(`rbx_appr_reject_${reqId}`)
      .setLabel('❌ Reddet')
      .setStyle(ButtonStyle.Danger)
  );
  const row2 = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(`rbx_appr_autoaccept_${reqId}`)
      .setLabel('🟢 1 Saat Boyunca Kabul Et')
      .setStyle(ButtonStyle.Primary),
    new ButtonBuilder()
      .setCustomId(`rbx_appr_autoreject_${reqId}`)
      .setLabel('🔴 1 Saat Boyunca Reddet')
      .setStyle(ButtonStyle.Secondary)
  );
  return [row1, row2];
}

function buildDisabledRow(reqId) {
  const row1 = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(`rbx_appr_accept_${reqId}`).setLabel('✅ Kabul Et').setStyle(ButtonStyle.Success).setDisabled(true),
    new ButtonBuilder().setCustomId(`rbx_appr_reject_${reqId}`).setLabel('❌ Reddet').setStyle(ButtonStyle.Danger).setDisabled(true)
  );
  const row2 = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(`rbx_appr_autoaccept_${reqId}`).setLabel('🟢 1 Saat Boyunca Kabul Et').setStyle(ButtonStyle.Primary).setDisabled(true),
    new ButtonBuilder().setCustomId(`rbx_appr_autoreject_${reqId}`).setLabel('🔴 1 Saat Boyunca Reddet').setStyle(ButtonStyle.Secondary).setDisabled(true)
  );
  return [row1, row2];
}

// ── Ortak: Tüm onaylayıcılara giden DM mesajlarını senkronize güncelle ───────
async function editAllApproverMsgs(client, req, embed, components = [], skipMsgId = null) {
  const list = Array.isArray(req.sentMessages) ? req.sentMessages : [];
  for (const item of list) {
    if (skipMsgId && item.msgId === skipMsgId) continue;
    try {
      const approver = await client.users.fetch(item.userId).catch(() => null);
      if (!approver) continue;
      const dmChannel = await approver.createDM().catch(() => null);
      if (!dmChannel) continue;
      const msg = await dmChannel.messages.fetch(item.msgId).catch(() => null);
      if (msg) await msg.edit({ embeds: [embed], components }).catch(() => {});
    } catch (_) {}
  }
}

async function runCallback(req, approverUser) {
  if (typeof req.executeCallback !== 'function') return { success: true, errMsg: null };
  try {
    const result = await req.executeCallback(approverUser);
    console.log(`[robloxApprovalGateway] Callback completed for #${req.reqId}:`, result);
    return { success: true, errMsg: null };
  } catch (err) {
    console.error(`[robloxApprovalGateway] Callback error for #${req.reqId}:`, err.message);
    return { success: false, errMsg: err.message };
  }
}

/**
 * Roblox Cookie İşlem Onay İsteği Gönder (Approval Gateway + Güvenilir Kişi + Anti-Abuse)
 */
async function requestRobloxCookieApproval(client, { action, targetUser, reason, executeCallback, requesterId }) {
  const reqId = Date.now().toString(36) + Math.random().toString(36).substring(2, 6);
  const expiresAt = Date.now() + REQUEST_TIMEOUT_MS;

  const reqObj = {
    reqId, action, targetUser, reason, executeCallback,
    requesterId: requesterId || null,
    status: 'pending',
    createdAt: Date.now(),
    expiresAt,
    sentMessages: [],
    timeoutHandle: null
  };

  // ── 1) Onaylayıcıların (1031620522406072350 & 1488566917387129045) kendi işlemleri direkt çalışır
  if (requesterId && isApprover(requesterId)) {
    const approverUser = await client.users.fetch(requesterId).catch(() => null);
    const { success, errMsg } = await runCallback(reqObj, approverUser);
    return {
      success,
      pending: false,
      reqId,
      message: success
        ? `✅ **İşlem Uygulandı** (Üst Yetkili Doğrudan Onay)`
        : `⚠️ **Roblox API hatası:** \`${errMsg}\``
    };
  }

  // ── 2) Engelli / Abuse kontrolü (tüm operatörler için) ────────────────────
  if (requesterId) {
    const { profile } = getOperatorProfile(requesterId);
    if (profile.revokedForAbuse) {
      return {
        success: false,
        pending: false,
        reqId,
        message: `🚫 **Erişim Engellendi (Anti-Abuse):** Önceki abuse tespitinden dolayı Roblox grup yönetimi yetkiniz iptal edilmiştir.`
      };
    }

    // ── 3) Güvenilir Kişi ise: önce Anti-Abuse tara, temizse direkt uygula ──
    if (profile.trusted) {
      const check = await checkAndRecordOperatorAction(client, requesterId, action, targetUser, reason);
      if (!check.allowed) {
        return { success: false, pending: false, reqId, message: check.message };
      }
      const { success, errMsg } = await runCallback(reqObj, null);
      return {
        success,
        pending: false,
        reqId,
        message: success
          ? `✅ **İşlem Uygulandı** (🛡️ Güvenilir Kişi — Anti-Abuse koruması aktif)`
          : `⚠️ **Güvenilir Kişi işlemi sırasında Roblox API hatası:** \`${errMsg}\``
      };
    }
  }

  // ── 4) Otomatik Mod Kontrolü (1 Saat Kabul / Red) ─────────────────────────
  const currentAuto = getAutoMode();
  if (currentAuto) {
    const isAutoAccept = currentAuto.mode === 'accept';
    console.log(`[robloxApprovalGateway] Auto-${currentAuto.mode} mode active — processing #${reqId} automatically.`);

    if (isAutoAccept) {
      if (requesterId) {
        const check = await checkAndRecordOperatorAction(client, requesterId, action, targetUser, reason);
        if (!check.allowed) {
          return { success: false, pending: false, reqId, message: check.message };
        }
      }
      const { success, errMsg } = await runCallback(reqObj, null);
      if (success && requesterId) {
        await recordApprovedAndCheckTrust(client, requesterId, { viaAutoAccept: true });
      }
      return {
        success,
        pending: false,
        reqId,
        message: success
          ? `✅ **İşlem Otomatik Kabul Edildi** (1 saat boyunca kabul modu aktif)\n\nRoblox API işlemi uygulandı.`
          : `⚠️ **Otomatik kabul edildi ancak Roblox API hatası:** \`${errMsg}\``
      };
    } else {
      return {
        success: false,
        pending: false,
        reqId,
        message: `❌ **İşlem Otomatik Reddedildi** (1 saat boyunca reddet modu aktif)`
      };
    }
  }

  // ── 5) Normal Akış: İKİ ÜST YETKİLİYE BİRDEN DM Gönder ────────────────────
  pendingRequests.set(reqId, reqObj);

  const timeoutHandle = setTimeout(async () => {
    const req = pendingRequests.get(reqId);
    if (!req || req.status !== 'pending') return;
    req.status = 'expired';
    pendingRequests.delete(reqId);

    const expiredEmbed = new EmbedBuilder()
      .setColor(0x95a5a6)
      .setTitle(`⏰ ONAY SÜRESİ DOLDU — İPTAL EDİLDİ (#${reqId})`)
      .setDescription('Bu Roblox Cookie işlemi için **1 saatlik onay süresi** doldu.\nİstek otomatik olarak iptal edildi.')
      .addFields(
        { name: '🔧 Yapılan Eylem', value: `${req.action}`, inline: false },
        { name: '👤 Hedef Kullanıcı', value: `${req.targetUser}`, inline: false },
        { name: '📋 Sebep', value: `${req.reason || 'Belirtilmedi'}`, inline: false }
      )
      .setFooter({ text: 'TMT • Roblox Grup Güvenlik Onay Kapısı' })
      .setTimestamp();

    await editAllApproverMsgs(client, req, expiredEmbed, buildDisabledRow(req.reqId));
  }, REQUEST_TIMEOUT_MS);

  reqObj.timeoutHandle = timeoutHandle;

  try {
    const opInfo = requesterId ? getOperatorProfile(requesterId).profile : null;
    const embed = new EmbedBuilder()
      .setColor(0xf39c12)
      .setTitle(`🔐 ROBLOX GRUP İŞLEMİ ONAY İSTEĞİ (#${reqId})`)
      .setDescription(
        'Aşağıda detayları belirtilen Roblox grup işlemi için **onayınız gerekmektedir**.\n\n' +
        `⏰ **Onay süresi:** <t:${Math.floor(expiresAt / 1000)}:R> dolacak (1 saat)`
      )
      .addFields(
        { name: '🔧 Yapılan Eylem', value: `${action}`, inline: false },
        { name: '👤 Hedef Kullanıcı', value: `${targetUser}`, inline: false },
        { name: '📋 Sebep', value: `${reason || 'Belirtilmedi'}`, inline: false },
        { name: '🆔 İstek ID', value: `\`${reqId}\``, inline: true },
        {
          name: '👤 İsteği Yapan',
          value: requesterId
            ? `<@${requesterId}> (Onay: \`${opInfo?.approvalsCount || 0}/${TRUST_MANUAL_THRESHOLD}\`)`
            : 'Sistem',
          inline: true
        }
      )
      .setFooter({ text: 'TMT • Roblox Grup Güvenlik Onay Kapısı' })
      .setTimestamp();

    const rows = buildApprovalRow(reqId);
    for (const approverId of APPROVER_USER_IDS) {
      const approver = await client.users.fetch(approverId).catch(() => null);
      if (!approver) continue;
      const sentMsg = await approver.send({ embeds: [embed], components: rows }).catch((e) => {
        console.warn(`[robloxApprovalGateway] DM gönderilemedi (${approverId}):`, e.message);
        return null;
      });
      if (sentMsg) {
        reqObj.sentMessages.push({ userId: approverId, dmChannelId: sentMsg.channelId, msgId: sentMsg.id });
      }
    }

    if (reqObj.sentMessages.length === 0) {
      clearTimeout(timeoutHandle);
      pendingRequests.delete(reqId);
      return { success: false, pending: false, reqId, message: '❌ Onaylayıcı kullanıcılara DM gönderilemedi.' };
    }

    const approverMentions = APPROVER_USER_IDS.map((id) => `<@${id}>`).join(' veya ');
    return {
      success: true,
      pending: true,
      reqId,
      message:
        `🔒 **İşlem Onaya Gönderildi**\n\n` +
        `Roblox grup işlemi güvenlik onayına gönderildi.\n` +
        `📨 ${approverMentions} onayı bekleniyor.\n` +
        `⏰ **Son onay:** <t:${Math.floor(expiresAt / 1000)}:R>`
    };
  } catch (err) {
    clearTimeout(timeoutHandle);
    pendingRequests.delete(reqId);
    console.error('[robloxApprovalGateway] Error sending approval request:', err.message);
    return { success: false, pending: false, message: `❌ Onay isteği gönderilemedi: \`${err.message}\`` };
  }
}

/**
 * Onay / Red / Otomatik Mod / Güvenilir Kişi Yönetim Buton Etkileşimlerini Yönet.
 */
async function handleApprovalButton(interaction) {
  const { customId, user } = interaction;

  const isKnownButton =
    customId.startsWith('rbx_appr_accept_') ||
    customId.startsWith('rbx_appr_reject_') ||
    customId.startsWith('rbx_appr_autoaccept_') ||
    customId.startsWith('rbx_appr_autoreject_') ||
    customId.startsWith('rbx_appr_trustrevoke_') ||
    customId.startsWith('rbx_appr_trustrestore_');

  if (!isKnownButton) return false;

  if (!isApprover(user.id)) {
    return interaction.reply({
      content: '❌ Bu Roblox grup işlemini sadece yetkili üst yöneticiler onaylayabilir!',
      ephemeral: true
    });
  }

  // ── GÜVENİLİR STATÜSÜNÜ KALDIR ───────────────────────────────────────────
  if (customId.startsWith('rbx_appr_trustrevoke_')) {
    const targetUid = customId.replace('rbx_appr_trustrevoke_', '');
    const { doc, profile } = getOperatorProfile(targetUid);
    profile.trusted = false;
    profile.trustedReason = null;
    saveTrustDoc(doc);
    await interaction.update({
      content: `🚫 <@${targetUid}> kullanıcısının **Güvenilir Kişi** statüsü <@${user.id}> tarafından kaldırıldı.`,
      components: []
    }).catch(() => {});
    return true;
  }

  // ── ABUSE ENGELİNİ KALDIR ────────────────────────────────────────────────
  if (customId.startsWith('rbx_appr_trustrestore_')) {
    const targetUid = customId.replace('rbx_appr_trustrestore_', '');
    const { doc, profile } = getOperatorProfile(targetUid);
    profile.revokedForAbuse = false;
    profile.revokedReason = null;
    profile.trusted = false;
    profile.recentActions = [];
    saveTrustDoc(doc);
    await interaction.update({
      content: `🔓 <@${targetUid}> kullanıcısının abuse engeli <@${user.id}> tarafından kaldırıldı (normal onay akışından devam eder).`,
      components: []
    }).catch(() => {});
    return true;
  }

  const reqId = customId.split('_').slice(3).join('_');

  // ── OTOMATIK KABUL (1 Saat Boyunca) ─────────────────────────────────────
  if (customId.startsWith('rbx_appr_autoaccept_')) {
    setAutoMode('accept', user.id);

    const reqObj = pendingRequests.get(reqId);
    if (reqObj && reqObj.status === 'pending') {
      if (reqObj.timeoutHandle) clearTimeout(reqObj.timeoutHandle);
      reqObj.status = 'approved';
      pendingRequests.delete(reqId);

      const processingEmbed = new EmbedBuilder()
        .setColor(0x3498db)
        .setTitle(`⏳ İŞLEM UYGULANIYOR... (#${reqId})`)
        .setDescription('Otomatik kabul modu etkinleştirildi + bu istek uygulanıyor...')
        .setFooter({ text: 'TMT • Roblox Grup Güvenlik Onay Kapısı' })
        .setTimestamp();
      await interaction.update({ embeds: [processingEmbed], components: [] });

      const { success, errMsg } = await runCallback(reqObj, user);
      if (success && reqObj.requesterId) {
        await recordApprovedAndCheckTrust(interaction.client, reqObj.requesterId, { viaAutoAccept: true });
      }

      const autoAcceptEmbed = new EmbedBuilder()
        .setColor(success ? 0x2ecc71 : 0xe67e22)
        .setTitle(success
          ? `✅ ONAYLANDI + OTOMATİK KABUL MODU AKTİF (#${reqId})`
          : `⚠️ OTOMATİK KABUL AKTİF — ANCAK HATA OLUŞTU (#${reqId})`)
        .setDescription(
          `🟢 **1 saat boyunca kabul et modu etkinleştirildi.**\n` +
          `Bu istek de kabul edildi. <t:${Math.floor((Date.now() + REQUEST_TIMEOUT_MS) / 1000)}:R> kadar aktif.\n\n` +
          (success ? 'Roblox API işlemi başarıyla uygulandı.' : `Roblox API hatası: \`\`\`${errMsg}\`\`\``)
        )
        .addFields(
          { name: '🔧 Yapılan Eylem', value: reqObj.action, inline: false },
          { name: '👤 Hedef Kullanıcı', value: reqObj.targetUser, inline: false },
          { name: '✅ Onaylayan', value: `<@${user.id}>`, inline: true },
          { name: '🕐 Onay Zamanı', value: `<t:${Math.floor(Date.now() / 1000)}:F>`, inline: true }
        )
        .setFooter({ text: 'TMT • Roblox Grup Güvenlik Onay Kapısı' })
        .setTimestamp();

      await interaction.message.edit({ embeds: [autoAcceptEmbed], components: [] }).catch(() => {});
      await editAllApproverMsgs(interaction.client, reqObj, autoAcceptEmbed, [], interaction.message.id);
    } else {
      const modeOnlyEmbed = new EmbedBuilder()
        .setColor(0x2ecc71)
        .setTitle('🟢 OTOMATİK KABUL MODU ETKİNLEŞTİRİLDİ')
        .setDescription(
          `Bundan sonra gelen tüm Roblox grup istekleri otomatik kabul edilecek (Anti-Abuse koruması aktif).\n` +
          `⏰ Aktif kalma süresi: <t:${Math.floor((Date.now() + REQUEST_TIMEOUT_MS) / 1000)}:R>`
        )
        .setFooter({ text: 'TMT • Roblox Grup Güvenlik Onay Kapısı' })
        .setTimestamp();
      await interaction.update({ embeds: [modeOnlyEmbed], components: [] });
    }
    return true;
  }

  // ── OTOMATIK REDDET (1 Saat Boyunca) ────────────────────────────────────
  if (customId.startsWith('rbx_appr_autoreject_')) {
    setAutoMode('reject', user.id);

    const reqObj = pendingRequests.get(reqId);
    if (reqObj && reqObj.status === 'pending') {
      if (reqObj.timeoutHandle) clearTimeout(reqObj.timeoutHandle);
      reqObj.status = 'rejected';
      pendingRequests.delete(reqId);

      const autoRejectEmbed = new EmbedBuilder()
        .setColor(0xe74c3c)
        .setTitle(`❌ REDDEDİLDİ + OTOMATİK REDDET MODU AKTİF (#${reqId})`)
        .setDescription(
          `🔴 **1 saat boyunca reddet modu etkinleştirildi.**\n` +
          `Bu istek de reddedildi. <t:${Math.floor((Date.now() + REQUEST_TIMEOUT_MS) / 1000)}:R> kadar aktif.`
        )
        .addFields(
          { name: '🔧 Yapılan Eylem', value: reqObj.action, inline: false },
          { name: '👤 Hedef Kullanıcı', value: reqObj.targetUser, inline: false },
          { name: '❌ Reddeden', value: `<@${user.id}>`, inline: true },
          { name: '🕐 Red Zamanı', value: `<t:${Math.floor(Date.now() / 1000)}:F>`, inline: true }
        )
        .setFooter({ text: 'TMT • Roblox Grup Güvenlik Onay Kapısı' })
        .setTimestamp();
      await interaction.update({ embeds: [autoRejectEmbed], components: [] });
      await editAllApproverMsgs(interaction.client, reqObj, autoRejectEmbed, [], interaction.message.id);
    } else {
      const modeOnlyEmbed = new EmbedBuilder()
        .setColor(0xe74c3c)
        .setTitle('🔴 OTOMATİK REDDET MODU ETKİNLEŞTİRİLDİ')
        .setDescription(
          `Bundan sonra gelen tüm Roblox grup istekleri otomatik reddedilecek.\n` +
          `⏰ Aktif kalma süresi: <t:${Math.floor((Date.now() + REQUEST_TIMEOUT_MS) / 1000)}:R>`
        )
        .setFooter({ text: 'TMT • Roblox Grup Güvenlik Onay Kapısı' })
        .setTimestamp();
      await interaction.update({ embeds: [modeOnlyEmbed], components: [] });
    }
    return true;
  }

  // ── TEKİL KABUL / REDDET ─────────────────────────────────────────────────
  const isAccept = customId.startsWith('rbx_appr_accept_');
  const reqObj = pendingRequests.get(reqId);
  if (!reqObj) {
    return interaction.reply({
      content: '❌ İstek süresi dolmuş, başka bir yetkili tarafından işlenmiş veya bulunamadı.',
      ephemeral: true
    });
  }

  if (reqObj.timeoutHandle) {
    clearTimeout(reqObj.timeoutHandle);
    reqObj.timeoutHandle = null;
  }

  if (isAccept) {
    reqObj.status = 'approved';
    pendingRequests.delete(reqId);

    const processingEmbed = new EmbedBuilder()
      .setColor(0x3498db)
      .setTitle(`⏳ İŞLEM UYGULANIYOR... (#${reqId})`)
      .setDescription('Onay alındı, Roblox API işlemi çalıştırılıyor...')
      .addFields(
        { name: '🔧 Yapılan Eylem', value: reqObj.action, inline: false },
        { name: '👤 Hedef Kullanıcı', value: reqObj.targetUser, inline: false }
      )
      .setFooter({ text: 'TMT • Roblox Grup Güvenlik Onay Kapısı' })
      .setTimestamp();

    await interaction.update({ embeds: [processingEmbed], components: [] });

    const { success, errMsg } = await runCallback(reqObj, user);
    if (success && reqObj.requesterId) {
      await recordApprovedAndCheckTrust(interaction.client, reqObj.requesterId, { viaAutoAccept: false });
    }

    const finalEmbed = new EmbedBuilder()
      .setColor(success ? 0x2ecc71 : 0xe67e22)
      .setTitle(success ? `✅ İŞLEM ONAYLANDI VE UYGULANDI (#${reqId})` : `⚠️ ONAYLANDI — ANCAK HATA OLUŞTU (#${reqId})`)
      .setDescription(success
        ? 'İşlem başarıyla onaylandı ve Roblox API üzerinde uygulandı.'
        : `İşlem onaylandı ancak Roblox API sırasında bir hata oluştu:\n\`\`\`${errMsg}\`\`\``)
      .addFields(
        { name: '🔧 Yapılan Eylem', value: reqObj.action, inline: false },
        { name: '👤 Hedef Kullanıcı', value: reqObj.targetUser, inline: false },
        { name: '📋 Sebep', value: reqObj.reason || 'Belirtilmedi', inline: false },
        { name: '✅ Onaylayan', value: `<@${user.id}> (\`${user.tag}\`)`, inline: true },
        { name: '🕐 Onay Zamanı', value: `<t:${Math.floor(Date.now() / 1000)}:F>`, inline: true }
      )
      .setFooter({ text: 'TMT • Roblox Grup Güvenlik Onay Kapısı' })
      .setTimestamp();

    await interaction.message.edit({ embeds: [finalEmbed], components: [] }).catch(() => {});
    await editAllApproverMsgs(interaction.client, reqObj, finalEmbed, [], interaction.message.id);
  } else {
    reqObj.status = 'rejected';
    pendingRequests.delete(reqId);

    if (reqObj.requesterId && !isApprover(reqObj.requesterId)) {
      const { doc, profile } = getOperatorProfile(reqObj.requesterId);
      profile.rejectionsCount = (profile.rejectionsCount || 0) + 1;
      saveTrustDoc(doc);
    }

    const rejectedEmbed = new EmbedBuilder()
      .setColor(0xe74c3c)
      .setTitle(`❌ İŞLEM REDDEDİLDİ (#${reqId})`)
      .setDescription('Bu Roblox grup işlemi yetkili tarafından reddedildi ve iptal edildi.')
      .addFields(
        { name: '🔧 Yapılan Eylem', value: reqObj.action, inline: false },
        { name: '👤 Hedef Kullanıcı', value: reqObj.targetUser, inline: false },
        { name: '📋 Sebep', value: reqObj.reason || 'Belirtilmedi', inline: false },
        { name: '❌ Reddeden', value: `<@${user.id}> (\`${user.tag}\`)`, inline: true },
        { name: '🕐 Red Zamanı', value: `<t:${Math.floor(Date.now() / 1000)}:F>`, inline: true }
      )
      .setFooter({ text: 'TMT • Roblox Grup Güvenlik Onay Kapısı' })
      .setTimestamp();

    await interaction.update({ embeds: [rejectedEmbed], components: [] });
    await editAllApproverMsgs(interaction.client, reqObj, rejectedEmbed, [], interaction.message.id);
  }

  return true;
}

module.exports = {
  APPROVER_USER_ID,
  APPROVER_USER_IDS,
  requestRobloxCookieApproval,
  handleApprovalButton,
  getAutoMode,
  getOperatorProfile,
  revokeAbuserAuthority,
};
