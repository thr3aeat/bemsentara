const logger = require('../utils/logger');
const { chatWithAI } = require('../../services/aiService');

const WELCOME = "Merhaba! EkoYıldız'ın (Eko) kişisel hesabına hoş geldiniz. Bu hesap, Eko ile görüşme rezervasyonu almak için kullanılır.";

const aiHistories = new Map(); // userId -> Array<{ role, content }>

/** Yapay zeka yokken: "selam" gibi konusuz mesajlardan rezervasyon açma. */
function hasTopic(text) {
  const t = String(text || '').trim().toLocaleLowerCase('tr');
  const rest = t.replace(/(^|[^\p{L}])(selam|slm|merhaba|mrb|sa|as|hey|naber|nasılsın|günaydın|iyi (akşamlar|geceler|günler)|eko|abi|test)(?=$|[^\p{L}])/gu, ' ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  return rest.length >= 8;
}

async function queryGroqAI(userId, username, userMessage) {
  if (!aiHistories.has(userId)) {
    aiHistories.set(userId, []);
  }

  const history = aiHistories.get(userId);

  const isFirst = !history.some((m) => m.role === 'assistant');

  const systemPrompt = `Sen EkoYıldız'ın (Eko) kişisel rezervasyon yapay zeka asistanısın.
Görevin: Eko ile konuşmak isteyen kullanıcıları karşılamak, onlara nazik, samimi ve yardımsever davranmaktır.

${isFirst
    ? `Bu kullanıcının ilk mesajı. Cevabına şu cümleyle başla: "${WELCOME}"`
    : 'Kullanıcıyı daha önce karşıladın; karşılama cümlesini tekrarlama.'}

ÇALIŞMA MANTIĞI:
1. Kullanıcıya ne hakkında görüşmek istediğini (konuyu / nedenini) ve ismini nazikçe sor.
2. Kullanıcı konuyu/nedenini açıkladığında veya Eko ile konuşmak istediğini teyit ettiğinde Eko'ya rezervasyon talebi oluşturacağını söyle.
3. Rezervasyon talebi kesinleştiğinde yanıtının EN SONUNA tam olarak şu formatta etiket ekle:
[RESERVATION:<konu_ozeti>]
Örnek: "Talebinizi aldım! Eko'ya iletiyorum. [RESERVATION:YouTube videosu iş birliği hakkında görüşme]"
Eğer kullanıcı henüz konu belirtmediyse rezervasyon etiketi koyma, sohbeti sürdür.
4. Eko adına söz verme, randevu saati veya Eko hakkında bilgi uydurma. Cevabın en fazla 3 kısa cümle olsun.`;

  history.push({ role: 'user', content: userMessage });

  if (history.length > 10) {
    history.splice(0, history.length - 10);
  }

  let aiReply = null;
  try {
    aiReply = await chatWithAI([...history], systemPrompt, 'ticket', { max_tokens: 500, temperature: 0.4 });
  } catch (err) {
    logger.error('GROQ AI HATA', 'Yapay zeka yanıtı alınamadı:', err.message);
  }

  if (aiReply) {
    history.push({ role: 'assistant', content: aiReply });

    let reservationTopic = null;
    const resMatch = aiReply.match(/\[RESERVATION:(.*?)\]/);
    if (resMatch) {
      reservationTopic = resMatch[1].trim();
    }

    const cleanReply = aiReply.replace(/\[RESERVATION:.*?\]/g, '').trim();
    return { reply: cleanReply, reservationTopic };
  }

  if (!hasTopic(userMessage)) {
    return {
      reply: `${WELCOME}\n\nEko ile hangi konuda görüşmek istediğinizi yazar mısınız?`,
      reservationTopic: null
    };
  }

  const fallbackTopic = userMessage.substring(0, 100);
  return {
    reply: `${WELCOME}\n\nTalebiniz ("${fallbackTopic}") alındı ve Eko'ya iletildi!`,
    reservationTopic: fallbackTopic
  };
}

function clearUserHistory(userId) {
  aiHistories.delete(userId);
}

module.exports = {
  queryGroqAI,
  clearUserHistory
};
