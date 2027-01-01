'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const discord = require('discord.js');

// index.js ile aynı sıra: embedsToV2 → disableEveryone → etkileşim yaması
require('../bot/patches/embedsToV2').install();
require('../bot/patches/disableEveryone')();
require('../bot/patches/interactionReplyPatch').install();
const { buildVerifyMethodPanel } = require('../bot/handlers/robloxInteractionHandler');

function make(Class) {
  const calls = [];
  const i = Object.create(Class.prototype);
  Object.assign(i, { id: '1', token: 't', deferred: false, replied: false, ephemeral: null, type: 3, user: { id: '42' } });
  Object.defineProperty(i, 'client', { value: { rest: { post: async (_r, o) => { calls.push(`callback${o.body.type}`); return {}; } }, options: {} } });
  i.webhook = {
    editMessage: async (id) => { calls.push(`edit ${id}`); return { id: 'm' }; },
    send: async () => { calls.push('followUp'); return { id: 'n' }; },
    fetchMessage: async () => ({ id: 'm' }), deleteMessage: async () => {},
  };
  return { i, calls };
}

for (const name of ['ButtonInteraction', 'StringSelectMenuInteraction', 'ModalSubmitInteraction']) {
  test(`${name}: önceden ertelenmiş etkileşimde reply hata vermez, bekleyen yanıtı doldurur`, async () => {
    const { i, calls } = make(discord[name]);
    await i.deferReply({ flags: 64 });
    await i.reply(buildVerifyMethodPanel(null));
    assert.deepEqual(calls, ['callback5', 'edit @original']);
  });
}

test('ertelenmemiş butonda reply tek istekle gider', async () => {
  const { i, calls } = make(discord.ButtonInteraction);
  await i.reply({ content: 'x', ephemeral: true });
  assert.deepEqual(calls, ['callback4']);
});

test('deferUpdate sonrası reply asıl paneli ezmez, ayrı mesaj gönderir', async () => {
  const { i, calls } = make(discord.ButtonInteraction);
  await i.deferUpdate();
  await i.reply({ content: 'x' });
  assert.deepEqual(calls, ['callback6', 'followUp']);
});
