import { format, toPaise } from './money.js';

export function cartTotal(items) {
  return items.reduce((sum, item) => sum + toPaise(item.price) * item.qty, 0);
}

export function cartLabel(items) {
  return format(cartTotal(items));
}
