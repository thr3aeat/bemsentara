'use strict';

const { EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle } = require('discord.js');
const Ticket = require('../../models/Ticket');
const { chatWithAI } = require('./aiService');

// Dahili SSS (Sıkça Sorulan Sorular & Çözümler) Veritabanı
const FAQ_DATABASE = [
  {
    keywords: ['roblox', 'yetki', 'dogrula', 'doğrula', 'hesap', 'bagla', 'bağla', 'rowifi', 'grup', 'rütbe'],
    title: '🔐 Roblox Hesap Doğrulama & Rütbe Senkronizasyonu',
    solution: 'Roblox hesabınızı doğrulamak ve grup rütbenizi Discord yetkilerinize aktarmak için `/dogrula` veya `/authorize` komutunu çalıştırmanız yeterlidir.\n\nEğer grup rütbeniz güncellenmediyse `/update` komutunu deneyebilirsiniz.'
  },
  {
    keywords: ['maaş', 'maas', 'coin', 'bakiye', 'para', 'odul', 'ödül', 'günlük', 'gunluk'],
    title: '🪙 Maaş ve Coin Kazanma Rehberi',
    solution: 'Haftalık maaşınızı toplamak için sohbet üzerindeki **"Maaşımı Al"** butonuna basabilir veya `/gunluk-odul` komutunu kullanabilirsiniz.\n\nAyrıca sesli kanallarda vakit geçirerek ve destek biletleri çözerek ekstra coin kazanabilirsiniz.'
  },
  {
    keywords: ['ceza', 'mute', 'ban', 'itiraz', 'kodos', 'hapishane', 'uyarı', 'uyari'],
    title: '⚖️ Ceza İtirazı ve Sicil Sorgulama',
    solution: 'Cezanıza itiraz etmek için Mahkeme kanalından `/istinaf-basvuru` yapabilir veya adli sicilinizi görmek için `/sabika-kaydi` komutunu kullanabilirsiniz.'
  },
  {
    keywords: ['birim', 'alım', 'alim', 'katıl', 'katil', 'sınav', 'sinav', 'başvuru'],
    title: '🛡️ Birim Katılımı ve Sınav Süreci',
    solution: 'Birime (Ban, Ses veya Sohbet) katılmak için `/birim-alimi` komutunu kullanarak AI destekli sınavı başlatabilirsiniz. Minimum 8/10 başarı ile rütbe elde edersiniz.'
  },
  {
    keywords: ['reklam', 'fiyat', 'tanıtım', 'tanitim', 'sponsor', 'ödeme'],
    title: '📢 Reklam & Sponsorluk Paketleri',
    solution: 'Sunucumuzda reklam vermek için paket fiyatlarımız:\n• Shorts Reklamı: **30₺**\n• Video Altı Link: **50₺**\n• Özel Sponsorluk / Banner: **100₺**\n\nYetkililerimiz ödeme detayları için sizinle hemen ilgilenecektir.'
  }
];

const TMT_FAQ_DATABASE = [
  {
    keywords: ['transfer', 'eski kamp', 'rütbe taşı', 'rutbe tasi', 'of-9', 'paşa', 'general'],
    title: '🔄 TMT Ordu Rütbe Transfer Rehberi',
    solution: 'Transfer başvurularında verilebilecek **en yüksek rütbe OF-9**\'dur (üstü için `tmt.my.to/formlar` üzerinden Üst General formu doldurulur).\n\nÖnce TMT Roblox grubuna katılın (`https://www.roblox.com/groups/11517908`), ardından eski kamp rütbe ekran görüntüsünü (SS), grup linkini ve Roblox adınızı bu kanala bırakın.'
  },
  {
    keywords: ['roblox', 'yetki', 'dogrula', 'doğrula', 'hesap', 'bagla', 'bağla', 'rowifi', 'grup', 'rütbe', 'update'],
    title: '🔐 TMT Roblox Doğrulama & Rütbe Senkronizasyonu',
    solution: 'Roblox hesabınızı doğrulamak ve TMT grup rütbenizi Discord rollerinize aktarmak için `#doğrulama` kanalındaki **Hızlı Doğrula** butonunu veya `/authorize` ardından `/update` komutunu kullanabilirsiniz.\n\nHesap aktarımı için eski ve yeni Roblox kullanıcı adınızı yazmanız yeterlidir (e-posta/şifre paylaşmayın).'
  },
  {
    keywords: ['çift kamp', 'rakip', 'acemi er', 'çekildi', 'cekildi', 'tos', 'tnc', 'btk'],
    title: '⚠️ TMT Çift-Kamp & Rütbe İnceleme',
    solution: 'Rakip askeri kamp tespiti nedeniyle rütbeniz Acemi Er\'e düşürüldüyse tüm rakip kamp gruplarından tamamen çıkıp Roblox kullanıcı adınızı bu kanala yazın; TMT yetkililerimiz kontrol edip değerlendirecektir.'
  },
  {
    keywords: ['mobil', 'freecam', 'bug', 'hata', 'komut', 'panel', 'oyun'],
    title: '🎮 TMT Oyun Destek & Hata Bildirimi',
    solution: 'Oyun içi hata ve panel sorunları için Roblox kullanıcı adınızı, cihaz bilginizi (PC/Mobil) ve varsa ekran görüntüsünü bu kanala bırakın; genel oyun bugları `#oyun-öneri-hata` kanalından da takip edilir.'
  }
];

/**
 * Kullanıcı mesajından ve geçmiş arşiv kapatılmış biletlerden en uygun çözümü bulur.
 */
async function findBestResolution(userMessage, category, ticket = null) {
  try {
    if (!userMessage || userMessage.trim().length < 4) return null;

    const lowerMsg = userMessage.toLowerCase();
    const { isTmtTicketContext } = require('../../server/services/ticketStaffAIService');
    const isTmt = isTmtTicketContext(ticket || { category });
    const faqList = isTmt ? TMT_FAQ_DATABASE : FAQ_DATABASE;

    // 1. SSS Veritabanında Kelime/Puan Eşleştirmesi
    let bestFaqMatch = null;
    let maxMatchCount = 0;

    for (const faq of faqList) {
      let matches = 0;
      for (const kw of faq.keywords) {
        if (lowerMsg.includes(kw)) matches++;
      }
      if (matches > maxMatchCount && matches >= 1) {
        maxMatchCount = matches;
        bestFaqMatch = faq;
      }
    }

    if (bestFaqMatch) {
      return {
        matched: true,
        confidence: 0.85,
        title: bestFaqMatch.title,
        solution: bestFaqMatch.solution,
        source: isTmt ? 'TMT SSS & Kapanan Ticket Rehberi' : 'SSS Veritabanı'
      };
    }

    // 2. Arşivlenmiş ve Çözülmüş Biletlerde Arama (TMT ise yalnızca TMT havuzu!)
    if (isTmt) {
      const { buildCompactKnowledgePromptBlock } = require('../../server/services/ticketKnowledgeTrainer');
      const hit = await buildCompactKnowledgePromptBlock({
        query: userMessage,
        category,
        guildId: ticket?.guildId || String(require('../../config').TMT_GUILD_ID || '1546319697526390806'),
        excludeTicketId: ticket?.ticketId,
        maxExamples: 1,
        maxTotalChars: 420,
      }).catch(() => null);
      if (hit?.examples?.[0]?.entry?.answer && hit.topConfidence >= 0.45) {
        return {
          matched: true,
          confidence: hit.topConfidence,
          title: `📁 TMT Arşiv Çözümü`,
          solution: hit.examples[0].entry.answer,
          source: 'TMT Bilet Arşivi'
        };
      }
    } else {
      const closedTickets = require('./tmtTicketConfig').withoutTmt(await Ticket.find({
        status: 'closed',
        closeReason: { $exists: true, $ne: '' }
      }).sort({ updatedAt: -1 })).slice(0, 20);

      for (const t of closedTickets) {
        if (t.subject && lowerMsg.includes(t.subject.toLowerCase())) {
          return {
            matched: true,
            confidence: 0.80,
            title: `📁 Arşiv Çözümü: ${t.subject}`,
            solution: t.closeReason || 'Bu bilet daha önce benzer konuda çözüme kavuşturulmuştur.',
            source: 'Bilet Arşivi'
          };
        }
      }
    }

    // 3. AI ile Akıllı Analiz (Fallback)
    const prompt = isTmt
      ? `TMT (Roblox Türk Askeri Kampı) destek sorusuna göre yalnızca TMT kurallarına uygun (EkoYıldız/reklamdan bahsetmeden) kısa çözüm üret.\nKullanıcı Mesajı: "${userMessage}"\nNet çözüm yoksa "YETERSİZ" yaz.`
      : `Aşağıdaki kullanıcı sorununa göre sıkça sorulan sorulara dayalı kısa bir çözüm üret.\nKullanıcı Mesajı: "${userMessage}"\nEğer bilinen net bir yanıt varsa çözüm metnini ver, aksi halde "YETERSİZ" cevabını ver.`;

    const aiRes = await chatWithAI(
      prompt,
      isTmt
        ? 'Sen TMT | Turkish Armed Forces destek asistanısın. Asla EkoYıldız, reklam veya İtemSatıştan bahsetme. Türkçe, max 200 karakter.'
        : 'Sen destek biletlerini otomasyonla çözen akıllı asistanısın. Türkçe, max 200 karakter.'
    ).catch(() => null);

    if (aiRes && !aiRes.toUpperCase().includes('YETERSİZ')) {
      return {
        matched: true,
        confidence: 0.75,
        title: isTmt ? '🤖 TMT Destek AI Çözüm Önerisi' : '🤖 Yapay Zeka Tarafından Üretilen Çözüm Önerisi',
        solution: aiRes,
        source: isTmt ? 'TMT AI Auto-Resolver' : 'AI Smart Auto-Resolver'
      };
    }

    return null;
  } catch (err) {
    console.error('[ticketAIAutoResolver] findBestResolution hatası:', err.message);
    return null;
  }
}

/**
 * Bilete gelen ilk mesaja otomatik çözüm önerisi embed'i gönderir
 */
async function processTicketMessageForAutoResolution(ticket, message, client) {
  try {
    if (!message || !message.content || message.author.bot) return;

    const resolution = await findBestResolution(message.content, ticket.category, ticket);
    if (!resolution || !resolution.matched) return;

    const channel = await client.channels.fetch(ticket.channelId).catch(() => null);
    if (!channel || !channel.isTextBased()) return;

    const { isTmtTicketContext } = require('../../server/services/ticketStaffAIService');
    const isTmt = isTmtTicketContext(ticket);

    const embed = new EmbedBuilder()
      .setColor(isTmt ? 0xDC143C : 0x3498DB)
      .setTitle(isTmt ? '🤖 TMT Destek AI: Otomatik Çözüm Önerisi' : `🤖 AI Akıllı Bilet Asistanı: Otomatik Çözüm Önerisi`)
      .setDescription(
        `Merhaba <@${ticket.userId}>!\n\n` +
        `Yazdığınız mesaja göre arşiv veritabanımızdan olası bir çözüm önerisi tespit ettik:\n\n` +
        `### ${resolution.title}\n` +
        `> ${resolution.solution.replace(/\n/g, '\n> ')}\n\n` +
        `*Kaynak: ${resolution.source}*\n\n` +
        `**Aradığınız cevap bu mu? Aşağıdaki butonlardan birini seçin:**`
      )
      .setFooter({ text: isTmt ? 'TMT | Turkish Armed Forces Destek AI' : 'EkoYıldız AI Auto-Resolver V2.0' })
      .setTimestamp();

    const row = new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId(`btn_ticket_smart_resolve_${ticket.ticketId}`)
        .setLabel('✅ Sorunumu Çözdü (Bileti Kapat)')
        .setStyle(ButtonStyle.Success),
      new ButtonBuilder()
        .setCustomId(`btn_ticket_smart_need_staff_${ticket.ticketId}`)
        .setLabel('👨‍💻 Yetkiliye Aktar')
        .setStyle(ButtonStyle.Secondary)
    );

    await channel.send({ embeds: [embed], components: [row] });
  } catch (err) {
    console.error('[ticketAIAutoResolver] processTicketMessageForAutoResolution hatası:', err.message);
  }
}

/**
 * Akıllı çözüm butonlarına tıklamaları işler
 */
async function handleSmartResolveButton(interaction) {
  const { customId, client } = interaction;
  // Defer başarısızsa (etkileşim zaten yanıtlanmış) editReply InteractionNotReplied fırlatır; dur
  if (!interaction.deferred && !interaction.replied) {
    const ok = await interaction.deferReply({ ephemeral: true }).then(() => true, () => false);
    if (!ok) return true;
  }
  try {
    const ticketId = customId.replace('btn_ticket_smart_resolve_', '').replace('btn_ticket_smart_need_staff_', '');
    const ticket = await Ticket.findOne({ ticketId });

    if (!ticket) {
      return interaction.editReply({ content: '❌ Bilet kaydı bulunamadı.' });
    }

    if (customId.startsWith('btn_ticket_smart_resolve_')) {
      ticket.status = 'closed';
      ticket.closedAt = new Date();
      ticket.closedBy = interaction.user.id;
      ticket.closeReason = 'AI Akıllı Auto-Resolver tarafından çözüldü ve kapatıldı.';
      ticket.solvedByAI = true;
      await ticket.save();

      // Kanalı güncelle ve kapat
      const channel = await client.channels.fetch(ticket.channelId).catch(() => null);
      if (channel) {
        const closedEmbed = new EmbedBuilder()
          .setColor(0x2ECC71)
          .setTitle('🎉 Bilet Başarıyla AI Tarafından Çözüldü ve Kapatıldı!')
          .setDescription(
            `Kullanıcı <@${interaction.user.id}> sunduğumuz otomatik çözümü onayladı.\n` +
            `Yetkili müdahalesine gerek kalmadan bilet istatistiklere işlendi ve arşivlendi.`
          )
          .setTimestamp();

        await channel.send({ embeds: [closedEmbed] });
        setTimeout(async () => {
          await channel.delete().catch(() => {});
        }, 5000);
      }

      try {
        const { sendTicketCloseRatingDM } = require("./ticketRatingService");
        await sendTicketCloseRatingDM(ticket, "AI Auto-Resolver", ticket.closeReason, client);
      } catch (_) {}

      return interaction.editReply({ content: '✅ Biletiniz otomatik olarak çözüldü olarak işaretlendi ve kapatıldı. İletişiminiz için teşekkür ederiz!' });
    }

    if (customId.startsWith('btn_ticket_smart_need_staff_')) {
      return interaction.editReply({ content: '👍 Talebiniz yetkililerimize iletildi. En kısa sürede yetkili ekibimiz biletinize dönüş yapacaktır!' });
    }
  } catch (err) {
    console.error('[ticketAIAutoResolver] handleSmartResolveButton hatası:', err.message);
    return interaction.editReply({ content: `❌ İşlem sırasında hata oluştu: ${err.message}` });
  }
}

module.exports = {
  FAQ_DATABASE,
  findBestResolution,
  processTicketMessageForAutoResolution,
  handleSmartResolveButton
};
