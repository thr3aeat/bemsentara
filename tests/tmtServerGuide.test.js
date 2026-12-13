'use strict';

const { describe, it, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { ChannelType, Collection } = require('discord.js');

// Testler gerçek data/store.json dosyasına yazmasın
const records = [];
const storePath = require.resolve('../models/Store');
require.cache[storePath] = {
  id: storePath, filename: storePath, loaded: true,
  exports: {
    saveStoreNow() {},
    appMeta: {
      findOne: ({ key }) => {
        const r = records.find((x) => x.key === key);
        return r ? { ...r, save() { Object.assign(r, this); } } : null;
      },
      create: (doc) => records.push({ ...doc }),
    },
  },
};

const { TMT_SUB_SERVERS } = require('../bot/config/tmtSubServers');
const { buildServerGuidePayloads, resolveInvites, ensureTmtServerGuide } = require('../bot/services/tmtServerGuideService');

const KARA = TMT_SUB_SERVERS.find((s) => s.name === 'Kara Kuvvetleri');
const INZIBAT = TMT_SUB_SERVERS.find((s) => s.name === 'Askeri İnzibat');
const GIB = TMT_SUB_SERVERS.find((s) => s.name === 'Güvenlik İstihbaratı Başkanlığı');

const countComponents = (c) => 1 + (c.components || []).reduce((n, x) => n + countComponents(x), 0) + (c.accessory ? 1 : 0);

function fakeClient({ dead = new Set(), guilds = [], error = null } = {}) {
  return {
    user: { id: 'bot' },
    guilds: { cache: new Collection(guilds.map((g) => [g.id, g])) },
    async fetchInvite(url) {
      if (error) throw error;
      if (dead.has(url)) throw Object.assign(new Error('Invite is expired.'), { code: 50270 });
      const sub = TMT_SUB_SERVERS.find((s) => s.inviteUrl === url);
      return { guild: { id: sub ? sub.guildId : url.split('/').pop() } };
    },
  };
}

function fakeGuild(id, canInvite = true) {
  const guild = { id, created: 0, members: { me: {} }, channels: { cache: new Collection() } };
  guild.channels.cache.set('c', {
    type: ChannelType.GuildText,
    permissionsFor: () => ({ has: () => canInvite }),
    createInvite: async (o) => {
      assert.equal(o.maxAge, 0);
      guild.created++;
      return { url: `https://discord.gg/${id}` };
    },
  });
  return guild;
}

beforeEach(() => { records.length = 0; });

describe('TMT sunucu rehberi', () => {
  it('yalnızca ana branşları ve GİB dışındaki departmanları listeler', () => {
    const payloads = buildServerGuidePayloads({});
    assert.equal(payloads.length, 1);
    const json = payloads[0].components[0].toJSON();
    const text = JSON.stringify(json);
    for (const s of TMT_SUB_SERVERS) {
      const expected = ['brans', 'departman'].includes(s.category) && s !== GIB;
      assert.equal(text.includes(`**${s.name}**`), expected, s.name);
    }
    assert.ok(countComponents(json) <= 40, 'Discord mesaj başına en fazla 40 bileşen kabul eder');
  });

  it('geçerli davet link butonu olur, süresi dolan davet gösterilmez', async () => {
    const invites = await resolveInvites(fakeClient({ dead: new Set([KARA.inviteUrl]) }));
    assert.equal(invites[KARA.guildId], null);
    assert.equal(invites[INZIBAT.guildId], INZIBAT.inviteUrl);
    assert.ok(!(GIB.guildId in invites));
    const text = JSON.stringify(buildServerGuidePayloads(invites)[0].components[0].toJSON());
    assert.ok(text.includes(INZIBAT.inviteUrl));
    assert.ok(!text.includes(KARA.inviteUrl));
  });

  it('bot sunucudaysa kalıcı davet bir kez oluşturulur ve tekrar kullanılır', async () => {
    const guild = fakeGuild(KARA.guildId);
    const client = fakeClient({ guilds: [guild] });
    const first = await resolveInvites(client);
    const second = await resolveInvites(client);
    assert.equal(first[KARA.guildId], `https://discord.gg/${KARA.guildId}`);
    assert.equal(second[KARA.guildId], first[KARA.guildId]);
    assert.equal(guild.created, 1);
  });

  it('davet izni yoksa ya da Discord geçici hata verirse mevcut link korunur', async () => {
    const noPerm = await resolveInvites(fakeClient({ guilds: [fakeGuild(KARA.guildId, false)] }));
    assert.equal(noPerm[KARA.guildId], KARA.inviteUrl);
    const flaky = await resolveInvites(fakeClient({ error: Object.assign(new Error('503'), { status: 503 }) }));
    assert.equal(flaky[KARA.guildId], KARA.inviteUrl);
  });

  it('eski iki mesajlı rehberi silip tek mesaj gönderir, sonraki yenilemede düzenler', async () => {
    const messages = new Collection();
    let nextId = 1; let edits = 0;
    const add = (authorId) => {
      const id = String(nextId++);
      const m = { id, author: { id: authorId }, deletable: true, delete: async () => messages.delete(id), edit: async () => { edits++; } };
      messages.set(id, m);
      return m;
    };
    const old = [add('bot'), add('bot')];
    const human = add('insan');
    records.push({ key: 'tmtServerGuideV2_1579259701181284383', messageIds: old.map((m) => m.id) });
    const channel = {
      isTextBased: () => true,
      messages: { fetch: async (a) => (typeof a === 'string' ? messages.get(a) || Promise.reject(new Error('yok')) : new Collection(messages)) },
      send: async () => add('bot'),
    };
    const client = fakeClient();
    client.guilds.fetch = async () => ({ channels: { fetch: async () => channel } });

    const results = await Promise.all([ensureTmtServerGuide(client), ensureTmtServerGuide(client)]);
    assert.deepEqual(results, [true, true]);
    assert.equal(messages.size, 2);
    assert.ok(messages.has(human.id));
    assert.equal(edits, 1);
  });
});
