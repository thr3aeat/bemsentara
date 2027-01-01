'use strict';

/**
 * TMT Wiki zengin belge (Google Docs modu) güvenli HTML temizleyici.
 *
 * - Yalnızca izin verilen anlamsal etiketleri ve doğrulanmış `data-*` / `doc-*` niteliklerini geçirir.
 * - `style="..."`, `on*`, `<script>`, `<style>`, `<iframe>`, `javascript:` vb. her şeyi temizler.
 * - CSP `style-src 'self'` ile %100 uyumludur (satır içi style özniteliği üretmez).
 */

const ALLOWED_TAGS = new Set([
  'p', 'div', 'span', 'br', 'hr',
  'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
  'strong', 'b', 'em', 'i', 'u', 's', 'del', 'strike', 'sup', 'sub', 'mark',
  'code', 'pre', 'blockquote',
  'ul', 'ol', 'li',
  'a', 'img', 'figure', 'figcaption',
  'table', 'thead', 'tbody', 'tfoot', 'tr', 'th', 'td',
  'details', 'summary',
  'input',
]);

const VOID_TAGS = new Set(['br', 'hr', 'img', 'input']);
const DROP_CONTENT_TAGS = new Set([
  'script', 'style', 'iframe', 'object', 'embed', 'svg', 'math',
  'template', 'noscript', 'form', 'textarea', 'select', 'option', 'button',
]);

const ALLOWED_FONTS = new Set([
  'default', 'arial', 'georgia', 'times', 'verdana', 'trebuchet',
  'tahoma', 'courier', 'consolas', 'palatino', 'garamond', 'impact',
  'comic', 'serif', 'mono',
]);

const ALLOWED_ALIGN = new Set(['left', 'center', 'right', 'justify']);
const ALLOWED_LH = new Set(['1', '1.15', '1.5', '2']);
const ALLOWED_SPACE = new Set(['compact', 'normal', 'relaxed', 'before', 'after', 'both']);
const ALLOWED_CALLOUT = new Set(['info', 'tip', 'warn', 'danger', 'note']);
const ALLOWED_LIST_STYLE = new Set([
  'disc', 'circle', 'square', 'decimal',
  'lower-alpha', 'upper-alpha', 'lower-roman', 'upper-roman',
]);
const ALLOWED_BLOCK = new Set([
  'title', 'subtitle', 'callout', 'checklist', 'columns', 'col',
  'toc', 'page-break', 'code-wrap', 'yt', 'figure', 'footnote', 'table-wrap',
  'tabs', 'tab',
]);

const HEX_COLOR_RE = /^#[0-9a-fA-F]{3}(?:[0-9a-fA-F]{3})?$/;
const YT_ID_RE = /^[A-Za-z0-9_-]{11}$/;
const DOC_CLASS_RE = /^doc-[a-z0-9-]+$/;
const SAFE_ID_RE = /^[a-zA-Z0-9_-]{1,64}$/;
const SAFE_LANG_RE = /^[a-zA-Z0-9+#._-]{1,24}$/;

function decodeEntities(s) {
  return String(s || '')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&#x27;/gi, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
}

function escapeAttr(s) {
  return String(s || '')
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function safeHref(raw) {
  const s = decodeEntities(String(raw || '')).replace(/[\u0000-\u001F\u007F]/g, '').trim().slice(0, 600);
  if (!s) return '';
  if (s.startsWith('#')) {
    return /^#[a-zA-Z0-9_-]{1,64}$/.test(s) ? s : '';
  }
  if (s.startsWith('/') && !s.startsWith('//')) {
    return /^\/[\w\-./?=&%#]*$/.test(s) ? s : '';
  }
  try {
    const u = new URL(s);
    if (u.protocol === 'https:' || u.protocol === 'http:') return u.toString();
  } catch (_) {}
  return '';
}

function safeImgSrc(raw) {
  const s = decodeEntities(String(raw || '')).replace(/[\u0000-\u001F\u007F]/g, '').trim().slice(0, 600);
  if (!s) return '';
  if (/^\/public\/[\w\-./]+$/.test(s) && !s.includes('..')) return s;
  try {
    const u = new URL(s);
    if (u.protocol === 'https:') return u.toString();
  } catch (_) {}
  return '';
}

function parseAttrs(attrString) {
  const out = {};
  if (!attrString) return out;
  const re = /([a-zA-Z][a-zA-Z0-9:-]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
  let m;
  while ((m = re.exec(attrString))) {
    const name = m[1].toLowerCase();
    const val = m[2] !== undefined ? m[2] : (m[3] !== undefined ? m[3] : (m[4] !== undefined ? m[4] : ''));
    out[name] = val;
  }
  return out;
}

function sanitizeAttrs(tag, rawAttrs) {
  const clean = [];

  function push(k, v) {
    clean.push(`${k}="${escapeAttr(v)}"`);
  }

  // Class (yalnızca doc-* sınıfları)
  if (rawAttrs.class) {
    const classes = String(rawAttrs.class)
      .split(/\s+/)
      .filter((c) => DOC_CLASS_RE.test(c))
      .slice(0, 12);
    if (classes.length) push('class', classes.join(' '));
  }

  // Ortak güvenli data-* öznitelikleri
  if (rawAttrs['data-color'] && HEX_COLOR_RE.test(rawAttrs['data-color'].trim())) {
    push('data-color', rawAttrs['data-color'].trim().toLowerCase());
  }
  if (rawAttrs['data-bg'] && HEX_COLOR_RE.test(rawAttrs['data-bg'].trim())) {
    push('data-bg', rawAttrs['data-bg'].trim().toLowerCase());
  }
  if (rawAttrs['data-cell-bg'] && HEX_COLOR_RE.test(rawAttrs['data-cell-bg'].trim())) {
    push('data-cell-bg', rawAttrs['data-cell-bg'].trim().toLowerCase());
  }
  if (rawAttrs['data-border'] && (HEX_COLOR_RE.test(rawAttrs['data-border'].trim()) || rawAttrs['data-border'].trim() === 'accent' || rawAttrs['data-border'].trim() === 'line')) {
    push('data-border', rawAttrs['data-border'].trim().toLowerCase());
  }
  if (rawAttrs['data-font'] && ALLOWED_FONTS.has(rawAttrs['data-font'].trim())) {
    push('data-font', rawAttrs['data-font'].trim());
  }
  if (rawAttrs['data-size']) {
    const sz = parseInt(rawAttrs['data-size'], 10);
    if (Number.isFinite(sz) && sz >= 8 && sz <= 96) push('data-size', String(sz));
  }
  if (rawAttrs['data-align'] && ALLOWED_ALIGN.has(rawAttrs['data-align'].trim())) {
    push('data-align', rawAttrs['data-align'].trim());
  }
  if (rawAttrs['data-cell-align'] && ALLOWED_ALIGN.has(rawAttrs['data-cell-align'].trim())) {
    push('data-cell-align', rawAttrs['data-cell-align'].trim());
  }
  if (rawAttrs['data-img-align'] && ALLOWED_ALIGN.has(rawAttrs['data-img-align'].trim())) {
    push('data-img-align', rawAttrs['data-img-align'].trim());
  }
  if (rawAttrs['data-lh'] && ALLOWED_LH.has(rawAttrs['data-lh'].trim())) {
    push('data-lh', rawAttrs['data-lh'].trim());
  }
  if (rawAttrs['data-indent']) {
    const ind = parseInt(rawAttrs['data-indent'], 10);
    if (Number.isFinite(ind) && ind >= 0 && ind <= 8) push('data-indent', String(ind));
  }
  if (rawAttrs['data-space'] && ALLOWED_SPACE.has(rawAttrs['data-space'].trim())) {
    push('data-space', rawAttrs['data-space'].trim());
  }
  if (rawAttrs['data-cols'] && (rawAttrs['data-cols'] === '2' || rawAttrs['data-cols'] === '3')) {
    push('data-cols', rawAttrs['data-cols']);
  }
  if (rawAttrs['data-list-style'] && ALLOWED_LIST_STYLE.has(rawAttrs['data-list-style'].trim())) {
    push('data-list-style', rawAttrs['data-list-style'].trim());
  }
  if (rawAttrs['data-callout'] && ALLOWED_CALLOUT.has(rawAttrs['data-callout'].trim())) {
    push('data-callout', rawAttrs['data-callout'].trim());
  }
  if (rawAttrs['data-block'] && ALLOWED_BLOCK.has(rawAttrs['data-block'].trim())) {
    push('data-block', rawAttrs['data-block'].trim());
  }
  if (rawAttrs['data-yt'] && YT_ID_RE.test(rawAttrs['data-yt'].trim())) {
    push('data-yt', rawAttrs['data-yt'].trim());
  }
  if (rawAttrs['data-width']) {
    const w = parseInt(rawAttrs['data-width'], 10);
    if (Number.isFinite(w) && w >= 10 && w <= 100) push('data-width', String(w));
  }
  if (rawAttrs['data-lang'] && SAFE_LANG_RE.test(rawAttrs['data-lang'].trim())) {
    push('data-lang', rawAttrs['data-lang'].trim());
  }
  if (rawAttrs['data-id'] && SAFE_ID_RE.test(rawAttrs['data-id'].trim())) {
    push('data-id', rawAttrs['data-id'].trim());
  }
  if (rawAttrs['data-checked'] === '1' || rawAttrs['data-checked'] === '0') {
    push('data-checked', rawAttrs['data-checked']);
  }
  if (rawAttrs['data-toc'] === '1') {
    push('data-toc', '1');
  }
  if (rawAttrs['data-page-break'] === '1') {
    push('data-page-break', '1');
  }
  if (rawAttrs['data-tab-title']) {
    const tt = decodeEntities(rawAttrs['data-tab-title']).replace(/[\u0000-\u001F\u007F]/g, '').trim().slice(0, 64);
    if (tt) push('data-tab-title', tt);
  }
  if (rawAttrs['data-tab-icon']) {
    const ti = decodeEntities(rawAttrs['data-tab-icon']).replace(/[\u0000-\u001F\u007F<>"]/g, '').trim().slice(0, 8);
    if (ti) push('data-tab-icon', ti);
  }
  if (rawAttrs['data-tab-default'] === '1') {
    push('data-tab-default', '1');
  }
  if (rawAttrs.id && SAFE_ID_RE.test(rawAttrs.id.trim())) {
    push('id', rawAttrs.id.trim());
  }

  // Etikete özel öznitelikler
  if (tag === 'a') {
    const href = safeHref(rawAttrs.href);
    if (href) {
      push('href', href);
      if (/^https?:\/\//.test(href)) {
        push('target', '_blank');
        push('rel', 'noopener noreferrer nofollow');
      }
    }
    if (rawAttrs.title) push('title', decodeEntities(rawAttrs.title).slice(0, 200));
  } else if (tag === 'img') {
    const src = safeImgSrc(rawAttrs.src);
    if (!src) return null; // geçersiz görseli tamamen düşür
    push('src', src);
    push('alt', decodeEntities(rawAttrs.alt || '').slice(0, 300));
    push('loading', 'lazy');
    push('referrerpolicy', 'no-referrer');
  } else if (tag === 'th' || tag === 'td') {
    if (rawAttrs.colspan) {
      const cs = parseInt(rawAttrs.colspan, 10);
      if (Number.isFinite(cs) && cs >= 1 && cs <= 20) push('colspan', String(cs));
    }
    if (rawAttrs.rowspan) {
      const rs = parseInt(rawAttrs.rowspan, 10);
      if (Number.isFinite(rs) && rs >= 1 && rs <= 20) push('rowspan', String(rs));
    }
  } else if (tag === 'details') {
    if (Object.prototype.hasOwnProperty.call(rawAttrs, 'open')) clean.push('open');
  } else if (tag === 'input') {
    if (String(rawAttrs.type || '').toLowerCase() !== 'checkbox') return null;
    push('type', 'checkbox');
    if (Object.prototype.hasOwnProperty.call(rawAttrs, 'checked')) clean.push('checked');
  }

  return clean.length ? ' ' + clean.join(' ') : '';
}

function sanitizeDocHtml(raw, maxLen = 200000) {
  let src = String(raw ?? '').replace(/\u0000/g, '').slice(0, maxLen);
  // HTML yorumlarını temizle
  src = src.replace(/<!--[\s\S]*?-->/g, '');

  const out = [];
  const stack = [];
  let dropDepth = 0;
  let dropTag = null;

  const tokenRe = /<(\/?)([a-zA-Z][a-zA-Z0-9-]*)(\s[^>]*?)?(\/?)>|([^<]+)/g;
  let m;
  while ((m = tokenRe.exec(src))) {
    if (m[5] !== undefined) {
      if (dropDepth === 0) {
        // Metin düğümündeki kaçırılmamış < ve > karakterlerini koru
        out.push(m[5].replace(/</g, '&lt;').replace(/>/g, '&gt;'));
      }
      continue;
    }

    const isClose = m[1] === '/';
    const tag = m[2].toLowerCase();
    const attrStr = m[3] || '';
    const isSelfClose = m[4] === '/';

    if (DROP_CONTENT_TAGS.has(tag)) {
      if (!isClose && !isSelfClose) {
        if (dropDepth === 0) dropTag = tag;
        if (dropTag === tag) dropDepth++;
      } else if (isClose && dropDepth > 0 && dropTag === tag) {
        dropDepth--;
        if (dropDepth === 0) dropTag = null;
      }
      continue;
    }

    if (dropDepth > 0) continue;
    if (!ALLOWED_TAGS.has(tag)) continue;

    if (isClose) {
      if (VOID_TAGS.has(tag)) continue;
      // Yığında eşleşen etikete kadar kapat
      const idx = stack.lastIndexOf(tag);
      if (idx === -1) continue;
      while (stack.length > idx) {
        const popped = stack.pop();
        out.push(`</${popped}>`);
      }
      continue;
    }

    const attrs = sanitizeAttrs(tag, parseAttrs(attrStr));
    if (attrs === null) continue; // geçersiz img/input

    if (VOID_TAGS.has(tag)) {
      out.push(`<${tag}${attrs}>`);
    } else {
      out.push(`<${tag}${attrs}>`);
      if (!isSelfClose) stack.push(tag);
      else out.push(`</${tag}>`);
    }
  }

  while (stack.length) {
    out.push(`</${stack.pop()}>`);
  }

  return out.join('').trim();
}

function extractPlainText(html) {
  return decodeEntities(
    String(html || '')
      .replace(/<(?:br|\/p|\/div|\/li|\/h[1-6]|\/tr|\/blockquote)[^>]*>/gi, ' ')
      .replace(/<[^>]+>/g, ''),
  )
    .replace(/\s+/g, ' ')
    .trim();
}

function hasRichMedia(html) {
  return /<(?:img|table)\b|data-yt="[A-Za-z0-9_-]{11}"/i.test(String(html || ''));
}

function sanitizeDocSettings(s) {
  if (!s || typeof s !== 'object') return null;
  const pageMode = s.pageMode === 'pageless' ? 'pageless' : 'paged';
  const margins = ['narrow', 'normal', 'wide'].includes(s.margins) ? s.margins : 'normal';
  const orientation = s.orientation === 'landscape' ? 'landscape' : 'portrait';
  const pageTint = ['default', 'warm', 'cool', 'contrast'].includes(s.pageTint) ? s.pageTint : 'default';
  return { pageMode, margins, orientation, pageTint };
}

module.exports = {
  sanitizeDocHtml,
  extractPlainText,
  hasRichMedia,
  sanitizeDocSettings,
};
