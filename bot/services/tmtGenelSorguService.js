'use strict';

/**
 * TMT Hiyerarşi & Aktiflik Analiz Sistemi (/genelsorgu)
 *
 * Kanallara göre otomatik kapsam:
 *  - #subay-takip        → Subaylar (OF-1/A – OF-5)                    [Genelkurmay+]
 *  - #general-takip      → Generaller (OF-6 – OF-9)                    [Genelkurmay+]
 *  - #yönetim-takip      → Yönetim & Üst Generaller (Genelkurmay–YK)   [Genelkurmay+]
 *  - #üst-yönetim-takip  → Üst Yönetim (YKB-Y, YKB, Holder, Mareşal)   [YKB+]
 *  - #mareşal-takip      → TÜM 4 KADEME TEK MESAJDA SIRA SIRA          [Yalnızca Eko & The Altay]
 */

const { SlashCommandBuilder, PermissionFlagsBits } = require('discord.js');
const C = require('../utils/componentsV2Factory');

const TMT_MAIN_GUILD_ID = '1546319697526390806';
const EKO_ID = '1031620522406072350';
const ALTAY_ID = '1488566917387129045';
const SYNX_ID = '1240705453584023753';

const CHANNEL_SCOPE = {
  '1588584302503919747': 'subay',       // #subay-takip
  '1588584305700110356': 'general',     // #general-takip
  '1588584308891717813': 'yonetim',     // #yönetim-takip
  '1588584312461070567': 'ust_yonetim', // #üst-yönetim-takip
  '1588584319646048256': 'tumu',        // #mareşal-takip
};

const CHANNEL_NAME_SCOPE = {
  'subay-takip': 'subay',
  'general-takip': 'general',
  'yönetim-takip': 'yonetim',
  'üst-yönetim-takip': 'ust_yonetim',
  'mareşal-takip': 'tumu',
};

const TIERS = {
  subay: {
    key: 'subay',
    title: '🎖️ Subay Kadrosu (OF-1/A – OF-5)',
    short: 'Subaylar',
    roleIds: [
      '1579262362312122430', // OF-5 Albay
      '1579262361301426266', // OF-4 Yarbay
      '1579262361091579925', // OF-3 Binbaşı
      '1579262360038670457', // OF-2 Yüzbaşı
      '1579262359556329492', // OF-1/C Üsteğmen
      '1579262359149609091', // OF-1/B Teğmen
      '1579262359208460391', // OF-1/A Asteğmen
    ],
  },
  general: {
    key: 'general',
    title: '⭐ General Kadrosu (OF-6 – OF-9)',
    short: 'Generaller',
    roleIds: [
      '1579262363842912419', // OF-9 Orgeneral
      '1579262363863875624', // OF-8 Korgeneral
      '1579262363725594735', // OF-7 Tümgeneral
      '1579262363268284570', // OF-6 Tuğgeneral
    ],
  },
  yonetim: {
    key: 'yonetim',
    title: '🏛️ Yönetim & Üst General Kadrosu (Genelkurmay – YK)',
    short: 'Yönetim',
    roleIds: [
      '1579262454704246806', // Yönetim Kurulu
      '1579262455060889640', // Stajyer Yönetim Kurulu
      '1579262432663179286', // Kıdemli Ordu Generali
      '1579262365969424484', // Yüksek Askerî Şûra
      '1579262365931675678', // Genelkurmay Başkanı
      '1579262365495591002', // Genelkurmay Başkan Yardımcısı
      '1579262364908396584', // Genelkurmay
    ],
  },
  ust_yonetim: {
    key: 'ust_yonetim',
    title: '👑 Üst Yönetim Kadrosu (YKB-Y – Mareşal)',
    short: 'Üst Yönetim',
    roleIds: [
      '1579262463537447112', // Mareşal
      '1579262462551920691', // Holder
      '1579262457040605205', // Ordu Yönetimi Başkanlığı
      '1579262456134500412', // Yönetim Kurulu Başkanı
      '1579262456285634660', // Ordu Yönetimi
      '1579262455853482096', // Yönetim Kurulu Başkan Y.
    ],
  },
};

const GENELKURMAY_PLUS_SET = new Set([
  ...TIERS.yonetim.roleIds,
  ...TIERS.ust_yonetim.roleIds,
]);

const YKB_PLUS_SET = new Set([
  '1579262456134500412', // Yönetim Kurulu Başkanı
  '1579262457040605205', // Ordu Yönetimi Başkanlığı
  '1579262462551920691', // Holder
  '1579262463537447112', // Mareşal
]);

function buildSlashCommand() {
  return new SlashCommandBuilder()
    .setName('genelsorgu')
    .setDescription('TMT Subay, General, Yönetim ve Üst Yönetim aktiflik/performans sıralaması')
    .addStringOption((o) => o
      .setName('kademe')
      .setDescription('Boş bırakılırsa bulunduğun takip kanalına göre otomatik seçilir')
      .setRequired(false)
      .addChoices(
        { name: 'Subaylar (OF-1/A – OF-5)', value: 'subay' },
        { name: 'Generaller (OF-6 – OF-9)', value: 'general' },
        { name: 'Yönetim / Üst Generaller (Genelkurmay – YK)', value: 'yonetim' },
        { name: 'Üst Yönetim (YKB-Y – Mareşal)', value: 'ust_yonetim' },
        { name: 'Tümü — Mareşal Toplu Analiz (Eko & The Altay)', value: 'tumu' },
      ));
}

function hasAccess(member, userId, scope) {
  if (userId === EKO_ID || userId === ALTAY_ID) return true;
  if (scope === 'tumu') return false; // Mareşal toplu analizi yalnızca Eko & The Altay
  const roles = member?.roles?.cache;
  if (!roles) return false;
  if (scope === 'ust_yonetim') {
    if (userId === SYNX_ID) return true;
    return roles.some((r) => YKB_PLUS_SET.has(r.id));
  }
  if (member.permissions?.has(PermissionFlagsBits.Administrator)) return true;
  return roles.some((r) => GENELKURMAY_PLUS_SET.has(r.id));
}

function getDiscordActivityMap() {
  const out = new Map();
  try {
    const col = require('../../models/Store').collections.tmtDiscordActivity;
    const all = col && typeof col.find === 'function' ? col.find({}) : [];
    const nowDay = Math.floor(Date.now() / 86400000);
    const minDay = nowDay - 7;
    for (const r of (Array.isArray(all) ? all : [])) {
      let msg7g = 0;
      for (const [k, v] of Object.entries(r.days || {})) {
        if (Number(k) >= minDay) msg7g += Number(v) || 0;
      }
      out.set(String(r.discordId), { msg7g, lastDc: Number(r.last) || 0 });
    }
  } catch (_) {}
  return out;
}

function getKariyerMaps() {
  const byDiscord = new Map();
  const byRoblox = new Map();
  try {
    const col = require('../../models/Store').collections.tmtKariyer;
    const all = col && typeof col.find === 'function' ? col.find({}) : [];
    for (const r of (Array.isArray(all) ? all : [])) {
      const entry = {
        xp: Math.max(0, Math.floor(Number(r.xp) || 0)),
        kariyer: Math.max(0, Math.floor(Number(r.kariyerPuani) || 0)),
        denetim: Number(r.toplamDenetim) || 0,
        egitim: Number(r.toplamEgitim) || 0,
        patrol: Number(r.toplamPatrol) || 0,
        etkinlik: Number(r.toplamEtkinlik) || 0,
        lastGame: Number(r.sonGuncelleme) || 0,
      };
      if (r.discordId) byDiscord.set(String(r.discordId), entry);
      if (r.robloxId) byRoblox.set(String(r.robloxId), entry);
    }
  } catch (_) {}
  return { byDiscord, byRoblox };
}

async function getDiscordToRobloxMap(discordIds) {
  const map = new Map();
  if (!discordIds.length) return map;
  try {
    const User = require('../../models/User');
    const docs = await User.find({ discordId: { $in: discordIds } }).catch(() => []);
    for (const d of (Array.isArray(docs) ? docs : [])) {
      if (d?.discordId && d?.robloxId) map.set(String(d.discordId), String(d.robloxId));
    }
  } catch (_) {}
  return map;
}

function calcLevel(xp) {
  const s = Math.max(0, Number(xp) || 0);
  let lvl = 1;
  while (((lvl) * 100 + (lvl) * (lvl - 1) * 25) <= s && lvl < 200) lvl++;
  return lvl;
}

function statusBadge(score, msg7g, lastDc, lastGame) {
  const now = Date.now();
  const recentDc = lastDc && (now - lastDc) < 3 * 86400000;
  const recentGame = lastGame && (now - lastGame) < 4 * 86400000;
  if (score >= 90 || (msg7g >= 35 && recentGame)) return '🟢 Çok Aktif';
  if (score >= 40 || (msg7g >= 12) || (recentDc && recentGame)) return '🟡 Aktif';
  if (score >= 12 || recentDc || recentGame) return '🟠 Düşük';
  return '🔴 İnaktif';
}

function formatAgo(ms) {
  if (!ms) return 'yok';
  const diffH = Math.floor((Date.now() - ms) / 3600000);
  if (diffH < 1) return '<1s';
  if (diffH < 24) return `${diffH}s`;
  const days = Math.floor(diffH / 24);
  return `${days}g`;
}

function rankTierMembers(tierKey, members, excludeHigherSet, dcMap, kariyerMaps, d2r) {
  const tier = TIERS[tierKey];
  const roleOrder = new Map(tier.roleIds.map((id, idx) => [id, idx]));
  const rows = [];
  const now = Date.now();

  for (const m of members.values()) {
    if (m.user?.bot) continue;
    // Daha üst kademede olan kişiyi alt kademede tekrar sayma (Mareşal toplu listesinde temiz ayrım)
    if (excludeHigherSet && m.roles.cache.some((r) => excludeHigherSet.has(r.id))) continue;

    let bestRankName = null;
    let bestIdx = 999;
    for (const r of m.roles.cache.values()) {
      const idx = roleOrder.get(r.id);
      if (idx !== undefined && idx < bestIdx) {
        bestIdx = idx;
        bestRankName = r.name.replace(/^OF-\d+(?:\/[A-C])?\s+/, '').trim();
      }
    }
    if (bestRankName === null) continue;

    const uid = String(m.user.id);
    const dc = dcMap.get(uid) || { msg7g: 0, lastDc: 0 };
    const rbId = d2r.get(uid) || null;
    const kar = kariyerMaps.byDiscord.get(uid) || (rbId ? kariyerMaps.byRoblox.get(rbId) : null) || {
      xp: 0, kariyer: 0, denetim: 0, egitim: 0, patrol: 0, etkinlik: 0, lastGame: 0,
    };

    const recentDcBonus = dc.lastDc && (now - dc.lastDc) < 3 * 86400000 ? 15 : 0;
    const recentGameBonus = kar.lastGame && (now - kar.lastGame) < 4 * 86400000 ? 25 : 0;
    const activityOps = kar.denetim + kar.egitim + kar.patrol + kar.etkinlik;
    const score = (dc.msg7g * 2) + Math.floor(kar.kariyer / 12) + Math.floor(kar.xp / 80) + (activityOps * 6) + recentDcBonus + recentGameBonus;

    rows.push({
      id: uid,
      name: (m.displayName || m.user.username).slice(0, 22),
      rank: bestRankName,
      msg7g: dc.msg7g,
      lastDc: dc.lastDc,
      xp: kar.xp,
      lvl: calcLevel(kar.xp),
      kariyer: kar.kariyer,
      ops: activityOps,
      lastGame: kar.lastGame,
      score,
      badge: statusBadge(score, dc.msg7g, dc.lastDc, kar.lastGame),
    });
  }

  rows.sort((a, b) => b.score - a.score || b.msg7g - a.msg7g || b.xp - a.xp);
  return rows;
}

function renderSection(tierKey, rows, compact = false) {
  const tier = TIERS[tierKey];
  if (!rows.length) {
    return `### ${tier.title} (0)\n-# Bu kademede kayıtlı personel bulunamadı.`;
  }
  const activeCount = rows.filter((r) => r.badge.startsWith('🟢') || r.badge.startsWith('🟡')).length;
  const maxShow = compact ? 10 : 25;
  const shown = rows.slice(0, maxShow);
  const lines = shown.map((r, i) => {
    const medal = i === 0 ? '🥇' : i === 1 ? '🥈' : i === 2 ? '🥉' : `**#${i + 1}**`;
    if (compact) {
      return `${medal} <@${r.id}> (${r.rank}) · **${r.score}p** · DC: **${r.msg7g}** msj · Oyun: Sv.${r.lvl} (${formatAgo(r.lastGame)}) · ${r.badge.split(' ')[0]}`;
    }
    return `${medal} <@${r.id}> — **${r.rank}** · ${r.badge}\n-# Skor: **${r.score}** · DC (7g): **${r.msg7g} msj** (son: ${formatAgo(r.lastDc)}) · Oyun: **Sv.${r.lvl}** / ${r.xp} XP · Görev: ${r.ops} (son: ${formatAgo(r.lastGame)})`;
  });
  if (rows.length > maxShow) lines.push(`-# … ve ${rows.length - maxShow} personel daha (en düşük skorlular).`);
  return `### ${tier.title} (${rows.length} kişi · ${activeCount} aktif)\n${lines.join('\n')}`;
}

async function handleSlash(interaction) {
  if (!interaction.guild || interaction.guild.id !== TMT_MAIN_GUILD_ID) {
    return interaction.reply({ content: '❌ `/genelsorgu` yalnızca **Ana TMT Sunucusu**nda kullanılabilir.', flags: 64 });
  }

  const chScope = CHANNEL_SCOPE[interaction.channelId] || CHANNEL_NAME_SCOPE[String(interaction.channel?.name || '').toLowerCase()] || null;
  const optScope = interaction.options.getString('kademe') || null;
  const scope = optScope || chScope;

  if (!scope) {
    return interaction.reply({
      content: '❌ Bu komutu takip kanallarından birinde (`#subay-takip`, `#general-takip`, `#yönetim-takip`, `#üst-yönetim-takip`, `#mareşal-takip`) kullan veya `kademe` seçeneğini seç.',
      flags: 64,
    });
  }

  if (!hasAccess(interaction.member, interaction.user.id, scope)) {
    const reqText = scope === 'tumu'
      ? '**Yalnızca Eko ve The Altay**'
      : scope === 'ust_yonetim'
        ? '**YKB+**'
        : '**Genelkurmay+**';
    return interaction.reply({ content: `❌ Bu kademeyi sorgulamak için ${reqText} yetkisi gerekir.`, flags: 64 });
  }

  await interaction.deferReply();

  try {
    const members = await interaction.guild.members.fetch();
    const dcMap = getDiscordActivityMap();
    const kariyerMaps = getKariyerMaps();

    const allTierRoleIds = new Set([
      ...TIERS.subay.roleIds,
      ...TIERS.general.roleIds,
      ...TIERS.yonetim.roleIds,
      ...TIERS.ust_yonetim.roleIds,
    ]);
    const relevantIds = [];
    for (const m of members.values()) {
      if (!m.user?.bot && m.roles.cache.some((r) => allTierRoleIds.has(r.id))) {
        relevantIds.push(String(m.user.id));
      }
    }
    const d2r = await getDiscordToRobloxMap(relevantIds);

    const higherForGeneral = new Set([...TIERS.yonetim.roleIds, ...TIERS.ust_yonetim.roleIds]);
    const higherForSubay = new Set([...TIERS.general.roleIds, ...higherForGeneral]);
    const higherForYonetim = new Set(TIERS.ust_yonetim.roleIds);

    const nowUnix = Math.floor(Date.now() / 1000);
    const blocks = [];

    if (scope === 'tumu') {
      const sRows = rankTierMembers('subay', members, higherForSubay, dcMap, kariyerMaps, d2r);
      const gRows = rankTierMembers('general', members, higherForGeneral, dcMap, kariyerMaps, d2r);
      const yRows = rankTierMembers('yonetim', members, higherForYonetim, dcMap, kariyerMaps, d2r);
      const uRows = rankTierMembers('ust_yonetim', members, null, dcMap, kariyerMaps, d2r);

      const totalCount = sRows.length + gRows.length + yRows.length + uRows.length;
      const totalActive = [...sRows, ...gRows, ...yRows, ...uRows].filter((r) => r.badge.startsWith('🟢') || r.badge.startsWith('🟡')).length;

      blocks.push(C.text(
        `## 📊 TMT Mareşal — Toplu Hiyerarşi & Aktiflik Analizi\n` +
        `-# Analiz Zamanı: <t:${nowUnix}:f> · Toplam **${totalCount}** kadro (**${totalActive}** aktif) · 🟢 Çok Aktif · 🟡 Aktif · 🟠 Düşük · 🔴 İnaktif`,
      ));
      blocks.push(C.separator(true));
      blocks.push(C.text(renderSection('subay', sRows, true).slice(0, 920)));
      blocks.push(C.separator(true));
      blocks.push(C.text(renderSection('general', gRows, true).slice(0, 920)));
      blocks.push(C.separator(true));
      blocks.push(C.text(renderSection('yonetim', yRows, true).slice(0, 920)));
      blocks.push(C.separator(true));
      blocks.push(C.text(renderSection('ust_yonetim', uRows, true).slice(0, 920)));
    } else {
      const excl = scope === 'subay' ? higherForSubay
        : scope === 'general' ? higherForGeneral
          : scope === 'yonetim' ? higherForYonetim
            : null;
      const rows = rankTierMembers(scope, members, excl, dcMap, kariyerMaps, d2r);
      blocks.push(C.text(
        `## 📊 TMT Genel Sorgu — ${TIERS[scope].short}\n` +
        `-# Analiz Zamanı: <t:${nowUnix}:f> · Sıralama: Oyun Kariyeri + 7 Günlük Discord Aktifliği`,
      ));
      blocks.push(C.separator(true));
      blocks.push(C.text(renderSection(scope, rows, false).slice(0, 3500)));
    }

    return interaction.editReply({
      flags: C.FLAGS,
      components: [C.container(blocks)],
      allowedMentions: { parse: [] },
    });
  } catch (err) {
    console.error('[GenelSorgu] hata:', err);
    return interaction.editReply({ content: `❌ Analiz oluşturulurken hata oluştu: \`${err?.message || err}\`` }).catch(() => {});
  }
}

module.exports = {
  buildSlashCommand,
  handleSlash,
  CHANNEL_SCOPE,
};
