/* TMT Formlar — Google Forms tarzı Form Oluşturucu, Doldurucu ve Yanıt Analitiği.
   Sıfır dış bağımlılık, CSP (style-src 'self') ile %100 uyumlu, TMT koyu/açık temasına tam uyarlı. */
(function () {
  'use strict';

  var QUESTION_TYPES = [
    { key: 'short_text', label: 'Kısa yanıt', ico: '—' },
    { key: 'paragraph', label: 'Paragraf', ico: '≡' },
    { key: 'multiple_choice', label: 'Çoktan seçmeli', ico: '◉' },
    { key: 'checkboxes', label: 'Onay kutuları', ico: '☑' },
    { key: 'dropdown', label: 'Açılır menü', ico: '▾' },
    { key: 'linear_scale', label: 'Doğrusal ölçek', ico: '⋯' },
    { key: 'rating', label: 'Derecelendirme', ico: '★' },
    { key: 'multiple_choice_grid', label: 'Çoktan seçmeli tablo', ico: '⊞' },
    { key: 'checkbox_grid', label: 'Onay kutusu tablosu', ico: '▦' },
    { key: 'date', label: 'Tarih', ico: '📅' },
    { key: 'time', label: 'Saat', ico: '🕒' },
  ];

  var NON_ANSWERABLE = { section: 1, title_desc: 1, image: 1, video: 1 };
  var RATING_SYMBOLS = { star: '⭐', heart: '❤️', shield: '🛡️' };
  var ACCENT_LIST = [
    { key: 'grad', label: 'TMT Gradyan' },
    { key: 'purple', label: 'Mor' },
    { key: 'blue', label: 'Mavi' },
    { key: 'rose', label: 'Pembe' },
    { key: 'amber', label: 'Turuncu' },
    { key: 'emerald', label: 'Yeşil' },
  ];
  var REVIEW_LABELS = {
    new: ['Yeni', ''],
    reviewed: ['İncelendi', 'accent'],
    approved: ['Onaylandı', 'ok'],
    rejected: ['Reddedildi', 'bad'],
  };

  function uid() {
    return 'q_' + Math.random().toString(36).slice(2, 9);
  }

  function makeQuestion(type) {
    var base = {
      id: uid(),
      type: type || 'multiple_choice',
      title: type === 'section' ? 'Yeni Bölüm' : type === 'title_desc' ? 'Bilgi Başlığı' : type === 'image' ? 'Görsel' : type === 'video' ? 'YouTube Videosu' : '',
      description: '',
      image: '',
      video: '',
      required: false,
      points: 0,
      correctAnswers: [],
      feedback: '',
    };
    if (base.type === 'multiple_choice' || base.type === 'checkboxes' || base.type === 'dropdown') {
      base.options = ['Seçenek 1', 'Seçenek 2'];
      base.allowOther = false;
    } else if (base.type === 'linear_scale') {
      base.scaleMin = 1;
      base.scaleMax = 5;
      base.scaleMinLabel = 'Çok kötü';
      base.scaleMaxLabel = 'Çok iyi';
    } else if (base.type === 'rating') {
      base.ratingMax = 5;
      base.ratingIcon = 'star';
    } else if (base.type === 'multiple_choice_grid' || base.type === 'checkbox_grid') {
      base.rows = ['Satır 1', 'Satır 2'];
      base.cols = ['Sütun 1', 'Sütun 2', 'Sütun 3'];
    } else if (base.type === 'short_text' || base.type === 'paragraph') {
      base.validation = 'none';
      base.validationValue = 0;
    }
    return base;
  }

  var FORM_TEMPLATES = [
    {
      name: 'Boş Form',
      desc: 'Tek soru ile sıfırdan başla.',
      data: function () {
        return {
          title: 'Yeni Form',
          description: '',
          accent: 'grad',
          settings: { requireLogin: true, limitOneResponse: false, allowEditResponse: false, showProgressBar: true, shuffleQuestions: false, isQuiz: false, showScoreAfterSubmit: true, confirmationMessage: 'Yanıtınız kaydedildi. Teşekkürler!' },
          questions: [makeQuestion('multiple_choice')],
        };
      },
    },
    {
      name: 'Birim / Yetkili Başvuru Formu',
      desc: 'Çok bölümlü başvuru: Roblox bilgisi, deneyim, aktiflik tablosu ve senaryolar.',
      data: function () {
        return {
          title: 'TMT Birim / Yetkili Başvuru Formu',
          description: 'Başvurunuz TMT ekibi tarafından incelenecek ve Discord üzerinden dönüş yapılacaktır.',
          accent: 'grad',
          settings: { requireLogin: true, limitOneResponse: true, allowEditResponse: true, showProgressBar: true, shuffleQuestions: false, isQuiz: false, showScoreAfterSubmit: true, confirmationMessage: 'Başvurun başarıyla alındı! En kısa sürede değerlendirip dönüş yapacağız.' },
          questions: [
            Object.assign(makeQuestion('short_text'), { title: 'Roblox Kullanıcı Adınız', required: true }),
            Object.assign(makeQuestion('short_text'), { title: 'Yaşınız', required: true, validation: 'number' }),
            Object.assign(makeQuestion('dropdown'), { title: 'Başvurmak İstediğiniz Birim / Görev', required: true, options: ['Moderasyon', 'Eğitim / Akademi', 'Transfer Yetkilisi', 'Wiki Yazarı', 'Etkinlik Ekibi'] }),
            Object.assign(makeQuestion('section'), { title: 'Deneyim ve Aktiflik', description: 'Haftalık aktiflik ve tecrübelerini paylaş.' }),
            Object.assign(makeQuestion('linear_scale'), { title: 'Günlük ortalama aktiflik düzeyin', required: true, scaleMin: 1, scaleMax: 5, scaleMinLabel: '1 saat altı', scaleMaxLabel: '5+ saat' }),
            Object.assign(makeQuestion('multiple_choice_grid'), { title: 'Haftalık Uygunluk Durumun', required: true, rows: ['Hafta içi', 'Hafta sonu'], cols: ['Sabah', 'Öğle', 'Akşam', 'Gece'] }),
            Object.assign(makeQuestion('paragraph'), { title: 'Neden seni seçmeliyiz? Kısaca kendini ve tecrübelerini anlat.', required: true, validation: 'minlen', validationValue: 20 }),
          ],
        };
      },
    },
    {
      name: 'Topluluk Anketi & Geri Bildirim',
      desc: 'Yıldız derecelendirme, ölçek, çoklu seçim ve öneri kutusu.',
      data: function () {
        return {
          title: 'TMT Topluluk Memnuniyet Anketi',
          description: 'Topluluğumuzu geliştirmek için fikirlerin bizim için çok değerli.',
          accent: 'blue',
          settings: { requireLogin: true, limitOneResponse: true, allowEditResponse: false, showProgressBar: true, shuffleQuestions: false, isQuiz: false, showScoreAfterSubmit: true, confirmationMessage: 'Geri bildirimin için çok teşekkürler!' },
          questions: [
            Object.assign(makeQuestion('rating'), { title: 'Genel TMT deneyimini nasıl puanlarsın?', required: true, ratingMax: 5, ratingIcon: 'star' }),
            Object.assign(makeQuestion('checkboxes'), { title: 'En çok hangi alanlardan memnunsun?', options: ['Oyun deneyimi', 'Discord topluluğu', 'Etkinlikler', 'Yetkili ilgisi', 'Wiki & Site'], allowOther: true }),
            Object.assign(makeQuestion('linear_scale'), { title: 'TMT’yi bir arkadaşına tavsiye etme olasılığın?', required: true, scaleMin: 1, scaleMax: 10, scaleMinLabel: 'Hiç olası değil', scaleMaxLabel: 'Kesinlikle tavsiye ederim' }),
            Object.assign(makeQuestion('paragraph'), { title: 'Geliştirmemizi istediğin önerilerin neler?' }),
          ],
        };
      },
    },
    {
      name: 'Etkinlik / Operasyon Katılımı',
      desc: 'Katılım onayı, tarih/saat seçimi ve branş tercihi.',
      data: function () {
        return {
          title: 'Etkinlik Katılım Formu',
          description: 'Yaklaşan topluluk etkinliğine katılmak için formu doldur.',
          accent: 'emerald',
          settings: { requireLogin: true, limitOneResponse: true, allowEditResponse: true, showProgressBar: true, shuffleQuestions: false, isQuiz: false, showScoreAfterSubmit: true, confirmationMessage: 'Kaydın alındı! Etkinlik saatinde Discord’da görüşürüz.' },
          questions: [
            Object.assign(makeQuestion('multiple_choice'), { title: 'Etkinliğe katılacak mısın?', required: true, options: ['Evet, kesinlikle katılacağım', 'Büyük ihtimalle', 'Katılamayacağım'] }),
            Object.assign(makeQuestion('date'), { title: 'En uygun tarih', required: true }),
            Object.assign(makeQuestion('time'), { title: 'En uygun saat', required: true }),
            Object.assign(makeQuestion('short_text'), { title: 'Roblox Kullanıcı Adın', required: true }),
          ],
        };
      },
    },
    {
      name: 'TMT Bilgi Sınavı (Quiz)',
      desc: 'Otomatik puanlamalı ve doğru cevap anahtarlı test şablonu.',
      data: function () {
        return {
          title: 'TMT Temel Eğitim Bilgi Sınavı',
          description: 'Her soruyu dikkatlice oku. Gönderdiğinde puanın otomatik hesaplanır.',
          accent: 'purple',
          settings: { requireLogin: true, limitOneResponse: true, allowEditResponse: false, showProgressBar: true, shuffleQuestions: false, isQuiz: true, showScoreAfterSubmit: true, confirmationMessage: 'Sınav tamamlandı! Sonucunu aşağıda görebilirsin.' },
          questions: [
            Object.assign(makeQuestion('multiple_choice'), { title: 'Soru 1: TMT topluluğunun temel ilkesi hangisidir?', required: true, options: ['Disiplin ve saygı', 'Kuralsızlık', 'Yalnızca bireysel oyun'], points: 50, correctAnswers: ['Disiplin ve saygı'], feedback: 'TMT topluluğu disiplin, birlik ve saygı ilkeleri üzerine kuruludur.' }),
            Object.assign(makeQuestion('checkboxes'), { title: 'Soru 2: Destek almak için hangi kanalları kullanabilirsin?', required: true, options: ['Site Canlı Destek', 'Discord Ticket Paneli', 'Rastgele DM spam'], points: 50, correctAnswers: ['Site Canlı Destek', 'Discord Ticket Paneli'], feedback: 'Resmi destek yalnızca site canlı destek ve Discord ticket panelinden verilir.' }),
          ],
        };
      },
    },
  ];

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

  function openModal(title, bodyNode, actions) {
    var bg = h('div', { class: 'modal-bg', role: 'dialog', 'aria-modal': 'true' });
    function close() { bg.remove(); document.removeEventListener('keydown', onKey); }
    function onKey(e) { if (e.key === 'Escape') close(); }
    document.addEventListener('keydown', onKey);
    bg.addEventListener('click', function (e) { if (e.target === bg) close(); });

    var foot = h('div', { class: 'btn-row section-gap' });
    (actions || []).forEach(function (a) {
      foot.appendChild(h('button', {
        type: 'button',
        class: 'btn ' + (a.cls || ''),
        text: a.label,
        onclick: function () { if (a.onClick(close) !== false) close(); },
      }));
    });
    var card = h('div', { class: 'card pad-lg modal' },
      h('div', { class: 'toolbar' }, h('h3', { text: title }), h('button', { type: 'button', class: 'btn sm ghost', text: '✕', onclick: close })),
      bodyNode,
      foot.childNodes.length ? foot : null);
    bg.appendChild(card);
    document.body.appendChild(bg);
    return { close: close };
  }

  function formatAnswerDisplay(val) {
    if (val === undefined || val === null || val === '') return '—';
    if (Array.isArray(val)) return val.join(', ');
    if (typeof val === 'object') {
      return Object.keys(val).map(function (k) {
        var v = val[k];
        return k + ': ' + (Array.isArray(v) ? v.join(', ') : v);
      }).join('\n');
    }
    return String(val);
  }

  function exportResponsesCsv(form, responses) {
    var qs = (form.questions || []).filter(function (q) { return !NON_ANSWERABLE[q.type]; });
    var escCsv = function (s) {
      var str = String(s == null ? '' : s).replace(/"/g, '""');
      return '"' + str + '"';
    };
    var header = ['Tarih', 'Kullanıcı', 'Discord ID', 'Roblox', 'Durum', 'Puan'].concat(qs.map(function (q) { return q.title; }));
    var rows = [header.map(escCsv).join(',')];
    responses.forEach(function (r) {
      var line = [
        new Date(r.createdAt).toLocaleString('tr-TR'),
        r.userName || 'Anonim',
        r.userId || '',
        r.robloxName || '',
        (REVIEW_LABELS[r.status] || ['Yeni'])[0],
        r.score ? (r.score.earned + '/' + r.score.total) : '',
      ].concat(qs.map(function (q) { return formatAnswerDisplay(r.answers && r.answers[q.id]); }));
      rows.push(line.map(escCsv).join(','));
    });
    var blob = new Blob(['\uFEFF' + rows.join('\r\n')], { type: 'text/csv;charset=utf-8' });
    var url = URL.createObjectURL(blob);
    var a = h('a', { href: url, download: (form.title || 'form-yanitlari').toLowerCase().replace(/[^a-z0-9çğıöşü]+/gi, '-') + '.csv' });
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
  }

  // ═════════════════════════════════════════════════════════════════════════
  // 1. FORMLAR LİSTE SAYFASI (/formlar)
  // ═════════════════════════════════════════════════════════════════════════
  function pageFormsList(ctx) {
    ctx.setTitle('Formlar');
    var s = ctx.session;
    var params = new URLSearchParams(location.search);
    var kategori = params.get('kategori') || '';
    var q = params.get('q') || '';
    var listBox = h('div', null, ctx.spinner());
    var search = h('input', { class: 'input search', type: 'search', placeholder: 'Form ara…', value: q, 'aria-label': 'Form ara', maxlength: '60' });
    var timer;
    search.addEventListener('input', function () {
      clearTimeout(timer);
      timer = setTimeout(function () { q = search.value.trim(); load(); }, 300);
    });

    var cats = ['', '__yok'].concat(ctx.categories || []);
    var chipBox = h('div', { class: 'chips' });
    function renderChips() {
      clear(chipBox);
      cats.forEach(function (c) {
        chipBox.appendChild(h('button', {
          type: 'button',
          class: 'chip' + (c === kategori ? ' active' : ''),
          text: c === '' ? 'Tüm Kategoriler' : c === '__yok' ? 'Kategorisiz' : c,
          onclick: function () { kategori = c; renderChips(); load(); },
        }));
      });
    }

    function renderGrid(forms, subtitle) {
      clear(listBox);
      if (subtitle) listBox.appendChild(h('p', { class: 'muted small', text: subtitle }));
      if (!forms.length) {
        listBox.appendChild(h('div', { class: 'card empty', text: 'Henüz gösterilecek form yok.' }));
        return;
      }
      var grid = h('div', { class: 'gform-list-grid' });
      forms.forEach(function (f) { grid.appendChild(formCard(f, ctx)); });
      listBox.appendChild(grid);
    }

    var loadSeq = 0;
    function renderRetry(msg, retryFn) {
      clear(listBox).appendChild(h('div', { class: 'card empty' },
        h('p', { text: msg }),
        h('button', { class: 'btn sm', type: 'button', text: 'Tekrar Dene', onclick: retryFn })));
    }

    function load() {
      var mySeq = ++loadSeq;
      var qs = new URLSearchParams();
      if (kategori) qs.set('kategori', kategori);
      if (q) qs.set('q', q);
      history.replaceState(null, '', ctx.base + '/formlar' + (qs.toString() ? '?' + qs : ''));
      clear(listBox).appendChild(ctx.spinner());
      ctx.api('GET', '/formlar?' + qs).then(function (forms) {
        if (mySeq !== loadSeq) return;
        renderGrid(forms);
      }).catch(function (e) {
        if (mySeq !== loadSeq) return;
        renderRetry(e.message || 'Formlar yüklenemedi.', load);
      });
    }

    function loadMine() {
      var mySeq = ++loadSeq;
      clear(listBox).appendChild(ctx.spinner());
      ctx.api('GET', '/formlar?benim=1').then(function (forms) {
        if (mySeq !== loadSeq) return;
        renderGrid(forms, 'Oluşturduğum Formlar (taslaklar dahil)');
      }).catch(function (e) {
        if (mySeq !== loadSeq) return;
        ctx.toast(e.message, 'bad');
        renderRetry(e.message || 'Formların yüklenemedi.', loadMine);
      });
    }

    renderChips();
    load();

    return h('div', { class: 'wrap gform-root' },
      h('div', { class: 'page-head toolbar' },
        h('div', null,
          h('h1', { text: 'Formlar' }),
          h('p', { class: 'muted', text: 'TMT başvuruları, anketleri, etkinlik kayıtları ve bilgi sınavları.' })),
        s.access && s.access.writer ? h('div', { class: 'btn-row' },
          h('button', { class: 'btn', type: 'button', text: 'Formlarım', onclick: loadMine }),
          ctx.link('/formlar/olustur', { class: 'btn grad' }, '+ Form Ekle')) : null),
      h('div', { class: 'toolbar' }, chipBox, search),
      listBox);
  }

  function formCard(f, ctx) {
    return h('article', { class: 'gform-list-card gform-accent-' + (f.accent || 'grad') },
      h('div', { class: 'gform-list-stripe' }),
      f.cover ? h('img', { class: 'gform-list-cover', src: f.cover, alt: '', loading: 'lazy', referrerpolicy: 'no-referrer', onerror: function () { this.remove(); } }) : null,
      h('div', { class: 'gform-list-body' },
        h('div', { class: 'chips' },
          f.pinned ? h('span', { class: 'badge accent', text: '📌 Sabit' }) : null,
          f.category ? h('span', { class: 'badge', text: f.category }) : null,
          f.status === 'draft' ? h('span', { class: 'badge warn', text: 'Taslak' }) : null,
          f.status === 'published' ? h('span', { class: 'badge ' + (f.acceptingResponses ? 'ok' : 'bad'), text: f.acceptingResponses ? 'Açık' : 'Kapalı' }) : null,
          f.isQuiz ? h('span', { class: 'badge accent', text: '🎯 Sınav' }) : null),
        h('h3', null, ctx.link('/formlar/' + f.id, null, f.title)),
        f.description ? h('p', { class: 'gform-list-desc', text: f.description }) : null,
        h('div', { class: 'post-meta' },
          ctx.link('/profil/' + f.authorId, null, f.authorName),
          h('span', { text: '·' }),
          h('span', { text: (f.questionCount || 0) + ' soru' }),
          h('span', { text: '·' }),
          h('span', { text: (f.responseCount || 0) + ' yanıt' }),
          h('span', { text: '·' }),
          h('span', { text: ctx.fmtDate(f.updatedAt) })),
        h('div', { class: 'gform-list-foot' },
          ctx.link('/formlar/' + f.id, { class: 'btn sm primary' }, f.acceptingResponses ? 'Formu Doldur →' : 'Görüntüle →'),
          f.canEdit ? h('div', { class: 'btn-row' },
            ctx.link('/formlar/' + f.id + '/yanitlar', { class: 'btn sm' }, '📊 Yanıtlar (' + (f.responseCount || 0) + ')'),
            ctx.link('/formlar/' + f.id + '/duzenle', { class: 'btn sm ghost' }, '✎ Düzenle')) : null)));
  }

  // ═════════════════════════════════════════════════════════════════════════
  // 2. GOOGLE FORMS TARZI FORM OLUŞTURUCU + YANITLAR + AYARLAR
  // ═════════════════════════════════════════════════════════════════════════
  function pageFormBuilder(ctx, id, initialTab) {
    var s = ctx.session;
    if (!s.user) return ctx.loginCard('Form oluşturmak için giriş yapmalısın.');
    if (!s.access || !s.access.writer) {
      return h('div', { class: 'wrap empty' },
        h('h2', { text: 'Form oluşturma yetkin yok' }),
        h('p', { class: 'muted', text: 'Form oluşturmak için Wiki Yazarı veya Yönetici yetkisine sahip olmalısın.' }));
    }

    var preloadedResponsesData = null;
    var load = id
      ? (initialTab === 'responses'
        ? ctx.api('GET', '/formlar/' + encodeURIComponent(id) + '/yanitlar').then(function (data) {
          preloadedResponsesData = data;
          return data.form;
        })
        : ctx.api('GET', '/formlar/' + encodeURIComponent(id)))
      : Promise.resolve({
        title: '',
        description: '',
        category: '',
        cover: '',
        accent: 'grad',
        status: 'published',
        acceptingResponses: true,
        pinned: false,
        responseCount: 0,
        settings: {
          requireLogin: true,
          limitOneResponse: false,
          allowEditResponse: false,
          showProgressBar: true,
          shuffleQuestions: false,
          isQuiz: false,
          showScoreAfterSubmit: true,
          confirmationMessage: 'Yanıtınız kaydedildi. Katılımınız için teşekkürler!',
          closeAt: null,
          maxResponses: null,
        },
        questions: [makeQuestion('multiple_choice')],
      });

    return load.then(function (loaded) {
      if (id && !loaded.canEdit) {
        return h('div', { class: 'wrap empty' }, h('h2', { text: 'Yetkisiz' }), h('p', { class: 'muted', text: 'Bu formu düzenleme yetkin yok.' }));
      }
      ctx.setTitle(id ? 'Formu Düzenle: ' + loaded.title : 'Yeni Form Oluştur');

      var model = {
        id: id || null,
        title: loaded.title || '',
        description: loaded.description || '',
        category: loaded.category || '',
        cover: loaded.cover || '',
        accent: loaded.accent || 'grad',
        status: loaded.status || 'published',
        acceptingResponses: loaded.acceptingResponses !== false,
        pinned: !!loaded.pinned,
        responseCount: loaded.responseCount || 0,
        settings: Object.assign({
          requireLogin: true,
          limitOneResponse: false,
          allowEditResponse: false,
          showProgressBar: true,
          shuffleQuestions: false,
          isQuiz: false,
          showScoreAfterSubmit: true,
          confirmationMessage: 'Yanıtınız kaydedildi. Katılımınız için teşekkürler!',
          closeAt: null,
          maxResponses: null,
        }, loaded.settings || {}),
        questions: (loaded.questions && loaded.questions.length ? loaded.questions : [makeQuestion('multiple_choice')]).map(function (q) {
          return Object.assign({}, q);
        }),
      };

      var activeTab = initialTab || 'questions'; // questions | responses | settings
      var activeCardId = model.questions[0] ? model.questions[0].id : null;
      var root = h('div', { class: 'gform-root gform-accent-' + model.accent });

      function setAccent(acc) {
        ACCENT_LIST.forEach(function (a) { root.classList.remove('gform-accent-' + a.key); });
        model.accent = acc;
        root.classList.add('gform-accent-' + acc);
      }

      // ── Üst Yapışkan Header ────────────────────────────────────────────
      var topTitleInp = h('input', {
        class: 'gform-top-title',
        type: 'text',
        maxlength: '140',
        value: model.title,
        placeholder: 'Adsız Form…',
        'aria-label': 'Form başlığı',
        oninput: function () {
          model.title = topTitleInp.value;
          if (headerTitleInp && headerTitleInp.value !== model.title) headerTitleInp.value = model.title;
        },
      });
      var headerTitleInp = null;
      var respCountBadge = h('span', { class: 'gform-tab-count', text: String(model.responseCount) });
      var tabQBtn = h('button', { type: 'button', class: 'gform-tab-btn', text: 'Sorular', onclick: function () { switchTab('questions'); } });
      var tabRBtn = h('button', { type: 'button', class: 'gform-tab-btn', onclick: function () { switchTab('responses'); } }, 'Yanıtlar', respCountBadge);
      var tabSBtn = h('button', { type: 'button', class: 'gform-tab-btn', text: 'Ayarlar', onclick: function () { switchTab('settings'); } });

      var saveBtn = h('button', { type: 'button', class: 'btn grad sm', text: model.id ? 'Kaydet' : 'Yayınla', onclick: saveForm });

      var shareBtn = h('button', {
        type: 'button',
        class: 'btn sm',
        text: '🔗 Paylaş',
        onclick: function () {
          if (!model.id) { ctx.toast('Önce formu kaydet/yayınla.', 'bad'); return; }
          var url = location.origin + ctx.base + '/formlar/' + model.id;
          navigator.clipboard.writeText(url).then(function () { ctx.toast('Form bağlantısı kopyalandı.', 'ok'); });
        },
      });
      shareBtn.hidden = !model.id;

      var previewBtn = h('button', {
        type: 'button',
        class: 'btn sm ghost',
        text: '👁 Önizle',
        onclick: function () {
          var previewForm = Object.assign({}, model, { id: model.id || 'preview', status: 'published', acceptingResponses: true });
          var fillNode = buildFormFiller(previewForm, ctx, { isPreview: true });
          openModal('Form Önizleme', fillNode, [{ label: 'Kapat', cls: 'primary', onClick: function () {} }]);
        },
      });

      var tplBtn = h('button', {
        type: 'button',
        class: 'btn sm ghost',
        text: '✨ Şablonlar',
        onclick: openTemplatesModal,
      });

      var headerEl = h('div', { class: 'gform-builder-header' },
        h('div', { class: 'wrap' },
          h('div', { class: 'gform-builder-header-top' },
            h('div', { class: 'gform-builder-brand' },
              h('div', { class: 'gform-icon-badge', 'aria-hidden': 'true', text: '📋' }),
              topTitleInp),
            h('div', { class: 'btn-row' },
              tplBtn,
              previewBtn,
              shareBtn,
              ctx.link('/formlar', { class: 'btn sm ghost' }, '← Formlar'),
              saveBtn)),
          h('div', { class: 'gform-builder-tabs', role: 'tablist' }, tabQBtn, tabRBtn, tabSBtn)));

      var bodyWrap = h('div');

      function openTemplatesModal() {
        var grid = h('div', { class: 'grid' });
        FORM_TEMPLATES.forEach(function (tpl) {
          grid.appendChild(h('button', {
            type: 'button',
            class: 'card hover support-cat',
            onclick: function () {
              if (!confirm('Mevcut form soruları "' + tpl.name + '" şablonuyla değiştirilsin mi?')) return;
              var d = tpl.data();
              model.title = d.title;
              model.description = d.description;
              model.settings = Object.assign({}, model.settings, d.settings);
              model.questions = d.questions;
              setAccent(d.accent || 'grad');
              topTitleInp.value = model.title;
              activeCardId = model.questions[0] ? model.questions[0].id : null;
              renderTab();
              modal.close();
              ctx.toast(tpl.name + ' uygulandı.', 'ok');
            },
          }, h('h3', { text: tpl.name }), h('p', { class: 'muted small', text: tpl.desc })));
        });
        var modal = openModal('Form Şablonu Seç', grid, [{ label: 'Kapat', cls: 'ghost', onClick: function () {} }]);
      }

      function saveForm() {
        var title = (model.title || '').trim();
        if (title.length < 3) {
          ctx.toast('Form başlığı en az 3 karakter olmalı.', 'bad');
          topTitleInp.focus();
          return;
        }
        var answerable = model.questions.filter(function (q) { return !NON_ANSWERABLE[q.type]; });
        if (!answerable.length) {
          ctx.toast('Formda en az 1 soru bulunmalı.', 'bad');
          return;
        }
        saveBtn.disabled = true;
        var payload = {
          title: title,
          description: model.description,
          category: model.category,
          cover: model.cover,
          accent: model.accent,
          status: model.status,
          acceptingResponses: model.acceptingResponses,
          pinned: model.pinned,
          settings: model.settings,
          questions: model.questions,
        };
        var req = model.id ? ctx.api('PUT', '/formlar/' + model.id, payload) : ctx.api('POST', '/formlar', payload);
        req.then(function (r) {
          var wasNew = !model.id;
          model.id = r.id;
          saveBtn.textContent = 'Kaydet';
          shareBtn.hidden = false;
          ctx.toast(wasNew ? 'Form oluşturuldu!' : 'Form kaydedildi.', 'ok');
          if (wasNew) history.replaceState(null, '', ctx.base + '/formlar/' + r.id + '/duzenle');
        }).catch(function (err) {
          ctx.toast(err.message, 'bad');
        }).then(function () {
          saveBtn.disabled = false;
        });
      }

      // ── SORULAR SEKMESİ ────────────────────────────────────────────────
      function insertItemAfterActive(item) {
        var idx = model.questions.findIndex(function (x) { return x.id === activeCardId; });
        if (idx >= 0) model.questions.splice(idx + 1, 0, item);
        else model.questions.push(item);
        activeCardId = item.id;
        renderQuestionsTab();
        setTimeout(function () {
          var card = bodyWrap.querySelector('[data-qid="' + item.id + '"]');
          if (card) {
            card.scrollIntoView({ behavior: 'smooth', block: 'center' });
            var inp = card.querySelector('.gform-q-title-inp');
            if (inp) inp.focus();
          }
        }, 20);
      }

      function renderQuestionsTab() {
        clear(bodyWrap);
        var col = h('div', { class: 'gform-column' });

        // Üst Form Başlık Kartı (Google Forms ikonik şeritli kart)
        headerTitleInp = h('input', {
          class: 'gform-title-lg',
          type: 'text',
          maxlength: '140',
          value: model.title,
          placeholder: 'Form Başlığı',
          oninput: function () { model.title = headerTitleInp.value; topTitleInp.value = model.title; },
        });
        var descInp = h('textarea', {
          class: 'gform-desc-input',
          maxlength: '2000',
          value: model.description,
          placeholder: 'Form açıklaması (katılımcılara gösterilecek talimatlar veya bilgi)…',
          oninput: function () { model.description = descInp.value; },
        });
        var coverImg = model.cover
          ? h('img', { class: 'gform-card-cover', src: model.cover, alt: '', referrerpolicy: 'no-referrer', onerror: function () { this.remove(); } })
          : null;

        var catSel = h('select', { class: 'input', onchange: function () { model.category = catSel.value; } },
          h('option', { value: '', text: 'Kategori: Kategorisiz' }),
          (ctx.categories || []).map(function (c) { return h('option', { value: c, text: c, selected: c === model.category }); }));
        var statusSel = h('select', { class: 'input', onchange: function () { model.status = statusSel.value; } },
          h('option', { value: 'published', text: 'Durum: Yayında', selected: model.status === 'published' }),
          h('option', { value: 'draft', text: 'Durum: Taslak', selected: model.status === 'draft' }));

        col.appendChild(h('div', { class: 'gform-card header-card' },
          h('div', { class: 'gform-card-stripe' }),
          coverImg,
          headerTitleInp,
          descInp,
          h('div', { class: 'two section-gap' }, catSel, statusSel)));

        // Soru & Bölüm Kartları
        var sectionNum = 1;
        model.questions.forEach(function (q, idx) {
          if (q.type === 'section') sectionNum++;
          col.appendChild(buildQuestionEditorCard(q, idx, sectionNum));
        });

        // Alt hızlı "+ Soru Ekle" butonu
        col.appendChild(h('div', { class: 'btn-row' },
          h('button', { type: 'button', class: 'btn primary', text: '+ Yeni Soru Ekle', onclick: function () { insertItemAfterActive(makeQuestion('multiple_choice')); } }),
          h('button', { type: 'button', class: 'btn', text: '+ Bölüm Ekle', onclick: function () { insertItemAfterActive(makeQuestion('section')); } })));

        // Sağ Dikey Google Forms Araç Çubuğu
        var rail = h('div', { class: 'gform-rail', 'aria-label': 'Öğe ekleme araç çubuğu' },
          h('button', { type: 'button', class: 'gform-rail-btn', title: 'Soru ekle', text: '＋', onclick: function () { insertItemAfterActive(makeQuestion('multiple_choice')); } }),
          h('button', { type: 'button', class: 'gform-rail-btn', title: 'Başlık ve açıklama ekle', text: 'Tᴛ', onclick: function () { insertItemAfterActive(makeQuestion('title_desc')); } }),
          h('button', { type: 'button', class: 'gform-rail-btn', title: 'Görsel ekle', text: '🖼', onclick: function () { insertItemAfterActive(makeQuestion('image')); } }),
          h('button', { type: 'button', class: 'gform-rail-btn', title: 'YouTube videosu ekle', text: '▶', onclick: function () { insertItemAfterActive(makeQuestion('video')); } }),
          h('div', { class: 'gform-rail-sep' }),
          h('button', { type: 'button', class: 'gform-rail-btn', title: 'Bölüm (sayfa ayracı) ekle', text: '═', onclick: function () { insertItemAfterActive(makeQuestion('section')); } }),
          h('button', { type: 'button', class: 'gform-rail-btn', title: 'Şablondan doldur', text: '✨', onclick: openTemplatesModal }));

        bodyWrap.appendChild(h('div', { class: 'gform-stage' }, col, rail));
      }

      function buildQuestionEditorCard(q, idx, sectionNum) {
        var isActive = q.id === activeCardId;
        var isSection = q.type === 'section';
        var isLayout = !!NON_ANSWERABLE[q.type];
        var card = h('div', {
          class: 'gform-card' + (isActive ? ' active-card' : '') + (isSection ? ' section-card' : ''),
          'data-qid': q.id,
          onclick: function () {
            if (activeCardId !== q.id) {
              activeCardId = q.id;
              bodyWrap.querySelectorAll('.gform-card.active-card').forEach(function (c) { c.classList.remove('active-card'); });
              card.classList.add('active-card');
            }
          },
        });

        if (isSection) {
          card.appendChild(h('span', { class: 'gform-section-pill', text: 'Bölüm ' + sectionNum }));
        }

        var titleInp = h('input', {
          class: 'gform-q-title-inp',
          type: 'text',
          maxlength: '240',
          value: q.title || '',
          placeholder: isSection ? 'Bölüm başlığı' : isLayout ? 'Başlık' : 'Sorunuzu yazın…',
          oninput: function () { q.title = titleInp.value; },
        });

        if (isLayout) {
          card.appendChild(titleInp);
        } else {
          var typeSel = h('select', {
            class: 'input',
            'aria-label': 'Soru tipi',
            onchange: function () {
              var nextType = typeSel.value;
              var fresh = makeQuestion(nextType);
              q.type = nextType;
              if (fresh.options && !q.options) q.options = fresh.options;
              if (fresh.rows && !q.rows) q.rows = fresh.rows;
              if (fresh.cols && !q.cols) q.cols = fresh.cols;
              if (fresh.scaleMax && !q.scaleMax) {
                q.scaleMin = fresh.scaleMin; q.scaleMax = fresh.scaleMax;
                q.scaleMinLabel = fresh.scaleMinLabel; q.scaleMaxLabel = fresh.scaleMaxLabel;
              }
              if (fresh.ratingMax && !q.ratingMax) { q.ratingMax = fresh.ratingMax; q.ratingIcon = fresh.ratingIcon; }
              if (fresh.validation && !q.validation) { q.validation = 'none'; q.validationValue = 0; }
              renderQuestionsTab();
            },
          }, QUESTION_TYPES.map(function (t) {
            return h('option', { value: t.key, text: t.ico + '  ' + t.label, selected: t.key === q.type });
          }));
          card.appendChild(h('div', { class: 'gform-q-top' }, titleInp, typeSel));
        }

        // Açıklama alanı (varsa veya bölüm/başlık bloğuysa)
        if (q.description || isSection || q.type === 'title_desc' || q._showDesc) {
          var subInp = h('input', {
            class: 'gform-q-sub-inp',
            type: 'text',
            maxlength: '1000',
            value: q.description || '',
            placeholder: 'Açıklama / yardımcı not (isteğe bağlı)…',
            oninput: function () { q.description = subInp.value; },
          });
          card.appendChild(subInp);
        }

        // Görsel bloğu veya soru içi görsel
        if (q.type === 'image' || q.image || q._showImg) {
          var imgUrlInp = h('input', {
            class: 'gform-q-sub-inp',
            type: 'url',
            maxlength: '600',
            value: q.image || '',
            placeholder: 'Görsel bağlantısı (https://… veya /public/…)',
            oninput: function () { q.image = imgUrlInp.value.trim(); },
            onchange: function () { renderQuestionsTab(); },
          });
          card.appendChild(imgUrlInp);
          if (q.image) {
            card.appendChild(h('img', { class: 'gform-q-img', src: q.image, alt: '', referrerpolicy: 'no-referrer', onerror: function () { this.remove(); } }));
          }
        }

        // YouTube video bloğu
        if (q.type === 'video') {
          var vidInp = h('input', {
            class: 'gform-q-sub-inp',
            type: 'url',
            maxlength: '300',
            value: q.video || '',
            placeholder: 'YouTube bağlantısı (https://www.youtube.com/watch?v=…)',
            oninput: function () { q.video = vidInp.value.trim(); },
            onchange: function () { renderQuestionsTab(); },
          });
          card.appendChild(vidInp);
          var vb = q.video && ctx.videoBox ? ctx.videoBox(q.video) : null;
          if (vb) card.appendChild(vb);
        }

        // Soru tipine özel düzenleyici gövdesi
        if (q.type === 'short_text') {
          card.appendChild(h('div', { class: 'gform-preview-line', text: 'Kısa yanıt metni…' }));
        } else if (q.type === 'paragraph') {
          card.appendChild(h('div', { class: 'gform-preview-line', text: 'Uzun yanıt paragraf metni…' }));
        } else if (q.type === 'date') {
          card.appendChild(h('div', { class: 'gform-preview-line', text: '📅 Gün / Ay / Yıl' }));
        } else if (q.type === 'time') {
          card.appendChild(h('div', { class: 'gform-preview-line', text: '🕒 Saat : Dakika' }));
        } else if (q.type === 'multiple_choice' || q.type === 'checkboxes' || q.type === 'dropdown') {
          var optList = h('div', { class: 'gform-opt-list' });
          (q.options || ['Seçenek 1']).forEach(function (opt, oIdx) {
            var mark = q.type === 'dropdown'
              ? h('span', { class: 'gform-opt-mark', text: (oIdx + 1) + '.' })
              : h('span', { class: 'gform-opt-mark ' + (q.type === 'checkboxes' ? 'check' : 'radio') });
            var inp = h('input', {
              class: 'gform-opt-inp',
              type: 'text',
              maxlength: '160',
              value: opt,
              placeholder: 'Seçenek ' + (oIdx + 1),
              oninput: function () { q.options[oIdx] = inp.value; },
            });
            optList.appendChild(h('div', { class: 'gform-opt-row' },
              mark, inp,
              q.options.length > 1 ? h('button', {
                type: 'button',
                class: 'btn sm ghost icon',
                title: 'Seçeneği kaldır',
                text: '✕',
                onclick: function () { q.options.splice(oIdx, 1); renderQuestionsTab(); },
              }) : null));
          });
          if (q.allowOther) {
            optList.appendChild(h('div', { class: 'gform-opt-row' },
              h('span', { class: 'gform-opt-mark ' + (q.type === 'checkboxes' ? 'check' : 'radio') }),
              h('span', { class: 'muted small', text: 'Diğer: [kullanıcı serbest metin yazar]' }),
              h('button', { type: 'button', class: 'btn sm ghost icon', text: '✕', title: '"Diğer" seçeneğini kaldır', onclick: function () { q.allowOther = false; renderQuestionsTab(); } })));
          }
          card.appendChild(optList);
          card.appendChild(h('div', { class: 'btn-row' },
            h('button', {
              type: 'button',
              class: 'btn sm',
              text: '+ Seçenek ekle',
              onclick: function () { q.options.push('Seçenek ' + (q.options.length + 1)); renderQuestionsTab(); },
            }),
            q.type !== 'dropdown' && !q.allowOther ? h('button', {
              type: 'button',
              class: 'btn sm ghost',
              text: '+ "Diğer" ekle',
              onclick: function () { q.allowOther = true; renderQuestionsTab(); },
            }) : null));
        } else if (q.type === 'linear_scale') {
          var minSel = h('select', { class: 'input', onchange: function () { q.scaleMin = parseInt(minSel.value, 10); renderQuestionsTab(); } },
            [0, 1].map(function (n) { return h('option', { value: String(n), text: String(n), selected: q.scaleMin === n }); }));
          var maxSel = h('select', { class: 'input', onchange: function () { q.scaleMax = parseInt(maxSel.value, 10); renderQuestionsTab(); } },
            [2, 3, 4, 5, 6, 7, 8, 9, 10].map(function (n) { return h('option', { value: String(n), text: String(n), selected: q.scaleMax === n }); }));
          var minLbl = h('input', { class: 'gform-opt-inp', value: q.scaleMinLabel || '', placeholder: 'Alt uç etiketi (isteğe bağlı)', oninput: function () { q.scaleMinLabel = minLbl.value; } });
          var maxLbl = h('input', { class: 'gform-opt-inp', value: q.scaleMaxLabel || '', placeholder: 'Üst uç etiketi (isteğe bağlı)', oninput: function () { q.scaleMaxLabel = maxLbl.value; } });
          card.appendChild(h('div', { class: 'two' },
            h('div', { class: 'field' }, h('label', { text: 'Başlangıç değeri' }), minSel),
            h('div', { class: 'field' }, h('label', { text: 'Bitiş değeri' }), maxSel)));
          card.appendChild(h('div', { class: 'two' }, minLbl, maxLbl));
        } else if (q.type === 'rating') {
          var rMax = h('select', { class: 'input', onchange: function () { q.ratingMax = parseInt(rMax.value, 10); renderQuestionsTab(); } },
            [3, 4, 5, 6, 7, 8, 9, 10].map(function (n) { return h('option', { value: String(n), text: n + ' seviye', selected: q.ratingMax === n }); }));
          var rIco = h('select', { class: 'input', onchange: function () { q.ratingIcon = rIco.value; renderQuestionsTab(); } },
            [['star', '⭐ Yıldız'], ['heart', '❤️ Kalp'], ['shield', '🛡️ Kalkan']].map(function (x) { return h('option', { value: x[0], text: x[1], selected: q.ratingIcon === x[0] }); }));
          var previewRow = h('div', { class: 'gform-rating-row' });
          for (var ri = 1; ri <= (q.ratingMax || 5); ri++) {
            previewRow.appendChild(h('span', { class: 'badge', text: (RATING_SYMBOLS[q.ratingIcon] || '⭐') + ' ' + ri }));
          }
          card.appendChild(h('div', { class: 'two' }, rMax, rIco));
          card.appendChild(previewRow);
        } else if (q.type === 'multiple_choice_grid' || q.type === 'checkbox_grid') {
          function listCol(label, arrKey, prefix) {
            var box = h('div', { class: 'gform-opt-list' }, h('b', { class: 'small muted', text: label }));
            (q[arrKey] || []).forEach(function (val, i2) {
              var inp2 = h('input', { class: 'gform-opt-inp', value: val, oninput: function () { q[arrKey][i2] = inp2.value; } });
              box.appendChild(h('div', { class: 'gform-opt-row' },
                h('span', { class: 'gform-opt-mark', text: (i2 + 1) + '.' }),
                inp2,
                q[arrKey].length > 1 ? h('button', { type: 'button', class: 'btn sm ghost icon', text: '✕', onclick: function () { q[arrKey].splice(i2, 1); renderQuestionsTab(); } }) : null));
            });
            box.appendChild(h('button', { type: 'button', class: 'btn sm', text: '+ ' + prefix + ' ekle', onclick: function () { q[arrKey].push(prefix + ' ' + (q[arrKey].length + 1)); renderQuestionsTab(); } }));
            return box;
          }
          card.appendChild(h('div', { class: 'two' }, listCol('Satırlar', 'rows', 'Satır'), listCol('Sütunlar', 'cols', 'Sütun')));
        }

        // Yanıt Doğrulama Alt Paneli (Kısa yanıt / Paragraf)
        if ((q.type === 'short_text' || q.type === 'paragraph') && (q._showVal || (q.validation && q.validation !== 'none'))) {
          var vSel = h('select', { class: 'input', onchange: function () { q.validation = vSel.value; renderQuestionsTab(); } },
            [['none', 'Doğrulama yok'], ['email', 'E-posta adresi'], ['number', 'Sayı'], ['url', 'Bağlantı (URL)'], ['minlen', 'Minimum karakter'], ['maxlen', 'Maksimum karakter']].map(function (v) {
              return h('option', { value: v[0], text: v[1], selected: (q.validation || 'none') === v[0] });
            }));
          var vNum = (q.validation === 'minlen' || q.validation === 'maxlen')
            ? h('input', { class: 'input', type: 'number', min: '1', max: '5000', value: String(q.validationValue || 10), placeholder: 'Karakter sayısı', oninput: function () { q.validationValue = parseInt(vNum.value, 10) || 1; } })
            : null;
          card.appendChild(h('div', { class: 'gform-subpanel' },
            h('div', { class: 'gform-subpanel-head' }, h('span', { text: '✓ Yanıt Doğrulama' })),
            h('div', { class: vNum ? 'two' : '' }, vSel, vNum)));
        }

        // Quiz / Cevap Anahtarı Alt Paneli
        if (model.settings.isQuiz && !isLayout) {
          var ptsInp = h('input', { class: 'input', type: 'number', min: '0', max: '100', value: String(q.points || 0), oninput: function () { q.points = parseInt(ptsInp.value, 10) || 0; } });
          var ansArea = null;
          if (q.type === 'multiple_choice' || q.type === 'dropdown' || q.type === 'checkboxes') {
            ansArea = h('div', { class: 'chips' }, (q.options || []).map(function (opt) {
              var picked = (q.correctAnswers || []).indexOf(opt) >= 0;
              return h('button', {
                type: 'button',
                class: 'chip' + (picked ? ' active' : ''),
                text: (picked ? '✓ ' : '') + opt,
                onclick: function () {
                  q.correctAnswers = q.correctAnswers || [];
                  if (q.type === 'checkboxes') {
                    var i3 = q.correctAnswers.indexOf(opt);
                    if (i3 >= 0) q.correctAnswers.splice(i3, 1);
                    else q.correctAnswers.push(opt);
                  } else {
                    q.correctAnswers = picked ? [] : [opt];
                  }
                  renderQuestionsTab();
                },
              });
            }));
          } else {
            var corrInp = h('input', {
              class: 'input',
              type: 'text',
              value: (q.correctAnswers || []).join(', '),
              placeholder: 'Doğru cevap(lar) — birden fazlaysa virgülle ayır',
              oninput: function () { q.correctAnswers = corrInp.value.split(',').map(function (x) { return x.trim(); }).filter(Boolean); },
            });
            ansArea = corrInp;
          }
          var fbInp = h('input', { class: 'input', type: 'text', value: q.feedback || '', placeholder: 'Cevap açıklaması / geri bildirim (isteğe bağlı)', oninput: function () { q.feedback = fbInp.value; } });
          card.appendChild(h('div', { class: 'gform-subpanel' },
            h('div', { class: 'gform-subpanel-head' }, h('span', { text: '🎯 Cevap Anahtarı (Test Modu)' })),
            h('div', { class: 'two' }, h('div', { class: 'field' }, h('label', { text: 'Puan' }), ptsInp), h('div', { class: 'field' }, h('label', { text: 'Geri bildirim' }), fbInp)),
            h('div', { class: 'field' }, h('label', { text: 'Doğru cevap' }), ansArea)));
        }

        // Kart Alt Çubuğu (Sıra, Çoğalt, Sil, Açıklama/Görsel/Doğrulama, Zorunlu)
        var reqCheck = h('input', { type: 'checkbox', checked: !!q.required, onchange: function () { q.required = reqCheck.checked; } });
        card.appendChild(h('div', { class: 'gform-q-foot' },
          h('div', { class: 'gform-q-foot-actions' },
            idx > 0 ? h('button', { type: 'button', class: 'btn sm ghost icon', title: 'Yukarı taşı', text: '↑', onclick: function () { model.questions.splice(idx - 1, 0, model.questions.splice(idx, 1)[0]); renderQuestionsTab(); } }) : null,
            idx < model.questions.length - 1 ? h('button', { type: 'button', class: 'btn sm ghost icon', title: 'Aşağı taşı', text: '↓', onclick: function () { model.questions.splice(idx + 1, 0, model.questions.splice(idx, 1)[0]); renderQuestionsTab(); } }) : null,
            h('button', { type: 'button', class: 'btn sm ghost', title: 'Çoğalt', text: '⧉ Çoğalt', onclick: function () {
              var copy = JSON.parse(JSON.stringify(q));
              copy.id = uid();
              model.questions.splice(idx + 1, 0, copy);
              activeCardId = copy.id;
              renderQuestionsTab();
            } }),
            !isLayout ? h('button', { type: 'button', class: 'btn sm ghost', text: '+ Açıklama', onclick: function () { q._showDesc = !q._showDesc; renderQuestionsTab(); } }) : null,
            !isLayout ? h('button', { type: 'button', class: 'btn sm ghost', text: '🖼 Görsel', onclick: function () { q._showImg = !q._showImg; renderQuestionsTab(); } }) : null,
            (q.type === 'short_text' || q.type === 'paragraph') ? h('button', { type: 'button', class: 'btn sm ghost', text: '✓ Doğrulama', onclick: function () { q._showVal = !q._showVal; renderQuestionsTab(); } }) : null,
            model.questions.length > 1 ? h('button', { type: 'button', class: 'btn sm danger ghost', title: 'Sil', text: '🗑 Sil', onclick: function () {
              model.questions.splice(idx, 1);
              renderQuestionsTab();
            } }) : null),
          !isLayout ? h('label', { class: 'gform-switch' }, h('span', { text: 'Zorunlu' }), reqCheck) : null));

        return card;
      }

      // ── YANITLAR & ANALİTİK SEKMESİ ───────────────────────────────────
      function renderResponsesTab() {
        clear(bodyWrap);
        if (!model.id) {
          bodyWrap.appendChild(h('div', { class: 'gform-fill-wrap' },
            h('div', { class: 'card empty', text: 'Yanıtları görmek için önce formu yayınla / kaydet.' })));
          return;
        }
        bodyWrap.appendChild(ctx.spinner());
        var reqData = preloadedResponsesData
          ? Promise.resolve(preloadedResponsesData)
          : ctx.api('GET', '/formlar/' + encodeURIComponent(model.id) + '/yanitlar');
        preloadedResponsesData = null;
        reqData.then(function (data) {
          clear(bodyWrap);
          var responses = data.responses || [];
          var analytics = data.analytics || { totalResponses: 0, summary: [] };
          model.responseCount = responses.length;
          respCountBadge.textContent = String(responses.length);

          var wrap = h('div', { class: 'gform-fill-wrap' });
          var acceptChk = h('input', {
            type: 'checkbox',
            checked: model.acceptingResponses,
            onchange: function () {
              model.acceptingResponses = acceptChk.checked;
              saveForm();
            },
          });

          var subTab = 'summary'; // summary | question | individual
          var indIdx = 0;
          var subBody = h('div', { class: 'gform-column' });
          var bSum = h('button', { type: 'button', class: 'tab active', text: 'Özet (Grafikler)', onclick: function () { subTab = 'summary'; drawSub(); } });
          var bQ = h('button', { type: 'button', class: 'tab', text: 'Soru Bazlı', onclick: function () { subTab = 'question'; drawSub(); } });
          var bInd = h('button', { type: 'button', class: 'tab', text: 'Bireysel (' + responses.length + ')', onclick: function () { subTab = 'individual'; drawSub(); } });

          var topCard = h('div', { class: 'gform-card header-card' },
            h('div', { class: 'gform-card-stripe' }),
            h('div', { class: 'toolbar' },
              h('div', null,
                h('h2', { text: responses.length + ' Yanıt' }),
                h('p', { class: 'muted small', text: analytics.quizStats ? ('Ortalama puan: ' + analytics.quizStats.avg + ' / ' + analytics.quizStats.total + ' · En yüksek: ' + analytics.quizStats.max) : 'Tüm gönderimler canlı olarak burada toplanır.' })),
              h('div', { class: 'btn-row' },
                h('label', { class: 'gform-switch' }, h('span', { text: 'Yanıt kabul et' }), acceptChk),
                responses.length ? h('button', { type: 'button', class: 'btn sm', text: '📥 CSV İndir', onclick: function () { exportResponsesCsv(data.form, responses); } }) : null)),
            h('div', { class: 'tabs' }, bSum, bQ, bInd));

          function drawSub() {
            bSum.classList.toggle('active', subTab === 'summary');
            bQ.classList.toggle('active', subTab === 'question');
            bInd.classList.toggle('active', subTab === 'individual');
            clear(subBody);
            if (!responses.length) {
              subBody.appendChild(h('div', { class: 'card empty', text: 'Henüz yanıt gelmedi. Form bağlantısını paylaşarak yanıt toplayabilirsin.' }));
              return;
            }
            if (subTab === 'summary') {
              analytics.summary.forEach(function (item) {
                var c = h('div', { class: 'gform-card' },
                  h('h3', { text: item.title }),
                  h('p', { class: 'muted small', text: item.answered + ' yanıt' + (item.average != null ? ' · Ortalama: ' + item.average : '') }));
                if (item.buckets) {
                  var bars = h('div', { class: 'gform-bar-list' });
                  item.buckets.forEach(function (b) {
                    var fill = h('div', { class: 'gform-bar-fill' });
                    fill.style.width = b.pct + '%';
                    bars.appendChild(h('div', { class: 'gform-bar-row' },
                      h('div', { class: 'gform-bar-head' }, h('span', { text: b.label }), h('b', { text: b.count + ' (%' + b.pct + ')' })),
                      h('div', { class: 'gform-bar-track' }, fill)));
                  });
                  c.appendChild(bars);
                } else if (item.grid) {
                  var tbl = h('table', { class: 'gform-grid-table' });
                  var cols = (item.grid[0] && item.grid[0].cols) || [];
                  tbl.appendChild(h('thead', null, h('tr', null, h('th', { text: 'Satır' }), cols.map(function (col) { return h('th', { text: col.label }); }))));
                  var tb = h('tbody');
                  item.grid.forEach(function (row) {
                    tb.appendChild(h('tr', null, h('td', { text: row.row }), row.cols.map(function (col) { return h('td', { text: String(col.count) }); })));
                  });
                  tbl.appendChild(tb);
                  c.appendChild(h('div', { class: 'gform-grid-scroll' }, tbl));
                } else if (item.samples) {
                  var sl = h('div', { class: 'gform-sample-list' });
                  item.samples.forEach(function (sm) {
                    sl.appendChild(h('div', { class: 'gform-sample-item' },
                      h('div', { text: sm.text }),
                      h('div', { class: 'muted small', text: sm.userName + ' · ' + ctx.fmtDate(sm.at, true) })));
                  });
                  c.appendChild(sl);
                }
                subBody.appendChild(c);
              });
            } else if (subTab === 'question') {
              var qs = (data.form.questions || []).filter(function (x) { return !NON_ANSWERABLE[x.type]; });
              var qSel = h('select', { class: 'input' }, qs.map(function (x, i) { return h('option', { value: x.id, text: (i + 1) + '. ' + x.title }); }));
              var qOut = h('div', { class: 'gform-column' });
              function drawQ() {
                clear(qOut);
                var qid = qSel.value;
                responses.forEach(function (r) {
                  qOut.appendChild(h('div', { class: 'gform-card' },
                    h('div', { class: 'toolbar' },
                      r.userId ? ctx.link('/profil/' + r.userId, null, h('b', { text: r.userName })) : h('b', { text: r.userName }),
                      h('span', { class: 'muted small', text: ctx.fmtDate(r.createdAt, true) })),
                    h('div', { class: 'gform-ans-val', text: formatAnswerDisplay(r.answers && r.answers[qid]) })));
                });
              }
              qSel.onchange = drawQ;
              subBody.appendChild(h('div', { class: 'gform-card' }, qSel));
              subBody.appendChild(qOut);
              drawQ();
            } else if (subTab === 'individual') {
              indIdx = Math.max(0, Math.min(responses.length - 1, indIdx));
              var r = responses[indIdx];
              var rv = REVIEW_LABELS[r.status] || REVIEW_LABELS.new;
              var pager = h('div', { class: 'gform-card gform-resp-pager' },
                h('div', { class: 'btn-row' },
                  h('button', { type: 'button', class: 'btn sm', text: '← Önceki', disabled: indIdx === 0, onclick: function () { indIdx--; drawSub(); } }),
                  h('b', { text: (indIdx + 1) + ' / ' + responses.length }),
                  h('button', { type: 'button', class: 'btn sm', text: 'Sonraki →', disabled: indIdx >= responses.length - 1, onclick: function () { indIdx++; drawSub(); } })),
                h('div', { class: 'btn-row' },
                  h('span', { class: 'badge ' + rv[1], text: rv[0] }),
                  h('button', { type: 'button', class: 'btn sm danger', text: 'Yanıtı Sil', onclick: function () {
                    if (!confirm('Bu yanıt kalıcı olarak silinsin mi?')) return;
                    ctx.api('DELETE', '/formlar/' + model.id + '/yanitlar/' + r.id).then(function () {
                      responses.splice(indIdx, 1);
                      model.responseCount = responses.length;
                      respCountBadge.textContent = String(responses.length);
                      bInd.textContent = 'Bireysel (' + responses.length + ')';
                      ctx.toast('Yanıt silindi.', 'ok');
                      drawSub();
                    }).catch(function (e) { ctx.toast(e.message, 'bad'); });
                  } })));
              subBody.appendChild(pager);

              var stSel = h('select', { class: 'input' },
                Object.keys(REVIEW_LABELS).map(function (k) { return h('option', { value: k, text: REVIEW_LABELS[k][0], selected: r.status === k }); }));
              var noteInp = h('input', { class: 'input', type: 'text', maxlength: '400', value: r.reviewNote || '', placeholder: 'İnceleme notu (yalnızca yetkililer görür)…' });
              var saveRev = h('button', {
                type: 'button',
                class: 'btn sm primary',
                text: 'Değerlendirmeyi Kaydet',
                onclick: function () {
                  saveRev.disabled = true;
                  ctx.api('PATCH', '/formlar/' + model.id + '/yanitlar/' + r.id, { status: stSel.value, reviewNote: noteInp.value })
                    .then(function (res) { r.status = res.status; r.reviewNote = res.reviewNote; ctx.toast(res.dmSent ? 'İnceleme kaydedildi · Kullanıcıya DM gönderildi.' : 'İnceleme kaydedildi.', 'ok'); drawSub(); })
                    .catch(function (e) { ctx.toast(e.message, 'bad'); saveRev.disabled = false; });
                },
              });

              var ansList = h('div');
              (data.form.questions || []).filter(function (x) { return !NON_ANSWERABLE[x.type]; }).forEach(function (q) {
                ansList.appendChild(h('div', { class: 'gform-ans-row' },
                  h('div', { class: 'small muted', text: q.title }),
                  h('div', { class: 'gform-ans-val', text: formatAnswerDisplay(r.answers && r.answers[q.id]) })));
              });

              subBody.appendChild(h('div', { class: 'gform-card' },
                h('div', { class: 'linked' },
                  ctx.avatarImg(r.avatar, 'md'),
                  h('div', { class: 'grow' },
                    r.userId ? ctx.link('/profil/' + r.userId, null, h('b', { text: r.userName })) : h('b', { text: r.userName }),
                    h('div', { class: 'muted small', text: [ctx.fmtDate(r.createdAt, true), r.robloxName ? 'Roblox: ' + r.robloxName : null, r.score ? ('Puan: ' + r.score.earned + '/' + r.score.total) : null].filter(Boolean).join(' · ') }))),
                ansList,
                h('div', { class: 'gform-subpanel' },
                  h('div', { class: 'gform-subpanel-head' }, h('span', { text: '🛡️ Yetkili Değerlendirmesi' })),
                  h('div', { class: 'two' }, stSel, noteInp),
                  h('div', { class: 'btn-row' }, saveRev))));
            }
          }

          wrap.appendChild(topCard);
          wrap.appendChild(subBody);
          bodyWrap.appendChild(wrap);
          drawSub();
        }).catch(function (err) {
          clear(bodyWrap).appendChild(h('div', { class: 'gform-fill-wrap' }, h('div', { class: 'card empty', text: err.message })));
        });
      }

      // ── AYARLAR SEKMESİ (Google Forms Ayarlar) ─────────────────────────
      function settingSwitch(title, desc, checked, onChange) {
        var cb = h('input', { type: 'checkbox', checked: !!checked, onchange: function () { onChange(cb.checked); } });
        return h('div', { class: 'gform-setting-row' },
          h('div', { class: 'gform-setting-info' }, h('b', { text: title }), h('span', { text: desc })),
          h('label', { class: 'gform-switch' }, cb));
      }

      function renderSettingsTab() {
        clear(bodyWrap);
        var st = model.settings;
        var accentDots = h('div', { class: 'gform-accent-dots' }, ACCENT_LIST.map(function (a) {
          return h('button', {
            type: 'button',
            class: 'gform-accent-dot dot-' + a.key + (model.accent === a.key ? ' active' : ''),
            title: a.label,
            'aria-label': a.label,
            onclick: function () { setAccent(a.key); renderSettingsTab(); },
          });
        }));
        var coverInp = h('input', { class: 'input', type: 'url', maxlength: '600', value: model.cover || '', placeholder: 'https://… veya /public/…', oninput: function () { model.cover = coverInp.value.trim(); } });
        var confInp = h('textarea', { class: 'input', maxlength: '500', value: st.confirmationMessage || '', oninput: function () { st.confirmationMessage = confInp.value; } });
        var maxInp = h('input', { class: 'input', type: 'number', min: '1', max: '100000', value: st.maxResponses ? String(st.maxResponses) : '', placeholder: 'Sınırsız', oninput: function () { st.maxResponses = maxInp.value ? parseInt(maxInp.value, 10) : null; } });
        var closeVal = st.closeAt ? new Date(st.closeAt).toISOString().slice(0, 16) : '';
        var closeInp = h('input', { class: 'input', type: 'datetime-local', value: closeVal, onchange: function () { st.closeAt = closeInp.value ? new Date(closeInp.value).toISOString() : null; } });

        var wrap = h('div', { class: 'gform-fill-wrap' },
          h('div', { class: 'gform-card header-card' },
            h('div', { class: 'gform-card-stripe' }),
            h('h2', { text: 'Form Ayarları' }),
            settingSwitch('Test (Quiz) Yap', 'Sorulara puan ve doğru cevap ekle; gönderim sonrası otomatik puan hesapla.', st.isQuiz, function (v) { st.isQuiz = v; renderSettingsTab(); }),
            st.isQuiz ? settingSwitch('Gönderim sonrası puanı göster', 'Katılımcı formu gönderir göndermez skorunu ve geri bildirimleri görsün.', st.showScoreAfterSubmit, function (v) { st.showScoreAfterSubmit = v; }) : null),
          h('div', { class: 'gform-card' },
            h('h3', { text: 'Yanıt Toplama' }),
            settingSwitch('Yanıt kabul ediliyor', 'Kapalıyken yeni kimse formu dolduramaz.', model.acceptingResponses, function (v) { model.acceptingResponses = v; }),
            settingSwitch('Discord girişi zorunlu', 'Katılımcıların kimliği ve Roblox hesabı otomatik kaydedilir.', st.requireLogin, function (v) { st.requireLogin = v; }),
            settingSwitch('Kişi başı 1 yanıtla sınırla', 'Her kullanıcı formu yalnızca bir kez gönderebilir.', st.limitOneResponse, function (v) { st.limitOneResponse = v; }),
            settingSwitch('Gönderdikten sonra düzenlemeye izin ver', 'Giriş yapan kullanıcı yanıtını sonradan güncelleyebilir.', st.allowEditResponse, function (v) { st.allowEditResponse = v; }),
            h('div', { class: 'two section-gap' },
              h('div', { class: 'field' }, h('label', { text: 'Maksimum yanıt kotası (isteğe bağlı)' }), maxInp),
              h('div', { class: 'field' }, h('label', { text: 'Otomatik kapanış tarihi (isteğe bağlı)' }), closeInp))),
          h('div', { class: 'gform-card' },
            h('h3', { text: 'Sunum ve Görünüm' }),
            settingSwitch('İlerleme çubuğunu göster', 'Çok bölümlü formlarda alt kısımda ilerleme göstergesi.', st.showProgressBar, function (v) { st.showProgressBar = v; }),
            settingSwitch('Soru sırasını karıştır', 'Her katılımcıya sorular rastgele sırada görünür.', st.shuffleQuestions, function (v) { st.shuffleQuestions = v; }),
            s.access.admin ? settingSwitch('Formlar listesinde üste sabitle', 'Bu form listede her zaman en üstte görünür.', model.pinned, function (v) { model.pinned = v; }) : null,
            h('div', { class: 'field section-gap' }, h('label', { text: 'Tema vurgu rengi' }), accentDots),
            h('div', { class: 'field' }, h('label', { text: 'Üst kapak görseli (isteğe bağlı)' }), coverInp),
            h('div', { class: 'field' }, h('label', { text: 'Onay mesajı (gönderim sonrası)' }), confInp)),
          model.id ? h('div', { class: 'gform-card' },
            h('div', { class: 'toolbar' },
              h('div', null, h('b', { text: 'Formu Sil' }), h('div', { class: 'muted small', text: 'Form ve tüm yanıtları kalıcı olarak silinir.' })),
              h('button', {
                type: 'button',
                class: 'btn danger',
                text: 'Formu Kalıcı Olarak Sil',
                onclick: function () {
                  if (!confirm('Bu form ve tüm yanıtları kalıcı olarak silinsin mi?')) return;
                  ctx.api('DELETE', '/formlar/' + model.id).then(function () {
                    ctx.toast('Form silindi.', 'ok');
                    ctx.go('/formlar');
                  }).catch(function (e) { ctx.toast(e.message, 'bad'); });
                },
              }))) : null);

        bodyWrap.appendChild(wrap);
      }

      function switchTab(next) {
        activeTab = next;
        renderTab();
      }

      function renderTab() {
        tabQBtn.classList.toggle('active', activeTab === 'questions');
        tabRBtn.classList.toggle('active', activeTab === 'responses');
        tabSBtn.classList.toggle('active', activeTab === 'settings');
        if (activeTab === 'questions') renderQuestionsTab();
        else if (activeTab === 'responses') renderResponsesTab();
        else renderSettingsTab();
      }

      root.appendChild(headerEl);
      root.appendChild(bodyWrap);
      renderTab();
      return root;
    });
  }

  // ═════════════════════════════════════════════════════════════════════════
  // 3. GOOGLE FORMS TARZI DOLDURMA SAYFASI (/formlar/:id)
  // ═════════════════════════════════════════════════════════════════════════
  function splitIntoSections(questions, shuffle) {
    var sections = [{ title: '', description: '', items: [] }];
    (questions || []).forEach(function (q) {
      if (q.type === 'section') {
        sections.push({ title: q.title, description: q.description, items: [] });
      } else {
        sections[sections.length - 1].items.push(q);
      }
    });
    if (shuffle) {
      sections.forEach(function (sec) {
        var answerable = sec.items.filter(function (x) { return !NON_ANSWERABLE[x.type]; });
        for (var i = answerable.length - 1; i > 0; i--) {
          var j = Math.floor(Math.random() * (i + 1));
          var tmp = answerable[i]; answerable[i] = answerable[j]; answerable[j] = tmp;
        }
        var ai = 0;
        sec.items = sec.items.map(function (x) { return NON_ANSWERABLE[x.type] ? x : answerable[ai++]; });
      });
    }
    return sections.filter(function (sec, i) { return i === 0 || sec.items.length || sec.title; });
  }

  function buildFormFiller(form, ctx, opts) {
    opts = opts || {};
    var isPreview = !!opts.isPreview;
    var root = h('div', { class: 'gform-root gform-fill-wrap gform-accent-' + (form.accent || 'grad') });
    var settings = form.settings || {};
    var answers = form.myResponse && form.myResponse.answers ? JSON.parse(JSON.stringify(form.myResponse.answers)) : {};
    var sections = splitIntoSections(form.questions || [], !isPreview && settings.shuffleQuestions);
    var secIdx = 0;
    var submittedResult = null;
    var editingExisting = false;

    function render() {
      clear(root);

      // Üst Başlık Kartı
      var headCard = h('div', { class: 'gform-card header-card' },
        h('div', { class: 'gform-card-stripe' }),
        form.cover ? h('img', { class: 'gform-card-cover', src: form.cover, alt: '', referrerpolicy: 'no-referrer', onerror: function () { this.remove(); } }) : null,
        h('div', { class: 'toolbar' },
          h('div', { class: 'chips' },
            form.category ? h('span', { class: 'badge', text: form.category }) : null,
            settings.isQuiz ? h('span', { class: 'badge accent', text: '🎯 Sınav Modu' }) : null,
            isPreview ? h('span', { class: 'badge warn', text: 'Önizleme' }) : null),
          !isPreview ? h('div', { class: 'btn-row' },
            form.canEdit ? ctx.link('/formlar/' + form.id + '/yanitlar', { class: 'btn sm' }, '📊 Yanıtlar (' + (form.responseCount || 0) + ')') : null,
            form.canEdit ? ctx.link('/formlar/' + form.id + '/duzenle', { class: 'btn sm' }, '✎ Düzenle') : null,
            ctx.link('/formlar', { class: 'btn sm ghost' }, '← Formlar')) : null),
        h('h1', { text: form.title || 'Form' }),
        form.description ? h('p', { class: 'muted prewrap', text: form.description }) : null,
        h('div', { class: 'post-meta' },
          ctx.session && ctx.session.user
            ? h('span', { text: '👤 ' + ctx.session.user.name + ' olarak dolduruyorsun' })
            : h('span', { text: settings.requireLogin !== false ? '🔒 Bu form için Discord girişi gerekli' : '🌐 Giriş yapmadan doldurulabilir' }),
          h('span', { text: '·' }),
          h('span', { class: 'gform-req', text: '* Zorunlu soru' })));
      root.appendChild(headCard);

      // Kapalı form kontrolü
      if (!isPreview && form.closedReason) {
        root.appendChild(h('div', { class: 'gform-card' },
          h('h3', { text: 'Form şu an kapalı' }),
          h('p', { class: 'muted', text: form.closedReason }),
          ctx.link('/formlar', { class: 'btn primary' }, 'Formlara Dön')));
        return;
      }

      // Giriş zorunluysa ve giriş yapılmamışsa
      if (!isPreview && settings.requireLogin !== false && (!ctx.session || !ctx.session.user)) {
        root.appendChild(h('div', { class: 'gform-card' },
          h('h3', { text: 'Giriş Yapmalısın' }),
          h('p', { class: 'muted', text: 'Bu formu doldurmak için Discord hesabınla giriş yapman gerekiyor.' }),
          ctx.link('/hesap', { class: 'btn grad' }, 'Discord ile Giriş Yap')));
        return;
      }

      // Zaten doldurulmuş ve 1 yanıtla sınırlıysa (ve düzenleme moduna geçilmemişse)
      if (!isPreview && form.myResponse && settings.limitOneResponse && !editingExisting && !submittedResult) {
        root.appendChild(h('div', { class: 'gform-card' },
          h('h3', { text: 'Bu formu zaten doldurdun ✓' }),
          h('p', { class: 'muted', text: 'Gönderim tarihi: ' + ctx.fmtDate(form.myResponse.updatedAt || form.myResponse.createdAt, true) }),
          form.myResponse.score ? h('p', { class: 'badge ok', text: '🎯 Puanın: ' + form.myResponse.score.earned + ' / ' + form.myResponse.score.total }) : null,
          h('div', { class: 'btn-row section-gap' },
            settings.allowEditResponse ? h('button', { type: 'button', class: 'btn primary', text: 'Yanıtımı Düzenle', onclick: function () { editingExisting = true; render(); } }) : null,
            ctx.link('/formlar', { class: 'btn' }, 'Formlara Dön'))));
        return;
      }

      // Gönderim Sonrası Onay + Quiz Sonuç Ekranı
      if (submittedResult) {
        var confCard = h('div', { class: 'gform-card' },
          h('h2', { text: '✅ Yanıtın Kaydedildi' }),
          h('p', { class: 'prewrap', text: submittedResult.confirmationMessage }),
          submittedResult.score ? h('div', { class: 'gform-subpanel' },
            h('div', { class: 'gform-subpanel-head' }, h('span', { text: '🎯 Sınav Sonucun' })),
            h('h2', { text: submittedResult.score.earned + ' / ' + submittedResult.score.total + ' Puan' })) : null,
          h('div', { class: 'btn-row section-gap' },
            !isPreview && settings.allowEditResponse && ctx.session.user ? h('button', { type: 'button', class: 'btn', text: 'Yanıtımı Düzenle', onclick: function () { submittedResult = null; editingExisting = true; render(); } }) : null,
            !settings.limitOneResponse ? h('button', { type: 'button', class: 'btn', text: 'Yeni Yanıt Gönder', onclick: function () { answers = {}; secIdx = 0; submittedResult = null; render(); } }) : null,
            !isPreview ? ctx.link('/formlar', { class: 'btn primary' }, 'Formlara Dön') : null));
        root.appendChild(confCard);

        if (submittedResult.grading) {
          (form.questions || []).forEach(function (q) {
            var g = submittedResult.grading[q.id];
            if (!g) return;
            root.appendChild(h('div', { class: 'gform-card' },
              h('div', { class: 'toolbar' },
                h('b', { text: q.title }),
                h('span', { class: 'badge ' + (g.correct ? 'ok' : 'bad'), text: (g.correct ? '✓ Doğru' : '✕ Yanlış') + ' · ' + g.points + '/' + g.maxPoints })),
              h('div', { class: 'small muted', text: 'Senin cevabın: ' + formatAnswerDisplay(answers[q.id]) }),
              !g.correct ? h('div', { class: 'small', text: 'Doğru cevap: ' + g.correctAnswers.join(', ') }) : null,
              g.feedback ? h('p', { class: 'small muted section-gap', text: '💡 ' + g.feedback }) : null));
          });
        }
        return;
      }

      // Aktif Bölüm
      var sec = sections[secIdx] || { title: '', description: '', items: [] };
      if (sec.title) {
        root.appendChild(h('div', { class: 'gform-card section-card' },
          h('span', { class: 'gform-section-pill', text: 'Bölüm ' + (secIdx + 1) + ' / ' + sections.length }),
          h('h2', { text: sec.title }),
          sec.description ? h('p', { class: 'muted prewrap', text: sec.description }) : null));
      }

      sec.items.forEach(function (q) {
        root.appendChild(renderFillQuestionCard(q));
      });

      // İlerleme çubuğu + Gezinme / Gönder butonları
      var progEl = null;
      if (settings.showProgressBar && sections.length > 1) {
        var fillBar = h('div', { class: 'gform-progress-fill' });
        fillBar.style.width = Math.round(((secIdx + 1) / sections.length) * 100) + '%';
        progEl = h('div', { class: 'gform-progress-box' },
          h('div', { class: 'gform-progress-track' }, fillBar),
          h('span', { class: 'small muted', text: 'Sayfa ' + (secIdx + 1) + ' / ' + sections.length }));
      }

      var isLast = secIdx >= sections.length - 1;
      var submitBtn = h('button', {
        type: 'button',
        class: 'btn grad',
        text: isLast ? (editingExisting ? 'Yanıtı Güncelle' : 'Gönder') : 'İleri →',
        onclick: function () {
          if (!validateSection(sec)) return;
          if (!isLast) {
            secIdx++;
            render();
            root.scrollIntoView({ behavior: 'smooth', block: 'start' });
            return;
          }
          if (isPreview) {
            submittedResult = { confirmationMessage: settings.confirmationMessage || 'Önizleme gönderimi başarılı!', score: null, grading: null };
            render();
            return;
          }
          submitBtn.disabled = true;
          ctx.api('POST', '/formlar/' + encodeURIComponent(form.id) + '/gonder', { answers: answers })
            .then(function (r) {
              submittedResult = r;
              if (!r.updated) form.responseCount = (form.responseCount || 0) + 1;
              ctx.toast('Form gönderildi!', 'ok');
              render();
              root.scrollIntoView({ behavior: 'smooth', block: 'start' });
            })
            .catch(function (err) {
              ctx.toast(err.message, 'bad');
              submitBtn.disabled = false;
            });
        },
      });

      root.appendChild(h('div', { class: 'gform-fill-actions' },
        h('div', { class: 'btn-row' },
          secIdx > 0 ? h('button', { type: 'button', class: 'btn', text: '← Geri', onclick: function () { secIdx--; render(); root.scrollIntoView({ behavior: 'smooth', block: 'start' }); } }) : null,
          submitBtn),
        h('button', {
          type: 'button',
          class: 'btn sm ghost',
          text: 'Formu Temizle',
          onclick: function () {
            if (!confirm('Yazdığın tüm yanıtlar temizlensin mi?')) return;
            answers = {};
            render();
          },
        })));
      if (progEl) root.appendChild(progEl);
    }

    function validateSection(sec) {
      var firstBad = null;
      root.querySelectorAll('.gform-card.has-error').forEach(function (c) { c.classList.remove('has-error'); });
      root.querySelectorAll('.gform-err-msg').forEach(function (e) { e.remove(); });

      function flag(qid, msg) {
        var card = root.querySelector('[data-fqid="' + qid + '"]');
        if (card) {
          card.classList.add('has-error');
          card.appendChild(h('div', { class: 'gform-err-msg', text: '⚠ ' + msg }));
          if (!firstBad) firstBad = card;
        }
      }

      sec.items.forEach(function (q) {
        if (NON_ANSWERABLE[q.type]) return;
        var v = answers[q.id];
        var empty = v === undefined || v === null || v === '' || (Array.isArray(v) && !v.length);
        if (q.type === 'multiple_choice_grid' || q.type === 'checkbox_grid') {
          if (q.required) {
            var missing = (q.rows || []).some(function (row) {
              var rv = v && v[row];
              return !rv || (Array.isArray(rv) && !rv.length);
            });
            if (missing) flag(q.id, 'Her satır için en az bir seçim yapmalısın.');
          }
          return;
        }
        if (q.required && empty) {
          flag(q.id, 'Bu soru zorunludur.');
          return;
        }
        if (!empty && (q.type === 'short_text' || q.type === 'paragraph')) {
          var sv = String(v);
          if (q.validation === 'email' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(sv)) flag(q.id, 'Geçerli bir e-posta adresi gir.');
          else if (q.validation === 'number' && !/^-?\d+(?:[.,]\d+)?$/.test(sv)) flag(q.id, 'Geçerli bir sayı gir.');
          else if (q.validation === 'url' && !/^https?:\/\/\S+/.test(sv)) flag(q.id, 'Geçerli bir bağlantı (https://…) gir.');
          else if (q.validation === 'minlen' && sv.length < (q.validationValue || 1)) flag(q.id, 'En az ' + q.validationValue + ' karakter yazmalısın.');
          else if (q.validation === 'maxlen' && sv.length > (q.validationValue || 5000)) flag(q.id, 'En fazla ' + q.validationValue + ' karakter yazabilirsin.');
        }
      });

      if (firstBad) {
        firstBad.scrollIntoView({ behavior: 'smooth', block: 'center' });
        ctx.toast('Lütfen zorunlu veya hatalı alanları kontrol et.', 'bad');
        return false;
      }
      return true;
    }

    function renderFillQuestionCard(q) {
      var card = h('div', { class: 'gform-card', 'data-fqid': q.id });

      if (q.type === 'title_desc') {
        card.appendChild(h('h3', { text: q.title }));
        if (q.description) card.appendChild(h('p', { class: 'muted prewrap', text: q.description }));
        return card;
      }
      if (q.type === 'image') {
        if (q.title) card.appendChild(h('h3', { text: q.title }));
        if (q.image) card.appendChild(h('img', { class: 'gform-q-img', src: q.image, alt: q.title || '', referrerpolicy: 'no-referrer' }));
        if (q.description) card.appendChild(h('p', { class: 'muted small', text: q.description }));
        return card;
      }
      if (q.type === 'video') {
        if (q.title) card.appendChild(h('h3', { text: q.title }));
        var vb = q.video && ctx.videoBox ? ctx.videoBox(q.video) : null;
        if (vb) card.appendChild(vb);
        if (q.description) card.appendChild(h('p', { class: 'muted small section-gap', text: q.description }));
        return card;
      }

      var head = h('div', { class: 'gform-q-heading' },
        q.title,
        q.required ? h('span', { class: 'gform-req', text: '*' }) : null,
        settings.isQuiz && q.points > 0 ? h('span', { class: 'badge small', text: ' · ' + q.points + ' puan' }) : null);
      card.appendChild(head);
      if (q.description) card.appendChild(h('p', { class: 'gform-q-desc', text: q.description }));
      if (q.image) card.appendChild(h('img', { class: 'gform-q-img', src: q.image, alt: '', referrerpolicy: 'no-referrer' }));

      if (q.type === 'short_text') {
        var inp = h('input', {
          class: 'input',
          type: q.validation === 'email' ? 'email' : q.validation === 'url' ? 'url' : 'text',
          maxlength: '500',
          value: answers[q.id] || '',
          placeholder: 'Yanıtınız…',
          oninput: function () { answers[q.id] = inp.value; },
        });
        card.appendChild(inp);
      } else if (q.type === 'paragraph') {
        var ta = h('textarea', {
          class: 'input',
          maxlength: '5000',
          value: answers[q.id] || '',
          placeholder: 'Uzun yanıtınız…',
          oninput: function () { answers[q.id] = ta.value; },
        });
        card.appendChild(ta);
      } else if (q.type === 'dropdown') {
        var sel = h('select', { class: 'input', onchange: function () { answers[q.id] = sel.value; } },
          h('option', { value: '', text: 'Seçiniz…' }),
          (q.options || []).map(function (opt) { return h('option', { value: opt, text: opt, selected: answers[q.id] === opt }); }));
        card.appendChild(sel);
      } else if (q.type === 'multiple_choice') {
        var list = h('div', { class: 'gform-choice-list' });
        var isCustom = answers[q.id] && (q.options || []).indexOf(answers[q.id]) < 0;
        var otherInp = h('input', { class: 'gform-opt-inp', type: 'text', placeholder: 'Diğer yanıtınız…', value: isCustom ? answers[q.id] : '' });
        function refreshMc() {
          list.querySelectorAll('.gform-choice').forEach(function (row) {
            var r = row.querySelector('input[type="radio"]');
            row.classList.toggle('checked', !!(r && r.checked));
          });
        }
        (q.options || []).forEach(function (opt) {
          var rad = h('input', {
            type: 'radio',
            name: 'fq_' + q.id,
            checked: answers[q.id] === opt,
            onchange: function () { answers[q.id] = opt; refreshMc(); },
          });
          list.appendChild(h('label', { class: 'gform-choice' + (rad.checked ? ' checked' : '') }, rad, h('span', { text: opt })));
        });
        if (q.allowOther) {
          var radO = h('input', {
            type: 'radio',
            name: 'fq_' + q.id,
            checked: isCustom,
            onchange: function () { answers[q.id] = otherInp.value.trim(); otherInp.focus(); refreshMc(); },
          });
          otherInp.addEventListener('input', function () { radO.checked = true; answers[q.id] = otherInp.value.trim(); refreshMc(); });
          list.appendChild(h('label', { class: 'gform-choice' + (isCustom ? ' checked' : '') }, radO, h('span', { text: 'Diğer:' }), otherInp));
        }
        card.appendChild(list);
      } else if (q.type === 'checkboxes') {
        var picked = Array.isArray(answers[q.id]) ? answers[q.id].slice() : [];
        var cList = h('div', { class: 'gform-choice-list' });
        var knownSet = {};
        (q.options || []).forEach(function (o) { knownSet[o] = true; });
        var customVal = picked.filter(function (x) { return !knownSet[x]; })[0] || '';
        var otherCbInp = h('input', { class: 'gform-opt-inp', type: 'text', placeholder: 'Diğer…', value: customVal });

        function syncCb() {
          var out = [];
          cList.querySelectorAll('input[data-opt]').forEach(function (cb) {
            cb.closest('.gform-choice').classList.toggle('checked', cb.checked);
            if (cb.checked) out.push(cb.getAttribute('data-opt'));
          });
          if (q.allowOther && cbOther && cbOther.checked && otherCbInp.value.trim()) {
            out.push(otherCbInp.value.trim());
          }
          answers[q.id] = out;
        }
        (q.options || []).forEach(function (opt) {
          var cb = h('input', { type: 'checkbox', 'data-opt': opt, checked: picked.indexOf(opt) >= 0, onchange: syncCb });
          cList.appendChild(h('label', { class: 'gform-choice' + (cb.checked ? ' checked' : '') }, cb, h('span', { text: opt })));
        });
        var cbOther = null;
        if (q.allowOther) {
          cbOther = h('input', { type: 'checkbox', checked: !!customVal, onchange: syncCb });
          otherCbInp.addEventListener('input', function () { cbOther.checked = !!otherCbInp.value.trim(); syncCb(); });
          cList.appendChild(h('label', { class: 'gform-choice' + (customVal ? ' checked' : '') }, cbOther, h('span', { text: 'Diğer:' }), otherCbInp));
        }
        card.appendChild(cList);
      } else if (q.type === 'linear_scale') {
        var items = h('div', { class: 'gform-scale-items' });
        for (var n = q.scaleMin; n <= q.scaleMax; n++) {
          (function (val) {
            var rad = h('input', {
              type: 'radio',
              name: 'fq_' + q.id,
              checked: answers[q.id] === val,
              onchange: function () {
                answers[q.id] = val;
                items.querySelectorAll('.gform-scale-item').forEach(function (it) {
                  it.classList.toggle('active', it.getAttribute('data-v') === String(val));
                });
              },
            });
            items.appendChild(h('label', { class: 'gform-scale-item' + (answers[q.id] === val ? ' active' : ''), 'data-v': String(val) },
              h('span', { class: 'small', text: String(val) }), rad));
          })(n);
        }
        card.appendChild(h('div', { class: 'gform-scale-wrap' },
          q.scaleMinLabel ? h('span', { class: 'gform-scale-end', text: q.scaleMinLabel }) : null,
          items,
          q.scaleMaxLabel ? h('span', { class: 'gform-scale-end', text: q.scaleMaxLabel }) : null));
      } else if (q.type === 'rating') {
        var sym = RATING_SYMBOLS[q.ratingIcon] || '⭐';
        var rRow = h('div', { class: 'gform-rating-row' });
        function drawRating() {
          clear(rRow);
          var cur = Number(answers[q.id] || 0);
          for (var i = 1; i <= (q.ratingMax || 5); i++) {
            (function (val) {
              rRow.appendChild(h('button', {
                type: 'button',
                class: 'gform-rating-btn' + (val <= cur ? ' lit' : ''),
                onclick: function () { answers[q.id] = val; drawRating(); },
              }, h('span', { class: 'sym', text: sym }), h('span', { class: 'num', text: String(val) })));
            })(i);
          }
        }
        drawRating();
        card.appendChild(rRow);
      } else if (q.type === 'multiple_choice_grid' || q.type === 'checkbox_grid') {
        var isMulti = q.type === 'checkbox_grid';
        answers[q.id] = answers[q.id] && typeof answers[q.id] === 'object' ? answers[q.id] : {};
        var tbl = h('table', { class: 'gform-grid-table' });
        tbl.appendChild(h('thead', null, h('tr', null, h('th', { text: '' }), (q.cols || []).map(function (c) { return h('th', { text: c }); }))));
        var tb = h('tbody');
        (q.rows || []).forEach(function (rowLbl, rIdx) {
          var tr = h('tr', null, h('td', { text: rowLbl }));
          (q.cols || []).forEach(function (colLbl) {
            if (isMulti) {
              var arr = Array.isArray(answers[q.id][rowLbl]) ? answers[q.id][rowLbl] : [];
              var cb = h('input', {
                type: 'checkbox',
                checked: arr.indexOf(colLbl) >= 0,
                onchange: function () {
                  var cur = Array.isArray(answers[q.id][rowLbl]) ? answers[q.id][rowLbl].slice() : [];
                  var i = cur.indexOf(colLbl);
                  if (cb.checked && i < 0) cur.push(colLbl);
                  if (!cb.checked && i >= 0) cur.splice(i, 1);
                  answers[q.id][rowLbl] = cur;
                },
              });
              tr.appendChild(h('td', null, cb));
            } else {
              var rad = h('input', {
                type: 'radio',
                name: 'fq_' + q.id + '_' + rIdx,
                checked: answers[q.id][rowLbl] === colLbl,
                onchange: function () { answers[q.id][rowLbl] = colLbl; },
              });
              tr.appendChild(h('td', null, rad));
            }
          });
          tb.appendChild(tr);
        });
        tbl.appendChild(tb);
        card.appendChild(h('div', { class: 'gform-grid-scroll' }, tbl));
      } else if (q.type === 'date') {
        var dInp = h('input', { class: 'input', type: 'date', value: answers[q.id] || '', onchange: function () { answers[q.id] = dInp.value; } });
        card.appendChild(dInp);
      } else if (q.type === 'time') {
        var tInp = h('input', { class: 'input', type: 'time', value: answers[q.id] || '', onchange: function () { answers[q.id] = tInp.value; } });
        card.appendChild(tInp);
      }

      return card;
    }

    render();
    return root;
  }

  function pageFormFill(ctx, id) {
    return ctx.api('GET', '/formlar/' + encodeURIComponent(id)).then(function (form) {
      ctx.setTitle(form.title);
      return buildFormFiller(form, ctx, { isPreview: false });
    });
  }

  function adminForms(ctx) {
    return ctx.api('GET', '/formlar?tum=1').then(function (forms) {
      var grid = h('div', { class: 'gform-list-grid' });
      forms.forEach(function (f) { grid.appendChild(formCard(f, ctx)); });
      return h('div', { class: 'gform-root' },
        h('div', { class: 'toolbar' },
          h('p', { class: 'muted', text: forms.length + ' form' }),
          ctx.link('/formlar/olustur', { class: 'btn grad' }, '+ Form Ekle')),
        forms.length ? grid : h('div', { class: 'card empty', text: 'Henüz form yok.' }));
    });
  }

  window.TMTForms = {
    pageFormsList: pageFormsList,
    pageFormBuilder: pageFormBuilder,
    pageFormFill: pageFormFill,
    adminForms: adminForms,
  };
})();
