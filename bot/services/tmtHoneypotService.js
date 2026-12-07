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
const config = require('../../config');
const { appMeta, saveStoreNow } = require('../../models/Store');

const META_KEY = 'tmtHoneypot';
const INFO_BUTTON_ID = 'tmt_honeypot_info';
const IMAGE_NAME = 'honeypot.png';
const IMAGE_PATH = path.join(__dirname, '..', 'assets', IMAGE_NAME);
const BAN_REASON = 'Honeypot: tuzak kanala mesaj gönderdi (spam bot / ele geçirilmiş hesap şüphesi)';
const DAY = 24 * 60 * 60 * 1000;
const UNBAN_LINK_TTL = 14 * DAY;      // DM'deki "Yasağımı Kaldır" linki bu süre geçerli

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
      'temizlenir. Gerçek bir kişiysen DM\'den gelen **Yasağımı Kaldır** butonuyla, robot olmadığını doğrulayıp ' +
      'yasağını hemen kaldırabilirsin.'
    ))
    .addSeparatorComponents(new SeparatorBuilder().setSpacing(SeparatorSpacingSize.Large).setDivider(true))
    .addTextDisplayComponents(new TextDisplayBuilder().setContent(
      '### Honeypot istatistikleri\n' +
      `**${guild?.name || 'Sunucu'}**\n` +
      `Toplam yasaklanan: \`${fmt(s.total)}\`\n` +
      `* <#${config.TMT_HONEYPOT_CHANNEL_ID}>: \`${fmt(s.total)}\`\n` +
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
  const guild = await client.guilds.fetch(config.TMT_GUILD_ID).catch(() => null);
  const channel = guild && await guild.channels.fetch(config.TMT_HONEYPOT_CHANNEL_ID).catch(() => null);
  if (!channel || !channel.isTextBased?.()) return;

  const meta = getMeta();
  const payload = buildPanel();
  let existing = meta?.messageId && await channel.messages.fetch(meta.messageId).catch(() => null);
  if (!existing) {
    // Kayıt kaybolduysa kanalda duran Components V2 bot panelini kullan (yeniden gönderme)
    existing = await require('./panelReuse').findExistingBotPanel(channel, { match: (m) => m.flags?.has?.(32768) });
    if (existing && meta) { meta.messageId = existing.id; persist(meta); }
  }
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

// ── Kendi yasağını kaldırma (DM linki + reCAPTCHA) ──────────────────────────
const crypto = require('crypto');

function sign(userId, issuedAt) {
  const { SESSION_SECRET } = require('../../config');
  return crypto.createHmac('sha256', String(SESSION_SECRET)).update(`honeypot-unban:${userId}:${issuedAt}`).digest('hex').slice(0, 32);
}

function buildUnbanUrl(userId) {
  const { BASE_URL } = require('../../config');
  const i = Date.now().toString(36);
  return `${BASE_URL || 'https://ekoyildiz.duckdns.org'}/honeypot/unban?u=${userId}&i=${i}&s=${sign(userId, i)}`;
}

/** Linki doğrular. Geçerliyse issuedAt (ms) döner, değilse hata mesajı. */
function checkUnbanLink({ u, i, s }) {
  if (!/^\d{17,20}$/.test(String(u || '')) || !/^[0-9a-z]{1,12}$/.test(String(i || '')) || !/^[0-9a-f]{32}$/.test(String(s || ''))) {
    return { error: 'Bağlantı geçersiz.' };
  }
  const expected = sign(u, i);
  if (!crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(String(s)))) return { error: 'Bağlantı geçersiz.' };
  const issuedAt = parseInt(i, 36);
  if (!issuedAt || Date.now() - issuedAt > UNBAN_LINK_TTL) return { error: 'Bu bağlantının süresi dolmuş. Moderatörlerle iletişime geç.' };
  return { issuedAt };
}

// Kendi yasağını kaldırma hakkı yalnızca bir kez: 2. yakalanışta yasak kalıcıdır.
function canSelfUnban(userId) {
  const meta = getMeta();
  return !meta?.selfUnbans?.[userId];
}

async function getUnbanInfo(client, query) {
  const check = checkUnbanLink(query);
  if (check.error) return { valid: false, error: check.error };
  const guild = await client.guilds.fetch(config.TMT_GUILD_ID).catch(() => null);
  const user = await client.users.fetch(query.u).catch(() => null);
  const ban = guild && await guild.bans.fetch(query.u).catch(() => null);
  return {
    valid: true,
    banned: !!ban,
    guildName: guild?.name || 'TMT',
    displayName: user?.globalName || user?.username || null,
    username: user?.username || null,
    avatar: user?.displayAvatarURL?.({ size: 128, extension: 'png' }) || null
  };
}

/** reCAPTCHA geçildikten sonra çağrılır: yasağı kaldırır ve tek kullanımlık davet döner. */
async function selfUnban(client, query) {
  const check = checkUnbanLink(query);
  if (check.error) return { ok: false, error: check.error };
  const userId = query.u;

  const guild = await client.guilds.fetch(config.TMT_GUILD_ID).catch(() => null);
  if (!guild) return { ok: false, error: 'Sunucuya şu an ulaşılamıyor. Biraz sonra tekrar dene.' };

  const ban = await guild.bans.fetch(userId).catch(() => null);
  if (ban) {
    if (!String(ban.reason || '').startsWith('Honeypot')) {
      return { ok: false, error: 'Bu yasak tuzak kanal yüzünden verilmemiş; buradan kaldırılamaz. Moderatörlerle iletişime geç.' };
    }
    if (!canSelfUnban(userId)) {
      return { ok: false, error: 'Bu hakkı daha önce kullandın. Tuzak kanala 2. kez yazdığın için yasağın kalıcıdır.' };
    }
    await guild.bans.remove(userId, 'Honeypot: kullanıcı kuralları kabul edip robot doğrulamasıyla yasağını kaldırdı (tek hak)');
    const meta = getMeta();
    if (meta) {
      meta.selfUnbans = { ...(meta.selfUnbans || {}), [userId]: new Date().toISOString() };
      persist(meta);
    }
    console.log(`[Honeypot] ${userId} yasağını kendisi kaldırdı.`);
  }

  // Tek kullanımlık, 1 gün geçerli davet
  let inviteUrl = null;
  try {
    const { TMT_RULES_CHANNEL_ID } = require('../../config');
    const channel = await guild.channels.fetch(TMT_RULES_CHANNEL_ID).catch(() => null)
      || guild.systemChannel
      || guild.channels.cache.find(c => c.isTextBased?.() && c.permissionsFor?.(guild.members.me)?.has('CreateInstantInvite'));
    const invite = channel && await channel.createInvite({ maxAge: 86400, maxUses: 1, unique: true, reason: 'Honeypot yasağı kaldırıldı' });
    inviteUrl = invite?.url || null;
  } catch (err) {
    console.warn('[Honeypot] Davet oluşturulamadı:', err.message);
  }

  return { ok: true, alreadyUnbanned: !ban, inviteUrl, guildName: guild.name };
}

function buildBanDm(guildName, unbanUrl) {
  const container = new ContainerBuilder()
    .addSectionComponents(
      new SectionBuilder()
        .addTextDisplayComponents(
          new TextDisplayBuilder().setContent(`## ${guildName} sunucusundan yasaklandın`),
          new TextDisplayBuilder().setContent(
            'Hesabın, kimsenin yazmaması gereken **tuzak (honeypot) kanalına** mesaj gönderdi. Bu genelde spam ' +
            'botlarının veya ele geçirilmiş hesapların yaptığı bir şeydir.'
          )
        )
        .setThumbnailAccessory(new ThumbnailBuilder().setURL(`attachment://${IMAGE_NAME}`))
    )
    .addSeparatorComponents(new SeparatorBuilder().setSpacing(SeparatorSpacingSize.Small).setDivider(true))
    .addTextDisplayComponents(new TextDisplayBuilder().setContent(
      '**Gerçek bir kişiysen yasağını hemen kaldırabilirsin:**\n' +
      '1. Aşağıdaki **Yasağımı Kaldır** butonuna bas.\n' +
      '2. Açılan sayfada kuralları kabul et ve **Ben robot değilim** kutucuğunu işaretle.\n' +
      '3. Yasağın kalkar ve sunucu davet linki otomatik açılır.'
    ))
    .addSeparatorComponents(new SeparatorBuilder().setSpacing(SeparatorSpacingSize.Small).setDivider(true))
    .addTextDisplayComponents(new TextDisplayBuilder().setContent(
      '**Geri dönerken şunları kabul etmiş olursun:**\n' +
      '- Tuzak kanala **bir daha mesaj yazmayacaksın**.\n' +
      '- NSFW ve benzeri botlara, ne olduğunu bilmeden **hesabında yetki/erişim izni vermeyeceksin**.\n' +
      '- Yetki verirsen ve hesabın ele geçirilip reklam atarsa, **2. seferde kalıcı olarak yasaklanırsın**; ' +
      'bu buton bir daha gelmez.\n\n' +
      'Bu mesajı sen göndermediysen hesabın ele geçirilmiş olabilir: **Discord şifreni değiştir**, iki adımlı ' +
      'doğrulamayı aç ve *Ayarlar → Yetkili Uygulamalar* bölümünden tanımadığın uygulamaların yetkisini kaldır.'
    ))
    .addActionRowComponents(new ActionRowBuilder().addComponents(
      new ButtonBuilder().setLabel('Yasağımı Kaldır').setStyle(ButtonStyle.Link).setURL(unbanUrl)
    ))
    .addTextDisplayComponents(new TextDisplayBuilder().setContent('-# Link 14 gün geçerlidir, yalnızca sana özeldir ve bir kez kullanılabilir.'));
  return {
    components: [container],
    files: [new AttachmentBuilder(IMAGE_PATH, { name: IMAGE_NAME })],
    flags: MessageFlags.IsComponentsV2
  };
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

  // Yasaklamadan önce DM (sonrasında ortak sunucu kalmayınca DM gidemeyebilir).
  // Kendi yasağını kaldırma hakkı yoksa (kısa sürede tekrar yakalandıysa) moderatör itirazı gönderilir.
  try {
    if (canSelfUnban(message.author.id)) {
      await message.author.send(buildBanDm(message.guild.name, buildUnbanUrl(message.author.id)));
    } else {
      const { sendAppealDM } = require('./banAppeal');
      await sendAppealDM(message.author, message.guild.name, message.guild.id,
        'Tuzak (honeypot) kanalına 2. kez mesaj gönderdi; kendi yasağını kaldırma hakkı daha önce kullanıldığı için yasak kalıcıdır.', 'ban');
    }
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
  buildUnbanUrl,
  checkUnbanLink,
  getUnbanInfo,
  selfUnban,
  buildBanDm,
  ensureHoneypotPanel,
  handleHoneypotMessage,
  handleHoneypotButton,
  buildPanel,
  buildInfo,
  getStats
};
