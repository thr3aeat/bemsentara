'use strict';

const { describe, it, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { PermissionFlagsBits, PermissionsBitField } = require('discord.js');

// Bellek içi Store: gerçek data/store.json'a dokunulmaz
const data = {};
function col(name) {
  const rows = (data[name] = data[name] || []);
  const match = (r, q) => Object.entries(q).every(([k, v]) => String(r[k]) === String(v));
  return {
    create(d) { const r = { _id: String(rows.length + 1), ...d }; r.save = () => {}; rows.push(r); return r; },
    findOne(q) { return rows.find((r) => match(r, q)) || null; },
    find(q) { return rows.filter((r) => match(r, q)); },
    update(q, u) { rows.filter((r) => match(r, q)).forEach((r) => Object.assign(r, u.$set)); },
  };
}
const storePath = require.resolve('../models/Store');
require.cache[storePath] = { id: storePath, filename: storePath, loaded: true, exports: {
  saveStoreNow() {}, appMeta: col('appMeta'), collections: new Proxy({}, { get: (_, n) => col(String(n)) }),
} };

const cfg = require('../bot/config/tmtSubServers');
const appeal = require('../bot/services/banAppeal');
const ticket = require('../bot/services/tmtBanAppealService');

const MAIN = cfg.TMT_MAIN_GUILD_ID, AF = cfg.TMT_BAN_APPEAL_GUILD_ID;
const BANLI = '111111111111111111', YETKILI = '222222222222222222', BASKA = '333333333333333333';
const bans = new Set();       // `${guild}:${user}`
const actions = [];

function channel(id, name, isPublic, guild) {
  const c = { id, name, guild, sent: [], isTextBased: () => true,
    permissionsFor: () => new PermissionsBitField(isPublic ? PermissionFlagsBits.ViewChannel : 0n),
    async send(p) { c.sent.push(p); return { id: `m${c.sent.length}` }; },
    messages: { fetch: async () => new Map() } };
  return c;
}
function guild(id, extra = {}) {
  const g = { id, name: id, ownerId: '9', roles: { everyone: { id }, fetch: async () => new Map() },
    members: { fetch: async (u) => { if (id === MAIN && u === YETKILI) return { permissions: new PermissionsBitField(PermissionFlagsBits.BanMembers), roles: { cache: new Map() } }; throw new Error('yok'); } },
    bans: {
      fetch: async (o) => { const u = o.user || o; if (bans.has(`${id}:${u}`)) return { reason: '' }; throw new Error('yok'); },
      remove: async (u) => { if (!bans.delete(`${id}:${u}`)) { const e = new Error('Unknown Ban'); e.code = 10026; throw e; } actions.push(['unban', id, u]); },
      create: async (u) => { bans.add(`${id}:${u}`); actions.push(['ban', id, u]); },
    },
    fetchAuditLogs: async () => ({ entries: new Map() }), ...extra };
  return g;
}
let guilds, client, panel;
beforeEach(() => {
  bans.clear(); actions.length = 0;
  for (const k of Object.keys(data)) data[k].length = 0;
  const af = guild(AF);
  panel = channel('panel', 'ban-affı-talebi', true, af);
  const list = new Map([['panel', panel]]);
  af.channels = { cache: list, fetch: async () => list, create: async (o) => { const c = channel('ozel', o.name, false, af); c.options = o; list.set('ozel', c); return c; } };
  guilds = new Map([[MAIN, guild(MAIN)], [AF, af]]);
  client = { user: { id: '5' }, guilds: { cache: guilds, fetch: async (id) => guilds.get(id) },
    channels: { fetch: async (id) => af.channels.cache.get(id) },
    users: { fetch: async (id) => ({ id, tag: `tag${id[0]}`, send: async () => {} }) } };
});
function press(userId, customId) {
  const replies = [];
  return { replies, customId, client, guildId: AF, guild: guilds.get(AF), user: { id: userId, tag: `tag${userId[0]}` },
    // af sunucusunda yetkili rolü VAR: hatanın olduğu durum
    member: { permissions: new PermissionsBitField(PermissionFlagsBits.BanMembers), roles: { cache: new Map() } },
    async reply(p) { replies.push(p.content); }, async editReply(p) { replies.push(p.content || p); }, async followUp() {},
    async deferUpdate() {}, async deferReply() { this.deferred = true; }, async showModal() { replies.push('modal'); }, message: { embeds: [], edit: async () => {} } };
}

describe('Ban affı: kimse kendi affını onaylayamaz', () => {
  it('DM itirazı: başvuran, af sunucusunda ban yetkisi olsa da kabul/red/soru yapamaz', async () => {
    bans.add(`${MAIN}:${BANLI}`);
    for (const b of ['accept', 'reject', 'ask', 'logs', 'dm']) {
      const i = press(BANLI, `appeal_${b}_${BANLI}_${MAIN}`);
      await appeal.handleAppealDecisionButton(i, client);
      assert.match(i.replies[0], /Kendi itirazın/);
    }
    assert.ok(bans.has(`${MAIN}:${BANLI}`));
  });

  it('DM itirazı: başka bir yasaklı / Ana TMT yetkisi olmayan kişi onaylayamaz, gerçek yetkili onaylar', async () => {
    bans.add(`${MAIN}:${BANLI}`);
    const i = press(BASKA, `appeal_accept_${BANLI}_${MAIN}`);
    await appeal.handleAppealDecisionButton(i, client);
    assert.match(i.replies[0], /Ana TMT/);
    assert.ok(bans.has(`${MAIN}:${BANLI}`));
    await appeal.handleAppealDecisionButton(press(YETKILI, `appeal_accept_${BANLI}_${MAIN}`), client);
    assert.equal(bans.has(`${MAIN}:${BANLI}`), false);
  });

  it('Ticket: başvuran kendi talebini onaylayamaz, yetkili onaylar', async () => {
    bans.add(`${MAIN}:${BANLI}`);
    const a = col('tmtAppeals').create({ no: 1, userId: BANLI, status: 'pending', channelId: 'x', at: Date.now(), roblox: 'a', banReason: 'b', why: 'c' });
    await ticket.handleAppealComponent(press(BANLI, `tmtx_b_appeal_ok_${a._id}`));
    assert.equal(a.status, 'pending');
    assert.ok(bans.has(`${MAIN}:${BANLI}`));
    // Ana TMT yetkilisi bile olsa kendi talebine dokunamaz
    const b = col('tmtAppeals').create({ no: 2, userId: YETKILI, status: 'pending', channelId: 'x', at: Date.now() });
    const i = press(YETKILI, `tmtx_b_appeal_ok_${b._id}`);
    await ticket.handleAppealComponent(i);
    assert.equal(b.status, 'pending');
    assert.match(i.replies.join(), /Kendi ban affı/);
  });
});

describe('Env yetkili rolü', () => {
  it('rolü olsa da Ana TMT\'de yasaklıysa başkasının talebini onaylayamaz, yasaklı değilse onaylar', async () => {
    process.env.TMT_APPEAL_STAFF_ROLE_IDS = '77';
    try {
      bans.add(`${MAIN}:${BASKA}`);
      const a = col('tmtAppeals').create({ no: 9, userId: BANLI, status: 'pending', channelId: 'x', at: Date.now(), roblox: 'a', banReason: 'b', why: 'c' });
      const bas = () => { const i = press(BASKA, `tmtx_b_appeal_ok_${a._id}`); i.member.roles.cache.set('77', {}); return ticket.handleAppealComponent(i); };
      await bas();
      assert.equal(a.status, 'pending');
      bans.delete(`${MAIN}:${BASKA}`);
      await bas();
      assert.notEqual(a.status, 'pending');
    } finally { delete process.env.TMT_APPEAL_STAFF_ROLE_IDS; }
  });
});

describe('Ban affı: itiraz herkese açık kanala düşmez', () => {
  it('kayıtlı kanal herkese açık panel kanalıysa kullanılmaz, özel kanal açılır', async () => {
    col('appMeta').create({ key: 'tmtAppealChannel', channelId: 'panel' });
    const ch = await appeal.getTmtAppealChannel(client);
    assert.equal(ch.id, 'ozel');
    assert.ok(ch.options.permissionOverwrites.some((o) => o.id === AF && o.deny.includes(PermissionFlagsBits.ViewChannel)));
    assert.equal(col('appMeta').findOne({ key: 'tmtAppealChannel' }).channelId, 'ozel');
  });

  it('yetkisiz bir rolün görebildiği kanal da özel sayılmaz', async () => {
    const af = guilds.get(AF);
    af.roles.cache = new Map([['uye', { id: 'uye', managed: false, permissions: new PermissionsBitField(0n) }]]);
    panel.permissionsFor = (r) => new PermissionsBitField(r.id === 'uye' ? PermissionFlagsBits.ViewChannel : 0n);
    col('appMeta').create({ key: 'tmtAppealChannel', channelId: 'panel' });
    assert.equal((await appeal.getTmtAppealChannel(client)).id, 'ozel');
  });

  it('açık kanaldaki eski itirazlar özel kanala taşınır, panel mesajı kalır', async () => {
    const deleted = [];
    const msg = (id, customId) => ({ id, author: { id: '5' }, embeds: [], components: [{ components: [{ customId }] }], delete: async () => deleted.push(id) });
    panel.messages.fetch = async () => new Map([['1', msg('1', `appeal_accept_${BANLI}_${MAIN}`)], ['2', msg('2', 'tmtx_m_appeal_open')]]);
    assert.equal(await appeal.moveLeakedAppeals(client), 1);
    assert.deepEqual(deleted, ['1']);
  });
});

describe('Kendi affını onaylayanların yasağı geri konur', () => {
  it('yalnızca onaylayan = yasağı kalkan kişiyse yasaklar', async () => {
    const e = (targetId, reason, executorId = '5') => ({ targetId, reason, executorId });
    guilds.get(MAIN).fetchAuditLogs = async () => ({ entries: new Map([
      e(BANLI, 'İtiraz kabul edildi — Yetkili: tag1'),
      e(BASKA, 'İtiraz kabul edildi — Yetkili: tag2'),
      e(YETKILI, 'İtiraz kabul edildi — Yetkili: tag2'),
      e('444444444444444444', 'elle kaldırıldı', '7'),
      e('444444444444444444', 'İtiraz kabul edildi — Yetkili: tag4'),
      e('555555555555555555', '[TMTUNBAN] Ban affı talebi #3 onaylandı | Yetkili: tag5'),
    ].map((x, n) => [n, x])) });
    await appeal.rebanSelfApproved(client);
    assert.deepEqual(actions.map((a) => a[2]), [BANLI, '555555555555555555']);
  });

  it('denetim kaydı okunamasa da itiraz mesajındaki "Karar Veren" kullanılır', async () => {
    guilds.get(MAIN).fetchAuditLogs = async () => { throw new Error('Missing Permissions'); };
    const ch = await appeal.getTmtAppealChannel(client);
    const m = (id, by) => ({ author: { id: '5' }, embeds: [{ title: '✅ İTİRAZ KABUL EDİLDİ', fields: [
      { name: '👤 Kullanıcı', value: `tag${id[0]}\n\`${id}\`` }, { name: '🏠 Sunucu', value: `TMT\n\`${MAIN}\`` }, { name: '👮 Karar Veren', value: by }] }] });
    ch.messages.fetch = async () => new Map([['1', m(BANLI, 'tag1')], ['2', m(BASKA, 'tag2')]]);
    await appeal.rebanSelfApproved(client);
    assert.deepEqual(actions, [['ban', MAIN, BANLI]]);
  });
});
