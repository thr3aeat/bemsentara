'use strict';

/**
 * TMT Grup Yönetimi paneli — hızlı rütbe verme.
 *
 *  Grup seç → form (kişi, sebep, istenirse rütbe adı) → rütbe seç → bitti. Kimseden onay beklenmez.
 *
 *  - Yalnızca ana TMT Roblox grubunda Yönetim Kurulu ve üstü (rank >= 29) kullanabilir.
 *  - Herkes yalnızca KENDİNDEN DÜŞÜK rütbedekilere, kendinden düşük rütbe verebilir.
 *  - Geçerli bir sebep zorunludur (eğitim, emeklilik, transfer ...).
 *  - İşlemi yapandan üstün ve o an aktif olan yönetime bilgilendirme DM'i gider; işlem onları beklemez.
 *  - Toplu tenzil baskını, onay sistemindeki kötüye kullanım korumasıyla durdurulur.
 */

const crypto = require('crypto');
const axios = require('axios');
const {
  ActionRowBuilder, ButtonBuilder, ButtonStyle, ContainerBuilder, MessageFlags, ModalBuilder,
  SeparatorBuilder, StringSelectMenuBuilder, TextDisplayBuilder, TextInputBuilder, TextInputStyle,
} = require('discord.js');
const { ADMIN_IDS, TMT_GUILD_ID } = require('../../config');
const { MAIN_TMT_ROBLOX_GROUP_ID } = require('../config/tmtSubServers');
const { mapRoleId } = require('../config/tmtIdMap');
const { highestMemberships } = require('../utils/roleSyncGuards');
const { YK_RANK, isNonCommandRole } = require('../utils/tmtYkAuthority');

const OWNER_RANK = 255;
// Üst yönetim: Roblox rütbesine bakılmaksızın sahip dışındaki tüm rütbeleri yönetir
const FULL_ACCESS_IDS = new Set([...ADMIN_IDS.map(String), '1031620522406072350', '1488566917387129045', '1240705453584023753']);

const TMT_GROUPS = {
  '11517908': 'TMT Turkish Armed Forces',
  '35212138': 'TMT Akademi',
  '33709461': 'TMT Askeri İnzibat',
  '35430592': 'TMT Birimler Bölükler',
  '5415548': 'TMT Deniz Kuvvetleri Komutanlığı',
  '35212127': 'TMT Genel Branş Komutanlığı',
  '33709391': 'TMT Hava Kuvvetleri',
  '35432150': 'TMT Hudut Müfettişleri',
  '12008462': 'TMT Jandarma Genel Komutanlığı',
  '33714381': 'TMT Kara Kuvvetleri Komutanlığı',
  '35528574': 'TMT Ministry of Foreign Affairs',
  '33708598': 'TMT Özel Kuvvetler Komutanlığı',
  '35528598': 'TMT RAIDERS',
  '35528556': 'TMT Sürücü Okulu',
};

// Mevcut yönlendiriciler bu önekleri zaten handleRobloxInteractions'a iletir
const IDS = {
  group: 'roblox_rank_select_tmtgroup',
  rank: 'roblox_rank_select_tmtrank_', // + token + sayfa
  modal: 'rbx_mod_tmtrank_', // + grup ID
  admin: 'rbx_btn_tmtrank_admin',
  ranksBtn: 'rbx_btn_tmtrank_ranks',
  ranksSel: 'roblox_rank_select_tmtranks_view',
};
const PANEL_MARKERS = [IDS.group, 'roblox_group_select'];
const OLD_PANEL_TITLE = '🛡️ TMT Roblox Grup Yönetimi';

// ─── Sebep ───────────────────────────────────────────────────────────────────

const REASON_RE = /eğitim|egitim|emekli|transfer|terfi|tenzil|rütbe iade|rutbe iade|iade|atama|görev|gorev|sınav|sinav|mülakat|mulakat|istifa|disiplin|ceza|branş|brans|birim|geri dönüş|geri donus|aktiflik|inaktif|aktif değil|aktif degil|madalya|etkinlik|yanlış|yanlis|düzeltme|duzeltme|alım|başvuru|basvuru/;
const REASON_HELP = 'eğitim, emeklilik, transfer, terfi, tenzil, atama/görev, sınav, mülakat, istifa, disiplin, inaktiflik, rütbe iadesi, düzeltme';

function isValidReason(reason) {
  return REASON_RE.test(String(reason || '').toLocaleLowerCase('tr-TR'));
}

// ─── Yetki ───────────────────────────────────────────────────────────────────

// Grupta "Stajyer Yönetim Kurulu" rank 186'da durur (YK 29); gerçek yeri YK'nın hemen altıdır.
const effectiveRank = (role) => (/stajyer/.test(String(role.name || '').toLocaleLowerCase('tr-TR')) && role.rank > YK_RANK && role.rank < OWNER_RANK
  ? YK_RANK - 0.5 : role.rank);
const withEffectiveRank = (role) => ({ ...role, rank: effectiveRank(role) });

/**
 * Kullanıcının tüm Roblox gruplarındaki güncel en yüksek rütbeleri (önbelleksiz).
 * yalnizKomuta: Paşa (gamepass) / Designer gibi yetki taşımayan ana grup rolleri sayılmaz.
 */
async function fetchRanks(robloxId, { yalnizKomuta = false } = {}) {
  const res = await axios.get(`https://groups.roblox.com/v2/users/${Number(robloxId)}/groups/roles`, { timeout: 10000 });
  // Roblox aynı grup için birden çok rol döndürebilir; en yükseği geçerlidir
  const memberships = (res.data?.data || [])
    .filter((x) => !(yalnizKomuta && Number(x.group.id) === MAIN_TMT_ROBLOX_GROUP_ID && isNonCommandRole(x.role)))
    .map((x) => ({ group: x.group, role: Number(x.group.id) === MAIN_TMT_ROBLOX_GROUP_ID ? withEffectiveRank(x.role) : x.role }));
  return new Map(highestMemberships(memberships).map((x) => [String(x.group.id), { rank: x.role.rank, name: x.role.name }]));
}

/** Saf kural: bu kişi bu grupta hangi rütbenin ALTINI yönetebilir? Yetkisi yoksa 0. */
function rankCap({ fullAccess, ranks, groupId, roles }) {
  if (fullAccess) return OWNER_RANK;
  if ((ranks?.get(String(MAIN_TMT_ROBLOX_GROUP_ID))?.rank || 0) < YK_RANK) return 0;
  const own = ranks.get(String(groupId))?.rank || 0;
  if (String(groupId) === String(MAIN_TMT_ROBLOX_GROUP_ID)) return own;
  // YK, branş gruplarında "Ordu Yönetimi" seviyesinde sayılır (orada düşük rütbede ya da üye olmasa bile)
  const army = roles.find((r) => r.name.toLocaleLowerCase('tr-TR').includes('ordu yönetimi'));
  return Math.max(own, army?.rank || 0);
}

const assignableRoles = (roles, cap, currentRank) =>
  roles.filter((r) => r.rank > 0 && r.rank < cap && r.rank !== currentRank).sort((a, b) => b.rank - a.rank);

class UserError extends Error {}

async function loadActor(discordId) {
  const fullAccess = FULL_ACCESS_IDS.has(String(discordId));
  const User = require('../../models/User');
  const u = await User.findOne({ discordId: String(discordId) });
  if (!u?.robloxId) {
    if (fullAccess) return { fullAccess, robloxId: null, ranks: null };
    throw new UserError('Roblox hesabın bağlı değil. Önce `/verify` ile bağla.');
  }
  return { fullAccess, robloxId: String(u.robloxId), ranks: fullAccess ? null : await fetchRanks(u.robloxId, { yalnizKomuta: true }) };
}

/** Yetkiyi, hedefi ve verilebilecek rütbeleri tek seferde, güncel veriyle çözer. */
async function resolveContext({ discordId, groupId, targetId }) {
  const noblox = require('noblox.js');
  const [actor, targetRanks, rawRoles] = await Promise.all([
    loadActor(discordId), fetchRanks(targetId), noblox.getRoles(Number(groupId)),
  ]);
  const roles = Number(groupId) === MAIN_TMT_ROBLOX_GROUP_ID ? rawRoles.map(withEffectiveRank) : rawRoles;
  const cap = rankCap({ ...actor, groupId, roles });
  if (!cap) throw new UserError('Bu paneli yalnızca **Yönetim Kurulu ve üstü** kullanabilir.');
  if (actor.robloxId && actor.robloxId === String(targetId) && !actor.fullAccess) throw new UserError('Kendi rütbeni değiştiremezsin.');
  const current = targetRanks.get(String(groupId));
  if (!current) throw new UserError('Bu kişi seçtiğin Roblox grubunda değil.');
  if (current.rank >= cap) throw new UserError(`**${current.name}** rütbesi seninle aynı ya da senden yüksek; değiştiremezsin.`);
  return { current, options: assignableRoles(roles, cap, current.rank) };
}

// ─── Üstlere bilgilendirme ───────────────────────────────────────────────────

// Rütbe bilgilendirme DM'i almak istemeyenler (Lejyon)
const NO_NOTICE_IDS = new Set(['1388157299222122558']);

/** İşlemi yapandan üstün yönetim rolü olan ve şu an aktif üyeler (en yetkiliden başlayarak, en fazla 5). */
function activeSuperiors(client, actorId, limit = 5) {
  const guild = client.guilds.cache.get(TMT_GUILD_ID);
  if (!guild) return [];
  const { TMT_YK_ROLE_IDS } = require('./tmtOpeningCeremonyService');
  const ids = new Set([...TMT_YK_ROLE_IDS].map((id) => String(mapRoleId(id))));
  const level = (m) => Math.max(0, ...[...m.roles.cache.values()].filter((r) => ids.has(r.id)).map((r) => r.position));
  const actor = guild.members.cache.get(actorId);
  const own = actor ? level(actor) : 0;
  return [...guild.members.cache.values()]
    .filter((m) => !m.user.bot && m.id !== actorId && !NO_NOTICE_IDS.has(m.id))
    .filter((m) => { const s = guild.presences.cache.get(m.id)?.status; return s && s !== 'offline' && s !== 'invisible'; })
    .map((m) => ({ id: m.id, level: level(m) }))
    .filter((x) => x.level > own)
    .sort((a, b) => b.level - a.level)
    .slice(0, limit)
    .map((x) => x.id);
}

// İlk bildirim anında gider; aynı kişiye 1 dk içinde gelen sonrakiler tek mesajda toplanır.
const NOTICE_GAP_MS = 60_000;
const notices = new Map(); // discordId -> { lines, timer }

async function flushNotices(client, userId) {
  const n = notices.get(userId);
  if (!n) return;
  if (!n.lines.length) { notices.delete(userId); return; }
  const lines = n.lines.splice(0);
  n.timer = setTimeout(() => flushNotices(client, userId), NOTICE_GAP_MS);
  n.timer.unref?.();
  const shown = lines.slice(0, 10).join('\n\n');
  const text = `## Rütbe değişikliği\n${shown}${lines.length > 10 ? `\n\n…ve ${lines.length - 10} işlem daha` : ''}\n-# Bilgilendirmedir, onay gerekmez.`;
  const user = await client.users.fetch(userId).catch(() => null);
  await user?.send(panelMessage([text])).catch(() => {});
}

function notify(client, userId, line) {
  const n = notices.get(userId);
  if (n) { n.lines.push(line); return null; }
  notices.set(userId, { lines: [line], timer: null });
  return flushNotices(client, userId);
}

// ─── Mesajlar ────────────────────────────────────────────────────────────────

function panelMessage(texts, rows = [], { ephemeral = false } = {}) {
  const c = new ContainerBuilder();
  texts.forEach((t, i) => {
    if (i) c.addSeparatorComponents(new SeparatorBuilder());
    c.addTextDisplayComponents(new TextDisplayBuilder().setContent(t));
  });
  rows.forEach((r) => c.addActionRowComponents(r));
  return {
    components: [c],
    flags: MessageFlags.IsComponentsV2 | (ephemeral ? MessageFlags.Ephemeral : 0),
    allowedMentions: { parse: [] },
  };
}

function buildPanel() {
  const select = new StringSelectMenuBuilder()
    .setCustomId(IDS.group)
    .setPlaceholder('Rütbe vermek için grup seç')
    .addOptions(Object.entries(TMT_GROUPS).map(([id, name]) => ({ label: name, value: id })));
  return panelMessage([
    '## TMT Grup Yönetimi\nGrubu seç, kişiyi ve sebebi yaz, rütbeyi ver. Onay beklenmez.',
    '**Kim kullanabilir:** Yönetim Kurulu ve üstü\n'
      + '**Sınır:** Yalnızca kendinden düşük rütbedekilere, kendinden düşük rütbe verebilirsin.\n'
      + `**Geçerli sebepler:** ${REASON_HELP}\n`
      + '-# Her işlem kaydedilir, aktif üstlerine bilgi gider. Rütbe adına veya sayısal **Rank ID**\'sine göre yazabilirsin.',
  ], [
    new ActionRowBuilder().addComponents(select),
    new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId(IDS.ranksBtn).setLabel('📜 Rütbe ID Listesi').setStyle(ButtonStyle.Primary),
      new ButtonBuilder().setCustomId(IDS.admin).setLabel('Katılım istekleri ve YK alımı').setStyle(ButtonStyle.Secondary),
    ),
  ]);
}

function buildRanksGroupMenu() {
  const select = new StringSelectMenuBuilder()
    .setCustomId(IDS.ranksSel)
    .setPlaceholder('Rütbe ID listesini görmek için grup seç')
    .addOptions(Object.entries(TMT_GROUPS).map(([id, name]) => ({ label: name, value: id })));
  return panelMessage(['## 📜 Rütbe ID Listesi\nTüm rütbeleri ve sayısal Rank ID\'lerini görmek için grup seç.'], [
    new ActionRowBuilder().addComponents(select),
  ], { ephemeral: true });
}

function buildAdminMenu() {
  const select = new StringSelectMenuBuilder()
    .setCustomId('roblox_group_select')
    .setPlaceholder('Grup seç')
    .addOptions(Object.entries(TMT_GROUPS).map(([id, name]) => ({ label: name, value: `rbx_grp_${id}` })));
  return panelMessage(['## Yönetici işlemleri\nKatılım istekleri ve rütbe listesi için grup seç.'], [
    new ActionRowBuilder().addComponents(select),
    new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId('rbx_btn_tmt_yk_alimi').setLabel('YK alımı (tüm gruplar)').setStyle(ButtonStyle.Danger),
    ),
  ], { ephemeral: true });
}

function buildModal(groupId) {
  const input = (id, label, placeholder, required, max) => new ActionRowBuilder().addComponents(
    new TextInputBuilder().setCustomId(id).setLabel(label).setPlaceholder(placeholder)
      .setStyle(TextInputStyle.Short).setRequired(required).setMaxLength(max),
  );
  return new ModalBuilder()
    .setCustomId(`${IDS.modal}${groupId}`)
    .setTitle((TMT_GROUPS[groupId] || 'Rütbe ver').slice(0, 45))
    .addComponents(
      input('username', 'Roblox kullanıcı adı', 'örn: RobloxUser', true, 50),
      input('reason', 'Sebep', 'örn: Eğitimi geçti / Emekli oldu / Transfer', true, 200),
      input('rank', 'Rütbe adı veya Rank ID (boşsa listeden seç)', 'örn: Üsteğmen veya 80', false, 100),
    );
}

// ─── Panel kurulumu ──────────────────────────────────────────────────────────

// V2 mesajlarda embed yoktur; panel başlıktan değil bileşen kimliğinden tanınır.
// (Başlığa bakmak, her yeniden başlatmada yeni panel atılmasına yol açıyordu.)
function panelKind(message) {
  const json = JSON.stringify((message.components || []).map((c) => (c.toJSON ? c.toJSON() : c)));
  if (json.includes(PANEL_MARKERS[0])) return 'new';
  if (json.includes(PANEL_MARKERS[1]) || message.embeds?.[0]?.title === OLD_PANEL_TITLE) return 'old';
  return null;
}

/** Eski panelleri siler; yeni panel varsa yerinde günceller, yoksa bir kez gönderir. */
async function ensurePanel(client, channel) {
  const found = new Map();
  const collect = (msgs) => { for (const m of msgs.values()) if (m.author?.id === client.user.id && panelKind(m)) found.set(m.id, m); };
  const pinned = await channel.messages.fetchPinned().catch(() => null);
  if (pinned) collect(pinned);
  let before;
  for (let page = 0; page < 10; page++) {
    // Okunamazsa hata yukarı gider: geçmişi göremeden yeni panel atmak spam'a yol açar
    const batch = await channel.messages.fetch({ limit: 100, ...(before ? { before } : {}) });
    collect(batch);
    if (batch.size < 100) break;
    before = batch.last().id;
  }
  const current = [...found.values()].filter((m) => panelKind(m) === 'new').sort((a, b) => b.createdTimestamp - a.createdTimestamp)[0];
  if (current) await current.edit(buildPanel());
  else {
    const sent = await channel.send(buildPanel());
    await sent.pin().catch(() => {});
  }
  for (const m of found.values()) if (m !== current) await m.delete().catch(() => {});
  return { sent: !current, removed: found.size - (current ? 1 : 0) };
}

// ─── Etkileşim ───────────────────────────────────────────────────────────────

const PENDING_MS = 15 * 60_000;
const pending = new Map(); // token -> { userId, groupId, targetId, username, reason, at }

async function applyRank(interaction, { groupId, targetId, username, reason, roleId, ctx }) {
  const noblox = require('noblox.js');
  // Listeden seçilene kadar rütbeler değişmiş olabilir; yetki burada güncel veriyle tekrar bakılır
  const { current, options } = ctx || await resolveContext({ discordId: interaction.user.id, groupId, targetId });
  const role = options.find((r) => String(r.id) === String(roleId));
  if (!role) throw new UserError('Bu rütbeyi veremezsin.');

  const groupName = TMT_GROUPS[groupId];
  const check = await require('./robloxApprovalGateway').checkAndRecordOperatorAction(
    interaction.client, interaction.user.id,
    `${role.rank < current.rank ? 'Rütbe Tenzil' : 'Rütbe Verme'} (${groupName})`, `${username} (ID: \`${targetId}\`)`, '',
  );
  if (!check.allowed) throw new UserError(check.message);

  await noblox.setRank({ group: Number(groupId), target: Number(targetId), rank: role });

  const line = `<@${interaction.user.id}> → **${username}**\n${groupName}: ${current.name} → **${role.name}**\nSebep: ${reason}`;
  // Kayıt ve bildirim yetkiliyi bekletmez
  const superiors = activeSuperiors(interaction.client, interaction.user.id);
  for (const id of superiors) Promise.resolve(notify(interaction.client, id, line)).catch(() => {});
  const log = require('./robloxApprovalUI').card({
    tone: 'green',
    title: 'Rütbe değişti',
    subtitle: `**${username}** · ${current.name} → **${role.name}**`,
    rows: [
      ['Grup', groupName],
      ['Kişi', `${username} · \`${targetId}\``],
      ['Yetkili', `<@${interaction.user.id}>`],
      ['Sebep', reason, true],
      ['Bilgi verilen aktif üstler', superiors.map((id) => `<@${id}>`).join(', ') || 'Aktif üst yok', true],
    ],
  });
  require('../handlers/robloxInteractionHandler').sendRobloxLog(interaction, log)
    .catch((e) => console.error('[TMT RankPanel] log:', e.message));

  return panelMessage([`## Rütbe verildi\n**${username}** · ${current.name} → **${role.name}**\n${groupName}\nSebep: ${reason}`]);
}

async function respondWithErrors(interaction, fn) {
  try {
    await interaction.editReply(await fn());
  } catch (err) {
    if (!(err instanceof UserError)) console.error('[TMT RankPanel]', err);
    const text = err instanceof UserError ? err.message
      : require('../handlers/robloxInteractionHandler').getDetailedRobloxError(err);
    await interaction.editReply(panelMessage([`## İşlem yapılmadı\n${text}`])).catch(() => {});
  }
}

async function handleModal(interaction, groupId) {
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  await respondWithErrors(interaction, async () => {
    const field = (id) => interaction.fields.getTextInputValue(id).trim();
    const username = field('username').replace(/^@/, '');
    const reason = field('reason').replace(/\s+/g, ' ');
    const wanted = field('rank').toLocaleLowerCase('tr-TR');
    if (!TMT_GROUPS[groupId]) throw new UserError('Bilinmeyen grup.');
    if (!isValidReason(reason)) throw new UserError(`Geçerli bir sebep yaz. Örnekler: ${REASON_HELP}.`);

    const targetId = await require('noblox.js').getIdFromUsername(username).catch(() => null);
    if (!targetId) throw new UserError(`**${username}** adında bir Roblox kullanıcısı bulunamadı.`);
    const ctx = await resolveContext({ discordId: interaction.user.id, groupId, targetId });
    if (!ctx.options.length) throw new UserError('Bu kişiye verebileceğin bir rütbe yok.');

    const job = { userId: interaction.user.id, groupId, targetId: String(targetId), username, reason };
    if (wanted) {
      const exact = /^\d+$/.test(wanted)
        ? ctx.options.filter((r) => String(r.rank) === wanted)
        : ctx.options.filter((r) => r.name.toLocaleLowerCase('tr-TR') === wanted);
      if (exact.length === 1) return applyRank(interaction, { ...job, roleId: exact[0].id, ctx });
    }

    for (const [k, v] of pending) if (Date.now() - v.at > PENDING_MS) pending.delete(k);
    const token = crypto.randomBytes(6).toString('hex');
    pending.set(token, { ...job, at: Date.now() });
    const rows = [];
    for (let i = 0; i < ctx.options.length && rows.length < 5; i += 25) {
      rows.push(new ActionRowBuilder().addComponents(new StringSelectMenuBuilder()
        .setCustomId(`${IDS.rank}${token}_${rows.length}`)
        .setPlaceholder(i ? 'Daha düşük rütbeler' : 'Yeni rütbeyi seç (Ad + Rank ID)')
        .addOptions(ctx.options.slice(i, i + 25).map((r) => ({
          label: `${r.name} (ID: ${r.rank})`.slice(0, 100),
          description: `Rank ID: ${r.rank}`,
          value: String(r.id),
        })))));
    }
    const miss = wanted ? '\nYazdığın ad/ID verebileceğin tek bir rütbeyle eşleşmedi, listeden seç.' : '';
    return panelMessage([`## ${username}\n${TMT_GROUPS[groupId]} · Şu an **${ctx.current.name}** (ID: \`${ctx.current.rank}\`)\nSebep: ${reason}${miss}`], rows);
  });
  return true;
}

async function handleRankSelect(interaction) {
  const token = interaction.customId.slice(IDS.rank.length).split('_')[0];
  const job = pending.get(token);
  await interaction.deferUpdate();
  await respondWithErrors(interaction, async () => {
    if (!job || job.userId !== interaction.user.id || Date.now() - job.at > PENDING_MS) {
      throw new UserError('Bu seçimin süresi doldu. Panelden tekrar başla.');
    }
    pending.delete(token); // çift tıklama ikinci kez işlemesin
    return applyRank(interaction, { ...job, roleId: interaction.values[0] });
  });
  return true;
}

/** @returns {Promise<boolean>} bu panele aitse true */
async function handleInteraction(interaction) {
  const id = String(interaction.customId || '');
  if (id === IDS.group) {
    await interaction.showModal(buildModal(interaction.values[0]));
    // Menüyü sıfırla: aynı grup arka arkaya seçilebilsin
    interaction.message?.edit?.(buildPanel()).catch(() => {});
    return true;
  }
  if (id === IDS.ranksBtn) {
    await interaction.reply(buildRanksGroupMenu());
    return true;
  }
  if (id === IDS.ranksSel) {
    const gid = interaction.values?.[0];
    if (!TMT_GROUPS[gid]) return true;
    await interaction.deferUpdate();
    await respondWithErrors(interaction, async () => {
      const roles = await require('noblox.js').getRoles(Number(gid));
      const sorted = [...roles].filter((r) => r.rank > 0).sort((a, b) => b.rank - a.rank);
      const lines = sorted.map((r) => `• \`${String(r.rank).padStart(3, ' ')}\` — **${r.name}**`);
      const text = lines.join('\n').slice(0, 3600) || 'Rütbe bulunamadı.';
      return panelMessage([`## 📜 ${TMT_GROUPS[gid]} — Rütbe ID Listesi\n${text}`], [
        new ActionRowBuilder().addComponents(
          new StringSelectMenuBuilder()
            .setCustomId(IDS.ranksSel)
            .setPlaceholder('Başka grup seç')
            .addOptions(Object.entries(TMT_GROUPS).map(([k, name]) => ({ label: name, value: k }))),
        ),
      ]);
    });
    return true;
  }
  if (id === IDS.admin) {
    const { isUserAuthorized } = require('../handlers/robloxInteractionHandler');
    await interaction.reply(isUserAuthorized(interaction.member, interaction.user, interaction.channelId)
      ? buildAdminMenu()
      : panelMessage(['Bu bölümü yalnızca sunucu yöneticileri kullanabilir.'], [], { ephemeral: true }));
    return true;
  }
  if (id.startsWith(IDS.modal)) return handleModal(interaction, id.slice(IDS.modal.length));
  if (id.startsWith(IDS.rank)) return handleRankSelect(interaction);
  return false;
}

module.exports = {
  TMT_GROUPS, IDS, YK_RANK, isValidReason, rankCap, assignableRoles, activeSuperiors,
  buildPanel, buildAdminMenu, buildModal, ensurePanel, handleInteraction,
};
