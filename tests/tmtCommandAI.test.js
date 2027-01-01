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

const { SnowflakeUtil } = require('discord.js');
const HKK = '1582807716181581836';
const SAAT = 3600e3;
function branchGuild(kanallar, sesteki = 0) {
  const cache = new Collection(kanallar.map(({ yas, bot = false, hata = false }, i) => {
    const ts = Date.now() - yas * SAAT;
    const fetch = async () => { if (hata) throw new Error('erişim yok'); return new Collection([['m', { author: { bot }, createdTimestamp: ts }]]); };
    return [String(i), { id: String(i), name: `kanal-${i}`, type: ChannelType.GuildText, viewable: true, lastMessageId: String(SnowflakeUtil.generate({ timestamp: ts })), messages: { fetch } }];
  }));
  const voiceStates = { cache: new Collection(Array.from({ length: sesteki }, (_, i) => [String(i), { channelId: 'v', member: { user: { bot: false } } }])) };
  return { id: HKK, memberCount: 27, channels: { cache }, voiceStates };
}

test('branş ölçümü: hareket hangi kanalda olursa olsun görülür, emin olunmadan sessiz denmez', async () => {
  const olc = (g) => kurmay.measureBranch(g, Date.now() - 48 * SAAT);
  const eskiler = Array.from({ length: 6 }, () => ({ yas: 100 }));
  assert.deepEqual(await olc(branchGuild([...eskiler, { yas: 2 }])), { recentMsgs: 1, inVoice: 0, readable: true });
  assert.deepEqual(await olc(branchGuild([...eskiler, { yas: 2, bot: true }])), { recentMsgs: 0, inVoice: 0, readable: true });
  assert.equal((await olc(branchGuild([{ yas: 2, hata: true }, { yas: 3, bot: true }]))).readable, false);
  assert.equal((await olc(branchGuild(eskiler, 2))).inVoice, 2);
});

test('yapay zekâ notu cümle ortasında kesilmez', () => {
  assert.equal(kurmay.trimToSentence('- İlk madde tamam.\n- İkinci madde yarım kal', 600), '- İlk madde tamam.');
  assert.equal(kurmay.trimToSentence('- Bir.\n- İki.', 600), '- Bir.\n- İki.');
  assert.equal(kurmay.trimToSentence('1. Bir.\n2. Yarım kal', 600), '1. Bir.');
  assert.equal(kurmay.trimToSentence('yarım', 600), '');
});

test('şefe giden mesaj suçlayıcı değildir, yanıtı kırmızı alarm olarak gitmez', async () => {
  collections.tmtCommandAI.remove({});
  const sefe = [];
  const yonetime = [];
  const client = makeClient(yonetime);
  const sef = { id: '555', displayName: 'Şef', user: { bot: false, username: 'sef', send: async (m) => { sefe.push(m); } }, roles: { cache: new Collection([['1579262439466209400', {}]]) } };
  const main = client.guilds.cache.get(TMT_MAIN_GUILD_ID);
  main.channels.fetch = async () => new Collection();
  main.members = { fetch: async () => null, cache: new Collection([[sef.id, sef]]) };
  client.guilds.cache.set(HKK, branchGuild([{ yas: 100 }]));
  await kurmay.sendApprovedQuietCheck(client, { username: 'Eko' });
  await kurmay.sendApprovedQuietCheck(client, { username: 'Eko' });
  assert.equal(sefe.length, 1); // 72 saat koruması
  assert.match(sefe[0].content, /teşekkür/);
  const etiketler = sefe[0].components[0].components.map((b) => b.data.label);
  assert.deepEqual(etiketler, ['Her Şey Yolunda', 'Destek İsterim']);
  assert.doesNotMatch(sefe[0].content, /ara ver|sessiz|sakin görün|48 saat|inaktif/i);

  const bas = (secim) => kurmay.handleComponent({
    isButton: () => true, customId: `tmtx_b_kai_chief_${secim}_hkk`, user: { id: '555', username: 'sef' }, client,
    deferUpdate: async () => {}, editReply: async () => {}, followUp: async () => {},
  });
  assert.equal(await bas('off'), true); // eski mesajlardaki buton artık kayıt açmaz
  assert.equal(yonetime.length, 0);
  assert.deepEqual(collections.tmtCommandAI.findOne({ id: 'main' }).inactiveChiefs, {});
  await bas('ok');
  assert.equal(yonetime.length, 2);
  assert.doesNotMatch(JSON.stringify(yonetime), /🚨|Acil|Toparlıyorum/);
});
