'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

// Testler gerçek data/store.json dosyasına yazmasın: bellek içi sahte Store
const collectionsData = {};
function fakeCollection(name) {
  const rows = (collectionsData[name] = collectionsData[name] || []);
  const match = (r, q) => Object.entries(q).every(([k, v]) => String(r[k]) === String(v));
  const wrap = (r) => ({ ...r, save() { Object.assign(r, this); } });
  return {
    create(doc) { const r = { _id: String(rows.length + 1), ...doc }; rows.push(r); return wrap(r); },
    findOne(q) { const r = rows.find((x) => match(x, q)); return r ? wrap(r) : null; },
    find(q) { const out = rows.filter((x) => match(x, q)).map(wrap); out.sort = (o) => { const k = Object.keys(o)[0]; return out.slice().sort((a, b) => (o[k] === -1 ? b[k] - a[k] : a[k] - b[k])); }; return out; },
    update(q, u) { let n = 0; for (const r of rows) if (match(r, q)) { Object.assign(r, u.$set || u); n++; } return n; },
  };
}
const storePath = require.resolve('../models/Store');
require.cache[storePath] = {
  id: storePath, filename: storePath, loaded: true,
  exports: {
    saveStoreNow() {},
    appMeta: fakeCollection('appMeta'),
    collections: new Proxy({}, { get: (_, name) => fakeCollection(String(name)) }),
  },
};

const cfg = require('../bot/config/tmtSubServers');
const mod = require('../bot/services/tmtModeration');
const tmtSystem = require('../bot/services/tmtSystem');

const EXPECTED_IDS = {
  '1546319697526390806': 'Ana', '1514569307886063666': 'Eski', '1517157678495830118': 'ÖKK',
  '1582807316108021760': 'Kara', '1582807716181581836': 'Hava', '1582808044956295170': 'Jandarma',
  '1582808402411651185': 'Hudut', '1577374495914598526': 'İnzibat', '1582818230295076946': 'Foreign Affairs',
  '1582818596411670590': 'Ban Affı',
};

describe('TMT sunucu listesi', () => {
  it('35 benzersiz sunucu içerir ve güncel ID\'ler doğrudur', () => {
    assert.equal(cfg.TMT_ALL_SERVERS.length, 35);
    assert.equal(cfg.TMT_ALL_GUILD_IDS.size, 35);
    for (const id of Object.keys(EXPECTED_IDS)) assert.ok(cfg.isTmtGuild(id), `${EXPECTED_IDS[id]} (${id}) listede yok`);
    for (const old of ['1565406317416284212', '1565406572019056802', '1529114144538628347', '1529113119530553364', '1567986510815428882', '1567974420981752031']) {
      assert.equal(cfg.isTmtGuild(old), false, `eski ID ${old} hâlâ listede`);
    }
  });

  it('Ana/Eski alt sunucu doğrulama listesine girmez, ÖKK branş olarak girer', () => {
    for (const s of cfg.TMT_CORE_SERVERS) assert.equal(cfg.getTmtSubServer(s.guildId), null);
    assert.equal(cfg.getTmtSubServer('1517157678495830118')?.category, 'brans');
    assert.equal(cfg.TMT_BAN_APPEAL_GUILD_ID, '1582818596411670590');
  });

  it('banAppeal.js Ban Affı Sunucusu için güncel ID\'yi kullanır', () => {
    assert.equal(require('../bot/services/banAppeal').TMT_APPEAL_GUILD_ID, '1582818596411670590');
  });
});

describe('Süre ayrıştırma', () => {
  it('Türkçe ve İngilizce birimleri tanır', () => {
    assert.equal(mod.parseDuration('10dk'), 10 * 60e3);
    assert.equal(mod.parseDuration('2sa'), 2 * 3600e3);
    assert.equal(mod.parseDuration('7g'), 7 * 86400e3);
    assert.equal(mod.parseDuration('7d'), 7 * 86400e3);
    assert.equal(mod.parseDuration('1hf'), 7 * 86400e3);
    assert.equal(mod.parseDuration('1ay'), 30 * 86400e3);
    assert.equal(mod.parseDuration('sebep'), null);
    assert.equal(mod.parseDuration('0g'), null);
    assert.equal(mod.formatDuration(null), 'Kalıcı');
    assert.equal(mod.formatDuration(90 * 60e3), '1 saat 30 dakika');
  });
});

function fakeMessage(guildId, content) {
  return { guild: { id: guildId }, author: { id: '1', bot: false }, content, member: null };
}

describe('e! prefix komutları', () => {
  it('TMT dışı sunucuda mesajı tüketmez', async () => {
    assert.equal(await mod.handleTmtPrefixMessage(fakeMessage('999999999999999999', 'e!ban 123 test')), false);
  });

  it('TMT sunucusunda tanınmayan e! komutunu diğer sistemlere bırakır', async () => {
    assert.equal(await mod.handleTmtPrefixMessage(fakeMessage(cfg.TMT_MAIN_GUILD_ID, 'e!bakiye')), false);
    assert.equal(await mod.handleTmtPrefixMessage(fakeMessage(cfg.TMT_MAIN_GUILD_ID, 's!ban 1')), false);
  });

  it('istenen komutların hepsi ve Türkçe takma adlar tanımlı', () => {
    for (const c of ['ban', 'tmtban', 'unban', 'tmtunban', 'mute', 'unmute', 'kick', 'uyar']) assert.ok(mod._COMMANDS[c], c);
    assert.equal(mod._ALIASES[mod.normalize('yasakla')], 'ban');
    assert.equal(mod._ALIASES[mod.normalize('sustur')], 'mute');
  });
});

describe('/tmt slash komutu', () => {
  const json = tmtSystem.buildSlashCommand().toJSON();

  it('Discord 4000 karakter sınırının altında', () => {
    const count = (o) => (o.name || '').length + (o.description || '').length +
      (o.choices || []).reduce((n, c) => n + c.name.length + String(c.value).length, 0) +
      (o.options || []).reduce((n, x) => n + count(x), 0);
    assert.ok(count(json) < 4000, `karakter sayısı ${count(json)}`);
  });

  it('her alt komutun bir işleyicisi var', () => {
    const keys = [];
    for (const o of json.options) {
      if (o.type === 2) for (const s of o.options) keys.push(`${o.name} ${s.name}`);
      else keys.push(o.name);
    }
    for (const k of ['oyun yasakla', 'oyun yasak-durum', 'oyun yasak-gecmis', 'oyun yasak-kaldir', 'rutbe terfi', 'rutbe tenzil',
      'rutbe degistir', 'rutbe sorgu', 'brans at', 'brans istek', 'brans listele', 'brans rutbe', 'branslar at',
      'aktiflik sorgu', 'gamepass sorgu', 'grup listele', 'yasak sorgu', 'yasak sifirla', 'yenile', 'ping']) {
      assert.ok(keys.includes(k), `eksik alt komut: ${k}`);
    }
    for (const k of keys) assert.equal(typeof tmtSystem._HANDLERS[k], 'function', `işleyici yok: ${k}`);
  });

  it('allCommands içinde ilk 100 global komut arasında', () => {
    const { allCommands } = require('../bot/allCommands');
    const idx = allCommands.findIndex((c) => c.name === 'tmt');
    assert.ok(idx >= 0 && idx < 100);
  });
});

describe('Ban DM ve paneller', () => {
  it('ban DM\'i sebep, yetkili, süre ve davet butonu içerir', async () => {
    process.env.TMT_BAN_APPEAL_INVITE = 'https://discord.gg/test-af';
    let sent;
    const user = { send: async (p) => { sent = p; } };
    const ok = await mod.sendPunishmentDm({}, user, {
      type: 'tmtban', guildName: 'TMT', reason: 'Kural ihlali', moderator: { id: '42', tag: 'Yetkili#0001' }, durationMs: 7 * 86400e3, caseNo: 5,
    });
    assert.equal(ok, true);
    const text = JSON.stringify(sent);
    for (const s of ['Kural ihlali', 'Yetkili#0001', '7 gün', 'Tüm TMT sunucuları', 'https://discord.gg/test-af']) assert.ok(text.includes(s), s);
    delete process.env.TMT_BAN_APPEAL_INVITE;
  });

  it('ban affı paneli modal açan butonu taşır', () => {
    const panel = require('../bot/services/tmtBanAppealService').buildPanelPayload();
    assert.ok(JSON.stringify(panel).includes('tmtx_m_appeal_open'));
  });

  it('oyun yasağı isteği beklemedeyken Onayla/Reddet butonlarını taşır', () => {
    const payload = require('../bot/services/tmtGameService').buildRequestPayload({
      _id: 'abc', no: 3, status: 'pending', robloxId: 1, robloxName: 'Oyuncu', durationMs: null, reason: 'x', requestedBy: '1', at: Date.now(),
    });
    const text = JSON.stringify(payload);
    assert.ok(text.includes('tmtx_b_gban_ok_abc'));
    assert.ok(text.includes('tmtx_m_gban_no_abc'));
    assert.ok(text.includes('Kalıcı'));
  });
});
