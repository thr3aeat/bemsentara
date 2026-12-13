'use strict';

const DEFAULT_LOGIN_ORIGIN = 'https://eko.hs.vc';

function isBlockedDomain(hostname) {
  const h = String(hostname || '').trim().toLowerCase();
  return h === 'duckdns.org' || h.endsWith('.duckdns.org');
}

function normalizeOrigin(raw) {
  const s = String(raw || '').trim().replace(/\/+$/, '');
  if (!s) return '';
  try {
    const u = new URL(s);
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return '';
    return u.origin;
  } catch (_) {
    return '';
  }
}

function isUsableLoginOrigin(origin, excludedHosts = []) {
  if (!origin) return false;
  try {
    const h = new URL(origin).hostname.toLowerCase();
    if (!h || h === 'localhost' || h === '127.0.0.1') return false;
    if (isBlockedDomain(h)) return false;
    if (excludedHosts.includes(h)) return false;
    return true;
  } catch (_) {
    return false;
  }
}

function resolveLoginOrigin({ env = process.env, baseUrl = '', hosts = ['tmt.my.to'] } = {}) {
  const excluded = (hosts || []).map((h) => String(h || '').trim().toLowerCase()).filter(Boolean);

  const explicit = normalizeOrigin(env.TMT_LOGIN_ORIGIN);
  if (explicit) {
    const h = new URL(explicit).hostname.toLowerCase();
    if (!excluded.includes(h) && !isBlockedDomain(h)) return explicit;
  }

  const fromBase = normalizeOrigin(baseUrl || env.BASE_URL);
  if (isUsableLoginOrigin(fromBase, excluded)) {
    return fromBase;
  }

  const fromRender = normalizeOrigin(env.RENDER_EXTERNAL_URL);
  if (isUsableLoginOrigin(fromRender, excluded)) {
    return fromRender;
  }

  return DEFAULT_LOGIN_ORIGIN;
}

function resolveAuthOriginForRequest({ reqHostname = '', env = process.env, baseUrl = '', hosts = ['tmt.my.to'] } = {}) {
  const reqHost = String(reqHostname || '').trim().toLowerCase();
  const excluded = (hosts || []).map((h) => String(h || '').trim().toLowerCase()).filter(Boolean);
  if (!reqHost || !excluded.includes(reqHost)) {
    return '';
  }
  return resolveLoginOrigin({ env, baseUrl, hosts: excluded });
}

module.exports = {
  DEFAULT_LOGIN_ORIGIN,
  isBlockedDomain,
  normalizeOrigin,
  isUsableLoginOrigin,
  resolveLoginOrigin,
  resolveAuthOriginForRequest,
};
