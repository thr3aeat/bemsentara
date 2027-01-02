const { AutoModerationRuleEventType, AutoModerationRuleTriggerType, AutoModerationActionType, AutoModerationRuleKeywordPresetType, PermissionFlagsBits } = require('discord.js');
const { TMT_GUILD_ID } = require('../../config');
const { mapRoleId } = require('../config/tmtIdMap');
const { STATUS_ROLES } = require('../config/tmtRoleSync');
const { TMT_BRANCH_GROUPS } = require('../config/tmtBranchSync');
const { TMT_SUB_SERVERS } = require('../config/tmtSubServers');

const RULE_PREFIX = "[TMT] ";

// ─── 1.0 Kişisel Bilgiler Regex ─────────────────────────────────────────────
// YALNIZCA açıkça telefon numarası olan biçimler: 05xx xxx xx xx / +90 5xx ... / 90 5xx ...
// Önünde/arkasında rakam veya Discord etiket işaretleri (<@ <# <@& :) olamaz; böylece kanal/kişi/rol
// etiketlerindeki uzun ID'ler, mesaj linkleri, saatler ve skorlar ASLA yakalanmaz.
// (Eski kural her 10 haneli sayıyı yakalıyordu: #kanal etiketi = engel.)
// IP ve TC kimlik desenleri kaldırıldı: sürüm numaraları ve ID'lerle çok fazla yanlış pozitif veriyordu.
const PERSONAL_INFO_REGEX = [
  "(?:^|[^0-9<@#&:/=_-])(?:\\+90|0090|90|0)[ .-]?\\(?5[0-9]{2}\\)?[ .-]?[0-9]{3}[ .-]?[0-9]{2}[ .-]?[0-9]{2}(?:$|[^0-9>])"
];

// ─── Kesin Kelime Eşleşmesi ─────────────────────────────────────────────────
// Bir yasaklı kelime YALNIZCA kendi başına duruyorsa eşleşir: önünde ve arkasında harf/rakam olamaz.
// "selamün" içindeki "am", "malzeme" içindeki "mal", "topla" içindeki "top" asla yakalanmaz.
// Joker (*) hiçbir zaman kullanılmaz; listeye yanlışlıkla eklenirse silinir.
const WORD_CHARS = "\\p{L}\\p{N}";
const DISCORD_REGEX_MAX_LEN = 260; // Discord: kural başına en fazla 10 regex, her biri en fazla 260 karakter

function cleanWord(word) {
  return String(word).replace(/\*/g, "").trim().toLocaleLowerCase("tr-TR");
}

function wordToPattern(word) {
  return cleanWord(word)
    .split(/\s+/)
    .map(part => part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
    .join("\\s+");
}

function wrapStrict(alternatives) {
  return `(?:^|[^${WORD_CHARS}])(?:${alternatives.join("|")})(?:$|[^${WORD_CHARS}])`;
}

/** Discord'a gönderilecek, tam-kelime sınırlı regex desenleri (260 karakterlik parçalara bölünmüş). */
function buildStrictRegexChunks(words) {
  const prefix = "(?i)";
  const chunks = [];
  let current = [];
  for (const pattern of words.map(wordToPattern)) {
    const candidate = prefix + wrapStrict([...current, pattern]);
    if (candidate.length > DISCORD_REGEX_MAX_LEN && current.length) {
      chunks.push(prefix + wrapStrict(current));
      current = [pattern];
    } else {
      current.push(pattern);
    }
  }
  if (current.length) chunks.push(prefix + wrapStrict(current));
  return chunks;
}

/** Botun kendi kontrolü: içerikte listeden bir kelime kendi başına geçiyor mu? */
function findStrictMatch(content, words) {
  const text = String(content || "").toLocaleLowerCase("tr-TR");
  for (const word of words) {
    if (new RegExp(wrapStrict([wordToPattern(word)]), "u").test(text)) return word;
  }
  return null;
}

// ─── 1.1 Toksik Kelimeler ───────────────────────────────────────────────────
// Yalnızca gerçekten ağır küfür/hakaretler. Günlük konuşmada geçen kelimeler (top, aptal, mal,
// salak, göt, geçmişini, kitabını, dinini, babanı...) bilerek listede YOK.
const TOXIC_KEYWORDS = [
  "amk", "aq", "amq", "amcık", "amına", "amina", "amına koyayım", "amk çocuğu",
  "siktir", "siktirgit", "sikik", "sikerim", "sikeyim", "siktiğim", "siktimin", "sikiş", "sik kafalı", "sik kırığı",
  "yarrak", "yarak", "yarram", "yarrağım",
  "orospu", "orospu çocuğu", "oç", "o.ç", "piç", "kahpe", "fahişe", "kaltak", "kancık",
  "pezevenk", "gavat", "godoş", "ibne", "puşt", "götveren", "götoş",
  "ananı sikeyim", "anan sikeyim", "ananın amı", "bacını sikeyim"
].map(cleanWord);

// Selamlaşmalar asla 1.1'e takılmasın
const TOXIC_ALLOW_LIST = [
  "selam*", "selamün", "selamun", "aleyküm", "aleykum",
  "selamünaleyküm", "selamunaleykum", "aleykümselam", "aleykumselam"
];

const sameList = (a = [], b = []) => [...a].sort().join('\n') === [...b].sort().join('\n');

// ─── 1.2 Siyasi Parti ve Liderler ───────────────────────────────────────────
// Kısaltma/çok anlamlı kelimeler ("reis", "cb", "tip", "rte", "selo") çıkarıldı: oyunda ve sohbette
// sürekli geçtikleri için masum mesajları engelliyordu.
const POLITICAL_KEYWORDS = [
  "akp", "ak parti", "akparti", "chp", "mhp", "hdp", "dem parti", "demparti",
  "iyi parti", "iyiparti", "zafer partisi", "yeniden refah partisi", "hüda par", "hudapar",
  "erdoğan", "tayyip", "imamoğlu", "kılıçdaroğlu", "bahçeli", "özgür özel", "mansur yavaş",
  "ümit özdağ", "demirtaş"
].map(cleanWord);

// ─── 1.3 Discord Bağlantıları ───────────────────────────────────────────────
// Sadece invite linklerini yakalamak için Regex ve kelimeler
const DISCORD_LINK_REGEX = [
  "(?:https?://)?(?:www\\.)?(?:discord\\.(?:gg|io|me|li)|discordapp\\.com/invite)/[a-zA-Z0-9]+"
];

// Ana TMT ve Sunucu Rehberindeki tüm TMT alt sunucularının davet linkleri 1.3'te muaf (allowList)
const MAIN_TMT_INVITE_CODES = ["qTppv9QPrv"];
const MAX_ALLOW_LIST = 100; // Discord AutoMod Keyword allow_list üst sınırı

function extractInviteCode(raw) {
  const s = String(raw || "").trim();
  if (!s) return null;
  const m = s.match(/(?:discord\.(?:gg|io|me|li)|discordapp\.com\/invite)\/([a-zA-Z0-9-]+)/i);
  if (m) return m[1];
  return /^[a-zA-Z0-9-]{2,32}$/.test(s) ? s : null;
}

/**
 * Ana TMT davet linkleri + Sunucu Rehberindeki (tmtSubServers) tüm TMT alt sunucu davet linkleri
 * için Discord AutoMod allowList dizisi üretir.
 */
function buildAllowedDiscordInviteList(extraCodes = []) {
  const seen = new Set();
  const patterns = [];
  const add = (raw) => {
    const code = extractInviteCode(raw);
    if (!code) return;
    const key = code.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    patterns.push(`*discord.gg/${code}*`);
  };

  for (const c of MAIN_TMT_INVITE_CODES) add(c);
  for (const s of TMT_SUB_SERVERS) {
    if (s?.inviteUrl) add(s.inviteUrl);
  }
  for (const c of extraCodes) add(c);

  return patterns.slice(0, MAX_ALLOW_LIST);
}

// Davet linki paylaşabilen yetkili rolleri (yalnızca 1.3; küfür, siyaset vb. kurallar onlar için de geçerli)
const LINK_STAFF_ROLE_IDS = [
  "1579262267743015043", // Dışişleri
  "1579262458252623903", // Grup Yönetimi
  "1579262457040605205", // Ordu Yönetimi Başkanlığı
  "1579262456134500412", // Yönetim Kurulu Başkanı
  "1579262455853482096", // Yönetim Kurulu Başkan Y.
  "1579262454704246806", // Yönetim Kurulu
  "1579262448622370927"  // Yönetim Ekibi
];
const MAX_EXEMPT_ROLES = 20; // Discord sınırı: kural başına en fazla 20 muaf rol

/**
 * 1.3 kuralından muaf roller: ortak muaf roller + Yetkili Branş Personeli + branş yetkilisi rolleri
 * + yönetim rolleri + mesaj/sunucu yönetme izni olan roller.
 * @param {Iterable<import('discord.js').Role>} roles sunucudaki roller
 * @param {string[]} baseIds tüm kurallarda muaf olan rol ID'leri
 */
function resolveLinkExemptRoles(roles, baseIds = []) {
  const list = [...roles].filter(r => r.id !== r.guild?.id && !r.managed); // @everyone ve bot rolleri hariç
  const existing = new Set(list.map(r => r.id));
  const branches = Object.values(TMT_BRANCH_GROUPS);
  const branchNames = new Set(branches.map(b => b.discordBranchRoleName.toLocaleLowerCase("tr-TR")));
  const candidates = [
    ...baseIds,
    STATUS_ROLES.yetkliBransPersoneli,
    ...LINK_STAFF_ROLE_IDS.map(mapRoleId),
    ...list.filter(r => r.permissions?.any([PermissionFlagsBits.ManageMessages, PermissionFlagsBits.ManageGuild])).map(r => r.id),
    ...branches.map(b => b.discordBranchRoleId),
    ...list.filter(r => branchNames.has(r.name.trim().toLocaleLowerCase("tr-TR"))).map(r => r.id)
  ];
  return [...new Set(candidates)].filter(id => existing.has(id)).slice(0, MAX_EXEMPT_ROLES);
}

// ─── Ceza politikası ────────────────────────────────────────────────────────
// Discord yalnızca MESAJI ENGELLER; hiçbir kural kendiliğinden susturmaz.
// Tekrarlayan ihlallerde kademeli ceza tmtWarningSystem'de, sadece 1.1 ve 1.3 için uygulanır.
const block = (customMessage) => [{ type: AutoModerationActionType.BlockMessage, metadata: { customMessage } }];

// ─── Tam-kelime kuralları (1.1 ve 1.2) ──────────────────────────────────────
const STRICT_WORD_RULES = [
  {
    name: `${RULE_PREFIX}1.1 Toksik Kelimeler`,
    words: TOXIC_KEYWORDS,
    allowList: TOXIC_ALLOW_LIST,
    customMessage: "Mesajın ağır küfür içerdiği için gönderilmedi. (Kural 1.1)",
    reason: "TMT 1.1 Otomod Modülü"
  },
  {
    name: `${RULE_PREFIX}1.2 Siyaset`,
    words: POLITICAL_KEYWORDS,
    allowList: [],
    customMessage: "Sunucuda siyasi konular konuşulmuyor. (Kural 1.2)",
    reason: "TMT 1.2 Otomod Modülü"
  }
];

// Etiket sınırı: tek mesajda en fazla bu kadar FARKLI kişi/rol etiketi (kanal etiketleri sayılmaz)
const MENTION_LIMIT = 10;

/** Kuralı istenen hâline getirir: yoksa oluşturur, varsa tetikleyici + eylem + muafiyetleri günceller. */
async function upsertRule(guild, rules, def) {
  const existing = rules.find(r => r.name === def.name);
  const body = {
    name: def.name,
    eventType: AutoModerationRuleEventType.MessageSend,
    triggerType: def.triggerType,
    triggerMetadata: def.triggerMetadata,
    actions: def.actions,
    exemptRoles: def.exemptRoles,
    enabled: true,
    reason: def.reason
  };
  if (existing) {
    // triggerType değiştirilemez; diğer her şey güncellenir
    const { triggerType, eventType, ...editable } = body;
    await existing.edit(editable);
    return 'updated';
  }
  await guild.autoModerationRules.create(body);
  return 'created';
}

async function syncStrictWordRule(guild, rules, def, exemptRoles) {
  const base = {
    name: def.name,
    triggerType: AutoModerationRuleTriggerType.Keyword,
    actions: block(def.customMessage),
    exemptRoles,
    reason: def.reason
  };
  try {
    await upsertRule(guild, rules, {
      ...base,
      triggerMetadata: { keywordFilter: [], regexPatterns: buildStrictRegexChunks(def.words), allowList: def.allowList }
    });
  } catch (err) {
    console.error(`⚠️ ${def.name} regex ile kurulamadı (${err.message}); jokersiz kelime listesine geçiliyor.`);
    await upsertRule(guild, rules, {
      ...base,
      triggerMetadata: { keywordFilter: def.words, regexPatterns: [], allowList: def.allowList }
    }).catch(e => console.error(`❌ ${def.name} yedek senkronizasyonu da başarısız:`, e.message));
  }
}

/**
 * Discord bir mesajı 1.1/1.2 ile engellediğinde botun ikinci kontrolü.
 * Mesajda listedeki bir kelime KENDİ BAŞINA geçmiyorsa bu bir yanlış pozitiftir.
 * @returns {{ ruleName: string, matchedWord: string|null, falsePositive: boolean } | null}
 *          null: bu kural tam-kelime kurallarından biri değil ya da içerik okunamadı.
 */
function checkStrictRuleExecution(ruleName, content) {
  const def = STRICT_WORD_RULES.find(d => d.name === ruleName);
  if (!def || typeof content !== "string" || !content.trim()) return null;
  const matchedWord = findStrictMatch(content, def.words);
  return { ruleName, matchedWord, falsePositive: !matchedWord };
}

/**
 * TMT sunucusundaki Otomod kurallarını her açılışta koddaki hâline senkronize eder
 * (sadece eksikleri oluşturmak yetmez: eski sert eylemler/desenler canlıda kalıyordu).
 * @param {import('discord.js').Client} client
 */
async function ensureTMTAutoMod(client) {
  try {
    const guild = await client.guilds.fetch(TMT_GUILD_ID).catch(() => null);
    if (!guild) {
      console.warn("⚠️ [TMT AutoMod] Sunucu bulunamadı.");
      return;
    }

    // Muaf roller: Ordu Yönetimi, Moderatör Ekibi
    await guild.roles.fetch().catch(() => null);
    const exemptRoles = ["ordu yönetimi", "moderatör ekibi"]
      .map(name => guild.roles.cache.find(r => r.name.toLocaleLowerCase("tr-TR") === name)?.id)
      .filter(Boolean);

    const rules = await guild.autoModerationRules.fetch();

    const linkExemptRoles = resolveLinkExemptRoles(guild.roles.cache.values(), exemptRoles);
    const liveInvites = await guild.invites?.fetch?.().catch(() => null);
    const liveCodes = liveInvites ? [...liveInvites.values()].map(inv => inv?.code).filter(Boolean) : [];
    if (guild.vanityURLCode) liveCodes.push(guild.vanityURLCode);
    const linkAllowList = buildAllowedDiscordInviteList(liveCodes);

    const keywordRegexRule = (name, regexPatterns, customMessage, reason, exempt = exemptRoles, allowList = []) => ({
      name,
      triggerType: AutoModerationRuleTriggerType.Keyword,
      triggerMetadata: { keywordFilter: [], regexPatterns, allowList },
      actions: block(customMessage),
      exemptRoles: exempt,
      reason
    });

    const steps = [
      () => upsertRule(guild, rules, keywordRegexRule(
        `${RULE_PREFIX}1.0 Kişisel Bilgiler`, PERSONAL_INFO_REGEX,
        "Telefon numarası gibi kişisel bilgiler paylaşılamaz. (Kural 1.0)", "TMT 1.0 Otomod Modülü")),
      ...STRICT_WORD_RULES.map(def => () => syncStrictWordRule(guild, rules, def, exemptRoles)),
      () => upsertRule(guild, rules, keywordRegexRule(
        `${RULE_PREFIX}1.3 Discord Linkleri`, DISCORD_LINK_REGEX,
        "Başka sunucuların davet linkleri paylaşılamaz. (Kural 1.3)", "TMT 1.3 Otomod Modülü", linkExemptRoles, linkAllowList)),
      () => upsertRule(guild, rules, {
        name: `${RULE_PREFIX}1.4 Etiket Spam`,
        triggerType: AutoModerationRuleTriggerType.MentionSpam,
        triggerMetadata: { mentionTotalLimit: MENTION_LIMIT, mentionRaidProtectionEnabled: true },
        actions: block(`Tek mesajda en fazla ${MENTION_LIMIT} kişi/rol etiketleyebilirsin. (Kural 1.4)`),
        exemptRoles,
        reason: "TMT 1.4 Otomod Modülü"
      })
    ];

    for (const step of steps) {
      await step().catch(err => console.error("❌ [TMT AutoMod] Kural senkronizasyonu:", err.message));
    }

    console.log("✅ TMT Otomod kuralları senkronize edildi (yalnızca engelleme, otomatik susturma yok).");
  } catch (err) {
    console.error("❌ TMT Otomod kuralları kontrolünde hata:", err.message);
  }
}

module.exports = {
  ensureTMTAutoMod,
  resolveLinkExemptRoles,
  buildAllowedDiscordInviteList,
  checkStrictRuleExecution,
  findStrictMatch,
  buildStrictRegexChunks,
  STRICT_WORD_RULES,
  PERSONAL_INFO_REGEX,
  MENTION_LIMIT,
  RULE_PREFIX
};
