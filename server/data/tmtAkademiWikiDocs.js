'use strict';

/**
 * TMT Akademi & İdari Kurul — Çok Sekmeli (Google Docs Stili) Resmî Wiki Dokümanları.
 *
 * Tüm içerikler %100 Türk Askerî Terminolojisine (TMT) uyarlanmıştır;
 * tmtWikiSanitizer.js (CSP style-src 'self') ile tam uyumludur.
 */

const WIKI_SEED_VERSION = 2;
const AUTHOR_ID = '1031620522406072350';
const AUTHOR_NAME = 'Eko Yıldız • TMT Komuta';

// Genel wiki'den özel wiki'ye taşınan belgeler → hangi bölümde durdukları
const MOVED_TO_RANK_WIKI = {
  'tmt-subay-akademisi-rehberi': 'subay-akademisi',
  'tmt-stajyer-subay-sistemi': 'subay-akademisi',
  'tmt-akademi-idari-kurul-mevzuat': 'subay-akademisi',
  'tmt-harp-akademisi-general-kilavuzu': 'harp-akademisi',
  'tmt-askeri-inzibat-egitim-rehberi': 'askeri-inzibat',
};

// İdari Kurul kapandı: canlı kayıtlarda yalnızca eski ad duruyorsa yeni adla değişir
const RENAMES = [
  { col: 'tmt_rank_wiki_posts', id: 'tmt-akademi-idari-kurul-mevzuat', field: 'title', from: 'TMT Akademi & İdari Kurul — Anayasa, Hitap, Terfi ve Yürürlükler', to: 'TMT Akademi — Anayasa, Hitap, Terfi ve Yürürlükler' },
  { col: 'tmt_rank_wikis', id: 'harp-akademisi', field: 'name', from: 'Harp Akademisi & İdari Kurul Arşivi', to: 'Harp Akademisi Arşivi' },
];

function buildMovedWikiDocs() {
  return baseAkademiDocs().map((d) => ({ ...d, wikiId: MOVED_TO_RANK_WIKI[d._id] }));
}

function baseAkademiDocs() {
  return [
    // ═══════════════════════════════════════════════════════════════════════
    // 1. TMT SUBAY AKADEMİSİ — KAPSAMLI EĞİTİM REHBERİ (5 SEKME)
    // ═══════════════════════════════════════════════════════════════════════
    {
      _id: 'tmt-subay-akademisi-rehberi',
      seedVersion: WIKI_SEED_VERSION,
      title: 'TMT Subay Akademisi — Kapsamlı Eğitim Rehberi',
      summary: 'Subaylara yönelik Bilgi, Dil Bilgisi, Genel/Fiziksel Eğitim (16 formasyon, dönmeler, kavramlar) ve 10 vaka senaryosunu içeren 5 sekmeli resmî eğitim kitabı.',
      category: 'Akademi & İdari Kurul',
      cover: '',
      status: 'published',
      pinned: true,
      contentFormat: 'doc',
      docSettings: { pageMode: 'pageless', margins: 'normal', orientation: 'portrait', pageTint: 'default' },
      content: `
<p data-block="title" data-align="center">TMT Subay Akademisi — Resmî Eğitim Rehberi</p>
<p data-block="subtitle" data-align="center">“Disiplin, Liyakat ve Güçlü Ordu — Türk Askerî Topluluğu (TMT)”</p>

<div data-block="callout" data-callout="info">
  <p><strong>Belge Kapsamı:</strong> Bu rehber; Subay Akademisi eğitmenlerinin ve tüm Subay (OF-1/A – OF-5) kadrosunun uygulamakla yükümlü olduğu <strong>Bilgi Eğitimi</strong>, <strong>Dil Bilgisi Eğitimi</strong>, <strong>Genel &amp; Fiziksel Eğitim</strong> ve <strong>Askerî Senaryo</strong> müfredatını sekmeler hâlinde bir araya getirir.</p>
</div>

<div data-block="tabs">
  <div data-block="tab" data-tab-title="Başlangıç ve Prosedür" data-tab-icon="📋" data-tab-default="1">
    <h2>1. Eğitim Başlangıç Prosedürü</h2>
    <p>Subay Akademisi bünyesinde gerçekleştirilen her eğitim resmî kurallara tabidir. Eğitmenler aşağıdaki adımları eksiksiz uygular ve doküman dışına çıkmaz:</p>
    <ol>
      <li>Eğitim öncesinde Akademi sunucusundaki <strong>eğitim-izin</strong> kanalından formata uygun izin alınır.</li>
      <li>Yetkili onayının ardından Akademi duyuru kanalında aşağıdaki şablonla duyuru geçilir.</li>
      <li>Katılımcılar toplandığında yoklama alınır, kurallar hatırlatılır ve seçilen eğitim sekmesi sırasıyla işlenir.</li>
      <li>Eğitim sonunda katılımcılarla <strong>Wedge</strong> düzeninde ekran görüntüsü (yerel saat görünür olacak şekilde) alınır ve <strong>eğitim-rapor</strong> kanalına işlenir.</li>
    </ol>

    <h3>Resmî Eğitim Duyuru Formatı</h3>
    <pre><code>Saat ##.##'de "[Bilgi / Dil Bilgisi / Genel] Eğitimi" yapılacaktır, tüm Subaylar katılabilir.

Sunucu Bağlantısı: [Özel / Ana Sunucu]
Sesli Kanal: [Kanal Bağlantısı]
Etiket: @Ordu Subayı @Kıdemli Subay</code></pre>

    <h3>Standart Açılış Konuşması</h3>
    <blockquote><p>“Merhaba, ben [Rütbe] [İsim]. Bugünkü [Eğitim Türü] eğitiminizi ben gerçekleştireceğim. Eğitim boyunca konuşma izni (K.İ.) almadan konuşmak, izinsiz ayrılmak ve AFK kalmak yasaktır. Hazırsanız başlayalım.”</p></blockquote>

    <div data-block="callout" data-callout="warn">
      <p><strong>Önemli Kural:</strong> Bilgi, Dil Bilgisi ve Genel test eğitimlerinde keyfî eğitimden atma uygulanmaz; amaç subay kadrosunu geliştirmek ve haftalık sınamalara hazırlamaktır. Ciddi saygısızlık veya troll durumunda kanıt alınıp disiplin raporu tutulur.</p>
    </div>
  </div>

  <div data-block="tab" data-tab-title="Ordu ve Departmanlar" data-tab-icon="🏛️">
    <h2>2. Bilgi Eğitimi — TMT Yapısı ve Departmanlar</h2>
    <p><strong>TMT (Turkish Military / Türk Askerî Topluluğu)</strong>, Roblox üzerinde disiplinli, kurumsal ve yüksek standartlı Türk askerî rol yapma topluluğudur. Ordu bünyesinde <strong>5 temel kademe</strong> yer alır:</p>

    <table>
      <thead>
        <tr><th>Kademe</th><th>Rütbe Aralığı</th><th>Temel Görev ve Sorumluluk</th></tr>
      </thead>
      <tbody>
        <tr><td><strong>LR (Er &amp; Astsubay)</strong></td><td>OR-1/A – OR-9</td><td>Eğitimlere katılmak, branşlara giriş yapmak, nöbet ve temel askerî görevleri icra etmek.</td></tr>
        <tr><td><strong>MR (Subay)</strong></td><td>OF-1/A – OF-5</td><td>LR personellere eğitim vermek, temel disiplin ve saha düzenini sağlamak.</td></tr>
        <tr><td><strong>HR (General)</strong></td><td>OF-6 – OF-9</td><td>Komuta Kollarında (EDOK / DLK) görev yapmak, patrol/etkinlik düzenlemek, subay eğitimlerini denetlemek ve haftalık görev raporlarını sunmak.</td></tr>
        <tr><td><strong>HC (Genelkurmay &amp; YAŞ)</strong></td><td>GK – GKB – YAŞ</td><td>EDOK ve DLK Komuta Kollarını yönetmek, Genel Branş Denetimi (GBD) yapmak, branş ve departman liderliğini yürütmek.</td></tr>
        <tr><td><strong>YK (Yönetim Kurulu)</strong></td><td>YK – YKBY – YKB – OF-10</td><td>TMT’nin en üst karar, denetim ve stratejik yönetim organıdır.</td></tr>
      </tbody>
    </table>

    <h3>TMT Resmî Akademi ve Departman Tanıtımları</h3>
    <ul>
      <li><strong>TMT Akademi (Birleşik Komuta &amp; Eğitim Merkezi):</strong> İdari Kurul, Subay Akademisi ve Harp Akademisi işlevlerini tek çatı altında birleştiren merkezî kurumdur. İki ana operasyonel kolla çalışır:
        <ul>
          <li><em>Yetiştirme Birimi:</em> Subay ve General adaylarına Bilgi, Dil Bilgisi, Fiziksel ve Komuta eğitimleri verir.</li>
          <li><em>Denetleme Birimi:</em> Subay ve Generalleri sahada gözlemler, eğitim kalitesini puanlar ve üst yönetime raporlar.</li>
        </ul>
      </li>
      <li><strong>Harp Akademisi (General Yetiştirme):</strong> OF-5 Albay sonrası General kademesine (OF-6+) geçiş yapan ve staj gören üst rütbelilerin yetiştirildiği programdır.</li>
      <li><strong>Komuta Kolları &amp; Performans Sistemi (EDOK / DLK):</strong> Eski 4 Tabur yapısı kaldırılarak tüm Generaller (OF-6 – OF-9) tek çatı altında <strong>Eğitim ve Doktrin Komutanlığı (EDOK)</strong> ile <strong>Denetim ve Liyakat Komutanlığı (DLK)</strong> kollarına bağlanmıştır.</li>
      <li><strong>Sürücü Okulu:</strong> Askerî araç kullanım ehliyeti olmayan personellerin teorik ve pratik sürüş sınavına girdiği departmandır. Kara listede veya ehliyet yasağında olanlar başvuru yapamaz.</li>
      <li><strong>Foreign Affairs (Dışişleri Bakanlığı):</strong> TMT’ye yeni müttefik kamplar kazandırmak, uluslararası askerî ilişkileri yürütmek ve müttefik heyetleri kamp sınırları içinde ağırlamakla görevlidir.</li>
      <li><strong>Askerî İnzibat &amp; Ban Affı Birimi:</strong> Ordu içi asayiş, ceza infazı ve yasaklama itirazlarının adil biçimde incelenmesini üstlenir.</li>
    </ul>
  </div>

  <div data-block="tab" data-tab-title="Dil Bilgisi Eğitimi" data-tab-icon="✍️">
    <h2>3. Askerî Türkçe ve Dil Bilgisi Eğitimi</h2>
    <p>TMT subay ve generalleri, oyun içinde ve resmî Discord kanallarında Türkçeyi kurallara uygun, anlaşılır ve saygın bir üslupla kullanmakla yükümlüdür.</p>

    <h3>Temel Yazım Kuralları</h3>
    <table>
      <thead>
        <tr><th>Konu</th><th>Kural</th><th>Doğru / Yanlış Örnek</th></tr>
      </thead>
      <tbody>
        <tr><td><strong>Bağlaçlar</strong></td><td><code>ve, veya, veyahut, ya da, ama, fakat, lakin, ile</code> sözcüklerinden önce veya sonra virgül konmaz.</td><td>✅ Kal ya da git.<br>❌ Kal, ya da git.</td></tr>
        <tr><td><strong>-de / -da</strong></td><td>Bağlaç olan <em>de/da</em> ayrı yazılır, kesme işaretiyle ayrılmaz, <em>-te/-ta</em> olmaz ve ardından virgül gelmez. Bulunma eki bitişik yazılır.</td><td>✅ Siz de katılacak mısınız?<br>❌ O'da gelecek. / Siz de, gelin.</td></tr>
        <tr><td><strong>-ki</strong></td><td>Kelimeye <code>-ler</code> eki eklendiğinde anlamlıysa bitişik (ek), anlamsızsa ayrı (bağlaç) yazılır.</td><td>✅ Masadaki dosya / Biliyorum ki gelecek.</td></tr>
        <tr><td><strong>-mi Soru Eki</strong></td><td>Her zaman kendinden önceki sözcükten ayrı, kendinden sonra gelen eklerle bitişik yazılır.</td><td>✅ Hazır mısınız? / Güzel mi güzel.</td></tr>
        <tr><td><strong>Saatler</strong></td><td>İki nokta (:) değil tek nokta (.) kullanılır. <code>00</code> okunmaz, ek saatin okunuşuna göre gelir.</td><td>✅ 20.00'de, 19.00'da, 22.30'da.<br>❌ 20:00'da.</td></tr>
        <tr><td><strong>Şart Kipi (-se/-sa)</strong></td><td>Tek şart kipinden sonra virgül konmaz.</td><td>✅ Görev biterse rapor yazın.</td></tr>
        <tr><td><strong>Zarf-Fiil</strong></td><td>Tek zarf-fiil ekinden (<code>-ıp, -arak, -ınca, -madan</code>) sonra virgül konmaz; art arda sıralanırsa konur.</td><td>✅ Hizaya geçip bekleyin.</td></tr>
        <tr><td><strong>Sıfat-Fiil &amp; İsim-Fiil</strong></td><td>Sıralı sıfat-fiiller (<code>-an, -ası, -mez, -ar, -dik, -ecek, -miş</code>) arasında ve isim-fiilden (<code>-ma, -ış, -mak</code>) sonra gerektiğinde virgül kullanılabilir.</td><td>✅ Disiplinli, çalışkan, örnek personeller yetiştiriyoruz.</td></tr>
        <tr><td><strong>Unvan &amp; Rütbeler</strong></td><td>Kişi adlarından önce ve sonra gelen rütbe, makam ve saygı sözleri büyük harfle başlar.</td><td>✅ Mareşal Eko, Albay Ahmet, Yüzbaşı Kaya.</td></tr>
        <tr><td><strong>Bitişik Sözcükler</strong></td><td>Ses olayı (düşme/türeme) olan yardımcı fiiller bitişik yazılır.</td><td>✅ Emretmek, affetmek, hissetmek, reddetmek, hapsetmek, kaydolmak.</td></tr>
      </tbody>
    </table>

    <h3>Noktalama İşaretleri Özeti</h3>
    <ul>
      <li><strong>Nokta (.):</strong> Cümle sonlarında, kısaltmalarda (<code>Alb., Yzb., vb.</code>), tarih (<code>01.01.2027</code>) ve saatlerde (<code>18.30</code>) kullanılır.</li>
      <li><strong>Virgül (,):</strong> Sıralı cümleleri, eş görevli sözcükleri, ara sözleri ve hitap/onay ifadelerini (<code>Evet, Komutanım.</code> / <code>Paşam, denetim hazır.</code>) ayırır.</li>
      <li><strong>İki Nokta (:):</strong> Kendisiyle ilgili açıklama veya örnek verilecek cümlenin sonuna konur.</li>
      <li><strong>Noktalı Virgül (;):</strong> İçinde virgül bulunan sıralı cümleleri veya farklı tür/takım ögelerini ayırmakta kullanılır.</li>
      <li><strong>Kesme İşareti ('):</strong> Özel adlara gelen çekim eklerini ayırır (<code>Atatürk'ün, TMT'nin, 1881'de</code>). Kurum/kuruluş adlarına gelen ekler kesmeyle ayrılmaz.</li>
    </ul>

    <h3>Eğitimde Sorulacak Örnek Düzeltme Cümleleri</h3>
    <details>
      <summary>Örnek 1: “mustafa kemal ataturk 1881de selanikte doğdu”</summary>
      <p><strong>Doğru Yazım:</strong> Mustafa Kemal Atatürk, 1881'de Selanik'te doğdu.</p>
    </details>
    <details>
      <summary>Örnek 2: “komtanim haftalik saym ne zmn olcak”</summary>
      <p><strong>Doğru Yazım:</strong> Komutanım, haftalık sayım ne zaman olacak?</p>
    </details>
    <details>
      <summary>Örnek 3: “pasalarin pasasi fahrettin pasa”</summary>
      <p><strong>Doğru Yazım:</strong> Paşaların paşası; Fahrettin Paşa.</p>
    </details>
  </div>

  <div data-block="tab" data-tab-title="Genel ve Fiziksel Eğitim" data-tab-icon="🎖️">
    <h2>4. Genel &amp; Fiziksel Eğitim Müfredatı</h2>

    <h3>A. Dönmeler, Çaprazlar ve Yüzler</h3>
    <p>Komutlar dil bilgisine uygun verilir ve sonuna nokta (<code>.</code>) ya da ünlem (<code>!</code>) konur.</p>
    <table>
      <thead>
        <tr><th>Grup</th><th>Komut</th><th>Uygulama</th></tr>
      </thead>
      <tbody>
        <tr><td rowspan="4"><strong>Dönmeler</strong></td><td>Sağa dön!</td><td>Olduğun yerde 90° sağa dönülür.</td></tr>
        <tr><td>Sola dön!</td><td>Olduğun yerde 90° sola dönülür.</td></tr>
        <tr><td>Geriye dön!</td><td>Sol omuz üzerinden 180° geriye dönülür.</td></tr>
        <tr><td>Merkez hizaya dön! / Merkeze dön!</td><td>Komutu veren eğitmenin bulunduğu yöne dönülür.</td></tr>
        <tr><td rowspan="2"><strong>Çaprazlar</strong></td><td>Sağ çapraz!</td><td>45° sağa dönülür.</td></tr>
        <tr><td>Sol çapraz!</td><td>45° sola dönülür.</td></tr>
        <tr><td rowspan="6"><strong>Yüzler</strong></td><td>Sağ yüz! / Sol yüz!</td><td>90° sağa veya sola dönülür.</td></tr>
        <tr><td>Arka yüz!</td><td>Sol kol üzerinden 180° geriye dönülür.</td></tr>
        <tr><td>Merkez yüz!</td><td>Eğitmenin bulunduğu noktaya dönülür.</td></tr>
        <tr><td>Kontrol yüz!</td><td>Olduğun yerde kendi ekseninde dönerek eğitmen gözle takip edilir.</td></tr>
        <tr><td>Kilit yüz!</td><td>Kilit komutu sürdüğü sürece diğer dönme komutları geçersiz sayılır (Merkez yüz / Merkeze dön hariç).</td></tr>
      </tbody>
    </table>

    <h3>B. 16 Temel Askerî Formasyon</h3>
    <div data-block="columns" data-cols="2">
      <div data-block="col">
        <ul>
          <li><strong>Wedge:</strong> Hostun arka iki omzuna V şeklinde eşit dizilim.</li>
          <li><strong>Sağ / Sol Kanat:</strong> Hostun sağ veya sol omzuna yarım Wedge hizası.</li>
          <li><strong>Ters Wedge:</strong> Hostun ön iki omzuna V şeklinde dizilim.</li>
          <li><strong>Ters Sağ / Sol Kanat:</strong> Hostun ön sağına/soluna yarım Wedge.</li>
          <li><strong>Kutu (Box):</strong> Hostun etrafında dışa dönük koruma çemberi.</li>
          <li><strong>Hapis (Jail):</strong> Hostun etrafında içe dönük çember.</li>
        </ul>
      </div>
      <div data-block="col">
        <ul>
          <li><strong>STS:</strong> Omuz omuza yan yana tek sıra hizalanma.</li>
          <li><strong>SFL:</strong> Bir omuz boşluğu bırakılarak arka arkaya tek sıra.</li>
          <li><strong>Fix:</strong> Mevcut düzenin bozulmadan hizalanıp sabitlenmesi.</li>
          <li><strong>Sağ / Sol / Çift Sütun:</strong> Hostun sağ, sol veya her iki yanına tek sıra hâlinde hizalanma.</li>
          <li><strong>Ters Sağ / Sol / Çift Sütun:</strong> Hostun ön sağ/sol kollarına hizalanarak öne doğru sütun oluşturma.</li>
        </ul>
      </div>
    </div>

    <h3>C. 5 Temel Askerî Kavram</h3>
    <ul>
      <li><strong>Otorite:</strong> Emretme ve hâkimiyet kudretidir; alt rütbelere güven, disiplin ve saygıyla söz geçirebilme gücüdür.</li>
      <li><strong>Emir-Komuta Zinciri:</strong> Bir sorunla karşılaşıldığında doğrudan en tepeye değil, sorunu çözebilecek en yakın üst rütbeye sırasıyla başvurmaktır.</li>
      <li><strong>Denge:</strong> Ast-üst ilişkisinin ne aşırı sert ne de aşırı laubali olması; kurumsal mesafenin ve saygının korunmasıdır.</li>
      <li><strong>Disiplin:</strong> Yazılı ve yazısız askerî kurallara özenle uymaktır. İkiye ayrılır: <em>Öz disiplin</em> (görevi zamanında ve en iyi şekilde yapmak) ve <em>Genel disiplin</em> (kurum kurallarına eksiksiz bağlılık).</li>
      <li><strong>Emre İtaat:</strong> Üst rütbenin hukuka ve TMT kurallarına uygun emrini sorgusuz yerine getirmektir. <em>Abuse (yetki istismarı / orduya zarar verici) emirler YKBY+ dışında hiç kimse tarafından verilemez; verilirse uygulanmaz ve kanıtla bildirilir.</em></li>
    </ul>
  </div>

  <div data-block="tab" data-tab-title="Senaryo Bankası" data-tab-icon="🎯">
    <h2>5. Askerî Senaryo ve Mülakat Bankası (10 Vaka)</h2>
    <p>Eğitmen, katılımcı subaylara aşağıdaki vakalardan en az 2 tanesini yönelterek karar alma ve kriz yönetimi becerilerini ölçer:</p>

    <details open>
      <summary>1. Bir subay sürekli hata yapıyor ve bunu fark ediyorsunuz. Nasıl yaklaşırsınız?</summary>
      <p>Ast-üst saygısını ve askerî nezaketi koruyarak kendisini özelden nazikçe uyarır, doğrusunu öğretirim. Tekrarlanması hâlinde kanıtlarla Akademi Denetleme birimine bildiririm.</p>
    </details>
    <details>
      <summary>2. İki subay arasında anlaşmazlık çıktı ve görevler aksıyor. Ne yaparsınız?</summary>
      <p>Her iki personeli de tartışmayı sonlandırmaları için uyarırım. Devam ederlerse ekran görüntüleriyle birlikte Akademi Yönetimine şikâyet kaydı açarım.</p>
    </details>
    <details>
      <summary>3. Bir LR personelin (Er/Astsubay) subaylığa yükselmesi için ne yapması gerekir?</summary>
      <p>Düzenli eğitimlere katılmalı, branşında yüksek aktiflik ve disiplin sergilemeli, dil bilgisi ve hitap kurallarına eksiksiz uyarak Subay alımlarına / değerlendirmelerine girmelidir.</p>
    </details>
    <details>
      <summary>4. Bir personel sürekli troll yapıyor ve uyarılara rağmen durmuyor. Ne yaparsınız?</summary>
      <p>Olay anının video/ekran görüntüsü kanıtlarını alır, Askerî İnzibat'a veya ilgili şikâyet/destek kanalına bildiririm.</p>
    </details>
    <details>
      <summary>5. Bir TMT personeli sizden eğitim istiyor ancak acil bir işiniz var. Nasıl davranırsınız?</summary>
      <p>Acil durumumu nazikçe belirtirim; oyunda müsait başka bir subay varsa <code>:pm</code> ile ulaşarak eğitimi devralıp devralamayacağını sorar, personeli mağdur etmeden çıkış yaparım.</p>
    </details>
    <details>
      <summary>6. Bir subay, alt rütbelere base tarama (abuse) emri veriyor. Ne yaparsınız?</summary>
      <p>Emri kesinlikle uygulamam ve alt rütbeleri durmaları yönünde uyarırım. Kanıtları toplayıp derhâl Genelkurmay / Yönetim Kurulu'na bildiririm.</p>
    </details>
    <details>
      <summary>7. Bir yetkili eğitimi aşırı hızlı ve eksik anlatıyor. Müdahaleniz ne olur?</summary>
      <p>Eğitimi bölmeden özel mesajla eksik kısımları tamamlamasını hatırlatırım; düzeltmezse kanıtla Akademi Denetleme birimine raporlarım.</p>
    </details>
    <details>
      <summary>8. İki er/astsubay oyun içinde tartışıyor. Nasıl müdahale edersiniz?</summary>
      <p>Tarafları sakinleştirir, askerî disiplini hatırlatarak tartışmayı sonlandırırım; uyulmazsa ilgili disiplin sürecini başlatırım.</p>
    </details>
    <details>
      <summary>9. Yeni katılmış bir Acemi Er kuralları bilmiyor ve ihlal ediyor. Ne yaparsınız?</summary>
      <p>Doğrudan cezalandırmak yerine TMT'nin temel işleyişini, hitap düzenini ve kurallarını sabırla öğretirim.</p>
    </details>
    <details>
      <summary>10. Eğitim sırasında katılımcı bir er oyun hatasıyla oyundan düştü. Ne yaparsınız?</summary>
      <p>Kısa süre geri dönüşünü bekler, dönmezse eğitim raporunda teknik kopmayı açıkça not düşerek mağduriyet oluşmasını önlerim.</p>
    </details>
  </div>
</div>`,
    },

    // ═══════════════════════════════════════════════════════════════════════
    // 2. TMT STAJYER SUBAY (ASTEĞMEN) EĞİTİM SİSTEMİ (3 SEKME)
    // ═══════════════════════════════════════════════════════════════════════
    {
      _id: 'tmt-stajyer-subay-sistemi',
      seedVersion: WIKI_SEED_VERSION,
      title: 'TMT Stajyer Subay (Asteğmen) Eğitim Sistemi',
      summary: 'Yeni atanan Asteğmen ve Subay adayları için görev tanımı, admin komutları kullanım kılavuzu ve mezuniyet mülakat prosedürü.',
      category: 'Akademi & İdari Kurul',
      cover: '',
      status: 'published',
      pinned: true,
      contentFormat: 'doc',
      docSettings: { pageMode: 'pageless', margins: 'normal', orientation: 'portrait', pageTint: 'default' },
      content: `
<p data-block="title" data-align="center">TMT | Stajyer Subay (OF-1/A Asteğmen) Eğitim Sistemi</p>
<p data-block="subtitle" data-align="center">Subay Akademisi Temel Oryantasyon, Yetki ve Saha Uygulama Kılavuzu</p>

<div data-block="tabs">
  <div data-block="tab" data-tab-title="Görev ve Sorumluluklar" data-tab-icon="📌" data-tab-default="1">
    <h2>1. Subayların Görev ve Sorumlulukları</h2>
    <p>Subaylar, Türk Askerî Topluluğu (TMT) içerisinde saha düzenini sağlamak, er ve astsubayların askerî gelişimini takip etmek ve kurumsal disiplini korumakla görevlidir.</p>
    <ul>
      <li><strong>Eğitim Düzenlemek:</strong> Er ve Astsubay personellere temel, fiziksel ve bilgi eğitimleri vererek askerî yeterliliklerini geliştirmek.</li>
      <li><strong>Personellerle İlgilenmek:</strong> Alt rütbelerin sorularını yanıtlamak, gelişimlerini takip etmek ve yeni katılanlara rehberlik etmek.</li>
      <li><strong>Tatbikat ve Senaryo Oluşturmak:</strong> Saha tecrübesini artırmak için nöbet, konvoy, sınır güvenliği ve kriz tatbikatları planlamak.</li>
      <li><strong>Disiplini Korumak:</strong> TMT Anayasası ve hitap kurallarına uyulmasını sağlamak, ihlalleri yetki sınırları içinde raporlamak.</li>
      <li><strong>Raporlama:</strong> Gerçekleştirilen her eğitim, aktiflik ve saha gözlemini eksiksiz kanıtla (yerel saatli SS) ilgili log kanalına girmek.</li>
    </ul>

    <div data-block="callout" data-callout="tip">
      <p><strong>Altın İlke:</strong> Bir subay yalnızca emir veren kişi değildir; üniforması, Türkçesi, adaleti ve soğukkanlılığıyla tüm askerî personele örnek olan liderdir.</p>
    </div>
  </div>

  <div data-block="tab" data-tab-title="Admin Komutları" data-tab-icon="⚙️">
    <h2>2. Temel Oyun İçi Yetkili Komutları</h2>
    <table>
      <thead>
        <tr><th>Komut</th><th>İşlevi</th><th>Örnek Kullanım</th></tr>
      </thead>
      <tbody>
        <tr><td><code>:bring [İsim]</code></td><td>Belirtilen oyuncuyu bulunduğunuz konuma getirir (eğitim alanı veya saha müdahalesi).</td><td><code>:bring OyuncuAdi</code></td></tr>
        <tr><td><code>:to [İsim]</code></td><td>Belirtilen oyuncunun yanına ışınlanmanızı sağlar (denetim / olay müdahalesi).</td><td><code>:to OyuncuAdi</code></td></tr>
        <tr><td><code>:n [Mesaj]</code></td><td>Sunucu genelinde standart duyuru mesajı gönderir.</td><td><code>:n Temel eğitim başlamıştır, tüm erler eğitim alanına!</code></td></tr>
        <tr><td><code>:pm [İsim] [Mesaj]</code></td><td>Belirtilen personele özel bilgilendirme veya uyarı mesajı iletir.</td><td><code>:pm OyuncuAdi Görev noktanıza geçiniz.</code></td></tr>
        <tr><td><code>:h [Mesaj]</code></td><td>Ekran üstünde dikkat çekici üst duyuru gösterir (acil toplanma / önemli emir).</td><td><code>:h Tüm personeller içtima alanına!</code></td></tr>
        <tr><td><code>:track [İsim]</code></td><td>Belirtilen oyuncunun haritadaki konumunu takip etmenizi sağlar (denetim amaçlı).</td><td><code>:track OyuncuAdi</code></td></tr>
      </tbody>
    </table>

    <h3>Admin Sistemi Kesin Kullanım Kuralları</h3>
    <div data-block="callout" data-callout="danger">
      <ul>
        <li>Admin komutları <strong>kesinlikle kişisel eğlence veya şaka amacıyla</strong> kullanılamaz.</li>
        <li>Hiçbir personel gerekçesiz ışınlanamaz (<code>:bring</code> / <code>:to</code> istismarı yasaktır).</li>
        <li><code>:n</code> ve <code>:h</code> duyuruları gereksiz sohbet mesajları için kullanılamaz; yazım kurallarına uyulması zorunludur.</li>
        <li>Yetki dışı komut kullanımı veya abuse tespitinde doğrudan tenzil ve ihraç uygulanır.</li>
      </ul>
    </div>
  </div>

  <div data-block="tab" data-tab-title="Uygulama ve Mülakat" data-tab-icon="📝">
    <h2>3. Saha Uygulaması ve Mezuniyet Soruları</h2>
    <p>Stajyer Subay eğitimi, eğitim alanında (TSK Eğitim Padleri) gerçekleştirilir. Açılış konuşması:</p>
    <blockquote><p>“Merhabalar, ben [Akademi Rütbesi] [İsim]. Bugün sizlerin Stajyer Subay (Asteğmen) eğitimini ben gerçekleştireceğim. İzinsiz konuşmak ve AFK kalmak yasaktır. Hazırsanız başlayalım.”</p></blockquote>

    <h3>Temel Değerlendirme Soruları</h3>
    <ol>
      <li><strong>İki personel arasında tartışma çıktı, nasıl müdahale edersiniz?</strong><br><em>Beklenen Cevap:</em> Tarafları ayırır, soğukkanlı biçimde sorunu dinler, askerî disiplini hatırlatarak tartışmayı sonlandırırım; devam ederse raporlarım.</li>
      <li><strong>Subayların TMT içindeki en temel görevi nedir?</strong><br><em>Beklenen Cevap:</em> Er ve Astsubayları eğitmek, geliştirmek ve saha disiplinini korumaktır.</li>
      <li><strong>Bir personel sizden eğitim istiyor ancak acil bir işiniz var, ne yaparsınız?</strong><br><em>Beklenen Cevap:</em> Nazikçe mazeretimi bildirir, oyundaki başka bir müsait subaya (MR) yönlendiririm.</li>
    </ol>

    <h3>Bitiş ve Raporlama</h3>
    <p>Sorular tamamlandıktan sonra tüm katılımcılar <strong>Wedge</strong> düzenine alınır, ekran görüntüsü çekilir ve Akademi sunucusundaki ilgili eğitim rapor kanalına gönderilerek Asteğmen onayı tamamlanır.</p>
  </div>
</div>`,
    },

    // ═══════════════════════════════════════════════════════════════════════
    // 3. TMT AKADEMİ & İDARİ KURUL — ANAYASA, HİTAP, TERFİ VE YÜRÜRLÜKLER (6 SEKME)
    // ═══════════════════════════════════════════════════════════════════════
    {
      _id: 'tmt-akademi-idari-kurul-mevzuat',
      seedVersion: WIKI_SEED_VERSION,
      title: 'TMT Akademi — Anayasa, Hitap, Terfi ve Yürürlükler',
      summary: 'Birleşik TMT Akademi resmî anayasası, askerî hitap/tekmil tablosu, Komuta Kolları (EDOK/DLK) terfi sistemi, A-Y ceza kanunu, inaktiflik/emeklilik/geri dönüş yürürlükleri ve madalya rehberi.',
      category: 'Akademi & İdari Kurul',
      cover: '',
      status: 'published',
      pinned: true,
      contentFormat: 'doc',
      docSettings: { pageMode: 'pageless', margins: 'normal', orientation: 'portrait', pageTint: 'default' },
      content: `
<p data-block="title" data-align="center">TMT Akademi &amp; İdari Kurul — Resmî Mevzuat Külliyatı</p>
<p data-block="subtitle" data-align="center">Tek Çatı Altında Birleştirilmiş Anayasa, Hitap, Terfi, Disiplin ve Yürürlük Sistemi</p>

<div data-block="callout" data-callout="info">
  <p><strong>Birleşik Sistem Duyurusu:</strong> TMT bünyesindeki <strong>Subay Akademisi</strong>, <strong>Harp Akademisi</strong> ve <strong>İdari Kurul</strong> işleyişleri, tek ve eksiksiz bir komuta standardı sağlamak amacıyla <strong>| TMT | Akademi</strong> çatısı altında birleştirilmiştir.</p>
</div>

<div data-block="tabs">
  <div data-block="tab" data-tab-title="Resmî Anayasa" data-tab-icon="📔" data-tab-default="1">
    <h2>1. TMT Akademi &amp; İdari Kurul Resmî Anayasası</h2>
    <ol>
      <li><strong>Gizlilik ve Doküman Koruması:</strong> Akademi ve İdari Kurul’a ait hiçbir doküman, rapor, toplantı kaydı veya iç yazışma yetkisiz kişi ya da rakip kamplarla paylaşılamaz. İhlali kalıcı ihraç ve kara liste sebebidir.</li>
      <li><strong>Emir-Komuta Zinciri:</strong> Tüm talepler, şikâyetler ve izinler sırasıyla bağlı bulunulan üst makama iletilir. Kademe atlamak yasaktır.</li>
      <li><strong>Türkçe Dil Bilgisi Zorunluluğu:</strong> Tüm Subay, General ve Kurmaylar oyun içi ve resmî kanallarda Türkçe yazım ve noktalama kurallarına uymak zorundadır.</li>
      <li><strong>Etiket ve Aidiyet:</strong> Akademi ve General kadrosundaki hiçbir personel başka askerî/polis kampların sunucu etiketini (tag) taşıyamaz; yalnızca TMT etiketi kullanılır.</li>
      <li><strong>Adalet ve Liyakat:</strong> Hiçbir terfi, atama, ödül veya ceza kişisel yakınlıkla (torpil) verilemez; tüm kararlar kanıtlı log ve performans kayıtlarına dayanır.</li>
      <li><strong>Gece Etiket Yasağı:</strong> Acil güvenlik krizi haricinde gece geç saatlerde üst komuta/yönetim etiketlenmez.</li>
      <li><strong>Sayım ve Aktiflik Yükümlülüğü:</strong> Haftalık sayımda geçerli inaktiflik izni olmadan 0 log ile kalan personeller hakkında rütbe düşürme (RD/tenzil) işlemi uygulanır.</li>
    </ol>
  </div>

  <div data-block="tab" data-tab-title="Hitap ve Tekmil" data-tab-icon="🪖">
    <h2>2. Askerî Hitap ve Tekmil Sistemi</h2>
    <table>
      <thead>
        <tr><th>Kademe</th><th>Rütbe Grubu</th><th>Zorunlu Hitap Şekli</th></tr>
      </thead>
      <tbody>
        <tr><td><strong>Er &amp; Astsubay (LR)</strong></td><td>OR-1/A – OR-9</td><td>Rütbe adı veya “Asker / Personel”</td></tr>
        <tr><td><strong>Subay (MR)</strong></td><td>OF-1/A Asteğmen – OF-5 Albay</td><td><strong>“Komutanım”</strong> (veya “[Rütbe]im”)</td></tr>
        <tr><td><strong>General (HR)</strong></td><td>OF-6 Tuğgeneral – OF-9 Orgeneral</td><td><strong>“Paşam”</strong> veya <strong>“Sayın Generalim”</strong></td></tr>
        <tr><td><strong>Genelkurmay &amp; YAŞ (HC)</strong></td><td>GK – GKB – YAŞ</td><td><strong>“Paşam”</strong> / <strong>“Sayın Genelkurmay Başkanım”</strong></td></tr>
        <tr><td><strong>Yönetim Kurulu (YK)</strong></td><td>YK – YKBY – YKB</td><td><strong>“Paşam”</strong> / <strong>“Sayın Yönetim Kurulu Üyem / Başkanım”</strong></td></tr>
        <tr><td><strong>Başkomutanlık</strong></td><td>OF-10 Mareşal</td><td><strong>“Mareşalim”</strong> / <strong>“Paşam”</strong></td></tr>
      </tbody>
    </table>

    <h3>Standart Tekmil Formatı</h3>
    <pre><code>[Rütbe] [İsim], [Branş/Birim], Emredin [Komutanım / Paşam]!</code></pre>
    <p><em>Not:</em> Genel Branş Denetimi’nde üst rütbenize tekmil verilir; denetim hostu sizden alt rütbedeyse tekmil zorunluluğu yoktur. Tekmiller <code>/w</code> komutuyla net ve eksiksiz iletilir.</p>
  </div>

  <div data-block="tab" data-tab-title="Terfi ve Komuta Kolları" data-tab-icon="📖">
    <h2>3. Terfi Sistemi ve Birleşik Komuta Kolları (EDOK &amp; DLK)</h2>
    <h3>A. Subay Terfi Basamakları (OF-1/A → OF-5)</h3>
    <ul>
      <li>Subay adayları Akademi sınavını ve <strong>Stajyer Subay (Asteğmen)</strong> eğitimini tamamlayarak göreve başlar.</li>
      <li>Haftalık düzenli eğitim logu, oyun içi aktiflik, sıfır disiplin ihlali ve Denetleme puanlaması ile OF-1/B → OF-5 Albay basamaklarına yükselirler.</li>
      <li>OF-5 Albay rütbesinde üstün performans gösteren subaylar <strong>General Geçiş Sınavı / Harp Akademisi</strong> değerlendirmesine alınır.</li>
    </ul>

    <h3>B. General Komuta Kolları Yapılanması (Eski 4 Tabur Yerine)</h3>
    <p>Bürokrasiyi azaltmak ve saha aktifliğini en üst seviyeye çıkarmak için eski 4 Tabur sistemi kaldırılmış; tüm OF-6 – OF-9 Generaller <strong>2 aktif Komuta Kolu</strong> altında toplanmıştır:</p>
    <table>
      <thead>
        <tr><th>Komuta Kolu</th><th>Kapsam &amp; Görev Alanı</th><th>Sorumlu Makam</th></tr>
      </thead>
      <tbody>
        <tr><td><strong>🎓 Eğitim ve Doktrin Komutanlığı (EDOK)</strong></td><td>Subay ve Stajyer Subay eğitimleri, Patrol / Doğru-Yanlış / Sword moral etkinlikleri, Rehber etkinlikleri ve eğitim müfredatı uygulaması.</td><td>EDOK Başkanlığı (GK / GKB)</td></tr>
        <tr><td><strong>🔍 Denetim ve Liyakat Komutanlığı (DLK)</strong></td><td>Subay eğitim denetimleri (puanlama), Genel Branş Denetimleri (GBD), gizli/açık personel denetimi, haftalık sayım &amp; log kontrolü ve disiplin tutanakları.</td><td>DLK Başkanlığı (GK / GKB)</td></tr>
      </tbody>
    </table>

    <h3>C. Rütbe Bazlı Görev ve Terfi / Genelkurmay Şartı</h3>
    <ul>
      <li><strong>OF-6 Tuğgeneral &amp; OF-7 Tümgeneral (Saha Generalleri):</strong> Haftalık en az <strong>1 etkinlik/patrol</strong> + <strong>1 yerel saat ve kronometreli aktiflik raporu</strong> + saha disiplin gözetimi.</li>
      <li><strong>OF-8 Korgeneral &amp; OF-9 Orgeneral (Kıdemli Komuta):</strong> GBD Co-Hostluğu, subay eğitim denetimi, Subay Akademisi dersleri ve haftalık görev puanıyla doğrudan <strong>Akademi Komuta Heyeti</strong> tarafından terfi değerlendirmesine alınır.</li>
      <li><strong>OF-9 → Genelkurmay (GK):</strong> Başarılı Orgeneral hizmetinin ardından uygun görülenler <strong>1 hafta Genelkurmay Stajı</strong> görür (Personel İletişimi, Kurmay Görevleri, Komuta Kolu Yönetimi). Staj sonrası <strong>Genelkurmay Atama Töreni</strong> ile göreve başlar. Sistemde en fazla <strong>15 aktif Genelkurmay</strong> görev yapabilir.</li>
    </ul>
  </div>

  <div data-block="tab" data-tab-title="Ceza Kanunu" data-tab-icon="⛔">
    <h2>4. Akademi &amp; General Ceza Dereceleri ve Yaptırımları</h2>
    <p>Bu ceza kataloğu Genelkurmay Başkanlığı ve Yönetim Kurulu onayıyla yürürlüktedir; yetkisiz şekilde değiştirilemez veya keyfî ceza kesilemez.</p>

    <table>
      <thead>
        <tr><th>Kod</th><th>İhlal Tanımı</th><th>Resmî Yaptırım</th></tr>
      </thead>
      <tbody>
        <tr><td><strong>A-1</strong></td><td>Dil bilgisi hataları (Bilgi eksikliği)</td><td>Uyarı + 150 GJ</td></tr>
        <tr><td><strong>A-2</strong></td><td>Dil bilgisi hataları (Kasıtlı tekrar)</td><td>1 Tutanak</td></tr>
        <tr><td><strong>A-3</strong></td><td>Dil bilgisi hataları (Bilinçli ve rahatsız edici)</td><td>Harp / Subay Akademisi’nde yeniden eğitim</td></tr>
        <tr><td><strong>B-1</strong></td><td>Uygunsuz davranışlar (Bilgi eksikliği)</td><td>Uyarı + 450 GJ</td></tr>
        <tr><td><strong>B-2</strong></td><td>Uygunsuz davranışlar (Bilinçli)</td><td>2 Tutanak + Akademi’de yeniden eğitim</td></tr>
        <tr><td><strong>B-3</strong></td><td>Uygunsuz davranışlar (Bilinçli ve rahatsız edici)</td><td>Tenzil (Demote)</td></tr>
        <tr><td><strong>C-1</strong></td><td>Hakaret ve saygısızlık</td><td>2 Tutanak + 900 GJ</td></tr>
        <tr><td><strong>C-2</strong></td><td>Yanlış veya yetkisiz komut kullanımı</td><td>Akademi’de yeniden eğitim + 1 Tutanak</td></tr>
        <tr><td><strong>C-3</strong></td><td>Tehdit, saldırgan tavır, ağır disiplinsizlik</td><td>2x Tenzil (2x Demote)</td></tr>
        <tr><td><strong>X-1</strong></td><td>Sistem açıklarını kullanmak</td><td>3x Tenzil (3x Demote)</td></tr>
        <tr><td><strong>X-2</strong></td><td>Yetkiyi kötüye kullanmak</td><td>Akademi / Generallikten ihraç</td></tr>
        <tr><td><strong>X-3</strong></td><td>İllegal faaliyetler / gizlilik sızıntısı</td><td>Kalıcı ihraç</td></tr>
        <tr><td><strong>Y-1</strong></td><td>Abuse (OF-1 – OF-9 personel tarafından)</td><td>Kalıcı ihraç + Kara Liste</td></tr>
        <tr><td><strong>Y-2</strong></td><td>Abuse (GK+ üst personel tarafından)</td><td>Kalıcı ihraç + Kara Liste + Sunucu Yasaklaması</td></tr>
        <tr><td><strong>Y-3</strong></td><td>Örgütlenmek / rakip zararlı gruplara katılmak</td><td>Kalıcı ihraç + Kara Liste + Kalıcı Ban</td></tr>
      </tbody>
    </table>
  </div>

  <div data-block="tab" data-tab-title="Yürürlükler" data-tab-icon="🌐">
    <h2>5. İnaktiflik, Emeklilik, Geri Dönüş ve Ban Dönüş Yürürlükleri</h2>

    <h3>A. İnaktiflik Yürürlüğü</h3>
    <ul>
      <li>İnaktiflik, geçerli mazeretle oyuna giremeyecek personele verilen özel izindir ve <strong>en fazla ayda 1 kez</strong> alınabilir.</li>
      <li>1 haftayı aşan taleplerde <strong>Genelkurmay Başkanlık Heyeti / Akademi Yönetimi</strong> etiketlenir.</li>
      <li>İnaktiflik iznindeki personel <strong>tenzil edilemez</strong>; ancak izinliyken oyunda aktif görülürse disiplin işlemi uygulanır.</li>
    </ul>
    <table>
      <thead>
        <tr><th>Mazeret Türü</th><th>En Az Süre</th><th>En Fazla Süre</th><th>Not</th></tr>
      </thead>
      <tbody>
        <tr><td>Ailesel Sorunlar</td><td>3 Gün</td><td>10 Gün</td><td>Uzarsa GKB Heyetine bildirilir.</td></tr>
        <tr><td>Kişisel Sorunlar</td><td>3 Gün</td><td>7 Gün</td><td>Standart izin.</td></tr>
        <tr><td>Hastalık / Sağlık</td><td>3 Gün</td><td>7 Gün</td><td>Uzarsa GKB Heyetine bildirilir.</td></tr>
        <tr><td>Tatil / Seyahat</td><td>3 Gün</td><td>14 Gün</td><td>Önceden bildirim şarttır.</td></tr>
      </tbody>
    </table>

    <h3>B. Emeklilik Yürürlüğü</h3>
    <ul>
      <li>Disiplin suçu ve kara liste kaydı olmadan, onurlu hizmet süresini tamamlayarak ayrılmak isteyen OF-1/A+ personeller <strong>Emekli Personel</strong> statüsüne başvurabilir.</li>
      <li>Emeklilik onaylandığında aktif komuta ve admin yetkileri devredilir; onursal statü korunur.</li>
    </ul>

    <h3>C. Geri Dönüş Yürürlüğü</h3>
    <ul>
      <li>Onurlu emeklilik veya izinli ayrılık sonrası dönmek isteyen personeller Akademi Yönetimine başvurur.</li>
      <li>Kadro durumuna göre önceki rütbesinin <strong>1–2 kademe altından</strong> (veya oryantasyon sınavı ile) göreve iade edilir.</li>
    </ul>

    <h3>D. Ban Dönüş Yürürlüğü</h3>
    <ul>
      <li>Ban Affı Kurulu tarafından affedilen kişiler doğrudan eski subay/general rütbesine dönemez.</li>
      <li>Temel rütbeden başlayarak belirlenen deneme sürecinde temiz sicil ve aktiflik sergilemek zorundadır. Ağır ihanet/abuse (Y-1..Y-3) suçları kapsam dışıdır.</li>
    </ul>
  </div>

  <div data-block="tab" data-tab-title="Madalya Rehberi" data-tab-icon="🏅">
    <h2>6. İdari Kurul &amp; Akademi Madalya Rehberi</h2>
    <table>
      <thead>
        <tr><th>Madalya / Nişan</th><th>Verilme Kriteri</th><th>Yetkili Makam</th></tr>
      </thead>
      <tbody>
        <tr><td><strong>Kurul Üstün Onur Belgesi</strong></td><td>Kurulun en değerli ve prestijli onur belgesi.</td><td>Yalnızca İdari Kurul Lideri &amp; Ordu Yönetimi</td></tr>
        <tr><td><strong>Üstün Hizmet Madalyası</strong></td><td>Üstün disiplin, saygı ve örnek hizmet gösteren generaller.</td><td>GKB &amp; Yönetim Kurulu</td></tr>
        <tr><td><strong>Kurul Gelişim Madalyası</strong></td><td>Akademi/Kurulun gidişatını olumlu yönde değiştiren başarılı liderler.</td><td>GKB &amp; Yönetim Kurulu</td></tr>
        <tr><td><strong>Takdir Nişanı</strong></td><td>Yaptığı icraatlarla komuta kademesinden övgü toplayan generaller.</td><td>Genelkurmay Başkanlığı</td></tr>
        <tr><td><strong>Generallik Liyakat Nişanı</strong></td><td>Generalliğe uygunluğunu ve yetkinliğini kanıtlayan personeller.</td><td>Genelkurmay Başkanlığı</td></tr>
        <tr><td><strong>Sadakat Madalyası</strong></td><td>Hizmetlerini kesintisiz ve sadakatle sürdüren personeller.</td><td>Genelkurmay Başkanlığı</td></tr>
        <tr><td><strong>Aktiflik Madalyası</strong></td><td>Düzenli rapor giren ve oyunda yüksek aktiflik sağlayan personeller.</td><td>EDOK / DLK Başkanlığı &amp; GKB</td></tr>
        <tr><td><strong>Eğitim Denetim Madalyası</strong></td><td>Düzenli ve adil şekilde subay eğitim denetimi yürüten personeller.</td><td>Akademi Yönetimi / GKB</td></tr>
      </tbody>
    </table>
  </div>
</div>`,
    },

    // ═══════════════════════════════════════════════════════════════════════
    // 4. TMT HARP AKADEMİSİ & GENERAL KILAVUZU (5 SEKME)
    // ═══════════════════════════════════════════════════════════════════════
    {
      _id: 'tmt-harp-akademisi-general-kilavuzu',
      seedVersion: WIKI_SEED_VERSION,
      title: 'TMT Harp Akademisi & General Yönetim Kılavuzu',
      summary: 'OF-6 Tuğgeneral’den Genelkurmay ve YAŞ’a kadar görev tanımları, Genel Branş Denetimi (GBD), Patrol/Etkinlik standartları, giyim/yaklaşım ve Kurmay staj müfredatı.',
      category: 'Akademi & İdari Kurul',
      cover: '',
      status: 'published',
      pinned: true,
      contentFormat: 'doc',
      docSettings: { pageMode: 'pageless', margins: 'normal', orientation: 'portrait', pageTint: 'default' },
      content: `
<p data-block="title" data-align="center">TMT Harp Akademisi &amp; General Yönetim Kılavuzu</p>
<p data-block="subtitle" data-align="center">OF-6 Tuğgeneral – Genelkurmay – YAŞ Operasyon, Denetim ve Liderlik Standartları</p>

<div data-block="tabs">
  <div data-block="tab" data-tab-title="Rütbe Görevleri" data-tab-icon="⭐" data-tab-default="1">
    <h2>1. General ve Üst Komuta Görev Tanımları</h2>
    <table>
      <thead>
        <tr><th>Rütbe</th><th>Ana Görev ve Yetkiler</th></tr>
      </thead>
      <tbody>
        <tr><td><strong>OF-6 Tuğgeneral &amp; OF-7 Tümgeneral</strong></td><td>Saha Generali olarak EDOK veya DLK kolunda görev yapar. Patrol, Doğru-Yanlış ve Sword etkinlikleri düzenler; haftalık aktiflik raporu girer; subaylara eğitim emri verebilir; kanıtla tutanak/tenzil talebinde bulunabilir.</td></tr>
        <tr><td><strong>OF-8 Korgeneral</strong></td><td>Kıdemli Komuta Generali olarak haftalık Genel Branş Denetimlerinde (GBD) <strong>Co-Host</strong> olur, branşların istek/şikâyetlerini not alır, subay eğitimlerini denetler, patrol ve etkinlik yürütür.</td></tr>
        <tr><td><strong>OF-9 Orgeneral</strong></td><td>Kıdemli Komuta Generali olarak GBD Co-Hostluğu, Subay Akademisi eğitimleri, ana sunucu <strong>Rehber Etkinliği</strong>, subay eğitim denetimi ve <strong>Genelkurmay Stajı</strong> sorumluluğunu taşır.</td></tr>
        <tr><td><strong>Genelkurmay (GK)</strong></td><td>Maksimum <strong>15 aktif kota</strong>. Oyun içi ban/kick yetkisine sahiptir. EDOK/DLK kollarını yönetir, generalleri gizli/açık denetler, GBD hostluğu yapar, haftalık sayım ve terfi/tenzil değerlendirmelerini sunar.</td></tr>
        <tr><td><strong>Genelkurmay Başkanı (GKB)</strong></td><td>EDOK, DLK ve tüm Akademi operasyonlarının en üst yöneticisidir. General konferans ve toplantılarını yönetir.</td></tr>
        <tr><td><strong>Yüksek Askerî Şûra (YAŞ)</strong></td><td>Stratejik danışma, üst denetim, toplantı gözetmenliği ve general kadrosunun genel liyakat değerlendirmesini yürütür.</td></tr>
      </tbody>
    </table>

    <div data-block="callout" data-callout="info">
      <p><strong>Haftalık Asgarî Standart:</strong> Her OF-6 – OF-9 General haftada en az <strong>1 oyun içi etkinlik/eğitim</strong> düzenlemek ve <strong>1 yerel saat + kronometreli aktiflik raporu</strong> girmekle yükümlüdür.</p>
    </div>
  </div>

  <div data-block="tab" data-tab-title="Genel Branş Denetimi" data-tab-icon="🔍">
    <h2>2. Genel Branş Denetimi (GBD) Protokolü</h2>
    <p>Genel Branş Denetimi yalnızca <strong>Genelkurmay ve Genelkurmay Başkanı</strong> tarafından hostlanabilir; <strong>OF-8 Korgeneral ve OF-9 Orgeneraller</strong> Co-Host olarak katılır. <strong>Denetim, branş alımlarından önceliklidir!</strong></p>

    <h3>Adım Adım Uygulama</h3>
    <ol>
      <li>Denetim yalnızca <strong>16.00 – 20.00</strong> saatleri arasında yapılır. Öncesinde <strong>denetim-izin</strong> kanalından izin alınır.</li>
      <li>Denetimden <strong>1 saat önce</strong> Ana TMT <code>#denetim-duyuru</code> kanalına resmî formatla duyuru geçilir; <strong>20 dakika kala</strong> hatırlatma yapılır.</li>
      <li>Oyunda <code>:n</code> komutuyla tüm branşlar denetim alanına çağrılır.</li>
      <li>Denetim sırası her zaman <strong>Askerî İnzibat</strong>’tan başlar; ardından ÖKK, HKK, KKK, JGK, Hudut Müfettişleri ve TSK sırasıyla denetlenir.</li>
      <li>Her branşın mevcut sayısı (<code>Subay+ / Personel</code>), tekmil düzeni, istek ve şikâyetleri eksiksiz kaydedilir.</li>
      <li>Bitişte branş liderleri <strong>Wedge</strong> düzenine alınır, ekran görüntüsü çekilir ve <strong>denetim-rapor</strong> kanalına işlenir.</li>
    </ol>

    <h3>Resmî GBD Rapor Formatı</h3>
    <pre><code>Denetim Hostu:
Co-Host(lar):
Toplam Personel Sayısı:

Branş Mevcutları:
• Kara Kuvvetleri Komutanlığı:
• Hava Kuvvetleri Komutanlığı:
• Özel Kuvvetler Komutanlığı:
• Askerî İnzibat:
• Jandarma Genel Komutanlığı:
• Hudut Müfettişleri:
• Türk Silahlı Kuvvetleri:

İstek / Şikâyetler:
• KKK:
• HKK:
• ÖKK:
• AS.İZ:
• JGK:
• HM:
• TSK:

SS: [Ekran Görüntüsü]</code></pre>
  </div>

  <div data-block="tab" data-tab-title="Patrol ve Etkinlikler" data-tab-icon="🚓">
    <h2>3. Patrol, Doğru-Yanlış ve Sword Etkinlik Rehberi</h2>

    <h3>A. Patrol Etkinliği (8 Adım)</h3>
    <ol>
      <li><code>#etkinlik-izin</code> kanalından tarih/saat belirterek izin alınır.</li>
      <li>Onay sonrası Ana TMT <code>#personel-duyuru</code> kanalından duyuru yapılır.</li>
      <li>Oyunda <code>:n Saat xx.xx'de Patrol etkinliği olacaktır, tüm branşlar araçlarıyla denetim alanına!</code> anonsu geçilir.</li>
      <li>Branş katılımları sayılır. Konvoy, devriye, koşu, isyancıya karşı taktik devriye gibi <strong>dinamik ve eğlenceli</strong> senaryolar uygulanır (kısa ve sıkıcı patrol yasaktır).</li>
      <li>Bitişte branş üsleri dışında uygun bir alanda <strong>Wedge/STS</strong> ile SS alınır ve rapor girilir.</li>
    </ol>

    <h3>B. Doğru-Yanlış &amp; Bilgi Yarışması (Örnek TMT Soruları)</h3>
    <ul>
      <li>TMT ne zaman açıldı? <strong>(19 Aralık 2026)</strong></li>
      <li>Eko YouTube kanalını ne zaman açtı? <strong>(9 Mayıs 2023)</strong></li>
      <li>Eko’nun TMT’yi kurma amacı nedir? <strong>(Herkesin eğlenmesi ve kaliteli askerî topluluk ortamı)</strong></li>
    </ul>

    <h3>C. Sword Etkinliği</h3>
    <p>Katılımcılar arena/etkinlik alanına toplanır, <code>:sword [İsim]</code> komutuyla eşleşmeli müsabakalar yaptırılır, bitişte SS alınarak rapor kanalına işlenir.</p>
  </div>

  <div data-block="tab" data-tab-title="Yaklaşım ve Üniforma" data-tab-icon="🤝">
    <h2>4. Personel Yaklaşım, Üniforma ve Toplantı Disiplini</h2>

    <h3>General Yaklaşım Örnekleri</h3>
    <ul>
      <li>✅ <strong>Bir Er eğitim istediğinde:</strong> General olduğunuzu, temel eğitimleri Subayların (MR) verdiğini nazikçe açıklayıp müsait bir subaya yönlendirirsiniz.</li>
      <li>✅ <strong>Yeni oyuncu hafif kural ihlali yaptığında:</strong> Hemen yasaklamak yerine önce kuralları ve hitabı öğretir, kasıtlı tekrarda kanıtla işlem yaparsınız.</li>
      <li>✅ <strong>Giyim/gramer hatası görüldüğünde:</strong> Önce nazikçe uyarır, devamında destek/disiplin kaydı açarsınız.</li>
    </ul>

    <h3>General Üniforma ve Görünüm Standartları</h3>
    <div data-block="callout" data-callout="warn">
      <p>OS takımında bulunan her General yalnızca <strong>resmî General üniforması</strong> ve subay odasındaki uygun yüzleri kullanmalıdır. <strong>Yasaklar:</strong> (1) Sivil/troll aksesuarları kaldırmamak, (2) Üniforma kombinasyonu yapmak, (3) Kıyafetsiz dolaşmak (YK hariç), (4) Görev dışı izinsiz TSK takımına geçmek.</p>
    </div>

    <h3>Resmî Toplantı Kuralları</h3>
    <p>Her resmî General toplantısında <strong>Toplantı Hostu (GKB/GKBY)</strong>, <strong>Toplantı Denetmeni (YAŞ+)</strong> ve <strong>Toplantı Moderatörü</strong> bulunur. Toplantı sırasında cıvıtmak, müzik açmak, en hafif argo/küfür kullanmak, kürsü ihlali yapmak veya personellerin sorunlarıyla alay etmek <strong>doğrudan ağır disiplin ve yasaklama sebebidir</strong>.</p>
  </div>

  <div data-block="tab" data-tab-title="Genelkurmay Stajı" data-tab-icon="🎓">
    <h2>5. Genelkurmay Staj ve Gizli Denetleme Müfredatı</h2>
    <h3>Aşama I &amp; II — Kurmaylık İlkeleri</h3>
    <ul>
      <li><strong>Disiplin:</strong> Kanun ve kurallara tam riayet, görevi nizam ve intizam içinde kusursuz yerine getirmek.</li>
      <li><strong>Otoriter Liderlik:</strong> Kuralları tavizsiz ama adil biçimde uygulamak; gücü kişisel ego için değil, ordunun ve personelin iyiliği için kullanmak.</li>
      <li><strong>Merkezî Kurul Bilinci:</strong> TMT’nin stratejik yönetim organı olan Yönetim Kurulu kararlarına tam bağlılık.</li>
    </ul>

    <h3>Gizli General Denetleme Usulü</h3>
    <p>Genelkurmaylar, OF-6 – OF-9 generallerin saha tutumunu, Türkçesini ve personele yaklaşımını fark edilmeden denetler. Raporlarda <strong>denetlenen isim, rütbe, komuta kolu (EDOK/DLK), saat, tarih ve eksiksiz ekran görüntüsü/video kanıtı</strong> yer alması zorunludur.</p>
  </div>
</div>`,
    },

    // ═══════════════════════════════════════════════════════════════════════
    // 5. TMT ASKERÎ İNZİBAT — RESMÎ EĞİTİM & MEVZUAT REHBERİ (4 SEKME)
    // ═══════════════════════════════════════════════════════════════════════
    {
      _id: 'tmt-askeri-inzibat-egitim-rehberi',
      seedVersion: WIKI_SEED_VERSION,
      title: 'TMT Askerî İnzibat — Resmî Eğitim ve Görev Rehberi',
      summary: 'Güncellenmiş Askerî İnzibat rütbe hiyerarşisi, temel kurallar, salute/denetim/nöbet düzeni, ceza infaz yetkileri ve 18 formasyonlu fiziksel eğitim rehberi.',
      category: 'Branşlar',
      cover: '',
      status: 'published',
      pinned: false,
      contentFormat: 'doc',
      docSettings: { pageMode: 'pageless', margins: 'normal', orientation: 'portrait', pageTint: 'default' },
      content: `
<p data-block="title" data-align="center">| TMT | Askerî İnzibat — Resmî Eğitim ve Görev Rehberi</p>
<p data-block="subtitle" data-align="center">Ordu İçi Disiplin, Asayiş, Ceza İnfazı ve Fiziksel Formasyon Kılavuzu</p>

<div data-block="tabs">
  <div data-block="tab" data-tab-title="Rütbeler ve Temel Kurallar" data-tab-icon="📋" data-tab-default="1">
    <h2>1. Güncel Askerî İnzibat Rütbe Hiyerarşisi</h2>
    <div data-block="columns" data-cols="3">
      <div data-block="col">
        <h4>Alt Kademe (LR)</h4>
        <ol>
          <li>Öğrenci</li>
          <li>Memur</li>
          <li>Onbaşı</li>
          <li>Polis Memuru</li>
          <li>Çavuş</li>
          <li>Üstçavuş</li>
          <li>Başçavuş</li>
        </ol>
      </div>
      <div data-block="col">
        <h4>Subay Kademesi (MR)</h4>
        <ol>
          <li>Subay</li>
          <li>Teğmen</li>
          <li>Yüzbaşı</li>
          <li>Binbaşı</li>
          <li>Yarbay</li>
          <li>Albay</li>
        </ol>
      </div>
      <div data-block="col">
        <h4>Üst Komuta (HR/HC)</h4>
        <ol>
          <li>Askerî İnzibat Amiri</li>
          <li>Askerî İnzibat Şef Yardımcısı</li>
          <li>Askerî İnzibat Şefi</li>
          <li>Askerî İnzibat Komiser Yardımcısı</li>
          <li>Askerî İnzibat Komiseri</li>
        </ol>
      </div>
    </div>

    <h3>Temel Davranış ve İletişim Kuralları</h3>
    <ul>
      <li>Her As.İz. personeli TMT’ye bağlı tüm alanlarda <strong>dil bilgisi kurallarına</strong> eksiksiz uyar.</li>
      <li>Askerî İnzibat’ın altın kuralı <strong>emre itaattir</strong> (YKBY+ dışındaki abuse emirler hariç).</li>
      <li>İnzibat dışı bir personelle konuşurken <code>/w</code>, İnzibat içi personelle konuşurken <code>/t</code> komutu kullanılır.</li>
      <li>Yürüyüşlerde <strong>90° keskin dönüş açısı</strong> korunur; komutların başına <code>/e</code> eklenir.</li>
      <li>STS hizasında her zaman <strong>rütbe sırası</strong> esas alınır.</li>
      <li>İnzibat içi operasyonlarda yalnızca <strong>Yönetim Kurulu</strong> ve <strong>As.İz. üst komutanları</strong> emir verebilir.</li>
    </ul>
  </div>

  <div data-block="tab" data-tab-title="Salute, Denetim ve Nöbet" data-tab-icon="🫡">
    <h2>2. Salute, Denetim ve Nöbet Kuralları</h2>

    <h3>Salute (Selam) Kuralları</h3>
    <ul>
      <li>As.İz. üstleriniz ve Yönetim Kurulu hariç, size selam verilmedikçe selam durma zorunluluğu yoktur (Genel Denetimler hariç).</li>
      <li>Aynı ortamda birden fazla üst bulunduğunda <strong>en yüksek makama</strong> öncelikli selam durulur.</li>
      <li>Oyundan ayrılmadan önce izin alınan üstün önünde selam durulur ve ardından çıkış yapılır.</li>
    </ul>

    <h3>Denetim Kuralları</h3>
    <ul>
      <li>Denetim süresince AFK kalmak, yerinden ayrılmak ve izinsiz konuşmak kesinlikle yasaktır.</li>
      <li>Denetim başladığında <strong>AtEase</strong> pozisyonuna geçilir; host geldiğinde herkes <strong>Salute</strong> durur.</li>
      <li>Tekmiller <code>/w</code> ile verilir ve tekmil sonrası tekrar <strong>AtEase</strong> pozisyonuna dönülür.</li>
    </ul>

    <h3>Nöbet Kuralları</h3>
    <ul>
      <li>Nöbet esnasında AFK kalmak, bölgeyi terk etmek ve üst soru sormadan konuşmak yasaktır.</li>
      <li>Yönetim Kurulu veya As.İz. üstü gelmediği sürece nöbette gereksiz salute durulmaz.</li>
    </ul>
  </div>

  <div data-block="tab" data-tab-title="Ceza Yetkileri ve İnfaz" data-tab-icon="⚖️">
    <h2>3. Ceza Yetkileri ve İnfaz Prosedürü</h2>
    <ul>
      <li><strong>Öğrenci</strong> rütbesindeki personeller doğrudan ceza yazamaz; kanıtla şikâyet kanalına rapor girer.</li>
      <li>Yönetim Kurulu emri hariç <strong>hiç kimseye kanıtsız ceza kesilemez</strong>.</li>
      <li>Askerî İnzibat, TMT içerisinde resmî ceza kesme ve diğer branşların cezalarını infaz etme yetkisine sahip ana kolluk branşıdır.</li>
      <li>Ceza alan her personelin <strong>itiraz hakkı</strong> saklıdır.</li>
    </ul>

    <h3>Ceza Şartları ve Takibi</h3>
    <table>
      <thead>
        <tr><th>Ceza Türü</th><th>Asgarî Rütbe Şartı</th><th>Süreç</th></tr>
      </thead>
      <tbody>
        <tr><td><strong>Gözaltı Cezası</strong></td><td>OR-1/A+</td><td>Ön uyarı → Kanıt → <code>#arananlar</code> (3 gün süre) → İnfaz sonrası <code>#ceza-işlem</code></td></tr>
        <tr><td><strong>Jack (GJ/JJ) Cezası</strong></td><td>OR-2+</td><td>Ön uyarı → Kanıt → <code>#arananlar</code> (3 gün süre) → 3 günde çekilmezse tenzil süreci</td></tr>
      </tbody>
    </table>

    <h3>Ceza İnfazı (Çektirme) Standartları</h3>
    <ul>
      <li>Personele ceza çektirirken <code>:team [Tam İsim] Hapis</code> komutu kullanılır.</li>
      <li>İnfaz sırasında AFK kalmak veya “?”, “...” gibi gayriciddi ifadeler kullanmak yasaktır.</li>
      <li>Cezayı kesen personel sürecin takibinden sorumludur; adil, kararlı ve tavizsiz davranılır.</li>
    </ul>
  </div>

  <div data-block="tab" data-tab-title="Fiziksel Eğitim ve Formasyonlar" data-tab-icon="📐">
    <h2>4. Fiziksel Bilgi Eğitimi, SFL ve 18 Formasyon</h2>
    <h3>SFL Hızlı İşaret Komutları</h3>
    <table>
      <thead>
        <tr><th>İşaret</th><th>Anlamı</th></tr>
      </thead>
      <tbody>
        <tr><td><code>?</code></td><td>Hazır mısınız?</td></tr>
        <tr><td><code>.</code></td><td>Hazırım.</td></tr>
        <tr><td><code>!</code></td><td>İleri, marş!</td></tr>
        <tr><td><code>/</code></td><td>Hazır değilim.</td></tr>
      </tbody>
    </table>

    <h3>Formasyon Geçiş Disiplini</h3>
    <ul>
      <li>As.İz. formasyonlarına <strong>2 saniye aralıkla</strong> çıkılır; geçişlerde tool elde tutulmaz, hizaya geçildikten sonra alınır.</li>
      <li>Komutlarda yalnızca ilk harf ya da tüm baş harfler büyük olabilir (<code>Sağ kanat</code> / <code>Sağ Kanat</code>).</li>
      <li><strong>18 Formasyon:</strong> Wedge, Sağ/Sol Kanat, Ters Wedge, Ters Sağ/Sol Kanat, Kutu, Hapis, STS, SFL, Çoklu STS, Çoklu SFL, Sağ/Sol/Çift Sütun, Ters Sağ/Sol/Çift Sütun.</li>
      <li><strong>Dönmeler / Yüzler / Çaprazlar:</strong> Sağa/Sola/Geriye/Merkez hizaya dön; Sağ/Sol/Arka/Merkez/Kontrol/Kilit yüz; Sağ/Sol çapraz (45°).</li>
    </ul>

    <div data-block="callout" data-callout="warn">
      <p><strong>MR Eğitmen Sorumluluğu:</strong> Tüm As.İz. Subayları (MR) eğitimleri bu rehbere eksiksiz uygun yürütmekle yükümlüdür. Eksik veya aşırı kısa tutulan eğitimler Akademi ve As.İz. Yönetimi tarafından denetlenir.</p>
    </div>
  </div>
</div>`,
    },
  ];
}

function buildRankWikiSeeds() {
  return {
    sections: [
      {
        _id: 'subay-akademisi',
        name: 'Subay Akademisi Özel Arşivi',
        description: 'OF-1/A Asteğmen ve üzeri subaylar için sınav, eğitim hostlama ve denetim şablonları.',
        icon: '🎓',
        minRank: 80, // OF-1/A Asteğmen
        maxRank: 255,
        allowHigher: true,
        order: 1,
      },
      {
        _id: 'harp-akademisi',
        name: 'Harp Akademisi Arşivi',
        description: 'OF-6 Tuğgeneral ve üzeri komuta kadrosu için gizli denetleme, Komuta Kolları (EDOK/DLK) yönetimi ve Genelkurmay staj dosyaları.',
        icon: '⚔️',
        minRank: 115, // OF-6 Tuğgeneral
        maxRank: 255,
        allowHigher: true,
        order: 2,
      },
      {
        _id: 'askeri-inzibat',
        name: 'Askerî İnzibat Arşivi',
        description: 'Askerî İnzibat eğitim ve görev rehberi. Ana TMT grubunda rütbesi olan personel okuyabilir.',
        icon: '🛡️',
        minRank: 5, // OR-1/A Acemi Er (özel wiki branşa değil ana rütbeye bakar)
        maxRank: 255,
        allowHigher: true,
        order: 3,
      },
    ],
    posts: [
      {
        _id: 'tmt-subay-ozel-host-kilavuzu',
        wikiId: 'subay-akademisi',
        seedVersion: WIKI_SEED_VERSION,
        title: 'Subay Eğitim Hostlama & Log Kontrol Kılavuzu',
        summary: 'Eğitim hostlama adım sırası, geçerli log/SS kriterleri ve sık yapılan hatalar.',
        status: 'published',
        pinned: true,
        contentFormat: 'doc',
        docSettings: { pageMode: 'pageless', margins: 'normal', orientation: 'portrait', pageTint: 'default' },
        content: `
<p data-block="title">Subay Eğitim Hostlama &amp; Log Kontrol Protokolü</p>
<div data-block="tabs">
  <div data-block="tab" data-tab-title="Eğitim Nasıl Yapılır?" data-tab-icon="🎯" data-tab-default="1">
    <h2>Adım Adım Eğitim Hostlama</h2>
    <ol>
      <li><strong>İzin:</strong> Akademi sunucusunda ilgili izin kanalından saat ve tür belirterek onay alın.</li>
      <li><strong>Duyuru:</strong> Onay sonrası resmî şablonla duyuru atın ve en az 5 dakika toplanma süresi tanıyın.</li>
      <li><strong>Açılış:</strong> Kendinizi tanıtın, hitap ve K.İ. kurallarını hatırlatın, doküman sırasını takip edin.</li>
      <li><strong>Uygulama:</strong> Teorik anlatım sonrası mutlaka pratik (dönme/formasyon veya soru-cevap) yaptırın.</li>
      <li><strong>Kapanış &amp; SS:</strong> Wedge düzeninde tam ekran, yerel saat ve katılımcı isimleri görünür SS alın; 15 dakika içinde rapor kanalına girin.</li>
    </ol>
  </div>
  <div data-block="tab" data-tab-title="Log Kontrol Standartları" data-tab-icon="✅">
    <h2>Eğitim ve Aktiflik Logu Nasıl Kontrol Edilir?</h2>
    <ul>
      <li><strong>Zorunlu Kanıt:</strong> Ekran görüntüsünde yerel saat, tarih (veya kronometre), katılımcı listesi ve eğitim alanı net görünmelidir.</li>
      <li><strong>Süre Kontrolü:</strong> Aşırı kısa, eksik aşamalı veya kopyalanmış eski SS içeren loglar <strong>REDDEDİLİR</strong>.</li>
      <li><strong>Yazım &amp; Format:</strong> Eksik alan (İsim, Rütbe, Tür, Katılanlar, Geçenler, SS) varsa düzeltme istenir.</li>
      <li><strong>Onay:</strong> Tüm şartları sağlayan raporlar onay tepkisiyle kayda alınır ve haftalık sayıma işlenir.</li>
    </ul>
  </div>
</div>`,
      },
      {
        _id: 'tmt-general-ozel-denetim-staj',
        wikiId: 'harp-akademisi',
        seedVersion: WIKI_SEED_VERSION,
        title: 'Genelkurmay Gizli Denetleme & Komuta Kolları Yönetim Protokolü',
        summary: 'General gizli denetimi, EDOK/DLK haftalık performans puanlaması, disiplin tutanağı ve GKB toplantı prosedürü.',
        status: 'published',
        pinned: true,
        contentFormat: 'doc',
        docSettings: { pageMode: 'pageless', margins: 'normal', orientation: 'portrait', pageTint: 'default' },
        content: `
<p data-block="title">Genelkurmay Gizli Denetleme &amp; Komuta Kolları Yönetim Protokolü</p>
<div data-block="tabs">
  <div data-block="tab" data-tab-title="Gizli Denetleme" data-tab-icon="🕵️" data-tab-default="1">
    <h2>General Gizli Denetleme Usulü</h2>
    <ul>
      <li>Denetim sırasında fark edilmemek esastır (gözlem noktası / AFK taklidi / mesafeli takip).</li>
      <li>Denetlenen generalin üniforması, dil bilgisi, alt rütbelere yaklaşımı ve görev ciddiyeti tam SS/video ile belgelenir.</li>
      <li>Raporlarda <strong>Denetleyen, Denetlenen, Rütbe / Komuta Kolu (EDOK-DLK), Tarih-Saat, Gözlem Özeti ve Kanıt</strong> eksiksiz yazılır.</li>
    </ul>
  </div>
  <div data-block="tab" data-tab-title="Disiplin Tutanağı" data-tab-icon="⚖️">
    <h2>Resmî Disiplin Karar Tutanağı Şablonu</h2>
    <pre><code>DİSİPLİN KARAR TUTANAĞI
- Personel:
- Rütbe / Komuta Kolu:
- İhlal Kodu (A/B/C/X/Y):
- Olay Özeti &amp; Savunma:
- Verilen Ceza:
- Karar Tarihi:
- Karar Makamı:
Durum: Tebliğ Edildi</code></pre>
  </div>
  <div data-block="tab" data-tab-title="Performans Değerlendirme" data-tab-icon="📊">
    <h2>Haftalık Görev &amp; Terfi Heyet Kriterleri</h2>
    <ul>
      <li>Haftalık en az 1 etkinlik/eğitim + 1 kronometreli aktiflik raporu.</li>
      <li>OF-8 / OF-9 için düzenli GBD Co-Host katılımı ve subay eğitim denetimi.</li>
      <li>Sıfır B-2/C-1 ve üzeri aktif disiplin cezası.</li>
      <li>Genelkurmay adayı OF-9’lar için 1 haftalık staj ve Akademi Komuta Heyeti oy çokluğu.</li>
    </ul>
  </div>
</div>`,
      },
    ],
  };
}

module.exports = {
  WIKI_SEED_VERSION,
  AUTHOR_ID,
  AUTHOR_NAME,
  MOVED_TO_RANK_WIKI,
  RENAMES,
  buildMovedWikiDocs,
  buildRankWikiSeeds,
};
