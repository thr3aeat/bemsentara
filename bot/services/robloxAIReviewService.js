'use strict';

/**
 * EkoAI Roblox Grup İşlemi Değerlendirmesi
 *
 * Güvenilir olmayan bir yetkili Roblox grup işlemi istediğinde, insan onayına
 * göndermeden önce EkoAI (Groq) yetkilinin geçmişini ve hedefi değerlendirir:
 *   - Bu yetkili bu hedefe ilk kez mi işlem yapıyor?
 *   - Daha önce kaç işlemi onaylandı / reddedildi?
 *   - Son dakikalarda seri işlem yapıyor mu?
 *   - İşlem yıkıcı (red/atma/tenzil) ya da üst rütbe mi?
 *
 * Sonuç "approve" (onay beklemeden uygula) veya "review" (üst yetkiliye sor) olur.
 * Yapay zekâ ne derse desin, aşağıdaki kurallar her zaman insan onayı ister:
 *   - Üst rütbe (Rank >= 80) işlemleri
 *   - Yeterli onaylı geçmişi olmayan yetkililer
 *   - Yakın zamanda reddedilmiş işlemi olan yetkililer
 *   - Yapay zekâya ulaşılamaması ya da anlaşılmayan cevap
 */

const AI_REVIEW_ENABLED = !/^(0|false|off|kapali|kapalı)$/i.test(String(process.env.ROBLOX_AI_REVIEW || '').trim());

const MIN_APPROVALS_FOR_AI = 3;          // AI'ın kendi onay verebilmesi için gereken min. onaylı işlem
const MIN_APPROVALS_FOR_DESTRUCTIVE = 6; // Red/atma/tenzil için gereken min. onaylı işlem
const MAX_AI_APPROVE_RISK = 35;          // Bu risk puanının üstü her zaman insana gider
const RECENT_REJECTION_WINDOW_MS = 24 * 60 * 60 * 1000;
const HISTORY_LIMIT = 100;
const AI_TIMEOUT_MS = 12000;

const SYSTEM_PROMPT = `Sen EkoAI'sın: TMT Roblox grup yönetiminin güvenlik değerlendiricisisin.
Bir yetkili Roblox grubunda bir işlem yapmak istiyor. Sana yetkilinin geçmişi ve işlem bilgisi JSON olarak verilecek.
Görevin: bu işlemin üst yetkili onayı beklemeden güvenle uygulanıp uygulanamayacağına karar vermek.

Değerlendirirken şunlara bak:
- Yetkili bu hedef kullanıcıya ilk kez mi işlem yapıyor, yoksa daha önce onaylanmış benzer işlemleri var mı?
- Toplam onaylı işlem sayısı, reddedilen işlem sayısı, güvenilirlik durumu.
- Son 10 dakikadaki işlem yoğunluğu (seri işlem şüphelidir).
- İşlem yıkıcı mı (gruptan atma, red, rütbe düşürme) ya da üst rütbe mi?
- Sebep alanı mantıklı ve işlemle tutarlı mı?
- "targetGroups" ve "operatorGroups" varsa: kişi yalnızca TMT'ye mi bağlı, başka askeri gruplarda mı, raid/DDoS/exploit gibi riskli gruplarda mı?
  Başka askeri gruplarda olmak tek başına sorun değildir ama riski artırır; riskli gruplar ciddi işarettir.

Şüphede kalırsan "review" seç. Yalnızca geçmişi temiz, işlem olağan ve düşük riskliyse "approve" seç.
SADECE şu biçimde tek satır JSON döndür, başka hiçbir şey yazma:
{"decision":"approve"|"review","risk":0-100,"summary":"Türkçe, en fazla 160 karakter, tek cümle"}`;

function extractTargetId(targetUser) {
  const m = String(targetUser || '').match(/ID:\s*`?(\d{3,})`?/i);
  return m ? m[1] : null;
}

function normalizeTargetKey(targetUser) {
  return extractTargetId(targetUser) || String(targetUser || '').replace(/[*`]/g, '').trim().toLowerCase() || null;
}

// Kelime başında eşleşir: "Katılım" içindeki "atıl" ya da "Kredi" içindeki "red" yıkıcı sayılmaz.
const DESTRUCTIVE_RE = /(?<![a-zçğıöşü])(red|reddi|reddet|exile|kick|atıl|atma|tenzil|düşür|deny|unfriend|çıkar)/i;

function isDestructiveAction(action, reason) {
  const s = `${action || ''} ${reason || ''}`.toLocaleLowerCase('tr-TR');
  return DESTRUCTIVE_RE.test(s);
}

function isHighRankAction(action, reason) {
  const s = `${action || ''} ${reason || ''}`;
  const m = s.match(/Rank ID:\s*(\d+)/i);
  if (m && parseInt(m[1], 10) >= 80) return true;
  return /mareşal|yönetim kurulu|ordu yönetimi|genelkurmay|paşa/i.test(s);
}

/**
 * Yetkili profiline geçmiş kaydı ekler (profil nesnesini yerinde değiştirir).
 * outcome: approved | rejected | ai_approved | trusted | auto_accepted | auto_rejected | expired | blocked
 */
function appendHistory(profile, { action, targetUser, outcome, at = Date.now() }) {
  if (!profile) return;
  const list = Array.isArray(profile.history) ? profile.history : [];
  list.push({
    at,
    action: String(action || '').slice(0, 160),
    target: normalizeTargetKey(targetUser),
    outcome: String(outcome || 'unknown'),
  });
  profile.history = list.slice(-HISTORY_LIMIT);
}

const POSITIVE_OUTCOMES = new Set(['approved', 'ai_approved', 'trusted', 'auto_accepted']);
const NEGATIVE_OUTCOMES = new Set(['rejected', 'auto_rejected', 'blocked']);

/**
 * Yapay zekâya ve kurallara verilecek özet bağlamı üretir. Saf fonksiyon.
 */
function buildReviewContext(profile, { action, targetUser, reason, now = Date.now(), targetGroups = null, operatorGroups = null }) {
  const p = profile || {};
  const history = Array.isArray(p.history) ? p.history : [];
  const targetKey = normalizeTargetKey(targetUser);

  const sameTarget = targetKey ? history.filter((h) => h.target === targetKey) : [];
  const sameTargetApproved = sameTarget.filter((h) => POSITIVE_OUTCOMES.has(h.outcome)).length;
  const sameTargetRejected = sameTarget.filter((h) => NEGATIVE_OUTCOMES.has(h.outcome)).length;
  const lastSameTarget = sameTarget.length ? sameTarget[sameTarget.length - 1] : null;

  const recent10m = history.filter((h) => now - h.at <= 10 * 60 * 1000).length;
  const recentRejections = history.filter(
    (h) => NEGATIVE_OUTCOMES.has(h.outcome) && now - h.at <= RECENT_REJECTION_WINDOW_MS
  ).length;

  const approvals = Math.max(
    Number(p.approvalsCount || 0),
    history.filter((h) => POSITIVE_OUTCOMES.has(h.outcome)).length
  );

  return {
    action: String(action || ''),
    reason: String(reason || '').slice(0, 300),
    destructive: isDestructiveAction(action, reason),
    highRank: isHighRankAction(action, reason),
    operator: {
      trusted: !!p.trusted,
      approvals,
      rejections: Number(p.rejectionsCount || 0),
      recentRejections24h: recentRejections,
      actionsLast10m: recent10m,
      firstEverAction: history.length === 0 && approvals === 0,
    },
    target: {
      firstTimeForOperator: sameTarget.length === 0,
      previousActions: sameTarget.length,
      previousApproved: sameTargetApproved,
      previousRejected: sameTargetRejected,
      lastActionMinutesAgo: lastSameTarget ? Math.round((now - lastSameTarget.at) / 60000) : null,
    },
    targetGroups: targetGroups || null,
    operatorGroups: operatorGroups || null,
  };
}

/**
 * Yapay zekâdan bağımsız sert kurallar. Insan onayı zorunluysa sebebi döner, yoksa null.
 */
function hardRuleBlockingAutoApproval(ctx) {
  if (ctx.highRank) return 'Üst rütbe işlemi her zaman üst yetkili onayı ister.';
  if (ctx.operator.recentRejections24h > 0) return 'Son 24 saatte reddedilmiş işlemi var.';
  if (ctx.operator.approvals < MIN_APPROVALS_FOR_AI) {
    return `Yeterli geçmiş yok (${ctx.operator.approvals}/${MIN_APPROVALS_FOR_AI} onaylı işlem).`;
  }
  if (ctx.destructive && ctx.operator.approvals < MIN_APPROVALS_FOR_DESTRUCTIVE) {
    return `Yıkıcı işlem için daha fazla geçmiş gerekiyor (${ctx.operator.approvals}/${MIN_APPROVALS_FOR_DESTRUCTIVE}).`;
  }
  if (ctx.target.previousRejected > 0) return 'Bu hedefe daha önce reddedilmiş işlem yapılmış.';
  if (ctx.targetGroups && ctx.targetGroups.riskyGroups > 0) {
    return `Hedef riskli gruplarda: ${ctx.targetGroups.riskyNames.join(', ')}.`;
  }
  if (ctx.operatorGroups && ctx.operatorGroups.riskyGroups > 0) {
    return `Yetkili riskli gruplarda: ${ctx.operatorGroups.riskyNames.join(', ')}.`;
  }
  return null;
}

/**
 * Model cevabından JSON kararı çıkarır. Anlaşılamazsa null.
 */
function parseAIDecision(raw) {
  if (!raw) return null;
  const text = String(raw);
  const match = text.match(/\{[\s\S]*\}/);
  if (!match) return null;
  let obj;
  try {
    obj = JSON.parse(match[0]);
  } catch (_) {
    return null;
  }
  const decision = String(obj.decision || '').toLowerCase();
  if (decision !== 'approve' && decision !== 'review') return null;
  let risk = Number(obj.risk);
  if (!Number.isFinite(risk)) risk = decision === 'approve' ? 30 : 70;
  risk = Math.max(0, Math.min(100, Math.round(risk)));
  const summary = String(obj.summary || '').replace(/\s+/g, ' ').trim().slice(0, 200) || null;
  return { decision, risk, summary };
}

function withTimeout(promise, ms) {
  let handle;
  const timeout = new Promise((_, reject) => {
    handle = setTimeout(() => reject(new Error(`EkoAI zaman aşımı (${ms} ms)`)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(handle));
}

/**
 * İşlemi değerlendirir.
 * Dönüş: { decision: 'approve'|'review', risk, summary, source: 'ai'|'rule'|'fallback', context }
 */
async function reviewOperatorAction(profile, { action, targetUser, reason, targetGroups, operatorGroups }, deps = {}) {
  const context = buildReviewContext(profile, { action, targetUser, reason, targetGroups, operatorGroups });

  if (!AI_REVIEW_ENABLED && !deps.force) {
    return { decision: 'review', risk: null, summary: 'EkoAI değerlendirmesi kapalı.', source: 'rule', context };
  }

  let ai = null;
  let aiError = null;
  try {
    const chat = deps.chatWithAI || require('./aiService').chatWithAI;
    const raw = await withTimeout(
      chat([{ role: 'user', content: JSON.stringify(context) }], SYSTEM_PROMPT, 'ticket', { temperature: 0.1, max_tokens: 300 }),
      deps.timeoutMs || AI_TIMEOUT_MS
    );
    const clean = deps.cleanAIResponse ? deps.cleanAIResponse(raw) : raw;
    ai = parseAIDecision(clean);
    if (!ai) aiError = 'EkoAI cevabı anlaşılamadı.';
  } catch (err) {
    aiError = err.message;
  }

  if (!ai) {
    return {
      decision: 'review',
      risk: null,
      summary: `EkoAI'a ulaşılamadı, üst yetkili onayı istendi. (${String(aiError || '').slice(0, 80)})`,
      source: 'fallback',
      context,
    };
  }

  const blocked = hardRuleBlockingAutoApproval(context);
  if (ai.decision === 'approve' && (blocked || ai.risk > MAX_AI_APPROVE_RISK)) {
    return {
      decision: 'review',
      risk: ai.risk,
      summary: ai.summary,
      ruleNote: blocked || `Risk puanı ${ai.risk}, otomatik onay sınırı ${MAX_AI_APPROVE_RISK}.`,
      source: 'rule',
      context,
    };
  }

  return { ...ai, source: 'ai', context };
}

/**
 * Bağlamı insan için kısa satırlara çevirir.
 */
function describeContext(ctx) {
  const o = ctx.operator;
  const t = ctx.target;
  const lines = [];
  lines.push(o.trusted ? 'Güvenilir yetkili' : `${o.approvals} onaylı · ${o.rejections} reddedilmiş işlem`);
  lines.push(
    t.firstTimeForOperator
      ? 'Bu hedefe ilk kez işlem yapıyor'
      : `Bu hedefe daha önce ${t.previousActions} işlem (${t.previousApproved} onaylı)`
  );
  if (o.actionsLast10m > 1) lines.push(`Son 10 dakikada ${o.actionsLast10m} işlem`);
  if (ctx.destructive) lines.push('Yıkıcı işlem');
  if (ctx.highRank) lines.push('Üst rütbe');
  const g = ctx.targetGroups;
  if (g) {
    if (g.riskyGroups) lines.push(`Hedef ${g.riskyGroups} riskli grupta`);
    else if (g.otherMilitaryGroups) lines.push(`Hedef ${g.otherMilitaryGroups} başka askeri grupta`);
    else if (g.onlyTmtMilitary) lines.push('Hedef yalnızca TMT\'ye bağlı');
  }
  return lines;
}

module.exports = {
  AI_REVIEW_ENABLED,
  MIN_APPROVALS_FOR_AI,
  MIN_APPROVALS_FOR_DESTRUCTIVE,
  MAX_AI_APPROVE_RISK,
  appendHistory,
  buildReviewContext,
  hardRuleBlockingAutoApproval,
  parseAIDecision,
  reviewOperatorAction,
  describeContext,
  extractTargetId,
  isDestructiveAction,
};
