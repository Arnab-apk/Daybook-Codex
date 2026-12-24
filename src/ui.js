// Terminal output and questions. Plain text when colours are off or piped.
import { createInterface } from 'node:readline/promises';
import { stdin, stdout, stderr } from 'node:process';
import { stripVTControlCharacters, styleText } from 'node:util';

const colour = (stdout.isTTY && !process.env.NO_COLOR) || process.env.FORCE_COLOR;
const paint = (style) => (text) => (colour ? styleText(style, String(text), { validateStream: false }) : String(text));

export const bold = paint('bold');
export const dim = paint('dim');
export const green = paint('green');
export const red = paint('red');
export const yellow = paint('yellow');
export const cyan = paint('cyan');

export const say = (text = '') => stdout.write(`${text}\n`);
export const isInteractive = () => Boolean(stdin.isTTY && stdout.isTTY);

/** Names and descriptions come from strangers: strip anything that drives the terminal. */
export const clean = (text) => stripVTControlCharacters(String(text)).replace(/[\u0000-\u001F\u007F-\u009F]/g, ' ');

export const width = (text) => stripVTControlCharacters(text).length;
export const pad = (text, size) => text + ' '.repeat(Math.max(0, size - width(text)));

export function table(rows, indent = '  ') {
  const sizes = [];
  for (const row of rows) row.forEach((cell, i) => (sizes[i] = Math.max(sizes[i] ?? 0, width(cell))));
  return rows.map((row) => (indent + row.map((cell, i) => (i === row.length - 1 ? cell : pad(cell, sizes[i]))).join('  ')).trimEnd()).join('\n');
}

export function progress(label) {
  if (!stderr.isTTY) return { update() {}, done() {} };
  const show = (text) => stderr.write(`\r\x1b[2K${text}`);
  show(label);
  return { update: (text) => show(`${label} ${text}`), done: () => show('') };
}

async function question(text) {
  const rl = createInterface({ input: stdin, output: stdout });
  try {
    return (await rl.question(text)).trim();
  } finally {
    rl.close();
  }
}

export async function choose(title, options, fallback) {
  say(`\n${bold(title)}`);
  options.forEach((o, i) => say(`  ${i + 1}) ${o.label}${o.value === fallback ? dim(' (suggested)') : ''}`));
  for (;;) {
    const answer = await question(`Number, or Enter for the suggestion: `);
    if (!answer) return fallback;
    const picked = options[Number(answer) - 1];
    if (picked) return picked.value;
    say(`Type a number from 1 to ${options.length}.`);
  }
}

export async function chooseMany(title, options, fallback) {
  say(`\n${bold(title)}`);
  options.forEach((o, i) => say(`  ${i + 1}) ${o.label}${fallback.includes(o.value) ? dim(' (suggested)') : ''}`));
  for (;;) {
    const answer = await question('Numbers like 1,3. Enter for the suggestion, 0 for none: ');
    if (!answer) return fallback;
    if (answer === '0') return [];
    const picked = answer.split(/[\s,]+/).filter(Boolean).map((n) => options[Number(n) - 1]);
    if (picked.length && picked.every(Boolean)) return [...new Set(picked.map((o) => o.value))];
    say(`Type numbers from 1 to ${options.length}.`);
  }
}

export async function confirm(text, fallback = false) {
  const answer = (await question(`${text} ${fallback ? '[Y/n]' : '[y/N]'} `)).toLowerCase();
  return answer ? ['y', 'yes'].includes(answer) : fallback;
}
