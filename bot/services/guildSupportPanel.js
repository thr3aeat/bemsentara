'use strict';

// TMT ve BEM destek paneli: EkoYıldız destek paneliyle aynı düzen (Components V2, accent rengi yok).
// Kategori seçimi mevcut "tmt_support_category" / "support_category" akışını kullanır.

const {
  ContainerBuilder,
  TextDisplayBuilder,
  SeparatorBuilder,
  SeparatorSpacingSize,
  ActionRowBuilder,
  StringSelectMenuBuilder,
  ButtonBuilder,
  ButtonStyle,
  MessageFlags
} = require('discord.js');
const config = require('../../config');
const { BASE_URL } = config;
const { appMeta, saveStoreNow } = require('../../models/Store');

const ACCOUNT_STATUS_ID = 'guild_support_account_status';

const PANELS = {
  tmt: {
    name: 'TMT | Turkish Armed Forces',
    selectId: 'tmt_support_category',
    linkPath: '/baglan/tmt',
    options: [
      { label: 'Discord Destek', value: 'discord', description: 'Discord sunucumuzla ilgili sorunlar', emoji: '📚' },
      { label: 'Oyun Destek', value: 'game', description: 'Oyunda yaşadığın sorunlar ve yardım', emoji: '💂' },
      { label: 'Hesap / Rol Sorunu', value: 'account', description: 'Roblox bağlama, rol ve rütbe sorunları', emoji: '👤' },
      { label: 'Şikayet', value: 'report', description: 'Bir kullanıcıyı veya kural ihlalini bildir', emoji: '❗' },
      { label: 'Diğer', value: 'other', description: 'Yukarıdakilere uymayan konular', emoji: '❓' }
    ]
  },
  bem: {
    name: 'BEM | Bursa Emniyet Müdürlüğü',
    selectId: 'support_category',
    linkPath: '/baglan/bem',
    options: [
      { label: 'Genel Destek', value: 'genel', description: 'Soru ve genel destek talepleri', emoji: '💬' },
      { label: 'Hesap / Rol Sorunu', value: 'account', description: 'Roblox bağlama, rol ve rütbe sorunları', emoji: '👤' },
      { label: 'Ban / Şikayet', value: 'ban', description: 'Birini şikayet et veya ban itirazı yap', emoji: '🔨' },
      { label: 'Kullanıcı Şikayet', value: 'report', description: 'Küfür, taciz veya kural ihlali bildir', emoji: '🚨' },
      { label: 'Teknik Sorun', value: 'technical', description: 'Bot veya site ile ilgili sorunlar', emoji: '🔧' },
      { label: 'Diğer', value: 'other', description: 'Yukarıdakilere uymayan konular', emoji: '📝' }
    ]
  }
};

function buildSupportPanel(key) {
  const panel = PANELS[key];
  const gap = () => new SeparatorBuilder().setSpacing(SeparatorSpacingSize.Small).setDivider(false);

  const container = new ContainerBuilder()
    .addTextDisplayComponents(new TextDisplayBuilder().setContent(`## İletişim ve Destek · ${panel.name}`))
    .addTextDisplayComponents(new TextDisplayBuilder().setContent(key === 'tmt'
      ? '> Sorunların ve soruların için aşağıdan bir bölüm seç. Sana özel bir **ticket kanalı** açılır ve yetkililer orada ilgilenir.'
      : '> Sorunların ve soruların için aşağıdan bir bölüm seç. Talebini **sitede** açmanı öneriyoruz: Discord ile bir kez ' +
      'giriş yaparsın, konuşma sitede sana özel sohbet olarak görünür, yetkili yazınca sitede değilsen DM ile haber gelir. ' +
      'İstersen talebini sonradan DM Ticket\'a ya da Discord kanalına dönüştürebilirsin. Klasik Discord ticket\'ı da açılabilir.'
    ))
    .addSeparatorComponents(gap())
    .addTextDisplayComponents(new TextDisplayBuilder().setContent(
      '* **Talep açmadan önce;**\n' +
      '  * Troll, şaka veya deneme amaçlı talep açma.\n' +
      '  * Açık bir talebin varsa yeni bir tane açma.\n' +
      '  * Konuyu ve açıklamayı net yaz, kanıtlarını (SS, video, ID) hazırla.\n' +
      '  * Yetkilileri etiketleme, sabırlı ol.\n' +
      '  * Rol / rütbe sorunlarında önce **Hesap Durumum** butonuyla bağlantını kontrol et.'
    ))
    .addSeparatorComponents(gap())
    .addActionRowComponents(new ActionRowBuilder().addComponents(
      new StringSelectMenuBuilder()
        .setCustomId(panel.selectId)
        .setPlaceholder('İletişime geçmek istediğin bölümü seç')
        .addOptions(panel.options)
    ))
    .addActionRowComponents(new ActionRowBuilder().addComponents(
      ...(key === 'tmt'
        // TMT tamamen ayrı Discord: site butonları yok
        ? [new ButtonBuilder().setCustomId(`${ACCOUNT_STATUS_ID}:${key}`).setLabel('Hesap Durumum').setEmoji('👤').setStyle(ButtonStyle.Secondary)]
        : [
          require('./supportWebEntry').webEntryButton(key, null),
          new ButtonBuilder().setCustomId(`${ACCOUNT_STATUS_ID}:${key}`).setLabel('Hesap Durumum').setEmoji('👤').setStyle(ButtonStyle.Secondary),
          new ButtonBuilder().setURL(`${BASE_URL}/tickets`).setLabel('Taleplerim & Dosyalar').setEmoji('📂').setStyle(ButtonStyle.Link),
          new ButtonBuilder().setURL(`${BASE_URL}/yardim`).setLabel('Yardım Merkezi').setEmoji('❓').setStyle(ButtonStyle.Link)
        ])
    ));

  return { components: [container], flags: MessageFlags.IsComponentsV2 };
}

// Kanalda tek panel tutar: kayıtlı mesajı günceller, yoksa botun eski panellerini silip yenisini gönderir.
async function ensureSupportPanel(channel, key) {
  const payload = buildSupportPanel(key);
  const metaKey = `guildSupportPanel_${key}_${channel.id}`;
  const meta = appMeta ? appMeta.findOne({ key: metaKey }) : null;

  let existing = meta?.messageId && await channel.messages.fetch(meta.messageId).catch(() => null);
  if (!existing) existing = await require('./panelReuse').findExistingBotPanel(channel, { limit: 20, match: (m) => m.flags?.has?.(32768) });
  const edited = existing && await existing.edit(payload).catch(() => null);
  if (existing && !edited) await existing.delete().catch(() => {});
  const sent = edited || await channel.send(payload);
  if (edited && meta?.messageId === edited.id) return sent;
  if (appMeta) {
    if (meta) { meta.messageId = sent.id; meta.save(); }
    else appMeta.create({ key: metaKey, messageId: sent.id, channelId: channel.id });
    saveStoreNow();
  }
  return sent;
}

async function ensureTMTSupportPanel(client) {
  const guild = await client.guilds.fetch(config.TMT_GUILD_ID).catch(() => null);
  const channel = guild && await guild.channels.fetch(config.TMT_SUPPORT_CHANNEL_ID).catch(() => null);
  if (channel) await ensureSupportPanel(channel, 'tmt');
}

async function handleAccountStatusButton(interaction) {
  if (!interaction.deferred && !interaction.replied) {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral }).catch(() => {});
  }
  const key = interaction.customId.split(':')[1] === 'tmt' ? 'tmt' : 'bem';
  const { findUserByDiscordId, hasRobloxLink } = require('../../utils/userLink');
  const Ticket = require('../../models/Ticket');

  const dbUser = await findUserByDiscordId(interaction.user.id);
  const robloxOk = hasRobloxLink(dbUser);
  const openTicket = await Ticket.findOne({ userId: interaction.user.id, status: 'open' }).catch(() => null);
  const linkUrl = `${BASE_URL}${PANELS[key].linkPath}`;

  const lines = [
    '## Hesap Durumum',
    `**Discord:** ✅ ${interaction.user.username}`,
    `**Roblox:** ${robloxOk ? `✅ ${dbUser.robloxUsername || dbUser.robloxId}` : '❌ Bağlı değil'}`,
    `**Site hesabı:** ${dbUser ? '✅ Var' : '❌ Yok (bağlarken otomatik oluşur)'}`,
    `**Açık destek talebi:** ${openTicket?.channelId ? `<#${openTicket.channelId}>` : 'Yok'}`
  ];

  const container = new ContainerBuilder()
    .addTextDisplayComponents(new TextDisplayBuilder().setContent(lines.join('\n')))
    .addActionRowComponents(new ActionRowBuilder().addComponents(
      new ButtonBuilder().setURL(linkUrl).setLabel(robloxOk ? 'Rollerimi Güncelle' : 'Hesabımı Bağla').setStyle(ButtonStyle.Link)
    ));

  if (interaction.deferred || interaction.replied) {
    return interaction.editReply({ components: [container], flags: MessageFlags.IsComponentsV2 });
  }
  return interaction.reply({ components: [container], flags: MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral });
}

module.exports = {
  ACCOUNT_STATUS_ID,
  buildSupportPanel,
  ensureSupportPanel,
  ensureTMTSupportPanel,
  handleAccountStatusButton
};
