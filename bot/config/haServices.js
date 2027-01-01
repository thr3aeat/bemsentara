'use strict';

/**
 * Hangi Render servisi ANA, hangisi YEDEK. Tek doğru kaynak burasıdır: servislerin ortam değişkenleri
 * birbirinden farklı kaldığında ikisi de kendini ana sanıp birbirini düşürüyordu (1 Ocak 2027).
 * Değiştirmek için HA_MAIN_SERVICE_ID'yi TÜM kopyalarda aynı yap ya da buradaki kimliği güncelle.
 */
const MAIN_SERVICE_ID = process.env.HA_MAIN_SERVICE_ID || 'srv-dbrl7d0n74is7396b720'; // bemsentara-60b0
const STANDBY_SERVICE_ID = 'srv-dcn86acs728c73dhje4g'; // bemsentara-f8pu

const SERVICE_URLS = {
  'srv-dbrl7d0n74is7396b720': 'https://bemsentara-60b0.onrender.com',
  [STANDBY_SERVICE_ID]: 'https://bemsentara-f8pu.onrender.com',
};

const isMain = (env = process.env) => env.RENDER_SERVICE_ID === MAIN_SERVICE_ID;

/** Ana ve yedek serviste HA her zaman açıktır; diğer yerlerde HA_ENABLED=1 gerekir. */
function haEnabled(env = process.env) {
  if (!env.MONGODB_URI) return false;
  return env.HA_ENABLED === '1' || isMain(env) || env.RENDER_SERVICE_ID === STANDBY_SERVICE_ID;
}

/** Bu kopyanın uyanık tutması gereken diğer servis adresleri (ücretsiz Render servisi 15 dk'da uyur). */
const peerUrls = (env = process.env) => (SERVICE_URLS[env.RENDER_SERVICE_ID]
  ? Object.entries(SERVICE_URLS).filter(([id]) => id !== env.RENDER_SERVICE_ID).map(([, url]) => url) : []);

module.exports = { MAIN_SERVICE_ID, STANDBY_SERVICE_ID, isMain, haEnabled, peerUrls };
