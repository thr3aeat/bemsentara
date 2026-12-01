'use strict';

// TMT Honeypot (tuzak kanal): üyelerin görebildiği ama normal kullanım için olmayan kanal.
// Spam botları ve ele geçirilmiş hesaplar sunucudaki kanallara toplu mesaj atarken buraya da
// yazar; yazan hesap otomatik yasaklanır ve son 1 saatlik mesajları temizlenir.
// Kanalda tek bir Components V2 paneli durur; "Yasaklananlar: N" butonu istatistikleri gösterir.

const path = require('path');
const {
  ContainerBuilder,
  SectionBuilder,
  TextDisplayBuilder,
  ThumbnailBuilder,
  SeparatorBuilder,
  SeparatorSpacingSize,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  AttachmentBuilder,
  MessageFlags
} = require('discord.js');
const { TMT_GUILD_ID, TMT_HONEYPOT_CHANNEL_ID } = require('../../config');
const { appMeta, saveStoreNow } = require('../../models/Store');

const META_KEY = 'tmtHoneypot';
const INFO_BUTTON_ID = 'tmt_honeypot_info';
const IMAGE_NAME = 'honeypot.png';
const IMAGE_PATH = path.join(__dirname, '..', 'assets', IMAGE_NAME);
const BAN_REASON = 'Honeypot: tuzak kanala mesaj gönderdi (spam bot / ele geçirilmiş hesap şüphesi)';
const DAY = 24 * 60 * 60 * 1000;

// ── Kalıcı istatistik ────────────────────────────────────────────────────────
function getMeta() {
  if (!appMeta) return null;
  let meta = appMeta.findOne({ key: META_KEY });
  if (!meta) meta = appMeta.create({ key: META_KEY, total: 0, events: [], messageId: null });
  return meta;
}

function persist(meta) {
  if (!meta) return;
  if (typeof meta.save === 'function') meta.save();
  saveStoreNow();
}

function getStats() {
  const meta = getMeta() || {};
  const events = Array.isArray(meta.events) ? meta.events : [];
  const now = Date.now();
  return {
    total: meta.total || 0,
    last7d: events.filter(e => now - new Date(e.at).getTime() < 7 * DAY).length,
    last24h: events.filter(e => now - new Date(e.at).getTime() < DAY).length,
    lastAt: events.length ? new Date(events[events.length - 1].at) : null
  };
}

function recordCatch(userId) {
  const meta = getMeta();
  if (!meta) return;
  const now = Date.now();
  meta.total = (meta.total || 0) + 1;
  meta.events = [...(meta.events || []), { userId, at: new Date(now).toISOString() }]
    .filter(e => now - new Date(e.at).getTime() < 30 * DAY)
    .slice(-500);
  persist(meta);
}

const fmt = (n) => Number(n || 0).toLocaleString('tr-TR');

// ── Panel ────────────────────────────────────────────────────────────────────
function buildPanel() {
  const { total } = getStats();
  const container = new ContainerBuilder()
    .addSectionComponents(
      new SectionBuilder()
        .addTextDisplayComponents(
          new TextDisplayBuilder().setContent('## Bu kanala mesaj göndermeyin'),
          new TextDisplayBuilder().setContent(
            'Bu bir **honeypot** (tuzak) kanalıdır. Sunucudaki spam botlarını ve ele geçirilmiş hesapları ' +
            'tespit etmek için kullanılır.'
          )
        )
        .setThumbnailAccessory(new ThumbnailBuilder().setURL(`attachment://${IMAGE_NAME}`).setDescription('Honeypot'))
    )
    .addSeparatorComponents(new SeparatorBuilder().setSpacing(SeparatorSpacingSize.Small).setDivider(true))
    .addTextDisplayComponents(new TextDisplayBuilder().setContent(
      'Bu kanala gönderilen **her mesaj**, gönderen hesabın sunucudan **otomatik olarak yasaklanmasına** ' +
      'neden olur. Bu kanalı görmezden gelip sohbet için diğer kanalları kullanın.'
    ))
    .addActionRowComponents(new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId(INFO_BUTTON_ID)
        .setLabel(`Yasaklananlar: ${fmt(total)}`)
        .setEmoji('🍯')
        .setStyle(ButtonStyle.Secondary)
    ))
    .addTextDisplayComponents(new TextDisplayBuilder().setContent('-# TMT Otomatik Güvenlik Sistemi'));

  return {
    components: [container],
    files: [new AttachmentBuilder(IMAGE_PATH, { name: IMAGE_NAME })],
    flags: MessageFlags.IsComponentsV2
  };
}

function buildInfo(guild) {
  const s = getStats();
  const lastLine = s.lastAt
    ? `Son yakalanan: <t:${Math.floor(s.lastAt.getTime() / 1000)}:R>`
    : 'Henüz kimse yakalanmadı.';

  const container = new ContainerBuilder()
    .addSectionComponents(
      new SectionBuilder()
        .addTextDisplayComponents(
          new TextDisplayBuilder().setContent('## Honeypot nedir?'),
          new TextDisplayBuilder().setContent(
            'Honeypot, istenmeyen hareketleri tespit etmek için kullanılan bir kanaldır.'
          )
        )
        .setThumbnailAccessory(new ThumbnailBuilder().setURL(`attachment://${IMAGE_NAME}`))
    )
    .addTextDisplayComponents(new TextDisplayBuilder().setContent(
      'Üyelerin görebildiği ama normal kullanım için olmayan bir kanalı izler. Spam botları ve ele geçirilmiş ' +
      'hesaplar, sunucuyu tararken veya kanallara toplu mesaj atarken bu kanala da yazabilir.\n\n' +
      'Bu kanala mesaj gönderildiğinde hesap otomatik olarak **yasaklanır** ve son 1 saatte attığı mesajlar ' +
      'temizlenir. Yanlışlıkla yasaklanan kişiler DM\'den gelen itiraz bağlantısını kullanabilir.'
    ))
    .addSeparatorComponents(new SeparatorBuilder().setSpacing(SeparatorSpacingSize.Large).setDivider(true))
    .addTextDisplayComponents(new TextDisplayBuilder().setContent(
      '### Honeypot istatistikleri\n' +
      `**${guild?.name || 'Sunucu'}**\n` +
      `Toplam yasaklanan: \`${fmt(s.total)}\`\n` +
      `* <#${TMT_HONEYPOT_CHANNEL_ID}>: \`${fmt(s.total)}\`\n` +
      `Son 7 gün: \`${fmt(s.last7d)}\`\n` +
      `Son 24 saat: \`${fmt(s.last24h)}\`\n\n` +
      lastLine
    ))
    .addTextDisplayComponents(new TextDisplayBuilder().setContent(
      s.total > 0
        ? '-# Bu sayaç ne zaman durur bilinmez... Şimdiye kadar epey spam yakalandı.'
        : '-# Tuzak hazır, bekliyor.'
    ));

  return {
    components: [container],
    files: [new AttachmentBuilder(IMAGE_PATH, { name: IMAGE_NAME })],
    flags: MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral
  };
}

// Kanalda tek panel tutar: kayıtlı paneli günceller, yoksa kanalı temizleyip yenisini gönderir.
async function ensureHoneypotPanel(client) {
  const guild = await client.guilds.fetch(TMT_GUILD_ID).catch(() => null);
  const channel = guild && await guild.channels.fetch(TMT_HONEYPOT_CHANNEL_ID).catch(() => null);
  if (!channel || !channel.isTextBased?.()) return;

  const meta = getMeta();
  const payload = buildPanel();
  const existing = meta?.messageId && await channel.messages.fetch(meta.messageId).catch(() => null);
  if (existing) {
    await existing.edit({ ...payload, attachments: [] }).catch(err => console.error('[Honeypot] Panel güncellenemedi:', err.message));
    return;
  }

  // Eski uyarı embed'lerini ve kalıntıları temizle
  const old = await channel.messages.fetch({ limit: 50 }).catch(() => null);
  if (old?.size) {
    await channel.bulkDelete(old, true).catch(() => {});
    for (const m of old.values()) if (m.deletable) await m.delete().catch(() => {});
  }

  const sent = await channel.send(payload).catch(err => {
    console.error('[Honeypot] Panel gönderilemedi:', err.message);
    return null;
  });
  if (sent && meta) {
    meta.messageId = sent.id;
    persist(meta);
  }
}

// Sayaç değişince yalnızca buton etiketini güncellemek için paneli düzenler (kısa gecikmeyle toplu)
let refreshTimer = null;
function scheduleRefresh(client) {
  if (refreshTimer) return;
  refreshTimer = setTimeout(() => {
    refreshTimer = null;
    ensureHoneypotPanel(client).catch(() => {});
  }, 5000);
}

// ── Tuzak tetiklenince ───────────────────────────────────────────────────────
async function handleHoneypotMessage(message, client) {
  const { isProtectedUser, isAutomodExempt } = require('./profanityAutomodService');
  if (isProtectedUser(message.author.id) || isAutomodExempt(message.member)) {
    // Yetkililer: sadece mesajı kaldır
    await message.delete().catch(() => {});
    return true;
  }

  await message.delete().catch(() => {});

  const member = message.member || await message.guild.members.fetch(message.author.id).catch(() => null);
  if (!member || !member.bannable) {
    console.warn(`[Honeypot] ${message.author.tag} yasaklanamadı (yetki/rol sırası).`);
    return true;
  }

  // Yasaklamadan önce itiraz DM'i (sonrasında DM gidemeyebilir)
  try {
    const { sendAppealDM } = require('./banAppeal');
    await sendAppealDM(message.author, message.guild.name, message.guild.id,
      'Tuzak (honeypot) kanalına mesaj gönderdi. Hesabın ele geçirilmiş olabilir; şifreni değiştirip itiraz edebilirsin.', 'ban');
  } catch (_) {}

  try {
    await member.ban({ reason: BAN_REASON, deleteMessageSeconds: 60 * 60 });
    recordCatch(message.author.id);
    console.log(`[Honeypot] ${message.author.tag} (${message.author.id}) yasaklandı.`);
    scheduleRefresh(client || message.client);
  } catch (err) {
    console.error('[Honeypot] Ban hatası:', err.message);
  }
  return true;
}

async function handleHoneypotButton(interaction) {
  return interaction.reply(buildInfo(interaction.guild)).catch(err =>
    console.error('[Honeypot] Bilgi paneli gönderilemedi:', err.message));
}

module.exports = {
  INFO_BUTTON_ID,
  ensureHoneypotPanel,
  handleHoneypotMessage,
  handleHoneypotButton,
  buildPanel,
  buildInfo,
  getStats
};
