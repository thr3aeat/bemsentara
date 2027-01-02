'use strict';

/**
 * TMT Foreign Affairs — İttifak Duvarı Paneli (Bemsentara → Roblox Open Cloud).
 *
 * Türk Askeri Oyunu'ndaki Dışişleri binasındaki ittifak duvarını
 * Foreign Affairs Discord sunucusundan (1582818230295076946) yönetir.
 *
 * Open Cloud DataStore (universe 7045938301, data store: TMTFAKontrol_v1, varsayılan scope):
 *   - Muttefikler: { liste: [{ grupId: 92829818 }, ...], guncelleyen: "<discordId>", zaman: <unixSn> }
 *   - Tarihler:    { "92829818": "05.01.2027" } (oyundaki tablet de yazar; etag ile güvenli güncelleme)
 * MessagingService:
 *   - Konu: TMTFAKontrol, mesaj: "yenile"
 */

const axios = require('axios');
const {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ModalBuilder,
  PermissionFlagsBits,
  StringSelectMenuBuilder,
  TextInputBuilder,
  TextInputStyle,
} = require('discord.js');
const C = require('../utils/componentsV2Factory');
const madalya = require('./tmtMadalyaService');

const FA_GUILD_ID = '1582818230295076946';
const FA_GUILD_IDS = new Set([FA_GUILD_ID, '1585961402122768427']);
const DATASTORE_NAME = 'TMTFAKontrol_v1';
const KEY_ALLIES = 'Muttefikler';
const KEY_DATES = 'Tarihler';
const MESSAGING_TOPIC = 'TMTFAKontrol';
const MESSAGING_PAYLOAD = 'yenile';

const TMT_MAIN_GROUP_ID = 11517908;
const FA_GROUP_ID = 35528574;
const ALLIES_GROUP_ID = 564097968;
const EXCLUDED_GROUP_IDS = new Set([TMT_MAIN_GROUP_ID, FA_GROUP_ID, ALLIES_GROUP_ID]);

const MIN_TMT_RANK = 29;
const MIN_FA_RANK = 25;
const MAX_ALLIES = 16;
const HTTP_TIMEOUT = 10000;
const ETAG_MAX_RETRIES = 5;

const CID_PREFIX = 'tmtx_b_fa_ittifak_';
const CID = {
  ADD: 'tmtx_b_fa_ittifak_add',
  REMOVE: 'tmtx_b_fa_ittifak_remove',
  DATE: 'tmtx_b_fa_ittifak_date',
  ORDER: 'tmtx_b_fa_ittifak_order',
  REFRESH: 'tmtx_b_fa_ittifak_refresh',
  REMOVE_SELECT: 'tmtx_s_fa_ittifak_remove',
  REMOVE_CONFIRM: 'tmtx_b_fa_ittifak_rmok:',
  REMOVE_CANCEL: 'tmtx_b_fa_ittifak_rmno',
  DATE_SELECT: 'tmtx_s_fa_ittifak_date',
  ORDER_SELECT: 'tmtx_s_fa_ittifak_order',
  MOVE_UP: 'tmtx_b_fa_ittifak_up:',
  MOVE_DOWN: 'tmtx_b_fa_ittifak_dn:',
  MODAL_ADD: 'tmtx_m_fa_ittifak_add',
  MODAL_DATE: 'tmtx_m_fa_ittifak_date:',
};

// Kısa süreli grup adı önbelleği (yalnızca panel gösterimi için; DataStore'a yazılmaz)
const GROUP_NAME_CACHE = new Map();
const GROUP_CACHE_TTL_MS = 10 * 60 * 1000;

// ─── Yardımcılar: Grup ID & Tarih Doğrulama ──────────────────────────────────

function parseGroupId(raw) {
  const s = String(raw ?? '').trim();
  if (!s) return null;
  if (/^\d{1,15}$/.test(s)) {
    const n = Number(s);
    return Number.isSafeInteger(n) && n > 0 ? n : null;
  }
  const m = s.match(/roblox\.com\/(?:[a-z]{2}\/)?(?:groups|communities)\/(\d{1,15})/i);
  if (m) {
    const n = Number(m[1]);
    return Number.isSafeInteger(n) && n > 0 ? n : null;
  }
  return null;
}

/**
 * Tarih doğrulama ve biçimlendirme:
 * - Boş metin → { ok: true, value: null } (tarihi sil / boş bırak)
 * - "5.1.2027" → { ok: true, value: "05.01.2027" }
 * - Geçersiz takvim günü (örn. 31.02.2027, 29.02.2027, 32.01.2027) → { ok: false, error }
 */
function normalizeDate(raw) {
  const s = String(raw ?? '').trim();
  if (!s) return { ok: true, value: null };
  const m = s.match(/^(\d{1,2})\.(\d{1,2})\.(\d{4})$/);
  if (!m) {
    return { ok: false, error: 'Tarih biçimi `GG.AA.YYYY` olmalıdır (örnek: `05.01.2027` veya `5.1.2027`).' };
  }
  const day = Number(m[1]);
  const month = Number(m[2]);
  const year = Number(m[3]);
  if (year < 1900 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) {
    return { ok: false, error: `Geçersiz tarih: \`${s}\`.` };
  }
  const dt = new Date(Date.UTC(year, month - 1, day));
  if (dt.getUTCFullYear() !== year || dt.getUTCMonth() !== month - 1 || dt.getUTCDate() !== day) {
    return { ok: false, error: `Takvimde böyle bir gün yok: \`${s}\`.` };
  }
  const dd = String(day).padStart(2, '0');
  const mm = String(month).padStart(2, '0');
  return { ok: true, value: `${dd}.${mm}.${year}` };
}

function sanitizeAllyList(rawList) {
  const seen = new Set();
  const out = [];
  for (const item of Array.isArray(rawList) ? rawList : []) {
    const id = Number(typeof item === 'object' && item !== null ? item.grupId : item);
    if (!Number.isSafeInteger(id) || id <= 0 || seen.has(id)) continue;
    seen.add(id);
    out.push({ grupId: id });
  }
  return out;
}

// ─── Roblox Grup Doğrulama & Varsayılan İttifak Tohumu ───────────────────────

async function fetchRobloxGroup(groupId) {
  const id = Number(groupId);
  if (!Number.isSafeInteger(id) || id <= 0) return null;
  try {
    const { data } = await axios.get(`https://groups.roblox.com/v1/groups/${id}`, { timeout: HTTP_TIMEOUT });
    if (!data || !Number(data.id) || !data.name) return null;
    const info = { id: Number(data.id), name: String(data.name) };
    GROUP_NAME_CACHE.set(info.id, { name: info.name, exp: Date.now() + GROUP_CACHE_TTL_MS });
    return info;
  } catch (err) {
    if (err?.response?.status === 404 || err?.response?.status === 400) return null;
    throw new Error(`Roblox grup bilgisi alınamadı (${id}): ${err?.message || 'bağlantı hatası'}`);
  }
}

async function getGroupDisplayName(groupId) {
  const id = Number(groupId);
  const cached = GROUP_NAME_CACHE.get(id);
  if (cached && cached.exp > Date.now()) return cached.name;
  try {
    const info = await fetchRobloxGroup(id);
    return info?.name || `Grup #${id}`;
  } catch (_) {
    return `Grup #${id}`;
  }
}

/**
 * Muttefikler anahtarı hiç yazılmamışsa (404), oyunun gösterdiği varsayılan listeyi
 * Foreign Affairs (35528574) ve Müttefik Orduları (564097968) ittifaklarından toplar.
 * Herhangi biri okunamazsa hata fırlatır — eksik listeyle yazım yapılmaz.
 */
async function fetchDefaultAlliesFromRoblox() {
  const sources = [FA_GROUP_ID, ALLIES_GROUP_ID];
  const seen = new Set();
  const list = [];

  for (const srcId of sources) {
    let data;
    try {
      const res = await axios.get(
        `https://groups.roblox.com/v1/groups/${srcId}/relationships/allies?model.startRowIndex=0&model.maxRows=100`,
        { timeout: HTTP_TIMEOUT },
      );
      data = res?.data;
    } catch (err) {
      throw new Error(`Roblox ittifak listesi okunamadı (grup ${srcId}): ${err?.response?.status || err?.message || 'bağlantı hatası'}`);
    }
    const related = Array.isArray(data?.relatedGroups) ? data.relatedGroups : null;
    if (!related) {
      throw new Error(`Roblox ittifak yanıtı geçersiz (grup ${srcId}).`);
    }
    for (const g of related) {
      const id = Number(g?.id);
      if (!Number.isSafeInteger(id) || id <= 0) continue;
      if (EXCLUDED_GROUP_IDS.has(id) || seen.has(id)) continue;
      seen.add(id);
      if (g?.name) {
        GROUP_NAME_CACHE.set(id, { name: String(g.name), exp: Date.now() + GROUP_CACHE_TTL_MS });
      }
      list.push({ grupId: id });
      if (list.length >= MAX_ALLIES) break;
    }
    if (list.length >= MAX_ALLIES) break;
  }

  return list;
}

// ─── Open Cloud DataStore (TMTFAKontrol_v1) & MessagingService ───────────────

async function readEntry(key) {
  const { apiKey, base } = madalya.cloud();
  const url = `${base}/data-stores/${DATASTORE_NAME}/entries/${encodeURIComponent(key)}`;
  try {
    const { data } = await axios.get(url, {
      headers: { 'x-api-key': apiKey },
      timeout: HTTP_TIMEOUT,
    });
    return { exists: true, value: data?.value ?? null, etag: data?.etag || null };
  } catch (err) {
    if (err?.response?.status === 404) {
      return { exists: false, value: null, etag: null };
    }
    throw madalya.cloudError(err);
  }
}

async function patchEntry(key, value, etag) {
  const { apiKey, base } = madalya.cloud();
  const url = `${base}/data-stores/${DATASTORE_NAME}/entries/${encodeURIComponent(key)}`;
  const body = etag ? { value, etag } : { value };
  return axios.patch(url, body, {
    params: { allowMissing: true },
    headers: { 'x-api-key': apiKey, 'Content-Type': 'application/json' },
    timeout: HTTP_TIMEOUT,
  });
}

async function publishRefresh() {
  try {
    const { apiKey, base } = madalya.cloud();
    await axios.post(
      `${base}:publishMessage`,
      { topic: MESSAGING_TOPIC, message: MESSAGING_PAYLOAD },
      { headers: { 'x-api-key': apiKey, 'Content-Type': 'application/json' }, timeout: HTTP_TIMEOUT },
    );
    return true;
  } catch (_) {
    // Yayın düşmezse oyun sunucuları en geç 10 dakikada kendileri okur
    return false;
  }
}

async function loadState() {
  const [alliesEntry, datesEntry] = await Promise.all([
    readEntry(KEY_ALLIES),
    readEntry(KEY_DATES),
  ]);

  let liste;
  let seeded = false;
  if (!alliesEntry.exists) {
    liste = await fetchDefaultAlliesFromRoblox();
    seeded = true;
  } else {
    liste = sanitizeAllyList(alliesEntry.value?.liste).slice(0, MAX_ALLIES);
  }

  const tarihler = (datesEntry.exists && datesEntry.value && typeof datesEntry.value === 'object' && !Array.isArray(datesEntry.value))
    ? { ...datesEntry.value }
    : {};

  return {
    seeded,
    exists: alliesEntry.exists,
    etag: alliesEntry.etag,
    guncelleyen: alliesEntry.value?.guncelleyen || null,
    zaman: alliesEntry.value?.zaman || null,
    liste,
    tarihler,
  };
}

/**
 * Muttefikler anahtarını etag çakışma korumasıyla günceller.
 * İlk kayıtta (404) önce iki grubun ittifaklarını okur ve tam listeyle birlikte kaydeder.
 */
async function mutateAllies(mutator, actorDiscordId) {
  for (let attempt = 0; attempt < ETAG_MAX_RETRIES; attempt++) {
    const entry = await readEntry(KEY_ALLIES);
    const currentList = entry.exists
      ? sanitizeAllyList(entry.value?.liste)
      : await fetchDefaultAlliesFromRoblox();

    const result = mutator(currentList.map((x) => ({ grupId: x.grupId })));
    const nextList = sanitizeAllyList(result.liste);
    if (nextList.length > MAX_ALLIES) {
      throw new Error(`İttifak duvarında en fazla **${MAX_ALLIES}** grup bulunabilir.`);
    }

    const payload = {
      liste: nextList.map((x) => ({ grupId: Number(x.grupId) })),
      guncelleyen: String(actorDiscordId),
      zaman: Math.floor(Date.now() / 1000),
    };

    try {
      await patchEntry(KEY_ALLIES, payload, entry.etag);
      return { payload, meta: result.meta || {} };
    } catch (err) {
      const s = err?.response?.status;
      if ((s === 409 || s === 412) && attempt < ETAG_MAX_RETRIES - 1) continue;
      throw madalya.cloudError(err);
    }
  }
  throw new Error('İttifak listesi kaydedilirken eşzamanlılık çakışması aşılamadı, lütfen tekrar deneyin.');
}

/**
 * Tarihler anahtarını yalnız hedef grup için etag korumasıyla günceller.
 * Oyundaki tabletin yazdığı diğer grupların tarihlerini asla ezmez.
 */
async function mutateDate(grupId, dateOrNull) {
  const keyStr = String(Number(grupId));
  for (let attempt = 0; attempt < ETAG_MAX_RETRIES; attempt++) {
    const entry = await readEntry(KEY_DATES);
    const map = (entry.exists && entry.value && typeof entry.value === 'object' && !Array.isArray(entry.value))
      ? { ...entry.value }
      : {};

    const previous = map[keyStr] || null;
    if (dateOrNull) {
      map[keyStr] = dateOrNull;
    } else {
      delete map[keyStr];
    }

    try {
      await patchEntry(KEY_DATES, map, entry.etag);
      return { previous, current: dateOrNull || null, map };
    } catch (err) {
      const s = err?.response?.status;
      if ((s === 409 || s === 412) && attempt < ETAG_MAX_RETRIES - 1) continue;
      throw madalya.cloudError(err);
    }
  }
  throw new Error('Tarih kaydı eşzamanlılık çakışması nedeniyle yazılamadı, lütfen tekrar deneyin.');
}

// ─── Yetki Denetimi ──────────────────────────────────────────────────────────

async function hasAuthority(interaction) {
  if (!interaction?.guildId || !FA_GUILD_IDS.has(String(interaction.guildId))) {
    return { ok: false, reason: 'Bu panel yalnızca **Foreign Affairs** sunucusunda kullanılabilir.' };
  }
  if (interaction.member?.permissions?.has?.(PermissionFlagsBits.Administrator)) {
    return { ok: true };
  }
  const User = require('../../models/User');
  const u = await User.findOne({ discordId: String(interaction.user.id) });
  if (!u?.robloxId) {
    return {
      ok: false,
      reason: 'Yetkin yok. Bu işlem için sunucuda **Yönetici**, TMT ana grubunda **29+** rütbe ya da Foreign Affairs grubunda **25+** rütbe gerekir (Roblox hesabın bota bağlı olmalı).',
    };
  }
  try {
    const { data } = await axios.get(`https://groups.roblox.com/v2/users/${Number(u.robloxId)}/groups/roles`, { timeout: HTTP_TIMEOUT });
    const roles = Array.isArray(data?.data) ? data.data : [];
    const allowed = roles.some((m) => {
      const gid = Number(m?.group?.id);
      const rank = Number(m?.role?.rank);
      return (gid === TMT_MAIN_GROUP_ID && rank >= MIN_TMT_RANK)
        || (gid === FA_GROUP_ID && rank >= MIN_FA_RANK);
    });
    if (allowed) return { ok: true };
  } catch (err) {
    return { ok: false, reason: `Roblox rütbe yetkisi doğrulanamadı: ${err?.message || 'bağlantı hatası'}` };
  }
  return {
    ok: false,
    reason: 'Yetkin yok. TMT ana grubunda **29+** ya da Foreign Affairs grubunda **25+** rütbeye sahip olmalısın.',
  };
}

// ─── Loglama ─────────────────────────────────────────────────────────────────

async function logAudit(client, actorId, title, detail) {
  try {
    const id = require('../../config').TMT_ROBLOX_RANK_LOG_CHANNEL_ID;
    const ch = id && await client.channels.fetch(id).catch(() => null);
    if (!ch) return;
    const nowUnix = Math.floor(Date.now() / 1000);
    const body = `${detail}\n**Yetkili:** <@${actorId}>\n**Zaman:** <t:${nowUnix}:F>`;
    await ch.send({
      flags: C.FLAGS,
      components: [C.container(0x0ea5e9, [C.text(`### 🤝 Foreign Affairs İttifak — ${title}`), C.text(body.slice(0, 3900))])],
      allowedMentions: { parse: [] },
    });
  } catch (_) { /* log isteğe bağlı */ }
}

// ─── Panel Mesajı Oluşturma & Yerinde Güncelleme ─────────────────────────────

function buildPanelButtons() {
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(CID.ADD).setLabel('Ekle').setEmoji('➕').setStyle(ButtonStyle.Success),
    new ButtonBuilder().setCustomId(CID.REMOVE).setLabel('Kaldır').setEmoji('🗑️').setStyle(ButtonStyle.Danger),
    new ButtonBuilder().setCustomId(CID.DATE).setLabel('Tarih').setEmoji('📅').setStyle(ButtonStyle.Primary),
    new ButtonBuilder().setCustomId(CID.ORDER).setLabel('Sırala').setEmoji('↕️').setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId(CID.REFRESH).setLabel('Yenile').setEmoji('🔄').setStyle(ButtonStyle.Secondary),
  );
}

async function renderPanelPayload(state) {
  const names = await Promise.all(state.liste.map((item) => getGroupDisplayName(item.grupId)));
  const lines = state.liste.length
    ? state.liste.map((item, idx) => {
      const name = names[idx] || `Grup #${item.grupId}`;
      const dateStr = state.tarihler[String(item.grupId)] || '—';
      return `**${idx + 1}.** [${name}](https://www.roblox.com/groups/${item.grupId}) (\`${item.grupId}\`) — 📅 \`${dateStr}\``;
    })
    : ['*İttifak duvarı şu an boş.*'];

  const footerBits = [`**${state.liste.length}/${MAX_ALLIES}** müttefik`];
  if (state.seeded) {
    footerBits.push('Varsayılan Roblox ittifakları (henüz özel kayıt yazılmadı)');
  } else if (state.zaman) {
    footerBits.push(`Son güncelleme: <t:${state.zaman}:R>${state.guncelleyen ? ` • <@${state.guncelleyen}>` : ''}`);
  }

  return {
    flags: C.FLAGS,
    components: [
      C.container(0x0ea5e9, [
        C.text('## 🤝 Foreign Affairs — İttifak Duvarı Paneli'),
        C.text(`-# ${footerBits.join(' • ')}`),
        C.separator(true),
        C.text(lines.join('\n').slice(0, 3800)),
        C.separator(true),
        buildPanelButtons(),
      ]),
    ],
    allowedMentions: { parse: [] },
  };
}

function isPanelMessage(msg, botUserId) {
  if (!msg || (botUserId && msg.author?.id !== botUserId)) return false;
  const walk = (nodes) => {
    for (const n of Array.isArray(nodes) ? nodes : []) {
      const cid = n?.customId || n?.custom_id || n?.data?.custom_id;
      if (typeof cid === 'string' && cid.startsWith(CID_PREFIX)) return true;
      if (walk(n?.components)) return true;
    }
    return false;
  };
  return walk(msg.components);
}

async function upsertPanelInChannel(channel, client) {
  const state = await loadState();
  const payload = await renderPanelPayload(state);
  const botId = client?.user?.id || null;
  const recent = await channel.messages.fetch({ limit: 50 }).catch(() => null);
  const existing = recent ? [...recent.values()].find((m) => isPanelMessage(m, botId)) : null;
  if (existing) {
    await existing.edit(payload);
    return { updated: true, message: existing, state };
  }
  const sent = await channel.send(payload);
  return { updated: false, message: sent, state };
}

async function refreshPanelMessage(interaction) {
  if (!interaction?.channel) return;
  try {
    await upsertPanelInChannel(interaction.channel, interaction.client);
  } catch (_) { /* panel yenileme ikincil */ }
}

// ─── Slash Komutu (/tmt ittifak panel) ───────────────────────────────────────

function addSlashGroup(builder) {
  return builder.addSubcommandGroup((g) => g
    .setName('ittifak')
    .setDescription('Foreign Affairs ittifak duvarı yönetimi')
    .addSubcommand((s) => s
      .setName('panel')
      .setDescription('Bu kanala Foreign Affairs ittifak duvarı panelini kurar / günceller')));
}

function buildHandlers(h) {
  return {
    async 'ittifak panel'(i) {
      const auth = await hasAuthority(i);
      if (!auth.ok) return h.replyErr(i, auth.reason);
      const res = await upsertPanelInChannel(i.channel, i.client);
      return h.replyOk(
        i,
        res.updated ? 'İttifak paneli güncellendi' : 'İttifak paneli kuruldu',
        `Bu kanaldaki ittifak duvarı paneli **${res.state.liste.length}/${MAX_ALLIES}** müttefik ile ${res.updated ? 'güncellendi' : 'kuruldu'}.`,
      );
    },
  };
}

// ─── Yardımcı: Seçim Menüsü Seçenekleri ──────────────────────────────────────

async function buildAllySelectOptions(state) {
  const names = await Promise.all(state.liste.map((item) => getGroupDisplayName(item.grupId)));
  return state.liste.slice(0, 25).map((item, idx) => {
    const name = names[idx] || `Grup #${item.grupId}`;
    const dateStr = state.tarihler[String(item.grupId)] || 'Tarih yok';
    return {
      label: `${idx + 1}. ${name}`.slice(0, 100),
      description: `ID: ${item.grupId} • ${dateStr}`.slice(0, 100),
      value: String(item.grupId),
    };
  });
}

// ─── Etkileşim İşleyici (Düğmeler, Menüler, Modallar) ────────────────────────

async function handleComponent(interaction) {
  const cid = String(interaction?.customId || '');
  if (!cid.startsWith('tmtx_b_fa_ittifak_') && !cid.startsWith('tmtx_s_fa_ittifak_') && !cid.startsWith('tmtx_m_fa_ittifak_')) {
    return false;
  }

  // Yetkiyi HER düğmede, menüde ve form gönderiminde yeniden denetle
  const auth = await hasAuthority(interaction);
  if (!auth.ok) {
    const errPayload = { content: `❌ ${auth.reason}`, flags: 64 };
    if (interaction.deferred || interaction.replied) await interaction.editReply(errPayload).catch(() => {});
    else await interaction.reply(errPayload).catch(() => {});
    return true;
  }

  // 1) EKLE DÜĞMESİ → Modal aç
  if (interaction.isButton() && cid === CID.ADD) {
    const modal = new ModalBuilder()
      .setCustomId(CID.MODAL_ADD)
      .setTitle('➕ Müttefik Grup Ekle')
      .addComponents(
        new ActionRowBuilder().addComponents(
          new TextInputBuilder()
            .setCustomId('grup')
            .setLabel('Roblox Grup ID veya Bağlantısı')
            .setStyle(TextInputStyle.Short)
            .setPlaceholder('Örn: 92829818 veya https://www.roblox.com/groups/92829818')
            .setRequired(true)
            .setMaxLength(160),
        ),
        new ActionRowBuilder().addComponents(
          new TextInputBuilder()
            .setCustomId('tarih')
            .setLabel('Anlaşma Tarihi (isteğe bağlı — GG.AA.YYYY)')
            .setStyle(TextInputStyle.Short)
            .setPlaceholder('Örn: 05.01.2027 (boş bırakılabilir)')
            .setRequired(false)
            .setMaxLength(16),
        ),
      );
    await interaction.showModal(modal);
    return true;
  }

  // 2) EKLE MODALI GÖNDERİMİ
  if (interaction.isModalSubmit() && cid === CID.MODAL_ADD) {
    await interaction.deferReply({ flags: 64 });
    const rawGroup = interaction.fields.getTextInputValue('grup');
    const rawDate = interaction.fields.getTextInputValue('tarih');

    const groupId = parseGroupId(rawGroup);
    if (!groupId) {
      await interaction.editReply({ content: '❌ Geçerli bir Roblox grup ID\'si veya grup bağlantısı girmelisin.' });
      return true;
    }
    if (EXCLUDED_GROUP_IDS.has(groupId)) {
      await interaction.editReply({ content: '❌ TMT ana grubu, Foreign Affairs ve Müttefik Orduları grubu müttefik olarak eklenemez.' });
      return true;
    }
    const dateCheck = normalizeDate(rawDate);
    if (!dateCheck.ok) {
      await interaction.editReply({ content: `❌ ${dateCheck.error}` });
      return true;
    }

    const groupInfo = await fetchRobloxGroup(groupId);
    if (!groupInfo) {
      await interaction.editReply({ content: `❌ Roblox üzerinde \`${groupId}\` ID'li grup bulunamadı.` });
      return true;
    }

    await mutateAllies((list) => {
      if (list.some((x) => x.grupId === groupId)) {
        throw new Error(`**${groupInfo.name}** (\`${groupId}\`) zaten ittifak listesinde.`);
      }
      if (list.length >= MAX_ALLIES) {
        throw new Error(`İttifak duvarı dolu! En fazla **${MAX_ALLIES}** grup eklenebilir.`);
      }
      list.push({ grupId });
      return { liste: list };
    }, interaction.user.id);

    if (dateCheck.value) {
      await mutateDate(groupId, dateCheck.value);
    }

    await publishRefresh();
    await refreshPanelMessage(interaction);
    await logAudit(
      interaction.client,
      interaction.user.id,
      'Müttefik Eklendi',
      `**Grup:** [${groupInfo.name}](https://www.roblox.com/groups/${groupId}) (\`${groupId}\`)${dateCheck.value ? `\n**Anlaşma Tarihi:** \`${dateCheck.value}\`` : ''}`,
    );

    await interaction.editReply({
      content: `✅ **${groupInfo.name}** (\`${groupId}\`) ittifak duvarına eklendi.${dateCheck.value ? ` (Tarih: \`${dateCheck.value}\`)` : ''}`,
    });
    return true;
  }

  // 3) KALDIR DÜĞMESİ → Seçim menüsü
  if (interaction.isButton() && cid === CID.REMOVE) {
    await interaction.deferReply({ flags: 64 });
    const state = await loadState();
    if (!state.liste.length) {
      await interaction.editReply({ content: 'ℹ️ İttifak duvarında kaldırılacak grup yok.' });
      return true;
    }
    const options = await buildAllySelectOptions(state);
    const row = new ActionRowBuilder().addComponents(
      new StringSelectMenuBuilder()
        .setCustomId(CID.REMOVE_SELECT)
        .setPlaceholder('Kaldırılacak müttefik grubu seç...')
        .addOptions(options),
    );
    await interaction.editReply({ content: '🗑️ Kaldırmak istediğin müttefik grubu seç:', components: [row] });
    return true;
  }

  // 4) KALDIR MENÜSÜ → Onay iste
  if (interaction.isStringSelectMenu() && cid === CID.REMOVE_SELECT) {
    await interaction.deferUpdate();
    const groupId = Number(interaction.values?.[0]);
    if (!Number.isSafeInteger(groupId) || groupId <= 0) return true;
    const name = await getGroupDisplayName(groupId);
    const row = new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId(`${CID.REMOVE_CONFIRM}${groupId}`).setLabel('Evet, Kaldır').setStyle(ButtonStyle.Danger),
      new ButtonBuilder().setCustomId(CID.REMOVE_CANCEL).setLabel('Vazgeç').setStyle(ButtonStyle.Secondary),
    );
    await interaction.editReply({
      content: `⚠️ **${name}** (\`${groupId}\`) grubunu ittifak duvarından kaldırmak ve anlaşma tarihini silmek istediğine emin misin?`,
      components: [row],
    });
    return true;
  }

  // 5) KALDIR İPTAL
  if (interaction.isButton() && cid === CID.REMOVE_CANCEL) {
    await interaction.update({ content: '❎ Kaldırma işlemi iptal edildi.', components: [] });
    return true;
  }

  // 6) KALDIR ONAY
  if (interaction.isButton() && cid.startsWith(CID.REMOVE_CONFIRM)) {
    await interaction.deferUpdate();
    const groupId = Number(cid.slice(CID.REMOVE_CONFIRM.length));
    if (!Number.isSafeInteger(groupId) || groupId <= 0) return true;
    const name = await getGroupDisplayName(groupId);

    await mutateAllies((list) => {
      const idx = list.findIndex((x) => x.grupId === groupId);
      if (idx === -1) throw new Error(`**${name}** (\`${groupId}\`) listede bulunamadı.`);
      list.splice(idx, 1);
      return { liste: list };
    }, interaction.user.id);

    await mutateDate(groupId, null);
    await publishRefresh();
    await refreshPanelMessage(interaction);
    await logAudit(
      interaction.client,
      interaction.user.id,
      'Müttefik Kaldırıldı',
      `**Grup:** [${name}](https://www.roblox.com/groups/${groupId}) (\`${groupId}\`)\n**Tarih:** Silindi`,
    );

    await interaction.editReply({
      content: `✅ **${name}** (\`${groupId}\`) ittifak duvarından kaldırıldı ve tarihi silindi.`,
      components: [],
    });
    return true;
  }

  // 7) TARİH DÜĞMESİ → Seçim menüsü
  if (interaction.isButton() && cid === CID.DATE) {
    await interaction.deferReply({ flags: 64 });
    const state = await loadState();
    if (!state.liste.length) {
      await interaction.editReply({ content: 'ℹ️ Tarih düzenlenecek müttefik grup yok.' });
      return true;
    }
    const options = await buildAllySelectOptions(state);
    const row = new ActionRowBuilder().addComponents(
      new StringSelectMenuBuilder()
        .setCustomId(CID.DATE_SELECT)
        .setPlaceholder('Tarihi düzenlenecek grubu seç...')
        .addOptions(options),
    );
    await interaction.editReply({ content: '📅 Anlaşma tarihini değiştirmek istediğin grubu seç:', components: [row] });
    return true;
  }

  // 8) TARİH MENÜSÜ → Modal aç
  if (interaction.isStringSelectMenu() && cid === CID.DATE_SELECT) {
    const groupId = Number(interaction.values?.[0]);
    if (!Number.isSafeInteger(groupId) || groupId <= 0) return true;
    const modal = new ModalBuilder()
      .setCustomId(`${CID.MODAL_DATE}${groupId}`)
      .setTitle(`📅 Tarih — Grup ${groupId}`)
      .addComponents(
        new ActionRowBuilder().addComponents(
          new TextInputBuilder()
            .setCustomId('tarih')
            .setLabel('Anlaşma Tarihi (GG.AA.YYYY — boş=sil)')
            .setStyle(TextInputStyle.Short)
            .setPlaceholder('Örn: 05.01.2027 (boş bırakırsan tarih silinir)')
            .setRequired(false)
            .setMaxLength(16),
        ),
      );
    await interaction.showModal(modal);
    return true;
  }

  // 9) TARİH MODALI GÖNDERİMİ
  if (interaction.isModalSubmit() && cid.startsWith(CID.MODAL_DATE)) {
    await interaction.deferReply({ flags: 64 });
    const groupId = Number(cid.slice(CID.MODAL_DATE.length));
    if (!Number.isSafeInteger(groupId) || groupId <= 0) return true;

    const rawDate = interaction.fields.getTextInputValue('tarih');
    const dateCheck = normalizeDate(rawDate);
    if (!dateCheck.ok) {
      await interaction.editReply({ content: `❌ ${dateCheck.error}` });
      return true;
    }

    const name = await getGroupDisplayName(groupId);
    const { previous } = await mutateDate(groupId, dateCheck.value);
    await publishRefresh();
    await refreshPanelMessage(interaction);
    await logAudit(
      interaction.client,
      interaction.user.id,
      dateCheck.value ? 'Anlaşma Tarihi Güncellendi' : 'Anlaşma Tarihi Silindi',
      `**Grup:** [${name}](https://www.roblox.com/groups/${groupId}) (\`${groupId}\`)\n**Değişiklik:** \`${previous || '—'}\` → \`${dateCheck.value || '—'}\``,
    );

    await interaction.editReply({
      content: dateCheck.value
        ? `✅ **${name}** (\`${groupId}\`) anlaşma tarihi \`${dateCheck.value}\` olarak kaydedildi.`
        : `✅ **${name}** (\`${groupId}\`) anlaşma tarihi silindi.`,
    });
    return true;
  }

  // 10) SIRALA DÜĞMESİ → Seçim menüsü
  if (interaction.isButton() && cid === CID.ORDER) {
    await interaction.deferReply({ flags: 64 });
    const state = await loadState();
    if (state.liste.length < 2) {
      await interaction.editReply({ content: 'ℹ️ Sıralama yapmak için en az 2 müttefik grup gerekir.' });
      return true;
    }
    const options = await buildAllySelectOptions(state);
    const row = new ActionRowBuilder().addComponents(
      new StringSelectMenuBuilder()
        .setCustomId(CID.ORDER_SELECT)
        .setPlaceholder('Taşınacak müttefik grubu seç...')
        .addOptions(options),
    );
    await interaction.editReply({ content: '↕️ Sırasını değiştirmek istediğin müttefik grubu seç:', components: [row] });
    return true;
  }

  // 11) SIRALA MENÜSÜ → Yukarı / Aşağı düğmeleri
  if (interaction.isStringSelectMenu() && cid === CID.ORDER_SELECT) {
    await interaction.deferUpdate();
    const groupId = Number(interaction.values?.[0]);
    if (!Number.isSafeInteger(groupId) || groupId <= 0) return true;
    const state = await loadState();
    const idx = state.liste.findIndex((x) => x.grupId === groupId);
    const name = await getGroupDisplayName(groupId);
    const row = new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId(`${CID.MOVE_UP}${groupId}`).setLabel('Yukarı Taşı').setEmoji('⬆️').setStyle(ButtonStyle.Primary).setDisabled(idx <= 0),
      new ButtonBuilder().setCustomId(`${CID.MOVE_DOWN}${groupId}`).setLabel('Aşağı Taşı').setEmoji('⬇️').setStyle(ButtonStyle.Primary).setDisabled(idx === -1 || idx >= state.liste.length - 1),
    );
    await interaction.editReply({
      content: `↕️ **${name}** (\`${groupId}\`) şu an **${idx + 1}.** sırada:`,
      components: [row],
    });
    return true;
  }

  // 12) YUKARI / AŞAĞI TAŞI
  if (interaction.isButton() && (cid.startsWith(CID.MOVE_UP) || cid.startsWith(CID.MOVE_DOWN))) {
    await interaction.deferUpdate();
    const up = cid.startsWith(CID.MOVE_UP);
    const groupId = Number(cid.slice(up ? CID.MOVE_UP.length : CID.MOVE_DOWN.length));
    if (!Number.isSafeInteger(groupId) || groupId <= 0) return true;
    const name = await getGroupDisplayName(groupId);

    const { payload, meta } = await mutateAllies((list) => {
      const idx = list.findIndex((x) => x.grupId === groupId);
      if (idx === -1) throw new Error(`**${name}** (\`${groupId}\`) listede bulunamadı.`);
      const nextIdx = up ? idx - 1 : idx + 1;
      if (nextIdx < 0 || nextIdx >= list.length) {
        throw new Error(up ? 'Bu grup zaten en üst sırada.' : 'Bu grup zaten en alt sırada.');
      }
      const [moved] = list.splice(idx, 1);
      list.splice(nextIdx, 0, moved);
      return { liste: list, meta: { from: idx + 1, to: nextIdx + 1 } };
    }, interaction.user.id);

    await publishRefresh();
    await refreshPanelMessage(interaction);
    await logAudit(
      interaction.client,
      interaction.user.id,
      'Sıra Değiştirildi',
      `**Grup:** [${name}](https://www.roblox.com/groups/${groupId}) (\`${groupId}\`)\n**Sıra:** ${meta.from}. → ${meta.to}.`,
    );

    const newIdx = payload.liste.findIndex((x) => x.grupId === groupId);
    const row = new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId(`${CID.MOVE_UP}${groupId}`).setLabel('Yukarı Taşı').setEmoji('⬆️').setStyle(ButtonStyle.Primary).setDisabled(newIdx <= 0),
      new ButtonBuilder().setCustomId(`${CID.MOVE_DOWN}${groupId}`).setLabel('Aşağı Taşı').setEmoji('⬇️').setStyle(ButtonStyle.Primary).setDisabled(newIdx === -1 || newIdx >= payload.liste.length - 1),
    );
    await interaction.editReply({
      content: `✅ **${name}** (\`${groupId}\`) **${meta.from}.** sıradan **${meta.to}.** sıraya taşındı.`,
      components: [row],
    });
    return true;
  }

  // 13) YENİLE DÜĞMESİ → Oyundaki kayıttan yeniden oku ve paneli güncelle
  if (interaction.isButton() && cid === CID.REFRESH) {
    await interaction.deferReply({ flags: 64 });
    GROUP_NAME_CACHE.clear();
    const res = await upsertPanelInChannel(interaction.channel, interaction.client);
    await interaction.editReply({
      content: `🔄 İttifak duvarı oyundaki kayıttan yenilendi (**${res.state.liste.length}/${MAX_ALLIES}** müttefik).`,
    });
    return true;
  }

  return false;
}

module.exports = {
  FA_GUILD_ID,
  FA_GUILD_IDS,
  DATASTORE_NAME,
  KEY_ALLIES,
  KEY_DATES,
  MESSAGING_TOPIC,
  TMT_MAIN_GROUP_ID,
  FA_GROUP_ID,
  ALLIES_GROUP_ID,
  EXCLUDED_GROUP_IDS,
  MIN_TMT_RANK,
  MIN_FA_RANK,
  MAX_ALLIES,
  CID,
  parseGroupId,
  normalizeDate,
  sanitizeAllyList,
  fetchRobloxGroup,
  fetchDefaultAlliesFromRoblox,
  readEntry,
  patchEntry,
  publishRefresh,
  loadState,
  mutateAllies,
  mutateDate,
  hasAuthority,
  renderPanelPayload,
  upsertPanelInChannel,
  addSlashGroup,
  buildHandlers,
  handleComponent,
  _clearGroupCache: () => GROUP_NAME_CACHE.clear(),
};
