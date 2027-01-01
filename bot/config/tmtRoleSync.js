/**
 * TMT Server Role Sync Configuration
 * Syncs Discord roles with Roblox group 11517908 military ranks
 * 
 * STRUCTURE: Separator → Category → Specific Rank → Status → Branch Roles
 * TODO: Replace placeholder role IDs with actual Discord role IDs from your server
 */

const { TMT_TARGET_GUILD_ID, mapRoleId, onUpdate } = require("./tmtIdMap");

const TMT_GUILD_ID = TMT_TARGET_GUILD_ID;

// ========== SEPARATOR ROLES (Visual dividers for each tier) ==========
const SEPARATOR_ROLES = {
  enlisted: "1579262445682171914",        // ▬▬▬▬▬▬▬▬▬ OR-1 to OR-9
  officers: "1579262443551457281",        // ▬▬▬▬▬▬▬▬▬ OF-1/A to OF-1/C
  seniorOfficers: "1579262364820316340",  // ▬▬▬▬▬▬▬▬▬ OF-2 to OF-5
  generals: "1579262361980637185",        // ▬▬▬▬▬▬▬▬▬ OF-6 to OF-9 & Paşa
  management: "1579262450942087238",      // ▬▬▬▬▬▬▬▬▬ Management ranks
};

// ========== CATEGORY/TIER ROLES ==========
const CATEGORY_ROLES = {
  orduPersoneli: "1579262356972642475",           // Ordu Personeli
  orduSubayi: "1579262360697307330",             // Ordu Subayı
  kidemliorduSubayi: "1579262362039623732",      // Kıdemli Ordu Subayı
  orduGenerali: "1579262363951956019",           // Ordu Generali
  kidemliorduGenerali: "1579262432663179286",    // Kıdemli Ordu Generali
  orduYonetimi: "1579262456285634660",           // Ordu Yönetimi
  orduYönetimBaskanligi: "1579262457040605205",  // Ordu Yönetim Başkanlığı
  maresal: "1579262462551920691",                // OF-10 Mareşal
};

// ========== STATUS ROLES (Branch membership level) ==========
const STATUS_ROLES = {
  bransszPersonel: "1579262351276904528",        // Branşsız Personel
  bransliPersonel: "1579262350505017415",        // Branşlı Personel
  yetkliBransPersoneli: "1579262278593945762",   // Yetkili Branş Personeli
};

// ========== SPECIFIC RANK ROLES ==========
const RANK_ROLES = {
  "OR-1/A": "1579262352459702433",
  "OR-1/B": "1579262352644243466",
  "OR-1/C": "1579262352875061258",
  "OR-2": "1579262353751679047",
  "OR-3": "1579262353885630554",
  "OR-4": "1579262354137419837",
  "OR-5": "1579262354703646760",
  "OR-6": "1579262355261493379",
  "OR-7": "1579262355890638950",
  "OR-8": "1579262356091965561",
  "OR-9": "1579262355873726614",
  "OF-1/A": "1579262359208460391",
  "OF-1/B": "1579262359149609091",
  "OF-1/C": "1579262359556329492",
  "OF-2": "1579262360038670457",
  "OF-3": "1579262361091579925",
  "OF-4": "1579262361301426266",
  "OF-5": "1579262362312122430",
  "OF-6": "1579262363268284570",
  "OF-7": "1579262363725594735",
  "OF-8": "1579262363863875624",
  "OF-9": "1579262363842912419",
  "Paşa": "1579262362626691202",
  "Askeri İnzibat Lideri": "1579262438698917918",
  "Jandarma Lideri": "1579262438459572295",
  "Sınır Müfettişleri Lideri": "1579262438992388127",
  "Hava Kuvvetleri Lideri": "1579262439466209400",
  "Özel Kuvvetler Lideri": "1579262439831113749",
  "Kara Kuvvetleri Lideri": "1579262439911067750",
  "Genelkurmay": "1579262364908396584",
  "Genelkurmay Başkanı": "1579262365931675678",
  "Yüksek Askerî Şûra": "1579262365969424484",
  "Stajyer Yönetim Kurulu": "1579262455060889640",
  "Yönetim Kurulu": "1579262454704246806",
  "Yönetim Kurulu Başkan Y.": "1579262455853482096",
  "Yönetim Kurulu Başkanı": "1579262456134500412",
  "Geliştirme Ofisi": "1579262366208622713",
  "OF-10 Mareşal": "1579262462551920691",
  "Emekli Personel": "1579262358289784892",
};

// ========== ROLE MAPPINGS (Rank → Discord Roles) ==========
// Structure: [Separator, Category, Specific Rank, Status, Branch Roles will be added]
const TMT_ROLE_MAPPINGS = {
  // Enlisted (OR ranks) - Ordu Personeli
  5: {  // OR-1/A Acemi Er (rank 5)
    discordRoleIds: [
      SEPARATOR_ROLES.enlisted,
      CATEGORY_ROLES.orduPersoneli,
      RANK_ROLES["OR-1/A"],
      STATUS_ROLES.bransszPersonel,
    ],
    name: "OR-1/A Acemi Er"
  },
  6: {  // OR-1/B Er (rank 6)
    discordRoleIds: [
      SEPARATOR_ROLES.enlisted,
      CATEGORY_ROLES.orduPersoneli,
      RANK_ROLES["OR-1/B"],
      STATUS_ROLES.bransszPersonel,
    ],
    name: "OR-1/B Er"
  },
  10: {  // OR-1/C Sözleşmeli Er (rank 10)
    discordRoleIds: [
      SEPARATOR_ROLES.enlisted,
      CATEGORY_ROLES.orduPersoneli,
      RANK_ROLES["OR-1/C"],
      STATUS_ROLES.bransszPersonel,
    ],
    name: "OR-1/C Er"
  },
  20: {  // OR-2 Onbaşı (rank 20)
    discordRoleIds: [
      SEPARATOR_ROLES.enlisted,
      CATEGORY_ROLES.orduPersoneli,
      RANK_ROLES["OR-2"],
      STATUS_ROLES.bransszPersonel,
    ],
    name: "OR-2 Onbaşı"
  },
  25: {  // OR-3 Çavuş (rank 25)
    discordRoleIds: [
      SEPARATOR_ROLES.enlisted,
      CATEGORY_ROLES.orduPersoneli,
      RANK_ROLES["OR-3"],
      STATUS_ROLES.bransszPersonel,
    ],
    name: "OR-3 Çavuş"
  },
  30: {  // OR-4 Uzman Onbaşı (rank 30)
    discordRoleIds: [
      SEPARATOR_ROLES.enlisted,
      CATEGORY_ROLES.orduPersoneli,
      RANK_ROLES["OR-4"],
      STATUS_ROLES.bransszPersonel,
    ],
    name: "OR-4 Uzman Onbaşı"
  },
  35: {  // OR-5 Uzman Çavuş (rank 35)
    discordRoleIds: [
      SEPARATOR_ROLES.enlisted,
      CATEGORY_ROLES.orduPersoneli,
      RANK_ROLES["OR-5"],
      STATUS_ROLES.bransszPersonel,
    ],
    name: "OR-5 Uzman Çavuş"
  },
  40: {  // OR-6 Astsubay Çavuş (rank 40)
    discordRoleIds: [
      SEPARATOR_ROLES.enlisted,
      CATEGORY_ROLES.orduPersoneli,
      RANK_ROLES["OR-6"],
      STATUS_ROLES.bransszPersonel,
    ],
    name: "OR-6 Astsubay"
  },
  50: {  // OR-7 Astsubay Üstçavuş (rank 50)
    discordRoleIds: [
      SEPARATOR_ROLES.enlisted,
      CATEGORY_ROLES.orduPersoneli,
      RANK_ROLES["OR-7"],
      STATUS_ROLES.bransszPersonel,
    ],
    name: "OR-7 Astsubay"
  },
  60: {  // OR-8 Astsubay Başçavuş (rank 60)
    discordRoleIds: [
      SEPARATOR_ROLES.enlisted,
      CATEGORY_ROLES.orduPersoneli,
      RANK_ROLES["OR-8"],
      STATUS_ROLES.bransszPersonel,
    ],
    name: "OR-8 Astsubay"
  },
  65: {  // OR-9/A Astsubay Kıdemli Başçavuş (rank 65)
    discordRoleIds: [
      SEPARATOR_ROLES.enlisted,
      CATEGORY_ROLES.orduPersoneli,
      RANK_ROLES["OR-9"],
      STATUS_ROLES.bransszPersonel,
    ],
    name: "OR-9 Astsubay"
  },

  // Emekli Personel
  75: {  // Emekli Personel (rank 75)
    discordRoleIds: [
      SEPARATOR_ROLES.enlisted,
      CATEGORY_ROLES.orduPersoneli,
      RANK_ROLES["Emekli Personel"],
      STATUS_ROLES.bransszPersonel,
    ],
    name: "Emekli Personel"
  },

  // Officers (OF-1/A to OF-1/C) - Ordu Subayı
  80: {  // OF-1/A Asteğmen (rank 80)
    discordRoleIds: [
      SEPARATOR_ROLES.officers,
      CATEGORY_ROLES.orduSubayi,
      RANK_ROLES["OF-1/A"],
      STATUS_ROLES.bransszPersonel,
    ],
    name: "OF-1/A Asteğmen"
  },
  85: {  // OF-1/B Teğmen (rank 85)
    discordRoleIds: [
      SEPARATOR_ROLES.officers,
      CATEGORY_ROLES.orduSubayi,
      RANK_ROLES["OF-1/B"],
      STATUS_ROLES.bransszPersonel,
    ],
    name: "OF-1/B Teğmen"
  },
  90: {  // OF-1/C Üsteğmen (rank 90)
    discordRoleIds: [
      SEPARATOR_ROLES.officers,
      CATEGORY_ROLES.orduSubayi,
      RANK_ROLES["OF-1/C"],
      STATUS_ROLES.bransszPersonel,
    ],
    name: "OF-1/C Üsteğmen"
  },

  // Senior Officers (OF-2 to OF-5) - Kıdemli Ordu Subayı
  95: {  // OF-2 Yüzbaşı (rank 95)
    discordRoleIds: [
      SEPARATOR_ROLES.seniorOfficers,
      CATEGORY_ROLES.kidemliorduSubayi,
      RANK_ROLES["OF-2"],
      STATUS_ROLES.bransszPersonel,
    ],
    name: "OF-2 Yüzbaşı"
  },
  100: {  // OF-3 Binbaşı (rank 100)
    discordRoleIds: [
      SEPARATOR_ROLES.seniorOfficers,
      CATEGORY_ROLES.kidemliorduSubayi,
      RANK_ROLES["OF-3"],
      STATUS_ROLES.bransszPersonel,
    ],
    name: "OF-3 Binbaşı"
  },
  105: {  // OF-4 Yarbay (rank 105)
    discordRoleIds: [
      SEPARATOR_ROLES.seniorOfficers,
      CATEGORY_ROLES.kidemliorduSubayi,
      RANK_ROLES["OF-4"],
      STATUS_ROLES.bransszPersonel,
    ],
    name: "OF-4 Yarbay"
  },
  110: {  // OF-5 Albay (rank 110)
    discordRoleIds: [
      SEPARATOR_ROLES.generals,
      CATEGORY_ROLES.orduGenerali,
      RANK_ROLES["OF-5"],
      STATUS_ROLES.bransszPersonel,
    ],
    name: "OF-5 Albay"
  },

  // Generals (OF-6 to OF-9 & Paşa) - Ordu Generali / Kıdemli Ordu Generali
  115: {  // OF-6 Tuğgeneral (rank 115)
    discordRoleIds: [
      SEPARATOR_ROLES.generals,
      CATEGORY_ROLES.orduGenerali,
      RANK_ROLES["OF-6"],
      STATUS_ROLES.bransszPersonel,
    ],
    name: "OF-6 Tuğgeneral"
  },
  120: {  // OF-7 Tümgeneral (rank 120)
    discordRoleIds: [
      SEPARATOR_ROLES.generals,
      CATEGORY_ROLES.orduGenerali,
      RANK_ROLES["OF-7"],
      STATUS_ROLES.bransszPersonel,
    ],
    name: "OF-7 Tümgeneral"
  },
  125: {  // OF-8 Korgeneral (rank 125)
    discordRoleIds: [
      SEPARATOR_ROLES.generals,
      CATEGORY_ROLES.orduGenerali,
      RANK_ROLES["OF-8"],
      STATUS_ROLES.bransszPersonel,
    ],
    name: "OF-8 Korgeneral"
  },
  135: {  // OF-9 Orgeneral (rank 135)
    discordRoleIds: [
      SEPARATOR_ROLES.generals,
      CATEGORY_ROLES.orduGenerali,
      RANK_ROLES["OF-9"],
      STATUS_ROLES.bransszPersonel,
    ],
    name: "OF-9 Orgeneral"
  },
  150: {  // Paşa (rank 150)
    discordRoleIds: [
      SEPARATOR_ROLES.generals,
      CATEGORY_ROLES.kidemliorduGenerali,
      RANK_ROLES["Paşa"],
      STATUS_ROLES.bransszPersonel,
    ],
    name: "Paşa"
  },
  180: {  // Askeri İnzibat Lideri (rank 180)
    discordRoleIds: [
      SEPARATOR_ROLES.management,
      CATEGORY_ROLES.kidemliorduGenerali,
      RANK_ROLES["Askeri İnzibat Lideri"],
      STATUS_ROLES.bransszPersonel,
    ],
    name: "Askeri İnzibat Lideri"
  },
  185: {  // Jandarma Lideri (rank 185)
    discordRoleIds: [
      SEPARATOR_ROLES.management,
      CATEGORY_ROLES.kidemliorduGenerali,
      RANK_ROLES["Jandarma Lideri"],
      STATUS_ROLES.bransszPersonel,
    ],
    name: "Jandarma Lideri"
  },
  190: {  // Sınır Müfettişleri Lideri (rank 190)
    discordRoleIds: [
      SEPARATOR_ROLES.management,
      CATEGORY_ROLES.kidemliorduGenerali,
      RANK_ROLES["Sınır Müfettişleri Lideri"],
      STATUS_ROLES.bransszPersonel,
    ],
    name: "Sınır Müfettişleri Lideri"
  },
  195: {  // Hava Kuvvetleri Lideri (rank 195)
    discordRoleIds: [
      SEPARATOR_ROLES.management,
      CATEGORY_ROLES.kidemliorduGenerali,
      RANK_ROLES["Hava Kuvvetleri Lideri"],
      STATUS_ROLES.bransszPersonel,
    ],
    name: "Hava Kuvvetleri Lideri"
  },
  196: {  // Özel Kuvvetler Lideri (rank 196)
    discordRoleIds: [
      SEPARATOR_ROLES.management,
      CATEGORY_ROLES.kidemliorduGenerali,
      RANK_ROLES["Özel Kuvvetler Lideri"],
      STATUS_ROLES.bransszPersonel,
    ],
    name: "Özel Kuvvetler Lideri"
  },
  200: {  // Kara Kuvvetleri Lideri (rank 200)
    discordRoleIds: [
      SEPARATOR_ROLES.management,
      CATEGORY_ROLES.kidemliorduGenerali,
      RANK_ROLES["Kara Kuvvetleri Lideri"],
      STATUS_ROLES.bransszPersonel,
    ],
    name: "Kara Kuvvetleri Lideri"
  },
  201: {  // Sınav Sorumlusu (rank 201)
    discordRoleIds: [
      SEPARATOR_ROLES.management,
      CATEGORY_ROLES.kidemliorduGenerali,
      RANK_ROLES["Sınav Sorumlusu"],
      STATUS_ROLES.bransszPersonel,
    ],
    name: "Sınav Sorumlusu"
  },
  230: {  // Genelkurmay (rank 230)
    discordRoleIds: [
      SEPARATOR_ROLES.management,
      CATEGORY_ROLES.kidemliorduGenerali,
      RANK_ROLES["Genelkurmay"],
      STATUS_ROLES.bransszPersonel,
    ],
    name: "Genelkurmay"
  },
  235: {  // Genelkurmay Başkanı (rank 235)
    discordRoleIds: [
      SEPARATOR_ROLES.management,
      CATEGORY_ROLES.kidemliorduGenerali,
      RANK_ROLES["Genelkurmay Başkanı"],
      STATUS_ROLES.bransszPersonel,
    ],
    name: "Genelkurmay Başkanı"
  },
  240: {  // Yüksek Askerî Şûra (rank 240)
    discordRoleIds: [
      SEPARATOR_ROLES.management,
      CATEGORY_ROLES.kidemliorduGenerali,
      RANK_ROLES["Yüksek Askerî Şûra"],
      STATUS_ROLES.bransszPersonel,
    ],
    name: "Yüksek Askerî Şûra"
  },
  245: {  // Stajyer Yönetim Kurulu
    discordRoleIds: [
      SEPARATOR_ROLES.management,
      CATEGORY_ROLES.kidemliorduGenerali,
      RANK_ROLES["Stajyer Yönetim Kurulu"],
      STATUS_ROLES.bransszPersonel,
    ],
    name: "Stajyer Yönetim Kurulu"
  },
  // Designer'ın sabit rol ID'si yok: sunucuda "Designer" adlı rol varsa o verilir
  246: {  // Designer
    discordRoleIds: [
      SEPARATOR_ROLES.management,
      RANK_ROLES["Designer"],
      STATUS_ROLES.bransszPersonel,
    ],
    name: "Designer"
  },
  250: {  // Yönetim Kurulu (rank 250)
    discordRoleIds: [
      SEPARATOR_ROLES.management,
      CATEGORY_ROLES.orduYonetimi,
      RANK_ROLES["Yönetim Kurulu"],
      STATUS_ROLES.bransszPersonel,
    ],
    name: "Yönetim Kurulu"
  },
  251: {  // Yönetim Kurulu Başkan Y. (rank 251)
    discordRoleIds: [
      SEPARATOR_ROLES.management,
      CATEGORY_ROLES.orduYönetimBaskanligi,
      RANK_ROLES["Yönetim Kurulu Başkan Y."],
      STATUS_ROLES.bransszPersonel,
    ],
    name: "Yönetim Kurulu Başkan Y."
  },
  252: {  // Yönetim Kurulu Başkanı (rank 252)
    discordRoleIds: [
      SEPARATOR_ROLES.management,
      CATEGORY_ROLES.orduYönetimBaskanligi,
      RANK_ROLES["Yönetim Kurulu Başkanı"],
      STATUS_ROLES.bransszPersonel,
    ],
    name: "Yönetim Kurulu Başkanı"
  },
  253: {  // Geliştirme Ofisi (rank 253)
    discordRoleIds: [
      SEPARATOR_ROLES.management,
      CATEGORY_ROLES.orduYönetimBaskanligi,
      RANK_ROLES["Geliştirme Ofisi"],
      STATUS_ROLES.bransszPersonel,
    ],
    name: "Geliştirme Ofisi"
  },
  255: {  // OF-10 Mareşal (rank 255)
    discordRoleIds: [
      SEPARATOR_ROLES.management,
      CATEGORY_ROLES.maresal,
      RANK_ROLES["OF-10 Mareşal"],
      STATUS_ROLES.bransszPersonel,
    ],
    name: "OF-10 Mareşal"
  },
};

// ========== ALL ROLE IDS FOR CLEANUP ==========
// Used to remove old roles when user rank changes
const ALL_TMT_ROLE_IDS = new Set([
  // Separator roles
  ...Object.values(SEPARATOR_ROLES),
  // Category roles
  ...Object.values(CATEGORY_ROLES),
  // Status roles
  ...Object.values(STATUS_ROLES),
  // Specific rank roles
  ...Object.values(RANK_ROLES),
  // Legacy roles (mapped to new TFD role IDs)
  "1579262351838937139", // Askeri Personel
  "1579262356972642475", // Ordu Personeli
  "1579262358453493975", // Emekli Ordu Personeli
  "1579262360697307330", // Ordu Subayı
  "1579262362039623732", // Kıdemli Ordu Subayı
  "1579262363951956019", // Ordu Generali
  "1579262363842912419", // OF-9 Orgeneral
  "1579262362626691202", // Paşa
  "1579262365931675678", // Genelkurmay Başkanı
  "1579262365969424484", // Yüksek Askerî Şûra
  "1579262364908396584", // Genelkurmay
  "1579262454704246806", // Yönetim Kurulu
  "1579262455853482096", // YK Başkan Yardımcısı
  "1579262456134500412", // YK Başkanı
  "1579262366208622713", // Geliştirme Ofisi
  "1579262462551920691", // OF-10 Mareşal
]);

const RAW_SEPARATOR_ROLES = { ...SEPARATOR_ROLES };
const RAW_CATEGORY_ROLES = { ...CATEGORY_ROLES };
const RAW_STATUS_ROLES = { ...STATUS_ROLES };
const RAW_RANK_ROLES = { ...RANK_ROLES };
const RAW_TMT_ROLE_MAPPINGS = Object.fromEntries(
  Object.entries(TMT_ROLE_MAPPINGS).map(([rank, entry]) => [
    rank,
    { ...entry, discordRoleIds: [...entry.discordRoleIds] },
  ])
);
const RAW_ALL_TMT_ROLE_IDS = [...ALL_TMT_ROLE_IDS];

function refreshMappedIds() {
  for (const [k, v] of Object.entries(RAW_SEPARATOR_ROLES)) SEPARATOR_ROLES[k] = mapRoleId(v);
  for (const [k, v] of Object.entries(RAW_CATEGORY_ROLES)) CATEGORY_ROLES[k] = mapRoleId(v);
  for (const [k, v] of Object.entries(RAW_STATUS_ROLES)) STATUS_ROLES[k] = mapRoleId(v);
  for (const [k, v] of Object.entries(RAW_RANK_ROLES)) RANK_ROLES[k] = mapRoleId(v);
  for (const [rank, entry] of Object.entries(RAW_TMT_ROLE_MAPPINGS)) {
    TMT_ROLE_MAPPINGS[rank].discordRoleIds = entry.discordRoleIds.map(mapRoleId);
  }
  ALL_TMT_ROLE_IDS.clear();
  for (const id of RAW_ALL_TMT_ROLE_IDS) ALL_TMT_ROLE_IDS.add(mapRoleId(id));
}

refreshMappedIds();
onUpdate(refreshMappedIds);

module.exports = {
  TMT_GUILD_ID,
  SEPARATOR_ROLES,
  CATEGORY_ROLES,
  STATUS_ROLES,
  RANK_ROLES,
  TMT_ROLE_MAPPINGS,
  ALL_TMT_ROLE_IDS,
  refreshMappedIds,
};
