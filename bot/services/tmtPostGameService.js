'use strict';

/**
 * TMT Açık Beta — Oyundan Sonra Bilgilendirme DM, Yarın Etkinlik Katılımı,
 * Açılış Töreni Yıldız Puanlama (1-5) ve Yorum Sistemi.
 *
 * Veriler MongoDB `tmt_post_game_feedback` koleksiyonunda saklanır ve
 * tmt.my.to/yonetim → "Açılış Töreni Bilgilendirme" → "Oyundan Sonra Bilgilendirme"
 * alt sekmesinde detaylı grafikler + yorum akışı + kişi kişi tablo olarak gösterilir.
 */

const mongoose = require('mongoose');
const {
  EmbedBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
} = require('discord.js');
const { TMT_GUILD_ID } = require('../../config');
const { classifyTmtMembers, TMT_YK_ROLE_IDS } = require('./tmtOpeningCeremonyService');

const CAMPAIGN_KEY = 'tmt-oyun-sonrasi-2026-12-19';
const COLLECTION_NAME = 'tmt_post_game_feedback';

const CHOICE_LABELS = {
  fix_full_play: 'EVET, hatalar düzelince yarın FULL oynayacağım',
  fine_as_is: 'Hayır, hataların düzeltilmesine gerek yok böyle de güzel',
  not_coming: 'Yarın gelemeyeceğim',
  pending: 'Yanıt Yok',
};

const SEGMENT_LABELS = {
  tmt_yk: 'TMT YK',
  transfer: 'Transfer',
  normal: 'Normal Üye',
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
      col.createIndex({ campaignKey: 1, choice: 1 }),
      col.createIndex({ campaignKey: 1, rating: 1 }),
      col.createIndex({ campaignKey: 1, updatedAt: -1 }),
    ]);
    indexesEnsured = true;
  } catch (err) {
    console.warn('[TMTPostGame] Index oluşturulamadı:', err.message);
  }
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

function starsText(rating) {
  const n = Number(rating) || 0;
  if (n < 1 || n > 5) return 'Henüz puan verilmedi';
  return '⭐'.repeat(n) + '☆'.repeat(5 - n) + ` (${n}/5)`;
}

function buildPostGameDmPayload(displayName, state = {}) {
  const greeting = displayName ? `Merhaba **${displayName}**,` : 'Merhaba,';
  const choice = state.choice && state.choice !== 'pending' ? state.choice : null;
  const rating = Number(state.rating) || 0;
  const comment = state.comment ? String(state.comment).trim() : '';

  const embed = new EmbedBuilder()
    .setColor(0xc46fc0)
    .setTitle('🎖️ Oyuna Hoş Geldiniz! — TMT Açık Beta & Yarın Programı')
    .setDescription(
      `${greeting}\n\n` +
      `**Oyuna hoş geldiniz!** Umarım oyunu beğenmişsinizdir. ❤️\n\n` +
      `🛠️ Oyundaki hataları sizin için düzeltip **yarın kasmasız ve lagsız** bir şekilde sizlerle olacağız. ` +
      `Lütfen karşılaştığınız tüm hataları sunucudaki **hata kanalına** atın!\n\n` +
      `📅 **Yarın Gelecek misin?**\n` +
      `Yarın birlikte **sabah eğitimi ve etkinliği** yapıp, oyunda **etkinlik ve piyasa** ile beraber ` +
      `**TMT'de özel etkinlikler ve madalya etkinliği** yapacağız! 🏅`
    )
    .addFields(
      {
        name: '🗳️ Yarın Katılım & Oyun Tercihin',
        value: choice
          ? `Seçimin: **${CHOICE_LABELS[choice]}** *(aşağıdan değiştirebilirsin)*`
          : 'Aşağıdaki butonlardan yarınki katılımını ve oyun hakkındaki tercihini seç:',
      },
      {
        name: '⭐ Açılış Töreni Puanın & Yorumun',
        value:
          `**Puan:** ${starsText(rating)}\n` +
          `**Yorum:** ${comment ? `*"${comment.slice(0, 220)}"*` : 'Henüz yorum yazılmadı — **Yorum Yaz** butonuna basarak görüşünü paylaşabilirsin!'}`,
      }
    )
    .setThumbnail('https://tmt.my.to/public/tmt/logo.png')
    .setImage('https://tmt.my.to/public/tmt/og-banner.jpg')
    .setFooter({ text: 'TMT • Oyundan Sonra Bilgilendirme & Açılış Töreni Değerlendirme' })
    .setTimestamp();

  // Satır 1: Yarın katılım & hata düzeltme butonları (Discord label max 80 karakter)
  const row1 = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId('tmt_post_rsvp:fix_full_play')
      .setLabel(choice === 'fix_full_play' ? '✅ EVET! Hatalar düzelince yarın FULL oynayacağım (Seçili)' : '✅ EVET! Hatalar düzelince yarın FULL oynayacağım')
      .setStyle(ButtonStyle.Success),
    new ButtonBuilder()
      .setCustomId('tmt_post_rsvp:fine_as_is')
      .setLabel(choice === 'fine_as_is' ? '🔥 Hayır, düzeltilmesine gerek yok böyle de güzel (Seçili)' : '🔥 Hayır, düzeltilmesine gerek yok böyle de güzel')
      .setStyle(ButtonStyle.Primary),
    new ButtonBuilder()
      .setCustomId('tmt_post_rsvp:not_coming')
      .setLabel(choice === 'not_coming' ? '❌ Yarın gelemeyeceğim (Seçili)' : '❌ Yarın gelemeyeceğim')
      .setStyle(ButtonStyle.Secondary)
  );

  // Satır 2: Açılış törenine 1-5 yıldız ver
  const row2 = new ActionRowBuilder().addComponents(
    ...[1, 2, 3, 4, 5].map((n) =>
      new ButtonBuilder()
        .setCustomId(`tmt_post_rate:${n}`)
        .setLabel(`${n} ⭐`)
        .setStyle(rating === n ? ButtonStyle.Success : ButtonStyle.Secondary)
    )
  );

  // Satır 3: Yorum Yaz modalı
  const row3 = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId('tmt_post_comment_modal')
      .setLabel(comment ? '✍️ Yorumunu Düzenle' : '✍️ Açılış Töreni Hakkında Yorum Yaz')
      .setStyle(ButtonStyle.Primary)
  );

  return { embeds: [embed], components: [row1, row2, row3] };
}

function buildPostGameRestPayload(displayName, state = {}) {
  const payload = buildPostGameDmPayload(displayName, state);
  return {
    embeds: payload.embeds.map((e) => (typeof e.toJSON === 'function' ? e.toJSON() : e)),
    components: payload.components.map((c) => (typeof c.toJSON === 'function' ? c.toJSON() : c)),
  };
}

async function sendDmViaRest(userId, displayName, state = {}) {
  const dmCh = await discordRest('POST', '/users/@me/channels', { recipient_id: String(userId) });
  const body = buildPostGameRestPayload(displayName, state);
  return discordRest('POST', `/channels/${dmCh.id}/messages`, body);
}

async function detectSegment(client, userId) {
  try {
    const guild = await client.guilds.fetch(TMT_GUILD_ID).catch(() => null);
    const member = guild ? await guild.members.fetch(userId).catch(() => null) : null;
    if (member) {
      const rIds = [...member.roles.cache.keys()];
      if (rIds.some((id) => TMT_YK_ROLE_IDS.has(id))) return 'tmt_yk';
    }
    const db = mongoose.connection?.db;
    if (db) {
      const hasTr = await db.collection('tmt_ticket_archive').findOne({
        userId: String(userId),
        category: { $regex: 'transfer', $options: 'i' },
      }).catch(() => null);
      if (hasTr) return 'transfer';
    }
  } catch (_) {}
  return 'normal';
}

/**
 * DM buton etkileşimlerini işler:
 *  - tmt_post_rsvp:<choice>
 *  - tmt_post_rate:<1-5>
 *  - tmt_post_comment_modal
 */
async function handlePostGameButton(interaction) {
  const customId = String(interaction.customId || '');
  const user = interaction.user;

  if (customId === 'tmt_post_comment_modal') {
    await ensureIndexes();
    const col = getCollection();
    const prev = await col.findOne({ campaignKey: CAMPAIGN_KEY, userId: user.id }).catch(() => null);

    const modal = new ModalBuilder()
      .setCustomId('tmt_post_comment_submit')
      .setTitle('Açılış Töreni Değerlendirme & Yorum');

    const starInput = new TextInputBuilder()
      .setCustomId('rating')
      .setLabel('Açılış Törenine Puanın (1 ile 5 arası)')
      .setStyle(TextInputStyle.Short)
      .setRequired(false)
      .setMaxLength(2)
      .setPlaceholder('Örn: 5');
    if (prev?.rating) starInput.setValue(String(prev.rating));

    const commentInput = new TextInputBuilder()
      .setCustomId('comment')
      .setLabel('Açılış töreni ve oyun hakkındaki yorumun')
      .setStyle(TextInputStyle.Paragraph)
      .setRequired(true)
      .setMaxLength(800)
      .setPlaceholder('Tören nasıldı, neleri beğendin veya nelerin düzelmesini istersin?');
    if (prev?.comment) commentInput.setValue(String(prev.comment).slice(0, 800));

    modal.addComponents(
      new ActionRowBuilder().addComponents(starInput),
      new ActionRowBuilder().addComponents(commentInput)
    );
    return interaction.showModal(modal);
  }

  await ensureIndexes();
  const col = getCollection();
  const now = new Date();
  const existing = await col.findOne({ campaignKey: CAMPAIGN_KEY, userId: user.id }).catch(() => null);
  const segment = existing?.segment || await detectSegment(interaction.client, user.id);
  const displayName = existing?.displayName || user.globalName || user.username;
  const avatar = user.displayAvatarURL({ size: 64 });

  const updateFields = {
    username: user.username,
    displayName,
    avatar,
    segment,
    dmSent: true,
    updatedAt: now,
  };

  let nextChoice = existing?.choice || 'pending';
  let nextRating = existing?.rating || null;
  const nextComment = existing?.comment || null;
  let confirmMsg = '';

  if (customId.startsWith('tmt_post_rsvp:')) {
    const choice = customId.split(':')[1];
    if (!['fix_full_play', 'fine_as_is', 'not_coming'].includes(choice)) {
      return interaction.reply({ content: 'Geçersiz seçim.', ephemeral: true }).catch(() => {});
    }
    nextChoice = choice;
    updateFields.choice = choice;
    updateFields.respondedAt = now;
    if (choice === 'fix_full_play') {
      confirmMsg = '✅ Harika! **EVET, hatalar düzelince yarın FULL oynayacağım** olarak kaydedildi. Yarın sabah eğitimi, özel etkinlikler ve madalya etkinliğinde görüşürüz!';
    } else if (choice === 'fine_as_is') {
      confirmMsg = '🔥 Süper! **Hayır, hataların düzeltilmesine gerek yok böyle de güzel** olarak kaydedildi — yine de yarın daha akıcı ve lagsız hâliyle bekliyoruz!';
    } else {
      confirmMsg = '😔 Yarın gelemeyeceğin için çok üzgünüm! Eğer gelememe sebebin oyundaki hatalardan dolayıysa lütfen hatanın ekran görüntüsünü (SS) sunucudaki **hata kanalına** at ya da aşağıdaki **✍️ Yorum Yaz** butonundan neden sevmediğini / hatayı yaz — yarın senin için hemen düzeltelim!';
    }
  } else if (customId.startsWith('tmt_post_rate:')) {
    const n = parseInt(customId.split(':')[1], 10);
    if (!Number.isFinite(n) || n < 1 || n > 5) {
      return interaction.reply({ content: 'Geçersiz puan.', ephemeral: true }).catch(() => {});
    }
    nextRating = n;
    updateFields.rating = n;
    updateFields.ratedAt = now;
    if (n <= 2) {
      confirmMsg = `😢 **${n}/5 yıldız verdiğin için çok üzgünüm!** Eğer bu puan oyundaki hatalardan dolayıysa lütfen hatanın SS'ini sunucudaki **hata kanalına** at ya da hemen aşağıdaki **✍️ Hatayı / Neden Sevmediğini Yaz** butonuna basıp neyi sevmediğini veya yaşadığın hatayı yaz — yarınki güncellemede ilk iş bunu çözelim!`;
    } else {
      confirmMsg = `⭐ Açılış Törenine **${n}/5 yıldız** verdin! İstersen **✍️ Yorum Yaz** butonundan kısa bir yorum da bırakabilirsin.`;
    }
  } else {
    return;
  }

  updateFields.choice = nextChoice;
  updateFields.rating = nextRating;

  await col.updateOne(
    { campaignKey: CAMPAIGN_KEY, userId: user.id },
    {
      $set: updateFields,
      $setOnInsert: {
        campaignKey: CAMPAIGN_KEY,
        userId: user.id,
        comment: null,
        sentAt: now,
        dmError: null,
      },
    },
    { upsert: true }
  );

  const updatedPayload = buildPostGameDmPayload(displayName, {
    choice: nextChoice,
    rating: nextRating,
    comment: nextComment,
  });

  await interaction.update(updatedPayload).catch(async () => {
    await interaction.deferUpdate().catch(() => {});
  });

  const needsFeedbackBtn = (customId === 'tmt_post_rsvp:not_coming') || (customId.startsWith('tmt_post_rate:') && nextRating <= 2);
  const followUpPayload = { content: confirmMsg, ephemeral: true };
  if (needsFeedbackBtn) {
    followUpPayload.components = [
      new ActionRowBuilder().addComponents(
        new ButtonBuilder()
          .setCustomId('tmt_post_comment_modal')
          .setLabel('✍️ Hatayı / Neden Sevmediğini Yaz')
          .setStyle(ButtonStyle.Primary)
      ),
    ];
  }
  await interaction.followUp(followUpPayload).catch(() => {});
}

/**
 * Yorum modalı gönderildiğinde çalışır.
 */
async function handlePostGameModal(interaction) {
  await ensureIndexes();
  const col = getCollection();
  const user = interaction.user;
  const now = new Date();

  const rawRating = (interaction.fields.getTextInputValue('rating') || '').trim();
  const comment = (interaction.fields.getTextInputValue('comment') || '').trim().slice(0, 800);
  const parsedRating = parseInt(rawRating, 10);
  const validRating = Number.isFinite(parsedRating) && parsedRating >= 1 && parsedRating <= 5 ? parsedRating : null;

  const existing = await col.findOne({ campaignKey: CAMPAIGN_KEY, userId: user.id }).catch(() => null);
  const segment = existing?.segment || await detectSegment(interaction.client, user.id);
  const displayName = existing?.displayName || user.globalName || user.username;
  const avatar = user.displayAvatarURL({ size: 64 });

  const finalRating = validRating ?? existing?.rating ?? null;
  const setFields = {
    username: user.username,
    displayName,
    avatar,
    segment,
    dmSent: true,
    comment,
    commentedAt: now,
    updatedAt: now,
  };
  if (finalRating !== null) {
    setFields.rating = finalRating;
    setFields.ratedAt = now;
  }

  const setOnInsertModal = {
    campaignKey: CAMPAIGN_KEY,
    userId: user.id,
    choice: existing?.choice || 'pending',
    sentAt: now,
    dmError: null,
  };
  if (finalRating === null) {
    setOnInsertModal.rating = null;
  }

  await col.updateOne(
    { campaignKey: CAMPAIGN_KEY, userId: user.id },
    {
      $set: setFields,
      $setOnInsert: setOnInsertModal,
    },
    { upsert: true }
  );

  // Eğer modal mesajdan açıldıysa mesajı güncelle
  if (interaction.message && typeof interaction.message.edit === 'function') {
    const updatedPayload = buildPostGameDmPayload(displayName, {
      choice: existing?.choice || 'pending',
      rating: finalRating,
      comment,
    });
    await interaction.message.edit(updatedPayload).catch(() => {});
  }

  await interaction.reply({
    content: `✅ Yorumun kaydedildi${finalRating ? ` (**${finalRating}/5 ⭐**)` : ''}! Geri bildirimin için çok teşekkürler, yarınki etkinliklerde görüşmek üzere!`,
    ephemeral: true,
  }).catch(() => {});
}

/**
 * Ana TMT sunucusundaki herkese Oyundan Sonra Bilgilendirme DM'i gönderir.
 */
async function sendPostGameDms(client, options = {}) {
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

        const stateObj = {
          choice: prev?.choice || 'pending',
          rating: prev?.rating || null,
          comment: prev?.comment || null,
        };

        let dmSent = false;
        let dmError = null;
        try {
          if (t.member && t.member.user) {
            const payload = buildPostGameDmPayload(t.displayName, stateObj);
            await t.member.user.send(payload);
          } else {
            await sendDmViaRest(t.userId, t.displayName, stateObj);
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
              choice: 'pending',
              rating: null,
              comment: null,
              respondedAt: null,
              ratedAt: null,
              commentedAt: null,
            },
          },
          { upsert: true }
        );

        activeJob.processed++;
        await new Promise((r) => setTimeout(r, 380));
      }
    } catch (err) {
      activeJob.lastError = err.message;
      console.error('[TMTPostGame] Toplu DM hatası:', err);
    } finally {
      activeJob.running = false;
      activeJob.finishedAt = new Date().toISOString();
    }
  };

  if (options.wait) await run();
  else run();

  return { started: true, job: { ...activeJob } };
}

async function sendTestPostGameDm(client, userId) {
  if (client && typeof client.isReady === 'function' && client.isReady()) {
    const user = await client.users.fetch(userId);
    const payload = buildPostGameDmPayload(user.globalName || user.username, {});
    await user.send(payload);
    return { ok: true, userId };
  }
  const u = await discordRest('GET', `/users/${userId}`);
  await sendDmViaRest(userId, u?.global_name || u?.username || '', {});
  return { ok: true, userId, via: 'rest' };
}

/**
 * tmt.my.to/yonetim → "Açılış Töreni Bilgilendirme" → "Oyundan Sonra Bilgilendirme" raporu.
 */
async function getPostGameReport() {
  await ensureIndexes();
  const col = getCollection();
  const docs = await col.find({ campaignKey: CAMPAIGN_KEY }).toArray();

  const summary = {
    total: docs.length,
    dmSent: 0,
    dmFailed: 0,
    fixFullPlay: 0,
    fineAsIs: 0,
    notComing: 0,
    noResponse: 0,
    responded: 0,
    ratedCount: 0,
    avgRating: 0,
    commentCount: 0,
    responseRate: 0,
  };

  const starDist = { 5: 0, 4: 0, 3: 0, 2: 0, 1: 0 };
  let ratingSum = 0;

  for (const d of docs) {
    if (d.dmSent) summary.dmSent++;
    else summary.dmFailed++;

    if (d.choice === 'fix_full_play') { summary.fixFullPlay++; summary.responded++; }
    else if (d.choice === 'fine_as_is') { summary.fineAsIs++; summary.responded++; }
    else if (d.choice === 'not_coming') { summary.notComing++; summary.responded++; }
    else summary.noResponse++;

    const r = Number(d.rating);
    if (r >= 1 && r <= 5) {
      starDist[r]++;
      ratingSum += r;
      summary.ratedCount++;
    }
    if (d.comment && String(d.comment).trim()) summary.commentCount++;
  }

  summary.avgRating = summary.ratedCount > 0 ? Number((ratingSum / summary.ratedCount).toFixed(2)) : 0;
  summary.responseRate = summary.dmSent > 0 ? Math.round((summary.responded / summary.dmSent) * 100) : 0;

  const records = docs
    .map((d) => ({
      userId: d.userId,
      username: d.username || '',
      displayName: d.displayName || d.username || d.userId,
      avatar: d.avatar || '',
      segment: d.segment || 'normal',
      segmentLabel: SEGMENT_LABELS[d.segment] || 'Normal Üye',
      dmSent: !!d.dmSent,
      dmError: d.dmError || null,
      choice: d.choice || 'pending',
      choiceLabel: CHOICE_LABELS[d.choice] || 'Yanıt Yok',
      rating: Number(d.rating) || null,
      comment: d.comment || '',
      sentAt: d.sentAt || null,
      respondedAt: d.respondedAt || d.commentedAt || d.ratedAt || null,
    }))
    .sort((a, b) => {
      if (a.comment && !b.comment) return -1;
      if (!a.comment && b.comment) return 1;
      if (a.respondedAt && b.respondedAt) return new Date(b.respondedAt) - new Date(a.respondedAt);
      if (a.respondedAt) return -1;
      if (b.respondedAt) return 1;
      return 0;
    });

  const comments = records
    .filter((r) => r.comment)
    .map((r) => ({
      userId: r.userId,
      username: r.username,
      displayName: r.displayName,
      avatar: r.avatar,
      segmentLabel: r.segmentLabel,
      rating: r.rating,
      comment: r.comment,
      choiceLabel: r.choiceLabel,
      at: r.respondedAt || r.sentAt,
    }));

  return {
    campaign: {
      key: CAMPAIGN_KEY,
      title: 'Oyundan Sonra Bilgilendirme & Açılış Töreni Değerlendirme',
      subtitle: 'Yarın kasmasız/lagsız sürüm, sabah eğitimi, piyasa, özel etkinlikler ve madalya etkinliği.',
    },
    summary,
    starDist: [5, 4, 3, 2, 1].map((stars) => ({ stars, count: starDist[stars] })),
    comments,
    records,
    job: { ...activeJob },
  };
}

module.exports = {
  CAMPAIGN_KEY,
  buildPostGameDmPayload,
  handlePostGameButton,
  handlePostGameModal,
  sendPostGameDms,
  sendTestPostGameDm,
  getPostGameReport,
};
