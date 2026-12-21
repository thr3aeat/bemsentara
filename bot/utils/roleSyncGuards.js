"use strict";

// Elle verilen, Roblox rütbesine bağlı olmayan roller: /update ve otomatik senkron bunları asla silmez.
const PROTECTED_ROLE_PATTERN = /^(sm|sınır müfettişleri|hudut müfettişleri) (şef|şefi|lider|lideri)$/u;

function normalizeRoleName(name) {
  return String(name || "")
    .toLocaleLowerCase("tr-TR")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

function isProtectedRole(role) {
  return Boolean(role) && PROTECTED_ROLE_PATTERN.test(normalizeRoleName(role.name));
}

/** Roblox aynı grup için birden çok rol döndürebilir; grup başına en yüksek rütbeyi bırakır. */
function highestMemberships(memberships) {
  const byGroup = new Map();
  for (const m of memberships || []) {
    const current = byGroup.get(m.group.id);
    if (!current || m.role.rank > current.role.rank) byGroup.set(m.group.id, m);
  }
  return [...byGroup.values()];
}

module.exports = { isProtectedRole, highestMemberships };
