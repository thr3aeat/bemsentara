'use strict';

const { PermissionFlagsBits } = require('discord.js');
const { appMeta, saveStoreNow } = require('../../models/Store');
const config = require('../../config');
const ui = require('./robloxApprovalUI');
const aiReview = require('./robloxAIReviewService');
const affiliation = require('./robloxAffiliationService');

const AFFILIATION_TIMEOUT_MS = 6000;

function withTimeout(promise, ms) {
  let h;
  return Promise.race([
    promise,
    new Promise((resolve) => { h = setTimeout(() => resolve(null), ms); }),
  ]).finally(() => clearTimeout(h));
}

/** Hedefin (Roblox) ve isteyen yetkilinin (Bloxlink/RoWifi) grup bağlantılarını getirir. Hata olursa null. */
async function lookupAffiliations(targetUser, requesterId) {
  const targetId = aiReview.extractTargetId(targetUser);
  const [target, operator] = await Promise.all([
    targetId ? withTimeout(affiliation.getGroupAffiliations(targetId).catch(() => null), AFFILIATION_TIMEOUT_MS) : null,
    requesterId
      ? withTimeout(affiliation.checkDiscordUser(requesterId, config.TMT_GUILD_ID).catch(() => null), AFFILIATION_TIMEOUT_MS)
      : null,
  ]);
  return { target, operator: operator && operator.linked && operator.tmt ? operator : null };
}

// ── Onay beklemeden işlem yapabilen yetkililer ───────────────────────────────
// Hedefin grupları şüpheliyse (riskli ya da başka ordu grubu) yine önce onaycılara sorulur.
const NO_APPROVAL_USER_IDS = ['661764028963487784'];

function suspiciousReason(targetAff) {
  if (!targetAff) return null;
  const parts = [];
  if (targetAff.risky?.length) parts.push(`riskli grup: ${targetAff.risky.slice(0, 3).map((g) => g.name).join(', ')}`);
  if (targetAff.otherMilitary?.length) parts.push(`başka ordu grubu: ${targetAff.otherMilitary.slice(0, 3).map((g) => g.name).join(', ')}`);
  return parts.length ? parts.join(' · ') : null;
}

// ── Onaylayıcı Üst Yetkililer (DM istekleri ikisine birden gider) ────────────
const APPROVER_USER_IDS = ['1031620522406072350', '1488566917387129045', '1240705453584023753']; // eko, 1488566917387129045, synx
const APPROVER_USER_ID = APPROVER_USER_IDS[0]; // Geriye dönük uyumluluk

// Yedek onaylayıcı: üst yetkililerin hiçbiri Discord'da aktif değilse istek ona da gider;
// aktif biri olsa bile ESCALATE_AFTER_MS içinde cevap gelmezse ona iletilir.
// Yalnızca kendisine gönderilen isteği onaylayıp reddedebilir (otomatik mod / güvenilir kişi yönetemez).
const BACKUP_APPROVER_ID = '1388157299222122558';
const ESCALATE_AFTER_MS = 10 * 60 * 1000;

/** Kullanıcı botun gördüğü herhangi bir sunucuda çevrimiçi / boşta / rahatsız etmeyin mi? */
function isUserActive(client, userId) {
  try {
    for (const guild of client.guilds.cache.values()) {
      const p = guild.presences?.cache.get(userId);
      if (p && p.status && p.status !== 'offline') return true;
    }
  } catch (_) { /* yoksay */ }
  return false;
}

function canHandleRequest(userId, customId) {
  if (isApprover(userId)) return true;
  const retry = /^rbx_appr_retry_(.+)$/.exec(customId);
  if (retry) {
    const r = failedRequests.get(retry[1]);
    return !r || String(r.requesterId) === String(userId); // istek yoksa handler 'geçersiz' der
  }
  // Şüpheli hedefte onaysız yetkilinin kendi isteğini onaylaması
  const self = /^rbx_appr_(accept|reject)_(.+)$/.exec(customId);
  const selfReq = self && pendingRequests.get(self[2]);
  if (selfReq?.selfConfirm && String(selfReq.requesterId) === String(userId)) return true;
  if (String(userId) !== BACKUP_APPROVER_ID) return false;
  const m = /^rbx_appr_(accept|reject)_(.+)$/.exec(customId);
  if (!m) return false;
  const req = pendingRequests.get(m[2]);
  return !!(req && req.sentMessages.some(x => x.userId === BACKUP_APPROVER_ID));
}

async function sendRequestDm(client, req, userId, embed, rows) {
  if (req.sentMessages.some(x => x.userId === userId)) return false;
  const u = await client.users.fetch(userId).catch(() => null);
  if (!u) return false;
  const sent = await u.send({ embeds: [embed], components: rows }).catch((e) => {
    console.warn(`[robloxApprovalGateway] DM gönderilemedi (${userId}):`, e.message);
    return null;
  });
  if (!sent) return false;
  req.sentMessages.push({ userId, dmChannelId: sent.channelId, msgId: sent.id });
  return true;
}

const pendingRequests = new Map();

// İsteği alan herkese kişinin rapor görselini ayrı bir DM olarak gönderir (istek beklemesin diye arka planda).
function sendReportLater(client, req) {
  const robloxId = aiReview.extractTargetId(req.targetUser);
  if (!robloxId || !req.sentMessages?.length) return;
  (async () => {
    const report = await require('./tmtUserReport').buildReport(client, { roblox: String(robloxId) }).catch((e) => {
      console.warn('[robloxApprovalGateway] Kişi raporu oluşturulamadı:', e.message);
      return null;
    });
    if (!report) return;
    for (const item of req.sentMessages) {
      const u = await client.users.fetch(item.userId).catch(() => null);
      if (!u) continue;
      await u.send({
        content: `📊 **Kişi raporu** · istek \`#${req.reqId}\` · ${report.data.risk.verdict}${report.data.risk.ageFlag ? ' · ⚠ 13 yaş altı olabilir' : ''}`,
        files: [new (require('discord.js').AttachmentBuilder)(report.png, { name: report.fileName })],
      }).catch(() => { });
    }
  })();
}

// 1 saatlik zaman aşımı (ms)
const REQUEST_TIMEOUT_MS = 60 * 60 * 1000;

// ── Güvenilir Kişi & Anti-Abuse Eşikleri ─────────────────────────────────────
const TRUST_META_KEY = 'robloxTrustedOperators_v1';
const TRUST_MANUAL_THRESHOLD = 8;      // 8+ manuel onay -> otomatik Güvenilir Kişi
const TRUST_AUTOACCEPT_THRESHOLD = 5;  // 1 saat onay modunda 5+ sorunsuz işlem -> otomatik Güvenilir Kişi

// Abuse tespit pencereleri (güvenilir kişi / 1 saat modu / EkoAI onayı)
const ABUSE_BURST_WINDOW_MS = 2 * 60 * 1000;   // 2 dk içinde >= 6 işlem
const ABUSE_BURST_LIMIT = 15;
const ABUSE_SUSTAIN_WINDOW_MS = 10 * 60 * 1000; // 10 dk içinde >= 12 işlem
const ABUSE_SUSTAIN_LIMIT = 30;
const ABUSE_DESTRUCTIVE_WINDOW_MS = 5 * 60 * 1000; // 5 dk içinde >= 3 atma/red/tenzil
const ABUSE_DESTRUCTIVE_LIMIT = 8;
const ABUSE_HIGHRANK_WINDOW_MS = 5 * 60 * 1000; // 5 dk içinde >= 2 üst rütbe (>=80) değişikliği
const ABUSE_HIGHRANK_LIMIT = 6;
// Gerçek baskın (toplu atma/tenzil): yalnızca bu durumda yetki kapatılır ve yetkili rolleri alınır.
const RAID_DESTRUCTIVE_LIMIT = 15; // 5 dk içinde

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
      history: [],
    };
  }
  const profile = ops[uid];
  // Eski (fazla katı) kuralla haksız kapatılan yetkileri otomatik geri aç; yalnızca baskın kaydı kalır.
  if (profile.revokedForAbuse && !/baskın/i.test(String(profile.revokedReason || ''))) {
    profile.revokedForAbuse = false;
    profile.unrevokedAt = new Date().toISOString();
    profile.unrevokedReason = 'Eski katı kural (normal hızlı çalışma) — otomatik geri açıldı';
    try { saveTrustDoc(doc); } catch (_) {}
    console.log(`[robloxApprovalGateway] ${uid} için haksız kötüye kullanım engeli otomatik kaldırıldı (${profile.revokedReason}).`);
  }
  return { doc, profile };
}

function saveTrustDoc(doc) {
  try {
    if (doc && typeof doc.save === 'function') doc.save();
    if (typeof saveStoreNow === 'function') saveStoreNow();
  } catch (err) {
    console.warn('[robloxApprovalGateway] Trust store kayıt hatası:', err.message);
  }
}

/** Yetkilinin işlem geçmişine kayıt düşer (EkoAI değerlendirmesi bu geçmişi kullanır). */
function recordHistory(requesterId, req, outcome) {
  if (!requesterId || isApprover(requesterId)) return;
  try {
    const { doc, profile } = getOperatorProfile(requesterId);
    aiReview.appendHistory(profile, { action: req.action, targetUser: req.targetUser, outcome });
    saveTrustDoc(doc);
  } catch (err) {
    console.warn('[robloxApprovalGateway] Geçmiş kaydı hatası:', err.message);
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
async function getLogChannel(client) {
  try {
    const guild = client.guilds.cache.get(config.TMT_GUILD_ID) || await client.guilds.fetch(config.TMT_GUILD_ID).catch(() => null);
    const logCh = guild && (guild.channels.cache.get(config.TMT_ROBLOX_RANK_LOG_CHANNEL_ID) || await guild.channels.fetch(config.TMT_ROBLOX_RANK_LOG_CHANNEL_ID).catch(() => null));
    return logCh && logCh.isTextBased() ? logCh : null;
  } catch (_) {
    return null;
  }
}

async function sendToLogChannel(client, embed) {
  const logCh = await getLogChannel(client);
  if (logCh) await logCh.send({ embeds: [embed] }).catch(() => {});
}

async function sendAlertToApproversAndLog(client, embed, components = []) {
  for (const uid of APPROVER_USER_IDS) {
    try {
      const u = await client.users.fetch(uid).catch(() => null);
      if (u) await u.send({ embeds: [embed], components }).catch(() => {});
    } catch (_) {}
  }
  await sendToLogChannel(client, embed);
}

// ── Abuse Tespiti & Direkt Yetki Alma ────────────────────────────────────────
const isDestructiveAction = aiReview.isDestructiveAction;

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
  aiReview.appendHistory(profile, { action, targetUser, outcome: 'blocked' });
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

  const alertEmbed = ui.card({
    tone: 'red',
    title: 'Kötüye kullanım algılandı',
    subtitle:
      `<@${uid}> için grup yönetimi yetkisi kaldırıldı ve işlem durduruldu.` +
      `\nAçıksa 1 saatlik otomatik onay da kapatıldı.`,
    rows: [
      ['Sebep', abuseReason, true],
      ['Durdurulan işlem', action],
      ['Kişi', targetUser],
      ['Alınan roller', strippedRoleNames.length ? strippedRoleNames.map((n) => `\`${n}\``).join(', ') : 'Alınacak rol bulunamadı', true],
    ],
  });

  const restoreRow = ui.singleButtonRow(`rbx_appr_trustrestore_${uid}`, 'Engeli kaldır');

  await sendAlertToApproversAndLog(client, alertEmbed, [restoreRow]);
  console.warn(`🚨 [robloxApprovalGateway] ABUSE engellendi & yetki alındı: ${uid} — ${abuseReason}`);
}

async function checkAndRecordOperatorAction(client, userId, action, targetUser, reason) {
  if (!userId || isApprover(userId)) return { allowed: true };

  const { doc, profile } = getOperatorProfile(userId);
  if (profile.revokedForAbuse) {
    return {
      allowed: false,
      message: `Grup yönetimi yetkin kötüye kullanım koruması nedeniyle kapalı. Yalnızca üst yönetim (<@${APPROVER_USER_IDS[0]}>, <@${APPROVER_USER_IDS[1]}>) açabilir.`,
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

  // Toplu doğrulama / transfer (gruba kabul, normal rütbe verme) seri yapılabilir; kötüye kullanım sayılmaz.
  // Hız sınırları yalnızca hassas işlemlere (red/atma/tenzil, üst rütbe) uygulanır.
  const sensitive = recent.filter((a) => a.destructive || a.highRank);
  const burstCount = sensitive.filter((a) => now - a.at <= ABUSE_BURST_WINDOW_MS).length;
  const sustainCount = sensitive.length;
  const destructiveCount = recent.filter((a) => a.destructive && now - a.at <= ABUSE_DESTRUCTIVE_WINDOW_MS).length;
  const highRankCount = recent.filter((a) => a.highRank && now - a.at <= ABUSE_HIGHRANK_WINDOW_MS).length;

  let abuseReason = null;
  if (burstCount >= ABUSE_BURST_LIMIT) {
    abuseReason = `2 dakikada ${burstCount} hassas grup işlemi (seri işlem)`;
  } else if (sustainCount >= ABUSE_SUSTAIN_LIMIT) {
    abuseReason = `10 dakikada ${sustainCount} hassas grup işlemi`;
  } else if (destructiveCount >= ABUSE_DESTRUCTIVE_LIMIT) {
    abuseReason = `5 dakikada ${destructiveCount} red/atma/tenzil işlemi`;
  } else if (highRankCount >= ABUSE_HIGHRANK_LIMIT) {
    abuseReason = `5 dakikada ${highRankCount} üst rütbe (Rank ≥ 80) işlemi`;
  }

  // Yalnızca gerçek baskında (toplu atma/tenzil) yetki kapatılır ve roller alınır.
  if (destructiveCount >= RAID_DESTRUCTIVE_LIMIT) {
    const raidReason = `5 dakikada ${destructiveCount} red/atma/tenzil işlemi (toplu baskın şüphesi)`;
    await revokeAbuserAuthority(client, userId, raidReason, action, targetUser);
    return {
      allowed: false,
      message: `İşlem durduruldu: ${raidReason}.\nYetkin kaldırıldı ve üst yönetime bildirildi.`,
    };
  }
  // Normal ama hızlı çalışma: hiçbir şey alınmaz, bu işlem yalnızca onaya gider.
  if (abuseReason) {
    return { allowed: true, forceApproval: true, rateReason: abuseReason };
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
      profile.trustedReason = `1 saatlik onay modunda ${profile.autoAcceptCount} sorunsuz işlem`;
      promoted = true;
    }
  }
  saveTrustDoc(doc);

  if (promoted) {
    const embed = ui.card({
      tone: 'green',
      title: 'Yeni güvenilir yetkili',
      subtitle:
        `<@${requesterId}> artık güvenilir. Normal işlemleri onay beklemeden uygulanacak.` +
        `\nKötüye kullanım koruması açık kalır.`,
      rows: [
        ['Sebep', profile.trustedReason],
        ['Toplam onay', `${profile.approvalsCount}`],
      ],
    });
    const row = ui.singleButtonRow(`rbx_appr_trustrevoke_${requesterId}`, 'Güvenilirliği kaldır', ui.ButtonStyle.Danger);
    await sendAlertToApproversAndLog(client, embed, [row]);
  }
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

// Geçici hatalar (oturum düşmesi, ağ, Roblox 5xx/429): bot önce kendisi birkaç kez tekrar dener.
const TRANSIENT_ERR = /not logged in|csrf|401|429|too many|5\d\d|timeout|timed out|ESOCKET|ECONNRESET|ETIMEDOUT|EAI_AGAIN|socket|TLS|network|internal server/i;
const PERMANENT_ERR = /same role|code"?:\s*26|user is invalid or does not exist|code"?:\s*3\b|two or more roles|403|forbidden|permission|cannot set the rank|not assignable/i;
// Tüm denemelere rağmen başarısız olan istekler: 'Tekrar Dene' butonu için 6 saat saklanır.
const failedRequests = new Map();
const RETRY_KEEP_MS = 6 * 60 * 60 * 1000;

function retryRow(reqId) {
  const { ActionRowBuilder, ButtonBuilder, ButtonStyle } = require('discord.js');
  return [new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(`rbx_appr_retry_${reqId}`).setLabel('Tekrar Dene').setEmoji('🔁').setStyle(ButtonStyle.Primary)
  )];
}

function rememberFailed(req) {
  req.failedAt = Date.now();
  failedRequests.set(req.reqId, req);
  for (const [id, r] of failedRequests) if (Date.now() - (r.failedAt || 0) > RETRY_KEEP_MS) failedRequests.delete(id);
}

// İsteyen kişiye 'Tekrar Dene' butonlu DM gönderir (onaycı değilse ya da kendi işlemi ise).
async function offerRetryDm(client, req, errMsg) {
  if (!client || !req.requesterId) return false;
  const u = await client.users.fetch(String(req.requesterId)).catch(() => null);
  if (!u) return false;
  const embed = resultCard(req, {
    tone: 'orange',
    title: 'İşlem yapılamadı · tekrar deneyebilirsin',
    subtitle: `Roblox hatası: \`${errMsg}\`\nBot otomatik olarak da denedi. Sorun giderildiyse (ör. kişi gruba katıldıysa) aşağıdaki **Tekrar Dene** butonuna bas (6 saat geçerli).`,
  });
  const sent = await u.send({ embeds: [embed], components: retryRow(req.reqId) }).catch(() => null);
  return !!sent;
}

async function runCallback(req, approverUser) {
  if (typeof req.executeCallback !== 'function') return { success: true, errMsg: null };
  let res = await runCallbackOnce(req, approverUser);
  for (let i = 0; !res.success && i < 2 && TRANSIENT_ERR.test(res.raw || '') && !PERMANENT_ERR.test(res.raw || ''); i++) {
    if (/not logged in|csrf|401/i.test(res.raw)) {
      await require('../../utils/robloxAutoHeal').relogin({ reason: `#${req.reqId} tekrar denemesi` }).catch(() => null);
    }
    await new Promise((r) => setTimeout(r, i === 0 ? 3000 : 8000));
    console.log(`[robloxApprovalGateway] #${req.reqId} otomatik tekrar deneniyor (${i + 2}/3)...`);
    res = await runCallbackOnce(req, approverUser);
  }
  if (res.success) failedRequests.delete(req.reqId);
  else rememberFailed(req);
  return { success: res.success, errMsg: res.errMsg };
}

async function runCallbackOnce(req, approverUser) {
  try {
    const result = await req.executeCallback(approverUser);
    console.log(`[robloxApprovalGateway] Callback completed for #${req.reqId}:`, result);
    return { success: true, errMsg: null };
  } catch (err) {
    const raw = String(err?.message || err);
    // Kişi zaten istenen rütbedeyse işlem fiilen tamam: hata sayma
    if (/same role|code"?:\s*26/i.test(raw)) {
      console.log(`[robloxApprovalGateway] #${req.reqId}: kişi zaten bu rütbede, işlem tamam sayıldı.`);
      return { success: true, errMsg: null, raw };
    }
    let friendly = raw;
    if (/user is invalid or does not exist|code"?:\s*3\b/i.test(raw)) {
      friendly = 'Kişi bu Roblox grubunda üye değil (gruptan çıkmış ya da hiç katılmamış). Önce gruba katılması gerekiyor.';
    } else if (/roleset is invalid|"code"?:\s*2\b/i.test(raw)) {
      friendly = 'Seçilen rütbe bu grupta artık yok (grup rütbeleri değişmiş olabilir). Rütbe listesini yeniden açıp tekrar seçin.';
    } else if (/two or more roles with the rank/i.test(raw)) {
      friendly = 'Grupta aynı numaralı birden fazla rütbe var; rütbe adıyla tekrar deneyin.';
    } else if (/403|forbidden|permission|cannot set the rank|not assignable/i.test(raw)) {
      friendly = 'Botun Roblox hesabının bu rütbeyi verme yetkisi yok.';
    }
    console.warn(`[robloxApprovalGateway] #${req.reqId} tamamlanamadı: ${friendly} (${raw.slice(0, 160)})`);
    return { success: false, errMsg: friendly, raw };
  }
}

// ── Ortak kart satırları ─────────────────────────────────────────────────────
function requestRows(req, extra = []) {
  const rows = [
    ['İşlem', req.action, true],
    ['Kişi', req.targetUser],
    ['İsteyen', req.requesterId ? `<@${req.requesterId}>` : 'Sistem'],
  ];
  if (req.reason) rows.push(['Sebep', req.reason, true]);
  if (req.affiliation?.target) rows.push(['Kişinin grupları', affiliation.describe(req.affiliation.target), true]);
  if (req.affiliation?.operator) rows.push(['İsteyenin grupları', affiliation.describe(req.affiliation.operator), true]);
  if (req.aiReview) {
    rows.push(['EkoAI', ui.aiReviewText(req.aiReview), true]);
    rows.push(['Geçmiş', aiReview.describeContext(req.aiReview.context).join(' · '), true]);
  }
  return rows.concat(extra);
}

function resultCard(req, { tone, title, subtitle, extra = [] }) {
  return ui.card({ tone, title, subtitle, rows: requestRows(req, extra), reqId: req.reqId });
}

/**
 * Roblox Cookie İşlem Onay İsteği Gönder (Approval Gateway + EkoAI + Güvenilir Kişi + Anti-Abuse)
 */
async function requestRobloxCookieApproval(client, opts) {
  const result = await requestRobloxCookieApprovalInner(client, opts);
  try {
    const req = result && !result.success && !result.pending && result.reqId ? failedRequests.get(result.reqId) : null;
    if (req) {
      const m = /Roblox hatası: `([^`]*)`/.exec(result.message || '');
      const dm = await offerRetryDm(client, req, m ? m[1] : (result.message || 'bilinmeyen'));
      if (dm) result.message = `${result.message}\n🔁 DM'ne **Tekrar Dene** butonu gönderildi.`;
      result.retryId = req.reqId;
    }
  } catch (_) {}
  return result;
}

async function requestRobloxCookieApprovalInner(client, { action, targetUser, reason, executeCallback, requesterId }) {
  const reqId = Date.now().toString(36) + Math.random().toString(36).substring(2, 6);
  const expiresAt = Date.now() + REQUEST_TIMEOUT_MS;

  const reqObj = {
    reqId, action, targetUser, reason, executeCallback,
    requesterId: requesterId || null,
    status: 'pending',
    createdAt: Date.now(),
    expiresAt,
    sentMessages: [],
    timeoutHandle: null,
    aiReview: null,
  };

  // ── 1) Onaylayıcıların kendi işlemleri direkt çalışır
  if (requesterId && isApprover(requesterId)) {
    const approverUser = await client.users.fetch(requesterId).catch(() => null);
    const { success, errMsg } = await runCallback(reqObj, approverUser);
    return {
      success,
      pending: false,
      reqId,
      message: success ? 'Uygulandı.' : `Roblox hatası: \`${errMsg}\``,
    };
  }

  // ── 1b) Onaysız yetkili: hedef temizse direkt uygula, şüpheliyse onaycılara sor
  if (requesterId && NO_APPROVAL_USER_IDS.includes(String(requesterId))) {
    reqObj.affiliation = await lookupAffiliations(targetUser, requesterId).catch(() => ({ target: null, operator: null }));
    const why = suspiciousReason(reqObj.affiliation?.target);
    if (!why) {
      const check = await checkAndRecordOperatorAction(client, requesterId, action, targetUser, reason);
      if (!check.allowed) return { success: false, pending: false, reqId, message: check.message };
      if (check.forceApproval) return sendRateLimited(client, reqObj, check);
      const { success, errMsg } = await runCallback(reqObj, null);
      if (success) {
        recordHistory(requesterId, reqObj, 'no_approval');
        await sendToLogChannel(client, resultCard(reqObj, {
          tone: 'green',
          title: 'Onaysız uygulandı',
          subtitle: 'Bu yetkilinin işlemleri onay beklemeden uygulanır; kişinin gruplarında şüpheli bir şey yok.',
        })).catch(() => { });
      }
      return {
        success,
        pending: false,
        reqId,
        message: success ? 'Uygulandı.' : `Roblox hatası: \`${errMsg}\``,
      };
    }
    // Şüpheli: onaycılara değil, işlemi yapan kişinin kendisine DM'den sor
    reqObj.reason = [reason, `⚠ Şüpheli: ${why}`].filter(Boolean).join(' | ');
    reqObj.selfConfirm = true;
    pendingRequests.set(reqId, reqObj);
    reqObj.timeoutHandle = setTimeout(async () => {
      const req = pendingRequests.get(reqId);
      if (!req || req.status !== 'pending') return;
      req.status = 'expired';
      pendingRequests.delete(reqId);
      await editAllApproverMsgs(client, req, resultCard(req, {
        tone: 'gray', title: 'Süresi doldu', subtitle: '1 saat içinde yanıt verilmediği için işlem yapılmadı.',
      }), ui.approvalRows(req.reqId, true).slice(0, 1));
    }, REQUEST_TIMEOUT_MS);
    reqObj.timeoutHandle.unref?.();
    const embed = ui.card({
      tone: 'orange',
      title: 'Emin misin? Kişinin grupları şüpheli',
      subtitle: `${why}\nYine de uygulamak istiyorsan Onayla'ya bas. İstek ${ui.relTime(expiresAt)} sona erer.`,
      rows: requestRows(reqObj),
      reqId,
    });
    const sent = await sendRequestDm(client, reqObj, String(requesterId), embed, ui.approvalRows(reqId).slice(0, 1));
    if (!sent) {
      clearTimeout(reqObj.timeoutHandle);
      pendingRequests.delete(reqId);
      return { success: false, pending: false, reqId, message: `Kişinin grupları şüpheli (${why}) ve sana DM gönderilemedi; işlem yapılmadı. DM'lerini açıp tekrar dene.` };
    }
    sendReportLater(client, reqObj);
    return {
      success: true,
      pending: true,
      reqId,
      message: `⚠ Kişinin grupları şüpheli: ${why}\nOnay için sana DM gönderildi · Son yanıt ${ui.relTime(expiresAt)}`,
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
        message: 'Grup yönetimi yetkin kötüye kullanım koruması nedeniyle kapalı.',
      };
    }

    // ── 3) Güvenilir Kişi ise: önce Anti-Abuse tara, temizse direkt uygula ──
    if (profile.trusted) {
      const check = await checkAndRecordOperatorAction(client, requesterId, action, targetUser, reason);
      if (!check.allowed) {
        return { success: false, pending: false, reqId, message: check.message };
      }
      if (check.forceApproval) return sendRateLimited(client, reqObj, check);
      const { success, errMsg } = await runCallback(reqObj, null);
      if (success) recordHistory(requesterId, reqObj, 'trusted');
      return {
        success,
        pending: false,
        reqId,
        message: success ? 'Uygulandı · Güvenilir yetkili' : `Roblox hatası: \`${errMsg}\``,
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
        if (check.forceApproval) return sendRateLimited(client, reqObj, check);
      }
      const { success, errMsg } = await runCallback(reqObj, null);
      if (success && requesterId) {
        recordHistory(requesterId, reqObj, 'auto_accepted');
        await recordApprovedAndCheckTrust(client, requesterId, { viaAutoAccept: true });
      }
      return {
        success,
        pending: false,
        reqId,
        message: success ? 'Uygulandı · 1 saatlik otomatik onay açık' : `Roblox hatası: \`${errMsg}\``,
      };
    }
    if (requesterId) recordHistory(requesterId, reqObj, 'auto_rejected');
    return {
      success: false,
      pending: false,
      reqId,
      message: 'Reddedildi · 1 saatlik otomatik red açık',
    };
  }

  // ── 5) EkoAI Değerlendirmesi ──────────────────────────────────────────────
  if (requesterId) {
    try {
      const { profile } = getOperatorProfile(requesterId);
      reqObj.affiliation = await lookupAffiliations(targetUser, requesterId);
      reqObj.aiReview = await aiReview.reviewOperatorAction(profile, {
        action,
        targetUser,
        reason,
        targetGroups: affiliation.summarizeForAI(reqObj.affiliation.target),
        operatorGroups: affiliation.summarizeForAI(reqObj.affiliation.operator),
      });
      console.log(`[robloxApprovalGateway] EkoAI #${reqId}: ${reqObj.aiReview.decision} (${reqObj.aiReview.source}, risk ${reqObj.aiReview.risk})`);
    } catch (err) {
      console.warn('[robloxApprovalGateway] EkoAI değerlendirme hatası:', err.message);
      reqObj.aiReview = null;
    }

    if (reqObj.aiReview?.decision === 'approve') {
      const check = await checkAndRecordOperatorAction(client, requesterId, action, targetUser, reason);
      if (!check.allowed) {
        return { success: false, pending: false, reqId, message: check.message };
      }
      if (check.forceApproval) return sendRateLimited(client, reqObj, check);
      const { success, errMsg } = await runCallback(reqObj, null);
      if (success) {
        recordHistory(requesterId, reqObj, 'ai_approved');
        // EkoAI onayları güvenilirlik sayacına eklenmez; güvenilirliği yalnızca insan onayları kazandırır.
        await sendToLogChannel(client, resultCard(reqObj, {
          tone: 'purple',
          title: 'EkoAI onayladı',
          subtitle: 'Geçmişi temiz olduğu için üst yetkili onayı beklenmeden uygulandı.',
        }));
      }
      return {
        success,
        pending: false,
        reqId,
        message: success
          ? `Uygulandı · EkoAI onayı${reqObj.aiReview.summary ? `\n${reqObj.aiReview.summary}` : ''}`
          : `Roblox hatası: \`${errMsg}\``,
      };
    }
  }

  return sendForApproval(client, reqObj);
}

// Hız eşiği aşıldı: işlem engellenmez, yalnızca onaycı onayına gönderilir (rol/yetki alınmaz).
async function sendRateLimited(client, reqObj, check) {
  reqObj.selfConfirm = false;
  reqObj.reason = [reqObj.reason, `⏱ Hızlı seri işlem: ${check.rateReason} — onaya gönderildi`].filter(Boolean).join(' | ');
  const res = await sendForApproval(client, reqObj);
  if (res && res.pending) res.message = `⏱ Kısa sürede çok sayıda hassas işlem yaptın (${check.rateReason}); bu işlem onaycı onayına gönderildi. Yetkin kapatılmadı.\n${res.message}`;
  return res;
}

// Normal akış: isteği onaycılara DM ile gönderir.
async function sendForApproval(client, reqObj) {
  const { reqId, expiresAt } = reqObj;
  // ── 6) Normal Akış: İKİ ÜST YETKİLİYE BİRDEN DM Gönder ────────────────────
  pendingRequests.set(reqId, reqObj);

  const timeoutHandle = setTimeout(async () => {
    const req = pendingRequests.get(reqId);
    if (!req || req.status !== 'pending') return;
    req.status = 'expired';
    pendingRequests.delete(reqId);
    recordHistory(req.requesterId, req, 'expired');

    const expiredEmbed = resultCard(req, {
      tone: 'gray',
      title: 'Süresi doldu',
      subtitle: '1 saat içinde yanıt verilmediği için istek iptal edildi.',
    });
    await editAllApproverMsgs(client, req, expiredEmbed, ui.approvalRows(req.reqId, true));
  }, REQUEST_TIMEOUT_MS);

  reqObj.timeoutHandle = timeoutHandle;

  try {
    const embed = ui.card({
      tone: 'blue',
      title: 'Onay gerekiyor',
      subtitle: `Bir grup işlemi onayını bekliyor. İstek ${ui.relTime(expiresAt)} sona erer.`,
      rows: requestRows(reqObj),
      reqId,
    });

    const rows = ui.approvalRows(reqId);
    const activeApprovers = APPROVER_USER_IDS.filter(id => isUserActive(client, id));
    reqObj.activeApprovers = activeApprovers;

    // Üst yetkililerin hepsine gider (çevrimdışı olan da döndüğünde görür).
    for (const approverId of APPROVER_USER_IDS) {
      await sendRequestDm(client, reqObj, approverId, embed, rows);
    }

    // Hiçbiri aktif değilse ya da hiçbirine ulaşılamadıysa yedek onaylayıcıya hemen gönder.
    const reachedMain = reqObj.sentMessages.length > 0;
    if (activeApprovers.length === 0 || !reachedMain) {
      const backupEmbed = ui.card({
        tone: 'blue',
        title: 'Onay gerekiyor · Yedek onaylayıcı',
        subtitle: `Üst yönetim şu an aktif değil, bu yüzden istek sana geldi. İstek ${ui.relTime(expiresAt)} sona erer.`,
        rows: requestRows(reqObj),
        reqId,
      });
      if (await sendRequestDm(client, reqObj, BACKUP_APPROVER_ID, backupEmbed, rows)) reqObj.escalated = 'immediate';
    } else {
      // Aktif biri var ama cevap vermezse 10 dk sonra yedeğe ilet.
      reqObj.escalateHandle = setTimeout(async () => {
        const req = pendingRequests.get(reqId);
        if (!req || req.status !== 'pending') return;
        const lateEmbed = ui.card({
          tone: 'blue',
          title: 'Onay gerekiyor · Yanıtsız kaldı',
          subtitle: `Üst yönetim ${Math.round(ESCALATE_AFTER_MS / 60000)} dakikadır yanıt vermedi, istek sana iletildi. İstek ${ui.relTime(expiresAt)} sona erer.`,
          rows: requestRows(req),
          reqId,
        });
        if (await sendRequestDm(client, req, BACKUP_APPROVER_ID, lateEmbed, rows)) req.escalated = 'timeout';
      }, ESCALATE_AFTER_MS);
      reqObj.escalateHandle.unref?.();
    }

    if (reqObj.sentMessages.length === 0) {
      clearTimeout(timeoutHandle);
      pendingRequests.delete(reqId);
      return { success: false, pending: false, reqId, message: 'Onaylayıcılara mesaj gönderilemedi.' };
    }

    sendReportLater(client, reqObj);
    const who = activeApprovers.length
      ? `Aktif onaylayıcı: ${activeApprovers.map(id => `<@${id}>`).join(', ')} · ${Math.round(ESCALATE_AFTER_MS / 60000)} dk yanıt gelmezse <@${BACKUP_APPROVER_ID}> devreye girer`
      : `Üst yönetim aktif değil · <@${BACKUP_APPROVER_ID}> kişisine de gönderildi`;
    const aiLine = reqObj.aiReview?.summary ? `\nEkoAI: ${reqObj.aiReview.summary}` : '';
    return {
      success: true,
      pending: true,
      reqId,
      message: `Onaya gönderildi · Son yanıt ${ui.relTime(expiresAt)}\n${who}${aiLine}`,
    };
  } catch (err) {
    clearTimeout(timeoutHandle);
    pendingRequests.delete(reqId);
    console.error('[robloxApprovalGateway] Error sending approval request:', err.message);
    return { success: false, pending: false, message: `Onay isteği gönderilemedi: \`${err.message}\`` };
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
    customId.startsWith('rbx_appr_trustrestore_') ||
    customId.startsWith('rbx_appr_retry_');

  if (!isKnownButton) return false;

  if (!canHandleRequest(user.id, customId)) {
    return interaction.reply({
      content: 'Bu işlemi yalnızca üst yönetim onaylayabilir.',
      ephemeral: true
    });
  }

  // ── GÜVENİLİR STATÜSÜNÜ KALDIR ───────────────────────────────────────────
  if (customId.startsWith('rbx_appr_retry_')) {
    return handleRetryButton(interaction);
  }

  if (customId.startsWith('rbx_appr_trustrevoke_')) {
    const targetUid = customId.replace('rbx_appr_trustrevoke_', '');
    const { doc, profile } = getOperatorProfile(targetUid);
    profile.trusted = false;
    profile.trustedReason = null;
    saveTrustDoc(doc);
    await interaction.update({
      embeds: [ui.card({ tone: 'gray', title: 'Güvenilirlik kaldırıldı', subtitle: `<@${targetUid}> artık işlemleri için onay bekleyecek.`, rows: [['Kaldıran', `<@${user.id}>`]] })],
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
      embeds: [ui.card({ tone: 'gray', title: 'Engel kaldırıldı', subtitle: `<@${targetUid}> normal onay akışıyla devam edecek.`, rows: [['Kaldıran', `<@${user.id}>`]] })],
      components: []
    }).catch(() => {});
    return true;
  }

  const reqId = customId.split('_').slice(3).join('_');
  const now = () => Date.now();
  const expiryText = () => ui.relTime(now() + REQUEST_TIMEOUT_MS);

  // ── OTOMATIK KABUL (1 Saat Boyunca) ─────────────────────────────────────
  if (customId.startsWith('rbx_appr_autoaccept_')) {
    setAutoMode('accept', user.id);

    const reqObj = pendingRequests.get(reqId);
    if (reqObj && reqObj.status === 'pending') {
      if (reqObj.timeoutHandle) clearTimeout(reqObj.timeoutHandle);
      reqObj.status = 'approved';
      pendingRequests.delete(reqId);

      await interaction.update({
        embeds: [resultCard(reqObj, { tone: 'gray', title: 'Uygulanıyor…' })],
        components: []
      });

      const { success, errMsg } = await runCallback(reqObj, user);
      if (success && reqObj.requesterId) {
        recordHistory(reqObj.requesterId, reqObj, 'approved');
        await recordApprovedAndCheckTrust(interaction.client, reqObj.requesterId, { viaAutoAccept: true });
      }

      const autoAcceptEmbed = resultCard(reqObj, {
        tone: success ? 'green' : 'orange',
        title: success ? 'Onaylandı' : 'Onaylandı, ancak hata oluştu',
        subtitle:
          `1 saatlik otomatik onay açıldı (${expiryText()} kapanır).` +
          (success ? '' : `\nRoblox hatası: \`${errMsg}\``),
        extra: [['Onaylayan', `<@${user.id}>`], ['Zaman', ui.fullTime(now())]],
      });

      await interaction.message.edit({ embeds: [autoAcceptEmbed], components: [] }).catch(() => {});
      await editAllApproverMsgs(interaction.client, reqObj, autoAcceptEmbed, [], interaction.message.id);
    } else {
      await interaction.update({
        embeds: [ui.card({
          tone: 'green',
          title: 'Otomatik onay açık',
          subtitle: `Gelen grup işlemleri ${expiryText()} kadar otomatik onaylanacak. Kötüye kullanım koruması açık kalır.`,
        })],
        components: []
      });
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
      recordHistory(reqObj.requesterId, reqObj, 'rejected');

      const autoRejectEmbed = resultCard(reqObj, {
        tone: 'red',
        title: 'Reddedildi',
        subtitle: `1 saatlik otomatik red açıldı (${expiryText()} kapanır).`,
        extra: [['Reddeden', `<@${user.id}>`], ['Zaman', ui.fullTime(now())]],
      });
      await interaction.update({ embeds: [autoRejectEmbed], components: [] });
      await editAllApproverMsgs(interaction.client, reqObj, autoRejectEmbed, [], interaction.message.id);
    } else {
      await interaction.update({
        embeds: [ui.card({
          tone: 'red',
          title: 'Otomatik red açık',
          subtitle: `Gelen grup işlemleri ${expiryText()} kadar otomatik reddedilecek.`,
        })],
        components: []
      });
    }
    return true;
  }

  // ── TEKİL KABUL / REDDET ─────────────────────────────────────────────────
  const isAccept = customId.startsWith('rbx_appr_accept_');
  const reqObj = pendingRequests.get(reqId);
  if (!reqObj) {
    return interaction.reply({
      content: 'Bu istek artık geçerli değil: süresi dolmuş ya da başka bir yetkili yanıtlamış.',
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

    await interaction.update({
      embeds: [resultCard(reqObj, { tone: 'gray', title: 'Uygulanıyor…' })],
      components: []
    });

    const { success, errMsg } = await runCallback(reqObj, user);
    if (success && reqObj.selfConfirm) {
      recordHistory(reqObj.requesterId, reqObj, 'self_confirmed');
      await sendToLogChannel(interaction.client, resultCard(reqObj, {
        tone: 'orange', title: 'Şüpheli hedef · kendi onayıyla uygulandı',
        subtitle: 'Onaysız yetkili, kişinin gruplarındaki uyarıya rağmen işlemi onayladı.',
      })).catch(() => { });
    } else if (success && reqObj.requesterId) {
      recordHistory(reqObj.requesterId, reqObj, 'approved');
      await recordApprovedAndCheckTrust(interaction.client, reqObj.requesterId, { viaAutoAccept: false });
    }

    const finalEmbed = resultCard(reqObj, {
      tone: success ? 'green' : 'orange',
      title: success ? 'Onaylandı' : 'Onaylandı, ancak hata oluştu',
      subtitle: success ? 'İşlem Roblox\'ta uygulandı.' : `Roblox hatası: \`${errMsg}\``,
      extra: [['Onaylayan', `<@${user.id}>`], ['Zaman', ui.fullTime(now())]],
    });

    const finalRows = success ? [] : retryRow(reqObj.reqId);
    await interaction.message.edit({ embeds: [finalEmbed], components: finalRows }).catch(() => {});
    await editAllApproverMsgs(interaction.client, reqObj, finalEmbed, finalRows, interaction.message.id);
    if (!success && reqObj.requesterId && String(reqObj.requesterId) !== String(user.id)) {
      await offerRetryDm(interaction.client, reqObj, errMsg).catch(() => {});
    }
  } else {
    reqObj.status = 'rejected';
    pendingRequests.delete(reqId);

    if (reqObj.requesterId && !isApprover(reqObj.requesterId) && !reqObj.selfConfirm) {
      const { doc, profile } = getOperatorProfile(reqObj.requesterId);
      profile.rejectionsCount = (profile.rejectionsCount || 0) + 1;
      aiReview.appendHistory(profile, { action: reqObj.action, targetUser: reqObj.targetUser, outcome: 'rejected' });
      saveTrustDoc(doc);
    }

    const rejectedEmbed = resultCard(reqObj, {
      tone: 'red',
      title: 'Reddedildi',
      subtitle: 'İşlem uygulanmadı.',
      extra: [['Reddeden', `<@${user.id}>`], ['Zaman', ui.fullTime(now())]],
    });

    await interaction.update({ embeds: [rejectedEmbed], components: [] });
    await editAllApproverMsgs(interaction.client, reqObj, rejectedEmbed, [], interaction.message.id);
  }

  return true;
}

async function handleRetryButton(interaction) {
  const reqId = interaction.customId.replace('rbx_appr_retry_', '');
  const req = failedRequests.get(reqId);
  if (!req) {
    return interaction.reply({ content: 'Bu işlem artık tekrar denenemiyor (süresi geçti ya da bot yeniden başladı). Komutu baştan kullan.', ephemeral: true }).catch(() => {});
  }
  if (req.retrying) {
    return interaction.reply({ content: 'Bu işlem şu an zaten tekrar deneniyor, birkaç saniye bekle.', ephemeral: true }).catch(() => {});
  }
  req.retrying = true;
  try {
    await interaction.update({ embeds: [resultCard(req, { tone: 'gray', title: 'Tekrar deneniyor…' })], components: [] }).catch(() => {});
    const { success, errMsg } = await runCallback(req, interaction.user);
    if (success && req.requesterId) recordHistory(req.requesterId, req, 'retried');
    const embed = resultCard(req, {
      tone: success ? 'green' : 'orange',
      title: success ? 'Tekrar denendi · başarılı' : 'Tekrar denendi · yine hata',
      subtitle: success ? 'İşlem Roblox\'ta uygulandı.' : `Roblox hatası: \`${errMsg}\``,
      extra: [['Deneyen', `<@${interaction.user.id}>`], ['Zaman', ui.fullTime(Date.now())]],
    });
    const rows = success ? [] : retryRow(reqId);
    await interaction.message.edit({ embeds: [embed], components: rows }).catch(() => {});
    if (Array.isArray(req.sentMessages) && req.sentMessages.length) {
      await editAllApproverMsgs(interaction.client, req, embed, rows, interaction.message.id).catch(() => {});
    }
    if (success) {
      await sendToLogChannel(interaction.client, resultCard(req, {
        tone: 'green', title: 'Tekrar denemeyle uygulandı', subtitle: `<@${interaction.user.id}> başarısız işlemi tekrar denedi.`,
      })).catch(() => {});
    }
  } finally {
    req.retrying = false;
  }
  return true;
}

module.exports = {
  failedRequests,
  NO_APPROVAL_USER_IDS,
  APPROVER_USER_ID,
  APPROVER_USER_IDS,
  requestRobloxCookieApproval,
  checkAndRecordOperatorAction,
  handleApprovalButton,
  getAutoMode,
  getOperatorProfile,
  revokeAbuserAuthority,
};
