'use strict';

/**
 * Ticket kanal adı: kullanıcı adına göre ("ticket-kullaniciadi"), aynı adda kanal varsa sonuna sayı eklenir.
 * Kullanıcı adı alınamazsa eski biçime ("ticket-<ticketId>") düşer.
 *
 * Not: Bu dosya 3094f76 commit'inde kullanılmaya başlanmış ama depoya eklenmemişti; eksik modül
 * yüzünden web ticket kanalı açma ve ticket yeniden açma bozuluyordu. Asıl sürüm eklenirse bunun yerine geçer.
 */

function slug(str) {
  return String(str || '')
    .toLocaleLowerCase('tr')
    .replace(/ı/g, 'i').replace(/ğ/g, 'g').replace(/ü/g, 'u').replace(/ş/g, 's').replace(/ö/g, 'o').replace(/ç/g, 'c')
    .normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 80);
}

async function resolveTicketChannelName({ ticket, guild, client } = {}) {
  const fallback = `ticket-${String(ticket?.ticketId || Date.now()).toLowerCase()}`.slice(0, 100);
  try {
    let username = ticket?.username || ticket?.discordUsername || null;
    if (!username && ticket?.userId && client?.users) {
      const u = await client.users.fetch(String(ticket.userId)).catch(() => null);
      username = u?.username || null;
    }
    const base = slug(username);
    if (!base) return fallback;

    let name = `ticket-${base}`;
    const taken = new Set(
      guild?.channels?.cache ? [...guild.channels.cache.values()].map((c) => c.name) : []
    );
    for (let n = 2; taken.has(name) && n < 100; n++) name = `ticket-${base}-${n}`;
    return name.slice(0, 100);
  } catch (_) {
    return fallback;
  }
}

/** Eski kanalları toplu yeniden adlandırma: Discord hız sınırını zorlamamak için şimdilik kapalı. */
async function renameLegacyTicketChannels() {
  return { renamed: 0, skipped: true };
}

module.exports = { resolveTicketChannelName, renameLegacyTicketChannels };
