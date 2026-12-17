'use strict';
// TMT "Kişi Raporu": bir kişinin Roblox grupları, hesap yaşları, form yanıtları ve ticket mesajlarını
// toplayıp EkoAI ile değerlendirir ve tek bir PNG kart olarak çizer.
// Yaş tahmini yazı üslubundan yapılan bir TAHMİNDİR; tek başına karar gerekçesi değildir.

const path = require('path');
const axios = require('axios');
const { AttachmentBuilder } = require('discord.js');
const { createCanvas, GlobalFonts } = require('@napi-rs/canvas');

const FONT = (() => {
  // Inter: Türkçe harflerin tamamı var (sunucuda sistem yazı tipi olmasa da çalışır)
  try {
    const dir = path.join(__dirname, '../../server/assets/fonts');
    GlobalFonts.registerFromPath(path.join(dir, 'Inter-Regular.otf'), 'TMTInter');
    GlobalFonts.registerFromPath(path.join(dir, 'Inter-Bold.otf'), 'TMTInter');
    return 'TMTInter, DejaVu Sans, Arial, sans-serif';
  } catch (_) {
    return 'DejaVu Sans, Arial, sans-serif';
  }
})();

const DAY = 24 * 60 * 60 * 1000;
const snowflakeDate = (id) => { try { return new Date(Number((BigInt(id) >> 22n) + 1420070400000n)); } catch (_) { return null; } };
const daysSince = (d) => (d ? Math.max(0, Math.floor((Date.now() - new Date(d).getTime()) / DAY)) : null);
const fmtAge = (days) => {
  if (days === null || days === undefined) return 'bilinmiyor';
  if (days < 1) return 'bugün';
  if (days < 60) return `${days} gün`;
  if (days < 730) return `${Math.floor(days / 30)} ay`;
  return `${(days / 365).toFixed(1).replace('.', ',')} yıl`;
};
function withTimeout(p, ms, fallback = null) {
  let t;
  return Promise.race([Promise.resolve(p).catch(() => fallback), new Promise((r) => { t = setTimeout(() => r(fallback), ms); })]).finally(() => clearTimeout(t));
}
function db() {
  const c = require('mongoose').connection;
  return c && c.readyState === 1 ? c.db : null;
}

// ── Veri toplama ─────────────────────────────────────────────────────────────
async function resolveRoblox(query) {
  const q = String(query || '').trim();
  if (/^\d{3,15}$/.test(q)) {
    const r = await axios.get(`https://users.roblox.com/v1/users/${q}`, { timeout: 8000 }).catch(() => null);
    return r?.data?.id ? { id: String(r.data.id), name: r.data.name, displayName: r.data.displayName, created: r.data.created, description: r.data.description || '' } : null;
  }
  if (!/^[A-Za-z0-9_]{3,20}$/.test(q)) return null;
  const r = await axios.post('https://users.roblox.com/v1/usernames/users', { usernames: [q], excludeBannedUsers: false }, { timeout: 8000 }).catch(() => null);
  const id = r?.data?.data?.[0]?.id;
  return id ? resolveRoblox(String(id)) : null;
}

async function linkedUserBy({ robloxId, discordId }) {
  const User = require('../../models/User');
  if (discordId) return User.findOne({ discordId: String(discordId) });
  if (robloxId) return (await User.findOne({ robloxId: String(robloxId) })) || (await User.findOne({ robloxId: Number(robloxId) }));
  return null;
}

async function formData(discordId) {
  const d = db();
  if (!d || !discordId) return { count: 0, items: [], text: '' };
  const responses = await d.collection('tmt_form_responses').find({ userId: String(discordId) }).sort({ createdAt: -1 }).limit(8).toArray().catch(() => []);
  const formIds = [...new Set(responses.map((r) => r.formId))];
  const forms = formIds.length ? await d.collection('tmt_forms').find({ _id: { $in: formIds } }).toArray().catch(() => []) : [];
  const byId = new Map(forms.map((f) => [String(f._id), f]));
  const items = responses.map((r) => ({ title: byId.get(String(r.formId))?.title || 'Form', status: r.status || 'new', at: r.createdAt }));
  const texts = [];
  for (const r of responses.slice(0, 4)) {
    const f = byId.get(String(r.formId));
    const qs = new Map((f?.questions || f?.fields || []).map((q) => [String(q.id), q.title || q.label || '']));
    for (const [qid, val] of Object.entries(r.answers || {})) {
      const v = Array.isArray(val) ? val.join(', ') : (val && typeof val === 'object' ? JSON.stringify(val) : String(val ?? ''));
      if (v.trim().length >= 2) texts.push(`[${(qs.get(qid) || 'Soru').slice(0, 60)}] ${v.slice(0, 300)}`);
    }
  }
  return { count: responses.length, items, text: texts.join('\n').slice(0, 2500) };
}

async function messageData(discordId) {
  const d = db();
  if (!d || !discordId) return { count: 0, text: '' };
  const msgs = await d.collection('tmt_ticket_archive_msgs').find({ authorId: String(discordId), bot: false })
    .sort({ at: -1 }).limit(40).toArray().catch(() => []);
  const text = msgs.map((m) => String(m.content || '').replace(/\s+/g, ' ').trim()).filter((s) => s.length > 1).reverse().join('\n').slice(0, 2500);
  return { count: msgs.length, text };
}

async function discordData(client, discordId) {
  if (!discordId) return null;
  const out = { id: String(discordId), created: snowflakeDate(discordId), name: null, joinedAt: null };
  const user = await withTimeout(client?.users?.fetch?.(String(discordId)), 4000);
  if (user) out.name = user.globalName || user.username;
  try {
    const guild = client?.guilds?.cache?.get(require('../../config').TMT_GUILD_ID);
    const member = guild && await withTimeout(guild.members.fetch(String(discordId)), 4000);
    if (member) { out.joinedAt = member.joinedAt; out.name = member.displayName || out.name; }
  } catch (_) { }
  return out;
}

const AGE_PROMPT = `Sen bir Discord topluluğunun güvenlik asistanısın. Sana bir kullanıcının form yanıtları ve destek mesajları verilecek.
Görevin: yazı üslubuna bakarak kullanıcının 13 yaşından küçük olma ihtimaline dair işaretleri değerlendirmek (Discord ve Roblox grup kuralları için).
Kesin yaş söyleme; bu yalnızca bir tahmindir. Kişi kendi yaşını açıkça yazdıysa onu en güçlü işaret say.
İşaretler: açıkça belirtilen yaş/sınıf (ör. "5. sınıfım", "11 yaşındayım"), okul/veli bahsi, çok çocuksu ifade, aşırı yazım hatası tek başına yeterli DEĞİL.
Yalnızca şu JSON'u döndür:
{"tahmin":"13 altı olabilir"|"13-17"|"18+"|"belirsiz","guven":0-100,"isaretler":["kısa madde", "..."],"ozet":"tek cümle"}`;

async function ageEstimate(formText, msgText) {
  const sample = [formText && `FORM YANITLARI:\n${formText}`, msgText && `MESAJLAR:\n${msgText}`].filter(Boolean).join('\n\n');
  if (sample.replace(/\s/g, '').length < 40) return { tahmin: 'belirsiz', guven: 0, isaretler: ['Değerlendirecek kadar yazı yok'], ozet: 'Yeterli veri yok.' };
  try {
    const { chatWithAI, cleanAIResponse } = require('./aiService');
    const raw = await withTimeout(chatWithAI([{ role: 'user', content: sample }], AGE_PROMPT, 'ticket', { temperature: 0.2 }), 20000);
    const txt = (cleanAIResponse ? cleanAIResponse(raw) : raw) || '';
    const json = JSON.parse(String(txt).slice(String(txt).indexOf('{'), String(txt).lastIndexOf('}') + 1));
    const tahmin = ['13 altı olabilir', '13-17', '18+', 'belirsiz'].includes(json.tahmin) ? json.tahmin : 'belirsiz';
    return {
      tahmin,
      guven: Math.max(0, Math.min(100, Number(json.guven) || 0)),
      isaretler: (Array.isArray(json.isaretler) ? json.isaretler : []).map((s) => String(s).slice(0, 90)).slice(0, 3),
      ozet: String(json.ozet || '').slice(0, 160),
    };
  } catch (_) {
    return { tahmin: 'belirsiz', guven: 0, isaretler: ['EkoAI şu an değerlendiremedi'], ozet: '' };
  }
}

function scoreRisk({ aff, robloxAgeDays, discordAgeDays, age }) {
  const reasons = [];
  let score = 0;
  if (aff?.risky?.length) { score += 40 + 10 * (aff.risky.length - 1); reasons.push(`${aff.risky.length} riskli grup`); }
  if (aff?.otherMilitary?.length) { score += 20 + 5 * (aff.otherMilitary.length - 1); reasons.push(`${aff.otherMilitary.length} başka ordu grubu`); }
  if (robloxAgeDays !== null && robloxAgeDays < 30) { score += 20; reasons.push('Roblox hesabı 30 günden yeni'); }
  else if (robloxAgeDays !== null && robloxAgeDays < 90) { score += 10; reasons.push('Roblox hesabı 3 aydan yeni'); }
  if (discordAgeDays !== null && discordAgeDays < 30) { score += 15; reasons.push('Discord hesabı 30 günden yeni'); }
  const ageFlag = age?.tahmin === '13 altı olabilir' && age.guven >= 50;
  const verdict = score >= 40 ? 'Şüpheli' : score >= 15 ? 'Dikkat' : 'Temiz';
  return { score: Math.min(100, score), verdict, reasons, ageFlag };
}

/** Tüm veriyi topla. query: Roblox adı/ID; ya da { discordId }. */
async function collect(client, { roblox, discordId } = {}) {
  let rbx = roblox ? await resolveRoblox(roblox) : null;
  let linked = await linkedUserBy({ robloxId: rbx?.id, discordId }).catch(() => null);
  if (!rbx && linked?.robloxId) rbx = await resolveRoblox(String(linked.robloxId));
  if (!rbx && !discordId && !linked) return null;
  const did = discordId || linked?.discordId || null;

  const affiliation = require('./robloxAffiliationService');
  const [aff, forms, msgs, dc] = await Promise.all([
    rbx ? withTimeout(affiliation.getGroupAffiliations(rbx.id), 10000) : null,
    formData(did),
    messageData(did),
    discordData(client, did),
  ]);
  const age = await ageEstimate(forms.text, msgs.text);
  const robloxAgeDays = rbx?.created ? daysSince(rbx.created) : null;
  const discordAgeDays = dc?.created ? daysSince(dc.created) : null;
  const risk = scoreRisk({ aff, robloxAgeDays, discordAgeDays, age });
  return { rbx, dc, aff, forms, msgs, age, risk, robloxAgeDays, discordAgeDays };
}

// ── Çizim ────────────────────────────────────────────────────────────────────
const C = {
  bg: '#0f1117', card: '#171a23', line: '#2a2f3d', text: '#eef0f6', muted: '#9aa1b2',
  ok: '#3ecf8e', warn: '#f5b44a', bad: '#f0566a', accent: '#c46fc0', blue: '#5b8def',
};
function rr(ctx, x, y, w, h, r) {
  ctx.beginPath(); ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
}
function text(ctx, s, x, y, { size = 18, color = C.text, weight = '', max = 0, align = 'left' } = {}) {
  ctx.font = `${weight} ${size}px ${FONT}`.trim();
  ctx.fillStyle = color; ctx.textAlign = align; ctx.textBaseline = 'top';
  let str = String(s ?? '');
  if (max) while (str.length > 1 && ctx.measureText(str).width > max) str = str.slice(0, -2) + '…';
  ctx.fillText(str, x, y);
}
function wrapLines(ctx, s, max, size, maxLines) {
  ctx.font = `${size}px ${FONT}`;
  const words = String(s || '').split(/\s+/); const lines = []; let cur = '';
  for (const w of words) {
    const t = cur ? `${cur} ${w}` : w;
    if (ctx.measureText(t).width > max && cur) { lines.push(cur); cur = w; if (lines.length >= maxLines) break; } else cur = t;
  }
  if (cur && lines.length < maxLines) lines.push(cur);
  return lines;
}
function pill(ctx, label, x, y, color) {
  ctx.font = `bold 16px ${FONT}`;
  const w = ctx.measureText(label).width + 28;
  rr(ctx, x, y, w, 32, 16); ctx.fillStyle = color + '33'; ctx.fill(); ctx.strokeStyle = color; ctx.lineWidth = 1.5; ctx.stroke();
  text(ctx, label, x + 14, y + 7, { size: 16, weight: 'bold', color });
  return w;
}
function row(ctx, label, value, x, y, w, color = C.text) {
  text(ctx, label, x, y, { size: 15, color: C.muted });
  text(ctx, value, x + w, y, { size: 15, color, weight: 'bold', align: 'right', max: w - 150 });
}

function render(data) {
  const W = 1000, H = 760;
  const canvas = createCanvas(W, H);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = C.bg; ctx.fillRect(0, 0, W, H);
  const g = ctx.createLinearGradient(0, 0, W, 0); g.addColorStop(0, '#7b5cff'); g.addColorStop(1, '#ff7a8a');
  ctx.fillStyle = g; ctx.fillRect(0, 0, W, 6);

  const { rbx, dc, aff, forms, msgs, age, risk } = data;
  const vColor = risk.verdict === 'Şüpheli' ? C.bad : risk.verdict === 'Dikkat' ? C.warn : C.ok;

  // Başlık
  text(ctx, 'TMT · KİŞİ RAPORU', 36, 30, { size: 14, color: C.muted, weight: 'bold' });
  text(ctx, rbx ? (rbx.displayName && rbx.displayName !== rbx.name ? `${rbx.displayName} (@${rbx.name})` : rbx.name) : (dc?.name || 'Bilinmeyen kişi'), 36, 52, { size: 32, weight: 'bold', max: 600 });
  text(ctx, [rbx && `Roblox ID ${rbx.id}`, dc && `Discord ${dc.name ? dc.name + ' · ' : ''}${dc.id}`].filter(Boolean).join('   ·   '), 36, 96, { size: 14, color: C.muted, max: 620 });
  // Karar
  rr(ctx, 690, 30, 274, 92, 16); ctx.fillStyle = C.card; ctx.fill(); ctx.strokeStyle = vColor; ctx.lineWidth = 2; ctx.stroke();
  text(ctx, 'GENEL DURUM', 710, 42, { size: 13, color: C.muted, weight: 'bold' });
  text(ctx, risk.verdict, 710, 62, { size: 30, color: vColor, weight: 'bold' });
  text(ctx, `${risk.score}/100`, 944, 70, { size: 20, color: vColor, weight: 'bold', align: 'right' });
  ctx.fillStyle = C.line; rr(ctx, 710, 104, 234, 8, 4); ctx.fill();
  ctx.fillStyle = vColor; rr(ctx, 710, 104, Math.max(8, 234 * risk.score / 100), 8, 4); ctx.fill();

  // Sol kart: Roblox
  const top = 146;
  rr(ctx, 36, top, 452, 300, 16); ctx.fillStyle = C.card; ctx.fill();
  text(ctx, 'Roblox', 56, top + 18, { size: 20, weight: 'bold' });
  row(ctx, 'Hesap yaşı', fmtAge(data.robloxAgeDays), 56, top + 56, 412, data.robloxAgeDays !== null && data.robloxAgeDays < 90 ? C.warn : C.text);
  row(ctx, 'Toplam grup', aff ? String(aff.totalGroups) : 'alınamadı', 56, top + 84, 412);
  // Grafik: grup türleri
  const tmt = aff?.tmt?.length || 0, mil = aff?.otherMilitary?.length || 0, rsk = aff?.risky?.length || 0;
  const other = Math.max(0, (aff?.totalGroups || 0) - tmt - mil - rsk);
  const bars = [['TMT', tmt, C.blue], ['Başka ordu', mil, C.warn], ['Riskli', rsk, C.bad], ['Diğer', other, C.muted]];
  const maxV = Math.max(1, ...bars.map((b) => b[1]));
  bars.forEach(([label, v, col], i) => {
    const y = top + 122 + i * 30;
    text(ctx, label, 56, y + 2, { size: 14, color: C.muted });
    ctx.fillStyle = C.line; rr(ctx, 160, y + 4, 250, 14, 7); ctx.fill();
    if (v) { ctx.fillStyle = col; rr(ctx, 160, y + 4, Math.max(14, 250 * v / maxV), 14, 7); ctx.fill(); }
    text(ctx, String(v), 468, y + 1, { size: 15, weight: 'bold', align: 'right', color: v && label !== 'Diğer' && label !== 'TMT' ? col : C.text });
  });
  const flagged = [...(aff?.risky || []).map((x) => `⚠ ${x.name}`), ...(aff?.otherMilitary || []).map((x) => `• ${x.name}`)].slice(0, 3);
  if (flagged.length) text(ctx, flagged.join('   '), 56, top + 248, { size: 13, color: aff?.risky?.length ? C.bad : C.warn, max: 412 });
  else text(ctx, aff ? 'Şüpheli grup yok' : 'Grup bilgisi alınamadı', 56, top + 248, { size: 13, color: aff ? C.ok : C.muted });

  // Sağ kart: Discord + form
  rr(ctx, 512, top, 452, 300, 16); ctx.fillStyle = C.card; ctx.fill();
  text(ctx, 'Discord ve TMT', 532, top + 18, { size: 20, weight: 'bold' });
  row(ctx, 'Discord hesap yaşı', dc ? fmtAge(data.discordAgeDays) : 'bağlı değil', 532, top + 56, 412, data.discordAgeDays !== null && data.discordAgeDays < 30 ? C.warn : C.text);
  row(ctx, 'Sunucuda', dc?.joinedAt ? fmtAge(daysSince(dc.joinedAt)) : 'sunucuda değil', 532, top + 84, 412);
  row(ctx, 'Form yanıtı', String(forms.count), 532, top + 112, 412);
  row(ctx, 'Ticket mesajı', String(msgs.count), 532, top + 140, 412);
  const ST = { new: ['Bekliyor', C.warn], reviewed: ['İncelendi', C.blue], accepted: ['Kabul', C.ok], rejected: ['Red', C.bad] };
  forms.items.slice(0, 4).forEach((f, i) => {
    const [lbl, col] = ST[f.status] || [f.status, C.muted];
    text(ctx, f.title, 532, top + 178 + i * 28, { size: 14, max: 300 });
    text(ctx, lbl, 944, top + 178 + i * 28, { size: 14, weight: 'bold', color: col, align: 'right' });
  });
  if (!forms.items.length) text(ctx, 'Form yanıtı yok', 532, top + 178, { size: 14, color: C.muted });

  // Alt kart: EkoAI yaş tahmini
  const by = top + 320;
  rr(ctx, 36, by, 928, 210, 16); ctx.fillStyle = C.card; ctx.fill();
  if (risk.ageFlag) { ctx.strokeStyle = C.bad; ctx.lineWidth = 2; ctx.stroke(); }
  text(ctx, 'EkoAI · Yaş tahmini (yazılarından)', 56, by + 18, { size: 20, weight: 'bold' });
  const aColor = age.tahmin === '13 altı olabilir' ? C.bad : age.tahmin === '13-17' ? C.warn : age.tahmin === '18+' ? C.ok : C.muted;
  let px = 56;
  px += pill(ctx, age.tahmin === 'belirsiz' ? 'Belirsiz' : age.tahmin, px, by + 54, aColor) + 10;
  if (age.guven) pill(ctx, `Güven %${age.guven}`, px, by + 54, C.muted);
  const lines = [...(age.isaretler || []).map((s) => `• ${s}`)];
  lines.slice(0, 3).forEach((s, i) => text(ctx, s, 56, by + 100 + i * 24, { size: 15, max: 880 }));
  if (age.ozet) wrapLines(ctx, age.ozet, 880, 14, 1).forEach((l) => text(ctx, l, 56, by + 176, { size: 14, color: C.muted }));

  // Alt bilgi
  const why = risk.reasons.length ? `Neden: ${risk.reasons.join(' · ')}` : 'Belirgin bir risk işareti yok.';
  text(ctx, why, 36, H - 46, { size: 14, color: vColor, max: 928 });
  text(ctx, `Oluşturuldu: ${new Date().toLocaleString('tr-TR', { timeZone: 'Europe/Istanbul' })} · Yaş tahmini kesin değildir, karar vermeden önce yetkili kontrol etmelidir.`, 36, H - 24, { size: 12, color: C.muted, max: 928 });

  return canvas.toBuffer('image/png');
}

/** Rapor üret: { attachment, data } ya da null. */
async function buildReport(client, opts) {
  const data = await collect(client, opts);
  if (!data) return null;
  const png = render(data);
  const name = `kisi-raporu-${data.rbx?.id || data.dc?.id || 'x'}.png`;
  return { data, attachment: new AttachmentBuilder(png, { name }), fileName: name, png };
}

module.exports = { buildReport, collect, render, scoreRisk, ageEstimate };
