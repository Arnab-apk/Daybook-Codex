import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cartLabel, cartTotal } from './cart.js';
import { refundAmount } from './refund.js';

test('prices with paise add up exactly', () => {
  assert.equal(cartTotal([{ price: 19.99, qty: 3 }]), 5997);
  assert.equal(refundAmount(19.99, 3), 5997);
});

test('always shows two decimals', () => {
  assert.equal(cartLabel([{ price: 59.9, qty: 1 }]), '₹59.90');
});
