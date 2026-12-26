'use strict';

const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { Client } = require('discord.js');
const { install } = require('../bot/patches/embedsToV2');
const { isStaleCopyMessage } = require('../bot/services/staleInstanceGuard');
const C = require('../bot/utils/componentsV2Factory');
const ban = require('../bot/ekoyildiz/commands/moderation').find((c) => c.name === 'ban');

describe('e! komut cevabı StaleInstanceGuard tarafından silinmez', () => {
  let restore;
  before(() => { restore = install(); });
  after(() => restore());

  it('message.reply ile giden renkli V2 kart accent olmadan gönderilir', async () => {
    const client = new Client({ intents: [] });
    client.user = client.users._add({ id: '900000000000000001', username: 'bot', bot: true });
    const guild = client.guilds._add({
      id: '900000000000000010', name: 'g', owner_id: '900000000000000009', roles: [], members: [], emojis: [], stickers: [],
      channels: [{ id: '900000000000000020', type: 0, name: 'k' }],
    });
    const channel = guild.channels.cache.first();
    const raw = (id, extra) => ({ id, channel_id: channel.id, guild_id: guild.id, author: { id: '900000000000000002', username: 'mod' }, content: '', embeds: [], components: [], attachments: [], mentions: [], mention_roles: [], timestamp: new Date().toISOString(), type: 0, ...extra });
    let body;
    client.rest.request = async (o) => { body = o.body; return raw('900000000000000031', { author: { id: client.user.id, username: 'bot' } }); };

    await channel.messages._add(raw('900000000000000030')).reply({ flags: C.FLAGS, components: [C.container(0x22c55e, [C.text('Ban uygulandı')])] });

    assert.ok(JSON.stringify(body.components).includes('Ban uygulandı'));
    assert.equal(isStaleCopyMessage({ author: { id: client.user.id }, flags: body.flags, components: body.components }, client.user.id), false);
  });
});

describe('e!ban hedefi', () => {
  const ID = '900000000000000004';
  const OTHER = '900000000000000003';
  const run = async (args, { member = null } = {}) => {
    const out = { banned: [], replies: [] };
    await ban.execute({
      author: { tag: 'mod' },
      mentions: { members: { first: () => ({ id: OTHER, bannable: true, user: { tag: 'x' }, ban: async () => out.banned.push(OTHER) }) } }, // yanıtlanan mesajın sahibi
      client: { users: { fetch: async (id) => ({ id, tag: 'hedef' }) } },
      guild: { members: { fetch: async () => { if (!member) throw new Error('Unknown Member'); return member; }, ban: async (id) => out.banned.push(id) } },
      reply: async (p) => out.replies.push(typeof p === 'string' ? p : p.content),
    }, args);
    return out;
  };

  it('sunucuda olmayan kişi ID veya etiketle yasaklanır', async () => {
    assert.deepEqual((await run([ID, 'spam'])).banned, [ID]);
    assert.deepEqual((await run([`<@${ID}>`])).banned, [ID]);
  });
  it('hedef yazılmazsa yanıtlanan mesajın sahibi yasaklanmaz', async () => {
    assert.deepEqual((await run([])).banned, []);
    assert.deepEqual((await run(['spam'])).banned, []);
  });
  it('botun yetkisi yetmeyen üye yasaklanmaz', async () => {
    assert.deepEqual((await run([ID], { member: { user: { id: ID }, bannable: false } })).banned, []);
  });
});
