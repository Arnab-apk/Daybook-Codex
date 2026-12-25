// Colours, and what the terminal can show of them.
export const C = {
  chalk: 0xf2efe6,
  grey: 0x8b919c,
  mist: 0x747c8a,
  dusk: 0x4a5160,
  night: 0x1b202b,
  amber: 0xffc53d,
  flame: 0xff8a3d,
  coral: 0xff5d5d,
  pitch: 0x3ddc84,
  moss: 0x1f7a4a,
  sky: 0x4cc9f0,
};

/** Shirt, hair and skin for each member of the crew. */
export const KITS = {
  lead: { shirt: C.amber, hair: 0x3a2a1c, skin: 0xc98d5e },
  frontend: { shirt: C.coral, hair: 0x141414, skin: 0xe0ac80 },
  mobile: { shirt: 0xf78fd0, hair: 0x5a3216, skin: 0x9c6640 },
  backend: { shirt: C.sky, hair: 0x20160f, skin: 0x8d5a3a },
  ai: { shirt: 0xb794f6, hair: 0x7a3b12, skin: 0xe6b98e },
  tester: { shirt: C.pitch, hair: 0x0f0f14, skin: 0xb97a50 },
  shipper: { shirt: C.flame, hair: 0x2b1b10, skin: 0xd29a6c },
  // Tryouts: plain Claude in white against up to three skills.
  plain: { shirt: C.chalk, hair: 0x3b3f4a, skin: 0xc98d5e },
  rival1: { shirt: C.coral, hair: 0x141414, skin: 0x8d5a3a },
  rival2: { shirt: C.sky, hair: 0x5a3216, skin: 0xe0ac80 },
  rival3: { shirt: 0xb794f6, hair: 0x20160f, skin: 0xb97a50 },
};
const WEARS = new Map();
/** A member with a name of its own wears the shirt of the work it does. */
export const wear = (id, base) => KITS[base] && WEARS.set(id, base);
export const kitFor = (id) => KITS[id] ?? KITS[WEARS.get(id)] ?? { shirt: C.chalk, hair: 0x2b1b10, skin: 0xc98d5e };

export const mix = (a, b, t) => {
  t = Math.min(1, Math.max(0, t));
  const part = (shift) => Math.round(((a >> shift) & 255) + (((b >> shift) & 255) - ((a >> shift) & 255)) * t) << shift;
  return part(16) | part(8) | part(0);
};

/** Picks along a list of colours, t from 0 to 1. */
export const ramp = (stops, t) => {
  const at = Math.min(0.99999, Math.max(0, t)) * (stops.length - 1);
  return mix(stops[Math.floor(at)], stops[Math.floor(at) + 1], at % 1);
};

export function colourDepth(env = process.env, isTTY = true) {
  if (env.NO_COLOR || env.TERM === 'dumb' || !isTTY) return 0;
  if (/truecolor|24bit/i.test(env.COLORTERM ?? '') || env.WT_SESSION || /^(iTerm\.app|WezTerm|ghostty|vscode)$/.test(env.TERM_PROGRAM ?? '') || /kitty|direct/.test(env.TERM ?? '')) return 24;
  if (/256/.test(env.TERM ?? '') || env.TERM_PROGRAM === 'Apple_Terminal') return 8;
  return 4;
}

const to256 = (c) => {
  const [r, g, b] = [(c >> 16) & 255, (c >> 8) & 255, c & 255];
  if (Math.max(r, g, b) - Math.min(r, g, b) < 12) return r < 8 ? 16 : r > 248 ? 231 : Math.round(((r - 8) / 247) * 24) + 232 > 255 ? 255 : Math.round(((r - 8) / 247) * 24) + 232;
  const step = (v) => (v < 48 ? 0 : v < 115 ? 1 : Math.floor((v - 35) / 40));
  return 16 + 36 * step(r) + 6 * step(g) + step(b);
};
const to16 = (c) => {
  const [r, g, b] = [(c >> 16) & 255, (c >> 8) & 255, c & 255];
  const max = Math.max(r, g, b);
  if (max < 60) return 0;
  const bit = (v) => (v > max * 0.62 ? 1 : 0);
  return (bit(r) | (bit(g) << 1) | (bit(b) << 2)) + (max > 170 ? 60 : 0);
};

/** Returns a function that turns cell colours into terminal codes. */
export function encoder(depth) {
  const cache = new Map();
  return (fg, bg, at) => {
    const key = `${fg},${bg},${at}`;
    let code = cache.get(key);
    if (code !== undefined) return code;
    const parts = [0];
    if (at & 1) parts.push(1);
    if (at & 2 || (depth === 0 && (fg === C.dusk || fg === C.mist))) parts.push(2);
    if (at & 4) parts.push(4);
    if (depth === 24) {
      if (fg >= 0) parts.push(38, 2, (fg >> 16) & 255, (fg >> 8) & 255, fg & 255);
      if (bg >= 0) parts.push(48, 2, (bg >> 16) & 255, (bg >> 8) & 255, bg & 255);
    } else if (depth === 8) {
      if (fg >= 0) parts.push(38, 5, to256(fg));
      if (bg >= 0) parts.push(48, 5, to256(bg));
    } else if (depth === 4) {
      if (fg >= 0) parts.push(30 + to16(fg));
      if (bg >= 0) parts.push(40 + to16(bg));
    } else if (bg >= 0) parts.push(7);
    code = parts.length === 1 ? '\x1b[0m' : `\x1b[${parts.join(';')}m`;
    if (cache.size > 20000) cache.clear();
    cache.set(key, code);
    return code;
  };
}
