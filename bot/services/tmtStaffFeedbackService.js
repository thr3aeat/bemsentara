'use strict';

/**
 * TMT yetkili geri bildirimi (EkoAI).
 * Kullanıcılar kapanan TMT ticket'larını (transfer, destek vb.) 1-5 puan + yorumla değerlendirir.
 * Bir yetkilinin henüz özetlenmemiş FEEDBACK_BATCH_SIZE değerlendirmesi birikince EkoAI bu
 * yorumları isimsiz olarak özetler ve yetkiliye DM ile "kullanıcılar ne düşündü / nasıl
 * gelişebilirsin" mesajı gönderir. Aynı değerlendirme iki kez özetlenmez.
 */

const FEEDBACK_BATCH_SIZE = 5;
const MAX_BATCH = 10;
const AI_TIMEOUT_MS = 30000;

const SYSTEM_PROMPT = [
  'Sen EkoAI\'sın: TMT (Roblox Türk Silahlı Kuvvetleri topluluğu) yetkililerine koçluk yapan yardımcı.',
  'Sana bir yetkilinin ilgilendiği ticket\'lar (transfer başvuruları, destek talepleri) için kullanıcıların verdiği 1-5 puanlar ve yorumlar verilecek.',
  'Görevin: yetkiliye Türkçe, samimi ama profesyonel, kısa bir geri bildirim yazmak.',
  'Biçim (Discord markdown, en fazla ~1200 karakter):',
  '**Genel izlenim:** 1-2 cümle.',
  '**Kullanıcıların beğendikleri:** 2-3 madde.',
  '**Geliştirebileceklerin:** 2-3 somut, uygulanabilir madde (yorumlarda geçen şikayetlere dayan).',
  '**Önerilen bir sonraki adım:** 1 cümle.',
  'Kurallar: Kullanıcı adı, ID veya ticket numarası verme; yorumları kelimesi kelimesine uzun alıntılama.',
  'Yorumlarda olmayan şeyi uydurma. Puanlar yüksek ve şikayet yoksa bunu açıkça söyle ve tebrik et.',
  'Hakaret veya alakasız yorumları dikkate alma. Yalnızca geri bildirim metnini yaz, başka açıklama ekleme.',
].join('\n');

const locks = new Set();

function staffOf(ticket) {
  return ticket ? (ticket.claimedBy || ticket.closedBy || null) : null;
}

function clip(text, max) {
  const s = String(text || '').trim();
  return s.length > max ? s.slice(0, max - 3) + '...' : s;
}

function withTimeout(promise, ms) {
  let t;
  return Promise.race([
    promise,
    new Promise((_, rej) => { t = setTimeout(() => rej(new Error('EkoAI zaman aşımı')), ms); }),
  ]).finally(() => clearTimeout(t));
}

/** Yetkilinin henüz özetlenmemiş TMT değerlendirmeleri (eskiden yeniye). */
function pendingRatingsFor(staffId, deps = {}) {
  const { tickets } = deps.store || require('../../models/Store');
  const tmt = deps.tmt || require('./tmtTicketConfig');
  return (tickets.find({}) || [])
    .filter((t) => tmt.isTmtTicket(t) && t.rated && Number(t.ratingScore) >= 1 && !t.staffFeedbackSentAt && staffOf(t) === staffId)
    .sort((a, b) => new Date(a.closedAt || a.updatedAt || 0) - new Date(b.closedAt || b.updatedAt || 0));
}

function buildContext(batch, tmt) {
  const avg = batch.reduce((s, t) => s + Number(t.ratingScore), 0) / batch.length;
  return {
    ortalama: Math.round(avg * 10) / 10,
    degerlendirmeSayisi: batch.length,
    degerlendirmeler: batch.map((t) => ({
      tur: tmt.isTransferTicket(t) ? 'transfer' : 'destek',
      konu: clip(t.subject, 120),
      puan: Number(t.ratingScore),
      yorum: clip(t.ratingNote || 'Yorum yok', 400),
    })),
  };
}

function fallbackText(ctx) {
  const low = ctx.degerlendirmeler.filter((d) => d.puan <= 3);
  return [
    `**Genel izlenim:** Son ${ctx.degerlendirmeSayisi} değerlendirmende ortalaman **${ctx.ortalama}/5**.`,
    low.length
      ? `**Geliştirebileceklerin:** ${low.length} değerlendirme 3 veya altında. Bu kullanıcıların yorumlarına göre süreci hızlandırmaya ve daha açık bilgi vermeye odaklan.`
      : '**Tebrikler:** Düşük puan yok, kullanıcılar ilgini beğeniyor. Böyle devam!',
  ].join('\n');
}

/**
 * Bir TMT değerlendirmesi kaydedildikten sonra çağrılır. Eşik dolduysa EkoAI özetini yetkiliye DM'ler.
 * @returns {Promise<{sent:boolean, reason?:string, count?:number}>}
 */
async function onTmtRating(client, ticket, deps = {}) {
  const staffId = staffOf(ticket);
  if (!client || !staffId) return { sent: false, reason: 'no_staff' };
  if (locks.has(staffId)) return { sent: false, reason: 'busy' };
  locks.add(staffId);
  try {
    const tmt = deps.tmt || require('./tmtTicketConfig');
    const pending = pendingRatingsFor(staffId, deps);
    if (pending.length < FEEDBACK_BATCH_SIZE) return { sent: false, reason: 'below_threshold', count: pending.length };

    const batch = pending.slice(-MAX_BATCH);
    const ctx = buildContext(batch, tmt);

    let text = null;
    try {
      const chat = deps.chatWithAI || require('./aiService').chatWithAI;
      const raw = await withTimeout(
        chat([{ role: 'user', content: JSON.stringify(ctx) }], SYSTEM_PROMPT, 'ticket', { temperature: 0.4, max_tokens: 600 }),
        deps.timeoutMs || AI_TIMEOUT_MS,
      );
      const clean = (deps.cleanAIResponse || require('./aiService').cleanAIResponse)(raw);
      text = clip(clean, 3500) || null;
    } catch (err) {
      console.warn('[TMT StaffFeedback] EkoAI hatası, özet şablonu kullanılıyor:', err.message);
    }
    if (!text) text = fallbackText(ctx);

    const user = await client.users.fetch(staffId).catch(() => null);
    if (!user) return { sent: false, reason: 'user_not_found' };

    const embed = {
      color: ctx.ortalama >= 4 ? 0x2ecc71 : ctx.ortalama >= 3 ? 0xf1c40f : 0xe67e22,
      title: '🤖 EkoAI · Kullanıcılar seni nasıl değerlendirdi?',
      description:
        `Son **${ctx.degerlendirmeSayisi}** değerlendirmende ortalama puanın: **${ctx.ortalama}/5** ` +
        `${'⭐'.repeat(Math.round(ctx.ortalama))}\n\n${text}`,
      footer: { text: 'TMT · Yorumlar isimsiz özetlenmiştir. Her 5 yeni değerlendirmede bir gönderilir.' },
      timestamp: new Date().toISOString(),
    };

    const dm = await user.send({ embeds: [embed] }).catch((err) => {
      console.warn(`[TMT StaffFeedback] DM gönderilemedi (${staffId}):`, err.message);
      return null;
    });

    // DM kapalıysa da tekrar tekrar denemesin diye işaretle; özet log kanalına düşer.
    const now = new Date();
    for (const t of batch) {
      t.staffFeedbackSentAt = now;
      if (typeof t.save === 'function') await t.save();
    }
    try { require('../../models/Store').saveStoreNow(); } catch (_) { /* yoksay */ }

    try {
      const { resolveLogChannel } = require('./ticketLog');
      const ch = await resolveLogChannel(batch[batch.length - 1]);
      if (ch) {
        await ch.send({
          embeds: [{
            color: embed.color,
            title: '🤖 EkoAI yetkili geri bildirimi',
            description: `<@${staffId}> · Son ${ctx.degerlendirmeSayisi} değerlendirme · Ortalama **${ctx.ortalama}/5** · DM: ${dm ? 'gönderildi' : 'gönderilemedi'}\n\n${clip(text, 3000)}`,
            timestamp: now.toISOString(),
          }],
          allowedMentions: { parse: [] },
        }).catch(() => {});
      }
    } catch (_) { /* yoksay */ }

    return { sent: !!dm, count: batch.length };
  } finally {
    locks.delete(staffId);
  }
}

module.exports = { onTmtRating, pendingRatingsFor, buildContext, FEEDBACK_BATCH_SIZE };
