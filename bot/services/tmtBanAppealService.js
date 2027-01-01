'use strict';

/**
 * TMT Elit Ban Affı Sistemi (Ban Affı Sunucusu: TMT_BAN_APPEAL_GUILD_ID)
 *
 * Akış:
 *  1) Bot, Ban Affı sunucusundaki panel kanalına "Ban Affı Talebi Aç" panelini atar.
 *  2) Kullanıcı başvurduğunda kişiye özel talep kanalı açılır + Sentara otomatik
 *     Elit Araştırma Dosyası (ban sebebi, tüm TMT ban geçmişi, Roblox grupları,
 *     rakip kamp taraması, küfür/aktiflik kaydı ve SentaraAI ön incelemesi) ekler.
 *  3) O an aktif (çevrimiçi/boşta/DND) olan Ban Af Yetkilisi'ne sırayla (round-robin)
 *     özet dosya + "İncelemeyi Üstlendim" butonlu DM gider.
 *  4) As.İz. Şefi DM'deki "Elit Ban Affı Yetkilisi Seç & Ata" butonuyla seçtiği
 *     kıdemli As.İz. personellerini atar → otomatik Ban Af Yetkilisi rolü + Eğitim Paketi DM'i gider.
 *
 * customId düzeni (tmtSystem yönlendirir):
 *   tmtx_m_appeal_open             → başvuru modalı
 *   tmtx_s_appeal                  → başvuru modal submit
 *   tmtx_b_appeal_claim_<id>       → yetkili incelemeyi üstlenir
 *   tmtx_b_appeal_ok_<id>          → onay
 *   tmtx_m_appeal_no_<id>          → red sebebi modalı
 *   tmtx_s_appeal_no_<id>          → red modal submit
 *   tmtx_b_appeal_asiz_pick        → As.İz. şefi yetkili seçme modalı
 *   tmtx_s_appeal_asiz_pick        → As.İz. şefi yetkili atama + eğitim DM'i
 *   tmtx_b_appeal_trained          → atanan yetkilinin eğitim onayı
 */

const {
  ActionRowBuilder,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
  ButtonStyle,
  ChannelType,
  PermissionFlagsBits,
} = require('discord.js');
const C = require('../utils/componentsV2Factory');
const { TMT_BAN_APPEAL_GUILD_ID, TMT_MAIN_GUILD_ID, TMT_ALL_SERVERS } = require('../config/tmtSubServers');
const mod = require('./tmtModeration');

const PANEL_META_KEY = 'tmtBanAppealPanel';
const PENDING_STAFF_META_KEY = 'tmtPendingBanAfStaff';
const PANEL_CHANNEL_NAME = 'ban-affı-talebi';
const CATEGORY_NAME = 'Ban Affı Talepleri';

const BAN_AF_YETKILISI_ROLE_ID = '1582818596411670596';
const ASIZ_GUILD_ID = '1577374495914598526';
const BAN_AFFI_MOD_CH_ID = '1582818597812703341'; // #moderatör-ekibi
const BAN_AFFI_YK_CH_ID = '1582818597812703340';  // #tmt-yk
const BAN_AFFI_INVITE_URL = 'https://discord.gg/5pwq5qpFj';

const ASIZ_NOMINATOR_IDS = new Set([
  '1331886499204960286', // kalanpasa (As.İz. Komiseri / Şef)
  '809064351331516416',  // lordbacon040 (As.İz. Şefi)
  '948248935040966738',  // acabyss (As.İz. Şefi)
  '1031620522406072350', // Eko
  '1488566917387129045', // The Altay
  '1240705453584023753', // SYNX
  '1109187627241963650', // ! Benyamin
  '1456177566577594506', // BOZKURT
]);

let _rrStaffIdx = 0;

function store() { return require('../../models/Store'); }
function appeals() { return store().collections.tmtAppeals; }

function envIds(name) {
  return String(process.env[name] || '').split(',').map((s) => s.trim()).filter(Boolean);
}

function staffRoleIds(guild) {
  const fromEnv = envIds('TMT_APPEAL_STAFF_ROLE_IDS').filter((id) => guild.roles.cache.has(id));
  const ids = new Set(fromEnv);
  if (guild.roles.cache.has(BAN_AF_YETKILISI_ROLE_ID)) ids.add(BAN_AF_YETKILISI_ROLE_ID);
  if (!ids.size) {
    for (const r of guild.roles.cache.values()) {
      if (!r.managed && r.id !== guild.id && (r.permissions.has(PermissionFlagsBits.BanMembers) || r.permissions.has(PermissionFlagsBits.Administrator))) {
        ids.add(r.id);
      }
    }
  }
  return [...ids];
}

async function isAppealStaff(interaction) {
  const member = interaction.member;
  if (await mod.canGlobalModerate(interaction.client, interaction.user.id)) return true;
  if (ASIZ_NOMINATOR_IDS.has(interaction.user.id)) return true;
  const baGuild = interaction.client.guilds.cache.get(TMT_BAN_APPEAL_GUILD_ID);
  const baMember = member?.guild?.id === TMT_BAN_APPEAL_GUILD_ID
    ? member
    : (baGuild ? await baGuild.members.fetch(interaction.user.id).catch(() => null) : null);
  if (!baMember) return false;
  const allowedRoles = new Set([...envIds('TMT_APPEAL_STAFF_ROLE_IDS'), BAN_AF_YETKILISI_ROLE_ID]);
  if (!baMember.roles?.cache?.some((r) => allowedRoles.has(r.id))) return false;
  const main = interaction.client.guilds.cache.get(TMT_MAIN_GUILD_ID);
  return !(await main?.bans.fetch({ user: interaction.user.id, force: true }).catch(() => null));
}

// ─── Panel ───────────────────────────────────────────────────────────────────

function buildPanelPayload() {
  return {
    flags: C.FLAGS,
    components: [C.container(0x3b82f6, [
      ...C.headerBlock('TMT Ban Affı Talebi', '⚖️'),
      C.text(
        'TMT sunucularından banlandıysan ve kararın yeniden değerlendirilmesini istiyorsan aşağıdaki butonla talep oluştur.\n\n' +
        '• Formu **dürüst, eksiksiz ve saygılı** doldur.\n' +
        '• Talebin açıldığında geçmiş sicilin, ban sebebin ve Roblox profilin **Elit Ban Affı Yetkilileri** tarafından detaylıca araştırılır.\n' +
        '• Aynı anda yalnızca **bir** açık talebin olabilir; yalan beyan doğrudan red sebebidir.'
      ),
      C.separator(true),
      C.actionRow([{ custom_id: 'tmtx_m_appeal_open', label: 'Ban Affı Talebi Aç', style: ButtonStyle.Primary, emoji: '📝' }]),
      C.text('-# Onaylanan taleplerde ban tüm TMT sunucularından kaldırılır.'),
    ])],
  };
}

async function findOrCreatePanelChannel(guild) {
  await guild.channels.fetch().catch(() => {});
  const envId = process.env.TMT_APPEAL_PANEL_CHANNEL_ID;
  if (envId && guild.channels.cache.has(envId)) return guild.channels.cache.get(envId);
  const existing = guild.channels.cache.find((c) => c.type === ChannelType.GuildText && /ban-?aff?[ıi]|af-?talebi|ban-?itiraz/i.test(c.name || ''));
  if (existing) return existing;
  return guild.channels.create({
    name: PANEL_CHANNEL_NAME,
    type: ChannelType.GuildText,
    reason: 'TMT Ban Affı paneli',
    permissionOverwrites: [{ id: guild.id, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.ReadMessageHistory], deny: [PermissionFlagsBits.SendMessages] }],
  });
}

async function ensureAppealPanel(client) {
  const guild = client.guilds.cache.get(TMT_BAN_APPEAL_GUILD_ID);
  if (!guild) return { ok: false, reason: 'not_in_guild' };
  const { appMeta, saveStoreNow } = store();
  const meta = appMeta.findOne({ key: PANEL_META_KEY });

  if (meta?.channelId && meta?.messageId) {
    const ch = await guild.channels.fetch(meta.channelId).catch(() => null);
    const msg = ch && await ch.messages.fetch(meta.messageId).catch(() => null);
    if (msg) return { ok: true, created: false };
  }

  const channel = await findOrCreatePanelChannel(guild).catch((e) => { console.warn('[TMT Appeal] panel kanalı:', e.message); return null; });
  if (!channel) return { ok: false, reason: 'no_channel' };
  const sent = await channel.send(buildPanelPayload()).catch((e) => { console.warn('[TMT Appeal] panel gönderilemedi:', e.message); return null; });
  if (!sent) return { ok: false, reason: 'send_failed' };

  if (meta) { meta.channelId = channel.id; meta.messageId = sent.id; meta.save(); }
  else appMeta.create({ key: PANEL_META_KEY, channelId: channel.id, messageId: sent.id });
  saveStoreNow();
  console.log(`✅ [TMT Appeal] Ban affı paneli gönderildi: #${channel.name}`);
  return { ok: true, created: true };
}

// ─── Elit Araştırma & İstihbarat Dosyası ─────────────────────────────────────

async function buildInvestigationDossier(client, user, robloxInput, banReasonInput, whyInput) {
  const uid = String(user.id);
  const accAgeDays = user.createdTimestamp ? Math.floor((Date.now() - user.createdTimestamp) / 86400000) : null;

  // 1) Bot moderasyon geçmişi + tüm TMT sunucularındaki gerçek ban kayıtları
  const cases = mod.getUserCases(uid) || [];
  const activeCases = cases.filter((c) => c.active);
  const banLocations = [];
  const banCheckGuilds = TMT_ALL_SERVERS.filter((s) => s.guildId !== TMT_BAN_APPEAL_GUILD_ID && s.guildId !== '1514569307886063666');
  await Promise.all(banCheckGuilds.map(async (s) => {
    const g = client.guilds.cache.get(s.guildId);
    if (!g) return;
    const ban = await g.bans.fetch({ user: uid, force: true }).catch(() => null);
    if (ban) {
      banLocations.push({ guild: s.name, reason: ban.reason || 'Sebep belirtilmemiş' });
    }
  }));

  // 2) Önceki ban affı talepleri & Discord aktiflik/küfür kaydı
  const prevAppeals = (appeals().find({ userId: uid }) || []).filter((a) => a.status !== 'pending');
  let dcSummary = 'Kayıt yok';
  let swears = 0;
  try {
    const rec = store().collections.tmtDiscordActivity?.findOne({ discordId: uid });
    if (rec) {
      swears = Number(rec.swears) || 0;
      const tot = Number(rec.totalMsgs) || Object.values(rec.days || {}).reduce((a, b) => a + Number(b || 0), 0);
      dcSummary = `${tot} mesaj · Küfür ihlali: ${swears}`;
    }
  } catch (_) {}

  // 3) Roblox profili + grup / rakip kamp taraması
  let robloxSummary = 'Sorgulanamadı';
  let hasRival = false;
  let resolvedRbId = null;
  try {
    const User = require('../../models/User');
    const dbUser = await User.findOne({ discordId: uid }).catch(() => null);
    if (dbUser?.robloxId) resolvedRbId = String(dbUser.robloxId);
  } catch (_) {}

  if (!resolvedRbId && robloxInput && robloxInput.length >= 3) {
    try {
      const r = await fetch('https://users.roblox.com/v1/usernames/users', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ usernames: [robloxInput.replace(/^@/, '').trim()], excludeBannedUsers: false }),
        signal: AbortSignal.timeout(4000),
      }).then((x) => x.json());
      if (r?.data?.[0]?.id) resolvedRbId = String(r.data[0].id);
    } catch (_) {}
  }

  if (resolvedRbId) {
    try {
      const gs = await fetch(`https://groups.roblox.com/v2/users/${resolvedRbId}/groups/roles`, { signal: AbortSignal.timeout(4500) }).then((x) => x.json());
      const list = Array.isArray(gs?.data) ? gs.data : [];
      const tmtG = list.filter((x) => x.group?.id === 11517908 || /tmt/i.test(x.group?.name || ''));
      const rivalG = list.filter((x) => !/tmt/i.test(x.group?.name || '') && (x.group?.memberCount || 0) >= 25 && /türk|tsk|tpt|tma|tms|tnc|tta|btk|itm|asker|ordu|silahlı|jandarma|mil.?sim|kamp/i.test(x.group?.name || ''));
      hasRival = rivalG.length > 0;
      const tmtStr = tmtG.length ? tmtG.slice(0, 3).map((x) => `${x.group.name.replace(/^\|\s*TMT\s*\|\s*/i, '')} (${x.role?.name})`).join(', ') : 'TMT grubunda yok';
      robloxSummary = `ID \`${resolvedRbId}\` · ${tmtStr}`;
      if (hasRival) {
        robloxSummary += `\n  ⚠️ **Harici/Rakip Kamp:** ${rivalG.slice(0, 3).map((x) => `${x.group.name} (${x.role?.name})`).join(', ')}`;
      }
    } catch (_) {
      robloxSummary = `ID \`${resolvedRbId}\` (gruplar çekilemedi)`;
    }
  }

  const realBanReason = banLocations[0]?.reason
    || activeCases[0]?.reason
    || 'Sunucu ban kaydında sebep yazılmamış';

  // 4) SentaraAI Elit Ön Değerlendirme
  let aiVerdict = '';
  try {
    const { chatWithAI } = require('./aiService');
    const aiPrompt = JSON.stringify({
      hesapYasiGun: accAgeDays,
      sunucuBanlari: banLocations,
      botSicilSayisi: cases.length,
      oncekiAfTalepleri: prevAppeals.length,
      kufurSayisi: swears,
      hariciRakipKamp: hasRival,
      kullaniciBanSebebiBeyani: banReasonInput.slice(0, 300),
      savunma: whyInput.slice(0, 500),
    });
    const sys =
      'Sen TMT Ban Affı Elit İnceleme Asistanı SentaraAI\'sin. ' +
      'Verilen sicil, gerçek ban sebebi, harici kamp riski ve kullanıcının savunmasını kıyaslayarak Ban Affı Yetkilisine 2 kısa cümlelik tarafsız Türkçe ön değerlendirme yaz: ' +
      '1) İhlal ağırlığı & beyan tutarlılığı (yalan beyan / çelişki var mı?), 2) Önerilen aksiyon (Şartlı Onay / Ek Soru Sor / Red Eğilimli). Max 240 karakter.';
    aiVerdict = await Promise.race([
      chatWithAI([{ role: 'user', content: aiPrompt }], sys, 'ticket', { max_tokens: 180, temperature: 0.25 }),
      new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 8000)),
    ]);
    aiVerdict = String(aiVerdict || '').trim().slice(0, 280);
  } catch (_) {
    const risk = hasRival || cases.length >= 3 || prevAppeals.length >= 2 ? 'Yüksek Risk' : (banLocations.length ? 'Orta Risk' : 'Düşük/Belirsiz');
    aiVerdict = `Risk seviyesi: ${risk}. Gerçek ban sebebiyle kullanıcının beyanını karşılaştırıp ek soru sorarak karar verin.`;
  }

  return {
    accAgeDays,
    casesCount: cases.length,
    banLocations,
    realBanReason,
    prevAppealsCount: prevAppeals.length,
    dcSummary,
    robloxSummary,
    hasRival,
    aiVerdict,
  };
}

function buildDossierPayload(appeal, dossier) {
  const banText = dossier.banLocations.length
    ? dossier.banLocations.map((b) => `• **${b.guild}:** ${b.reason}`).join('\n')
    : '• Aktif Discord ban kaydı bulunamadı (manuel/oyun banı olabilir)';

  return {
    flags: C.FLAGS,
    components: [C.container(dossier.hasRival ? 0xef4444 : 0x6366f1, [
      C.text(`### 🕵️ Elit Araştırma & Sicil Dosyası — Talep #${appeal.no}`),
      C.separator(true),
      C.text([
        `• **Discord Hesap Yaşı:** ${dossier.accAgeDays !== null ? `${dossier.accAgeDays} gün` : 'Bilinmiyor'}`,
        `• **Toplam Bot Sicili:** ${dossier.casesCount} kayıt · **Önceki Af Talebi:** ${dossier.prevAppealsCount}`,
        `• **Discord Geçmişi:** ${dossier.dcSummary}`,
        `• **Roblox & Kamp Taraması:** ${dossier.robloxSummary}`,
      ].join('\n')),
      C.separator(false),
      C.text(`**🚫 Tespit Edilen Sunucu Banları:**\n${banText}`),
      C.separator(true),
      C.text(`**🤖 SentaraAI Ön İnceleme:**\n${dossier.aiVerdict}`),
      C.text('-# Yetkili notu: Karar öncesi çelişkili noktaları kullanıcıya sorarak netleştirin.'),
    ])],
  };
}

async function notifyActiveAppealStaff(client, guild, appeal, channel, dossier) {
  try {
    await guild.members.fetch().catch(() => {});
    const allHumans = Array.from(guild.members.cache.values()).filter((m) => !m.user.bot && m.user.id !== appeal.userId);
    let staffPool = allHumans.filter((m) => m.roles.cache.has(BAN_AF_YETKILISI_ROLE_ID));
    if (!staffPool.length) {
      staffPool = allHumans.filter((m) => m.roles.cache.some((r) => /yetkili|ordu yönetimi/i.test(r.name)));
    }
    if (!staffPool.length) return;

    // Aktif/çevrimiçi olan yetkilileri öne al (presence: online / idle / dnd)
    const activePool = staffPool.filter((m) => {
      const st = guild.presences?.cache?.get(m.user.id)?.status || m.presence?.status;
      return st === 'online' || st === 'idle' || st === 'dnd';
    });

    const selected = [];
    if (activePool.length) {
      const pick = activePool[_rrStaffIdx % activePool.length];
      _rrStaffIdx = (_rrStaffIdx + 1) % 10000;
      selected.push(pick);
    } else {
      // Kimse çevrimiçi görünmüyorsa sıradaki 1-2 yetkiliye düş
      const pick = staffPool[_rrStaffIdx % staffPool.length];
      _rrStaffIdx = (_rrStaffIdx + 1) % 10000;
      selected.push(pick);
    }

    const chUrl = `https://discord.com/channels/${guild.id}/${channel.id}`;
    const dmPayload = {
      flags: C.FLAGS,
      components: [C.container(0xf59e0b, [
        ...C.headerBlock(`Yeni Ban Affı Dosyası #${appeal.no}`, '⚖️'),
        C.text(
          `Aktif **Ban Affı Yetkilisi** olarak bu dosya sana atandı — lütfen kullanıcının sicilini ve beyanını elit, tarafsız şekilde incele.\n\n` +
          `• **Başvuran:** <@${appeal.userId}> (\`${appeal.roblox}\`)\n` +
          `• **Gerçek Ban Sebebi:** ${dossier.realBanReason.slice(0, 180)}\n` +
          `• **Roblox / Kamp:** ${dossier.robloxSummary.slice(0, 220)}\n` +
          `• **Kullanıcı Savunması:** ${appeal.why.slice(0, 220)}\n` +
          `• **SentaraAI Ön Notu:** ${dossier.aiVerdict}`
        ),
        C.separator(true),
        C.actionRow([
          { label: '🔗 Dosya Kanalına Git', style: ButtonStyle.Link, url: chUrl },
          { custom_id: `tmtx_b_appeal_claim_${appeal._id}`, label: '✅ İncelemeyi Üstlendim', style: ButtonStyle.Success },
        ]),
      ])],
    };

    for (const stMember of selected) {
      await stMember.user.send(dmPayload).catch(() => {});
    }
  } catch (err) {
    console.warn('[TMT Appeal] aktif yetkili DM hatası:', err?.message || err);
  }
}

// ─── Başvuru ─────────────────────────────────────────────────────────────────

function buildAppealModal() {
  const field = (id, label, style, required, max, placeholder) => new ActionRowBuilder().addComponents(
    new TextInputBuilder().setCustomId(id).setLabel(label).setStyle(style).setRequired(required).setMaxLength(max).setPlaceholder(placeholder)
  );
  return new ModalBuilder()
    .setCustomId('tmtx_s_appeal')
    .setTitle('TMT Ban Affı Talebi')
    .addComponents(
      field('roblox', 'Roblox kullanıcı adın', TextInputStyle.Short, true, 50, 'Örn: Ahmet_123'),
      field('ban_reason', 'Neden banlandın?', TextInputStyle.Paragraph, true, 600, 'Bildiğin kadarıyla ban sebebini yaz'),
      field('why', 'Neden affedilmelisin?', TextInputStyle.Paragraph, true, 1000, 'Kararın neden yeniden değerlendirilmesi gerektiğini açıkla'),
      field('extra', 'Ek bilgi / kanıt (opsiyonel)', TextInputStyle.Paragraph, false, 500, 'Ekran görüntüsü linki vb.'),
    );
}

function statusLabel(status) {
  return { pending: '⏳ Beklemede', approved: '✅ Onaylandı', rejected: '❌ Reddedildi' }[status] || status;
}

function buildTicketPayload(appeal, banInfo) {
  const color = { pending: 0xf59e0b, approved: 0x22c55e, rejected: 0xef4444 }[appeal.status];
  const inner = [
    C.text(`## ⚖️ Ban Affı Talebi #${appeal.no} — ${statusLabel(appeal.status)}`),
    C.separator(true),
    C.text([
      `**Kullanıcı:** <@${appeal.userId}> (\`${appeal.userId}\`)`,
      `**Roblox:** ${appeal.roblox}`,
      `**Açılış:** <t:${Math.floor(appeal.at / 1000)}:F>`,
      appeal.claimedBy ? `**İnceleyen Yetkili:** <@${appeal.claimedBy}>` : null,
      banInfo ? `**Bot kaydı:** ${banInfo}` : null,
    ].filter(Boolean).join('\n')),
    C.separator(true),
    C.text(`**Ban sebebi (kullanıcıya göre):**\n${appeal.banReason}`),
    C.text(`**Neden affedilmeli:**\n${appeal.why}`),
    C.text(`**Ek bilgi:**\n${appeal.extra || 'Yok'}`),
  ];
  if (appeal.status === 'pending') {
    inner.push(C.separator(true));
    inner.push(C.actionRow([
      { custom_id: `tmtx_b_appeal_claim_${appeal._id}`, label: appeal.claimedBy ? 'Üstlenildi' : 'İncelemeyi Üstlen', style: ButtonStyle.Primary, emoji: '🛡️', disabled: Boolean(appeal.claimedBy) },
      { custom_id: `tmtx_b_appeal_ok_${appeal._id}`, label: 'Onayla', style: ButtonStyle.Success, emoji: '✅' },
      { custom_id: `tmtx_m_appeal_no_${appeal._id}`, label: 'Reddet', style: ButtonStyle.Danger, emoji: '❌' },
    ]));
  } else {
    inner.push(C.separator(true));
    inner.push(C.text([
      `**Karar veren:** <@${appeal.decidedBy}>`,
      `**Karar zamanı:** <t:${Math.floor(appeal.decidedAt / 1000)}:F>`,
      appeal.rejectReason ? `**Red sebebi:** ${appeal.rejectReason}` : null,
      appeal.unbanSummary ? `**Sonuç:** ${appeal.unbanSummary}` : null,
    ].filter(Boolean).join('\n')));
  }
  return { flags: C.FLAGS, components: [C.container(color, inner)], allowedMentions: { users: [appeal.userId] } };
}

async function getOrCreateCategory(guild) {
  const existing = guild.channels.cache.find((c) => c.type === ChannelType.GuildCategory && c.name === CATEGORY_NAME);
  if (existing) return existing;
  return guild.channels.create({
    name: CATEGORY_NAME,
    type: ChannelType.GuildCategory,
    permissionOverwrites: [{ id: guild.id, deny: [PermissionFlagsBits.ViewChannel] }],
  });
}

function nextAppealNo() {
  const { appMeta, saveStoreNow } = store();
  const meta = appMeta.findOne({ key: 'tmtAppealCounter' });
  const next = (meta?.value || 0) + 1;
  if (meta) { meta.value = next; meta.save(); } else appMeta.create({ key: 'tmtAppealCounter', value: next });
  saveStoreNow();
  return next;
}

async function handleAppealSubmit(interaction) {
  await interaction.deferReply({ flags: 64 });
  const guild = interaction.guild;
  if (!guild || guild.id !== TMT_BAN_APPEAL_GUILD_ID) return interaction.editReply('Bu form yalnızca Ban Affı Sunucusunda kullanılabilir.');

  const open = appeals().findOne({ userId: interaction.user.id, status: 'pending' });
  if (open) return interaction.editReply(`Zaten açık bir talebin var: <#${open.channelId}>`);

  const f = (id) => (interaction.fields.getTextInputValue(id) || '').trim();
  const activeBan = mod.getUserCases(interaction.user.id).find((c) => c.active && (c.kind === 'tmtban' || c.kind === 'ban'));
  const banInfo = activeBan
    ? `#${activeBan.caseNo} \`${activeBan.kind}\` — ${activeBan.reason} (<@${activeBan.moderatorId}>)`
    : 'Botta aktif ban kaydı bulunamadı (manuel ban olabilir).';

  await guild.channels.fetch().catch(() => {});
  let channel;
  let appeal;
  try {
    const category = await getOrCreateCategory(guild);
    const staff = staffRoleIds(guild);
    const no = nextAppealNo();
    channel = await guild.channels.create({
      name: `af-${no}-${interaction.user.username}`.toLowerCase().replace(/[^a-z0-9ğüşıöç-]/g, '').slice(0, 90),
      type: ChannelType.GuildText,
      parent: category.id,
      topic: `TMT Ban Affı Talebi #${no} • ${interaction.user.id}`,
      permissionOverwrites: [
        { id: guild.id, deny: [PermissionFlagsBits.ViewChannel] },
        { id: interaction.user.id, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.ReadMessageHistory, PermissionFlagsBits.AttachFiles] },
        { id: interaction.client.user.id, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.ManageChannels, PermissionFlagsBits.ReadMessageHistory] },
        ...staff.map((id) => ({ id, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.ReadMessageHistory] })),
      ],
      reason: `TMT Ban Affı Talebi #${no}`,
    });

    appeal = appeals().create({
      no, userId: interaction.user.id, channelId: channel.id, status: 'pending', at: Date.now(),
      roblox: f('roblox'), banReason: f('ban_reason'), why: f('why'), extra: f('extra'),
      banCaseNo: activeBan?.caseNo || null,
    });
    store().saveStoreNow();

    const msg = await channel.send(buildTicketPayload(appeal, banInfo));
    appeals().update({ _id: appeal._id }, { $set: { messageId: msg.id, banInfo } });
    store().saveStoreNow();
  } catch (err) {
    console.error('[TMT Appeal] talep kanalı açılamadı:', err);
    if (channel) await channel.delete().catch(() => {});
    return interaction.editReply('Talep kanalı oluşturulamadı. Lütfen bir yetkiliye bildir.');
  }

  // Kullanıcıya hemen yanıt ver; arka planda Elit Araştırma Dosyasını çıkar ve aktif yetkiliye DM at
  await interaction.editReply(`✅ Talebin oluşturuldu: <#${channel.id}> — Ban Affı Yetkilileri bilgilendiriliyor.`);

  (async () => {
    try {
      const dossier = await buildInvestigationDossier(interaction.client, interaction.user, appeal.roblox, appeal.banReason, appeal.why);
      await channel.send(buildDossierPayload(appeal, dossier)).catch(() => {});
      await notifyActiveAppealStaff(interaction.client, guild, appeal, channel, dossier);
    } catch (e) {
      console.warn('[TMT Appeal] arka plan araştırma hatası:', e?.message || e);
    }
  })();

  return true;
}

// ─── As.İz. Şefi Elit Ban Affı Yetkilisi Seçimi & Otomatik Eğitim ───────────

function buildOfficerTrainingPayload(officerName, nominatorTag, alreadyInServer) {
  return {
    flags: C.FLAGS,
    components: [C.container(0x2563eb, [
      ...C.headerBlock('TMT Elit Ban Affı Yetkilisi Ataması & Eğitim Rehberi', '⚖️'),
      C.text(
        `Selam **${officerName}** — **Eko Paşa** ve Askeri İnzibat komutanlığın (**${nominatorTag}**) tarafından **Elit Ban Affı Yetkilisi** görevine seçildin!\n\n` +
        `${alreadyInServer ? '✅ **| TMT | Ban Affı Sunucusu**ndaki `Ban Af Yetkilisi` rolün otomatik olarak tanımlandı.' : `🔗 Henüz Ban Affı sunucusunda değilsin; aşağıdaki davet linkinden katıldığın saniye \`Ban Af Yetkilisi\` rolün otomatik verilecek.`}`
      ),
      C.separator(true),
      C.text(
        `### 📋 5 Adımlı Elit Soruşturma Protokolü\n` +
        `**1. Aktif DM Bildirimi & Üstlenme:** Yeni talep geldiğinde aktif yetkililerden birine DM düşer. Dosyayı alacaksan hemen **\`İncelemeyi Üstlen\`** butonuna bas ki çakışma olmasın.\n` +
        `**2. Otomatik İstihbarat Dosyasını Oku:** Sentara'nın kanala bıraktığı gerçek ban sebebini, bot sicilini, Roblox gruplarını (rakip kamp kontrolü!) ve SentaraAI notunu dikkatle incele.\n` +
        `**3. Çelişkileri & Samimiyeti Sorgula:** Kullanıcının yazdığı ban sebebi ile gerçek ban sebebi çelişiyorsa sakin, kurumsal bir dille kanıt/açıklama iste.\n` +
        `**4. Kesin Kırmızı Çizgiler (Doğrudan Red):** Yalan beyan, aktif rakip askerî kamp üyeliği, ağır hakaret/ailevi değerlere sövme, sunucu patlatma/raid, hile veya istismar affedilmez.\n` +
        `**5. Adil & Net Karar:** Kişisel duygu değil yalnızca kanıt ve disiplinle karar ver. Onaylarken şartlı uyarı ver; reddederken net, saygılı bir gerekçe yaz.`
      ),
      C.separator(true),
      C.actionRow([
        { label: '⚖️ Ban Affı Sunucusuna Gir', style: ButtonStyle.Link, url: BAN_AFFI_INVITE_URL },
        { custom_id: 'tmtx_b_appeal_trained', label: '✅ Eğitimi Okudum & Göreve Hazırım', style: ButtonStyle.Success },
      ]),
      C.text('-# 🛡️ Disiplin, adalet ve yeniliğin tek adresi: TMT!'),
    ])],
  };
}

function addPendingBanAfStaff(userId) {
  const { appMeta, saveStoreNow } = store();
  let meta = appMeta.findOne({ key: PENDING_STAFF_META_KEY });
  const list = new Set(Array.isArray(meta?.ids) ? meta.ids : []);
  list.add(String(userId));
  if (meta) { meta.ids = [...list]; meta.save(); }
  else appMeta.create({ key: PENDING_STAFF_META_KEY, ids: [...list] });
  saveStoreNow();
}

async function onBanAppealMemberJoin(member) {
  try {
    if (!member?.guild || member.guild.id !== TMT_BAN_APPEAL_GUILD_ID || member.user?.bot) return;
    const { appMeta, saveStoreNow } = store();
    const meta = appMeta.findOne({ key: PENDING_STAFF_META_KEY });
    const ids = Array.isArray(meta?.ids) ? meta.ids : [];
    if (!ids.includes(String(member.id))) return;
    await member.roles.add(BAN_AF_YETKILISI_ROLE_ID, 'As.İz. şefi tarafından atanan Elit Ban Affı Yetkilisi').catch(() => {});
    meta.ids = ids.filter((x) => x !== String(member.id));
    meta.save();
    saveStoreNow();
    const modCh = member.guild.channels.cache.get(BAN_AFFI_MOD_CH_ID);
    if (modCh) {
      await modCh.send(`✅ <@${member.id}> Ban Affı Sunucusuna katıldı ve **Ban Af Yetkilisi** rolü otomatik olarak tanımlandı.`).catch(() => {});
    }
  } catch (err) {
    console.warn('[TMT Appeal] onBanAppealMemberJoin:', err?.message || err);
  }
}

async function handleAsizNominationSubmit(interaction) {
  await interaction.deferReply({ flags: 64 });
  if (!ASIZ_NOMINATOR_IDS.has(interaction.user.id)) {
    return interaction.editReply('❌ Bu formu yalnızca As.İz. Şefleri ve Üst Yönetim kullanabilir.');
  }

  const rawList = (interaction.fields.getTextInputValue('nominees') || '').trim();
  const note = (interaction.fields.getTextInputValue('note') || '').trim();
  const tokens = rawList.split(/[\n,;]+/).map((s) => s.trim()).filter(Boolean).slice(0, 8);
  if (!tokens.length) return interaction.editReply('❌ En az bir personel ID veya kullanıcı adı yazmalısın.');

  const client = interaction.client;
  const mainGuild = client.guilds.cache.get(TMT_MAIN_GUILD_ID);
  const asizGuild = client.guilds.cache.get(ASIZ_GUILD_ID);
  const baGuild = client.guilds.cache.get(TMT_BAN_APPEAL_GUILD_ID);

  if (mainGuild) await mainGuild.members.fetch().catch(() => {});
  if (asizGuild) await asizGuild.members.fetch().catch(() => {});
  if (baGuild) await baGuild.members.fetch().catch(() => {});

  const appointed = [];
  const notFound = [];

  for (const tok of tokens) {
    const idMatch = tok.match(/\d{17,20}/);
    let user = null;
    if (idMatch) {
      user = await client.users.fetch(idMatch[0]).catch(() => null);
    } else {
      const q = tok.replace(/^@/, '').toLowerCase();
      for (const g of [asizGuild, mainGuild, baGuild].filter(Boolean)) {
        const hit = g.members.cache.find((m) =>
          !m.user.bot && (
            m.user.username.toLowerCase() === q ||
            (m.nick && m.nick.toLowerCase().includes(q)) ||
            (m.user.globalName && m.user.globalName.toLowerCase().includes(q))
          )
        );
        if (hit) { user = hit.user; break; }
      }
    }

    if (!user) { notFound.push(tok); continue; }

    let alreadyInServer = false;
    if (baGuild) {
      const baMem = baGuild.members.cache.get(user.id) || await baGuild.members.fetch(user.id).catch(() => null);
      if (baMem) {
        alreadyInServer = true;
        await baMem.roles.add(BAN_AF_YETKILISI_ROLE_ID, `As.İz. şefi (${interaction.user.tag}) tarafından atandı`).catch(() => {});
      } else {
        addPendingBanAfStaff(user.id);
      }
    }

    const dmOk = await user.send(buildOfficerTrainingPayload(user.globalName || user.username, interaction.user.tag, alreadyInServer)).then(() => true).catch(() => false);
    appointed.push({ id: user.id, tag: user.username, alreadyInServer, dmOk });
  }

  // Ban Affı yönetim & moderatör kanalına bildir
  if (baGuild && appointed.length) {
    const summaryLines = appointed.map((a) =>
      `• <@${a.id}> (\`${a.tag}\`) — ${a.alreadyInServer ? '✅ Rol verildi' : '⏳ Sunucuya girince oto-rol'} · ${a.dmOk ? '📩 Eğitim DM gitti' : '⚠️ DM kapalı'}`
    ).join('\n');
    const logPayload =
      `## 🛡️ Yeni Elit Ban Affı Yetkilisi Atamaları\n` +
      `**Seçen Komutan:** <@${interaction.user.id}>${note ? `\n**Referans Notu:** ${note}` : ''}\n\n${summaryLines}`;
    for (const cid of [BAN_AFFI_MOD_CH_ID, BAN_AFFI_YK_CH_ID]) {
      const ch = baGuild.channels.cache.get(cid);
      if (ch) await ch.send(logPayload).catch(() => {});
    }
  }

  const replyLines = [];
  if (appointed.length) {
    replyLines.push(`✅ **${appointed.length} elit personel Ban Affı Yetkilisi olarak atandı ve eğitim rehberleri iletildi:**`);
    for (const a of appointed) {
      replyLines.push(`• <@${a.id}> (\`${a.tag}\`) — ${a.alreadyInServer ? 'Rol verildi' : 'Sunucuya girince otomatik rol alacak'} · ${a.dmOk ? 'Eğitim DM OK' : 'DM kapalı'}`);
    }
  }
  if (notFound.length) replyLines.push(`⚠️ Bulunamayanlar: ${notFound.map((x) => `\`${x}\``).join(', ')}`);
  return interaction.editReply(replyLines.join('\n') || 'İşlem tamamlandı.');
}

// ─── Karar ───────────────────────────────────────────────────────────────────

async function lockTicket(channel, userId, status) {
  if (!channel) return;
  await channel.permissionOverwrites.edit(userId, { SendMessages: false }).catch(() => {});
  await channel.setName(`${status === 'approved' ? 'onaylandi' : 'reddedildi'}-${channel.name.replace(/^af-/, '')}`.slice(0, 95)).catch(() => {});
}

async function updateTicketMessage(interaction, appeal) {
  const payload = buildTicketPayload(appeal, appeal.banInfo);
  delete payload.flags;
  if (interaction.message) await interaction.message.edit(payload).catch(() => {});
}

async function decide(interaction, appealId, { approve, rejectReason }) {
  const appeal = appeals().findOne({ _id: appealId });
  if (!appeal) return interaction.editReply('Talep kaydı bulunamadı.');
  if (String(appeal.userId) === String(interaction.user.id)) return interaction.editReply('Kendi ban affı talebini sonuçlandıramazsın.');
  if (appeal.status !== 'pending') return interaction.editReply(`Bu talep zaten sonuçlandırılmış (${statusLabel(appeal.status)}).`);
  appeals().update({ _id: appealId }, { $set: { status: 'deciding' } });

  const client = interaction.client;
  let unbanSummary = null;
  if (approve) {
    try {
      const r = await mod.applyUnban({
        client, guild: null, moderator: interaction.user, userId: appeal.userId,
        reason: `Ban affı talebi #${appeal.no} onaylandı`, scope: 'tmt', notify: false,
      });
      unbanSummary = r.message;
    } catch (err) {
      appeals().update({ _id: appealId }, { $set: { status: 'pending' } });
      return interaction.editReply(`Ban kaldırılırken hata oluştu, talep beklemeye alındı: ${err.message}`);
    }
  }

  const update = {
    status: approve ? 'approved' : 'rejected',
    decidedBy: interaction.user.id,
    decidedAt: Date.now(),
    rejectReason: rejectReason || null,
    unbanSummary,
  };
  appeals().update({ _id: appealId }, { $set: update });
  store().saveStoreNow();
  const updated = { ...appeal, ...update };

  const user = await client.users.fetch(appeal.userId).catch(() => null);
  if (user) {
    const body = approve
      ? `Ban affı talebin (#${appeal.no}) **onaylandı**. Banın tüm TMT sunucularından kaldırıldı; sunuculara yeniden katılabilirsin.\n\nLütfen kurallara uymaya devam et.`
      : `Ban affı talebin (#${appeal.no}) **reddedildi**.\n\n**Sebep:** ${rejectReason}`;
    await user.send({
      flags: C.FLAGS,
      components: [C.container(approve ? 0x22c55e : 0xef4444, [
        ...C.headerBlock(approve ? 'Ban Affın Onaylandı' : 'Ban Affın Reddedildi', approve ? '✅' : '❌'),
        C.text(body),
        C.text(`-# Karar veren: ${interaction.user.tag}`),
      ])],
    }).catch(() => {});
  }

  await updateTicketMessage(interaction, updated);
  const channel = interaction.guild?.channels.cache.get(appeal.channelId);
  await lockTicket(channel, appeal.userId, updated.status);
  return interaction.editReply(approve ? `✅ Talep onaylandı. ${unbanSummary}` : '❌ Talep reddedildi, kullanıcıya bildirildi.');
}

/** tmtx_*appeal* bileşenlerini işler. İşlediyse true. */
async function handleAppealComponent(interaction) {
  const id = interaction.customId;

  if (id === 'tmtx_m_appeal_open') {
    if (interaction.guildId !== TMT_BAN_APPEAL_GUILD_ID) {
      await interaction.reply({ content: 'Bu buton yalnızca Ban Affı Sunucusunda kullanılabilir.', flags: 64 });
      return true;
    }
    const open = appeals().findOne({ userId: interaction.user.id, status: 'pending' });
    if (open) {
      await interaction.reply({ content: `Zaten açık bir talebin var: <#${open.channelId}>`, flags: 64 });
      return true;
    }
    await interaction.showModal(buildAppealModal());
    return true;
  }

  if (id === 'tmtx_s_appeal') {
    await handleAppealSubmit(interaction);
    return true;
  }

  if (id === 'tmtx_b_appeal_asiz_pick') {
    if (!ASIZ_NOMINATOR_IDS.has(interaction.user.id)) {
      await interaction.reply({ content: '❌ Bu buton yalnızca As.İz. Şefleri ve Üst Yönetim içindir.', flags: 64 });
      return true;
    }
    const modal = new ModalBuilder()
      .setCustomId('tmtx_s_appeal_asiz_pick')
      .setTitle('Elit Ban Affı Yetkilisi Seç & Ata')
      .addComponents(
        new ActionRowBuilder().addComponents(
          new TextInputBuilder()
            .setCustomId('nominees')
            .setLabel('Seçilen As.İz. Personelleri (ID/Kullanıcı Adı)')
            .setStyle(TextInputStyle.Paragraph)
            .setRequired(true)
            .setMaxLength(500)
            .setPlaceholder('Her satıra 1 kişi yaz (örn: muhammed_131 veya Discord ID)')
        ),
        new ActionRowBuilder().addComponents(
          new TextInputBuilder()
            .setCustomId('note')
            .setLabel('Komutan referans notu (opsiyonel)')
            .setStyle(TextInputStyle.Short)
            .setRequired(false)
            .setMaxLength(200)
            .setPlaceholder('Örn: Kıdemli, tarafsız ve aktif inzibat personelleri')
        )
      );
    await interaction.showModal(modal);
    return true;
  }

  if (id === 'tmtx_s_appeal_asiz_pick') {
    await handleAsizNominationSubmit(interaction);
    return true;
  }

  if (id === 'tmtx_b_appeal_trained') {
    await interaction.reply({
      content: '✅ Eğitim onayın kaydedildi! **| TMT | Ban Affı Sunucusu**nda yeni bir talep açıldığında aktif olduğun zamanlarda sana otomatik inceleme dosyası DM olarak düşecektir. Başarılar 🫡',
      flags: 64,
    });
    const baGuild = interaction.client.guilds.cache.get(TMT_BAN_APPEAL_GUILD_ID);
    const modCh = baGuild?.channels.cache.get(BAN_AFFI_MOD_CH_ID);
    if (modCh) {
      await modCh.send(`🎓 <@${interaction.user.id}> **Elit Ban Affı Yetkilisi Eğitimini** tamamladı ve göreve hazır olduğunu onayladı!`).catch(() => {});
    }
    return true;
  }

  if (id.startsWith('tmtx_b_appeal_claim_')) {
    await mod.ackEphemeral(interaction);
    if (!(await isAppealStaff(interaction))) { await interaction.editReply('❌ Bu talebi üstlenme yetkin yok.'); return true; }
    const appealId = id.slice('tmtx_b_appeal_claim_'.length);
    const appeal = appeals().findOne({ _id: appealId });
    if (!appeal) { await interaction.editReply('Talep bulunamadı.'); return true; }
    if (appeal.status !== 'pending') { await interaction.editReply('Bu talep zaten sonuçlandırılmış.'); return true; }
    if (appeal.claimedBy && appeal.claimedBy !== interaction.user.id) {
      await interaction.editReply(`ℹ️ Bu dosya zaten <@${appeal.claimedBy}> tarafından üstlenilmiş.`);
      return true;
    }
    appeals().update({ _id: appealId }, { $set: { claimedBy: interaction.user.id } });
    store().saveStoreNow();
    const updated = { ...appeal, claimedBy: interaction.user.id };

    const baGuild = interaction.client.guilds.cache.get(TMT_BAN_APPEAL_GUILD_ID);
    const ch = baGuild?.channels.cache.get(appeal.channelId);
    if (ch) {
      if (appeal.messageId) {
        const origMsg = await ch.messages.fetch(appeal.messageId).catch(() => null);
        if (origMsg) {
          const p = buildTicketPayload(updated, appeal.banInfo);
          delete p.flags;
          await origMsg.edit(p).catch(() => {});
        }
      }
      await ch.send(`🛡️ <@${interaction.user.id}> bu Ban Affı dosyasını incelemek üzere üstlendi.`).catch(() => {});
    }
    await interaction.editReply(`✅ Talep **#${appeal.no}** incelemesi üzerine alındı: <#${appeal.channelId}>`);
    return true;
  }

  if (id.startsWith('tmtx_b_appeal_ok_')) {
    await mod.ackEphemeral(interaction);
    if (!(await isAppealStaff(interaction))) { await interaction.editReply('Bu talebi sonuçlandırma yetkin yok.'); return true; }
    await decide(interaction, id.slice('tmtx_b_appeal_ok_'.length), { approve: true });
    return true;
  }

  if (id.startsWith('tmtx_m_appeal_no_')) {
    if (!(await isAppealStaff(interaction))) {
      await interaction.reply({ content: 'Bu talebi sonuçlandırma yetkin yok.', flags: 64 });
      return true;
    }
    await interaction.showModal(new ModalBuilder()
      .setCustomId(`tmtx_s_appeal_no_${id.slice('tmtx_m_appeal_no_'.length)}`)
      .setTitle('Ban Affını Reddet')
      .addComponents(new ActionRowBuilder().addComponents(
        new TextInputBuilder().setCustomId('reason').setLabel('Red sebebi (kullanıcıya iletilir)').setStyle(TextInputStyle.Paragraph).setRequired(true).setMaxLength(800)
      )));
    return true;
  }

  if (id.startsWith('tmtx_s_appeal_no_')) {
    await interaction.deferReply({ flags: 64 });
    if (!(await isAppealStaff(interaction))) { await interaction.editReply('Bu talebi sonuçlandırma yetkin yok.'); return true; }
    await decide(interaction, id.slice('tmtx_s_appeal_no_'.length), { approve: false, rejectReason: interaction.fields.getTextInputValue('reason') });
    return true;
  }

  return false;
}

module.exports = {
  ensureAppealPanel,
  handleAppealComponent,
  onBanAppealMemberJoin,
  buildPanelPayload,
  buildTicketPayload,
};
