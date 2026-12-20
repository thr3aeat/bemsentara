'use strict';
// Roblox oturumu kendi kendini onarır.
// - Açılışta giriş ağ hatasıyla (ESOCKETTIMEDOUT, TLS kopması) başarısız olursa tekrar dener.
// - Bir noblox işlemi "You are not logged in / Cannot get CSRF / 401" ile düşerse
//   TMTCOOKIE ile yeniden giriş yapar ve işlemi bir kez daha dener.
// - Arka planda oturumu düzenli kontrol eder, düşmüşse yeniden açar.
let installed = false;
let reloginPromise = null;
let lastOk = false;
let lastUser = null;

const AUTH_ERR = /not logged in|cannot get csrf|authorization has been denied|401|token validation failed|unauthorized/i;
const HEAL_FNS = [
  'setRank', 'exile', 'handleJoinRequest', 'shout', 'getAuditLog', 'getJoinRequests',
  'promote', 'demote', 'changeRank', 'getJoinRequest', 'getWall', 'deleteWallPost',
];

function getNoblox() {
  try { return require('noblox.js'); } catch { return null; }
}

function cookie() {
  return (process.env.TMTCOOKIE || '').trim() || null;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** TMTCOOKIE ile (yeniden) giriş yapar; aynı anda gelen istekler tek girişi paylaşır. */
function relogin({ attempts = 4, reason = '' } = {}) {
  if (reloginPromise) return reloginPromise;
  reloginPromise = (async () => {
    const noblox = getNoblox();
    const c = cookie();
    if (!noblox || !c) { lastOk = false; return null; }
    let lastErr = null;
    for (let i = 0; i < attempts; i++) {
      try {
        const user = await noblox.setCookie(c);
        lastOk = true;
        lastUser = user || lastUser;
        if (reason) console.log(`[RobloxAutoHeal] Roblox oturumu yeniden açıldı (${reason}).`);
        return user;
      } catch (err) {
        lastErr = err;
        await sleep([2000, 5000, 10000, 20000][i] || 20000);
      }
    }
    lastOk = false;
    console.error(`[RobloxAutoHeal] Roblox oturumu açılamadı (${reason || 'giriş'}): ${lastErr?.message || lastErr}`);
    return null;
  })().finally(() => { reloginPromise = null; });
  return reloginPromise;
}

function hasExplicitJar(args) {
  return args.some((a) => a && typeof a === 'object' && (a.jar || typeof a.session === 'string'));
}

function install() {
  if (installed) return;
  const noblox = getNoblox();
  if (!noblox) return;
  installed = true;
  try { require('./nobloxRankPatch'); } catch (_) {}

  for (const name of HEAL_FNS) {
    const original = noblox[name];
    if (typeof original !== 'function' || original.__autoHeal) continue;
    const wrapped = async function (...args) {
      try {
        return await original.apply(this, args);
      } catch (err) {
        const msg = String(err?.message || err);
        if (!AUTH_ERR.test(msg) || hasExplicitJar(args) || !cookie()) throw err;
        console.warn(`[RobloxAutoHeal] ${name} oturum hatası ("${msg.slice(0, 80)}"), yeniden giriş yapılıp tekrar deneniyor...`);
        const user = await relogin({ reason: `${name} hatası` });
        if (!user) throw err;
        return original.apply(this, args);
      }
    };
    wrapped.__autoHeal = true;
    noblox[name] = wrapped;
  }

  // Bekçi: oturum düşmüşse 2 dk'da bir, sağlıklıysa 15 dk'da bir doğrula.
  let tick = 0;
  const t = setInterval(async () => {
    tick++;
    if (!cookie()) return;
    if (!lastOk) { await relogin({ attempts: 2, reason: 'bekçi: oturum kapalı' }); return; }
    if (tick % 8 !== 0) return;
    try {
      const util = require('noblox.js/lib/util/getAuthenticatedUser.js').func;
      const opts = require('noblox.js/lib/options.js');
      if (!opts?.jar?.session) throw new Error('not logged in');
      await util({ jar: opts.jar });
    } catch (err) {
      const msg = String(err?.message || err);
      if (AUTH_ERR.test(msg)) { lastOk = false; await relogin({ attempts: 2, reason: 'bekçi: oturum düşmüş' }); }
    }
  }, 2 * 60 * 1000);
  if (t.unref) t.unref();
}

install();
module.exports = { install, relogin, isLoggedIn: () => lastOk, lastUser: () => lastUser };
