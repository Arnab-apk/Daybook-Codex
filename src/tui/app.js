// The frame loop. Draws when something changed, animates only while a view
// says it is moving, and otherwise sleeps.
import { C } from './colour.js';
import { Confetti } from './art.js';
import { startDictation } from '../voice.js';

const FRAME = 1000 / 15;
export const HASTY = 400;

export class App {
  constructor(term, { calm = false, mute = false, speak = startDictation } = {}) {
    Object.assign(this, { term, calm, mute, speak, voice: null, areas: [], confetti: new Confetti(), views: [], timer: null, clock: 0, last: 0 });
    term.onKey = (key) => this.key(key);
    term.onResize = () => this.redraw();
  }

  get view() {
    return this.views.at(-1);
  }

  /** Shows a view on top and resolves when it closes, with what it returned. */
  open(view) {
    return new Promise((resolve) => {
      Object.assign(view, { app: this, since: performance.now(), close: (value) => {
        const i = this.views.indexOf(view);
        if (i < 0) return;
        this.views.splice(i, 1);
        view.closed?.();
        this.redraw();
        resolve(value);
      } });
      this.views.push(view);
      view.opened?.();
      this.redraw();
    });
  }

  key(key) {
    // Always works, whatever a view does with its keys. Except right after
    // another program, where a second Ctrl+C was still meant for that one.
    if (key.name === 'ctrl-c') return performance.now() - (this.term.returned ?? -Infinity) < 1000 ? undefined : this.interrupt();
    if (key.name === 'click') return this.click(key);
    // Spoken words are for a text field. Without one they must not press keys.
    if (key.burst && !this.view?.input) return;
    if (this.voice && key.name === 'esc') return this.hush();
    if (key.name === 'ctrl-t') return this.dictate();
    // A second tap on Enter must not answer a question you have not read.
    const hasty = this.view?.careful && ['enter', 'y'].includes(key.name) && performance.now() - this.view.since < HASTY;
    if (!hasty) this.view?.key?.(key);
    if (this.voice && !this.view?.input) this.voice = null;
    this.redraw();
  }

  /** Voice typing into the text field on screen. */
  async dictate() {
    if (!this.view?.input) this.view?.listen?.();
    if (!this.view?.input) return;
    const voice = (this.voice = { say: 'Voice typing is starting.' });
    this.redraw();
    voice.say = await this.speak();
    this.redraw();
  }

  hush() {
    this.voice = null;
    this.redraw();
  }

  /** Things on screen that can be clicked. Views add theirs while drawing. */
  area(x, y, w, h, act) {
    this.areas.push({ x, y, w, h, act });
  }

  click({ x, y }) {
    // The last one drawn is on top.
    const hit = this.areas.findLast((a) => x >= a.x && x < a.x + a.w && y >= a.y && y < a.y + a.h);
    if (typeof hit?.act === 'string') this.key({ name: hit.act });
    else hit?.act();
    this.redraw();
  }

  /** A sound, for when somebody needs you and you may be looking elsewhere. */
  alert() {
    if (!this.mute) this.term.bell();
  }

  interrupt() {
    if (this.view?.interrupt) this.view.interrupt();
    else this.view?.close();
    this.redraw();
  }

  party(x, y, count) {
    if (!this.calm) this.confetti.burst(x, y, count);
  }

  redraw() {
    if (this.timer && this.soon) return;
    clearTimeout(this.timer);
    this.soon = true;
    this.timer = setTimeout(() => this.frame(), 0);
  }

  frame() {
    clearTimeout(this.timer); // Never two loops at once, whoever called this.
    this.timer = null;
    this.soon = false;
    if (!this.view || !this.term.active) return;
    const now = performance.now();
    const dt = Math.min(0.2, this.last ? (now - this.last) / 1000 : 0);
    this.last = now;
    this.clock += dt;
    this.confetti.step(dt);
    const { canvas } = this.term;
    canvas.clear();
    this.areas = [];
    if (canvas.width < 50 || canvas.height < 16) {
      canvas.text(1, 1, 'Please make this window bigger.', { fg: C.amber });
      canvas.text(1, 2, 'At least 50 wide and 16 high.', { fg: C.grey });
    } else {
      this.view.draw(canvas, { t: this.calm ? 0 : this.clock, dt: this.calm ? 10 : dt, now: Date.now() });
      this.confetti.draw(canvas);
      if (this.voice) {
        canvas.fill(0, canvas.height - 1, canvas.width, 1, C.night);
        const x = canvas.text(1, canvas.height - 1, '●', { fg: C.coral, bg: C.night, bold: true });
        canvas.text(x + 1, canvas.height - 1, `${this.voice.say} Then press Enter. Esc ends voice typing.`, { fg: C.chalk, bg: C.night }, canvas.width - x - 2);
      }
    }
    this.term.flush();
    const moving = !this.calm && (this.confetti.active || this.view.moving?.());
    // Clocks on screen still need to tick once a second.
    const wait = moving ? Math.max(0, FRAME - (performance.now() - now)) : this.view.ticking?.() ? 1000 : null;
    if (wait === null) this.last = 0;
    else if (!this.timer) this.timer = setTimeout(() => this.frame(), wait);
  }

  stop() {
    clearTimeout(this.timer);
    this.timer = null;
    // Open screens may hold timers, which would keep the program running.
    for (const view of this.views.splice(0)) view.closed?.();
  }
}

const PRESS = { Enter: 'enter', Space: ' ', Esc: 'esc', Tab: 'tab', 'Ctrl+F': 'ctrl-f', 'Ctrl+O': 'ctrl-o', 'Ctrl+T': 'ctrl-t' };

/**
 * Keys shown at the bottom: [['a', 'start all'], ...]. Drops the last ones when
 * there is no room. With an app, each can also be clicked.
 */
export function drawKeys(canvas, y, keys, x = 1, app = null, width = canvas.width) {
  for (const [key, label] of keys.filter(Boolean)) {
    if (x + key.length + label.length + 3 > width) break;
    const from = x;
    x = canvas.text(x, y, key, { fg: C.amber, bold: true });
    x = canvas.text(x + 1, y, label, { fg: C.grey });
    const press = PRESS[key] ?? (key.length === 1 ? key : null);
    if (press) app?.area?.(from, y, x - from, 1, press);
    x += 2;
  }
  return x;
}
