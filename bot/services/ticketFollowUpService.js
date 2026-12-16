'use strict';

/**
 * EkoAI Ticket Takibi
 *
 * Ticket kapandıktan bir süre sonra EkoAI konuşmayı bir kez okur ve:
 *   - Sorun çözülmemiş görünüyorsa kullanıcıya DM'den, o konuşmaya ve kullanıcının
 *     önceki ticketlarına uygun kısa bir mesaj atar ("Sorununuz çözüldü mü?").
 *   - Yetkili kaba davrandıysa özür dileyip yeni ticket/yeniden açma önerir.
 *   - Kullanıcı kaba davrandıysa, zorluk çıkardıysa ya da yetkili "takip etme /
 *     kapatın" dediyse hiçbir şey yapmaz.
 *
 * Limitler (Groq kotasını ve kullanıcıları yormamak için):
 *   - Ticket başına en fazla 1 değerlendirme ve 1 DM
 *   - Kullanıcı başına 7 günde en fazla 1 DM
 *   - Günde en fazla 30 yapay zekâ değerlendirmesi, kontrol başına en fazla 3 ticket
 *   - Kullanıcının en az 3 mesaj yazdığı ticketlar değerlendirilir
 */

const { appMeta, saveStoreNow } = require('../../models/Store');

const META_KEY = 'ticketFollowUp_v1';
const ENABLED = !/^(0|false|off|kapali|kapalı)$/i.test(String(process.env.TICKET_FOLLOWUP || '').trim());

const DELAY_MS = Number(process.env.TICKET_FOLLOWUP_DELAY_MS) || 2 * 60 * 60 * 1000; // kapanıştan 2 saat sonra
const MAX_AGE_MS = 3 * 24 * 60 * 60 * 1000;      // 3 günden eski kapanışlar değerlendirilmez
const USER_COOLDOWN_MS = 7 * 24 * 60 * 60 * 1000;
const DAILY_AI_LIMIT = Number(process.env.TICKET_FOLLOWUP_DAILY_LIMIT) || 30;
const PER_RUN_LIMIT = 3;
const MIN_USER_MESSAGES = 3;
const MIN_CONFIDENCE = 70;
const TICK_MS = 10 * 60 * 1000;
const TRANSCRIPT_MAX_CHARS = 6000;

// Bu kapanış sebepleri / kaynakları için takip yapılmaz (açıkça istenmemiş ya da anlamsız).
const SKIP_REASON_RE = /(takip etme|takip istemiyor|rahatsız etme|dm atma|kapatın|kapat(ın)? lütfen|spam|troll|kaba|küfür|hakaret|saygısız|zorluk çıkar|gereksiz|test|yanlış ticket|mükerrer|duplicate)/i;
const SKIP_SOURCE_RE = /(inaktivite|inactivity|otomatik)/i;

const SYSTEM_PROMPT = `Sen EkoAI'sın: Sentara destek ekibinin nazik ve dikkatli takip asistanısın.
Sana kapanmış bir destek ticket'ının konuşması, kapanış sebebi ve kullanıcının önceki ticketları JSON olarak verilecek.
Görevin: kullanıcının sorununun gerçekten çözülüp çözülmediğine karar vermek ve gerekirse ona tek bir kısa DM yazmak.

Kurallar:
- "resolved": kullanıcı teşekkür ettiyse, sorun açıkça çözüldüyse ya da konu kapandıysa true.
- "userHostile": kullanıcı küfür ettiyse, yetkiliyi aşağıladıysa, trollediyse ya da bilerek zorluk çıkardıysa true.
- "staffAskedNoFollowup": yetkili kullanıcıdan ticket'ı kapatmasını ısrarla istediyse ya da konunun bittiğini net söylediyse true.
- "staffRude": yetkili kullanıcıya kaba, küçümseyici ya da ilgisiz davrandıysa true.
- "confidence": kararına ne kadar eminsin (0-100).
- "message": yalnızca sorun çözülmemiş görünüyorsa doldur. Türkçe, samimi ama resmi, en fazla 3 kısa cümle (450 karakter).
  Konuşmadaki asıl sorunu kendi kelimelerinle an (ör. "rütbe güncellemesi"), önceki ticketlarla bağlantı varsa kısaca değin.
  staffRude true ise yaşanan için nazikçe özür dile ve yeniden yardım teklif et. Yetkiliyi suçlama, isim verme.
  Söz verme, kural uydurma, kişisel bilgi isteme. Emoji kullanma.
SADECE şu biçimde tek satır JSON döndür:
{"resolved":bool,"userHostile":bool,"staffAskedNoFollowup":bool,"staffRude":bool,"confidence":0-100,"message":"..."}`;

// ── Kalıcı durum ─────────────────────────────────────────────────────────────
function getState() {
  const empty = { queue: [], users: {}, daily: { date: null, aiCalls: 0 }, done: {} };
  if (!appMeta) return { doc: null, data: (getState._mem ||= empty) };
  let doc = appMeta.findOne({ key: META_KEY });
  if (!doc) doc = appMeta.create({ key: META_KEY, ...empty });
  for (const [k, v] of Object.entries(empty)) if (doc[k] == null) doc[k] = JSON.parse(JSON.stringify(v));
  return { doc, data: doc };
}

function persist(doc) {
  try {
    if (doc && typeof doc.save === 'function') doc.save();
    if (typeof saveStoreNow === 'function') saveStoreNow();
  } catch (err) {
    console.warn('[ticketFollowUp] kayıt hatası:', err.message);
  }
}

function todayKey(now = Date.now()) {
  return new Date(now + 3 * 60 * 60 * 1000).toISOString().slice(0, 10); // Türkiye günü
}

// ── Kuyruk ───────────────────────────────────────────────────────────────────
/**
 * Ticket kapanınca çağrılır. Takip uygunsa kuyruğa ekler.
 * @returns {string} eklenmediyse sebebi, eklendiyse 'queued'
 */
function scheduleTicketFollowUp(ticket, { closedBy, reason, source } = {}, now = Date.now()) {
  if (!ENABLED) return 'disabled';
  if (!ticket || !ticket.ticketId || !ticket.userId || !ticket.channelId) return 'missing';
  if (closedBy && String(closedBy) === String(ticket.userId)) return 'closed_by_owner';
  const text = `${reason || ''} ${ticket.closeReason || ''}`.toLocaleLowerCase('tr-TR');
  if (SKIP_REASON_RE.test(text)) return 'skip_reason';
  if (SKIP_SOURCE_RE.test(String(source || '').toLocaleLowerCase('tr-TR')) || ticket.closedBy === 'system') return 'skip_source';

  const { doc, data } = getState();
  if (data.done[ticket.ticketId] || data.queue.some((q) => q.ticketId === ticket.ticketId)) return 'duplicate';
  data.queue.push({
    ticketId: String(ticket.ticketId),
    userId: String(ticket.userId),
    guildId: ticket.guildId ? String(ticket.guildId) : null,
    channelId: String(ticket.channelId),
    subject: String(ticket.subject || '').slice(0, 200),
    category: ticket.category || null,
    closeReason: String(reason || ticket.closeReason || '').slice(0, 300),
    closedAt: now,
    dueAt: now + DELAY_MS,
  });
  data.queue = data.queue.slice(-200);
  persist(doc);
  return 'queued';
}

// ── Yardımcılar (saf) ────────────────────────────────────────────────────────
function buildTranscript(messages, ownerId, maxChars = TRANSCRIPT_MAX_CHARS) {
  const lines = [];
  let userMessages = 0;
  for (const m of messages) {
    const content = String(m.content || '').replace(/\s+/g, ' ').trim();
    if (!content) continue;
    let who;
    if (String(m.authorId) === String(ownerId)) {
      who = 'Kullanıcı';
      userMessages++;
    } else {
      who = m.bot ? 'Bot' : 'Yetkili';
    }
    lines.push(`${who}: ${content.slice(0, 500)}`);
  }
  // En yeni mesajlar önemli: sığmazsa baştan kırp
  let text = lines.join('\n');
  if (text.length > maxChars) text = `…\n${text.slice(text.length - maxChars)}`;
  return { text, userMessages };
}

function parseDecision(raw) {
  const m = String(raw || '').match(/\{[\s\S]*\}/);
  if (!m) return null;
  let o;
  try {
    o = JSON.parse(m[0]);
  } catch (_) {
    return null;
  }
  if (typeof o.resolved !== 'boolean') return null;
  return {
    resolved: o.resolved,
    userHostile: o.userHostile === true,
    staffAskedNoFollowup: o.staffAskedNoFollowup === true,
    staffRude: o.staffRude === true,
    confidence: Math.max(0, Math.min(100, Number(o.confidence) || 0)),
    message: String(o.message || '').replace(/\s+/g, ' ').trim().slice(0, 500),
  };
}

/** Yapay zekâ kararına göre DM atılıp atılmayacağı. */
function shouldSend(d) {
  if (!d) return { send: false, why: 'ai_unreadable' };
  if (d.userHostile) return { send: false, why: 'user_hostile' };
  if (d.staffAskedNoFollowup && !d.staffRude) return { send: false, why: 'staff_closed' };
  if (d.resolved) return { send: false, why: 'resolved' };
  if (d.confidence < MIN_CONFIDENCE) return { send: false, why: 'low_confidence' };
  if (!d.message || d.message.length < 20) return { send: false, why: 'no_message' };
  return { send: true, why: d.staffRude ? 'staff_rude' : 'unresolved' };
}

// ── DM kartı (sade) ──────────────────────────────────────────────────────────
function buildFollowUpDM(item, decision) {
  const { EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle } = require('discord.js');
  const embed = new EmbedBuilder()
    .setColor(0x0a84ff)
    .setTitle(decision.staffRude ? 'Yaşadığın için üzgünüz' : 'Sorunun çözüldü mü?')
    .setDescription(decision.message)
    .addFields({ name: 'Ticket', value: `${item.subject || 'Destek talebi'} · \`${item.ticketId}\`` })
    .setFooter({ text: 'Sentara · EkoAI destek takibi · Bu mesaj tek seferliktir' })
    .setTimestamp();
  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(`tkfu_ok_${item.ticketId}`).setLabel('Evet, çözüldü').setStyle(ButtonStyle.Success),
    new ButtonBuilder().setCustomId(`reopen_ticket_${item.ticketId}`).setLabel('Hayır, yeniden aç').setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId(`tkfu_stop_${item.ticketId}`).setLabel('Bir daha sorma').setStyle(ButtonStyle.Secondary)
  );
  return { embeds: [embed], components: [row] };
}

// ── İşleyici ─────────────────────────────────────────────────────────────────
async function fetchChannelMessages(client, item) {
  const guild = item.guildId ? await client.guilds.fetch(item.guildId).catch(() => null) : null;
  const channel = guild
    ? await guild.channels.fetch(item.channelId).catch(() => null)
    : await client.channels.fetch(item.channelId).catch(() => null);
  if (!channel || !channel.messages) return null;
  const fetched = await channel.messages.fetch({ limit: 100 }).catch(() => null);
  if (!fetched) return null;
  return [...fetched.values()]
    .sort((a, b) => a.createdTimestamp - b.createdTimestamp)
    .map((m) => ({
      authorId: m.author?.id,
      bot: !!m.author?.bot,
      content: [m.content, ...(m.embeds || []).map((e) => e.description || '')].filter(Boolean).join(' '),
    }));
}

async function previousTickets(userId, excludeId, tmtSide = null) {
  try {
    const Ticket = require('../../models/Ticket');
    const list = await Ticket.find({ userId: String(userId) });
    return (Array.isArray(list) ? list : [])
      .filter((t) => t.ticketId !== excludeId)
      .filter((t) => tmtSide === null || require('./tmtTicketConfig').isTmtTicket(t) === tmtSide)
      .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt))
      .slice(0, 3)
      .map((t) => ({ subject: String(t.subject || '').slice(0, 120), closeReason: String(t.closeReason || '').slice(0, 120), status: t.status }));
  } catch (_) {
    return [];
  }
}

async function evaluateItem(client, item, deps = {}) {
  const messages = deps.messages || await fetchChannelMessages(client, item);
  if (!messages) return { outcome: 'no_channel' };
  const { text, userMessages } = buildTranscript(messages, item.userId);
  if (userMessages < MIN_USER_MESSAGES) return { outcome: 'too_short' };

  const { data } = getState();
  const userInfo = data.users[item.userId] || {};
  const payload = {
    ticket: { subject: item.subject, category: item.category, closeReason: item.closeReason },
    previousTickets: deps.previous || await previousTickets(item.userId, item.ticketId, item.guildId ? require('./tmtTicketConfig').isTmtGuildId(item.guildId) : null),
    previousFollowUps: (userInfo.history || []).slice(-3),
    transcript: text,
  };

  const chat = deps.chatWithAI || require('./aiService').chatWithAI;
  data.daily.aiCalls = (data.daily.aiCalls || 0) + 1;
  let raw;
  try {
    raw = await chat([{ role: 'user', content: JSON.stringify(payload) }], SYSTEM_PROMPT, 'ticket', { temperature: 0.2, max_tokens: 400 });
  } catch (err) {
    return { outcome: 'ai_error', error: err.message };
  }
  const clean = deps.cleanAIResponse || require('./aiService').cleanAIResponse;
  const decision = parseDecision(clean ? clean(raw) : raw);
  const verdict = shouldSend(decision);
  return { outcome: verdict.send ? 'send' : verdict.why, decision };
}

let running = false;

async function processDue(client, now = Date.now(), deps = {}) {
  if (running || !ENABLED) return [];
  running = true;
  const results = [];
  try {
    const { doc, data } = getState();
    if (data.daily.date !== todayKey(now)) data.daily = { date: todayKey(now), aiCalls: 0 };

    // Çok eski kayıtları at
    data.queue = data.queue.filter((q) => now - q.closedAt <= MAX_AGE_MS);

    const due = data.queue.filter((q) => q.dueAt <= now).slice(0, PER_RUN_LIMIT);
    for (const item of due) {
      if (data.daily.aiCalls >= DAILY_AI_LIMIT) break;
      data.queue = data.queue.filter((q) => q.ticketId !== item.ticketId);

      const user = (data.users[item.userId] ||= { lastDmAt: 0, optOut: false, history: [] });
      let result;
      if (user.optOut) result = { outcome: 'opt_out' };
      else if (now - (user.lastDmAt || 0) < USER_COOLDOWN_MS) result = { outcome: 'user_cooldown' };
      else if (await isTicketOpenAgain(item.ticketId)) result = { outcome: 'reopened' };
      else result = await evaluateItem(client, item, deps);

      if (result.outcome === 'send') {
        const u = await client.users.fetch(item.userId).catch(() => null);
        const sent = u && await u.send(buildFollowUpDM(item, result.decision)).then(() => true).catch(() => false);
        result.outcome = sent ? 'sent' : 'dm_closed';
        if (sent) user.lastDmAt = now;
      }

      user.history = [...(user.history || []), { ticketId: item.ticketId, at: now, outcome: result.outcome }].slice(-10);
      data.done[item.ticketId] = { at: now, outcome: result.outcome };
      results.push({ ticketId: item.ticketId, ...result });
      console.log(`[ticketFollowUp] ${item.ticketId}: ${result.outcome}`);
    }

    // done kaydını küçük tut
    const doneEntries = Object.entries(data.done);
    if (doneEntries.length > 500) data.done = Object.fromEntries(doneEntries.slice(-500));
    persist(doc);
  } catch (err) {
    console.error('[ticketFollowUp] işlem hatası:', err.message);
  } finally {
    running = false;
  }
  return results;
}

async function isTicketOpenAgain(ticketId) {
  try {
    const Ticket = require('../../models/Ticket');
    const t = await Ticket.findOne({ ticketId });
    return !!t && t.status === 'open';
  } catch (_) {
    return false;
  }
}

/** DM butonları: tkfu_ok_<id>, tkfu_stop_<id>. Yeniden açma mevcut reopen_ticket_ akışını kullanır. */
async function handleFollowUpButton(interaction) {
  const id = interaction.customId;
  if (!id.startsWith('tkfu_')) return false;
  const { EmbedBuilder } = require('discord.js');
  const { doc, data } = getState();
  const user = (data.users[interaction.user.id] ||= { lastDmAt: 0, optOut: false, history: [] });
  let title;
  let body;
  if (id.startsWith('tkfu_stop_')) {
    user.optOut = true;
    title = 'Tamam, bir daha sormayacağız';
    body = 'Destek takip mesajlarını kapattın. Yardıma ihtiyacın olursa her zaman yeni ticket açabilirsin.';
  } else {
    title = 'Harika, sevindik';
    body = 'Geri bildirimin için teşekkürler. Yeni bir sorun olursa her zaman buradayız.';
  }
  const ticketId = id.replace(/^tkfu_(ok|stop)_/, '');
  user.history = [...(user.history || []), { ticketId, at: Date.now(), outcome: id.startsWith('tkfu_stop_') ? 'user_opt_out' : 'user_resolved' }].slice(-10);
  persist(doc);
  await interaction.update({
    embeds: [new EmbedBuilder().setColor(0x30d158).setTitle(title).setDescription(body).setFooter({ text: 'Sentara · EkoAI destek takibi' })],
    components: [],
  }).catch(() => {});
  return true;
}

let timer = null;
function startTicketFollowUp(client) {
  if (!ENABLED || timer) return;
  timer = setInterval(() => processDue(client).catch(() => {}), TICK_MS);
  setTimeout(() => processDue(client).catch(() => {}), 60 * 1000);
  console.log('[ticketFollowUp] EkoAI ticket takibi aktif.');
}

module.exports = {
  scheduleTicketFollowUp,
  processDue,
  handleFollowUpButton,
  startTicketFollowUp,
  buildTranscript,
  parseDecision,
  shouldSend,
  DAILY_AI_LIMIT,
  _getState: getState,
};
