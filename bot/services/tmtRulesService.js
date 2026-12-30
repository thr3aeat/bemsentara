const {
  EmbedBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ComponentType,
  ContainerBuilder,
  TextDisplayBuilder,
  SeparatorBuilder,
  SeparatorSpacingSize,
  MessageFlags,
} = require("discord.js");
const config = require("../../config");
const { ensureTMTAutoMod } = require("./tmtAutomodService");

// ─── Sabitler ────────────────────────────────────────────────────────────────

const COLORS = {
  RED: 0xdc143c,
  DANGER: 0xff4444,
  WARNING: 0xfbbf24,
  INFO: 0x7c6af7,
  TEAL: 0x4ecdc4,
  MINT: 0x95e1d3,
  ORANGE: 0xff6347,
  PINK: 0xff6b6b,
  SUCCESS: 0x22c55e,
};

const BANNER_URL =
  "https://cdn.discordapp.com/attachments/1398799109573574686/1414007204234793010/Sunucu_Kurallar.png?ex=6a2bd894&is=6a2a8714&hm=68b9b4ff9cd4f1af700d1244ccc1ff276a6befd52749afc02fe27101751d7f0f";

// ─── Yardımcı Fonksiyonlar ────────────────────────────────────────────────────

/**
 * Belirtilen kanaldaki tüm mesajları siler (bulk delete, maksimum 100).
 * @param {import("discord.js").TextChannel} channel
 */
async function clearChannel(channel) {
  let deleted = 0;
  try {
    for (;;) {
      const fetched = await channel.messages.fetch({ limit: 100 });
      if (fetched.size === 0) break;
      const removed = await channel.bulkDelete(fetched, true); // 14 günden eski mesajları atlar
      // Toplu silinemeyen eski mesajları tek tek sil; ilerleme yoksa döngüden çık (sonsuz döngü olmasın)
      const old = fetched.filter(m => !removed.has(m.id));
      for (const m of old.values()) await m.delete().catch(() => {});
      deleted += fetched.size;
      if (removed.size === 0 && old.size === 0) break;
    }
  } catch (err) {
    console.warn(`⚠️ Kanal temizlenirken hata (${channel.name}):`, err.message);
  }
  return deleted;
}

/**
 * Kısa gecikme ekler (rate-limit'e takılmamak için).
 * @param {number} ms
 */
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Embed dizisini sırayla gönderir, her gönderim arasında kısa bir bekleme yapar.
 * @param {import("discord.js").TextChannel} channel
 * @param {Array<{embeds?: EmbedBuilder[], components?: ActionRowBuilder[]}>} payloads
 */
async function sendSequential(channel, payloads) {
  for (const payload of payloads) {
    await channel.send(payload);
    await sleep(400);
  }
}

// ─── Kural Verileri ───────────────────────────────────────────────────────────

const SERVER_RULES = [
  {
    number: "1",
    title: "Discord Kullanım Şartları & Topluluk Kuralları",
    color: COLORS.DANGER,
    fields: [
      {
        name: "📜 Genel",
        value:
          "Bu sunucudaki en kapsayıcı kuraldır. Tüm diğer kurallar bu kurala göre yazılmıştır; hem Discord kurallarını hem de sunucu kurallarını kapsar.",
      },
      {
        name: "⭐ Türk Tarihine Saygı",
        value:
          "Türk tarihine ve sembollerine saygısızlık kesinlikle yasaktır. **Gazi Mustafa Kemal Atatürk** hakkında olumsuz ifade kullanmak yasaktır.",
      },
      {
        name: "1.1 · Yaş Sınırı",
        value:
          "Discord'u kullanmak için **en az 13 yaşında** olmanız gerekir. 13 yaş altı olduğunu belirten üyeler sunucudan yasaklanır.",
        inline: true,
      },
      {
        name: "1.2 · Kişisel Bilgiler",
        value:
          "Telefon numarası, isim-soyisim, kimlik numarası gibi kişisel bilgilerin ifşası yasaktır. Üyelerin yüz fotoğrafları da dahildir.",
        inline: true,
      },
      {
        name: "1.3 · Zararlı İçerik",
        value:
          "Virüslü dosyalar, zararlı bağlantılar ve IP Logger paylaşımı yasaktır. Dolandırıcılık kesinlikle yasaklanır.",
        inline: true,
      },
      {
        name: "1.4 · Kayıt Yasağı",
        value:
          "Sesli kanallarda diğer üyelerin izni olmadan kayıt almak yasaktır. Yetkililerin düzenlediği etkinlikler bu kuraldan muaftır.",
        inline: true,
      },
      {
        name: "1.5 · Bilet Sistemi",
        value:
          "İhtiyaç dışında, eğlence amaçlı veya troll yapmak için bilet açmak yasaktır.",
        inline: true,
      },
    ],
  },
  {
    number: "2",
    title: "NSFW / Hassas İçerik / Müstehcen Davranışlar",
    color: COLORS.PINK,
    fields: [
      {
        name: "2.1 · NSFW İçerik",
        value:
          "Pornografik veya müstehcen içerikler hakkında sıfır tolerans uygulanır. Paylaşmak, ima etmek veya çağrıştıran içerik göndermek yasaktır.",
        inline: true,
      },
      {
        name: "2.2 · NSFL & Hassas İçerik",
        value:
          "İntihar veya kendine zarar vermeyi teşvik eden ya da üyeleri rahatsız edecek içerikler kesinlikle yasaktır.",
        inline: true,
      },
      {
        name: "2.3 · E-Date",
        value:
          "Sunucumuz bir flört platformu değildir. Reşit olmayan üyeler bulunduğundan flörtleşme DM dahil her ortamda yasaktır ve yasaklanmaya yol açar.",
        inline: false,
      },
    ],
  },
  {
    number: "3",
    title: "Tüm Üyelere Saygılı Olun",
    color: COLORS.INFO,
    fields: [
      {
        name: "3.1 · Eşit Saygı",
        value:
          "Rütbe veya yetki farkı gözetmeksizin herkese saygılı davranın. Buradaki herkes bir bireydir.",
        inline: true,
      },
      {
        name: "3.2 · Hassas Konular",
        value:
          "Politika, siyaset, din, cinsellik, futbol gibi tartışmaya açık konular yasaktır. Üst yetkililerin gözetiminde istisnai olarak izin verilebilir.",
        inline: true,
      },
      {
        name: "3.3 · Kasıtlı Tartışma",
        value:
          "Bilerek tartışma çıkarmak veya tartışmaya yol açacak konulara girmek yasaktır. Küçük şakalar tolere edilse de kasıt belirleyicidir.",
        inline: true,
      },
      {
        name: "3.4 · Irkçılık & Aşırı İdeolojiler",
        value:
          "Aşırı fikirlerin savunuculuğu, svastika ve benzeri nefret sembollerinin paylaşımı kesinlikle yasaktır.",
        inline: true,
      },
    ],
  },
  {
    number: "4",
    title: "Genel Sohbet Kuralları",
    color: COLORS.TEAL,
    fields: [
      {
        name: "4.1 · Spam & Flood",
        value:
          "Mesaj, resim, video veya tepki spamı yasaktır. Arka arkaya 4 mesaj (arada başka biri yazmadan) flood sayılır.",
        inline: true,
      },
      {
        name: "4.2 · Rahatsız Edici Medya",
        value:
          "Kulak sağlığını tehdit eden aşırı yüksek sesli içerikler ve ışığa duyarlı kişileri etkileyebilecek yanıp sönen medya paylaşımı yasaktır.",
        inline: true,
      },
      {
        name: "4.3 · Etiket Kuralları",
        value:
          "**@Ordu Yönetimi** ve üzeri rolleri sebepsiz etiketlemek yasaktır. Ghost tag (etiketleyip silmek) yasaktır.",
        inline: true,
      },
      {
        name: "4.4 · Otomod Bypass",
        value:
          "Otomod tarafından engellenen kelimeleri harf çıkararak veya sırasını değiştirerek yazmaya çalışmak yasaktır.",
        inline: true,
      },
      {
        name: "4.5 · Küfür & Argo",
        value:
          "Sunucu düzenini korumak amacıyla küfür, argo ve benzeri ifadeler tamamen yasaklanmıştır. Moderatör uyarılarına uyun.",
        inline: true,
      },
    ],
  },
  {
    number: "5",
    title: "Reklam",
    color: COLORS.WARNING,
    fields: [
      {
        name: "5.1 · DM Reklamı",
        value:
          "DM üzerinden herhangi bir içerik veya başka bir Roblox grubu/sunucu reklamı yapmak hem Discord ToS'a hem de sunucu kurallarına aykırıdır. Birine katılım daveti göndermek istiyorsanız DM'den yapın; kanal içinde davet linki paylaşmak yasaktır.",
      },
    ],
  },
  {
    number: "6",
    title: "Discord Profilleri",
    color: COLORS.MINT,
    fields: [
      {
        name: "6.1 · Profil Uygunluğu",
        value:
          "Profil fotoğrafı, biyografi ve diğer profil alanları Discord ToS ile sunucu kurallarına uygun olmalıdır. NSFW, ırkçı veya cinsiyetçi içerik profilinizde bulunamaz.",
        inline: true,
      },
      {
        name: "6.2 · Taklit Yasağı",
        value:
          "Yetkilileri, YK'leri, @ekonqt ve diğer yönetim üyelerini taklit etmek, dolandırma amacı olmasa dahi yasaktır.",
        inline: true,
      },
    ],
  },
];

const AUTOMOD_RULES = [
  {
    id: "1.0",
    emoji: "🔒",
    title: "Kişisel Bilgilerin Koruması",
    color: COLORS.DANGER,
    description:
      "Telefon numarası paylaşımını engeller. Kanal, kişi ve rol etiketleri, linkler ve normal sayılar etkilenmez.",
    penalty: "Mesaj gönderilmez. Uyarı sayılmaz.",
    exempt: "@Ordu Yönetimi ve @Moderatör Ekibi",
    extra: null,
  },
  {
    id: "1.1",
    emoji: "🚫",
    title: "Toksik Kelime Moderasyonu",
    color: COLORS.PINK,
    description:
      "Yalnızca ağır küfür ve hakaretleri engeller. Hafif atışmalar ve günlük kelimeler serbesttir.",
    penalty: "Mesaj gönderilmez. İlk 3 ihlal sadece uyarıdır; 7 gün içinde tekrarında 5 dk → 30 dk → 3 saat susturma.",
    exempt: "@Ordu Yönetimi ve @Moderatör Ekibi · Destek-sistemi biletleri",
    extra: null,
  },
  {
    id: "1.2",
    emoji: "🇹🇷",
    title: "Siyasi Parti Moderasyonu",
    color: COLORS.WARNING,
    description:
      "Siyasi parti ve lider isimlerini engelleyerek siyasi tartışmaların önüne geçer.",
    penalty: "Mesaj gönderilmez. Uyarı sayılmaz.",
    exempt: "@Ordu Yönetimi ve @Moderatör Ekibi",
    extra: null,
  },
  {
    id: "1.3",
    emoji: "🔗",
    title: "Discord Bağlantı Moderasyonu",
    color: COLORS.INFO,
    description:
      "Başka sunuculara ait Discord davet linklerini engeller. Kanal ve mesaj linkleri serbesttir.",
    penalty: "Mesaj gönderilmez. 1.1 ile aynı kademeli uyarı sistemine tabidir.",
    exempt: "@Ordu Yönetimi, @Moderatör Ekibi, yönetim, Dışişleri ve branş yetkilileri · Destek-sistemi biletleri",
    extra: null,
  },
  {
    id: "1.4",
    emoji: "🏷️",
    title: "Etiket Spam Engeli",
    color: COLORS.TEAL,
    description:
      "Toplu etiket spamını engeller. Kanal etiketleri sayılmaz.",
    penalty: "Mesaj gönderilmez. Uyarı sayılmaz.",
    exempt: "@Ordu Yönetimi ve @Moderatör Ekibi",
    extra: { name: "📊 Etiket Sınırı", value: "Tek mesajda en fazla **10** farklı kişi/rol" },
  },
];

// ─── Embed Oluşturucular ──────────────────────────────────────────────────────

/**
 * Tek bir sunucu kuralı için embed oluşturur.
 * @param {{ number: string, title: string, color: number, fields: object[] }} rule
 * @returns {EmbedBuilder}
 */
function buildRuleEmbed(rule) {
  return new EmbedBuilder()
    .setTitle(`${rule.number}. ${rule.title}`)
    .setColor(rule.color)
    .addFields(rule.fields)
    .setFooter({ text: `Kural ${rule.number}` });
}

/**
 * Otomod kuralı için embed oluşturur.
 */
function buildAutomodEmbed(rule) {
  const fields = [];

  if (rule.exempt) {
    fields.push({ name: "✅ Etkilenmeyen Roller", value: rule.exempt });
  }
  if (rule.extra) {
    fields.push(rule.extra);
  }
  fields.push({ name: "⚖️ Ceza", value: rule.penalty });

  return new EmbedBuilder()
    .setTitle(`${rule.emoji} ${rule.id} · ${rule.title}`)
    .setDescription(rule.description)
    .setColor(rule.color)
    .addFields(fields)
    .setFooter({ text: `Otomod Modülü ${rule.id}` });
}

// ─── Ana Gönderim Fonksiyonları ───────────────────────────────────────────────

// Components V2 kartı (accent rengi yok): başlık, açıklama ve ayraçlı bölümler
function buildV2Card(title, description, sections = [], footer = null) {
  const container = new ContainerBuilder();
  container.addTextDisplayComponents(new TextDisplayBuilder().setContent(`## ${title}`));
  if (description) container.addTextDisplayComponents(new TextDisplayBuilder().setContent(description));
  for (const section of sections) {
    container.addSeparatorComponents(new SeparatorBuilder().setSpacing(SeparatorSpacingSize.Small).setDivider(true));
    container.addTextDisplayComponents(new TextDisplayBuilder().setContent(`**${section.name}**\n${section.value}`));
  }
  if (footer) container.addTextDisplayComponents(new TextDisplayBuilder().setContent(`-# ${footer}`));
  return { components: [container], flags: MessageFlags.IsComponentsV2 };
}

/**
 * Sunucu genel kurallarını kanalına gönderir (Components V2).
 * @param {import("discord.js").TextChannel} channel
 */
async function postServerRules(channel) {
  const payloads = [
    buildV2Card(
      "TMT | Turkish Armed Forces'e Hoş Geldin 👋",
      "> Aşağıdaki kuralları dikkatlice oku. Sunucumuza giren her üye kuralları okumuş sayılır. " +
        "Moderatörler tarafından susturulur veya yasaklanırsan kurallara uymamışsındır."
    ),
    ...SERVER_RULES.map((rule) => buildV2Card(`${rule.number}. ${rule.title}`, null, rule.fields, `Kural ${rule.number}`)),
    buildV2Card(
      "⚠️ Kuralları Aşmaya Çalışmayın",
      "Her yasaklı davranış kurallarda açıkça yazılı olmayabilir. Yasak olabilecek şeyleri düşünerek hareket edin.\n\n" +
        "Moderatörler sizi susturduysa veya yasakladıysa bunun bir gerekçesi vardır. " +
        '"Böyle bir kural yok." şeklinde itiraz etmek cezanızın artmasına yol açabilir.\n\n' +
        "-# Moderatörler sizi susturan kişinin bilgilerini açıklamakla yükümlü değildir."
    ),
  ];
  await sendSequential(channel, payloads);
}

/**
 * Otomod kurallarını kanalına gönderir (Components V2).
 * @param {import("discord.js").TextChannel} channel
 */
function buildAutomodPayloads() {
  return [
    buildV2Card(
      "🤖 Otomod Kuralları",
      "> Sunucumuzda aktif olan otomatik moderasyon modülleri. Her modülün neyi engellediğini, " +
        "hangi rollerin muaf olduğunu ve ihlal durumunda ne olacağını aşağıda bulabilirsin. " +
        "Otomod kendiliğinden kimseyi banlamaz."
    ),
    ...AUTOMOD_RULES.map((rule) => buildV2Card(
      `${rule.emoji} ${rule.id} · ${rule.title}`,
      rule.description,
      [
        ...(rule.exempt ? [{ name: "✅ Etkilenmeyen Roller", value: rule.exempt }] : []),
        ...(rule.extra ? [rule.extra] : []),
        { name: "⚖️ Ceza", value: rule.penalty },
      ],
      `Otomod Modülü ${rule.id}`
    )),
  ];
}

async function postAutomodRules(channel) {
  await sendSequential(channel, buildAutomodPayloads());
}

/** Otomod kanalındaki mevcut mesajları silmeden güncel metinle düzenler. */
async function syncAutomodRulesInPlace(channel, botUserId) {
  const msgs = await channel.messages.fetch({ limit: 50 }).catch(() => null);
  if (!msgs) return false;
  const ours = [...msgs.values()].filter(m => m.author.id === botUserId).sort((a, b) => a.createdTimestamp - b.createdTimestamp);
  const payloads = buildAutomodPayloads();
  if (ours.length !== payloads.length) return false;
  for (let i = 0; i < payloads.length; i++) {
    await ours[i].edit({ components: payloads[i].components }).catch(err => console.error("[TMT Rules] Otomod mesajı düzenlenemedi:", err.message));
  }
  return true;
}

/**
 * TMT sunucu kurallarını Discord kanallarına gönderir.
 * Kanallar önce temizlenir, ardından güncel içerik sırayla gönderilir.
 * @param {import("discord.js").Client} client
 * @param {{ clear?: boolean }} [options]
 * @returns {Promise<boolean>}
 */
async function postTMTRules(client, { clear = false } = {}) {
  try {
    const { TMT_GUILD_ID, TMT_RULES_CHANNEL_ID, TMT_AUTOMOD_RULES_CHANNEL_ID } = config;
    const guild = await client.guilds.fetch(TMT_GUILD_ID);
    const rulesChannel = await guild.channels.fetch(TMT_RULES_CHANNEL_ID);
    const automodChannel = await guild.channels.fetch(
      TMT_AUTOMOD_RULES_CHANNEL_ID
    );

    if (clear) {
      console.log("🧹 Kanallar temizleniyor...");
      await clearChannel(rulesChannel);
      await clearChannel(automodChannel);
    }

    console.log("📤 Sunucu kuralları gönderiliyor...");
    await postServerRules(rulesChannel);

    console.log("📤 Otomod kuralları gönderiliyor...");
    await postAutomodRules(automodChannel);

    console.log("🛠️ TMT Otomatik Moderasyon sistemleri doğrulanıyor...");
    await ensureTMTAutoMod(client);

    console.log("✅ TMT sunucu kuralları başarıyla gönderildi.");
    return true;
  } catch (error) {
    console.error("❌ TMT kuralları gönderilirken hata:", error);
    return false;
  }
}

// ─── Exports ──────────────────────────────────────────────────────────────────

// Kanallarda olması gereken mesaj sayıları (başlık + kurallar + kapanış)
const RULES_MESSAGE_COUNTS = { rules: SERVER_RULES.length + 2, automod: AUTOMOD_RULES.length + 1 };

module.exports = {
  RULES_MESSAGE_COUNTS,
  syncAutomodRulesInPlace,
  postTMTRules,
  postServerRules,
  postAutomodRules,
}; 