// The app tester: how your app starts, what the browser is doing now, and what
// it found. It runs a command on your computer, so you see it before you
// choose it, like the checks.
import { spawn } from 'node:child_process';
import { allGood, describeWalk } from '../apptest/index.js';
import { findBrowser, NO_BROWSER } from '../apptest/browser.js';
import { startWords } from '../apptest/serve.js';
import { meaning } from '../crew/checks.js';
import { drawKeys } from './app.js';
import { spin } from './art.js';
import { wrap } from './canvas.js';
import { C } from './colour.js';
import { Input } from './input.js';

/** Opens a file of ours in the program that usually shows it. False when there is none. */
export function show(file) {
  const [program, args] = process.platform === 'win32' ? ['explorer.exe', [file]] : process.platform === 'darwin' ? ['open', [file]] : ['xdg-open', [file]];
  return new Promise((resolve) => {
    const child = spawn(program, args, { stdio: 'ignore', detached: true });
    child.on('error', () => resolve(false));
    child.on('spawn', () => {
      child.unref();
      resolve(true);
    });
  });
}

export class AppTest {
  constructor(engine, { open = show, browser = findBrowser } = {}) {
    Object.assign(this, { engine, open, browser: browser(), at: 0, bug: 0, input: null, note: '', whole: true, choosing: !engine.app });
    this.rows = engine.startIdeas().map((r) => ({ ...r }));
    if (engine.app && !this.rows.some((r) => r.command === engine.app.command)) this.rows.unshift({ ...engine.app });
    // What you chose does something else by now, so look at it again.
    if (engine.app && meaning(engine.dir, engine.app.command) !== engine.app.means) Object.assign(this, { choosing: true, note: 'What this runs has changed. Read it, then press Space.' });
    if (engine.app) this.at = Math.max(0, this.rows.findIndex((r) => r.command === engine.app.command));
  }

  opened() {
    this.redraw = () => this.app.redraw();
    this.engine.on('change', this.redraw);
  }

  closed() {
    this.engine.off('change', this.redraw);
  }

  moving() {
    return Boolean(this.input || this.engine.testing);
  }

  choose(row) {
    if (!row) return;
    if (!this.whole) return void (this.note = 'Make the window bigger to read all of it first.');
    const now = meaning(this.engine.dir, row.command);
    if (now !== row.means) {
      row.means = now;
      return void (this.note = 'That script just changed. Read it, then press Space again.');
    }
    this.engine.setApp(row.command, row.means);
    this.choosing = false;
    this.start();
  }

  start() {
    if (!this.browser) return void (this.note = NO_BROWSER);
    this.bug = 0;
    this.engine.testApp();
  }

  async report() {
    const { tested } = this.engine;
    if (!tested?.report) return void (this.note = 'There is no report yet.');
    this.note = (await this.open(tested.report)) ? 'The report opens in your browser.' : `Open this file yourself: ${tested.report}`;
    this.app.redraw();
  }

  key(key) {
    const { engine } = this;
    this.note = '';
    if (this.input) {
      if (key.name === 'esc') this.input = null;
      else if (key.name === 'enter') {
        const command = this.input.value.trim();
        this.input = null;
        if (!command) return;
        let i = this.rows.findIndex((r) => r.command === command);
        if (i < 0) i = this.rows.push({ command, means: meaning(engine.dir, command) }) - 1;
        this.at = i;
        this.note = 'Press Space to use this one.';
      } else this.input.key(key);
      return;
    }
    if (['esc', 'q', 'b'].includes(key.name)) {
      if (this.choosing && engine.app && key.name === 'esc') return void (this.choosing = false);
      return this.close();
    }
    if (engine.testing) {
      if (key.name === 's') engine.testing.stop.abort();
      return;
    }
    if (this.choosing) {
      switch (key.name) {
        case 'up': case 'wheel-up': this.at = Math.max(0, this.at - 1); break;
        case 'down': case 'wheel-down': this.at = Math.min(Math.max(0, this.rows.length - 1), this.at + 1); break;
        case ' ': case 'enter': this.choose(this.rows[this.at]); break;
        case 'w': this.input = new Input({ placeholder: 'the command that starts your app, like npm run dev', max: 500 }); break;
        default:
      }
      return;
    }
    const bugs = engine.tested?.findings ?? [];
    switch (key.name) {
      case 'up': case 'wheel-up': this.bug = Math.max(0, this.bug - 1); break;
      case 'down': case 'wheel-down': this.bug = Math.min(Math.max(0, bugs.length - 1), this.bug + 1); break;
      case 't': case 'enter': this.start(); break;
      case 'f': engine.repairApp().then((made) => made.length && this.close()); break;
      case 'o': this.report(); break;
      case 'c': this.choosing = true; break;
      default:
    }
  }

  draw(canvas, { t }) {
    const { width: W, height: H } = canvas;
    canvas.text(3, 1, 'Test the app', { fg: C.chalk, bold: true }, W - 5);
    const { engine } = this;
    if (engine.testing) this.running(canvas, t);
    else if (this.choosing) this.starts(canvas, t);
    else this.found(canvas);
    const fresh = engine.notice && Date.now() - engine.notice.at < 6000 ? engine.notice.text : '';
    if (!this.input && (this.note || fresh)) canvas.text(3, H - 2, this.note || fresh, { fg: C.amber }, W - 5);
  }

  running(canvas, t) {
    const { width: W, height: H } = canvas;
    canvas.text(3, 3, `${spin(t)} It ${this.engine.testing.now}`, { fg: C.amber }, W - 5);
    wrap('CrewDraft uses your app in a browser that you do not see: it opens the pages, fills in forms and presses buttons. This uses no tokens and takes one or two minutes. You can go back and it goes on.', Math.min(84, W - 5)).forEach((line, i) => canvas.text(3, 5 + i, line, { fg: C.grey }));
    drawKeys(canvas, H - 1, [['s', 'stop the test'], ['Esc', 'back']], 1, this.app);
  }

  /** Which command starts it. Only what you have seen in full can be chosen. */
  starts(canvas, t) {
    const { width: W, height: H } = canvas;
    const { rows, engine } = this;
    const w = Math.min(90, W - 5);
    let y = 2;
    const words = 'Choose how your app starts. CrewDraft then uses it in a real browser, looks for what is broken and takes pictures. No tokens. It fills in forms and presses buttons, so use test data and test keys, never a real database. It does the same by itself whenever every task is done.';
    for (const line of wrap(words, w)) if (y < H - 8) canvas.text(3, y++, line, { fg: C.grey });
    y++;
    if (!rows.length) canvas.text(3, y++, 'Nothing found that starts it yet. Press w to write the command.', { fg: C.grey }, W - 5);
    const room = Math.max(1, Math.min(rows.length, H - y - 8));
    const from = Math.max(0, Math.min(this.at - Math.floor(room / 2), rows.length - room));
    rows.slice(from, from + room).forEach((row, i) => {
      const here = from + i === this.at;
      const bg = here ? C.night : undefined;
      if (here) canvas.fill(2, y, w, 1, C.night);
      canvas.text(1, y, here ? '▌' : ' ', { fg: C.amber });
      const on = engine.app?.command === row.command;
      canvas.text(3, y, on ? '✓' : '○', { fg: on ? C.pitch : C.mist, bg, bold: true });
      canvas.text(5, y, startWords(row.command), { fg: here ? C.chalk : C.grey, bg, bold: on }, w - 4);
      this.app?.area?.(1, y, w, 1, () => (this.at = from + i));
      y++;
    });
    y++;
    const row = rows[this.at];
    this.whole = true;
    if (row) {
      const about = row.command.startsWith('files:') ? 'CrewDraft shows these files to the browser itself. Nothing else runs.' : `It runs on your computer, outside the sandbox of the agents.\n${row.means === null ? 'It is run as it is written here.' : `It runs the script\n${row.means}`}`;
      const lines = wrap(about, w - 2);
      const space = Math.max(1, H - y - 3);
      this.whole = lines.length <= space && startWords(row.command).length <= w - 4;
      lines.slice(0, space).forEach((line) => canvas.text(5, y++, line, { fg: C.grey }, w - 4));
    }
    if (!this.browser && y < H - 2) canvas.text(3, H - 3, NO_BROWSER, { fg: C.coral }, W - 5);
    if (this.input) {
      const x = canvas.text(3, H - 2, 'Command ›', { fg: C.amber, bold: true }) + 1;
      this.input.draw(canvas, x, H - 2, W - x - 1, t);
      return drawKeys(canvas, H - 1, [['Enter', 'add'], ['Esc', 'cancel']], 1, this.app);
    }
    return drawKeys(canvas, H - 1, [row && ['Space', 'use this and test'], rows.length > 1 && ['↑↓', 'move'], ['w', 'write your own'], ['Esc', 'back']], 1, this.app);
  }

  found(canvas) {
    const { width: W, height: H } = canvas;
    const { engine } = this;
    const { tested } = engine;
    const w = Math.min(100, W - 5);
    canvas.text(16, 1, startWords(engine.app.command), { fg: C.mist }, W - 18);
    if (!tested) {
      canvas.text(3, 3, 'Not tested yet.', { fg: C.grey });
      return drawKeys(canvas, H - 1, [['t', 'test it now, free'], ['c', 'change how it starts'], ['Esc', 'back']], 1, this.app);
    }
    const bugs = tested.findings;
    const n = bugs.length;
    const head = n ? `${n} ${n === 1 ? 'thing is' : 'things are'} broken` : tested.problem ? 'The test could not finish' : allGood(tested);
    canvas.text(3, 3, head, { fg: n || tested.problem ? C.coral : tested.actions ? C.pitch : C.chalk, bold: true }, W - 5);
    let y = 4;
    if (tested.problem && !n) for (const line of wrap(tested.problem, w).slice(0, 4)) canvas.text(3, y++, line, { fg: C.chalk });
    if (tested.pages.length) canvas.text(3, y++, describeWalk(tested), { fg: C.grey }, W - 5);
    y++;
    this.bug = Math.min(this.bug, Math.max(0, n - 1));
    const room = Math.max(1, Math.min(n, Math.floor((H - y) / 3)));
    const from = Math.max(0, Math.min(this.bug - Math.floor(room / 2), n - room));
    bugs.slice(from, from + room).forEach((f, i) => {
      const here = from + i === this.bug;
      const bg = here ? C.night : undefined;
      if (here) canvas.fill(2, y, w, 1, C.night);
      canvas.text(1, y, here ? '▌' : ' ', { fg: C.amber });
      canvas.text(3, y, '×', { fg: f.task ? C.amber : C.coral, bg, bold: true });
      const end = canvas.text(5, y, f.title, { fg: here ? C.chalk : C.grey, bg }, w - 18);
      const word = f.task ? `in ${f.task}` : f.back ? `still, after ${f.back}` : f.where;
      canvas.text(end + 2, y, word, { fg: C.mist, bg }, W - end - 3);
      this.app?.area?.(1, y, w, 1, () => (this.bug = from + i));
      y++;
    });
    const bug = bugs[this.bug];
    if (bug) {
      y++;
      const lines = [...wrap(bug.detail, w - 2).map((text) => [text, C.chalk]), ['', C.grey], ...bug.steps.flatMap((s, i) => wrap(`${i + 1}. ${s}`, w - 2)).map((text) => [text, C.grey])];
      for (const [text, fg] of lines) if (y < H - 3) canvas.text(3, y++, text, { fg }, W - 5);
    } else {
      const words = ['This looks for what is wrong in any app. It does not know what yours should do, so try the important parts yourself too.', ...tested.notes.map((l) => `· ${l}`), ...(tested.skipped.length ? [`Never pressed, because it cannot be undone: ${tested.skipped.join(', ')}`] : [])];
      for (const line of words.flatMap((l) => wrap(l, w))) if (y < H - 3) canvas.text(3, y++, line, { fg: C.grey }, W - 5);
    }
    const open = bugs.some((f) => !f.task);
    return drawKeys(canvas, H - 1, [open && ['f', 'make tasks to repair them'], tested.report && ['o', 'pictures and report'], ['t', 'test again, free'], n > 1 && ['↑↓', 'move'], ['c', 'how it starts'], ['Esc', 'back']], 1, this.app);
  }
}
