'use strict';

/**
 * | TMT | Akademi (1586392436115111968) — Otomatik Birleşik Kurulum & İçerik Servisi.
 *
 * Subay Akademisi + Harp Akademisi + İdari Kurul işlevlerini tek çatı altında toplar.
 * Sentara sunucuya eklendiğinde (guildCreate) veya açılışta (init) yalnızca BOŞ olan
 * bilgi/yürürlük kanallarını doldurur ve eksik İdari Kurul/Tabur/Sınav kanallarını oluşturur.
 */

const { ChannelType, PermissionFlagsBits } = require('discord.js');

const AKADEMI_GUILD_ID = '1586392436115111968';

const WIKI = {
  subay: 'https://tmt.my.to/ozel-wiki/tmt-subay-akademisi-rehberi',
  stajyer: 'https://tmt.my.to/ozel-wiki/tmt-stajyer-subay-sistemi',
  mevzuat: 'https://tmt.my.to/ozel-wiki/tmt-akademi-idari-kurul-mevzuat',
  general: 'https://tmt.my.to/ozel-wiki/tmt-harp-akademisi-general-kilavuzu',
  asiz: 'https://tmt.my.to/ozel-wiki/tmt-askeri-inzibat-egitim-rehberi',
};

// Mevcut boş kanallar (ID eşleşmeli — yalnızca içi boşsa gönderir, asla tekrar atmaz)
const EXISTING_CHANNEL_CONTENT = {
  '1586392438145286286': [ // ❔┃doğrulanma-yardım
    `## 📥 | TMT | Akademi — Hesap Doğrulama Kılavuzu\n\n` +
    `**| TMT | Akademi** sunucusuna hoş geldiniz. Rütbe rollerinizin ve tabur/birim erişimlerinizin tanımlanması için:\n\n` +
    `1. <#1586392438145286287> kanalında **Sentara / RoWifi** doğrulamasını tamamlayın (\`/dogrula\` veya doğrulama butonu).\n` +
    `2. Doğrulama sonrası Roblox rütbeniz (**OF-1/A Asteğmen+**, **OF-6+ General**, **Genelkurmay / YAŞ / YK**) otomatik senkronize edilir.\n` +
    `3. Rolünüz eksik kalırsa **İsim + Roblox Kullanıcı Adı + Rütbe** bilgisiyle yetkiliye bildirin (**gece geç saatlerde üst komuta etiketlenmez**).\n\n` +
    `📚 **Resmî TMT Akademi Wiki:** ${WIKI.mevzuat}`,
  ],
  '1586392438145286289': [ // ♾️┃1881-193∞
    `## 🇹🇷 Mustafa Kemal Atatürk (1881 – 193∞)\n\n` +
    `> *“Zafer, 'zafer benimdir' diyebilenindir. Başarı ise 'başaracağım' diye başlayarak sonunda 'başardım' diyebilenindir.”*\n` +
    `> *“Ordular, ilk hedefiniz Akdeniz’dir. İleri!”*\n\n` +
    `**Türk Askerî Topluluğu (TMT) Akademisi**, Gazi Mustafa Kemal Atatürk’ün ilke, disiplin ve akılcı liderlik mirası ışığında; liyakatli, saygılı ve örnek subay ile generaller yetiştirmek üzere faaliyet gösterir.\n\n` +
    `🇹🇷 **Ne Mutlu Türk’üm Diyene!**`,
  ],
  '1586392438145286290': [ // 📔┃anayasa
    `## 📔 | TMT | Akademi & İdari Kurul — Resmî Anayasa\n\n` +
    `**1. Gizlilik İlkesi:** Akademi ve İdari Kurul’a ait dokümanlar, raporlar, toplantı kayıtları ve iç yazışmalar yetkisiz kişi veya rakip kamplarla paylaşılamaz. İhlali kalıcı ihraç ve kara liste sebebidir.\n` +
    `**2. Emir-Komuta Zinciri:** Tüm talep, izin ve şikâyetler sırasıyla en yakın üst rütbeye iletilir; kademe atlamak yasaktır.\n` +
    `**3. Türkçe Dil Bilgisi:** Tüm Subay, General ve Kurmaylar oyun içi ve resmî kanallarda yazım ve noktalama kurallarına uymak zorundadır.\n` +
    `**4. Aidiyet & Sunucu Etiketi:** Akademi ve General kadrosundaki personeller başka askerî/polis kampların etiketini (tag) taşıyamaz; yalnızca **TMT** etiketi kullanılır.\n` +
    `**5. Adalet & Liyakat:** Terfi, atama, madalya ve cezalar yalnızca kanıtlı log ve performans kayıtlarına dayanır; kayırma/torpil kesinlikle yasaktır.\n` +
    `**6. Sayım & Aktiflik:** Geçerli inaktiflik izni olmadan haftalık sayımda **0 log** ile kalan personellere tenzil (RD) uygulanır.\n` +
    `**7. Gece Etiket Yasağı:** Acil güvenlik krizi haricinde gece geç saatlerde üst komuta/yönetim etiketlenmez.\n\n` +
    `📖 **Tam Mevzuat (6 Sekmeli TMT Wiki):** ${WIKI.mevzuat}`,
  ],
  '1586392438145286291': [ // ❓┃akademi̇-hakkında
    `## ❓ | TMT | Akademi — Birleşik Kurumsal Yapı Hakkında\n\n` +
    `**| TMT | Akademi**, daha önce ayrı yürütülen **Subay Akademisi**, **Harp Akademisi** ve **İdari Kurul** işlevlerini tek, disiplinli ve elit bir komuta merkezinde birleştirir:\n\n` +
    `• **🎓 Subay Akademisi (OF-1/A – OF-5):** Stajyer Subay (Asteğmen) oryantasyonu, Bilgi / Dil Bilgisi / Fiziksel eğitimler ve subay denetimleri.\n` +
    `• **⚔️ Harp Akademisi (OF-6 – OF-9):** General yetiştirme, **Birleşik Komuta Kolları (EDOK & DLK)**, Patrol/Etkinlik yönetimi ve Genelkurmay staj eğitimi.\n` +
    `• **🏛️ Genelkurmay & Akademi Komuta Heyeti (GK – GKB – YAŞ):** Genel Branş Denetimleri (GBD), gizli general denetimleri, haftalık sayımlar, disiplin tutanakları ve madalya takdirleri.\n\n` +
    `### 📚 Tüm Çok Sekmeli Resmî TMT Wiki Rehberleri\n` +
    `• **Subay Akademisi Rehberi (5 Sekme):** ${WIKI.subay}\n` +
    `• **Stajyer Subay (Asteğmen) Sistemi (3 Sekme):** ${WIKI.stajyer}\n` +
    `• **Anayasa, Hitap, Terfi & Ceza Kanunu (6 Sekme):** ${WIKI.mevzuat}\n` +
    `• **Harp Akademisi & General Kılavuzu (5 Sekme):** ${WIKI.general}`,
  ],
  '1586392438145286292': [ // 🪖┃hitap-sistemi
    `## 🪖 | TMT | Resmî Askerî Hitap & Tekmil Sistemi\n\n` +
    `• **OR-1/A – OR-9 (Er & Astsubay):** Rütbe adı / “Asker” / “Personel”\n` +
    `• **OF-1/A Asteğmen – OF-5 Albay (Subay / MR):** **“Komutanım”** *(veya “[Rütbe]im”)*\n` +
    `• **OF-6 Tuğgeneral – OF-9 Orgeneral (General / HR):** **“Paşam”** veya **“Sayın Generalim”**\n` +
    `• **Genelkurmay / GKB / YAŞ (HC):** **“Paşam”** / **“Sayın Genelkurmay Başkanım”**\n` +
    `• **Yönetim Kurulu (YK / YKBY / YKB):** **“Paşam”** / **“Sayın Yönetim Kurulu Başkanım”**\n` +
    `• **OF-10 Mareşal:** **“Mareşalim”** / **“Paşam”**\n\n` +
    `### 🫡 Standart Tekmil Formatı\n` +
    `\`\`\`\n[Rütbe] [İsim], [Branş/Birim], Emredin [Komutanım / Paşam]!\n\`\`\`\n` +
    `*Not:* Denetimlerde tekmil \`/w\` ile verilir. Denetim hostu sizden alt rütbedeyse tekmil zorunluluğu yoktur.\n\n` +
    `📖 **Detaylı Tablo:** ${WIKI.mevzuat}`,
  ],
  '1586392438145286293': [ // ◾┃kara-liste
    `## ◾ | TMT | Akademi & İdari Kurul — Resmî Kara Liste\n\n` +
    `Bu kanal, ağır disiplin ihlali, yetki istismarı (abuse), doküman sızıntısı veya orduya zarar verici örgütlenme (**X-3 / Y-1 / Y-2 / Y-3**) nedeniyle Akademi ve İdari Kurul’dan kalıcı olarak men edilen kişilerin resmî sicil kaydıdır.\n\n` +
    `**Kayıt Formatı (Yalnızca GKB / YAŞ / YK):**\n` +
    `\`\`\`\n• Discord / Roblox:\n• Eski Rütbe:\n• İhlal Kodu (X-3 / Y-1..Y-3):\n• Gerekçe & Kanıt:\n• Karar Makamı & Tarih:\n\`\`\`\n` +
    `⚠️ *Kara listedeki şahıslar hiçbir koşulda Subay, General veya Akademi görevlisi olamaz.*`,
  ],
  '1586392438405341294': [ // 📖┃terfi-sistemi
    `## 📖 | TMT | Birleşik Terfi & Komuta Kolları (EDOK / DLK) Sistemi\n\n` +
    `### 1. Subay Kademesi (OF-1/A → OF-5)\n` +
    `• Subay alımını geçen adaylar **Stajyer Subay (OF-1/A Asteğmen)** eğitimini tamamlayarak göreve başlar.\n` +
    `• Haftalık düzenli eğitim logu, aktiflik, sıfır ceza sicili ve Denetleme puanıyla **OF-5 Albay** rütbesine kadar yükselirler.\n` +
    `• OF-5 Albay rütbesinde üstün başarı gösterenler **General Geçiş Sınavı** ile Harp Akademisi’ne alınır.\n\n` +
    `### 2. General Komuta Kolları (Eski 4 Tabur Sistemi Kaldırıldı)\n` +
    `Tüm OF-6 – OF-9 Generaller tek çatı altında **2 aktif Komuta Kolu** bünyesinde görev yapar:\n` +
    `• **🎓 Eğitim ve Doktrin Komutanlığı (EDOK):** Subay/Asteğmen eğitimleri, Patrol / Doğru-Yanlış / Sword moral etkinlikleri ve Rehber etkinlikleri.\n` +
    `• **🔍 Denetim ve Liyakat Komutanlığı (DLK):** Subay eğitim denetimleri (puanlama), Genel Branş Denetimleri (GBD), gizli/açık gözetim, sayım ve disiplin tutanakları.\n\n` +
    `### 3. Rütbe Bazlı Görev & Genelkurmay (GK) Yükselme Şartı\n` +
    `• **OF-6 & OF-7 (Saha Generalleri):** Haftalık en az 1 etkinlik/patrol + 1 yerel saat ve kronometreli aktiflik raporu.\n` +
    `• **OF-8 & OF-9 (Kıdemli Komuta):** GBD Co-Hostluğu, subay eğitim denetimi ve haftalık görev performansıyla **Akademi Komuta Heyeti** tarafından terfi değerlendirmesine alınır.\n` +
    `• **OF-9 → Genelkurmay (GK):** Uygun görülen OF-9’lar **1 haftalık Genelkurmay Stajı** sonrası **Genelkurmay Atama Töreni** ile göreve başlar *(azami 15 aktif GK kotası)*.\n\n` +
    `📖 **Tam Terfi & Komuta Kolları Kılavuzu:** ${WIKI.mevzuat}`,
  ],
  '1586392438405341295': [ // 📚┃eğitim-kitapçığı
    `## 📚 | TMT | Akademi — Resmî Çok Sekmeli Eğitim Kitaplıkları\n\n` +
    `TMT’nin tüm eğitim müfredatı, sekmeli Google Docs düzeninde **TMT Wiki** üzerinde her an güncel ve erişilebilir olarak yayımlanmıştır:\n\n` +
    `📘 **1. Subay Akademisi Kapsamlı Eğitim Rehberi (5 Sekme)**\n` +
    `*(Prosedür • Ordu/Departmanlar • Dil Bilgisi • 16 Formasyon & Dönmeler • 10 Vaka Senaryosu)*\n${WIKI.subay}\n\n` +
    `🎓 **2. Stajyer Subay (Asteğmen) Eğitim Sistemi (3 Sekme)**\n` +
    `*(Görevler • Admin Komutları :bring/:to/:n/:pm/:h/:track • Mülakat & Mezuniyet)*\n${WIKI.stajyer}\n\n` +
    `⚔️ **3. Harp Akademisi & General Kılavuzu (5 Sekme)**\n` +
    `*(OF-6–YAŞ Görevleri • Genel Branş Denetimi • Patrol/Etkinlik • Giyim/Yaklaşım • GK Stajı)*\n${WIKI.general}\n\n` +
    `🏛️ **4. Akademi Resmî Mevzuatı (6 Sekme)**\n` +
    `*(Anayasa • Hitap/Tekmil • Terfi & Komuta Kolları • Ceza Kanunu • Yürürlükler • Madalyalar)*\n${WIKI.mevzuat}\n\n` +
    `🛡️ **5. Askerî İnzibat Resmî Eğitim Rehberi (4 Sekme)**\n${WIKI.asiz}`,
  ],
  '1586392438405341296': [ // 📅┃alım-takvimi
    `## 📅 | TMT | Haftalık Akademi, Denetim ve Sayım Takvimi\n\n` +
    `• **Genel Branş Denetimleri (GBD):** Her gün yalnızca **16.00 – 20.00** saatleri arasında (Genelkurmay+ hostluğunda). **Denetim, alımlardan önceliklidir.**\n` +
    `• **Subay & Stajyer Subay Eğitimleri:** Hafta içi ve hafta sonu izinli saatlerde (en az 1 saat / 5 dk önceden duyuru ile).\n` +
    `• **Patrol & Moral Etkinlikleri (Doğru-Yanlış / Sword):** İzin alınarak gün içi aktif saatlerde.\n` +
    `• **Haftalık Sayım & Performans Değerlendirmesi:** Her **Cuma** akşamı log kontrolleri tamamlanır; 0 log + izinsiz inaktiflere RD uygulanır.\n` +
    `• **Subay / General Alımları:** Yönetim Kurulu ve Akademi Başkanlığı tarafından <#1586392438728167490> kanalından ilan edilir.`,
  ],
  '1586392438405341297': [ // ❓┃eğitim-nasıl-yapılır
    `## ❓ Eğitim Nasıl Yapılır? — 5 Adımlı Resmî Host Rehberi\n\n` +
    `**1. İzin Al:** İlgili izin kanalından eğitim türü, saat ve sunucu türünü belirterek yetkili onayı al.\n` +
    `**2. Duyuru Geç:** Onay sonrası duyuru kanalından resmî şablonla duyuru at ve en az 5 dakika toplanma süresi tanı.\n` +
    `**3. Açılış Konuşması:** Kendini tanıt, hitap ve **K.İ. (Konuşma İzni)** kurallarını hatırlat; AFK ve troll yasağını belirt.\n` +
    `**4. Müfredatı Uygula:** Doküman dışına çıkmadan teorik anlatım + pratik (dönmeler/formasyonlar/senaryolar) yaptır.\n` +
    `**5. Wedge & Rapor:** Bitişte tüm katılımcılarla **Wedge** düzeninde **yerel saat görünür** SS al ve en geç 15 dk içinde rapor kanalına gir.\n\n` +
    `📖 **Tam Eğitim Rehberi:** ${WIKI.subay}`,
  ],
  '1586392438405341298': [ // ❓┃eğitim-logs-nasıl-bakılır
    `## ❓ Eğitim ve Aktiflik Logları Nasıl Kontrol Edilir?\n\n` +
    `Denetleme ve Tabur yetkilileri gelen her logu şu **4 zorunlu kritere** göre onaylar veya reddeder:\n\n` +
    `✅ **1. Format Eksiksizliği:** İsim, Rütbe, Tür, Süre / Katılımcılar, Geçenler ve Etiket alanları tam olmalıdır.\n` +
    `✅ **2. Yerel Saat & Kronometre Kanıtı:** Aktiflik ve eğitim ekran görüntülerinde **yerel saat (ve aktiflikte kronometre)** açıkça görünmelidir.\n` +
    `✅ **3. Süre & Kalite:** Aşırı kısa, eksik aşamalı veya eski/tekrar yüklenmiş ekran görüntüsü içeren loglar **REDDEDİLİR**.\n` +
    `✅ **4. Onay / Red İşaretlemesi:** Geçerli loglara onay tepkisi bırakılır; reddedilen logun altına net eksiklik sebebi yazılır.`,
  ],
  '1586392438405341300': [ // ⛔┃akademi-ceza-kanunu
    `## ⛔ | TMT | Akademi & General Ceza Kanunu\n\n` +
    `*Bu tablo Genelkurmay Başkanlığı ve Yönetim Kurulu onayıyla yürürlüktedir; yetkisiz değişiklik yapılamaz.*\n\n` +
    `**A Grubu — Dil Bilgisi İhlalleri**\n` +
    `• \`A-1\` Bilgi eksikliği → **Uyarı + 150 GJ**\n` +
    `• \`A-2\` Kasıtlı tekrar → **1 Tutanak**\n` +
    `• \`A-3\` Bilinçli & rahatsız edici → **Akademi’de Yeniden Eğitim**\n\n` +
    `**B Grubu — Uygunsuz Davranış**\n` +
    `• \`B-1\` Bilgi eksikliği → **Uyarı + 450 GJ**\n` +
    `• \`B-2\` Bilinçli ihlal → **2 Tutanak + Yeniden Eğitim**\n` +
    `• \`B-3\` Bilinçli & rahatsız edici → **Tenzil (Demote)**\n\n` +
    `**C Grubu — Saygısızlık & Komut İhlali**\n` +
    `• \`C-1\` Hakaret & saygısızlık → **2 Tutanak + 900 GJ**\n` +
    `• \`C-2\` Yanlış/yetkisiz komut → **Yeniden Eğitim + 1 Tutanak**\n` +
    `• \`C-3\` Tehdit / ağır disiplinsizlik → **2x Tenzil**\n\n` +
    `**X & Y Grubu — Ağır Suçlar**\n` +
    `• \`X-1\` Sistem açığı → **3x Tenzil** | \`X-2\` Yetki kötüye kullanımı → **İhraç** | \`X-3\` İllegal/Sızıntı → **Kalıcı İhraç**\n` +
    `• \`Y-1 / Y-2 / Y-3\` Abuse veya zararlı örgütlenme → **Kalıcı İhraç + Kara Liste (+ Ban)**\n\n` +
    `📖 **Detaylı Ceza Kanunu:** ${WIKI.mevzuat}`,
  ],
  '1586392438405341301': [ // 🌐┃inaktiflik-yürürlüğü
    `## 🌐 | TMT | İnaktiflik Yürürlüğü\n\n` +
    `• İnaktiflik izni **en fazla ayda 1 kez** alınabilir ve izinli personel **tenzil edilemez**.\n` +
    `• **1 haftayı aşan** taleplerde Genelkurmay Başkanlık Heyeti / Akademi Yönetimi etiketlenir.\n` +
    `• İzinliyken oyunda aktif görülen personel hakkında disiplin işlemi uygulanır.\n\n` +
    `**Azami İzin Süreleri:**\n` +
    `• **Ailesel Sorunlar:** 3 – 10 Gün\n` +
    `• **Kişisel Sorunlar:** 3 – 7 Gün\n` +
    `• **Hastalık / Sağlık:** 3 – 7 Gün\n` +
    `• **Tatil / Seyahat:** 3 – 14 Gün\n\n` +
    `**FORMAT:**\n\`\`\`\nİsim:\nRütbe / Komuta Kolu (EDOK-DLK):\nGidiş Tarihi:\nGeliş Tarihi:\nSebep:\nEtiket: @Genelkurmay Başkanlığı\n\`\`\``,
  ],
  '1586392438405341302': [ // 👴🏻┃emeklilik-yürürlüğü
    `## 👴🏻 | TMT | Emeklilik Yürürlüğü\n\n` +
    `• Disiplin suçu, açık soruşturma veya kara liste kaydı bulunmayan **OF-1/A+ Subay ve General** personeller onurlu hizmetlerinin ardından emeklilik talebinde bulunabilir.\n` +
    `• Emeklilik onaylandığında aktif komuta, tabur ve admin yetkileri devredilir; **Emekli Personel** onursal statüsü verilir.\n` +
    `• Emekli personeller topluluk içi saygınlığını korumakla yükümlüdür; rakip kamplara zararlı geçiş hâlinde onursal statü iptal edilir.`,
  ],
  '1586392438405341303': [ // 🌀┃geri-dönüş-yürürlüğü
    `## 🌀 | TMT | Geri Dönüş Yürürlüğü\n\n` +
    `• Onurlu emeklilik veya izinli ayrılık sonrasında aktif göreve dönmek isteyen personeller Akademi Yönetimine başvurur.\n` +
    `• Sicil ve kadro değerlendirmesi sonucunda eski rütbesinin **1–2 kademe altından** (gerekirse kısa oryantasyon sınavı ile) yeniden görevlendirilir.\n` +
    `• Disiplin ihracı veya izinsiz terk edenler geri dönüş kapsamına alınmaz.`,
  ],
  '1586392438728167484': [ // 📛┃ban-dönüş-yürürlüğü
    `## 📛 | TMT | Ban Dönüş Yürürlüğü\n\n` +
    `• TMT Ban Affı Kurulu tarafından affedilen kullanıcılar eski Subay/General rütbelerine doğrudan dönemez.\n` +
    `• Temel rütbeden başlayarak deneme süresi boyunca temiz sicil, düzenli aktiflik ve tam disiplin sergilemek zorundadır.\n` +
    `• **Y-1 / Y-2 / Y-3** (Abuse, ağır ihanet, örgütlenme) suçlarından yasaklananlar Ban Dönüş kapsamı dışındadır.`,
  ],
};

// Eksik İdari Kurul / Tabur / Sınav Kategorileri ve Kanalları
const UNIFIED_CATEGORIES = [
  {
    name: '🎓・STAJYER SUBAY & SINAV',
    channels: [
      {
        name: '🎓┃stajyer-subay-eğitim',
        match: /stajyer-subay/i,
        msg: `## 🎓 Stajyer Subay (OF-1/A Asteğmen) Eğitim Merkezi\n\nYeni atanan tüm Asteğmenler göreve başlamadan önce Stajyer Subay eğitimini tamamlamak zorundadır.\n\n📖 **Resmî 3 Sekmeli Eğitim Sistemi:** ${WIKI.stajyer}\n\n**Eğitim Talep Formatı:**\n\`\`\`\nİsim (Roblox):\nRütbe: OF-1/A Asteğmen\nMüsait Saatler:\nEtiket: @Akademi Eğitmeni\n\`\`\``,
      },
      {
        name: '💂┃general-geçiş-sınavı',
        match: /general-geçiş|sınav/i,
        msg: `## 💂 General Geçiş Sınavı (OF-5 Albay → OF-6 Tuğgeneral)\n\nOF-5 Albay rütbesinde yüksek aktiflik, temiz disiplin sicili ve örnek liderlik sergileyen subaylar bu kanaldan ilan edilen **General Geçiş Sınavı** ile Harp Akademisi’ne geçer.\n\n📖 **Harp Akademisi & General Kılavuzu:** ${WIKI.general}`,
      },
      {
        name: '📝┃eğitim-izin',
        match: /^.*eğitim-izin$/i,
        msg: `## 📝 Eğitim İzin Kanalı\n\n**FORMAT:**\n\`\`\`\nİsim:\nRütbe:\nEğitim Türü (Bilgi / Dil Bilgisi / Genel / Stajyer Subay):\nSaat:\nSunucu (Ana / Özel):\nEtiket: @Akademi Yönetimi\n\`\`\``,
      },
      {
        name: '📋┃eğitim-rapor',
        match: /^.*eğitim-rapor$/i,
        msg: `## 📋 Eğitim Rapor Kanalı\n\n**FORMAT:**\n\`\`\`\nHost:\nRütbe:\nEğitim Türü:\nKatılımcılar:\nGeçenler:\nSS (Yerel saat + Wedge):\nEtiket: @Akademi Denetleme\n\`\`\``,
      },
    ],
  },
  {
    name: '⚔️・AKADEMİ & DENETİM',
    restricted: true,
    channels: [
      {
        name: '🔍┃denetim-izin',
        match: /denetim-izin/i,
        msg: `## 🔍 Genel Branş Denetimi (GBD) İzin Kanalı\n\n⚠️ Denetimler yalnızca **16.00 – 20.00** arası ve **Genelkurmay+** hostluğunda yapılır. **Denetim, alımlardan önceliklidir.**\n\n**FORMAT:**\n\`\`\`\nİsim:\nRütbe / Komuta Kolu:\nDenetim Saati (16.00–20.00):\nCo-Host(lar):\nEtiket: @Genelkurmay Başkanlığı\n\`\`\``,
      },
      {
        name: '📊┃gbd-denetim-rapor',
        match: /gbd-denetim-rapor|denetim-rapor/i,
        msg: `## 📊 Genel Branş Denetimi (GBD) Rapor Kanalı\n\n📖 **Tam GBD Protokolü:** ${WIKI.general}\n\n**FORMAT:**\n\`\`\`\nDenetim Hostu:\nCo-Host(lar):\nToplam Personel:\n\nBranş Mevcutları & İstek/Şikâyet:\n• AS.İZ:\n• ÖKK:\n• HKK:\n• KKK:\n• JGK:\n• Hudut Müfettişleri:\n• TSK:\n\nSS (Liderler Wedge):\nEtiket: @Genelkurmay Başkanlığı @Yüksek Askerî Şûra\n\`\`\``,
      },
      {
        name: '🚓┃etkinlik-patrol-izin',
        match: /etkinlik.*izin|patrol-izin/i,
        msg: `## 🚓 Patrol & Moral Etkinliği İzin Kanalı\n\n📖 **Patrol / Doğru-Yanlış / Sword Rehberi:** ${WIKI.general}\n\n**FORMAT:**\n\`\`\`\nİsim:\nRütbe / Komuta Kolu (EDOK-DLK):\nEtkinlik Türü (Patrol / Doğru-Yanlış / Sword):\nTarih & Saat:\nSunucu:\nEtiket: @EDOK Başkanlığı @Genelkurmay Başkanlığı\n\`\`\``,
      },
      {
        name: '📋┃general-listesi',
        match: /general-listesi/i,
        msg: `## 📋 TMT Güncel General & Kurmay Kadrosu\n\nBu kanal her hafta Cuma günü **Akademi Yönetimi** tarafından güncellenir.\n\n• **Saha Generalleri:** OF-6 Tuğgeneral & OF-7 Tümgeneral *(EDOK / DLK)*\n• **Kıdemli Komuta:** OF-8 Korgeneral & OF-9 Orgeneral *(EDOK / DLK)*\n• **Genelkurmay Tümeni:** GK *(Azami 15 Kota)*`,
      },
      {
        name: '🏅┃madalya-rehberi',
        match: /madalya-rehberi/i,
        msg: `## 🏅 İdari Kurul & Akademi Madalya Rehberi\n\n• **Kurul Üstün Onur Belgesi** *(En prestijli nişan — Lider & YK)*\n• **Üstün Hizmet Madalyası** *(Disiplinli ve örnek generaller)*\n• **Kurul Gelişim Madalyası** *(Kuruma yön veren liderler)*\n• **Takdir Nişanı** *(Övgü toplayan icraatlar)*\n• **Generallik Liyakat Nişanı** *(Generalliğe tam yetkinlik)*\n• **Sadakat Madalyası** *(Kesintisiz sadık hizmet)*\n• **Aktiflik Madalyası** *(Düzenli rapor & yüksek aktiflik)*\n• **Eğitim Denetim Madalyası** *(Düzenli eğitim denetimi)*\n\n📖 **Detaylar:** ${WIKI.mevzuat}`,
      },
      {
        name: '⚖️┃disiplin-karar-tutanağı',
        match: /disiplin-karar|ceza-rapor-tutum/i,
        msg: `## ⚖️ Resmî Disiplin Karar Tutanağı\n\n**FORMAT:**\n\`\`\`\nDİSİPLİN KARAR TUTANAĞI\n- Personel:\n- Rütbe / Komuta Kolu:\n- İhlal Kodu (A/B/C/X/Y):\n- Savunma:\n- Verilen Ceza:\n- Karar Tarihi:\n- Karar Makamı:\nDurum: Karar Tebliğ Edildi\n\`\`\``,
      },
    ],
  },
  {
    name: '🏛️・KOMUTA KOLLARI & GÖREV SİSTEMİ',
    restricted: true,
    channels: [
      {
        name: '📌┃komuta-kolları-sistemi',
        match: /komuta-kollar|tabur-bilgilendirme/i,
        msg: `## 📌 Birleşik Komuta Kolları Sistemi (Eski 4 Tabur Yerine)\n\nEski 4 Tabur yapılanması kaldırılmış, tüm OF-6 – OF-9 Generaller tek çatı altında **2 aktif Komuta Kolu**na bağlanmıştır:\n\n` +
          `• **🎓 Eğitim ve Doktrin Komutanlığı (EDOK):** Subay/Asteğmen eğitimleri, Patrol / Doğru-Yanlış / Sword etkinlikleri, Rehber etkinlikleri.\n` +
          `• **🔍 Denetim ve Liyakat Komutanlığı (DLK):** Subay eğitim denetimleri, Genel Branş Denetimleri (GBD), gizli/açık gözetim, sayım ve disiplin.\n\n` +
          `**Haftalık Görev Standardı:** Her General haftada en az **1 etkinlik/eğitim** ve **1 yerel saat + kronometreli aktiflik raporu** girmekle yükümlüdür. Terfi/tenzil kararları doğrudan **Akademi Komuta Heyeti** tarafından haftalık performans kayıtlarına göre verilir.\n\n` +
          `📖 **Tam Rehber:** ${WIKI.mevzuat}`,
      },
      {
        name: '📝┃general-aktiflik-rapor',
        match: /general-aktiflik|tabur-aktiflik|aktiflik-rapor/i,
        msg: `## 📝 General Aktiflik Rapor Kanalı\n\n⚠️ Ekran görüntüsünde **yerel saat ve kronometre** bulunması zorunludur.\n\n**FORMAT:**\n\`\`\`\nİsim:\nRütbe / Komuta Kolu (EDOK-DLK):\nİcraatlerim:\nSüre:\nSS (Yerel saat + kronometre):\nEtiket: @EDOK / @DLK Başkanlığı\n\`\`\``,
      },
      {
        name: '🎯┃eğitim-denetleme-rapor',
        match: /eğitim-denetleme/i,
        msg: `## 🎯 Subay Eğitim Denetleme Raporu (OF-8 / OF-9 / GK)\n\n**FORMAT:**\n\`\`\`\nDenetleyen:\nRütbe / Komuta Kolu:\nDenetlenen Subay:\nSubayın Rütbesi:\nGenel Değerlendirme:\nPuan (10 üzerinden):\nSS:\nEtiket: @DLK Başkanlığı @Genelkurmay Başkanlığı\n\`\`\``,
      },
      {
        name: '🕵️┃gizli-denetleme-rapor',
        match: /gizli-denetleme|denetleme-rapor/i,
        msg: `## 🕵️ Genelkurmay Gizli General Denetleme Raporu\n\n**FORMAT:**\n\`\`\`\nDenetleyen (GK+):\nDenetlenen General:\nRütbe / Komuta Kolu:\nTarih & Saat:\nGözlemlenen Eylemler:\nSS / Video Kanıtı:\nEtiket: @Genelkurmay Başkanı\n\`\`\``,
      },
    ],
  },
];

let running = false;

/**
 * Denetim/tabur kanalları @everyone'a kapalı açılır; yetkili rolleri sunucu yönetimi ekler.
 * Bot kendi izniyle kalır, yoksa kapattığı kanala içerik gönderemez.
 */
function restrictedOverwrites(guild, client) {
  const { ViewChannel, SendMessages, ReadMessageHistory } = PermissionFlagsBits;
  return [
    { id: guild.id, deny: [ViewChannel] },
    { id: client.user.id, allow: [ViewChannel, SendMessages, ReadMessageHistory] },
  ];
}

async function sendIfEmpty(ch, messages) {
  if (!ch || !ch.isTextBased?.()) return false;
  const existing = await ch.messages.fetch({ limit: 3 }).catch(() => null);
  if (!existing || existing.size > 0) return false;
  for (const content of messages) {
    await ch.send({ content, allowedMentions: { parse: [] } });
  }
  return true;
}

async function bootstrapAkademi(client) {
  if (running || !client) return { skipped: true };
  const guild = client.guilds.cache.get(AKADEMI_GUILD_ID) || await client.guilds.fetch(AKADEMI_GUILD_ID).catch(() => null);
  if (!guild) return { notInGuild: true };

  running = true;
  let populated = 0;
  let created = 0;
  try {
    const allChannels = await guild.channels.fetch().catch(() => guild.channels.cache);

    // 1) Mevcut boş 16 kanalı doldur
    for (const [cid, msgs] of Object.entries(EXISTING_CHANNEL_CONTENT)) {
      const ch = allChannels.get(cid);
      if (ch) {
        const did = await sendIfEmpty(ch, msgs).catch(() => false);
        if (did) populated++;
      }
    }

    // 2) Eksik birleşik İdari Kurul / Tabur / Sınav kategorilerini ve kanallarını oluştur
    // discord.js tanımadığı kanal türlerini null döndürür; aramalarda çökmemesi için ayıkla
    const fetched = await guild.channels.fetch().catch(() => guild.channels.cache);
    const freshChannels = new Map([...fetched].filter(([, c]) => c));
    // Arşivdeki eski kanallar eşleşme sayılmaz; içerik arşive yazılmasın
    const inArchive = (c) => /arş[iİ]v/i.test(freshChannels.get(c.parentId)?.name || '');
    for (const catSpec of UNIFIED_CATEGORIES) {
      const privacy = catSpec.restricted ? { permissionOverwrites: restrictedOverwrites(guild, client) } : {};
      let cat = [...freshChannels.values()].find(
        (c) => c.type === ChannelType.GuildCategory && c.name.toLowerCase().includes(catSpec.name.split('・')[1].toLowerCase().slice(0, 10)),
      );
      if (!cat) {
        cat = await guild.channels.create({
          name: catSpec.name,
          type: ChannelType.GuildCategory,
          ...privacy,
          reason: 'TMT Akademi + İdari Kurul birleşik kurulumu',
        }).catch(() => null);
      }
      if (!cat) continue;

      for (const chSpec of catSpec.channels) {
        let ch = [...freshChannels.values()].find(
          (c) => c.type === ChannelType.GuildText && !inArchive(c) && chSpec.match.test(c.name),
        );
        if (!ch) {
          ch = await guild.channels.create({
            name: chSpec.name,
            type: ChannelType.GuildText,
            parent: cat.id,
            ...privacy,
            reason: 'TMT Akademi + İdari Kurul birleşik kurulumu',
          }).catch(() => null);
          if (ch) created++;
        }
        if (ch) {
          const did = await sendIfEmpty(ch, [chSpec.msg]).catch(() => false);
          if (did) populated++;
        }
      }
    }

    // 3) #personel-duyuru kanalına tek seferlik birleşik açılış bildirimi (Sentara daha önce atmadıysa)
    const annCh = allChannels.get('1586392438728167486');
    if (annCh?.isTextBased?.()) {
      const recent = await annCh.messages.fetch({ limit: 15 }).catch(() => null);
      const already = recent && [...recent.values()].some((m) => m.author?.id === client.user?.id && /Birleşik Sistem/i.test(m.content || ''));
      if (!already) {
        await annCh.send({
          content:
            `## 🏛️ | TMT | Akademi — Birleşik Sistem & Komuta Kolları Aktif!\n\n` +
            `Subay Akademisi ve Harp Akademisi tüm mevzuat, **Birleşik Komuta Kolları (EDOK & DLK)**, Genel Branş Denetimi (GBD) ve eğitim müfredatıyla **tek çatı altında** bu sunucuda birleştirilmiştir. *(Eski 4 Tabur sistemi kaldırılmıştır.)*\n\n` +
            `📚 **Çok Sekmeli Resmî TMT Özel Wiki Kütüphanesi:**\n` +
            `• **Subay Akademisi Rehberi:** ${WIKI.subay}\n` +
            `• **Stajyer Subay Sistemi:** ${WIKI.stajyer}\n` +
            `• **Anayasa, Hitap, Terfi & Ceza Kanunu:** ${WIKI.mevzuat}\n` +
            `• **Harp Akademisi & General Kılavuzu:** ${WIKI.general}`,
          allowedMentions: { parse: [] },
        }).catch(() => {});
      }
    }

    console.log(`[TMTAkademiSetup] ✅ Tamamlandı: ${populated} kanal dolduruldu, ${created} yeni kanal oluşturuldu.`);
    return { ok: true, populated, created };
  } finally {
    running = false;
  }
}

function init(client) {
  if (!client) return;
  setTimeout(() => bootstrapAkademi(client).catch((e) => console.warn('[TMTAkademiSetup] boot:', e.message)), 18000);
  client.on('guildCreate', (guild) => {
    if (guild.id === AKADEMI_GUILD_ID) {
      setTimeout(() => bootstrapAkademi(client).catch((e) => console.warn('[TMTAkademiSetup] join:', e.message)), 4000);
    }
  });
}

module.exports = {
  AKADEMI_GUILD_ID,
  bootstrapAkademi,
  init,
};
