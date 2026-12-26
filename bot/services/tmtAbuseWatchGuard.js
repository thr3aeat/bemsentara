'use strict';

/**
 * TMT İzlemeli Yetkili Anti-Abuse Koruma Sistemi
 *
 * İzleme listesindeki (örn. 1008bzkrt) bir yetkili herhangi bir TMT sunucusunda
 * şüpheli / yıkıcı bir işlem (ban, kick, kanal silme, rol silme, başka üyeye
 * admin/yüksek rol verme, seri kanal oluşturma) yaptığı anda:
 *   1) Tüm TMT sunucularındaki tehlikeli/yüksek rollerini ANINDA karantinaya alıp geri çeker.
 *   2) Karantinaya alınan rolleri Store.collections.tmtAbuseQuarantine içine kaydeder.
 *   3) Eko (1031620522406072350) ve Lejyon'a (1388157299222122558) butonlu acil DM atar.
 *   4) Eko veya Lejyon "✅ İzin Ver — Yetkileri Geri Ver" butonuna basarsa tüm roller
 *      tüm TMT sunucularında tek tıkla geri yüklenir.
 *
 * Buton customId'leri (tmtSystem.handleComponent üzerinden tmtx_b_* ile yönlenir):
 *   tmtx_b_aw_ok_<caseId>
 *   tmtx_b_aw_no_<caseId>
 */

const crypto = require('crypto');
const {
  AuditLogEvent,
  PermissionFlagsBits,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
} = require('discord.js');
const { isTmtGuild, TMT_ALL_SERVERS } = require('../config/tmtSubServers');

const DEFAULT_WATCHED_IDS = [
  '1456177566577594506', // 1008bzkrt
];

const APPROVER_IDS = [
  '1031620522406072350', // ekoyildz (Eko)
  '1388157299222122558', // lejyondev (Lejyon)
];

const DANGEROUS_PERMS = [
  PermissionFlagsBits.Administrator,
  PermissionFlagsBits.ManageGuild,
  PermissionFlagsBits.ManageChannels,
  PermissionFlagsBits.ManageRoles,
  PermissionFlagsBits.BanMembers,
  PermissionFlagsBits.KickMembers,
  PermissionFlagsBits.ManageWebhooks,
];

const ELEVATED_ROLE_RE = /ordu yönetimi|yönetim kurulu|sunucu yöneticisi|dokunulmaz|admin|yönetici|kurucu/i;

const recentTriggers = new Map(); // userId -> lastTriggerMs (çift tetikleme koruması)
const channelCreateBurst = new Map(); // userId -> [timestamps]
let initialized = false;

function getWatchedSet() {
  const extra = String(process.env.TMT_WATCHED_USER_IDS || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  return new Set([...DEFAULT_WATCHED_IDS, ...extra]);
}

function isWatched(userId) {
  return Boolean(userId && getWatchedSet().has(String(userId)));
}

function isApprover(userId) {
  return APPROVER_IDS.includes(String(userId));
}

function quarantineCol() {
  return require('../../models/Store').collections.tmtAbuseQuarantine;
}

function isDangerousRole(role) {
  if (!role || role.managed || role.id === role.guild.id) return false;
  if (DANGEROUS_PERMS.some((p) => role.permissions?.has(p))) return true;
  if (ELEVATED_ROLE_RE.test(role.name || '')) return true;
  return false;
}

async function fetchRecentExecutor(guild, auditType, targetId = null, maxAgeMs = 15000) {
  try {
    const logs = await guild.fetchAuditLogs({ type: auditType, limit: 6 });
    const now = Date.now();
    for (const entry of logs.entries.values()) {
      if (now - entry.createdTimestamp > maxAgeMs) continue;
      if (targetId && entry.targetId && String(entry.targetId) !== String(targetId)) continue;
      if (entry.executorId) return entry;
    }
  } catch (_) {
    /* Denetim kaydı okuma izni yoksa sessiz geç */
  }
  return null;
}

async function quarantineUserAcrossTmt(client, { userId, sourceGuild, actionLabel, detail }) {
  const uid = String(userId);
  const now = Date.now();
  if (now - (recentTriggers.get(uid) || 0) < 20000) return null;
  recentTriggers.set(uid, now);

  const removedByGuild = [];
  let totalRemoved = 0;

  for (const s of TMT_ALL_SERVERS) {
    const g = client.guilds.cache.get(s.guildId);
    if (!g) continue;
    const member = await g.members.fetch(uid).catch(() => null);
    if (!member) continue;

    const toRemove = [...member.roles.cache.values()].filter((r) => isDangerousRole(r) && r.editable);
    if (!toRemove.length) continue;

    const removedIds = [];
    const removedNames = [];
    for (const role of toRemove) {
      const ok = await member.roles.remove(role, `TMT Anti-Abuse Karantina: ${actionLabel}`).then(() => true).catch(() => false);
      if (ok) {
        removedIds.push(role.id);
        removedNames.push(role.name);
        totalRemoved++;
      }
    }
    if (removedIds.length) {
      removedByGuild.push({
        guildId: g.id,
        guildName: g.name,
        roleIds: removedIds,
        roleNames: removedNames,
      });
    }
  }

  const caseId = crypto.randomBytes(5).toString('hex');
  const rec = quarantineCol().create({
    caseId,
    userId: uid,
    sourceGuildId: sourceGuild?.id || null,
    sourceGuildName: sourceGuild?.name || 'Bilinmeyen Sunucu',
    actionLabel,
    detail: String(detail || '').slice(0, 300),
    removedByGuild,
    totalRemoved,
    status: 'quarantined',
    resolvedBy: null,
    resolvedAt: null,
    at: now,
  });

  // Eko ve Lejyon'a anında butonlu DM gönder
  const guildSummary = removedByGuild.length
    ? removedByGuild.map((x) => `• **${x.guildName}:** ${x.roleNames.join(', ')}`).join('\n').slice(0, 1200)
    : '• Botun yetki sırası altında kaldırılabilecek rol bulunamadı (manuel kontrol önerilir).';

  const embed = new EmbedBuilder()
    .setColor(0xef4444)
    .setTitle('🚨 TMT Anti-Abuse Karantina — Şüpheli İşlem Algılandı!')
    .setDescription([
      `**İzlenen Yetkili:** <@${uid}> (\`${uid}\`)`,
      `**Sunucu:** ${sourceGuild?.name || '-'}`,
      `**Şüpheli İşlem:** ${actionLabel}`,
      `**Detay:** ${detail || '-'}`,
      `**Karantinaya Alınan Roller (${totalRemoved} rol / ${removedByGuild.length} sunucu):**`,
      guildSummary,
      '',
      '✅ İşlem bilginiz dahilindeyse aşağıdan **İzin Ver** butonuna basarak tüm yetkilerini tek tıkla geri yükleyebilirsiniz.',
    ].join('\n'))
    .setFooter({ text: `TMT Anti-Abuse Guard • Vaka #${caseId}` })
    .setTimestamp();

  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(`tmtx_b_aw_ok_${caseId}`)
      .setLabel('✅ İzin Ver — Yetkileri Geri Ver')
      .setStyle(ButtonStyle.Success),
    new ButtonBuilder()
      .setCustomId(`tmtx_b_aw_no_${caseId}`)
      .setLabel('⛔ Kalıcı Kısıtla (Geri Verme)')
      .setStyle(ButtonStyle.Danger),
  );

  for (const approverId of APPROVER_IDS) {
    try {
      const user = await client.users.fetch(approverId);
      await user.send({ embeds: [embed], components: [row] });
    } catch (err) {
      console.warn(`[TMT AbuseGuard] DM gönderilemedi (${approverId}):`, err.message);
    }
  }

  console.warn(`🚨 [TMT AbuseGuard] ${uid} karantinaya alındı (${actionLabel}) — ${totalRemoved} rol çekildi (Vaka #${caseId})`);
  return rec;
}

// ─── Buton Etkileşimleri (Eko / Lejyon Onay & Red) ───────────────────────────

async function handleComponent(interaction) {
  const cid = String(interaction.customId || '');
  if (!cid.startsWith('tmtx_b_aw_ok_') && !cid.startsWith('tmtx_b_aw_no_')) return false;

  if (!isApprover(interaction.user.id)) {
    await interaction.reply({ content: '❌ Bu karantina kararına yalnızca **Eko** veya **Lejyon** onay verebilir.', flags: 64 }).catch(() => {});
    return true;
  }

  const approve = cid.startsWith('tmtx_b_aw_ok_');
  const caseId = cid.replace(/^tmtx_b_aw_(ok|no)_/, '');
  const rec = quarantineCol().findOne({ caseId });
  if (!rec) {
    await interaction.reply({ content: `❌ Karantina kaydı bulunamadı (\`#${caseId}\`).`, flags: 64 }).catch(() => {});
    return true;
  }
  if (rec.status !== 'quarantined') {
    await interaction.reply({ content: `ℹ️ Bu vaka zaten sonuçlandırılmış (**${rec.status}** • <@${rec.resolvedBy}>).`, flags: 64 }).catch(() => {});
    return true;
  }

  await interaction.deferUpdate().catch(() => {});

  if (approve) {
    let restored = 0;
    let failed = 0;
    for (const item of rec.removedByGuild || []) {
      const g = interaction.client.guilds.cache.get(item.guildId);
      if (!g) { failed += item.roleIds.length; continue; }
      const member = await g.members.fetch(rec.userId).catch(() => null);
      if (!member) { failed += item.roleIds.length; continue; }
      for (const rid of item.roleIds) {
        const ok = await member.roles.add(rid, `TMT Anti-Abuse Onay (${interaction.user.username})`).then(() => true).catch(() => false);
        if (ok) restored++; else failed++;
      }
    }
    rec.status = 'restored';
    rec.resolvedBy = String(interaction.user.id);
    rec.resolvedAt = Date.now();
    rec.save();

    const doneEmbed = EmbedBuilder.from(interaction.message.embeds[0] || new EmbedBuilder())
      .setColor(0x22c55e)
      .setTitle(`✅ İzin Verildi — Yetkiler Geri Yüklendi (#${caseId})`)
      .addFields({ name: 'Karar', value: `<@${interaction.user.id}> onayladı • **${restored}** rol geri verildi${failed ? ` (${failed} başarısız)` : ''}.` });
    await interaction.editReply({ embeds: [doneEmbed], components: [] }).catch(() => {});
  } else {
    rec.status = 'denied';
    rec.resolvedBy = String(interaction.user.id);
    rec.resolvedAt = Date.now();
    rec.save();

    const denyEmbed = EmbedBuilder.from(interaction.message.embeds[0] || new EmbedBuilder())
      .setColor(0x64748b)
      .setTitle(`⛔ Kalıcı Kısıtlandı — Yetkiler Geri Verilmedi (#${caseId})`)
      .addFields({ name: 'Karar', value: `<@${interaction.user.id}> yetki iadesini reddetti. Karantina kalıcı bırakıldı.` });
    await interaction.editReply({ embeds: [denyEmbed], components: [] }).catch(() => {});
  }

  return true;
}

// ─── Gerçek Zamanlı Olay Dinleyicileri ───────────────────────────────────────

function init(client) {
  if (initialized || !client) return;
  initialized = true;

  // 1) Ban atma
  client.on('guildBanAdd', async (ban) => {
    if (!isTmtGuild(ban.guild?.id)) return;
    const entry = await fetchRecentExecutor(ban.guild, AuditLogEvent.MemberBanAdd, ban.user?.id);
    if (!entry || !isWatched(entry.executorId)) return;
    await quarantineUserAcrossTmt(client, {
      userId: entry.executorId,
      sourceGuild: ban.guild,
      actionLabel: 'Üye Yasaklama (Ban)',
      detail: `Hedef: ${ban.user?.tag || ban.user?.id} • Sebep: ${entry.reason || '-'}`,
    });
  });

  // 2) Kick atma
  client.on('guildMemberRemove', async (member) => {
    if (!isTmtGuild(member.guild?.id)) return;
    const entry = await fetchRecentExecutor(member.guild, AuditLogEvent.MemberKick, member.id);
    if (!entry || !isWatched(entry.executorId)) return;
    await quarantineUserAcrossTmt(client, {
      userId: entry.executorId,
      sourceGuild: member.guild,
      actionLabel: 'Üye Atma (Kick)',
      detail: `Hedef: ${member.user?.tag || member.id} • Sebep: ${entry.reason || '-'}`,
    });
  });

  // 3) Kanal silme
  client.on('channelDelete', async (channel) => {
    if (!isTmtGuild(channel.guild?.id)) return;
    const entry = await fetchRecentExecutor(channel.guild, AuditLogEvent.ChannelDelete, channel.id);
    if (!entry || !isWatched(entry.executorId)) return;
    await quarantineUserAcrossTmt(client, {
      userId: entry.executorId,
      sourceGuild: channel.guild,
      actionLabel: 'Kanal Silme',
      detail: `Silinen kanal: #${channel.name || channel.id}`,
    });
  });

  // 4) Rol silme
  client.on('roleDelete', async (role) => {
    if (!isTmtGuild(role.guild?.id)) return;
    const entry = await fetchRecentExecutor(role.guild, AuditLogEvent.RoleDelete, role.id);
    if (!entry || !isWatched(entry.executorId)) return;
    await quarantineUserAcrossTmt(client, {
      userId: entry.executorId,
      sourceGuild: role.guild,
      actionLabel: 'Rol Silme',
      detail: `Silinen rol: ${role.name}`,
    });
  });

  // 5) Başka bir üyeye tehlikeli/yüksek rol verme
  client.on('guildMemberUpdate', async (oldMember, newMember) => {
    if (!isTmtGuild(newMember.guild?.id)) return;
    const added = [...newMember.roles.cache.values()].filter((r) => !oldMember.roles.cache.has(r.id) && isDangerousRole(r));
    if (!added.length) return;
    const entry = await fetchRecentExecutor(newMember.guild, AuditLogEvent.MemberRoleUpdate, newMember.id);
    if (!entry || !isWatched(entry.executorId)) return;
    await quarantineUserAcrossTmt(client, {
      userId: entry.executorId,
      sourceGuild: newMember.guild,
      actionLabel: 'Yetkisiz Yüksek/Admin Rol Verme',
      detail: `Hedef: ${newMember.user?.tag || newMember.id} • Verilen: ${added.map((r) => r.name).join(', ')}`,
    });
  });

  // 6) Seri kanal oluşturma (60 saniyede 2+ kanal)
  client.on('channelCreate', async (channel) => {
    if (!isTmtGuild(channel.guild?.id)) return;
    const entry = await fetchRecentExecutor(channel.guild, AuditLogEvent.ChannelCreate, channel.id);
    if (!entry || !isWatched(entry.executorId)) return;
    const now = Date.now();
    const list = (channelCreateBurst.get(entry.executorId) || []).filter((t) => now - t < 60000);
    list.push(now);
    channelCreateBurst.set(entry.executorId, list);
    if (list.length >= 2) {
      await quarantineUserAcrossTmt(client, {
        userId: entry.executorId,
        sourceGuild: channel.guild,
        actionLabel: 'Seri Kanal Oluşturma (Spam/Nuke Şüphesi)',
        detail: `60 saniyede ${list.length} kanal oluşturuldu (son: #${channel.name})`,
      });
    }
  });

  console.log(`🛡️ [TMT AbuseGuard] Aktif — ${getWatchedSet().size} izlenen yetkili, ${APPROVER_IDS.length} onay yetkilisi (Eko, Lejyon).`);
}

module.exports = {
  DEFAULT_WATCHED_IDS,
  APPROVER_IDS,
  isWatched,
  isApprover,
  quarantineUserAcrossTmt,
  handleComponent,
  init,
};
