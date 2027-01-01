'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { ChannelType, PermissionFlagsBits } = require('discord.js');
const { AKADEMI_GUILD_ID, bootstrapAkademi } = require('../bot/services/tmtAkademiSetupService');

test('Akademi kurulumu denetim ve tabur kanallarını @everyone\'a kapalı açar', async () => {
  const created = [];
  const sent = [];
  const channels = new Map([
    ['bilinmeyen-tur', null],
    ['arsiv', { id: 'arsiv', name: 'ARŞİV 2', type: ChannelType.GuildCategory }],
    ['eski', {
      id: 'eski', name: 'general-listesi', type: ChannelType.GuildText, parentId: 'arsiv',
      isTextBased: () => true,
      messages: { fetch: async () => new Map() },
      send: async () => { sent.push('ARSIV'); },
    }],
  ]);
  const guild = {
    id: AKADEMI_GUILD_ID,
    channels: {
      cache: channels,
      fetch: async () => channels,
      create: async (opts) => {
        const ch = {
          ...opts,
          id: `c${created.length}`,
          isTextBased: () => opts.type === ChannelType.GuildText,
          messages: { fetch: async () => new Map() },
          send: async () => { sent.push(opts.name); },
        };
        created.push(ch);
        return ch;
      },
    },
  };
  const client = { user: { id: 'bot' }, guilds: { cache: new Map([[AKADEMI_GUILD_ID, guild]]) } };

  const res = await bootstrapAkademi(client);
  assert.equal(res.ok, true);

  const cats = created.filter((c) => c.type === ChannelType.GuildCategory);
  assert.equal(cats.length, 3);
  for (const cat of cats) {
    const restricted = /DENETİM|TABUR/.test(cat.name);
    for (const ch of [cat, ...created.filter((c) => c.parent === cat.id)]) {
      const everyone = ch.permissionOverwrites?.find((o) => o.id === AKADEMI_GUILD_ID);
      const bot = ch.permissionOverwrites?.find((o) => o.id === 'bot');
      assert.equal(Boolean(everyone?.deny.includes(PermissionFlagsBits.ViewChannel)), restricted, ch.name);
      assert.equal(Boolean(bot?.allow.includes(PermissionFlagsBits.SendMessages)), restricted, ch.name);
    }
  }
  assert.equal(sent.length, created.length - cats.length);
  assert.ok(!sent.includes('ARSIV'), 'arşiv kanalına yazılmamalı');
  assert.ok(created.some((c) => c.name.includes('general-listesi')));
});
