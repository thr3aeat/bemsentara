'use strict';

/**
 * TMT Eko AI — Sıfır-Spam Otonom Kurmay & Üst Yönetim Brifing Sistemi
 *
 * Tasarım İlkeleri (Sıfır Bot Yorgunluğu):
 *  1) Normal personele ve oyunculara ASLA otomatik DM atmaz (0 spam riski!).
 *  2) Yalnızca 4 kurucu/üst yöneticiye (Eko, Lejyon, Altay, SYNX) hizmet eder:
 *     - Her akşam 22:00 TSİ tek bir canlı güncellenen günlük brifing kartı (edit-in-place).
 *     - Yalnızca GERÇEK acil durumlarda (istifa duyurusu, üst rütbe sunucudan ayrılışı,
 *       5+ saattir cevapsız ticket) tek seferlik kırmızı alarm DM'i.
 *  3) Sessiz kalan branş şeflerine mesaj YALNIZCA 4 yöneticiden biri karttaki
 *     "💬 Sessiz Şeflere Durum Sor" butonuna bizzat tıklarsa gider (72 saat koruma +
 *     "İnaktifim / Toparlıyorum / Destek Lazım" butonlarıyla tam saygı).
 *  4) /tmt kurmay durum | brifing | sessiz | aktif komutlarıyla tam kontrol.
 */

const {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
  ChannelType,
} = require('discord.js');
const { TMT_MAIN_GUILD_ID, isTmtGuild } = require('../config/tmtSubServers');

const UNIVERSE_ID = '10771538220';
const BUG_CHANNEL_ID = '1579259781468786911';

const COMMAND_OWNERS = [
  { id: '1031620522406072350', name: 'Eko', focus: '360° Genel Bakış (Aktiflik + Branşlar + Ticket + Bug)' },
  { id: '1388157299222122558', name: 'Lejyon', focus: 'Operasyon, Ticket & Branş Denetimi' },
  { id: '1488566917387129045', name: 'Altay', focus: 'Akademi, Subay/General Kadrosu & Strateji' },
  { id: '1240705453584023753', name: 'SYNX', focus: 'Oyun Aktifliği, Hata Bildirimleri & Teknik Sağlık' },
];
const OWNER_ID_SET = new Set(COMMAND_OWNERS.map((o) => o.id));

const BRANCH_MONITORS = [
  { key: 'hkk', name: 'Hava Kuvvetleri (HKK)', guildId: '1582807716181581836', leaderRoleId: '1579262439466209400' },
  { key: 'jgk', name: 'Jandarma (JGK)', guildId: '1582808044956295170', leaderRoleId: '1579262438459572295' },
  { key: 'okk', name: 'Özel Kuvvetler (ÖKK)', guildId: '1517157678495830118', leaderRoleId: '1579262439831113749' },
  { key: 'asiz', name: 'Askeri İnzibat', guildId: '1577374495914598526', leaderRoleId: '1579262438698917918' },
  { key: 'kkk', name: 'Kara Kuvvetleri (KKK)', guildId: '1582807316108021760', leaderRoleId: '1579262439911067750' },
  { key: 'hudut', name: 'Hudut Müfettişleri', guildId: '1582808402411651185', leaderRoleId: '1579262438992388127' },
  { key: 'fa', name: 'Foreign Affairs (FA)', guildId: '1585961402122768427', leaderRoleId: '1579262267743015043' },
];

const HIGH_LEAVE_ROLE_IDS = new Set([
  '1579262360697307330', // Ordu Subayı
  '1579262362039623732', // Kıdemli Ordu Subayı
  '1579262363951956019', // Ordu Generali
  '1579262432663179286', // Kıdemli Ordu Generali
  '1579262456285634660', // Ordu Yönetimi
  '1579262454704246806', // Yönetim Kurulu
  '1579262439466209400', '1579262438459572295', '1579262439831113749',
  '1579262438698917918', '1579262439911067750', '1579262438992388127',
]);

const RESIGN_RE = /(istifa\s+ediyorum|istifa\s+duyurusu|emekliye\s+ayr[ıi]l[ıi]yorum|g[öo]revimden\s+ayr[ıi]l|liderli[ğg]inden\s+ayr[ıi]l|emeklilik\s+duyurusu)/i;

const STAFF_CHECK_COOLDOWN_MS = 72 * 60 * 60 * 1000; // Aynı şefe 72 saatte max 1 manuel kontrol
const INACTIVE_DURATION_MS = 7 * 24 * 60 * 60 * 1000; // İnaktifim seçilince 7 gün dokunma
const TICKET_STALE_ALERT_MS = 5 * 60 * 60 * 1000; // 5+ saat cevapsız ticket alarmı
const AUTO_ACTIVATE_AT = Date.parse('2026-12-31T16:00:00.000Z'); // 31 Aralık 2026 19:00 TSİ (Yarın akşam otomatik başlangıç)

let _started = false;
let _pollTimer = null;
let _peakCcuToday = 0;
let _peakDateKey = '';

function getStore() {
  return require('../../models/Store');
}

function getCol() {
  return getStore().collections.tmtCommandAI;
}

function getStateDoc() {
  const col = getCol();
  let doc = col.findOne({ id: 'main' });
  if (!doc) {
    doc = col.create({
      id: 'main',
      enabled: false, // 31 Aralık 2026 19:00 TSİ'de otomatik devreye girer (veya /tmt kurmay aktif)
      manualOverride: false,
      autoActivatedAt: 0,
      lastDailyKey: '',
      dailyCardMsgs: {}, // ownerId -> { channelId, messageId, dateKey }
      alertedTickets: {}, // ticketChannelId -> timestamp
      chiefCooldowns: {}, // userId -> lastSentTs
      inactiveChiefs: {}, // userId -> untilTs
      peakByDate: {}, // YYYY-MM-DD -> peakCcu
    });
  }
  doc.dailyCardMsgs = doc.dailyCardMsgs || {};
  doc.alertedTickets = doc.alertedTickets || {};
  doc.chiefCooldowns = doc.chiefCooldowns || {};
  doc.inactiveChiefs = doc.inactiveChiefs || {};
  doc.peakByDate = doc.peakByDate || {};
  return doc;
}

/**
 * Kaydı en güncel haliyle okuyup yalnızca verilen alanları yazar.
 * (Store her okumada kopya döndürür; await öncesi alınmış eski kopyayı kaydetmek,
 * arada yazılan lastDailyKey / enabled değerlerini geri alıyordu.)
 */
function saveState(fields = {}) {
  try {
    const doc = getStateDoc();
    Object.assign(doc, fields);
    doc.save();
  } catch (err) {
    console.warn('[TMTCommandAI] durum kaydedilemedi:', err.message);
  }
}

function trNow() {
  const now = new Date();
  const tr = new Date(now.getTime() + 3 * 60 * 60 * 1000);
  return {
    dateKey: tr.toISOString().slice(0, 10),
    hour: tr.getUTCHours(),
    minute: tr.getUTCMinutes(),
  };
}

function isOwner(userId) {
  return OWNER_ID_SET.has(String(userId || ''));
}

async function fetchRobloxLive() {
  try {
    const [gRes, vRes] = await Promise.all([
      fetch(`https://games.roblox.com/v1/games?universeIds=${UNIVERSE_ID}`, { signal: AbortSignal.timeout(7000) }).then((r) => r.json()),
      fetch(`https://games.roblox.com/v1/games/votes?universeIds=${UNIVERSE_ID}`, { signal: AbortSignal.timeout(7000) }).then((r) => r.json()),
    ]);
    const g = gRes?.data?.[0] || {};
    const v = vRes?.data?.[0] || {};
    const up = Number(v.upVotes || 0);
    const down = Number(v.downVotes || 0);
    const ratio = up + down > 0 ? Math.round((up / (up + down)) * 100) : 0;
    const playing = Number(g.playing || 0);
    const { dateKey } = trNow();
    const st = getStateDoc();
    if (_peakDateKey !== dateKey) {
      _peakDateKey = dateKey;
      _peakCcuToday = Number(st.peakByDate[dateKey] || 0);
    }
    if (playing > _peakCcuToday) {
      _peakCcuToday = playing;
      st.peakByDate[dateKey] = playing;
      // Eski günleri temizle (son 14 gün kalsın)
      const keys = Object.keys(st.peakByDate).sort();
      while (keys.length > 14) delete st.peakByDate[keys.shift()];
      saveState();
    }
    return { playing, peakToday: _peakCcuToday, visits: Number(g.visits || 0), up, down, ratio };
  } catch (_) {
    return { playing: null, peakToday: _peakCcuToday, visits: null, up: 0, down: 0, ratio: 0 };
  }
}

async function collectSnapshot(client) {
  const rbx = await fetchRobloxLive();
  const mainGuild = client.guilds.cache.get(TMT_MAIN_GUILD_ID) || await client.guilds.fetch(TMT_MAIN_GUILD_ID).catch(() => null);
  const now = Date.now();
  const h24 = now - 24 * 60 * 60 * 1000;
  const h48 = now - 48 * 60 * 60 * 1000;

  let memberCount = mainGuild?.memberCount || 0;
  let openTickets = 0;
  const waitingTickets = [];
  let recentBugs24h = 0;

  if (mainGuild) {
    const channels = await mainGuild.channels.fetch().catch(() => null);
    if (channels) {
      const tickets = [...channels.values()].filter(
        (c) => c && c.type === ChannelType.GuildText && /^ticket-/i.test(c.name),
      );
      openTickets = tickets.length;
      // En yeni 15 ticketta 5+ saat bekleyen insan mesajı kontrolü
      const newest = tickets.sort((a, b) => (BigInt(b.id) > BigInt(a.id) ? 1 : -1)).slice(0, 15);
      for (const t of newest) {
        const msgs = await t.messages.fetch({ limit: 3 }).catch(() => null);
        const last = msgs?.first();
        if (!last || last.author?.bot) continue;
        const ageMs = now - last.createdTimestamp;
        if (ageMs >= TICKET_STALE_ALERT_MS && ageMs <= 72 * 60 * 60 * 1000) {
          // Son yazan kişi yönetici değilse bekleyen ticket say
          const mem = await mainGuild.members.fetch(last.author.id).catch(() => null);
          const isStaff = mem && (
            mem.roles.cache.has('1579262454704246806') || // YK
            mem.roles.cache.has('1579262456285634660') || // Ordu Yönetimi
            mem.roles.cache.has('1579262448630894733') || // Moderatör Ekibi
            mem.roles.cache.has('1579262264177983568')    // Transfer Yetkilisi
          );
          if (!isStaff) {
            waitingTickets.push({
              id: t.id,
              name: t.name,
              author: last.author.username,
              hours: Math.round(ageMs / (60 * 60 * 1000)),
            });
          }
        }
      }

      const bugCh = channels.get(BUG_CHANNEL_ID);
      if (bugCh && bugCh.type === ChannelType.GuildText) {
        const bMsgs = await bugCh.messages.fetch({ limit: 25 }).catch(() => null);
        if (bMsgs) {
          recentBugs24h = [...bMsgs.values()].filter((m) => !m.author?.bot && m.createdTimestamp >= h24 && m.content.length > 15).length;
        }
      }
    }
  }

  // 7 Branşın 48 saatlik canlı hareketlilik taraması
  const branches = [];
  for (const b of BRANCH_MONITORS) {
    const g = client.guilds.cache.get(b.guildId) || null;
    let recentMsgs = 0;
    let readable = false;
    let members = g?.memberCount || 0;
    if (g) {
      const chs = g.channels.cache.filter((c) => c.type === ChannelType.GuildText && /duyuru|sohbet|rapor|denetim|alım|egitim|eğitim|diplomat/i.test(c.name));
      for (const ch of [...chs.values()].slice(0, 4)) {
        const msgs = await ch.messages.fetch({ limit: 6 }).catch(() => null);
        if (!msgs) continue;
        readable = true;
        recentMsgs += [...msgs.values()].filter((m) => !m.author?.bot && m.createdTimestamp >= h48).length;
      }
    }
    // Bot sunucuda yoksa / kanalları okuyamıyorsa branş 'sessiz' sayılmaz, şefine mesaj gitmez
    const status = !readable ? '⚪ Okunamadı' : recentMsgs >= 5 ? '🟢 Aktif' : (recentMsgs >= 1 ? '🟡 Sakin' : '🔴 Sessiz (48s)');
    branches.push({ ...b, members, recentMsgs, status, isQuiet: readable && recentMsgs === 0 });
  }

  return { rbx, memberCount, openTickets, waitingTickets, recentBugs24h, branches, at: new Date() };
}

async function buildAiLine(snap, owner) {
  try {
    const ai = require('./aiService');
    const quietNames = snap.branches.filter((b) => b.isQuiet).map((b) => b.name).join(', ') || 'Yok';
    const prompt =
      `TMT (Roblox Türk Askeri Kampı) için ${owner.name} (${owner.focus}) adına 2 kısa, net Türkçe kurmay tavsiyesi yaz. ` +
      `Veriler: Oyun anlık ${snap.rbx.playing ?? '?'} kişi (günlük zirve ${snap.rbx.peakToday}), beğeni %${snap.rbx.ratio}, ` +
      `açık ticket ${snap.openTickets} (5s+ bekleyen ${snap.waitingTickets.length}), son 24s hata bildirimi ${snap.recentBugs24h}, ` +
      `48s sessiz branşlar: ${quietNames}. Sadece 2 madde yaz, selamlama ve süslü başlık ekleme.`;
    const res = await Promise.race([
      ai.chatWithAI
        ? ai.chatWithAI([{ role: 'user', content: prompt }], 'Sen TMT (Roblox Türk Askeri Kampı) Kurmay Başkanısın. Yalnızca 2 kısa Türkçe madde yaz.', 'ticket', { max_tokens: 180, temperature: 0.4 })
        : Promise.resolve(''),
      new Promise((r) => setTimeout(() => r(''), 6000)),
    ]);
    const clean = String(ai.cleanAIResponse ? ai.cleanAIResponse(res) : (res || '')).trim().slice(0, 380);
    if (clean.length >= 20) return clean;
  } catch (_) {}

  // Temiz deterministik yedek özet
  const tips = [];
  const quiet = snap.branches.filter((b) => b.isQuiet);
  if (quiet.length) tips.push(`• ${quiet.map((b) => b.name).join(', ')} son 48s sessiz — istersen aşağıdaki butonla şeflere nazikçe durum sorabilirsin.`);
  if (snap.waitingTickets.length) tips.push(`• 5+ saattir bekleyen ${snap.waitingTickets.length} ticket var; yetkililere hızlı yönlendirme iyi olur.`);
  if (!tips.length) tips.push('• Tüm branşlar ve destek hattı dengede — akşam denetimiyle aktiflik ivmesini koruyabilirsiniz.');
  return tips.join('\n');
}

function buildBriefingEmbed(snap, owner, aiTip) {
  const { dateKey } = trNow();
  const st = getStateDoc();
  const modeNote = st.enabled
    ? '🟢 **Otonom Mod: Aktif** (Akşam 22:00 pano + acil alarmlar)'
    : (!st.manualOverride && Date.now() < AUTO_ACTIVATE_AT
      ? '⏳ **Otonom Mod: Planlandı** (31 Aralık `19:00` TSİ’de otomatik aktif olacak)'
      : '⏸️ **Otonom Mod: Sessiz** (`/tmt kurmay aktif` ile açılır)');
  const branchLines = snap.branches
    .map((b) => `${b.status} **${b.name}** (${b.members} üye · 48s: ${b.recentMsgs} mesaj)`)
    .join('\n');

  const waitText = snap.waitingTickets.length
    ? snap.waitingTickets.slice(0, 5).map((t) => `• <#${t.id}> — \`${t.author}\` (${t.hours}s bekliyor)`).join('\n')
    : '✅ 5+ saattir cevapsız bekleyen ticket yok.';

  return new EmbedBuilder()
    .setColor(0x1e293b)
    .setTitle(`🎖️ TMT Eko AI Kurmay Panosu — ${dateKey}`)
    .setDescription(`**Yönetici:** ${owner.name} · *${owner.focus}*\n${modeNote}\n*Normal personele otomatik spam DM atılmaz.*`)
    .addFields(
      {
        name: '🎮 Oyun & Topluluk Nabzı',
        value:
          `• **Anlık / Günlük Zirve:** ${snap.rbx.playing ?? '—'} / **${snap.rbx.peakToday}** oyuncu\n` +
          `• **Toplam Ziyaret:** ${snap.rbx.visits ? snap.rbx.visits.toLocaleString('tr-TR') : '—'} · **Beğeni:** %${snap.rbx.ratio} (${snap.rbx.up}👍/${snap.rbx.down}👎)\n` +
          `• **Ana Discord:** ${snap.memberCount} üye · **Açık Ticket:** ${snap.openTickets} · **Son 24s Bug:** ${snap.recentBugs24h}`,
      },
      { name: '🏛️ Branş Hareketliliği (Son 48 Saat)', value: branchLines || 'Veri yok.' },
      { name: '🎫 Cevapsız Ticket Takibi (5s+)', value: waitText },
      { name: '🧠 Eko AI Kurmay Notu', value: aiTip },
    )
    .setFooter({ text: 'TMT Eko AI • Sıfır-Spam Üst Yönetim Panosu' })
    .setTimestamp(snap.at);
}

function buildOwnerButtons(hasQuiet) {
  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId('tmtx_b_kai_refresh')
      .setLabel('Canlı Yenile')
      .setEmoji('🔄')
      .setStyle(ButtonStyle.Secondary),
  );
  if (hasQuiet) {
    row.addComponents(
      new ButtonBuilder()
        .setCustomId('tmtx_b_kai_askquiet')
        .setLabel('Sessiz Şeflere Durum Sor (Onaylı)')
        .setEmoji('💬')
        .setStyle(ButtonStyle.Primary),
    );
  }
  return [row];
}

/** 4 yöneticiye günlük tek kartı gönderir veya gün içindeki aynı kartı sessizce günceller. */
async function sendOrUpdateDailyCards(client, { forceNew = false, onlyOwnerId = null } = {}) {
  const snap = await collectSnapshot(client);
  const { dateKey } = trNow();
  const st = getStateDoc();
  const hasQuiet = snap.branches.some((b) => b.isQuiet);
  const targets = onlyOwnerId ? COMMAND_OWNERS.filter((o) => o.id === onlyOwnerId) : COMMAND_OWNERS;
  let updated = 0;

  for (const owner of targets) {
    try {
      const user = await client.users.fetch(owner.id).catch(() => null);
      if (!user) continue;
      const aiTip = await buildAiLine(snap, owner);
      const embed = buildBriefingEmbed(snap, owner, aiTip);
      const components = buildOwnerButtons(hasQuiet);

      const prev = st.dailyCardMsgs[owner.id];
      let edited = false;
      if (!forceNew && prev && prev.dateKey === dateKey && prev.channelId && prev.messageId) {
        const dmCh = await client.channels.fetch(prev.channelId).catch(() => null);
        const msg = dmCh && await dmCh.messages.fetch(prev.messageId).catch(() => null);
        if (msg) {
          edited = await msg.edit({ embeds: [embed], components }).then(() => true).catch(() => false);
        }
      }
      if (!edited) {
        const sent = await user.send({ embeds: [embed], components }).catch(() => null);
        if (sent) {
          st.dailyCardMsgs[owner.id] = { channelId: sent.channelId, messageId: sent.id, dateKey };
          updated++;
        } else {
          console.warn(`[TMTCommandAI] ${owner.name} için pano DM'i gönderilemedi (DM kapalı olabilir).`);
        }
      } else {
        updated++;
      }
    } catch (_) {}
  }
  // Hiçbir DM gitmediyse gün 'gönderildi' sayılmaz; sonraki kontrolde tekrar denenir
  saveState(!onlyOwnerId && updated > 0 ? { lastDailyKey: dateKey } : {});
  return { snap, updated };
}

/** Yalnızca gerçek kırmızı alarmlarda 4 üst yöneticiye tek satır temiz uyarı atar. */
async function alertOwners(client, title, description, ownerIds = null, { force = false } = {}) {
  if (!force && !getStateDoc().enabled) return;
  const embed = new EmbedBuilder()
    .setColor(0xdc2626)
    .setTitle(`🚨 ${title}`)
    .setDescription(description)
    .setFooter({ text: 'TMT Eko AI • Acil Kurmay Bildirimi' })
    .setTimestamp();
  const ids = ownerIds || COMMAND_OWNERS.map((o) => o.id);
  for (const id of ids) {
    try {
      const u = await client.users.fetch(id).catch(() => null);
      if (u) await u.send({ embeds: [embed] }).catch(() => {});
    } catch (_) {}
  }
}

/** Yönetici butona bastığında YALNIZCA 48s sessiz branşların izinli olmayan şeflerine nazik tek mesaj atar. */
async function sendApprovedQuietCheck(client, triggeredByUser) {
  const snap = await collectSnapshot(client);
  const quietBranches = snap.branches.filter((b) => b.isQuiet);
  if (!quietBranches.length) return '✅ Şu an 48 saattir sessiz kalan branş yok.';

  const mainGuild = client.guilds.cache.get(TMT_MAIN_GUILD_ID);
  if (!mainGuild) return '❌ Ana TMT sunucusu bulunamadı.';
  await mainGuild.members.fetch().catch(() => {});

  const st = getStateDoc();
  const now = Date.now();
  const sentList = [];
  const skippedList = [];

  for (const b of quietBranches) {
    const holders = mainGuild.members.cache.filter(
      (m) => !m.user.bot && !OWNER_ID_SET.has(m.id) && m.roles.cache.has(b.leaderRoleId),
    );
    for (const m of holders.values()) {
      if (Number(st.inactiveChiefs[m.id] || 0) > now) {
        skippedList.push(`${m.user.username} (${b.key}: izinli/inaktif)`);
        continue;
      }
      if (now - Number(st.chiefCooldowns[m.id] || 0) < STAFF_CHECK_COOLDOWN_MS) {
        skippedList.push(`${m.user.username} (${b.key}: 72s koruma)`);
        continue;
      }
      const row = new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId(`tmtx_b_kai_chief_ok_${b.key}`).setLabel('Toparlıyorum').setEmoji('✅').setStyle(ButtonStyle.Success),
        new ButtonBuilder().setCustomId(`tmtx_b_kai_chief_off_${b.key}`).setLabel('İnaktifim (7 Gün)').setEmoji('⏸️').setStyle(ButtonStyle.Secondary),
        new ButtonBuilder().setCustomId(`tmtx_b_kai_chief_help_${b.key}`).setLabel('Destek Lazım').setEmoji('🆘').setStyle(ButtonStyle.Primary),
      );
      const ok = await m.user.send({
        content:
          `Selamlar **${m.displayName}** — **TMT Üst Yönetimi (${triggeredByUser.username}) adına:**\n\n` +
          `**${b.name}** tarafı son 48 saattir sakin görünüyor — bir sıkıntı, yoğunluk veya alım/aktiflik desteğine ihtiyacın var mı? Aşağıdan tek tıkla durumunu seçebilirsin, ona göre seni hiç rahatsız etmeden destek olalım. 🫡`,
        components: [row],
      }).then(() => true).catch(() => false);

      if (ok) {
        st.chiefCooldowns[m.id] = now;
        sentList.push(`${m.user.username} (${b.name})`);
      }
    }
  }
  saveState();

  const lines = [];
  if (sentList.length) lines.push(`✅ **Nazik durum kontrolü gönderildi (${sentList.length}):** ${sentList.join(', ')}`);
  if (skippedList.length) lines.push(`⏭️ **Atlandı (Spam/İzin koruması):** ${skippedList.join(', ')}`);
  if (!lines.length) lines.push('ℹ️ Sessiz branşlarda uygun lider rolü eşleşmedi.');
  return lines.join('\n');
}

async function handleComponent(interaction) {
  if (!interaction.isButton()) return false;
  const cid = String(interaction.customId || '');
  if (!cid.startsWith('tmtx_b_kai_')) return false;

  // 1) Kurucu / Üst Yönetici Butonları
  if (cid === 'tmtx_b_kai_refresh') {
    if (!isOwner(interaction.user.id)) return true;
    await interaction.deferUpdate().catch(() => {});
    const snap = await collectSnapshot(interaction.client);
    const owner = COMMAND_OWNERS.find((o) => o.id === interaction.user.id) || COMMAND_OWNERS[0];
    const aiTip = await buildAiLine(snap, owner);
    await interaction.editReply({
      embeds: [buildBriefingEmbed(snap, owner, aiTip)],
      components: buildOwnerButtons(snap.branches.some((b) => b.isQuiet)),
    }).catch(() => {});
    return true;
  }

  if (cid === 'tmtx_b_kai_askquiet') {
    if (!isOwner(interaction.user.id)) return true;
    await interaction.deferReply({ flags: 64 }).catch(() => {});
    const summary = await sendApprovedQuietCheck(interaction.client, interaction.user);
    await interaction.editReply({ content: summary }).catch(() => {});
    return true;
  }

  // 2) Branş Şefi Yanıt Butonları (Toparlıyorum / İnaktifim / Destek Lazım)
  const m = cid.match(/^tmtx_b_kai_chief_(ok|off|help)_([a-z0-9]+)$/);
  if (m) {
    const [, choice, bKey] = m;
    const branch = BRANCH_MONITORS.find((b) => b.key === bKey);
    const bName = branch ? branch.name : bKey.toUpperCase();
    await interaction.deferUpdate().catch(() => {});
    const st = getStateDoc();
    let replyTxt = '';
    let ownerNote = '';

    if (choice === 'ok') {
      delete st.inactiveChiefs[interaction.user.id];
      replyTxt = '✅ **Harika!** Üst yönetime ilettim, başarılar ve kolay gelsin. 🫡';
      ownerNote = `✅ **Branş Şefi Yanıtı (${bName}):** <@${interaction.user.id}> (\`${interaction.user.username}\`) **"Toparlıyorum"** seçti.`;
    } else if (choice === 'off') {
      st.inactiveChiefs[interaction.user.id] = Date.now() + INACTIVE_DURATION_MS;
      replyTxt = '⏸️ **Anlaşıldı!** 7 gün boyunca izinli/inaktif olarak işlendin, bu süreçte seni hiç rahatsız etmeyeceğiz. İyi dinlenmeler! 🫡';
      ownerNote = `⏸️ **Branş Şefi İnaktif Bildirimi (${bName}):** <@${interaction.user.id}> (\`${interaction.user.username}\`) **7 gün inaktif** olduğunu bildirdi (vekil şef gerekebilir).`;
    } else {
      replyTxt = '🆘 **Talebin üst yönetime iletildi!** En kısa sürede alım/kadro desteği için dönüş yapılacak. 🫡';
      ownerNote = `🆘 **Branş Destek Talebi (${bName}):** <@${interaction.user.id}> (\`${interaction.user.username}\`) **"Destek Lazım"** butonuna bastı!`;
    }
    saveState();

    const doneRow = new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId('tmtx_b_kai_done').setLabel('Yanıtın Kaydedildi ✅').setStyle(ButtonStyle.Secondary).setDisabled(true),
    );
    await interaction.editReply({ components: [doneRow] }).catch(() => {});
    await interaction.followUp({ content: replyTxt }).catch(() => {});
    await alertOwners(interaction.client, `Branş Şefi Geri Bildirimi — ${bName}`, ownerNote, ['1031620522406072350', '1388157299222122558'], { force: true }); // sessiz modda da iletilir
    return true;
  }

  return false;
}

/** Periyodik sessiz kontrol (20 dk arayla): otomatik aktivasyon kontrolü, CCU zirve ölçümü, 22:00 TSİ günlük brifing ve 5s+ cevapsız ticket alarmı. */
async function runPeriodicCheck(client) {
  const st = getStateDoc();
  if (!st.enabled && !st.manualOverride && Date.now() >= AUTO_ACTIVATE_AT) {
    st.enabled = true;
    saveState({ enabled: true, autoActivatedAt: Date.now() });
    console.log('✅ [TMTCommandAI] Planlı zaman (31 Aralık 19:00 TSİ) geldi — Eko AI Kurmay otomatik aktif edildi.');
    try {
      const eko = await client.users.fetch('1031620522406072350').catch(() => null);
      if (eko) {
        await eko.send(
          '✅ **TMT Eko AI Kurmay Sistemi Otomatik Aktif Edildi!**\n' +
          'Planladığın gibi bu akşam (`31 Aralık 19:00 TSİ`) itibarıyla devreye alındı.\n' +
          '• Bu akşam `22:00`’da ilk kurmay panosu 4 üst yöneticiye (`Eko`, `Lejyon`, `Altay`, `SYNX`) gönderilecek.\n' +
          '• Normal personele otomatik DM **kapalı** (0 spam). İstediğinde `/tmt kurmay sessiz` ile durdurabilirsin. 🫡'
        ).catch(() => {});
      }
    } catch (_) {}
  }
  if (!st.enabled) return;

  try {
    const snap = await collectSnapshot(client);
    const { dateKey, hour } = trNow();

    // 1) Her akşam 22:00 TSİ günlük tek brifing kartı (günde sadece 1 kez!)
    if (hour >= 22 && st.lastDailyKey !== dateKey) {
      await sendOrUpdateDailyCards(client, { forceNew: true });
    }

    // 2) 5+ saattir cevapsız bekleyen yeni ticket varsa Eko + Lejyon'a tek seferlik alarm
    const now = Date.now();
    const freshWaiting = snap.waitingTickets.filter((t) => !st.alertedTickets[t.id]);
    if (freshWaiting.length) {
      for (const t of freshWaiting) st.alertedTickets[t.id] = now;
      // 7 günden eski alertedTickets kayıtlarını temizle
      for (const [k, ts] of Object.entries(st.alertedTickets)) {
        if (now - Number(ts) > 7 * 24 * 60 * 60 * 1000) delete st.alertedTickets[k];
      }
      saveState();
      const lines = freshWaiting.map((t) => `• <#${t.id}> — \`${t.author}\` (**${t.hours} saattir** yetkili cevabı bekliyor)`).join('\n');
      await alertOwners(client, 'Cevapsız Bekleyen Destek Biletleri', lines, ['1031620522406072350', '1388157299222122558']);
    }
  } catch (err) {
    console.warn('[TMTCommandAI] periyodik kontrol hatası:', err.message);
  }
}

function buildHandlers({ replyOk, replyErr }) {
  return {
    async 'kurmay durum'(i) {
      if (!isOwner(i.user.id)) return replyErr(i, 'Bu komut yalnızca üst yönetim kurucularına (Eko, Lejyon, Altay, SYNX) açıktır.');
      const snap = await collectSnapshot(i.client);
      const owner = COMMAND_OWNERS.find((o) => o.id === i.user.id) || COMMAND_OWNERS[0];
      const aiTip = await buildAiLine(snap, owner);
      return i.editReply({
        embeds: [buildBriefingEmbed(snap, owner, aiTip)],
        components: buildOwnerButtons(snap.branches.some((b) => b.isQuiet)),
      });
    },
    async 'kurmay brifing'(i) {
      if (!isOwner(i.user.id)) return replyErr(i, 'Bu komut yalnızca üst yönetim kurucularına açıktır.');
      const r = await sendOrUpdateDailyCards(i.client, { forceNew: false });
      return replyOk(i, 'Kurmay Panosu Güncellendi', `**${r.updated}/4** üst yöneticiye (Eko, Lejyon, Altay, SYNX) güncel pano DM’den iletildi/güncellendi.`);
    },
    async 'kurmay sessiz'(i) {
      if (!isOwner(i.user.id)) return replyErr(i, 'Bu komut yalnızca üst yönetim kurucularına açıktır.');
      saveState({ enabled: false, manualOverride: true });
      return replyOk(i, 'Eko AI Kurmay: Sessiz Mod', 'Otomatik akşam brifingi ve acil alarmlar durduruldu. `/tmt kurmay durum` manuel olarak çalışmaya devam eder.');
    },
    async 'kurmay aktif'(i) {
      if (!isOwner(i.user.id)) return replyErr(i, 'Bu komut yalnızca üst yönetim kurucularına açıktır.');
      saveState({ enabled: true, manualOverride: false });
      return replyOk(i, 'Eko AI Kurmay: Aktif', 'Her akşam `22:00` üst yönetim panosu + anlık kırmızı alarmlar (istifa, üst rütbe ayrılışı, 5s+ cevapsız ticket) aktif. Normal personele otomatik spam DM kapalı.');
    },
  };
}

function addSlashGroup(builder) {
  return builder.addSubcommandGroup((g) => g
    .setName('kurmay')
    .setDescription('Eko AI sıfır-spam üst yönetim kurmay sistemi')
    .addSubcommand((s) => s.setName('durum').setDescription('Anlık TMT kurmay panosunu ve branş nabzını gösterir'))
    .addSubcommand((s) => s.setName('brifing').setDescription('4 üst yöneticiye (Eko, Lejyon, Altay, SYNX) panoyu gönderir/günceller'))
    .addSubcommand((s) => s.setName('aktif').setDescription('Otomatik akşam panosu ve acil alarmları açar (V0.5)'))
    .addSubcommand((s) => s.setName('sessiz').setDescription('Otomatik akşam panosu ve acil alarmları bekleme moduna alır')));
}

function init(client) {
  if (_started) return;
  _started = true;

  // 1) İstifa / Emeklilik Duyurusu Anlık Algılayıcı (tüm TMT sunucularında)
  client.on('messageCreate', async (msg) => {
    try {
      if (!msg.guild || msg.author?.bot) return;
      if (!isTmtGuild(msg.guild.id)) return;
      const chName = String(msg.channel?.name || '').toLowerCase();
      if (!/(duyuru|istifa|önemli|onemli|sohbet)/.test(chName)) return;
      const text = String(msg.content || '');
      if (text.length < 18 || !RESIGN_RE.test(text)) return;
      await alertOwners(
        client,
        `İstifa / Ayrılık Tespiti — ${msg.guild.name}`,
        `**Yazan:** <@${msg.author.id}> (\`${msg.author.username}\`)\n**Kanal:** <#${msg.channel.id}>\n**Özet:** ${text.slice(0, 220)}\n**Bağlantı:** ${msg.url}`,
      );
    } catch (_) {}
  });

  // 2) Üst Rütbeli / Lider Sunucudan Ayrılış Algılayıcı (Ana TMT)
  client.on('guildMemberRemove', async (member) => {
    try {
      if (!member.guild || member.guild.id !== TMT_MAIN_GUILD_ID || member.user?.bot) return;
      const notable = member.roles.cache.filter((r) => HIGH_LEAVE_ROLE_IDS.has(r.id)).map((r) => r.name);
      if (!notable.length) return;
      await alertOwners(
        client,
        'Üst Rütbeli / Lider Sunucudan Ayrıldı',
        `**Kullanıcı:** <@${member.id}> (\`${member.user?.username || member.id}\`)\n**Sahip Olduğu Önemli Roller:** ${notable.join(', ')}`,
      );
    } catch (_) {}
  });

  // 3) 20 dk periyodik sessiz kontrol
  _pollTimer = setInterval(() => runPeriodicCheck(client), 20 * 60 * 1000);
  if (_pollTimer.unref) _pollTimer.unref();
  setTimeout(() => runPeriodicCheck(client).catch(() => {}), 45 * 1000);
  const st = getStateDoc();
  const modeLog = st.enabled
    ? 'AKTİF'
    : (!st.manualOverride && Date.now() < AUTO_ACTIVATE_AT ? 'PLANLI (31 Aralık 19:00 TSİ otomatik aktif)' : 'MANUEL SESSİZ');
  console.log(`✅ [TMTCommandAI] Eko AI Kurmay hazır — durum: ${modeLog}.`);
}

module.exports = {
  init,
  addSlashGroup,
  handleComponent,
  buildHandlers,
  sendOrUpdateDailyCards,
  runPeriodicCheck,
  COMMAND_OWNERS,
};
