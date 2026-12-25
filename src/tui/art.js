// The stadium: players, logo, crowd and confetti. All drawn, no image files.
import { C, kitFor, mix, ramp } from './colour.js';

// h hair, s skin, e eyes, j shirt, k shorts, b boots. Two rows make one line.
const POSES = {
  idle: [['..hhhh..', '..ssss..', '..sese..', '.jjjjjj.', 's.jjjj.s', '..kkkk..', '..s..s..', '..b..b..']],
  run: [
    ['..hhhh..', '..ssss..', '..sese..', '.jjjjjjs', 's.jjjj..', '..kkkk..', '.ss..ss.', '.b....b.'],
    ['..hhhh..', '..ssss..', '..sese..', '.jjjjjs.', '.sjjjj..', '..kkkk..', '..ssss..', '..b.b...'],
    ['..hhhh..', '..ssss..', '..sese..', 'sjjjjj..', '..jjjjs.', '..kkkk..', '..ss.ss.', '.b....b.'],
    ['..hhhh..', '..ssss..', '..sese..', '.sjjjjj.', '..jjjjs.', '..kkkk..', '...sss..', '...b.b..'],
  ],
  wave: [
    ['..hhhh.s', '..ssss.s', '..sese.j', '.jjjjjj.', 's.jjjj..', '..kkkk..', '..s..s..', '..b..b..'],
    ['s.hhhh..', 's.ssss..', 'j.sese..', '.jjjjjj.', '..jjjj.s', '..kkkk..', '..s..s..', '..b..b..'],
  ],
  cheer: [
    ['s.hhhh.s', 's.ssss.s', 'jjsesejj', '..jjjj..', '..jjjj..', '..kkkk..', '..s..s..', '.b....b.'],
    ['........', 's.hhhh.s', 's.ssss.s', 'jjsesejj', '..jjjj..', '..kkkk..', '.s....s.', '.b....b.'],
  ],
};
export const SPRITE = { width: 8, height: 4 };

export function drawPlayer(canvas, x, y, id, pose, t) {
  const kit = kitFor(id);
  const frames = POSES[pose];
  const speed = { idle: 1, run: 9, wave: 2.5, cheer: 5 }[pose];
  const frame = frames[Math.floor(t * speed) % frames.length];
  canvas.pixels(x, y, frame, { h: kit.hair, s: kit.skin, e: 0x14161c, j: kit.shirt, k: mix(kit.shirt, 0x0b0d12, 0.62), b: C.chalk });
}

const LETTERS = {
  C: ['.####', '#####', '##...', '##...', '#####', '.####'],
  R: ['####.', '##.##', '##.##', '####.', '##.##', '##.##'],
  E: ['#####', '##...', '####.', '##...', '##...', '#####'],
  W: ['##...##', '##...##', '##.#.##', '#######', '###.###', '.#...#.'],
  D: ['####.', '##.##', '##.##', '##.##', '##.##', '####.'],
  A: ['.###.', '##.##', '##.##', '#####', '##.##', '##.##'],
  F: ['#####', '##...', '####.', '##...', '##...', '##...'],
  T: ['######', '######', '..##..', '..##..', '..##..', '..##..'],
};
const WORD = 'CREWDRAFT';
const LOGO = Array.from({ length: 6 }, (_, r) => [...WORD].map((l) => LETTERS[l][r]).join('.'));
export const LOGO_WIDTH = LOGO[0].length;

// A steady scatter of dots, the same every time for one cell.
const noise = (x, y) => {
  const n = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
  return n - Math.floor(n);
};

/** built from 0 to 1 while it appears, then a light sweeps across it. */
export function drawLogo(canvas, x, y, t, { built = 1 } = {}) {
  const sweep = ((t * 34) % (LOGO_WIDTH + 90)) - 12;
  for (let r = 0; r < 6; r += 2) {
    for (let c = 0; c < LOGO_WIDTH; c++) {
      const colour = (row) => {
        if (LOGO[row][c] !== '#' || noise(c, row) > built * 1.15) return undefined;
        const base = ramp([C.amber, C.flame, C.coral], c / LOGO_WIDTH + row * 0.02);
        const near = Math.abs(c + row - sweep);
        const fresh = built < 1 && noise(c, row) > built * 1.15 - 0.12;
        return fresh ? C.chalk : near < 5 ? mix(C.chalk, base, near / 5) : base;
      };
      const a = colour(r);
      const b = colour(r + 1);
      if (a === undefined && b === undefined) continue;
      if (a !== undefined && b !== undefined) canvas.set(x + c, y + r / 2, '▀', a, b);
      else canvas.set(x + c, y + r / 2, a !== undefined ? '▀' : '▄', a ?? b);
    }
  }
}

/** Fans in the dark, with camera flashes. excite from 0 to 1. */
export function drawCrowd(canvas, x, y, w, h, t, excite = 0) {
  for (let r = 0; r < h; r++) {
    for (let c = 0; c < w; c++) {
      const n = noise(c + 3, r + 11);
      if (n < 0.45) continue;
      const beat = Math.floor(t * 6 + n * 40);
      const flash = noise(c + beat * 7, r + beat * 3) > 0.9975 - excite * 0.05;
      const bounce = excite > 0 && noise(c, beat) < excite * 0.5;
      canvas.set(x + c, y + r, bounce ? '•' : '·', flash ? C.chalk : mix(C.night, C.dusk, 0.35 + n * 0.55 + excite * 0.3));
    }
  }
}

/** Two floodlight beams that swing slowly. Only colours empty cells and dots. */
export function drawBeams(canvas, y, h, t) {
  for (const [from, phase] of [[0.12, 0], [0.88, 2.2]]) {
    const top = canvas.width * from;
    const lean = (from < 0.5 ? 1 : -1) * (0.9 + Math.sin(t * 0.6 + phase) * 0.7);
    for (let r = 0; r < h; r++) {
      const mid = top + lean * r * 2;
      const half = 1.5 + r * 0.8;
      for (let c = Math.ceil(mid - half); c <= mid + half; c++) {
        const i = (y + r) * canvas.width + c;
        if (c < 0 || c >= canvas.width || canvas.ch[i] !== '·') continue;
        canvas.fg[i] = mix(canvas.fg[i], C.amber, 0.5 * (1 - Math.abs(c - mid) / (half + 1)));
      }
    }
  }
}

/** Chalk marks on grass. They slide by when someone runs. */
export function drawGround(canvas, x, y, w, move) {
  for (let c = 0; c < w; c++) {
    const at = ((c + Math.floor(move)) % 8 + 8) % 8;
    canvas.set(x + c, y, at < 5 ? '▔' : ' ', at < 5 ? C.moss : -1);
  }
}

const BITS = ['▪', '•', '◆', '▴', '*'];
const PAPER = [C.amber, C.coral, C.pitch, C.sky, C.chalk];

export class Confetti {
  constructor() {
    this.bits = [];
  }

  burst(x, y, count = 26) {
    for (let i = 0; i < count; i++) {
      const angle = Math.PI * (1.1 + Math.random() * 0.8);
      const speed = 8 + Math.random() * 16;
      this.bits.push({ x, y, vx: Math.cos(angle) * speed * 1.7, vy: Math.sin(angle) * speed * 0.75, life: 1 + Math.random() * 0.7, bit: BITS[i % BITS.length], colour: PAPER[i % PAPER.length] });
    }
    if (this.bits.length > 400) this.bits.splice(0, this.bits.length - 400);
  }

  get active() {
    return this.bits.length > 0;
  }

  step(dt) {
    for (const b of this.bits) {
      b.x += b.vx * dt;
      b.y += b.vy * dt;
      b.vy += 24 * dt;
      b.vx *= 1 - 1.4 * dt;
      b.life -= dt;
    }
    this.bits = this.bits.filter((b) => b.life > 0);
  }

  /** Falls behind the words, never over them. */
  draw(canvas) {
    for (const b of this.bits) {
      const [x, y] = [Math.round(b.x), Math.round(b.y)];
      if (canvas.free(x, y)) canvas.set(x, y, b.bit, b.life < 0.4 ? mix(C.dusk, b.colour, b.life / 0.4) : b.colour);
    }
  }
}

const EIGHTHS = [' ', '▏', '▎', '▍', '▌', '▋', '▊', '▉'];

export function drawBar(canvas, x, y, w, part, colours, back = C.night) {
  const full = Math.max(0, Math.min(1, part)) * w;
  for (let i = 0; i < w; i++) {
    const fill = Math.min(1, Math.max(0, full - i));
    const colour = Array.isArray(colours) ? ramp(colours, i / Math.max(1, w - 1)) : colours;
    canvas.set(x + i, y, fill >= 1 ? '█' : EIGHTHS[Math.floor(fill * 8)], colour, fill >= 1 ? -1 : back);
  }
}

export const SPIN = ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏'];
export const spin = (t) => SPIN[Math.floor(t * 12) % SPIN.length];

/** Moves a shown number smoothly towards the real one. */
export const ease = (shown, real, dt, speed = 6) => (Math.abs(real - shown) < 0.002 ? real : shown + (real - shown) * Math.min(1, dt * speed));
