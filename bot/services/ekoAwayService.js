'use strict';

const { PermissionFlagsBits } = require('discord.js');

// Eko (Kurucu)
const EKO_USER_ID = '1031620522406072350';

// Kapatmak için: EKO_AWAY_ENABLED=false
const isEnabled = () => String(process.env.EKO_AWAY_ENABLED ?? 'true').toLowerCase() !== 'false';

const AWAY_MESSAGE = process.env.EKO_AWAY_MESSAGE ||
  '🌙 **Eko uzun süre aktif olamayacak.** Lütfen Eko\'yu etiketlemeyin; ' +
  'işiniz varsa yetkililere ya da ticket sistemine başvurun.';

// Aynı kişiye kısa sürede tekrar tekrar cevap atıp kanalı doldurmamak için
const USER_COOLDOWN_MS = 60_000;
const lastReply = new Map(); // `${guildId}_${userId}` -> timestamp

function isAllowed(message) {
  if (message.author.id === EKO_USER_ID) return true;
  if (message.guild && message.author.id === message.guild.ownerId) return true;
  return !!message.member?.permissions?.has(PermissionFlagsBits.Administrator);
}

/**
 * Eko etiketlenirse "uzun süre aktif olamayacak" bilgisini verir.
 * Yönetici yetkisi olanlar serbestçe etiketleyebilir, onlara cevap atılmaz.
 * Mesajı yutmaz; diğer işleyiciler çalışmaya devam eder.
 */
async function handleEkoMention(message) {
  if (!isEnabled() || !message?.guild || message.author?.bot) return false;
  if (!message.mentions?.users?.has(EKO_USER_ID)) return false;
  if (isAllowed(message)) return false;

  const key = `${message.guild.id}_${message.author.id}`;
  const now = Date.now();
  if (now - (lastReply.get(key) || 0) < USER_COOLDOWN_MS) return false;
  lastReply.set(key, now);

  await message.reply({
    content: AWAY_MESSAGE,
    allowedMentions: { repliedUser: true, users: [], roles: [], parse: [] }
  }).catch(() => {});
  return true;
}

module.exports = { handleEkoMention, EKO_USER_ID };
