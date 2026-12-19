'use strict';

/**
 * TMT Açık Beta Açılış Töreni — Kişiselleştirilmiş DM Bilgilendirme, RSVP Takip ve Admin Raporlama Servisi.
 *
 * Hedef kitle segmentleri:
 *  - tmt_yk   : TMT Yönetim Kurulu / Ordu Yönetimi rolleri olanlar
 *  - transfer : Transfer başvurusu / transfer ticket kaydı olanlar
 *  - normal   : Ana TMT sunucusundaki diğer tüm üyeler (botlar hariç)
 *
 * Veriler MongoDB `tmt_opening_ceremony_rsvps` koleksiyonunda saklanır ve
 * tmt.my.to/yonetim → "Açılış Töreni Bilgilendirme" sekmesinde grafik + kişi kişi gösterilir.
 */

const mongoose = require('mongoose');
const {
  EmbedBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
} = require('discord.js');
const { TMT_GUILD_ID } = require('../../config');

const CAMPAIGN_KEY = 'tmt-acilis-2026-12-19';
const COLLECTION_NAME = 'tmt_opening_ceremony_rsvps';
const EVENT_TIME_LABEL = 'Bugün — 19.30 (TSİ)';

const TMT_YK_ROLE_IDS = new Set([
  '1579262458252623903', // Grup Yönetimi
  '1579262457040605205', // Ordu Yönetimi Başkanlığı
  '1579262456134500412', // Yönetim Kurulu Başkanı
  '1579262456285634660', // Ordu Yönetimi
  '1579262455853482096', // Yönetim Kurulu Başkan Y.
  '1579262454704246806', // Yönetim Kurulu
  '1579262455060889640', // Stajyer Yönetim Kurulu
  '1579262448622370927', // Yönetim Ekibi
]);

const SEGMENT_META = {
  tmt_yk: {
    label: 'TMT YK',
    title: 'TMT Yönetim Kurulu — Açılış Töreni Davetiyesi',
    color: 0xc46fc0,
    tasks: [
      '1. Saat **19.15** itibarıyla oyunda hazır olup tören alanı, sahne ve bölük düzenini kontrol et.',
      '2. Oyun içi komuta/yönetici yetkilerini ve Discord rütbe senkronunu (`/update`) önceden doğrula.',
      '3. Tören boyunca yeni katılan ve transfer olan personeli doğru saflara yönlendir.',
      '4. Açık Beta sırasında tespit edilen hata veya aksaklıkları anında YK kanalına not düş.',
    ],
  },
  transfer: {
    label: 'Transfer',
    title: 'Transfer Personel — TMT Açılış Töreni Davetiyesi',
    color: 0x6e86d8,
    tasks: [
      '1. Oyuna girmeden önce **TMT Roblox grubuna** katıldığından ve sunucuda `/verify` + `/update` ile hesabını bağladığından emin ol.',
      '2. Oyuna girince transferle aldığın rütbenin ve branş/birim rolünün doğru yansıdığını kontrol et; eksik varsa destek/transfer kanalından bildir.',
      '3. Saat **19.30** açılış töreninden 5–10 dakika önce oyunda olup kendi rütbe ve birlik safında yerini al.',
      '4. Açık Beta olduğu için ufak hatalar çıkabilir; gördüğün sorunları ekran görüntüsüyle geri bildirim kanalına iletebilirsin.',
    ],
  },
  normal: {
    label: 'Normal Üye',
    title: 'TMT Açık Beta — Açılış Töreni Davetiyesi',
    color: 0xf5a85e,
    tasks: [
      '1. Oyuna girmeden önce **TMT Roblox grubuna** katıl ve sunucuda `/verify` veya `/update` ile hesabını bağla.',
      '2. Saat **19.30**\'da başlayacak açılış töreninden 5–10 dakika önce oyuna girip tören alanında hazır bulun.',
      '3. Oyun içinde komutanların yönlendirdiği safta sıraya geç ve tören düzenini koru.',
      '4. Açık Beta olduğu için hatalar çıkabilir; karşılaştığın sorunları destek/geri bildirim kanallarından bize bildirebilirsin.',
    ],
  },
};

const STATUS_LABELS = {
  attending: 'Katılacak',
  not_attending: 'Katılmayacak',
  maybe: 'Belki / Geç Kalabilir',
  pending: 'Yanıt Yok',
};

let activeJob = {
  running: false,
  processed: 0,
  total: 0,
  sent: 0,
  failed: 0,
  skipped: 0,
  startedAt: null,
  finishedAt: null,
  lastError: null,
};

function getCollection() {
  const c = mongoose.connection;
  if (!c || c.readyState !== 1 || !c.db) {
    throw new Error('MongoDB bağlantısı hazır değil.');
  }
  return c.db.collection(COLLECTION_NAME);
}

let indexesEnsured = false;
async function ensureIndexes() {
  if (indexesEnsured) return;
  try {
    const col = getCollection();
    await Promise.all([
      col.createIndex({ campaignKey: 1, userId: 1 }, { unique: true }),
      col.createIndex({ campaignKey: 1, segment: 1, status: 1 }),
      col.createIndex({ campaignKey: 1, respondedAt: -1 }),
    ]);
    indexesEnsured = true;
  } catch (err) {
    console.warn('[TMTOpening] Index oluşturulamadı:', err.message);
  }
}

function buildOpeningCeremonyDmPayload(segment, displayName, selectedStatus = null) {
  const meta = SEGMENT_META[segment] || SEGMENT_META.normal;
  const greeting = displayName ? `Merhaba **${displayName}**,` : 'Merhaba,';

  const embed = new EmbedBuilder()
    .setColor(meta.color)
    .setTitle(`🎖️ ${meta.title}`)
    .setDescription(
      `${greeting}\n\n` +
      `Seni **TMT Açık Beta Açılış Töreni**'ne davet ediyoruz!\n\n` +
      `📅 **Tören Saati:** **${EVENT_TIME_LABEL}**\n` +
      `🧪 **Durum:** **Açık Beta** — *Hatalar çıkabilir, bu bir açık beta açılışıdır.*\n` +
      `🏷️ **Kitle:** **${meta.label}**`
    )
    .addFields(
      {
        name: '📋 Oyuna Girince Yapman Gerekenler',
        value: meta.tasks.join('\n'),
      },
      {
        name: '🗳️ Katılım Durumunu Bildir',
        value:
          selectedStatus && STATUS_LABELS[selectedStatus]
            ? `Mevcut seçimin: **${STATUS_LABELS[selectedStatus]}** *(aşağıdaki butonlardan istediğin zaman değiştirebilirsin)*`
            : 'Açılış törenine **katılacak mısın, katılmayacak mısın?** Aşağıdaki butonlardan tek tıkla bildir:',
      }
    )
    .setThumbnail('https://tmt.my.to/public/tmt/logo.png')
    .setImage('https://tmt.my.to/public/tmt/og-banner.jpg')
    .setFooter({ text: 'TMT • Açılış Töreni Bilgilendirme (Bugün 19.30 • Açık Beta)' })
    .setTimestamp();

  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId('tmt_open_rsvp:attending')
      .setLabel(selectedStatus === 'attending' ? '✅ Katılacağım (Seçili)' : '✅ Katılacağım')
      .setStyle(ButtonStyle.Success),
    new ButtonBuilder()
      .setCustomId('tmt_open_rsvp:not_attending')
      .setLabel(selectedStatus === 'not_attending' ? '❌ Katılamayacağım (Seçili)' : '❌ Katılamayacağım')
      .setStyle(ButtonStyle.Danger),
    new ButtonBuilder()
      .setCustomId('tmt_open_rsvp:maybe')
      .setLabel(selectedStatus === 'maybe' ? '🕒 Belki / Geç Kalabilirim (Seçili)' : '🕒 Belki / Geç Kalabilirim')
      .setStyle(ButtonStyle.Secondary)
  );

  return { embeds: [embed], components: [row] };
}

/**
 * MongoDB ticket kayıtları + açık transfer kanallarından transfer olmuş kullanıcı ID'lerini toplar.
 */
async function collectTransferUserIds(guild) {
  const ids = new Set();
  try {
    const db = mongoose.connection?.db;
    if (db) {
      const [archDocs, ticketDocs] = await Promise.all([
        db.collection('tmt_ticket_archive')
          .find({ category: { $regex: 'transfer', $options: 'i' } }, { projection: { userId: 1 } })
          .toArray()
          .catch(() => []),
        db.collection('tickets')
          .find({ category: { $regex: 'transfer', $options: 'i' } }, { projection: { userId: 1 } })
          .toArray()
          .catch(() => []),
      ]);
      for (const d of archDocs) if (d.userId) ids.add(String(d.userId));
      for (const d of ticketDocs) if (d.userId) ids.add(String(d.userId));
    }
  } catch (err) {
    console.warn('[TMTOpening] Transfer ticket tarama hatası:', err.message);
  }

  // Açık transfer ticket kanallarındaki izin verilen kullanıcıları da ekle
  try {
    if (guild) {
      await guild.channels.fetch().catch(() => {});
      for (const ch of guild.channels.cache.values()) {
        if (!ch || !ch.name || !/transfer/i.test(ch.name)) continue;
        const topicMatch = String(ch.topic || '').match(/\b(\d{17,20})\b/);
        if (topicMatch) ids.add(topicMatch[1]);
        if (ch.permissionOverwrites?.cache) {
          for (const ow of ch.permissionOverwrites.cache.values()) {
            if (ow.type === 1 && ow.id) ids.add(String(ow.id));
          }
        }
      }
    }
  } catch (_) {}

  return ids;
}

async function discordRest(method, path, body) {
  const token = process.env.TOKEN;
  if (!token) throw new Error('Bot TOKEN bulunamadı.');
  const r = await fetch(`https://discord.com/api/v10${path}`, {
    method,
    headers: {
      Authorization: `Bot ${token}`,
      'Content-Type': 'application/json',
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await r.text();
  let json = null;
  try { json = JSON.parse(text); } catch (_) {}
  if (!r.ok) {
    const err = new Error(json?.message || `Discord REST ${r.status}`);
    err.status = r.status;
    throw err;
  }
  return json;
}

function buildOpeningCeremonyRestPayload(segment, displayName, selectedStatus = null) {
  const payload = buildOpeningCeremonyDmPayload(segment, displayName, selectedStatus);
  return {
    embeds: payload.embeds.map((e) => (typeof e.toJSON === 'function' ? e.toJSON() : e)),
    components: payload.components.map((c) => (typeof c.toJSON === 'function' ? c.toJSON() : c)),
  };
}

async function sendDmViaRest(userId, segment, displayName, selectedStatus = null) {
  const dmCh = await discordRest('POST', '/users/@me/channels', { recipient_id: String(userId) });
  const body = buildOpeningCeremonyRestPayload(segment, displayName, selectedStatus);
  return discordRest('POST', `/channels/${dmCh.id}/messages`, body);
}

/**
 * Ana TMT sunucusundaki tüm (bot olmayan) üyeleri tmt_yk / transfer / normal olarak sınıflandırır.
 * Discord client hazır değilse (HA standby / web-only) doğrudan Discord REST API ile çalışır.
 */
async function classifyTmtMembers(client) {
  const ready = Boolean(client && typeof client.isReady === 'function' && client.isReady());
  let guild = null;
  let rawMembers = [];

  if (ready) {
    guild = await client.guilds.fetch(TMT_GUILD_ID).catch(() => null);
    if (guild) {
      const members = await guild.members.fetch();
      for (const m of members.values()) {
        if (m.user.bot) continue;
        rawMembers.push({
          member: m,
          userId: m.user.id,
          username: m.user.username,
          displayName: m.displayName || m.user.globalName || m.user.username,
          avatar: m.user.displayAvatarURL({ size: 64 }),
          roleIds: m.roles?.cache ? [...m.roles.cache.keys()] : [],
        });
      }
    }
  }

  if (rawMembers.length === 0) {
    // REST API fallback
    let after = '0';
    while (true) {
      const batch = await discordRest('GET', `/guilds/${TMT_GUILD_ID}/members?limit=1000&after=${after}`);
      if (!Array.isArray(batch) || batch.length === 0) break;
      for (const m of batch) {
        if (m.user?.bot) continue;
        const avatarHash = m.user?.avatar;
        const avatarUrl = avatarHash
          ? `https://cdn.discordapp.com/avatars/${m.user.id}/${avatarHash}.png?size=64`
          : `https://cdn.discordapp.com/embed/avatars/0.png`;
        rawMembers.push({
          member: null,
          userId: m.user.id,
          username: m.user.username,
          displayName: m.nick || m.user.global_name || m.user.username,
          avatar: avatarUrl,
          roleIds: Array.isArray(m.roles) ? m.roles : [],
        });
      }
      if (batch.length < 1000) break;
      after = batch[batch.length - 1].user.id;
    }
  }

  const transferIds = await collectTransferUserIds(guild);

  // REST fallback: açık transfer kanallarını da REST üzerinden tara
  if (!guild) {
    try {
      const chs = await discordRest('GET', `/guilds/${TMT_GUILD_ID}/channels`);
      for (const ch of (Array.isArray(chs) ? chs : [])) {
        if (!ch?.name || !/transfer/i.test(ch.name)) continue;
        const topicMatch = String(ch.topic || '').match(/\b(\d{17,20})\b/);
        if (topicMatch) transferIds.add(topicMatch[1]);
        for (const ow of (Array.isArray(ch.permission_overwrites) ? ch.permission_overwrites : [])) {
          if (ow.type === 1 && ow.id) transferIds.add(String(ow.id));
        }
      }
    } catch (_) {}
  }

  const list = rawMembers.map((u) => {
    let segment = 'normal';
    if (u.roleIds.some((id) => TMT_YK_ROLE_IDS.has(id))) segment = 'tmt_yk';
    else if (transferIds.has(u.userId)) segment = 'transfer';
    return {
      member: u.member,
      userId: u.userId,
      username: u.username,
      displayName: u.displayName,
      avatar: u.avatar,
      segment,
    };
  });

  // YK → Transfer → Normal sırasıyla gönder
  const order = { tmt_yk: 0, transfer: 1, normal: 2 };
  list.sort((a, b) => order[a.segment] - order[b.segment]);
  return list;
}

/**
 * Kullanıcı DM'deki Katılacağım / Katılamayacağım / Belki butonuna bastığında çalışır.
 */
async function handleOpeningCeremonyButton(interaction) {
  const status = String(interaction.customId || '').split(':')[1];
  if (!['attending', 'not_attending', 'maybe'].includes(status)) {
    return interaction.reply({ content: 'Geçersiz seçim.', ephemeral: true }).catch(() => {});
  }

  await ensureIndexes();
  const col = getCollection();
  const user = interaction.user;
  const now = new Date();

  // Mevcut kaydı bul (segment bilgisi korunur; yoksa sunucudan tespit edilir)
  const existing = await col.findOne({ campaignKey: CAMPAIGN_KEY, userId: user.id }).catch(() => null);
  let segment = existing?.segment || 'normal';

  if (!existing) {
    try {
      const guild = await interaction.client.guilds.fetch(TMT_GUILD_ID).catch(() => null);
      const member = guild ? await guild.members.fetch(user.id).catch(() => null) : null;
      if (member) {
        const rIds = [...member.roles.cache.keys()];
        if (rIds.some((id) => TMT_YK_ROLE_IDS.has(id))) segment = 'tmt_yk';
        else {
          const tIds = await collectTransferUserIds(guild);
          if (tIds.has(user.id)) segment = 'transfer';
        }
      }
    } catch (_) {}
  }

  const displayName = existing?.displayName || user.globalName || user.username;
  const avatar = user.displayAvatarURL({ size: 64 });

  await col.updateOne(
    { campaignKey: CAMPAIGN_KEY, userId: user.id },
    {
      $set: {
        username: user.username,
        displayName,
        avatar,
        segment,
        status,
        dmSent: true,
        respondedAt: now,
        updatedAt: now,
      },
      $setOnInsert: {
        campaignKey: CAMPAIGN_KEY,
        userId: user.id,
        sentAt: now,
        dmError: null,
      },
    },
    { upsert: true }
  );

  // DM mesajını seçili duruma göre güncelle
  const updatedPayload = buildOpeningCeremonyDmPayload(segment, displayName, status);
  await interaction.update(updatedPayload).catch(async () => {
    await interaction.deferUpdate().catch(() => {});
  });

  const confirmTexts = {
    attending: '✅ Harika! **Katılacağım** olarak kaydedildin. Bugün saat **19.30**\'da TMT Açık Beta açılış töreninde görüşmek üzere!',
    not_attending: '❌ Bilgilendirme için teşekkürler, **Katılamayacağım** olarak kaydedildin. Fikrin değişirse yukarıdaki butonlardan güncelleyebilirsin.',
    maybe: '🕒 **Belki / Geç Kalabilirim** olarak kaydedildin. Müsait olduğunda oyuna bekleriz, kararını butonlardan güncelleyebilirsin.',
  };

  await interaction.followUp({ content: confirmTexts[status], ephemeral: true }).catch(() => {});
}

/**
 * Seçilen segmentlere (veya herkese) DM gönderir ve MongoDB'ye kaydeder.
 */
async function sendOpeningCeremonyDms(client, options = {}) {
  if (activeJob.running) {
    return { started: false, reason: 'Zaten devam eden bir gönderim işlemi var.', job: { ...activeJob } };
  }

  await ensureIndexes();
  const col = getCollection();
  const onlyMissing = options.onlyMissing !== false;
  const segmentFilter = options.segment && options.segment !== 'all' ? options.segment : null;

  const classified = await classifyTmtMembers(client);
  const targets = segmentFilter ? classified.filter((u) => u.segment === segmentFilter) : classified;

  const existingDocs = await col.find({ campaignKey: CAMPAIGN_KEY }).toArray();
  const existingMap = new Map(existingDocs.map((d) => [d.userId, d]));

  activeJob = {
    running: true,
    processed: 0,
    total: targets.length,
    sent: 0,
    failed: 0,
    skipped: 0,
    startedAt: new Date().toISOString(),
    finishedAt: null,
    lastError: null,
  };

  const run = async () => {
    try {
      for (const t of targets) {
        const prev = existingMap.get(t.userId);
        if (onlyMissing && prev && prev.dmSent) {
          activeJob.skipped++;
          activeJob.processed++;
          continue;
        }

        const selectedPrev = prev?.status && prev.status !== 'pending' ? prev.status : null;
        let dmSent = false;
        let dmError = null;
        try {
          if (t.member && t.member.user) {
            const payload = buildOpeningCeremonyDmPayload(t.segment, t.displayName, selectedPrev);
            await t.member.user.send(payload);
          } else {
            await sendDmViaRest(t.userId, t.segment, t.displayName, selectedPrev);
          }
          dmSent = true;
          activeJob.sent++;
        } catch (err) {
          dmSent = false;
          dmError = String(err?.message || 'DM gönderilemedi').slice(0, 140);
          activeJob.failed++;
        }

        const now = new Date();
        await col.updateOne(
          { campaignKey: CAMPAIGN_KEY, userId: t.userId },
          {
            $set: {
              username: t.username,
              displayName: t.displayName,
              avatar: t.avatar,
              segment: t.segment,
              dmSent,
              dmError,
              sentAt: now,
              updatedAt: now,
            },
            $setOnInsert: {
              campaignKey: CAMPAIGN_KEY,
              userId: t.userId,
              status: 'pending',
              respondedAt: null,
            },
          },
          { upsert: true }
        );

        activeJob.processed++;
        // Discord DM rate-limit koruması
        await new Promise((r) => setTimeout(r, 380));
      }
    } catch (err) {
      activeJob.lastError = err.message;
      console.error('[TMTOpening] Toplu DM hatası:', err);
    } finally {
      activeJob.running = false;
      activeJob.finishedAt = new Date().toISOString();
    }
  };

  if (options.wait) {
    await run();
  } else {
    run();
  }

  return { started: true, job: { ...activeJob } };
}

/**
 * Tek bir kullanıcıya test DM'i gönderir (admin önizleme için).
 */
async function sendTestOpeningDm(client, userId, segment = 'tmt_yk') {
  if (client && typeof client.isReady === 'function' && client.isReady()) {
    const user = await client.users.fetch(userId);
    const payload = buildOpeningCeremonyDmPayload(segment, user.globalName || user.username, null);
    await user.send(payload);
    return { ok: true, userId, segment };
  }
  const u = await discordRest('GET', `/users/${userId}`);
  await sendDmViaRest(userId, segment, u?.global_name || u?.username || '', null);
  return { ok: true, userId, segment, via: 'rest' };
}

/**
 * tmt.my.to/yonetim → "Açılış Töreni Bilgilendirme" sekmesi için özet + grafik + kişi kişi verisi.
 */
async function getOpeningCeremonyReport() {
  await ensureIndexes();
  const col = getCollection();
  const docs = await col.find({ campaignKey: CAMPAIGN_KEY }).toArray();

  const summary = {
    total: docs.length,
    dmSent: 0,
    dmFailed: 0,
    attending: 0,
    notAttending: 0,
    maybe: 0,
    noResponse: 0,
    responded: 0,
    responseRate: 0,
    attendanceRate: 0,
  };

  const bySegment = {
    tmt_yk: { key: 'tmt_yk', label: 'TMT YK', total: 0, dmSent: 0, dmFailed: 0, attending: 0, notAttending: 0, maybe: 0, noResponse: 0 },
    transfer: { key: 'transfer', label: 'Transfer', total: 0, dmSent: 0, dmFailed: 0, attending: 0, notAttending: 0, maybe: 0, noResponse: 0 },
    normal: { key: 'normal', label: 'Normal Üye', total: 0, dmSent: 0, dmFailed: 0, attending: 0, notAttending: 0, maybe: 0, noResponse: 0 },
  };

  const timelineMap = new Map();

  for (const d of docs) {
    const seg = bySegment[d.segment] || bySegment.normal;
    seg.total++;
    if (d.dmSent) { summary.dmSent++; seg.dmSent++; }
    else { summary.dmFailed++; seg.dmFailed++; }

    if (d.status === 'attending') { summary.attending++; seg.attending++; summary.responded++; }
    else if (d.status === 'not_attending') { summary.notAttending++; seg.notAttending++; summary.responded++; }
    else if (d.status === 'maybe') { summary.maybe++; seg.maybe++; summary.responded++; }
    else { summary.noResponse++; seg.noResponse++; }

    if (d.respondedAt) {
      const dt = new Date(d.respondedAt);
      const key = `${String(dt.getHours()).padStart(2, '0')}:00`;
      const b = timelineMap.get(key) || { hour: key, attending: 0, notAttending: 0, maybe: 0 };
      if (d.status === 'attending') b.attending++;
      else if (d.status === 'not_attending') b.notAttending++;
      else if (d.status === 'maybe') b.maybe++;
      timelineMap.set(key, b);
    }
  }

  summary.responseRate = summary.dmSent > 0 ? Math.round((summary.responded / summary.dmSent) * 100) : 0;
  summary.attendanceRate = summary.responded > 0 ? Math.round((summary.attending / summary.responded) * 100) : 0;

  const segOrder = { tmt_yk: 0, transfer: 1, normal: 2 };
  const statusOrder = { attending: 0, maybe: 1, not_attending: 2, pending: 3 };

  const records = docs
    .map((d) => ({
      userId: d.userId,
      username: d.username || '',
      displayName: d.displayName || d.username || d.userId,
      avatar: d.avatar || '',
      segment: d.segment || 'normal',
      segmentLabel: SEGMENT_META[d.segment]?.label || 'Normal Üye',
      dmSent: !!d.dmSent,
      dmError: d.dmError || null,
      status: d.status || 'pending',
      statusLabel: STATUS_LABELS[d.status] || 'Yanıt Yok',
      sentAt: d.sentAt || null,
      respondedAt: d.respondedAt || null,
    }))
    .sort((a, b) => {
      if (a.respondedAt && b.respondedAt) return new Date(b.respondedAt) - new Date(a.respondedAt);
      if (a.respondedAt) return -1;
      if (b.respondedAt) return 1;
      const so = (segOrder[a.segment] ?? 9) - (segOrder[b.segment] ?? 9);
      if (so !== 0) return so;
      return (statusOrder[a.status] ?? 9) - (statusOrder[b.status] ?? 9);
    });

  const timeline = [...timelineMap.values()].sort((a, b) => a.hour.localeCompare(b.hour));

  return {
    campaign: {
      key: CAMPAIGN_KEY,
      title: 'TMT Açık Beta — Açılış Töreni Bilgilendirme',
      timeLabel: EVENT_TIME_LABEL,
      betaNotice: 'Hatalar çıkabilir — bu bir Açık Beta açılışıdır.',
    },
    summary,
    bySegment: [bySegment.tmt_yk, bySegment.transfer, bySegment.normal],
    timeline,
    records,
    job: { ...activeJob },
  };
}

module.exports = {
  CAMPAIGN_KEY,
  TMT_YK_ROLE_IDS,
  buildOpeningCeremonyDmPayload,
  classifyTmtMembers,
  handleOpeningCeremonyButton,
  sendOpeningCeremonyDms,
  sendTestOpeningDm,
  getOpeningCeremonyReport,
};
