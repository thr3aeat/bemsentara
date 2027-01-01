'use strict';

/**
 * TMT Anti-Abuse Koruma Sistemi
 *
 * Belirli bir kişiyi değil, TMT sunucularında yetkisi olan HERKESİ (botlar dahil) kapsar.
 * Rol verme, bot ekleme, tek kanal silme, tek ban gibi tekil işlemler ile kanal / kategori taşıma abuse DEĞİLDİR.
 * Yetkisini kötüye kullanana yetkiyi son 24 saatte veren kişi de karantinaya alınır.
 * Yalnızca kısa sürede toplu/yıkıcı işlem (ABUSE_RULES: seri kanal silme, 3+ @everyone,
 * sunucu adı + ikonunu birlikte değiştirme vb.) yapılırsa:
 *   1) Yapanın tüm TMT sunucularındaki tehlikeli/yüksek rollerini karantinaya alır.
 *   2) Karantinaya alınan rolleri Store.collections.tmtAbuseQuarantine içine kaydeder.
 *   3) Yalnızca Eko'ya (1031620522406072350) butonlu acil DM atar.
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
const { ADMIN_IDS } = require('../../config');
const { isTmtGuild, TMT_ALL_SERVERS } = require('../config/tmtSubServers');

const APPROVER_IDS = [
  '1031620522406072350', // ekoyildz (Eko)
  '1488566917387129045', // thealtayx (The Altay)
  '1240705453584023753', // tmt_synx (SYNX)
];
// Uyarı DM'i yalnızca Eko'ya gider (diğer Holder'lar onay yetkisine sahiptir)
const ALERT_DM_IDS = ['1031620522406072350'];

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

const MIN = 60_000;

// Eşikler: kısa sürede bu sayıya ulaşılmadan kimsenin yetkisi alınmaz.
const ABUSE_RULES = {
  CHANNEL_DELETE: { count: 3,  windowMs: 5 * MIN,  label: 'Seri Kanal Silme' },
  EVERYONE_PING:  { count: 3,  windowMs: 5 * MIN,  label: '@everyone / @here Spamı' },
  // distinct: aynı alanı tekrar değiştirmek (ör. ikon denemek) sayılmaz, farklı alanlar sayılır
  SERVER_EDIT:    { count: 2,  windowMs: 10 * MIN, label: 'Sunucu Kimliğini Değiştirme (ad / ikon / banner / URL)', distinct: true },
  ROLE_DELETE:    { count: 5,  windowMs: 5 * MIN,  label: 'Seri Rol Silme' },
  BAN:            { count: 10, windowMs: 2 * MIN,  label: 'Toplu Ban' },
  KICK:           { count: 10, windowMs: 2 * MIN,  label: 'Toplu Kick' },
  CHANNEL_CREATE: { count: 25, windowMs: 10 * MIN, label: 'Seri Kanal Oluşturma' },
  // Yavaş yavaş, tek tek yapılan sabotaj (kısa pencereye takılmayan)
  CHANNEL_DELETE_SLOW: { count: 6, windowMs: 60 * MIN, label: 'Kanalları Tek Tek Silme' },
  EVERYONE_PING_SLOW:  { count: 5, windowMs: 60 * MIN, label: 'Aralıklı @everyone / @here Spamı' },
  CHANNEL_RENAME: { count: 30, windowMs: 10 * MIN, label: 'Seri Kanal Adı Değiştirme' },
  WEBHOOK_CREATE: { count: 6,  windowMs: 5 * MIN,  label: 'Seri Webhook Oluşturma' },
  EMOJI_DELETE:   { count: 10, windowMs: 5 * MIN,  label: 'Seri Emoji Silme' },
  PRUNE:          { count: 1,  windowMs: MIN,      label: 'Toplu Üye Temizleme (Prune)' },
};

// Kısa pencereli kuralla birlikte sayılan uzun pencereli kural
const SLOW_RULE = { CHANNEL_DELETE: 'CHANNEL_DELETE_SLOW', EVERYONE_PING: 'EVERYONE_PING_SLOW' };

// Yetkiyi veren de sorumludur: verdiği yetki bu süre içinde kötüye kullanılırsa onun yetkisi de alınır
const GRANTOR_LIABILITY_MS = 24 * 60 * MIN;

const AUDIT_ACTION_TYPES = {
  [AuditLogEvent.ChannelDelete]: 'CHANNEL_DELETE',
  [AuditLogEvent.RoleDelete]: 'ROLE_DELETE',
  [AuditLogEvent.MemberBanAdd]: 'BAN',
  [AuditLogEvent.MemberKick]: 'KICK',
  [AuditLogEvent.ChannelCreate]: 'CHANNEL_CREATE',
  [AuditLogEvent.WebhookCreate]: 'WEBHOOK_CREATE',
  [AuditLogEvent.EmojiDelete]: 'EMOJI_DELETE',
  [AuditLogEvent.MemberPrune]: 'PRUNE',
};

const SERVER_EDIT_FIELDS = {
  name: 'sunucu adı',
  icon_hash: 'sunucu ikonu',
  banner_hash: 'banner',
  splash_hash: 'davet arka planı',
  vanity_url_code: 'özel davet URL\'si',
};

// Eskiden beri sunucuda olan botlar (ticket, duyuru vb.) normalde de seri işlem yapar; eşikleri yüksektir.
// Yeni eklenen veya yeni yetki verilen botlar normal eşiğe tabidir.
const ESTABLISHED_BOT_MULTIPLIER = 4;
const FRESH_PRIVILEGE_MS = 7 * 24 * 60 * MIN;

const recentTriggers = new Map(); // userId -> lastTriggerMs (çift tetikleme koruması)
const actionHistory = new Map(); // guildId:userId:type -> [{ at, detail }]
const privilegeGrants = new Map(); // guildId:userId -> { by, at, how } (yetkiyi / botu kim verdi)
let initialized = false;

/** Sunucu sahibi, bizim bot, onay yetkilileri, bot adminleri ve korumalı kullanıcılar muaftır. */
function isExempt(client, guild, userId) {
  const uid = String(userId || '');
  return !uid
    || uid === guild?.ownerId
    || uid === client?.user?.id
    || isApprover(uid)
    || ADMIN_IDS.includes(uid)
    || require('./profanityAutomodService').isProtectedUser(uid);
}

/** İşlemi kaydeder; kural eşiği aşıldıysa penceredeki işlemleri, aşılmadıysa null döndürür. */
function recordAction(guildId, userId, type, detail, { multiplier = 1, now = Date.now() } = {}) {
  const rule = ABUSE_RULES[type];
  if (!rule) return null;
  const key = `${guildId}:${userId}:${type}`;
  const list = (actionHistory.get(key) || []).filter((a) => now - a.at < rule.windowMs);
  list.push({ at: now, detail });
  const total = rule.distinct ? new Set(list.map((a) => a.detail)).size : list.length;
  if (total >= rule.count * multiplier) {
    actionHistory.delete(key);
    return list;
  }
  actionHistory.set(key, list);
  return null;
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

/** Botun kendi (managed) rolü üyeden alınamaz; onun yerine rolün izinleri sıfırlanır. */
function isDangerousManagedRole(role) {
  return Boolean(role?.managed && DANGEROUS_PERMS.some((p) => role.permissions?.has(p)));
}

async function quarantineUserAcrossTmt(client, { userId, sourceGuild, actionLabel, detail }) {
  const uid = String(userId);
  const now = Date.now();
  if (now - (recentTriggers.get(uid) || 0) < 20000) return null;
  recentTriggers.set(uid, now);

  const removedByGuild = [];
  let totalRemoved = 0;

  // Önce saldırının sürdüğü sunucu, sonra diğerleri
  const servers = [...TMT_ALL_SERVERS].sort((a, b) => (b.guildId === sourceGuild?.id) - (a.guildId === sourceGuild?.id));
  for (const s of servers) {
    const g = client.guilds.cache.get(s.guildId);
    if (!g) continue;
    const member = await g.members.fetch(uid).catch(() => null);
    if (!member) continue;

    const managedRoles = member.user?.bot
      ? [...member.roles.cache.values()].filter((r) => isDangerousManagedRole(r) && r.editable)
      : [];
    const toRemove = [...member.roles.cache.values()].filter((r) => isDangerousRole(r) && r.editable);
    if (!toRemove.length && !managedRoles.length) continue;

    const removedIds = [];
    const removedNames = [];
    const strippedManaged = [];
    for (const role of managedRoles) {
      const permissions = role.permissions.bitfield.toString();
      const ok = await role.setPermissions(0n, `TMT Anti-Abuse Karantina: ${actionLabel}`).then(() => true).catch(() => false);
      if (ok) {
        strippedManaged.push({ roleId: role.id, permissions });
        removedNames.push(`${role.name} (izinleri sıfırlandı)`);
        totalRemoved++;
      }
    }
    for (const role of toRemove) {
      const ok = await member.roles.remove(role, `TMT Anti-Abuse Karantina: ${actionLabel}`).then(() => true).catch(() => false);
      if (ok) {
        removedIds.push(role.id);
        removedNames.push(role.name);
        totalRemoved++;
      }
    }
    if (removedIds.length || strippedManaged.length) {
      removedByGuild.push({
        guildId: g.id,
        guildName: g.name,
        roleIds: removedIds,
        roleNames: removedNames,
        strippedManaged,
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

  // Anında butonlu DM gönder
  const guildSummary = removedByGuild.length
    ? removedByGuild.map((x) => `• **${x.guildName}:** ${x.roleNames.join(', ')}`).join('\n').slice(0, 1200)
    : '• Botun yetki sırası altında kaldırılabilecek rol bulunamadı (manuel kontrol önerilir).';

  const grant = privilegeGrants.get(`${sourceGuild?.id}:${uid}`);

  const embed = new EmbedBuilder()
    .setColor(0xef4444)
    .setTitle('🚨 TMT Anti-Abuse Karantina — Şüpheli İşlem Algılandı!')
    .setDescription([
      `**Yetkili:** <@${uid}> (\`${uid}\`)`,
      ...(grant ? [`**Yetkiyi Veren:** <@${grant.by}> (\`${grant.by}\`) — ${grant.how} • <t:${Math.floor(grant.at / 1000)}:R>`] : []),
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

  for (const approverId of ALERT_DM_IDS) {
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
      if (!g) { failed += item.roleIds.length + (item.strippedManaged || []).length; continue; }
      for (const m of item.strippedManaged || []) {
        const role = g.roles.cache.get(m.roleId);
        const ok = role && await role.setPermissions(BigInt(m.permissions), `TMT Anti-Abuse Onay (${interaction.user.username})`).then(() => true).catch(() => false);
        if (ok) restored++; else failed++;
      }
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

async function processAction(client, guild, userId, type, detail) {
  if (isExempt(client, guild, userId)) return null;

  let multiplier = 1;
  const user = client.users.cache.get(userId) || await client.users.fetch(userId).catch(() => null);
  if (user?.bot) {
    const member = await guild.members.fetch(userId).catch(() => null);
    const grantedAt = privilegeGrants.get(`${guild.id}:${userId}`)?.at || 0;
    const freshSince = Math.max(member?.joinedTimestamp || 0, grantedAt);
    if (Date.now() - freshSince > FRESH_PRIVILEGE_MS) multiplier = ESTABLISHED_BOT_MULTIPLIER;
  }

  let actions = recordAction(guild.id, userId, type, detail, { multiplier });
  let rule = ABUSE_RULES[type];
  const slow = SLOW_RULE[type];
  const slowActions = slow && recordAction(guild.id, userId, slow, detail, { multiplier });
  if (!actions && slowActions) { actions = slowActions; rule = ABUSE_RULES[slow]; }
  if (!actions) return null;

  const grant = privilegeGrants.get(`${guild.id}:${userId}`);
  const rec = await quarantineUserAcrossTmt(client, {
    userId,
    sourceGuild: guild,
    actionLabel: rule.label,
    detail: `${Math.round(rule.windowMs / MIN)} dk içinde ${actions.length} işlem: ${[...new Set(actions.map((a) => a.detail))].join(', ')}`,
  });
  if (rec && grant && grant.by !== userId && Date.now() - grant.at < GRANTOR_LIABILITY_MS && !isExempt(client, guild, grant.by)) {
    await quarantineUserAcrossTmt(client, {
      userId: grant.by,
      sourceGuild: guild,
      actionLabel: 'Verdiği Yetki Kötüye Kullanıldı',
      detail: `<@${userId}> kişisine yetki verdi (${grant.how}); o kişi: ${rule.label}`,
    });
  }
  return rec;
}

async function handleAuditEntry(client, entry, guild) {
  if (!isTmtGuild(guild?.id) || !entry?.executorId) return;

  // Rol verme / bot ekleme ceza sebebi değildir; sadece "yetkiyi kim verdi" bilgisi olarak tutulur.
  if (entry.action === AuditLogEvent.BotAdd) {
    privilegeGrants.set(`${guild.id}:${entry.targetId}`, { by: entry.executorId, at: Date.now(), how: 'botu ekledi' });
    return;
  }
  if (entry.action === AuditLogEvent.MemberRoleUpdate) {
    const added = (entry.changes || []).filter((c) => c.key === '$add').flatMap((c) => c.new || []);
    const dangerous = added.map((r) => guild.roles.cache.get(r.id)).filter(isDangerousRole);
    if (dangerous.length) {
      privilegeGrants.set(`${guild.id}:${entry.targetId}`, {
        by: entry.executorId,
        at: Date.now(),
        how: `rol verdi: ${dangerous.map((r) => r.name).join(', ')}`,
      });
    }
    return;
  }
  if (entry.action === AuditLogEvent.GuildUpdate) {
    for (const change of entry.changes || []) {
      const field = SERVER_EDIT_FIELDS[change.key];
      if (field) await processAction(client, guild, entry.executorId, 'SERVER_EDIT', field);
    }
    return;
  }

  // Kanal / kategori taşıma ve ayar değiştirme serbesttir; yalnızca seri ad değiştirme sayılır
  const renamed = entry.action === AuditLogEvent.ChannelUpdate && (entry.changes || []).some((c) => c.key === 'name');
  const type = renamed ? 'CHANNEL_RENAME' : AUDIT_ACTION_TYPES[entry.action];
  if (!type) return;
  const name = entry.target?.name || entry.target?.username
    || (entry.changes || []).find((c) => c.key === 'name')?.old || entry.targetId;
  await processAction(client, guild, entry.executorId, type, String(name));
}

async function handleMessage(client, message) {
  // mentions.everyone yalnızca ping gerçekten gittiyse true olur
  if (!isTmtGuild(message.guild?.id) || message.webhookId || !message.mentions?.everyone) return;
  const member = message.member || await message.guild.members.fetch(message.author.id).catch(() => null);
  if (!member || !DANGEROUS_PERMS.some((p) => member.permissions.has(p))) return;
  await processAction(client, message.guild, message.author.id, 'EVERYONE_PING', `#${message.channel?.name || message.channelId}`);
}

function init(client) {
  if (initialized || !client) return;
  initialized = true;

  // Denetim kaydı olayı işlemi yapanı kesin olarak bildirir (botta "Denetim Kaydını Görüntüle" izni gerekir)
  client.on('guildAuditLogEntryCreate', (entry, guild) =>
    handleAuditEntry(client, entry, guild).catch((e) => console.error('[TMT AbuseGuard] audit:', e.message)));
  client.on('messageCreate', (message) =>
    handleMessage(client, message).catch((e) => console.error('[TMT AbuseGuard] message:', e.message)));

  console.log(`🛡️ [TMT AbuseGuard] Aktif — tüm yetkililer ve botlar, ${APPROVER_IDS.length} onay yetkilisi (Eko, Lejyon).`);
}

module.exports = {
  ABUSE_RULES,
  APPROVER_IDS,
  isApprover,
  isExempt,
  recordAction,
  handleAuditEntry,
  handleMessage,
  quarantineUserAcrossTmt,
  handleComponent,
  init,
};
