// What an agent's answer and actions look like to a person. Shared by every harness.
import { realpathSync } from 'node:fs';
import path from 'node:path';

export const short = (text, max = 160) => {
  const line = String(text ?? '').replace(/\s+/g, ' ').trim();
  return line.length > max ? `${line.slice(0, max - 1)}…` : line;
};

/** Reads the last DONE: or NEEDS YOU: line of an answer. */
export function readOutcome(text) {
  const lines = String(text ?? '').split(/\r?\n/).map((l) => l.replace(/[*_`#>]/g, '').trim()).filter(Boolean);
  for (const line of lines.reverse()) {
    const m = line.match(/^(DONE|NEEDS YOU)\s*:\s*(.*)$/i);
    if (m) return { kind: m[1].toUpperCase() === 'DONE' ? 'done' : 'question', text: short(m[2], 400) };
  }
  return { kind: 'quiet', text: short(lines[0] ?? '', 400) };
}

const realDir = (dir) => {
  try {
    return realpathSync.native(dir);
  } catch {
    return dir;
  }
};
const outside = (file) => file.startsWith('..') || path.isAbsolute(file);

/** A file as seen from the project folder. A link can give that folder a second name. */
export function place(file, cwd) {
  if (!file) return '';
  const full = path.resolve(cwd, file);
  const seen = path.relative(cwd, full);
  const real = outside(seen) ? path.relative(realDir(cwd), full) : seen;
  return (outside(real) ? seen : real).replaceAll('\\', '/') || '.';
}

/** Session ids go on a command line, so nothing that looks like an option. */
export const isSession = (id) => typeof id === 'string' && /^[A-Za-z0-9][\w-]{0,99}$/.test(id);

/** A time in seconds, milliseconds or words, as milliseconds. */
export function time(value) {
  if (typeof value === 'number') return value > 1e12 ? value : value * 1000;
  const ms = Date.parse(value ?? '');
  return Number.isNaN(ms) ? null : ms;
}
