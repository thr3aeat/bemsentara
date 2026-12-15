// TMT Roblox Grup Yönetimi — sahiplik çözümleyici.
// Asıl sahip eko'dur (Discord ID 1240705453584023753). Eko Discord'da aktif
// (çevrimiçi / boşta / rahatsız etmeyin) değilse sahip yetkileri yedek sahibe
// (Discord ID 1488566917387129045) geçer. Eko her durumda sahip kalır.

const PRIMARY_OWNER_ID = '1240705453584023753';
const BACKUP_OWNER_ID = '1488566917387129045';
const PRIMARY_OWNER_USERNAME = 'ekoyildiz_';

function getClient() {
  try { return require('../bot/discordClient').getDiscordClient(); } catch (_) { return null; }
}

// Botun gördüğü sunuculardaki presence önbelleğinden eşzamanlı kontrol.
// GuildPresences intent'i açık; çevrimdışı üyelerin presence kaydı ya yoktur ya da 'offline'dır.
function isPrimaryOwnerActive() {
  const client = getClient();
  if (!client || !client.guilds || !client.guilds.cache) return false;
  for (const guild of client.guilds.cache.values()) {
    const presence = guild.presences && guild.presences.cache.get(PRIMARY_OWNER_ID);
    if (presence && presence.status && presence.status !== 'offline') return true;
  }
  return false;
}

function userDiscordId(user) {
  return user ? String(user.discordId || '') : '';
}

function isPrimaryOwner(user) {
  if (!user) return false;
  if (userDiscordId(user) === PRIMARY_OWNER_ID) return true;
  const name = String(user.discordUsername || user.username || '').toLowerCase();
  return name === PRIMARY_OWNER_USERNAME;
}

function isGroupOwner(user) {
  if (!user) return false;
  if (isPrimaryOwner(user)) return true;
  return userDiscordId(user) === BACKUP_OWNER_ID && !isPrimaryOwnerActive();
}

function getActiveOwnerId() {
  return isPrimaryOwnerActive() ? PRIMARY_OWNER_ID : BACKUP_OWNER_ID;
}

module.exports = {
  PRIMARY_OWNER_ID,
  BACKUP_OWNER_ID,
  isPrimaryOwnerActive,
  isPrimaryOwner,
  isGroupOwner,
  getActiveOwnerId,
};
