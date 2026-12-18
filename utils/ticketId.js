const TR_CHAR_MAP = {
  ç: 'c', Ç: 'c',
  ğ: 'g', Ğ: 'g',
  ı: 'i', İ: 'i', I: 'i',
  ö: 'o', Ö: 'o',
  ş: 's', Ş: 's',
  ü: 'u', Ü: 'u',
};

const PLACEHOLDER_USERNAMES = new Set([
  '',
  'bilinmiyor',
  'bilinmeyen',
  'kullanici',
  'unknown',
  'user',
  'anonim',
  'null',
  'undefined',
]);

function generateTicketId() {
  return `TK-${Date.now().toString(36).toUpperCase()}-${Math.random().toString(36).substr(2, 5).toUpperCase()}`;
}

function sanitizeTicketUsername(rawName) {
  if (rawName === null || rawName === undefined) return '';
  return String(rawName)
    .trim()
    .replace(/#\d{4}$/, '')
    .replace(/[çÇğĞıİIöÖşŞüÜ]/g, (ch) => TR_CHAR_MAP[ch] || ch)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32)
    .replace(/-+$/g, '');
}

function isPlaceholderUsername(rawName) {
  const cleaned = sanitizeTicketUsername(rawName);
  return !cleaned || PLACEHOLDER_USERNAMES.has(cleaned);
}

function buildTicketChannelName({
  username,
  userName,
  userTag,
  displayName,
  userId,
  prefix = 'ticket',
} = {}) {
  const cleanPrefix = sanitizeTicketUsername(prefix) || 'ticket';
  const candidates = [username, userName, userTag, displayName];
  let slug = '';

  for (const candidate of candidates) {
    if (!candidate || typeof candidate !== 'string') continue;
    const cleaned = sanitizeTicketUsername(candidate);
    if (!cleaned || PLACEHOLDER_USERNAMES.has(cleaned)) continue;
    // Saf Discord ID yerine gerçek kullanıcı adını tercih et (fallback aşağıda)
    if (/^\d{17,20}$/.test(cleaned)) continue;
    slug = cleaned;
    break;
  }

  if (!slug && userId) {
    const idSlug = String(userId).replace(/[^0-9]/g, '').slice(0, 20);
    if (idSlug) slug = idSlug;
  }

  if (!slug) {
    slug = 'kullanici';
  }

  return `${cleanPrefix}-${slug}`.slice(0, 96).replace(/-+$/g, '');
}

function isLegacyTkChannelName(channelName) {
  return /^(ticket|dm)-tk-/i.test(String(channelName || '').trim());
}

function extractLegacyTicketIdFromChannelName(channelName) {
  const match = String(channelName || '').trim().match(/^(?:ticket|dm)-(tk-[a-z0-9-]+)$/i);
  return match ? match[1].toUpperCase() : null;
}

module.exports = {
  generateTicketId,
  sanitizeTicketUsername,
  isPlaceholderUsername,
  buildTicketChannelName,
  isLegacyTkChannelName,
  extractLegacyTicketIdFromChannelName,
};
