// Hackathon mode: a deadline that the crew works towards. It knows what still
// fits, leaves out extras when time runs out, and gets the demo ready.
//
// It decides only about what has not started. It never stops an agent, never
// says yes for you, and never cuts something the demo needs. What it cuts stays
// on the list, you see it until you have looked, and one key brings it back.
import { HARNESSES } from '../harness/index.js';
import { addRows, setExtra, settled } from './board.js';
import { readSheet, simpleSheet, writeSheet } from './demo.js';

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
export const SHORTEST = 30 * MIN;
export const LONGEST = 7 * DAY;
/** So many finished tasks say how long one usually takes here. */
const ENOUGH = 3;
const PARALLEL = 3;
/** Longer than this without a tick means that nobody was here. */
const AWAY = 2 * MIN;
const LEAD = 'lead';

const clamp = (n, low, high) => Math.max(low, Math.min(high, n));

/** `5 h 10 min`, `42 min`, `2 days 3 h`. */
export function span(ms) {
  const min = Math.max(0, Math.round(ms / MIN));
  if (min < 1) return 'less than a minute';
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60);
  if (h < 48) return `${h} h${min % 60 ? ` ${min % 60} min` : ''}`;
  return `${Math.floor(h / 24)} days${h % 24 ? ` ${h % 24} h` : ''}`;
}

const time = (ms) => new Date(ms).toLocaleString('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false });

/** `today at 18:30`, `tomorrow at 09:00`, `Mon 28 Dec at 09:00`. */
export function when(ms, now = Date.now()) {
  const day = (t) => new Date(t).toDateString();
  const next = new Date(now);
  next.setDate(next.getDate() + 1);
  const name = day(ms) === day(now) ? 'today' : day(ms) === next.toDateString() ? 'tomorrow' : new Date(ms).toLocaleString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' }).replace(',', '');
  return `${name} at ${time(ms)}`;
}

/**
 * What you type as a deadline: how long, like 6h or 1h30, or a time, like 18:30,
 * 6pm, tomorrow 9am or 2026-12-28 09:00. Gives { end } or { problem }.
 */
export function readDeadline(text, now = Date.now()) {
  const words = String(text).trim().toLowerCase().replace(/\s+/g, ' ');
  const help = 'Write how long, like 6h, or until when, like 18:30 or tomorrow 9am.';
  if (!words) return { problem: help };
  let end = null;
  const long = words.match(/^(?:(\d+(?:\.\d+)?) ?d(?:ays?)?)? ?(?:(\d+(?:\.\d+)?) ?h(?:ours?|rs?)?)? ?(?:(\d+) ?(?:m(?:in(?:ute)?s?)?)?)?$/);
  const clock = words.match(/^(?:(today|tomorrow) (?:at )?)?(\d{1,2})(?::(\d{2}))? ?(am|pm)?$/);
  const date = words.match(/^(\d{4})-(\d\d)-(\d\d)[ t](\d{1,2}):(\d{2})$/);
  if (date) {
    const [, y, m, d, h, min] = date.map(Number);
    const at = new Date(y, m - 1, d, h, min);
    if (at.getMonth() !== m - 1 || at.getDate() !== d || h > 23 || min > 59) return { problem: 'That date does not exist.' };
    end = at.getTime();
  } else if (clock && (clock[1] || clock[3] || clock[4])) {
    const [, day, h, min = '0', half] = clock;
    if (Number(min) > 59 || (half ? h < 1 || h > 12 : h > 23)) return { problem: 'That time does not exist.' };
    const at = new Date(now);
    at.setHours(half ? (Number(h) % 12) + (half === 'pm' ? 12 : 0) : Number(h), Number(min), 0, 0);
    // A time that is over today means tomorrow, unless you said today.
    if (day === 'tomorrow' || (!day && at.getTime() <= now)) at.setDate(at.getDate() + 1);
    end = at.getTime();
  } else if (/^\d+$/.test(words)) return { problem: `Is that ${words}h or ${words}m? Write one of them.` };
  else if (long) end = now + (Number(long[1]) || 0) * DAY + (Number(long[2]) || 0) * HOUR + (Number(long[3]) || 0) * MIN;
  if (end === null) return { problem: help };
  if (end <= now) return { problem: 'That time is over already.' };
  if (end - now < SHORTEST - 1000) return { problem: 'That is too short for a crew. It needs 30 minutes or more.' };
  if (end - now > LONGEST) return { problem: 'That is more than 7 days. This mode is for a hackathon.' };
  return { end };
}

/** Why something was left out, in a few words. */
export const WHY = {
  time: 'would not be ready in time',
  freeze: 'had not started when the last part began',
  you: 'you left it out',
  crew: 'left out in the task list by the crew or by hand',
  gone: 'taken off the task list by the crew or by hand',
};

const number = (n) => (Number.isFinite(n) ? n : null);
const map = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : {});

export class Hackathon {
  constructor(engine, { start, end, saved = {} }) {
    const cuts = Object.fromEntries(Object.entries(map(saved.cuts)).filter(([id, c]) => /^T\d+$/.test(id) && WHY[c?.why] && typeof c.title === 'string'));
    Object.assign(this, {
      engine, start, end,
      // What was left out: { title, why, at, seen, owner, extra }.
      cuts,
      // What you wanted to stay. It is never cut again by itself.
      kept: new Set(Array.isArray(saved.kept) ? saved.kept : []),
      // How long finished tasks took, and when the running ones began.
      times: (Array.isArray(saved.times) ? saved.times : []).filter((n) => n > 0).slice(-30),
      begun: {},
      lastDone: number(saved.lastDone),
      sheet: saved.sheet && typeof saved.sheet === 'object' ? saved.sheet : null,
      // The last time somebody was here.
      seen: number(saved.seen) ?? engine.clock(),
      over: saved.over === true,
      // You started the crew and did not stop it since. Never remembered.
      going: false,
      nudged: {}, slow: new Set(), written: 0, writing: false, missing: {},
    });
  }

  /** From what was remembered, or null. */
  static load(engine, saved) {
    if (!(number(saved?.start) && number(saved?.end) && saved.end > saved.start)) return null;
    return new Hackathon(engine, { start: saved.start, end: saved.end, saved });
  }

  saved() {
    const { start, end, cuts, times, lastDone, sheet, seen, over } = this;
    return { start, end, cuts, kept: [...this.kept], times, lastDone, sheet, seen, over };
  }

  // ---- the clock

  get now() {
    return this.engine.clock();
  }

  get left() {
    return Math.max(0, this.end - this.now);
  }

  /** From here on nothing extra begins. A fifth of the time, 20 minutes to 3 hours. */
  get finishAt() {
    return this.end - clamp((this.end - this.start) / 5, 20 * MIN, 3 * HOUR);
  }

  /** From here on it is about the demo. A tenth of the time, 10 minutes to 1 hour. */
  get demoAt() {
    return this.end - clamp((this.end - this.start) / 10, 10 * MIN, HOUR);
  }

  get phase() {
    const { now } = this;
    if (this.over || now >= this.end) return 'over';
    if (now >= this.demoAt) return 'demo';
    if (now >= this.finishAt) return 'finish';
    return this.engine.tasks.length ? 'build' : 'plan';
  }

  get active() {
    return this.phase !== 'over';
  }

  /** How long a task usually takes here, your answers included. Null until three are done. */
  get usual() {
    if (this.times.length < ENOUGH) return null;
    const sorted = [...this.times].sort((a, b) => a - b);
    return sorted[Math.floor((sorted.length - 1) / 2)];
  }

  /**
   * When all this work would be done, if each task takes as long as usual. Each
   * agent does one at a time, and one that is out of usage waits for its reset.
   */
  readyAt(tasks = this.engine.tasks) {
    const each = this.usual;
    if (!each) return null;
    const { now, engine } = this;
    const done = new Map(tasks.filter(settled).map((t) => [t.id, now]));
    const free = new Map(engine.agents.map((a) => [a.id, Math.max(now, engine.waitsUntil(a.harness))]));
    const hands = Array(PARALLEL).fill(now);
    const take = (task, start, end) => {
      done.set(task.id, end);
      free.set(task.owner, end);
      hands.sort((a, b) => a - b)[0] = end;
    };
    for (const t of tasks.filter((x) => x.status === 'doing')) take(t, now, Math.max(now, (this.begun[t.id] ?? now) + each));
    let open = tasks.filter((t) => !done.has(t.id));
    while (open.length) {
      const next = open
        .filter((t) => t.after.every((id) => done.has(id) || !tasks.some((x) => x.id === id)))
        .map((t) => ({ t, start: Math.max(free.get(t.owner) ?? now, Math.min(...hands), ...t.after.map((id) => done.get(id) ?? now)) }))
        .sort((a, b) => a.start - b.start)[0];
      if (!next) break; // They wait for each other. The list says so already.
      take(next.t, next.start, next.start + each);
      open = open.filter((t) => t !== next.t);
    }
    return Math.max(now, ...done.values());
  }

  // ---- what stays and what goes

  /** Tasks the demo needs: all that are not extra, that you kept, that began, and what those wait for. */
  needed(tasks = this.engine.tasks) {
    const needed = new Set();
    const add = (t) => {
      if (!t || needed.has(t.id)) return;
      needed.add(t.id);
      for (const id of t.after) add(tasks.find((x) => x.id === id));
    };
    for (const t of tasks) if (t.status !== 'cut' && (!t.extra || this.kept.has(t.id) || t.status !== 'todo')) add(t);
    return needed;
  }

  /** The extra that can go first: the last one on the list that nothing else waits for. */
  spare(tasks) {
    const needed = this.needed(tasks);
    const able = tasks.filter((t) => t.status === 'todo' && !needed.has(t.id));
    return able.findLast((t) => !able.some((o) => o !== t && o.after.includes(t.id))) ?? able.at(-1) ?? null;
  }

  /** Leaves out extras that no longer fit. Only what nobody has started. */
  trim() {
    const { engine } = this;
    if (!engine.tasks.length || engine.duel) return;
    const frozen = ['finish', 'demo'].includes(this.phase);
    const gone = [];
    let tasks = engine.tasks.map((t) => ({ ...t }));
    for (;;) {
      if (!frozen && !((this.readyAt(tasks) ?? 0) > this.finishAt)) break;
      const t = this.spare(tasks);
      if (!t) break;
      gone.push(t);
      tasks = tasks.map((x) => (x.id === t.id ? { ...x, status: 'cut' } : x));
    }
    if (!gone.length) return;
    for (const t of gone) this.put(t, frozen ? 'freeze' : 'time');
    const names = gone.map((t) => t.id).reverse().join(', ');
    engine.say(`${frozen ? `${span(this.left)} left, so extras that nobody started are left out` : 'Not everything fits, so extras are left out'}: ${names}. Press h to look, or to bring them back.`);
    engine.emit('cut');
    engine.save();
  }

  put(task, why) {
    this.cuts[task.id] = { title: task.title, owner: task.owner, extra: task.extra === true, why, at: this.now, seen: why === 'you' };
    this.engine.mark(task.id, 'cut');
  }

  /** You leave a task out, and what waits for it. Returns what went wrong, or null. */
  cut(id) {
    const { engine } = this;
    engine.readBoard();
    const all = new Set([id]);
    for (let n = 0; n !== all.size; ) {
      n = all.size;
      for (const t of engine.tasks) if (!settled(t) && t.after.some((d) => all.has(d))) all.add(t.id);
    }
    const tasks = engine.tasks.filter((t) => all.has(t.id) && !settled(t));
    if (!tasks.length) return `${id} is done already.`;
    const busy = tasks.find((t) => t.status !== 'todo');
    if (busy) return `${busy.id} has begun. Stop its agent with s and drop the task with n first.`;
    // The last ones first, so nothing on the list ever waits for something that is gone.
    for (const t of tasks.reverse()) {
      this.kept.delete(t.id);
      this.put(t, 'you');
    }
    const others = tasks.map((t) => t.id).filter((x) => x !== id).reverse();
    engine.say(`${id} is left out${others.length ? `, and so ${others.length === 1 ? 'is' : 'are'} ${others.join(', ')}, because ${others.length === 1 ? 'it waits' : 'they wait'} for it` : ''}.`);
    engine.save();
    engine.advance();
    return null;
  }

  /** You want it after all, with what it waits for. It is not cut by itself again. */
  bring(id) {
    const { engine } = this;
    engine.readBoard();
    const back = [];
    const add = (one) => {
      const task = engine.tasks.find((t) => t.id === one);
      if (task && task.status !== 'cut') return;
      if (back.includes(one) || !(task || this.cuts[one])) return;
      back.push(one);
      for (const d of task?.after ?? []) add(d);
    };
    add(id);
    if (!back.length) return `${id} is on the list already.`;
    for (const one of back) {
      this.kept.add(one);
      const old = this.cuts[one];
      delete this.cuts[one];
      delete this.missing[one];
      if (engine.tasks.some((t) => t.id === one)) engine.mark(one, 'todo');
      else engine.edit((text) => addRows(text, [`- [ ] ${one} @${old.owner} ${old.title}${old.extra ? ' (extra)' : ''}`]));
    }
    engine.say(`${back.join(' and ')} ${back.length === 1 ? 'is' : 'are'} back on the list, and ${back.length === 1 ? 'stays' : 'stay'} there until you change it.`);
    engine.save();
    engine.advance();
    return null;
  }

  /** You say whether the demo works without a task. */
  toggleExtra(id) {
    const { engine } = this;
    const task = engine.tasks.find((t) => t.id === id);
    if (!task || settled(task)) return;
    this.kept.delete(id);
    engine.edit((text) => setExtra(text, id, !task.extra));
    engine.say(task.extra ? `The demo needs ${id}, so it is not left out by itself.` : `${id} is an extra now. It goes first when time runs out.`);
    engine.save();
  }

  /**
   * Compares the list with the one before. An agent can write to it too, and
   * nothing may disappear from it without you seeing that.
   */
  look(before) {
    const { tasks } = this.engine;
    for (const t of tasks) {
      delete this.missing[t.id];
      if (t.status === 'cut') this.cuts[t.id] ??= { title: t.title, owner: t.owner, extra: t.extra, why: 'crew', at: this.now, seen: false };
      else delete this.cuts[t.id];
    }
    for (const t of before) if (!settled(t) && !tasks.some((x) => x.id === t.id)) this.missing[t.id] ??= { task: t, at: this.now };
  }

  /** Someone may be in the middle of saving the list, so wait a moment before believing it. */
  settleMissing() {
    for (const [id, { task, at }] of Object.entries(this.missing)) {
      if (this.now - at < 3000) continue;
      delete this.missing[id];
      this.cuts[id] = { title: task.title, owner: task.owner, extra: task.extra, why: 'gone', at: this.now, seen: false };
      this.engine.save();
      this.engine.changed();
    }
  }

  /** What was left out and you have not looked at yet. */
  get unseen() {
    return Object.entries(this.cuts).filter(([, c]) => !c.seen).map(([id, c]) => ({ id, ...c })).sort((a, b) => a.id.slice(1) - b.id.slice(1));
  }

  sawCuts() {
    if (!this.unseen.length) return;
    for (const c of Object.values(this.cuts)) c.seen = true;
    this.engine.save();
  }

  // ---- while the crew works

  began(id) {
    this.begun[id] = this.now;
  }

  ended(id) {
    const from = this.begun[id];
    delete this.begun[id];
    this.lastDone = this.now;
    if (from && this.now > from) this.times = [...this.times, this.now - from].slice(-30);
  }

  /** Once a second, from the screen. */
  tick() {
    const { engine, now } = this;
    const gap = now - this.seen;
    this.seen = now;
    if (gap > AWAY && !this.over) this.back(gap);
    if (this.over) return;
    if (now >= this.end) return this.stop();
    this.settleMissing();
    this.trim();
    this.nudge();
    // Free, and once a minute is enough to know when you left.
    if (now - this.written > MIN) {
      this.written = now;
      engine.save();
    }
    if (this.going && this.phase === 'demo' && !this.sheet) this.prepare({ alone: true });
  }

  back(gap) {
    // Nobody worked while it was closed or asleep, so that time says nothing about a task.
    for (const id of Object.keys(this.begun)) this.begun[id] += gap;
    const rest = this.now < this.end ? `${span(this.left)} left, until ${time(this.end)}.` : 'The time is up.';
    this.engine.say(`You were away for ${span(gap)}. The clock went on, but the crew did not work. ${rest}`);
  }

  /** Time is up. What runs is not stopped, because half of it may be what you need. */
  stop() {
    const { engine } = this;
    this.over = true;
    this.going = false;
    engine.auto = false;
    const open = engine.tasks.filter((t) => !settled(t)).length;
    const busy = engine.working.length;
    engine.say(`Time is up. ${open ? `${open} ${open === 1 ? 'task is' : 'tasks are'} not done.` : 'Everything on the list is done.'}${busy ? ` ${busy} ${busy === 1 ? 'agent still works' : 'agents still work'}: S stops ${busy === 1 ? 'it' : 'them'}.` : ''} Good luck with the demo!`);
    engine.emit('nudge');
    engine.save();
  }

  /** Waiting costs time that nobody notices. So it calls you again, and names a task that takes very long. */
  nudge() {
    const { engine, now } = this;
    for (const a of engine.agents) {
      if (!a.ask) {
        delete this.nudged[a.id];
        continue;
      }
      const n = (this.nudged[a.id] ??= { from: now, last: now });
      if (now - n.last < (n.last === n.from ? 5 : 10) * MIN) continue;
      n.last = now;
      engine.emit('nudge');
    }
    const long = Math.max(20 * MIN, 3 * (this.usual ?? 0));
    for (const a of engine.working) {
      const from = this.begun[a.task];
      if (!from || now - from < long || this.slow.has(a.task)) continue;
      this.slow.add(a.task);
      engine.say(`${a.title} has been on ${a.task} for ${span(now - from)}. Look at it, or stop it with s.`);
      engine.emit('nudge');
    }
  }

  /** How long the agent that waits longest has waited for you, or 0. */
  get waited() {
    return Math.max(0, ...this.engine.agents.filter((a) => a.ask && this.nudged[a.id]).map((a) => this.now - this.nudged[a.id].from));
  }

  /** What a reset means for the deadline. */
  about(until) {
    if (!until || !this.active) return '';
    if (until >= this.end) return ` That is after your deadline, ${time(this.end)}.`;
    return ` That leaves ${span(this.end - until)} until your deadline.`;
  }

  /** The musts first. In the last part nothing new begins by itself. */
  order(tasks) {
    if (!this.active) return tasks;
    const needed = this.needed();
    return [...tasks.filter((t) => needed.has(t.id)), ...tasks.filter((t) => !needed.has(t.id))];
  }

  // ---- what agents are told

  planWords() {
    return `
This is a hackathon. It ends in about ${span(this.left)}, and judges see a demo of about 3 minutes. The demo is what counts. So:
- In crew/spec.md, write one line under "It works when" that starts with "Demo moment:". It says what a judge does and what they then see.
- Plan 5 to 9 small tasks. The first ones together make the thinnest version that shows the demo moment from end to end.
- Write (extra) behind the title of every task that the demo moment does not need, like this: - [ ] T6 @frontend Dark mode (extra) (after T2). CrewDraft leaves these out first when time runs out, and it tells the user. Never remove a feature the user asked for, and never mark a task [-] yourself. When you think that something should go, make it an extra.
- Every service from outside, such as AI, maps or payments, gets a stand-in with saved answers behind the same function. So the demo also works without internet or a key. The page must say when it shows saved answers.
- Example data tells a small, believable story. No foo and no test123.
`;
  }

  taskWords(task) {
    if (!this.active) return '';
    const late = this.phase !== 'build' ? ' Only make what is there work. Add nothing new.' : '';
    return `\nThis is a hackathon, and it ends in about ${span(this.left)}. Build the smallest version that works in the demo${task.extra ? ', and break nothing that works already' : ''}.${late} Being short of time is no reason to skip a check or to do something risky without asking. If you leave something out or show example data, say so in your DONE line.\n`;
  }

  // ---- the demo

  /** True when tasks were finished after the demo sheet was written. */
  get stale() {
    return Boolean(this.sheet && this.lastDone > this.sheet.at);
  }

  /** Every task is done. The demo comes next, unless there is something to repair first. */
  finished() {
    if (!this.active || !this.going) return;
    if ((this.engine.tested?.findings ?? []).some((f) => !f.task)) return;
    if (!this.sheet || this.stale) this.prepare({ alone: true });
  }

  /**
   * Gets the demo sheet ready: how to show it, what is real, what judges ask.
   * A simple one comes from the task list and is free. Then the lead writes a
   * better one, which takes one turn. alone means that you did not press a key.
   */
  async prepare({ alone = false } = {}) {
    const { engine } = this;
    const lead = engine.agent(LEAD);
    if (this.writing || engine.closed) return false;
    if (lead.status !== 'idle') {
      if (!alone) engine.say(lead.ask ? 'The lead is waiting for you first.' : 'The lead is busy. Try again when it is free.');
      return false;
    }
    if (engine.testing) return alone ? false : (engine.say('Wait until the app test is done.'), false);
    this.writing = true;
    try {
      // A better one from the lead stays until the lead writes the next.
      if (this.sheet?.by !== 'lead') {
        const mine = await writeSheet(engine.dir, simpleSheet(engine, this), this.sheet?.hash);
        this.sheet = mine ? { at: this.now, by: 'crewdraft', hash: mine } : { at: this.now, by: 'you', hash: null };
      }
      await engine.save();
      const until = engine.blockedUntil(lead.harness);
      const refusal = until ? `${HARNESSES[lead.harness].title} is out of usage until ${time(until)}.` : engine.unknown(lead) ? null : engine.refusal(lead);
      if (refusal) {
        engine.say(`${refusal} ${this.sheet.by === 'crewdraft' ? 'So CrewDraft made a simple demo sheet from the task list, without a model.' : 'The demo sheet you have is still there.'} Press h to read it.`);
        return false;
      }
    } catch (error) {
      engine.say(`The demo sheet could not be written: ${error.message}`);
      this.sheet ??= { at: this.now, by: 'nobody', hash: null };
      return false;
    } finally {
      this.writing = false;
    }
    return engine.demo();
  }

  /** The lead says that the sheet is ready. Believe it when the parts are there. */
  async sheetDone() {
    const got = await readSheet(this.engine.dir);
    const good = got && got.questions.length >= 3 && got.hash !== this.sheet?.hash;
    if (good) this.sheet = { at: this.now, by: 'lead', hash: got.hash };
    this.engine.say(good ? `The demo sheet is ready, with ${got.questions.length} questions judges may ask. Press h to read it and to practise.` : 'The lead did not write a full demo sheet. The simple one from CrewDraft is still there. Press h to read it.');
  }
}
