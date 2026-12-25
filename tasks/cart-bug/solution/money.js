// All amounts are kept in paise. Prices arrive in rupees, as numbers or text.
export function toPaise(rupees) {
  // 19.99 * 100 is 1998.9999999999998, and 1.005 * 100 is 100.49999999999999.
  // The tiny nudge undoes that before rounding.
  const value = Number(rupees) * 100;
  return Math.sign(value) * Math.round(Math.abs(value) + 1e-6);
}

export function format(paise) {
  return `₹${(paise / 100).toFixed(2)}`;
}
