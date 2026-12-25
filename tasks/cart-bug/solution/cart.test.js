import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cartLabel, cartTotal } from './cart.js';

test('adds up whole prices', () => {
  assert.equal(cartTotal([{ price: 10, qty: 2 }, { price: 5, qty: 1 }]), 2500);
});

test('an empty cart is zero', () => {
  assert.equal(cartTotal([]), 0);
});

test('shows rupees', () => {
  assert.equal(cartLabel([{ price: 12.25, qty: 1 }]), '₹12.25');
});
