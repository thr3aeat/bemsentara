'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { moveDocToRankWiki } = require('../server/services/tmtWikiMove');
const seed = require('../server/data/tmtAkademiWikiDocs');

function fakeDb(pub = []) {
  const data = { tmt_wiki_posts: new Map(pub.map((p) => [p._id, { ...p }])), tmt_rank_wiki_posts: new Map() };
  const col = (n) => ({
    findOne: async ({ _id }) => data[n].get(_id) || null,
    updateOne: async ({ _id }, u) => {
      const cur = data[n].get(_id);
      if (!cur && u.$setOnInsert) data[n].set(_id, { ...u.$setOnInsert });
      if (cur && u.$set) Object.assign(cur, u.$set);
    },
  });
  return { data, col };
}
const opts = { clean: (x) => x, settings: (x) => x, author: { id: '1', name: 'TMT' }, now: new Date(0) };

test('taşıma elle düzenlenmiş içeriği korur, geneli silmez ve tekrar çalışınca ezmez', async () => {
  const doc = seed.buildMovedWikiDocs()[0];
  const { data, col } = fakeDb([{ ...doc, content: 'ELLE DÜZENLENDİ', status: 'published' }]);
  await moveDocToRankWiki(col, doc, opts);
  assert.equal(data.tmt_rank_wiki_posts.get(doc._id).content, 'ELLE DÜZENLENDİ');
  assert.equal(data.tmt_rank_wiki_posts.get(doc._id).wikiId, 'subay-akademisi');
  assert.equal(data.tmt_wiki_posts.get(doc._id).status, 'draft');
  data.tmt_rank_wiki_posts.get(doc._id).content = 'YENİ';
  await moveDocToRankWiki(col, doc, opts);
  assert.equal(data.tmt_rank_wiki_posts.get(doc._id).content, 'YENİ');
});

test('özel kopya yazılamazsa genel kopyaya dokunulmaz', async () => {
  const doc = seed.buildMovedWikiDocs()[0];
  const { data, col } = fakeDb([{ ...doc, status: 'published' }]);
  const broken = (n) => (n === 'tmt_rank_wiki_posts' ? { updateOne: async () => { throw new Error('db'); } } : col(n));
  await assert.rejects(moveDocToRankWiki(broken, doc, opts));
  assert.equal(data.tmt_wiki_posts.get(doc._id).status, 'published');
});

test('rütbe sınırları onaylanan tabloyla aynı', () => {
  const min = Object.fromEntries(seed.buildRankWikiSeeds().sections.map((s) => [s._id, s.minRank]));
  const got = Object.fromEntries(seed.buildMovedWikiDocs().map((d) => [d._id, min[d.wikiId]]));
  assert.deepEqual(got, {
    'tmt-subay-akademisi-rehberi': 80,
    'tmt-stajyer-subay-sistemi': 80,
    'tmt-akademi-idari-kurul-mevzuat': 80,
    'tmt-harp-akademisi-general-kilavuzu': 115,
    'tmt-askeri-inzibat-egitim-rehberi': 5,
  });
});

test('yeniden adlandırma hedefleri güncel kaynakla aynı', () => {
  const { sections } = seed.buildRankWikiSeeds();
  const [post, sec] = seed.RENAMES;
  assert.equal(seed.buildMovedWikiDocs().find((d) => d._id === post.id).title, post.to);
  assert.equal(sections.find((s) => s._id === sec.id).name, sec.to);
});

test('bot artık taşınan belgelerin genel wiki adresini paylaşmaz', () => {
  const src = fs.readFileSync(path.join(__dirname, '../bot/services/tmtAkademiSetupService.js'), 'utf8');
  assert.ok(!src.includes('tmt.my.to/wiki/'));
});
