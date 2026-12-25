// How fast each model answers on this computer: output tokens for each second
// of waiting, thinking included. Measured on real work, never looked up.
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { cacheDir } from '../skills.js';

const file = () => path.join(cacheDir(), 'speeds.json');
const good = (s) => s && Number.isFinite(s.tokens) && Number.isFinite(s.seconds) && s.tokens > 0 && s.seconds > 0;
const LEAST = 200; // Tokens. Less says more about the network than about the model.
const RECENT = 300; // Seconds. Older answers slowly count less.

export class Speeds {
  constructor() {
    this.all = {};
    try {
      for (const [key, s] of Object.entries(JSON.parse(readFileSync(file(), 'utf8')))) if (good(s)) this.all[key] = { tokens: s.tokens, seconds: s.seconds };
    } catch {
      // Nothing measured yet.
    }
  }

  add(harness, model, { tokens, seconds }) {
    if (!model || !good({ tokens, seconds }) || seconds < 0.05) return;
    const s = (this.all[`${harness} ${model}`] ??= { tokens: 0, seconds: 0 });
    s.tokens += tokens;
    s.seconds += seconds;
    if (s.seconds > RECENT * 2) Object.assign(s, { tokens: s.tokens / 2, seconds: s.seconds / 2 });
    this.fresh = true;
  }

  /** Tokens per second, or null when there is too little to say. */
  of(harness, model) {
    const s = this.all[`${harness} ${model}`];
    return s && s.tokens >= LEAST ? s.tokens / s.seconds : null;
  }

  save() {
    if (!this.fresh) return;
    this.fresh = false;
    try {
      mkdirSync(cacheDir(), { recursive: true });
      writeFileSync(`${file()}.${process.pid}.tmp`, JSON.stringify(this.all));
      renameSync(`${file()}.${process.pid}.tmp`, file());
    } catch {
      // Only a nice thing to know.
    }
  }
}

export const pace = (n) => (n === null || !Number.isFinite(n) ? '' : `${n < 10 ? n.toFixed(1) : Math.round(n)} tok/s`);
