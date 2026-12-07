/* TMT sitesi — istemci uygulaması (derleme adımı yok). Tüm metinler textContent ile basılır;
   wiki içeriği önce kaçırılıp sonra güvenli bir Markdown alt kümesiyle biçimlendirilir. */
(function () {
  'use strict';

  var BASE = (document.querySelector('meta[name="tmt-base"]') || {}).content || '';
  var GUILD = (document.querySelector('meta[name="tmt-guild"]') || {}).content || '';
  var state = { session: null, content: null, stats: null };
  var timers = [];

  // ── Yardımcılar ──────────────────────────────────────────────────────────
  function h(tag, attrs) {
    var el = document.createElement(tag);
    if (attrs) {
      Object.keys(attrs).forEach(function (k) {
        var v = attrs[k];
        if (v === null || v === undefined || v === false) return;
        if (k === 'class') el.className = v;
        else if (k === 'text') el.textContent = v;
        else if (k === 'html') el.innerHTML = v; // yalnızca güvenli (kaçırılmış) içerik için
        else if (k.slice(0, 2) === 'on') el.addEventListener(k.slice(2), v);
        else if (k === 'value') el.value = v;
        else el.setAttribute(k, v === true ? '' : v);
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
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function link(path, attrs) {
    var a = h('a', Object.assign({ href: BASE + path, 'data-link': '1' }, attrs || {}));
    for (var i = 2; i < arguments.length; i++) append(a, arguments[i]);
    return a;
  }
  function fmtDate(d, withTime) {
    if (!d) return '';
    var date = new Date(d);
    var opts = { day: 'numeric', month: 'short', year: 'numeric' };
    if (withTime) { opts.hour = '2-digit'; opts.minute = '2-digit'; }
    return date.toLocaleDateString('tr-TR', opts);
  }
  function fmtNum(n) {
    if (n === null || n === undefined) return '—';
    return new Intl.NumberFormat('tr-TR', { notation: n >= 100000 ? 'compact' : 'standard', maximumFractionDigits: 1 }).format(n);
  }
  function avatarImg(url, cls) {
    return h('img', { class: 'avatar ' + (cls || ''), src: url || '/public/tmt/logo.webp', alt: '', loading: 'lazy', referrerpolicy: 'no-referrer' });
  }
  function toast(msg, kind) {
    var t = h('div', { class: 'toast ' + (kind || ''), role: 'status', text: msg });
    document.getElementById('toasts').appendChild(t);
    setTimeout(function () { t.remove(); }, 4200);
  }
  function spinner() { return h('div', { class: 'spinner', 'aria-label': 'Yükleniyor' }); }
  function setTitle(t) { document.title = t ? t + ' — TMT' : 'TMT'; }
  function youtubeId(url) {
    var m = String(url || '').match(/(?:youtube\.com\/(?:watch\?(?:.*&)?v=|embed\/|shorts\/|live\/)|youtu\.be\/)([\w-]{11})/);
    return m ? m[1] : '';
  }
  function videoBox(url) {
    var id = youtubeId(url);
    if (!id) return null;
    var box = h('div', { class: 'video', role: 'button', tabindex: '0', 'aria-label': 'Videoyu oynat' },
      h('img', { src: 'https://i.ytimg.com/vi/' + id + '/hqdefault.jpg', alt: '', loading: 'lazy' }),
      h('div', { class: 'play' }, h('span', { text: '▶' })));
    function play() {
      clear(box).appendChild(h('iframe', {
        src: 'https://www.youtube-nocookie.com/embed/' + id + '?autoplay=1&rel=0',
        title: 'YouTube videosu', allow: 'autoplay; encrypted-media; picture-in-picture', allowfullscreen: true,
      }));
    }
    box.addEventListener('click', play);
    box.addEventListener('keydown', function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); play(); } });
    return box;
  }

  function api(method, path, body) {
    var opts = { method: method, credentials: 'same-origin', headers: { Accept: 'application/json' } };
    if (body !== undefined) { opts.headers['Content-Type'] = 'application/json'; opts.body = JSON.stringify(body); }
    return fetch(BASE + '/api' + path, opts).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (data) {
        if (!r.ok) {
          var err = new Error(data.error || ('İstek başarısız (' + r.status + ')'));
          err.status = r.status; err.data = data;
          throw err;
        }
        return data;
      });
    });
  }

  // ── Güvenli Markdown alt kümesi ──────────────────────────────────────────
  function inline(s) {
    // s zaten kaçırılmış metin
    s = s.replace(/`([^`]+)`/g, '<code>$1</code>');
    s = s.replace(/!\[([^\]]*)\]\((https:\/\/[^\s)]+|\/public\/[\w\-./]+)\)/g, function (_, alt, url) {
      return '<img src="' + url + '" alt="' + alt + '" loading="lazy" referrerpolicy="no-referrer">';
    });
    s = s.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer nofollow">$1</a>');
    s = s.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
    s = s.replace(/(^|[^\w*])\*([^*\n]+)\*/g, '$1<em>$2</em>');
    s = s.replace(/(^|\s)_([^_\n]+)_(?=\s|$|[.,!?])/g, '$1<em>$2</em>');
    s = s.replace(/~~([^~]+)~~/g, '<del>$1</del>');
    return s;
  }
  function markdown(src) {
    var lines = esc(src).replace(/\r\n/g, '\n').split('\n');
    var out = [], para = [], list = null, inCode = false, code = [];
    function flushPara() { if (para.length) { out.push('<p>' + inline(para.join('<br>')) + '</p>'); para = []; } }
    function flushList() { if (list) { out.push('<' + list.type + '>' + list.items.map(function (i) { return '<li>' + inline(i) + '</li>'; }).join('') + '</' + list.type + '>'); list = null; } }
    lines.forEach(function (line) {
      if (/^```/.test(line)) {
        if (inCode) { out.push('<pre><code>' + code.join('\n') + '</code></pre>'); code = []; inCode = false; }
        else { flushPara(); flushList(); inCode = true; }
        return;
      }
      if (inCode) { code.push(line); return; }
      var t = line.trim();
      if (!t) { flushPara(); flushList(); return; }
      var m;
      if ((m = t.match(/^(#{1,3})\s+(.*)$/))) { flushPara(); flushList(); out.push('<h' + m[1].length + '>' + inline(m[2]) + '</h' + m[1].length + '>'); return; }
      if (/^(-{3,}|\*{3,})$/.test(t)) { flushPara(); flushList(); out.push('<hr>'); return; }
      if ((m = t.match(/^&gt;\s?(.*)$/))) { flushPara(); flushList(); out.push('<blockquote>' + inline(m[1]) + '</blockquote>'); return; }
      if (youtubeId(t) && /^https?:\/\/\S+$/.test(t)) { flushPara(); flushList(); out.push('<div data-yt="' + youtubeId(t) + '"></div>'); return; }
      if ((m = t.match(/^[-*]\s+(.*)$/))) { flushPara(); if (!list || list.type !== 'ul') { flushList(); list = { type: 'ul', items: [] }; } list.items.push(m[1]); return; }
      if ((m = t.match(/^\d+[.)]\s+(.*)$/))) { flushPara(); if (!list || list.type !== 'ol') { flushList(); list = { type: 'ol', items: [] }; } list.items.push(m[1]); return; }
      flushList();
      para.push(t);
    });
    if (inCode) out.push('<pre><code>' + code.join('\n') + '</code></pre>');
    flushPara(); flushList();
    return out.join('\n');
  }
  function renderMarkdown(src) {
    var box = h('div', { class: 'md', html: markdown(src) });
    box.querySelectorAll('[data-yt]').forEach(function (el) {
      var v = videoBox('https://youtu.be/' + el.getAttribute('data-yt'));
      if (v) el.replaceWith(v);
    });
    return box;
  }

  // ── Yönlendirme ──────────────────────────────────────────────────────────
  function currentPath() {
    var p = location.pathname;
    if (BASE && p.indexOf(BASE) === 0) p = p.slice(BASE.length);
    return p || '/';
  }
  function go(path, replace) {
    if (replace) history.replaceState(null, '', BASE + path);
    else history.pushState(null, '', BASE + path);
    render();
  }
  document.addEventListener('click', function (e) {
    var a = e.target.closest && e.target.closest('a[data-link]');
    if (!a || e.ctrlKey || e.metaKey || e.shiftKey || e.button !== 0) return;
    e.preventDefault();
    var href = a.getAttribute('href');
    var hash = href.indexOf('#');
    if (hash > -1 && href.slice(0, hash) === location.pathname) {
      var target = document.getElementById(href.slice(hash + 1));
      if (target) target.scrollIntoView();
      return;
    }
    history.pushState(null, '', href);
    render();
  });
  window.addEventListener('popstate', render);

  var routes = [
    [/^\/$/, pageHome],
    [/^\/wiki\/?$/, pageWiki],
    [/^\/wiki\/yaz\/?$/, function () { return pageEditor(null); }],
    [/^\/wiki\/([\w-]+)\/duzenle\/?$/, function (m) { return pageEditor(m[1]); }],
    [/^\/wiki\/([\w-]+)\/?$/, function (m) { return pagePost(m[1]); }],
    [/^\/hesap\/?$/, pageAccount],
    [/^\/profil\/(\d+)\/?$/, function (m) { return pageProfile(m[1]); }],
    [/^\/canli-destek\/?$/, pageSupport],
    [/^\/canli-destek\/([\w-]+)\/?$/, function (m) { return pageTicket(m[1]); }],
    [/^\/yonetim\/?$/, pageAdmin],
  ];

  function render() {
    timers.forEach(clearInterval); timers = [];
    var main = clear(document.getElementById('main'));
    var path = currentPath();
    renderHeader(path);
    for (var i = 0; i < routes.length; i++) {
      var m = path.match(routes[i][0]);
      if (m) {
        var res = routes[i][1](m);
        if (res && typeof res.then === 'function') {
          main.appendChild(spinner());
          res.then(function (node) { clear(main); append(main, node); }).catch(function (err) {
            clear(main); append(main, errorBox(err));
          });
        } else append(main, res);
        window.scrollTo(0, 0);
        return;
      }
    }
    setTitle('Bulunamadı');
    append(main, h('div', { class: 'wrap empty' }, h('h2', { text: 'Sayfa bulunamadı' }), link('/', { class: 'btn' }, 'Ana Sayfaya Dön')));
  }
  function errorBox(err) {
    return h('div', { class: 'wrap empty' },
      h('h2', { text: err.status === 404 ? 'Bulunamadı' : 'Bir sorun oluştu' }),
      h('p', { class: 'muted', text: err.message }),
      link('/', { class: 'btn' }, 'Ana Sayfaya Dön'));
  }

  // ── Üst bar ve alt bilgi ─────────────────────────────────────────────────
  function toggleTheme() {
    var next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
    document.documentElement.dataset.theme = next;
    try { localStorage.setItem('tmt-theme', next); } catch (e) { /* önemsiz */ }
  }
  function renderHeader(path) {
    var s = state.session || {};
    var nav = h('nav', { class: 'nav', id: 'nav', 'aria-label': 'Ana menü' },
      navLink('/', 'Ana Sayfa', path === '/'),
      navLink('/wiki', 'Wiki', path.indexOf('/wiki') === 0),
      navLink('/canli-destek', 'Canlı Destek', path.indexOf('/canli-destek') === 0),
      s.access && s.access.admin ? navLink('/yonetim', 'Yönetim', path.indexOf('/yonetim') === 0) : null,
      h('button', { class: 'btn ghost icon', type: 'button', title: 'Temayı değiştir', 'aria-label': 'Temayı değiştir', onclick: toggleTheme, text: '◐' }),
      s.user
        ? link('/hesap', { class: 'user-chip' }, avatarImg(s.user.avatar), h('span', { text: s.user.name }))
        : link('/hesap', { class: 'btn primary sm' }, 'Giriş Yap'));
    var bar = clear(document.getElementById('topbar'));
    bar.appendChild(h('div', { class: 'wrap' },
      link('/', { class: 'brand', 'aria-label': 'TMT ana sayfa' }, h('img', { src: '/public/tmt/logo.webp', alt: '' }), h('span', { text: 'TMT' })),
      h('button', { class: 'btn menu-btn sm', type: 'button', 'aria-controls': 'nav', text: 'Menü ☰', onclick: function () { nav.classList.toggle('open'); } }),
      nav));
  }
  function navLink(path, label, active) {
    return link(path, { class: 'navlink' + (active ? ' active' : '') }, label);
  }

  var SOCIAL_LABEL = { discord: 'Discord', youtube: 'YouTube', instagram: 'Instagram', tiktok: 'TikTok', roblox: 'Roblox', x: 'X (Twitter)', twitch: 'Twitch', link: 'Bağlantı' };
  var SOCIAL_ICON = { discord: '💬', youtube: '▶', instagram: '📷', tiktok: '♪', roblox: '◆', x: '𝕏', twitch: '🎮', link: '🔗' };
  function renderFooter() {
    var c = state.content || {};
    var f = clear(document.getElementById('footer'));
    f.appendChild(h('div', { class: 'wrap' },
      h('div', null,
        h('div', { class: 'brand' }, h('img', { src: '/public/tmt/logo.webp', alt: '' }), h('span', { text: 'TMT' })),
        h('p', { class: 'muted small', text: c.footerText || '' }),
        h('div', { class: 'footer-links' }, link('/wiki', null, 'Wiki'), link('/canli-destek', null, 'Canlı Destek'), link('/hesap', null, 'Hesabım'))),
      h('div', null,
        h('p', { class: 'small muted', text: 'Bizi takip edin' }),
        h('div', { class: 'socials' }, (c.socials || []).map(function (s) {
          return h('a', { class: 'social', href: s.url, target: '_blank', rel: 'noopener noreferrer' },
            h('span', { 'aria-hidden': 'true', text: SOCIAL_ICON[s.type] || '🔗' }), s.label || SOCIAL_LABEL[s.type] || 'Bağlantı');
        })))));
  }

  // ── Ana sayfa ────────────────────────────────────────────────────────────
  var PROJECT_STATUS = { devam: ['Devam Eden Proje', 'accent'], yakinda: ['Çok Yakında', 'warn'], tamamlandi: ['Tamamlanan Proje', 'ok'], iptal: ['İptal Edilmiş Proje', 'bad'] };

  function pageHome() {
    setTitle('');
    var c = state.content;
    var hero = c.hero || {};
    var wrap = h('div');
    if (c.announcement && c.announcement.enabled && c.announcement.text) {
      wrap.appendChild(h('div', { class: 'announce' }, c.announcement.url
        ? h('a', { href: c.announcement.url, target: '_blank', rel: 'noopener noreferrer', text: c.announcement.text })
        : c.announcement.text));
    }
    wrap.appendChild(h('section', { class: 'hero' }, h('div', { class: 'wrap' },
      h('div', null,
        hero.badge ? h('span', { class: 'eyebrow', text: hero.badge }) : null,
        h('h1', { text: hero.title }),
        h('p', { class: 'lead', text: hero.subtitle }),
        h('div', { class: 'btn-row' },
          c.discordInvite ? h('a', { class: 'btn grad', href: c.discordInvite, target: '_blank', rel: 'noopener noreferrer', text: "Discord'a Katıl" }) : null,
          h('a', { class: 'btn', href: '#hakkimizda', text: 'Hakkımızda' }),
          (c.projects || []).length ? h('a', { class: 'btn', href: '#projeler', text: 'Projelerimiz' }) : null,
          hero.trailerUrl ? h('a', { class: 'btn ghost', href: hero.trailerUrl, target: '_blank', rel: 'noopener noreferrer', text: '▶ Fragman' }) : null)),
      h('img', { class: 'hero-img', src: hero.image, alt: 'TMT', width: '560', height: '560' }))));

    var about = c.about || {};
    if (about.title || about.body) {
      wrap.appendChild(h('section', { class: 'section', id: 'hakkimizda' }, h('div', { class: 'wrap' },
        h('div', { class: 'section-head' }, h('div', null, h('span', { class: 'eyebrow', text: 'Hakkımızda' }), h('h2', { text: about.title || 'Hakkımızda' }))),
        h('div', { class: 'about' },
          h('div', { class: 'card' },
            about.year ? h('div', null, h('div', { class: 'year grad-text', text: about.year }), h('p', { class: 'muted', text: 'Başlangıç' })) : null,
            h('img', { src: '/public/tmt/logo.webp', alt: '', class: 'about-logo', loading: 'lazy' })),
          h('div', { class: 'card pad-lg' }, renderMarkdown(about.body || ''))),
        (about.highlights || []).length ? h('div', { class: 'grid c3', id: 'highlights' }, about.highlights.map(function (x) {
          return h('div', { class: 'card highlight' }, h('h3', { text: x.title }), h('p', { class: 'muted', text: x.text }));
        })) : null)));
      var hl = wrap.querySelector('#highlights'); if (hl) hl.classList.add('section-gap');
    }

    var statsGrid = h('div', { class: 'grid c4' }, spinner());
    wrap.appendChild(h('section', { class: 'section', id: 'istatistik' }, h('div', { class: 'wrap' },
      h('div', { class: 'section-head' }, h('div', null, h('span', { class: 'eyebrow', text: 'Topluluk' }), h('h2', { text: 'Topluluğumuzun İstatistikleri' }))),
      statsGrid)));

    var gamesWrap = null;
    if ((c.games || []).length) {
      gamesWrap = h('div', { class: 'grid c3' });
      wrap.appendChild(h('section', { class: 'section', id: 'oyunlarimiz' }, h('div', { class: 'wrap' },
        h('div', { class: 'section-head' }, h('div', null, h('span', { class: 'eyebrow', text: 'Roblox' }), h('h2', { text: 'Oyunlarımız' }))),
        gamesWrap)));
    }

    if ((c.projects || []).length) {
      wrap.appendChild(h('section', { class: 'section', id: 'projeler' }, h('div', { class: 'wrap' },
        h('div', { class: 'section-head' }, h('div', null, h('span', { class: 'eyebrow', text: 'Geliştirme' }), h('h2', { text: 'Projelerimiz' }))),
        h('div', { class: 'grid c2' }, c.projects.map(function (p) {
          var st = PROJECT_STATUS[p.status] || PROJECT_STATUS.devam;
          return h('article', { class: 'card project' },
            p.video ? videoBox(p.video) : (p.image ? h('img', { class: 'cover', src: p.image, alt: '', loading: 'lazy' }) : null),
            h('div', { class: 'badge ' + st[1], text: st[0] }),
            h('h3', { text: p.title }),
            h('p', { class: 'muted prewrap', text: p.description }));
        })))));
    }

    if ((c.videos || []).length) {
      wrap.appendChild(h('section', { class: 'section', id: 'videolar' }, h('div', { class: 'wrap' },
        h('div', { class: 'section-head' }, h('div', null, h('span', { class: 'eyebrow', text: 'YouTube' }), h('h2', { text: 'Videolarımız' }))),
        h('div', { class: 'grid c3' }, c.videos.map(function (v) {
          return h('div', null, videoBox(v.url), h('div', { class: 'video-title', text: v.title }));
        })))));
    }

    loadStats().then(function (s) {
      clear(statsGrid);
      var items = [
        ['Discord Üyesi', s.discordMembers], ['Çevrimiçi', s.discordOnline],
        ['Roblox Grup Üyesi', s.groupMembers], ['Anlık Oyuncu', s.playing], ['Toplam Ziyaret', s.visits],
      ].filter(function (x) { return x[1] !== null && x[1] !== undefined; });
      if (!items.length) items = [['Discord Üyesi', null]];
      items.forEach(function (x) {
        statsGrid.appendChild(h('div', { class: 'card stat' }, h('div', { class: 'num', text: fmtNum(x[1]) }), h('div', { class: 'lbl', text: x[0] })));
      });
      if (gamesWrap) renderGames(gamesWrap, s);
    }).catch(function () { clear(statsGrid).appendChild(h('p', { class: 'muted', text: 'İstatistikler şu an alınamıyor.' })); if (gamesWrap) renderGames(gamesWrap, {}); });
    return wrap;
  }

  function renderGames(el, stats) {
    clear(el);
    state.content.games.forEach(function (g) {
      var gs = (stats.games || {})[g.placeId] || {};
      var url = g.url || (g.placeId ? 'https://www.roblox.com/games/' + g.placeId : '');
      el.appendChild(h('article', { class: 'card game' },
        g.image ? h('img', { class: 'cover', src: g.image, alt: '', loading: 'lazy' }) : null,
        h('h3', { text: g.title }),
        h('p', { class: 'muted clamp', text: g.description }),
        g.placeId ? h('div', { class: 'meta' },
          h('div', null, h('b', { text: fmtNum(gs.playing) }), h('span', { class: 'muted small', text: 'Anlık Oyuncu' })),
          h('div', null, h('b', { text: fmtNum(gs.visits) }), h('span', { class: 'muted small', text: 'Toplam Ziyaret' }))) : null,
        url ? h('a', { class: 'btn primary', href: url, target: '_blank', rel: 'noopener noreferrer', text: "Roblox'ta Oyna" }) : null));
    });
  }

  function loadStats() {
    if (state.stats) return Promise.resolve(state.stats);
    return api('GET', '/istatistik').then(function (s) { state.stats = s; return s; });
  }

  // ── Wiki ─────────────────────────────────────────────────────────────────
  function pageWiki() {
    setTitle('Wiki');
    var s = state.session;
    var params = new URLSearchParams(location.search);
    var kategori = params.get('kategori') || '';
    var q = params.get('q') || '';
    var listBox = h('div', { class: 'card' }, spinner());
    var search = h('input', { class: 'input search', type: 'search', placeholder: 'Başlık veya özet ara…', value: q, 'aria-label': 'Wiki ara', maxlength: '60' });
    var t;
    search.addEventListener('input', function () {
      clearTimeout(t);
      t = setTimeout(function () { q = search.value.trim(); load(); }, 300);
    });
    var cats = ['', '__yok'].concat(state.content.wikiCategories || []);
    var chipBox = h('div', { class: 'chips' });
    function renderChips() {
      clear(chipBox);
      cats.forEach(function (c) {
        chipBox.appendChild(h('button', {
          type: 'button', class: 'chip' + (c === kategori ? ' active' : ''),
          text: c === '' ? 'Tüm Kategoriler' : c === '__yok' ? 'Kategorisiz' : c,
          onclick: function () { kategori = c; renderChips(); load(); },
        }));
      });
    }
    function load() {
      var qs = new URLSearchParams();
      if (kategori) qs.set('kategori', kategori);
      if (q) qs.set('q', q);
      history.replaceState(null, '', BASE + '/wiki' + (qs.toString() ? '?' + qs : ''));
      clear(listBox).appendChild(spinner());
      api('GET', '/wiki?' + qs).then(function (posts) {
        clear(listBox);
        if (!posts.length) { listBox.appendChild(h('div', { class: 'empty', text: 'Bu aramaya uygun yazı yok.' })); return; }
        posts.forEach(function (p) { listBox.appendChild(postRow(p)); });
      }).catch(function (e) { clear(listBox).appendChild(h('div', { class: 'empty', text: e.message })); });
    }
    renderChips();
    load();
    return h('div', { class: 'wrap' },
      h('div', { class: 'page-head toolbar' },
        h('h1', { text: 'Wiki' }),
        s.access.writer ? h('div', { class: 'btn-row' },
          h('button', { class: 'btn', type: 'button', text: 'Yazılarım', onclick: function () { myPosts(listBox); } }),
          link('/wiki/yaz', { class: 'btn grad' }, '+ Yeni Yazı')) : null),
      h('div', { class: 'toolbar' }, chipBox, search),
      listBox);
  }
  function myPosts(listBox) {
    clear(listBox).appendChild(spinner());
    api('GET', '/wiki?benim=1').then(function (posts) {
      clear(listBox);
      listBox.appendChild(h('p', { class: 'muted small', text: 'Yazılarım (taslaklar dahil)' }));
      if (!posts.length) listBox.appendChild(h('div', { class: 'empty', text: 'Henüz yazın yok.' }));
      posts.forEach(function (p) { listBox.appendChild(postRow(p)); });
    }).catch(function (e) { toast(e.message, 'bad'); });
  }
  function postRow(p) {
    return h('div', { class: 'post-row' },
      h('div', { class: 'ico', 'aria-hidden': 'true', text: p.pinned ? '📌' : '📄' }),
      h('div', null,
        h('div', { class: 'chips' },
          p.category ? h('span', { class: 'badge', text: p.category }) : null,
          p.status === 'draft' ? h('span', { class: 'badge warn', text: 'Taslak' }) : null),
        h('h3', null, link('/wiki/' + p.id, null, p.title)),
        p.summary ? h('p', { class: 'muted', text: p.summary }) : null,
        h('div', { class: 'post-meta' },
          link('/profil/' + p.authorId, null, p.authorName), h('span', { text: '·' }),
          h('span', { text: fmtDate(p.updatedAt) }), h('span', { text: '·' }),
          h('span', { text: '💬 ' + (p.commentCount || 0) }))),
      link('/wiki/' + p.id, { class: 'go' }, 'Yazıyı Oku →'));
  }

  function pagePost(id) {
    return api('GET', '/wiki/' + encodeURIComponent(id)).then(function (p) {
      setTitle(p.title);
      var s = state.session;
      var comments = h('div');
      function renderComments() {
        clear(comments);
        if (!p.comments.length) comments.appendChild(h('p', { class: 'muted', text: 'Henüz yorum yok. İlk yorumu sen yaz!' }));
        p.comments.forEach(function (c) {
          comments.appendChild(h('div', { class: 'comment' },
            link('/profil/' + c.userId, null, avatarImg(c.avatar, 'md')),
            h('div', { class: 'body' },
              h('div', { class: 'head' }, link('/profil/' + c.userId, null, h('b', { text: c.userName })), h('span', { class: 'muted small', text: fmtDate(c.createdAt, true) })),
              h('div', { class: 'text', text: c.text }),
              h('div', { class: 'btn-row' },
                s.user ? h('button', { class: 'linkish', type: 'button', text: 'Bildir', onclick: function () { report('comment', c.id, p.id); } }) : null,
                c.canDelete ? h('button', { class: 'linkish', type: 'button', text: 'Sil', onclick: function () {
                  if (!confirm('Yorum silinsin mi?')) return;
                  api('DELETE', '/yorum/' + c.id).then(function () { p.comments = p.comments.filter(function (x) { return x.id !== c.id; }); renderComments(); });
                } }) : null))));
        });
      }
      renderComments();
      var form = null;
      if (s.user) {
        var ta = h('textarea', { class: 'input', maxlength: '1000', placeholder: 'Yorumunu yaz…', 'aria-label': 'Yorum' });
        var btn = h('button', { class: 'btn primary', type: 'submit', text: 'Gönder' });
        form = h('form', { class: 'field', onsubmit: function (e) {
          e.preventDefault();
          var text = ta.value.trim();
          if (text.length < 2) return toast('Yorum çok kısa.', 'bad');
          btn.disabled = true;
          api('POST', '/wiki/' + p.id + '/yorum', { text: text }).then(function () {
            ta.value = '';
            return api('GET', '/wiki/' + p.id);
          }).then(function (np) { p.comments = np.comments; renderComments(); toast('Yorumun eklendi.', 'ok'); })
            .catch(function (err) { toast(err.message, 'bad'); })
            .then(function () { btn.disabled = false; });
        } }, ta, h('div', { class: 'btn-row' }, btn));
      } else {
        form = h('div', { class: 'card' }, h('p', { class: 'muted', text: 'Yorum yapmak için hesabına giriş yap.' }), link('/hesap', { class: 'btn primary' }, 'Giriş Yap'));
      }

      return h('div', { class: 'wrap' },
        h('div', { class: 'page-head toolbar' }, h('h1', { text: p.title }), link('/wiki', { class: 'btn' }, '← Wiki’ye Dön')),
        h('div', { class: 'post-layout' },
          h('aside', { class: 'card' },
            h('h3', { text: 'Yazı Bilgileri' }),
            h('div', { class: 'chips' },
              p.category ? h('span', { class: 'badge', text: p.category }) : null,
              p.status === 'draft' ? h('span', { class: 'badge warn', text: 'Taslak' }) : null),
            p.summary ? h('p', { class: 'muted', text: p.summary }) : null,
            h('div', { class: 'info-list' },
              h('div', null, h('div', { class: 'k', text: 'Yazan' }), link('/profil/' + p.authorId, null, h('b', { text: p.authorName }))),
              h('div', null, h('div', { class: 'k', text: 'Son Güncelleme' }), h('div', { text: fmtDate(p.updatedAt, true) }))),
            h('div', { class: 'btn-row' },
              h('button', { class: 'btn sm', type: 'button', text: '🔗 Paylaş', onclick: function () {
                var url = location.href;
                if (navigator.share) navigator.share({ title: p.title, url: url }).catch(function () {});
                else navigator.clipboard.writeText(url).then(function () { toast('Bağlantı kopyalandı.', 'ok'); });
              } }),
              s.user ? h('button', { class: 'btn sm ghost', type: 'button', text: '⚑ Bildir', onclick: function () { report('post', p.id); } }) : null),
            p.canEdit ? h('div', { class: 'btn-row section-gap' },
              link('/wiki/' + p.id + '/duzenle', { class: 'btn sm' }, '✎ Düzenle'),
              h('button', { class: 'btn sm danger', type: 'button', text: 'Sil', onclick: function () {
                if (!confirm('Bu yazı kalıcı olarak silinsin mi?')) return;
                api('DELETE', '/wiki/' + p.id).then(function () { toast('Yazı silindi.', 'ok'); go('/wiki'); }).catch(function (e) { toast(e.message, 'bad'); });
              } })) : null),
          h('article', null,
            h('div', { class: 'card pad-lg' },
              p.cover ? h('img', { class: 'cover-img', src: p.cover, alt: '', referrerpolicy: 'no-referrer' }) : null,
              renderMarkdown(p.content)),
            h('div', { class: 'card pad-lg section-gap' }, h('h2', { text: 'Yorumlar' }), form, comments))));
    });
  }

  function report(type, id, postId) {
    var reason = prompt('Neden bildiriyorsun? (isteğe bağlı)');
    if (reason === null) return;
    api('POST', '/bildir', { type: type, id: id, postId: postId, reason: reason }).then(function () { toast('Bildirimin yöneticilere iletildi.', 'ok'); })
      .catch(function (e) { toast(e.message, 'bad'); });
  }

  function pageEditor(id) {
    var s = state.session;
    if (!s.user) return loginCard('Wiki yazmak için giriş yapmalısın.');
    if (!s.access.writer) return h('div', { class: 'wrap empty' }, h('h2', { text: 'Wiki yazarı değilsin' }), h('p', { class: 'muted', text: 'Wiki yazmak için yöneticilerden Wiki Yazarı yetkisi istemelisin.' }));
    var load = id ? api('GET', '/wiki/' + encodeURIComponent(id)) : Promise.resolve({ title: '', summary: '', category: '', cover: '', content: '', status: 'published' });
    return load.then(function (p) {
      setTitle(id ? 'Yazıyı Düzenle' : 'Yeni Yazı');
      var f = {
        title: h('input', { class: 'input', maxlength: '120', value: p.title, required: true }),
        summary: h('input', { class: 'input', maxlength: '240', value: p.summary || '' }),
        category: h('select', { class: 'input' }, h('option', { value: '', text: 'Kategorisiz' }), (state.content.wikiCategories || []).map(function (c) {
          return h('option', { value: c, text: c, selected: c === p.category });
        })),
        cover: h('input', { class: 'input', maxlength: '600', value: p.cover || '', placeholder: 'https://…' }),
        content: h('textarea', { class: 'input tall', maxlength: '60000', value: p.content || '' }),
        status: h('select', { class: 'input' }, h('option', { value: 'published', text: 'Yayında', selected: p.status !== 'draft' }), h('option', { value: 'draft', text: 'Taslak', selected: p.status === 'draft' })),
        pinned: h('input', { type: 'checkbox', checked: !!p.pinned }),
      };
      var preview = h('div', { class: 'card pad-lg', hidden: true });
      var tabWrite = h('button', { type: 'button', class: 'tab active', text: 'Yaz' });
      var tabPrev = h('button', { type: 'button', class: 'tab', text: 'Önizleme' });
      tabWrite.onclick = function () { tabWrite.classList.add('active'); tabPrev.classList.remove('active'); f.content.hidden = false; preview.hidden = true; };
      tabPrev.onclick = function () { tabPrev.classList.add('active'); tabWrite.classList.remove('active'); f.content.hidden = true; preview.hidden = false; clear(preview).appendChild(renderMarkdown(f.content.value)); };
      var save = h('button', { class: 'btn grad', type: 'submit', text: id ? 'Kaydet' : 'Yayınla' });
      return h('div', { class: 'wrap' },
        h('div', { class: 'page-head' }, h('h1', { text: id ? 'Yazıyı Düzenle' : 'Yeni Wiki Yazısı' })),
        h('form', { class: 'card pad-lg', onsubmit: function (e) {
          e.preventDefault();
          save.disabled = true;
          var body = { title: f.title.value, summary: f.summary.value, category: f.category.value, cover: f.cover.value, content: f.content.value, status: f.status.value, pinned: f.pinned.checked };
          (id ? api('PUT', '/wiki/' + id, body) : api('POST', '/wiki', body)).then(function (r) {
            toast('Kaydedildi.', 'ok'); go('/wiki/' + r.id);
          }).catch(function (err) { toast(err.message, 'bad'); save.disabled = false; });
        } },
          field('Başlık', f.title),
          field('Kısa özet', f.summary, 'Listede başlığın altında görünür.'),
          h('div', { class: 'two' }, field('Kategori', f.category), field('Durum', f.status)),
          field('Kapak görseli (isteğe bağlı)', f.cover, 'https:// ile başlayan bir görsel bağlantısı.'),
          h('div', { class: 'tabs' }, tabWrite, tabPrev),
          f.content, preview,
          h('p', { class: 'hint muted small', text: 'Biçim: # Başlık, **kalın**, *italik*, [bağlantı](https://…), ![görsel](https://…), - liste, > alıntı, ``` kod ```. Tek satıra yapıştırılan YouTube bağlantısı video olarak gömülür.' }),
          s.access.admin ? h('label', { class: 'check' }, f.pinned, 'Üste sabitle') : null,
          h('div', { class: 'sticky-save' }, save)));
    });
  }
  function field(label, input, hint) {
    var id = 'f' + Math.random().toString(36).slice(2, 8);
    input.id = id;
    return h('div', { class: 'field' }, h('label', { for: id, text: label }), input, hint ? h('span', { class: 'hint', text: hint }) : null);
  }

  // ── Hesap ve profil ──────────────────────────────────────────────────────
  function loginCard(msg) {
    setTitle('Giriş Yap');
    var err = new URLSearchParams(location.search).get('hata');
    return h('div', { class: 'wrap' }, h('div', { class: 'card pad-lg login-card' },
      h('img', { class: 'logo', src: '/public/tmt/logo.webp', alt: '' }),
      h('h2', { text: 'Hesabına Giriş Yap' }),
      h('p', { class: 'muted', text: msg || 'TMT hesabına Discord ile giriş yap.' }),
      err ? h('p', { class: 'badge bad', text: 'Giriş tamamlanamadı, tekrar dene.' }) : null,
      h('a', { class: 'btn primary block', href: BASE + '/giris/discord', text: 'Discord ile Giriş Yap' }),
      h('p', { class: 'small muted section-gap', text: 'Giriş yaparak wiki yorumları ve canlı destek gibi özellikleri kullanabilirsin.' }),
      link('/', { class: 'small muted' }, '← Ana Sayfaya Dön')));
  }

  function pageAccount() {
    var s = state.session;
    if (!s.user) return loginCard();
    setTitle('Hesabım');
    var u = s.user;
    var bio = h('textarea', { class: 'input', maxlength: '300', value: u.bio || '', placeholder: 'Kendini kısaca tanıt…' });
    var saveBtn = h('button', { class: 'btn primary', type: 'submit', text: 'Kaydet' });
    return h('div', { class: 'wrap' },
      h('div', { class: 'page-head toolbar' }, h('h1', { text: 'Hesabım' }), link('/profil/' + u.id, { class: 'btn' }, 'Profilimi Gör')),
      h('div', { class: 'grid c2' },
        h('div', { class: 'card pad-lg' },
          h('div', { class: 'linked' }, avatarImg(u.avatar, 'lg'), h('div', { class: 'grow' },
            h('h2', { text: u.name }),
            h('div', { class: 'chips' },
              s.access.admin ? h('span', { class: 'badge accent', text: 'Yönetici' }) : null,
              s.access.writer && !s.access.admin ? h('span', { class: 'badge accent', text: 'Wiki Yazarı' }) : null,
              s.access.banned ? h('span', { class: 'badge bad', text: 'Kısıtlı' }) : null))),
          h('form', { onsubmit: function (e) {
            e.preventDefault(); saveBtn.disabled = true;
            api('PUT', '/hesap/profil', { bio: bio.value }).then(function (r) { u.bio = r.bio; toast('Profilin güncellendi.', 'ok'); })
              .catch(function (err) { toast(err.message, 'bad'); }).then(function () { saveBtn.disabled = false; });
          } }, field('Hakkımda', bio, 'En fazla 300 karakter.'), saveBtn)),
        h('div', { class: 'card pad-lg' },
          h('h3', { text: 'Bağlı Hesaplar' }),
          h('div', { class: 'linked' }, h('div', { class: 'ico', text: '💬' }), h('div', { class: 'grow' }, h('b', { text: 'Discord' }), h('div', { class: 'muted small', text: u.name + (u.inGuild ? ' · TMT sunucusunda' : ' · TMT sunucusunda değil') })), h('span', { class: 'badge ok', text: 'Bağlı' })),
          h('div', { class: 'linked' }, h('div', { class: 'ico', text: '◆' }), h('div', { class: 'grow' }, h('b', { text: 'Roblox' }), h('div', { class: 'muted small', text: u.roblox ? u.roblox.name : 'Bağlı değil' })),
            u.roblox ? h('span', { class: 'badge ok', text: 'Bağlı' }) : h('a', { class: 'btn sm', href: BASE + '/giris/roblox', text: 'Bağla' })),
          !u.inGuild && state.content.discordInvite ? h('a', { class: 'btn grad block section-gap', href: state.content.discordInvite, target: '_blank', rel: 'noopener noreferrer', text: 'TMT Discord Sunucusuna Katıl' }) : null,
          h('div', { class: 'btn-row section-gap' },
            s.access.writer ? link('/wiki/yaz', { class: 'btn' }, 'Wiki Yazısı Yaz') : null,
            s.access.admin ? link('/yonetim', { class: 'btn' }, 'Yönetim Paneli') : null,
            h('button', { class: 'btn danger', type: 'button', text: 'Çıkış Yap', onclick: function () {
              api('POST', '/cikis').then(function () { state.session = { user: null, access: {} }; go('/'); });
            } })))));
  }

  function pageProfile(id) {
    return api('GET', '/profil/' + id).then(function (p) {
      setTitle(p.name);
      var roles = h('div', { class: 'chips' });
      p.discordRoles.forEach(function (r) {
        var dot = h('i');
        if (r.color) dot.style.background = r.color;
        roles.appendChild(h('span', { class: 'role-chip' }, dot, r.name));
      });
      return h('div', { class: 'wrap' },
        h('div', { class: 'card', id: 'profile-card' },
          h('div', { class: 'profile-banner' }),
          h('div', { class: 'profile-head' },
            avatarImg(p.avatar, 'lg'),
            h('div', { class: 'who' },
              h('h2', { text: p.name }),
              h('div', { class: 'chips' },
                p.siteRole === 'admin' ? h('span', { class: 'badge accent', text: 'Yönetici' }) : null,
                p.siteRole === 'writer' ? h('span', { class: 'badge accent', text: 'Wiki Yazarı' }) : null,
                p.roblox ? h('a', { class: 'badge', href: 'https://www.roblox.com/users/' + encodeURIComponent(p.roblox.id) + '/profile', target: '_blank', rel: 'noopener noreferrer', text: '◆ ' + p.roblox.name }) : null,
                p.inGuild ? h('span', { class: 'badge ok', text: 'TMT Discord üyesi' }) : null))),
          h('div', { class: 'card pad-lg' },
            p.bio ? h('p', { class: 'prewrap', text: p.bio }) : h('p', { class: 'muted', text: 'Henüz bir şey yazmamış.' }),
            p.discordRoles.length ? h('div', null, h('h3', { text: 'Rolleri' }), roles) : null,
            h('p', { class: 'muted small section-gap', text: 'Siteye katılma: ' + fmtDate(p.createdAt) }))),
        h('div', { class: 'section' },
          h('h2', { text: 'Wiki Yazıları' }),
          h('div', { class: 'card' }, p.posts.length ? p.posts.map(postRow) : h('div', { class: 'empty', text: 'Henüz yayınlanmış yazısı yok.' }))));
    });
  }

  // ── Canlı destek ─────────────────────────────────────────────────────────
  var SUPPORT = [
    { key: 'discord', emoji: '💬', title: 'Discord Destek', text: 'TMT Discord sunucusuyla ilgili sorunların için destek al.' },
    { key: 'oyun', emoji: '🎮', title: 'Oyun Destek', text: 'TMT Roblox oyunlarıyla ilgili yardım taleplerin için.' },
    { key: 'ban', emoji: '⚖️', title: 'Ban Affı', text: 'Aldığın cezanın yeniden incelenmesini iste.' },
    { key: 'transfer', emoji: '🔄', title: 'Transfer Başvurusu', text: "Başka bir gruptan TMT'ye rütbe transferi başvurusu yap." },
  ];
  var CAT_LABEL = { genel: 'Discord Destek', oyun: 'Oyun Destek', ban: 'Ban Affı', transfer: 'Transfer Başvurusu' };

  function pageSupport() {
    setTitle('Canlı Destek');
    var s = state.session;
    var head = h('div', { class: 'page-head' }, h('h1', { text: 'Canlı Destek' }),
      h('p', { class: 'muted', text: 'Talebin TMT Discord sunucusundaki yetkililere iletilir; yanıtları burada canlı görürsün.' }));
    if (!s.user) {
      return h('div', { class: 'wrap' }, head,
        h('div', { class: 'card pad-lg' }, h('p', { text: 'Destek almak için Discord hesabınla giriş yap.' }), link('/hesap', { class: 'btn primary' }, 'Hesabıma Git')),
        h('div', { class: 'grid c4 section-gap' }, SUPPORT.map(function (c) {
          return h('div', { class: 'card' }, h('div', { class: 'emoji', text: c.emoji }), h('h3', { text: c.title }), h('p', { class: 'muted small', text: c.text }));
        })));
    }
    return api('GET', '/destek').then(function (d) {
      var open = d.tickets.filter(function (t) { return t.status === 'open'; })[0];
      var selected = null;
      var cards = SUPPORT.map(function (c) {
        return h('button', { type: 'button', class: 'card hover support-cat', onclick: function () {
          selected = c.key;
          cards.forEach(function (x) { x.classList.toggle('selected', x === this); }, this);
          form.hidden = false; subject.focus();
        } }, h('div', { class: 'emoji', text: c.emoji }), h('h3', { text: c.title }), h('p', { class: 'muted small', text: c.text }));
      });
      var subject = h('input', { class: 'input', maxlength: '100', placeholder: 'Kısaca konu' });
      var desc = h('textarea', { class: 'input', maxlength: '1500', placeholder: 'Sorununu ayrıntılı anlat…' });
      var send = h('button', { class: 'btn grad', type: 'submit', text: 'Talebi Gönder' });
      var form = h('form', { class: 'card pad-lg section-gap', hidden: true, onsubmit: function (e) {
        e.preventDefault();
        if (!selected) return toast('Önce bir kategori seç.', 'bad');
        send.disabled = true;
        api('POST', '/destek', { category: selected, subject: subject.value, description: desc.value }).then(function (r) {
          toast('Talebin oluşturuldu.', 'ok'); go('/canli-destek/' + r.ticketId);
        }).catch(function (err) {
          if (err.data && err.data.ticketId) { toast(err.message, 'bad'); go('/canli-destek/' + err.data.ticketId); return; }
          toast(err.message, 'bad'); send.disabled = false;
        });
      } }, field('Konu', subject), field('Açıklama', desc), send);

      return h('div', { class: 'wrap' }, head,
        !d.available ? h('div', { class: 'card' }, h('p', { text: 'Canlı destek şu an bakımda. Discord sunucumuzdaki destek panelinden ticket açabilirsin.' }),
          state.content.discordInvite ? h('a', { class: 'btn', href: state.content.discordInvite, target: '_blank', rel: 'noopener noreferrer', text: "Discord'a Git" }) : null) : null,
        open ? h('div', { class: 'card' }, h('p', { text: 'Açık bir talebin var: ' + open.subject }), link('/canli-destek/' + open.id, { class: 'btn primary' }, 'Talebe Git'))
          : (d.available ? h('div', null, h('div', { class: 'grid c4' }, cards), form) : null),
        h('div', { class: 'section' }, h('h2', { text: 'Taleplerim' }),
          h('div', { class: 'card admin-list' }, d.tickets.length ? d.tickets.map(function (t) {
            return h('div', { class: 'row' },
              h('div', { class: 'grow' }, link('/canli-destek/' + t.id, null, h('b', { text: t.subject || t.id })), h('div', { class: 'muted small', text: (CAT_LABEL[t.category] || t.category) + ' · ' + fmtDate(t.createdAt, true) })),
              h('span', { class: 'badge ' + (t.status === 'open' ? 'ok' : ''), text: t.status === 'open' ? 'Açık' : 'Kapalı' }));
          }) : h('div', { class: 'empty', text: 'Henüz talebin yok.' }))));
    });
  }

  function pageTicket(id) {
    if (!state.session.user) return loginCard('Talebini görmek için giriş yap.');
    var log = h('div', { class: 'chat-log', 'aria-live': 'polite' });
    var ta = h('textarea', { class: 'input', maxlength: '1500', placeholder: 'Mesajını yaz… (Enter gönderir, Shift+Enter yeni satır)', 'aria-label': 'Mesaj' });
    var send = h('button', { class: 'btn grad', type: 'submit', text: 'Gönder' });
    var status = h('span', { class: 'badge' });
    var title = h('h1', { text: 'Talep' });
    var meta = h('p', { class: 'muted' });
    var inputForm = h('form', { class: 'chat-input', onsubmit: function (e) { e.preventDefault(); sendMsg(); } }, ta, send);
    var lastSig = '';
    var me = state.session.user.id;
    ta.addEventListener('keydown', function (e) { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); sendMsg(); } });

    function sendMsg() {
      var text = ta.value.trim();
      if (!text) return;
      send.disabled = true;
      api('POST', '/destek/' + encodeURIComponent(id) + '/mesaj', { text: text }).then(function () { ta.value = ''; return refresh(); })
        .catch(function (err) { toast(err.message, 'bad'); }).then(function () { send.disabled = false; ta.focus(); });
    }
    function refresh() {
      return api('GET', '/destek/' + encodeURIComponent(id) + '/mesajlar').then(function (d) {
        setTitle('Talep: ' + (d.subject || id));
        title.textContent = d.subject || 'Talep';
        meta.textContent = (CAT_LABEL[d.category] || d.category || '') + ' · ' + d.id + ' · ' + fmtDate(d.createdAt, true);
        status.className = 'badge ' + (d.status === 'open' ? 'ok' : '');
        status.textContent = d.status === 'open' ? 'Açık' : 'Kapalı';
        inputForm.hidden = d.status !== 'open' || !d.available;
        var sig = JSON.stringify(d.messages.map(function (m) { return m.id; })) + d.status;
        if (sig === lastSig) return;
        lastSig = sig;
        var atBottom = log.scrollHeight - log.scrollTop - log.clientHeight < 80;
        clear(log);
        log.appendChild(h('div', { class: 'msg system' }, h('div', { class: 'bubble' }, h('div', { class: 'text', text: d.description || '' }))));
        d.messages.forEach(function (m) {
          if (m.kind === 'system') { log.appendChild(h('div', { class: 'msg system' }, h('div', { class: 'bubble' }, h('div', { class: 'text', text: m.text })))); return; }
          var mine = m.kind === 'user';
          log.appendChild(h('div', { class: 'msg ' + (mine ? 'mine' : 'staff') },
            avatarImg(m.avatar),
            h('div', { class: 'bubble' },
              h('div', { class: 'who', text: (m.name || '') + (m.kind === 'staff' ? ' · Yetkili' : '') + ' · ' + fmtDate(m.at, true) }),
              m.text ? h('div', { class: 'text', text: m.text }) : null,
              (m.files || []).length ? h('div', { class: 'files' }, m.files.map(function (f) {
                return /^https:\/\//.test(f.url) ? (f.image
                  ? h('a', { href: f.url, target: '_blank', rel: 'noopener noreferrer' }, h('img', { src: f.url, alt: f.name, loading: 'lazy', referrerpolicy: 'no-referrer' }))
                  : h('a', { href: f.url, target: '_blank', rel: 'noopener noreferrer', text: '📎 ' + f.name })) : null;
              })) : null)));
        });
        if (d.status !== 'open') log.appendChild(h('div', { class: 'msg system' }, h('div', { class: 'bubble', text: 'Bu talep kapatıldı. Yeni bir sorunun varsa yeni talep açabilirsin.' })));
        if (atBottom || !log.dataset.loaded) { log.scrollTop = log.scrollHeight; log.dataset.loaded = '1'; }
      });
    }
    return refresh().then(function () {
      timers.push(setInterval(function () { if (!document.hidden) refresh().catch(function () {}); }, 4000));
      void me;
      return h('div', { class: 'wrap' },
        h('div', { class: 'page-head toolbar' }, h('div', null, title, meta), h('div', { class: 'btn-row' }, status, link('/canli-destek', { class: 'btn' }, '← Taleplerim'))),
        h('div', { class: 'card chat' }, log, inputForm),
        h('p', { class: 'muted small section-gap', text: 'Mesajların TMT Discord sunucusundaki talep kanalına iletilir. Discord sunucusundaysan aynı kanaldan da yazabilirsin.' }));
    });
  }

  // ── Yönetim paneli ───────────────────────────────────────────────────────
  function pageAdmin() {
    var s = state.session;
    if (!s.user) return loginCard('Yönetim paneli için giriş yap.');
    if (!s.access.admin) return h('div', { class: 'wrap empty' }, h('h2', { text: 'Yetkisiz' }), h('p', { class: 'muted', text: 'Bu alan yalnızca TMT yöneticilerine açık.' }));
    setTitle('Yönetim');
    var body = h('div');
    var tabs = [
      ['icerik', 'Site İçeriği', adminContent],
      ['wiki', 'Wiki Yazıları', adminWiki],
      ['yorumlar', 'Yorumlar', adminComments],
      ['raporlar', 'Bildirimler', adminReports],
      ['yetkiler', 'Yetkiler & Kısıtlamalar', adminRoles],
      ['destek', 'Açık Talepler', adminSupport],
    ];
    var tabBar = h('div', { class: 'tabs', role: 'tablist' });
    function open(key) {
      tabBar.querySelectorAll('.tab').forEach(function (t) { t.classList.toggle('active', t.dataset.key === key); });
      clear(body).appendChild(spinner());
      var tab = tabs.filter(function (t) { return t[0] === key; })[0];
      Promise.resolve(tab[2]()).then(function (node) { clear(body).appendChild(node); }).catch(function (err) { clear(body).appendChild(errorBox(err)); });
    }
    tabs.forEach(function (t) {
      tabBar.appendChild(h('button', { class: 'tab', type: 'button', role: 'tab', 'data-key': t[0], text: t[1], onclick: function () { open(t[0]); } }));
    });
    setTimeout(function () { open('icerik'); }, 0);
    return h('div', { class: 'wrap' }, h('div', { class: 'page-head' }, h('h1', { text: 'Yönetim Paneli' }), h('p', { class: 'muted', text: 'Sitedeki her şeyi buradan düzenleyebilirsin.' })), tabBar, body);
  }

  // Basit liste düzenleyici: alan tanımlarıyla bir nesne dizisini düzenler
  function listEditor(title, items, fields, blank, addLabel) {
    var box = h('div');
    function draw() {
      clear(box);
      items.forEach(function (item, idx) {
        var inputs = fields.map(function (f) {
          var input;
          if (f.type === 'select') {
            input = h('select', { class: 'input' }, f.options.map(function (o) { return h('option', { value: o[0], text: o[1], selected: item[f.key] === o[0] }); }));
          } else if (f.type === 'textarea') {
            input = h('textarea', { class: 'input', maxlength: String(f.max || 2000), value: item[f.key] || '' });
          } else {
            input = h('input', { class: 'input', maxlength: String(f.max || 300), value: item[f.key] || '', placeholder: f.placeholder || '' });
          }
          input.addEventListener('input', function () { item[f.key] = input.value; });
          input.addEventListener('change', function () { item[f.key] = input.value; });
          return field(f.label, input, f.hint);
        });
        box.appendChild(h('div', { class: 'editor-item' },
          h('div', { class: 'item-head' }, h('b', { text: (item[fields[0].key] || title) }),
            h('div', { class: 'btn-row' },
              idx > 0 ? h('button', { class: 'btn sm ghost', type: 'button', text: '↑', 'aria-label': 'Yukarı taşı', onclick: function () { items.splice(idx - 1, 0, items.splice(idx, 1)[0]); draw(); } }) : null,
              h('button', { class: 'btn sm danger', type: 'button', text: 'Kaldır', onclick: function () { items.splice(idx, 1); draw(); } }))),
          fields.length > 2 ? h('div', null, inputs) : h('div', { class: 'two' }, inputs)));
      });
      box.appendChild(h('button', { class: 'btn sm', type: 'button', text: '+ ' + addLabel, onclick: function () { items.push(Object.assign({}, blank)); draw(); } }));
    }
    draw();
    return h('div', { class: 'card pad-lg section-gap' }, h('h3', { text: title }), box);
  }

  function adminContent() {
    var c = JSON.parse(JSON.stringify(state.content));
    c.about.highlights = c.about.highlights || [];
    var hero = c.hero, about = c.about, ann = c.announcement || (c.announcement = { enabled: false, text: '', url: '' });
    function inp(obj, key, max, ph) {
      var i = h('input', { class: 'input', maxlength: String(max), value: obj[key] || '', placeholder: ph || '' });
      i.addEventListener('input', function () { obj[key] = i.value; });
      return i;
    }
    function area(obj, key, max) {
      var i = h('textarea', { class: 'input', maxlength: String(max), value: obj[key] || '' });
      i.addEventListener('input', function () { obj[key] = i.value; });
      return i;
    }
    var annOn = h('input', { type: 'checkbox', checked: !!ann.enabled, onchange: function () { ann.enabled = annOn.checked; } });
    var cats = { list: (c.wikiCategories || []).map(function (x) { return { name: x }; }) };
    var save = h('button', { class: 'btn grad', type: 'button', text: 'Tüm Değişiklikleri Kaydet' });
    save.onclick = function () {
      save.disabled = true;
      c.wikiCategories = cats.list.map(function (x) { return x.name; }).filter(Boolean);
      api('PUT', '/yonetim/icerik', c).then(function (r) {
        state.content = r.content; state.stats = null; renderFooter();
        toast('Site içeriği kaydedildi.', 'ok');
      }).catch(function (err) { toast(err.message, 'bad'); }).then(function () { save.disabled = false; });
    };
    return h('div', null,
      h('div', { class: 'card pad-lg' }, h('h3', { text: 'Duyuru Şeridi' }),
        h('label', { class: 'check' }, annOn, 'Sitenin en üstünde göster'),
        h('div', { class: 'two section-gap' }, field('Metin', inp(ann, 'text', 200)), field('Bağlantı', inp(ann, 'url', 600, 'https://…')))),
      h('div', { class: 'card pad-lg section-gap' }, h('h3', { text: 'Giriş Bölümü' }),
        h('div', { class: 'two' }, field('Üst etiket', inp(hero, 'badge', 80)), field('Başlık', inp(hero, 'title', 120))),
        field('Alt metin', area(hero, 'subtitle', 400)),
        h('div', { class: 'two' },
          field('Görsel', inp(hero, 'image', 600), 'Varsayılan: /public/tmt/hero.webp ya da https:// görsel'),
          field('Fragman (YouTube)', inp(hero, 'trailerUrl', 600, 'https://youtube.com/watch?v=…')))),
      h('div', { class: 'card pad-lg section-gap' }, h('h3', { text: 'Hakkımızda' }),
        h('div', { class: 'two' }, field('Başlık', inp(about, 'title', 120)), field('Başlangıç yılı', inp(about, 'year', 12, 'Örn. 2021'))),
        field('Metin', area(about, 'body', 10000), 'Markdown destekler: **kalın**, # başlık, - liste…')),
      listEditor('Öne Çıkanlar', about.highlights, [{ key: 'title', label: 'Başlık', max: 60 }, { key: 'text', label: 'Açıklama', max: 240 }], { title: '', text: '' }, 'Öne çıkan ekle'),
      listEditor('Sosyal Medya', c.socials, [
        { key: 'type', label: 'Platform', type: 'select', options: Object.keys(SOCIAL_LABEL).map(function (k) { return [k, SOCIAL_LABEL[k]]; }) },
        { key: 'label', label: 'Görünen ad', max: 40 },
        { key: 'url', label: 'Bağlantı', max: 600, placeholder: 'https://instagram.com/…' },
      ], { type: 'instagram', label: '', url: '' }, 'Hesap ekle'),
      listEditor('Oyunlar', c.games, [
        { key: 'title', label: 'Oyun adı', max: 100 },
        { key: 'placeId', label: 'Roblox Place ID', max: 20, hint: 'Anlık oyuncu ve ziyaret sayısı otomatik gelir.' },
        { key: 'url', label: 'Bağlantı (isteğe bağlı)', max: 600 },
        { key: 'image', label: 'Görsel (https://…)', max: 600 },
        { key: 'description', label: 'Açıklama', type: 'textarea', max: 1500 },
      ], { title: '', placeId: '', url: '', image: '', description: '' }, 'Oyun ekle'),
      listEditor('Projeler', c.projects, [
        { key: 'title', label: 'Proje adı', max: 100 },
        { key: 'status', label: 'Durum', type: 'select', options: Object.keys(PROJECT_STATUS).map(function (k) { return [k, PROJECT_STATUS[k][0]]; }) },
        { key: 'video', label: 'YouTube videosu (isteğe bağlı)', max: 600 },
        { key: 'image', label: 'Görsel (video yoksa)', max: 600 },
        { key: 'description', label: 'Açıklama', type: 'textarea', max: 4000 },
      ], { title: '', status: 'devam', video: '', image: '', description: '' }, 'Proje ekle'),
      listEditor('Videolar', c.videos, [{ key: 'title', label: 'Başlık', max: 120 }, { key: 'url', label: 'YouTube bağlantısı', max: 600 }], { title: '', url: '' }, 'Video ekle'),
      listEditor('Wiki Kategorileri', cats.list, [{ key: 'name', label: 'Kategori adı', max: 40 }], { name: '' }, 'Kategori ekle'),
      h('div', { class: 'card pad-lg section-gap' }, h('h3', { text: 'Diğer' }),
        h('div', { class: 'two' },
          field('Discord davet bağlantısı', inp(c, 'discordInvite', 600)),
          field('Roblox Grup ID', inp(c, 'robloxGroupId', 15), 'Grup üye sayısı istatistiklerde görünür.')),
        field('Alt bilgi metni', inp(c, 'footerText', 200))),
      h('div', { class: 'sticky-save' }, save));
  }

  function adminWiki() {
    return api('GET', '/wiki?tum=1').then(function (posts) {
      return h('div', null,
        h('div', { class: 'toolbar' }, h('p', { class: 'muted', text: posts.length + ' yazı' }), link('/wiki/yaz', { class: 'btn grad' }, '+ Yeni Yazı')),
        h('div', { class: 'card' }, posts.length ? posts.map(postRow) : h('div', { class: 'empty', text: 'Henüz yazı yok.' })));
    });
  }

  function adminComments() {
    return api('GET', '/yonetim/yorumlar').then(function (list) {
      var box = h('div', { class: 'card admin-list' });
      if (!list.length) box.appendChild(h('div', { class: 'empty', text: 'Yorum yok.' }));
      list.forEach(function (c) {
        var row = h('div', { class: 'row' },
          h('div', { class: 'grow' }, h('div', null, link('/profil/' + c.userId, null, h('b', { text: c.userName })), h('span', { class: 'muted small', text: ' · ' + fmtDate(c.createdAt, true) })),
            h('div', { class: 'prewrap', text: c.text }), link('/wiki/' + c.postId, { class: 'small muted' }, 'Yazıya git →')),
          h('button', { class: 'btn sm danger', type: 'button', text: 'Sil', onclick: function () {
            api('DELETE', '/yorum/' + c.id).then(function () { row.remove(); toast('Silindi.', 'ok'); }).catch(function (e) { toast(e.message, 'bad'); });
          } }),
          h('button', { class: 'btn sm', type: 'button', text: 'Kısıtla', onclick: function () { banPrompt(c.userId); } }));
        box.appendChild(row);
      });
      return box;
    });
  }

  function adminReports() {
    return api('GET', '/yonetim/raporlar').then(function (list) {
      var box = h('div', { class: 'card admin-list' });
      if (!list.length) box.appendChild(h('div', { class: 'empty', text: 'Bekleyen bildirim yok. 🎉' }));
      var TYPE = { post: 'Wiki yazısı', comment: 'Yorum', profile: 'Profil' };
      list.forEach(function (r) {
        var target = r.type === 'post' ? '/wiki/' + r.targetId : r.type === 'comment' ? '/wiki/' + r.postId : '/profil/' + r.targetId;
        var row = h('div', { class: 'row' },
          h('div', { class: 'grow' },
            h('div', null, h('span', { class: 'badge warn', text: TYPE[r.type] || r.type }), h('span', { class: 'muted small', text: ' · ' + r.reporterName + ' · ' + fmtDate(r.createdAt, true) })),
            h('div', { class: 'prewrap', text: r.reason || '(sebep yazılmadı)' }),
            link(target, { class: 'small muted' }, 'İncele →')),
          h('button', { class: 'btn sm', type: 'button', text: 'Çözüldü', onclick: function () {
            api('POST', '/yonetim/raporlar/' + r._id + '/coz').then(function () { row.remove(); });
          } }));
        box.appendChild(row);
      });
      return box;
    });
  }

  function banPrompt(discordId) {
    var reason = prompt('Bu kullanıcı yorum, wiki ve canlı destekten kısıtlansın mı? Sebep yaz:');
    if (reason === null) return;
    api('POST', '/yonetim/ban', { discordId: discordId, reason: reason }).then(function () { toast('Kullanıcı kısıtlandı.', 'ok'); }).catch(function (e) { toast(e.message, 'bad'); });
  }

  function adminRoles() {
    return api('GET', '/yonetim/yetkiler').then(function (d) {
      var idInput = h('input', { class: 'input', maxlength: '22', placeholder: 'Discord kullanıcı ID' });
      var roleSel = h('select', { class: 'input' }, h('option', { value: 'writer', text: 'Wiki Yazarı' }), h('option', { value: 'admin', text: 'Yönetici' }));
      var banId = h('input', { class: 'input', maxlength: '22', placeholder: 'Discord kullanıcı ID' });
      var banReason = h('input', { class: 'input', maxlength: '200', placeholder: 'Sebep' });
      function who(r) {
        return h('div', { class: 'grow' }, h('div', { class: 'linked' }, avatarImg(r.avatar), h('div', null,
          r.name ? link('/profil/' + r.id, null, h('b', { text: r.name })) : h('b', { text: r.id }),
          h('div', { class: 'muted small', text: r.id + (r.reason ? ' · ' + r.reason : '') }))));
      }
      function reload() { adminRoles().then(function (n) { var parent = box.parentNode; if (parent) { parent.replaceChild(n, box); } }); }
      var box = h('div', { class: 'grid c2' },
        h('div', { class: 'card pad-lg' },
          h('h3', { text: 'Site Yetkileri' }),
          h('p', { class: 'muted small', text: 'TMT Discord sunucusunda Yönetici/Sunucuyu Yönet izni olanlar otomatik yöneticidir; adında "wiki" geçen role sahip olanlar otomatik wiki yazarıdır. Buradan ek yetki verebilirsin.' }),
          h('form', { class: 'two', onsubmit: function (e) {
            e.preventDefault();
            api('POST', '/yonetim/yetkiler', { discordId: idInput.value, role: roleSel.value }).then(function () { toast('Yetki verildi.', 'ok'); reload(); }).catch(function (err) { toast(err.message, 'bad'); });
          } }, idInput, roleSel, h('button', { class: 'btn primary', type: 'submit', text: 'Yetki Ver' })),
          h('div', { class: 'admin-list section-gap' }, d.roles.length ? d.roles.map(function (r) {
            return h('div', { class: 'row' }, who(r), h('span', { class: 'badge accent', text: r.role === 'admin' ? 'Yönetici' : 'Wiki Yazarı' }),
              h('button', { class: 'btn sm danger', type: 'button', text: 'Kaldır', onclick: function () {
                api('DELETE', '/yonetim/yetkiler/' + r.id).then(function () { toast('Yetki kaldırıldı.', 'ok'); reload(); });
              } }));
          }) : h('p', { class: 'muted', text: 'Ek yetki verilmiş kimse yok.' }))),
        h('div', { class: 'card pad-lg' },
          h('h3', { text: 'Kısıtlanan Kullanıcılar' }),
          h('p', { class: 'muted small', text: 'Kısıtlanan kullanıcı yorum yapamaz, wiki yazamaz ve canlı destek açamaz.' }),
          h('form', { class: 'two', onsubmit: function (e) {
            e.preventDefault();
            api('POST', '/yonetim/ban', { discordId: banId.value, reason: banReason.value }).then(function () { toast('Kullanıcı kısıtlandı.', 'ok'); reload(); }).catch(function (err) { toast(err.message, 'bad'); });
          } }, banId, banReason, h('button', { class: 'btn danger', type: 'submit', text: 'Kısıtla' })),
          h('div', { class: 'admin-list section-gap' }, d.bans.length ? d.bans.map(function (r) {
            return h('div', { class: 'row' }, who(r), h('button', { class: 'btn sm', type: 'button', text: 'Kaldır', onclick: function () {
              api('DELETE', '/yonetim/ban/' + r.id).then(function () { toast('Kısıtlama kaldırıldı.', 'ok'); reload(); });
            } }));
          }) : h('p', { class: 'muted', text: 'Kısıtlanan kimse yok.' }))));
      return box;
    });
  }

  function adminSupport() {
    return api('GET', '/yonetim/destek').then(function (list) {
      var box = h('div', { class: 'card admin-list' });
      if (!list.length) box.appendChild(h('div', { class: 'empty', text: 'Açık talep yok.' }));
      list.forEach(function (t) {
        box.appendChild(h('div', { class: 'row' },
          h('div', { class: 'grow' },
            h('b', { text: t.subject || t.id }),
            h('div', { class: 'muted small', text: (CAT_LABEL[t.category] || t.category) + ' · ' + (t.userName || t.userId) + ' · ' + fmtDate(t.createdAt, true) })),
          h('span', { class: 'badge', text: t.source === 'tmt_site' ? 'Siteden' : 'Discord' }),
          link('/canli-destek/' + t.id, { class: 'btn sm' }, 'Sitede Aç'),
          t.channelId && GUILD ? h('a', { class: 'btn sm', href: 'https://discord.com/channels/' + GUILD + '/' + t.channelId, target: '_blank', rel: 'noopener noreferrer', text: "Discord'da Aç" }) : null));
      });
      return h('div', null, h('p', { class: 'muted small', text: "Talepler Discord'daki TMT ticket sistemiyle ortaktır; yanıtlamak için Discord'daki kanalı kullanmanız önerilir." }), box);
    });
  }

  // ── Başlat ───────────────────────────────────────────────────────────────
  Promise.all([
    api('GET', '/oturum').catch(function () { return { user: null, access: {} }; }),
    api('GET', '/icerik'),
  ]).then(function (r) {
    state.session = r[0];
    state.session.access = state.session.access || {};
    state.content = r[1];
    renderFooter();
    render();
  }).catch(function (err) {
    var main = clear(document.getElementById('main'));
    main.appendChild(errorBox(err));
  });
})();
