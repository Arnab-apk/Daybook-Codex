// What is left of a plan: the 5-hour and weekly limits, drawn the same everywhere.
import { clockTime } from '../crew/engine.js';
import { C } from './colour.js';

export const left = (w) => Math.max(0, Math.min(100, Math.round(100 - w.used)));
export const leftColour = (n) => (n < 10 ? C.coral : n < 30 ? C.amber : C.pitch);
export const NAMES = { '5h': '5 hours', week: 'week' };

/** What to say when there are no numbers. Never a guess. */
export function whyNone(limits) {
  if (!limits || (limits.looking && !limits.signedIn)) return 'checking';
  if (!limits.installed) return 'not installed';
  if (limits.signedIn === false) return 'not connected';
  return limits.problem ? 'could not ask' : limits.note ?? 'limits not shared';
}

/** One short line: `Claude  5h 62%  week 81%`. Returns the end. */
export function drawLeft(canvas, x, y, name, limits, width = canvas.width) {
  let at = canvas.text(x, y, name.length > 6 ? `${name} ` : name.padEnd(7), { fg: C.chalk }, width - x);
  if (!limits?.windows.length) return canvas.text(at, y, whyNone(limits), { fg: limits?.signedIn === false ? C.coral   : C.mist }, width - at);
  for (const w of limits.windows) {
    const n = left(w);
    if (at + w.name.length + 7 > width) break;
    at = canvas.text(at, y, `${w.name} `, { fg: C.grey });
    at = canvas.text(at, y, `${n}%`.padEnd(5), { fg: leftColour(n), bold: n < 30 });
  }
  return at;
}

/** Full lines with a bar and the time it resets. Returns how many it drew. */
export function drawWindows(canvas, x, y, limits, width = canvas.width) {
  if (!limits?.windows.length) {
    canvas.text(x, y, whyNone(limits), { fg: limits?.signedIn === false || limits?.installed === false ? C.coral : C.grey }, width - x);
    return 1;
  }
  limits.windows.forEach((w, i) => {
    const n = left(w);
    canvas.text(x, y + i, (NAMES[w.name] ?? w.name).padEnd(8), { fg: C.grey });
    for (let k = 0; k < 16; k++) canvas.set(x + 8 + k, y + i, '━', k < Math.round((n * 16) / 100) || (k === 0 && n > 0) ? leftColour(n) : C.dusk);
    const at = canvas.text(x + 26, y + i, `${n}% left`, { fg: C.chalk });
    if (w.until) canvas.text(at, y + i, `, resets ${clockTime(w.until)}`, { fg: C.grey }, width - at);
  });
  return limits.windows.length;
}
