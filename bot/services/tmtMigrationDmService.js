// Eski TMT sunucusundan (1514569307886063666) yeni TMT sunucusuna göç DM'i.
//
// Komutlar (eski sunucuda, sadece Yönetici):
//   !tmtgoc          → önizleme: sana örnek DM atar, kaç kişiye gideceğini söyler
//   !tmtgoc onayla   → herkese DM gönderimini başlatır / yarıda kaldıysa devam ettirir
//   !tmtgoc durum    → gönderim ilerlemesi
//
// Kayıtlar MongoDB'de (tmt_goc_dm): her kişiye EN FAZLA BİR KEZ DM gider, bot yeniden başlasa
// ya da iki bot örneği açık olsa bile. Gönderim sırasında kişinin eski sunucudaki rolleri de
// kaydedilir; "Rolümü Geri Al" butonu kişi eski sunucudan çıkmış olsa bile bu kayıttan çalışır.

const mongoose = require('mongoose');
const {
  PermissionFlagsBits,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
} = require('discord.js');
const config = require('../../config');

const OLD_GUILD_ID = '1514569307886063666';
const INVITE_URL = 'https://discord.gg/CYcCB9YsnQ';
const RESTORE_BUTTON_ID = 'tmt_goc_rol_geri';
const DM_COL = 'tmt_goc_dm';
const META_COL = 'tmt_goc_meta';
const DELAY_MS = 1500; // Discord spam koruması için yavaş gönder

// Bu yetkilerden birini taşıyan roller butonla verilmez (yetkili rolleri elle verilir).
const DANGEROUS_PERMS = [
  PermissionFlagsBits.Administrator,
  PermissionFlagsBits.ManageGuild,
  PermissionFlagsBits.ManageRoles,
  PermissionFlagsBits.ManageChannels,
  PermissionFlagsBits.ManageWebhooks,
  PermissionFlagsBits.BanMembers,
  PermissionFlagsBits.KickMembers,
  PermissionFlagsBits.ModerateMembers,
  PermissionFlagsBits.ManageMessages,
  PermissionFlagsBits.MentionEveryone,
];

const MESSAGE_TEXT = [
  '# Selaaam! 💙',
  '',
  'Sana çok önemli bir haberimiz var… **TMT sunucumuz değişti!** 🥺',
  '',
  `Artık yeni evimizdeyiz 👉 **${INVITE_URL}**`,
  'Daha güçlü, daha takviyeli bir sunucu kurduk ve **TMT Beta çok yakında çıkıyor!** 🚀',
  '',
  '🙏 **Lütfen, yalvarıyoruz…** bizi eski sunucuda bırakma! Hemen yeni sunucuya katıl, eski sunucudan çık. Sen olmadan olmaz, gerçekten 😭💙',
  '',
  '🎖️ Eski sunucuda rolün varsa merak etme, kaybolmuyor! **Yeni sunucuya katıldıktan sonra** aşağıdaki butona tıkla, rolün geri gelsin.',
  '',
  'Yeni sunucuda görüşmek üzere, seni bekliyoruz! 🫶',
].join('\n');

const running = new Set();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function db() {
  const conn = mongoose.connection;
  if (!conn || conn.readyState !== 1 || !conn.db) throw new Error('MongoDB bağlı değil');
  return conn.db;
}

function snapshotRoles(member) {
  return [...member.roles.cache.values()]
    .filter((r) => r.id !== member.guild.id && !r.managed)
    .map((r) => ({ id: r.id, name: r.name }));
}

function buildPayload(hasRoles) {
  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setLabel('Yeni Sunucuya Katıl')
      .setEmoji('💙')
      .setStyle(ButtonStyle.Link)
      .setURL(INVITE_URL),
  );
  if (hasRoles) {
    row.addComponents(
      new ButtonBuilder()
        .setCustomId(RESTORE_BUTTON_ID)
        .setLabel('Katıldıktan Sonra Rolümü Geri Al')
        .setEmoji('🎖️')
        .setStyle(ButtonStyle.Success),
    );
  }
  return { content: MESSAGE_TEXT, components: [row], allowedMentions: { parse: [] } };
}

async function counts() {
  const col = db().collection(DM_COL);
  const [ok, fail, pending] = await Promise.all([
    col.countDocuments({ status: 'sent' }),
    col.countDocuments({ status: 'failed' }),
    col.countDocuments({ status: 'pending' }),
  ]);
  return { ok, fail, pending, total: ok + fail + pending };
}

// message varsa ilerleme kanala yazılır; açılışta otomatik çalışırken (message yok) sadece konsola.
async function runBroadcast(guild, message = null) {
  const members = await guild.members.fetch();
  const targets = [...members.values()].filter((m) => !m.user.bot);
  const col = db().collection(DM_COL);
  const meta = db().collection(META_COL);

  const done = new Set((await col.find({}, { projection: { _id: 1 } }).toArray()).map((d) => String(d._id)));
  const todo = targets.filter((m) => !done.has(m.id));

  const startText = `📨 Göç DM'i başladı: **${todo.length}** kişiye gidecek` +
    (done.size ? ` (önceden işlenen ${done.size} kişi atlanıyor)` : '') +
    `. Tahmini süre: ~${Math.ceil((todo.length * DELAY_MS) / 60000)} dk.`;
  console.log('[TMTGoc]', startText.replace(/\*\*/g, ''));
  const status = message ? await message.reply(startText).catch(() => null) : null;

  let ok = 0, fail = 0, i = 0;
  for (const member of todo) {
    i++;
    const roles = snapshotRoles(member);
    // Kişiyi önce "pending" olarak sahiplen: başka bot örneği aynı kişiye atmasın.
    try {
      await col.insertOne({ _id: member.id, status: 'pending', roles, tag: member.user.tag, at: new Date() });
    } catch (err) {
      if (err?.code === 11000) continue; // zaten işlenmiş
      throw err;
    }
    let sent = false;
    try {
      await member.send(buildPayload(roles.length > 0));
      sent = true;
      ok++;
    } catch (_) {
      fail++; // DM kapalı vb.
    }
    await col.updateOne({ _id: member.id }, { $set: { status: sent ? 'sent' : 'failed', at: new Date() } }).catch(() => {});
    if (i % 25 === 0 || i === todo.length) {
      const progress = `📨 İlerleme: ${i}/${todo.length} — ✅ ${ok} gönderildi, ❌ ${fail} DM kapalı.`;
      if (status) status.edit(progress).catch(() => {});
      else console.log('[TMTGoc]', progress);
    }
    await sleep(DELAY_MS);
  }

  await meta.updateOne({ _id: OLD_GUILD_ID }, { $set: { status: 'done', finishedAt: new Date() } }, { upsert: true });
  const c = await counts();
  const doneText = `✅ Göç DM'i tamamlandı. Toplam **${c.ok}** kişiye gönderildi, **${c.fail}** kişinin DM'i kapalıydı.`;
  console.log('[TMTGoc]', doneText.replace(/\*\*/g, ''));
  if (message) await message.channel.send(`<@${message.author.id}> ${doneText}`).catch(() => {});
}

/**
 * Açılışta çağrılır: göç DM'i bitmediyse kendiliğinden başlar / kaldığı yerden devam eder.
 * Bittiğinde (meta: done) bir daha hiç çalışmaz. Her kişiye en fazla bir kez gider.
 */
async function autoStartMigrationDm(client) {
  if (running.has(OLD_GUILD_ID)) return;
  let meta;
  for (let attempt = 0; attempt < 10; attempt++) {
    try { meta = await db().collection(META_COL).findOne({ _id: OLD_GUILD_ID }); break; }
    catch (_) { await sleep(15000); } // MongoDB henüz bağlanmadıysa bekle
  }
  if (meta === undefined) return console.warn('[TMTGoc] MongoDB yok, otomatik göç DM\'i başlamadı.');
  if (meta?.status === 'done') return;

  const guild = await client.guilds.fetch(OLD_GUILD_ID).catch(() => null);
  if (!guild) return console.warn('[TMTGoc] Eski TMT sunucusu bulunamadı, otomatik göç DM\'i başlamadı.');

  running.add(OLD_GUILD_ID);
  await db().collection(META_COL).updateOne(
    { _id: OLD_GUILD_ID },
    { $set: { status: 'running' }, $setOnInsert: { startedBy: 'auto', startedAt: new Date() } },
    { upsert: true },
  ).catch(() => {});
  try {
    await runBroadcast(guild, null);
  } catch (err) {
    console.error('[TMTGoc] otomatik gönderim durdu (sonraki açılışta kaldığı yerden devam eder):', err.message);
  } finally {
    running.delete(OLD_GUILD_ID);
  }
}

/** messageCreate içinden çağrılır. Komutu işlediyse true döner. */
async function handleTmtMigrationDmCommand(message) {
  if (!message.guild || message.author.bot) return false;
  const content = (message.content || '').trim().toLowerCase();
  if (content !== '!tmtgoc' && !content.startsWith('!tmtgoc ')) return false;

  if (message.guild.id !== OLD_GUILD_ID) {
    await message.reply('ℹ️ Bu komut sadece eski TMT sunucusunda kullanılır.').catch(() => {});
    return true;
  }
  if (!message.member?.permissions.has(PermissionFlagsBits.Administrator)) {
    await message.reply('❌ Bu komutu sadece sunucu yöneticileri kullanabilir.').catch(() => {});
    return true;
  }

  const sub = content.split(/\s+/)[1] || '';
  let meta;
  try {
    meta = await db().collection(META_COL).findOne({ _id: OLD_GUILD_ID });
  } catch (err) {
    await message.reply(`⚠️ Veritabanına ulaşılamadı: ${err.message}`).catch(() => {});
    return true;
  }

  if (sub === 'durum') {
    const c = await counts();
    const st = meta?.status === 'done' ? 'tamamlandı' : running.has(OLD_GUILD_ID) ? 'gönderiliyor' : c.total ? 'yarıda kaldı' : 'başlamadı';
    await message.reply(`ℹ️ Göç DM'i: **${st}** — ✅ ${c.ok} gönderildi, ❌ ${c.fail} DM kapalı.`).catch(() => {});
    return true;
  }

  if (sub === 'onayla') {
    if (meta?.status === 'done') {
      await message.reply('⛔ Göç DM\'i zaten herkese gönderildi; aynı kişilere tekrar gitmez.').catch(() => {});
      return true;
    }
    if (running.has(OLD_GUILD_ID)) {
      await message.reply('⏳ Gönderim zaten devam ediyor. `!tmtgoc durum` ile takip edebilirsin.').catch(() => {});
      return true;
    }
    running.add(OLD_GUILD_ID);
    await db().collection(META_COL).updateOne(
      { _id: OLD_GUILD_ID },
      { $set: { status: 'running' }, $setOnInsert: { startedBy: message.author.id, startedAt: new Date() } },
      { upsert: true },
    );
    runBroadcast(message.guild, message)
      .catch((err) => {
        console.error('[TMTGoc] gönderim hatası:', err);
        message.channel.send(`⚠️ Gönderim durdu: ${err.message}. \`!tmtgoc onayla\` ile kaldığı yerden devam eder.`).catch(() => {});
      })
      .finally(() => running.delete(OLD_GUILD_ID));
    return true;
  }

  // Önizleme
  let previewOk = true;
  try { await message.author.send(buildPayload(true)); } catch (_) { previewOk = false; }
  const members = await message.guild.members.fetch().catch(() => message.guild.members.cache);
  const humanCount = [...members.values()].filter((m) => !m.user.bot).length;
  await message.reply(
    (previewOk ? '📬 Önizlemeyi DM\'ine attım, kontrol et.\n' : '⚠️ Önizlemeyi DM\'ine atamadım (DM\'in kapalı olabilir).\n') +
    `Gönderim **${humanCount}** kişiye yapılacak (botlar hariç), tahmini ~${Math.ceil((humanCount * DELAY_MS) / 60000)} dk sürer.\n` +
    'Göndermek için: `!tmtgoc onayla` — her kişiye yalnızca bir kez gider.'
  ).catch(() => {});
  return true;
}

/** "Rolümü Geri Al" butonu: eski sunucudaki rolleri yeni TMT sunucusunda verir. */
async function handleRoleRestoreButton(interaction) {
  await interaction.deferReply({ ephemeral: true }).catch(() => {});
  const reply = (content) => interaction.editReply({ content }).catch(() => {});
  const client = interaction.client;
  const userId = interaction.user.id;

  const newGuild = await client.guilds.fetch(config.TMT_GUILD_ID).catch(() => null);
  if (!newGuild) return reply('⚠️ Yeni TMT sunucusuna şu an ulaşılamıyor, biraz sonra tekrar dene.');

  const member = await newGuild.members.fetch(userId).catch(() => null);
  if (!member) {
    return reply(`🥺 Önce yeni sunucuya katılman lazım 👉 ${INVITE_URL}\nKatıldıktan sonra bu butona tekrar tıkla, rolün hemen gelsin!`);
  }

  // Eski sunucudaki roller: kişi hâlâ oradaysa canlı, değilse gönderim anındaki kayıt.
  let oldRoles = [];
  const oldGuild = await client.guilds.fetch(OLD_GUILD_ID).catch(() => null);
  const oldMember = oldGuild ? await oldGuild.members.fetch(userId).catch(() => null) : null;
  if (oldMember) {
    oldRoles = snapshotRoles(oldMember);
  } else {
    try {
      const doc = await db().collection(DM_COL).findOne({ _id: userId });
      oldRoles = doc?.roles || [];
    } catch (_) { /* kayıt yok */ }
  }
  if (!oldRoles.length) {
    return reply('ℹ️ Eski sunucuda geri verilecek bir rolün bulunamadı. Yeni sunucuya hoş geldin! 💙');
  }

  const { mapRoleId } = require('../config/tmtIdMap');
  await newGuild.roles.fetch().catch(() => {});
  const norm = (s) => String(s || '').toLocaleLowerCase('tr').trim();
  const toAdd = new Map();
  const skippedStaff = [];
  const notFound = [];

  for (const old of oldRoles) {
    const role = newGuild.roles.cache.get(mapRoleId(old.id))
      || newGuild.roles.cache.find((r) => norm(r.name) === norm(old.name));
    if (!role) { notFound.push(old.name); continue; }
    if (role.id === newGuild.id || role.managed || member.roles.cache.has(role.id)) continue;
    if (DANGEROUS_PERMS.some((p) => role.permissions.has(p))) { skippedStaff.push(role.name); continue; }
    if (!role.editable) { notFound.push(role.name); continue; }
    toAdd.set(role.id, role);
  }

  if (toAdd.size) {
    try {
      await member.roles.add([...toAdd.keys()], 'TMT göç: eski sunucudaki rol geri verildi');
    } catch (err) {
      console.error('[TMTGoc] rol verilemedi:', err.code, err.message);
      return reply('⚠️ Rollerini verirken bir sorun oldu. Biraz sonra tekrar dene, düzelmezse yetkililere yaz.');
    }
    db().collection(DM_COL).updateOne({ _id: userId }, { $set: { restoredAt: new Date() } }).catch(() => {});
  }

  const lines = [];
  if (toAdd.size) lines.push(`✅ Rollerin geri verildi: **${[...toAdd.values()].map((r) => r.name).join(', ')}**`);
  else lines.push('✅ Verilebilecek rollerinin hepsi zaten sende.');
  if (skippedStaff.length) lines.push(`🛡️ Yetkili rollerin (${skippedStaff.join(', ')}) güvenlik için otomatik verilmez; yönetime yaz, elle verecekler.`);
  if (notFound.length) lines.push(`ℹ️ Yeni sunucuda karşılığı olmayan roller: ${notFound.join(', ')}`);
  lines.push('', 'Artık eski sunucudan çıkabilirsin, yeni sunucuda görüşürüz! 💙');
  return reply(lines.join('\n').slice(0, 1900));
}

module.exports = {
  RESTORE_BUTTON_ID,
  handleTmtMigrationDmCommand,
  handleRoleRestoreButton,
  autoStartMigrationDm,
};
