'use strict';

/**
 * Genel TMT Wiki'deki Akademi belgelerini rütbeye özel wiki'ye taşır.
 * Canlıdaki (elle düzenlenmiş olabilecek) içerik esas alınır; genel kopya silinmez, taslağa çekilir.
 * Özel kopya yazılmadan genel kopyaya dokunulmaz.
 */
async function moveDocToRankWiki(col, doc, { clean, settings, author, now }) {
  const live = await col('tmt_wiki_posts').findOne({ _id: doc._id });
  const src = live || doc;
  const isDoc = !live || live.contentFormat === 'doc';
  const existingRank = await col('tmt_rank_wiki_posts').findOne(
    { _id: doc._id },
    { projection: { _id: 1, lastEditorId: 1, seedVersion: 1 } },
  );
  if (!existingRank) {
    await col('tmt_rank_wiki_posts').insertOne({
      _id: doc._id,
      wikiId: doc.wikiId,
      title: src.title,
      summary: src.summary || '',
      cover: src.cover || '',
      content: isDoc ? clean(src.content) : src.content,
      contentFormat: isDoc ? 'doc' : 'markdown',
      docSettings: isDoc ? settings(src.docSettings) : null,
      status: 'published',
      pinned: !!src.pinned,
      seedVersion: doc.seedVersion,
      authorId: live?.authorId || author.id,
      authorName: live?.authorName || author.name,
      createdAt: live?.createdAt || now,
      updatedAt: live?.updatedAt || now,
    });
  } else if (!existingRank.lastEditorId && Number(existingRank.seedVersion || 0) < Number(doc.seedVersion || 1)) {
    await col('tmt_rank_wiki_posts').updateOne(
      { _id: doc._id },
      {
        $set: {
          title: doc.title,
          summary: doc.summary || '',
          content: clean(doc.content),
          contentFormat: 'doc',
          docSettings: settings(doc.docSettings),
          seedVersion: doc.seedVersion,
          updatedAt: now,
        },
      },
    );
  }
  if (live && live.status !== 'draft') {
    await col('tmt_wiki_posts').updateOne({ _id: doc._id }, { $set: { status: 'draft', movedToRankWiki: doc.wikiId } });
  }
}

module.exports = { moveDocToRankWiki };
