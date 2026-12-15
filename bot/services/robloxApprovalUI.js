'use strict';

/**
 * Grup Yönetimi — sade, Apple tarzı Discord kartları.
 * Az renk, az emoji, kısa başlık; bilgi satırları hizalı alanlarda.
 */

const { EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle } = require('discord.js');

const TONES = {
  blue: 0x0a84ff,
  green: 0x30d158,
  red: 0xff453a,
  orange: 0xff9f0a,
  gray: 0x8e8e93,
  purple: 0xbf5af2,
};

const FOOTER = 'TMT · Grup Yönetimi';

function trimValue(v, max = 1000) {
  const s = String(v == null || v === '' ? '—' : v);
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
}

/**
 * @param {object} o
 * @param {keyof TONES} [o.tone]
 * @param {string} o.title
 * @param {string} [o.subtitle]
 * @param {Array<[string, string, boolean?]>} [o.rows]  [ad, değer, satırı tam genişlik?]
 * @param {string} [o.reqId]
 */
function card({ tone = 'blue', title, subtitle, rows = [], reqId }) {
  const embed = new EmbedBuilder()
    .setColor(TONES[tone] ?? TONES.blue)
    .setTitle(trimValue(title, 250))
    .setFooter({ text: reqId ? `${FOOTER} · #${reqId}` : FOOTER })
    .setTimestamp();
  if (subtitle) embed.setDescription(trimValue(subtitle, 2000));
  const fields = rows
    .filter((r) => Array.isArray(r) && r[0])
    .slice(0, 25)
    .map(([name, value, full]) => ({ name: trimValue(name, 250), value: trimValue(value), inline: !full }));
  if (fields.length) embed.addFields(fields);
  return embed;
}

function relTime(ms) {
  return `<t:${Math.floor(ms / 1000)}:R>`;
}

function fullTime(ms) {
  return `<t:${Math.floor(ms / 1000)}:f>`;
}

/**
 * EkoAI değerlendirmesini tek alan metnine çevirir.
 */
function aiReviewText(review) {
  if (!review) return null;
  const parts = [];
  if (review.summary) parts.push(review.summary);
  if (review.ruleNote) parts.push(review.ruleNote);
  const risk = Number.isFinite(review.risk) ? ` · Risk ${review.risk}/100` : '';
  const head = review.source === 'fallback' ? 'Değerlendirilemedi' : review.decision === 'approve' ? `Uygun${risk}` : `Onay önerilir${risk}`;
  return `**${head}**${parts.length ? `\n${parts.join('\n')}` : ''}`;
}

function approvalRows(reqId, disabled = false) {
  return [
    new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId(`rbx_appr_accept_${reqId}`).setLabel('Onayla').setStyle(ButtonStyle.Success).setDisabled(disabled),
      new ButtonBuilder().setCustomId(`rbx_appr_reject_${reqId}`).setLabel('Reddet').setStyle(ButtonStyle.Danger).setDisabled(disabled)
    ),
    new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId(`rbx_appr_autoaccept_${reqId}`).setLabel('1 saat otomatik onayla').setStyle(ButtonStyle.Secondary).setDisabled(disabled),
      new ButtonBuilder().setCustomId(`rbx_appr_autoreject_${reqId}`).setLabel('1 saat otomatik reddet').setStyle(ButtonStyle.Secondary).setDisabled(disabled)
    ),
  ];
}

function singleButtonRow(customId, label, style = ButtonStyle.Secondary) {
  return new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId(customId).setLabel(label).setStyle(style));
}

module.exports = { TONES, card, relTime, fullTime, aiReviewText, approvalRows, singleButtonRow, ButtonStyle };
