'use strict';

/**
 * TMT Ana Sunucusu (1546319697526390806) Otomatik Çizgi (Ayırıcı) Rol Sistemi.
 *
 * Sunucudaki rol hiyerarşisini canlı olarak okur:
 *  - `▬▬` içeren ayırıcı rolleri otomatik tespit eder.
 *  - Bir üyeye herhangi bir katmandan rol verildiğinde o katmanın başındaki ve sonundaki
 *    ayırıcı çizgi rollerini otomatik verir; o katmandan tüm rolleri alındığında
 *    gereksiz kalan ayırıcı çizgileri otomatik kaldırır.
 */

const config = require('../../config');

const recentSync = new Map(); // memberId -> timestamp (feedback loop engeli)
const COOLDOWN_MS = 2500;

function isDividerRole(role) {
  if (!role || role.managed || role.id === role.guild?.id) return false;
  const n = String(role.name || '').trim();
  return n.includes('▬▬') || /^[-─━_=▬\s]+$/.test(n);
}

/**
 * TMT sunucusundaki rolleri yukarıdan aşağıya ayırıcı çizgilere göre katmanlara böler.
 * Her katman: { roles: Role[], topDivider: Role|null, bottomDivider: Role|null }
 */
function buildSectionsFromGuild(guild, botMaxPos) {
  const sorted = [...guild.roles.cache.values()]
    .filter((r) => r.id !== guild.id && !r.managed && r.position < botMaxPos)
    .sort((a, b) => b.position - a.position);

  const sections = [];
  const allDividers = [];
  let currentTopDivider = null;
  let currentRoles = [];

  for (const role of sorted) {
    if (isDividerRole(role)) {
      allDividers.push(role);
      if (currentRoles.length > 0) {
        sections.push({
          roles: currentRoles,
          topDivider: currentTopDivider,
          bottomDivider: role,
        });
        currentRoles = [];
      }
      currentTopDivider = role;
    } else {
      currentRoles.push(role);
    }
  }

  if (currentRoles.length > 0) {
    sections.push({
      roles: currentRoles,
      topDivider: currentTopDivider,
      bottomDivider: null,
    });
  }

  return { sections, allDividers };
}

/**
 * Tek bir TMT üyesinin katman çizgi rollerini otomatik eşitler.
 * @param {import('discord.js').GuildMember} member
 */
async function enforceTmtRoleDividers(member) {
  if (!member || !member.guild || !member.roles) return;
  if (String(member.guild.id) !== String(config.TMT_GUILD_ID)) return;
  if (member.user?.bot) return;

  const last = recentSync.get(member.id) || 0;
  if (Date.now() - last < COOLDOWN_MS) return;

  const me = member.guild.members.me || await member.guild.members.fetchMe().catch(() => null);
  const botMaxPos = me?.roles?.highest?.position || 1;
  if (botMaxPos <= 1) return;

  const { sections, allDividers } = buildSectionsFromGuild(member.guild, botMaxPos);
  if (allDividers.length === 0) return;

  const currentRoleIds = new Set(member.roles.cache.keys());
  const desiredDividers = new Set();

  // Üyenin en az bir rolü olan aktif katmanları (yukarıdan aşağıya) bul
  const activeIndices = [];
  for (let i = 0; i < sections.length; i++) {
    if (sections[i].roles.some((r) => currentRoleIds.has(r.id))) {
      activeIndices.push(i);
    }
  }

  // En üst katmanın üstüne ve en alt katmanın altına ASLA çizgi koyma;
  // yalnızca ardışık iki aktif katman arasına TAM 1 TANE çizgi koy!
  for (let k = 0; k < activeIndices.length - 1; k++) {
    const secIdx = activeIndices[k];
    const div = sections[secIdx].bottomDivider;
    if (div) desiredDividers.add(div.id);
  }

  const allDividerIds = new Set(allDividers.map((d) => d.id));
  const toAdd = [];
  const toRemove = [];

  for (const did of desiredDividers) {
    if (!currentRoleIds.has(did)) toAdd.push(did);
  }
  for (const did of allDividerIds) {
    if (currentRoleIds.has(did) && !desiredDividers.has(did)) toRemove.push(did);
  }

  if (toAdd.length === 0 && toRemove.length === 0) return;

  recentSync.set(member.id, Date.now());
  try {
    if (toAdd.length > 0) {
      await member.roles.add(toAdd, 'TMT Otomatik Çizgi Rol Sistemi - Ekleme').catch((err) => {
        console.warn(`[tmtDivider] Ekleme hatası (${member.id}):`, err.message);
      });
    }
    if (toRemove.length > 0) {
      await member.roles.remove(toRemove, 'TMT Otomatik Çizgi Rol Sistemi - Kaldırma').catch((err) => {
        console.warn(`[tmtDivider] Kaldırma hatası (${member.id}):`, err.message);
      });
    }
  } finally {
    setTimeout(() => {
      if (Date.now() - (recentSync.get(member.id) || 0) >= COOLDOWN_MS) {
        recentSync.delete(member.id);
      }
    }, COOLDOWN_MS + 500);
  }
}

module.exports = {
  enforceTmtRoleDividers,
  buildSectionsFromGuild,
  isDividerRole,
};
