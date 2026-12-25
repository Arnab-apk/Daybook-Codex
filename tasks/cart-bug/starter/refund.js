// Refunds go straight to the payment provider, which wants paise.
export function refundAmount(price, qty) {
  return Math.floor(price * 100) * qty;
}
