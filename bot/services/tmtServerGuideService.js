'use strict';

/**
 * TMT Sunucu Rehberi (Components V2)
 * Kanal: 1579259701181284383 (#sunucu-rehberi)
 * Sadece Branşlar, Birimler, Akademiler ve Departmanlar düzenli şekilde listelenir.
 */

const {
  ContainerBuilder,
  TextDisplayBuilder,
  SeparatorBuilder,
  SeparatorSpacingSize,
  MessageFlags,
} = require('discord.js');
const config = require('../../config');
const { TMT_SUB_SERVERS, TMT_SERVER_GUIDE_CHANNEL_ID } = require('../config/tmtSubServers');
const { appMeta, saveStoreNow } = require('../../models/Store');

const META_KEY = 'tmtServerGuideV2_1579259701181284383';

function formatList(items) {
  return items
    .map((s) => `• **${s.name}** — ${s.inviteUrl ? `[Sunucuya Katıl](${s.inviteUrl})` : 'Davet yakında'}${s.description ? `\n  -# ${s.description}` : ''}`)
    .join('\n');
}

function buildServerGuidePayloads() {
  const branslar = TMT_SUB_SERVERS.filter((s) => s.category === 'brans');
  const birimler = TMT_SUB_SERVERS.filter((s) => s.category === 'birim');
  const akademiler = TMT_SUB_SERVERS.filter((s) => s.category === 'akademi');
  const departmanlar = TMT_SUB_SERVERS.filter((s) => s.category === 'departman');

  // Kart 1: Ana Branş Komutanlıkları & Özel Birimler
  const c1 = new ContainerBuilder()
    .addTextDisplayComponents(
      new TextDisplayBuilder().setContent(
        '# 🧭 TMT Branş ve Departman Rehberi\n' +
        'Türk Silahlı Kuvvetleri (TMT) bünyesindeki tüm resmi branşlar, özel birimler, akademiler ve departman sunucuları aşağıda düzenli olarak yer almaktadır.'
      )
    )
    .addSeparatorComponents(new SeparatorBuilder().setSpacing(SeparatorSpacingSize.Small).setDivider(true))
    .addTextDisplayComponents(
      new TextDisplayBuilder().setContent(`### 🎖️ Ana Branş Komutanlıkları (${branslar.length})\n${formatList(branslar)}`)
    )
    .addSeparatorComponents(new SeparatorBuilder().setSpacing(SeparatorSpacingSize.Small).setDivider(true))
    .addTextDisplayComponents(
      new TextDisplayBuilder().setContent(`### ⚔️ Özel Birimler, Timler ve Filolar (${birimler.length})\n${formatList(birimler)}`)
    );

  // Kart 2: Akademiler & Departmanlar
  const c2 = new ContainerBuilder()
    .addTextDisplayComponents(
      new TextDisplayBuilder().setContent(`### 🎓 Akademiler ve Eğitim Okulları (${akademiler.length})\n${formatList(akademiler)}`)
    )
    .addSeparatorComponents(new SeparatorBuilder().setSpacing(SeparatorSpacingSize.Small).setDivider(true))
    .addTextDisplayComponents(
      new TextDisplayBuilder().setContent(`### 🏛️ Departmanlar ve Yönetim Kurulları (${departmanlar.length})\n${formatList(departmanlar)}`)
    )
    .addSeparatorComponents(new SeparatorBuilder().setSpacing(SeparatorSpacingSize.Small).setDivider(true))
    .addTextDisplayComponents(
      new TextDisplayBuilder().setContent(
        '-# Tüm alt sunucularda doğrulama ve rol senkronizasyonu aktiftir • Kendi Roblox grubu olmayan birim ve departmanlar doğrudan TMT ana grubuna (11517908) bağlıdır.'
      )
    );

  return [
    { components: [c1], flags: MessageFlags.IsComponentsV2 },
    { components: [c2], flags: MessageFlags.IsComponentsV2 },
  ];
}

async function ensureTmtServerGuide(client, { force = false } = {}) {
  try {
    const guild = await client.guilds.fetch(config.TMT_GUILD_ID).catch(() => null);
    if (!guild) return false;
    const channel = await guild.channels.fetch(TMT_SERVER_GUIDE_CHANNEL_ID).catch(() => null);
    if (!channel || !channel.isTextBased?.()) return false;

    const payloads = buildServerGuidePayloads();
    const meta = appMeta ? appMeta.findOne({ key: META_KEY }) : null;

    if (!force && meta && Array.isArray(meta.messageIds) && meta.messageIds.length === payloads.length) {
      let allFound = true;
      for (let i = 0; i < payloads.length; i++) {
        const msg = await channel.messages.fetch(meta.messageIds[i]).catch(() => null);
        if (!msg) { allFound = false; break; }
        await msg.edit(payloads[i]).catch(() => {});
      }
      if (allFound) return true;
    }

    // Kanalı temizle (yalnızca botun eski mesajlarını sil) ve tek seferlik V2 rehberi gönder
    const recent = await channel.messages.fetch({ limit: 30 }).catch(() => null);
    if (recent?.size) {
      for (const m of recent.values()) {
        if (m.author.id === client.user.id && m.deletable) {
          await m.delete().catch(() => {});
        }
      }
    }

    const sentIds = [];
    for (const payload of payloads) {
      const sent = await channel.send(payload);
      sentIds.push(sent.id);
    }

    if (appMeta) {
      if (meta) {
        meta.messageIds = sentIds;
        meta.updatedAt = new Date().toISOString();
        if (typeof meta.save === 'function') meta.save();
      } else {
        appMeta.create({ key: META_KEY, messageIds: sentIds, updatedAt: new Date().toISOString() });
      }
      if (typeof saveStoreNow === 'function') saveStoreNow();
    }

    console.log(`✅ [TMT ServerGuide] Components V2 Branş & Departman Rehberi gönderildi (${TMT_SERVER_GUIDE_CHANNEL_ID}).`);
    return true;
  } catch (err) {
    console.error('❌ [TMT ServerGuide] Gönderim hatası:', err.message);
    return false;
  }
}

module.exports = {
  buildServerGuidePayloads,
  ensureTmtServerGuide,
};
