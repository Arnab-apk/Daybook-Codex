// A grid of character cells. Views paint on it, and the terminal gets only the
// rows that changed.

const DEFAULT = -1;
const segmenter = new Intl.Segmenter('en', { granularity: 'grapheme' });
const WIDE = /^(?:\p{Emoji_Presentation}|.*\uFE0F|[\u1100-\u115F\u2E80-\u303E\u3041-\uA4CF\uAC00-\uD7A3\uF900-\uFAFF\uFE30-\uFE6F\uFF00-\uFF60\uFFE0-\uFFE6]|[\u{1F300}-\u{1FAFF}\u{20000}-\u{3FFFD}])/u;
const CONTROL = /[\u0000-\u001F\u007F-\u009F\u200E\u200F\u202A-\u202E\u2066-\u2069]/g;

const widths = new Map();
function cellWidth(g) {
  if (g.length === 1 && g < '\u0300') return 1;
  let w = widths.get(g);
  if (w === undefined) {
    // Emoji take two cells. For the rest, terminals add up the letters, which
    // matters for scripts like Devanagari, where a sign can take its own cell.
    w = WIDE.test(g) ? 2 : [...g].reduce((n, c) => n + (/[\p{Mn}\p{Me}\p{Cf}]/u.test(c) ? 0 : 1), 0);
    if (widths.size > 5000) widths.clear();
    widths.set(g, w);
  }
  return w;
}

const PLAIN = /^[\x20-\x7E]*$/;
export const graphemes = (text) => (PLAIN.test(text) ? [...text] : [...segmenter.segment(text)].map((s) => s.segment));
export const safe = (text) => String(text ?? '').replace(CONTROL, ' ');
export const textWidth = (text) => (PLAIN.test(text) ? text.length : graphemes(text).reduce((n, g) => n + cellWidth(g), 0));

export function clip(text, max) {
  text = safe(text);
  if (max <= 0) return '';
  if (textWidth(text) <= max) return text;
  let out = '';
  let n = 0;
  for (const g of graphemes(text)) {
    const w = cellWidth(g);
    if (n + w > max - 1) break;
    out += g;
    n += w;
  }
  return `${out}…`;
}

/** Keeps the end of a text in view, for typing. */
export function clipStart(text, max) {
  const all = graphemes(safe(text));
  let n = 0;
  let i = all.length;
  while (i > 0 && n + cellWidth(all[i - 1]) <= max) n += cellWidth(all[--i]);
  return all.slice(i).join('');
}

export function wrap(text, max) {
  if (max <= 0) return [];
  const lines = [];
  for (const raw of String(text ?? '').split(/\r?\n/)) {
    let line = '';
    let n = 0;
    for (let word of safe(raw.replaceAll('\t', '  ')).split(/(?<= )/)) {
      let w = textWidth(word);
      if (n && n + textWidth(word.trimEnd()) > max) {
        lines.push(line.trimEnd());
        line = '';
        n = 0;
      }
      while (w > max && textWidth(word.trimEnd()) > max) {
        let part = '';
        let pn = 0;
        const rest = graphemes(word);
        while (rest.length && pn + cellWidth(rest[0]) <= max) {
          pn += cellWidth(rest[0]);
          part += rest.shift();
        }
        if (!part) rest.shift(); // A wide character in a one-cell column.
        lines.push(part);
        word = rest.join('');
        w = textWidth(word);
      }
      line += word;
      n += w;
    }
    lines.push(line.trimEnd());
  }
  return lines;
}

export class Canvas {
  constructor(width, height) {
    this.resize(width, height);
  }

  resize(width, height) {
    this.width = width;
    this.height = height;
    const size = width * height;
    this.ch = new Array(size).fill(' ');
    this.fg = new Int32Array(size).fill(DEFAULT);
    this.bg = new Int32Array(size).fill(DEFAULT);
    this.at = new Uint8Array(size);
  }

  clear() {
    this.ch.fill(' ');
    this.fg.fill(DEFAULT);
    this.bg.fill(DEFAULT);
    this.at.fill(0);
  }

  set(x, y, ch, fg = DEFAULT, bg = DEFAULT, at = 0) {
    x |= 0;
    y |= 0;
    if (x < 0 || y < 0 || x >= this.width || y >= this.height) return;
    const i = y * this.width + x;
    this.tidy(i, x, ch);
    this.ch[i] = ch;
    this.fg[i] = fg;
    if (bg !== DEFAULT) this.bg[i] = bg;
    this.at[i] = at;
  }

  /** Painting over half of a wide character removes all of it, or the row would shift. */
  tidy(i, x, ch) {
    if (this.ch[i] === '' && ch !== '') {
      let from = i;
      while (from > i - x && this.ch[from] === '') from--;
      for (let k = from; k < i; k++) this.ch[k] = ' ';
    }
    for (let k = i + 1; k < i - x + this.width && this.ch[k] === ''; k++) this.ch[k] = ' ';
  }

  /** style: { fg, bg, bold, dim, underline } where fg can be a function of the position. */
  text(x, y, text, style = {}, max = this.width - x) {
    if (y < 0 || y >= this.height || max <= 0) return x;
    const at = (style.bold ? 1 : 0) | (style.dim ? 2 : 0) | (style.underline ? 4 : 0);
    let at_x = x;
    let i = 0;
    for (const g of graphemes(clip(text, max))) {
      const w = cellWidth(g);
      if (!w) {
        // Joins the letter before it, as in many Indian scripts.
        const before = y * this.width + at_x - 1;
        if (at_x > 0 && at_x <= this.width) this.ch[before] += g;
        continue;
      }
      const fg = typeof style.fg === 'function' ? style.fg(i, at_x, y) : (style.fg ?? DEFAULT);
      if (at_x + w <= this.width) {
        this.set(at_x, y, g, fg, style.bg ?? DEFAULT, at);
        for (let k = 1; k < w; k++) this.set(at_x + k, y, '', fg, style.bg ?? DEFAULT, at);
      }
      at_x += w;
      i++;
    }
    return at_x;
  }

  /** True for an empty cell that is not next to a word. */
  free(x, y) {
    if (x < 0 || y < 0 || x >= this.width || y >= this.height) return false;
    const row = y * this.width;
    for (let i = Math.max(0, x - 1); i <= Math.min(this.width - 1, x + 1); i++) if (this.ch[row + i] !== ' ') return false;
    return true;
  }

  fill(x, y, w, h, bg, ch = ' ') {
    for (let row = Math.max(0, y); row < Math.min(this.height, y + h); row++) {
      for (let col = Math.max(0, x); col < Math.min(this.width, x + w); col++) {
        const i = row * this.width + col;
        this.tidy(i, col, ch);
        this.ch[i] = ch;
        this.fg[i] = DEFAULT;
        this.bg[i] = bg;
        this.at[i] = 0;
      }
    }
  }

  box(x, y, w, h, { fg = DEFAULT, title = '', titleStyle } = {}) {
    if (w < 2 || h < 2) return;
    for (let i = 1; i < w - 1; i++) {
      this.set(x + i, y, '─', fg);
      this.set(x + i, y + h - 1, '─', fg);
    }
    for (let j = 1; j < h - 1; j++) {
      this.set(x, y + j, '│', fg);
      this.set(x + w - 1, y + j, '│', fg);
    }
    this.set(x, y, '╭', fg);
    this.set(x + w - 1, y, '╮', fg);
    this.set(x, y + h - 1, '╰', fg);
    this.set(x + w - 1, y + h - 1, '╯', fg);
    if (title) this.text(x + 2, y, ` ${clip(title, w - 6)} `, titleStyle ?? { fg, bold: true });
  }

  /** Two pixels per cell, one above the other. rows: strings, palette: letter to colour. */
  pixels(x, y, rows, palette) {
    for (let r = 0; r < rows.length; r += 2) {
      const top = rows[r];
      const bottom = rows[r + 1] ?? '';
      for (let c = 0; c < top.length; c++) {
        const a = palette[top[c]];
        const b = palette[bottom[c]];
        if (a === undefined && b === undefined) continue;
        if (a !== undefined && b !== undefined) this.set(x + c, y + r / 2, '▀', a, b);
        else this.set(x + c, y + r / 2, a !== undefined ? '▀' : '▄', a ?? b);
      }
    }
  }

  row(y, encode) {
    let out = '';
    let last = '';
    const from = y * this.width;
    let end = this.width;
    while (end > 0 && this.ch[from + end - 1] === ' ' && this.bg[from + end - 1] === DEFAULT) end--;
    for (let x = 0; x < end; x++) {
      const i = from + x;
      if (this.ch[i] === '') continue; // Covered by the wide character before it.
      const style = encode(this.fg[i], this.bg[i], this.at[i]);
      if (style !== last) {
        out += style;
        last = style;
      }
      out += this.ch[i];
    }
    return last ? `${out}\x1b[0m` : out;
  }

  /** The picture as plain text, for tests. */
  toString() {
    return Array.from({ length: this.height }, (_, y) => this.row(y, () => '')).join('\n');
  }
}
