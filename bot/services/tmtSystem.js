'use strict';

/**
 * TMT Sistemi — giriş noktası.
 * handlers/index.js yalnızca buradaki fonksiyonları çağırır:
 *   init(client)              → ready: süreli ban taraması, ban affı paneli, eksik sunucu raporu
 *   handleMessage(message)    → messageCreate: TMT sunucularında e! komutları (diğer prefix sistemlerinden ÖNCE)
 *   handleSlash(interaction)  → /tmt
 *   handleComponent(inter.)   → tmtx_* buton ve modalları
 *   buildSlashCommand()       → allCommands.js içindeki /tmt tanımı
 */

const { SlashCommandBuilder, PermissionFlagsBits } = require('discord.js');
const C = require('../utils/componentsV2Factory');
const { isTmtGuild, TMT_ALL_SERVERS, TMT_MAIN_GUILD_ID } = require('../config/tmtSubServers');
const mod = require('./tmtModeration');

// game/appeal servisleri noblox/axios yükler; komut kaydında (allCommands) gereksiz yere yüklenmesinler
const game = () => require('./tmtGameService');
const appeal = () => require('./tmtBanAppealService');

// ─── Slash komut tanımı ──────────────────────────────────────────────────────

function buildSlashCommand() {
  const { TMT_ROBLOX_GROUPS, BRANCH_GROUPS } = require('./tmtGameService');
  // Discord, komut başına toplam 4000 karakter sınırı koyar; seçenek adları kısa tutulur
  const short = (name) => name
    .replace(/\s*\(.*\)$/, '').replace(/^TMT\s+/, '')
    .replace(/ Genel Komutanlığı| Komutanlığı/g, '').replace(/ Kuvvetleri/g, ' K.').slice(0, 100);
  const groupChoices = TMT_ROBLOX_GROUPS.map((g) => ({ name: short(g.name), value: g.id }));
  const branchChoices = BRANCH_GROUPS.map((g) => ({ name: short(g.name), value: g.id }));
  const rbx = (o, req = true) => o.setName('kullanici').setDescription('Roblox kullanıcı adı veya ID').setRequired(req);
  const grp = (o, req = false) => o.setName('grup').setDescription('Roblox grubu (varsayılan: TMT ana grup)').setRequired(req).addChoices(...groupChoices);
  const brn = (o, req = true) => o.setName('grup').setDescription('Branş grubu').setRequired(req).addChoices(...branchChoices);

  return require('./tmtIttifakService').addSlashGroup(
    require('./tmtCommandAIService').addSlashGroup(
    require('./tmtKariyerService').addSlashGroup(
    require('./tmtMadalyaService').addSlashGroup(new SlashCommandBuilder()
    .setName('tmt')
    .setDescription('TMT yönetim komutları')
    .setDMPermission(false)
    .setDefaultMemberPermissions(PermissionFlagsBits.ModerateMembers)
    .addSubcommand((s) => s.setName('ping').setDescription('Bot, Roblox ve Open Cloud gecikmesini gösterir'))
    .addSubcommand((s) => s.setName('yenile').setDescription('TMT sistemini yeniler (Roblox oturumu, ban affı paneli, sunucu kontrolü)'))
    .addSubcommandGroup((g) => g.setName('aktiflik').setDescription('Aktiflik')
      .addSubcommand((s) => s.setName('sorgu').setDescription('Oyuncunun Roblox çevrimiçi durumunu sorgular').addStringOption((o) => rbx(o))))
    .addSubcommandGroup((g) => g.setName('brans').setDescription('Branş işlemleri')
      .addSubcommand((s) => s.setName('at').setDescription('Oyuncuyu branş grubundan atar')
        .addStringOption((o) => rbx(o)).addIntegerOption((o) => brn(o)).addStringOption((o) => o.setName('sebep').setDescription('Sebep')))
      .addSubcommand((s) => s.setName('istek').setDescription('Branş katılım isteklerini listeler ya da sonuçlandırır')
        .addIntegerOption((o) => brn(o)).addStringOption((o) => rbx(o, false))
        .addStringOption((o) => o.setName('karar').setDescription('Kullanıcı verilirse: kabul / red').addChoices({ name: 'Kabul', value: 'kabul' }, { name: 'Red', value: 'red' })))
      .addSubcommand((s) => s.setName('listele').setDescription('Branş gruplarını ve üye sayılarını listeler'))
      .addSubcommand((s) => s.setName('rutbe').setDescription('Oyuncunun branş rütbelerini gösterir')
        .addStringOption((o) => rbx(o)).addIntegerOption((o) => brn(o, false))))
    .addSubcommandGroup((g) => g.setName('branslar').setDescription('Tüm branşlar')
      .addSubcommand((s) => s.setName('at').setDescription('Oyuncuyu TÜM branş gruplarından atar')
        .addStringOption((o) => rbx(o)).addStringOption((o) => o.setName('sebep').setDescription('Sebep'))))
    .addSubcommandGroup((g) => g.setName('gamepass').setDescription('Gamepass')
      .addSubcommand((s) => s.setName('sorgu').setDescription('Oyuncunun bir gamepass\'e sahip olup olmadığını sorgular')
        .addStringOption((o) => rbx(o)).addIntegerOption((o) => o.setName('gamepass_id').setDescription('Gamepass ID').setRequired(true).setMinValue(1))))
    .addSubcommandGroup((g) => g.setName('grup').setDescription('Grup')
      .addSubcommand((s) => s.setName('listele').setDescription('Oyuncunun TMT gruplarını ve rütbelerini listeler').addStringOption((o) => rbx(o))
        .addBooleanOption((o) => o.setName('tumu').setDescription('TMT dışı grupları da göster'))))
    .addSubcommandGroup((g) => g.setName('oyun').setDescription('Oyun yasakları (Roblox Open Cloud)')
      .addSubcommand((s) => s.setName('yasakla').setDescription('Oyun yasağı isteği oluşturur (onay kanalına düşer)')
        .addStringOption((o) => rbx(o))
        .addStringOption((o) => o.setName('sure').setDescription('Örn: 7g, 12sa, 1ay ya da "kalici"').setRequired(true))
        .addStringOption((o) => o.setName('sebep').setDescription('İç sebep (kayıtlarda görünür)').setRequired(true).setMaxLength(900))
        .addStringOption((o) => o.setName('oyuncu_mesaji').setDescription('Oyuncuya gösterilecek sebep (boşsa iç sebep)').setMaxLength(400)))
      .addSubcommand((s) => s.setName('yasak-durum').setDescription('Oyuncunun güncel oyun yasağını gösterir').addStringOption((o) => rbx(o)))
      .addSubcommand((s) => s.setName('yasak-gecmis').setDescription('Oyuncunun oyun yasağı geçmişini gösterir').addStringOption((o) => rbx(o)))
      .addSubcommand((s) => s.setName('yasak-kaldir').setDescription('Oyuncunun oyun yasağını kaldırır')
        .addStringOption((o) => rbx(o)).addStringOption((o) => o.setName('sebep').setDescription('Sebep'))))
    .addSubcommandGroup((g) => g.setName('rutbe').setDescription('Roblox grup rütbeleri')
      .addSubcommand((s) => s.setName('degistir').setDescription('Oyuncunun rütbesini değiştirir')
        .addStringOption((o) => rbx(o)).addStringOption((o) => o.setName('rutbe').setDescription('Rütbe adı veya numarası (1-254)').setRequired(true)).addIntegerOption((o) => grp(o)))
      .addSubcommand((s) => s.setName('sorgu').setDescription('Oyuncunun rütbesini gösterir').addStringOption((o) => rbx(o)).addIntegerOption((o) => grp(o)))
      .addSubcommand((s) => s.setName('terfi').setDescription('Oyuncuyu bir rütbe yükseltir').addStringOption((o) => rbx(o)).addIntegerOption((o) => grp(o)))
      .addSubcommand((s) => s.setName('tenzil').setDescription('Oyuncuyu bir rütbe düşürür').addStringOption((o) => rbx(o)).addIntegerOption((o) => grp(o))))
    .addSubcommandGroup((g) => g.setName('yasak').setDescription('Discord TMT yasakları')
      .addSubcommand((s) => s.setName('sorgu').setDescription('Kişinin TMT sunucularındaki banlarını ve sicilini gösterir')
        .addUserOption((o) => o.setName('kisi').setDescription('Discord kullanıcısı (ID de yazılabilir)').setRequired(true)))
      .addSubcommand((s) => s.setName('sifirla').setDescription('Kişinin bottaki TMT ceza kayıtlarını sıfırlar (banları kaldırmaz)')
        .addUserOption((o) => o.setName('kisi').setDescription('Discord kullanıcısı').setRequired(true))))))));
}

// ─── Yanıt yardımcıları ──────────────────────────────────────────────────────

const ack = (interaction) => mod.ackEphemeral(interaction).catch(() => {});

function card(color, title, body) {
  return {
    flags: C.FLAGS,
    components: [C.container(color, [C.text(`### ${title}`), C.text(String(body).slice(0, 3900))])],
    allowedMentions: { parse: [] },
  };
}

const reply = (i, title, body, color = 0x3b82f6) => i.editReply(card(color, title, body));
const replyOk = (i, title, body) => reply(i, `✅ ${title}`, body, 0x22c55e);
const replyErr = (i, body) => reply(i, '❌ İşlem yapılamadı', body, 0xef4444);

// ─── Yetki ───────────────────────────────────────────────────────────────────

function envIds(name) {
  return String(process.env[name] || '').split(',').map((s) => s.trim()).filter(Boolean);
}

async function canManageRanks(interaction) {
  const m = interaction.member;
  if (m?.permissions?.has(PermissionFlagsBits.Administrator) || m?.permissions?.has(PermissionFlagsBits.ManageRoles)) return true;
  if (envIds('TMT_RANK_ROLE_IDS').some((r) => m?.roles?.cache?.has(r))) return true;
  return mod.canGlobalModerate(interaction.client, interaction.user.id);
}

async function logRank(interaction, text) {
  try {
    const id = require('../../config').TMT_ROBLOX_RANK_LOG_CHANNEL_ID;
    const ch = id && await interaction.client.channels.fetch(id).catch(() => null);
    if (ch) await ch.send(card(0x6366f1, '🎖️ TMT Rütbe İşlemi', `${text}\n**Yetkili:** <@${interaction.user.id}> • ${interaction.guild?.name || '-'}`));
  } catch (_) { /* log isteğe bağlı */ }
}

// ─── Alt komutlar ────────────────────────────────────────────────────────────

async function needRobloxUser(interaction) {
  const raw = interaction.options.getString('kullanici', true);
  const user = await game().resolveRobloxUser(raw);
  if (!user) { await replyErr(interaction, `Roblox kullanıcısı bulunamadı: \`${raw}\``); return null; }
  return user;
}

const userLine = (u) => `[${u.name}](${game().profileUrl(u.id)}) (\`${u.id}\`)`;
const MAIN_GROUP = () => require('../config/tmtSubServers').MAIN_TMT_ROBLOX_GROUP_ID;

const HANDLERS = {
  async ping(i) {
    const t0 = Date.now();
    const rbx = await require('axios').get('https://users.roblox.com/v1/users/1', { timeout: 5000 }).then(() => `${Date.now() - t0} ms`).catch(() => 'erişilemedi');
    const oc = process.env.ROBLOX_OPEN_CLOUD_API_KEY && process.env.ROBLOX_UNIVERSE_ID ? 'yapılandırılmış' : '⚠️ eksik (ROBLOX_OPEN_CLOUD_API_KEY / ROBLOX_UNIVERSE_ID)';
    return reply(i, '🏓 Pong', `**Discord WS:** ${i.client.ws.ping} ms\n**Roblox API:** ${rbx}\n**Open Cloud:** ${oc}`);
  },

  async yenile(i) {
    if (!(await mod.canGlobalModerate(i.client, i.user.id))) return replyErr(i, 'Bu komut TMT ban yetkisi olanlara açıktır.');
    const lines = [];
    const rbxOk = await require('./robloxGroupManager').initializeRoblox().catch(() => false);
    lines.push(`**Roblox oturumu:** ${rbxOk ? '✅ açık' : '⚠️ açılamadı (TMTCOOKIE)'}`);
    const panel = await appeal().ensureAppealPanel(i.client).catch((e) => ({ ok: false, reason: e.message }));
    lines.push(`**Ban affı paneli:** ${panel.ok ? (panel.created ? '✅ yeniden gönderildi' : '✅ yerinde') : `⚠️ ${panel.reason}`}`);
    await mod.sweepExpired(i.client).catch(() => {});
    lines.push('**Süreli banlar:** ✅ tarandı');
    const missing = mod.getMissingTmtGuilds(i.client);
    lines.push(`**Sunucular:** ${TMT_ALL_SERVERS.length - missing.length}/${TMT_ALL_SERVERS.length}`);
    if (missing.length) lines.push(`**Bot eksik:**\n${missing.map((s) => `• ${s.name} (\`${s.guildId}\`)`).join('\n')}`);
    return reply(i, '🔄 TMT sistemi yenilendi', lines.join('\n'));
  },

  async 'aktiflik sorgu'(i) {
    const u = await needRobloxUser(i); if (!u) return;
    const p = await game().getPresence(u.id);
    return reply(i, '📡 Aktiflik', `${userLine(u)}\n**Durum:** ${p.label}${p.location ? `\n**Konum:** ${p.location}` : ''}${p.lastOnline ? `\n**Son görülme:** <t:${Math.floor(Date.parse(p.lastOnline) / 1000)}:R>` : ''}`);
  },

  async 'brans at'(i) {
    if (!(await canManageRanks(i))) return replyErr(i, 'Branş işlemleri için **Rolleri Yönet** yetkisi gerekir.');
    const u = await needRobloxUser(i); if (!u) return;
    const groupId = i.options.getInteger('grup', true);
    const r = await game().exile(groupId, u.id);
    if (r.skipped) return replyErr(i, `${u.name} zaten **${game().groupName(groupId)}** üyesi değil.`);
    const reason = i.options.getString('sebep') || 'Belirtilmedi';
    await logRank(i, `**Branştan atıldı:** ${userLine(u)}\n**Grup:** ${game().groupName(groupId)} (eski: ${r.before.role})\n**Sebep:** ${reason}`);
    return replyOk(i, 'Branştan atıldı', `${userLine(u)} **${game().groupName(groupId)}** grubundan atıldı.\n**Eski rütbe:** ${r.before.role}\n**Sebep:** ${reason}`);
  },

  async 'brans istek'(i) {
    const groupId = i.options.getInteger('grup', true);
    const raw = i.options.getString('kullanici');
    if (!raw) {
      const list = await game().listJoinRequests(groupId, 25);
      if (!list.length) return reply(i, `📥 ${game().groupName(groupId)} — İstekler`, 'Bekleyen katılım isteği yok.');
      return reply(i, `📥 ${game().groupName(groupId)} — İstekler (${list.length})`, list.map((r) => `• ${r.name} (\`${r.id}\`)${r.at ? ` — <t:${Math.floor(Date.parse(r.at) / 1000)}:R>` : ''}`).join('\n'));
    }
    if (!(await canManageRanks(i))) return replyErr(i, 'İstekleri sonuçlandırmak için **Rolleri Yönet** yetkisi gerekir.');
    const karar = i.options.getString('karar');
    if (!karar) return replyErr(i, 'Kullanıcı verdiysen `karar` (kabul/red) da seçmelisin.');
    const u = await needRobloxUser(i); if (!u) return;
    await game().handleJoinRequest(groupId, u.id, karar === 'kabul');
    await logRank(i, `**Katılım isteği ${karar === 'kabul' ? 'kabul edildi' : 'reddedildi'}:** ${userLine(u)} • ${game().groupName(groupId)}`);
    return replyOk(i, `İstek ${karar === 'kabul' ? 'kabul edildi' : 'reddedildi'}`, `${userLine(u)} • **${game().groupName(groupId)}**`);
  },

  async 'brans listele'(i) {
    const infos = await Promise.all(game().BRANCH_GROUPS.map((g) => game().getGroupInfo(g.id).catch(() => ({ id: g.id, name: g.name, members: null }))));
    return reply(i, '🎖️ TMT Branşları', infos.map((g) => `• **${g.name}** — ${g.members ?? '?'} üye • [grup](https://www.roblox.com/groups/${g.id})`).join('\n'));
  },

  async 'brans rutbe'(i) {
    const u = await needRobloxUser(i); if (!u) return;
    const only = i.options.getInteger('grup');
    const groups = await game().getUserGroups(u.id);
    const branchIds = new Set(game().BRANCH_GROUPS.map((g) => g.id));
    const rows = groups.filter((g) => (only ? g.id === only : branchIds.has(g.id)));
    return reply(i, '🎖️ Branş Rütbeleri', `${userLine(u)}\n\n${rows.length ? rows.map((g) => `• **${g.name}** — ${g.role} (${g.rank})`).join('\n') : 'Hiçbir branş grubunda değil.'}`);
  },

  async 'branslar at'(i) {
    if (!(await canManageRanks(i))) return replyErr(i, 'Branş işlemleri için **Rolleri Yönet** yetkisi gerekir.');
    const u = await needRobloxUser(i); if (!u) return;
    const reason = i.options.getString('sebep') || 'Belirtilmedi';
    const results = await Promise.all(game().BRANCH_GROUPS.map((g) => game().exile(g.id, u.id)
      .then((r) => (r.skipped ? null : `✅ ${g.name} (${r.before.role})`))
      .catch((e) => `⚠️ ${g.name}: ${e.message}`)));
    const done = results.filter(Boolean);
    if (!done.length) return reply(i, 'Branşlar', `${userLine(u)} hiçbir branş grubunda değil.`);
    await logRank(i, `**Tüm branşlardan atıldı:** ${userLine(u)}\n${done.join('\n')}\n**Sebep:** ${reason}`);
    return replyOk(i, 'Tüm branşlardan atıldı', `${userLine(u)}\n${done.join('\n')}\n**Sebep:** ${reason}`);
  },

  async 'gamepass sorgu'(i) {
    const u = await needRobloxUser(i); if (!u) return;
    const id = i.options.getInteger('gamepass_id', true);
    const [owns, info] = await Promise.all([game().ownsGamepass(u.id, id), game().getGamepassInfo(id)]);
    return reply(i, '🎟️ Gamepass Sorgu', `${userLine(u)}\n**Gamepass:** ${info.name} (\`${id}\`)\n**Sahip mi:** ${owns ? '✅ Evet' : '❌ Hayır'}`);
  },

  async 'grup listele'(i) {
    const u = await needRobloxUser(i); if (!u) return;
    const all = i.options.getBoolean('tumu');
    const tmtIds = new Set(game().TMT_ROBLOX_GROUPS.map((g) => g.id));
    const groups = (await game().getUserGroups(u.id)).filter((g) => all || tmtIds.has(g.id) || /\bTMT\b/i.test(g.name));
    return reply(i, `👥 Gruplar (${groups.length})`, `${userLine(u)}\n\n${groups.length ? groups.slice(0, 40).map((g) => `• **${g.name}** — ${g.role} (${g.rank})`).join('\n') : 'Listelenecek grup yok.'}`);
  },

  async 'oyun yasakla'(i) {
    const u = await needRobloxUser(i); if (!u) return;
    const sureRaw = i.options.getString('sure', true).trim();
    const permanent = /^(kal[ıi]c[ıi]|perma?|sinirsiz|sınırsız|0)$/i.test(sureRaw);
    const durationMs = permanent ? null : mod.parseDuration(sureRaw);
    if (!permanent && !durationMs) return replyErr(i, 'Geçersiz süre. Örnek: `7g`, `12sa`, `1ay` ya da `kalici`.');
    const { url, req } = await game().createGameBanRequest(i, {
      robloxUser: u, durationMs, reason: i.options.getString('sebep', true), displayReason: i.options.getString('oyuncu_mesaji'),
    });
    return replyOk(i, `Oyun yasağı isteği #${req.no} oluşturuldu`, `${userLine(u)} • **${mod.formatDuration(durationMs)}**\nİstek onay kanalına gönderildi; bir yetkili onaylayınca uygulanacak.\n${url}`);
  },

  async 'oyun yasak-durum'(i) {
    const u = await needRobloxUser(i); if (!u) return;
    const r = await game().getGameRestriction(u.id);
    return reply(i, '🎮 Oyun Yasağı Durumu', `${userLine(u)}\n\n${game().describeRestriction(r)}`, r.active ? 0xef4444 : 0x22c55e);
  },

  async 'oyun yasak-gecmis'(i) {
    const u = await needRobloxUser(i); if (!u) return;
    const logs = await game().listGameRestrictionLogs(u.id, 10);
    if (!logs.length) return reply(i, '📜 Oyun Yasağı Geçmişi', `${userLine(u)}\n\nKayıt yok.`);
    const lines = logs.map((l) => {
      const when = l.createTime ? `<t:${Math.floor(Date.parse(l.createTime) / 1000)}:d>` : '-';
      const dur = l.duration ? mod.formatDuration(parseFloat(l.duration) * 1000) : (l.active ? 'Kalıcı' : '—');
      return `• ${when} — ${l.active ? '⛔ Yasak' : '✅ Kaldırma'} • ${dur}${l.privateReason ? ` — ${String(l.privateReason).slice(0, 120)}` : ''}`;
    });
    return reply(i, '📜 Oyun Yasağı Geçmişi', `${userLine(u)}\n\n${lines.join('\n')}`);
  },

  async 'oyun yasak-kaldir'(i) {
    if (!(await game().canApproveGameBan(i))) return replyErr(i, 'Oyun yasağı kaldırma yetkin yok.');
    const u = await needRobloxUser(i); if (!u) return;
    const current = await game().getGameRestriction(u.id);
    if (!current.active) return replyErr(i, `${u.name} için aktif oyun yasağı yok.`);
    await game().setGameRestriction(u.id, { active: false });
    const reason = i.options.getString('sebep') || 'Belirtilmedi';
    await logRank(i, `**Oyun yasağı kaldırıldı:** ${userLine(u)}\n**Sebep:** ${reason}`);
    return replyOk(i, 'Oyun yasağı kaldırıldı', `${userLine(u)}\n**Sebep:** ${reason}`);
  },

  async 'rutbe degistir'(i) {
    if (!(await canManageRanks(i))) return replyErr(i, 'Rütbe işlemleri için **Rolleri Yönet** yetkisi gerekir.');
    const u = await needRobloxUser(i); if (!u) return;
    const groupId = i.options.getInteger('grup') || MAIN_GROUP();
    const r = await game().setRank(groupId, u.id, i.options.getString('rutbe', true));
    await logRank(i, `**Rütbe değişti:** ${userLine(u)} • ${game().groupName(groupId)}\n${r.before.role} → **${r.after.role}**`);
    return replyOk(i, 'Rütbe değiştirildi', `${userLine(u)} • **${game().groupName(groupId)}**\n${r.before.role} (${r.before.rank}) → **${r.after.role}** (${r.after.rank})`);
  },

  async 'rutbe sorgu'(i) {
    const u = await needRobloxUser(i); if (!u) return;
    const groupId = i.options.getInteger('grup') || MAIN_GROUP();
    const r = await game().getRank(groupId, u.id);
    return reply(i, '🎖️ Rütbe', `${userLine(u)} • **${game().groupName(groupId)}**\n${r.rank ? `**${r.role}** (${r.rank})` : 'Grubun üyesi değil.'}`);
  },

  async 'rutbe terfi'(i) { return shift(i, +1); },
  async 'rutbe tenzil'(i) { return shift(i, -1); },

  async 'yasak sorgu'(i) {
    const user = i.options.getUser('kisi', true);
    const [bans, history] = await Promise.all([mod.findTmtBans(i.client, user.id), Promise.resolve(mod.getUserCases(user.id))]);
    const banLines = bans.length ? bans.map((b) => `• **${b.guild.name}** — ${String(b.ban.reason || 'Sebep yok').slice(0, 100)}`).join('\n') : 'Hiçbir TMT sunucusunda banlı değil.';
    const caseLines = history.length ? history.slice(0, 10).map((c) => `• #${c.caseNo} \`${c.kind}\`${c.active ? ' • aktif' : ''} <t:${Math.floor(c.at / 1000)}:d> — ${String(c.reason || '').slice(0, 80)}`).join('\n') : 'Kayıt yok.';
    return reply(i, `🔎 TMT Yasak Sorgu — ${user.tag}`, `**Discord banları (${bans.length}):**\n${banLines}\n\n**Sicil (${history.length}):**\n${caseLines}`, bans.length ? 0xef4444 : 0x22c55e);
  },

  async 'yasak sifirla'(i) {
    const main = i.client.guilds.cache.get(TMT_MAIN_GUILD_ID);
    const member = main && await main.members.fetch(i.user.id).catch(() => null);
    if (!member?.permissions.has(PermissionFlagsBits.Administrator)) return replyErr(i, 'Bu komut için Ana TMT sunucusunda **Yönetici** yetkisi gerekir.');
    const user = i.options.getUser('kisi', true);
    const n = mod.closeCases({ userId: user.id, active: true }, { resetBy: i.user.id });
    return replyOk(i, 'Sicil sıfırlandı', `<@${user.id}> için **${n}** aktif kayıt pasife alındı. (Discord banları değişmedi; kaldırmak için \`e!tmtunban\` kullanın.)`);
  },
};

// /tmt madalya ver | liste (oyuna Open Cloud ile gider)
Object.assign(HANDLERS, require('./tmtMadalyaService').buildHandlers({ reply, replyOk, replyErr, card, game, userLine }));
// /tmt kariyer bak | ekle | siralama (XP, Para, Kariyer + İdari Kurul entegrasyonu)
Object.assign(HANDLERS, require('./tmtKariyerService').buildHandlers({ reply, replyOk, replyErr, card, game, userLine }));
// /tmt kurmay durum | brifing | aktif | sessiz (Sıfır-spam Eko AI Kurmay — V0.5 bekleme modunda başlar)
Object.assign(HANDLERS, require('./tmtCommandAIService').buildHandlers({ replyOk, replyErr }));
// /tmt ittifak panel (Foreign Affairs ittifak duvarı yönetimi)
Object.assign(HANDLERS, require('./tmtIttifakService').buildHandlers({ reply, replyOk, replyErr, card }));

async function shift(i, dir) {
  if (!(await canManageRanks(i))) return replyErr(i, 'Rütbe işlemleri için **Rolleri Yönet** yetkisi gerekir.');
  const u = await needRobloxUser(i); if (!u) return;
  const groupId = i.options.getInteger('grup') || MAIN_GROUP();
  const r = await game().shiftRank(groupId, u.id, dir);
  const verb = dir > 0 ? 'Terfi' : 'Tenzil';
  await logRank(i, `**${verb}:** ${userLine(u)} • ${game().groupName(groupId)}\n${r.before.role} → **${r.after.role}**`);
  return replyOk(i, `${verb} edildi`, `${userLine(u)} • **${game().groupName(groupId)}**\n${r.before.role} (${r.before.rank}) → **${r.after.role}** (${r.after.rank})`);
}

async function handleSlash(interaction) {
  await ack(interaction);
  if (!interaction.guild || !isTmtGuild(interaction.guild.id)) {
    return replyErr(interaction, '`/tmt` komutları yalnızca TMT sunucularında kullanılabilir.');
  }
  const group = interaction.options.getSubcommandGroup(false);
  const sub = interaction.options.getSubcommand();
  const key = group ? `${group} ${sub}` : sub;
  const fn = HANDLERS[key];
  if (!fn) return replyErr(interaction, `Bilinmeyen alt komut: \`${key}\``);
  try {
    await fn(interaction);
  } catch (err) {
    console.error(`[TMT /tmt ${key}]`, err);
    await replyErr(interaction, err.message || 'Beklenmeyen hata').catch(() => {});
  }
}

// ─── Bileşenler, mesajlar, başlangıç ─────────────────────────────────────────

async function handleComponent(interaction) {
  try {
    if (await require('./tmtIttifakService').handleComponent(interaction)) return true;
    if (await require('./tmtCommandAIService').handleComponent(interaction)) return true;
    if (await require('./tmtAbuseWatchGuard').handleComponent(interaction)) return true;
    if (await require('./tmtFaTicketService').handleComponent(interaction)) return true;
    if (await handleBugFixFeedback(interaction)) return true;
    if (await handleV05Feedback(interaction)) return true;
    if (await handleTmtOathButton(interaction)) return true;
    if (await appeal().handleAppealComponent(interaction)) return true;
    if (await game().handleGameBanComponent(interaction)) return true;
  } catch (err) {
    console.error('[TMT component]', interaction.customId, err);
    const msg = { content: `❌ Hata: ${err.message}`, flags: 64 };
    if (interaction.deferred || interaction.replied) await interaction.editReply(msg).catch(() => {});
    else await interaction.reply(msg).catch(() => {});
    return true;
  }
  return false;
}

async function handleBugFixFeedback(interaction) {
  if (!interaction.isButton()) return false;
  const cid = String(interaction.customId || '');
  if (!cid.startsWith('tmtx_b_bugfix_') && !cid.startsWith('tmtx_b_bugstay_')) return false;

  const fixed = cid.startsWith('tmtx_b_bugfix_');
  const parts = cid.replace(/^tmtx_b_bug(fix|stay)_/, '').split('_');
  const msgId = parts[0];
  const idxTag = parts[1] ? `#${parts[1]} ` : '';
  const bugChannelId = '1579259781468786911';

  await interaction.deferUpdate().catch(() => {});
  let deleted = false;
  if (fixed) {
    try {
      const ch = await interaction.client.channels.fetch(bugChannelId).catch(() => null);
      const m = ch && await ch.messages.fetch(msgId).catch(() => null);
      if (m) { await m.delete(); deleted = true; }
    } catch (_) {}
  } else {
    try {
      const ch = await interaction.client.channels.fetch(bugChannelId).catch(() => null);
      if (ch) {
        await ch.send({
          content: `🔁 <@${interaction.user.id}> **V.0.5** sonrası bildirdiği hata/önerinin **yapılmadığını / hâlâ devam ettiğini** işaretledi (Mesaj: https://discord.com/channels/1546319697526390806/${bugChannelId}/${msgId}).`,
          allowedMentions: { parse: [] },
        }).catch(() => {});
      }
    } catch (_) {}
  }

  // Çok satırlı DM'lerde yalnızca tıklanan maddenin satırını kilitle, diğer butonları ve V.0.5 yorum butonunu koru
  const { ActionRowBuilder, ButtonBuilder, ButtonStyle } = require('discord.js');
  const oldRows = interaction.message?.components || [];
  if (oldRows.length > 1) {
    const newRows = oldRows.map((row) => {
      const rawComps = row.components || [];
      const hit = rawComps.some((c) => {
        const id = c.customId || c.data?.custom_id || '';
        return id.startsWith(`tmtx_b_bugfix_${msgId}`) || id.startsWith(`tmtx_b_bugstay_${msgId}`);
      });
      if (hit) {
        return new ActionRowBuilder().addComponents(
          new ButtonBuilder()
            .setCustomId(`tmtx_b_bugdone_${msgId}`)
            .setLabel(fixed ? `✅ ${idxTag}Yapıldı — Silindi` : `🔁 ${idxTag}Hâlâ Var Olarak İletildi`)
            .setStyle(fixed ? ButtonStyle.Success : ButtonStyle.Secondary)
            .setDisabled(true),
        );
      }
      return ActionRowBuilder.from(row);
    });
    await interaction.editReply({ components: newRows }).catch(() => {});
    await interaction.followUp({
      content: fixed
        ? (deleted
          ? `✅ **Harika!** ${idxTag}mesajın \`#oyun-öneri-hata\` kanalından silindi. Teşekkürler! :)`
          : `✅ **Teşekkürler!** ${idxTag}bildiriminin çözüldüğü kaydedildi (mesaj zaten temizlenmiş). :)`)
        : `🔧 **Bilgi alındı!** ${idxTag}bildiriminin V.0.5'te hâlâ devam ettiği geliştirici ekibine iletildi.`,
    }).catch(() => {});
  } else {
    await interaction.editReply({
      content: fixed
        ? (deleted
          ? '✅ **Harika!** Bildirdiğin hata/öneri mesajı `#oyun-öneri-hata` kanalından silindi. Geri bildirimin için teşekkürler! :)'
          : '✅ **Teşekkürler!** Bildiriminin çözüldüğü kaydedildi (mesaj zaten temizlenmiş). :)')
        : '🔧 **Bilgi alındı!** Bildiriminin V.0.5\'te hâlâ devam ettiği geliştirici ekibine iletildi, en kısa sürede tekrar incelenecek.',
      embeds: [],
      components: [],
    }).catch(() => {});
  }
  return true;
}

async function handleV05Feedback(interaction) {
  const cid = String(interaction.customId || '');
  const bugChannelId = '1579259781468786911';

  if (interaction.isButton() && cid.startsWith('tmtx_b_v05fb')) {
    const { ModalBuilder, ActionRowBuilder, TextInputBuilder, TextInputStyle } = require('discord.js');
    const modal = new ModalBuilder()
      .setCustomId('tmtx_m_v05fb')
      .setTitle('❄️ TMT V.0.5 Yorum & Geri Bildirim')
      .addComponents(
        new ActionRowBuilder().addComponents(
          new TextInputBuilder()
            .setCustomId('v05_yorum')
            .setLabel('V.0.5’e girdin mi? Genel yorumun nedir?')
            .setStyle(TextInputStyle.Paragraph)
            .setPlaceholder('Örn: Girdim, yeni harita ve kış teması çok güzel ama...')
            .setRequired(true)
            .setMaxLength(800),
        ),
        new ActionRowBuilder().addComponents(
          new TextInputBuilder()
            .setCustomId('v05_hatalar')
            .setLabel('V.0.5’te gördüğün yeni hatalar (varsa)')
            .setStyle(TextInputStyle.Paragraph)
            .setPlaceholder('Örn: Şu kapı açılmıyor, mobilde şu buton görünmüyor...')
            .setRequired(false)
            .setMaxLength(800),
        ),
        new ActionRowBuilder().addComponents(
          new TextInputBuilder()
            .setCustomId('v05_degisiklik')
            .setLabel('Yapılması veya silinmesi gerekenler (varsa)')
            .setStyle(TextInputStyle.Paragraph)
            .setPlaceholder('Örn: Şu özellik eklensin, şu şey kaldırılsın/düzeltilsin...')
            .setRequired(false)
            .setMaxLength(800),
        ),
      );
    await interaction.showModal(modal);
    return true;
  }

  if (interaction.isModalSubmit() && cid === 'tmtx_m_v05fb') {
    await interaction.deferReply({ flags: 64 }).catch(() => {});
    const yorum = (interaction.fields.getTextInputValue('v05_yorum') || '').trim();
    const hatalar = (interaction.fields.getTextInputValue('v05_hatalar') || '').trim();
    const degisiklik = (interaction.fields.getTextInputValue('v05_degisiklik') || '').trim();

    const blocks = [
      C.text(`## ❄️ TMT V.0.5 Oyuncu Geri Bildirimi\n-# Gönderen: <@${interaction.user.id}> (\`${interaction.user.username}\`)`),
      C.separator(true),
      C.text(`**💬 V.0.5 Yorumu:**\n${yorum}`),
    ];
    if (hatalar) blocks.push(C.text(`**🐛 Görülen Hatalar:**\n${hatalar}`));
    if (degisiklik) blocks.push(C.text(`**🛠️ Yapılması / Silinmesi Gerekenler:**\n${degisiklik}`));

    try {
      const ch = await interaction.client.channels.fetch(bugChannelId).catch(() => null);
      if (ch) {
        await ch.send({
          flags: C.FLAGS,
          components: [C.container(blocks)],
          allowedMentions: { parse: [] },
        });
      }
    } catch (_) {}

    await interaction.editReply({
      content: '✅ **TMT V.0.5 geri bildirimin `#oyun-öneri-hata` kanalına ve geliştirici ekibine iletildi!** Katkın için çok teşekkürler! 🫡🇹🇷',
    }).catch(() => {});
    return true;
  }

  return false;
}

async function handleTmtOathButton(interaction) {
  if (!interaction.isButton()) return false;
  const cid = String(interaction.customId || '');
  if (!cid.startsWith('tmtx_b_soz_')) return false;

  const tag = cid.slice('tmtx_b_soz_'.length) || 'genel';
  await interaction.deferUpdate().catch(() => {});

  const { ActionRowBuilder, ButtonBuilder, ButtonStyle } = require('discord.js');
  const doneRow = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(`tmtx_b_soz_ok_${tag}`)
      .setLabel('✅ Söz Verildi — TMT Ailesi Omuz Omuza 🫡')
      .setStyle(ButtonStyle.Success)
      .setDisabled(true),
  );

  await interaction.editReply({ components: [doneRow] }).catch(() => {});
  await interaction.followUp({
    content: '🫡 **Sözün kaydedildi ve Eko Paşa’ya iletildi!**\nAktif kalıp TMT’nin zor anında omuz omuza durduğun için çok teşekkürler — birlikte çok daha güçlüyüz! 🇹🇷',
  }).catch(() => {});

  const who = `<@${interaction.user.id}> (\`${interaction.user.username}\`)`;
  const note = `🤝 **TMT Bağlılık & Aktiflik Sözü Verildi!**\n• **Personel:** ${who}\n• **Alan:** \`${tag}\`\n• **Mesaj:** Aktif kalacağına ve TMT’nin zor anında yanında olacağına söz verdi. 🫡`;

  try {
    const eko = await interaction.client.users.fetch('1031620522406072350').catch(() => null);
    if (eko) await eko.send({ content: note }).catch(() => {});
  } catch (_) {}
  try {
    const ch = await interaction.client.channels.fetch('1579259673536897166').catch(() => null);
    if (ch) await ch.send({ content: note, allowedMentions: { parse: [] } }).catch(() => {});
  } catch (_) {}

  return true;
}

function handleMessage(message) {
  require('./tmtMadalyaService').trackMessage(message); // oyundaki Kariyer > Profil aktifliği
  require('./tmtKariyerService').trackIdariReport(message); // İdari Kurul raporlarından sessiz XP/Para/Kariyer ödülü
  return mod.handleTmtPrefixMessage(message);
}

function init(client) {
  mod.startSweep(client);
  require('./tmtMadalyaService').init();
  require('./tmtAbuseWatchGuard').init(client);
  require('./tmtFaTicketService').init(client);
  require('./tmtCommandAIService').init(client);
  mod.sweepExpired(client).catch(() => {});
  const missing = mod.getMissingTmtGuilds(client);
  if (missing.length) {
    console.warn(`⚠️ [TMT] Bot ${missing.length}/${TMT_ALL_SERVERS.length} TMT sunucusunda YOK: ${missing.map((s) => `${s.name} (${s.guildId})`).join(', ')}`);
  } else {
    console.log(`✅ [TMT] Bot ${TMT_ALL_SERVERS.length} TMT sunucusunun hepsinde.`);
  }
  appeal().ensureAppealPanel(client).catch((e) => console.warn('[TMT Appeal] panel:', e.message));
  require('./banAppeal').repairSelfApprovals(client).catch((e) => console.warn('[banAppeal] onarım:', e.message));
  // Ban affı sunucusuna sonradan eklenirse paneli hemen kur
  client.on('guildCreate', (guild) => {
    if (guild.id === require('../config/tmtSubServers').TMT_BAN_APPEAL_GUILD_ID) {
      appeal().ensureAppealPanel(client).catch(() => {});
    }
  });
  // As.İz. şefinin atadığı Ban Affı Yetkilileri sunucuya katıldığında rollerini otomatik ver
  client.on('guildMemberAdd', (member) => {
    if (member?.guild?.id === require('../config/tmtSubServers').TMT_BAN_APPEAL_GUILD_ID) {
      appeal().onBanAppealMemberJoin(member).catch(() => {});
    }
  });
}

module.exports = {
  buildSlashCommand,
  handleSlash,
  handleComponent,
  handleMessage,
  init,
  _HANDLERS: HANDLERS,
};
