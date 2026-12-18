'use strict';

const { chatWithAI, cleanAIResponse } = require('../../bot/services/aiService');
const {
  buildCompactKnowledgePromptBlock,
  normalizeTr,
} = require('./ticketKnowledgeTrainer');

// ── Tasarruf ve Limit Koruma Sabitleri ───────────────────────────────────────
const MAX_STARTER_AI_TURNS = Number(process.env.EKOAI_STARTER_MAX_TURNS) || 8;
const MAX_AI_CALLS_PER_MINUTE = Number(process.env.EKOAI_STARTER_MAX_RPM) || 12;
const MAX_HISTORY_MESSAGES = 6;
const MAX_HISTORY_MSG_CHARS = 450;
const MAX_KNOWLEDGE_EXAMPLES = 3;
const MAX_KNOWLEDGE_CHARS = 650;
const MAX_AI_OUTPUT_TOKENS = 300;
const DUPLICATE_MSG_WINDOW_MS = 25 * 1000;

// Bellek içi hız sınırı ve tekrar mesaj önbelleği
const recentApiCallTimestamps = [];
const recentReplyCache = new Map(); // ticketId -> { normMsg, reply, at }

const TICKET_STAFF_SYSTEM_PROMPT = `Sen EkoYıldız destek ve reklam masasında görevli gerçek bir yetkili temsilcisin (Eko gelene kadar biletle birebir sen ilgileniyorsun).

ÇOK ÖNEMLİ KİMLİK KURALI:
- Kullanıcıyla GERÇEK BİR YETKİLİYMİŞ GİBİ konuş. Asla "ben bir yapay zekâyım", "ben bir botum" veya "AI asistanıyım" DEME.
- Doğal, samimi, güven veren, çözüm odaklı bir yetkili gibi yanıt ver.
- Eko (kurucu/ana yetkili) bilete gelip bizzat yazana kadar tüm soruları yanıtla, detayları netleştir ve kullanıcıyı bekletmeden ilgilen.

İTEMSATIŞ LİNKİ VE ÖDEME KURALI:
- Kullanıcı İtemSatış linkini, satın alma bağlantısını veya ödeme linkini sorduğunda:
  "İtemSatış linkinde sizi biraz bekleteceğiz; Eko bizzat biletinize gelip size özel sipariş bağlantısını paylaşacak. O gelene kadar aklınızdaki diğer tüm detayları benimle konuşabilirsiniz." şeklinde nazikçe bilgi ver.
- Papara ile 0 TL komisyonlu ödeme veya Robux (2x değer: 1 TL = 100 Robux, Shorts en az 3.000 Robux) seçeneği hakkında net bilgi verebilirsin.

GÜNCEL PAKET VE FİYATLAR:
- Shorts & Hızlı Tanıtım: 30 TL / 3.000 Robux (Discord duyurusu eklenemez)
- Standart Uzun Video: 50 TL / 5.000 Robux (Discord duyurusu +110 TL / +11.000 Robux)
- Sesli Mid-Roll (Önerilen): 100 TL / 10.000 Robux (Discord duyurusu +80 TL / +8.000 Robux)
- Gold Kombin: 350 TL / 35.000 Robux
- Mega Etkileşim: 500 TL / 50.000 Robux
- Çekilişli VIP: 670 TL / 67.000 Robux

ESKİ TİCKET BİLGİ KURALI:
- Aşağıda geçmiş çözülmüş ticket örnekleri verilirse, mevcut soruyla gerçekten uyuşuyorsa çözüm mantığını ve üslubunu örnek al; uyuşmuyorsa zorla kullanma.
- Başka kullanıcıların kişisel bilgilerini, ID'lerini veya özel bağlantılarını asla paylaşma.

ÜSLUP:
- Kısa, net, saygılı Türkçe kullan. Gereksiz uzatma yapma (en fazla 2-3 cümle).`;

function buildInitialTicketGreeting({ category, subject, description }) {
  const combined = `${category || ''} ${subject || ''} ${description || ''}`.toLowerCase();
  const isOrderOrReklam = category === 'reklam' || /itemsatış|itemsatis|reklam|paket|satın|odeme|ödeme|robux/.test(combined);

  if (isOrderOrReklam) {
    return 'Merhaba, hoş geldiniz! Talebinizi aldık ve bilet kanalınız açıldı. İtemSatış linkinde sizi biraz bekleteceğiz; Eko bizzat biletinize gelip bağlantıyı iletecek. O gelene kadar paket detayları, yayın tarihi veya aklınızdaki tüm sorular için benimle buradan konuşabilirsiniz.';
  }
  return 'Merhaba, hoş geldiniz! Destek biletiniz ve kanalınız açıldı. Eko biletinize gelip yazana kadar sizinle ben ilgileniyorum; konuyu biraz daha detaylandırmak isterseniz buradan yazabilirsiniz.';
}

function canSpendApiQuota(now = Date.now()) {
  const cutoff = now - 60 * 1000;
  while (recentApiCallTimestamps.length && recentApiCallTimestamps[0] < cutoff) {
    recentApiCallTimestamps.shift();
  }
  return recentApiCallTimestamps.length < MAX_AI_CALLS_PER_MINUTE;
}

function recordApiCall(now = Date.now()) {
  recentApiCallTimestamps.push(now);
}

function countPriorAiReplies(ticket) {
  if (!Array.isArray(ticket?.messages)) return 0;
  let aiCount = 0;
  for (let i = 0; i < ticket.messages.length; i++) {
    const m = ticket.messages[i];
    if (!m || m.sender !== 'ekoai') continue;
    // İlk otomatik karşılama mesajını sohbet turu sayma
    if (i <= 1 && typeof m.content === 'string' && m.content.startsWith('Merhaba, hoş geldiniz!')) {
      continue;
    }
    aiCount++;
  }
  return aiCount;
}

function buildSmartFallbackReply(lower, learnedMatch) {
  if (/fiyat|ücret|kaç|robux|tl/.test(lower)) {
    return 'Paketlerimiz Shorts 30 TL (3.000 Robux), Standart Video 50 TL (5.000 Robux), Sesli Mid-Roll 100 TL (10.000 Robux), Gold 350 TL (35.000 Robux) ve Mega 500 TL (50.000 Robux) olarak ilerliyor. Hangi paketi düşünüyorsanız detayları netleştirebiliriz; Eko da birazdan biletinize katılacaktır.';
  }
  if (learnedMatch && learnedMatch.score >= 0.72 && learnedMatch.entry?.answer) {
    return `${learnedMatch.entry.answer} Eko veya yetkili ekibimiz de birazdan biletinize katılıp kontrol edecektir.`;
  }
  return 'Mesajınızı not aldım, Eko biletinize gelene kadar buradayım. Eklemek istediğiniz başka bir detay varsa paylaşabilirsiniz.';
}

function resetRateLimitersForTests() {
  recentApiCallTimestamps.length = 0;
  recentReplyCache.clear();
}

async function answerAsTicketStaff({ ticket, userMessage }, options = {}) {
  const cleanMsg = String(userMessage || '').trim().slice(0, 800);
  if (!cleanMsg) return 'Mesajınızı aldım, nasıl yardımcı olabilirim?';

  const lower = cleanMsg.toLowerCase();
  if (/itemsat[ıi]ş|link|bağlantı|satın al/.test(lower)) {
    return 'İtemSatış linkinde sizi biraz bekleteceğiz; Eko bizzat biletinize gelip size özel bağlantıyı paylaşacak. O gelene kadar reklam metniniz, tarih tercihiniz veya başka bir sorunuz varsa benimle konuşabilirsiniz.';
  }

  // 1. Kısa sürede aynı mesaj tekrarı -> 0 API token (önbellekten dön)
  const ticketKey = ticket?.ticketId ? String(ticket.ticketId) : null;
  const normMsg = normalizeTr(cleanMsg).replace(/\s+/g, ' ').trim();
  const now = Date.now();
  if (ticketKey && normMsg) {
    const prev = recentReplyCache.get(ticketKey);
    if (prev && prev.normMsg === normMsg && now - prev.at < DUPLICATE_MSG_WINDOW_MS) {
      return prev.reply;
    }
  }

  // 2. Bilet başına başlangıç AI tur limiti -> sonsuz token harcamasını önle
  const maxTurns = options.maxTurns ?? MAX_STARTER_AI_TURNS;
  if (countPriorAiReplies(ticket) >= maxTurns) {
    return 'Tüm detayları eksiksiz not aldım. Eko veya yetkili ekibimiz biletinize katılır katılmaz buradan devam edecektir, beklemeniz yeterli.';
  }

  // 3. Eski ticketlerden yerel (0 API çağrısı) kompakt bağlam getir (en fazla 3 örnek / 650 krk)
  let knowledge = { block: '', examples: [], topConfidence: 0 };
  try {
    knowledge = await buildCompactKnowledgePromptBlock(
      {
        query: cleanMsg,
        category: ticket?.category,
        subject: ticket?.subject,
        description: ticket?.description,
        excludeTicketId: ticket?.ticketId,
        guildId: ticket?.guildId,
        maxExamples: MAX_KNOWLEDGE_EXAMPLES,
        maxTotalChars: MAX_KNOWLEDGE_CHARS,
      },
      options.knowledgeOptions || {}
    );
  } catch (kErr) {
    console.warn('[TicketStaffAI] Bilgi tabanı okuma uyarısı:', kErr.message);
  }

  // 4. Dakikalık yumuşak AI kota koruması (rate-limit taşmasını önle)
  if (!canSpendApiQuota(now)) {
    return buildSmartFallbackReply(lower, knowledge.examples[0]);
  }

  // 5. Tasarruflu konuşma geçmişi (son 6 mesaj, her biri max 450 karakter)
  const history = Array.isArray(ticket?.messages) ? ticket.messages.slice(-MAX_HISTORY_MESSAGES) : [];
  const messages = [];
  for (const m of history) {
    if (!m || !m.content) continue;
    messages.push({
      role: m.sender === 'user' ? 'user' : 'assistant',
      content: String(m.content).slice(0, MAX_HISTORY_MSG_CHARS),
    });
  }
  if (!messages.length || messages[messages.length - 1].content !== cleanMsg) {
    messages.push({ role: 'user', content: cleanMsg });
  }

  const aiFn = options.chatWithAI || chatWithAI;
  try {
    recordApiCall(now);
    const contextNote = `Bilet ID: #${ticket?.ticketId || ''}, Kategori: ${ticket?.category || 'Genel'}, Konu: ${String(ticket?.subject || '').slice(0, 120)}`;
    const systemPrompt = knowledge.block
      ? `${TICKET_STAFF_SYSTEM_PROMPT}\n\n${knowledge.block}\n\nBAĞLAM:\n${contextNote}`
      : `${TICKET_STAFF_SYSTEM_PROMPT}\n\nBAĞLAM:\n${contextNote}`;

    const aiReply = await aiFn(messages, systemPrompt, 'ticket', {
      max_tokens: MAX_AI_OUTPUT_TOKENS,
      temperature: 0.5,
    });
    const cleaned = cleanAIResponse(aiReply);
    if (cleaned) {
      if (ticketKey) {
        recentReplyCache.set(ticketKey, { normMsg, reply: cleaned, at: now });
        if (recentReplyCache.size > 200) {
          const oldestKey = recentReplyCache.keys().next().value;
          recentReplyCache.delete(oldestKey);
        }
      }
      return cleaned;
    }
  } catch (err) {
    console.warn('[TicketStaffAI] AI yanıtı alınamadı, yedek yanıt kullanılıyor:', err.message);
  }

  return buildSmartFallbackReply(lower, knowledge.examples[0]);
}

module.exports = {
  MAX_STARTER_AI_TURNS,
  MAX_AI_CALLS_PER_MINUTE,
  MAX_KNOWLEDGE_CHARS,
  buildInitialTicketGreeting,
  answerAsTicketStaff,
  countPriorAiReplies,
  resetRateLimitersForTests,
};
