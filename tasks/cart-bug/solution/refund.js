import { toPaise } from './money.js';

// Refunds go straight to the payment provider, which wants paise.
export function refundAmount(price, qty) {
  return toPaise(price) * qty;
}
