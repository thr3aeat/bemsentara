/* TMT Wiki — Google Docs tarzı tam özellikli zengin metin düzenleyici & görüntüleyici.
   Sıfır dış bağımlılık, CSP (style-src 'self') ile %100 uyumlu (HTML içinde style="..." kullanmaz;
   biçimleri doğrulanmış data-* öznitelikleri + CSS sınıfları + CSSOM ile uygular). */
(function () {
  'use strict';

  // ── Sabitler ve Paletler (Google Docs birebir renk & yazı tipi setleri) ──
  var GOOGLE_COLORS = [
    '#000000', '#434343', '#666666', '#999999', '#b7b7b7', '#cccccc', '#d9d9d9', '#efefef', '#f3f3f3', '#ffffff',
    '#980000', '#ff0000', '#ff9900', '#ffff00', '#00ff00', '#00ffff', '#4a86e8', '#0000ff', '#9900ff', '#ff00ff',
    '#e6b8af', '#f4cccc', '#fce5cd', '#fff2cc', '#d9ead3', '#d0e0e3', '#c9daf8', '#cfe2f3', '#d9d2e9', '#ead1dc',
    '#dd7e6b', '#ea9999', '#f9cb9c', '#ffe599', '#b6d7a8', '#a2c4c9', '#a4c2f4', '#9fc5e8', '#b4a7d6', '#d5a6bd',
    '#cc4125', '#e06666', '#f6b26b', '#ffd966', '#93c47d', '#76a5af', '#6d9eeb', '#6fa8dc', '#8e7cc3', '#c27ba0',
    '#a61c00', '#cc0000', '#e69138', '#f1c232', '#6aa84f', '#45818e', '#3c78d8', '#3d85c6', '#674ea7', '#a64d79',
    '#85200c', '#990000', '#b45f06', '#bf9000', '#38761d', '#134f5c', '#1155cc', '#0b5394', '#351c75', '#741b47',
    '#5b0f00', '#660000', '#783f04', '#7f6000', '#274e13', '#0c343d', '#1c4587', '#073763', '#20124d', '#4c1130',
  ];

  var FONTS = [
    { key: 'default', label: 'Space Grotesk (TMT)' },
    { key: 'arial', label: 'Arial' },
    { key: 'georgia', label: 'Georgia' },
    { key: 'times', label: 'Times New Roman' },
    { key: 'verdana', label: 'Verdana' },
    { key: 'trebuchet', label: 'Trebuchet MS' },
    { key: 'tahoma', label: 'Tahoma' },
    { key: 'palatino', label: 'Palatino' },
    { key: 'garamond', label: 'Garamond' },
    { key: 'courier', label: 'Courier New' },
    { key: 'consolas', label: 'Consolas (Kod)' },
    { key: 'impact', label: 'Impact' },
    { key: 'comic', label: 'Comic Sans MS' },
  ];

  var FONT_SIZES = [8, 9, 10, 11, 12, 14, 16, 18, 20, 24, 28, 32, 36, 48, 60, 72];
  var ZOOMS = [
    { val: '0.5', label: '%50' },
    { val: '0.75', label: '%75' },
    { val: '0.9', label: '%90' },
    { val: '1', label: '%100' },
    { val: '1.25', label: '%125' },
    { val: '1.5', label: '%150' },
    { val: '2', label: '%200' },
  ];

  var BLOCK_STYLES = [
    { key: 'p', label: 'Normal metin', kbd: 'Ctrl+Alt+0' },
    { key: 'title', label: 'Belge Başlığı', kbd: '' },
    { key: 'subtitle', label: 'Alt başlık', kbd: '' },
    { key: 'h1', label: 'Başlık 1', kbd: 'Ctrl+Alt+1' },
    { key: 'h2', label: 'Başlık 2', kbd: 'Ctrl+Alt+2' },
    { key: 'h3', label: 'Başlık 3', kbd: 'Ctrl+Alt+3' },
    { key: 'h4', label: 'Başlık 4', kbd: 'Ctrl+Alt+4' },
    { key: 'blockquote', label: 'Alıntı', kbd: '' },
  ];

  var SPECIAL_CHARS = {
    'Oklar': ['→', '←', '↑', '↓', '↔', '↕', '⇒', '⇐', '⇔', '➜', '➤', '➥', '↺', '↻', '⟶', '⟵'],
    'Semboller': ['★', '☆', '✓', '✔', '✕', '✖', '✦', '✧', '◆', '◇', '●', '○', '■', '□', '▲', '▼', '§', '¶', '†', '‡', '©', '®', '™', '•'],
    'Matematik': ['±', '×', '÷', '≠', '≈', '≤', '≥', '∞', '√', '∑', '∏', 'π', 'Δ', 'Ω', '°', '‰', '½', '⅓', '¼', '¾', '²', '³', '∈', '∉'],
    'Para': ['₺', '$', '€', '£', '¥', '₿', '¢', '¤', '%', '№', '#', '@', '&', '—', '–', '…'],
    'Emoji': ['🎖️', '🛡️', '⚔️', '🚩', '📌', '📢', '🔥', '⚡', '✅', '❌', '⚠️', 'ℹ️', '💡', '📝', '📚', '🏆', '🎯', '🚀', '💬', '🔒', '📅', '🕒', '👍', '👏'],
  };

  var TEMPLATES = [
    {
      name: 'Boş Belge',
      desc: 'Sıfırdan temiz bir wiki sayfası başlat.',
      html: '<p><br></p>',
    },
    {
      name: 'TMT Wiki Rehberi',
      desc: 'İçindekiler, genel bakış, bilgi kutusu ve özet tablosu.',
      html:
        '<p data-block="title">Rehber Başlığı</p>' +
        '<p data-block="subtitle">Bu rehber, TMT topluluğu üyeleri için temel bilgileri ve kuralları özetler.</p>' +
        '<div data-block="toc" data-toc="1"><div class="doc-toc-title">İçindekiler</div><ul class="doc-toc-list"></ul></div>' +
        '<h1>1. Genel Bakış</h1>' +
        '<p>Buraya konunun kısa tanıtımını ve amacını yazabilirsin.</p>' +
        '<div data-block="callout" data-callout="info"><p><strong>Bilgi:</strong> Önemli notları ve yönlendirmeleri bu kutuda vurgulayabilirsin.</p></div>' +
        '<h2>2. Temel Bilgiler</h2>' +
        '<table><thead><tr><th>Bölüm</th><th>Açıklama</th><th>Durum</th></tr></thead>' +
        '<tbody><tr><td>Örnek 1</td><td>Ayrıntılı açıklama metni</td><td>Aktif</td></tr>' +
        '<tr><td>Örnek 2</td><td>Ayrıntılı açıklama metni</td><td>Planlanıyor</td></tr></tbody></table>' +
        '<h2>3. Sık Sorulan Sorular</h2>' +
        '<details open><summary>Soru başlığı buraya yazılır</summary><p>Detaylı cevap metnini buraya ekleyebilirsin.</p></details>',
    },
    {
      name: 'Branş / Birim Tanıtımı',
      desc: 'Birim özeti, rütbe hiyerarşisi, görevler ve başvuru şartları.',
      html:
        '<p data-block="title">Birim / Branş Adı</p>' +
        '<p data-block="subtitle">Kuruluş amacı, görev alanı ve teşkilat yapısı.</p>' +
        '<div data-block="callout" data-callout="note"><p><strong>Birim Özeti:</strong> Bağlı olduğu komutanlık, lider ve katılım durumu.</p></div>' +
        '<h1>Görev ve Sorumluluklar</h1>' +
        '<ul><li>Ana görev maddesi 1</li><li>Ana görev maddesi 2</li><li>Ana görev maddesi 3</li></ul>' +
        '<h1>Rütbe ve Yapılanma</h1>' +
        '<table><thead><tr><th>Rütbe</th><th>Görev Tanımı</th><th>Gereksinim</th></tr></thead>' +
        '<tbody><tr><td>Komutan</td><td>Birim yönetimi ve koordinasyon</td><td>Atama</td></tr>' +
        '<tr><td>Subay</td><td>Eğitim ve denetim</td><td>Sınav</td></tr>' +
        '<tr><td>Üye</td><td>Aktif görev katılımı</td><td>Temel eğitim</td></tr></tbody></table>' +
        '<h1>Katılım Şartları</h1>' +
        '<ul data-block="checklist"><li data-checked="0"><input type="checkbox"><span>TMT Discord sunucusunda aktif olmak</span></li>' +
        '<li data-checked="0"><input type="checkbox"><span>Temel eğitim programını tamamlamak</span></li></ul>',
    },
    {
      name: 'Olay / Operasyon Raporu',
      desc: 'Tarih, katılımcılar, aşamalar ve değerlendirme raporu.',
      html:
        '<p data-block="title">Operasyon / Olay Raporu</p>' +
        '<p data-block="subtitle">Resmi kayıt ve değerlendirme özeti</p>' +
        '<table><tbody><tr><th>Tarih</th><td>' + new Date().toLocaleDateString('tr-TR') + '</td><th>Sorumlu</th><td>Komutan / Yazar</td></tr>' +
        '<tr><th>Kategori</th><td>Operasyon</td><th>Sonuç</th><td>Tamamlandı</td></tr></tbody></table>' +
        '<h1>Özet</h1><p>Olayın genel akışını ve hedeflerini burada özetle.</p>' +
        '<h1>Zaman Çizelgesi</h1><ol><li><strong>Hazırlık:</strong> Ekip toplanması ve brifing.</li><li><strong>Uygulama:</strong> Sahadaki adımlar.</li><li><strong>Kapanış:</strong> Değerlendirme ve geri bildirim.</li></ol>' +
        '<div data-block="callout" data-callout="tip"><p><strong>Sonuç &amp; Öğrenilenler:</strong> Bir sonraki etkinlik için öneriler.</p></div>',
    },
    {
      name: 'Toplantı Notu',
      desc: 'Gündem maddeleri, alınan kararlar ve yapılacaklar listesi.',
      html:
        '<p data-block="title">Toplantı Notları</p>' +
        '<p data-block="subtitle">' + new Date().toLocaleDateString('tr-TR') + ' · TMT Yönetim / Ekip Toplantısı</p>' +
        '<h2>Gündem</h2><ol><li>Gündem maddesi 1</li><li>Gündem maddesi 2</li></ol>' +
        '<h2>Alınan Kararlar</h2><blockquote>Buraya öne çıkan ana kararı yazabilirsin.</blockquote>' +
        '<h2>Yapılacaklar</h2>' +
        '<ul data-block="checklist"><li data-checked="0"><input type="checkbox"><span>İlk görev açıklaması</span></li>' +
        '<li data-checked="0"><input type="checkbox"><span>İkinci görev açıklaması</span></li></ul>',
    },
  ];

  var HEX_RE = /^#[0-9a-fA-F]{3}(?:[0-9a-fA-F]{3})?$/;
  var FONT_KEYS = {};
  FONTS.forEach(function (f) { FONT_KEYS[f.key] = f.label; });

  // ── DOM Yardımcıları ────────────────────────────────────────────────────
  function h(tag, attrs) {
    var el = document.createElement(tag);
    if (attrs) {
      Object.keys(attrs).forEach(function (k) {
        var v = attrs[k];
        if (v === null || v === undefined || v === false) return;
        if (k === 'class') el.className = v;
        else if (k === 'text') el.textContent = v;
        else if (k.slice(0, 2) === 'on') el.addEventListener(k.slice(2), v);
        else if (k === 'value') el.value = v;
        else if (k === 'checked') el.checked = !!v;
        else el.setAttribute(k, v === true ? '' : String(v));
      });
    }
    for (var i = 2; i < arguments.length; i++) append(el, arguments[i]);
    return el;
  }
  function append(el, c) {
    if (c === null || c === undefined || c === false) return;
    if (Array.isArray(c)) { c.forEach(function (x) { append(el, x); }); return; }
    el.appendChild(typeof c === 'string' || typeof c === 'number' ? document.createTextNode(String(c)) : c);
  }
  function clear(el) { while (el.firstChild) el.removeChild(el.firstChild); return el; }

  function svgIcon(paths) {
    var NS = 'http://www.w3.org/2000/svg';
    var svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('aria-hidden', 'true');
    (Array.isArray(paths) ? paths : [paths]).forEach(function (d) {
      var p = document.createElementNS(NS, 'path');
      p.setAttribute('d', d);
      svg.appendChild(p);
    });
    return svg;
  }

  function rgbToHex(val) {
    if (!val) return '';
    var s = String(val).trim();
    if (HEX_RE.test(s)) return s.toLowerCase();
    var m = s.match(/^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i);
    if (!m) return '';
    function toH(n) { var x = Math.max(0, Math.min(255, parseInt(n, 10))).toString(16); return x.length < 2 ? '0' + x : x; }
    return '#' + toH(m[1]) + toH(m[2]) + toH(m[3]);
  }

  function safeUrl(raw, allowRelative) {
    var s = String(raw || '').replace(/[\u0000-\u001F\u007F]/g, '').trim().slice(0, 600);
    if (!s) return '';
    if (allowRelative && s.indexOf('#') === 0 && /^#[a-zA-Z0-9_-]{1,64}$/.test(s)) return s;
    if (allowRelative && s.indexOf('/') === 0 && s.indexOf('//') !== 0 && /^\/[\w\-./?=&%#]*$/.test(s)) return s;
    try {
      var u = new URL(s);
      if (u.protocol === 'https:' || u.protocol === 'http:') return u.toString();
    } catch (_) {}
    return '';
  }

  function safeImgUrl(raw) {
    var s = String(raw || '').replace(/[\u0000-\u001F\u007F]/g, '').trim().slice(0, 600);
    if (!s) return '';
    if (/^\/public\/[\w\-./]+$/.test(s) && s.indexOf('..') < 0) return s;
    try {
      var u = new URL(s);
      if (u.protocol === 'https:') return u.toString();
    } catch (_) {}
    return '';
  }

  function youtubeId(url) {
    var m = String(url || '').match(/(?:youtube\.com\/(?:watch\?(?:.*&)?v=|embed\/|shorts\/|live\/)|youtu\.be\/)([\w-]{11})/);
    return m ? m[1] : '';
  }

  function slugifyHeading(text, idx) {
    var map = { 'ç': 'c', 'ğ': 'g', 'ı': 'i', 'İ': 'i', 'ö': 'o', 'ş': 's', 'ü': 'u', 'Ç': 'c', 'Ğ': 'g', 'Ö': 'o', 'Ş': 's', 'Ü': 'u' };
    var s = String(text || '').replace(/[çğıİöşüÇĞÖŞÜ]/g, function (c) { return map[c] || c; })
      .toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48);
    return 'h-' + (s || 'bolum') + '-' + (idx + 1);
  }

  // ── Güvenli DOM Temizleyici & CSSOM Stil Hidratörü (CSP style-src 'self') ─
  var ALLOWED_TAGS = {
    p: 1, div: 1, span: 1, br: 1, hr: 1,
    h1: 1, h2: 1, h3: 1, h4: 1, h5: 1, h6: 1,
    strong: 1, b: 1, em: 1, i: 1, u: 1, s: 1, del: 1, strike: 1, sup: 1, sub: 1, mark: 1,
    code: 1, pre: 1, blockquote: 1,
    ul: 1, ol: 1, li: 1,
    a: 1, img: 1, figure: 1, figcaption: 1,
    table: 1, thead: 1, tbody: 1, tfoot: 1, tr: 1, th: 1, td: 1,
    details: 1, summary: 1, input: 1,
  };
  var DROP_TAGS = {
    script: 1, style: 1, iframe: 1, object: 1, embed: 1, svg: 1, math: 1,
    template: 1, noscript: 1, form: 1, textarea: 1, select: 1, option: 1, button: 1,
  };
  var SAFE_DATA = [
    'data-color', 'data-bg', 'data-cell-bg', 'data-border', 'data-font', 'data-size',
    'data-align', 'data-cell-align', 'data-img-align', 'data-lh', 'data-indent',
    'data-space', 'data-cols', 'data-list-style', 'data-callout', 'data-block',
    'data-yt', 'data-width', 'data-lang', 'data-id', 'data-checked', 'data-toc', 'data-page-break',
    'data-tab-title', 'data-tab-icon', 'data-tab-default',
  ];

  function mapCssFontToKey(fontStr) {
    var f = String(fontStr || '').toLowerCase();
    if (f.indexOf('arial') >= 0 || f.indexOf('helvetica') >= 0) return 'arial';
    if (f.indexOf('georgia') >= 0) return 'georgia';
    if (f.indexOf('times') >= 0) return 'times';
    if (f.indexOf('verdana') >= 0) return 'verdana';
    if (f.indexOf('trebuchet') >= 0) return 'trebuchet';
    if (f.indexOf('tahoma') >= 0) return 'tahoma';
    if (f.indexOf('courier') >= 0) return 'courier';
    if (f.indexOf('consolas') >= 0 || f.indexOf('mono') >= 0) return 'consolas';
    if (f.indexOf('palatino') >= 0) return 'palatino';
    if (f.indexOf('garamond') >= 0) return 'garamond';
    if (f.indexOf('impact') >= 0) return 'impact';
    if (f.indexOf('comic') >= 0) return 'comic';
    return '';
  }

  function sanitizeNode(node, doc) {
    if (node.nodeType === 3) return doc.createTextNode(node.nodeValue || '');
    if (node.nodeType !== 1) return null;
    var tag = node.tagName.toLowerCase();
    if (DROP_TAGS[tag]) return null;

    // Eski <font> etiketini <span>'a dönüştür
    var outTag = tag === 'font' ? 'span' : tag;
    if (!ALLOWED_TAGS[outTag]) {
      var frag = doc.createDocumentFragment();
      for (var k = 0; k < node.childNodes.length; k++) {
        var ch = sanitizeNode(node.childNodes[k], doc);
        if (ch) frag.appendChild(ch);
      }
      return frag;
    }

    var el = doc.createElement(outTag);

    // Yapıştırılan içerikten gelen inline style / <font> ipuçlarını güvenli data-*'a çevir
    var rawStyle = node.getAttribute('style') || '';
    if (rawStyle) {
      var mColor = rawStyle.match(/(?:^|;)\s*color\s*:\s*([^;]+)/i);
      if (mColor) { var hc = rgbToHex(mColor[1]); if (hc) el.setAttribute('data-color', hc); }
      var mBg = rawStyle.match(/(?:^|;)\s*background(?:-color)?\s*:\s*([^;]+)/i);
      if (mBg && mBg[1].indexOf('transparent') < 0) {
        var hb = rgbToHex(mBg[1]);
        if (hb) el.setAttribute(outTag === 'td' || outTag === 'th' ? 'data-cell-bg' : 'data-bg', hb);
      }
      var mAlign = rawStyle.match(/(?:^|;)\s*text-align\s*:\s*(left|center|right|justify)/i);
      if (mAlign) el.setAttribute(outTag === 'td' || outTag === 'th' ? 'data-cell-align' : 'data-align', mAlign[1].toLowerCase());
      var mSize = rawStyle.match(/(?:^|;)\s*font-size\s*:\s*(\d+(?:\.\d+)?)\s*(px|pt)/i);
      if (mSize) {
        var px = Math.round(parseFloat(mSize[1]) * (mSize[2].toLowerCase() === 'pt' ? 1.333 : 1));
        if (px >= 8 && px <= 96) el.setAttribute('data-size', String(px));
      }
      var mFont = rawStyle.match(/(?:^|;)\s*font-family\s*:\s*([^;]+)/i);
      if (mFont) { var fk = mapCssFontToKey(mFont[1]); if (fk) el.setAttribute('data-font', fk); }
    }
    if (tag === 'font') {
      var fc = rgbToHex(node.getAttribute('color'));
      if (fc) el.setAttribute('data-color', fc);
      var ff = mapCssFontToKey(node.getAttribute('face'));
      if (ff) el.setAttribute('data-font', ff);
    }

    // İzin verilen data-* niteliklerini aktar
    SAFE_DATA.forEach(function (attr) {
      var v = node.getAttribute(attr);
      if (v !== null && v !== '') {
        if ((attr === 'data-color' || attr === 'data-bg' || attr === 'data-cell-bg') && !HEX_RE.test(v)) return;
        if (attr === 'data-size') { var s = parseInt(v, 10); if (!s || s < 8 || s > 96) return; v = String(s); }
        if (attr === 'data-width') { var w = parseInt(v, 10); if (!w || w < 10 || w > 100) return; v = String(w); }
        if (attr === 'data-yt' && !/^[A-Za-z0-9_-]{11}$/.test(v)) return;
        el.setAttribute(attr, v);
      }
    });

    // doc-* sınıfları
    var cls = (node.getAttribute('class') || '').split(/\s+/).filter(function (c) { return /^doc-[a-z0-9-]+$/.test(c); });
    if (cls.length) el.className = cls.join(' ');
    var idAttr = node.getAttribute('id') || '';
    if (/^[a-zA-Z0-9_-]{1,64}$/.test(idAttr)) el.id = idAttr;

    if (outTag === 'a') {
      var href = safeUrl(node.getAttribute('href'), true);
      if (href) {
        el.setAttribute('href', href);
        if (/^https?:\/\//.test(href)) {
          el.setAttribute('target', '_blank');
          el.setAttribute('rel', 'noopener noreferrer nofollow');
        }
      }
      var t = node.getAttribute('title');
      if (t) el.setAttribute('title', t.slice(0, 200));
    } else if (outTag === 'img') {
      var src = safeImgUrl(node.getAttribute('src'));
      if (!src) return null;
      el.setAttribute('src', src);
      el.setAttribute('alt', (node.getAttribute('alt') || '').slice(0, 300));
      el.setAttribute('loading', 'lazy');
      el.setAttribute('referrerpolicy', 'no-referrer');
      return el;
    } else if (outTag === 'input') {
      if ((node.getAttribute('type') || '').toLowerCase() !== 'checkbox') return null;
      el.setAttribute('type', 'checkbox');
      if (node.hasAttribute('checked') || node.checked) el.setAttribute('checked', '');
      return el;
    } else if (outTag === 'th' || outTag === 'td') {
      var cs = parseInt(node.getAttribute('colspan'), 10);
      if (cs >= 1 && cs <= 20) el.setAttribute('colspan', String(cs));
      var rs = parseInt(node.getAttribute('rowspan'), 10);
      if (rs >= 1 && rs <= 20) el.setAttribute('rowspan', String(rs));
    } else if (outTag === 'details') {
      if (node.hasAttribute('open')) el.setAttribute('open', '');
    }

    for (var i = 0; i < node.childNodes.length; i++) {
      var child = sanitizeNode(node.childNodes[i], doc);
      if (child) el.appendChild(child);
    }
    return el;
  }

  function parseCleanFragment(html) {
    var parser = new DOMParser();
    var parsed = parser.parseFromString('<div>' + String(html || '') + '</div>', 'text/html');
    var srcRoot = parsed.body.firstChild;
    var frag = document.createDocumentFragment();
    if (!srcRoot) return frag;
    for (var i = 0; i < srcRoot.childNodes.length; i++) {
      var clean = sanitizeNode(srcRoot.childNodes[i], document);
      if (clean) frag.appendChild(clean);
    }
    return frag;
  }

  /** data-* özniteliklerini CSSOM üzerinden uygular (CSP ihlali sıfır!). */
  function hydrateDocStyles(root) {
    if (!root) return;
    root.querySelectorAll('[data-color]').forEach(function (el) {
      var c = el.getAttribute('data-color');
      if (HEX_RE.test(c)) el.style.color = c;
    });
    root.querySelectorAll('[data-bg]').forEach(function (el) {
      var c = el.getAttribute('data-bg');
      if (HEX_RE.test(c)) {
        el.style.backgroundColor = c;
        el.style.borderRadius = '3px';
        el.style.padding = '0 2px';
      }
    });
    root.querySelectorAll('[data-cell-bg]').forEach(function (el) {
      var c = el.getAttribute('data-cell-bg');
      if (HEX_RE.test(c)) el.style.backgroundColor = c;
    });
    root.querySelectorAll('[data-size]').forEach(function (el) {
      var s = parseInt(el.getAttribute('data-size'), 10);
      if (s >= 8 && s <= 96) el.style.fontSize = s + 'px';
    });
    root.querySelectorAll('img[data-width]').forEach(function (img) {
      var w = parseInt(img.getAttribute('data-width'), 10);
      if (w >= 10 && w <= 100) img.style.width = w + '%';
    });
  }

  /** Editör DOM'unu CSP-güvenli, satır içi style özniteliği olmayan temiz HTML olarak dışa aktarır. */
  function serializeDocHtml(root) {
    var clone = root.cloneNode(true);
    // Discord görsel yenileyici (proxy) linklerini orijinal Discord linkine geri çevir
    clone.querySelectorAll('img[data-src-orig]').forEach(function (el) { el.setAttribute('src', el.getAttribute('data-src-orig')); el.removeAttribute('data-src-orig'); });
    clone.querySelectorAll('a[data-href-orig]').forEach(function (el) {
      if ((el.getAttribute('href') || '').indexOf('/api/discord-gorsel?') >= 0) el.setAttribute('href', el.getAttribute('data-href-orig'));
      el.removeAttribute('data-href-orig');
    });
    // Editör içi geçici öğeleri ve style özniteliklerini temizle
    clone.querySelectorAll('.gdoc-selected-img').forEach(function (el) { el.classList.remove('gdoc-selected-img'); });
    clone.querySelectorAll('[data-yt]').forEach(function (el) {
      // YouTube önizleme düğümünü sadeleştir; okuma sayfasında canlı videoBox kurulur
      var id = el.getAttribute('data-yt');
      el.removeAttribute('contenteditable');
      clear(el);
      if (id && /^[A-Za-z0-9_-]{11}$/.test(id)) {
        el.setAttribute('data-block', 'yt');
      }
    });
    clone.querySelectorAll('ul[data-block="checklist"] li').forEach(function (li) {
      var cb = li.querySelector('input[type="checkbox"]');
      var checked = !!(cb && cb.checked) || li.getAttribute('data-checked') === '1';
      li.setAttribute('data-checked', checked ? '1' : '0');
      if (cb) {
        if (checked) cb.setAttribute('checked', '');
        else cb.removeAttribute('checked');
      }
    });
    // Tüm style & contenteditable özniteliklerini kaldır
    clone.querySelectorAll('*').forEach(function (el) {
      el.removeAttribute('style');
      el.removeAttribute('contenteditable');
    });
    var cleanFrag = parseCleanFragment(clone.innerHTML);
    var holder = document.createElement('div');
    holder.appendChild(cleanFrag);
    return holder.innerHTML.trim();
  }

  // ── Markdown <-> Zengin Belge Dönüştürücü ──────────────────────────────
  function escHtml(s) {
    return String(s || '').replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function mdInlineToHtml(s) {
    s = escHtml(s);
    s = s.replace(/`([^`]+)`/g, '<code>$1</code>');
    s = s.replace(/!\[([^\]]*)\]\((https:\/\/[^\s)]+|\/public\/[\w\-./]+)\)/g, function (_, alt, url) {
      return '<figure data-block="figure" data-img-align="center"><img src="' + url + '" alt="' + alt + '" data-width="100"></figure>';
    });
    s = s.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+|\/[\w\-\/]*)\)/g, '<a href="$2">$1</a>');
    s = s.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
    s = s.replace(/(^|[^\w*])\*([^*\n]+)\*/g, '$1<em>$2</em>');
    s = s.replace(/(^|\s)_([^_\n]+)_(?=\s|$|[.,!?])/g, '$1<em>$2</em>');
    s = s.replace(/~~([^~]+)~~/g, '<del>$1</del>');
    return s;
  }

  function markdownToHtml(md) {
    var lines = String(md || '').replace(/\r\n/g, '\n').split('\n');
    var out = [], para = [], list = null, inCode = false, code = [], codeLang = '';
    function flushPara() { if (para.length) { out.push('<p>' + para.map(mdInlineToHtml).join('<br>') + '</p>'); para = []; } }
    function flushList() {
      if (!list) return;
      if (list.type === 'check') {
        out.push('<ul data-block="checklist">' + list.items.map(function (it) {
          return '<li data-checked="' + (it.done ? '1' : '0') + '"><input type="checkbox"' + (it.done ? ' checked' : '') + '><span>' + mdInlineToHtml(it.text) + '</span></li>';
        }).join('') + '</ul>');
      } else {
        out.push('<' + list.type + '>' + list.items.map(function (i) { return '<li>' + mdInlineToHtml(i) + '</li>'; }).join('') + '</' + list.type + '>');
      }
      list = null;
    }
    lines.forEach(function (line) {
      var cm = line.match(/^```([a-zA-Z0-9+#._-]*)/);
      if (cm) {
        if (inCode) {
          out.push('<pre' + (codeLang ? ' data-lang="' + escHtml(codeLang) + '"' : '') + '><code>' + escHtml(code.join('\n')) + '</code></pre>');
          code = []; codeLang = ''; inCode = false;
        } else {
          flushPara(); flushList(); inCode = true; codeLang = cm[1] || '';
        }
        return;
      }
      if (inCode) { code.push(line); return; }
      var t = line.trim();
      if (!t) { flushPara(); flushList(); return; }
      var m;
      if ((m = t.match(/^(#{1,4})\s+(.*)$/))) { flushPara(); flushList(); out.push('<h' + m[1].length + '>' + mdInlineToHtml(m[2]) + '</h' + m[1].length + '>'); return; }
      if (/^(-{3,}|\*{3,})$/.test(t)) { flushPara(); flushList(); out.push('<hr>'); return; }
      if ((m = t.match(/^>\s?(.*)$/))) { flushPara(); flushList(); out.push('<blockquote>' + mdInlineToHtml(m[1]) + '</blockquote>'); return; }
      if (youtubeId(t) && /^https?:\/\/\S+$/.test(t)) { flushPara(); flushList(); out.push('<div data-block="yt" data-yt="' + youtubeId(t) + '"></div>'); return; }
      if ((m = t.match(/^[-*]\s+\[([ xX])\]\s+(.*)$/))) {
        flushPara();
        if (!list || list.type !== 'check') { flushList(); list = { type: 'check', items: [] }; }
        list.items.push({ done: m[1].toLowerCase() === 'x', text: m[2] });
        return;
      }
      if ((m = t.match(/^[-*]\s+(.*)$/))) { flushPara(); if (!list || list.type !== 'ul') { flushList(); list = { type: 'ul', items: [] }; } list.items.push(m[1]); return; }
      if ((m = t.match(/^\d+[.)]\s+(.*)$/))) { flushPara(); if (!list || list.type !== 'ol') { flushList(); list = { type: 'ol', items: [] }; } list.items.push(m[1]); return; }
      flushList();
      para.push(t);
    });
    if (inCode) out.push('<pre><code>' + escHtml(code.join('\n')) + '</code></pre>');
    flushPara(); flushList();
    return out.length ? out.join('\n') : '<p><br></p>';
  }

  function htmlToMarkdown(root) {
    function walk(node) {
      if (node.nodeType === 3) return node.nodeValue || '';
      if (node.nodeType !== 1) return '';
      var tag = node.tagName.toLowerCase();
      var children = function () {
        var s = '';
        for (var i = 0; i < node.childNodes.length; i++) s += walk(node.childNodes[i]);
        return s;
      };
      if (tag === 'br') return '\n';
      if (tag === 'hr') return '\n---\n\n';
      if (tag === 'strong' || tag === 'b') return '**' + children() + '**';
      if (tag === 'em' || tag === 'i') return '*' + children() + '*';
      if (tag === 'del' || tag === 's' || tag === 'strike') return '~~' + children() + '~~';
      if (tag === 'code' && (!node.parentNode || node.parentNode.tagName.toLowerCase() !== 'pre')) return '`' + children() + '`';
      if (tag === 'pre') {
        var lang = node.getAttribute('data-lang') || '';
        return '\n```' + lang + '\n' + (node.textContent || '') + '\n```\n\n';
      }
      if (tag === 'a') return '[' + children() + '](' + (node.getAttribute('data-href-orig') || node.getAttribute('href') || '') + ')';
      if (tag === 'img') return '![' + (node.getAttribute('alt') || '') + '](' + (node.getAttribute('data-src-orig') || node.getAttribute('src') || '') + ')';
      if (node.getAttribute('data-yt')) return '\nhttps://youtu.be/' + node.getAttribute('data-yt') + '\n\n';
      if (tag === 'h1' || node.getAttribute('data-block') === 'title') return '\n# ' + children().trim() + '\n\n';
      if (tag === 'h2') return '\n## ' + children().trim() + '\n\n';
      if (tag === 'h3') return '\n### ' + children().trim() + '\n\n';
      if (tag === 'h4') return '\n#### ' + children().trim() + '\n\n';
      if (tag === 'blockquote') return '\n> ' + children().trim().replace(/\n/g, '\n> ') + '\n\n';
      if (tag === 'ul' && node.getAttribute('data-block') === 'checklist') {
        var items = [];
        node.querySelectorAll(':scope > li').forEach(function (li) {
          var checked = li.getAttribute('data-checked') === '1' || (li.querySelector('input') && li.querySelector('input').checked);
          items.push('- [' + (checked ? 'x' : ' ') + '] ' + (li.textContent || '').trim());
        });
        return '\n' + items.join('\n') + '\n\n';
      }
      if (tag === 'ul') {
        var uItems = [];
        node.querySelectorAll(':scope > li').forEach(function (li) { uItems.push('- ' + walk(li).trim()); });
        return '\n' + uItems.join('\n') + '\n\n';
      }
      if (tag === 'ol') {
        var oItems = [];
        node.querySelectorAll(':scope > li').forEach(function (li, idx) { oItems.push((idx + 1) + '. ' + walk(li).trim()); });
        return '\n' + oItems.join('\n') + '\n\n';
      }
      if (tag === 'table') {
        var rows = [];
        node.querySelectorAll('tr').forEach(function (tr, rIdx) {
          var cells = [];
          tr.querySelectorAll('th, td').forEach(function (c) { cells.push((c.textContent || '').trim().replace(/\|/g, '\\|')); });
          rows.push('| ' + cells.join(' | ') + ' |');
          if (rIdx === 0) rows.push('| ' + cells.map(function () { return '---'; }).join(' | ') + ' |');
        });
        return '\n' + rows.join('\n') + '\n\n';
      }
      if (tag === 'p' || tag === 'div' || tag === 'figure') {
        var inner = children().trim();
        return inner ? inner + '\n\n' : '';
      }
      return children();
    }
    return walk(root).replace(/\n{3,}/g, '\n\n').trim();
  }

  // ── Yayınlanan Zengin Belge Görüntüleyici (pagePost & Önizleme) ─────────
  function renderDoc(html, docSettings, helpers) {
    helpers = helpers || {};
    var box = h('div', { class: 'doc-content doc-published' });
    if (docSettings && docSettings.pageTint && docSettings.pageTint !== 'default') {
      box.classList.add('tint-' + docSettings.pageTint);
    }
    box.appendChild(parseCleanFragment(html || ''));
    hydrateDocStyles(box);

    // Başlıklara kimlik ata ve İçindekiler bloğunu canlı doldur
    var headings = [];
    box.querySelectorAll('h1, h2, h3, h4').forEach(function (hd, i) {
      var id = hd.id || slugifyHeading(hd.textContent, i);
      hd.id = id;
      headings.push({ id: id, level: parseInt(hd.tagName.slice(1), 10), text: (hd.textContent || '').trim() });
    });
    box.querySelectorAll('[data-block="toc"]').forEach(function (toc) {
      var ul = toc.querySelector('.doc-toc-list') || toc.appendChild(h('ul', { class: 'doc-toc-list' }));
      clear(ul);
      if (!headings.length) {
        ul.appendChild(h('li', { class: 'muted small', text: 'Belgede henüz başlık yok.' }));
      } else {
        headings.forEach(function (item) {
          ul.appendChild(h('li', { class: 'doc-toc-item-' + item.level },
            h('a', {
              href: '#' + item.id,
              text: item.text,
              onclick: function (e) {
                e.preventDefault();
                var target = box.querySelector('#' + CSS.escape(item.id));
                if (target) target.scrollIntoView({ behavior: 'smooth', block: 'start' });
              },
            })));
        });
      }
    });

    // YouTube gömmelerini canlandır
    box.querySelectorAll('[data-yt]').forEach(function (el) {
      var id = el.getAttribute('data-yt');
      if (id && helpers.videoBox) {
        var v = helpers.videoBox('https://youtu.be/' + id);
        if (v) el.replaceWith(v);
      }
    });

    // Kontrol listelerini salt okunur hale getir
    box.querySelectorAll('ul[data-block="checklist"] input[type="checkbox"]').forEach(function (cb) {
      cb.disabled = true;
    });

    // Google Docs stili Belge Sekmeleri (data-block="tabs" > data-block="tab")
    box.querySelectorAll('[data-block="tabs"]').forEach(function (tabsEl, tIdx) {
      var panels = Array.prototype.slice.call(tabsEl.children).filter(function (ch) {
        return ch.nodeType === 1 && ch.getAttribute('data-block') === 'tab';
      });
      if (!panels.length) return;
      tabsEl.classList.add('doc-tabs-ui');
      var nav = h('aside', { class: 'doc-tabs-nav', role: 'tablist', 'aria-label': 'Belge Sekmeleri' });
      var navHead = h('div', { class: 'doc-tabs-head', text: 'Belge Sekmeleri' });
      nav.appendChild(navHead);
      var stage = h('div', { class: 'doc-tabs-stage' });
      var btns = [];
      var activeIdx = 0;
      panels.forEach(function (p, i) {
        if (p.getAttribute('data-tab-default') === '1') activeIdx = i;
      });
      function activate(idx) {
        panels.forEach(function (p, i) {
          var on = i === idx;
          p.hidden = !on;
          p.classList.toggle('is-active', on);
          if (btns[i]) {
            btns[i].classList.toggle('active', on);
            btns[i].setAttribute('aria-selected', on ? 'true' : 'false');
          }
        });
      }
      panels.forEach(function (panel, idx) {
        var title = panel.getAttribute('data-tab-title') || ('Sekme ' + (idx + 1));
        var icon = panel.getAttribute('data-tab-icon') || '📄';
        var pid = panel.id || ('doc-tab-' + tIdx + '-' + idx);
        panel.id = pid;
        panel.classList.add('doc-tab-panel');
        panel.setAttribute('role', 'tabpanel');
        var btn = h('button', {
          type: 'button',
          role: 'tab',
          class: 'doc-tab-btn',
          'aria-controls': pid,
          onclick: function () { activate(idx); },
        },
          h('span', { class: 'doc-tab-ico', 'aria-hidden': 'true', text: icon }),
          h('span', { class: 'doc-tab-lbl', text: title }));
        btns.push(btn);
        nav.appendChild(btn);
        stage.appendChild(panel);
      });
      clear(tabsEl);
      tabsEl.appendChild(nav);
      tabsEl.appendChild(stage);
      activate(activeIdx);
    });

    // İç bağlantıları SPA linkine çevir
    var base = helpers.base || '';
    box.querySelectorAll('a[href]').forEach(function (a) {
      var href = a.getAttribute('href') || '';
      if (href.indexOf('/') === 0 && href.indexOf('//') !== 0) {
        a.setAttribute('href', base + href);
        a.setAttribute('data-link', '1');
      }
    });

    return box;
  }

  // ── Modal Yardımcısı ───────────────────────────────────────────────────
  function openModal(title, bodyNode, actions) {
    var bg = h('div', { class: 'modal-bg', role: 'dialog', 'aria-modal': 'true' });
    function close() { bg.remove(); document.removeEventListener('keydown', onKey); }
    function onKey(e) { if (e.key === 'Escape') close(); }
    document.addEventListener('keydown', onKey);
    bg.addEventListener('click', function (e) { if (e.target === bg) close(); });

    var footer = h('div', { class: 'btn-row section-gap' });
    (actions || []).forEach(function (a) {
      footer.appendChild(h('button', {
        type: 'button',
        class: 'btn ' + (a.cls || ''),
        text: a.label,
        onclick: function () { if (a.onClick(close) !== false) close(); },
      }));
    });

    var card = h('div', { class: 'card pad-lg modal' },
      h('div', { class: 'gdoc-modal-title' },
        h('h3', { text: title }),
        h('button', { type: 'button', class: 'btn sm ghost', text: '✕', 'aria-label': 'Kapat', onclick: close })),
      bodyNode,
      footer.childNodes.length ? footer : null);
    bg.appendChild(card);
    document.body.appendChild(bg);
    var firstInp = card.querySelector('input, textarea, select');
    if (firstInp) setTimeout(function () { firstInp.focus(); }, 20);
    return { close: close, el: bg };
  }

  // ═════════════════════════════════════════════════════════════════════════
  // ANA GOOGLE DOCS DÜZENLEYİCİ
  // ═════════════════════════════════════════════════════════════════════════
  function createEditor(opts) {
    var post = opts.post || {};
    var categories = opts.categories || [];
    var isAdmin = !!opts.isAdmin;
    var isEdit = !!opts.isEdit;
    var draftKey = 'tmt-wiki-draft-' + (opts.postId || 'new');
    var toast = opts.toast || function () {};
    var onSubmit = opts.onSubmit;
    var onCancel = opts.onCancel;
    var videoBox = opts.videoBox;
    var base = opts.base || '';

    var docSettings = Object.assign(
      { pageMode: 'paged', margins: 'normal', orientation: 'portrait', pageTint: 'default' },
      post.docSettings || {},
    );

    var ui = {
      viewMode: 'edit', // edit | view | preview | markdown
      showRuler: true,
      showOutline: window.innerWidth > 1080,
      showBlocks: false,
      spellcheck: true,
      focusMode: false,
      toolbarCollapsed: false,
      zoom: 1,
      activeColor: '#c46fc0',
      activeBg: '#ffe599',
      paintFormat: null,
      dirty: false,
      openPop: null,
      savedRange: null,
      selectedImg: null,
      activeTableCell: null,
      activeLink: null,
      slashQuery: null,
      slashIndex: 0,
      initialPlain: '',
    };

    // Undo / Redo Geçmiş Yığını
    var history = { stack: [], idx: -1, max: 100, timer: null };

    // ── Meta Veri Kontrolleri (TMT Wiki'nin tüm mevcut alanları) ──────────
    var titleInput = h('input', {
      class: 'gdoc-title-input',
      type: 'text',
      maxlength: '120',
      value: post.title || '',
      placeholder: 'Adsız Wiki Yazısı…',
      'aria-label': 'Yazı başlığı',
      required: true,
    });
    var summaryInput = h('input', {
      class: 'input',
      type: 'text',
      maxlength: '240',
      value: post.summary || '',
      placeholder: 'Wiki listesinde başlığın altında görünür…',
    });
    var categorySel = h('select', { class: 'input' },
      opts.categoryEmptyLabel !== false ? h('option', { value: '', text: opts.categoryEmptyLabel || 'Kategorisiz' }) : null,
      categories.map(function (c) {
        var val = (c && typeof c === 'object') ? c.value : c;
        var lbl = (c && typeof c === 'object') ? c.label : c;
        return h('option', { value: val, text: lbl, selected: val === post.category });
      }));
    var statusSel = h('select', { class: 'input' },
      h('option', { value: 'published', text: 'Yayında', selected: post.status !== 'draft' }),
      h('option', { value: 'draft', text: 'Taslak', selected: post.status === 'draft' }));
    var coverInput = h('input', {
      class: 'input',
      type: 'url',
      maxlength: '600',
      value: post.cover || '',
      placeholder: 'https://… veya /public/…',
    });
    var coverThumb = h('img', { class: 'gdoc-meta-cover-thumb', alt: '', referrerpolicy: 'no-referrer' });
    coverThumb.hidden = !post.cover;
    if (post.cover) coverThumb.src = post.cover;
    coverInput.addEventListener('input', function () {
      var u = safeImgUrl(coverInput.value);
      if (u) { coverThumb.src = u; coverThumb.hidden = false; }
      else { coverThumb.hidden = true; }
      markDirty();
    });
    var pinnedCheck = h('input', { type: 'checkbox', checked: !!post.pinned });

    var saveStateEl = h('span', { class: 'gdoc-save-state', text: isEdit ? 'Düzenleniyor' : 'Yeni belge' });
    var selectedCatLabel = function () {
      var opt = categorySel.options[categorySel.selectedIndex];
      return (opt && opt.textContent) || 'Kategorisiz';
    };
    var metaBadge = h('span', { class: 'badge', text: selectedCatLabel() + ' · ' + (post.status === 'draft' ? 'Taslak' : 'Yayında') });
    function updateMetaBadge() {
      metaBadge.textContent = selectedCatLabel() + ' · ' + (statusSel.value === 'draft' ? 'Taslak' : 'Yayında');
    }
    categorySel.addEventListener('change', function () { updateMetaBadge(); markDirty(); });
    statusSel.addEventListener('change', function () { updateMetaBadge(); markDirty(); });
    summaryInput.addEventListener('input', markDirty);
    titleInput.addEventListener('input', markDirty);
    pinnedCheck.addEventListener('change', markDirty);

    // ── Ana Düzenleme Sayfası (contenteditable) ──────────────────────────
    var page = h('div', {
      class: 'gdoc-page doc-content',
      contenteditable: 'true',
      spellcheck: 'true',
      role: 'textbox',
      'aria-multiline': 'true',
      'aria-label': 'Wiki belge içeriği',
      'data-placeholder': 'Yazmaya başla… Hızlı blok eklemek için "/" yazabilirsin.',
    });

    function loadInitialContent(htmlStr) {
      clear(page);
      page.appendChild(parseCleanFragment(htmlStr || '<p><br></p>'));
      if (!page.firstChild) page.appendChild(h('p', null, h('br')));
      hydrateEditorWidgets();
      hydrateDocStyles(page);
      checkEmpty();
    }

    function hydrateEditorWidgets() {
      // YouTube yer tutucuları (editörde temiz kart görünümü)
      page.querySelectorAll('[data-yt]').forEach(function (el) {
        var id = el.getAttribute('data-yt');
        if (!id) return;
        el.setAttribute('data-block', 'yt');
        el.setAttribute('contenteditable', 'false');
        clear(el);
        el.appendChild(h('div', { class: 'doc-yt-placeholder' },
          h('img', { src: 'https://i.ytimg.com/vi/' + id + '/hqdefault.jpg', alt: 'YouTube' }),
          h('div', { class: 'grow' },
            h('b', { text: 'YouTube Videosu' }),
            h('div', { class: 'muted small', text: 'https://youtu.be/' + id })),
          h('button', {
            type: 'button',
            class: 'btn sm danger',
            text: 'Kaldır',
            onclick: function () { pushHistory(); el.remove(); onDocMutated(); },
          })));
      });
      // Checklist kutuları etkileşimli
      page.querySelectorAll('ul[data-block="checklist"] li').forEach(function (li) {
        var cb = li.querySelector('input[type="checkbox"]');
        if (cb) {
          cb.disabled = false;
          cb.checked = li.getAttribute('data-checked') === '1' || cb.hasAttribute('checked');
        }
      });
    }

    // ── Seçim Kaydet / Geri Yükle ───────────────────────────────────────
    function isInsidePage(node) {
      return node && (node === page || page.contains(node));
    }
    function saveSelection() {
      var sel = window.getSelection();
      if (sel && sel.rangeCount > 0 && isInsidePage(sel.getRangeAt(0).commonAncestorContainer)) {
        ui.savedRange = sel.getRangeAt(0).cloneRange();
      }
    }
    function restoreSelection() {
      page.focus();
      if (!ui.savedRange) return;
      var sel = window.getSelection();
      if (!sel) return;
      try {
        sel.removeAllRanges();
        sel.addRange(ui.savedRange);
      } catch (_) {}
    }

    // ── Geçmiş (Undo / Redo) — CSP-güvenli temiz HTML anlık görüntüleri ──
    function pushHistory(immediate) {
      var snap = serializeDocHtml(page);
      if (history.stack[history.idx] === snap) return;
      if (history.idx < history.stack.length - 1) history.stack = history.stack.slice(0, history.idx + 1);
      history.stack.push(snap);
      if (history.stack.length > history.max) history.stack.shift();
      history.idx = history.stack.length - 1;
      void immediate;
    }
    function scheduleHistory() {
      clearTimeout(history.timer);
      history.timer = setTimeout(function () { pushHistory(); }, 450);
    }
    function undo() {
      if (history.idx <= 0) return;
      history.idx--;
      loadInitialContent(history.stack[history.idx]);
      onDocMutated(true);
    }
    function redo() {
      if (history.idx >= history.stack.length - 1) return;
      history.idx++;
      loadInitialContent(history.stack[history.idx]);
      onDocMutated(true);
    }

    // ── Popover Yönetimi ────────────────────────────────────────────────
    function closePop() {
      if (ui.openPop) {
        ui.openPop.pop.remove();
        if (ui.openPop.trigger) ui.openPop.trigger.classList.remove('open');
        ui.openPop = null;
      }
    }
    function togglePop(trigger, popEl, alignRight) {
      if (ui.openPop && ui.openPop.trigger === trigger) { closePop(); return; }
      closePop();
      saveSelection();
      popEl.classList.add('gdoc-pop');
      if (alignRight) popEl.classList.add('align-right');
      trigger.classList.add('open');
      trigger.parentNode.appendChild(popEl);
      ui.openPop = { trigger: trigger, pop: popEl };
    }
    function onDocClickOutside(e) {
      if (ui.openPop && !ui.openPop.pop.contains(e.target) && !ui.openPop.trigger.contains(e.target)) closePop();
      if (!slashPop.hidden && !slashPop.contains(e.target)) closeSlash();
    }
    document.addEventListener('mousedown', onDocClickOutside);

    // ── Blok & Satır İçi Biçimlendirme Komutları (Zero inline-style CSP) ─
    function getActiveBlocks() {
      var sel = window.getSelection();
      if (!sel || !sel.rangeCount) return [];
      var range = sel.getRangeAt(0);
      var blocks = [];
      var BLOCK_TAGS = { P: 1, DIV: 1, H1: 1, H2: 1, H3: 1, H4: 1, H5: 1, H6: 1, BLOCKQUOTE: 1, LI: 1, PRE: 1, TD: 1, TH: 1 };
      function closestBlock(n) {
        while (n && n !== page) {
          if (n.nodeType === 1 && BLOCK_TAGS[n.tagName]) return n;
          n = n.parentNode;
        }
        return null;
      }
      var startB = closestBlock(range.startContainer);
      var endB = closestBlock(range.endContainer);
      if (startB && startB === endB) return [startB];
      if (startB) blocks.push(startB);
      var walker = document.createTreeWalker(page, NodeFilter.SHOW_ELEMENT);
      var cur;
      while ((cur = walker.nextNode())) {
        if (BLOCK_TAGS[cur.tagName] && range.intersectsNode(cur)) {
          if (blocks.indexOf(cur) < 0) blocks.push(cur);
        }
      }
      return blocks.length ? blocks : (startB ? [startB] : []);
    }

    function applySpanAttr(attr, val) {
      restoreSelection();
      pushHistory();
      var sel = window.getSelection();
      if (!sel || !sel.rangeCount) return;
      var range = sel.getRangeAt(0);
      if (!isInsidePage(range.commonAncestorContainer)) return;

      if (range.collapsed) {
        // İmleç bir span içindeyse güncelle, değilse yeni span ekle
        var span = document.createElement('span');
        if (val) span.setAttribute(attr, val);
        span.appendChild(document.createTextNode('\u200B'));
        range.insertNode(span);
        hydrateDocStyles(page);
        var nr = document.createRange();
        nr.setStart(span.firstChild, 1);
        nr.collapse(true);
        sel.removeAllRanges();
        sel.addRange(nr);
        saveSelection();
        onDocMutated();
        return;
      }

      var frag = range.extractContents();
      // İçteki aynı özniteliği temizle ki yeni seçim baskın olsun
      frag.querySelectorAll('[' + attr + ']').forEach(function (el) {
        el.removeAttribute(attr);
        if (attr === 'data-color') el.style.color = '';
        if (attr === 'data-bg') { el.style.backgroundColor = ''; el.style.padding = ''; }
        if (attr === 'data-size') el.style.fontSize = '';
      });
      var wrap = document.createElement('span');
      if (val) wrap.setAttribute(attr, val);
      wrap.appendChild(frag);
      range.insertNode(wrap);
      hydrateDocStyles(page);
      var r2 = document.createRange();
      r2.selectNodeContents(wrap);
      sel.removeAllRanges();
      sel.addRange(r2);
      saveSelection();
      onDocMutated();
    }

    function execSemantic(cmd, val) {
      restoreSelection();
      pushHistory();
      try { document.execCommand('styleWithCSS', false, false); } catch (_) {}
      document.execCommand(cmd, false, val || null);
      // Tarayıcı yine de inline style eklediyse temizle
      page.querySelectorAll('[style]').forEach(function (el) {
        if (!el.hasAttribute('data-color') && !el.hasAttribute('data-bg') && !el.hasAttribute('data-size') && !el.hasAttribute('data-width') && !el.hasAttribute('data-cell-bg')) {
          el.removeAttribute('style');
        }
      });
      saveSelection();
      onDocMutated();
    }

    function applyBlockStyle(styleKey) {
      restoreSelection();
      pushHistory();
      var blocks = getActiveBlocks();
      if (!blocks.length) {
        var p = h('p', null, h('br'));
        page.appendChild(p);
        blocks = [p];
      }
      blocks.forEach(function (b) {
        if (b.tagName === 'LI' || b.tagName === 'TD' || b.tagName === 'TH') {
          if (styleKey === 'title' || styleKey === 'subtitle') b.setAttribute('data-block', styleKey);
          else b.removeAttribute('data-block');
          return;
        }
        var targetTag = (styleKey === 'title' || styleKey === 'subtitle') ? 'p' : styleKey;
        var next = document.createElement(targetTag);
        // Güvenli öznitelikleri koru
        ['data-align', 'data-lh', 'data-indent', 'data-space', 'data-font'].forEach(function (a) {
          if (b.hasAttribute(a)) next.setAttribute(a, b.getAttribute(a));
        });
        if (styleKey === 'title' || styleKey === 'subtitle') next.setAttribute('data-block', styleKey);
        while (b.firstChild) next.appendChild(b.firstChild);
        if (!next.firstChild) next.appendChild(h('br'));
        b.parentNode.replaceChild(next, b);
      });
      saveSelection();
      onDocMutated();
    }

    function applyBlockAttr(attr, val) {
      restoreSelection();
      pushHistory();
      var blocks = getActiveBlocks();
      blocks.forEach(function (b) {
        if (!val) b.removeAttribute(attr);
        else b.setAttribute(attr, val);
      });
      saveSelection();
      onDocMutated();
    }

    function changeIndent(delta) {
      restoreSelection();
      pushHistory();
      var blocks = getActiveBlocks();
      blocks.forEach(function (b) {
        var cur = parseInt(b.getAttribute('data-indent') || '0', 10) || 0;
        var next = Math.max(0, Math.min(8, cur + delta));
        if (next === 0) b.removeAttribute('data-indent');
        else b.setAttribute('data-indent', String(next));
      });
      saveSelection();
      onDocMutated();
    }

    function applyListStyle(listTag, styleType) {
      restoreSelection();
      pushHistory();
      var sel = window.getSelection();
      var node = sel && sel.rangeCount ? sel.getRangeAt(0).commonAncestorContainer : null;
      var list = node && node.nodeType === 1 ? node.closest('ul, ol') : (node && node.parentNode ? node.parentNode.closest('ul, ol') : null);
      if (!list || list.tagName.toLowerCase() !== listTag || list.getAttribute('data-block') === 'checklist') {
        execSemantic(listTag === 'ul' ? 'insertUnorderedList' : 'insertOrderedList');
        sel = window.getSelection();
        node = sel && sel.rangeCount ? sel.getRangeAt(0).commonAncestorContainer : null;
        list = node && node.nodeType === 1 ? node.closest('ul, ol') : (node && node.parentNode ? node.parentNode.closest('ul, ol') : null);
      }
      if (list && styleType) {
        list.removeAttribute('data-block');
        list.setAttribute('data-list-style', styleType);
      }
      onDocMutated();
    }

    function insertChecklist() {
      restoreSelection();
      pushHistory();
      var ul = h('ul', { 'data-block': 'checklist' },
        h('li', { 'data-checked': '0' }, h('input', { type: 'checkbox' }), h('span', { text: 'Görev maddesi' })));
      insertBlockNode(ul);
      var sp = ul.querySelector('span');
      if (sp) selectNodeContents(sp);
      onDocMutated();
    }

    function clearFormatting() {
      restoreSelection();
      pushHistory();
      execSemantic('removeFormat');
      var sel = window.getSelection();
      if (sel && sel.rangeCount && !sel.isCollapsed) {
        var r = sel.getRangeAt(0);
        var txt = r.toString();
        r.deleteContents();
        r.insertNode(document.createTextNode(txt));
      }
      getActiveBlocks().forEach(function (b) {
        ['data-color', 'data-bg', 'data-font', 'data-size', 'data-align', 'data-lh', 'data-indent', 'data-space', 'data-border', 'data-block'].forEach(function (a) {
          b.removeAttribute(a);
        });
        b.removeAttribute('style');
      });
      onDocMutated();
    }

    function transformCase(mode) {
      restoreSelection();
      var sel = window.getSelection();
      if (!sel || !sel.rangeCount || sel.isCollapsed) { toast('Önce bir metin seç.', 'bad'); return; }
      pushHistory();
      var text = sel.toString();
      var out = mode === 'upper' ? text.toLocaleUpperCase('tr-TR')
        : mode === 'lower' ? text.toLocaleLowerCase('tr-TR')
        : text.toLocaleLowerCase('tr-TR').replace(/(^|\s)\S/g, function (c) { return c.toLocaleUpperCase('tr-TR'); });
      var r = sel.getRangeAt(0);
      r.deleteContents();
      r.insertNode(document.createTextNode(out));
      onDocMutated();
    }

    function toggleInlineCode() {
      restoreSelection();
      pushHistory();
      var sel = window.getSelection();
      if (!sel || !sel.rangeCount) return;
      var r = sel.getRangeAt(0);
      var codeEl = h('code', { text: r.toString() || 'kod' });
      r.deleteContents();
      r.insertNode(codeEl);
      selectNodeContents(codeEl);
      onDocMutated();
    }

    function selectNodeContents(node) {
      var sel = window.getSelection();
      if (!sel) return;
      var r = document.createRange();
      r.selectNodeContents(node);
      sel.removeAllRanges();
      sel.addRange(r);
      saveSelection();
    }

    function insertBlockNode(node) {
      restoreSelection();
      var sel = window.getSelection();
      if (!sel || !sel.rangeCount || !isInsidePage(sel.getRangeAt(0).commonAncestorContainer)) {
        page.appendChild(node);
        page.appendChild(h('p', null, h('br')));
        return;
      }
      var r = sel.getRangeAt(0);
      var anchor = r.commonAncestorContainer;
      while (anchor && anchor.parentNode !== page) anchor = anchor.parentNode;
      if (anchor && anchor.parentNode === page) {
        if (anchor.nextSibling) page.insertBefore(node, anchor.nextSibling);
        else page.appendChild(node);
      } else {
        page.appendChild(node);
      }
      if (!node.nextSibling) page.appendChild(h('p', null, h('br')));
    }

    function insertTextAtCursor(str) {
      restoreSelection();
      pushHistory();
      var sel = window.getSelection();
      if (!sel || !sel.rangeCount || !isInsidePage(sel.getRangeAt(0).commonAncestorContainer)) {
        page.appendChild(h('p', { text: str }));
        onDocMutated();
        return;
      }
      var r = sel.getRangeAt(0);
      r.deleteContents();
      var tn = document.createTextNode(str);
      r.insertNode(tn);
      r.setStartAfter(tn);
      r.collapse(true);
      sel.removeAllRanges();
      sel.addRange(r);
      saveSelection();
      onDocMutated();
    }

    // ── Özel Blok Ekleme Fonksiyonları ──────────────────────────────────
    function insertTable(rows, cols) {
      pushHistory();
      var thead = h('thead');
      var trH = h('tr');
      for (var c = 0; c < cols; c++) trH.appendChild(h('th', { text: 'Başlık ' + (c + 1) }));
      thead.appendChild(trH);
      var tbody = h('tbody');
      for (var r = 1; r < rows; r++) {
        var tr = h('tr');
        for (var c2 = 0; c2 < cols; c2++) tr.appendChild(h('td', null, h('br')));
        tbody.appendChild(tr);
      }
      var tbl = h('table', null, thead, tbody);
      insertBlockNode(tbl);
      onDocMutated();
    }

    function openImageDialog(existingFigure) {
      saveSelection();
      var curImg = existingFigure ? existingFigure.querySelector('img') : null;
      var curCap = existingFigure ? existingFigure.querySelector('figcaption') : null;
      var urlInp = h('input', { class: 'input', type: 'url', placeholder: 'https://… veya /public/…', value: curImg ? (curImg.getAttribute('data-src-orig') || curImg.getAttribute('src')) : '' });
      var altInp = h('input', { class: 'input', type: 'text', placeholder: 'Görsel açıklaması (alt metin)', value: curImg ? curImg.getAttribute('alt') : '' });
      var capInp = h('input', { class: 'input', type: 'text', placeholder: 'Alt yazı (isteğe bağlı)', value: curCap ? curCap.textContent : '' });
      var widthSel = h('select', { class: 'input' },
        ['25', '50', '75', '100'].map(function (w) {
          return h('option', { value: w, text: '%' + w + ' genişlik', selected: (curImg ? curImg.getAttribute('data-width') || '100' : '100') === w });
        }));
      var alignSel = h('select', { class: 'input' },
        [['left', 'Sola yasla'], ['center', 'Ortala'], ['right', 'Sağa yasla']].map(function (a) {
          return h('option', { value: a[0], text: a[1], selected: (existingFigure ? existingFigure.getAttribute('data-img-align') || 'center' : 'center') === a[0] });
        }));
      var previewBox = h('div', { class: 'section-gap' });
      urlInp.addEventListener('input', function () {
        clear(previewBox);
        var u = safeImgUrl(urlInp.value);
        if (u) previewBox.appendChild(h('img', { src: u, alt: '', class: 'cover-img', referrerpolicy: 'no-referrer' }));
      });

      openModal(existingFigure ? 'Görseli Düzenle' : 'Görsel Ekle', h('div', null,
        wrapField('Görsel Bağlantısı', urlInp, 'https:// ile başlayan veya /public/ altında bir görsel.'),
        wrapField('Alt Metin', altInp),
        wrapField('Altyazı (isteğe bağlı)', capInp),
        h('div', { class: 'two' }, wrapField('Genişlik', widthSel), wrapField('Hizalama', alignSel)),
        previewBox), [
        { label: 'İptal', cls: 'ghost', onClick: function () {} },
        {
          label: existingFigure ? 'Güncelle' : 'Ekle',
          cls: 'grad',
          onClick: function () {
            var u = safeImgUrl(urlInp.value);
            if (!u) { toast('Geçerli bir https:// görsel bağlantısı gir.', 'bad'); return false; }
            pushHistory();
            if (existingFigure && curImg) {
              curImg.removeAttribute('data-src-orig');
              curImg.setAttribute('src', u);
              curImg.setAttribute('alt', altInp.value.trim());
              curImg.setAttribute('data-width', widthSel.value);
              existingFigure.setAttribute('data-img-align', alignSel.value);
              if (capInp.value.trim()) {
                if (curCap) curCap.textContent = capInp.value.trim();
                else existingFigure.appendChild(h('figcaption', { text: capInp.value.trim() }));
              } else if (curCap) curCap.remove();
            } else {
              var fig = h('figure', { 'data-block': 'figure', 'data-img-align': alignSel.value },
                h('img', { src: u, alt: altInp.value.trim(), 'data-width': widthSel.value, loading: 'lazy', referrerpolicy: 'no-referrer' }),
                capInp.value.trim() ? h('figcaption', { text: capInp.value.trim() }) : null);
              insertBlockNode(fig);
            }
            hydrateDocStyles(page);
            onDocMutated();
          },
        },
      ]);
    }

    function openLinkDialog(existingLink) {
      saveSelection();
      var selText = existingLink ? existingLink.textContent : (ui.savedRange ? ui.savedRange.toString() : '');
      var textInp = h('input', { class: 'input', type: 'text', placeholder: 'Görünen metin', value: selText });
      var urlInp = h('input', { class: 'input', type: 'text', placeholder: 'https://… veya /wiki/…', value: existingLink ? (existingLink.getAttribute('data-href-orig') || existingLink.getAttribute('href')) : '' });
      openModal(existingLink ? 'Bağlantıyı Düzenle' : 'Bağlantı Ekle', h('div', null,
        wrapField('Metin', textInp),
        wrapField('Bağlantı (URL)', urlInp, 'Dış bağlantılar için https://, site içi için /wiki/... yazabilirsin.')), [
        { label: 'İptal', cls: 'ghost', onClick: function () {} },
        {
          label: existingLink ? 'Güncelle' : 'Ekle',
          cls: 'grad',
          onClick: function () {
            var u = safeUrl(urlInp.value, true);
            if (!u) { toast('Geçerli bir bağlantı gir.', 'bad'); return false; }
            pushHistory();
            if (existingLink) {
              existingLink.removeAttribute('data-href-orig');
              existingLink.setAttribute('href', u);
              if (textInp.value.trim()) existingLink.textContent = textInp.value.trim();
            } else {
              restoreSelection();
              var sel = window.getSelection();
              var a = h('a', { href: u, text: textInp.value.trim() || u });
              if (/^https?:\/\//.test(u)) { a.setAttribute('target', '_blank'); a.setAttribute('rel', 'noopener noreferrer nofollow'); }
              if (sel && sel.rangeCount && isInsidePage(sel.getRangeAt(0).commonAncestorContainer)) {
                var r = sel.getRangeAt(0);
                r.deleteContents();
                r.insertNode(a);
                r.setStartAfter(a);
                r.collapse(true);
                sel.removeAllRanges();
                sel.addRange(r);
              } else {
                page.appendChild(h('p', null, a));
              }
            }
            onDocMutated();
          },
        },
      ]);
    }

    function openYoutubeDialog() {
      saveSelection();
      var urlInp = h('input', { class: 'input', type: 'url', placeholder: 'https://www.youtube.com/watch?v=…' });
      openModal('YouTube Videosu Ekle', wrapField('YouTube Bağlantısı', urlInp, 'Video, Shorts veya Canlı yayın bağlantısı yapıştırabilirsin.'), [
        { label: 'İptal', cls: 'ghost', onClick: function () {} },
        {
          label: 'Videoyu Ekle',
          cls: 'grad',
          onClick: function () {
            var id = youtubeId(urlInp.value);
            if (!id) { toast('Geçerli bir YouTube bağlantısı gir.', 'bad'); return false; }
            pushHistory();
            var box = h('div', { 'data-block': 'yt', 'data-yt': id });
            insertBlockNode(box);
            hydrateEditorWidgets();
            onDocMutated();
          },
        },
      ]);
    }

    function insertCallout(kind) {
      pushHistory();
      var LABELS = { info: 'Bilgi:', tip: 'İpucu:', warn: 'Uyarı:', danger: 'Dikkat:', note: 'Not:' };
      var box = h('div', { 'data-block': 'callout', 'data-callout': kind || 'info' },
        h('p', null, h('strong', { text: (LABELS[kind] || 'Bilgi:') + ' ' }), 'Önemli açıklamanı buraya yaz…'));
      insertBlockNode(box);
      onDocMutated();
    }

    function insertCodeBlock() {
      saveSelection();
      var langInp = h('input', { class: 'input', type: 'text', placeholder: 'js, lua, html, python… (isteğe bağlı)' });
      openModal('Kod Bloğu Ekle', wrapField('Programlama Dili (isteğe bağlı)', langInp), [
        { label: 'İptal', cls: 'ghost', onClick: function () {} },
        {
          label: 'Ekle',
          cls: 'grad',
          onClick: function () {
            pushHistory();
            var lang = langInp.value.trim().replace(/[^a-zA-Z0-9+#._-]/g, '').slice(0, 24);
            var pre = h('pre', lang ? { 'data-lang': lang } : null, h('code', { text: '// Kodunu buraya yaz' }));
            insertBlockNode(pre);
            onDocMutated();
          },
        },
      ]);
    }

    function insertColumns(n) {
      pushHistory();
      var cols = [];
      for (var i = 0; i < n; i++) cols.push(h('div', { 'data-block': 'col' }, h('p', { text: (i + 1) + '. Sütun içeriği' })));
      insertBlockNode(h('div', { 'data-block': 'columns', 'data-cols': String(n) }, cols));
      onDocMutated();
    }

    function insertCollapsible() {
      pushHistory();
      var det = h('details', { open: true },
        h('summary', { text: 'Açılır Başlık (tıklayınca açılır/kapanır)' }),
        h('p', { text: 'Gizli veya ek açıklama içeriğini buraya yazabilirsin.' }));
      insertBlockNode(det);
      onDocMutated();
    }

    function insertTocBlock() {
      pushHistory();
      var toc = h('div', { 'data-block': 'toc', 'data-toc': '1' },
        h('div', { class: 'doc-toc-title', text: 'İçindekiler' }),
        h('ul', { class: 'doc-toc-list' }));
      insertBlockNode(toc);
      refreshOutlineAndToc();
      onDocMutated();
    }

    function insertPageBreak() {
      pushHistory();
      insertBlockNode(h('div', { 'data-block': 'page-break', 'data-page-break': '1', contenteditable: 'false', text: 'Sayfa Sonu' }));
      onDocMutated();
    }

    function insertFootnote() {
      pushHistory();
      insertBlockNode(h('div', { 'data-block': 'footnote' }, h('p', { text: 'Dipnot: Kaynak veya ek bilgi buraya yazılır.' })));
      onDocMutated();
    }

    // ── Belge Anahattı (Outline) ve İçindekiler (TOC) Güncelleme ────────
    var outlineList = h('div', { class: 'gdoc-outline-list' });
    function refreshOutlineAndToc() {
      var headings = [];
      page.querySelectorAll('[data-block="title"], h1, h2, h3, h4').forEach(function (el, idx) {
        var txt = (el.textContent || '').trim();
        if (!txt) return;
        var lvl = el.getAttribute('data-block') === 'title' ? 0 : parseInt(el.tagName.slice(1), 10);
        var id = slugifyHeading(txt, idx);
        el.id = id;
        headings.push({ el: el, id: id, lvl: lvl, text: txt });
      });

      clear(outlineList);
      if (!headings.length) {
        outlineList.appendChild(h('p', { class: 'gdoc-outline-empty', text: 'Belgeye eklediğin Başlık 1, Başlık 2 ve Başlık 3 öğeleri burada otomatik listelenir.' }));
      } else {
        headings.forEach(function (hd) {
          outlineList.appendChild(h('button', {
            type: 'button',
            class: 'gdoc-outline-item lvl-' + hd.lvl,
            text: hd.text,
            title: hd.text,
            onclick: function () { hd.el.scrollIntoView({ behavior: 'smooth', block: 'center' }); },
          }));
        });
      }

      // Belge içindeki TOC bloklarını senkronize et
      page.querySelectorAll('[data-block="toc"]').forEach(function (toc) {
        var ul = toc.querySelector('.doc-toc-list');
        if (!ul) { ul = h('ul', { class: 'doc-toc-list' }); toc.appendChild(ul); }
        clear(ul);
        var sub = headings.filter(function (x) { return x.lvl > 0; });
        if (!sub.length) {
          ul.appendChild(h('li', { class: 'muted small', text: 'Başlık eklendiğinde otomatik dolar.' }));
        } else {
          sub.forEach(function (item) {
            ul.appendChild(h('li', { class: 'doc-toc-item-' + item.lvl }, h('a', { href: '#' + item.id, text: item.text })));
          });
        }
      });
    }

    // ── Kelime / Karakter / Okuma Süresi Hesabı ─────────────────────────
    function computeStats() {
      var text = (page.innerText || page.textContent || '').replace(/\u200B/g, '').trim();
      var words = text ? text.split(/\s+/).filter(Boolean).length : 0;
      var chars = text.length;
      var charsNoSpace = text.replace(/\s+/g, '').length;
      var paragraphs = page.querySelectorAll('p, h1, h2, h3, h4, li, blockquote').length;
      var images = page.querySelectorAll('img').length;
      var tables = page.querySelectorAll('table').length;
      var readMin = Math.max(1, Math.ceil(words / 200));
      return { words: words, chars: chars, charsNoSpace: charsNoSpace, paragraphs: paragraphs, images: images, tables: tables, readMin: readMin };
    }

    function openWordCountModal() {
      var st = computeStats();
      var rows = [
        ['Kelime sayısı', String(st.words)],
        ['Karakter sayısı (boşluklu)', String(st.chars)],
        ['Karakter sayısı (boşluksuz)', String(st.charsNoSpace)],
        ['Paragraf / blok', String(st.paragraphs)],
        ['Görsel', String(st.images)],
        ['Tablo', String(st.tables)],
        ['Tahmini okuma süresi', '~' + st.readMin + ' dk'],
      ];
      var grid = h('div', { class: 'gdoc-shortcut-grid' });
      rows.forEach(function (r) { grid.appendChild(h('span', { class: 'muted', text: r[0] })); grid.appendChild(h('b', { text: r[1] })); });
      openModal('Kelime Sayısı & Belge Ayrıntıları', grid, [{ label: 'Tamam', cls: 'primary', onClick: function () {} }]);
    }

    // ── Sayfa Düzeni Modalı (Dosya → Sayfa düzeni) ──────────────────────
    function applyPageSettings() {
      page.classList.toggle('pageless', docSettings.pageMode === 'pageless');
      page.classList.toggle('landscape', docSettings.pageMode !== 'pageless' && docSettings.orientation === 'landscape');
      page.classList.remove('margin-narrow', 'margin-wide', 'tint-warm', 'tint-cool', 'tint-contrast');
      if (docSettings.margins === 'narrow') page.classList.add('margin-narrow');
      if (docSettings.margins === 'wide') page.classList.add('margin-wide');
      if (docSettings.pageTint && docSettings.pageTint !== 'default') page.classList.add('tint-' + docSettings.pageTint);
      updateRuler();
    }

    function openPageSetupModal() {
      var modeSel = h('select', { class: 'input' },
        h('option', { value: 'paged', text: 'Sayfalı (A4 kağıt görünümü)', selected: docSettings.pageMode === 'paged' }),
        h('option', { value: 'pageless', text: 'Sayfasız (Geniş tuval)', selected: docSettings.pageMode === 'pageless' }));
      var orientSel = h('select', { class: 'input' },
        h('option', { value: 'portrait', text: 'Dikey (Portrait)', selected: docSettings.orientation === 'portrait' }),
        h('option', { value: 'landscape', text: 'Yatay (Landscape)', selected: docSettings.orientation === 'landscape' }));
      var marginSel = h('select', { class: 'input' },
        h('option', { value: 'narrow', text: 'Dar', selected: docSettings.margins === 'narrow' }),
        h('option', { value: 'normal', text: 'Normal (Varsayılan)', selected: docSettings.margins === 'normal' }),
        h('option', { value: 'wide', text: 'Geniş', selected: docSettings.margins === 'wide' }));
      var tintSel = h('select', { class: 'input' },
        h('option', { value: 'default', text: 'TMT Varsayılan', selected: docSettings.pageTint === 'default' }),
        h('option', { value: 'warm', text: 'Sıcak Kağıt Tonu', selected: docSettings.pageTint === 'warm' }),
        h('option', { value: 'cool', text: 'Soğuk Ton', selected: docSettings.pageTint === 'cool' }),
        h('option', { value: 'contrast', text: 'Yüksek Kontrast', selected: docSettings.pageTint === 'contrast' }));
      openModal('Sayfa Düzeni', h('div', null,
        h('div', { class: 'two' }, wrapField('Görünüm', modeSel), wrapField('Yönlendirme', orientSel)),
        h('div', { class: 'two' }, wrapField('Kenar Boşlukları', marginSel), wrapField('Sayfa Tonu', tintSel))), [
        { label: 'İptal', cls: 'ghost', onClick: function () {} },
        {
          label: 'Uygula',
          cls: 'grad',
          onClick: function () {
            docSettings.pageMode = modeSel.value;
            docSettings.orientation = orientSel.value;
            docSettings.margins = marginSel.value;
            docSettings.pageTint = tintSel.value;
            applyPageSettings();
            markDirty();
          },
        },
      ]);
    }

    // ── Şablon Modalı (Dosya → Şablondan oluştur) ───────────────────────
    function openTemplatesModal() {
      var list = h('div', { class: 'grid' });
      TEMPLATES.forEach(function (tpl) {
        list.appendChild(h('button', {
          type: 'button',
          class: 'card hover support-cat',
          onclick: function () {
            if (!confirm('Mevcut belge içeriği "' + tpl.name + '" şablonuyla değiştirilsin mi?')) return;
            pushHistory();
            loadInitialContent(tpl.html);
            onDocMutated();
            modal.close();
            toast(tpl.name + ' uygulandı.', 'ok');
          },
        }, h('h3', { text: tpl.name }), h('p', { class: 'muted small', text: tpl.desc })));
      });
      var modal = openModal('Şablondan Oluştur', list, [{ label: 'Kapat', cls: 'ghost', onClick: function () {} }]);
    }

    function openShortcutsModal() {
      var items = [
        ['Kaydet / Yayınla', 'Ctrl + S'],
        ['Geri Al / Yinele', 'Ctrl + Z / Ctrl + Y'],
        ['Kalın / İtalik / Altı Çizili', 'Ctrl + B / I / U'],
        ['Üstü Çizili', 'Alt + Shift + 5'],
        ['Üst Simge / Alt Simge', 'Ctrl + . / Ctrl + ,'],
        ['Bağlantı Ekle', 'Ctrl + K'],
        ['Bul / Bul ve Değiştir', 'Ctrl + F / Ctrl + H'],
        ['Kelime Sayısı', 'Ctrl + Shift + C'],
        ['Biçimlendirmeyi Temizle', 'Ctrl + \\'],
        ['Normal / Başlık 1–4', 'Ctrl + Alt + 0..4'],
        ['Hizalama (Sol/Orta/Sağ/Yasla)', 'Ctrl + Shift + L / E / R / J'],
        ['Numaralı / Madde / Kontrol Listesi', 'Ctrl + Shift + 7 / 8 / 9'],
        ['Hızlı Blok Menüsü', '/ (yeni satırda)'],
      ];
      var grid = h('div', { class: 'gdoc-shortcut-grid' });
      items.forEach(function (it) { grid.appendChild(h('span', { text: it[0] })); grid.appendChild(h('span', { class: 'gdoc-kbd', text: it[1] })); });
      openModal('Klavye Kısayolları', grid, [{ label: 'Tamam', cls: 'primary', onClick: function () {} }]);
    }

    // ── Dışa / İçe Aktarma ──────────────────────────────────────────────
    function downloadFile(filename, content, mime) {
      var blob = new Blob([content], { type: mime });
      var url = URL.createObjectURL(blob);
      var a = h('a', { href: url, download: filename });
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
    }

    function safeSlugFile() {
      var s = (titleInput.value || 'tmt-wiki-yazisi').trim().toLowerCase().replace(/[^a-z0-9çğıöşü]+/gi, '-').replace(/^-+|-+$/g, '');
      return s || 'tmt-wiki-yazisi';
    }

    function importMarkdownFile() {
      var inp = h('input', { type: 'file', accept: '.md,.markdown,.txt' });
      inp.addEventListener('change', function () {
        var file = inp.files && inp.files[0];
        if (!file) return;
        var reader = new FileReader();
        reader.onload = function () {
          pushHistory();
          loadInitialContent(markdownToHtml(String(reader.result || '')));
          onDocMutated();
          toast('Dosya içe aktarıldı.', 'ok');
        };
        reader.readAsText(file, 'utf-8');
      });
      inp.click();
    }

    // ── Bul & Değiştir (Ctrl+F / Ctrl+H) ────────────────────────────────
    var findInput = h('input', { class: 'input', type: 'text', placeholder: 'Belgede bul…' });
    var replaceInput = h('input', { class: 'input', type: 'text', placeholder: 'Bununla değiştir…' });
    var findCaseCheck = h('input', { type: 'checkbox' });
    var findCountEl = h('span', { class: 'gdoc-find-count', text: '0/0' });
    var findMatches = [];
    var findIdx = -1;

    function runFind() {
      findMatches = [];
      findIdx = -1;
      var q = findInput.value;
      if (!q) { findCountEl.textContent = '0/0'; return; }
      var needle = findCaseCheck.checked ? q : q.toLowerCase();
      var walker = document.createTreeWalker(page, NodeFilter.SHOW_TEXT);
      var node;
      while ((node = walker.nextNode())) {
        var hay = findCaseCheck.checked ? node.nodeValue : node.nodeValue.toLowerCase();
        var pos = 0;
        while ((pos = hay.indexOf(needle, pos)) !== -1) {
          findMatches.push({ node: node, start: pos, end: pos + q.length });
          pos += q.length;
        }
      }
      if (findMatches.length) jumpFind(0);
      else findCountEl.textContent = '0/0';
    }
    function jumpFind(idx) {
      if (!findMatches.length) { findCountEl.textContent = '0/0'; return; }
      findIdx = (idx + findMatches.length) % findMatches.length;
      var m = findMatches[findIdx];
      try {
        var r = document.createRange();
        r.setStart(m.node, m.start);
        r.setEnd(m.node, m.end);
        var sel = window.getSelection();
        sel.removeAllRanges();
        sel.addRange(r);
        if (m.node.parentElement) m.node.parentElement.scrollIntoView({ behavior: 'smooth', block: 'center' });
      } catch (_) {}
      findCountEl.textContent = (findIdx + 1) + '/' + findMatches.length;
    }
    function replaceCurrent() {
      if (findIdx < 0 || !findMatches[findIdx]) return;
      pushHistory();
      var m = findMatches[findIdx];
      var rep = replaceInput.value;
      m.node.nodeValue = m.node.nodeValue.slice(0, m.start) + rep + m.node.nodeValue.slice(m.end);
      onDocMutated();
      runFind();
    }
    function replaceAll() {
      var q = findInput.value;
      if (!q) return;
      runFind();
      if (!findMatches.length) return;
      pushHistory();
      var rep = replaceInput.value;
      var count = findMatches.length;
      // Sondan başa değiştir ki indeksler kaymasın
      for (var i = findMatches.length - 1; i >= 0; i--) {
        var m = findMatches[i];
        m.node.nodeValue = m.node.nodeValue.slice(0, m.start) + rep + m.node.nodeValue.slice(m.end);
      }
      onDocMutated();
      runFind();
      toast(count + ' eşleşme değiştirildi.', 'ok');
    }
    findInput.addEventListener('input', runFind);
    findCaseCheck.addEventListener('change', runFind);
    findInput.addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); jumpFind(findIdx + (e.shiftKey ? -1 : 1)); } });

    var findBar = h('div', { class: 'gdoc-findbar', hidden: true },
      h('div', { class: 'gdoc-find-row' },
        findInput, findCountEl,
        h('button', { type: 'button', class: 'btn sm icon', title: 'Önceki', text: '↑', onclick: function () { jumpFind(findIdx - 1); } }),
        h('button', { type: 'button', class: 'btn sm icon', title: 'Sonraki', text: '↓', onclick: function () { jumpFind(findIdx + 1); } }),
        h('button', { type: 'button', class: 'btn sm ghost icon', title: 'Kapat', text: '✕', onclick: function () { findBar.hidden = true; page.focus(); } })),
      h('div', { class: 'gdoc-find-row' },
        replaceInput,
        h('button', { type: 'button', class: 'btn sm', text: 'Değiştir', onclick: replaceCurrent }),
        h('button', { type: 'button', class: 'btn sm', text: 'Tümü', onclick: replaceAll })),
      h('label', { class: 'check small muted' }, findCaseCheck, 'Büyük/küçük harf duyarlı'));

    function openFind(focusReplace) {
      findBar.hidden = false;
      (focusReplace ? replaceInput : findInput).focus();
      runFind();
    }

    // ── Bağlamsal Çubuklar (Tablo, Görsel, Bağlantı) ─────────────────────
    var tableBar = h('div', { class: 'gdoc-context-bar', hidden: true });
    function buildTableBar() {
      clear(tableBar);
      var cellBgBtn = h('button', { type: 'button', class: 'btn sm', text: 'Hücre Rengi' });
      var cellBgWrap = h('span', { class: 'gdoc-menu-wrap' }, cellBgBtn);
      cellBgBtn.onclick = function () {
        togglePop(cellBgBtn, buildColorPopover('Hücre Rengi', function (c) {
          if (!ui.activeTableCell) return;
          pushHistory();
          if (c) { ui.activeTableCell.setAttribute('data-cell-bg', c); ui.activeTableCell.style.backgroundColor = c; }
          else { ui.activeTableCell.removeAttribute('data-cell-bg'); ui.activeTableCell.style.backgroundColor = ''; }
          onDocMutated();
        }));
      };
      append(tableBar, [
        h('span', { class: 'gdoc-context-label', text: 'Tablo' }),
        h('button', { type: 'button', class: 'btn sm', text: '+ Satır Üst', onclick: function () { modifyTable('rowAbove'); } }),
        h('button', { type: 'button', class: 'btn sm', text: '+ Satır Alt', onclick: function () { modifyTable('rowBelow'); } }),
        h('button', { type: 'button', class: 'btn sm', text: '+ Sütun Sol', onclick: function () { modifyTable('colLeft'); } }),
        h('button', { type: 'button', class: 'btn sm', text: '+ Sütun Sağ', onclick: function () { modifyTable('colRight'); } }),
        h('button', { type: 'button', class: 'btn sm', text: 'Satır Sil', onclick: function () { modifyTable('delRow'); } }),
        h('button', { type: 'button', class: 'btn sm', text: 'Sütun Sil', onclick: function () { modifyTable('delCol'); } }),
        h('button', { type: 'button', class: 'btn sm', text: 'Başlık Yap', onclick: function () { modifyTable('toggleHeader'); } }),
        cellBgWrap,
        h('button', { type: 'button', class: 'btn sm danger', text: 'Tabloyu Sil', onclick: function () { modifyTable('delTable'); } }),
      ]);
    }
    buildTableBar();

    function modifyTable(action) {
      var cell = ui.activeTableCell;
      if (!cell || !page.contains(cell)) return;
      var tr = cell.closest('tr');
      var tbl = cell.closest('table');
      if (!tr || !tbl) return;
      pushHistory();
      var colIdx = Array.prototype.indexOf.call(tr.children, cell);
      var colCount = tr.children.length;

      if (action === 'rowAbove' || action === 'rowBelow') {
        var newRow = h('tr');
        for (var i = 0; i < colCount; i++) newRow.appendChild(h('td', null, h('br')));
        if (action === 'rowAbove') tr.parentNode.insertBefore(newRow, tr);
        else tr.parentNode.insertBefore(newRow, tr.nextSibling);
      } else if (action === 'colLeft' || action === 'colRight') {
        tbl.querySelectorAll('tr').forEach(function (row) {
          var isHeader = row.parentNode.tagName === 'THEAD';
          var nc = h(isHeader ? 'th' : 'td', null, h('br'));
          var ref = row.children[colIdx] || null;
          if (action === 'colLeft') row.insertBefore(nc, ref);
          else row.insertBefore(nc, ref ? ref.nextSibling : null);
        });
      } else if (action === 'delRow') {
        if (tbl.querySelectorAll('tr').length <= 1) tbl.remove();
        else tr.remove();
      } else if (action === 'delCol') {
        if (colCount <= 1) tbl.remove();
        else tbl.querySelectorAll('tr').forEach(function (row) { if (row.children[colIdx]) row.children[colIdx].remove(); });
      } else if (action === 'toggleHeader') {
        Array.prototype.slice.call(tr.children).forEach(function (c) {
          var next = document.createElement(c.tagName === 'TH' ? 'td' : 'th');
          while (c.firstChild) next.appendChild(c.firstChild);
          tr.replaceChild(next, c);
        });
      } else if (action === 'delTable') {
        tbl.remove();
        tableBar.hidden = true;
      }
      onDocMutated();
    }

    var imgBar = h('div', { class: 'gdoc-context-bar', hidden: true });
    function updateImgBar(img) {
      page.querySelectorAll('.gdoc-selected-img').forEach(function (x) { x.classList.remove('gdoc-selected-img'); });
      ui.selectedImg = img || null;
      if (!img) { imgBar.hidden = true; return; }
      var fig = img.closest('figure[data-block="figure"]');
      (fig || img).classList.add('gdoc-selected-img');
      clear(imgBar);
      append(imgBar, [
        h('span', { class: 'gdoc-context-label', text: 'Görsel' }),
        ['25', '50', '75', '100'].map(function (w) {
          return h('button', {
            type: 'button',
            class: 'btn sm' + ((img.getAttribute('data-width') || '100') === w ? ' primary' : ''),
            text: '%' + w,
            onclick: function () {
              pushHistory();
              img.setAttribute('data-width', w);
              img.style.width = w + '%';
              updateImgBar(img);
              onDocMutated();
            },
          });
        }),
        [['left', 'Sol'], ['center', 'Orta'], ['right', 'Sağ']].map(function (al) {
          return h('button', {
            type: 'button',
            class: 'btn sm',
            text: al[1],
            onclick: function () {
              pushHistory();
              var targetFig = fig;
              if (!targetFig) {
                targetFig = h('figure', { 'data-block': 'figure', 'data-img-align': al[0] });
                img.parentNode.insertBefore(targetFig, img);
                targetFig.appendChild(img);
                fig = targetFig;
              } else {
                targetFig.setAttribute('data-img-align', al[0]);
              }
              onDocMutated();
            },
          });
        }),
        h('button', { type: 'button', class: 'btn sm', text: 'Düzenle', onclick: function () { openImageDialog(fig || img.parentNode); } }),
        h('button', { type: 'button', class: 'btn sm danger', text: 'Sil', onclick: function () { pushHistory(); (fig || img).remove(); updateImgBar(null); onDocMutated(); } }),
      ]);
      imgBar.hidden = false;
    }

    var linkBar = h('div', { class: 'gdoc-context-bar', hidden: true });
    function updateLinkBar(a) {
      ui.activeLink = a || null;
      if (!a) { linkBar.hidden = true; return; }
      var href = a.getAttribute('href') || '';
      clear(linkBar);
      append(linkBar, [
        h('span', { class: 'gdoc-context-label', text: '🔗' }),
        h('a', { class: 'small muted', href: href, target: '_blank', rel: 'noopener noreferrer', text: href.length > 42 ? href.slice(0, 42) + '…' : href }),
        h('button', { type: 'button', class: 'btn sm', text: 'Düzenle', onclick: function () { openLinkDialog(a); } }),
        h('button', { type: 'button', class: 'btn sm', text: 'Kopyala', onclick: function () { navigator.clipboard.writeText(href).then(function () { toast('Bağlantı kopyalandı.', 'ok'); }); } }),
        h('button', { type: 'button', class: 'btn sm danger', text: 'Kaldır', onclick: function () {
          pushHistory();
          var tn = document.createTextNode(a.textContent || '');
          a.parentNode.replaceChild(tn, a);
          updateLinkBar(null);
          onDocMutated();
        } }),
      ]);
      linkBar.hidden = false;
    }

    // ── Slash (/) Hızlı Ekleme Komut Menüsü ─────────────────────────────
    var SLASH_COMMANDS = [
      { key: 'h1', label: 'Başlık 1', ico: 'H1', run: function () { applyBlockStyle('h1'); } },
      { key: 'h2', label: 'Başlık 2', ico: 'H2', run: function () { applyBlockStyle('h2'); } },
      { key: 'h3', label: 'Başlık 3', ico: 'H3', run: function () { applyBlockStyle('h3'); } },
      { key: 'table', label: 'Tablo (3×3)', ico: '⊞', run: function () { insertTable(3, 3); } },
      { key: 'image', label: 'Görsel Ekle', ico: '🖼', run: function () { openImageDialog(null); } },
      { key: 'youtube', label: 'YouTube Videosu', ico: '▶', run: openYoutubeDialog },
      { key: 'checklist', label: 'Kontrol Listesi', ico: '☑', run: insertChecklist },
      { key: 'info', label: 'Bilgi Kutusu', ico: 'ℹ', run: function () { insertCallout('info'); } },
      { key: 'warn', label: 'Uyarı Kutusu', ico: '⚠', run: function () { insertCallout('warn'); } },
      { key: 'tip', label: 'İpucu Kutusu', ico: '💡', run: function () { insertCallout('tip'); } },
      { key: 'code', label: 'Kod Bloğu', ico: '</>', run: insertCodeBlock },
      { key: 'columns', label: '2 Sütun Düzeni', ico: '▥', run: function () { insertColumns(2); } },
      { key: 'details', label: 'Açılır Bölüm (Spoiler)', ico: '▸', run: insertCollapsible },
      { key: 'toc', label: 'İçindekiler Tablosu', ico: '≡', run: insertTocBlock },
      { key: 'hr', label: 'Yatay Çizgi', ico: '—', run: function () { pushHistory(); insertBlockNode(h('hr')); onDocMutated(); } },
      { key: 'pagebreak', label: 'Sayfa Sonu', ico: '⤓', run: insertPageBreak },
    ];
    var slashPop = h('div', { class: 'gdoc-slash-pop', hidden: true });
    function closeSlash() { slashPop.hidden = true; ui.slashQuery = null; }
    function openSlash(rect, query) {
      ui.slashQuery = query || '';
      var filtered = SLASH_COMMANDS.filter(function (c) {
        return !ui.slashQuery || c.label.toLowerCase().indexOf(ui.slashQuery.toLowerCase()) >= 0 || c.key.indexOf(ui.slashQuery.toLowerCase()) >= 0;
      });
      if (!filtered.length) { closeSlash(); return; }
      ui.slashIndex = Math.max(0, Math.min(ui.slashIndex, filtered.length - 1));
      clear(slashPop);
      slashPop.appendChild(h('div', { class: 'gdoc-pop-head', text: 'Hızlı Ekle (/)' }));
      filtered.forEach(function (cmd, idx) {
        slashPop.appendChild(h('button', {
          type: 'button',
          class: 'gdoc-pop-item' + (idx === ui.slashIndex ? ' active' : ''),
          onmousedown: function (e) { e.preventDefault(); executeSlash(cmd); },
        }, h('span', { class: 'ico', text: cmd.ico }), h('span', { class: 'lbl', text: cmd.label })));
      });
      slashPop.style.left = Math.min(window.innerWidth - 285, Math.max(12, rect.left)) + 'px';
      slashPop.style.top = Math.min(window.innerHeight - 330, Math.max(12, rect.bottom + 6)) + 'px';
      slashPop.hidden = false;
    }
    function executeSlash(cmd) {
      // Tetikleyen "/..." metnini temizle
      var sel = window.getSelection();
      if (sel && sel.rangeCount) {
        var r = sel.getRangeAt(0);
        if (r.startContainer.nodeType === 3) {
          var txt = r.startContainer.nodeValue;
          var pos = txt.lastIndexOf('/', r.startOffset);
          if (pos >= 0) {
            r.startContainer.nodeValue = txt.slice(0, pos) + txt.slice(r.startOffset);
            r.setStart(r.startContainer, pos);
            r.collapse(true);
            sel.removeAllRanges();
            sel.addRange(r);
          }
        }
      }
      saveSelection();
      closeSlash();
      cmd.run();
    }

    // ── Renk, Tablo ve Karakter Popover Üreticileri ─────────────────────
    function buildColorPopover(title, onPick, allowNone) {
      var grid = h('div', { class: 'gdoc-color-grid' });
      GOOGLE_COLORS.forEach(function (hex) {
        var sw = h('button', {
          type: 'button',
          class: 'gdoc-swatch',
          title: hex,
          'aria-label': hex,
          onmousedown: function (e) { e.preventDefault(); },
          onclick: function () { closePop(); onPick(hex); },
        });
        sw.style.backgroundColor = hex;
        grid.appendChild(sw);
      });
      var nativeInp = h('input', { class: 'gdoc-color-native', type: 'color', value: '#c46fc0', 'aria-label': 'Özel renk' });
      nativeInp.addEventListener('change', function () { closePop(); onPick(nativeInp.value); });
      return h('div', { class: 'gdoc-color-pop' },
        h('div', { class: 'gdoc-pop-head', text: title }),
        h('button', {
          type: 'button',
          class: 'gdoc-pop-item',
          onclick: function () { closePop(); onPick(''); },
        }, h('span', { class: 'ico', text: '⊘' }), h('span', { class: 'lbl', text: allowNone ? 'Yok (Vurguyu Kaldır)' : 'Varsayılan Renge Sıfırla' })),
        grid,
        h('div', { class: 'gdoc-color-custom' },
          h('span', { class: 'small muted', text: 'Özel renk seç:' }),
          nativeInp));
    }

    function buildTableGridPopover() {
      var rows = 8, cols = 10;
      var dim = h('div', { class: 'gdoc-table-dim', text: 'Tablo boyutu seç' });
      var grid = h('div', { class: 'gdoc-table-grid' });
      var cells = [];
      for (var r = 1; r <= rows; r++) {
        for (var c = 1; c <= cols; c++) {
          (function (rr, cc) {
            var btn = h('button', {
              type: 'button',
              class: 'gdoc-table-cell',
              'aria-label': cc + 'x' + rr + ' tablo',
              onmouseenter: function () {
                dim.textContent = cc + ' × ' + rr + ' Tablo';
                cells.forEach(function (item) { item.el.classList.toggle('hi', item.r <= rr && item.c <= cc); });
              },
              onclick: function () { closePop(); insertTable(rr, cc); },
            });
            cells.push({ el: btn, r: rr, c: cc });
            grid.appendChild(btn);
          })(r, c);
        }
      }
      return h('div', { class: 'gdoc-table-pop' },
        h('div', { class: 'gdoc-pop-head', text: 'Tablo Ekle' }),
        grid, dim);
    }

    function buildCharPopover(startTab) {
      var cats = Object.keys(SPECIAL_CHARS);
      var activeCat = startTab && SPECIAL_CHARS[startTab] ? startTab : cats[0];
      var tabs = h('div', { class: 'gdoc-char-tabs' });
      var grid = h('div', { class: 'gdoc-char-grid' });
      function draw() {
        clear(tabs);
        cats.forEach(function (cat) {
          tabs.appendChild(h('button', {
            type: 'button',
            class: 'gdoc-char-tab' + (cat === activeCat ? ' active' : ''),
            text: cat,
            onclick: function () { activeCat = cat; draw(); },
          }));
        });
        clear(grid);
        SPECIAL_CHARS[activeCat].forEach(function (ch) {
          grid.appendChild(h('button', {
            type: 'button',
            class: 'gdoc-char-btn',
            text: ch,
            onclick: function () { closePop(); insertTextAtCursor(ch); },
          }));
        });
      }
      draw();
      return h('div', { class: 'gdoc-char-pop' }, tabs, grid);
    }

    // ── Menü Çubuğu (Google Docs: Dosya, Düzenle, Görünüm, Ekle, Biçim, Araçlar, Yardım) ──
    function popItem(ico, lbl, kbd, onClick, active) {
      return h('button', {
        type: 'button',
        class: 'gdoc-pop-item' + (active ? ' active' : ''),
        onmousedown: function (e) { e.preventDefault(); },
        onclick: function () { closePop(); onClick(); },
      },
      h('span', { class: 'ico', text: ico || '' }),
      h('span', { class: 'lbl', text: lbl }),
      kbd ? h('span', { class: 'kbd', text: kbd }) : null);
    }
    function popSep() { return h('div', { class: 'gdoc-pop-sep' }); }

    function makeMenu(label, builder) {
      var btn = h('button', { type: 'button', class: 'gdoc-menu-trigger', text: label });
      btn.addEventListener('click', function () {
        var pop = h('div');
        append(pop, builder());
        togglePop(btn, pop);
      });
      return h('span', { class: 'gdoc-menu-wrap' }, btn);
    }

    var menuBar = h('div', { class: 'gdoc-menubar', role: 'menubar' },
      makeMenu('Dosya', function () {
        return [
          popItem('📄', 'Yeni belge (temizle)', '', function () {
            if (!confirm('Belge içeriği tamamen temizlensin mi?')) return;
            pushHistory(); loadInitialContent('<p><br></p>'); onDocMutated();
          }),
          popItem('✨', 'Şablondan oluştur…', '', openTemplatesModal),
          popItem('📥', 'Markdown / Metin içe aktar…', '', importMarkdownFile),
          popSep(),
          popItem('💾', isEdit ? 'Değişiklikleri Kaydet' : 'Yazıyı Yayınla', 'Ctrl+S', submitForm),
          popItem('📝', 'Taslak Olarak Kaydet', '', function () { statusSel.value = 'draft'; updateMetaBadge(); submitForm(); }),
          popSep(),
          h('div', { class: 'gdoc-pop-head', text: 'İndir / Dışa Aktar' }),
          popItem('🌐', 'Web Sayfası (.html)', '', function () {
            var html = '<!DOCTYPE html><html lang="tr"><head><meta charset="utf-8"><title>' + escHtml(titleInput.value || 'TMT Wiki') + '</title></head><body>' + serializeDocHtml(page) + '</body></html>';
            downloadFile(safeSlugFile() + '.html', html, 'text/html;charset=utf-8');
          }),
          popItem('📋', 'Markdown (.md)', '', function () { downloadFile(safeSlugFile() + '.md', htmlToMarkdown(page), 'text/markdown;charset=utf-8'); }),
          popItem('📃', 'Düz Metin (.txt)', '', function () { downloadFile(safeSlugFile() + '.txt', page.innerText || '', 'text/plain;charset=utf-8'); }),
          popItem('🖨', 'Yazdır / PDF olarak kaydet', 'Ctrl+P', function () { window.print(); }),
          popSep(),
          popItem('⚙', 'Sayfa düzeni…', '', openPageSetupModal),
          popItem('ℹ', 'Belge ayrıntıları', '', openWordCountModal),
          popItem('🗑', 'Yerel taslağı temizle', '', function () {
            try { localStorage.removeItem(draftKey); toast('Yerel taslak temizlendi.', 'ok'); } catch (_) {}
          }),
        ];
      }),
      makeMenu('Düzenle', function () {
        return [
          popItem('↶', 'Geri Al', 'Ctrl+Z', undo),
          popItem('↷', 'Yinele', 'Ctrl+Y', redo),
          popSep(),
          popItem('✂', 'Kes', 'Ctrl+X', function () { execSemantic('cut'); }),
          popItem('📋', 'Kopyala', 'Ctrl+C', function () { execSemantic('copy'); }),
          popItem('📄', 'Biçimsiz yapıştır', 'Ctrl+Shift+V', function () {
            if (navigator.clipboard && navigator.clipboard.readText) {
              navigator.clipboard.readText().then(function (t) { insertTextAtCursor(t); }).catch(function () { toast('Ctrl+Shift+V kısayolunu kullan.', 'bad'); });
            } else toast('Ctrl+Shift+V kısayolunu kullan.', 'bad');
          }),
          popSep(),
          popItem('☑', 'Tümünü Seç', 'Ctrl+A', function () { selectNodeContents(page); }),
          popItem('🔍', 'Bul ve Değiştir', 'Ctrl+H', function () { openFind(false); }),
        ];
      }),
      makeMenu('Görünüm', function () {
        return [
          h('div', { class: 'gdoc-pop-head', text: 'Mod' }),
          popItem('✎', 'Düzenleme modu', '', function () { setViewMode('edit'); }, ui.viewMode === 'edit'),
          popItem('👁', 'İnceleme (salt okunur)', '', function () { setViewMode('view'); }, ui.viewMode === 'view'),
          popItem('🌐', 'Canlı Wiki Önizleme', '', function () { setViewMode('preview'); }, ui.viewMode === 'preview'),
          popItem('M↓', 'Markdown Kaynak Kodu', '', function () { setViewMode('markdown'); }, ui.viewMode === 'markdown'),
          popSep(),
          popItem(ui.showRuler ? '✓' : '', 'Cetveli göster', '', function () { ui.showRuler = !ui.showRuler; rulerWrap.hidden = !ui.showRuler; }, ui.showRuler),
          popItem(ui.showOutline ? '✓' : '', 'Belge anahattını göster', '', function () { ui.showOutline = !ui.showOutline; outlineBox.hidden = !ui.showOutline; }, ui.showOutline),
          popItem(ui.showBlocks ? '✓' : '', 'Blok sınırlarını göster', '', function () { ui.showBlocks = !ui.showBlocks; page.classList.toggle('show-blocks', ui.showBlocks); }, ui.showBlocks),
          popItem(docSettings.pageMode === 'paged' ? '✓' : '', 'Yazdırma düzeni (Sayfalı)', '', function () {
            docSettings.pageMode = docSettings.pageMode === 'paged' ? 'pageless' : 'paged';
            applyPageSettings();
          }, docSettings.pageMode === 'paged'),
          popSep(),
          popItem('⛶', ui.focusMode ? 'Tam ekrandan çık' : 'Tam ekran odak modu', '', toggleFocusMode, ui.focusMode),
        ];
      }),
      makeMenu('Ekle', function () {
        return [
          popItem('🖼', 'Görsel (URL)…', '', function () { openImageDialog(null); }),
          popItem('⊞', 'Tablo (3×3)', '', function () { insertTable(3, 3); }),
          popItem('▶', 'YouTube Videosu…', '', openYoutubeDialog),
          popItem('🔗', 'Bağlantı…', 'Ctrl+K', function () { openLinkDialog(null); }),
          popSep(),
          popItem('ℹ', 'Bilgi Kutusu', '', function () { insertCallout('info'); }),
          popItem('💡', 'İpucu Kutusu', '', function () { insertCallout('tip'); }),
          popItem('⚠', 'Uyarı Kutusu', '', function () { insertCallout('warn'); }),
          popItem('🚨', 'Tehlike / Kritik Kutusu', '', function () { insertCallout('danger'); }),
          popItem('📌', 'Not Kutusu', '', function () { insertCallout('note'); }),
          popSep(),
          popItem('</>', 'Kod Bloğu…', '', insertCodeBlock),
          popItem('▥', '2 Sütun Bloğu', '', function () { insertColumns(2); }),
          popItem('▦', '3 Sütun Bloğu', '', function () { insertColumns(3); }),
          popItem('▸', 'Açılır / Kapanır Bölüm', '', insertCollapsible),
          popItem('☑', 'Kontrol Listesi', '', insertChecklist),
          popSep(),
          popItem('—', 'Yatay Çizgi', '', function () { pushHistory(); insertBlockNode(h('hr')); onDocMutated(); }),
          popItem('⤓', 'Sayfa Sonu', '', insertPageBreak),
          popItem('≡', 'İçindekiler Tablosu', '', insertTocBlock),
          popItem('†', 'Dipnot', '', insertFootnote),
          popItem('📅', 'Bugünün Tarihi', '', function () { insertTextAtCursor(new Date().toLocaleDateString('tr-TR', { day: 'numeric', month: 'long', year: 'numeric' })); }),
          popItem('🕒', 'Tarih ve Saat', '', function () { insertTextAtCursor(new Date().toLocaleString('tr-TR')); }),
          popItem('Ω', 'Özel Karakterler…', '', function () { openModal('Özel Karakter Ekle', buildCharPopover('Oklar'), [{ label: 'Kapat', cls: 'ghost', onClick: function () {} }]); }),
          popItem('😀', 'Emoji…', '', function () { openModal('Emoji Ekle', buildCharPopover('Emoji'), [{ label: 'Kapat', cls: 'ghost', onClick: function () {} }]); }),
        ];
      }),
      makeMenu('Biçim', function () {
        return [
          h('div', { class: 'gdoc-pop-head', text: 'Metin' }),
          popItem('B', 'Kalın', 'Ctrl+B', function () { execSemantic('bold'); }),
          popItem('I', 'İtalik', 'Ctrl+I', function () { execSemantic('italic'); }),
          popItem('U', 'Altı Çizili', 'Ctrl+U', function () { execSemantic('underline'); }),
          popItem('S', 'Üstü Çizili', 'Alt+Shift+5', function () { execSemantic('strikeThrough'); }),
          popItem('x²', 'Üst Simge', 'Ctrl+.', function () { execSemantic('superscript'); }),
          popItem('x₂', 'Alt Simge', 'Ctrl+,', function () { execSemantic('subscript'); }),
          popItem('`', 'Satır İçi Kod', '', toggleInlineCode),
          popSep(),
          h('div', { class: 'gdoc-pop-head', text: 'Paragraf Stilleri' }),
          popItem('¶', 'Normal metin', 'Ctrl+Alt+0', function () { applyBlockStyle('p'); }),
          popItem('T', 'Belge Başlığı', '', function () { applyBlockStyle('title'); }),
          popItem('t', 'Alt başlık', '', function () { applyBlockStyle('subtitle'); }),
          popItem('H1', 'Başlık 1', 'Ctrl+Alt+1', function () { applyBlockStyle('h1'); }),
          popItem('H2', 'Başlık 2', 'Ctrl+Alt+2', function () { applyBlockStyle('h2'); }),
          popItem('H3', 'Başlık 3', 'Ctrl+Alt+3', function () { applyBlockStyle('h3'); }),
          popItem('H4', 'Başlık 4', 'Ctrl+Alt+4', function () { applyBlockStyle('h4'); }),
          popItem('❝', 'Alıntı', '', function () { applyBlockStyle('blockquote'); }),
          popSep(),
          h('div', { class: 'gdoc-pop-head', text: 'Hizalama ve Girinti' }),
          popItem('⫦', 'Sola yasla', 'Ctrl+Shift+L', function () { applyBlockAttr('data-align', 'left'); }),
          popItem('≡', 'Ortala', 'Ctrl+Shift+E', function () { applyBlockAttr('data-align', 'center'); }),
          popItem('⫧', 'Sağa yasla', 'Ctrl+Shift+R', function () { applyBlockAttr('data-align', 'right'); }),
          popItem('▤', 'İki yana yasla', 'Ctrl+Shift+J', function () { applyBlockAttr('data-align', 'justify'); }),
          popItem('→', 'Girintiyi artır', '', function () { changeIndent(1); }),
          popItem('←', 'Girintiyi azalt', '', function () { changeIndent(-1); }),
          popSep(),
          h('div', { class: 'gdoc-pop-head', text: 'Satır Aralığı ve Listeler' }),
          popItem('↕', 'Tek (1.0)', '', function () { applyBlockAttr('data-lh', '1'); }),
          popItem('↕', '1.15', '', function () { applyBlockAttr('data-lh', '1.15'); }),
          popItem('↕', '1.5', '', function () { applyBlockAttr('data-lh', '1.5'); }),
          popItem('↕', 'Çift (2.0)', '', function () { applyBlockAttr('data-lh', '2'); }),
          popItem('•', 'Madde işaretli liste', 'Ctrl+Shift+8', function () { applyListStyle('ul', 'disc'); }),
          popItem('1.', 'Numaralı liste', 'Ctrl+Shift+7', function () { applyListStyle('ol', 'decimal'); }),
          popItem('☑', 'Kontrol listesi', 'Ctrl+Shift+9', insertChecklist),
          popSep(),
          h('div', { class: 'gdoc-pop-head', text: 'Büyük / Küçük Harf' }),
          popItem('aa', 'küçük harf', '', function () { transformCase('lower'); }),
          popItem('AA', 'BÜYÜK HARF', '', function () { transformCase('upper'); }),
          popItem('Aa', 'Başlık Düzeni', '', function () { transformCase('title'); }),
          popSep(),
          h('div', { class: 'gdoc-pop-head', text: 'Kenarlık & Gölgelendirme' }),
          popItem('▎', 'Vurgulu sol kenarlık', '', function () { applyBlockAttr('data-border', 'accent'); }),
          popItem('▢', 'Çerçeve kenarlık', '', function () { applyBlockAttr('data-border', 'line'); }),
          popItem('⊘', 'Kenarlığı kaldır', '', function () { applyBlockAttr('data-border', ''); }),
          popSep(),
          popItem('Tx', 'Biçimlendirmeyi temizle', 'Ctrl+\\', clearFormatting),
        ];
      }),
      makeMenu('Araçlar', function () {
        return [
          popItem('📊', 'Kelime sayısı', 'Ctrl+Shift+C', openWordCountModal),
          popItem('✓', 'Yazım denetimi: ' + (ui.spellcheck ? 'Açık' : 'Kapalı'), '', toggleSpellcheck, ui.spellcheck),
          popItem('🖌', 'Biçim boyacısı', '', togglePaintFormat, !!ui.paintFormat),
          popSep(),
          popItem('📋', 'Markdown olarak kopyala', '', function () {
            navigator.clipboard.writeText(htmlToMarkdown(page)).then(function () { toast('Markdown panoya kopyalandı.', 'ok'); });
          }),
          popItem('🔄', 'Değişiklik özeti', '', function () {
            var nowPlain = (page.innerText || '').trim();
            var diffChars = nowPlain.length - ui.initialPlain.length;
            openModal('Değişiklik Özeti', h('div', null,
              h('p', { text: 'Başlangıç karakter sayısı: ' + ui.initialPlain.length }),
              h('p', { text: 'Güncel karakter sayısı: ' + nowPlain.length }),
              h('p', { class: 'badge ' + (diffChars >= 0 ? 'ok' : 'warn'), text: 'Net fark: ' + (diffChars >= 0 ? '+' : '') + diffChars + ' karakter' })),
              [{ label: 'Tamam', cls: 'primary', onClick: function () {} }]);
          }),
        ];
      }),
      makeMenu('Yardım', function () {
        return [
          popItem('⌨', 'Klavye kısayolları', '', openShortcutsModal),
          popItem('/', 'Hızlı ekleme (/) rehberi', '', function () {
            openModal('Hızlı Ekleme (/) ve Markdown Kısayolları', h('div', { class: 'small' },
              h('p', { text: 'Yeni bir satıra "/" yazarak Başlık, Tablo, Görsel, YouTube, Bilgi Kutusu, Kod Bloğu, 2 Sütun ve daha fazlasını anında ekleyebilirsin.' }),
              h('p', { class: 'muted', text: 'Ayrıca satır başında # (Başlık 1), ## (Başlık 2), ### (Başlık 3), > (Alıntı), - (Liste), 1. (Numaralı), [] (Kontrol Listesi) yazıp Boşluk tuşuna bastığında otomatik biçimlenir.' })),
              [{ label: 'Anladım', cls: 'primary', onClick: function () {} }]);
          }),
        ];
      }));

    // ── Biçim Boyacısı (Paint Format) ───────────────────────────────────
    function togglePaintFormat() {
      if (ui.paintFormat) {
        ui.paintFormat = null;
        tbPaintBtn.classList.remove('active');
        toast('Biçim boyacısı kapatıldı.');
        return;
      }
      restoreSelection();
      var sel = window.getSelection();
      if (!sel || !sel.rangeCount) return;
      var node = sel.getRangeAt(0).startContainer;
      var el = node.nodeType === 1 ? node : node.parentElement;
      if (!el || !page.contains(el)) return;
      var colorEl = el.closest('[data-color]');
      var bgEl = el.closest('[data-bg]');
      var fontEl = el.closest('[data-font]');
      var sizeEl = el.closest('[data-size]');
      ui.paintFormat = {
        bold: document.queryCommandState('bold'),
        italic: document.queryCommandState('italic'),
        underline: document.queryCommandState('underline'),
        strike: document.queryCommandState('strikeThrough'),
        color: colorEl ? colorEl.getAttribute('data-color') : '',
        bg: bgEl ? bgEl.getAttribute('data-bg') : '',
        font: fontEl ? fontEl.getAttribute('data-font') : '',
        size: sizeEl ? sizeEl.getAttribute('data-size') : '',
      };
      tbPaintBtn.classList.add('active');
      toast('Biçim kopyalandı — uygulamak istediğin metni seç.', 'ok');
    }

    function applyPaintFormatIfActive() {
      if (!ui.paintFormat) return;
      var sel = window.getSelection();
      if (!sel || !sel.rangeCount || sel.isCollapsed) return;
      var pf = ui.paintFormat;
      ui.paintFormat = null;
      tbPaintBtn.classList.remove('active');
      saveSelection();
      pushHistory();
      if (pf.bold !== document.queryCommandState('bold')) execSemantic('bold');
      if (pf.italic !== document.queryCommandState('italic')) execSemantic('italic');
      if (pf.underline !== document.queryCommandState('underline')) execSemantic('underline');
      if (pf.strike !== document.queryCommandState('strikeThrough')) execSemantic('strikeThrough');
      if (pf.color) applySpanAttr('data-color', pf.color);
      if (pf.bg) applySpanAttr('data-bg', pf.bg);
      if (pf.font) applySpanAttr('data-font', pf.font);
      if (pf.size) applySpanAttr('data-size', pf.size);
      toast('Biçim uygulandı.', 'ok');
    }

    // ── Ana Biçimlendirme Araç Çubuğu (Google Docs hap araç çubuğu) ─────
    function tbBtn(title, content, onClick, extraCls) {
      return h('button', {
        type: 'button',
        class: 'gdoc-tb-btn' + (extraCls ? ' ' + extraCls : ''),
        title: title,
        'aria-label': title,
        onmousedown: function (e) { e.preventDefault(); },
        onclick: onClick,
      }, content);
    }
    function tbSep() { return h('span', { class: 'gdoc-tb-sep', 'aria-hidden': 'true' }); }

    var tbUndo = tbBtn('Geri Al (Ctrl+Z)', svgIcon('M3 7v6h6M21 17a9 9 0 0 0-9-9 9 9 0 0 0-6 2.3L3 13'), undo);
    var tbRedo = tbBtn('Yinele (Ctrl+Y)', svgIcon('M21 7v6h-6M3 17a9 9 0 0 1 9-9 9 9 0 0 1 6 2.3L21 13'), redo);
    var tbPrint = tbBtn('Yazdır / PDF (Ctrl+P)', svgIcon(['M6 9V2h12v7', 'M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2', 'M6 14h12v8H6z']), function () { window.print(); });
    var tbSpell = tbBtn('Yazım Denetimi', 'A✓', toggleSpellcheck, 'active');
    var tbPaintBtn = tbBtn('Biçim Boyacısı', '🖌', togglePaintFormat);

    // Yakınlaştırma
    var zoomLbl = h('span', { class: 'sel-lbl', text: '%100' });
    var tbZoom = tbBtn('Yakınlaştırma', [zoomLbl, h('span', { class: 'caret', text: '▾' })], function () {
      var pop = h('div');
      ZOOMS.forEach(function (z) {
        pop.appendChild(popItem('', z.label, '', function () { setZoom(parseFloat(z.val)); }, String(ui.zoom) === z.val));
      });
      togglePop(tbZoom, pop);
    }, 'tb-select');

    // Paragraf Stilleri
    var styleLbl = h('span', { class: 'sel-lbl', text: 'Normal metin' });
    var tbStyle = tbBtn('Metin Stilleri', [styleLbl, h('span', { class: 'caret', text: '▾' })], function () {
      var pop = h('div');
      BLOCK_STYLES.forEach(function (st) {
        pop.appendChild(popItem('', st.label, st.kbd, function () { applyBlockStyle(st.key); }));
      });
      togglePop(tbStyle, pop);
    }, 'tb-select');

    // Yazı Tipi
    var fontLbl = h('span', { class: 'sel-lbl', text: 'Space Grotesk' });
    var tbFont = tbBtn('Yazı Tipi', [fontLbl, h('span', { class: 'caret', text: '▾' })], function () {
      var pop = h('div');
      FONTS.forEach(function (f) {
        var it = popItem('', f.label, '', function () {
          applySpanAttr('data-font', f.key === 'default' ? '' : f.key);
          fontLbl.textContent = f.label.split(' (')[0];
        });
        it.setAttribute('data-font', f.key);
        pop.appendChild(it);
      });
      togglePop(tbFont, pop);
    }, 'tb-select');

    // Yazı Boyutu (- [16] + ve hazır boyut listesi)
    var sizeInp = h('input', { class: 'gdoc-size-input', type: 'text', value: '16', 'aria-label': 'Yazı boyutu' });
    function setFontSize(px) {
      var v = Math.max(8, Math.min(96, parseInt(px, 10) || 16));
      sizeInp.value = String(v);
      applySpanAttr('data-size', String(v));
    }
    sizeInp.addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); closePop(); setFontSize(sizeInp.value); } });
    sizeInp.addEventListener('change', function () { setFontSize(sizeInp.value); });
    sizeInp.addEventListener('click', function () {
      var pop = h('div');
      FONT_SIZES.forEach(function (sz) {
        pop.appendChild(popItem('', String(sz) + ' px', '', function () { setFontSize(sz); }, String(sz) === sizeInp.value));
      });
      togglePop(sizeGroup, pop);
    });
    var sizeGroup = h('div', { class: 'gdoc-size-group' },
      h('button', { type: 'button', class: 'gdoc-size-btn', title: 'Yazı boyutunu küçült', text: '−', onmousedown: function (e) { e.preventDefault(); }, onclick: function () { setFontSize((parseInt(sizeInp.value, 10) || 16) - 1); } }),
      sizeInp,
      h('button', { type: 'button', class: 'gdoc-size-btn', title: 'Yazı boyutunu büyüt', text: '+', onmousedown: function (e) { e.preventDefault(); }, onclick: function () { setFontSize((parseInt(sizeInp.value, 10) || 16) + 1); } }));

    // Kalın / İtalik / Altı Çizili / Üstü Çizili
    var tbBold = tbBtn('Kalın (Ctrl+B)', h('b', { text: 'B' }), function () { execSemantic('bold'); });
    var tbItalic = tbBtn('İtalik (Ctrl+I)', h('i', { text: 'I' }), function () { execSemantic('italic'); });
    var tbUnderline = tbBtn('Altı Çizili (Ctrl+U)', h('u', { text: 'U' }), function () { execSemantic('underline'); });
    var tbStrike = tbBtn('Üstü Çizili (Alt+Shift+5)', h('s', { text: 'S' }), function () { execSemantic('strikeThrough'); });

    // Metin Rengi & Vurgu Rengi
    var colorBar = h('span', { class: 'gdoc-color-bar' });
    colorBar.style.backgroundColor = ui.activeColor;
    var tbColor = tbBtn('Metin Rengi', [h('span', { text: 'A' }), colorBar], function () {
      togglePop(tbColor, buildColorPopover('Metin Rengi', function (hex) {
        ui.activeColor = hex || '#c46fc0';
        colorBar.style.backgroundColor = ui.activeColor;
        applySpanAttr('data-color', hex);
      }, false));
    }, 'gdoc-color-btn');

    var bgBar = h('span', { class: 'gdoc-color-bar' });
    bgBar.style.backgroundColor = ui.activeBg;
    var tbHighlight = tbBtn('Vurgu Rengi', [h('span', { text: '🖍' }), bgBar], function () {
      togglePop(tbHighlight, buildColorPopover('Vurgu Rengi', function (hex) {
        ui.activeBg = hex || '#ffe599';
        bgBar.style.backgroundColor = ui.activeBg;
        applySpanAttr('data-bg', hex);
      }, true));
    }, 'gdoc-color-btn');

    // Ekleme butonları (Bağlantı, Görsel, Tablo, + Özel Bloklar)
    var tbLink = tbBtn('Bağlantı Ekle (Ctrl+K)', svgIcon(['M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71', 'M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71']), function () { openLinkDialog(null); });
    var tbImg = tbBtn('Görsel Ekle', svgIcon(['M3 5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z', 'M8.5 10a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3z', 'M21 15l-5-5L5 21']), function () { openImageDialog(null); });
    var tbTable = tbBtn('Tablo Ekle', svgIcon(['M3 5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z', 'M3 10h18', 'M3 15h18', 'M9 3v18', 'M15 3v18']), function () {
      togglePop(tbTable, buildTableGridPopover());
    });
    var tbInsertMore = tbBtn('Özel Öğe Ekle', ['+', h('span', { class: 'caret', text: '▾' })], function () {
      var pop = h('div');
      append(pop, [
        popItem('▶', 'YouTube Videosu', '', openYoutubeDialog),
        popItem('ℹ', 'Bilgi Kutusu', '', function () { insertCallout('info'); }),
        popItem('💡', 'İpucu Kutusu', '', function () { insertCallout('tip'); }),
        popItem('⚠', 'Uyarı Kutusu', '', function () { insertCallout('warn'); }),
        popItem('</>', 'Kod Bloğu', '', insertCodeBlock),
        popItem('▥', '2 Sütun Bloğu', '', function () { insertColumns(2); }),
        popItem('▸', 'Açılır Bölüm', '', insertCollapsible),
        popItem('≡', 'İçindekiler Tablosu', '', insertTocBlock),
        popItem('—', 'Yatay Çizgi', '', function () { pushHistory(); insertBlockNode(h('hr')); onDocMutated(); }),
        popItem('⤓', 'Sayfa Sonu', '', insertPageBreak),
        popItem('Ω', 'Özel Karakter / Emoji', '', function () { openModal('Özel Karakter & Emoji', buildCharPopover('Emoji'), [{ label: 'Kapat', cls: 'ghost', onClick: function () {} }]); }),
      ]);
      togglePop(tbInsertMore, pop);
    });

    // Hizalama, Satır Aralığı, Listeler, Girinti, Biçim Temizle
    var tbAlign = tbBtn('Hizalama', [svgIcon(['M3 6h18', 'M3 12h12', 'M3 18h16']), h('span', { class: 'caret', text: '▾' })], function () {
      var pop = h('div');
      append(pop, [
        popItem('⫦', 'Sola yasla', 'Ctrl+Shift+L', function () { applyBlockAttr('data-align', 'left'); }),
        popItem('≡', 'Ortala', 'Ctrl+Shift+E', function () { applyBlockAttr('data-align', 'center'); }),
        popItem('⫧', 'Sağa yasla', 'Ctrl+Shift+R', function () { applyBlockAttr('data-align', 'right'); }),
        popItem('▤', 'İki yana yasla', 'Ctrl+Shift+J', function () { applyBlockAttr('data-align', 'justify'); }),
      ]);
      togglePop(tbAlign, pop);
    });

    var tbSpacing = tbBtn('Satır ve Paragraf Aralığı', [svgIcon(['M3 6h13', 'M3 12h13', 'M3 18h13', 'M19 5v14', 'M17 7l2-2 2 2', 'M17 17l2 2 2-2']), h('span', { class: 'caret', text: '▾' })], function () {
      var pop = h('div');
      append(pop, [
        h('div', { class: 'gdoc-pop-head', text: 'Satır Aralığı' }),
        popItem('', 'Tek (1.0)', '', function () { applyBlockAttr('data-lh', '1'); }),
        popItem('', '1.15', '', function () { applyBlockAttr('data-lh', '1.15'); }),
        popItem('', '1.5 (Varsayılan)', '', function () { applyBlockAttr('data-lh', '1.5'); }),
        popItem('', 'Çift (2.0)', '', function () { applyBlockAttr('data-lh', '2'); }),
        popSep(),
        h('div', { class: 'gdoc-pop-head', text: 'Paragraf Boşluğu' }),
        popItem('', 'Sıkı (boşluksuz)', '', function () { applyBlockAttr('data-space', 'compact'); }),
        popItem('', 'Paragraftan önce boşluk', '', function () { applyBlockAttr('data-space', 'before'); }),
        popItem('', 'Paragraftan sonra boşluk', '', function () { applyBlockAttr('data-space', 'after'); }),
        popItem('', 'Normal boşluk', '', function () { applyBlockAttr('data-space', ''); }),
      ]);
      togglePop(tbSpacing, pop);
    });

    var tbCheck = tbBtn('Kontrol Listesi (Ctrl+Shift+9)', svgIcon(['M9 11l3 3L22 4', 'M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11']), insertChecklist);
    var tbUl = tbBtn('Madde İşaretli Liste', [svgIcon(['M8 6h13', 'M8 12h13', 'M8 18h13', 'M3 6h.01', 'M3 12h.01', 'M3 18h.01']), h('span', { class: 'caret', text: '▾' })], function () {
      var pop = h('div');
      append(pop, [
        popItem('•', 'Dolu daire (•)', 'Ctrl+Shift+8', function () { applyListStyle('ul', 'disc'); }),
        popItem('○', 'Boş daire (○)', '', function () { applyListStyle('ul', 'circle'); }),
        popItem('▪', 'Kare (▪)', '', function () { applyListStyle('ul', 'square'); }),
      ]);
      togglePop(tbUl, pop);
    });
    var tbOl = tbBtn('Numaralı Liste', [svgIcon(['M10 6h11', 'M10 12h11', 'M10 18h11', 'M4 6h1v4', 'M4 10h2', 'M6 18H4c0-1 2-2 2-3s-1-1.5-2-1']), h('span', { class: 'caret', text: '▾' })], function () {
      var pop = h('div');
      append(pop, [
        popItem('1.', 'Sayısal (1, 2, 3)', 'Ctrl+Shift+7', function () { applyListStyle('ol', 'decimal'); }),
        popItem('a.', 'Küçük harf (a, b, c)', '', function () { applyListStyle('ol', 'lower-alpha'); }),
        popItem('A.', 'Büyük harf (A, B, C)', '', function () { applyListStyle('ol', 'upper-alpha'); }),
        popItem('i.', 'Romen küçük (i, ii, iii)', '', function () { applyListStyle('ol', 'lower-roman'); }),
        popItem('I.', 'Romen büyük (I, II, III)', '', function () { applyListStyle('ol', 'upper-roman'); }),
      ]);
      togglePop(tbOl, pop);
    });

    var tbOutdent = tbBtn('Girintiyi Azalt', svgIcon(['M21 6H11', 'M21 12H11', 'M21 18H11', 'M7 8l-4 4 4 4']), function () { changeIndent(-1); });
    var tbIndent = tbBtn('Girintiyi Artır', svgIcon(['M21 6H11', 'M21 12H11', 'M21 18H11', 'M3 8l4 4-4 4']), function () { changeIndent(1); });
    var tbClear = tbBtn('Biçimlendirmeyi Temizle (Ctrl+\\)', 'Tx', clearFormatting);

    // Sağ taraf: Mod seçici & Araç çubuğu daraltma
    var modeLbl = h('span', { class: 'sel-lbl', text: '✎ Düzenle' });
    var tbMode = tbBtn('Görünüm Modu', [modeLbl, h('span', { class: 'caret', text: '▾' })], function () {
      var pop = h('div');
      append(pop, [
        popItem('✎', 'Düzenleme', '', function () { setViewMode('edit'); }, ui.viewMode === 'edit'),
        popItem('👁', 'İnceleme (Salt okunur)', '', function () { setViewMode('view'); }, ui.viewMode === 'view'),
        popItem('🌐', 'Canlı Wiki Önizleme', '', function () { setViewMode('preview'); }, ui.viewMode === 'preview'),
        popItem('M↓', 'Markdown Kaynak', '', function () { setViewMode('markdown'); }, ui.viewMode === 'markdown'),
      ]);
      togglePop(tbMode, pop, true);
    }, 'tb-select');

    var tbFind = tbBtn('Bul ve Değiştir (Ctrl+F)', svgIcon(['M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16z', 'M21 21l-4.35-4.35']), function () { openFind(false); });
    var tbFocus = tbBtn('Tam Ekran Odak Modu', '⛶', toggleFocusMode);
    var tbHeaderToggle = tbBtn('Üst Menüyü Gizle / Göster', '⌃', function () {
      header.hidden = !header.hidden;
      if (header.hidden) metaBar.hidden = true;
      tbHeaderToggle.textContent = header.hidden ? '⌄' : '⌃';
    });

    function wrapPop(btn) { return h('span', { class: 'gdoc-menu-wrap' }, btn); }

    var toolbar = h('div', { class: 'gdoc-toolbar', role: 'toolbar', 'aria-label': 'Biçimlendirme araç çubuğu' },
      tbUndo, tbRedo, tbPrint, tbSpell, tbPaintBtn,
      tbSep(),
      wrapPop(tbZoom),
      tbSep(),
      wrapPop(tbStyle), wrapPop(tbFont), wrapPop(sizeGroup),
      tbSep(),
      tbBold, tbItalic, tbUnderline, tbStrike,
      wrapPop(tbColor), wrapPop(tbHighlight),
      tbSep(),
      tbLink, tbImg, wrapPop(tbTable), wrapPop(tbInsertMore),
      tbSep(),
      wrapPop(tbAlign), wrapPop(tbSpacing), tbCheck, wrapPop(tbUl), wrapPop(tbOl), tbOutdent, tbIndent, tbClear,
      h('span', { class: 'gdoc-tb-spacer' }),
      tbFind, wrapPop(tbMode), tbFocus, tbHeaderToggle);

    var toolbarWrap = h('div', { class: 'gdoc-toolbar-wrap' }, toolbar);

    // ── Üst Cetvel (Google Docs Ruler) ──────────────────────────────────
    var rulerMarginL = h('div', { class: 'gdoc-ruler-margin-l' });
    var rulerMarginR = h('div', { class: 'gdoc-ruler-margin-r' });
    var rulerTicks = h('div', { class: 'gdoc-ruler-ticks' });
    var rulerEl = h('div', { class: 'gdoc-ruler' }, rulerMarginL, rulerTicks, rulerMarginR);
    var rulerWrap = h('div', { class: 'gdoc-ruler-wrap' }, rulerEl);

    function updateRuler() {
      rulerEl.classList.toggle('landscape', docSettings.pageMode !== 'pageless' && docSettings.orientation === 'landscape');
      rulerEl.classList.toggle('pageless', docSettings.pageMode === 'pageless');
      var mPx = docSettings.margins === 'narrow' ? 40 : docSettings.margins === 'wide' ? 96 : 72;
      if (docSettings.pageMode === 'pageless') mPx = 48;
      rulerMarginL.style.width = mPx + 'px';
      rulerMarginR.style.width = mPx + 'px';
      clear(rulerTicks);
      var cmCount = docSettings.orientation === 'landscape' ? 24 : 18;
      for (var i = 0; i <= cmCount; i++) {
        rulerTicks.appendChild(h('span', { class: 'gdoc-ruler-tick major' },
          h('span', { text: i > 0 && i < cmCount ? String(i) : '' }),
          h('i')));
        if (i < cmCount) rulerTicks.appendChild(h('span', { class: 'gdoc-ruler-tick' }, h('i')));
      }
    }

    // ── Görünüm Modları (Düzenle / İncele / Önizleme / Markdown) ────────
    var previewPane = h('div', { class: 'gdoc-alt-pane', hidden: true });
    var mdTextarea = h('textarea', { class: 'gdoc-md-source', placeholder: 'Markdown içeriğini buraya yazabilir veya yapıştırabilirsin…' });
    var mdApplyBtn = h('button', {
      type: 'button',
      class: 'btn grad sm',
      text: 'Markdown Değişikliklerini Belgeye Uygula',
      onclick: function () {
        pushHistory();
        loadInitialContent(markdownToHtml(mdTextarea.value));
        setViewMode('edit');
        onDocMutated();
        toast('Markdown belgeye aktarıldı.', 'ok');
      },
    });
    var mdPane = h('div', { class: 'gdoc-alt-pane', hidden: true },
      h('div', { class: 'toolbar' },
        h('span', { class: 'muted small', text: 'İki yönlü Markdown görünümü — düzenleyip belgeye aktarabilirsin.' }),
        mdApplyBtn),
      mdTextarea);

    var zoomStage = h('div', { class: 'gdoc-zoom-stage' }, page);

    function setZoom(z) {
      ui.zoom = z;
      zoomLbl.textContent = '%' + Math.round(z * 100);
      zoomStage.style.transform = z === 1 ? '' : 'scale(' + z + ')';
      statusZoomBtn.textContent = 'Yakınlaştırma: %' + Math.round(z * 100);
    }

    function setViewMode(mode) {
      ui.viewMode = mode;
      var LABELS = { edit: '✎ Düzenle', view: '👁 İncele', preview: '🌐 Önizleme', markdown: 'M↓ Markdown' };
      modeLbl.textContent = LABELS[mode] || '✎ Düzenle';
      zoomStage.hidden = mode === 'preview' || mode === 'markdown';
      previewPane.hidden = mode !== 'preview';
      mdPane.hidden = mode !== 'markdown';
      rulerWrap.hidden = !ui.showRuler || mode !== 'edit';

      if (mode === 'edit') {
        page.setAttribute('contenteditable', 'true');
        page.classList.remove('readonly');
      } else if (mode === 'view') {
        page.setAttribute('contenteditable', 'false');
        page.classList.add('readonly');
      } else if (mode === 'preview') {
        clear(previewPane);
        var html = serializeDocHtml(page);
        previewPane.appendChild(h('div', { class: 'card pad-lg' },
          h('h1', { text: titleInput.value || 'Adsız Wiki Yazısı' }),
          summaryInput.value ? h('p', { class: 'muted', text: summaryInput.value }) : null,
          h('hr'),
          renderDoc(html, docSettings, { videoBox: videoBox, base: base })));
      } else if (mode === 'markdown') {
        mdTextarea.value = htmlToMarkdown(page);
      }
    }

    function toggleSpellcheck() {
      ui.spellcheck = !ui.spellcheck;
      page.setAttribute('spellcheck', ui.spellcheck ? 'true' : 'false');
      tbSpell.classList.toggle('active', ui.spellcheck);
      toast('Yazım denetimi ' + (ui.spellcheck ? 'açıldı.' : 'kapatıldı.'));
    }

    function toggleFocusMode() {
      ui.focusMode = !ui.focusMode;
      shell.classList.toggle('focus-mode', ui.focusMode);
      tbFocus.classList.toggle('active', ui.focusMode);
    }

    // ── Aktif Araç Çubuğu Durum Senkronizasyonu ─────────────────────────
    function syncToolbarState() {
      var sel = window.getSelection();
      if (!sel || !sel.rangeCount || !isInsidePage(sel.getRangeAt(0).commonAncestorContainer)) return;
      saveSelection();
      try {
        tbBold.classList.toggle('active', document.queryCommandState('bold'));
        tbItalic.classList.toggle('active', document.queryCommandState('italic'));
        tbUnderline.classList.toggle('active', document.queryCommandState('underline'));
        tbStrike.classList.toggle('active', document.queryCommandState('strikeThrough'));
      } catch (_) {}

      var node = sel.getRangeAt(0).startContainer;
      var el = node.nodeType === 1 ? node : node.parentElement;
      if (!el) return;

      // Aktif blok stili
      var blk = el.closest('[data-block="title"], [data-block="subtitle"], h1, h2, h3, h4, blockquote, p');
      var stName = 'Normal metin';
      if (blk) {
        var db = blk.getAttribute('data-block');
        if (db === 'title') stName = 'Belge Başlığı';
        else if (db === 'subtitle') stName = 'Alt başlık';
        else if (blk.tagName === 'H1') stName = 'Başlık 1';
        else if (blk.tagName === 'H2') stName = 'Başlık 2';
        else if (blk.tagName === 'H3') stName = 'Başlık 3';
        else if (blk.tagName === 'H4') stName = 'Başlık 4';
        else if (blk.tagName === 'BLOCKQUOTE') stName = 'Alıntı';
      }
      styleLbl.textContent = stName;

      // Yazı tipi & boyut
      var fEl = el.closest('[data-font]');
      fontLbl.textContent = fEl && FONT_KEYS[fEl.getAttribute('data-font')] ? FONT_KEYS[fEl.getAttribute('data-font')].split(' (')[0] : 'Space Grotesk';
      var sEl = el.closest('[data-size]');
      sizeInp.value = sEl ? sEl.getAttribute('data-size') : '16';

      // Tablo & Bağlantı bağlamsal çubukları
      var td = el.closest('td, th');
      ui.activeTableCell = td && page.contains(td) ? td : null;
      tableBar.hidden = !ui.activeTableCell || ui.viewMode !== 'edit';

      var anchor = el.closest('a[href]');
      updateLinkBar(anchor && page.contains(anchor) && ui.viewMode === 'edit' ? anchor : null);
    }

    // ── Otomatik Yerel Taslak Kaydı ─────────────────────────────────────
    var draftTimer = null;
    function markDirty() {
      ui.dirty = true;
      saveStateEl.className = 'gdoc-save-state dirty';
      saveStateEl.textContent = '● Kaydedilmemiş değişiklikler';
      clearTimeout(draftTimer);
      draftTimer = setTimeout(saveLocalDraft, 1500);
    }
    function saveLocalDraft() {
      try {
        localStorage.setItem(draftKey, JSON.stringify({
          at: Date.now(),
          title: titleInput.value,
          summary: summaryInput.value,
          category: categorySel.value,
          cover: coverInput.value,
          status: statusSel.value,
          content: serializeDocHtml(page),
          docSettings: docSettings,
        }));
        saveStateEl.className = 'gdoc-save-state saved';
        saveStateEl.textContent = '✓ Yerel taslak kaydedildi';
      } catch (_) {}
    }

    function checkEmpty() {
      var plain = (page.textContent || '').replace(/\u200B/g, '').trim();
      var hasMedia = !!page.querySelector('img, table, hr, [data-yt]');
      page.classList.toggle('is-empty', !plain && !hasMedia);
    }

    // ── Alt Durum Çubuğu ────────────────────────────────────────────────
    var statusWordsBtn = h('button', { type: 'button', class: 'gdoc-status-btn', text: '0 kelime · 0 karakter', onclick: openWordCountModal });
    var statusReadEl = h('span', { text: '~1 dk okuma' });
    var statusZoomBtn = h('button', { type: 'button', class: 'gdoc-status-btn', text: 'Yakınlaştırma: %100', onclick: function () { setZoom(ui.zoom === 1 ? 1.25 : 1); } });
    var statusBar = h('div', { class: 'gdoc-statusbar' },
      h('div', { class: 'gdoc-status-group' }, statusWordsBtn, statusReadEl),
      h('div', { class: 'gdoc-status-group' },
        h('span', { text: 'Kısayol: "/" blok ekle · Ctrl+S kaydet' }),
        statusZoomBtn));

    function updateStatusBar() {
      var st = computeStats();
      statusWordsBtn.textContent = st.words + ' kelime · ' + st.chars + ' karakter';
      statusReadEl.textContent = '~' + st.readMin + ' dk okuma';
    }

    function onDocMutated(skipHistory) {
      checkEmpty();
      refreshOutlineAndToc();
      updateStatusBar();
      markDirty();
      if (!skipHistory) scheduleHistory();
    }

    // ── Editör Olayları (Klavye, Yapıştırma, Slash, Markdown kısayolları) ─
    page.addEventListener('input', function () {
      // Slash (/) menü kontrolü
      var sel = window.getSelection();
      if (sel && sel.rangeCount && sel.isCollapsed) {
        var r = sel.getRangeAt(0);
        if (r.startContainer.nodeType === 3) {
          var before = r.startContainer.nodeValue.slice(0, r.startOffset);
          var sm = before.match(/(?:^|\s)\/([a-zA-Z0-9çğıöşü]*)$/);
          if (sm) {
            var rect = r.getBoundingClientRect();
            openSlash(rect, sm[1]);
          } else {
            closeSlash();
          }
        }
      }
      onDocMutated();
    });

    page.addEventListener('mouseup', function () {
      syncToolbarState();
      applyPaintFormatIfActive();
    });
    page.addEventListener('keyup', syncToolbarState);
    page.addEventListener('click', function (e) {
      // Checklist tıklaması
      if (e.target && e.target.tagName === 'INPUT' && e.target.type === 'checkbox') {
        var li = e.target.closest('li');
        if (li) {
          li.setAttribute('data-checked', e.target.checked ? '1' : '0');
          onDocMutated();
        }
        return;
      }
      // Görsel seçimi
      var img = e.target && e.target.tagName === 'IMG' && !e.target.closest('.doc-yt-placeholder') ? e.target : null;
      updateImgBar(img);
      syncToolbarState();
    });

    // Yapıştırma (Google Docs / Word / Web'den güvenli temizleme)
    page.addEventListener('paste', function (e) {
      if (ui.viewMode !== 'edit') return;
      var cd = e.clipboardData;
      if (!cd) return;
      e.preventDefault();
      pushHistory();
      var html = cd.getData('text/html');
      var plain = cd.getData('text/plain');
      // Tek satır YouTube linki yapıştırılırsa otomatik göm
      if (plain && youtubeId(plain.trim()) && /^https?:\/\/\S+$/.test(plain.trim())) {
        var yt = h('div', { 'data-block': 'yt', 'data-yt': youtubeId(plain.trim()) });
        insertBlockNode(yt);
        hydrateEditorWidgets();
        onDocMutated();
        return;
      }
      var sel = window.getSelection();
      if (!sel || !sel.rangeCount) return;
      var r = sel.getRangeAt(0);
      r.deleteContents();
      if (html) {
        var frag = parseCleanFragment(html);
        r.insertNode(frag);
        hydrateDocStyles(page);
      } else if (plain) {
        r.insertNode(document.createTextNode(plain));
      }
      r.collapse(false);
      sel.removeAllRanges();
      sel.addRange(r);
      onDocMutated();
    });

    // Klavye kısayolları ve akıllı yazım yardımcıları
    page.addEventListener('keydown', function (e) {
      // Slash menüsü klavye navigasyonu
      if (!slashPop.hidden) {
        var btns = slashPop.querySelectorAll('.gdoc-pop-item');
        if (e.key === 'ArrowDown') { e.preventDefault(); ui.slashIndex = (ui.slashIndex + 1) % btns.length; btns.forEach(function (b, i) { b.classList.toggle('active', i === ui.slashIndex); }); return; }
        if (e.key === 'ArrowUp') { e.preventDefault(); ui.slashIndex = (ui.slashIndex - 1 + btns.length) % btns.length; btns.forEach(function (b, i) { b.classList.toggle('active', i === ui.slashIndex); }); return; }
        if (e.key === 'Enter') { e.preventDefault(); if (btns[ui.slashIndex]) btns[ui.slashIndex].dispatchEvent(new MouseEvent('mousedown', { bubbles: true })); return; }
        if (e.key === 'Escape') { e.preventDefault(); closeSlash(); return; }
      }

      var mod = e.ctrlKey || e.metaKey;

      // Tablo içinde Tab ile hücre geçişi
      if (e.key === 'Tab' && ui.activeTableCell) {
        e.preventDefault();
        var tbl = ui.activeTableCell.closest('table');
        var allCells = Array.prototype.slice.call(tbl.querySelectorAll('th, td'));
        var idx = allCells.indexOf(ui.activeTableCell);
        var nextCell = allCells[idx + (e.shiftKey ? -1 : 1)];
        if (!nextCell && !e.shiftKey) {
          modifyTable('rowBelow');
          allCells = Array.prototype.slice.call(tbl.querySelectorAll('th, td'));
          nextCell = allCells[idx + 1];
        }
        if (nextCell) selectNodeContents(nextCell);
        return;
      }

      // Checklist içinde Enter -> yeni kontrol maddesi
      if (e.key === 'Enter' && !e.shiftKey) {
        var sel0 = window.getSelection();
        if (sel0 && sel0.rangeCount) {
          var el0 = sel0.getRangeAt(0).startContainer;
          var chkLi = (el0.nodeType === 1 ? el0 : el0.parentElement).closest('ul[data-block="checklist"] li');
          if (chkLi) {
            e.preventDefault();
            pushHistory();
            if (!(chkLi.textContent || '').trim()) {
              var pOut = h('p', null, h('br'));
              var ul0 = chkLi.closest('ul');
              chkLi.remove();
              ul0.parentNode.insertBefore(pOut, ul0.nextSibling);
              selectNodeContents(pOut);
            } else {
              var newLi = h('li', { 'data-checked': '0' }, h('input', { type: 'checkbox' }), h('span', { text: '\u200B' }));
              chkLi.parentNode.insertBefore(newLi, chkLi.nextSibling);
              var sp = newLi.querySelector('span');
              var r = document.createRange();
              r.setStart(sp.firstChild, 1);
              r.collapse(true);
              sel0.removeAllRanges();
              sel0.addRange(r);
            }
            onDocMutated();
            return;
          }
        }
      }

      // Akıllı Markdown otomatik kısayolları (Boşluk tuşunda: # , ## , ### , > , - , 1. , [] )
      if (e.key === ' ') {
        var selM = window.getSelection();
        if (selM && selM.rangeCount && selM.isCollapsed) {
          var rM = selM.getRangeAt(0);
          var blkM = (rM.startContainer.nodeType === 1 ? rM.startContainer : rM.startContainer.parentElement).closest('p, div');
          if (blkM && blkM.parentNode === page && rM.startContainer.nodeType === 3) {
            var txtBefore = rM.startContainer.nodeValue.slice(0, rM.startOffset);
            var matched = null;
            if (txtBefore === '#') matched = 'h1';
            else if (txtBefore === '##') matched = 'h2';
            else if (txtBefore === '###') matched = 'h3';
            else if (txtBefore === '####') matched = 'h4';
            else if (txtBefore === '>') matched = 'blockquote';
            else if (txtBefore === '-' || txtBefore === '*') matched = 'ul';
            else if (txtBefore === '1.') matched = 'ol';
            else if (txtBefore === '[]' || txtBefore === '[ ]') matched = 'checklist';
            if (matched) {
              e.preventDefault();
              rM.startContainer.nodeValue = rM.startContainer.nodeValue.slice(rM.startOffset);
              saveSelection();
              if (matched === 'ul') applyListStyle('ul', 'disc');
              else if (matched === 'ol') applyListStyle('ol', 'decimal');
              else if (matched === 'checklist') { blkM.remove(); insertChecklist(); }
              else applyBlockStyle(matched);
              return;
            }
          }
        }
      }

      // Google Docs kısayolları
      if (mod && !e.shiftKey && !e.altKey) {
        var k = e.key.toLowerCase();
        if (k === 'b') { e.preventDefault(); execSemantic('bold'); }
        else if (k === 'i') { e.preventDefault(); execSemantic('italic'); }
        else if (k === 'u') { e.preventDefault(); execSemantic('underline'); }
        else if (k === 'k') { e.preventDefault(); openLinkDialog(null); }
        else if (k === 'z') { e.preventDefault(); undo(); }
        else if (k === 'y') { e.preventDefault(); redo(); }
        else if (k === 'f') { e.preventDefault(); openFind(false); }
        else if (k === 'h') { e.preventDefault(); openFind(true); }
        else if (k === '\\') { e.preventDefault(); clearFormatting(); }
        else if (k === '.') { e.preventDefault(); execSemantic('superscript'); }
        else if (k === ',') { e.preventDefault(); execSemantic('subscript'); }
        else if (k === 's') { e.preventDefault(); submitForm(); }
      } else if (mod && e.shiftKey && !e.altKey) {
        var ks = e.key.toLowerCase();
        if (ks === 'z') { e.preventDefault(); redo(); }
        else if (ks === 'c') { e.preventDefault(); openWordCountModal(); }
        else if (ks === 'l') { e.preventDefault(); applyBlockAttr('data-align', 'left'); }
        else if (ks === 'e') { e.preventDefault(); applyBlockAttr('data-align', 'center'); }
        else if (ks === 'r') { e.preventDefault(); applyBlockAttr('data-align', 'right'); }
        else if (ks === 'j') { e.preventDefault(); applyBlockAttr('data-align', 'justify'); }
        else if (e.key === '&' || e.key === '7') { e.preventDefault(); applyListStyle('ol', 'decimal'); }
        else if (e.key === '*' || e.key === '8') { e.preventDefault(); applyListStyle('ul', 'disc'); }
        else if (e.key === '(' || e.key === '9') { e.preventDefault(); insertChecklist(); }
      } else if (mod && e.altKey) {
        if (e.key === '0') { e.preventDefault(); applyBlockStyle('p'); }
        else if (e.key === '1') { e.preventDefault(); applyBlockStyle('h1'); }
        else if (e.key === '2') { e.preventDefault(); applyBlockStyle('h2'); }
        else if (e.key === '3') { e.preventDefault(); applyBlockStyle('h3'); }
        else if (e.key === '4') { e.preventDefault(); applyBlockStyle('h4'); }
      } else if (e.altKey && e.shiftKey && e.key === '5') {
        e.preventDefault();
        execSemantic('strikeThrough');
      }
    });

    // ── Üst Çubuk, Wiki Meta Paneli, Kaydetme ───────────────────────────
    function wrapField(label, input, hint) {
      return h('div', { class: 'field' },
        h('label', { text: label }),
        input,
        hint ? h('span', { class: 'hint', text: hint }) : null);
    }

    var metaBar = h('div', { class: 'gdoc-meta-bar', hidden: false },
      h('div', { class: 'gdoc-meta-grid' },
        wrapField('Kısa özet', summaryInput, 'Listede başlığın altında görünür.'),
        wrapField(opts.categoryLabel || 'Kategori', categorySel),
        wrapField('Durum', statusSel),
        h('div', { class: 'field' },
          h('label', { text: 'Kapak görseli (isteğe bağlı)' }),
          h('div', { class: 'gdoc-meta-cover-row' }, coverInput, coverThumb),
          h('span', { class: 'hint', text: 'https:// ile başlayan bir görsel bağlantısı.' }))),
      h('div', { class: 'gdoc-meta-foot' },
        isAdmin ? h('label', { class: 'check' }, pinnedCheck, 'Üste sabitle') : h('span', { class: 'muted small', text: 'İpucu: Yeni satırda "/" yazarak hızlı blok ekleyebilirsin.' }),
        h('button', { type: 'button', class: 'btn sm ghost', text: 'Yazı Bilgilerini Gizle ▲', onclick: function () { toggleMetaBar(); } })));

    var metaToggleBtn = h('button', {
      type: 'button',
      class: 'btn sm',
      text: 'Yazı Bilgileri ▾',
      onclick: toggleMetaBar,
    });
    function toggleMetaBar() {
      metaBar.hidden = !metaBar.hidden;
      metaToggleBtn.textContent = metaBar.hidden ? 'Yazı Bilgileri ▸' : 'Yazı Bilgileri ▾';
    }

    var saveBtn = h('button', {
      type: 'button',
      class: 'btn grad sm',
      text: isEdit ? 'Kaydet' : 'Yayınla',
      onclick: submitForm,
    });

    function submitForm() {
      var title = titleInput.value.trim();
      if (title.length < 3) {
        toast('Başlık en az 3 karakter olmalı.', 'bad');
        titleInput.focus();
        return;
      }
      // Eğer Markdown modundaysa önce belgeye aktar
      if (ui.viewMode === 'markdown') {
        loadInitialContent(markdownToHtml(mdTextarea.value));
      }
      var cleanHtml = serializeDocHtml(page);
      var st = computeStats();
      if (st.chars < 10 && !st.images && !st.tables && !page.querySelector('[data-yt]')) {
        toast('İçerik çok kısa (en az 10 karakter yaz).', 'bad');
        page.focus();
        return;
      }
      saveBtn.disabled = true;
      var payload = {
        title: title,
        summary: summaryInput.value.trim(),
        category: categorySel.value,
        cover: coverInput.value.trim(),
        content: cleanHtml,
        contentFormat: 'doc',
        docSettings: docSettings,
        status: statusSel.value,
        pinned: pinnedCheck.checked,
      };
      Promise.resolve(onSubmit(payload)).then(function () {
        ui.dirty = false;
        try { localStorage.removeItem(draftKey); } catch (_) {}
      }).catch(function (err) {
        toast(err && err.message ? err.message : 'Kaydedilemedi.', 'bad');
        saveBtn.disabled = false;
      });
    }

    // ── Header + Outline + Workspace Birleştirme ────────────────────────
    var header = h('div', { class: 'gdoc-header' },
      h('div', { class: 'gdoc-header-left' },
        h('div', { class: 'gdoc-doc-icon', 'aria-hidden': 'true', text: '📄' }),
        h('div', { class: 'gdoc-title-col' },
          h('div', { class: 'gdoc-title-row' }, titleInput, metaBadge, saveStateEl),
          menuBar)),
      h('div', { class: 'gdoc-header-right' },
        metaToggleBtn,
        h('button', { type: 'button', class: 'btn sm ghost', text: '← Geri', onclick: function () { if (onCancel) onCancel(); } }),
        saveBtn));

    var outlineBox = h('aside', { class: 'gdoc-outline', hidden: !ui.showOutline, 'aria-label': 'Belge Anahattı' },
      h('div', { class: 'gdoc-outline-head' },
        h('b', { text: 'Belge Anahattı' }),
        h('button', { type: 'button', class: 'btn sm ghost icon', title: 'Anahattı gizle', text: '✕', onclick: function () { ui.showOutline = false; outlineBox.hidden = true; } })),
      outlineList);

    var canvas = h('div', { class: 'gdoc-canvas' },
      findBar, tableBar, imgBar, linkBar, zoomStage, previewPane, mdPane);

    var workspace = h('div', { class: 'gdoc-workspace' }, outlineBox, canvas);

    var shell = h('div', { class: 'gdoc-shell' },
      header,
      metaBar,
      toolbarWrap,
      rulerWrap,
      workspace,
      statusBar,
      slashPop);

    // ── İlk İçeriği Yükle (Rich Doc veya Eski Markdown) ─────────────────
    var initialHtml = post.contentFormat === 'doc'
      ? (post.content || '<p><br></p>')
      : (post.content ? markdownToHtml(post.content) : '<p><br></p>');
    loadInitialContent(initialHtml);
    applyPageSettings();
    refreshOutlineAndToc();
    updateStatusBar();
    ui.initialPlain = (page.innerText || '').trim();
    pushHistory(true);

    // Kaydedilmemiş yerel taslak varsa geri yükleme teklifi (sayfa içi şerit)
    try {
      var rawDraft = localStorage.getItem(draftKey);
      if (rawDraft) {
        var d = JSON.parse(rawDraft);
        if (d && d.content && d.content !== serializeDocHtml(page)) {
          var draftBanner = h('div', { class: 'gdoc-meta-bar' },
            h('div', { class: 'toolbar' },
              h('span', { class: 'small', text: '💾 Bu yazı için kaydedilmemiş bir yerel taslak bulundu (' + new Date(d.at).toLocaleString('tr-TR') + ').' }),
              h('div', { class: 'btn-row' },
                h('button', { type: 'button', class: 'btn sm primary', text: 'Taslağı Geri Yükle', onclick: function () {
                  pushHistory();
                  if (d.title) titleInput.value = d.title;
                  if (d.summary !== undefined) summaryInput.value = d.summary;
                  if (d.category !== undefined) categorySel.value = d.category;
                  if (d.cover !== undefined) coverInput.value = d.cover;
                  if (d.status) statusSel.value = d.status;
                  if (d.docSettings) { Object.assign(docSettings, d.docSettings); applyPageSettings(); }
                  loadInitialContent(d.content);
                  updateMetaBadge();
                  onDocMutated();
                  draftBanner.remove();
                  toast('Yerel taslak geri yüklendi.', 'ok');
                } }),
                h('button', { type: 'button', class: 'btn sm ghost', text: 'Yoksay', onclick: function () {
                  try { localStorage.removeItem(draftKey); } catch (_) {}
                  draftBanner.remove();
                } }))));
          shell.insertBefore(draftBanner, metaBar);
        }
      }
    } catch (_) {}

    // Temizlik kancası (sayfa değiştiğinde dinleyici sızmasın)
    var obs = new MutationObserver(function () {
      if (!document.body.contains(shell)) {
        document.removeEventListener('mousedown', onDocClickOutside);
        clearTimeout(draftTimer);
        clearTimeout(history.timer);
        obs.disconnect();
      }
    });
    obs.observe(document.body, { childList: true, subtree: true });

    return shell;
  }

  window.TMTDocEditor = {
    createEditor: createEditor,
    renderDoc: renderDoc,
    markdownToHtml: markdownToHtml,
    htmlToMarkdown: htmlToMarkdown,
    serializeDocHtml: serializeDocHtml,
    hydrateDocStyles: hydrateDocStyles,
  };
})();
