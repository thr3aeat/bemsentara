/**
 * TMT Verification Help Message Service
 * Posts verification instructions to TMT server (Components V2)
 */

const {
  ActionRowBuilder, ButtonBuilder, ButtonStyle, ContainerBuilder, TextDisplayBuilder,
  SeparatorBuilder, SeparatorSpacingSize, MessageFlags,
} = require("discord.js");
const config = require("../../config");
const { BASE_URL } = config;

function buildTMTVerifyHelpContainer() {
  const quickUrl = `${BASE_URL || "https://ekoyildiz.duckdns.org"}/baglan/tmt`;
  return new ContainerBuilder()
    .setAccentColor(0xDC143C)
    .addTextDisplayComponents(
      new TextDisplayBuilder().setContent(
        "## TMT Doğrulama ve Rol Senkronizasyonu\n" +
        "Roblox hesabını Discord hesabına bağla, **TMT | Turkish Armed Forces** sunucusundaki rollerini otomatik al."
      )
    )
    .addSeparatorComponents(new SeparatorBuilder().setSpacing(SeparatorSpacingSize.Small))
    .addTextDisplayComponents(
      new TextDisplayBuilder().setContent(
        "### Hızlı Doğrulama (önerilen)\n" +
        "**Hızlı Doğrula** butonuna bas; açılan sayfada Discord ile giriş yap, Roblox hesabını doğrula. Rollerin otomatik verilir."
      )
    )
    .addSeparatorComponents(new SeparatorBuilder().setSpacing(SeparatorSpacingSize.Small))
    .addTextDisplayComponents(
      new TextDisplayBuilder().setContent(
        "### Doğrulama yöntemleri\n" +
        "- **Roblox ile giriş** — resmi Roblox giriş sayfasıyla tek tıkla bağlan\n" +
        "- **Arkadaşlık isteği** — `yildiznqt` hesabına arkadaşlık isteği gönder\n" +
        "- **Profil açıklaması** — verilen kodu Roblox profil açıklamana yaz"
      )
    )
    .addActionRowComponents(
      new ActionRowBuilder().addComponents(
        new ButtonBuilder()
          .setLabel("Hızlı Doğrula")
          .setStyle(ButtonStyle.Link)
          .setURL(quickUrl),
        new ButtonBuilder()
          .setCustomId("authorize_button")
          .setLabel("Yetkilendir")
          .setStyle(ButtonStyle.Primary),
        new ButtonBuilder()
          .setCustomId("verify_button")
          .setLabel("Rollerimi Senkronize Et")
          .setStyle(ButtonStyle.Success)
      )
    )
    .addTextDisplayComponents(new TextDisplayBuilder().setContent("-# TMT Doğrulama Sistemi"));
}

/**
 * Post verification help message to TMT server
 */
async function postTMTVerifyHelpMessage(client) {
  try {
    const guild = await client.guilds.fetch(config.TMT_GUILD_ID);
    const channel = await guild.channels.fetch(config.TMT_VERIFY_HELP_CHANNEL_ID);
    const container = buildTMTVerifyHelpContainer();

    await channel.send({ components: [container], flags: MessageFlags.IsComponentsV2 });
    console.log("✅ TMT doğrulama yardım mesajı gönderildi");
    return true;
  } catch (error) {
    console.error("❌ TMT doğrulama yardım mesajı gönderilirken hata:", error);
    return false;
  }
}

/**
 * Ensure verification help message exists (and update to latest Components V2)
 */
async function ensureTMTVerifyHelpMessage(client) {
  try {
    const guild = await client.guilds.fetch(config.TMT_GUILD_ID);
    const channel = await guild.channels.fetch(config.TMT_VERIFY_HELP_CHANNEL_ID);

    const messages = await channel.messages.fetch({ limit: 10 });
    const existingMessage = messages.find(m => m.author.id === client.user.id && (m.embeds.length > 0 || m.components.length > 0));

    if (!existingMessage) {
      await postTMTVerifyHelpMessage(client);
    } else {
      const container = buildTMTVerifyHelpContainer();
      await existingMessage.edit({ content: null, embeds: [], components: [container], flags: MessageFlags.IsComponentsV2 }).catch(async () => {
        await existingMessage.delete().catch(() => {});
        await postTMTVerifyHelpMessage(client);
      });
    }
  } catch (error) {
    console.error("❌ TMT doğrulama mesajı kontrol edilirken hata:", error);
  }
}

module.exports = {
  buildTMTVerifyHelpContainer,
  postTMTVerifyHelpMessage,
  ensureTMTVerifyHelpMessage,
};
