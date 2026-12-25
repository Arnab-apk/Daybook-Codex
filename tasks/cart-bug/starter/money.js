// All amounts are kept in paise. Prices arrive in rupees, as numbers or text.
export function toPaise(rupees) {
  return parseInt(rupees * 100);
}

export function format(paise) {
  return `₹${paise / 100}`;
}
