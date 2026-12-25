// Owns the terminal: the alternate screen, keys, resizing and putting
// everything back the way it was, whatever happens.
import { Canvas } from './canvas.js';
import { colourDepth, encoder } from './colour.js';

// The other screen, no cursor, marked pastes, mouse clicks, and the old window title put aside.
const ON = '\x1b[22;2t\x1b[?1049h\x1b[?25l\x1b[?2004h\x1b[?1000h\x1b[?1006h\x1b[2J';
const OFF = '\x1b[0m\x1b[?1006l\x1b[?1000l\x1b[?2004l\x1b[?25h\x1b[?1049l\x1b[23;2t';

const NAMES = {
  '\r': 'enter', '\n': 'enter', '\t': 'tab', '\x7f': 'backspace', '\b': 'backspace', '\x1b': 'esc',
  '\x1b[A': 'up', '\x1b[B': 'down', '\x1b[C': 'right', '\x1b[D': 'left',
  '\x1bOA': 'up', '\x1bOB': 'down', '\x1bOC': 'right', '\x1bOD': 'left',
  '\x1b[Z': 'back-tab', '\x1b[H': 'home', '\x1b[F': 'end', '\x1b[1~': 'home', '\x1b[4~': 'end', '\x1b[3~': 'delete', '\x1b[5~': 'page-up', '\x1b[6~': 'page-down',
  '\x1b[1;5D': 'word-left', '\x1b[1;5C': 'word-right', '\x1b\x7f': 'delete-word',
};

/** Splits raw input into keys. Returns what is left when something is cut off. */
export function readKeys(input) {
  const keys = [];
  let rest = input;
  while (rest) {
    if (rest.startsWith('\x1b[200~')) {
      const end = rest.indexOf('\x1b[201~');
      if (end < 0) return { keys, rest };
      keys.push({ name: 'paste', text: rest.slice(6, end) });
      rest = rest.slice(end + 6);
      continue;
    }
    const seq = rest.match(/^\x1b(?:\[[0-?]*[ -/]*[@-~]|O[A-Z]|\x7f)/)?.[0];
    if (seq) {
      const mouse = seq.match(/^\x1b\[<(\d+);(\d+);(\d+)([Mm])$/);
      if (mouse) {
        const [button, x, y] = mouse.slice(1, 4).map(Number);
        const name = button === 64 ? 'wheel-up' : button === 65 ? 'wheel-down' : button === 0 && mouse[4] === 'M' ? 'click' : null;
        if (name) keys.push({ name, x: x - 1, y: y - 1 });
      } else if (NAMES[seq]) keys.push({ name: NAMES[seq] });
      rest = rest.slice(seq.length);
      continue;
    }
    // A key sent in two pieces, which happens over slow connections.
    if (/^\x1b\[[0-?]*$/.test(rest)) return { keys, rest };
    const ch = String.fromCodePoint(rest.codePointAt(0));
    rest = rest.slice(ch.length);
    if (NAMES[ch]) keys.push({ name: NAMES[ch] });
    else if (ch < ' ') keys.push({ name: `ctrl-${String.fromCharCode(ch.charCodeAt(0) + 96)}` });
    else keys.push({ name: ch, text: ch });
  }
  return { keys, rest: '' };
}

export class Terminal {
  constructor({ input = process.stdin, output = process.stdout, env = process.env } = {}) {
    Object.assign(this, { input, output, active: false, held: '', onKey: () => {}, onResize: () => {} });
    this.encode = encoder(colourDepth(env, output.isTTY));
    this.canvas = new Canvas(...this.size());
    this.before = [];
    this.data = (chunk) => this.read(chunk);
    this.resized = () => {
      this.canvas.resize(...this.size());
      this.before = [];
      if (this.active) this.output.write('\x1b[2J');
      this.onResize();
    };
    this.restore = () => this.leave();
  }

  size() {
    return [Math.max(20, this.output.columns || 80), Math.max(8, this.output.rows || 24)];
  }

  enter() {
    if (this.active) return;
    this.active = true;
    this.before = [];
    this.called = null;
    this.output.write(ON);
    this.input.setRawMode?.(true);
    this.input.setEncoding('utf8');
    this.input.on('data', this.data);
    this.input.resume();
    this.output.on('resize', this.resized);
    process.on('exit', this.restore);
  }

  leave() {
    if (!this.active) return;
    this.active = false;
    this.input.off('data', this.data);
    this.output.off('resize', this.resized);
    process.off('exit', this.restore);
    this.input.setRawMode?.(false);
    this.input.pause();
    this.output.write(OFF);
  }

  /** Shown in the tab or window bar. */
  title(text) {
    if (!this.active || text === this.called) return;
    this.called = text;
    this.output.write(`\x1b]2;${text.replace(/[^\x20-\x7E]/g, '')}\x07`);
  }

  bell() {
    if (this.active) this.output.write('\x07');
  }

  /** Hands the whole terminal to another program, then takes it back. */
  async lend(job) {
    this.leave();
    try {
      return await job();
    } finally {
      this.enter();
      this.resized();
      this.returned = performance.now();
    }
  }

  read(chunk) {
    const { keys, rest } = readKeys(this.held + chunk);
    this.held = rest.length < 1_000_000 ? rest : '';
    // Dictation sends whole words at once, which no finger does. A key that is
    // held down also comes in groups, but then it is one letter many times.
    // Two letters can be quick fingers, but then a yes still has to come alone.
    const letters = keys.filter((k) => k.name !== 'paste' && /^\p{L}$/u.test(k.text ?? ''));
    if (new Set(letters.map((k) => k.name)).size > 1) for (const key of keys) key.burst = keys.length > 2 || key.name === 'y';
    if (keys.length > 1) for (const key of keys) key.crowd = true;
    for (const key of keys) if (this.active) this.onKey(key);
  }

  /** Sends only changed rows, as one update, so nothing flickers or tears. */
  flush() {
    if (!this.active) return 0;
    let out = '';
    for (let y = 0; y < this.canvas.height; y++) {
      const row = this.canvas.row(y, this.encode);
      if (row === this.before[y]) continue;
      this.before[y] = row;
      out += `\x1b[${y + 1};1H${row}\x1b[K`;
    }
    if (out) this.output.write(`\x1b[?2026h${out}\x1b[?2026l`);
    return out.length;
  }
}
