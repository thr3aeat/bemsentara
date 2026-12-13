'use strict';

/**
 * TMT Sunucu Rehberi (Components V2)
 * Kanal: 1579259701181284383 (#sunucu-rehberi)
 * Yalnızca ana branş komutanlıkları ve departmanlar listelenir (hideFromGuide olanlar hariç).
 */

const {
  ButtonBuilder,
  ButtonStyle,
  ChannelType,
  ContainerBuilder,
  MessageFlags,
  PermissionFlagsBits,
  SectionBuilder,
  SeparatorBuilder,
  SeparatorSpacingSize,
  TextDisplayBuilder,
} = require('discord.js');
const config = require('../../config');
const { TMT_SUB_SERVERS, TMT_SERVER_GUIDE_CHANNEL_ID } = require('../config/tmtSubServers');
const { appMeta, saveStoreNow } = require('../../models/Store');

const META_KEY = 'tmtServerGuideV2_1579259701181284383';
const INVITE_META_KEY = 'tmtServerGuideInvites';
// Discord: 10006 = bilinmeyen davet, 50270 = süresi dolmuş davet
const DEAD_INVITE_CODES = new Set([10006, 50270]);

const GUIDE_SECTIONS = [
  { category: 'brans', title: '🎖️ Ana Branş Komutanlıkları' },
  { category: 'departman', title: '🏛️ Departmanlar' },
];

function getGuideServers(category) {
  return TMT_SUB_SERVERS.filter((s) => s.category === category && !s.hideFromGuide);
}

async function isInviteUsable(client, url, guildId) {
  try {
    const invite = await client.fetchInvite(url);
    return invite.guild?.id === guildId;
  } catch (err) {
    // Geçici ağ/API hatasında çalışan bir linki rehberden düşürme
    return !DEAD_INVITE_CODES.has(err.code);
  }
}

async function createPermanentInvite(client, sub) {
  const guild = client.guilds.cache.get(sub.guildId);
  if (!guild) return null;
  try {
    const me = guild.members.me || await guild.members.fetchMe();
    const canInvite = (c) => c?.type === ChannelType.GuildText &&
      c.permissionsFor(me)?.has([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.CreateInstantInvite]);
    const channel = [guild.rulesChannel, guild.systemChannel].find(canInvite) || guild.channels.cache.find(canInvite);
    if (!channel) {
      console.warn(`[TMT ServerGuide] ${sub.name}: davet oluşturma izni yok.`);
      return null;
    }
    const invite = await channel.createInvite({ maxAge: 0, maxUses: 0, unique: false, reason: 'TMT sunucu rehberi kalıcı davet' });
    return invite.url;
  } catch (err) {
    console.warn(`[TMT ServerGuide] ${sub.name}: kalıcı davet oluşturulamadı:`, err.message);
    return null;
  }
}

/** Sıra: kayıtlı kalıcı davet → yeni kalıcı davet (bot sunucudaysa) → config'teki link (hâlâ geçerliyse). */
async function resolveInvites(client) {
  const meta = appMeta.findOne({ key: INVITE_META_KEY });
  const saved = { ...(meta?.invites || {}) };
  const resolved = {};
  let changed = false;

  for (const { category } of GUIDE_SECTIONS) {
    for (const sub of getGuideServers(category)) {
      let url = saved[sub.guildId];
      if (!url || !await isInviteUsable(client, url, sub.guildId)) {
        url = await createPermanentInvite(client, sub);
        if (url) {
          saved[sub.guildId] = url;
          changed = true;
        } else if (sub.inviteUrl && await isInviteUsable(client, sub.inviteUrl, sub.guildId)) {
          url = sub.inviteUrl;
        }
      }
      resolved[sub.guildId] = url || null;
    }
  }

  if (changed) {
    if (meta) {
      meta.invites = saved;
      meta.save();
    } else {
      appMeta.create({ key: INVITE_META_KEY, invites: saved });
    }
    saveStoreNow();
  }
  return resolved;
}

function buildServerRow(sub, inviteUrl) {
  const button = inviteUrl
    ? new ButtonBuilder().setStyle(ButtonStyle.Link).setLabel('Katıl').setURL(inviteUrl)
    : new ButtonBuilder().setStyle(ButtonStyle.Secondary).setLabel('Yakında').setCustomId(`tmt_guide_soon_${sub.guildId}`).setDisabled(true);
  return new SectionBuilder()
    .addTextDisplayComponents(new TextDisplayBuilder().setContent(`**${sub.name}**`))
    .setButtonAccessory(button);
}

function buildServerGuidePayloads(invites) {
  const container = new ContainerBuilder().addTextDisplayComponents(
    new TextDisplayBuilder().setContent(
      '# 🧭 TMT Branş ve Departman Rehberi\n' +
      'Katılmak istediğin sunucunun yanındaki butona bas.'
    )
  );

  for (const { category, title } of GUIDE_SECTIONS) {
    container
      .addSeparatorComponents(new SeparatorBuilder().setSpacing(SeparatorSpacingSize.Small).setDivider(true))
      .addTextDisplayComponents(new TextDisplayBuilder().setContent(`### ${title}`))
      .addSectionComponents(...getGuideServers(category).map((s) => buildServerRow(s, invites[s.guildId])));
  }

  return [{ components: [container], flags: MessageFlags.IsComponentsV2 }];
}

// Açılış, guildCreate ve periyodik yenileme çakışırsa rehber iki kez gönderilmesin
let guideQueue = Promise.resolve();
function ensureTmtServerGuide(client, options) {
  guideQueue = guideQueue.then(() => refreshServerGuide(client, options));
  return guideQueue;
}

async function refreshServerGuide(client, { force = false } = {}) {
  try {
    const guild = await client.guilds.fetch(config.TMT_GUILD_ID).catch(() => null);
    if (!guild) return false;
    const channel = await guild.channels.fetch(TMT_SERVER_GUIDE_CHANNEL_ID).catch(() => null);
    if (!channel || !channel.isTextBased?.()) return false;

    const payloads = buildServerGuidePayloads(await resolveInvites(client));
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
  resolveInvites,
  buildServerGuidePayloads,
  ensureTmtServerGuide,
};
