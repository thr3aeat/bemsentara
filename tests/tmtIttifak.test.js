'use strict';

const { describe, it, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const axios = require('axios');
const User = require('../models/User');
const ittifak = require('../bot/services/tmtIttifakService');

function makeErr(status, message = 'error') {
  const err = new Error(message);
  err.response = { status, data: { message } };
  return err;
}

describe('TMT Foreign Affairs İttifak Paneli (tmtIttifakService)', () => {
  const origGet = axios.get;
  const origPatch = axios.patch;
  const origPost = axios.post;
  const origFindOne = User.findOne;
  const origApiKey = process.env.TMT_MADALYA_API_KEY;
  const origUniverse = process.env.TMT_MADALYA_UNIVERSE_ID;

  beforeEach(() => {
    process.env.TMT_MADALYA_API_KEY = 'test-open-cloud-key';
    process.env.TMT_MADALYA_UNIVERSE_ID = '7045938301';
    ittifak._clearGroupCache();
  });

  afterEach(() => {
    axios.get = origGet;
    axios.patch = origPatch;
    axios.post = origPost;
    User.findOne = origFindOne;
    if (origApiKey === undefined) delete process.env.TMT_MADALYA_API_KEY;
    else process.env.TMT_MADALYA_API_KEY = origApiKey;
    if (origUniverse === undefined) delete process.env.TMT_MADALYA_UNIVERSE_ID;
    else process.env.TMT_MADALYA_UNIVERSE_ID = origUniverse;
  });

  it('tarih düzeltme: 5.1.2027 -> 05.01.2027, olmayan günleri reddeder, boş değeri silme olarak kabul eder', () => {
    assert.deepEqual(ittifak.normalizeDate('5.1.2027'), { ok: true, value: '05.01.2027' });
    assert.deepEqual(ittifak.normalizeDate('05.01.2027'), { ok: true, value: '05.01.2027' });
    assert.deepEqual(ittifak.normalizeDate('29.2.2028'), { ok: true, value: '29.02.2028' }); // artık yıl
    assert.deepEqual(ittifak.normalizeDate('   '), { ok: true, value: null });
    assert.deepEqual(ittifak.normalizeDate(''), { ok: true, value: null });

    assert.equal(ittifak.normalizeDate('31.02.2027').ok, false);
    assert.equal(ittifak.normalizeDate('29.02.2027').ok, false); // artık yıl değil
    assert.equal(ittifak.normalizeDate('32.01.2027').ok, false);
    assert.equal(ittifak.normalizeDate('05.13.2027').ok, false);
    assert.equal(ittifak.normalizeDate('00.01.2027').ok, false);
    assert.equal(ittifak.normalizeDate('2027-01-05').ok, false);

    assert.equal(ittifak.parseGroupId('92829818'), 92829818);
    assert.equal(ittifak.parseGroupId('https://www.roblox.com/groups/33499704/Test-Group#!/about'), 33499704);
    assert.equal(ittifak.parseGroupId('https://www.roblox.com/tr/communities/92829818/Ornek'), 92829818);
    assert.equal(ittifak.parseGroupId('gecersiz'), null);
  });

  it('ilk kayıtta (404) iki grubun ittifaklarını tohumlar, hariç tutulanları eler ve tam listeyi yazar', async () => {
    const patches = [];
    axios.get = async (url) => {
      if (url.includes('/entries/Muttefikler')) throw makeErr(404, 'not found');
      if (url.includes('/groups/35528574/relationships/allies')) {
        return {
          data: {
            relatedGroups: [
              { id: 11517908, name: 'TMT Ana (hariç)' },
              { id: 35528574, name: 'FA (hariç)' },
              { id: 92829818, name: 'Müttefik A' },
            ],
          },
        };
      }
      if (url.includes('/groups/564097968/relationships/allies')) {
        return {
          data: {
            relatedGroups: [
              { id: 564097968, name: 'Müttefik Orduları (hariç)' },
              { id: 92829818, name: 'Müttefik A (tekrar)' },
              { id: 33499704, name: 'Müttefik B' },
            ],
          },
        };
      }
      throw new Error(`Beklenmeyen GET: ${url}`);
    };
    axios.patch = async (url, body) => {
      patches.push({ url, body });
      return { data: { etag: 'e1' } };
    };

    const res = await ittifak.mutateAllies((list) => {
      list.push({ grupId: 44556677 });
      return { liste: list };
    }, '1031620522406072350');

    assert.equal(patches.length, 1);
    assert.ok(patches[0].url.includes('/universes/7045938301/data-stores/TMTFAKontrol_v1/entries/Muttefikler'));
    assert.deepEqual(res.payload.liste, [
      { grupId: 92829818 },
      { grupId: 33499704 },
      { grupId: 44556677 },
    ]);
    // Ad, logo ya da serbest metin gönderilmediğini doğrula
    for (const item of patches[0].body.value.liste) {
      assert.deepEqual(Object.keys(item), ['grupId']);
    }
    assert.equal(patches[0].body.value.guncelleyen, '1031620522406072350');
    assert.equal(typeof patches[0].body.value.zaman, 'number');
  });

  it('ilk kayıtta Roblox ittifak listesi okunamazsa ya da Open Cloud 404 dışı hata verirse kaydetmez', async () => {
    let patchCalled = 0;
    axios.patch = async () => { patchCalled++; return { data: {} }; };

    // Durum A: Muttefikler 404 ama Roblox allies 500
    axios.get = async (url) => {
      if (url.includes('/entries/Muttefikler')) throw makeErr(404, 'not found');
      throw makeErr(500, 'roblox down');
    };
    await assert.rejects(
      () => ittifak.mutateAllies((list) => ({ liste: [...list, { grupId: 12345 }] }), '111'),
      /ittifak listesi okunamadı/i,
    );
    assert.equal(patchCalled, 0);

    // Durum B: Open Cloud 503 hatası -> boş liste sayma, kaydetme
    axios.get = async () => { throw makeErr(503, 'service unavailable'); };
    await assert.rejects(
      () => ittifak.mutateAllies((list) => ({ liste: [...list, { grupId: 12345 }] }), '111'),
      /Open Cloud hatası \(503\)/i,
    );
    assert.equal(patchCalled, 0);
  });

  it('etag çakışmasında (409/412) Tarihler anahtarını yeniden okuyup dener ve oyundaki tabletin yazdığı grupları korur', async () => {
    let getCount = 0;
    let patchCount = 0;
    const savedBodies = [];

    axios.get = async (url) => {
      assert.ok(url.includes('/entries/Tarihler'));
      getCount++;
      if (getCount === 1) {
        return { data: { value: { '111111': '01.01.2027' }, etag: 'etag-v1' } };
      }
      // İkinci okumada oyundaki tablet '222222' tarihini yazmış olsun
      return { data: { value: { '111111': '01.01.2027', '222222': '02.01.2027' }, etag: 'etag-v2' } };
    };

    axios.patch = async (url, body) => {
      patchCount++;
      savedBodies.push(body);
      if (patchCount === 1) throw makeErr(412, 'etag mismatch');
      return { data: { etag: 'etag-v3' } };
    };

    const res = await ittifak.mutateDate(92829818, '05.01.2027');
    assert.equal(getCount, 2);
    assert.equal(patchCount, 2);
    assert.equal(savedBodies[0].etag, 'etag-v1');
    assert.equal(savedBodies[1].etag, 'etag-v2');
    assert.deepEqual(savedBodies[1].value, {
      '111111': '01.01.2027',
      '222222': '02.01.2027',
      '92829818': '05.01.2027',
    });
    assert.equal(res.current, '05.01.2027');
  });

  it('yetkisiz kullanıcıyı hem yetki kontrolünde hem düğme etkileşiminde reddeder, yetkili kullanıcıya izin verir', async () => {
    let patchCalled = 0;
    axios.patch = async () => { patchCalled++; return { data: {} }; };

    // 1) Yanlış sunucu
    const wrongGuild = {
      guildId: '1546319697526390806',
      user: { id: '999' },
      member: { permissions: { has: () => true } },
    };
    assert.equal((await ittifak.hasAuthority(wrongGuild)).ok, false);

    // 2) FA sunucusunda ama Yönetici değil, TMT=28 (<29) ve FA=24 (<25)
    User.findOne = async () => ({ discordId: '222', robloxId: '555001' });
    axios.get = async (url) => {
      if (url.includes('/v2/users/555001/groups/roles')) {
        return {
          data: {
            data: [
              { group: { id: 11517908 }, role: { rank: 28, name: 'Subay' } },
              { group: { id: 35528574 }, role: { rank: 24, name: 'Diplomat' } },
            ],
          },
        };
      }
      throw new Error(`Beklenmeyen GET: ${url}`);
    };

    const replies = [];
    const unauthBtn = {
      customId: ittifak.CID.REFRESH,
      guildId: ittifak.FA_GUILD_ID,
      user: { id: '222' },
      member: { permissions: { has: () => false } },
      isButton: () => true,
      isStringSelectMenu: () => false,
      isModalSubmit: () => false,
      reply: async (p) => { replies.push(p); },
    };
    const handled = await ittifak.handleComponent(unauthBtn);
    assert.equal(handled, true);
    assert.equal(replies.length, 1);
    assert.match(replies[0].content, /Yetkin yok/i);
    assert.equal(patchCalled, 0);

    // 3) FA grubunda rütbe 25 -> yetkili
    axios.get = async () => ({
      data: { data: [{ group: { id: 35528574 }, role: { rank: 25, name: 'Kıdemli Diplomat' } }] },
    });
    assert.equal((await ittifak.hasAuthority(unauthBtn)).ok, true);

    // 4) TMT ana grubunda rütbe 29 -> yetkili
    axios.get = async () => ({
      data: { data: [{ group: { id: 11517908 }, role: { rank: 29, name: 'Yönetim Kurulu' } }] },
    });
    assert.equal((await ittifak.hasAuthority(unauthBtn)).ok, true);

    // 5) Aktif yeni Foreign Affairs sunucusu (1585961402122768427) -> yetkili
    assert.equal((await ittifak.hasAuthority({ ...unauthBtn, guildId: '1585961402122768427' })).ok, true);
  });

  it('16 grup sınırını uygular: 16 grup doluyken 17. grubu reddeder ve DataStore\'a yazmaz', async () => {
    const full16 = Array.from({ length: 16 }, (_, idx) => ({ grupId: 100000 + idx }));
    let patchCalled = 0;

    axios.get = async (url) => {
      if (url.includes('/entries/Muttefikler')) {
        return { data: { value: { liste: full16, guncelleyen: '1', zaman: 1 }, etag: 'etag-16' } };
      }
      throw new Error(`Beklenmeyen GET: ${url}`);
    };
    axios.patch = async () => { patchCalled++; return { data: {} }; };

    await assert.rejects(
      () => ittifak.mutateAllies((list) => {
        if (list.length >= ittifak.MAX_ALLIES) {
          throw new Error(`En fazla ${ittifak.MAX_ALLIES} grup eklenebilir.`);
        }
        list.push({ grupId: 999999 });
        return { liste: list };
      }, '1031620522406072350'),
      /16/,
    );
    assert.equal(patchCalled, 0);

    // Mutator sınırı atlamaya çalışsa bile mutateAllies kendi 16 sınırını uygular
    await assert.rejects(
      () => ittifak.mutateAllies((list) => ({ liste: [...list, { grupId: 999999 }] }), '1031620522406072350'),
      /16/,
    );
    assert.equal(patchCalled, 0);
  });

  it('MessagingService TMTFAKontrol konusuna "yenile" yayınlar ve mevcut paneli yenilemede üzerine yazar', async () => {
    const published = [];
    axios.post = async (url, body) => {
      published.push({ url, body });
      return { data: {} };
    };
    const ok = await ittifak.publishRefresh();
    assert.equal(ok, true);
    assert.equal(published.length, 1);
    assert.ok(published[0].url.endsWith('/universes/7045938301:publishMessage'));
    assert.deepEqual(published[0].body, { topic: 'TMTFAKontrol', message: 'yenile' });

    // Panel tekilliği: kanalda mevcut panel varsa yenisini atmaz, eskisini düzenler
    axios.get = async (url) => {
      if (url.includes('/entries/Muttefikler')) {
        return { data: { value: { liste: [{ grupId: 92829818 }], guncelleyen: '1', zaman: 1700000000 }, etag: 'e1' } };
      }
      if (url.includes('/entries/Tarihler')) {
        return { data: { value: { '92829818': '05.01.2027' }, etag: 'd1' } };
      }
      if (url.includes('/v1/groups/92829818')) {
        return { data: { id: 92829818, name: 'Örnek Müttefik' } };
      }
      throw new Error(`Beklenmeyen GET: ${url}`);
    };

    let editCount = 0;
    let sendCount = 0;
    const existingMsg = {
      author: { id: 'BOT_ID' },
      components: [{ components: [{ custom_id: ittifak.CID.ADD }] }],
      edit: async () => { editCount++; },
    };
    const channel = {
      messages: { fetch: async () => new Map([['m1', existingMsg]]) },
      send: async () => { sendCount++; return existingMsg; },
    };

    const res = await ittifak.upsertPanelInChannel(channel, { user: { id: 'BOT_ID' } });
    assert.equal(res.updated, true);
    assert.equal(editCount, 1);
    assert.equal(sendCount, 0);
  });
});
