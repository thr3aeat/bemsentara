'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const ha = require('../bot/config/haServices');
const { handOffOnListen } = require('../bot/services/standbyHandoff');

test('ana ve yedek serviste HA ortam değişkeni olmadan da açıktır', () => {
  const env = (id, more) => ({ MONGODB_URI: 'x', RENDER_SERVICE_ID: id, ...more });
  assert.equal(ha.haEnabled(env(ha.MAIN_SERVICE_ID)), true);
  assert.equal(ha.haEnabled(env(ha.STANDBY_SERVICE_ID)), true);
  assert.equal(ha.haEnabled(env('srv-baska')), false);
  assert.equal(ha.haEnabled({ RENDER_SERVICE_ID: ha.MAIN_SERVICE_ID }), false);
  assert.equal(ha.isMain(env(ha.STANDBY_SERVICE_ID)), false);
  assert.deepEqual(ha.peerUrls(env(ha.STANDBY_SERVICE_ID)), ['https://eko.hs.vc']);
  assert.deepEqual(ha.peerUrls(env(ha.MAIN_SERVICE_ID)), []);
  assert.deepEqual(ha.peerUrls({}), []);
});

test('yedek sağlık ucu, uygulama portu devralana kadar yanıt verir', async () => {
  const standby = http.createServer((_q, r) => r.end('standby'));
  await new Promise((r) => standby.listen(0, r));
  const { port } = standby.address();
  const get = () => fetch(`http://127.0.0.1:${port}/`, { headers: { connection: 'close' } }).then((r) => r.text());
  handOffOnListen({ standby, port, close: () => new Promise((r) => { standby.closeAllConnections(); standby.close(r); }) });

  const other = http.createServer(); // başka port devri tetiklemez
  await new Promise((r) => other.listen(0, r)); other.close();
  assert.equal(await get(), 'standby');

  const app = http.createServer((_q, r) => r.end('app'));
  await new Promise((resolve, reject) => { app.once('error', reject); app.listen(port, resolve); });
  assert.equal(await get(), 'app');
  app.closeAllConnections(); app.close();
});

test('açılış sırasında kira uzun alınır, sonra normale döner', async () => {
  const { startRenewal } = require('../bot/services/haLeaseService');
  const ttls = []; let t = 0;
  const r = startRenewal({ backend: { acquire: async (a) => { ttls.push(a.ttlMs); t += 100; return { acquired: true }; } }, holder: 'h', node: 'n', ttlMs: 35000, intervalMs: 5, startupMs: 150, now: () => t, onLost: () => {} });
  await new Promise((done) => setTimeout(done, 80)); r.stop();
  assert.deepEqual(ttls.slice(0, 3), [180000, 180000, 35000]);
});
