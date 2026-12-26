// The deadline of a hackathon: what time is left, what fits, what was left out,
// and the demo sheet to read and practise. Nothing here answers an agent.
import { settled } from '../crew/board.js';
import { readSheet, SHEET } from '../crew/demo.js';
import { readDeadline, SHORTEST, span, WHY, when } from '../crew/hackathon.js';
import { drawKeys } from './app.js';
import { wrap } from './canvas.js';
import { C, kitFor } from './colour.js';
import { Input } from './input.js';

const QUARTER = 15 * 60_000;
/** An answer to a judge that is longer than this is too long. */
const ANSWER = 30;
const clock = (ms) => new Date(ms).toLocaleString('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false });

export class DeadlineScreen {
  constructor(engine) {
    Object.assign(this, { engine, at: 0, note: '', ending: false, input: null, asking: false });
    if (!engine.event) this.ask();
  }

  opened() {
    this.redraw = () => this.app.redraw();
    this.engine.on('change', this.redraw);
  }

  closed() {
    this.engine.off('change', this.redraw);
    // They were on the screen, so they need not stay on the line at the bottom.
    if (this.shown) this.engine.event?.sawCuts();
  }

  moving() {
    return Boolean(this.input);
  }

  ticking() {
    return true;
  }

  ask() {
    this.input = new Input({ placeholder: '6h, 1h30, 18:30 or tomorrow 9am', max: 40 });
  }

  /** What is on the list, and what went from it altogether. */
  get rows() {
    const { tasks, event } = this.engine;
    const gone = Object.entries(event?.cuts ?? {}).filter(([id]) => !tasks.some((t) => t.id === id)).map(([id, c]) => ({ id, title: c.title, owner: c.owner, extra: c.extra, status: 'cut', after: [] }));
    const all = [...tasks, ...gone];
    const part = (t) => (t.status === 'cut' ? 2 : t.extra ? 1 : 0);
    return [0, 1, 2].flatMap((n) => all.filter((t) => part(t) === n).map((t) => ({ ...t, part: n })));
  }

  key(key) {
    if (this.input) return this.typing(key);
    const { engine } = this;
    const { event } = engine;
    if (!event) return this.close();
    const row = this.rows[this.at];
    if (key.name !== 'x') this.ending = false;
    this.note = '';
    switch (key.name) {
      case 'esc': case 'q': case 'h': return this.close();
      case 'up': case 'wheel-up': this.at = Math.max(0, this.at - 1); break;
      case 'down': case 'wheel-down': this.at = Math.min(Math.max(0, this.rows.length - 1), this.at + 1); break;
      case ' ': {
        if (!row || row.status === 'done') break;
        this.note = (row.status === 'cut' ? event.bring(row.id) : event.cut(row.id)) ?? '';
        // Stay on the same task, wherever it went.
        this.at = Math.max(0, this.rows.findIndex((r) => r.id === row.id));
        break;
      }
      case 'e':
        if (!row || settled(row)) break;
        event.toggleExtra(row.id);
        this.at = Math.max(0, this.rows.findIndex((r) => r.id === row.id));
        break;
      case '+': case '=': this.move(QUARTER); break;
      case '-': this.move(-QUARTER); break;
      case 't': this.ask(); break;
      case 'd': event.prepare(); break;
      case 'o': this.read(false); break;
      case 'p': this.read(true); break;
      case 'x':
        if (!this.ending) {
          this.ending = true;
          this.note = 'Press x again to end hackathon mode. Your tasks and files stay as they are.';
        } else {
          engine.endEvent();
          this.shown = false;
          this.close();
        }
        break;
      default:
    }
  }

  move(ms) {
    const { event } = this.engine;
    const end = Math.max(event.now, event.end) + ms;
    if (end - event.now < 5 * 60_000 || !this.engine.setDeadline(end)) this.note = 'The deadline cannot move there.';
  }

  typing(key) {
    const { engine, input } = this;
    if (key.name === 'esc') {
      this.input = null;
      if (!engine.event) this.close();
      return;
    }
    if (key.name !== 'enter') return void input.key(key);
    const { end, problem } = readDeadline(input.value, engine.clock());
    if (problem) return void (this.note = problem);
    const first = !engine.event;
    if (!engine.setDeadline(end)) return void (this.note = 'That deadline does not work.');
    this.input = null;
    this.note = '';
    if (first) {
      this.close('new');
      engine.say(`The deadline is ${when(end, engine.clock())}. ${engine.tasks.length ? 'Press h, then e on tasks that the demo does not need.' : 'Now say what the demo must show.'}`);
    }
  }

  async read(practise) {
    const sheet = await readSheet(this.engine.dir);
    if (!sheet) this.note = 'There is no demo sheet yet. Press d to make one.';
    else if (practise && !sheet.questions.length) this.note = `No questions found in ${SHEET}. Press d to make a new sheet.`;
    else this.app.open(practise ? new Practice(sheet.questions) : new Sheet(sheet.text));
    this.app.redraw();
  }

  draw(canvas, { t }) {
    if (this.input) this.first(canvas, t);
    else if (this.engine.event) this.plan(canvas);
  }

  first(canvas, t) {
    const { width: W, height: H } = canvas;
    const w = Math.min(84, W - 5);
    canvas.text(3, 1, this.engine.event ? 'When does it end now?' : 'Hackathon: when is your deadline?', { fg: C.chalk, bold: true }, W - 5);
    canvas.box(3, 3, w, 3, { fg: C.amber });
    this.input.draw(canvas, 5, 4, w - 4, t);
    const got = this.input.value.trim() ? readDeadline(this.input.value, this.engine.clock()) : null;
    // Read back in full, because 6:30 can be the wrong half of the day.
    const words = got?.end ? `Ends ${when(got.end, this.engine.clock())}, in ${span(got.end - this.engine.clock() + 500)}.` : got ? got.problem : 'Type how long, or until when. The time is the time of this computer.';
    canvas.text(3, 6, words, { fg: got?.end ? C.pitch : got ? C.coral : C.grey }, w);
    let y = 8;
    const facts = [
      'The lead plans the thinnest version that shows your idea, and marks the rest as extras.',
      'When time runs out, extras that nobody started are left out. You see which ones, and one key brings them back.',
      'Close to the end no new work starts by itself. The lead writes a demo sheet with a script and judge questions. That is one turn, inside your limits.',
      'Your rules stay the same: the crew asks before risky steps, stops at your spending limit, and you can undo everything.',
      'The crew only works while CrewDraft is open and the computer is awake. The clock does not wait.',
    ];
    for (const fact of facts) {
      const lines = wrap(fact, w - 2);
      if (y + lines.length > H - 1) break;
      lines.forEach((l, i) => {
        if (!i) canvas.text(3, y, '·', { fg: C.amber });
        canvas.text(5, y++, l, { fg: C.grey });
      });
    }
    drawKeys(canvas, H - 1, [['Enter', 'set the deadline'], ['Esc', 'cancel']], 1, this.app);
  }

  /** Whether it all fits, in one or two sentences. */
  forecast() {
    const { engine } = this;
    const { event } = engine;
    const open = engine.tasks.filter((t) => !settled(t));
    if (event.phase === 'over') return ['The time is up. t sets a new deadline.', C.coral];
    if (!engine.tasks.length) return ['No plan yet. Go back and press p.', C.chalk];
    if (!open.length) return ['Everything on the list is done.', C.pitch];
    const at = event.readyAt();
    if (!at) return ['How long tasks take here is known after three are done. Until then only the clock decides.', C.grey];
    const words = `A task usually takes ${span(event.usual)} here, so the open work is done about ${when(at, event.now)}.`;
    if (at <= event.finishAt) return [`${words} It fits.`, C.pitch];
    if (at <= event.end) return [`${words} That is tight. Leave something out with Space if you can.`, C.amber];
    return [`${words} That is too late. Choose what the demo can do without, and press Space.`, C.coral];
  }

  plan(canvas) {
    const { width: W, height: H } = canvas;
    const { engine } = this;
    const { event } = engine;
    const w = Math.min(100, W - 5);
    canvas.text(3, 1, event.active ? `${span(event.left)} left, until ${when(event.end, event.now)}` : `The deadline was ${when(event.end, event.now)}`, { fg: event.phase === 'demo' || !event.active ? C.coral : C.chalk, bold: true }, W - 5);
    this.bar(canvas, 3, 3, w);
    let y = 6;
    const [words, fg] = this.forecast();
    for (const l of wrap(words, w)) canvas.text(3, y++, l, { fg });
    const { sheet } = event;
    const about = !sheet ? 'Demo sheet: not written yet.' : event.stale ? 'Demo sheet: older than your last finished task. d writes a new one.' : `Demo sheet: ready, ${{ lead: 'written by the lead', crewdraft: 'a simple one from the task list. d lets the lead write a better one' }[sheet.by] ?? 'your own'}.`;
    canvas.text(3, y++, engine.agent('lead').job === 'demo' && engine.agent('lead').status === 'working' ? 'Demo sheet: the lead is writing it.' : about, { fg: sheet && !event.stale ? C.pitch : C.grey }, w);
    y++;
    const { rows } = this;
    this.at = Math.min(this.at, Math.max(0, rows.length - 1));
    const lines = [];
    ['The demo needs', 'Extras, the last ones go first', 'Left out'].forEach((title, n) => {
      const part = rows.filter((r) => r.part === n);
      if (part.length) lines.push({ title }, ...part.map((row) => ({ row })));
    });
    const room = Math.max(1, H - y - 3);
    const here = lines.findIndex((l) => l.row && l.row === rows[this.at]);
    const from = Math.max(0, Math.min(here - Math.floor(room / 2), lines.length - room));
    lines.slice(from, from + room).forEach(({ title, row }, i) => {
      const top = y + i;
      if (title) return canvas.text(3, top, title, { fg: C.mist, bold: true });
      const chosen = row === rows[this.at];
      const bg = chosen ? C.night : undefined;
      if (chosen) canvas.fill(2, top, w, 1, C.night);
      const mark = { done: '✓', doing: '●', stuck: '?', cut: '–' }[row.status] ?? '○';
      canvas.text(3, top, mark, { fg: { done: C.pitch, doing: C.amber, stuck: C.coral }[row.status] ?? C.mist, bg, bold: true });
      const x = canvas.text(5, top, row.id, { fg: kitFor(row.owner).shirt, bg }) + 1;
      const cut = event.cuts[row.id];
      const why = cut ? `${WHY[cut.why]}, ${clock(cut.at)}` : event.kept.has(row.id) && row.extra ? 'you keep it' : '';
      const end = canvas.text(x, top, row.title, { fg: chosen ? C.chalk : C.grey, bg }, w - x - (why ? Math.min(why.length + 2, Math.floor(w / 2)) : 0));
      if (why) canvas.text(end + 2, top, why, { fg: cut && !cut.seen ? C.amber : C.mist, bg }, w - end);
      this.app?.area?.(1, top, w, 1, () => (this.at = rows.indexOf(row)));
    });
    this.shown = true;
    const fresh = engine.notice && Date.now() - engine.notice.at < 8000 ? engine.notice.text : '';
    if (this.note || fresh) canvas.text(3, H - 2, this.note || fresh, { fg: C.amber }, W - 5);
    const row = rows[this.at];
    drawKeys(canvas, H - 1, [
      row && row.status !== 'done' && ['Space', row.status === 'cut' ? 'bring it back' : 'leave it out'],
      row && !settled(row) && ['e', row.extra ? 'the demo needs it' : 'make it an extra'],
      sheet ? ['o', 'read the sheet'] : ['d', 'write the demo sheet'],
      sheet && ['p', 'practise questions'],
      sheet && ['d', 'write it again'],
      ['Esc', 'back'], ['+', '15 min more'], ['-', 'less'], ['t', 'new time'], ['x', 'end this mode'],
    ], 1, this.app);
  }

  /** The whole time as one line, with where you are. */
  bar(canvas, x, y, w) {
    const { event } = this.engine;
    const whole = Math.max(event.end - event.start, SHORTEST);
    const place = (ms) => Math.round(Math.max(0, Math.min(1, (ms - event.start) / whole)) * w);
    const parts = [['Build', event.start, event.finishAt, C.pitch], ['Finish', event.finishAt, event.demoAt, C.amber], ['Demo', event.demoAt, event.end, C.coral]];
    const now = place(event.now);
    for (const [name, from, to, fg] of parts) {
      const a = place(from);
      const b = place(to);
      for (let i = a; i < b; i++) canvas.set(x + i, y, i < now ? '█' : '░', fg);
      // Names of short parts would run into each other.
      if (b - a > name.length + 6) canvas.text(x + a, y + 1, `${name} ${clock(from)}`, { fg: C.mist });
      else if (b - a > name.length) canvas.text(x + a, y + 1, name, { fg: C.mist });
    }
  }
}

/** The demo sheet as it is, to read while you practise. */
export class Sheet {
  constructor(text) {
    Object.assign(this, { text: text.replace(/<!--.*?-->/gs, ''), offset: 0 });
  }

  key({ name }) {
    if (['down', 'wheel-down'].includes(name)) this.offset += name === 'down' ? 1 : 3;
    else if (['up', 'wheel-up'].includes(name)) this.offset -= name === 'up' ? 1 : 3;
    else if (['page-down', ' '].includes(name)) this.offset += this.page - 2;
    else if (name === 'page-up') this.offset -= this.page - 2;
    else this.close();
  }

  draw(canvas) {
    const { width: W, height: H } = canvas;
    const w = Math.min(100, W - 5);
    const lines = this.text.split('\n').flatMap((raw) => {
      const head = raw.match(/^#+ (.*)$/);
      if (head) return wrap(head[1], w).map((l) => [l, C.amber, true]);
      // A table is easier to read here without its frame.
      if (/^\s*\|[\s|:-]+\|\s*$/.test(raw)) return [];
      const plain = /^\s*\|/.test(raw) ? raw.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim()).join('  ·  ') : raw;
      return wrap(plain.replace(/\*\*/g, ''), w).map((l) => [l, C.chalk, false]);
    });
    this.page = H - 3;
    this.offset = Math.max(0, Math.min(this.offset, lines.length - this.page));
    lines.slice(this.offset, this.offset + this.page).forEach(([l, fg, bold], i) => canvas.text(3, i + 1, l, { fg, bold }));
    drawKeys(canvas, H - 1, [['↑↓', 'scroll'], ['Space', 'next page'], ['Esc', 'back']], 1, this.app);
    canvas.text(W - 22, H - 1, SHEET, { fg: C.mist }, 21);
  }
}

/** A judge asks, you answer aloud, then you compare. No model is needed. */
export class Practice {
  constructor(questions, { now = Date.now } = {}) {
    Object.assign(this, { questions, now, at: 0, open: false, began: now(), again: [] });
  }

  ticking() {
    return !this.open && !this.done;
  }

  get done() {
    return this.at >= this.questions.length;
  }

  next() {
    Object.assign(this, { at: this.at + 1, open: false, began: this.now() });
  }

  key({ name }) {
    if (['esc', 'q'].includes(name)) return this.close();
    if (this.done) {
      if (name === 'enter' && this.again.length) Object.assign(this, { questions: this.again, again: [], at: 0, open: false, began: this.now() });
      else if (name === 'enter') this.close();
      return;
    }
    if (!this.open && ['enter', ' '].includes(name)) Object.assign(this, { open: true, took: Math.round((this.now() - this.began) / 1000) });
    else if (this.open && ['enter', 'y'].includes(name)) this.next();
    else if (this.open && name === 'n') {
      this.again.push(this.questions[this.at]);
      this.next();
    }
  }

  draw(canvas) {
    const { width: W, height: H } = canvas;
    const w = Math.min(84, W - 5);
    if (this.done) {
      canvas.text(3, 2, this.again.length ? `${this.again.length} ${this.again.length === 1 ? 'question needs' : 'questions need'} more practice.` : 'You had a good answer to every question.', { fg: this.again.length ? C.amber : C.pitch, bold: true }, W - 5);
      return drawKeys(canvas, H - 1, [this.again.length ? ['Enter', 'practise those'] : ['Enter', 'back'], ['Esc', 'back']], 1, this.app);
    }
    const { q, answer } = this.questions[this.at];
    canvas.text(3, 1, `A judge asks, ${this.at + 1} of ${this.questions.length}`, { fg: C.mist });
    let y = 3;
    for (const l of wrap(q, w)) canvas.text(3, y++, l, { fg: C.chalk, bold: true });
    y++;
    if (!this.open) {
      const s = Math.floor((this.now() - this.began) / 1000);
      canvas.text(3, y, `Answer aloud. ${s} s${s > ANSWER ? '. Come to the point' : ''}`, { fg: s > ANSWER ? C.coral : C.amber });
      return drawKeys(canvas, H - 1, [['Enter', 'show the answer'], ['Esc', 'back']], 1, this.app);
    }
    canvas.text(3, y, `You took ${this.took} s.${this.took > ANSWER ? ` Try to stay under ${ANSWER}.` : ''}`, { fg: this.took > ANSWER ? C.coral : C.pitch });
    y += 2;
    for (const l of wrap(answer.replace(/\*\*/g, ''), w)) if (y < H - 2) canvas.text(3, y++, l, { fg: C.chalk });
    return drawKeys(canvas, H - 1, [['y', 'I had that'], ['n', 'ask me again later'], ['Esc', 'back']], 1, this.app);
  }
}
