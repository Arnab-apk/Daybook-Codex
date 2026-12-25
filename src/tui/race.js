// The tryouts as a race: the plain agent against the skills, one job at a time.
import { drawKeys } from './app.js';
import { drawBar, drawCrowd, drawGround, drawPlayer, spin, SPRITE } from './art.js';
import { textWidth, wrap } from './canvas.js';
import { C, kitFor, mix } from './colour.js';
import { results as judgeAll } from '../tryout/heats.js';
import { RUNNERS } from '../tryout/runners.js';

const STAMP = { drafted: [' DRAFTED ', C.pitch], benched: [' BENCHED ', C.amber], cut: [' CUT ', C.coral], unsure: [' UNSURE ', C.grey] };
const kitId = (i) => (i ? `rival${i}` : 'plain');

export class Race {
  careful = true; // Enter spends money here.

  /**
   * choices: [{ harness, heats, budget, model, run }], the usual one first.
   * run({ budget, signal, onEvent }) starts the heats and resolves with the outcome.
   */
  constructor({ rounds, choices }) {
    Object.assign(this, { rounds, choices, phase: 'ask', at: 0, spent: 0, done: 0, total: 0, saved: 0, outcome: null, notice: '', live: new Map(), stamped: 0 });
    this.choose(0);
  }

  choose(i) {
    const { harness = 'claude', heats, budget, model, run } = this.choices[i];
    Object.assign(this, { chosen: i, harness, runner: RUNNERS[harness], heats, budget, model, run, places: new Map() });
    this.runs = heats.reduce((n, h) => n + h.arms.length, 0) * this.rounds;
  }

  moving() {
    return this.phase === 'race' || (this.phase === 'done' && this.sinceDone < 4);
  }

  key(key) {
    if (this.phase === 'ask') {
      if (key.name === 'esc') return this.close(null);
      const { step, least } = this.runner;
      if (key.name === '+' || key.name === '=') this.budget += step;
      if (key.name === '-') this.budget = Math.max(least, this.budget - step);
      if (key.name === 'tab') return this.choose((this.chosen + 1) % this.choices.length);
      if (key.name === 'd') return this.close({ outcome: null, harness: null });
      if (key.name === 'enter' || key.name === 'y') return this.start();
      return;
    }
    if (key.name === 'up') this.at = Math.max(0, this.at - 1);
    if (key.name === 'down') this.at = Math.min(this.heats.length - 1, this.at + 1);
    if (['up', 'down'].includes(key.name)) this.follow = false;
    if (this.phase === 'race' && (key.name === 's' || key.name === 'esc')) return this.interrupt();
    if (this.phase === 'done') {
      if (key.name === 'esc') return this.close(null);
      if (key.name === 'enter') return this.close({ outcome: this.outcome, harness: this.harness });
      if (key.name === 'r' && this.outcome.stopped) this.start();
    }
  }

  interrupt() {
    if (this.phase !== 'race') return this.close(null);
    this.stop.abort();
    this.notice = 'Stopping. Finished runs are saved.';
  }

  async start() {
    Object.assign(this, { phase: 'race', notice: '', spent: 0, done: 0, stamped: 0, sinceDone: 0, follow: true, outcome: null, stop: new AbortController() });
    this.live.clear();
    this.outcome = await this.run({ budget: this.budget, signal: this.stop.signal, onEvent: (e) => this.event(e) }).catch((error) => ({ results: judgeAll(this.heats), stopped: { why: 'error', message: error.message }, spent: this.spent }));
    this.phase = 'done';
    this.sinceDone = 0;
    this.app.redraw();
  }

  event(e) {
    const id = e.arm && `${e.heat.need}/${e.arm.name}`;
    if (e.type === 'plan') Object.assign(this, { total: e.total, saved: e.saved });
    if (e.type === 'start') {
      this.live.set(id, [...(this.live.get(id) ?? []), performance.now()]);
      if (this.follow) this.at = this.heats.indexOf(e.heat);
    }
    if (e.type === 'done' || e.type === 'failed') this.live.get(id)?.shift();
    if (e.type === 'done') Object.assign(this, { spent: e.spent, done: e.done, notice: `${e.arm.name}: ${e.run.passed} of ${e.run.total} checks for ${this.runner.show(this.runner.used(e.run))}` });
    this.app.redraw();
  }

  /** How far along the lane, counting a bit for runs still going. */
  place(heat, arm, dt) {
    const id = `${heat.need}/${arm.name}`;
    const now = performance.now();
    const going = (this.live.get(id) ?? []).reduce((n, since) => n + 0.85 * (1 - Math.exp(-(now - since) / 45_000)), 0);
    const goal = Math.min(1, (arm.runs.length + going) / this.rounds);
    const at = this.places.get(id) ?? 0;
    const next = at + (goal - at) * Math.min(1, dt * 3);
    this.places.set(id, next);
    return next;
  }

  draw(canvas, frame) {
    const { width: W, height: H } = canvas;
    const title = this.phase === 'done' ? 'Results' : 'Tryouts';
    canvas.text(1, 0, title, { fg: C.amber, bold: true });
    if (this.phase === 'ask') return this.question(canvas, W, H, frame);
    const right = `${this.done}/${this.total} runs · ${this.runner.brief(this.spent)} of ${this.runner.show(this.budget)}`;
    canvas.text(W - textWidth(right) - 1, 0, right, { fg: C.grey });
    drawBar(canvas, 9, 0, Math.max(0, W - textWidth(right) - 12), this.total ? this.done / this.total : 0, [C.pitch, C.amber]);

    if (this.phase === 'done') this.sinceDone += frame.dt;
    const heat = this.heats[this.at];
    let y = 1;
    if (H >= 24) y = this.track(canvas, y, W, heat, frame);
    this.lanes(canvas, y, W, H - y - 3, frame);

    const { stopped } = this.outcome ?? {};
    const words = {
      budget: 'Stopped at your limit. Press r to go on with a new one, or Enter to draft with what we know.',
      agent: `Stopped: ${stopped?.message}. Fix it, then press r. Finished runs are saved.`,
      error: `Something broke: ${stopped?.message}`,
      cancelled: 'Stopped. Press r to go on. Finished runs are saved.',
    };
    const note = stopped ? words[stopped.why] : this.phase === 'done' ? 'Winners join the crew. Everything else stays home.' : this.notice;
    wrap(note, W - 2).slice(0, 2).forEach((line, i) => canvas.text(1, H - 3 + i, line, { fg: stopped && stopped.why !== 'budget' ? C.coral : C.grey }));
    drawKeys(canvas, H - 1, this.phase === 'done' ? [['Enter', 'draft the crew'], stopped && ['r', 'go on'], ['↑↓', 'look around'], ['Esc', 'back']] : [['s', 'stop'], ['↑↓', 'switch job']], 1, this.app);
  }

  question(canvas, W, H, { t }) {
    const { plain, title, show, perRun } = this.runner;
    const w = Math.min(66, W - 4);
    const x = Math.floor((W - w) / 2);
    const lines = [
      ...wrap(`Each skill races ${plain} on real tasks, ${this.rounds} times each. Hidden checks decide who wins.`, w - 6),
      '',
      `Jobs     ${this.heats.map((h) => h.label).join(', ')}`,
      `Runs     up to ${this.runs} on ${title}${this.model ? `, with ${this.model}` : ''}`,
      `Limit    ${show(this.budget)}, it stops before passing this`,
      ...(this.runs * perRun > this.budget * 2 ? ['         One job is finished at a time, so a small limit still helps'] : []),
      '',
      ...wrap(`These runs use your own ${title} account. Results are saved, so nothing is tested twice.`, w - 6),
    ].flatMap((l) => (textWidth(l) > w - 6 ? wrap(l.trim(), w - 15).map((part, i) => (i || l.startsWith(' ') ? `         ${part}` : part)) : [l]));
    const h = lines.length + 4;
    const y = Math.max(1, Math.floor((H - h) / 2) - 1);
    if (y >= 7) {
      drawGround(canvas, 0, y - 2, W, 0);
      const n = Math.max(...this.heats.map((heat) => heat.arms.length));
      for (let i = 0; i < n; i++) drawPlayer(canvas, Math.floor(W / 2) + (i - n / 2) * 12 + 2, y - 2 - SPRITE.height, kitId(i), 'idle', t + i);
    }
    canvas.box(x, y, w, h, { fg: C.amber, title: 'Ready for tryouts?', titleStyle: { fg: C.chalk, bold: true } });
    lines.forEach((line, i) => canvas.text(x + 3, y + 2 + i, line, { fg: line.startsWith('Limit') ? C.amber : line.startsWith('     ') ? C.grey : C.chalk }));
    drawKeys(canvas, H - 1, [['Enter', 'start'], ['+-', 'limit'], this.choices.length > 1 && ['Tab', `test on ${RUNNERS[this.choices[(this.chosen + 1) % this.choices.length].harness ?? 'claude'].title}`], ['d', 'skip, pick by match'], ['Esc', 'back']], 1, this.app);
  }

  track(canvas, y, W, heat, { t, dt }) {
    const cheering = this.phase === 'done';
    drawCrowd(canvas, 0, y, W, 1, t, cheering ? 0.8 : 0.15);
    const winner = this.outcome?.results.find((r) => r.need === heat.need)?.winner;
    const n = heat.arms.length;
    // Leaders first. Everyone keeps a sprite's width apart, so nobody hides.
    const step = SPRITE.width + 2;
    const order = heat.arms.map((arm, i) => ({ i, x: 1 + this.place(heat, arm, dt) * (W - step - 1) })).sort((a, b) => b.x - a.x || b.i - a.i);
    order.forEach((r, k) => (r.x = Math.min(r.x, k ? order[k - 1].x - step : W - step)));
    for (let k = n - 1; k >= 0; k--) order[k].x = Math.max(order[k].x, 1 + (n - 1 - k) * step);
    heat.arms.forEach((arm, i) => {
      const x = Math.round(order.find((r) => r.i === i).x);
      const running = (this.live.get(`${heat.need}/${arm.name}`) ?? []).length > 0;
      const won = cheering && (winner ? winner.name === arm.name : arm.plain);
      drawPlayer(canvas, x, y + 1, kitId(i), won ? 'cheer' : running ? 'run' : 'idle', t + i * 0.2);
    });
    drawGround(canvas, 0, y + 5, W, this.live.size && !cheering ? t * 8 : 0);
    for (let r = 0; r < 4; r++) canvas.set(W - 1, y + 1 + r, r % 2 ? '▀' : '▄', C.chalk);
    return y + 6;
  }

  lanes(canvas, y, W, room, { t, dt }) {
    const heights = this.heats.map((h) => h.arms.length + 1);
    let from = 0;
    const upTo = (i) => heights.slice(from, i + 1).reduce((a, b) => a + b, 0);
    while (from < this.at && upTo(this.at) > room) from++;
    const nameWidth = Math.min(30, Math.floor(W * 0.3));
    const verdicts = this.phase === 'done' ? this.outcome.results : null;
    let row = y;
    for (let i = from; i < this.heats.length && row + heights[i] <= y + room; i++) {
      const heat = this.heats[i];
      const at = canvas.text(1, row, heat.label, { fg: i === this.at ? C.amber : C.sky, bold: true });
      canvas.text(at + 2, row, heat.task.title, { fg: C.dusk }, W - at - 3);
      heat.arms.forEach((arm, j) => {
        const line = row + 1 + j;
        const place = this.place(heat, arm, i === this.at ? 0 : dt);
        const running = (this.live.get(`${heat.need}/${arm.name}`) ?? []).length;
        const { shirt } = kitFor(kitId(j));
        canvas.text(2, line, running ? spin(t + j) : arm.runs.length >= this.rounds ? '✓' : '·', { fg: running ? C.amber : C.grey });
        canvas.text(4, line, arm.name, { fg: shirt, bold: !arm.plain }, nameWidth - 2);
        const score = arm.runs.length ? arm.runs.reduce((a, r) => a + r.score, 0) / arm.runs.length : null;
        const cost = arm.runs.length ? arm.runs.reduce((a, r) => a + this.runner.used(r), 0) / arm.runs.length : null;
        const facts = score === null ? '' : `${String(Math.round(score * 100)).padStart(3)}%  ${this.runner.brief(cost)}`;
        const x = 4 + nameWidth;
        const verdict = verdicts?.find((r) => r.need === heat.need)?.rivals.find((r) => r.name === arm.name);
        if (verdicts) {
          canvas.text(x, line, facts, { fg: C.chalk });
          if (verdict) {
            const order = (i * 3 + j) * 0.16;
            if (this.app.calm || this.sinceDone > order) {
              const [word, colour] = STAMP[verdict.verdict];
              const hot = this.sinceDone - order < 0.25;
              const end = canvas.text(x + 13, line, word, { fg: 0x14161c, bg: hot ? C.chalk : colour, bold: true });
              canvas.text(end + 1, line, verdict.reason, { fg: C.grey }, W - end - 2);
              const id = `${heat.need}/${arm.name}`;
              if (verdict.verdict === 'drafted' && !this.partied?.has(id)) {
                this.partied = (this.partied ?? new Set()).add(id);
                this.app.party(x + 16, line, 30);
              }
            }
          } else canvas.text(x + 13, line, 'the one to beat', { fg: C.dusk });
          return;
        }
        const w = W - x - 15;
        for (let c = 0; c < w; c++) canvas.set(x + c, line, '╌', C.night);
        const head = Math.round(place * (w - 1));
        for (let c = 0; c < head; c++) canvas.set(x + c, line, '━', mix(C.night, shirt, 0.35 + (0.65 * c) / Math.max(1, head)));
        canvas.set(x + head, line, running && Math.floor(t * 6) % 2 ? '◇' : '◆', shirt);
        canvas.text(W - 13, line, facts, { fg: C.chalk });
      });
      row += heights[i];
    }
    if (row < y + room && from) canvas.text(W - 9, y, '↑ more', { fg: C.dusk });
  }
}
