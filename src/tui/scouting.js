// Finds skills while you watch, then lets you change the line-up.
import { drawKeys } from './app.js';
import { spin } from './art.js';
import { clip, textWidth, wrap } from './canvas.js';
import { C } from './colour.js';
import { KINDS, NEEDS, STACKS } from '../spec.js';

const next = (list, value) => list[(list.indexOf(value) + 1) % list.length];

export class Scouting {
  /** find(choices, onSkill) returns { spec, slots, removed, scouted }. */
  constructor({ idea, find, catalog }) {
    Object.assign(this, { idea, find, catalog, choices: {}, at: 0, checked: [], result: null, error: null, out: new Set(), since: 0, turn: 0 });
  }

  opened() {
    this.search();
  }

  async search() {
    const turn = ++this.turn;
    Object.assign(this, { result: null, error: null, checked: [], since: 0, at: 0 });
    this.app.redraw();
    try {
      const result = await this.find(this.choices, (skill) => {
        if (turn !== this.turn) return;
        this.checked.push(skill.name);
        this.app.redraw();
      });
      if (turn === this.turn) this.result = result;
    } catch (error) {
      if (turn === this.turn) this.error = error;
    }
    this.app.redraw();
  }

  moving() {
    return (!this.result && !this.error) || this.age < 1.6;
  }

  get rows() {
    return this.result.slots.flatMap((slot) => slot.candidates.map((c) => ({ slot, c })));
  }

  /** The line-up without the skills you took out. */
  get slots() {
    return this.result.slots.map((s) => ({ ...s, candidates: s.candidates.filter((c) => !this.out.has(c.skill.id)) }));
  }

  key(key) {
    if (key.name === 'esc') return this.close(null);
    if (this.error) return key.name === 'r' && this.search();
    if (!this.result) return;
    const { rows, result } = this;
    const { spec } = result;
    switch (key.name) {
      case 'up': this.at = Math.max(0, this.at - 1); break;
      case 'down': this.at = Math.min(rows.length - 1, this.at + 1); break;
      case ' ': {
        const id = rows[this.at]?.c.skill.id;
        if (id && !this.out.delete(id)) this.out.add(id);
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
      case 'enter': case 't': this.close({ spec, slots: this.slots, tryouts: true }); break;
      case 'd': this.close({ spec, slots: this.slots, tryouts: false }); break;
      default:
    }
  }

  draw(canvas, { t, dt }) {
    const { width: W, height: H } = canvas;
    this.age = (this.age ?? 0) + dt;
    canvas.text(1, 0, clip(this.idea, W - 2), { fg: C.chalk, bold: true });
    if (this.error) {
      wrap(this.error.message, W - 4).slice(0, H - 6).forEach((line, i) => canvas.text(2, 3 + i, line, { fg: C.coral }));
      return drawKeys(canvas, H - 1, [['r', 'try again'], ['Esc', 'back']], 1, this.app);
    }
    if (!this.result) {
      this.age = 0;
      return this.radar(canvas, W, H, t);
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
      canvas.text(4, y, skill.name, { fg: out ? C.dusk : C.chalk, bg, bold: chosen }, nameWidth - 1);
      const alarm = safety.findings.length ? '!' : ' ';
      canvas.text(4 + nameWidth, y, alarm, { fg: C.amber, bg, bold: true });
      canvas.text(6 + nameWidth, y, skill.why, { fg: out ? C.dusk : C.grey, bg }, W - nameWidth - 7);
    });

    const y = H - detail - 1;
    for (let i = 0; i < W; i++) canvas.set(i, y - 1, '─', C.dusk);
    const row = rows[this.at];
    if (row) {
      const { skill, reasons, safety } = row.c;
      canvas.text(1, y, `github.com/${skill.repo}`, { fg: C.sky }, W - 24);
      const size = `about ${Math.round(skill.tokens / 100) / 10}k tokens`;
      canvas.text(W - textWidth(size) - 1, y, size, { fg: skill.tokens > 8000 ? C.coral : C.grey });
      const notes = [...safety.findings.map((f) => `! ${f.message}`), ...(reasons.length ? [`Picked because it is ${reasons.join(', ')}.`.replace('it is mentions', 'it mentions').replace('it is very', 'it is')] : []), skill.description];
      notes.flatMap((note) => wrap(note, W - 2).map((l, i) => [l, note.startsWith('!') ? C.amber : C.grey, i])).slice(0, detail - 1).forEach(([l, fg], i) => canvas.text(1, y + 1 + i, l, { fg }));
    } else canvas.text(1, y, 'No skills fit. You can still set up a crew without extra skills.', { fg: C.grey });
    if (removed.length) canvas.text(1, 3, `Removed as unsafe: ${removed.map((r) => r.id).join(', ')}`, { fg: C.coral }, W - 2);
    drawKeys(canvas, H - 1, [['Enter', 'try them out'], ['d', 'skip tryouts'], ['Space', 'in or out'], ['k', 'kind'], ['x', 'stack'], ['Esc', 'back']], 1, this.app);
  }

  radar(canvas, W, H, t) {
    const cx = Math.floor(W / 2);
    const cy = Math.floor(H / 2) - 1;
    const r = Math.min(cy - 3, Math.floor(W / 5), 9);
    const angle = t * 3.2;
    for (let y = -r; y <= r; y++) {
      for (let x = -r * 2; x <= r * 2; x++) {
        const d = Math.hypot(x / 2, y);
        if (d > r + 0.3) continue;
        const behind = ((angle - Math.atan2(y, x / 2)) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2);
        const glow = behind < 1.6 ? 1 - behind / 1.6 : 0;
        const ring = Math.abs(d - r) < 0.45 || Math.abs(d - r / 2) < 0.35;
        if (ring) canvas.set(cx + x, cy + y, '·', glow > 0.1 ? C.pitch : C.moss);
        else if (glow > 0.05) canvas.set(cx + x, cy + y, glow > 0.75 ? '•' : '·', glow > 0.5 ? C.pitch : C.moss);
      }
    }
    // Every checked skill lights up somewhere on the screen of the radar.
    this.checked.forEach((name, i) => {
      const a = i * 2.4;
      const d = r * (0.35 + ((i * 37) % 60) / 100);
      const x = Math.round(cx + Math.cos(a) * d * 2);
      const y = Math.round(cy + Math.sin(a) * d);
      canvas.text(x, y, `◆ ${name}`, { fg: C.amber }, W - x - 1);
    });
    const text = `${spin(t)} Scouting ${this.catalog} skills, ${this.checked.length} checked`;
    canvas.text(Math.floor((W - textWidth(text)) / 2), H - 4, text, { fg: C.chalk });
    const slow = 'The first scout downloads the skills. Later ones are instant.';
    canvas.text(Math.floor((W - slow.length) / 2), H - 3, slow, { fg: C.dusk });
    drawKeys(canvas, H - 1, [['Esc', 'back']], 1, this.app);
  }
}
