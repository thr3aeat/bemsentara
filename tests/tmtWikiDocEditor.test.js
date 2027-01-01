'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const sanitizer = require('../server/services/tmtWikiSanitizer');

describe('TMT Wiki Google Docs Sanitizer & Integration', () => {
  it('XSS, script, style, iframe, event handler ve javascript: linklerini temizler', () => {
    const dirty =
      '<p onclick="alert(1)" style="color:red;background:url(javascript:alert(1))">Merhaba</p>' +
      '<script>alert("xss")</script>' +
      '<style>body{display:none}</style>' +
      '<iframe src="https://evil.example"></iframe>' +
      '<svg onload="alert(1)"><circle /></svg>' +
      '<a href="javascript:alert(1)">Kötü</a>' +
      '<img src="javascript:alert(1)" onerror="alert(2)">' +
      '<img src="data:image/svg+xml,<svg/>">';

    const clean = sanitizer.sanitizeDocHtml(dirty);
    assert.ok(clean.includes('<p>Merhaba</p>'));
    assert.ok(!/script|style=|onclick|onerror|onload|iframe|svg|javascript:/i.test(clean));
    assert.ok(!/<img\b/i.test(clean));
  });

  it('geçerli Google Docs zengin bloklarını ve doğrulanmış data-* niteliklerini korur', () => {
    const rich =
      '<p data-block="title" data-align="center">TMT Rehberi</p>' +
      '<h1 id="h-genel-1"><span data-color="#c46fc0" data-bg="#ffe599" data-font="georgia" data-size="24">Genel Bakış</span></h1>' +
      '<div data-block="callout" data-callout="info"><p><strong>Bilgi:</strong> Önemli not</p></div>' +
      '<ul data-block="checklist"><li data-checked="1"><input type="checkbox" checked><span>Tamamlandı</span></li></ul>' +
      '<div data-block="columns" data-cols="2"><div data-block="col"><p>Sol</p></div><div data-block="col"><p>Sağ</p></div></div>' +
      '<table><thead><tr><th data-cell-bg="#181b23">Sütun 1</th></tr></thead><tbody><tr><td data-cell-align="center">Değer</td></tr></tbody></table>' +
      '<figure data-block="figure" data-img-align="center"><img src="https://example.com/pic.png" alt="Kapak" data-width="75"><figcaption>Açıklama</figcaption></figure>' +
      '<div data-block="yt" data-yt="dQw4w9WgXcQ"></div>' +
      '<details open><summary>Soru</summary><p>Cevap</p></details>' +
      '<a href="https://discord.gg/CYcCB9YsnQ">Discord</a>';

    const clean = sanitizer.sanitizeDocHtml(rich);
    assert.ok(clean.includes('data-block="title"'));
    assert.ok(clean.includes('data-align="center"'));
    assert.ok(clean.includes('data-color="#c46fc0"'));
    assert.ok(clean.includes('data-bg="#ffe599"'));
    assert.ok(clean.includes('data-font="georgia"'));
    assert.ok(clean.includes('data-size="24"'));
    assert.ok(clean.includes('data-callout="info"'));
    assert.ok(clean.includes('data-block="checklist"'));
    assert.ok(clean.includes('type="checkbox" checked'));
    assert.ok(clean.includes('data-cols="2"'));
    assert.ok(clean.includes('data-cell-bg="#181b23"'));
    assert.ok(clean.includes('data-width="75"'));
    assert.ok(clean.includes('data-yt="dQw4w9WgXcQ"'));
    assert.ok(clean.includes('<details open>'));
    assert.ok(clean.includes('rel="noopener noreferrer nofollow"'));
    assert.ok(!/\bstyle\s*=/i.test(clean));
  });

  it('geçersiz data-* değerlerini (hatalı renk, font, boyut, input türü) reddeder', () => {
    const bad =
      '<span data-color="red;url(x)" data-font="evilfont" data-size="999" data-width="500">Test</span>' +
      '<input type="text" value="nope">';
    const clean = sanitizer.sanitizeDocHtml(bad);
    assert.equal(clean, '<span>Test</span>');
  });

  it('düz metin çıkarımı ve zengin medya kontrolü doğru çalışır', () => {
    assert.equal(sanitizer.extractPlainText('<p>Merhaba <strong>TMT</strong></p><p>Dünya</p>'), 'Merhaba TMT Dünya');
    assert.equal(sanitizer.hasRichMedia('<p>Sadece metin</p>'), false);
    assert.equal(sanitizer.hasRichMedia('<div data-yt="dQw4w9WgXcQ"></div>'), true);
    assert.equal(sanitizer.hasRichMedia('<table><tr><td>1</td></tr></table>'), true);
  });

  it('sanitizeDocSettings yalnızca izin verilen sayfa ayarlarını kabul eder', () => {
    assert.deepEqual(
      sanitizer.sanitizeDocSettings({ pageMode: 'pageless', margins: 'wide', orientation: 'landscape', pageTint: 'warm' }),
      { pageMode: 'pageless', margins: 'wide', orientation: 'landscape', pageTint: 'warm' },
    );
    assert.deepEqual(
      sanitizer.sanitizeDocSettings({ pageMode: 'hack', margins: 'x', orientation: 'y', pageTint: 'z' }),
      { pageMode: 'paged', margins: 'normal', orientation: 'portrait', pageTint: 'default' },
    );
    assert.equal(sanitizer.sanitizeDocSettings(null), null);
  });

  it('TMT site dosyaları ve CSP uyumluluğu eksiksiz bağlıdır', () => {
    const root = path.join(__dirname, '..');
    const html = fs.readFileSync(path.join(root, 'server/public/tmt/index.html'), 'utf8');
    const appJs = fs.readFileSync(path.join(root, 'server/public/tmt/app.js'), 'utf8');
    const editorJs = fs.readFileSync(path.join(root, 'server/public/tmt/doc-editor.js'), 'utf8');
    const editorCss = fs.readFileSync(path.join(root, 'server/public/tmt/doc-editor.css'), 'utf8');

    assert.ok(html.includes('/public/tmt/doc-editor.css?v=%V%'));
    assert.ok(html.includes('/public/tmt/doc-editor.js?v=%V%'));
    assert.ok(appJs.includes('TMTDocEditor.createEditor'));
    assert.ok(appJs.includes('TMTDocEditor.renderDoc'));
    // CSP style-src 'self' uyumluluğu: editör JS içinde HTML string olarak style="..." üretilmemeli
    assert.ok(!/['"]style\s*=\s*["']/.test(editorJs));
    // TMT tema değişkenlerinin kullanıldığını doğrula
    assert.ok(editorCss.includes('var(--card)'));
    assert.ok(editorCss.includes('var(--accent)'));
    assert.ok(editorCss.includes('var(--grad)'));
  });

  it('Google Docs stili belge sekmelerini (data-block="tabs") ve TMT Akademi wiki rehberlerini temiz geçirir', () => {
    const seed = require('../server/data/tmtAkademiWikiDocs');
    const pub = seed.buildMovedWikiDocs();
    const rank = seed.buildRankWikiSeeds();
    assert.equal(pub.length, 5);
    assert.equal(rank.sections.length, 3);
    for (const d of pub) assert.ok(rank.sections.some((x) => x._id === d.wikiId), `${d._id} geçerli bir özel bölüme bağlı olmalı`);
    assert.equal(rank.posts.length, 2);

    for (const doc of [...pub, ...rank.posts]) {
      const clean = sanitizer.sanitizeDocHtml(doc.content, 200000);
      assert.ok(clean.includes('data-block="tabs"'), `${doc._id} tabs bloğu korunmalı`);
      assert.ok(clean.includes('data-block="tab"'), `${doc._id} tab panelleri korunmalı`);
      assert.ok(clean.includes('data-tab-title='), `${doc._id} sekme başlıkları korunmalı`);
      assert.ok(!/\bstyle\s*=/i.test(clean), `${doc._id} inline style içermemeli`);
      assert.ok(!/Komiser Akademisi|Türk Polis Teşkilatı|EGM Base|\bTPT\b/i.test(clean), `${doc._id} polis/TPT terimi sızdırmamalı`);
    }
  });
});
