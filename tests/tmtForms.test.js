'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const v = require('../server/services/tmtFormValidator');

describe('TMT Formlar Validator, Grading & Analytics', () => {
  const sampleBody = {
    title: 'TMT Yetkili Başvuru & Sınavı',
    description: 'Başvuru açıklaması',
    category: 'Branşlar',
    accent: 'purple',
    status: 'published',
    acceptingResponses: true,
    pinned: true,
    settings: {
      requireLogin: true,
      limitOneResponse: true,
      allowEditResponse: true,
      isQuiz: true,
      showScoreAfterSubmit: true,
      maxResponses: 50,
    },
    questions: [
      { id: 'q_name', type: 'short_text', title: 'Roblox Adı', required: true, validation: 'minlen', validationValue: 3 },
      { id: 'q_mail', type: 'short_text', title: 'E-posta', required: false, validation: 'email' },
      { id: 'q_mc', type: 'multiple_choice', title: 'En temel ilke?', required: true, options: ['Disiplin', 'Kaos'], points: 50, correctAnswers: ['Disiplin'], feedback: 'Disiplin esastır.' },
      { id: 'q_cb', type: 'checkboxes', title: 'Aktif günler', required: true, options: ['Pzt', 'Sal', 'Çar'], allowOther: true, points: 50, correctAnswers: ['Pzt', 'Çar'] },
      { id: 'q_scale', type: 'linear_scale', title: 'Memnuniyet', required: true, scaleMin: 1, scaleMax: 5 },
      { id: 'q_rate', type: 'rating', title: 'Puanla', required: true, ratingMax: 5, ratingIcon: 'star' },
      { id: 'q_grid', type: 'multiple_choice_grid', title: 'Uygunluk', required: true, rows: ['Hafta içi', 'Hafta sonu'], cols: ['Sabah', 'Akşam'] },
      { id: 'q_cgrid', type: 'checkbox_grid', title: 'Görevler', required: false, rows: ['Devriye'], cols: ['A', 'B'] },
      { id: 'q_date', type: 'date', title: 'Başlangıç Tarihi', required: true },
      { id: 'q_time', type: 'time', title: 'Saat', required: true },
      { id: 'sec_2', type: 'section', title: 'Bölüm 2' },
    ],
  };

  it('sanitizeForm tüm soru tiplerini, ayarları ve admin sabitlemesini doğrular', () => {
    const clean = v.sanitizeForm(sampleBody, { categories: ['Branşlar', 'Birimler'], isAdmin: true });
    assert.equal(clean.title, 'TMT Yetkili Başvuru & Sınavı');
    assert.equal(clean.category, 'Branşlar');
    assert.equal(clean.accent, 'purple');
    assert.equal(clean.pinned, true);
    assert.equal(clean.questionCount, 10);
    assert.equal(clean.settings.isQuiz, true);
    assert.equal(clean.settings.maxResponses, 50);

    // Non-admin pinned alanı undefined olmalı
    const nonAdmin = v.sanitizeForm(sampleBody, { categories: ['Branşlar'], isAdmin: false });
    assert.equal(nonAdmin.pinned, undefined);
  });

  it('stripCorrectAnswers quiz doğru cevaplarını normal kullanıcılardan gizler', () => {
    const form = v.sanitizeForm(sampleBody, { categories: ['Branşlar'], isAdmin: true });
    const stripped = v.stripCorrectAnswers(form);
    const mc = stripped.questions.find((q) => q.id === 'q_mc');
    assert.equal(mc.correctAnswers, undefined);
    assert.equal(mc.feedback, undefined);
    assert.equal(mc.points, 50);
  });

  it('validateAndGradeSubmission geçerli gönderimi doğrular ve quiz puanını hesaplar', () => {
    const form = v.sanitizeForm(sampleBody, { categories: ['Branşlar'], isAdmin: true });
    const res = v.validateAndGradeSubmission(form, {
      q_name: 'AlpTMT',
      q_mail: 'alp@example.com',
      q_mc: 'Disiplin',
      q_cb: ['Çar', 'Pzt'],
      q_scale: 5,
      q_rate: 4,
      q_grid: { 'Hafta içi': 'Akşam', 'Hafta sonu': 'Sabah' },
      q_cgrid: { Devriye: ['A', 'B'] },
      q_date: '2026-12-15',
      q_time: '20:30',
    });
    assert.deepEqual(res.score, { earned: 100, total: 100 });
    assert.equal(res.grading.q_mc.correct, true);
    assert.equal(res.grading.q_cb.correct, true);
    assert.equal(res.answers.q_scale, 5);
  });

  it('validateAndGradeSubmission eksik zorunlu veya hatalı formatları reddeder', () => {
    const form = v.sanitizeForm(sampleBody, { categories: ['Branşlar'], isAdmin: true });
    assert.throws(() => v.validateAndGradeSubmission(form, { q_name: 'ab' }), /en az 3 karakter/);
    assert.throws(() => v.validateAndGradeSubmission(form, { q_name: 'Alp', q_mail: 'gecersiz' }), /e-posta/);
    assert.throws(() => v.validateAndGradeSubmission(form, { q_name: 'Alp', q_mc: 'Hileli' }), /geçersiz seçenek/);
  });

  it('buildFormAnalytics özet grafikleri, ortalamaları ve quiz istatistiklerini hesaplar', () => {
    const form = v.sanitizeForm(sampleBody, { categories: ['Branşlar'], isAdmin: true });
    const responses = [
      { userName: 'A', createdAt: new Date(), score: { earned: 100, total: 100 }, answers: { q_mc: 'Disiplin', q_scale: 5, q_rate: 5, q_grid: { 'Hafta içi': 'Akşam', 'Hafta sonu': 'Sabah' } } },
      { userName: 'B', createdAt: new Date(), score: { earned: 50, total: 100 }, answers: { q_mc: 'Kaos', q_scale: 3, q_rate: 4, q_grid: { 'Hafta içi': 'Sabah', 'Hafta sonu': 'Akşam' } } },
    ];
    const analytics = v.buildFormAnalytics(form, responses);
    assert.equal(analytics.totalResponses, 2);
    assert.equal(analytics.quizStats.avg, 75);
    const mcSum = analytics.summary.find((x) => x.id === 'q_mc');
    assert.equal(mcSum.buckets.find((b) => b.label === 'Disiplin').pct, 50);
    const scaleSum = analytics.summary.find((x) => x.id === 'q_scale');
    assert.equal(scaleSum.average, 4);
  });

  it('TMT arayüz entegrasyonu (Formlar menüsü, Form Ekle butonu ve CSP uyumluluğu) tamdır', () => {
    const root = path.join(__dirname, '..');
    const html = fs.readFileSync(path.join(root, 'server/public/tmt/index.html'), 'utf8');
    const appJs = fs.readFileSync(path.join(root, 'server/public/tmt/app.js'), 'utf8');
    const formJs = fs.readFileSync(path.join(root, 'server/public/tmt/form-builder.js'), 'utf8');
    const formCss = fs.readFileSync(path.join(root, 'server/public/tmt/form-builder.css'), 'utf8');

    assert.ok(html.includes('/public/tmt/form-builder.css?v=%V%'));
    assert.ok(html.includes('/public/tmt/form-builder.js?v=%V%'));
    assert.ok(appJs.includes("navLink('/formlar', 'Formlar'"));
    assert.ok(appJs.includes("'+ Form Ekle'"));
    assert.ok(appJs.includes('TMTForms.pageFormBuilder'));
    assert.ok(!/['"]style\s*=\s*["']/.test(formJs));
    assert.ok(formCss.includes('var(--card)'));
    assert.ok(formCss.includes('var(--grad)'));
  });
});
