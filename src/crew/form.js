// How skills do in real work, like the form of a player. Every finished task
// counts for the skills its agent had. It is what happened, not proof: a task
// also depends on the model, the agent and luck. Tryouts are the fair test.
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { cacheDir, isSkillName } from '../skills.js';

const file = () => path.join(cacheDir(), 'form.json');
const LAST = 10;
/** Fewer checked tasks than this say too little to change an order. */
export const ENOUGH = 3;
const MARKS = ['first', 'later', 'lost', 'open'];
const whole = (n) => (Number.isSafeInteger(n) && n >= 0 ? n : 0);

export class Form {
  constructor() {
    this.all = {};
    this.moves = {};
    try {
      for (const [name, s] of Object.entries(JSON.parse(readFileSync(file(), 'utf8')))) {
        if (isSkillName(name)) this.all[name] = { tasks: whole(s.tasks), checked: whole(s.checked), first: whole(s.first), tokens: whole(s.tokens), measured: whole(s.measured), last: (Array.isArray(s.last) ? s.last : []).filter((m) => MARKS.includes(m)).slice(-LAST) };
      }
    } catch {
      // Nobody has played yet.
    }
  }

  of(name) {
    return Object.hasOwn(this.all, name) ? this.all[name] : null;
  }

  /**
   * How likely a task passes its checks at the first try, from 0 to 1. Begins in
   * the middle and moves with every checked task, so one lucky task is not much.
   */
  chance(name) {
    const s = this.of(name);
    return ((s?.first ?? 0) + 2) / ((s?.checked ?? 0) + 4);
  }

  /** Best first. Skills that never had a checked task come after those that did well. */
  table(names) {
    return [...new Set(names)].sort((a, b) => this.chance(b) - this.chance(a) || (this.of(b)?.tasks ?? 0) - (this.of(a)?.tasks ?? 0) || (a < b ? -1 : 1));
  }

  /**
   * One task is over. mark: `first` passed its checks at once, `later` after a
   * repair, `lost` was dropped or undone, `open` had no checks.
   */
  add(skills, mark, { tokens = 0, among = skills } = {}) {
    if (!skills.length) return;
    const before = this.table(among);
    for (const name of skills) {
      if (!isSkillName(name)) continue;
      const s = (this.all[name] ??= { tasks: 0, checked: 0, first: 0, tokens: 0, measured: 0, last: [] });
      s.tasks++;
      if (mark !== 'open') s.checked++;
      if (mark === 'first') s.first++;
      if (tokens > 0) {
        s.tokens += Math.round(tokens);
        s.measured++;
      }
      s.last = [...s.last, mark].slice(-LAST);
    }
    const after = this.table(among);
    this.moves = Object.fromEntries(after.map((name, i) => [name, before.indexOf(name) - i]).filter(([, n]) => n));
    this.save();
  }

  save() {
    try {
      mkdirSync(cacheDir(), { recursive: true });
      writeFileSync(`${file()}.${process.pid}.tmp`, JSON.stringify(this.all));
      renameSync(`${file()}.${process.pid}.tmp`, file());
    } catch {
      // Only a nice thing to know.
    }
  }
}
