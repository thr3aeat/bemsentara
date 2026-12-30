'use strict';

/**
 * TMT transfer akışı iyileştirmeleri (ticket analizindeki bulgulara göre):
 *  1) Format & kurallar baştan net: panelde ve ticket'ta aynı rehber (SS nereye, grup linki,
 *     en fazla OF-9, üstü için Üst General formu).
 *  2) Üslup: yetkili butonları (Kabul / Red / Rütbe verildi) kullanıcıya kibar, açıklamalı
 *     hazır mesaj gönderir. Red için gerekçe zorunlu ve en az 20 karakter.
 *  3) Cevapsız kalma: 15 dk yanıtsız kalan başvuruya kullanıcıya bilgi + Transfer Yetkilisi
 *     etiketi, 2 saatte çevrimiçi transfer yetkililerine DM.
 *  4) Rütbe teslim gecikmesi: Kabul edilip 6 saat içinde "Rütbe verildi" işaretlenmeyen
 *     başvuru için üstlenen yetkiliye + role hatırlatma (12 saatte bir tekrarlar).
 */

const {
  ActionRowBuilder, ButtonBuilder, ButtonStyle, ModalBuilder, TextInputBuilder, TextInputStyle,
  EmbedBuilder, PermissionFlagsBits,
} = require('discord.js');

const MAX_TRANSFER_RANK = 'OF-9';
const TMT_GROUP_URL = 'https://www.roblox.com/groups/11517908';
const UST_GENERAL_FORM_URL = process.env.TMT_UST_GENERAL_FORM_URL || 'https://tmt.my.to/formlar';

const FIRST_NUDGE_MS = 15 * 60 * 1000;
const SECOND_NUDGE_MS = 2 * 60 * 60 * 1000;
const RANK_REMIND_AFTER_MS = 6 * 60 * 60 * 1000;
const RANK_REMIND_EVERY_MS = 12 * 60 * 60 * 1000;
const WATCH_INTERVAL_MS = 5 * 60 * 1000;

const BTN = { accept: 'tmt_tr_accept_', reject: 'tmt_tr_reject_', ranked: 'tmt_tr_ranked_' };
const MODAL = { accept: 'tmt_tr_accept_modal_', reject: 'tmt_tr_reject_modal_' };

function tmtCfg() { return require('./tmtTicketConfig'); }

/** Panelde ve ticket'ta gösterilen ortak transfer rehberi. */
function guideText() {
  return [
    '**📌 Transfer rehberi**',
    `• **Format:** Formdaki bilgiler yeterli. Rütbeni gösteren ekran görüntüsünü (SS) **bu kanala sürükleyip bırak**.`,
    `• **Roblox grubu:** Önce TMT grubuna katılma isteği gönder: ${TMT_GROUP_URL}`,
    `• **Rütbe sınırı:** Transferle verilebilecek en yüksek rütbe **${MAX_TRANSFER_RANK}**'dur. Daha üst (General/Paşa) rütbe talepleri için normal transfer yerine **Üst General formu** doldurulur: ${UST_GENERAL_FORM_URL}`,
    '• **Rütbe nasıl belirlenir:** Eski ordudaki rütben, görevin ve süren birlikte değerlendirilir; denk rütbe verilir.',
    '• **Süre:** Yetkililer genelde kısa sürede döner; gece saatlerinde gecikebilir. Başvurun sırada kalır, ticket\'ı kapatma.',
    '• **Kabul edilirsen:** Rütben genelde birkaç saat içinde Roblox grubunda verilir, sana buradan haber verilir.',
  ].join('\n');
}

function staffRow(ticketId, ticket = {}) {
  const status = ticket.transferStatus;
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(BTN.accept + ticketId).setLabel('Kabul Et').setEmoji('✅').setStyle(ButtonStyle.Success).setDisabled(status === 'ranked'),
    new ButtonBuilder().setCustomId(BTN.reject + ticketId).setLabel('Reddet').setEmoji('❌').setStyle(ButtonStyle.Secondary).setDisabled(status === 'ranked'),
    new ButtonBuilder().setCustomId(BTN.ranked + ticketId).setLabel('Rütbe Verildi').setEmoji('🎖️').setStyle(ButtonStyle.Primary).setDisabled(status !== 'accepted'),
  );
}

function canManage(member) {
  if (!member) return false;
  if (member.permissions?.has?.(PermissionFlagsBits.Administrator)) return true;
  return tmtCfg().isTransferOfficer(member);
}

async function loadTicket(ticketId) {
  const Ticket = require('../../models/Ticket');
  return Ticket.findOne({ ticketId });
}

async function refreshPanel(interaction, ticket) {
  try {
    const channel = interaction.channel || await interaction.client.channels.fetch(ticket.channelId).catch(() => null);
    const panel = ticket.panelMessageId && channel ? await channel.messages.fetch(ticket.panelMessageId).catch(() => null) : null;
    if (panel) {
      const { buildTicketPanelForMessage } = require('./ticketPanelService');
      await panel.edit(buildTicketPanelForMessage(ticket, panel)).catch(() => {});
    }
  } catch (_) { /* yoksay */ }
}

// ── Butonlar ────────────────────────────────────────────────────────────────
async function handleButton(interaction) {
  const id = interaction.customId;
  const kind = Object.keys(BTN).find((k) => id.startsWith(BTN[k]));
  if (!kind) return false;
  const ticketId = id.slice(BTN[kind].length);

  if (!canManage(interaction.member)) {
    return interaction.reply({ content: '❌ Bu işlemi yalnızca **Transfer Yetkilisi** yapabilir.', ephemeral: true });
  }

  // Modal açan butonlarda MongoDB bekleme (Discord 3 sn zaman aşımını önler); ticket doğrulaması handleModal içinde yapılır.
  if (kind === 'accept') {
    const modal = new ModalBuilder().setCustomId(MODAL.accept + ticketId).setTitle('Transferi Kabul Et')
      .addComponents(
        new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('rank')
          .setLabel(`Verilecek rütbe (en fazla ${MAX_TRANSFER_RANK})`).setStyle(TextInputStyle.Short)
          .setPlaceholder('Örn: OF-2 Üsteğmen').setRequired(true).setMaxLength(60)),
        new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('note')
          .setLabel('Kullanıcıya açıklama (neden bu rütbe?)').setStyle(TextInputStyle.Paragraph)
          .setPlaceholder('Örn: Eski ordundaki 2 aylık subaylık görevin dikkate alındı.').setRequired(true).setMinLength(15).setMaxLength(600)),
      );
    return interaction.showModal(modal);
  }

  if (kind === 'reject') {
    const modal = new ModalBuilder().setCustomId(MODAL.reject + ticketId).setTitle('Transferi Reddet')
      .addComponents(
        new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('reason')
          .setLabel('Red gerekçesi (kullanıcı görecek)').setStyle(TextInputStyle.Paragraph)
          .setPlaceholder('Somut ve kibar bir gerekçe yazın. "Öyle" gibi cevaplar kabul edilmez.')
          .setRequired(true).setMinLength(20).setMaxLength(800)),
        new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('next')
          .setLabel('Tekrar başvuru için ne yapmalı? (opsiyonel)').setStyle(TextInputStyle.Paragraph)
          .setRequired(false).setMaxLength(400)),
      );
    return interaction.showModal(modal);
  }

  const ticket = await loadTicket(ticketId);
  if (!ticket || !tmtCfg().isTransferTicket(ticket)) {
    return interaction.reply({ content: '❌ Transfer başvurusu bulunamadı.', ephemeral: true });
  }

  // ranked
  if (ticket.transferStatus !== 'accepted') {
    return interaction.reply({ content: '❌ Önce başvuruyu **Kabul Et** ile onaylayın.', ephemeral: true });
  }
  ticket.transferStatus = 'ranked';
  ticket.rankedAt = new Date();
  ticket.rankedBy = interaction.user.id;
  await ticket.save();
  await interaction.reply({
    embeds: [new EmbedBuilder().setColor(0x2ecc71).setTitle('🎖️ Rütben verildi!')
      .setDescription(
        `<@${ticket.userId}>, **${ticket.transferRank || 'yeni rütben'}** Roblox grubunda verildi. TMT'ye hoş geldin! 🇹🇷\n\n` +
        'Discord rollerini almak için `/update` komutunu kullanabilirsin. Bir sorun görürsen bu kanala yazman yeterli.'
      ).setTimestamp()],
    allowedMentions: { users: [ticket.userId] },
  });
  await refreshPanel(interaction, ticket);
  return true;
}

// ── Modallar ────────────────────────────────────────────────────────────────
async function handleModal(interaction) {
  const id = interaction.customId;
  const kind = id.startsWith(MODAL.accept) ? 'accept' : id.startsWith(MODAL.reject) ? 'reject' : null;
  if (!kind) return false;
  const ticketId = id.slice(MODAL[kind].length);
  if (!canManage(interaction.member)) {
    return interaction.reply({ content: '❌ Bu işlemi yalnızca **Transfer Yetkilisi** yapabilir.', ephemeral: true });
  }
  // Karar mesajını başvuran da görecek: herkese açık beklet (3 sn sınırı)
  await interaction.deferReply();
  const ticket = await loadTicket(ticketId);
  if (!ticket) return interaction.editReply({ content: '❌ Transfer başvurusu bulunamadı.' });

  if (!ticket.claimedBy) {
    ticket.claimedBy = interaction.user.id;
    ticket.claimedByName = interaction.member?.displayName || interaction.user.username;
    ticket.claimedAt = new Date();
  }
  if (!ticket.firstStaffResponseAt) ticket.firstStaffResponseAt = new Date();

  if (kind === 'accept') {
    const rank = interaction.fields.getTextInputValue('rank').trim();
    const note = interaction.fields.getTextInputValue('note').trim();
    ticket.transferStatus = 'accepted';
    ticket.transferRank = rank;
    ticket.acceptedAt = new Date();
    ticket.acceptedBy = interaction.user.id;
    await ticket.save();
    await interaction.editReply({
      embeds: [new EmbedBuilder().setColor(0x5865f2).setTitle('✅ Transfer başvurun kabul edildi')
        .setDescription(
          `Merhaba <@${ticket.userId}>, başvurunu inceledik ve **kabul ettik**. 🎉\n\n` +
          `**Verilecek rütbe:** ${rank}\n**Açıklama:** ${note}\n\n` +
          '**Sıradaki adım:** Rütben en kısa sürede Roblox grubunda verilecek ve sana bu kanaldan haber vereceğiz. ' +
          `Henüz gruba katılma isteği göndermediysen şimdi gönder: ${TMT_GROUP_URL}\n\n` +
          `_Rütbeyle ilgili bir sorun veya sorunun varsa buraya yazabilirsin; yetkilimiz <@${interaction.user.id}> yardımcı olacaktır._`
        ).setFooter({ text: 'TMT Transfer' }).setTimestamp()],
      allowedMentions: { users: [ticket.userId] },
    });
  } else {
    const reason = interaction.fields.getTextInputValue('reason').trim();
    const next = (interaction.fields.getTextInputValue('next') || '').trim();
    ticket.transferStatus = 'rejected';
    ticket.rejectedAt = new Date();
    ticket.rejectedBy = interaction.user.id;
    ticket.rejectReason = reason;
    await ticket.save();
    await interaction.editReply({
      embeds: [new EmbedBuilder().setColor(0xe67e22).setTitle('Transfer başvurun hakkında')
        .setDescription(
          `Merhaba <@${ticket.userId}>, başvurunu dikkatle inceledik; ne yazık ki bu sefer **olumlu sonuçlandıramadık**.\n\n` +
          `**Gerekçe:** ${reason}` +
          (next ? `\n\n**Tekrar başvurmak için:** ${next}` : '') +
          `\n\nTMT'ye gösterdiğin ilgi için teşekkür ederiz. Normal üye olarak gruba katılabilir, ileride tekrar başvurabilirsin: ${TMT_GROUP_URL}\n` +
          '_Kararla ilgili sorun varsa bu kanala yazabilirsin._'
        ).setFooter({ text: 'TMT Transfer' }).setTimestamp()],
      allowedMentions: { users: [ticket.userId] },
    });
  }
  await refreshPanel(interaction, ticket);
  return true;
}

// ── Yetkili kanala yazınca ilk yanıt zamanı ────────────────────────────────
async function noteStaffMessage(message) {
  try {
    if (!message.guild || message.author?.bot || !tmtCfg().isTmtGuildId(message.guild.id)) return;
    const Ticket = require('../../models/Ticket');
    const ticket = await Ticket.findOne({ channelId: message.channel.id });
    if (!ticket || ticket.status === 'closed' || ticket.firstStaffResponseAt) return;
    if (String(ticket.userId) === message.author.id) return;
    if (!canManage(message.member) && !tmtCfg().findModRoles(message.guild).some((r) => message.member?.roles?.cache?.has(r.id))) return;
    ticket.firstStaffResponseAt = new Date();
    await ticket.save();
  } catch (_) { /* yoksay */ }
}

// ── Takip döngüsü ───────────────────────────────────────────────────────────
function isActive(member) {
  const st = member?.presence?.status;
  return Boolean(st && st !== 'offline');
}

function fmtDuration(ms) {
  const min = Math.round(ms / 60000);
  if (min < 60) return `${min} dakikadır`;
  const h = Math.floor(min / 60);
  if (h < 48) return `${h} saattir`;
  return `${Math.floor(h / 24)} gündür`;
}

const NUDGE1_MARK = '⏳ Bu transfer başvurusu';
const NUDGE2_MARK = '🚨 Başvuru';
const RANK_MARK = '🎖️ Bu başvuru';

/**
 * Durum kanal geçmişinden okunur (yeniden başlatma/yayında kaybolmaz):
 * - Talep sahibi dışında bir insan yazdıysa başvuru yanıtlanmış sayılır.
 * - Bot aynı hatırlatmayı daha önce attıysa tekrar atmaz.
 */
async function channelState(client, channel, t) {
  const msgs = await channel.messages.fetch({ limit: 100 }).catch(() => null);
  const list = msgs ? [...msgs.values()] : [];
  const me = client.user?.id;
  const human = list
    .filter((m) => !m.author?.bot && String(m.author?.id) !== String(t.userId))
    .sort((a, b) => a.createdTimestamp - b.createdTimestamp);
  const botMsgs = list.filter((m) => m.author?.bot && (!me || m.author.id === me));
  const lastWith = (mark) => botMsgs.filter((m) => (m.content || '').includes(mark))
    .sort((a, b) => b.createdTimestamp - a.createdTimestamp)[0] || null;
  return {
    firstHumanReplyAt: human[0] ? new Date(human[0].createdTimestamp) : null,
    nudge1: lastWith(NUDGE1_MARK),
    nudge2: lastWith(NUDGE2_MARK),
    rank: lastWith(RANK_MARK),
    fetched: Boolean(msgs),
  };
}

async function watchTick(client) {
  const Ticket = require('../../models/Ticket');
  const cfg = tmtCfg();
  const open = (await Ticket.find({ status: 'open' }).catch(() => [])) || [];
  const now = Date.now();

  for (const t of open) {
    if (!cfg.isTmtTicket(t) || !cfg.isTransferTicket(t) || !t.channelId) continue;
    const age = now - new Date(t.createdAt || now).getTime();
    const needsSla = !t.firstStaffResponseAt && !t.transferStatus && age >= FIRST_NUDGE_MS;
    const needsRank = t.transferStatus === 'accepted' && t.acceptedAt &&
      now - new Date(t.acceptedAt).getTime() >= RANK_REMIND_AFTER_MS;
    if (!needsSla && !needsRank) continue;

    const channel = await client.channels.fetch(t.channelId).catch(() => null);
    if (!channel?.isTextBased?.()) continue;
    const st = await channelState(client, channel, t);
    if (!st.fetched) continue; // geçmiş okunamadıysa risk alma, tekrar mesaj atma
    const role = cfg.findTransferRole(channel.guild);
    let changed = false;

    if (needsSla && st.firstHumanReplyAt) {
      t.firstStaffResponseAt = st.firstHumanReplyAt;
      changed = true;
    } else if (needsSla) {
      if (age >= SECOND_NUDGE_MS && !st.nudge2) {
        let dmCount = 0;
        if (role) {
          const members = await channel.guild.members.fetch({ withPresences: true }).catch(() => null);
          const officers = [...(members || channel.guild.members.cache).values()].filter((m) => !m.user.bot && m.roles.cache.has(role.id));
          const targets = officers.filter(isActive).length ? officers.filter(isActive) : officers;
          for (const m of targets.slice(0, 10)) {
            const ok = await m.send({
              content: `⏰ TMT'de **${fmtDuration(age)}** yanıtsız bir transfer başvurusu var: <#${t.channelId}>\nKullanıcı soğumadan bakabilir misin?`,
            }).catch(() => null);
            if (ok) dmCount++;
          }
        }
        await channel.send({
          content:
            `${role ? `<@&${role.id}> ` : ''}${NUDGE2_MARK} **${fmtDuration(age)}** yanıtsız. Transfer yetkililerine DM ile hatırlatıldı (${dmCount} kişi).` +
            (st.nudge1 ? '' : `\n<@${t.userId}>, başvurun sırada, merak etme! Bu sürede rütbe SS'ini bu kanala atarsan değerlendirme hızlanır.`),
          allowedMentions: { roles: role ? [role.id] : [], users: st.nudge1 ? [] : [t.userId] },
        }).catch(() => {});
        changed = true;
      } else if (age < SECOND_NUDGE_MS && !st.nudge1) {
        await channel.send({
          content:
            `${role ? `<@&${role.id}> ` : ''}${NUDGE1_MARK} **${fmtDuration(age)}** yanıt bekliyor.\n` +
            `<@${t.userId}>, başvurun sırada, merak etme! Yetkililer şu an yoğun veya çevrimdışı olabilir. ` +
            'Bu sürede rütbe SS\'ini bu kanala atarsan değerlendirme hızlanır.',
          allowedMentions: { roles: role ? [role.id] : [], users: [t.userId] },
        }).catch(() => {});
        changed = true;
      }
    }

    if (needsRank) {
      const since = now - new Date(t.acceptedAt).getTime();
      const lastAt = st.rank ? st.rank.createdTimestamp : 0;
      if (now - lastAt >= RANK_REMIND_EVERY_MS) {
        const who = t.acceptedBy || t.claimedBy;
        await channel.send({
          content:
            `${who ? `<@${who}> ` : ''}${role ? `<@&${role.id}> ` : ''}${RANK_MARK} **${fmtDuration(since).replace(/(dır|tir|dür)$/, '')} önce kabul edildi** ` +
            `ama rütbe (**${t.transferRank || '?'}**) henüz verildi olarak işaretlenmedi. Rütbeyi verip **Rütbe Verildi** butonuna basın; ` +
            'bekleyen kullanıcılar soğuyup ayrılabiliyor.',
          allowedMentions: { users: who ? [who] : [], roles: role ? [role.id] : [] },
        }).catch(() => {});
      }
    }

    if (changed && typeof t.save === 'function') await t.save().catch(() => {});
  }
}

let started = false;
function startTransferWatch(client) {
  if (started) return;
  started = true;
  const run = () => watchTick(client).catch((err) => console.warn('[TMT TransferFlow] takip hatası:', err.message));
  setTimeout(run, 60 * 1000).unref?.();
  setInterval(run, WATCH_INTERVAL_MS).unref?.();
}

module.exports = {
  MAX_TRANSFER_RANK, TMT_GROUP_URL, UST_GENERAL_FORM_URL,
  guideText, staffRow, handleButton, handleModal, noteStaffMessage, startTransferWatch, watchTick,
};
