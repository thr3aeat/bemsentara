'use strict';

/**
 * TMT genel sohbette selamlara karşılık verir.
 * "sa" → "Aleyküm selam", "selam/merhaba" → selam, "günaydın / iyi geceler" → aynısıyla karşılık.
 * Spam olmasın diye kişi başı 10 dk, kanal başı 4 sn bekleme uygulanır.
 */

const config = require('../../config');

const CHANNEL_IDS = String(process.env.TMT_GREET_CHANNELS || '1579259761952559134')
  .split(',').map((s) => s.trim()).filter(Boolean);
const USER_COOLDOWN_MS = 10 * 60 * 1000;
const CHANNEL_COOLDOWN_MS = 4 * 1000;

const lastUser = new Map();
let lastChannelAt = 0;

const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];

function normalize(text) {
  return String(text || '')
    .toLocaleLowerCase('tr-TR')
    .replace(/<a?:\w+:\d+>/g, ' ') // özel emojiler
    .replace(/[.,!?¿¡'"`~*_()\-:;]+/g, ' ')
    .replace(/(.)\1{2,}/g, '$1$1') // "selaaaam" → "selaam"
    .replace(/\s+/g, ' ')
    .trim();
}

/** Mesajın türünü bul; yalnızca kısa, selam ağırlıklı mesajlara yanıt verilir. */
function classify(raw) {
  const t = normalize(raw);
  if (!t || t.length > 40) return null;
  const words = t.split(' ');
  if (words.length > 5) return null;
  const has = (re) => re.test(t);

  if (has(/^(sa|s a|sea|slm ün aleyküm|selamün ?aleyküm|selamun ?aleykum|selamın ?aleyküm|selamunaleyküm)(\s|$)/)) return 'sa';
  if (has(/^(as|a s|aleyküm ?selam|aleykum ?selam|ve aleyküm)(\s|$)/)) return null; // birine verilen karşılık
  if (has(/^(günaydın|gunaydin|günaydınlar|gm)(\s|$)/)) return 'sabah';
  if (has(/^(iyi geceler|ii geceler|iyi geceler herkese|gn)(\s|$)/)) return 'gece';
  if (has(/^(iyi akşamlar|iyi aksamlar|ii akşamlar)(\s|$)/)) return 'aksam';
  if (has(/^(selam|selamlar|slm|slmlar|selaam|merhaba|merhabalar|mrb|mrhb|hey|heyy|hi|hello|hola)(\s|$)/)) return 'selam';
  return null;
}

function replyFor(kind, mention) {
  switch (kind) {
    case 'sa': return pick([
      `Aleyküm selam ${mention}, hoş geldin! 🫡`,
      `Ve aleyküm selam ${mention}! Nasılsın? 👋`,
      `Aleyküm selam ${mention}, TMT'ye hoş geldin! 🎖️`,
    ]);
    case 'sabah': return pick([
      `Günaydın ${mention}! ☀️ Güzel bir gün olsun.`,
      `Günaydın ${mention}, kahvaltı yapıldı mı? ☕`,
    ]);
    case 'gece': return pick([
      `İyi geceler ${mention}, tatlı rüyalar! 🌙`,
      `İyi geceler ${mention}! Yarın görüşürüz 🌙`,
    ]);
    case 'aksam': return `İyi akşamlar ${mention}! 🌆`;
    default: return pick([
      `Selam ${mention}! 👋`,
      `Selam ${mention}, hoş geldin! 🫡`,
      `Merhaba ${mention}! Nasılsın? 😊`,
    ]);
  }
}

async function handleTmtGreeting(message) {
  if (!message.guild || message.author?.bot || message.webhookId) return false;
  if (message.guild.id !== config.TMT_GUILD_ID) return false;
  if (!CHANNEL_IDS.includes(message.channel?.id)) return false;
  if (message.reference?.messageId) return false; // birine yanıt veriyorsa karışma

  const kind = classify(message.content);
  if (!kind) return false;

  const now = Date.now();
  if (now - (lastUser.get(message.author.id) || 0) < USER_COOLDOWN_MS) return false;
  if (now - lastChannelAt < CHANNEL_COOLDOWN_MS) return false;
  lastUser.set(message.author.id, now);
  lastChannelAt = now;
  if (lastUser.size > 5000) {
    for (const [id, at] of lastUser) if (now - at > USER_COOLDOWN_MS) lastUser.delete(id);
  }

  await message.reply({
    content: replyFor(kind, `<@${message.author.id}>`),
    allowedMentions: { users: [message.author.id], repliedUser: false },
  }).catch(() => {});
  return false; // diğer işleyiciler (seviye, istatistik vb.) çalışmaya devam etsin
}

module.exports = { handleTmtGreeting, classify };
