'use strict';

/**
 * TMT Branş, Birim, Akademi ve Departman Alt Sunucuları için
 * Doğrulama Yardım Paneli (Components V2) + Roblox → Discord Rol Senkronizasyonu.
 *
 * - Kendi Roblox grubu olan branşlar kendi grubundan + TMT ana grubundan (11517908) rol alır.
 * - Kendi Roblox grubu olmayan birim/akademi/departmanlar doğrudan TMT ana grubuna (11517908) bağlanır.
 */

const axios = require('axios');
const {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ContainerBuilder,
  TextDisplayBuilder,
  SeparatorBuilder,
  SeparatorSpacingSize,
  MessageFlags,
  ChannelType,
} = require('discord.js');
const config = require('../../config');
const {
  MAIN_TMT_ROBLOX_GROUP_ID,
  TMT_SUB_SERVERS,
  getTmtSubServer,
} = require('../config/tmtSubServers');
const { appMeta, saveStoreNow } = require('../../models/Store');

function normalizeName(str) {
  return String(str || '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^\p{L}\p{N}\s/-]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLocaleLowerCase('tr-TR');
}

async function fetchUserRobloxGroups(robloxId) {
  try {
    const res = await axios.get(`https://groups.roblox.com/v1/users/${robloxId}/groups/roles`, { timeout: 10000 });
    return Array.isArray(res.data?.data) ? res.data.data : [];
  } catch (err) {
    console.warn(`[TMT SubSync] Roblox grupları alınamadı (${robloxId}):`, err.message);
    return [];
  }
}

/**
 * Alt sunucu için Components V2 doğrulama yardım paneli oluşturur.
 */
function buildSubServerVerifyContainer(sub) {
  const quickUrl = `${config.PUBLIC_SITE_URL || config.BASE_URL || 'https://ekoyildiz.duckdns.org'}/baglan/tmt`;
  const groupInfo = sub.robloxGroupId === MAIN_TMT_ROBLOX_GROUP_ID
    ? `**TMT Ana Grubu** (\`${MAIN_TMT_ROBLOX_GROUP_ID}\`)`
    : `**${sub.name}** (\`${sub.robloxGroupId}\`) + **TMT Ana Grubu** (\`${MAIN_TMT_ROBLOX_GROUP_ID}\`)`;

  return new ContainerBuilder()
    .addTextDisplayComponents(
      new TextDisplayBuilder().setContent(
        `# 🎖️ ${sub.name} — Doğrulama ve Rol Senkronizasyonu\n` +
        `Roblox hesabını Discord hesabına bağlayarak **${sub.name}** sunucusundaki rollerini saniyeler içinde otomatik alabilirsin.`
      )
    )
    .addSeparatorComponents(new SeparatorBuilder().setSpacing(SeparatorSpacingSize.Small).setDivider(true))
    .addTextDisplayComponents(
      new TextDisplayBuilder().setContent(
        `### 🔗 Bağlı Roblox Grubu\n` +
        `> ${groupInfo}\n\n` +
        `### ⚡ Nasıl Doğrulanırım?\n` +
        `> **1.** Aşağıdaki **⚡ HIZLI DOĞRULA** veya **🔐 Yetkilendirmek İçin Tıkla** butonundan Roblox hesabını bağla.\n` +
        `> **2.** Bağladıktan sonra **✅ Rollerimi Senkronize Et** butonuna bas veya \`/update\` komutunu kullan.`
      )
    )
    .addActionRowComponents(
      new ActionRowBuilder().addComponents(
        new ButtonBuilder()
          .setLabel('⚡ HIZLI DOĞRULA')
          .setStyle(ButtonStyle.Link)
          .setURL(quickUrl),
        new ButtonBuilder()
          .setCustomId('authorize_button')
          .setLabel('Yetkilendirmek İçin Tıkla')
          .setEmoji('🔐')
          .setStyle(ButtonStyle.Primary),
        new ButtonBuilder()
          .setCustomId('verify_button')
          .setLabel('Rollerimi Senkronize Et')
          .setEmoji('✅')
          .setStyle(ButtonStyle.Success)
      )
    )
    .addTextDisplayComponents(
      new TextDisplayBuilder().setContent(`-# TMT ${sub.name} Otomatik Doğrulama Sistemi • Components V2`)
    );
}

async function ensureVerifyPanelForSubServer(client, sub) {
  const guild = client.guilds.cache.get(sub.guildId) || await client.guilds.fetch(sub.guildId).catch(() => null);
  if (!guild) return { ok: false, reason: 'not_in_guild' };

  await guild.channels.fetch().catch(() => {});
  let channel = sub.verifyChannelId ? guild.channels.cache.get(sub.verifyChannelId) : null;

  if (!channel) {
    channel = guild.channels.cache.find(
      (c) => c.type === ChannelType.GuildText && /doğrulama-yardım|dogrulama-yardim|bot-doğrulama|verify|doğrulama|hesap-doğrula/i.test(c.name || '')
    );
  }
  if (!channel) {
    // Kanal yoksa "doğrulama-yardım" oluştur
    const firstCat = guild.channels.cache.find((c) => c.type === ChannelType.GuildCategory);
    channel = await guild.channels.create({
      name: 'doğrulama-yardım',
      type: ChannelType.GuildText,
      parent: firstCat?.id || null,
      topic: `🎖️ ${sub.name} Roblox doğrulama ve rol senkronizasyon paneli`,
      reason: 'TMT alt sunucu doğrulama yardım kanalı',
    }).catch(() => null);
  }
  if (!channel || !channel.isTextBased?.()) return { ok: false, reason: 'no_channel' };

  const metaKey = `tmtSubVerifyPanel_${sub.guildId}`;
  const meta = appMeta ? appMeta.findOne({ key: metaKey }) : null;
  const payload = { components: [buildSubServerVerifyContainer(sub)], flags: MessageFlags.IsComponentsV2 };

  const existing = meta?.messageId && await channel.messages.fetch(meta.messageId).catch(() => null);
  if (existing) {
    await existing.edit(payload).catch(() => {});
    return { ok: true, updated: true, channelId: channel.id };
  }

  // Kanalda botun daha önce attığı doğrulama paneli varsa onu güncelle
  const recent = await channel.messages.fetch({ limit: 15 }).catch(() => null);
  const prev = recent?.find((m) => m.author.id === client.user.id && m.flags?.has?.(MessageFlags.IsComponentsV2));
  if (prev) {
    await prev.edit(payload).catch(() => {});
    if (appMeta) {
      if (meta) { meta.messageId = prev.id; meta.channelId = channel.id; if (typeof meta.save === 'function') meta.save(); }
      else appMeta.create({ key: metaKey, messageId: prev.id, channelId: channel.id });
      if (typeof saveStoreNow === 'function') saveStoreNow();
    }
    return { ok: true, updated: true, channelId: channel.id };
  }

  const sent = await channel.send(payload).catch((err) => {
    console.warn(`[TMT SubVerify] Panel gönderilemedi (${sub.name}):`, err.message);
    return null;
  });
  if (sent && appMeta) {
    if (meta) { meta.messageId = sent.id; meta.channelId = channel.id; if (typeof meta.save === 'function') meta.save(); }
    else appMeta.create({ key: metaKey, messageId: sent.id, channelId: channel.id });
    if (typeof saveStoreNow === 'function') saveStoreNow();
  }
  return { ok: Boolean(sent), created: Boolean(sent), channelId: channel.id };
}

async function ensureTmtSubServerVerifyPanels(client) {
  let okCount = 0;
  for (const sub of TMT_SUB_SERVERS) {
    if (!client.guilds.cache.has(sub.guildId)) continue;
    const res = await ensureVerifyPanelForSubServer(client, sub).catch(() => ({ ok: false }));
    if (res.ok) okCount++;
  }
  console.log(`✅ [TMT SubVerify] ${okCount} TMT alt sunucusunda doğrulama-yardım paneli doğrulandı.`);
  return okCount;
}

/**
 * Bir üyenin TMT alt sunucusundaki rollerini Roblox grubuna (ve/veya ana TMT grubuna 11517908)
 * göre senkronize eder.
 */
async function syncTmtSubServerRoles(client, userId, robloxId, guildOrMember = null) {
  try {
    let guild = guildOrMember?.guild || guildOrMember;
    if (!guild || !guild.id) {
      return { success: false, message: 'Sunucu bulunamadı.' };
    }

    const sub = getTmtSubServer(guild.id);
    if (!sub) {
      return { success: false, message: 'Bu sunucu TMT alt sunucu listesinde tanımlı değil.' };
    }

    const member = guildOrMember?.roles ? guildOrMember : await guild.members.fetch(userId).catch(() => null);
    if (!member) {
      return { success: false, message: 'Sunucuda üye bulunamadı.' };
    }

    const groups = await fetchUserRobloxGroups(robloxId);
    const primaryGroup = groups.find((g) => Number(g.group?.id) === Number(sub.robloxGroupId));
    const mainTmtGroup = groups.find((g) => Number(g.group?.id) === MAIN_TMT_ROBLOX_GROUP_ID);

    const activeMembership = primaryGroup || mainTmtGroup;
    if (!activeMembership) {
      const targetName = sub.robloxGroupId === MAIN_TMT_ROBLOX_GROUP_ID ? 'TMT ana grubuna' : `${sub.name} veya TMT ana grubuna`;
      return {
        success: false,
        message: `Roblox hesabınız **${targetName}** üye değil. Önce Roblox grubuna katılın.`,
      };
    }

    await guild.roles.fetch().catch(() => {});
    const me = await guild.members.fetchMe().catch(() => null);
    const botMaxPos = me?.roles?.highest?.position || 1;
    const allRoles = [...guild.roles.cache.values()].filter(
      (r) => r.id !== guild.id && !r.managed && r.position < botMaxPos
    );

    const desiredRoleIds = new Set();
    const matchedRoleNames = [];

    // 1) Doğrulanmış / Askeri Personel / Üye rolünü bul
    const verifiedRole = allRoles.find((r) => {
      const n = normalizeName(r.name);
      return (
        n === 'askeri personel' ||
        n === 'dogrulanmis' ||
        n === 'verified' ||
        n === 'personel' ||
        n === 'uye'
      );
    });
    if (verifiedRole) {
      desiredRoleIds.add(verifiedRole.id);
      matchedRoleNames.push(verifiedRole.name);
    }

    // 2) Roblox rütbe adını sunucudaki rollerle eşleştir (hem birincil hem ana TMT grubu)
    const membershipsToMatch = [primaryGroup, mainTmtGroup].filter(Boolean);
    for (const mem of membershipsToMatch) {
      const rankName = String(mem.role?.name || '').trim();
      if (!rankName) continue;
      const normRank = normalizeName(rankName);
      // Örn: "[OR-1/A] Acemi Er" → code "or-1/a"
      const codeMatch = rankName.match(/\b(OR-\d+(?:\/[A-C])?|OF-\d+(?:\/[A-C])?)\b/i);
      const rankCode = codeMatch ? codeMatch[1].toLowerCase() : null;

      const matched = allRoles.find((r) => {
        const rn = normalizeName(r.name);
        if (rn === normRank) return true;
        if (rankCode && rn.includes(rankCode)) return true;
        if (normRank.length >= 4 && (rn.includes(normRank) || normRank.includes(rn))) return true;
        return false;
      });
      if (matched && !desiredRoleIds.has(matched.id)) {
        desiredRoleIds.add(matched.id);
        matchedRoleNames.push(matched.name);
      }
    }

    // 3) Doğrulanmamış / Askeri Misafir rolünü kaldır
    const unverifiedRoles = allRoles.filter((r) => {
      const n = normalizeName(r.name);
      return n === 'askeri misafir' || n === 'dogrulanmamis' || n === 'unverified' || n === 'misafir' || n === 'kayitsiz';
    });

    const toAdd = [...desiredRoleIds].filter((id) => !member.roles.cache.has(id));
    const toRemove = unverifiedRoles.map((r) => r.id).filter((id) => member.roles.cache.has(id));

    if (toAdd.length > 0) {
      await member.roles.add(toAdd, `TMT ${sub.name} Rol Senkronizasyonu`).catch((err) => {
        console.warn(`[TMT SubSync] Rol eklenemedi (${sub.name}):`, err.message);
      });
    }
    if (toRemove.length > 0) {
      await member.roles.remove(toRemove, `TMT ${sub.name} Doğrulama`).catch((err) => {
        console.warn(`[TMT SubSync] Eski rol kaldırılamadı (${sub.name}):`, err.message);
      });
    }

    return {
      success: true,
      rankName: activeMembership.role?.name || 'Üye',
      tier: sub.name,
      addedRoles: toAdd,
      removedRoles: toRemove,
      matchedRoleNames,
      message: `**${sub.name}** sunucusunda rolleriniz güncellendi! (Rütbe: **${activeMembership.role?.name || 'Üye'}**)`,
    };
  } catch (err) {
    console.error('[TMT SubSync] Hata:', err);
    return { success: false, message: `Rol senkronizasyonu sırasında hata oluştu: ${err.message}` };
  }
}

module.exports = {
  buildSubServerVerifyContainer,
  ensureVerifyPanelForSubServer,
  ensureTmtSubServerVerifyPanels,
  syncTmtSubServerRoles,
};
