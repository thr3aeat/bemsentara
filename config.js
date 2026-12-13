require("dotenv").config();

const PORT = process.env.PORT || 3000;
// Boşluk / satır sonu / sondaki "/" temizlenir: OAuth redirect URI'leri birebir eşleşmeli.
const RAW_BASE_URL = String(process.env.BASE_URL || "http://localhost:3000").trim().replace(/\/+$/, "");
const BASE_URL = /\.duckdns\.org\b/i.test(RAW_BASE_URL) ? "https://eko.hs.vc" : RAW_BASE_URL;
// Kullanıcılara gönderilen linkler için herkese açık site adresi: BASE_URL (yerelde çalışırken ana alan adı)
const PUBLIC_SITE_URL = /localhost|127\.0\.0\.1/i.test(BASE_URL) ? "https://eko.hs.vc" : BASE_URL;
const SESSION_SECRET = process.env.SESSION_SECRET || require("crypto").randomBytes(32).toString("hex");
const BOT_ID = process.env.BOTID || process.env.BOT_ID;
const TOKEN = process.env.TOKEN;
const ROWIFI_TOKEN = process.env.ROWIFI_TOKEN || "";

// ── Ana sunucu (BEM Sentara) ─────────────────────────────────────────────────
const TARGET_GUILD_ID = process.env.TARGET_GUILD_ID || "1414639355456389344";
const TARGET_CHANNEL_ID = process.env.TARGET_CHANNEL_ID || "1504201341021716690";
const VERIFY_CHANNEL_ID = process.env.VERIFY_CHANNEL_ID || "1504201338878296164";
const LOG_CHANNEL_ID = process.env.LOG_CHANNEL_ID || "1504201542801035336";
const TICKET_LOG_CHANNEL_ID = process.env.TICKET_LOG_CHANNEL_ID || "1504201536207585392";
const BAN_LOG_CHANNEL_ID = process.env.BAN_LOG_CHANNEL_ID || "1504201531551907941";
const VOICE_PANEL_CHANNEL_ID = process.env.VOICE_PANEL_CHANNEL_ID || "1504201547943383130";
const VOICE_JOIN_CHANNEL_ID = process.env.VOICE_JOIN_CHANNEL_ID || "1504201626750025728";
const VOICE_CATEGORY_ID = process.env.VOICE_CATEGORY_ID || "1504201250160246886";
/** Doğrulanmamış üyelere verilecek rol (BEM sunucusu) */
const UNVERIFIED_ROLE_ID = process.env.UNVERIFIED_ROLE_ID || "1505511498095788063";

// ── İkinci sunucu (EKOYILDIZ) ────────────────────────────────────────────────
const GUILD2_ID = process.env.GUILD2_ID || "1367646464804655104"; // EKO YILDIZ SUNUCU ID
/** Ticket kanallarının açılacağı kategori */
const GUILD2_TICKET_CATEGORY_ID = process.env.GUILD2_TICKET_CATEGORY_ID || "1518716275239551046";
/** Ticket log kanalı (isteğe bağlı, boş bırakılabilir) */
const GUILD2_TICKET_LOG_ID = process.env.GUILD2_TICKET_LOG_ID || "1412828986240929852";
/** Join-to-create ses kanalı */
const GUILD2_VOICE_JOIN_ID = process.env.GUILD2_VOICE_JOIN_ID || "1518715842227863552";
/** Ses kanallarının oluşturulacağı kategori (join kanalıyla aynı kategori kullanılır) */
const GUILD2_VOICE_CATEGORY_ID = process.env.GUILD2_VOICE_CATEGORY_ID || "1518692429841043750";
/** Ses sistemi panel kanalı */
const GUILD2_VOICE_PANEL_ID = process.env.GUILD2_VOICE_PANEL_ID || "1518716065872609490";

// ── Üçüncü sunucu (TMT - Türk Silahlı Kuvvetleri — TFD sunucusuna geçirildi) ───
const {
  TMT_SOURCE_GUILD_ID,
  TMT_TARGET_GUILD_ID,
  mapChannelId: mapTmtChannelId,
  mapRoleId: mapTmtRoleId,
  getState: getTmtMigrationState,
} = require("./bot/config/tmtIdMap");

const TMT_GUILD_ID = TMT_TARGET_GUILD_ID; // TFD → Yeni TMT Ana Sunucusu (1546319697526390806)
/** Yeni TFD (TMT) kanalları */
const RAW_TMT_RULES_CHANNEL_ID = "1579259685939187713"; // sunucu-kuralları
const RAW_TMT_AUTOMOD_RULES_CHANNEL_ID = "1579259687902248983"; // otomod-kuralları
const RAW_TMT_VERIFY_HELP_CHANNEL_ID = "1579259752674889852"; // doğrulama-yardım
const RAW_TMT_SUPPORT_CHANNEL_ID = "1579259677475348603"; // destek-sistemi
const RAW_TMT_VOICE_PANEL_CHANNEL_ID = "1579261223315308574"; // özel-oda-paneli
const RAW_TMT_VOICE_JOIN_CHANNEL_ID = "1579261215941722304"; // 🔊 Sesli Kanal Oluştur
const RAW_TMT_ROBLOX_RANK_LOG_CHANNEL_ID = "1579261202025156651"; // rütbe-bot-log

// ── TMT Rolleri (Yeni TFD ID'leri) ───────────────────────────────────────────
const RAW_TMT_UNVERIFIED_ROLE_ID = "1579262351431962696"; // Askeri Misafir
const RAW_TMT_VERIFIED_ROLE_ID = "1579262351838937139"; // Askeri Personel

// ── TMT Oyun ve Özel Kanallar (Yeni TFD ID'leri) ─────────────────────────────
const RAW_TMT_HONEYPOT_CHANNEL_ID = "1579259611775639746"; // önemli-bilgilendirme (honeypot)
const RAW_TMT_OWO_CHANNEL_ID = ""; // eski TMT'de OwO kanalı yok
const RAW_TMT_TUTTU_CHANNEL_ID = "1579259793913413703"; // tuttu-tutmadı
const RAW_TMT_BOM_CHANNEL_ID = "1579259792919109663"; // boom-oyunu
const RAW_TMT_WORDGAME_CHANNEL_ID = "1579259782705979514"; // kelime-oyunu

const SUPPORT_CATEGORIES = {
  ban: { name: "🔨 Ban/Şikayet Talebi", color: 0xff4444 },
  reklam: { name: "📢 Reklam Satın Al", color: 0xfbbf24 },
  report: { name: "🚨 Kullanıcı Şikayet", color: 0xff6b6b },
  billing: { name: "💳 Ödeme Sorunu", color: 0xf38181 },
  technical: { name: "🔧 Teknik Sorun", color: 0x4ecdc4 },
  account: { name: "👤 Hesap Sorunu", color: 0x95e1d3 },
  genel: { name: "💬 Genel Destek", color: 0x7c6af7 },
  other: { name: "📝 Diğer", color: 0xaa96da },
};

// TMT sunucusu için destek kategorileri
const TMT_SUPPORT_CATEGORIES = {
  discord: { name: "📚 Discord Destek", color: 0x5865F2, description: "Discord sunucularımız ile ilgili bir sorun olması halinde açılması gereken destek bileti." },
  game: { name: "💂🏻 Oyun Destek", color: 0x57F287, description: "Oyunumuzda yaşanan sorunlar veya yardımlar için açılması gereken destek bileti." },
};

// ── Allied Orduları Sunucusu (Merkezi Detaylı Loglama) ───────────────────────
const ALLIED_GUILD_ID = process.env.ALLIED_GUILD_ID || "1483482948320891074";
const ALLIED_LOG_CHANNEL_ID = process.env.ALLIED_LOG_CHANNEL_ID || "1514691009668321360";

// Varsayılan bot yöneticileri her zaman dahil; ADMIN_IDS ortam değişkeni bunlara ek olarak okunur
const ADMIN_IDS = [...new Set([
  "1031620522406072350",
  "1240705453584023753", // synx
  ...(process.env.ADMIN_IDS || "").split(",").map((id) => id.trim()).filter(Boolean)
])];

// ── EkoYıldız Moderasyon Rolleri ve Kanalları ──────────────────────────────────
/** Yazma engeli rolü (SendMessages deny) */
const EKOYILDIZ_YAZMA_ENGELI_ROLE_ID = process.env.EKOYILDIZ_YAZMA_ENGELI_ROLE_ID || "1518707609241129142";
/** Fotoğraf engeli rolü (AttachFiles+EmbedLinks deny) */
const EKOYILDIZ_FOTO_ENGELI_ROLE_ID = process.env.EKOYILDIZ_FOTO_ENGELI_ROLE_ID || "1518707267632103576";
/** Modların ceza kayıtları log kanalı */
const EKOYILDIZ_MOD_CEZA_LOG_CHANNEL_ID = process.env.EKOYILDIZ_MOD_CEZA_LOG_CHANNEL_ID || "1518693023934844959";
/** Mod işlem log kanalı (ModLog) */
const EKOYILDIZ_MOD_LOG_CHANNEL_ID = process.env.EKOYILDIZ_MOD_LOG_CHANNEL_ID || "1518693119082889376";
/** EkoYıldız Sayı Saymaca Kanalı */
const EKOYILDIZ_SAYI_SAYMACA_CHANNEL_ID = process.env.EKOYILDIZ_SAYI_SAYMACA_CHANNEL_ID || "1518692512607240425";
/** EkoYıldız Kelime Oyunu Kanalı */
const EKOYILDIZ_KELIME_OYUNU_CHANNEL_ID = process.env.EKOYILDIZ_KELIME_OYUNU_CHANNEL_ID || "1518692507406565488";
/** EkoYıldız Bom Oyunu Kanalı */
const EKOYILDIZ_BOM_CHANNEL_ID = process.env.EKOYILDIZ_BOM_CHANNEL_ID || "1518692510384521226";
/** EkoYıldız Hikaye Oyunu Kanalı */
const EKOYILDIZ_STORY_GAME_CHANNEL_ID = process.env.EKOYILDIZ_STORY_GAME_CHANNEL_ID || "1521486905924124672";
/** EkoYıldız Video Ekibi Rolü */
const EKOYILDIZ_VIDEO_EKIBI_ROLE_ID = process.env.EKOYILDIZ_VIDEO_EKIBI_ROLE_ID || "1546577772724359239";

// ── Sunucu Davet Linkleri (Gece Ban Sistemi İçin) ──────────────────────────────
const SERVER_INVITE_LINKS = {
  get "1546319697526390806"() {
    return getTmtMigrationState().inviteUrl || process.env.TMT_INVITE || "https://discord.gg/Pq7GNdQtde";
  },
  "1514569307886063666": process.env.TMT_INVITE || "https://discord.gg/Pq7GNdQtde",
  "1367646464804655104": process.env.EKOYILDIZ_INVITE || "https://discord.gg/XUTYbU5wgd",
  "1414639355456389344": process.env.BEM_INVITE || "https://discord.gg/9NzKxVrs8Z",
};

const WEBHOOK_SECRET = process.env.WEBHOOK_SECRET || null;
const MAKE_WEBHOOK_URL = process.env.MAKE_WEBHOOK_URL || null;
const DATA_DIR = process.env.DATA_DIR || null;
const RESTORE_ROLES_ON_START = process.env.RESTORE_ROLES_ON_START === "true";
/** Yeni açılan hesaplar için otomatik güvenlik / karantina / ban kalkanı. Varsayılan kapalı. */
const ENABLE_NEW_ACCOUNT_SECURITY = process.env.ENABLE_NEW_ACCOUNT_SECURITY === "true";

// ── Google reCAPTCHA v2 Anahtarları (eko.hs.vc) ─────────────────
const RECAPTCHA_SITE_KEY = "6LeNZYQtAAAAAOe0UXQYO_oU_wwUeQBxr4KMHy8x";
const RECAPTCHA_SECRET_KEY = "6LeNZYQtAAAAAFFgURxsR8kugaDSdqkz0HudOqiD";

module.exports = {
  ENABLE_NEW_ACCOUNT_SECURITY,
  PORT,
  BASE_URL,
  PUBLIC_SITE_URL,
  SESSION_SECRET,
  WEBHOOK_SECRET,
  MAKE_WEBHOOK_URL,
  RESTORE_ROLES_ON_START,
  BOT_ID,
  TOKEN,
  TARGET_GUILD_ID,
  TARGET_CHANNEL_ID,
  VERIFY_CHANNEL_ID,
  LOG_CHANNEL_ID,
  TICKET_LOG_CHANNEL_ID,
  BAN_LOG_CHANNEL_ID,
  VOICE_PANEL_CHANNEL_ID,
  VOICE_JOIN_CHANNEL_ID,
  VOICE_CATEGORY_ID,
  UNVERIFIED_ROLE_ID,
  // İkinci sunucu
  GUILD2_ID,
  GUILD2_TICKET_CATEGORY_ID,
  GUILD2_TICKET_LOG_ID,
  GUILD2_VOICE_JOIN_ID,
  GUILD2_VOICE_CATEGORY_ID,
  GUILD2_VOICE_PANEL_ID,
  // Üçüncü sunucu (TMT — TFD'ye geçirildi)
  TMT_GUILD_ID,
  TMT_SOURCE_GUILD_ID,
  get TMT_RULES_CHANNEL_ID() { return mapTmtChannelId(RAW_TMT_RULES_CHANNEL_ID); },
  get TMT_AUTOMOD_RULES_CHANNEL_ID() { return mapTmtChannelId(RAW_TMT_AUTOMOD_RULES_CHANNEL_ID); },
  get TMT_VERIFY_HELP_CHANNEL_ID() { return mapTmtChannelId(RAW_TMT_VERIFY_HELP_CHANNEL_ID); },
  get TMT_SUPPORT_CHANNEL_ID() { return mapTmtChannelId(RAW_TMT_SUPPORT_CHANNEL_ID); },
  get TMT_UNVERIFIED_ROLE_ID() { return mapTmtRoleId(RAW_TMT_UNVERIFIED_ROLE_ID); },
  get TMT_VERIFIED_ROLE_ID() { return mapTmtRoleId(RAW_TMT_VERIFIED_ROLE_ID); },
  get TMT_HONEYPOT_CHANNEL_ID() { return mapTmtChannelId(RAW_TMT_HONEYPOT_CHANNEL_ID); },
  get TMT_OWO_CHANNEL_ID() { return mapTmtChannelId(RAW_TMT_OWO_CHANNEL_ID); },
  get TMT_TUTTU_CHANNEL_ID() { return mapTmtChannelId(RAW_TMT_TUTTU_CHANNEL_ID); },
  get TMT_BOM_CHANNEL_ID() { return mapTmtChannelId(RAW_TMT_BOM_CHANNEL_ID); },
  get TMT_WORDGAME_CHANNEL_ID() { return mapTmtChannelId(RAW_TMT_WORDGAME_CHANNEL_ID); },
  get TMT_VOICE_PANEL_CHANNEL_ID() { return mapTmtChannelId(RAW_TMT_VOICE_PANEL_CHANNEL_ID); },
  get TMT_VOICE_JOIN_CHANNEL_ID() { return mapTmtChannelId(RAW_TMT_VOICE_JOIN_CHANNEL_ID); },
  get TMT_ROBLOX_RANK_LOG_CHANNEL_ID() { return mapTmtChannelId(RAW_TMT_ROBLOX_RANK_LOG_CHANNEL_ID); },
  ADMIN_IDS,
  DATA_DIR,
  SUPPORT_CATEGORIES,
  TMT_SUPPORT_CATEGORIES,
  // Allied Orduları (Merkezi Loglama)
  ALLIED_GUILD_ID,
  ALLIED_LOG_CHANNEL_ID,
  // Sunucu Davet Linkleri (Gece Ban Sistemi)
  SERVER_INVITE_LINKS,
  // EkoYıldız Moderasyon
  EKOYILDIZ_YAZMA_ENGELI_ROLE_ID,
  EKOYILDIZ_FOTO_ENGELI_ROLE_ID,
  EKOYILDIZ_MOD_CEZA_LOG_CHANNEL_ID,
  EKOYILDIZ_MOD_LOG_CHANNEL_ID,
  // EkoYıldız Oyun Kanalları
  EKOYILDIZ_SAYI_SAYMACA_CHANNEL_ID,
  EKOYILDIZ_KELIME_OYUNU_CHANNEL_ID,
  EKOYILDIZ_BOM_CHANNEL_ID,
  EKOYILDIZ_STORY_GAME_CHANNEL_ID,
  EKOYILDIZ_VIDEO_EKIBI_ROLE_ID,
  ROWIFI_TOKEN,
  RECAPTCHA_SITE_KEY,
  RECAPTCHA_SECRET_KEY,
};
