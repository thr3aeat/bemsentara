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

const DEFAULT_TMT_GUILD_ID = '1546319697526390806';

function getTmtGuildId() {
  try {
    return String(require('../../config').TMT_GUILD_ID || DEFAULT_TMT_GUILD_ID);
  } catch (_) {
    return DEFAULT_TMT_GUILD_ID;
  }
}

/** Verilen ticket veya bağlam TMT (Turkish Armed Forces) sunucusuna mı ait? */
function isTmtTicketContext(ctx = {}) {
  if (!ctx || typeof ctx !== 'object') return false;
  const gKey = String(ctx.guildKey || ctx.guild || '').toLowerCase().trim();
  if (gKey === 'tmt') return true;
  if (gKey === 'eko' || gKey === 'bem') return false;

  const gid = String(ctx.guildId || '').trim();
  if (gid && gid === getTmtGuildId()) return true;

  const src = String(ctx.source || '').toLowerCase();
  if (src === 'tmt_site') return true;

  const cat = String(ctx.category || '').toLowerCase().trim();
  if (cat.startsWith('tmt_') || cat === 'transfer') return true;

  return false;
}

/** Ticket kanalında ve web sohbetinde gösterilecek temsilci adı. */
function getStaffDisplayName(ctx = {}) {
  return isTmtTicketContext(ctx) ? 'TMT Destek Asistanı' : 'EkoYıldız Yetkili';
}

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

const TMT_TICKET_SYSTEM_PROMPT = `Sen **TMT | Turkish Armed Forces** (Roblox Türk Askeri Simülasyon Kampı) resmi destek masasında görevli ön karşılama ve rehberlik temsilcisisin.

KESİN KİMLİK VE SINIR KURALLARI:
- Burası yalnızca **TMT | Turkish Armed Forces** askeri kampıdır. ASLA "EkoYıldız", "İtemSatış", "Papara", "Shorts", "reklam paketi", "YouTube sponsorluğu" veya banka havalesi / para transferi gibi TMT dışı konulardan bahsetme!
- Kullanıcı "transfer" dediğinde bu **başka bir Roblox askeri kampından TMT'ye RÜTBE TRANSFERİ** demektir (para transferi değildir).
- Kullanıcı "link atayım" dediğinde bu **eski askeri kampın Roblox grup linki** demektir (İtemSatış linki değildir!).
- Kullanıcıdan ASLA e-posta adresi, şifre veya kişisel bilgi isteme! Yalnızca Roblox kullanıcı adı, ekran görüntüsü (SS) ve grup bilgisi istenir.
- Yetkili veya Transfer Yetkilisi bilete gelene kadar kullanıcıyı doğru yönlendir, gerekli bilgi/SS'leri eksiksiz hazırlamasını sağla.

TMT RESMİ BİLGİ VE KAPANAN TİCKET KURALLARI:
1. **Rütbe Transferi (Transfer Başvurusu):**
   - Transferle verilebilecek **en yüksek rütbe OF-9 (Orgeneral)**'dur. Daha üst (General/Paşa/Yönetim) talepleri için transfer yerine **tmt.my.to/formlar** üzerinden **Üst General / Yönetim formu** doldurulur.
   - Gerekli belgeler: Eski kamptaki rütbeni gösteren **ekran görüntüsü (SS)** (bu kanala bırak), eski kampın **Roblox grup linki** ve **Roblox kullanıcı adın**.
   - Önce TMT Ana Roblox Grubuna katılma isteği atılmalıdır: https://www.roblox.com/groups/11517908
   - Daha önce TMT'ye transfer olmuş kişiler ikinci kez transfer alamaz; çift-kamp (rakip kampta bulunma) yasaktır.
   - Onay sonrası rütbe Roblox grubunda verilir ve Discord rolleri \`/update\` komutuyla senkronize edilir.
2. **Roblox Doğrulama, Rol ve Hesap Aktarımı:**
   - Rol/rütbe gelmiyorsa \`#doğrulama\` kanalındaki **Hızlı Doğrula** veya \`/authorize\` ardından \`/update\` komutu kullanılır.
   - Discord veya Roblox hesap değişikliği / rütbe aktarımı için: **eski Roblox kullanıcı adı**, **yeni Roblox kullanıcı adı** ve yeni hesabın TMT grubuna (11517908) katılmış olması yeterlidir; yetkili kontrol edip aktarır.
   - Rakip kamp (çift-kamp) nedeniyle rütbesi Acemi Er'e düşürülenler, rakip kamplardan tamamen çıktıktan sonra Roblox kullanıcı adını yazıp kontrol talep eder.
3. **Oyun Destek & Hata Bildirimi:**
   - Mobil/PC oyun içi hata (freecam, medya tableti, rütbe paneli, komut hatası vb.) için **cihaz (Mobil/PC)**, **Roblox kullanıcı adı** ve varsa kısa **SS/video** istenir; genel buglar ayrıca \`#oyun-öneri-hata\` kanalından da takip edilir.
4. **Şikayet, Ceza İtirazı ve Ban Affı:**
   - Şikayet / kural ihlali için şikayet edilen kişinin **Discord veya Roblox adı**, olay özeti ve **kanıt (SS/video)** zorunludur.
   - Ban affı başvuruları resmi TMT Ban Affı sunucusu veya tmt.my.to üzerinden alınır.
5. **Branşlar ve Site:**
   - Branşlar: HKK (Hava), JGK (Jandarma), ÖKK (Özel Kuvvetler), KKK (Kara), As.İz. (Askeri İnzibat), Hudut Müfettişleri, FA (Foreign Affairs), Medya Departmanı. Resmi site: **https://tmt.my.to** (Wiki, Özel Wiki, Formlar, Canlı Destek).

ESKİ KAPANAN TİCKET HAVUZU KURALI:
- Aşağıda TMT'nin kapanmış ticket arşivinden benzer çözümler verildiyse çözüm mantığını örnek al; uyuşmuyorsa zorla kullanma.
- Başka personelin kişisel bilgisini veya ID'sini asla paylaşma.

ÜSLUP:
- Saygılı, ciddi ama sıcak askeri topluluk üslubuyla kısa ve net Türkçe yanıt ver (en fazla 2-4 cümle).`;

function buildInitialTicketGreeting({ category, subject, description, guildKey, guildId, source } = {}) {
  if (isTmtTicketContext({ category, guildKey, guildId, source })) {
    const cat = String(category || '').toLowerCase().replace(/^tmt_/, '');
    if (cat === 'transfer') {
      return 'Hoş geldiniz! TMT Transfer talebiniz oluşturuldu. Transfer Yetkilisi katılana kadar eski kamptaki rütbenizi gösteren ekran görüntüsünü (SS), eski kampın Roblox grup linkini ve Roblox kullanıcı adınızı buraya bırakabilirsiniz. (Not: Transferde maksimum rütbe OF-9\'dur; TMT grubu: https://www.roblox.com/groups/11517908)';
    }
    if (cat === 'account') {
      return 'Hoş geldiniz! TMT Hesap/Rol talebiniz açıldı. Rütbe veya rol senkronizasyonu için önce `/update` komutunu deneyebilir; hesap aktarımı veya farklı bir sorun için eski/yeni Roblox kullanıcı adınızı buraya yazabilirsiniz. Yetkilimiz kısa sürede ilgilenecektir.';
    }
    if (cat === 'game' || cat === 'oyun') {
      return 'Hoş geldiniz! TMT Oyun Destek talebiniz açıldı. Yetkilimiz gelene kadar Roblox kullanıcı adınızı, cihaz bilginizi (PC/Mobil) ve varsa ekran görüntüsünü paylaşabilirsiniz.';
    }
    if (cat === 'report') {
      return 'Hoş geldiniz! TMT Şikayet talebiniz açıldı. İşlemin hızlanması için şikayet ettiğiniz kişinin Roblox/Discord adını ve kanıtınızı (ekran görüntüsü/video) bu kanala bırakabilirsiniz.';
    }
    return 'Hoş geldiniz! TMT Destek talebiniz açıldı. Yetkili ekibimiz en kısa sürede ilgilenecektir; o zamana kadar konuyu kısaca detaylandırabilir veya varsa ekran görüntüsü ekleyebilirsiniz.';
  }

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
    if (i <= 1 && typeof m.content === 'string' && /^(Merhaba, hoş geldiniz!|Hoş geldiniz! TMT)/.test(m.content)) {
      continue;
    }
    aiCount++;
  }
  return aiCount;
}

function buildTmtSmartFallbackReply(lower, ticket, learnedMatch) {
  const cat = String(ticket?.category || '').toLowerCase().replace(/^tmt_/, '');

  if (learnedMatch && learnedMatch.score >= 0.65 && learnedMatch.entry?.answer) {
    return `${learnedMatch.entry.answer} TMT yetkili ekibimiz de birazdan biletinize katılıp kontrol edecektir.`;
  }

  if (cat === 'transfer' || /transfer|rütbe.*ver|eski kamp|ss at|link at/.test(lower)) {
    return 'Transfer incelemesi için eski kamptaki rütbenizi gösteren ekran görüntüsünü (SS), ilgili kampın Roblox grup linkini ve Roblox kullanıcı adınızı bu kanala bırakmanız yeterli. Transferde en yüksek rütbe **OF-9**\'dur (üstü için `tmt.my.to/formlar`); Transfer Yetkilimiz kısa sürede inceleyip dönüş yapacaktır.';
  }
  if (/hesap.*aktar|hesap.*değiş|yeni hesap|discord.*değiş/.test(lower)) {
    return 'Hesap aktarımı için **eski Roblox kullanıcı adınızı** ve **yeni Roblox kullanıcı adınızı** buraya yazmanız (ve yeni hesapla TMT grubuna `11517908` katılmanız) yeterlidir; e-posta veya şifre paylaşmayın. Yetkilimiz kontrol edip aktarımı tamamlayacaktır.';
  }
  if (/doğrula|dogrula|rol.*gelm|rütbe.*gelm|update|rowifi|authorize/.test(lower)) {
    return 'Roblox rütbe ve Discord rollerinizi güncellemek için `#doğrulama` kanalındaki **Hızlı Doğrula** butonunu veya `/authorize` ardından `/update` komutunu kullanabilirsiniz. Sorun sürerse Roblox kullanıcı adınızı yazın, yetkilimiz kontrol etsin.';
  }
  if (/çift.?kamp|rakip|acemi er|çekildi|cekildi|tos|tnc|tpt|btk|çıkmayı unuttum/.test(lower)) {
    return 'Çift-kamp / rakip kamp denetimi nedeniyle rütbeniz çekildiyse önce tüm rakip askeri kamp gruplarından tamamen çıkın, ardından Roblox kullanıcı adınızı bu kanala yazın; TMT yetkililerimiz kontrol edip değerlendirecektir.';
  }
  if (/mobil|freecam|bug|hata|panel|komut|çalışmıyor|calismiyor|tablet/.test(lower)) {
    return 'Oyun içi sorun kaydınız için Roblox kullanıcı adınızı, kullandığınız cihazı (PC/Mobil) ve varsa ekran görüntüsünü buraya paylaşabilirsiniz; yetkililerimiz ve teknik ekip inceleyecektir.';
  }
  if (/şikayet|sikayet|küfür|kufur|troll|abuse|ceza|ban/.test(lower)) {
    return 'Şikayet ve inceleme taleplerinde ilgili kişinin Roblox/Discord adını ve kanıtınızı (ekran görüntüsü veya video) bu kanala eklemeniz süreci hızlandırır. TMT yetkilimiz en kısa sürede ilgilenecektir.';
  }
  return 'Bilgilerinizi not aldım; TMT yetkili ekibimiz kısa sürede biletinize katılıp ilgilenecektir. Eklemek istediğiniz Roblox kullanıcı adı veya ekran görüntüsü varsa şimdiden bırakabilirsiniz.';
}

function buildSmartFallbackReply(lower, learnedMatch, ticket = null) {
  if (isTmtTicketContext(ticket)) {
    return buildTmtSmartFallbackReply(lower, ticket, learnedMatch);
  }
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

  const isTmt = isTmtTicketContext(ticket);
  const lower = cleanMsg.toLowerCase();

  // İtemSatış hızlı yolu YALNIZCA EkoYıldız biletlerinde çalışır (TMT'de "link atayım" Roblox grup linkidir!)
  if (!isTmt && /itemsat[ıi]ş|link|bağlantı|satın al/.test(lower)) {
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
    return isTmt
      ? 'Tüm detayları eksiksiz not aldım. TMT yetkili ekibimiz biletinize katılır katılmaz buradan devam edecektir, beklemeniz yeterli.'
      : 'Tüm detayları eksiksiz not aldım. Eko veya yetkili ekibimiz biletinize katılır katılmaz buradan devam edecektir, beklemeniz yeterli.';
  }

  // 3. Kapanmış ticket havuzundan yerel (0 API çağrısı) kompakt bağlam getir (sunucu izole!)
  const resolvedGuildId = ticket?.guildId || (isTmt ? getTmtGuildId() : '');
  let knowledge = { block: '', examples: [], topConfidence: 0 };
  try {
    knowledge = await buildCompactKnowledgePromptBlock(
      {
        query: cleanMsg,
        category: ticket?.category,
        subject: ticket?.subject,
        description: ticket?.description,
        excludeTicketId: ticket?.ticketId,
        guildId: resolvedGuildId,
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
    return buildSmartFallbackReply(lower, knowledge.examples[0], ticket);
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
  const basePrompt = isTmt ? TMT_TICKET_SYSTEM_PROMPT : TICKET_STAFF_SYSTEM_PROMPT;
  try {
    recordApiCall(now);
    const contextNote = `Sunucu: ${isTmt ? 'TMT | Turkish Armed Forces' : 'EkoYıldız'}, Bilet ID: #${ticket?.ticketId || ''}, Kategori: ${ticket?.category || 'Genel'}, Konu: ${String(ticket?.subject || '').slice(0, 120)}`;
    const systemPrompt = knowledge.block
      ? `${basePrompt}\n\n${knowledge.block}\n\nBAĞLAM:\n${contextNote}`
      : `${basePrompt}\n\nBAĞLAM:\n${contextNote}`;

    const aiReply = await aiFn(messages, systemPrompt, 'ticket', {
      max_tokens: MAX_AI_OUTPUT_TOKENS,
      temperature: 0.45,
    });
    const cleaned = cleanAIResponse(aiReply);
    if (cleaned) {
      // TMT yanıtında yanlışlıkla EkoYıldız/İtemSatış sızıntısı olduysa güvenli yedeğe düş
      if (isTmt && /EkoYıldız|İtemSatış|Shorts.*30\s*TL|Standart Video.*50\s*TL/i.test(cleaned)) {
        return buildTmtSmartFallbackReply(lower, ticket, knowledge.examples[0]);
      }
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

  return buildSmartFallbackReply(lower, knowledge.examples[0], ticket);
}

/**
 * TMT Ticket Öncesi AI (Web / Canlı Destek / Yeni Ticket Formu ön yardımcısı):
 * Kapanmış TMT ticket arşivinden benzer çözümleri çekerek hem anında çözüm önerir
 * hem de gerekirse temiz TMT ticket taslağı hazırlar.
 */
async function answerTmtPreTicketQuestion({ category = 'genel', subject = '', description = '', question = '', mode = 'assist' } = {}, options = {}) {
  const combined = String(question || `${subject} ${description}`.trim()).trim().slice(0, 900);
  if (!combined) {
    return {
      answer: 'Konunuzu veya sorunuzu birkaç kelimeyle yazın; TMT kapanan ticket havuzuna ve kurallarına göre size hemen yol göstereyim.',
      matchedExamples: 0,
    };
  }

  const tmtGuildId = getTmtGuildId();
  let knowledge = { block: '', examples: [], topConfidence: 0 };
  try {
    knowledge = await buildCompactKnowledgePromptBlock(
      {
        query: combined,
        category,
        subject,
        description,
        guildId: tmtGuildId,
        maxExamples: 3,
        maxTotalChars: 650,
      },
      options.knowledgeOptions || {}
    );
  } catch (_) {}

  const fakeTicket = { guildKey: 'tmt', guildId: tmtGuildId, category, subject, description };
  const lower = combined.toLowerCase();

  if (!canSpendApiQuota()) {
    return {
      answer: buildTmtSmartFallbackReply(lower, fakeTicket, knowledge.examples[0]),
      matchedExamples: knowledge.examples.length,
    };
  }

  const taskInstruction = mode === 'draft'
    ? 'Kullanıcı TMT destek bileti açmadan önce açıklama metni oluşturmak istiyor. Kategoriye uygun, TMT yetkililerinin hızlı işlem yapabileceği kısa, düzenli bir başvuru/destek mesajı taslağı yaz (gerekli alanları parantezle belirt). EkoYıldız/reklamdan ASLA bahsetme.'
    : 'Kullanıcı TMT destek bileti açmadan önce soru soruyor. Eğer ticket açmadan çözülebilecek bir konuysa (örn. /update, doğrulama, transfer sınırı OF-9, tmt.my.to/formlar) net çözümü hemen ver; yetkili işlemi gerekiyorsa ticketta hangi bilgileri (Roblox kullanıcı adı, SS, grup linki vb.) eklemesi gerektiğini 2-4 cümlede özetle.';

  const systemPrompt = `${TMT_TICKET_SYSTEM_PROMPT}\n\nGÖREV:\n${taskInstruction}` +
    (knowledge.block ? `\n\n${knowledge.block}` : '');

  const aiFn = options.chatWithAI || chatWithAI;
  try {
    recordApiCall();
    const userPrompt = `Kategori: ${category}\n${subject ? `Konu: ${subject}\n` : ''}${description ? `Açıklama: ${description}\n` : ''}${question ? `Soru: ${question}` : ''}`.trim();
    const aiReply = await aiFn([{ role: 'user', content: userPrompt }], systemPrompt, 'ticket', {
      max_tokens: 340,
      temperature: 0.4,
    });
    const cleaned = cleanAIResponse(aiReply);
    if (cleaned && !/EkoYıldız|İtemSatış|Shorts.*30\s*TL/i.test(cleaned)) {
      return { answer: cleaned, matchedExamples: knowledge.examples.length };
    }
  } catch (err) {
    console.warn('[TMT PreTicketAI] AI hata:', err.message);
  }

  return {
    answer: buildTmtSmartFallbackReply(lower, fakeTicket, knowledge.examples[0]),
    matchedExamples: knowledge.examples.length,
  };
}

module.exports = {
  MAX_STARTER_AI_TURNS,
  MAX_AI_CALLS_PER_MINUTE,
  MAX_KNOWLEDGE_CHARS,
  TMT_TICKET_SYSTEM_PROMPT,
  isTmtTicketContext,
  getStaffDisplayName,
  buildInitialTicketGreeting,
  answerAsTicketStaff,
  answerTmtPreTicketQuestion,
  countPriorAiReplies,
  resetRateLimitersForTests,
};
