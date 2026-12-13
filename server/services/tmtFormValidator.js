'use strict';

/**
 * TMT Formlar (Google Forms benzeri) — Sunucu tarafı doğrulama, temizleme, puanlama ve özet analitik.
 */

const crypto = require('crypto');

const QUESTION_TYPES = new Set([
  'short_text',
  'paragraph',
  'multiple_choice',
  'checkboxes',
  'dropdown',
  'linear_scale',
  'rating',
  'multiple_choice_grid',
  'checkbox_grid',
  'date',
  'time',
  'section',
  'title_desc',
  'image',
  'video',
]);

const ANSWERABLE_TYPES = new Set([
  'short_text',
  'paragraph',
  'multiple_choice',
  'checkboxes',
  'dropdown',
  'linear_scale',
  'rating',
  'multiple_choice_grid',
  'checkbox_grid',
  'date',
  'time',
]);

const ACCENTS = new Set(['grad', 'purple', 'blue', 'rose', 'amber', 'emerald']);
const VALIDATIONS = new Set(['none', 'email', 'number', 'url', 'minlen', 'maxlen']);
const RATING_ICONS = new Set(['star', 'heart', 'shield']);
const REVIEW_STATUSES = new Set(['new', 'reviewed', 'approved', 'rejected']);

const str = (v, max) => String(v ?? '').replace(/\u0000/g, '').trim().slice(0, max);
const oneOf = (v, set, def) => (set.has(v) ? v : def);

function safeUrl(v) {
  const s = str(v, 600);
  if (!s) return '';
  try {
    const u = new URL(s);
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.toString() : '';
  } catch (_) {
    return '';
  }
}

function safeImageUrl(v) {
  const s = str(v, 600);
  if (/^\/public\/[\w\-./]+$/.test(s) && !s.includes('..')) return s;
  const u = safeUrl(s);
  return u.startsWith('https://') ? u : '';
}

function youtubeId(v) {
  const s = str(v, 300);
  const m = s.match(/(?:youtube\.com\/(?:watch\?(?:.*&)?v=|embed\/|shorts\/|live\/)|youtu\.be\/)([\w-]{11})/);
  return m ? m[1] : '';
}

function clampInt(v, min, max, def) {
  const n = parseInt(v, 10);
  if (!Number.isFinite(n)) return def;
  return Math.max(min, Math.min(max, n));
}

function httpError(status, message) {
  const err = new Error(message);
  err.status = status;
  return err;
}

function sanitizeOptions(list, maxItems = 40, maxLen = 140) {
  if (!Array.isArray(list)) return [];
  const out = [];
  for (const item of list.slice(0, maxItems)) {
    const s = str(item, maxLen);
    if (s) out.push(s);
  }
  return out;
}

function sanitizeQuestion(q, idx) {
  if (!q || typeof q !== 'object') return null;
  const type = oneOf(q.type, QUESTION_TYPES, 'short_text');
  const rawId = str(q.id, 40).replace(/[^a-zA-Z0-9_-]/g, '');
  const id = rawId || `q_${idx + 1}_${crypto.randomBytes(3).toString('hex')}`;
  const title = str(q.title, 240);
  const description = str(q.description, 1000);
  const image = safeImageUrl(q.image);
  const video = type === 'video' ? (youtubeId(q.video) ? safeUrl(q.video) : '') : '';

  const base = {
    id,
    type,
    title: title || (type === 'section' ? 'Yeni Bölüm' : type === 'title_desc' ? 'Başlık' : `Soru ${idx + 1}`),
    description,
    image,
    video,
    required: ANSWERABLE_TYPES.has(type) ? !!q.required : false,
  };

  if (type === 'multiple_choice' || type === 'checkboxes' || type === 'dropdown') {
    const options = sanitizeOptions(q.options, 50, 160);
    base.options = options.length ? options : ['Seçenek 1'];
    base.allowOther = type !== 'dropdown' && !!q.allowOther;
  } else if (type === 'linear_scale') {
    base.scaleMin = q.scaleMin === 0 || q.scaleMin === '0' ? 0 : 1;
    base.scaleMax = clampInt(q.scaleMax, 2, 10, 5);
    base.scaleMinLabel = str(q.scaleMinLabel, 60);
    base.scaleMaxLabel = str(q.scaleMaxLabel, 60);
  } else if (type === 'rating') {
    base.ratingMax = clampInt(q.ratingMax, 3, 10, 5);
    base.ratingIcon = oneOf(q.ratingIcon, RATING_ICONS, 'star');
  } else if (type === 'multiple_choice_grid' || type === 'checkbox_grid') {
    const rows = sanitizeOptions(q.rows, 25, 120);
    const cols = sanitizeOptions(q.cols, 15, 80);
    base.rows = rows.length ? rows : ['Satır 1'];
    base.cols = cols.length ? cols : ['Sütun 1', 'Sütun 2'];
  } else if (type === 'short_text' || type === 'paragraph') {
    base.validation = oneOf(q.validation, VALIDATIONS, 'none');
    base.validationValue = base.validation === 'minlen' || base.validation === 'maxlen'
      ? clampInt(q.validationValue, 1, 5000, 10)
      : 0;
  }

  // Test (Quiz) ayarları
  if (ANSWERABLE_TYPES.has(type)) {
    base.points = clampInt(q.points, 0, 100, 0);
    base.correctAnswers = sanitizeOptions(q.correctAnswers, 20, 160);
    base.feedback = str(q.feedback, 400);
  }

  return base;
}

function sanitizeSettings(s = {}) {
  let closeAt = null;
  if (s.closeAt) {
    const d = new Date(s.closeAt);
    if (!Number.isNaN(d.getTime())) closeAt = d.toISOString();
  }
  let maxResponses = null;
  if (s.maxResponses !== null && s.maxResponses !== undefined && s.maxResponses !== '') {
    const n = parseInt(s.maxResponses, 10);
    if (Number.isFinite(n) && n >= 1 && n <= 100000) maxResponses = n;
  }
  return {
    requireLogin: s.requireLogin !== false,
    limitOneResponse: !!s.limitOneResponse,
    allowEditResponse: !!s.allowEditResponse,
    showProgressBar: s.showProgressBar !== false,
    shuffleQuestions: !!s.shuffleQuestions,
    isQuiz: !!s.isQuiz,
    showScoreAfterSubmit: s.showScoreAfterSubmit !== false,
    confirmationMessage: str(s.confirmationMessage, 500) || 'Yanıtınız kaydedildi. Katılımınız için teşekkürler!',
    closeAt,
    maxResponses,
  };
}

function sanitizeForm(body, { categories = [], isAdmin = false } = {}) {
  const title = str(body?.title, 140);
  if (title.length < 3) throw httpError(400, 'Form başlığı en az 3 karakter olmalı.');

  const rawQuestions = Array.isArray(body?.questions) ? body.questions.slice(0, 100) : [];
  const seenIds = new Set();
  const questions = [];
  for (let i = 0; i < rawQuestions.length; i++) {
    const q = sanitizeQuestion(rawQuestions[i], i);
    if (!q) continue;
    while (seenIds.has(q.id)) q.id = `${q.id}_${i}`;
    seenIds.add(q.id);
    questions.push(q);
  }

  const answerableCount = questions.filter((q) => ANSWERABLE_TYPES.has(q.type)).length;
  if (answerableCount < 1) throw httpError(400, 'Formda en az 1 soru bulunmalı.');

  const category = str(body?.category, 40);
  return {
    title,
    description: str(body?.description, 2000),
    category: categories.includes(category) ? category : '',
    cover: safeImageUrl(body?.cover),
    accent: oneOf(body?.accent, ACCENTS, 'grad'),
    status: body?.status === 'draft' ? 'draft' : 'published',
    acceptingResponses: body?.acceptingResponses !== false,
    pinned: isAdmin ? !!body?.pinned : undefined,
    settings: sanitizeSettings(body?.settings || {}),
    questions,
    questionCount: answerableCount,
  };
}

function stripCorrectAnswers(form) {
  if (!form) return form;
  return {
    ...form,
    questions: (form.questions || []).map((q) => {
      const copy = { ...q };
      delete copy.correctAnswers;
      delete copy.feedback;
      return copy;
    }),
  };
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^\d{2}:\d{2}$/;

function validateAndGradeSubmission(form, rawAnswers) {
  const input = rawAnswers && typeof rawAnswers === 'object' ? rawAnswers : {};
  const cleanAnswers = {};
  const isQuiz = !!form.settings?.isQuiz;
  let earned = 0;
  let total = 0;
  const grading = {};

  for (const q of form.questions || []) {
    if (!ANSWERABLE_TYPES.has(q.type)) continue;
    const raw = input[q.id];
    let val = null;

    if (q.type === 'short_text' || q.type === 'paragraph') {
      const maxLen = q.type === 'short_text' ? 500 : 5000;
      const s = str(raw, maxLen);
      if (q.required && !s) throw httpError(400, `"${q.title}" sorusu zorunludur.`);
      if (s) {
        if (q.validation === 'email' && !EMAIL_RE.test(s)) throw httpError(400, `"${q.title}" için geçerli bir e-posta adresi gir.`);
        if (q.validation === 'number' && !/^-?\d+(?:[.,]\d+)?$/.test(s)) throw httpError(400, `"${q.title}" için geçerli bir sayı gir.`);
        if (q.validation === 'url' && !safeUrl(s)) throw httpError(400, `"${q.title}" için geçerli bir bağlantı (https://…) gir.`);
        if (q.validation === 'minlen' && s.length < (q.validationValue || 1)) throw httpError(400, `"${q.title}" en az ${q.validationValue} karakter olmalı.`);
        if (q.validation === 'maxlen' && s.length > (q.validationValue || 5000)) throw httpError(400, `"${q.title}" en fazla ${q.validationValue} karakter olmalı.`);
        val = s;
      }
    } else if (q.type === 'multiple_choice' || q.type === 'dropdown') {
      const s = str(raw, 200);
      if (q.required && !s) throw httpError(400, `"${q.title}" sorusunda bir seçenek işaretle.`);
      if (s) {
        const isKnown = (q.options || []).includes(s);
        if (!isKnown && !q.allowOther) throw httpError(400, `"${q.title}" için geçersiz seçenek.`);
        val = s;
      }
    } else if (q.type === 'checkboxes') {
      const arr = Array.isArray(raw) ? raw.map((x) => str(x, 200)).filter(Boolean) : [];
      const unique = [...new Set(arr)].filter((x) => (q.options || []).includes(x) || q.allowOther).slice(0, 50);
      if (q.required && !unique.length) throw httpError(400, `"${q.title}" sorusunda en az bir seçenek işaretle.`);
      if (unique.length) val = unique;
    } else if (q.type === 'linear_scale') {
      if (raw !== undefined && raw !== null && raw !== '') {
        const n = parseInt(raw, 10);
        if (!Number.isFinite(n) || n < q.scaleMin || n > q.scaleMax) {
          throw httpError(400, `"${q.title}" için ${q.scaleMin}-${q.scaleMax} arası bir değer seç.`);
        }
        val = n;
      } else if (q.required) {
        throw httpError(400, `"${q.title}" sorusunu puanla.`);
      }
    } else if (q.type === 'rating') {
      if (raw !== undefined && raw !== null && raw !== '') {
        const n = parseInt(raw, 10);
        if (!Number.isFinite(n) || n < 1 || n > q.ratingMax) {
          throw httpError(400, `"${q.title}" için 1-${q.ratingMax} arası bir derecelendirme seç.`);
        }
        val = n;
      } else if (q.required) {
        throw httpError(400, `"${q.title}" sorusunu derecelendir.`);
      }
    } else if (q.type === 'multiple_choice_grid') {
      const obj = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
      const cleaned = {};
      for (const rowLabel of q.rows || []) {
        const picked = str(obj[rowLabel], 120);
        if (picked && (q.cols || []).includes(picked)) cleaned[rowLabel] = picked;
        else if (q.required) throw httpError(400, `"${q.title}" tablosunda "${rowLabel}" satırını seç.`);
      }
      if (Object.keys(cleaned).length) val = cleaned;
    } else if (q.type === 'checkbox_grid') {
      const obj = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
      const cleaned = {};
      for (const rowLabel of q.rows || []) {
        const list = Array.isArray(obj[rowLabel])
          ? [...new Set(obj[rowLabel].map((x) => str(x, 120)).filter((x) => (q.cols || []).includes(x)))]
          : [];
        if (list.length) cleaned[rowLabel] = list;
        else if (q.required) throw httpError(400, `"${q.title}" tablosunda "${rowLabel}" satırından en az bir seçim yap.`);
      }
      if (Object.keys(cleaned).length) val = cleaned;
    } else if (q.type === 'date') {
      const s = str(raw, 20);
      if (q.required && !s) throw httpError(400, `"${q.title}" için bir tarih seç.`);
      if (s) {
        if (!DATE_RE.test(s)) throw httpError(400, `"${q.title}" geçerli bir tarih değil.`);
        val = s;
      }
    } else if (q.type === 'time') {
      const s = str(raw, 10);
      if (q.required && !s) throw httpError(400, `"${q.title}" için bir saat seç.`);
      if (s) {
        if (!TIME_RE.test(s)) throw httpError(400, `"${q.title}" geçerli bir saat değil.`);
        val = s;
      }
    }

    if (val !== null) cleanAnswers[q.id] = val;

    // Quiz puanlama
    if (isQuiz && q.points > 0 && Array.isArray(q.correctAnswers) && q.correctAnswers.length) {
      total += q.points;
      let ok = false;
      const expected = q.correctAnswers.map((x) => x.toLocaleLowerCase('tr'));
      if (q.type === 'checkboxes') {
        const given = Array.isArray(val) ? val.map((x) => x.toLocaleLowerCase('tr')).sort() : [];
        const expSorted = [...expected].sort();
        ok = given.length === expSorted.length && given.every((v, i) => v === expSorted[i]);
      } else if (val !== null && val !== undefined) {
        ok = expected.includes(String(val).toLocaleLowerCase('tr'));
      }
      if (ok) earned += q.points;
      grading[q.id] = { correct: ok, points: ok ? q.points : 0, maxPoints: q.points, correctAnswers: q.correctAnswers, feedback: q.feedback || '' };
    }
  }

  return {
    answers: cleanAnswers,
    score: isQuiz && total > 0 ? { earned, total } : null,
    grading: isQuiz && total > 0 ? grading : null,
  };
}

function buildFormAnalytics(form, responses) {
  const summary = [];
  const totalResponses = responses.length;

  for (const q of form.questions || []) {
    if (!ANSWERABLE_TYPES.has(q.type)) continue;
    const item = { id: q.id, title: q.title, type: q.type, answered: 0 };

    if (q.type === 'multiple_choice' || q.type === 'dropdown' || q.type === 'checkboxes') {
      const counts = new Map();
      (q.options || []).forEach((opt) => counts.set(opt, 0));
      for (const r of responses) {
        const v = r.answers?.[q.id];
        if (v === undefined || v === null || v === '') continue;
        item.answered++;
        const vals = Array.isArray(v) ? v : [v];
        for (const x of vals) counts.set(x, (counts.get(x) || 0) + 1);
      }
      item.buckets = [...counts.entries()].map(([label, count]) => ({
        label,
        count,
        pct: item.answered ? Math.round((count / item.answered) * 100) : 0,
      }));
    } else if (q.type === 'linear_scale' || q.type === 'rating') {
      const min = q.type === 'linear_scale' ? q.scaleMin : 1;
      const max = q.type === 'linear_scale' ? q.scaleMax : q.ratingMax;
      const counts = new Map();
      for (let i = min; i <= max; i++) counts.set(String(i), 0);
      let sum = 0;
      for (const r of responses) {
        const v = r.answers?.[q.id];
        if (typeof v !== 'number') continue;
        item.answered++;
        sum += v;
        counts.set(String(v), (counts.get(String(v)) || 0) + 1);
      }
      item.average = item.answered ? Number((sum / item.answered).toFixed(2)) : null;
      item.buckets = [...counts.entries()].map(([label, count]) => ({
        label,
        count,
        pct: item.answered ? Math.round((count / item.answered) * 100) : 0,
      }));
    } else if (q.type === 'multiple_choice_grid' || q.type === 'checkbox_grid') {
      item.grid = (q.rows || []).map((rowLabel) => {
        const colCounts = new Map((q.cols || []).map((c) => [c, 0]));
        let rowAnswered = 0;
        for (const r of responses) {
          const v = r.answers?.[q.id]?.[rowLabel];
          if (!v || (Array.isArray(v) && !v.length)) continue;
          rowAnswered++;
          const vals = Array.isArray(v) ? v : [v];
          for (const c of vals) if (colCounts.has(c)) colCounts.set(c, colCounts.get(c) + 1);
        }
        return {
          row: rowLabel,
          answered: rowAnswered,
          cols: [...colCounts.entries()].map(([label, count]) => ({ label, count })),
        };
      });
      item.answered = responses.filter((r) => r.answers?.[q.id] && Object.keys(r.answers[q.id]).length).length;
    } else {
      const samples = [];
      for (const r of responses) {
        const v = r.answers?.[q.id];
        if (v !== undefined && v !== null && String(v).trim() !== '') {
          item.answered++;
          if (samples.length < 30) samples.push({ text: String(v), userName: r.userName || 'Anonim', at: r.createdAt });
        }
      }
      item.samples = samples;
    }

    summary.push(item);
  }

  let quizStats = null;
  if (form.settings?.isQuiz) {
    const scored = responses.filter((r) => r.score && r.score.total > 0);
    if (scored.length) {
      const avg = scored.reduce((a, b) => a + b.score.earned, 0) / scored.length;
      const max = Math.max(...scored.map((r) => r.score.earned));
      const min = Math.min(...scored.map((r) => r.score.earned));
      quizStats = { count: scored.length, total: scored[0].score.total, avg: Number(avg.toFixed(1)), min, max };
    }
  }

  return { totalResponses, quizStats, summary };
}

function sanitizeReviewUpdate(body) {
  const status = oneOf(body?.status, REVIEW_STATUSES, null);
  if (!status) throw httpError(400, 'Geçersiz inceleme durumu.');
  return { status, reviewNote: str(body?.reviewNote, 400) };
}

module.exports = {
  QUESTION_TYPES,
  ANSWERABLE_TYPES,
  ACCENTS,
  REVIEW_STATUSES,
  sanitizeForm,
  stripCorrectAnswers,
  validateAndGradeSubmission,
  buildFormAnalytics,
  sanitizeReviewUpdate,
};
