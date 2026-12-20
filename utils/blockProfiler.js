'use strict';

/**
 * Olay döngüsü donma dedektörü (canlı ortam için hafif).
 *
 * V8 örnekleyici profiler'ı 60 sn'lik pencerelerle çalıştırır (örnekleme 20 ms). Pencere içinde
 * olay döngüsü BLOCK_MS'den uzun donduysa, profilde en çok kendi süresini (self time) harcayan
 * fonksiyonları dosya:satır ile loga yazar. Donma yoksa profil atılır, hiçbir şey yazılmaz.
 *
 * Kapatmak için: BLOCK_PROFILER=0
 */

const inspector = require('inspector');
const path = require('path');

const WINDOW_MS = Number(process.env.BLOCK_PROFILER_WINDOW_MS) || 60000;
const BLOCK_MS = Number(process.env.BLOCK_PROFILER_THRESHOLD_MS) || 1000;
const SAMPLE_US = 20000;
const ROOT = path.resolve(__dirname, '..');

let started = false;

function post(session, method, params) {
  return new Promise((resolve, reject) => {
    session.post(method, params || {}, (err, res) => (err ? reject(err) : resolve(res)));
  });
}

function summarize(profile, topN = 8) {
  const byId = new Map(profile.nodes.map((n) => [n.id, n]));
  const self = new Map();
  const dt = profile.timeDeltas || [];
  for (let i = 0; i < profile.samples.length; i++) {
    const id = profile.samples[i];
    self.set(id, (self.get(id) || 0) + (dt[i] || 0));
  }
  const agg = new Map();
  for (const [id, us] of self) {
    const cf = byId.get(id)?.callFrame;
    if (!cf) continue;
    const fn = cf.functionName || '(anonim)';
    if (fn === '(idle)' || fn === '(program)') continue;
    const file = (cf.url || '').replace('file://', '').replace(ROOT + '/', '');
    const key = `${fn} @ ${file || '(yerel)'}:${(cf.lineNumber || 0) + 1}`;
    agg.set(key, (agg.get(key) || 0) + us);
  }
  return [...agg.entries()].sort((a, b) => b[1] - a[1]).slice(0, topN)
    .map(([k, us]) => `${Math.round(us / 1000)}ms ${k}`);
}

function startBlockProfiler() {
  if (started || process.env.BLOCK_PROFILER === '0') return;
  started = true;

  const session = new inspector.Session();
  session.connect();

  let maxLag = 0;
  let last = Date.now();
  const tick = setInterval(() => {
    const now = Date.now();
    const lag = now - last - 100;
    if (lag > maxLag) maxLag = lag;
    last = now;
  }, 100);
  tick.unref();

  const loop = async () => {
    try {
      await post(session, 'Profiler.enable');
      await post(session, 'Profiler.setSamplingInterval', { interval: SAMPLE_US });
      for (;;) {
        maxLag = 0;
        await post(session, 'Profiler.start');
        await new Promise((r) => setTimeout(r, WINDOW_MS).unref());
        const { profile } = await post(session, 'Profiler.stop');
        if (maxLag >= BLOCK_MS) {
          const top = summarize(profile);
          console.warn(`[BlockProfiler] Olay döngüsü ${maxLag} ms dondu. En çok CPU harcayanlar:\n  ${top.join('\n  ')}`);
        }
      }
    } catch (err) {
      console.warn('[BlockProfiler] durdu:', err.message);
    }
  };
  loop();
}

module.exports = { startBlockProfiler, summarize };
