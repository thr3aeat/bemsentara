'use strict';

// Discord destek panellerinden web destek sistemine giriş.
// Kullanıcı kategori seçtiğinde önce "Sitede aç (önerilen)" / "Discord'da manuel aç" seçimi sunulur.
// Sitede açılan talepte Discord kanalı yalnızca yetkililere görünür, konuşma sitede (veya DM'de) akar.
// Manuel Discord akışı olduğu gibi korunur.

const { ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder } = require('discord.js');
const config = require('../../config');

const MANUAL_PREFIX = 'support_manual:';

// Discord select menüsü → web sunucu anahtarı
const SELECT_GUILD = {
  ekoyildiz_support_category: 'eko',
  tmt_support_category: 'tmt',
  support_category: 'bem'
};

// Discord kategori değeri → web kategori anahtarı
const CATEGORY_MAP = {
  diger_destek: 'genel',
  sikayet_destek: 'report',
  kullanici_destek: 'kullanici',
  yonetim_destek: 'yonetim',
  reklam_destek: 'reklam'
};

function siteUrl() {
  return config.PUBLIC_SITE_URL || config.BASE_URL;
}

function webTicketUrl(guildKey, category) {
  const params = new URLSearchParams();
  if (guildKey) params.set('guild', guildKey);
  if (category) params.set('category', CATEGORY_MAP[category] || category);
  params.set('src', 'discord');
  return `${siteUrl()}/tickets/new?${params.toString()}`;
}

function webEntryButton(guildKey, category, label = "Web'den Talep Aç (Önerilen)") {
  return new ButtonBuilder().setURL(webTicketUrl(guildKey, category)).setLabel(label).setEmoji('🌐').setStyle(ButtonStyle.Link);
}

/** Kategori seçimi sonrası gösterilen tercih ekranı. */
function buildChoiceReply(selectId, category, categoryLabel) {
  const guildKey = SELECT_GUILD[selectId] || 'eko';
  const isReklam = /reklam/.test(category);
  const embed = new EmbedBuilder()
    .setColor(isReklam ? 0xff9f0a : 0x0071e3)
    .setTitle(`${isReklam ? '📢' : '🎫'} ${categoryLabel || 'Destek Talebi'}`)
    .setDescription(
      '**Talebini sitede açmanı öneriyoruz.** Discord ile bir kez giriş yaparsın, sonra:\n' +
      '• Konuşma sitede sana özel bir sohbet olarak görünür, kanal kalabalığına karışmaz.\n' +
      '• Yetkili yazdığında sitede değilsen **DM ile haber veririz**.\n' +
      '• İstersen talebini sonradan **DM Ticket**\'a veya **Sunucu Ticket**\'ına dönüştürebilirsin.\n' +
      (isReklam ? '• Reklam paketlerini, fiyatları ve ödeme seçeneklerini aynı ekranda görürsün.\n' : '') +
      '\nAlışık olduğun Discord ticket\'ını tercih edersen **Discord\'da Aç** butonunu kullan.'
    );
  const row = new ActionRowBuilder().addComponents(
    webEntryButton(guildKey, category, isReklam ? "Sitede Reklam Talebi Aç (Önerilen)" : "Sitede Aç (Önerilen)"),
    new ButtonBuilder().setCustomId(`${MANUAL_PREFIX}${selectId}:${category}`).setLabel("Discord'da Aç").setEmoji('💬').setStyle(ButtonStyle.Secondary)
  );
  return { embeds: [embed], components: [row], ephemeral: true };
}

/**
 * "Discord'da Aç" butonu: orijinal select akışını (modal, reklam, eposta) aynen çalıştırır.
 */
async function handleManualButton(interaction) {
  const [selectId, category] = interaction.customId.slice(MANUAL_PREFIX.length).split(':');
  if (!SELECT_GUILD[selectId] || !category) {
    return interaction.reply({ content: '❌ Geçersiz seçim.', ephemeral: true });
  }
  const proxy = new Proxy(interaction, {
    get(target, prop) {
      if (prop === 'customId') return selectId;
      if (prop === 'values') return [category];
      if (prop === '__supportManual') return true;
      const val = target[prop];
      return typeof val === 'function' ? val.bind(target) : val;
    }
  });
  const { handleSelectInteraction } = require('../handlers/selectHandler');
  return handleSelectInteraction(proxy);
}

module.exports = {
  MANUAL_PREFIX,
  SELECT_GUILD,
  webTicketUrl,
  webEntryButton,
  buildChoiceReply,
  handleManualButton
};
