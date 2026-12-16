'use strict';
// Bazı Roblox gruplarında aynı rank numarasını taşıyan birden fazla rol var.
// noblox.setRank sayısal rank ile çağrılınca "There are two or more roles with the rank N"
// hatası verip rütbeyi hiç vermiyor. Bu yama, belirsizlik olduğunda rolü id ile seçer.
let installed = false;

function install() {
  if (installed) return;
  let noblox;
  try { noblox = require('noblox.js'); } catch { return; }
  const original = noblox.setRank;
  if (typeof original !== 'function') return;
  installed = true;

  noblox.setRank = async function patchedSetRank(a, b, c, d) {
    const args = (a && typeof a === 'object' && !Array.isArray(a))
      ? { ...a }
      : { group: a, target: b, rank: c, ...(d ? { jar: d } : {}) };
    try {
      return await original.call(this, args);
    } catch (err) {
      const msg = String(err?.message || err);
      const rankNum = Number(args.rank);
      if (!/two or more roles with the rank/i.test(msg) || !Number.isFinite(rankNum)) throw err;
      const roles = await noblox.getRoles(parseInt(args.group, 10));
      const matches = (roles || []).filter(r => r.rank === rankNum);
      if (!matches.length) throw err;
      // Üye sayısı en fazla olan (asıl kullanılan) rolü seç
      matches.sort((x, y) => (y.memberCount || 0) - (x.memberCount || 0));
      console.warn(`[nobloxRankPatch] Grup ${args.group}: rank ${rankNum} için ${matches.length} rol var, "${matches[0].name}" (#${matches[0].id}) seçildi.`);
      return original.call(this, { ...args, rank: matches[0] });
    }
  };
}

install();
module.exports = { install };
