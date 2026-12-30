/* TMT sitesi — istemci uygulaması (derleme adımı yok). Tüm metinler textContent ile basılır;
   wiki içeriği önce kaçırılıp sonra güvenli bir Markdown alt kümesiyle biçimlendirilir. */
(function () {
  'use strict';

  var BASE = (document.querySelector('meta[name="tmt-base"]') || {}).content || '';
  var ASSET_V = ((document.querySelector('script[src*="/public/tmt/app.js"]') || {}).src || '').split('v=')[1] || '';
  // Sitenin kendi görsellerinde önbelleği her sürümde yenile (ör. ana görsel değişince)
  function assetUrl(u) { return u && u.indexOf('/public/') === 0 && u.indexOf('?') < 0 && ASSET_V ? u + '?v=' + ASSET_V : u; }
  var GUILD = (document.querySelector('meta[name="tmt-guild"]') || {}).content || '';
  var state = { session: null, content: null, stats: null };
  var timers = [];

  // ── Discord CDN görselleri ──────────────────────────────────────────────────────────
  // Discord ek linklerinin imzası ~24 saatte dolar; görseli ekleyen kişi önbellekten görür, diğerleri göremez.
  // Tüm Discord ek linkleri sunucudaki yenileyici üzerinden yüklenir (herkes için taze link).
  var DISCORD_ATTACH_RE = /^https:\/\/(?:cdn\.discordapp\.com|media\.discordapp\.net)\/(?:ephemeral-)?attachments\//i;
  function discordProxyUrl(u) {
    return DISCORD_ATTACH_RE.test(String(u || '')) ? BASE + '/api/discord-gorsel?u=' + encodeURIComponent(u) : u;
  }
  function fixDiscordEl(el) {
    if (!el || el.nodeType !== 1) return;
    if (el.tagName === 'IMG') {
      var src = el.getAttribute('src') || '';
      if (DISCORD_ATTACH_RE.test(src)) { el.setAttribute('data-src-orig', src); el.setAttribute('src', discordProxyUrl(src)); }
    } else if (el.tagName === 'A') {
      var href = el.getAttribute('href') || '';
      if (DISCORD_ATTACH_RE.test(href)) { el.setAttribute('data-href-orig', href); el.setAttribute('href', discordProxyUrl(href)); }
    }
  }
  function fixDiscordTree(node) {
    if (!node || node.nodeType !== 1) return;
    fixDiscordEl(node);
    if (node.querySelectorAll) node.querySelectorAll('img[src], a[href]').forEach(fixDiscordEl);
  }
  if (window.MutationObserver) {
    new MutationObserver(function (list) {
      list.forEach(function (m) {
        if (m.type === 'attributes') fixDiscordEl(m.target);
        else m.addedNodes.forEach(fixDiscordTree);
      });
    }).observe(document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ['src', 'href'] });
  }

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
  // Açılıştaki yükleyicinin görseli ve dönüş açısı devralınır; yükleyici yeniden çizildiğinde kare başa sarmaz.
  var bootLogo = document.querySelector('.loader-mark img');
  var bootSpin = bootLogo && bootLogo.getAnimations ? bootLogo.getAnimations()[0] : null;
  var spinStart = performance.now();
  if (bootSpin) bootSpin.ready.then(function (a) { if (a.startTime !== null) spinStart = Number(a.startTime); }).catch(function () { /* önemsiz */ });
  var loaderLogo = bootLogo ? bootLogo.getAttribute('src') : '/public/tmt/logo.webp';
  function spinner() {
    var img = h('img', { src: loaderLogo, alt: '', width: '84', height: '84' });
    img.style.setProperty('--spin-delay', (spinStart - performance.now()) + 'ms');
    return h('div', { class: 'loader', role: 'status', 'aria-label': 'Yükleniyor' },
      h('div', { class: 'loader-mark' }, h('span', { class: 'loader-glow' }), img));
  }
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

  // Marka ikonları (Simple Icons, CC0) — beyaz/currentColor çizilir
  var ICON_PATHS = {
    discord: 'M20.317 4.3698a19.7913 19.7913 0 00-4.8851-1.5152.0741.0741 0 00-.0785.0371c-.211.3753-.4447.8648-.6083 1.2495-1.8447-.2762-3.68-.2762-5.4868 0-.1636-.3933-.4058-.8742-.6177-1.2495a.077.077 0 00-.0785-.037 19.7363 19.7363 0 00-4.8852 1.515.0699.0699 0 00-.0321.0277C.5334 9.0458-.319 13.5799.0992 18.0578a.0824.0824 0 00.0312.0561c2.0528 1.5076 4.0413 2.4228 5.9929 3.0294a.0777.0777 0 00.0842-.0276c.4616-.6304.8731-1.2952 1.226-1.9942a.076.076 0 00-.0416-.1057c-.6528-.2476-1.2743-.5495-1.8722-.8923a.077.077 0 01-.0076-.1277c.1258-.0943.2517-.1923.3718-.2914a.0743.0743 0 01.0776-.0105c3.9278 1.7933 8.18 1.7933 12.0614 0a.0739.0739 0 01.0785.0095c.1202.099.246.1981.3728.2924a.077.077 0 01-.0066.1276 12.2986 12.2986 0 01-1.873.8914.0766.0766 0 00-.0407.1067c.3604.698.7719 1.3628 1.225 1.9932a.076.076 0 00.0842.0286c1.961-.6067 3.9495-1.5219 6.0023-3.0294a.077.077 0 00.0313-.0552c.5004-5.177-.8382-9.6739-3.5485-13.6604a.061.061 0 00-.0312-.0286zM8.02 15.3312c-1.1825 0-2.1569-1.0857-2.1569-2.419 0-1.3332.9555-2.4189 2.157-2.4189 1.2108 0 2.1757 1.0952 2.1568 2.419 0 1.3332-.9555 2.4189-2.1569 2.4189zm7.9748 0c-1.1825 0-2.1569-1.0857-2.1569-2.419 0-1.3332.9554-2.4189 2.1569-2.4189 1.2108 0 2.1757 1.0952 2.1568 2.419 0 1.3332-.946 2.4189-2.1568 2.4189Z',
    roblox: 'M18.926 23.998 0 18.892 5.075.002 24 5.108ZM15.348 10.09l-5.282-1.453-1.414 5.273 5.282 1.453z',
    youtube: 'M23.498 6.186a3.016 3.016 0 0 0-2.122-2.136C19.505 3.545 12 3.545 12 3.545s-7.505 0-9.377.505A3.017 3.017 0 0 0 .502 6.186C0 8.07 0 12 0 12s0 3.93.502 5.814a3.016 3.016 0 0 0 2.122 2.136c1.871.505 9.376.505 9.376.505s7.505 0 9.377-.505a3.015 3.015 0 0 0 2.122-2.136C24 15.93 24 12 24 12s0-3.93-.502-5.814zM9.545 15.568V8.432L15.818 12l-6.273 3.568z',
    instagram: 'M7.0301.084c-1.2768.0602-2.1487.264-2.911.5634-.7888.3075-1.4575.72-2.1228 1.3877-.6652.6677-1.075 1.3368-1.3802 2.127-.2954.7638-.4956 1.6365-.552 2.914-.0564 1.2775-.0689 1.6882-.0626 4.947.0062 3.2586.0206 3.6671.0825 4.9473.061 1.2765.264 2.1482.5635 2.9107.308.7889.72 1.4573 1.388 2.1228.6679.6655 1.3365 1.0743 2.1285 1.38.7632.295 1.6361.4961 2.9134.552 1.2773.056 1.6884.069 4.9462.0627 3.2578-.0062 3.668-.0207 4.9478-.0814 1.28-.0607 2.147-.2652 2.9098-.5633.7889-.3086 1.4578-.72 2.1228-1.3881.665-.6682 1.0745-1.3378 1.3795-2.1284.2957-.7632.4966-1.636.552-2.9124.056-1.2809.0692-1.6898.063-4.948-.0063-3.2583-.021-3.6668-.0817-4.9465-.0607-1.2797-.264-2.1487-.5633-2.9117-.3084-.7889-.72-1.4568-1.3876-2.1228C21.2982 1.33 20.628.9208 19.8378.6165 19.074.321 18.2017.1197 16.9244.0645 15.6471.0093 15.236-.005 11.977.0014 8.718.0076 8.31.0215 7.0301.0839m.1402 21.6932c-1.17-.0509-1.8053-.2453-2.2287-.408-.5606-.216-.96-.4771-1.3819-.895-.422-.4178-.6811-.8186-.9-1.378-.1644-.4234-.3624-1.058-.4171-2.228-.0595-1.2645-.072-1.6442-.079-4.848-.007-3.2037.0053-3.583.0607-4.848.05-1.169.2456-1.805.408-2.2282.216-.5613.4762-.96.895-1.3816.4188-.4217.8184-.6814 1.3783-.9003.423-.1651 1.0575-.3614 2.227-.4171 1.2655-.06 1.6447-.072 4.848-.079 3.2033-.007 3.5835.005 4.8495.0608 1.169.0508 1.8053.2445 2.228.408.5608.216.96.4754 1.3816.895.4217.4194.6816.8176.9005 1.3787.1653.4217.3617 1.056.4169 2.2263.0602 1.2655.0739 1.645.0796 4.848.0058 3.203-.0055 3.5834-.061 4.848-.051 1.17-.245 1.8055-.408 2.2294-.216.5604-.4763.96-.8954 1.3814-.419.4215-.8181.6811-1.3783.9-.4224.1649-1.0577.3617-2.2262.4174-1.2656.0595-1.6448.072-4.8493.079-3.2045.007-3.5825-.006-4.848-.0608M16.953 5.5864A1.44 1.44 0 1 0 18.39 4.144a1.44 1.44 0 0 0-1.437 1.4424M5.8385 12.012c.0067 3.4032 2.7706 6.1557 6.173 6.1493 3.4026-.0065 6.157-2.7701 6.1506-6.1733-.0065-3.4032-2.771-6.1565-6.174-6.1498-3.403.0067-6.156 2.771-6.1496 6.1738M8 12.0077a4 4 0 1 1 4.008 3.9921A3.9996 3.9996 0 0 1 8 12.0077',
    tiktok: 'M12.525.02c1.31-.02 2.61-.01 3.91-.02.08 1.53.63 3.09 1.75 4.17 1.12 1.11 2.7 1.62 4.24 1.79v4.03c-1.44-.05-2.89-.35-4.2-.97-.57-.26-1.1-.59-1.62-.93-.01 2.92.01 5.84-.02 8.75-.08 1.4-.54 2.79-1.35 3.94-1.31 1.92-3.58 3.17-5.91 3.21-1.43.08-2.86-.31-4.08-1.03-2.02-1.19-3.44-3.37-3.65-5.71-.02-.5-.03-1-.01-1.49.18-1.9 1.12-3.72 2.58-4.96 1.66-1.44 3.98-2.13 6.15-1.72.02 1.48-.04 2.96-.04 4.44-.99-.32-2.15-.23-3.02.37-.63.41-1.11 1.04-1.36 1.75-.21.51-.15 1.07-.14 1.61.24 1.64 1.82 3.02 3.5 2.87 1.12-.01 2.19-.66 2.77-1.61.19-.33.4-.67.41-1.06.1-1.79.06-3.57.07-5.36.01-4.03-.01-8.05.02-12.07z',
    x: 'M18.901 1.153h3.68l-8.04 9.19L24 22.846h-7.406l-5.8-7.584-6.638 7.584H.474l8.6-9.83L0 1.154h7.594l5.243 6.932ZM17.61 20.644h2.039L6.486 3.24H4.298Z',
    twitch: 'M11.571 4.714h1.715v5.143H11.57zm4.715 0H18v5.143h-1.714zM6 0L1.714 4.286v15.428h5.143V24l4.286-4.286h3.428L22.286 12V0zm14.571 11.143l-3.428 3.428h-3.429l-3 3v-3H6.857V1.714h13.714Z',
    link: 'M10.59 13.41a1 1 0 0 0 1.41 0l4.24-4.24a3 3 0 0 0-4.24-4.24l-1.42 1.41 1.42 1.42 1.41-1.42a1 1 0 1 1 1.42 1.42l-4.24 4.24a1 1 0 0 0 0 1.41zm2.82-2.82a1 1 0 0 0-1.41 0l-4.24 4.24a3 3 0 0 0 4.24 4.24l1.42-1.41-1.42-1.42-1.41 1.42a1 1 0 1 1-1.42-1.42l4.24-4.24a1 1 0 0 0 0-1.41z'
  };
  function icon(name) {
    var NS = 'http://www.w3.org/2000/svg';
    var svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('class', 'ico-svg');
    svg.setAttribute('aria-hidden', 'true');
    var path = document.createElementNS(NS, 'path');
    path.setAttribute('d', ICON_PATHS[name] || ICON_PATHS.link);
    svg.appendChild(path);
    return svg;
  }
  function robloxUrl() {
    var c = state.content || {};
    var s = (c.socials || []).filter(function (x) { return x.type === 'roblox'; })[0];
    if (s) return s.url;
    return c.robloxGroupId ? 'https://www.roblox.com/groups/' + c.robloxGroupId : '';
  }
  function brandBtn(type, url, label, extra) {
    return h('a', { class: 'social brand-' + type + (extra ? ' ' + extra : ''), href: url, target: '_blank', rel: 'noopener noreferrer', 'aria-label': label, title: label }, icon(type), label ? h('span', { text: label }) : null);
  }

  var prefetchedGets = {};
  function api(method, path, body) {
    if (method === 'GET' && prefetchedGets[path]) {
      var hit = prefetchedGets[path];
      delete prefetchedGets[path];
      return hit;
    }
    var timeoutMs = method === 'GET' ? 12000 : 20000;
    function run(attempt) {
      var ctrl = typeof AbortController === 'function' ? new AbortController() : null;
      var timer = ctrl ? setTimeout(function () { ctrl.abort(); }, timeoutMs) : null;
      var opts = { method: method, credentials: 'same-origin', headers: { Accept: 'application/json' } };
      if (ctrl) opts.signal = ctrl.signal;
      if (body !== undefined) { opts.headers['Content-Type'] = 'application/json'; opts.body = JSON.stringify(body); }
      return fetch(BASE + '/api' + path, opts).then(function (r) {
        if (timer) clearTimeout(timer);
        if (method === 'GET' && attempt < 1 && (r.status === 502 || r.status === 503 || r.status === 504)) {
          return new Promise(function (res) { setTimeout(res, 600); }).then(function () { return run(attempt + 1); });
        }
        return r.json().catch(function () { return {}; }).then(function (data) {
          if (!r.ok) {
            var err = new Error(data.error || ('İstek başarısız (' + r.status + ')'));
            err.status = r.status; err.data = data;
            throw err;
          }
          return data;
        });
      }, function (err) {
        if (timer) clearTimeout(timer);
        if (method === 'GET' && attempt < 1) {
          return new Promise(function (res) { setTimeout(res, 500); }).then(function () { return run(attempt + 1); });
        }
        if (err && err.name === 'AbortError') {
          var te = new Error('Sunucu zamanında yanıt vermedi. Lütfen tekrar dene.');
          te.status = 504;
          throw te;
        }
        throw err;
      });
    }
    return run(0);
  }

  // ── Güvenli Markdown alt kümesi ──────────────────────────────────────────
  function inline(s) {
    // s zaten kaçırılmış metin
    s = s.replace(/`([^`]+)`/g, '<code>$1</code>');
    s = s.replace(/!\[([^\]]*)\]\((https:\/\/[^\s)]+|\/public\/[\w\-./]+)\)/g, function (_, alt, url) {
      return '<img src="' + url + '" alt="' + alt + '" loading="lazy" referrerpolicy="no-referrer">';
    });
    s = s.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer nofollow">$1</a>');
    s = s.replace(/\[([^\]]+)\]\((\/[\w\-\/]*)\)/g, function (_, text, p) { return '<a href="' + BASE + p + '" data-link="1">' + text + '</a>'; });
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

  function formsCtx() {
    return {
      api: api, link: link, go: go, toast: toast, spinner: spinner, setTitle: setTitle,
      fmtDate: fmtDate, avatarImg: avatarImg, videoBox: videoBox, loginCard: loginCard,
      session: state.session || { user: null, access: {} },
      categories: (state.content && state.content.wikiCategories) || [],
      base: BASE,
    };
  }

  var routes = [
    [/^\/$/, pageHome],
    [/^\/wiki\/?$/, pageWiki],
    [/^\/wiki\/yaz\/?$/, function () { return pageEditor(null); }],
    [/^\/wiki\/([\w-]+)\/duzenle\/?$/, function (m) { return pageEditor(m[1]); }],
    [/^\/wiki\/([\w-]+)\/?$/, function (m) { return pagePost(m[1]); }],
    [/^\/ozel-wiki\/?$/, pageRankWiki],
    [/^\/ozel-wiki\/yaz\/?$/, function () { return pageRankWikiEditor(null); }],
    [/^\/ozel-wiki\/([\w-]+)\/duzenle\/?$/, function (m) { return pageRankWikiEditor(m[1]); }],
    [/^\/ozel-wiki\/([\w-]+)\/?$/, function (m) { return pageRankWikiPost(m[1]); }],
    [/^\/formlar\/?$/, function () { return window.TMTForms.pageFormsList(formsCtx()); }],
    [/^\/formlar\/olustur\/?$/, function () { return window.TMTForms.pageFormBuilder(formsCtx(), null, 'questions'); }],
    [/^\/formlar\/([\w-]+)\/duzenle\/?$/, function (m) { return window.TMTForms.pageFormBuilder(formsCtx(), m[1], 'questions'); }],
    [/^\/formlar\/([\w-]+)\/yanitlar\/?$/, function (m) { return window.TMTForms.pageFormBuilder(formsCtx(), m[1], 'responses'); }],
    [/^\/formlar\/([\w-]+)\/?$/, function (m) { return window.TMTForms.pageFormFill(formsCtx(), m[1]); }],
    [/^\/hesap\/?$/, pageAccount],
    [/^\/profil\/(\d+)\/?$/, function (m) { return pageProfile(m[1]); }],
    [/^\/canli-destek\/?$/, pageSupport],
    [/^\/canli-destek\/([\w-]+)\/?$/, function (m) { return pageTicket(m[1]); }],
    [/^\/yonetim\/?$/, pageAdmin],
    [/^\/yasal\/?$/, function () { return pageLegal(null); }],
    [/^\/yasal\/([\w-]+)\/?$/, function (m) { return pageLegal(m[1]); }],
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
      s.access && (s.access.hasRankWiki || s.access.admin) ? navLink('/ozel-wiki', 'Özel Wiki', path.indexOf('/ozel-wiki') === 0) : null,
      navLink('/formlar', 'Formlar', path.indexOf('/formlar') === 0),
      navLink('/canli-destek', 'Canlı Destek', path.indexOf('/canli-destek') === 0),
      s.access && s.access.admin ? navLink('/yonetim', 'Yönetim', path.indexOf('/yonetim') === 0) : null,
      state.content && state.content.discordInvite ? brandBtn('discord', state.content.discordInvite, '', 'icon-only') : null,
      state.content && robloxUrl() ? brandBtn('roblox', robloxUrl(), '', 'icon-only') : null,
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
  function renderFooter() {
    var c = state.content || {};
    var f = clear(document.getElementById('footer'));
    f.appendChild(h('div', { class: 'wrap' },
      h('div', null,
        h('div', { class: 'brand' }, h('img', { src: '/public/tmt/logo.webp', alt: '' }), h('span', { text: 'TMT' })),
        h('p', { class: 'muted small', text: c.footerText || '' }),
        h('div', { class: 'footer-links' }, link('/wiki', null, 'Wiki'), link('/formlar', null, 'Formlar'), link('/canli-destek', null, 'Canlı Destek'), link('/hesap', null, 'Hesabım')),
        h('div', { class: 'footer-links legal' }, link('/yasal/hizmet-sartlari', null, 'Hizmet Şartları'), link('/yasal/gizlilik', null, 'Gizlilik'), link('/yasal/kvkk', null, 'KVKK'), link('/yasal/cerez-politikasi', null, 'Çerezler'), link('/yasal/topluluk-kurallari', null, 'Topluluk Kuralları'), link('/yasal/cocuk-guvenligi', null, 'Çocuk Güvenliği'))),
      h('div', null,
        h('p', { class: 'small muted', text: 'Bizi takip edin' }),
        h('div', { class: 'socials' }, (c.socials || []).map(function (s) {
          return brandBtn(s.type, s.url, s.label || SOCIAL_LABEL[s.type] || 'Bağlantı');
        })))));
  }

  // ── Yasal metinler ───────────────────────────────────────────────────────
  function pageLegal(slug) {
    if (!slug) {
      return api('GET', '/yasal').then(function (r) {
        setTitle('Yasal Metinler');
        return h('div', { class: 'wrap' },
          h('div', { class: 'page-head' }, h('h1', { text: 'Yasal Metinler' }), h('p', { class: 'muted', text: 'TMT sitesini kullanırken geçerli olan kurallar ve gizlilik bilgileri.' })),
          h('div', { class: 'legal-grid' }, r.docs.map(function (d) {
            return link('/yasal/' + d.slug, { class: 'card legal-card' }, h('h3', { text: d.title }), h('p', { class: 'muted small', text: d.summary }));
          })));
      });
    }
    return api('GET', '/yasal/' + encodeURIComponent(slug)).then(function (d) {
      setTitle(d.title);
      return h('div', { class: 'wrap' },
        h('div', { class: 'page-head' },
          h('p', { class: 'muted small', text: 'Yasal · Son güncelleme: ' + fmtDate(d.updated) }),
          h('h1', { text: d.title }),
          h('p', { class: 'muted', text: d.summary })),
        h('div', { class: 'post-layout legal-layout' },
          h('aside', { class: 'card legal-nav' },
            h('p', { class: 'small muted', text: 'Diğer metinler' }),
            d.docs.map(function (x) { return link('/yasal/' + x.slug, { class: 'navlink' + (x.slug === d.slug ? ' active' : '') }, x.title); }),
            link('/canli-destek', { class: 'btn primary block' }, 'Canlı Destek')),
          h('article', { class: 'card' }, renderMarkdown(d.body))));
    });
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
          c.discordInvite ? h('a', { class: 'btn brand-discord', href: c.discordInvite, target: '_blank', rel: 'noopener noreferrer' }, icon('discord'), "Discord'a Katıl") : null,
          robloxUrl() ? h('a', { class: 'btn brand-roblox', href: robloxUrl(), target: '_blank', rel: 'noopener noreferrer' }, icon('roblox'), 'Roblox Grubu') : null,
          h('a', { class: 'btn', href: '#hakkimizda', text: 'Hakkımızda' }),
          (c.projects || []).length ? h('a', { class: 'btn', href: '#projeler', text: 'Projelerimiz' }) : null,
          hero.trailerUrl ? h('a', { class: 'btn ghost', href: hero.trailerUrl, target: '_blank', rel: 'noopener noreferrer', text: '▶ Fragman' }) : null)),
      h('img', { class: 'hero-img', src: assetUrl(hero.image), alt: 'TMT', width: '560', height: '560' }))));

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
          var rawImgs = Array.isArray(p.images) && p.images.length ? p.images.slice() : (p.image ? [p.image] : []);
          var imgs = rawImgs.filter(Boolean).map(resolveMediaUrl);
          var mediaBlock = null;
          if (imgs.length) {
            var activeIdx = 0;
            var mainImg = !p.video ? h('img', {
              class: 'cover proj-main-img',
              src: imgs[0],
              alt: p.title || '',
              loading: 'lazy',
              onclick: function () { openLightbox(imgs, activeIdx); }
            }) : null;
            var strip = (imgs.length > 1 || p.video) ? h('div', { class: 'proj-gallery' }, imgs.map(function (src, i) {
              var th = h('button', {
                type: 'button',
                class: 'proj-thumb' + (i === 0 && !p.video ? ' active' : ''),
                'aria-label': (p.title || 'Proje') + ' görsel ' + (i + 1),
                onclick: function () {
                  if (mainImg) {
                    activeIdx = i;
                    mainImg.src = src;
                    strip.querySelectorAll('.proj-thumb').forEach(function (el, j) { el.classList.toggle('active', j === i); });
                  } else {
                    openLightbox(imgs, i);
                  }
                }
              }, h('img', { src: src, alt: '', loading: 'lazy' }));
              return th;
            })) : null;
            mediaBlock = h('div', { class: 'proj-media' }, mainImg, strip);
          }
          return h('article', { class: 'card project' },
            p.video ? videoBox(p.video) : null,
            mediaBlock,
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
          link('/formlar/olustur', { class: 'btn' }, '+ Form Ekle'),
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
    return h('div', { class: 'post-row' + (p.cover ? ' has-cover' : '') },
      h('div', { class: 'ico', 'aria-hidden': 'true', text: p.pinned ? '📌' : '📄' }),
      h('div', { class: 'post-row-body' },
        h('div', { class: 'chips' },
          p.category ? h('span', { class: 'badge', text: p.category }) : null,
          p.status === 'draft' ? h('span', { class: 'badge warn', text: 'Taslak' }) : null),
        h('h3', null, link('/wiki/' + p.id, null, p.title)),
        p.summary ? h('p', { class: 'muted', text: p.summary }) : null,
        h('div', { class: 'post-meta' },
          link('/profil/' + p.authorId, null, p.authorName), h('span', { text: '·' }),
          h('span', { text: fmtDate(p.updatedAt) }), h('span', { text: '·' }),
          h('span', { text: '💬 ' + (p.commentCount || 0) }))),
      p.cover
        ? link('/wiki/' + p.id, { class: 'post-thumb', 'aria-label': p.title }, h('img', { src: p.cover, alt: '', loading: 'lazy', referrerpolicy: 'no-referrer', onerror: function () { this.parentNode.remove(); } }))
        : link('/wiki/' + p.id, { class: 'go' }, 'Yazıyı Oku →'));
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
            p.cover ? h('img', { class: 'aside-cover', src: p.cover, alt: p.title, referrerpolicy: 'no-referrer', onerror: function () { this.remove(); } }) : null,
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
              p.contentFormat === 'doc' && window.TMTDocEditor
                ? window.TMTDocEditor.renderDoc(p.content, p.docSettings, { videoBox: videoBox, base: BASE })
                : renderMarkdown(p.content)),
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
      if (window.TMTDocEditor && typeof window.TMTDocEditor.createEditor === 'function') {
        return window.TMTDocEditor.createEditor({
          post: p,
          postId: id || null,
          isEdit: !!id,
          isAdmin: !!s.access.admin,
          categories: state.content.wikiCategories || [],
          toast: toast,
          videoBox: videoBox,
          base: BASE,
          onCancel: function () { go(id ? '/wiki/' + id : '/wiki'); },
          onSubmit: function (body) {
            return (id ? api('PUT', '/wiki/' + id, body) : api('POST', '/wiki', body)).then(function (r) {
              toast('Kaydedildi.', 'ok');
              go('/wiki/' + r.id);
            });
          },
        });
      }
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

  // ── Rütbeye Özel Wiki (Personel / General Wiki vb.) ──────────────────────
  function rankPostRow(p) {
    return h('div', { class: 'post-row' + (p.cover ? ' has-cover' : '') },
      h('div', { class: 'ico', 'aria-hidden': 'true', text: p.pinned ? '📌' : '🔒' }),
      h('div', { class: 'post-row-body' },
        h('div', { class: 'chips' },
          p.status === 'draft' ? h('span', { class: 'badge warn', text: 'Taslak' }) : null),
        h('h3', null, link('/ozel-wiki/' + p.id, null, p.title)),
        p.summary ? h('p', { class: 'muted', text: p.summary }) : null,
        h('div', { class: 'post-meta' },
          link('/profil/' + p.authorId, null, p.authorName), h('span', { text: '·' }),
          h('span', { text: fmtDate(p.updatedAt) }))),
      p.cover
        ? link('/ozel-wiki/' + p.id, { class: 'post-thumb', 'aria-label': p.title }, h('img', { src: p.cover, alt: '', loading: 'lazy', referrerpolicy: 'no-referrer', onerror: function () { this.parentNode.remove(); } }))
        : link('/ozel-wiki/' + p.id, { class: 'go' }, 'Belgeyi Oku →'));
  }

  function pageRankWiki() {
    setTitle('Özel Wiki');
    var s = state.session;
    if (!s.user) return loginCard('Rütbeye özel wiki belgelerini görmek için giriş yapmalısın.');
    var params = new URLSearchParams(location.search);
    var activeId = params.get('bolum') || '';
    var q = params.get('q') || '';
    return api('GET', '/ozel-wiki/bolumler').then(function (data) {
      var sections = data.sections || [];
      var userRank = data.userRank || null;
      var canManage = !!data.canManage;
      if (!sections.length) {
        return h('div', { class: 'wrap empty' },
          h('h2', { text: 'Erişilebilir Özel Wiki Bulunmuyor' }),
          h('p', { class: 'muted', text: userRank ? ('Mevcut rütben: ' + userRank.label + '. Bu rütbe aralığına tanımlı özel wiki bölümü bulunmuyor.') : 'TMT Discord sunucusunda tanımlı bir rütben bulunamadı. Rütben eşlendikten sonra yetkili olduğun özel wiki bölümleri burada görünür.' }),
          canManage ? link('/yonetim', { class: 'btn grad' }, 'Yönetim Panelinden Oluştur') : link('/wiki', { class: 'btn' }, 'Genel Wiki’ye Dön'));
      }
      if (!activeId || !sections.some(function (x) { return x.id === activeId; })) activeId = sections[0].id;
      var grid = h('div', { class: 'rw-grid' });
      var listBox = h('div', { class: 'card' }, spinner());
      var search = h('input', { class: 'input search', type: 'search', placeholder: 'Bu bölümde belge ara…', value: q, 'aria-label': 'Özel wiki ara', maxlength: '60' });
      var newBtnWrap = h('span');
      var t;
      search.addEventListener('input', function () {
        clearTimeout(t);
        t = setTimeout(function () { q = search.value.trim(); loadPosts(); }, 300);
      });
      function renderNewBtn() {
        clear(newBtnWrap);
        if (canManage) {
          newBtnWrap.appendChild(link('/ozel-wiki/yaz?bolum=' + encodeURIComponent(activeId), { class: 'btn grad' }, '+ Yeni Belge'));
        }
      }
      function renderSections() {
        clear(grid);
        sections.forEach(function (sec) {
          var card = h('button', {
            type: 'button',
            class: 'rw-card' + (sec.id === activeId ? ' active' : ''),
            onclick: function () { activeId = sec.id; renderSections(); renderNewBtn(); loadPosts(); },
          },
            h('div', { class: 'rw-card-head' },
              h('div', { class: 'rw-card-title' }, h('span', { class: 'rw-card-ico', text: sec.icon || '📁' }), h('span', { text: sec.name })),
              h('span', { class: 'rw-range', text: '🔒 ' + sec.rangeLabel })),
            sec.description ? h('p', { class: 'rw-card-desc', text: sec.description }) : null,
            h('div', { class: 'rw-card-foot' },
              h('span', { text: sec.allowHigher ? (sec.minRankInfo.label + ' ve üstü') : (sec.minRankInfo.label + ' — ' + sec.maxRankInfo.label) }),
              h('span', { text: (sec.postCount || 0) + ' belge' })));
          grid.appendChild(card);
        });
      }
      function loadPosts() {
        var qs = new URLSearchParams();
        if (activeId) qs.set('bolum', activeId);
        if (q) qs.set('q', q);
        history.replaceState(null, '', BASE + '/ozel-wiki' + (qs.toString() ? '?' + qs : ''));
        clear(listBox).appendChild(spinner());
        var apiQs = q ? ('?q=' + encodeURIComponent(q)) : '';
        api('GET', '/ozel-wiki/bolumler/' + encodeURIComponent(activeId) + '/yazilar' + apiQs).then(function (r) {
          clear(listBox);
          var posts = r.posts || [];
          if (!posts.length) {
            listBox.appendChild(h('div', { class: 'empty', text: q ? 'Bu aramaya uygun belge bulunamadı.' : 'Bu bölümde henüz belge eklenmemiş.' }));
            return;
          }
          posts.forEach(function (p) { listBox.appendChild(rankPostRow(p)); });
        }).catch(function (e) { clear(listBox).appendChild(h('div', { class: 'empty', text: e.message })); });
      }
      renderSections();
      renderNewBtn();
      loadPosts();
      return h('div', { class: 'wrap' },
        h('div', { class: 'page-head toolbar' },
          h('div', null,
            h('h1', { text: 'Özel Wiki' }),
            h('p', { class: 'muted', text: 'Rütbene özel bilgilendirme, rehber ve resmi dokümanlar.' })),
          h('div', { class: 'btn-row' },
            userRank ? h('span', { class: 'rw-rank-pill', text: '🎖️ ' + userRank.label }) : null,
            canManage ? link('/yonetim', { class: 'btn' }, '⚙ Bölümleri Yönet') : null,
            newBtnWrap)),
        grid,
        h('div', { class: 'toolbar' }, search),
        listBox);
    });
  }

  function pageRankWikiPost(id) {
    var s = state.session;
    if (!s.user) return loginCard('Bu özel belgeyi okumak için giriş yapmalısın.');
    return api('GET', '/ozel-wiki/yazilar/' + encodeURIComponent(id)).then(function (p) {
      setTitle(p.title);
      var sec = p.section || {};
      var backUrl = sec.id ? ('/ozel-wiki?bolum=' + encodeURIComponent(sec.id)) : '/ozel-wiki';
      return h('div', { class: 'wrap' },
        h('div', { class: 'page-head toolbar' }, h('h1', { text: p.title }), link(backUrl, { class: 'btn' }, '← Özel Wiki’ye Dön')),
        h('div', { class: 'post-layout' },
          h('aside', { class: 'card' },
            p.cover ? h('img', { class: 'aside-cover', src: p.cover, alt: p.title, referrerpolicy: 'no-referrer', onerror: function () { this.remove(); } }) : null,
            h('h3', { text: 'Belge Bilgileri' }),
            h('div', { class: 'chips' },
              sec.name ? h('span', { class: 'rw-range', text: '🔒 ' + sec.name + ' (' + (sec.rangeLabel || '') + ')' }) : null,
              p.status === 'draft' ? h('span', { class: 'badge warn', text: 'Taslak' }) : null),
            p.summary ? h('p', { class: 'muted', text: p.summary }) : null,
            h('div', { class: 'info-list' },
              h('div', null, h('div', { class: 'k', text: 'Yazan' }), link('/profil/' + p.authorId, null, h('b', { text: p.authorName }))),
              h('div', null, h('div', { class: 'k', text: 'Son Güncelleme' }), h('div', { text: fmtDate(p.updatedAt, true) }))),
            h('div', { class: 'btn-row' },
              h('button', { class: 'btn sm', type: 'button', text: '🔗 Bağlantıyı Kopyala', onclick: function () {
                navigator.clipboard.writeText(location.href).then(function () { toast('Bağlantı kopyalandı.', 'ok'); });
              } })),
            p.canEdit ? h('div', { class: 'btn-row section-gap' },
              link('/ozel-wiki/' + p.id + '/duzenle', { class: 'btn sm' }, '✎ Düzenle'),
              h('button', { class: 'btn sm danger', type: 'button', text: 'Sil', onclick: function () {
                if (!confirm('Bu özel wiki belgesi kalıcı olarak silinsin mi?')) return;
                api('DELETE', '/ozel-wiki/yazilar/' + p.id).then(function () { toast('Belge silindi.', 'ok'); go(backUrl); }).catch(function (e) { toast(e.message, 'bad'); });
              } })) : null),
          h('article', null,
            h('div', { class: 'card pad-lg' },
              p.contentFormat === 'doc' && window.TMTDocEditor
                ? window.TMTDocEditor.renderDoc(p.content, p.docSettings, { videoBox: videoBox, base: BASE })
                : renderMarkdown(p.content)))));
    });
  }

  function pageRankWikiEditor(id) {
    var s = state.session;
    if (!s.user) return loginCard('Özel wiki belgesi yazmak için giriş yapmalısın.');
    if (!s.access.admin) return h('div', { class: 'wrap empty' }, h('h2', { text: 'Yetkisiz' }), h('p', { class: 'muted', text: 'Özel wiki belgelerini yalnızca site yetkilileri oluşturabilir veya düzenleyebilir.' }));
    var defaultWikiId = new URLSearchParams(location.search).get('bolum') || '';
    var reqs = [api('GET', '/ozel-wiki/bolumler')];
    if (id) reqs.push(api('GET', '/ozel-wiki/yazilar/' + encodeURIComponent(id)));
    return Promise.all(reqs).then(function (res) {
      var sections = (res[0] && res[0].sections) || [];
      if (!sections.length) {
        return h('div', { class: 'wrap empty' },
          h('h2', { text: 'Önce bir Özel Wiki bölümü oluştur' }),
          h('p', { class: 'muted', text: 'Belge ekleyebilmek için Yönetim Paneli → Rütbe Wiki sekmesinden en az bir rütbe aralığı tanımlamalısın.' }),
          link('/yonetim', { class: 'btn grad' }, 'Yönetim Paneline Git'));
      }
      var p = res[1] || { title: '', summary: '', wikiId: defaultWikiId || sections[0].id, cover: '', content: '', status: 'published', pinned: false };
      var chosenWikiId = p.wikiId || defaultWikiId || sections[0].id;
      var editorPost = Object.assign({}, p, { category: chosenWikiId });
      setTitle(id ? 'Özel Belgeyi Düzenle' : 'Yeni Özel Wiki Belgesi');
      var catOptions = sections.map(function (sec) {
        return { value: sec.id, label: (sec.icon || '📁') + ' ' + sec.name + ' (' + sec.rangeLabel + ')' };
      });
      if (window.TMTDocEditor && typeof window.TMTDocEditor.createEditor === 'function') {
        return window.TMTDocEditor.createEditor({
          post: editorPost,
          postId: id || null,
          isEdit: !!id,
          isAdmin: true,
          categories: catOptions,
          categoryLabel: 'Özel Wiki Bölümü',
          categoryEmptyLabel: false,
          toast: toast,
          videoBox: videoBox,
          base: BASE,
          onCancel: function () { go(id ? '/ozel-wiki/' + id : ('/ozel-wiki?bolum=' + encodeURIComponent(chosenWikiId))); },
          onSubmit: function (body) {
            var payload = Object.assign({}, body, { wikiId: body.category || chosenWikiId });
            return (id ? api('PUT', '/ozel-wiki/yazilar/' + id, payload) : api('POST', '/ozel-wiki/yazilar', payload)).then(function (r) {
              toast('Özel belge kaydedildi.', 'ok');
              go('/ozel-wiki/' + r.id);
            });
          },
        });
      }
      return h('div', { class: 'wrap empty', text: 'Belge düzenleyici yüklenemedi.' });
    });
  }

  // ── Hesap ve profil ──────────────────────────────────────────────────────
  // ── Giriş: Discord / Roblox ve alt yolları ────────────────────────────────
  var altPollTimer = null;
  function stopAltPoll() { if (altPollTimer) { clearTimeout(altPollTimer); altPollTimer = null; } }

  function loginCard(msg) {
    setTitle('Giriş Yap');
    stopAltPoll();
    var err = new URLSearchParams(location.search).get('hata');
    var panel = h('div', { class: 'alt-panel' });
    var openKey = null;

    function choose(key, builder) {
      stopAltPoll();
      api('POST', '/giris/iptal', {}).catch(function () {});
      if (openKey === key) { openKey = null; clear(panel); return; }
      openKey = key;
      clear(panel);
      append(panel, builder());
    }
    function backBtn() {
      return h('button', { class: 'btn ghost sm', type: 'button', onclick: function () { stopAltPoll(); api('POST', '/giris/iptal', {}).catch(function () {}); openKey = null; clear(panel); } }, '← Vazgeç');
    }
    function waitLine(text) {
      return h('p', { class: 'small muted alt-wait' }, h('span', { class: 'alt-dot' }), text);
    }
    function poll(statusEl) {
      stopAltPoll();
      var started = Date.now();
      function tick() {
        if (!document.body.contains(statusEl)) return stopAltPoll();
        api('GET', '/giris/durum').then(function (r) {
          if (r.status === 'done') { toast('Giriş yapıldı.', 'ok'); location.href = BASE + '/hesap'; return; }
          if (r.status === 'rejected') { statusEl.textContent = 'Giriş isteği reddedildi. Yeniden deneyebilirsin.'; statusEl.className = 'badge bad'; return; }
          if (r.status === 'expired' || r.status === 'none' || Date.now() - started > 10 * 60 * 1000) { statusEl.textContent = 'Süre doldu, yeniden dene.'; statusEl.className = 'badge warn'; return; }
          altPollTimer = setTimeout(tick, 3000);
        }, function () { altPollTimer = setTimeout(tick, 5000); });
      }
      altPollTimer = setTimeout(tick, 2500);
    }
    function copyBtn(text) {
      return h('button', { class: 'btn sm', type: 'button', onclick: function () {
        (navigator.clipboard ? navigator.clipboard.writeText(text) : Promise.reject()).then(function () { toast('Kopyalandı.', 'ok'); }, function () { toast('Kopyalanamadı, elle seç.', 'warn'); });
      } }, 'Kopyala');
    }
    function usernameForm(label, hint, placeholder, submitText, onSubmit) {
      var input = h('input', { class: 'input', type: 'text', placeholder: placeholder, maxlength: '40', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false' });
      var btn = h('button', { class: 'btn primary block', type: 'submit' }, submitText);
      var errEl = h('p', { class: 'badge bad', hidden: true });
      var form = h('form', { class: 'alt-form', onsubmit: function (e) {
        e.preventDefault();
        var v = input.value.trim();
        if (!v) { input.focus(); return; }
        btn.disabled = true; errEl.hidden = true;
        onSubmit(v).then(null, function (ex) { errEl.textContent = ex.message; errEl.hidden = false; }).then(function () { btn.disabled = false; });
      } }, field(label, input, hint), errEl, btn);
      setTimeout(function () { input.focus(); }, 30);
      return form;
    }

    // Discord · kodla
    function discordCodeFlow() {
      var box = h('div', { class: 'alt-box' }, h('p', { class: 'muted', text: 'Kod hazırlanıyor...' }));
      api('POST', '/giris/discord-kod', {}).then(function (r) {
        var status = waitLine('Kodu bota gönderdiğinde giriş otomatik tamamlanacak...');
        clear(box);
        append(box, [
          h('h3', { text: 'Kodla Giriş' }),
          h('ol', { class: 'alt-steps' },
            h('li', null, 'Aşağıdaki kodu kopyala.'),
            h('li', null, r.dmUrl ? h('a', { href: r.dmUrl, target: '_blank', rel: 'noopener noreferrer' }, r.botName + ' botuna DM aç') : (r.botName + ' botuna Discord\'dan DM aç'), ' ve kodu mesaj olarak gönder.'),
            h('li', null, 'Bot onaylayınca bu sayfa kendiliğinden açılır.')),
          h('div', { class: 'alt-code' }, h('code', { text: r.code }), copyBtn(r.code)),
          status,
          h('p', { class: 'small muted', text: 'Kod 10 dakika geçerli ve tek kullanımlık. Kodu kimseyle paylaşma.' }),
          backBtn()
        ]);
        poll(status);
      }, function (ex) { clear(box); append(box, [h('p', { class: 'badge bad', text: ex.message }), backBtn()]); });
      return box;
    }

    // Discord · DM onayı
    function discordDmFlow() {
      var box = h('div', { class: 'alt-box' });
      append(box, [
        h('h3', { text: 'DM Onayıyla Giriş' }),
        h('p', { class: 'small muted', text: 'Bot sana Discord\'dan bir onay mesajı atar. TMT sunucusunda olman gerekir.' }),
        usernameForm('Discord kullanıcı adın', 'Görünen adın değil, @ ile başlayan kullanıcı adın (ya da Discord ID\'n).', 'ornek_kullanici', 'Onay İsteği Gönder', function (v) {
          return api('POST', '/giris/discord-dm', { kullanici: v }).then(function (r) {
            var status = waitLine('Discord DM\'inden onaylamanı bekliyoruz...');
            clear(box);
            append(box, [
              h('h3', { text: 'Discord\'una bak' }),
              h('p', null, h('b', { text: '@' + r.username }), ' hesabına bir DM gönderdik. Mesajdaki butonlardan bu sayıyı seç:'),
              h('div', { class: 'alt-number', text: String(r.number) }),
              status,
              h('p', { class: 'small muted', text: 'DM gelmediyse Discord\'da "Sunucu üyelerinden doğrudan mesaj" ayarının açık olduğundan emin ol.' }),
              backBtn()
            ]);
            poll(status);
          });
        }),
        backBtn()
      ]);
      return box;
    }

    // Roblox · arkadaşlık isteği
    function robloxFriendFlow() {
      var box = h('div', { class: 'alt-box' });
      append(box, [
        h('h3', { text: 'Arkadaşlık İsteğiyle Giriş' }),
        h('p', { class: 'small muted', text: 'Botumuz Roblox hesabına arkadaşlık isteği gönderir; kabul edince giriş yapılır ve bot seni arkadaşlıktan çıkarır.' }),
        usernameForm('Roblox kullanıcı adın', 'Roblox hesabın daha önce Discord hesabına bağlanmış olmalı.', 'RobloxKullaniciAdi', 'Arkadaşlık İsteği Gönder', function (v) {
          return api('POST', '/giris/roblox-arkadas', { kullanici: v }).then(function (r) {
            var status = waitLine('Arkadaşlık isteğini kabul etmeni bekliyoruz...');
            clear(box);
            append(box, [
              h('h3', { text: 'Roblox\'ta isteği kabul et' }),
              h('p', null, h('b', { text: r.robloxUsername }), ' hesabına arkadaşlık isteği gönderildi. Roblox\'ta arkadaşlık isteklerine girip kabul et.'),
              h('a', { class: 'btn brand-roblox block', href: 'https://www.roblox.com/users/friends#!/friend-requests', target: '_blank', rel: 'noopener noreferrer' }, icon('roblox'), 'Arkadaşlık İsteklerini Aç'),
              status,
              backBtn()
            ]);
            poll(status);
          });
        }),
        backBtn()
      ]);
      return box;
    }

    // Roblox · profil kodu
    function robloxProfileFlow() {
      var box = h('div', { class: 'alt-box' });
      append(box, [
        h('h3', { text: 'Profil Koduyla Giriş' }),
        h('p', { class: 'small muted', text: 'Sana bir kod veririz; Roblox profil açıklamana yazarsın, biz de kontrol edip seni içeri alırız.' }),
        usernameForm('Roblox kullanıcı adın', 'Roblox hesabın daha önce Discord hesabına bağlanmış olmalı.', 'RobloxKullaniciAdi', 'Kod Al', function (v) {
          return api('POST', '/giris/roblox-profil', { kullanici: v }).then(function (r) {
            var status = waitLine('Kod profilinde görünür görünmez giriş yapılacak...');
            clear(box);
            append(box, [
              h('h3', { text: 'Kodu profiline yaz' }),
              h('ol', { class: 'alt-steps' },
                h('li', null, 'Kodu kopyala.'),
                h('li', null, h('a', { href: r.profileUrl, target: '_blank', rel: 'noopener noreferrer' }, 'Roblox profiline'), ' git, "Hakkında" (açıklama) kısmına yapıştır ve kaydet.'),
                h('li', null, 'Giriş yapınca kodu açıklamandan silebilirsin.')),
              h('div', { class: 'alt-code' }, h('code', { text: r.code }), copyBtn(r.code)),
              status,
              backBtn()
            ]);
            poll(status);
          });
        }),
        backBtn()
      ]);
      return box;
    }

    function subBtn(key, label, desc, builder) {
      return h('button', { class: 'alt-option', type: 'button', onclick: function () { choose(key, builder); } },
        h('b', { text: label }), h('span', { class: 'small muted', text: desc }));
    }

    var discordMore = h('div', { class: 'alt-options', hidden: true },
      subBtn('dc-code', 'Kodla giriş', 'Kodu bota DM\'den gönder', discordCodeFlow),
      subBtn('dc-dm', 'DM onayıyla giriş', 'Bot Discord\'dan onay ister', discordDmFlow));
    var robloxMore = h('div', { class: 'alt-options', hidden: true },
      subBtn('rb-friend', 'Arkadaşlık isteğiyle', 'Bot Roblox\'tan istek atar', robloxFriendFlow),
      subBtn('rb-profile', 'Profil koduyla', 'Kodu profil açıklamana yaz', robloxProfileFlow));
    function toggle(el, other) {
      return function () { el.hidden = !el.hidden; other.hidden = true; clear(panel); openKey = null; stopAltPoll(); };
    }

    return h('div', { class: 'wrap' }, h('div', { class: 'card pad-lg login-card' },
      h('img', { class: 'logo', src: '/public/tmt/logo.webp', alt: '' }),
      h('h2', { text: 'Hesabına Giriş Yap' }),
      h('p', { class: 'muted', text: msg || 'TMT hesabına Discord ya da Roblox ile giriş yap.' }),
      err ? h('p', { class: 'badge bad', text: 'Giriş tamamlanamadı, tekrar dene.' }) : null,
      h('div', { class: 'login-group' },
        h('a', { class: 'btn brand-discord block', href: BASE + '/giris/discord' }, icon('discord'), 'Discord ile Giriş Yap'),
        h('button', { class: 'alt-toggle small', type: 'button', onclick: toggle(discordMore, robloxMore) }, 'Diğer Discord giriş yolları ▾'),
        discordMore),
      h('div', { class: 'login-group' },
        h('button', { class: 'btn brand-roblox block', type: 'button', onclick: toggle(robloxMore, discordMore) }, icon('roblox'), 'Roblox ile Giriş Yap'),
        robloxMore),
      panel,
      h('p', { class: 'small muted section-gap', text: 'Giriş yaparak wiki yorumları ve canlı destek gibi özellikleri kullanabilirsin.' }),
      link('/', { class: 'small muted' }, '← Ana Sayfaya Dön')));
  }

  function pageAccount() {
    var s = state.session;
    if (!s.user) return loginCard();
    setTitle('Hesabım');
    var u = s.user;
    var qp = new URLSearchParams(location.search);
    if (qp.get('roblox') === '1') toast('Roblox hesabın bağlandı.', 'ok');
    else if (qp.get('hata') === 'roblox') toast('Roblox hesabı bağlanamadı. Tekrar dene.', 'bad');
    if (qp.has('roblox') || qp.has('hata')) history.replaceState(null, '', BASE + '/hesap');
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
          h('div', { class: 'linked' }, h('div', { class: 'ico brand-discord' }, icon('discord')), h('div', { class: 'grow' }, h('b', { text: 'Discord' }), h('div', { class: 'muted small', text: u.name + (u.inGuild ? ' · TMT sunucusunda' : ' · TMT sunucusunda değil') })), h('span', { class: 'badge ok', text: 'Bağlı' })),
          h('div', { class: 'linked' }, h('div', { class: 'ico brand-roblox' }, icon('roblox')), h('div', { class: 'grow' }, h('b', { text: 'Roblox' }), h('div', { class: 'muted small', text: u.roblox ? u.roblox.name : 'Bağlı değil' })),
            u.roblox ? h('span', { class: 'badge ok', text: 'Bağlı' }) : h('a', { class: 'btn sm', href: BASE + '/giris/roblox', text: 'Bağla' })),
          !u.inGuild && state.content.discordInvite ? h('a', { class: 'btn grad block section-gap', href: state.content.discordInvite, target: '_blank', rel: 'noopener noreferrer', text: 'TMT Discord Sunucusuna Katıl' }) : null,
          h('div', { class: 'btn-row section-gap' },
            s.access.writer ? link('/wiki/yaz', { class: 'btn' }, 'Wiki Yazısı Yaz') : null,
            s.access.writer ? link('/formlar/olustur', { class: 'btn' }, 'Form Ekle') : null,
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
      var aiOut = h('div', { class: 'card section-gap', hidden: true });
      var aiBtn = h('button', { class: 'btn', type: 'button', text: '🤖 Önce TMT AI\'ya Sor', onclick: function () {
        var q = (subject.value.trim() + ' ' + desc.value.trim()).trim();
        if (q.length < 3) return toast('Önce konu veya açıklama kısmına kısaca sorununu yaz.', 'bad');
        aiBtn.disabled = true;
        aiOut.hidden = false;
        clear(aiOut);
        aiOut.appendChild(h('p', { class: 'muted small', text: 'TMT kapanan ticket havuzu ve kuralları inceleniyor…' }));
        api('POST', '/destek/on-inceleme', { category: selected || 'genel', subject: subject.value, description: desc.value }).then(function (r) {
          clear(aiOut);
          aiOut.appendChild(h('strong', { text: '🤖 TMT Destek AI Ön Yanıtı' }));
          aiOut.appendChild(h('p', { style: 'margin:8px 0 0;white-space:pre-wrap;', text: r.answer || '' }));
        }).catch(function (err) {
          clear(aiOut);
          aiOut.appendChild(h('p', { class: 'muted small', text: err.message || 'AI yanıtı alınamadı, doğrudan talep açabilirsin.' }));
        }).then(function () { aiBtn.disabled = false; });
      } });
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
      } }, field('Konu', subject), field('Açıklama', desc), h('div', { class: 'btn-row' }, aiBtn, send), aiOut);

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
      ['ozel-wiki', 'Rütbe Wiki', adminRankWikis],
      ['formlar', 'Formlar', function () { return window.TMTForms.adminForms(formsCtx()); }],
      ['yorumlar', 'Yorumlar', adminComments],
      ['raporlar', 'Bildirimler', adminReports],
      ['yetkiler', 'Yetkiler & Kısıtlamalar', adminRoles],
      ['destek', 'Açık Talepler', adminSupport],
      ['arsiv', 'Ticket Arşivi', adminArchive],
      ['acilis', 'Açılış Töreni Bilgilendirme', adminOpeningCeremony],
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

    function resolveMediaUrl(u) {
    if (!u) return '';
    return u.indexOf('/api/medya/') === 0 ? (BASE + u) : u;
  }

  function compressImageToDataUrl(file) {
    return new Promise(function (resolve, reject) {
      if (!file || !/^image\//.test(file.type || '')) return reject(new Error('Lütfen bir görsel dosyası seç.'));
      if (file.type === 'image/gif' && file.size <= 1400 * 1024) {
        var rGif = new FileReader();
        rGif.onload = function () { resolve(rGif.result); };
        rGif.onerror = function () { reject(new Error('Dosya okunamadı.')); };
        rGif.readAsDataURL(file);
        return;
      }
      var url = URL.createObjectURL(file);
      var img = new Image();
      img.onload = function () {
        URL.revokeObjectURL(url);
        var maxSide = 1400;
        var w = img.naturalWidth || img.width;
        var h2 = img.naturalHeight || img.height;
        if (w > maxSide || h2 > maxSide) {
          var ratio = Math.min(maxSide / w, maxSide / h2);
          w = Math.round(w * ratio);
          h2 = Math.round(h2 * ratio);
        }
        var canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h2;
        var ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0, w, h2);
        var out = canvas.toDataURL('image/webp', 0.82);
        if (out.indexOf('data:image/webp') !== 0) out = canvas.toDataURL('image/jpeg', 0.82);
        if (out.length > 1800 * 1024) out = canvas.toDataURL('image/jpeg', 0.68);
        resolve(out);
      };
      img.onerror = function () { URL.revokeObjectURL(url); reject(new Error('Görsel işlenemedi.')); };
      img.src = url;
    });
  }

  function openLightbox(urls, startIdx) {
    if (!urls || !urls.length) return;
    var idx = Math.max(0, Math.min(startIdx || 0, urls.length - 1));
    var imgEl = h('img', { class: 'tmt-lb-img', src: urls[idx], alt: '' });
    var counter = h('div', { class: 'tmt-lb-count', text: (idx + 1) + ' / ' + urls.length });
    function setIdx(next) {
      idx = (next + urls.length) % urls.length;
      imgEl.src = urls[idx];
      counter.textContent = (idx + 1) + ' / ' + urls.length;
    }
    function close() {
      document.removeEventListener('keydown', onKey);
      ov.remove();
    }
    function onKey(e) {
      if (e.key === 'Escape') close();
      else if (e.key === 'ArrowRight' && urls.length > 1) setIdx(idx + 1);
      else if (e.key === 'ArrowLeft' && urls.length > 1) setIdx(idx - 1);
    }
    var ov = h('div', { class: 'tmt-lightbox', onclick: function (e) { if (e.target === ov) close(); } },
      h('button', { type: 'button', class: 'tmt-lb-close', 'aria-label': 'Kapat', text: '×', onclick: close }),
      urls.length > 1 ? h('button', { type: 'button', class: 'tmt-lb-nav prev', 'aria-label': 'Önceki', text: '‹', onclick: function () { setIdx(idx - 1); } }) : null,
      imgEl,
      urls.length > 1 ? h('button', { type: 'button', class: 'tmt-lb-nav next', 'aria-label': 'Sonraki', text: '›', onclick: function () { setIdx(idx + 1); } }) : null,
      urls.length > 1 ? counter : null);
    document.addEventListener('keydown', onKey);
    document.body.appendChild(ov);
  }

  function imagesField(item, key, maxCount) {
    var limit = maxCount || 12;
    if (!Array.isArray(item[key])) {
      item[key] = item.image ? [item.image] : [];
    }
    var wrap = h('div', { class: 'img-editor' });
    var grid = h('div', { class: 'img-grid' });
    var linkInp = h('input', { class: 'input', maxlength: '600', placeholder: 'https://… görsel bağlantısı yapıştır' });
    var fileInp = h('input', { type: 'file', accept: 'image/png,image/jpeg,image/webp,image/gif', multiple: true, style: 'display:none' });
    var upBtn = h('button', { type: 'button', class: 'btn sm', text: '📁 Görsel Yükle' });
    var addLinkBtn = h('button', { type: 'button', class: 'btn sm ghost', text: '+ Link Ekle' });

    function drawGrid() {
      clear(grid);
      item.image = item[key][0] || '';
      if (!item[key].length) {
        grid.appendChild(h('div', { class: 'muted small', text: 'Henüz görsel eklenmedi.' }));
        return;
      }
      item[key].forEach(function (u, i) {
        grid.appendChild(h('div', { class: 'img-tile' },
          h('img', { src: resolveMediaUrl(u), alt: '', loading: 'lazy', onclick: function () { openLightbox(item[key].map(resolveMediaUrl), i); } }),
          h('div', { class: 'img-tile-actions' },
            i > 0 ? h('button', { type: 'button', class: 'btn sm ghost', text: '←', title: 'Sola taşı', onclick: function () { item[key].splice(i - 1, 0, item[key].splice(i, 1)[0]); drawGrid(); } }) : null,
            h('button', { type: 'button', class: 'btn sm danger', text: '×', title: 'Kaldır', onclick: function () { item[key].splice(i, 1); drawGrid(); } }))));
      });
    }

    upBtn.onclick = function () { fileInp.click(); };
    fileInp.onchange = function () {
      var files = Array.prototype.slice.call(fileInp.files || []);
      fileInp.value = '';
      if (!files.length) return;
      var remain = limit - item[key].length;
      if (remain <= 0) { toast('En fazla ' + limit + ' görsel ekleyebilirsin.', 'bad'); return; }
      files = files.slice(0, remain);
      upBtn.disabled = true;
      upBtn.textContent = 'Yükleniyor…';
      var seq = Promise.resolve();
      var added = 0;
      files.forEach(function (file) {
        seq = seq.then(function () {
          return compressImageToDataUrl(file).then(function (dataUrl) {
            return api('POST', '/yonetim/medya', { dataUrl: dataUrl });
          }).then(function (r) {
            if (r && r.url) { item[key].push(r.url); added++; drawGrid(); }
          }).catch(function (err) { toast(err.message || 'Görsel yüklenemedi.', 'bad'); });
        });
      });
      seq.then(function () {
        upBtn.disabled = false;
        upBtn.textContent = '📁 Görsel Yükle';
        if (added) toast(added + ' görsel yüklendi. Kaydetmeyi unutma.', 'ok');
      });
    };

    function addByLink() {
      var v = (linkInp.value || '').trim();
      if (!v) return;
      if (!/^https:\/\//.test(v) && v.indexOf('/public/') !== 0 && v.indexOf('/api/medya/') !== 0) {
        toast('Geçerli bir https:// görsel bağlantısı gir.', 'bad');
        return;
      }
      if (item[key].length >= limit) { toast('En fazla ' + limit + ' görsel ekleyebilirsin.', 'bad'); return; }
      if (item[key].indexOf(v) === -1) item[key].push(v);
      linkInp.value = '';
      drawGrid();
    }
    addLinkBtn.onclick = addByLink;
    linkInp.addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); addByLink(); } });

    drawGrid();
    wrap.appendChild(grid);
    wrap.appendChild(h('div', { class: 'img-controls' }, fileInp, upBtn, linkInp, addLinkBtn));
    return wrap;
  }

  // Basit liste düzenleyici: alan tanımlarıyla bir nesne dizisini düzenler
  function listEditor(title, items, fields, blank, addLabel) {
    var box = h('div');
    function draw() {
      clear(box);
      items.forEach(function (item, idx) {
        var inputs = fields.map(function (f) {
          var input;
          if (f.type === 'images') {
            return field(f.label, imagesField(item, f.key, f.max || 12), f.hint);
          }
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
      box.appendChild(h('button', { class: 'btn sm', type: 'button', text: '+ ' + addLabel, onclick: function () { items.push(JSON.parse(JSON.stringify(blank))); draw(); } }));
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
        { key: 'images', label: 'Proje Görselleri (en fazla 12)', type: 'images', max: 12, hint: 'Cihazından birden fazla görsel yükleyebilir veya https:// bağlantısı ekleyebilirsin.' },
        { key: 'description', label: 'Açıklama', type: 'textarea', max: 4000 },
      ], { title: '', status: 'devam', video: '', image: '', images: [], description: '' }, 'Proje ekle'),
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

  function adminRankWikis() {
    return Promise.all([api('GET', '/ozel-wiki/rutbeler'), api('GET', '/ozel-wiki/bolumler')]).then(function (res) {
      var ranks = res[0] || [];
      var sections = (res[1] && res[1].sections) || [];
      var editId = null;

      function rankSelect(selectedOrder) {
        return h('select', { class: 'input' }, ranks.map(function (r) {
          return h('option', { value: String(r.order), text: r.label, selected: Number(r.order) === Number(selectedOrder) });
        }));
      }

      var formTitle = h('h3', { text: 'Yeni Rütbe Wiki Bölümü Oluştur' });
      var nameInp = h('input', { class: 'input', maxlength: '80', placeholder: 'Örn: General Wiki', required: true });
      var iconInp = h('input', { class: 'input', maxlength: '8', value: '🎖️', placeholder: '🎖️' });
      var descInp = h('input', { class: 'input', maxlength: '260', placeholder: 'Örn: OF-6 ile OF-9 arası generaller için bilgilendirme ve dokümanlar.' });
      var minSel = rankSelect(115); // OF-6 Tuğgeneral
      var maxSel = rankSelect(135); // OF-9 Orgeneral
      var orderInp = h('input', { class: 'input', type: 'number', min: '0', max: '999', value: '0' });
      var higherChk = h('input', { type: 'checkbox' });
      var saveBtn = h('button', { class: 'btn grad', type: 'submit', text: 'Bölüm Oluştur' });
      var cancelBtn = h('button', { class: 'btn', type: 'button', text: 'Vazgeç', hidden: true, onclick: resetForm });

      function resetForm() {
        editId = null;
        formTitle.textContent = 'Yeni Rütbe Wiki Bölümü Oluştur';
        nameInp.value = '';
        iconInp.value = '🎖️';
        descInp.value = '';
        minSel.value = '115';
        maxSel.value = '135';
        orderInp.value = '0';
        higherChk.checked = false;
        saveBtn.textContent = 'Bölüm Oluştur';
        cancelBtn.hidden = true;
      }

      function loadIntoForm(sec) {
        editId = sec.id;
        formTitle.textContent = 'Bölümü Düzenle: ' + sec.name;
        nameInp.value = sec.name || '';
        iconInp.value = sec.icon || '📁';
        descInp.value = sec.description || '';
        minSel.value = String(sec.minRank);
        maxSel.value = String(sec.maxRank);
        orderInp.value = String(sec.order || 0);
        higherChk.checked = !!sec.allowHigher;
        saveBtn.textContent = 'Değişiklikleri Kaydet';
        cancelBtn.hidden = false;
        nameInp.focus();
      }

      var listCard = h('div', { class: 'card section-gap' });
      function renderList() {
        clear(listCard);
        if (!sections.length) {
          listCard.appendChild(h('div', { class: 'empty', text: 'Henüz rütbeye özel wiki bölümü oluşturulmamış.' }));
          return;
        }
        sections.forEach(function (sec) {
          listCard.appendChild(h('div', { class: 'rw-admin-row' },
            h('div', { class: 'rw-admin-info' },
              h('div', { class: 'rw-card-title' },
                h('span', { class: 'rw-card-ico', text: sec.icon || '📁' }),
                h('span', { text: sec.name }),
                h('span', { class: 'rw-range', text: '🔒 ' + sec.rangeLabel }),
                h('span', { class: 'badge', text: (sec.postCount || 0) + ' belge' })),
              sec.description ? h('span', { class: 'muted small', text: sec.description }) : null,
              h('span', { class: 'muted small', text: 'Erişim: ' + (sec.allowHigher ? (sec.minRankInfo.label + ' ve üstü (+ Site Yetkilileri)') : (sec.minRankInfo.label + ' — ' + sec.maxRankInfo.label + ' (+ Site Yetkilileri)')) })),
            h('div', { class: 'btn-row' },
              link('/ozel-wiki/yaz?bolum=' + encodeURIComponent(sec.id), { class: 'btn sm grad' }, '+ Belge Ekle'),
              link('/ozel-wiki?bolum=' + encodeURIComponent(sec.id), { class: 'btn sm' }, 'Aç'),
              h('button', { class: 'btn sm', type: 'button', text: 'Düzenle', onclick: function () { loadIntoForm(sec); } }),
              h('button', { class: 'btn sm danger', type: 'button', text: 'Sil', onclick: function () {
                if (!confirm('"' + sec.name + '" bölümü ve içindeki tüm belgeler silinsin mi?')) return;
                api('DELETE', '/ozel-wiki/bolumler/' + encodeURIComponent(sec.id)).then(function () {
                  sections = sections.filter(function (x) { return x.id !== sec.id; });
                  if (editId === sec.id) resetForm();
                  renderList();
                  toast('Bölüm silindi.', 'ok');
                }).catch(function (e) { toast(e.message, 'bad'); });
              } }))));
        });
      }
      renderList();

      var form = h('form', { class: 'card pad-lg', onsubmit: function (e) {
        e.preventDefault();
        var minR = Number(minSel.value);
        var maxR = Number(maxSel.value);
        if (minR > maxR) return toast('Başlangıç rütbesi bitiş rütbesinden büyük olamaz.', 'bad');
        saveBtn.disabled = true;
        var body = {
          name: nameInp.value.trim(),
          icon: iconInp.value.trim() || '📁',
          description: descInp.value.trim(),
          minRank: minR,
          maxRank: maxR,
          allowHigher: higherChk.checked,
          order: Number(orderInp.value || 0),
        };
        var req = editId ? api('PUT', '/ozel-wiki/bolumler/' + encodeURIComponent(editId), body) : api('POST', '/ozel-wiki/bolumler', body);
        req.then(function () {
          return api('GET', '/ozel-wiki/bolumler');
        }).then(function (fresh) {
          sections = fresh.sections || [];
          resetForm();
          renderList();
          toast('Kaydedildi.', 'ok');
        }).catch(function (err) {
          toast(err.message, 'bad');
        }).then(function () { saveBtn.disabled = false; });
      } },
        formTitle,
        h('p', { class: 'muted small', text: 'Belirli rütbe aralıklarının görebileceği ayrı wiki bölümleri oluştur. Örn: OF-6 – OF-9 arası "General Wiki".' }),
        h('div', { class: 'two' }, field('Bölüm Adı', nameInp), field('Simge (Emoji)', iconInp)),
        field('Açıklama', descInp),
        h('div', { class: 'two' }, field('Başlangıç Rütbesi (En Düşük)', minSel), field('Bitiş Rütbesi (En Yüksek)', maxSel)),
        h('div', { class: 'two' },
          field('Sıralama Önceliği', orderInp, 'Küçük sayı önce görünür.'),
          h('div', { class: 'field' }, h('label', { text: 'Üst Rütbe Erişimi' }), h('label', { class: 'check' }, higherChk, 'Bitiş rütbesinin üstündeki rütbeler de okuyabilsin'))),
        h('div', { class: 'btn-row' }, saveBtn, cancelBtn));

      return h('div', null, form, listCard);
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

  // ── Ticket arşivi (kapanan / kanalı silinen ticketler ve transferler) ────
  function discordText(t) {
    return String(t || '')
      .replace(/<@&\d+>/g, '@rol')
      .replace(/<@!?(\d+)>/g, '@kullanıcı')
      .replace(/<#\d+>/g, '#kanal')
      .replace(/<a?:(\w+):\d+>/g, ':$1:')
      .replace(/<t:(\d+)(?::\w)?>/g, function (_, sec) { return fmtDate(new Date(Number(sec) * 1000), true); });
  }
  function adminArchive() {
    var f = { tur: '', durum: 'kapali', q: '', sayfa: 0 };
    var wrapBox = h('div');
    var listBox = h('div', { class: 'card admin-list' });
    var pager = h('div', { class: 'btn-row archive-pager' });
    var chips = h('div', { class: 'chips' });
    [['', 'Tümü'], ['transfer', 'Transferler'], ['destek', 'Destek']].forEach(function (c) {
      chips.appendChild(h('button', { type: 'button', class: 'chip' + (f.tur === c[0] ? ' active' : ''), 'data-k': c[0], text: c[1], onclick: function () {
        f.tur = c[0]; f.sayfa = 0;
        chips.querySelectorAll('.chip').forEach(function (b) { b.classList.toggle('active', b.dataset.k === f.tur); });
        load();
      } }));
    });
    var durum = h('select', { class: 'input archive-select', 'aria-label': 'Durum', onchange: function () { f.durum = durum.value; f.sayfa = 0; load(); } },
      h('option', { value: 'kapali', text: 'Kapananlar' }), h('option', { value: 'acik', text: 'Açık olanlar' }), h('option', { value: '', text: 'Hepsi' }));
    var search = h('input', { class: 'input search', type: 'search', placeholder: 'Ticket no, konu, kullanıcı, yetkili ara…', maxlength: '60', 'aria-label': 'Arşivde ara' });
    var t;
    search.addEventListener('input', function () { clearTimeout(t); t = setTimeout(function () { f.q = search.value.trim(); f.sayfa = 0; load(); }, 300); });

    function load() {
      clear(listBox).appendChild(spinner());
      var qs = new URLSearchParams({ tur: f.tur, durum: f.durum, q: f.q, sayfa: String(f.sayfa) });
      api('GET', '/yonetim/arsiv?' + qs).then(function (r) {
        clear(listBox);
        if (!r.items.length) listBox.appendChild(h('div', { class: 'empty', text: 'Bu filtreye uygun ticket yok.' }));
        r.items.forEach(function (it) {
          var transfer = /transfer/i.test(it.category || '');
          listBox.appendChild(h('div', { class: 'row archive-row', role: 'button', tabindex: '0', onclick: function () { openTicket(it.id); }, onkeydown: function (e) { if (e.key === 'Enter') openTicket(it.id); } },
            h('div', { class: 'grow' },
              h('div', { class: 'chips' },
                h('span', { class: 'badge' + (transfer ? ' accent' : ''), text: transfer ? 'Transfer' : (CAT_LABEL[it.category] || it.category || 'Destek') }),
                h('span', { class: 'badge ' + (it.status === 'closed' ? 'bad' : 'ok'), text: it.status === 'closed' ? 'Kapalı' : 'Açık' }),
                it.channelDeleted ? h('span', { class: 'badge', text: 'Kanal silindi' }) : null,
                it.noHistory ? h('span', { class: 'badge warn', text: 'Mesaj kaydı yok' }) : null,
                it.ratingScore ? h('span', { class: 'badge', text: '★ ' + it.ratingScore + '/5' }) : null),
              h('b', { text: (it.subject || 'Konu yok') + ' · ' + it.id }),
              h('div', { class: 'muted small', text: [
                it.userName || it.userId,
                it.claimedByName ? 'Üstlenen: ' + it.claimedByName : null,
                it.closedByName ? 'Kapatan: ' + it.closedByName : null,
                fmtDate(it.closedAt || it.lastActivityAt || it.createdAt, true),
              ].filter(Boolean).join(' · ') })),
            h('span', { class: 'go', text: 'Konuşmayı Aç →' })));
        });
        clear(pager);
        var pages = Math.max(1, Math.ceil(r.total / r.perPage));
        pager.appendChild(h('span', { class: 'muted small', text: r.total + ' kayıt · Sayfa ' + (r.page + 1) + '/' + pages }));
        if (r.page > 0) pager.appendChild(h('button', { class: 'btn sm', type: 'button', text: '← Önceki', onclick: function () { f.sayfa--; load(); } }));
        if (r.page + 1 < pages) pager.appendChild(h('button', { class: 'btn sm', type: 'button', text: 'Sonraki →', onclick: function () { f.sayfa++; load(); } }));
      }).catch(function (e) { clear(listBox).appendChild(h('div', { class: 'empty', text: e.message })); });
    }

    var listView = h('div', null,
      h('p', { class: 'muted small', text: 'Kapatılan ve kanalı silinen tüm TMT ticketleri ve transfer başvuruları burada saklanır.' }),
      h('div', { class: 'toolbar' }, chips, h('div', { class: 'btn-row' }, durum, search)),
      listBox, pager);

    function openTicket(id) {
      clear(wrapBox).appendChild(spinner());
      api('GET', '/yonetim/arsiv/' + encodeURIComponent(id)).then(function (d) {
        var transfer = /transfer/i.test(d.category || '');
        var log = h('div', { class: 'chat-log archive-log' });
        if (!d.messages.length) log.appendChild(h('div', { class: 'empty', text: 'Bu ticket için kaydedilmiş mesaj yok (arşiv sistemi kurulmadan önce kanalı silinmiş).' }));
        d.messages.forEach(function (m) {
          var staff = m.authorId && m.authorId !== d.userId && !m.bot;
          log.appendChild(h('div', { class: 'msg' + (m.bot ? ' bot' : staff ? ' staff' : '') },
            avatarImg(m.avatar, 'md'),
            h('div', { class: 'bubble' },
              h('div', { class: 'who', text: m.authorName + (m.bot ? ' · bot' : staff ? ' · yetkili' : m.authorId === d.userId ? ' · başvuran' : '') + ' · ' + fmtDate(m.at, true) }),
              m.content ? renderMarkdown(discordText(m.content)) : null,
              (m.attachments || []).map(function (a) {
                return /^image\//.test(a.contentType || '')
                  ? h('a', { href: a.url, target: '_blank', rel: 'noopener noreferrer' }, h('img', { class: 'archive-img', src: a.url, alt: a.name || '', loading: 'lazy', referrerpolicy: 'no-referrer' }))
                  : h('a', { class: 'btn sm', href: a.url, target: '_blank', rel: 'noopener noreferrer', text: '📎 ' + (a.name || 'Dosya') });
              }))));
        });
        var info = h('div', { class: 'info-list' },
          h('div', null, h('div', { class: 'k', text: 'Başvuran' }), d.userId ? link('/profil/' + d.userId, null, h('b', { text: d.userName || d.userId })) : h('b', { text: d.userName || '-' })),
          h('div', null, h('div', { class: 'k', text: 'Tür' }), h('div', { text: transfer ? 'Transfer' : (CAT_LABEL[d.category] || d.category || 'Destek') })),
          h('div', null, h('div', { class: 'k', text: 'Açılış' }), h('div', { text: fmtDate(d.createdAt, true) })),
          d.claimedByName ? h('div', null, h('div', { class: 'k', text: 'Üstlenen' }), h('div', { text: d.claimedByName })) : null,
          d.closedAt ? h('div', null, h('div', { class: 'k', text: 'Kapanış' }), h('div', { text: fmtDate(d.closedAt, true) + (d.closedByName ? ' · ' + d.closedByName : '') })) : null,
          d.closeReason ? h('div', null, h('div', { class: 'k', text: 'Kapanış sebebi' }), h('div', { text: d.closeReason })) : null,
          d.ratingScore ? h('div', null, h('div', { class: 'k', text: 'Değerlendirme' }), h('div', { text: '★ ' + d.ratingScore + '/5' + (d.ratingNote ? ' — ' + d.ratingNote : '') })) : null);
        clear(wrapBox).appendChild(h('div', null,
          h('div', { class: 'toolbar' },
            h('h2', { text: (d.subject || 'Konu yok') + ' · ' + d.id }),
            h('button', { class: 'btn', type: 'button', text: '← Arşive Dön', onclick: function () { clear(wrapBox).appendChild(listView); } })),
          h('div', { class: 'post-layout' },
            h('aside', { class: 'card' }, h('h3', { text: 'Ticket Bilgileri' }), d.description ? h('p', { class: 'muted', text: d.description }) : null, info),
            h('div', { class: 'card archive-chat' }, log))));
      }).catch(function (e) { toast(e.message, 'bad'); clear(wrapBox).appendChild(listView); });
    }

    load();
    wrapBox.appendChild(listView);
    return wrapBox;
  }

  // ── Açılış Töreni Bilgilendirme (1: Öncesi RSVP · 2: Oyundan Sonra Bilgilendirme) ──
  function adminOpeningCeremony() {
    var shell = h('div', { class: 'oc-shell' });
    var subBar = h('div', { class: 'oc-subtabs', role: 'tablist' });
    var panel = h('div');

    var subDefs = [
      ['oncesi', '1. Açılış Töreni Bilgilendirme (RSVP)', renderOpeningPreView],
      ['sonrasi', '2. Oyundan Sonra Bilgilendirme', renderPostGameView],
    ];

    function openSub(key) {
      subBar.querySelectorAll('.oc-subtab').forEach(function (b) { b.classList.toggle('active', b.dataset.key === key); });
      clear(panel);
      var def = subDefs.filter(function (x) { return x[0] === key; })[0];
      panel.appendChild(def[2]());
    }

    subDefs.forEach(function (d) {
      subBar.appendChild(h('button', {
        class: 'oc-subtab', type: 'button', role: 'tab', 'data-key': d[0], text: d[1],
        onclick: function () { openSub(d[0]); }
      }));
    });

    shell.appendChild(subBar);
    shell.appendChild(panel);
    openSub('oncesi');
    return shell;
  }

  function renderPostGameView() {
    var root = h('div', { class: 'oc-root' });
    var pf = { choice: 'all', star: 'all', q: '' };
    var lastData = null;

    function svgEl(tag, attrs) {
      var el = document.createElementNS('http://www.w3.org/2000/svg', tag);
      if (attrs) Object.keys(attrs).forEach(function (k) { el.setAttribute(k, String(attrs[k])); });
      return el;
    }

    function buildChoiceDonut(s) {
      var items = [
        { label: 'Hatalar Düzelince FULL', val: s.fixFullPlay || 0, color: '#3fbf7f' },
        { label: 'Böyle de Güzel', val: s.fineAsIs || 0, color: '#6e86d8' },
        { label: 'Yarın Gelemeyeceğim', val: s.notComing || 0, color: '#e5566a' },
        { label: 'Yanıt Yok', val: s.noResponse || 0, color: '#5c6478' },
      ];
      var total = items.reduce(function (a, b) { return a + b.val; }, 0);
      var r = 64, cx = 86, cy = 86, circ = 2 * Math.PI * r, offset = 0;
      var svg = svgEl('svg', { viewBox: '0 0 172 172', class: 'oc-donut-svg' });
      svg.appendChild(svgEl('circle', { cx: cx, cy: cy, r: r, fill: 'none', stroke: 'var(--line-2)', 'stroke-width': 20 }));
      if (total > 0) {
        items.forEach(function (it) {
          if (!it.val) return;
          var len = (it.val / total) * circ;
          svg.appendChild(svgEl('circle', {
            cx: cx, cy: cy, r: r, fill: 'none', stroke: it.color, 'stroke-width': 20,
            'stroke-dasharray': len.toFixed(2) + ' ' + circ.toFixed(2),
            'stroke-dashoffset': (-offset).toFixed(2),
            transform: 'rotate(-90 ' + cx + ' ' + cy + ')',
          }));
          offset += len;
        });
      }
      var coming = (s.fixFullPlay || 0) + (s.fineAsIs || 0);
      var pct = total > 0 ? Math.round((coming / total) * 100) : 0;
      var t1 = svgEl('text', { x: cx, y: cy - 3, 'text-anchor': 'middle', class: 'oc-donut-pct' });
      t1.textContent = '%' + pct;
      var t2 = svgEl('text', { x: cx, y: cy + 16, 'text-anchor': 'middle', class: 'oc-donut-sub' });
      t2.textContent = 'Yarın Geliyor';
      svg.appendChild(t1);
      svg.appendChild(t2);

      var legend = h('div', { class: 'oc-legend' }, items.map(function (it) {
        var p = total > 0 ? Math.round((it.val / total) * 100) : 0;
        return h('div', { class: 'oc-legend-item' },
          h('span', { class: 'oc-dot', style: 'background:' + it.color }),
          h('span', { class: 'oc-legend-label', text: it.label }),
          h('b', { class: 'oc-legend-val', text: it.val + ' (%' + p + ')' }));
      }));
      return h('div', { class: 'oc-donut-wrap' }, svg, legend);
    }

    function buildStarHistogram(s, starDist) {
      var totalRated = Math.max(1, s.ratedCount || 0);
      return h('div', { class: 'oc-star-box' },
        h('div', { class: 'oc-star-score' },
          h('div', { class: 'oc-star-big', text: s.ratedCount ? String(s.avgRating) : '—' }),
          h('div', { class: 'oc-star-icons', text: '★★★★★' }),
          h('div', { class: 'muted small', text: (s.ratedCount || 0) + ' oy · ' + (s.commentCount || 0) + ' yorum' })),
        h('div', { class: 'oc-star-bars' }, (starDist || []).map(function (row) {
          var pct = s.ratedCount ? Math.round((row.count / totalRated) * 100) : 0;
          return h('div', { class: 'oc-star-row' },
            h('span', { class: 'oc-star-lbl', text: row.stars + ' ★' }),
            h('div', { class: 'oc-funnel-track', style: 'flex:1' },
              h('div', { class: 'oc-funnel-fill warn', style: 'width:' + pct + '%' })),
            h('span', { class: 'oc-star-cnt muted small', text: row.count + ' (%' + pct + ')' }));
        })));
    }

    function renderView(data) {
      lastData = data;
      var s = data.summary || {};
      var job = data.job || {};

      var header = h('div', { class: 'card pad-lg oc-hero' },
        h('div', { class: 'oc-hero-top' },
          h('div', null,
            h('span', { class: 'badge accent', text: 'OYUNDAN SONRA · YARIN PROGRAMI & YILDIZLAR' }),
            h('h2', { text: 'Oyundan Sonra Bilgilendirme', style: 'margin-top:8px' }),
            h('p', { class: 'muted small', text: (data.campaign && data.campaign.subtitle) || '' })),
          h('div', { class: 'btn-row' },
            h('button', { class: 'btn', type: 'button', text: '↻ Yenile', onclick: load }),
            h('button', {
              class: 'btn', type: 'button', text: 'Bana Test DM',
              onclick: function (e) {
                var b = e.currentTarget; b.disabled = true;
                api('POST', '/yonetim/oyun-sonrasi/test', {})
                  .then(function () { toast('Test DM\'i Discord hesabına gönderildi.'); })
                  .catch(function (err) { toast(err.message, 'bad'); })
                  .finally(function () { b.disabled = false; });
              }
            }),
            h('button', {
              class: 'btn grad', type: 'button', text: job.running ? 'Gönderiliyor (' + job.processed + '/' + job.total + ')' : 'Eksiklere DM Gönder',
              disabled: !!job.running,
              onclick: function (e) {
                var b = e.currentTarget; b.disabled = true;
                api('POST', '/yonetim/oyun-sonrasi/gonder', { onlyMissing: true, segment: 'all' })
                  .then(function () { toast('Oyundan sonra DM gönderimi başlatıldı!'); setTimeout(load, 1500); })
                  .catch(function (err) { toast(err.message, 'bad'); b.disabled = false; });
              }
            }))),
        job.running ? h('div', { class: 'oc-job-banner' },
          'Gönderim sürüyor: ', h('b', { text: job.processed + ' / ' + job.total }),
          ' (İletilen: ' + job.sent + ', Kapalı DM: ' + job.failed + ')') : null);

      var kpis = h('div', { class: 'oc-kpis' },
        h('div', { class: 'card oc-kpi' }, h('div', { class: 'k', text: 'Toplam / DM' }), h('div', { class: 'v', text: String(s.dmSent || 0) + '/' + String(s.total || 0) }), h('div', { class: 'sub muted', text: 'DM kapalı: ' + (s.dmFailed || 0) })),
        h('div', { class: 'card oc-kpi warn' }, h('div', { class: 'k', text: 'Açılış Töreni Puanı' }), h('div', { class: 'v', text: s.ratedCount ? ('★ ' + s.avgRating) : '—' }), h('div', { class: 'sub muted', text: (s.ratedCount || 0) + ' kişi puan verdi' })),
        h('div', { class: 'card oc-kpi ok' }, h('div', { class: 'k', text: 'Hatalar Düzelince FULL' }), h('div', { class: 'v', text: String(s.fixFullPlay || 0) }), h('div', { class: 'sub muted', text: 'Yarın full oynayacak' })),
        h('div', { class: 'card oc-kpi' }, h('div', { class: 'k', text: 'Böyle de Güzel' }), h('div', { class: 'v', text: String(s.fineAsIs || 0) }), h('div', { class: 'sub muted', text: 'Hâlihazırda memnun' })),
        h('div', { class: 'card oc-kpi bad' }, h('div', { class: 'k', text: 'Gelemeyeceğim / Yorum' }), h('div', { class: 'v', text: String(s.commentCount || 0) + ' yorum' }), h('div', { class: 'sub muted', text: 'Gelemeyecek: ' + (s.notComing || 0) })));

      var charts = h('div', { class: 'oc-charts-grid' },
        h('div', { class: 'card pad-lg' }, h('h3', { text: 'Yarın Katılım & Oyun Tercihi' }), buildChoiceDonut(s)),
        h('div', { class: 'card pad-lg' }, h('h3', { text: 'Açılış Töreni Yıldız Dağılımı' }), buildStarHistogram(s, data.starDist)));

      // Yorumlar akışı
      var comments = data.comments || [];
      var commentsCard = h('div', { class: 'card pad-lg' },
        h('h3', { text: 'Açılış Töreni Yorumları (' + comments.length + ')' }),
        comments.length
          ? h('div', { class: 'oc-comments-grid' }, comments.map(function (c) {
              var stars = c.rating ? ('★'.repeat(c.rating) + '☆'.repeat(5 - c.rating)) : 'Puan yok';
              return h('div', { class: 'oc-comment-card' },
                h('div', { class: 'oc-comment-head' },
                  h('div', { class: 'oc-user-cell' },
                    c.avatar ? h('img', { class: 'oc-avatar', src: c.avatar, alt: '', loading: 'lazy' }) : null,
                    h('div', null,
                      h('div', { class: 'oc-uname', text: c.displayName || c.username }),
                      h('div', { class: 'muted small', text: '@' + c.username + ' · ' + c.segmentLabel }))),
                  h('span', { class: 'oc-pill warn', text: stars })),
                h('p', { class: 'oc-comment-body', text: c.comment }),
                h('div', { class: 'muted small', text: (c.choiceLabel || '') + (c.at ? ' · ' + fmtDate(c.at, true) : '') }));
            }))
          : h('p', { class: 'muted small', text: 'Henüz yazılı yorum gelmedi — üyeler DM\'deki "Yorum Yaz" butonundan gönderdikçe burada anlık görünür.' }));

      // Kişi kişi tablo
      var searchInput = h('input', {
        class: 'input', type: 'search', placeholder: 'İsim, kullanıcı adı veya yorum ara...', value: pf.q,
        oninput: function () { pf.q = searchInput.value.trim().toLowerCase(); renderTable(); }
      });
      var choiceSelect = h('select', {
        class: 'input archive-select', onchange: function () { pf.choice = choiceSelect.value; renderTable(); }
      },
        h('option', { value: 'all', text: 'Tüm Seçimler' }),
        h('option', { value: 'fix_full_play', text: '✅ Hatalar Düzelince FULL' }),
        h('option', { value: 'fine_as_is', text: '🔥 Böyle de Güzel' }),
        h('option', { value: 'not_coming', text: '❌ Yarın Gelemeyeceğim' }),
        h('option', { value: 'pending', text: '⏳ Yanıt Yok' }));
      choiceSelect.value = pf.choice;

      var starSelect = h('select', {
        class: 'input archive-select', onchange: function () { pf.star = starSelect.value; renderTable(); }
      },
        h('option', { value: 'all', text: 'Tüm Yıldızlar' }),
        h('option', { value: '5', text: '5 ★' }),
        h('option', { value: '4', text: '4 ★' }),
        h('option', { value: '3', text: '3 ★' }),
        h('option', { value: '2', text: '2 ★' }),
        h('option', { value: '1', text: '1 ★' }),
        h('option', { value: 'commented', text: '✍️ Yorum Yazanlar' }));
      starSelect.value = pf.star;

      var tableWrap = h('div', { class: 'oc-table-wrap' });
      var countLabel = h('span', { class: 'muted small' });

      function renderTable() {
        var rows = (lastData && lastData.records) || [];
        var filtered = rows.filter(function (r) {
          if (pf.choice !== 'all' && r.choice !== pf.choice) return false;
          if (pf.star === 'commented' && !r.comment) return false;
          else if (pf.star !== 'all' && pf.star !== 'commented' && String(r.rating || '') !== pf.star) return false;
          if (pf.q) {
            var hay = ((r.displayName || '') + ' ' + (r.username || '') + ' ' + (r.comment || '')).toLowerCase();
            if (hay.indexOf(pf.q) === -1) return false;
          }
          return true;
        });
        countLabel.textContent = filtered.length + ' / ' + rows.length + ' kişi gösteriliyor';
        clear(tableWrap);
        if (!filtered.length) {
          tableWrap.appendChild(h('p', { class: 'muted small', style: 'padding:16px 0', text: 'Bu filtreye uyan kayıt yok.' }));
          return;
        }
        tableWrap.appendChild(h('table', { class: 'oc-table' },
          h('thead', null, h('tr', null,
            h('th', { text: 'Üye' }),
            h('th', { text: 'Yarın Tercihi' }),
            h('th', { text: 'Yıldız' }),
            h('th', { text: 'Yorum' }),
            h('th', { text: 'Zaman' }))),
          h('tbody', null, filtered.map(function (r) {
            var cCls = r.choice === 'fix_full_play' ? 'ok' : (r.choice === 'fine_as_is' ? 'blue' : (r.choice === 'not_coming' ? 'bad' : 'pend'));
            var shortChoice = r.choice === 'fix_full_play' ? 'Hatalar Düzelince FULL' : (r.choice === 'fine_as_is' ? 'Böyle de Güzel' : (r.choice === 'not_coming' ? 'Gelemeyeceğim' : 'Yanıt Yok'));
            return h('tr', null,
              h('td', null, h('div', { class: 'oc-user-cell' },
                r.avatar ? h('img', { class: 'oc-avatar', src: r.avatar, alt: '', loading: 'lazy' }) : null,
                h('div', null, h('div', { class: 'oc-uname', text: r.displayName || r.username }), h('div', { class: 'muted small', text: '@' + (r.username || r.userId) })))),
              h('td', null, h('span', { class: 'oc-pill ' + cCls, text: shortChoice })),
              h('td', null, r.rating ? h('span', { class: 'oc-pill warn', text: r.rating + ' ★' }) : h('span', { class: 'muted small', text: '—' })),
              h('td', { class: 'small', text: r.comment ? r.comment.slice(0, 140) : '—' }),
              h('td', { class: 'muted small', text: r.respondedAt ? fmtDate(r.respondedAt, true) : (r.sentAt ? 'DM: ' + fmtDate(r.sentAt, true) : '-') }));
          }))));
      }

      renderTable();

      var peopleCard = h('div', { class: 'card pad-lg' },
        h('div', { class: 'toolbar', style: 'margin-bottom:12px' },
          h('div', null, h('h3', { text: 'Kişi Kişi Sonuçlar', style: 'margin:0' }), countLabel),
          h('div', { class: 'btn-row', style: 'flex-wrap:wrap' }, choiceSelect, starSelect, searchInput)),
        tableWrap);

      clear(root).appendChild(h('div', { class: 'oc-stack' }, header, kpis, charts, commentsCard, peopleCard));
      if (job.running) setTimeout(load, 2500);
    }

    function load() {
      api('GET', '/yonetim/oyun-sonrasi')
        .then(renderView)
        .catch(function (err) { clear(root).appendChild(errorBox(err)); });
    }

    root.appendChild(spinner());
    load();
    return root;
  }

  function renderOpeningPreView() {
    var root = h('div', { class: 'oc-root' });
    var stateFilter = { segment: 'all', status: 'all', q: '' };
    var lastData = null;

    function svgEl(tag, attrs, children) {
      var el = document.createElementNS('http://www.w3.org/2000/svg', tag);
      if (attrs) Object.keys(attrs).forEach(function (k) { el.setAttribute(k, String(attrs[k])); });
      if (children) children.forEach(function (c) { if (c) el.appendChild(c); });
      return el;
    }

    function buildDonutChart(summary) {
      var items = [
        { key: 'attending', label: 'Katılacak', val: summary.attending || 0, color: '#3fbf7f' },
        { key: 'maybe', label: 'Belki / Geç', val: summary.maybe || 0, color: '#e8b04a' },
        { key: 'notAttending', label: 'Katılmayacak', val: summary.notAttending || 0, color: '#e5566a' },
        { key: 'noResponse', label: 'Yanıt Yok', val: summary.noResponse || 0, color: '#5c6478' },
      ];
      var total = items.reduce(function (acc, it) { return acc + it.val; }, 0);
      var r = 64, cx = 86, cy = 86, circ = 2 * Math.PI * r;
      var offset = 0;
      var svg = svgEl('svg', { viewBox: '0 0 172 172', class: 'oc-donut-svg', role: 'img', 'aria-label': 'Katılım dağılımı grafiği' });
      svg.appendChild(svgEl('circle', { cx: cx, cy: cy, r: r, fill: 'none', stroke: 'var(--line-2)', 'stroke-width': 20 }));
      if (total > 0) {
        items.forEach(function (it) {
          if (!it.val) return;
          var len = (it.val / total) * circ;
          svg.appendChild(svgEl('circle', {
            cx: cx, cy: cy, r: r, fill: 'none',
            stroke: it.color, 'stroke-width': 20,
            'stroke-dasharray': len.toFixed(2) + ' ' + circ.toFixed(2),
            'stroke-dashoffset': (-offset).toFixed(2),
            transform: 'rotate(-90 ' + cx + ' ' + cy + ')',
          }));
          offset += len;
        });
      }
      var pct = total > 0 ? Math.round(((summary.attending || 0) / total) * 100) : 0;
      var t1 = svgEl('text', { x: cx, y: cy - 3, 'text-anchor': 'middle', class: 'oc-donut-pct' });
      t1.textContent = '%' + pct;
      var t2 = svgEl('text', { x: cx, y: cy + 16, 'text-anchor': 'middle', class: 'oc-donut-sub' });
      t2.textContent = 'Katılacak';
      svg.appendChild(t1);
      svg.appendChild(t2);

      var legend = h('div', { class: 'oc-legend' }, items.map(function (it) {
        var p = total > 0 ? Math.round((it.val / total) * 100) : 0;
        return h('div', { class: 'oc-legend-item' },
          h('span', { class: 'oc-dot', style: 'background:' + it.color }),
          h('span', { class: 'oc-legend-label', text: it.label }),
          h('b', { class: 'oc-legend-val', text: it.val + ' (%' + p + ')' }));
      }));

      return h('div', { class: 'oc-donut-wrap' }, svg, legend);
    }

    function buildSegmentChart(bySegment) {
      return h('div', { class: 'oc-seg-bars' }, (bySegment || []).map(function (seg) {
        var tot = Math.max(1, seg.total || 0);
        var pAtt = Math.round(((seg.attending || 0) / tot) * 100);
        var pMay = Math.round(((seg.maybe || 0) / tot) * 100);
        var pNot = Math.round(((seg.notAttending || 0) / tot) * 100);
        var pPen = Math.max(0, 100 - pAtt - pMay - pNot);
        return h('div', { class: 'oc-seg-row' },
          h('div', { class: 'oc-seg-head' },
            h('span', { class: 'oc-seg-title', text: seg.label }),
            h('span', { class: 'muted small', text: 'Toplam: ' + seg.total + ' · DM: ' + seg.dmSent + ' · Katılacak: ' + seg.attending + ' · Belki: ' + seg.maybe + ' · Katılmayacak: ' + seg.notAttending })),
          h('div', { class: 'oc-stack-track', title: seg.label },
            seg.attending ? h('div', { class: 'oc-stack-seg ok', style: 'width:' + pAtt + '%' }) : null,
            seg.maybe ? h('div', { class: 'oc-stack-seg warn', style: 'width:' + pMay + '%' }) : null,
            seg.notAttending ? h('div', { class: 'oc-stack-seg bad', style: 'width:' + pNot + '%' }) : null,
            seg.noResponse ? h('div', { class: 'oc-stack-seg pend', style: 'width:' + pPen + '%' }) : null));
      }));
    }

    function buildFunnel(summary) {
      var tot = Math.max(1, summary.total || 0);
      var rows = [
        { label: 'Toplam Hedef Üye', val: summary.total || 0, pct: 100, cls: 'accent' },
        { label: 'DM Başarıyla İletilen', val: summary.dmSent || 0, pct: Math.round(((summary.dmSent || 0) / tot) * 100), cls: 'blue' },
        { label: 'Yanıt Veren (Butona Basan)', val: summary.responded || 0, pct: Math.round(((summary.responded || 0) / tot) * 100), cls: 'warn' },
        { label: 'Katılacağını Bildiren', val: summary.attending || 0, pct: Math.round(((summary.attending || 0) / tot) * 100), cls: 'ok' },
      ];
      return h('div', { class: 'oc-funnel' }, rows.map(function (r) {
        return h('div', { class: 'oc-funnel-row' },
          h('div', { class: 'oc-funnel-head' },
            h('span', { text: r.label }),
            h('b', { text: r.val + ' (%' + r.pct + ')' })),
          h('div', { class: 'oc-funnel-track' },
            h('div', { class: 'oc-funnel-fill ' + r.cls, style: 'width:' + r.pct + '%' })));
      }));
    }

    function renderView(data) {
      lastData = data;
      var s = data.summary || {};
      var job = data.job || {};

      var header = h('div', { class: 'card pad-lg oc-hero' },
        h('div', { class: 'oc-hero-top' },
          h('div', null,
            h('span', { class: 'badge accent', text: 'AÇIK BETA · BUGÜN 19.30' }),
            h('h2', { text: 'Açılış Töreni Bilgilendirme', style: 'margin-top:8px' }),
            h('p', { class: 'muted small', text: (data.campaign && data.campaign.betaNotice) || 'Hatalar çıkabilir — bu bir Açık Beta açılışıdır.' })),
          h('div', { class: 'btn-row' },
            h('button', { class: 'btn', type: 'button', text: '↻ Yenile', onclick: load }),
            h('button', {
              class: 'btn', type: 'button', text: 'Bana Test DM',
              onclick: function (e) {
                var b = e.currentTarget; b.disabled = true;
                api('POST', '/yonetim/acilis-toreni/test', { segment: 'tmt_yk' })
                  .then(function () { toast('Test DM\'i Discord hesabına gönderildi.'); })
                  .catch(function (err) { toast(err.message, 'bad'); })
                  .finally(function () { b.disabled = false; });
              }
            }),
            h('button', {
              class: 'btn grad', type: 'button', text: job.running ? 'Gönderiliyor (' + job.processed + '/' + job.total + ')' : 'Eksiklere DM Gönder',
              disabled: !!job.running,
              onclick: function (e) {
                var b = e.currentTarget; b.disabled = true;
                api('POST', '/yonetim/acilis-toreni/gonder', { onlyMissing: true, segment: 'all' })
                  .then(function () { toast('Toplu DM gönderimi başlatıldı!'); setTimeout(load, 1500); })
                  .catch(function (err) { toast(err.message, 'bad'); b.disabled = false; });
              }
            }))),
        job.running ? h('div', { class: 'oc-job-banner' },
          'Gönderim sürüyor: ', h('b', { text: job.processed + ' / ' + job.total }),
          ' (İletilen: ' + job.sent + ', Kapalı DM: ' + job.failed + ', Atlanan: ' + job.skipped + ')') : null);

      var kpis = h('div', { class: 'oc-kpis' },
        h('div', { class: 'card oc-kpi' }, h('div', { class: 'k', text: 'Toplam Kişi' }), h('div', { class: 'v', text: String(s.total || 0) }), h('div', { class: 'sub muted', text: 'DM İletilen: ' + (s.dmSent || 0) })),
        h('div', { class: 'card oc-kpi ok' }, h('div', { class: 'k', text: 'Katılacak' }), h('div', { class: 'v', text: String(s.attending || 0) }), h('div', { class: 'sub muted', text: 'Yanıtlayanların %' + (s.attendanceRate || 0) + '\'i' })),
        h('div', { class: 'card oc-kpi warn' }, h('div', { class: 'k', text: 'Belki / Geç' }), h('div', { class: 'v', text: String(s.maybe || 0) }), h('div', { class: 'sub muted', text: 'Kararsız / geç kalabilir' })),
        h('div', { class: 'card oc-kpi bad' }, h('div', { class: 'k', text: 'Katılmayacak' }), h('div', { class: 'v', text: String(s.notAttending || 0) }), h('div', { class: 'sub muted', text: 'Mazeretli / gelmiyor' })),
        h('div', { class: 'card oc-kpi' }, h('div', { class: 'k', text: 'Yanıt Oranı' }), h('div', { class: 'v', text: '%' + (s.responseRate || 0) }), h('div', { class: 'sub muted', text: 'Yanıt yok: ' + (s.noResponse || 0) + ' · Hata: ' + (s.dmFailed || 0) })));

      var charts = h('div', { class: 'oc-charts-grid' },
        h('div', { class: 'card pad-lg' }, h('h3', { text: 'Katılım Dağılımı' }), buildDonutChart(s)),
        h('div', { class: 'card pad-lg' }, h('h3', { text: 'Kitle Bazlı Dağılım (YK / Transfer / Normal)' }), buildSegmentChart(data.bySegment)),
        h('div', { class: 'card pad-lg oc-span-2' }, h('h3', { text: 'DM İletim ve Katılım Hunisi' }), buildFunnel(s)));

      // Kişi kişi sonuç tablosu
      var searchInput = h('input', {
        class: 'input', type: 'search', placeholder: 'İsim, kullanıcı adı veya ID ara...', value: stateFilter.q,
        oninput: function () { stateFilter.q = searchInput.value.trim().toLowerCase(); renderTable(); }
      });
      var segSelect = h('select', {
        class: 'input archive-select', onchange: function () { stateFilter.segment = segSelect.value; renderTable(); }
      },
        h('option', { value: 'all', text: 'Tüm Kitleler' }),
        h('option', { value: 'tmt_yk', text: 'TMT YK' }),
        h('option', { value: 'transfer', text: 'Transfer Olanlar' }),
        h('option', { value: 'normal', text: 'Normal Üyeler' }));
      segSelect.value = stateFilter.segment;

      var statusSelect = h('select', {
        class: 'input archive-select', onchange: function () { stateFilter.status = statusSelect.value; renderTable(); }
      },
        h('option', { value: 'all', text: 'Tüm Yanıtlar' }),
        h('option', { value: 'attending', text: '✅ Katılacak' }),
        h('option', { value: 'maybe', text: '🕒 Belki / Geç' }),
        h('option', { value: 'not_attending', text: '❌ Katılmayacak' }),
        h('option', { value: 'pending', text: '⏳ Yanıt Yok' }),
        h('option', { value: 'dm_failed', text: '🚫 DM İletilemedi' }));
      statusSelect.value = stateFilter.status;

      var tableWrap = h('div', { class: 'oc-table-wrap' });
      var countLabel = h('span', { class: 'muted small' });

      function renderTable() {
        var rows = (lastData && lastData.records) || [];
        var filtered = rows.filter(function (r) {
          if (stateFilter.segment !== 'all' && r.segment !== stateFilter.segment) return false;
          if (stateFilter.status === 'dm_failed' && r.dmSent) return false;
          else if (stateFilter.status !== 'all' && stateFilter.status !== 'dm_failed' && r.status !== stateFilter.status) return false;
          if (stateFilter.q) {
            var hay = ((r.displayName || '') + ' ' + (r.username || '') + ' ' + (r.userId || '')).toLowerCase();
            if (hay.indexOf(stateFilter.q) === -1) return false;
          }
          return true;
        });
        countLabel.textContent = filtered.length + ' / ' + rows.length + ' kişi gösteriliyor';

        clear(tableWrap);
        if (!filtered.length) {
          tableWrap.appendChild(h('p', { class: 'muted small', style: 'padding:16px 0', text: 'Bu filtreye uyan kayıt yok.' }));
          return;
        }

        var tbody = h('tbody', null, filtered.map(function (r) {
          var stClass = r.status === 'attending' ? 'ok' : (r.status === 'not_attending' ? 'bad' : (r.status === 'maybe' ? 'warn' : 'pend'));
          var segClass = r.segment === 'tmt_yk' ? 'accent' : (r.segment === 'transfer' ? 'blue' : 'pend');
          return h('tr', null,
            h('td', null,
              h('div', { class: 'oc-user-cell' },
                r.avatar ? h('img', { class: 'oc-avatar', src: r.avatar, alt: '', loading: 'lazy' }) : null,
                h('div', null,
                  h('div', { class: 'oc-uname', text: r.displayName || r.username }),
                  h('div', { class: 'muted small', text: '@' + (r.username || r.userId) })))),
            h('td', null, h('span', { class: 'oc-pill ' + segClass, text: r.segmentLabel })),
            h('td', null, r.dmSent
              ? h('span', { class: 'oc-pill ok', text: 'DM İletildi' })
              : h('span', { class: 'oc-pill bad', title: r.dmError || 'DM kapalı', text: 'DM Kapalı' })),
            h('td', null, h('span', { class: 'oc-pill ' + stClass, text: r.statusLabel })),
            h('td', { class: 'muted small', text: r.respondedAt ? fmtDate(r.respondedAt, true) : (r.sentAt ? 'DM: ' + fmtDate(r.sentAt, true) : '-') }));
        }));

        tableWrap.appendChild(h('table', { class: 'oc-table' },
          h('thead', null, h('tr', null,
            h('th', { text: 'Üye' }),
            h('th', { text: 'Kitle' }),
            h('th', { text: 'DM Durumu' }),
            h('th', { text: 'Katılım Yanıtı' }),
            h('th', { text: 'Zaman' }))),
          tbody));
      }

      renderTable();

      var peopleCard = h('div', { class: 'card pad-lg' },
        h('div', { class: 'toolbar', style: 'margin-bottom:12px' },
          h('div', null, h('h3', { text: 'Kişi Kişi Sonuçlar', style: 'margin:0' }), countLabel),
          h('div', { class: 'btn-row', style: 'flex-wrap:wrap' }, segSelect, statusSelect, searchInput)),
        tableWrap);

      var aktLabel = h('strong', { text: '…' });
      var aktBtn = h('button', { class: 'btn', type: 'button', text: '…' });
      var aktDurum = null;
      function aktGoster(a) { aktDurum = a; aktLabel.textContent = a ? 'AÇIK' : 'KAPALI'; aktLabel.style.color = a ? '#3fbf7f' : '#e5566a'; aktBtn.textContent = a ? 'Aktarmayı Kapat' : 'Aktarmayı Aç'; }
      api('GET', '/yonetim/toren-aktarim').then(function (d) { aktGoster(!!d.aktif); }).catch(function () { aktLabel.textContent = 'okunamadı'; });
      aktBtn.addEventListener('click', function () {
        if (aktDurum === null) return;
        aktBtn.disabled = true;
        api('POST', '/yonetim/toren-aktarim', { aktif: !aktDurum })
          .then(function (d) { aktGoster(!!d.aktif); toast('Tören aktarma ' + (d.aktif ? 'açıldı' : 'kapatıldı') + '. Oyun ~20 sn içinde algılar.'); })
          .catch(function (err) { toast(err.message || 'Hata', 'error'); })
          .then(function () { aktBtn.disabled = false; });
      });
      var aktCard = h('div', { class: 'card pad-lg' },
        h('div', { class: 'toolbar' },
          h('div', null, h('h3', { text: 'Oyundan Tören Alanına Aktarma', style: 'margin:0' }),
            h('p', { class: 'muted', style: 'margin:4px 0 0' }, 'TMT oyununa girenler tören alanına aktarılır (easter egg ile dönenler hariç). Durum: ', aktLabel)),
          aktBtn));

      clear(root).appendChild(h('div', { class: 'oc-stack' }, header, aktCard, kpis, charts, peopleCard));
      if (job.running) setTimeout(load, 2500);
    }

    function load() {
      api('GET', '/yonetim/acilis-toreni')
        .then(renderView)
        .catch(function (err) { clear(root).appendChild(errorBox(err)); });
    }

    root.appendChild(spinner());
    load();
    return root;
  }

  // ── Başlat ───────────────────────────────────────────────────────────────
  (function prefetchInitialRoute() {
    var p = currentPath();
    if (/^\/formlar\/?$/.test(p)) {
      var qs = new URLSearchParams(location.search);
      var clean = new URLSearchParams();
      if (qs.get('kategori')) clean.set('kategori', qs.get('kategori'));
      if (qs.get('q')) clean.set('q', qs.get('q'));
      var key = '/formlar?' + clean.toString();
      prefetchedGets[key] = api('GET', key);
      prefetchedGets[key].catch(function () {});
    } else {
      var mForm = p.match(/^\/formlar\/([\w-]+)\/?$/);
      if (mForm && mForm[1] !== 'olustur') {
        var fKey = '/formlar/' + encodeURIComponent(mForm[1]);
        prefetchedGets[fKey] = api('GET', fKey);
        prefetchedGets[fKey].catch(function () {});
      }
    }
  })();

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
