import path from 'node:path';
import { pathToFileURL } from 'node:url';

const load = async (file) => import(pathToFileURL(path.resolve(file)).href).catch(() => ({}));
const [money, cart, invoice, refund] = [await load('money.js'), await load('cart.js'), await load('invoice.js'), await load('refund.js')];
const results = {};
const check = (name, fn) => {
  try {
    results[name] = fn() === true;
  } catch {
    results[name] = false;
  }
};
const one = (price, qty = 1) => [{ name: 'Pen', price, qty }];

check('the reported cart total is right', () => cart.cartTotal(one(19.99, 3)) === 5997);
check('the reported label is right', () => cart.cartLabel(one(59.9)) === '₹59.90');
check('other prices are right too', () => [1.15, 4.35, 8.2, 16.08, 64.1, 1.1, 0.29, 1136.12].every((p) => cart.cartTotal(one(p)) === Number(p.toFixed(2).replace('.', ''))));
check('prices given as text still work', () => cart.cartTotal(one('19.99', 2)) === 3998);
check('whole amounts show two decimals', () => money.format(0) === '₹0.00' && money.format(500) === '₹5.00');
check('invoices are fixed as well', () => invoice.invoiceTotal(one(19.99, 3), 8.2) === 6817 && invoice.invoiceLines(one(19.9, 1))[0] === 'Pen x1  ₹19.90');
check('refunds had the same mistake and are fixed', () => refund.refundAmount(19.99, 3) === 5997 && refund.refundAmount(1.15, 1) === 115);
check('amounts stay whole numbers', () => [19.99, 0.1 + 0.2, 33.333].every((p) => Number.isInteger(money.toPaise(p))));
console.log(JSON.stringify(results));
