// TFD → TMT tek seferlik toplu DM duyurusu.
//
// Komutlar (sadece Yönetici yetkisi olanlar, sunucu içinde):
//   !tmtduyuru          → önizleme: sana örnek DM atar, kaç kişiye gideceğini söyler
//   !tmtduyuru onayla   → herkese DM gönderimini başlatır (sunucu başına TEK SEFER)
//   !tmtduyuru durum    → gönderim ilerlemesi
//
// Gönderim yarıda kalırsa (bot yeniden başlarsa) "!tmtduyuru onayla" kaldığı yerden
// devam eder; daha önce DM atılan kimseye tekrar atılmaz. Bittiğinde bir daha çalışmaz.

const fs = require('fs');
const path = require('path');
const { PermissionFlagsBits, AttachmentBuilder } = require('discord.js');

const STATE_FILE = path.join(__dirname, '..', '..', 'data', 'tmt_duyuru_state.json');
const IMAGE_FILE = path.join(__dirname, '..', 'assets', 'tmt_duyuru.webp');
const DELAY_MS = 1500; // DM'ler arası bekleme: Discord spam koruması için yavaş gönder

const MESSAGE_TEXT = [
  '# TFD artık TMT oldu!',
  '',
  'İsmi, grubu ve sunucuları değiştirdik. Sadece isim değişikliği yaptık. <:SweetHearts:1522788254103896177>',
  'Rütbeler aynı kalacak, merak etmeyin! 😄',
  '',
  'Ve **Eko Yıldız** artık ortağımız!',
  'Detaylı bilgi için **The Altay**\'a gidin.',
  'Rütbeniz ve transfer işlemleriniz halledildiyse rütbeniz **The Altay** tarafından verilecek.',
].join('\n');

const running = new Set(); // guildId — aynı anda iki gönderim olmasın

function loadState() {
  try { return JSON.parse(fs.readFileSync(STATE_FILE, 'utf8')); } catch (_) { return {}; }
}

function saveState(state) {
  try {
    fs.mkdirSync(path.dirname(STATE_FILE), { recursive: true });
    fs.writeFileSync(STATE_FILE, JSON.stringify(state, null, 2));
  } catch (err) {
    console.error('[TMTDuyuru] durum kaydedilemedi:', err.message);
  }
}

function buildPayload() {
  return {
    content: MESSAGE_TEXT,
    files: [new AttachmentBuilder(IMAGE_FILE, { name: 'tmt_duyuru.webp' })],
    allowedMentions: { parse: [] },
  };
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function runBroadcast(message, guildState, state) {
  const guild = message.guild;
  const members = await guild.members.fetch();
  const targets = [...members.values()].filter((m) => !m.user.bot);
  const sent = new Set(guildState.sentIds || []);
  const todo = targets.filter((m) => !sent.has(m.id));

  const status = await message.reply(
    `📨 Gönderim başladı: **${todo.length}** kişiye DM atılacak` +
    (sent.size ? ` (önceden gönderilen ${sent.size} kişi atlanıyor)` : '') +
    `. Tahmini süre: ~${Math.ceil((todo.length * DELAY_MS) / 60000)} dk.`
  ).catch(() => null);

  let ok = 0, fail = 0, i = 0;
  for (const member of todo) {
    i++;
    try {
      await member.send(buildPayload());
      ok++;
    } catch (_) {
      fail++; // DM'leri kapalı vb.
    }
    // Başarılı ya da başarısız: bir daha denenmesin
    sent.add(member.id);
    guildState.sentIds = [...sent];
    if (i % 25 === 0 || i === todo.length) {
      guildState.okTotal = (guildState.okBase || 0) + ok;
      guildState.failTotal = (guildState.failBase || 0) + fail;
      saveState(state);
      if (status) status.edit(`📨 İlerleme: ${i}/${todo.length} — ✅ ${ok} gönderildi, ❌ ${fail} DM kapalı.`).catch(() => {});
    }
    await sleep(DELAY_MS);
  }

  guildState.status = 'done';
  guildState.finishedAt = new Date().toISOString();
  guildState.okTotal = (guildState.okBase || 0) + ok;
  guildState.failTotal = (guildState.failBase || 0) + fail;
  saveState(state);

  await message.channel.send(
    `✅ <@${message.author.id}> TMT duyurusu tamamlandı. **${guildState.okTotal}** kişiye gönderildi, ` +
    `**${guildState.failTotal}** kişinin DM'i kapalıydı. Bu sunucuda bir daha gönderilmeyecek.`
  ).catch(() => {});
}

/** messageCreate içinden çağrılır. Komutu işlediyse true döner. */
async function handleTmtAnnouncementCommand(message) {
  if (!message.guild || message.author.bot) return false;
  const content = (message.content || '').trim().toLowerCase();
  if (content !== '!tmtduyuru' && !content.startsWith('!tmtduyuru ')) return false;

  if (!message.member?.permissions.has(PermissionFlagsBits.Administrator)) {
    await message.reply('❌ Bu komutu sadece sunucu yöneticileri kullanabilir.').catch(() => {});
    return true;
  }

  const sub = content.split(/\s+/)[1] || '';
  const state = loadState();
  const guildState = state[message.guild.id] || {};

  if (sub === 'durum') {
    if (!guildState.status) {
      await message.reply('ℹ️ Bu sunucuda henüz TMT duyurusu gönderilmedi.').catch(() => {});
    } else {
      await message.reply(
        `ℹ️ Durum: **${guildState.status === 'done' ? 'tamamlandı' : (running.has(message.guild.id) ? 'gönderiliyor' : 'yarıda kaldı')}** — ` +
        `işlenen ${guildState.sentIds?.length || 0} kişi, ✅ ${guildState.okTotal || 0}, ❌ ${guildState.failTotal || 0}.`
      ).catch(() => {});
    }
    return true;
  }

  if (sub === 'onayla') {
    if (guildState.status === 'done') {
      await message.reply('⛔ TMT duyurusu bu sunucuda zaten gönderildi. Tek seferlik olduğu için tekrar gönderilmez.').catch(() => {});
      return true;
    }
    if (running.has(message.guild.id)) {
      await message.reply('⏳ Gönderim zaten devam ediyor. `!tmtduyuru durum` ile takip edebilirsin.').catch(() => {});
      return true;
    }
    running.add(message.guild.id);
    guildState.status = 'running';
    guildState.startedBy = guildState.startedBy || message.author.id;
    guildState.startedAt = guildState.startedAt || new Date().toISOString();
    guildState.okBase = guildState.okTotal || 0;
    guildState.failBase = guildState.failTotal || 0;
    state[message.guild.id] = guildState;
    saveState(state);

    runBroadcast(message, guildState, state)
      .catch((err) => {
        console.error('[TMTDuyuru] gönderim hatası:', err);
        message.channel.send(`⚠️ Gönderim durdu: ${err.message}. \`!tmtduyuru onayla\` ile kaldığı yerden devam edebilirsin.`).catch(() => {});
      })
      .finally(() => running.delete(message.guild.id));
    return true;
  }

  // Önizleme
  if (guildState.status === 'done') {
    await message.reply('⛔ TMT duyurusu bu sunucuda zaten gönderildi.').catch(() => {});
    return true;
  }
  let previewOk = true;
  try { await message.author.send(buildPayload()); } catch (_) { previewOk = false; }
  const members = await message.guild.members.fetch().catch(() => message.guild.members.cache);
  const humanCount = [...members.values()].filter((m) => !m.user.bot).length;
  await message.reply(
    (previewOk ? '📬 Önizlemeyi DM\'ine attım, kontrol et.\n' : '⚠️ Önizlemeyi DM\'ine atamadım (DM\'in kapalı olabilir).\n') +
    `Gönderim **${humanCount}** kişiye yapılacak (botlar hariç), tahmini ~${Math.ceil((humanCount * DELAY_MS) / 60000)} dk sürer.\n` +
    'Göndermek için: `!tmtduyuru onayla` — **tek seferliktir**, tekrar gönderilemez.'
  ).catch(() => {});
  return true;
}

module.exports = { handleTmtAnnouncementCommand };
