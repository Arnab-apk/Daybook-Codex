// The frame loop. Draws when something changed, animates only while a view
// says it is moving, and otherwise sleeps.
import { C } from './colour.js';
import { Confetti } from './art.js';
import { crewVoice, sayAloud, startDictation } from '../voice.js';

const FRAME = 1000 / 15;
export const HASTY = 400;
/** A microphone that says nothing at all for this long is not on. */
const DEAF = 6000;
/** Dictation writes down what it heard a moment later. */
const ECHO = 1500;
const BARS = ' ▁▂▃▄▅▆▇█';

/** Sound as bars, the newest on the right. Speech is quiet on paper, so it is stretched. */
export const bars = (levels, width) => Array.from({ length: width }, (_, i) => {
  const level = levels[levels.length - width + i] ?? 0;
  return BARS[level > 0.004 ? Math.max(1, Math.min(8, Math.round(Math.sqrt(level) * 10))) : 1];
}).join('');

export class App {
  /** talk: 'auto' reads answers aloud when you asked aloud, 'on' always, 'off' never. */
  constructor(term, { calm = false, mute = false, talk = mute ? 'off' : 'auto', speak = startDictation, aloud = sayAloud, natural = crewVoice() } = {}) {
    Object.assign(this, { term, calm, mute, talk, speak, aloud, natural, voice: null, talking: null, lines: [], echo: 0, areas: [], confetti: new Confetti(), views: [], timer: null, clock: 0, last: 0 });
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
    if (key.text && key.name !== 'paste' && (this.talking || performance.now() < this.echo)) {
      // Dictation that still listens would write down what the agent says.
      if (key.crowd) return;
      this.quiet();
    }
    if (this.talking && key.name === 'esc') return this.quiet();
    if (this.voice && key.name === 'esc') return this.hush();
    if (key.name === 'ctrl-t') return this.dictate();
    // A second tap on Enter must not answer a question you have not read.
    const hasty = this.view?.careful && ['enter', 'y'].includes(key.name) && performance.now() - this.view.since < HASTY;
    if (!hasty) this.view?.key?.(key);
    if (this.voice && !this.view?.input) this.hush();
    this.redraw();
  }

  /** Voice typing into the text field on screen. */
  async dictate() {
    if (!this.view?.input) this.view?.listen?.();
    if (!this.view?.input) return;
    this.quiet();
    this.hush();
    // An answer will follow, so the voice for it may get ready now.
    if (this.talk !== 'off') this.natural.warm();
    const ear = new AbortController();
    const voice = (this.voice = { say: 'Voice typing is starting.', levels: [], ear, heard: performance.now() });
    this.redraw();
    const onLevel = (level) => {
      if (this.voice !== voice) return;
      if (level) voice.heard = performance.now();
      if (level > 0.05) voice.loud = performance.now();
      voice.levels = [...voice.levels.slice(-99), level];
      if (!this.calm) this.redraw();
    };
    voice.say = await this.speak({ onLevel, signal: ear.signal });
    voice.heard = performance.now();
    this.redraw();
  }

  /** Ends voice typing. */
  hush() {
    this.voice?.ear.abort();
    this.voice = null;
    this.redraw();
  }

  /**
   * Reads something aloud for an agent, one after the other, and never while
   * you are speaking or in the middle of a message. `still` says whether it is
   * worth saying when its turn comes.
   */
  tell(line) {
    if (this.talk === 'off') return;
    this.lines = [...this.lines.filter((l) => l.who !== line.who), line].slice(-3);
    this.nextLine();
  }

  async nextLine() {
    clearTimeout(this.wait);
    if (this.talking) return;
    this.lines = this.lines.filter((l) => l.still?.() ?? true);
    if (!this.lines.length) return;
    if (this.voice && (this.view?.input?.value || performance.now() - (this.voice.loud ?? -Infinity) < ECHO)) return void (this.wait = setTimeout(() => this.nextLine(), 400));
    const line = this.lines.shift();
    const stop = new AbortController();
    const talking = (this.talking = { ...line, levels: [], stop });
    const onLevel = (level) => {
      talking.levels = [...talking.levels.slice(-99), level];
      if (!this.calm && this.talking === talking) this.redraw();
    };
    this.redraw();
    const said = await this.aloud(line.text, { onLevel, signal: stop.signal, voice: line.voice, natural: this.natural });
    if (said) line.note?.(this.natural.why());
    // It may have been stopped, and something else may be talking by now.
    if (this.talking === talking) this.talking = null;
    if (said) this.echo = performance.now() + ECHO;
    this.redraw();
    this.nextLine();
  }

  /** Stops what is being read aloud, and forgets what was still to come. */
  quiet() {
    clearTimeout(this.wait);
    this.lines = [];
    if (this.talking) this.echo = performance.now() + ECHO;
    this.talking?.stop.abort();
    this.talking = null;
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
      this.sound(canvas);
    }
    this.term.flush();
    const moving = !this.calm && (this.confetti.active || this.view.moving?.());
    // Clocks on screen still need to tick once a second.
    const wait = moving ? Math.max(0, FRAME - (performance.now() - now)) : this.view.ticking?.() ? 1000 : null;
    if (wait === null) this.last = 0;
    else if (!this.timer) this.timer = setTimeout(() => this.frame(), wait);
  }

  /** The last row, while somebody speaks: whose sound it is, and what ends it. */
  sound(canvas) {
    const { voice, talking } = this;
    if (!voice && !talking) return;
    const y = canvas.height - 1;
    const bg = C.night;
    canvas.fill(0, y, canvas.width, 1, bg);
    const fg = talking ? talking.colour ?? C.sky : C.coral;
    let x = canvas.text(1, y, '●', { fg, bg, bold: true }) + 1;
    if (talking) x = canvas.text(x, y, talking.title, { fg, bg, bold: true }) + 1;
    const { levels } = talking ?? voice;
    // Only where the computer tells how loud it is. Bars that are made up say nothing.
    if (levels.length && !this.calm) x = canvas.text(x, y, bars(levels, Math.max(8, Math.min(32, Math.floor(canvas.width / 4)))), { fg, bg }) + 1;
    const silent = !talking && levels.length && performance.now() - voice.heard > DEAF;
    const words = talking ? 'Esc stops it.' : silent ? 'No sound from your microphone. Ctrl+T starts it again.' : `${voice.say} Then press Enter. Esc ends voice typing.`;
    canvas.text(x, y, words, { fg: C.chalk, bg }, canvas.width - x - 1);
  }

  stop() {
    this.hush();
    this.quiet();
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
