'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const {
  scrubSensitiveData,
  buildKnowledgeIndexFromTickets,
  buildCompactKnowledgePromptBlock,
  MAX_KNOWLEDGE_ENTRIES,
  DEFAULT_MAX_TOTAL_CHARS,
} = require('../server/services/ticketKnowledgeTrainer');

const {
  buildInitialTicketGreeting,
  answerAsTicketStaff,
  answerTmtPreTicketQuestion,
  getStaffDisplayName,
  isTmtTicketContext,
  resetRateLimitersForTests,
} = require('../server/services/ticketStaffAIService');

test('scrubSensitiveData removes PII, mentions, IDs, IBANs, phones, emails, and URLs', () => {
  const raw = 'Merhaba <@123456789012345678> IBAN TR12 3456 7890 1234 5678 9012 34 tel 0532 123 45 67 mail test@example.com link https://itemsatis.com/gizli/123';
  const cleaned = scrubSensitiveData(raw);
  assert.ok(!cleaned.includes('123456789012345678'));
  assert.ok(!cleaned.includes('TR12'));
  assert.ok(!cleaned.includes('0532'));
  assert.ok(!cleaned.includes('test@example.com'));
  assert.ok(!cleaned.includes('https://itemsatis.com'));
  assert.ok(cleaned.includes('[kullanıcı]'));
  assert.ok(cleaned.includes('[iban]'));
  assert.ok(cleaned.includes('[telefon]'));
  assert.ok(cleaned.includes('[eposta]'));
  assert.ok(cleaned.includes('[link]'));
});

test('buildKnowledgeIndexFromTickets learns from staff replies and skips ekoai-only, low-rated, and noisy tickets', () => {
  const now = new Date();
  const sampleTickets = [
    {
      ticketId: 'TK-GOOD-1',
      status: 'closed',
      guildId: 'g-eko',
      category: 'account',
      subject: 'Roblox rütbe gelmedi',
      description: 'Gruba katıldım ama Discord rütbem güncellenmedi',
      ratingScore: 5,
      messages: [
        { sender: 'user', content: 'Roblox grubuna girdim ama rolüm gelmedi' },
        { sender: 'ekoai', content: 'Bu AI mesajı eğitim kaynağı olmamalı' },
        { sender: 'staff', content: 'Önce /dogrula komutunu çalıştırıp ardından /update yazarak grup rütbenizi anında senkronize edebilirsiniz.' },
      ],
      closedAt: now,
    },
    {
      ticketId: 'TK-LOW-RATE',
      status: 'closed',
      guildId: 'g-eko',
      category: 'account',
      subject: 'Kötü puanlı bilet',
      ratingScore: 1,
      messages: [
        { sender: 'staff', content: 'Bu kötü puanlı yanıt eğitim indeksine asla girmemeli.' },
      ],
      closedAt: now,
    },
    {
      ticketId: 'TK-EKOAI-ONLY',
      status: 'closed',
      guildId: 'g-eko',
      category: 'genel',
      subject: 'Sadece AI konuşmuş',
      closeReason: 'İnaktivite — kullanıcı 1 saat yanıt vermedi',
      messages: [
        { sender: 'user', content: 'Merhaba bir şey soracaktım' },
        { sender: 'ekoai', content: 'Buyurun nasıl yardımcı olayım?' },
      ],
      closedAt: now,
    },
    {
      ticketId: 'TK-GOOD-CLOSE',
      status: 'closed',
      guildId: 'g-eko',
      category: 'reklam',
      subject: 'Shorts reklamı ne zaman yayınlanır',
      description: 'Shorts paketi alsam kaç günde çıkar?',
      closeReason: 'Shorts reklamları ödeme onayından sonra genelde 24-48 saat içinde yayın planına alınır.',
      messages: [],
      closedAt: now,
    },
  ];

  const idx = buildKnowledgeIndexFromTickets(sampleTickets);
  assert.equal(idx.entries.length, 2);
  assert.ok(idx.entries.some((e) => e.ticketId === 'TK-GOOD-1' && e.source === 'staff_reply'));
  assert.ok(idx.entries.some((e) => e.ticketId === 'TK-GOOD-CLOSE' && e.source === 'close_reason'));
  assert.ok(!idx.entries.some((e) => e.ticketId === 'TK-LOW-RATE'));
  assert.ok(!idx.entries.some((e) => e.ticketId === 'TK-EKOAI-ONLY'));
  assert.ok(idx.entries.length <= MAX_KNOWLEDGE_ENTRIES);
});

test('buildCompactKnowledgePromptBlock stays within strict token/char budget and isolates guilds and self', async () => {
  const idx = buildKnowledgeIndexFromTickets([
    {
      ticketId: 'TK-1',
      status: 'closed',
      guildId: 'g-eko',
      category: 'account',
      subject: 'Roblox doğrulama rütbe sorunu',
      messages: [
        { sender: 'user', content: 'Roblox hesabımı doğruladım ama rütbem gelmiyor' },
        { sender: 'staff', content: '/dogrula ve sonra /update komutunu çalıştırın, rolünüz birkaç saniyede tanımlanır.' },
      ],
      closedAt: new Date(),
    },
    {
      ticketId: 'TK-TMT',
      status: 'closed',
      guildId: 'g-tmt',
      category: 'account',
      subject: 'Roblox doğrulama rütbe sorunu TMT',
      messages: [
        { sender: 'staff', content: 'TMT sunucusuna özel transfer yetkilisi onayı gerekir.' },
      ],
      closedAt: new Date(),
    },
  ]);

  const hit = await buildCompactKnowledgePromptBlock(
    {
      query: 'Roblox rütbem gelmedi nasıl doğrularım?',
      category: 'account',
      guildId: 'g-eko',
      excludeTicketId: 'TK-NEW',
      maxExamples: 3,
      maxTotalChars: DEFAULT_MAX_TOTAL_CHARS,
    },
    { indexOverride: idx }
  );

  assert.ok(hit.block.length > 0);
  assert.ok(hit.block.length <= DEFAULT_MAX_TOTAL_CHARS);
  assert.equal(hit.examples.length, 1);
  assert.equal(hit.examples[0].entry.ticketId, 'TK-1');
  assert.ok(!hit.block.includes('TMT'));

  // İlgisiz soruda 0 ekstra karakter / 0 ekstra token
  const miss = await buildCompactKnowledgePromptBlock(
    { query: 'uzay gemisi yakıt deposu', category: 'other', guildId: 'g-eko' },
    { indexOverride: idx }
  );
  assert.equal(miss.block, '');
  assert.equal(miss.examples.length, 0);
});

test('answerAsTicketStaff injects trained ticket examples, enforces turn limit, dedupes repeats, and keeps fast-paths', async () => {
  resetRateLimitersForTests();

  // Başlangıç karşılama fonksiyonu bozulmadan çalışmalı
  assert.match(buildInitialTicketGreeting({ category: 'reklam', subject: 'Paket', description: '' }), /İtemSatış/);
  assert.match(buildInitialTicketGreeting({ category: 'genel', subject: 'Soru', description: '' }), /Eko biletinize gelip/);

  // İtemSatış hızlı yolu 0 API çağrısıyla çalışmalı
  let apiCalls = 0;
  const mockAI = async (messages, systemPrompt, mode, opts) => {
    apiCalls++;
    assert.ok(opts.max_tokens <= 300, 'max_tokens tasarruflu olmalı');
    assert.ok(systemPrompt.includes('GEÇMİŞ ÇÖZÜLMÜŞ TİCKET ÖRNEKLERİ'), 'Eski ticket bilgisi prompta eklenmeli');
    assert.ok(systemPrompt.includes('/update'), 'Eski yetkili çözümü promptta yer almalı');
    return 'Merhaba, önce /dogrula ardından /update komutunu çalıştırmanız yeterli olacaktır.';
  };

  const idx = buildKnowledgeIndexFromTickets([
    {
      ticketId: 'TK-OLD-1',
      status: 'closed',
      guildId: 'g-eko',
      category: 'account',
      subject: 'Roblox rolüm güncellenmedi',
      messages: [
        { sender: 'user', content: 'Gruba katıldım rol gelmedi' },
        { sender: 'staff', content: '/dogrula ve /update komutunu çalıştırınca rol anında gelir.' },
      ],
      closedAt: new Date(),
    },
  ]);

  const itemReply = await answerAsTicketStaff(
    { ticket: { ticketId: 'TK-CUR-1', category: 'reklam', messages: [] }, userMessage: 'İtemSatış linki atar mısınız?' },
    { chatWithAI: mockAI, knowledgeOptions: { indexOverride: idx } }
  );
  assert.match(itemReply, /İtemSatış linkinde sizi biraz bekleteceğiz/);
  assert.equal(apiCalls, 0);

  // Normal soru: 1 API çağrısı + eski ticket bilgisi enjekte edilir
  const firstReply = await answerAsTicketStaff(
    {
      ticket: { ticketId: 'TK-CUR-2', guildId: 'g-eko', category: 'account', subject: 'Rütbe gelmedi', messages: [] },
      userMessage: 'Roblox grubuna girdim ama rolüm gelmedi',
    },
    { chatWithAI: mockAI, knowledgeOptions: { indexOverride: idx } }
  );
  assert.match(firstReply, /\/update/);
  assert.equal(apiCalls, 1);

  // Aynı mesaj kısa süre içinde tekrarlanırsa önbellekten döner (0 ekstra API çağrısı)
  const dupReply = await answerAsTicketStaff(
    {
      ticket: { ticketId: 'TK-CUR-2', guildId: 'g-eko', category: 'account', subject: 'Rütbe gelmedi', messages: [] },
      userMessage: 'Roblox grubuna girdim ama rolüm gelmedi',
    },
    { chatWithAI: mockAI, knowledgeOptions: { indexOverride: idx } }
  );
  assert.equal(dupReply, firstReply);
  assert.equal(apiCalls, 1);

  // Tur limiti dolunca API çağırmadan nazikçe yetkiliye bırakır
  const maxedTicket = {
    ticketId: 'TK-CUR-3',
    category: 'genel',
    messages: Array.from({ length: 8 }, (_, i) => ({ sender: 'ekoai', content: `Yanıt ${i}` })),
  };
  const limitReply = await answerAsTicketStaff(
    { ticket: maxedTicket, userMessage: 'Bir sorum daha var' },
    { chatWithAI: mockAI, knowledgeOptions: { indexOverride: idx } }
  );
  assert.match(limitReply, /not aldım/i);
  assert.equal(apiCalls, 1);
});

test('TMT tickets never leak EkoYildiz/ItemSatis and learn strictly from TMT closed ticket pool', async () => {
  resetRateLimitersForTests();
  const tmtGuildId = '1546319697526390806';

  assert.equal(isTmtTicketContext({ guildId: tmtGuildId, category: 'tmt_transfer' }), true);
  assert.equal(isTmtTicketContext({ guildKey: 'tmt', category: 'game' }), true);
  assert.equal(isTmtTicketContext({ guildKey: 'eko', category: 'reklam' }), false);
  assert.equal(getStaffDisplayName({ guildId: tmtGuildId }), 'TMT Destek Asistanı');
  assert.equal(getStaffDisplayName({ guildKey: 'eko' }), 'EkoYıldız Yetkili');

  const greet = buildInitialTicketGreeting({ guildKey: 'tmt', category: 'transfer', subject: 'Transfer: TA', description: '' });
  assert.match(greet, /TMT Transfer|OF-9/);
  assert.ok(!/EkoYıldız|İtemSatış|Shorts/i.test(greet));

  const mixedIdx = buildKnowledgeIndexFromTickets([
    {
      ticketId: 'TK-EKO-REKLAM',
      status: 'closed',
      guildId: '1367646464804655104',
      category: 'reklam',
      subject: 'Link atayim transfer reklam',
      messages: [
        { sender: 'staff', content: 'EkoYıldız İtemSatış linkini Eko atacak, Shorts 30 TL.' },
      ],
      closedAt: new Date(),
    },
    {
      ticketId: 'TK-TMT-CLOSED-1',
      status: 'closed',
      guildId: tmtGuildId,
      category: 'tmt_transfer',
      subject: 'Transfer link ve rütbe sınırı',
      messages: [
        { sender: 'user', content: 'Link atayim eski kamptan transfer olacağım' },
        { sender: 'staff', content: 'Transferlerde maksimum rütbemiz OF-9 dur; eski kamp linkini ve SS kanıtını bu kanala bırakıp TMT grubuna 11517908 katılabilirsiniz.' },
      ],
      closedAt: new Date(),
    },
  ]);

  let capturedSystem = '';
  const mockTmtAI = async (_msgs, systemPrompt) => {
    capturedSystem = systemPrompt;
    return 'Eski kampınızın Roblox grup linkini ve rütbe SS kanıtını bu kanala bırakabilirsiniz. Transferde maksimum rütbe OF-9 dur.';
  };

  // Kritik regresyon: TMT kullanıcısı "Link atayim" yazınca ASLA İtemSatış mesajı dönmemeli!
  const linkReply = await answerAsTicketStaff(
    {
      ticket: { ticketId: 'TK-TMT-NEW', guildId: tmtGuildId, category: 'tmt_transfer', subject: 'Transfer: TA', messages: [] },
      userMessage: 'Link atayim',
    },
    { chatWithAI: mockTmtAI, knowledgeOptions: { indexOverride: mixedIdx } }
  );
  assert.ok(!/İtemSatış|EkoYıldız|Shorts/i.test(linkReply));
  assert.ok(capturedSystem.includes('TMT | Turkish Armed Forces'));
  assert.ok(capturedSystem.includes('OF-9'));
  assert.ok(!capturedSystem.includes('Shorts 30 TL'));

  // Ticket öncesi TMT AI sorusu kapanan TMT arşivinden örnek çekmeli
  const preRes = await answerTmtPreTicketQuestion(
    { category: 'transfer', subject: 'Transfer link', question: 'Eski kamptan transfer olacağım link atayim' },
    { chatWithAI: mockTmtAI, knowledgeOptions: { indexOverride: mixedIdx } }
  );
  assert.ok(preRes.matchedExamples >= 1);
  assert.ok(!/İtemSatış|EkoYıldız/i.test(preRes.answer));
});
