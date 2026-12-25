import { format, toPaise } from './money.js';

export function invoiceTotal(lines, shipping = 0) {
  return lines.reduce((sum, line) => sum + toPaise(line.price) * line.qty, toPaise(shipping));
}

export function invoiceLines(lines) {
  return lines.map((line) => `${line.name} x${line.qty}  ${format(toPaise(line.price) * line.qty)}`);
}
