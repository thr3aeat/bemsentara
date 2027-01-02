'use strict';

/**
 * TMT Branş, Birim, Akademi ve Departman Alt Sunucuları Kayıt Defteri.
 * Kendi Roblox grubu olan branşlar kendi grubuna, grubu olmayan birim/akademi/departmanlar
 * ana TMT Roblox grubuna (11517908) bağlıdır.
 */

const MAIN_TMT_ROBLOX_GROUP_ID = 11517908;
const TMT_SERVER_GUIDE_CHANNEL_ID = '1579259701181284383';

const TMT_SUB_SERVERS = [
  // ── 1) Ana Branş Komutanlıkları (Kendi Roblox Grupları) ──
  {
    guildId: '1582807316108021760',
    name: 'Kara Kuvvetleri',
    category: 'brans',
    robloxGroupId: 33714381,
    verifyChannelId: '1582807317022253190',
    inviteUrl: 'https://discord.gg/4WDh6kN3j',
    description: 'Kara harekatı ve piyade komutanlığı.',
  },
  {
    guildId: '1582807716181581836',
    name: 'Hava Kuvvetleri',
    category: 'brans',
    robloxGroupId: 33709391,
    verifyChannelId: '1582807716974563420',
    inviteUrl: 'https://discord.gg/BrysQSnKJ',
    description: 'Hava sahası savunması ve filo komutanlığı.',
  },
  {
    guildId: '1582808044956295170',
    name: 'Jandarma Genel Komutanlığı',
    category: 'brans',
    robloxGroupId: 12008462,
    verifyChannelId: '1582808046479085672',
    inviteUrl: 'https://discord.gg/rJ6FEfzfS',
    description: 'İç güvenlik, asayiş ve jandarma operasyonları.',
  },
  {
    guildId: '1582808402411651185',
    name: 'Hudut Müfettişleri',
    category: 'brans',
    robloxGroupId: 35432150,
    verifyChannelId: '1582808404035108907',
    inviteUrl: 'https://discord.gg/Em6KsAj7Q',
    description: 'Sınır güvenliği ve hudut geçiş denetimi.',
  },
  {
    guildId: '1577374495914598526',
    name: 'Askeri İnzibat',
    category: 'brans',
    robloxGroupId: 33709461,
    verifyChannelId: '1577374497789583382',
    inviteUrl: 'https://discord.gg/y8AHYkGEE',
    description: 'Ordu içi disiplin, düzen ve askeri kolluk.',
  },
  {
    guildId: '1517157678495830118',
    name: 'Özel Kuvvetler Komutanlığı',
    category: 'brans',
    robloxGroupId: 33708598,
    verifyChannelId: '1517157678940426452',
    inviteUrl: 'https://discord.gg/6VMPYSsNVZ',
    description: 'Özel harekat ve seçkin komando operasyonları.',
  },

  // ── 2) Özel Birimler, Timler & Filolar (Ana TMT Grubu: 11517908) ──
  {
    guildId: '1577371841209831632',
    name: 'Zırhlı Birlikler',
    category: 'birim',
    robloxGroupId: MAIN_TMT_ROBLOX_GROUP_ID,
    verifyChannelId: '1577371843457712131',
    inviteUrl: 'https://discord.gg/p3Ge77dTQ',
  },
  {
    guildId: '1577372619982766141',
    name: 'Zırhlı Harekat Taburu',
    category: 'birim',
    robloxGroupId: MAIN_TMT_ROBLOX_GROUP_ID,
    verifyChannelId: '1577372621551575163',
    inviteUrl: 'https://discord.gg/6WrqaUGCz',
  },
  {
    guildId: '1577372245930545152',
    name: 'Börü Timi',
    category: 'birim',
    robloxGroupId: MAIN_TMT_ROBLOX_GROUP_ID,
    verifyChannelId: '1577372247423848520',
    inviteUrl: 'https://discord.gg/VgvZjGyeE',
  },
  {
    guildId: '1577374133090648166',
    name: 'Kartal Timi',
    category: 'birim',
    robloxGroupId: MAIN_TMT_ROBLOX_GROUP_ID,
    verifyChannelId: '1577374135011770460',
    inviteUrl: 'https://discord.gg/rbt6SnMnC',
  },
  {
    guildId: '1577373718630371389',
    name: 'Özel Koruma Birliği',
    category: 'birim',
    robloxGroupId: MAIN_TMT_ROBLOX_GROUP_ID,
    verifyChannelId: '1577373720391983126',
    inviteUrl: 'https://discord.gg/sved9EJTp',
  },
  {
    guildId: '1577376684892618754',
    name: 'Yıldırım Orduları',
    category: 'birim',
    robloxGroupId: MAIN_TMT_ROBLOX_GROUP_ID,
    verifyChannelId: '1577376686578864211',
    inviteUrl: 'https://discord.gg/NrrB2A7rs',
  },
  {
    guildId: '1577377013377925261',
    name: 'Gardiyan & Muhafızlar',
    category: 'birim',
    robloxGroupId: MAIN_TMT_ROBLOX_GROUP_ID,
    verifyChannelId: '1577377015156179019',
    inviteUrl: 'https://discord.gg/bVPr3wwHc',
  },
  {
    guildId: '1577373372432777479',
    name: 'Sualtı Taarruz Komutanlığı (SAT)',
    category: 'birim',
    robloxGroupId: MAIN_TMT_ROBLOX_GROUP_ID,
    verifyChannelId: null,
    inviteUrl: 'https://discord.gg/cjDSdQZWV',
  },
  {
    guildId: '1577373012628344853',
    name: 'Sualtı Savunma Grup Komutanlığı (SAS)',
    category: 'birim',
    robloxGroupId: MAIN_TMT_ROBLOX_GROUP_ID,
    verifyChannelId: '1577373016969580679',
    inviteUrl: 'https://discord.gg/99M367CCz',
  },
  {
    guildId: '1577370746655875092',
    name: 'Hançerler Filosu',
    category: 'birim',
    robloxGroupId: MAIN_TMT_ROBLOX_GROUP_ID,
    verifyChannelId: '1577370748497043509',
    inviteUrl: 'https://discord.gg/QW4EGSrJq',
  },
  {
    guildId: '1577371122520035398',
    name: 'Türk Yıldızları',
    category: 'birim',
    robloxGroupId: MAIN_TMT_ROBLOX_GROUP_ID,
    verifyChannelId: '1577371126173007904',
    inviteUrl: 'https://discord.gg/Mv7NshxhA',
  },
  {
    guildId: '1577369093605040138',
    name: 'Muharebe Arama Kurtarma (MAK)',
    category: 'birim',
    robloxGroupId: MAIN_TMT_ROBLOX_GROUP_ID,
    verifyChannelId: null,
    inviteUrl: 'https://discord.gg/8EgEEK6xJ',
  },
  {
    guildId: '1577377683493486792',
    name: 'Jandarma Özel Harekat (JÖH)',
    category: 'birim',
    robloxGroupId: MAIN_TMT_ROBLOX_GROUP_ID,
    verifyChannelId: '1577377685435584635',
    inviteUrl: 'https://discord.gg/Ww2NPVJJh',
  },
  {
    guildId: '1577367485676650497',
    name: 'Jandarma Özel Asayiş Komutanlığı (JÖAK)',
    category: 'birim',
    robloxGroupId: MAIN_TMT_ROBLOX_GROUP_ID,
    verifyChannelId: null,
    inviteUrl: 'https://discord.gg/ws4NsYSMD',
  },

  // ── 3) Akademiler & Eğitim Okulları (Ana TMT Grubu: 11517908) ──
  {
    guildId: '1586392436115111968',
    name: 'TMT Akademi',
    category: 'akademi',
    robloxGroupId: MAIN_TMT_ROBLOX_GROUP_ID,
    verifyChannelId: '1586392438145286287',
    inviteUrl: null,
    description: 'TMT genel akademi, eğitim ve değerlendirme sunucusu.',
  },
  {
    guildId: '1577377323961811056',
    name: 'Komando Harp Okulu',
    category: 'akademi',
    robloxGroupId: MAIN_TMT_ROBLOX_GROUP_ID,
    verifyChannelId: '1577377325849382924',
    inviteUrl: 'https://discord.gg/CWvnY86cn',
  },
  {
    guildId: '1577369464368799836',
    name: 'Hava Kuvvetleri Subay Akademisi',
    category: 'akademi',
    robloxGroupId: MAIN_TMT_ROBLOX_GROUP_ID,
    verifyChannelId: '1577369465983737946',
    inviteUrl: 'https://discord.gg/hN9PWhpGQ',
  },
  {
    guildId: '1577371496479854613',
    name: 'Jandarma Subay Akademisi',
    category: 'akademi',
    robloxGroupId: MAIN_TMT_ROBLOX_GROUP_ID,
    verifyChannelId: null,
    inviteUrl: 'https://discord.gg/aWWF8kSmm',
  },
  {
    guildId: '1577374890145874110',
    name: 'Askeri İnzibat Akademisi',
    category: 'akademi',
    robloxGroupId: MAIN_TMT_ROBLOX_GROUP_ID,
    verifyChannelId: '1577374891391320190',
    inviteUrl: 'https://discord.gg/3Xud35BeH',
  },
  {
    guildId: '1577368224499241100',
    name: 'Baş Müfettiş Akademisi',
    category: 'akademi',
    robloxGroupId: MAIN_TMT_ROBLOX_GROUP_ID,
    verifyChannelId: '1577368227124875428',
    inviteUrl: 'https://discord.gg/HChGRpvPR',
  },
  {
    guildId: '1577368618625409154',
    name: 'Trafik Daire Başkanlığı Komiser Akademisi',
    category: 'akademi',
    robloxGroupId: MAIN_TMT_ROBLOX_GROUP_ID,
    verifyChannelId: '1577368621238194219',
    inviteUrl: 'https://discord.gg/BW5g6CTM2',
  },
  {
    guildId: '1566454679930675260',
    name: 'Moderatör Okulu',
    category: 'akademi',
    robloxGroupId: MAIN_TMT_ROBLOX_GROUP_ID,
    verifyChannelId: null,
    inviteUrl: 'https://discord.gg/E4TVncuCY',
  },

  // ── 4) Departmanlar, Disiplin & Yönetim Kurulları ──
  {
    guildId: '1585961402122768427',
    name: 'Foreign Affairs (Dışişleri Bakanlığı)',
    category: 'departman',
    robloxGroupId: 35528574,
    verifyChannelId: null,
    inviteUrl: 'https://discord.gg/GkhFgT27qW',
    description: 'Müttefiklik, diplomasi ve dış ilişkiler departmanı.',
  },
  {
    guildId: '1582818230295076946',
    name: 'Foreign Affairs (Eski)',
    category: 'departman',
    robloxGroupId: 35528574,
    verifyChannelId: '1582818232031641857',
    inviteUrl: 'https://discord.gg/4fccmnshE',
    hideFromGuide: true,
  },
  {
    guildId: '1566560183835173096',
    name: 'Güvenlik İstihbaratı Başkanlığı',
    category: 'departman',
    robloxGroupId: MAIN_TMT_ROBLOX_GROUP_ID,
    verifyChannelId: '1566560184526970932',
    inviteUrl: 'https://discord.gg/aP5CD7AZU',
    hideFromGuide: true, // GİB herkese açık rehberde listelenmez
  },
  {
    guildId: '1577366937724522698',
    name: 'Denetim Birimi',
    category: 'departman',
    robloxGroupId: MAIN_TMT_ROBLOX_GROUP_ID,
    verifyChannelId: '1577366957492015176',
    inviteUrl: 'https://discord.gg/3bexxaVJg',
  },
  {
    guildId: '1565439268208377966',
    name: 'İdari Kurul',
    category: 'departman',
    robloxGroupId: MAIN_TMT_ROBLOX_GROUP_ID,
    verifyChannelId: '1565439269168742583',
    inviteUrl: 'https://discord.gg/9gc2cdBEe',
  },
  {
    guildId: '1577370456795775076',
    name: 'Hava Kuvvetleri Disiplin Ofisi',
    category: 'departman',
    robloxGroupId: MAIN_TMT_ROBLOX_GROUP_ID,
    verifyChannelId: '1577370458968424584',
    inviteUrl: 'https://discord.gg/w5MpwG7wf',
  },
  {
    guildId: '1582818596411670590',
    name: 'Ban Affı Sunucusu',
    category: 'departman',
    robloxGroupId: MAIN_TMT_ROBLOX_GROUP_ID,
    verifyChannelId: null,
    inviteUrl: 'https://discord.gg/KpUKdnP7v',
  },
  {
    guildId: '1588606443190358159',
    name: 'Askeri Yargıtay',
    category: 'departman',
    robloxGroupId: MAIN_TMT_ROBLOX_GROUP_ID,
    verifyChannelId: '1588606444004053077',
    inviteUrl: 'https://discord.gg/FFNcnpbskv',
    description: 'Askerî yargı, topluluk içi arabuluculuk, yüksek disiplin ve temyiz kurulu.',
  },
  {
    guildId: '1588606871525130332',
    name: 'Genel Branş Komutanlığı',
    category: 'departman',
    robloxGroupId: MAIN_TMT_ROBLOX_GROUP_ID,
    verifyChannelId: null,
    inviteUrl: null,
    description: 'Tüm branşların üst koordinasyon ve denetim komutanlığı.',
  },
];

const TMT_SUB_SERVER_MAP = new Map(TMT_SUB_SERVERS.map((s) => [s.guildId, s]));

function getTmtSubServer(guildId) {
  return TMT_SUB_SERVER_MAP.get(String(guildId || '').trim()) || null;
}

/**
 * Çekirdek TMT sunucuları (Ana, Eski). ÖKK, branş olarak TMT_SUB_SERVERS içinde.
 * Alt sunucu doğrulama paneli / rol senkronu bunlarda ÇALIŞMAMALI; bu yüzden TMT_SUB_SERVERS'tan ayrı tutulur.
 * TMT moderasyonu (TMT ban, e! komutları, /tmt) ise TMT_ALL_SERVERS (35 sunucu) üzerinde çalışır.
 */
const TMT_CORE_SERVERS = [
  { guildId: '1546319697526390806', name: 'TMT Ana Sunucu', category: 'merkez', robloxGroupId: MAIN_TMT_ROBLOX_GROUP_ID },
  { guildId: '1514569307886063666', name: 'TMT Eski Sunucu', category: 'merkez', robloxGroupId: MAIN_TMT_ROBLOX_GROUP_ID },
];

const TMT_MAIN_GUILD_ID = TMT_CORE_SERVERS[0].guildId;
const TMT_BAN_APPEAL_GUILD_ID = '1582818596411670590';

const TMT_ALL_SERVERS = [...TMT_CORE_SERVERS, ...TMT_SUB_SERVERS.filter((s) => !TMT_CORE_SERVERS.some((c) => c.guildId === s.guildId))];
const TMT_ALL_GUILD_IDS = new Set(TMT_ALL_SERVERS.map((s) => s.guildId));
const TMT_ALL_SERVER_MAP = new Map(TMT_ALL_SERVERS.map((s) => [s.guildId, s]));

function isTmtGuild(guildId) {
  return TMT_ALL_GUILD_IDS.has(String(guildId || '').trim());
}

function getTmtServer(guildId) {
  return TMT_ALL_SERVER_MAP.get(String(guildId || '').trim()) || null;
}

module.exports = {
  MAIN_TMT_ROBLOX_GROUP_ID,
  TMT_SERVER_GUIDE_CHANNEL_ID,
  TMT_SUB_SERVERS,
  TMT_SUB_SERVER_MAP,
  getTmtSubServer,
  TMT_CORE_SERVERS,
  TMT_MAIN_GUILD_ID,
  TMT_BAN_APPEAL_GUILD_ID,
  TMT_ALL_SERVERS,
  TMT_ALL_GUILD_IDS,
  isTmtGuild,
  getTmtServer,
};
