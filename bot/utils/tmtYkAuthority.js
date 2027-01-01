'use strict';

const axios = require('axios');
const { MAIN_TMT_ROBLOX_GROUP_ID } = require('../config/tmtSubServers');

const YK_RANK = 29; // ana grupta Yönetim Kurulu

// Numarası YK'nın (29) üstünde olup komuta yetkisi taşımayan ana grup rolleri:
// Stajyer Yönetim Kurulu (186), Paşa (32, gamepass), Designer (35)
function isNonCommandRole(role) {
  const name = String(role?.name || '').toLocaleLowerCase('tr-TR').trim();
  return /stajyer|^paşa$|^designer$/u.test(name);
}

const isYkRole = (role) => Number(role?.rank) >= YK_RANK && !isNonCommandRole(role);

/** Kişi ana grupta gerçekten Yönetim Kurulu veya üstü mü? Birden çok rolü varsa herhangi biri yeter. */
async function hasYkAuthority(robloxId) {
  const res = await axios.get(`https://groups.roblox.com/v2/users/${Number(robloxId)}/groups/roles`, { timeout: 10000 });
  return (res.data?.data || []).some((m) => Number(m.group.id) === MAIN_TMT_ROBLOX_GROUP_ID && isYkRole(m.role));
}

module.exports = { YK_RANK, isNonCommandRole, isYkRole, hasYkAuthority };
