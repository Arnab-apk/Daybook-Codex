// Finds skills while you watch, then lets you change the line-up.
import { drawKeys } from './app.js';
import { drawBeams, drawCrowd, drawGround, drawPlayer, spin, SPRITE } from './art.js';
import { clip, textWidth, wrap } from './canvas.js';
import { C, mix } from './colour.js';
import { cleanWords, questions } from '../live.js';
import { KINDS, NEEDS, STACKS } from '../spec.js';
import { Input } from './input.js';

/** Whose shirt a skill wears. */
const SIDE = { ui: 'frontend', mobile: 'mobile', ai: 'ai', testing: 'tester', debugging: 'tester', deploy: 'shipper' };
const sideOf = (need) => SIDE[need] ?? 'backend';
const PACE = 74; // Cells in a second.
const GAP = 0.24; // Seconds between two players.
const ARCH = 7; // From the middle of the gate to each post.

/** Letters that turn until they are right, like an old station board. */
const REEL = 'abcdefghijklmnopqrstuvwxyz-';
export function flap(text, age) {
  const settled = age * 110;
  return [...text].map((ch, i) => (i < settled || !/[a-z-]/i.test(ch) ? ch : i < settled + 5 ? REEL[Math.floor(age * 40 + i * 7) % REEL.length] : ' ')).join('');
}

const next = (list, value) => list[(list.indexOf(value) + 1) % list.length];

export class Scouting {
  /** find(choices, onSkill) returns { spec, slots, removed, scouted }. */
  /** online({ words, need }, options) finds more skills. With `always` it does so by itself. */
  /** With quick, Enter goes on without tryouts, because time is short. */
  constructor({ idea, find, catalog, online = null, always = false, quick = false }) {
    Object.assign(this, { idea, find, catalog, choices: {}, at: 0, checked: [], result: null, error: null, out: new Set(), turn: 0, line: [], clock: 0, walking: true, online, always, quick, hunt: null, hunted: new Map(), input: null });
  }

  opened() {
    this.search();
  }

  closed() {
    this.hunting?.abort();
  }

  async search() {
    const turn = ++this.turn;
    this.hunting?.abort();
    this.hunt = null;
    Object.assign(this, { result: null, error: null, checked: [], count: 0, at: 0, line: [], clock: 0 });
    this.app.redraw();
    try {
      const result = await this.find(this.choices, (skill) => {
        if (turn !== this.turn) return;
        this.checked.push(skill.name);
        this.enter(skill.name, skill.covers?.[0]);
        this.app.redraw();
      });
      if (turn === this.turn) {
        this.result = result;
        for (const { slot, c } of this.rows) if (!this.line.some((p) => p.name === c.skill.name)) this.enter(c.skill.name, slot.need);
        if (this.always) this.lookOnline(questions(result.spec));
      }
    } catch (error) {
      if (turn === this.turn) this.error = error;
    }
    this.app.redraw();
  }

  /**
   * Looks for more skills while you read the list. What it finds joins the list
   * switched off, because nobody we know has read those skills.
   */
  async lookOnline(list) {
    if (!this.online || !list.length) return void (this.hunt = { say: 'Nothing special to look for. Press / and say what you need.' });
    this.hunting?.abort();
    const stop = (this.hunting = new AbortController());
    const { result } = this;
    const hunt = (this.hunt = { busy: true, words: list.map((q) => q.words).join(', '), found: 0 });
    for (const q of list) {
      const add = (c) => {
        if (stop.signal.aborted || this.result !== result) return;
        let slot = result.slots.find((s) => s.topic === q.words);
        if (!slot) result.slots.push((slot = { need: q.need, label: `Online: ${q.label}`, topic: q.words, candidates: [], coveredBy: [] }));
        slot.candidates.push(c);
        if (!this.wanted?.has(c.skill.id)) this.out.add(c.skill.id);
        c.since = this.app.clock;
        hunt.found++;
        this.app.redraw();
      };
      try {
        const before = this.hunted.get(q.words);
        if (before) before.forEach(add);
        else {
          const got = [];
          const skip = new Set(result.slots.flatMap((s) => s.candidates.map((c) => c.skill.name)));
          await this.online(q, { skip, signal: stop.signal, onSkill: (c) => (got.push(c), add(c)) });
          this.hunted.set(q.words, got);
        }
      } catch (error) {
        if (stop.signal.aborted) return;
        hunt.problem = error.message;
      }
      if (stop.signal.aborted) return;
    }
    hunt.busy = false;
    hunt.say = hunt.found ? `Found ${hunt.found} online for ${hunt.words}. They are off until you press Space on one.` : hunt.problem ? `Could not look online: ${hunt.problem}` : `Nothing good online for ${hunt.words}.`;
    this.app.redraw();
  }

  /** One more player in the tunnel. */
  enter(name, need) {
    this.line.push({ name, side: sideOf(need), go: Math.max(this.clock, (this.line.at(-1)?.go ?? -GAP) + GAP) });
  }

  /** From the pitch to the list. The next search in this idea does not play it again. */
  show() {
    Object.assign(this, { walking: false, age: 0, starred: null });
  }

  moving() {
    return (!this.result && !this.error) || (this.walking && !this.app.calm) || this.age < 1.6 || this.starred?.age < 1.6 || this.starred?.since < 1.6 || Boolean(this.input) || Boolean(this.hunt?.busy);
  }

  get rows() {
    return this.result.slots.flatMap((slot) => slot.candidates.map((c) => ({ slot, c })));
  }

  /** The line-up without the skills you took out. */
  get slots() {
    return this.result.slots.map((s) => ({ ...s, candidates: s.candidates.filter((c) => !this.out.has(c.skill.id)) }));
  }

  key(key) {
    if (this.input) {
      if (key.name === 'esc') this.input = null;
      else if (key.name === 'enter') {
        const words = cleanWords(this.input.value);
        this.input = null;
        if (words.length > 1) this.lookOnline([{ words, label: words, need: this.rows[this.at]?.slot.need ?? 'ui' }]);
      } else this.input.key(key);
      return;
    }
    if (key.name === 'esc') return this.close(null);
    if (this.error) return key.name === 'r' && this.search();
    if (!this.result) return;
    if (this.walking) {
      this.show();
      if (key.name === ' ') return;
    }
    const { rows, result } = this;
    const { spec } = result;
    switch (key.name) {
      case 'up': this.at = Math.max(0, this.at - 1); break;
      case 'down': this.at = Math.min(rows.length - 1, this.at + 1); break;
      case ' ': {
        const id = rows[this.at]?.c.skill.id;
        if (id && !this.out.delete(id)) this.out.add(id);
        // One you chose stays chosen when the list is made again.
        this.wanted = new Set([...(this.wanted ?? []), id].filter((x) => x && !this.out.has(x)));
        break;
      }
      case 'k':
        this.choices = { kind: next(Object.keys(KINDS), spec.kind) };
        this.search();
        break;
      case 'x':
        this.choices = { ...this.choices, kind: spec.kind, stack: next(Object.keys(STACKS), spec.stack) };
        this.search();
        break;
      case '1': case '2': case '3': case '4': {
        const extras = ['auth', 'payments', 'ai', 'realtime'];
        const extra = extras[Number(key.name) - 1];
        const now = extras.filter((e) => spec.needs.includes(e));
        this.choices = { ...this.choices, kind: spec.kind, stack: spec.stack, extras: now.includes(extra) ? now.filter((e) => e !== extra) : [...now, extra] };
        this.search();
        break;
      }
      case 'o':
        if (!this.online || this.hunt?.busy) break;
        this.always = true;
        this.hunted.clear();
        this.lookOnline(questions(spec));
        break;
      case '/': if (this.online) this.input = new Input({ placeholder: 'what the skill should be about, like maps or razorpay', max: 60 }); break;
      case 'enter': case 't': this.close({ spec, slots: this.slots, tryouts: key.name === 't' || !this.quick }); break;
      case 'd': this.close({ spec, slots: this.slots, tryouts: false }); break;
      default:
    }
  }

  draw(canvas, { t, dt }) {
    const { width: W, height: H } = canvas;
    this.age = (this.age ?? 0) + dt;
    const onPitch = !this.error && (!this.result || (this.walking && !this.app.calm));
    if (!onPitch) canvas.text(1, 0, clip(this.idea, W - 2), { fg: C.chalk, bold: true });
    if (this.error) {
      wrap(this.error.message, W - 4).slice(0, H - 6).forEach((line, i) => canvas.text(2, 3 + i, line, { fg: C.coral }));
      return drawKeys(canvas, H - 1, [['r', 'try again'], ['Esc', 'back']], 1, this.app);
    }
    if (onPitch) {
      this.age = 0;
      return this.walkOut(canvas, W, H, t, dt);
    }
    const { spec, removed, scouted } = this.result;
    const has = (n) => spec.needs.includes(n);
    canvas.text(1, 1, `${KINDS[spec.kind]} · ${STACKS[spec.stack].label} · ${scouted} skills scouted`, { fg: C.grey }, W - 2);
    let x = 1;
    ['auth', 'payments', 'ai', 'realtime'].forEach((need, i) => {
      x = canvas.text(x, 2, `${i + 1}`, { fg: C.amber, bold: true });
      x = canvas.text(x + 1, 2, `${has(need) ? '✓' : '·'} ${NEEDS[need]}`, { fg: has(need) ? C.pitch : C.grey }) + 2;
    });

    // One flat list, so scrolling stays simple.
    const lines = [];
    let n = 0;
    for (const slot of this.result.slots) {
      lines.push({ head: slot });
      for (const c of slot.candidates) lines.push({ c, i: n++ });
    }
    const { rows } = this;
    const detail = 5;
    const top = 4;
    const space = H - top - detail - 2;
    const focus = Math.max(0, lines.findIndex((l) => l.i === this.at));
    const from = Math.max(0, Math.min(focus - Math.floor(space / 2), lines.length - space));
    lines.slice(from, from + space).forEach((line, i) => {
      if (!this.app.calm && this.age * 34 < i) return; // Rolls in from the top.
      const y = top + i;
      if (line.head) {
        const { head } = line;
        const at = canvas.text(1, y, head.label, { fg: C.sky, bold: true });
        if (!head.candidates.length) canvas.text(at + 2, y, head.coveredBy.length ? `part of ${head.coveredBy.join(' and ')}` : 'no skill for this yet', { fg: C.dusk }, W - at - 3);
        return;
      }
      const { skill, safety } = line.c;
      const out = this.out.has(skill.id);
      const chosen = line.i === this.at;
      const bg = chosen ? C.night : undefined;
      if (chosen) canvas.fill(0, y, W, 1, C.night);
      canvas.text(2, y, out ? '○' : '●', { fg: out ? C.dusk : C.pitch, bg });
      const nameWidth = Math.min(34, Math.floor(W * 0.4));
      canvas.text(4, y, this.app.calm ? skill.name : flap(skill.name, line.c.since !== undefined ? this.app.clock - line.c.since : this.age - i / 34), { fg: out ? C.dusk : C.chalk, bg, bold: chosen }, nameWidth - 1);
      const alarm = safety.findings.length ? '!' : ' ';
      canvas.text(4 + nameWidth, y, alarm, { fg: C.amber, bg, bold: true });
      canvas.text(6 + nameWidth, y, skill.why, { fg: out ? C.dusk : C.grey, bg }, W - nameWidth - 7);
    });

    const y = H - detail - 1;
    for (let i = 0; i < W; i++) canvas.set(i, y - 1, '─', C.dusk);
    const row = rows[this.at];
    if (row) {
      const { skill, reasons, safety } = row.c;
      // Room for a player on the right, when the window has it.
      const wide = W >= 76 ? W - SPRITE.width - 4 : W;
      if (wide < W) this.star(canvas, W - SPRITE.width - 2, y, W, row.slot, this.out.has(skill.id), dt, t);
      canvas.text(1, y, `github.com/${skill.repo}`, { fg: C.sky }, wide - 24);
      const size = `about ${Math.round(skill.tokens / 100) / 10}k tokens`;
      canvas.text(wide - textWidth(size) - 1, y, size, { fg: skill.tokens > 8000 ? C.coral : C.grey });
      const why = `${row.c.online ? 'It was ' : 'Picked because it is '}${reasons.join(', ')}.`.replace('it is mentions', 'it mentions').replace('it is very', 'it is');
      const notes = [...safety.findings.map((f) => `! ${f.message}`), ...(reasons.length ? [why] : []), skill.description];
      notes.flatMap((note) => wrap(note, wide - 2).map((l, i) => [l, note.startsWith('!') ? C.amber : C.grey, i])).slice(0, detail - 1).forEach(([l, fg], i) => canvas.text(1, y + 1 + i, l, { fg }));
    } else canvas.text(1, y, 'No skills fit. You can still set up a crew without extra skills.', { fg: C.grey });
    const { hunt } = this;
    if (hunt?.busy) canvas.text(1, 3, `${spin(t)} Looking online for ${hunt.words}${hunt.found ? `, ${hunt.found} found` : ''}`, { fg: C.sky }, W - 2);
    else if (hunt?.say) canvas.text(1, 3, hunt.say, { fg: hunt.found ? C.pitch : C.grey }, W - 2);
    else if (removed.length) canvas.text(1, 3, `Removed as unsafe: ${removed.map((r) => r.id).join(', ')}`, { fg: C.coral }, W - 2);
    if (this.input) {
      canvas.fill(0, H - 1, W, 1, C.night);
      const x = canvas.text(1, H - 1, 'Find online ›', { fg: C.amber, bg: C.night, bold: true }) + 1;
      return this.input.draw(canvas, x, H - 1, W - x - 1, t);
    }
    drawKeys(canvas, H - 1, [...(this.quick ? [['Enter', 'go on without tryouts'], ['t', 'try them out']] : [['Enter', 'try them out'], ['d', 'skip tryouts']]), ['Space', 'in or out'], this.online && ['o', this.always ? 'look again' : 'find more online'], this.online && ['/', 'search'], ['k', 'kind'], ['x', 'stack'], ['Esc', 'back']], 1, this.app);
  }

  /** The skills run out one by one, through the gate where they are checked. */
  walkOut(canvas, W, H, t, dt) {
    this.clock += dt;
    const { clock, line } = this;
    const crowd = H >= 24 ? 3 : 1;
    const ground = Math.min(H - 6, Math.floor(H * 0.7));
    const feet = ground - SPRITE.height;
    const gate = Math.max(ARCH + 2, Math.floor(W * 0.3));
    drawCrowd(canvas, 0, 0, W, crowd, t, this.result ? 0.5 : 0.15);
    drawBeams(canvas, 0, crowd, t);
    const title = clip(this.idea, W - 4);
    canvas.text(Math.floor((W - textWidth(title)) / 2), crowd + 1, title, { fg: C.chalk, bold: true });
    drawGround(canvas, 0, ground, W, 0);

    // Everyone gets a place behind the gate, closer together when there are many.
    const step = Math.max(2, Math.min(SPRITE.width + 1, Math.floor((W - gate - ARCH - SPRITE.width - 4) / Math.max(5, line.length - 1))));
    let through = null;
    let near = 0;
    const all = this.result && line.at(-1)?.passed !== undefined;
    line.forEach((p, i) => {
      const age = clock - p.go;
      if (age < 0) return;
      const goal = W - SPRITE.width - 2 - i * step;
      const at = Math.min(goal, Math.round(-SPRITE.width + age * PACE));
      const mid = at + SPRITE.width / 2;
      if (mid >= gate) {
        p.passed ??= clock;
        through = p;
      }
      near = Math.max(near, 1 - Math.abs(mid - gate) / (ARCH + 2));
      const pose = at < goal ? 'run' : all || clock - p.passed < 1.2 ? 'cheer' : 'idle';
      drawPlayer(canvas, at, feet, p.side, pose, t + i * 0.3);
    });
    // The gate: a light goes up and down in it, and it turns green for each one.
    const light = near > 0 ? mix(C.moss, C.pitch, near) : C.dusk;
    const high = Math.max(crowd + 3, feet - 2);
    for (let x = gate - ARCH; x <= gate + ARCH; x++) canvas.set(x, high, '▀', light);
    for (let y = high; y < ground; y++) for (const x of [gate - ARCH, gate + ARCH]) canvas.set(x, y, '█', light);
    const beam = high + 1 + Math.floor((Math.sin(t * 7) * 0.5 + 0.5) * (ground - high - 1.01));
    if (!all) for (let x = gate - ARCH + 1; x < gate + ARCH; x++) canvas.set(x, beam, '─', near > 0 ? C.pitch : C.moss);
    if (through && high - 1 > crowd + 1) {
      const name = `✓ ${through.name}`;
      canvas.text(Math.max(1, gate - Math.floor(textWidth(name) / 2)), high - 1, flap(name, clock - through.passed), { fg: C.pitch, bold: true }, W - 2);
    }

    // The result can come before the last players do: never count backwards.
    this.count = Math.max(this.count, this.result ? line.filter((p) => p.passed !== undefined).length : this.checked.length);
    const text = `${spin(t)} Scouting ${this.catalog} skills, ${this.count} checked`;
    canvas.text(Math.floor((W - textWidth(text)) / 2), H - 4, text, { fg: C.chalk });
    const slow = 'The first scout downloads the skills. Later ones are instant.';
    if (!this.result && clock > 1.5) canvas.text(Math.floor((W - slow.length) / 2), H - 3, slow, { fg: C.dusk });
    drawKeys(canvas, H - 1, this.result ? [['Space', 'skip']] : [['Esc', 'back']], 1, this.app);
    const last = line.at(-1);
    if (this.result && (!last || clock - last.go > (W - 8) / PACE + 0.7)) {
      this.show();
      if (last) this.app.party(W - 14, 6, 30);
    }
  }

  /** The chosen skill's player, next to its details: runs in, cheers, or walks off. */
  star(canvas, x, y, W, slot, out, dt, t) {
    const id = `${this.at}`;
    if (this.starred?.id !== id) this.starred = { id, age: 0, out, since: 9 };
    const s = this.starred;
    s.age += dt;
    s.since += dt;
    if (s.out !== out) Object.assign(s, { out, since: 0 });
    const from = W + 1;
    const run = (k) => Math.round(from + (x - from) * Math.min(1, k * k * (3 - 2 * k)));
    if (out) {
      const gone = Math.min(1, s.since / 0.8);
      if (gone < 1) drawPlayer(canvas, run(1 - gone), y, 'plain', 'run', t);
      else canvas.text(W - 11, y + 2, 'stays home', { fg: C.dusk });
      return;
    }
    const k = Math.min(1, Math.min(s.age, s.since) / 0.45);
    drawPlayer(canvas, k < 1 ? run(k) : x, y, sideOf(slot.need), k < 1 ? 'run' : Math.min(s.age, s.since) < 1.5 ? 'cheer' : 'idle', t);
  }
}
