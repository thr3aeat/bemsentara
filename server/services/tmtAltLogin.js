'use strict';
// tmt.my.to alternatif giriş yolları (Discord OAuth dışında):
//  - discord-kod:     site bir kod gösterir, kullanıcı kodu bota DM'den yazar
//  - discord-dm:      kullanıcı adını yazar, bot DM'den onay ister (sayı eşleştirmeli)
//  - roblox-arkadas:  bot Roblox'tan arkadaşlık isteği atar, kullanıcı kabul eder
//  - roblox-profil:   kullanıcı kodu Roblox profil açıklamasına yazar
// Roblox ile girişte Roblox hesabının daha önce bir Discord hesabına bağlanmış olması gerekir.
// Bekleyen girişler MongoDB'de tutulur: bot (DM/buton) ve site farklı kopyalarda çalışsa da çalışır.

const crypto = require('crypto');
const mongoose = require('mongoose');

const TTL_MS = 10 * 60 * 1000;
const COLLECTION = 'tmt_alt_logins';
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // karışan harfler (O/0, I/1) yok

let indexReady = false;
function col() {
  const db = mongoose.connection?.db;
  if (!db) { const e = new Error('Veritabanı hazır değil, birazdan tekrar dene.'); e.status = 503; throw e; }
  const c = db.collection(COLLECTION);
  if (!indexReady) {
    indexReady = true;
    c.createIndex({ at: 1 }, { expireAfterSeconds: Math.ceil(TTL_MS / 1000) }).catch(() => { indexReady = false; });
    c.createIndex({ code: 1 }, { sparse: true }).catch(() => { });
  }
  return c;
}

function makeCode() {
  const bytes = crypto.randomBytes(6);
  let s = '';
  for (let i = 0; i < 6; i++) s += CODE_ALPHABET[bytes[i] % CODE_ALPHABET.length];
  return `TMT-${s}`;
}

const isFresh = (doc) => doc && Date.now() - new Date(doc.at).getTime() < TTL_MS;

async function create(data) {
  const _id = crypto.randomBytes(16).toString('hex');
  await col().insertOne({ _id, status: 'pending', at: new Date(), ...data });
  return _id;
}

async function get(id) {
  if (!/^[0-9a-f]{32}$/.test(String(id || ''))) return null;
  const doc = await col().findOne({ _id: String(id) });
  return isFresh(doc) ? doc : null;
}

async function update(id, set) {
  await col().updateOne({ _id: String(id) }, { $set: set });
}

async function remove(id) {
  if (id) await col().deleteOne({ _id: String(id) }).catch(() => { });
}

// ── Bot tarafı: DM'den gelen kod ─────────────────────────────────────────────
const CODE_RE = /^\s*(TMT-[A-Z0-9]{6})\s*$/i;

/** DM mesajı giriş koduysa işler. İşlediyse { handled:true, reply } döner. */
async function handleDmCode(message) {
  const m = CODE_RE.exec(String(message?.content || ''));
  if (!m) return { handled: false };
  const code = m[1].toUpperCase();
  let doc;
  try {
    doc = await col().findOne({ code, kind: 'discord-kod', status: 'pending' });
  } catch (_) {
    return { handled: true, reply: '⚠️ Şu an giriş yapılamıyor, birkaç saniye sonra tekrar dene.' };
  }
  if (!isFresh(doc)) {
    return { handled: true, reply: '❌ Bu kod geçersiz ya da süresi dolmuş. Siteden yeni kod alıp tekrar dene.' };
  }
  const u = message.author;
  await update(doc._id, {
    status: 'approved',
    discordId: String(u.id),
    discordUsername: u.username || null,
    discordAvatar: typeof u.displayAvatarURL === 'function' ? u.displayAvatarURL({ size: 256 }) : null,
    approvedAt: new Date(),
  });
  return { handled: true, reply: '✅ Kod onaylandı. Siteye dönebilirsin, giriş birkaç saniye içinde tamamlanacak.\n-# Bu kodu sen almadıysan hemen yetkililere haber ver.' };
}

// ── Bot tarafı: DM onay butonları (tmtlogin_ok_<id>_<n> / tmtlogin_no_<id>) ─
async function handleButton(interaction) {
  const id = interaction.customId;
  const ok = /^tmtlogin_ok_([0-9a-f]{32})_(\d{2})$/.exec(id);
  const no = /^tmtlogin_no_([0-9a-f]{32})$/.exec(id);
  const reqId = ok?.[1] || no?.[1];
  const done = (content) => interaction.update({ content, embeds: [], components: [] })
    .catch(() => interaction.reply({ content, ephemeral: true }).catch(() => { }));
  if (!reqId) return done('❌ Geçersiz istek.');

  const doc = await get(reqId).catch(() => null);
  if (!doc || doc.kind !== 'discord-dm' || doc.status !== 'pending') return done('⌛ Bu giriş isteğinin süresi dolmuş ya da zaten yanıtlanmış.');
  if (String(doc.discordId) !== String(interaction.user.id)) return done('❌ Bu istek sana ait değil.');

  if (no) {
    await update(reqId, { status: 'rejected' });
    return done('🛑 Giriş isteği reddedildi. Bu isteği sen başlatmadıysan şifreni değiştirmene gerek yok; hesabına kimse giremedi.');
  }
  if (Number(ok[2]) !== Number(doc.number)) {
    await update(reqId, { status: 'rejected' });
    return done('🛑 Yanlış sayı seçildi, giriş isteği iptal edildi. Tekrar denemek için siteden yeni istek gönder.');
  }
  await update(reqId, {
    status: 'approved',
    discordUsername: interaction.user.username || doc.discordUsername || null,
    discordAvatar: interaction.user.displayAvatarURL?.({ size: 256 }) || doc.discordAvatar || null,
    approvedAt: new Date(),
  });
  return done('✅ Giriş onaylandı. Siteye dönebilirsin.');
}

/** Sayı eşleştirmeli onay DM'i (Discord REST ile; bot hangi kopyada olursa olsun çalışır). */
function buildApproveDm(doc, { siteHost = 'tmt.my.to' } = {}) {
  const nums = new Set([Number(doc.number)]);
  while (nums.size < 3) nums.add(10 + crypto.randomInt(90));
  const options = [...nums].sort(() => crypto.randomInt(3) - 1);
  return {
    embeds: [{
      title: '🔐 TMT sitesine giriş isteği',
      description: [
        `**${siteHost}** üzerinden Discord hesabınla giriş yapılmak isteniyor.`,
        '',
        'Sitede gördüğün sayıyı aşağıdan seç. **Bu isteği sen başlatmadıysan "Ben değilim"e bas.**',
        '',
        '-# İstek 10 dakika geçerli.',
      ].join('\n'),
      color: 0x5865f2,
    }],
    components: [{
      type: 1,
      components: [
        ...options.map((n) => ({ type: 2, style: 1, label: String(n), custom_id: `tmtlogin_ok_${doc._id}_${String(n).padStart(2, '0')}` })),
        { type: 2, style: 4, label: 'Ben değilim', custom_id: `tmtlogin_no_${doc._id}` },
      ],
    }],
  };
}

module.exports = {
  TTL_MS,
  makeCode,
  create,
  get,
  update,
  remove,
  isFresh,
  handleDmCode,
  handleButton,
  buildApproveDm,
};
