'use strict';

/**
 * Kayıtlı mesaj ID'si kaybolduğunda (veri geri yükleme, yeni sunucu, çoklu örnek) panelleri
 * her açılışta silip yeniden göndermek yerine kanalda zaten duran bot panelini bulup kullanır.
 * Bulunan en yeni bot mesajını döndürür; botun diğer (çift) mesajlarını siler.
 */
async function findExistingBotPanel(channel, { limit = 30, match } = {}) {
  const botId = channel.client.user.id;
  const recent = await channel.messages.fetch({ limit }).catch(() => null);
  if (!recent) return null;
  const own = [...recent.values()]
    .filter((m) => m.author.id === botId && (!match || match(m)))
    .sort((a, b) => b.createdTimestamp - a.createdTimestamp);
  if (!own.length) return null;
  const [keep, ...dupes] = own;
  for (const m of dupes) await m.delete().catch(() => {});
  return keep;
}

module.exports = { findExistingBotPanel };
