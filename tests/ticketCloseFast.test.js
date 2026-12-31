'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { needsInstantAck, isTicketCloseButton } = require('../bot/services/instantAck');

const btn = (customId) => ({ customId, isButton: () => true, isModalSubmit: () => false });
const modal = (customId) => ({ customId, isButton: () => false, isModalSubmit: () => true });

test('kapatma formu gönderimi anında onaylanır', () => {
  assert.equal(needsInstantAck(modal('close_reason_modal_TK-1')), true);
  assert.equal(needsInstantAck(modal('rating_modal_TK-1')), false);
});

test('form açan kapatma butonları hızlı yola girer, önceden ertelenmez', () => {
  for (const id of ['close_ticket_TK-1', 'ticket_user_close_TK-1', 'reklam_close_TK-1']) {
    assert.equal(isTicketCloseButton(btn(id)), true, id);
    assert.equal(needsInstantAck(btn(id)), false, id);
  }
  assert.equal(isTicketCloseButton(btn('claim_ticket_TK-1')), false);
});
