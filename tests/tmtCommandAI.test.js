'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { Collection, ChannelType } = require('discord.js');
const { collections } = require('../models/Store');
const { TMT_MAIN_GUILD_ID } = require('../bot/config/tmtSubServers');

require('../bot/services/aiService').chatWithAI = async () => '';
global.fetch = async () => ({ json: async () => ({ data: [{ playing: 5 }] }) });
const kurmay = require('../bot/services/tmtCommandAIService');

function makeClient(sent, { dmFails = false } = {}) {
  let n = 0;
  const waiting = () => {
    const id = String(1000 + ++n); // her kontrolde yeni bekleyen ticket
    const last = { author: { id: 'u', username: 'u', bot: false }, createdTimestamp: Date.now() - 6 * 3600e3 };
    return new Collection([[id, { id, name: `ticket-${id}`, type: ChannelType.GuildText, messages: { fetch: async () => new Collection([['m', last]]) } }]]);
  };
  const main = { id: TMT_MAIN_GUILD_ID, memberCount: 1, channels: { fetch: async () => waiting() }, members: { fetch: async () => null } };
  return {
    guilds: { cache: new Collection([[main.id, main]]) },
    channels: { fetch: async () => null },
    users: { fetch: async () => ({ send: async (m) => { if (dmFails) throw new Error('DM kapalı'); sent.push(m); return { id: 'x', channelId: 'c' }; } }) },
  };
}
const boards = (sent) => sent.filter((m) => /Kurmay Panosu/.test(m.embeds?.[0]?.data.title || ''));

test('günlük pano, aynı kontrolde ticket alarmı da çıksa bile günde bir kez gider', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2027-01-05T19:10:00Z') }); // 22:10 TSİ
  collections.tmtCommandAI.remove({});
  const failed = await kurmay.sendOrUpdateDailyCards(makeClient([], { dmFails: true }));
  assert.equal(failed.updated, 0);
  assert.equal(collections.tmtCommandAI.findOne({ id: 'main' }).lastDailyKey, '');

  const sent = [];
  const client = makeClient(sent);
  await kurmay.runPeriodicCheck(client);
  await kurmay.runPeriodicCheck(client);
  assert.equal(boards(sent).length, kurmay.COMMAND_OWNERS.length);
  // botun olmadığı branşlar "sessiz" sayılmaz
  assert.match(boards(sent)[0].embeds[0].data.fields[1].value, /Okunamadı/);
  assert.doesNotMatch(boards(sent)[0].embeds[0].data.fields[1].value, /Sessiz/);
});
