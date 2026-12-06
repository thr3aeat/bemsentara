'use strict';

// EkoYıldız 2027 Zaman Kapsülü: kanalın bilgilendirme mesajı (renksiz Components V2 + banner) ve
// kanala yazılan her mesajın kalıcı arşivi. Arşiv data/ altında tutulur; HA anlık görüntüsüyle
// MongoDB'ye de kopyalanır, böylece sunucu/kanal silinse bile mesajlar kaybolmaz.

const fs = require('fs');
const path = require('path');
const {
  ContainerBuilder,
  TextDisplayBuilder,
  SeparatorBuilder,
  SeparatorSpacingSize,
  MediaGalleryBuilder,
  MediaGalleryItemBuilder,
  AttachmentBuilder,
  MessageFlags
} = require('discord.js');
const { appMeta, saveStoreNow } = require('../../models/Store');

const GUILD_ID = '1367646464804655104';
const CHANNEL_ID = '1579130858886004886';
const IMAGE_NAME = 'zaman_kapsulu_2027.png';
const IMAGE_PATH = path.join(__dirname, '..', 'assets', IMAGE_NAME);
const ARCHIVE_PATH = path.join(__dirname, '..', '..', 'data', 'zaman_kapsulu_2027.json');
const META_KEY = 'timeCapsule2027Panel';

function buildPanel() {
  const gap = () => new SeparatorBuilder().setSpacing(SeparatorSpacingSize.Small).setDivider(false);
  const container = new ContainerBuilder()
    .addMediaGalleryComponents(new MediaGalleryBuilder().addItems(
      new MediaGalleryItemBuilder().setURL(`attachment://${IMAGE_NAME}`).setDescription("2027'ye mesaj gönder")
    ))
    .addTextDisplayComponents(new TextDisplayBuilder().setContent("## 2027'YE MESAJ GÖNDER!"))
    .addTextDisplayComponents(new TextDisplayBuilder().setContent(
      '> **2027 Aralık** ayında sana ulaşacak hedeflerini, sunucu hakkındaki düşüncelerini bu kanala yaz.'
    ))
    .addSeparatorComponents(gap())
    .addTextDisplayComponents(new TextDisplayBuilder().setContent(
      '* Bu kanal **2027 Aralık** ayında tekrar açılacak, mesajlarını okuyabileceksin.\n' +
      '* Sunucu patlasa, yok olsa bile bu mesajlar **kayıtlı kalacak!**\n' +
      "* 2027'deki dileklerini, hedeflerini ve mesajlarını buraya yaz."
    ))
    .addSeparatorComponents(gap())
    .addTextDisplayComponents(new TextDisplayBuilder().setContent('### 🎄 Mutlu yıllar!'));
  return {
    components: [container],
    files: [new AttachmentBuilder(IMAGE_PATH, { name: IMAGE_NAME })],
    flags: MessageFlags.IsComponentsV2
  };
}

// Kanalda tek bilgilendirme mesajı tutar: kayıtlıysa dokunmaz, yoksa gönderir.
async function ensureTimeCapsulePanel(client) {
  const guild = await client.guilds.fetch(GUILD_ID).catch(() => null);
  const channel = guild && await guild.channels.fetch(CHANNEL_ID).catch(() => null);
  if (!channel) return;

  const meta = appMeta ? appMeta.findOne({ key: META_KEY }) : null;
  const existing = meta?.messageId && await channel.messages.fetch(meta.messageId).catch(() => null);
  if (existing) return existing;

  const sent = await channel.send(buildPanel());
  if (appMeta) {
    if (meta) { meta.messageId = sent.id; meta.save(); }
    else appMeta.create({ key: META_KEY, messageId: sent.id, channelId: channel.id });
    saveStoreNow();
  }
  return sent;
}

function readArchive() {
  try { return JSON.parse(fs.readFileSync(ARCHIVE_PATH, 'utf8')); } catch (_) { return { messages: [] }; }
}

function writeArchive(data) {
  fs.mkdirSync(path.dirname(ARCHIVE_PATH), { recursive: true });
  const tmp = ARCHIVE_PATH + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2));
  fs.renameSync(tmp, ARCHIVE_PATH);
}

function toRecord(message) {
  return {
    id: message.id,
    userId: message.author.id,
    username: message.author.username,
    displayName: message.member?.displayName || message.author.globalName || message.author.username,
    content: message.content || '',
    attachments: [...(message.attachments?.values() || [])].map((a) => a.url),
    createdAt: new Date(message.createdTimestamp || Date.now()).toISOString()
  };
}

/** messageCreate: kapsül kanalındaki kullanıcı mesajlarını arşivler. */
function archiveIfCapsule(message) {
  if (message.channelId !== CHANNEL_ID || message.author?.bot) return false;
  try {
    const data = readArchive();
    if (!data.messages.some((m) => m.id === message.id)) {
      data.messages.push(toRecord(message));
      writeArchive(data);
    }
  } catch (err) {
    console.error('[TimeCapsule] arşivleme hatası:', err.message);
  }
  return true;
}

/** messageUpdate: düzenlenen mesajın son hâlini saklar. */
function updateIfCapsule(message) {
  if (message.channelId !== CHANNEL_ID || message.author?.bot) return;
  try {
    const data = readArchive();
    const rec = data.messages.find((m) => m.id === message.id);
    if (rec && typeof message.content === 'string') {
      rec.content = message.content;
      rec.editedAt = new Date().toISOString();
      writeArchive(data);
    }
  } catch (_) { }
}

/** Açılışta bot kapalıyken yazılmış mesajları da arşive ekler. */
async function backfillArchive(client) {
  const channel = await client.channels.fetch(CHANNEL_ID).catch(() => null);
  if (!channel?.messages) return;
  const data = readArchive();
  const known = new Set(data.messages.map((m) => m.id));
  let before;
  let added = 0;
  for (let page = 0; page < 20; page++) {
    const batch = await channel.messages.fetch({ limit: 100, before }).catch(() => null);
    if (!batch || batch.size === 0) break;
    for (const m of batch.values()) {
      if (!m.author.bot && !known.has(m.id)) { data.messages.push(toRecord(m)); known.add(m.id); added++; }
    }
    before = batch.last().id;
    if (batch.size < 100) break;
  }
  if (added) {
    data.messages.sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt));
    writeArchive(data);
    console.log(`[TimeCapsule] ${added} mesaj arşive eklendi.`);
  }
}

async function initTimeCapsule(client) {
  await ensureTimeCapsulePanel(client).catch((err) => console.error('[TimeCapsule] panel:', err.message));
  await backfillArchive(client).catch((err) => console.error('[TimeCapsule] arşiv:', err.message));
}

module.exports = { CHANNEL_ID, initTimeCapsule, ensureTimeCapsulePanel, archiveIfCapsule, updateIfCapsule, buildPanel };
