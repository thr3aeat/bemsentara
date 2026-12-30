'use strict';

/**
 * Discord bir etkileşime 3 saniye içinde yanıt ister. Buradaki etkileşimler her durumda gizli
 * (ephemeral) yanıt verir ve form açmaz; bu yüzden alınır alınmaz güvenle ertelenebilir.
 * Form açan (showModal) ya da mesajı yerinde güncelleyen (update) butonları buraya EKLEME.
 */

const INSTANT_MODALS = /^(tmt_transfer_modal$|(tmt_|ekoyildiz_)?support_modal_)/;
const INSTANT_BUTTONS = /^((verify|authorize)_button$|ticket_staff_panel_|ticket_user_info_|guild_support_account_status)/;

function needsInstantAck(interaction) {
  const id = interaction.customId || '';
  if (interaction.isModalSubmit()) return INSTANT_MODALS.test(id);
  if (interaction.isButton()) return INSTANT_BUTTONS.test(id);
  return false;
}

module.exports = { needsInstantAck };
