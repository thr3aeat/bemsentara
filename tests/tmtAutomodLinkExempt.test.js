'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { PermissionsBitField, PermissionFlagsBits, AutoModerationRuleTriggerType } = require('discord.js');

const { TMT_GUILD_ID } = require('../config');
const { mapRoleId } = require('../bot/config/tmtIdMap');
const { STATUS_ROLES } = require('../bot/config/tmtRoleSync');
const { resolveLinkExemptRoles, buildAllowedDiscordInviteList, ensureTMTAutoMod, RULE_PREFIX } = require('../bot/services/tmtAutomodService');

const FA_ROLE_ID = mapRoleId('1579262267743015043');
const role = (id, name, perms = 0n, extra = {}) =>
  ({ id, name, managed: false, guild: { id: TMT_GUILD_ID }, permissions: new PermissionsBitField(perms), ...extra });

const ROLES = [
  role(TMT_GUILD_ID, '@everyone', PermissionFlagsBits.ManageMessages),
  role('10', 'Ordu Yönetimi'),
  role('11', 'Moderatör Ekibi'),
  role('12', 'Dışişleri Yetkilisi'),
  role('13', 'Sohbet Sorumlusu', PermissionFlagsBits.ManageMessages),
  role('14', 'Bir Bot', PermissionFlagsBits.Administrator, { managed: true }),
  role('15', 'Branşlı Personel'),
  role(FA_ROLE_ID, 'Dışişleri'),
  role(STATUS_ROLES.yetkliBransPersoneli, 'Yetkili Branş Personeli'),
];

describe('TMT 1.3 Discord linki muafiyeti', () => {
  it('yetkili rolleri muaf tutar; sıradan üye, @everyone ve bot rollerini tutmaz', () => {
    const ids = resolveLinkExemptRoles(ROLES, ['10', '11']);
    assert.deepEqual([...ids].sort(), ['10', '11', '12', '13', FA_ROLE_ID, STATUS_ROLES.yetkliBransPersoneli].sort());
  });

  it('Discord sınırı olan 20 rolü aşmaz ve ortak muaf rolleri korur', () => {
    const many = Array.from({ length: 40 }, (_, i) => role(`9${i}`, `Yetkili ${i}`, PermissionFlagsBits.ManageMessages));
    const ids = resolveLinkExemptRoles([...ROLES, ...many], ['10', '11']);
    assert.equal(ids.length, 20);
    assert.deepEqual(ids.slice(0, 2), ['10', '11']);
  });

  it('canlıdaki 1.3 kuralını günceller, diğer kuralların muafiyetini genişletmez', async () => {
    const saved = {};
    const savedMeta = {};
    const names = ['1.0 Kişisel Bilgiler', '1.1 Toksik Kelimeler', '1.2 Siyaset', '1.3 Discord Linkleri', '1.4 Etiket Spam'];
    const rules = names.map((n) => ({
      name: RULE_PREFIX + n,
      triggerType: AutoModerationRuleTriggerType.Keyword,
      async edit(body) { saved[n] = body.exemptRoles; savedMeta[n] = body.triggerMetadata; },
    }));
    const cache = { find: (fn) => ROLES.find(fn), values: () => ROLES.values() };
    const guild = { roles: { cache, fetch: async () => cache }, autoModerationRules: { fetch: async () => rules } };
    await ensureTMTAutoMod({ guilds: { fetch: async () => guild } });

    assert.ok(saved['1.3 Discord Linkleri'].includes(FA_ROLE_ID));
    assert.ok(savedMeta['1.3 Discord Linkleri'].allowList.includes('*discord.gg/qTppv9QPrv*'));
    assert.ok(savedMeta['1.3 Discord Linkleri'].allowList.includes('*discord.gg/4WDh6kN3j*')); // Kara Kuvvetleri alt sunucu
    for (const n of names.filter((x) => !x.startsWith('1.3'))) assert.deepEqual(saved[n], ['10', '11'], n);
  });

  it('ana TMT ve Sunucu Rehberindeki tüm alt sunucu davet linklerini allowList içine alır (100 sınırını aşmaz)', () => {
    const list = buildAllowedDiscordInviteList(['ekstra123', 'https://discord.gg/qTppv9QPrv']);
    assert.ok(list.includes('*discord.gg/qTppv9QPrv*'));
    assert.ok(list.includes('*discord.gg/ekstra123*'));
    assert.ok(list.includes('*discord.gg/FFNcnpbskv*')); // Askeri Yargıtay
    assert.equal(list.filter((x) => x.toLowerCase() === '*discord.gg/qtppv9qprv*').length, 1);
    assert.ok(list.length <= 100);
  });
});
