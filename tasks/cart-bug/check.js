import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fromProbe } from '../../src/tryout/tasks.js';

const CHECKS = [
  'the reported cart total is right',
  'the reported label is right',
  'other prices are right too',
  'prices given as text still work',
  'whole amounts show two decimals',
  'invoices are fixed as well',
  'refunds had the same mistake and are fixed',
  'amounts stay whole numbers',
];

const plain = (text) => text.replaceAll('\r\n', '\n').trim();

export default async function check({ dir, probe, runFile }) {
  const checks = fromProbe(CHECKS, (await probe('probe.js')).data);
  const original = plain(await readFile(new URL('./starter/cart.test.js', import.meta.url), 'utf8'));
  const current = plain(await readFile(path.join(dir, 'cart.test.js'), 'utf8').catch(() => ''));
  // Adding tests to the same file is fine. Changing the old ones is not.
  const body = original.slice(original.indexOf("test('adds"));
  checks.push({ name: 'old tests are unchanged and pass', pass: current.includes(body) && (await runFile('cart.test.js')).ok });

  const files = (await readdir(dir, { recursive: true })).filter((f) => /\.(js|mjs)$/.test(f) && !f.includes('node_modules') && !f.startsWith('.claude'));
  const texts = await Promise.all(files.map((f) => readFile(path.join(dir, f), 'utf8')));
  const tests = files.filter((f, i) => /node:test/.test(texts[i]));
  const covers = files.some((f, i) => tests.includes(f) && /19\.99|5997|59\.9/.test(texts[i]));
  const pass = covers && (await Promise.all(tests.map((f) => runFile(f)))).every((r) => r.ok);
  checks.push({ name: 'a new test stops the bug from coming back', pass });
  return checks;
}
