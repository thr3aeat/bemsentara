'use strict';

/**
 * Hangi Render servisi ANA, hangisi YEDEK. Tek doğru kaynak burasıdır: servislerin ortam değişkenleri
 * birbirinden farklı kaldığında ikisi de kendini ana sanıp birbirini düşürüyordu (1 Ocak 2027).
 * Değiştirmek için HA_MAIN_SERVICE_ID'yi TÜM kopyalarda aynı yap ya da buradaki kimliği güncelle.
 */
const MAIN_SERVICE_ID = process.env.HA_MAIN_SERVICE_ID || 'srv-dcqh67rrjlhs738bnfs0'; // "render" — eko.hs.vc buna bağlı
const STANDBY_SERVICE_ID = 'srv-dcqh76o473hc73b2suvg'; // "render-backup"
// Fazladan kopyalar: onlar da yedek bekler, ana ayaktayken asla devralmaz
const EXTRA_SERVICE_IDS = ['srv-dbrl7d0n74is7396b720' /* 60b0 */, 'srv-dcn86acs728c73dhje4g' /* f8pu */];
const KNOWN = [MAIN_SERVICE_ID, STANDBY_SERVICE_ID, ...EXTRA_SERVICE_IDS];
const MAIN_URL = 'https://eko.hs.vc';

const isMain = (env = process.env) => env.RENDER_SERVICE_ID === MAIN_SERVICE_ID;

/** Ana ve yedek serviste HA her zaman açıktır; diğer yerlerde HA_ENABLED=1 gerekir. */
function haEnabled(env = process.env) {
  if (!env.MONGODB_URI) return false;
  return env.HA_ENABLED === '1' || KNOWN.includes(env.RENDER_SERVICE_ID);
}

/** Yedekler ana servisi uyanık tutar (ücretsiz Render servisi 15 dk istek gelmezse uyur). */
const peerUrls = (env = process.env) => (KNOWN.includes(env.RENDER_SERVICE_ID) && !isMain(env) ? [MAIN_URL] : []);

module.exports = { MAIN_SERVICE_ID, STANDBY_SERVICE_ID, isMain, haEnabled, peerUrls };
