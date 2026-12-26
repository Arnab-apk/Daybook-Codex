import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseBoard, ready, setExtra, setStatus } from '../src/crew/board.js';
import { questions, simpleSheet, writeSheet } from '../src/crew/demo.js';
import { readDeadline, span, when } from '../src/crew/hackathon.js';
import { DeadlineScreen, Practice } from '../src/tui/hackathon.js';
import { Room } from '../src/tui/room.js';
import { gate, scriptedCrew } from './helpers/crew.js';
import { openApp } from './helpers/screen.js';

const MIN = 60_000;
const HOUR = 60 * MIN;
const until = async (ok) => {
  for (let i = 0; i < 3000; i++) {
    if (ok()) return;
    await new Promise((r) => setTimeout(r, 10));
  }
  throw new Error(`Never happened: ${ok}`);
};

const TASKS = `- [ ] T1 @backend Tables
- [ ] T2 @frontend Page (after T1)
- [ ] T3 @frontend Dark mode (extra) (after T2)
- [ ] T4 @backend Export (extra)
- [ ] T5 @frontend Export button (after T4) (extra)`;
const SHEET = `# Demo\n\n## Judge questions\n\n### Q1. Who?\n\nMe.\n\n### Q2. Why?\n\nBecause.\n\n### Q3. What is real?\n\nAll of it.\n`;
/** A crew with a clock that only moves when the test says so. */
async function timed(t, { tasks = TASKS, script = {}, hours = 5, ...options } = {}) {
  const time = { now: Date.now() };
  const crew = await scriptedCrew(t, tasks, script, { clock: () => time.now, ...options });
  crew.engine.setDeadline(time.now + hours * HOUR);
  const pass = (ms, engine = crew.engine) => {
    // As if CrewDraft was open all the time.
    for (const end = time.now + ms; time.now < end; ) {
      time.now = Math.min(end, time.now + MIN);
      engine.refresh();
    }
  };
  return { ...crew, time, pass, event: crew.engine.event };
}

// ---- the list

test('list: extras and left-out tasks are read in any order, and written back', () => {
  const { tasks, problems } = parseBoard(TASKS.replace('[ ] T4', '[-] T4'));
  assert.deepEqual(problems, []);
  assert.deepEqual(tasks.map((x) => [x.id, x.title, x.extra, x.status, x.after]), [
    ['T1', 'Tables', false, 'todo', []], ['T2', 'Page', false, 'todo', ['T1']], ['T3', 'Dark mode', true, 'todo', ['T2']],
    ['T4', 'Export', true, 'cut', []], ['T5', 'Export button', true, 'todo', ['T4']],
  ]);
  assert.deepEqual(ready(tasks).map((x) => x.id), ['T1', 'T5'], 'nobody waits for what is not coming');
  assert.equal(setStatus(setStatus(TASKS, 'T4', 'cut'), 'T4', 'todo'), TASKS);
  assert.equal(setExtra('- [ ] T2 @frontend Page (after T1)\r', 'T2', true), '- [ ] T2 @frontend Page (extra) (after T1)\r');
  assert.equal(setExtra('- [ ] T5 @frontend Export button (after T4) (extra)', 'T5', false), '- [ ] T5 @frontend Export button (after T4)');
});

// ---- the deadline you type

test('deadline: reads how long and until when, and says what is wrong', () => {
  const now = new Date(2026, 11, 26, 14, 0).getTime();
  const at = (...a) => new Date(...a).getTime();
  const good = { '6h': now + 6 * HOUR, '90 min': now + 90 * MIN, '1h30': now + 90 * MIN, '1.5 hours': now + 90 * MIN, '2 days 3h': now + 51 * HOUR, '18:30': at(2026, 11, 26, 18, 30), '6:30pm': at(2026, 11, 26, 18, 30), '6 pm': at(2026, 11, 26, 18, 0), '6:30': at(2026, 11, 27, 6, 30), '12am': at(2026, 11, 27, 0, 0), 'Tomorrow 9am': at(2026, 11, 27, 9, 0), 'today 15:00': at(2026, 11, 26, 15, 0), '2026-12-28 09:00': at(2026, 11, 28, 9, 0) };
  for (const [words, end] of Object.entries(good)) assert.deepEqual(readDeadline(words, now), { end }, words);
  const bad = { '': /how long/, soon: /how long/, h: /how long/, 6: /6h or 6m/, '10m': /too short/, '9 days': /7 days/, '25:00': /not exist/, '13pm': /not exist/, '2026-02-31 10:00': /not exist/, 'today 9:00': /over already/, '2020-01-01 10:00': /over already/, '-3h': /how long/ };
  for (const [words, problem] of Object.entries(bad)) assert.match(readDeadline(words, now).problem ?? 'no problem', problem, words);
  assert.equal(when(good['6:30'], now), 'tomorrow at 06:30');
  assert.match(when(good['2026-12-28 09:00'], now), /^Mon 28 Dec at 09:00$/);
  assert.deepEqual([0, 42 * MIN, 5 * HOUR, 5 * HOUR + 10 * MIN, 51 * HOUR].map(span), ['less than a minute', '42 min', '5 h', '5 h 10 min', '2 days 3 h']);
});

// ---- what is left out

test('crew: extras go when the last part begins, the rest never does, and you see it', async (t) => {
  const { engine, event, pass, read, turns, status } = await timed(t);
  const calls = [];
  engine.on('cut', () => calls.push('cut'));
  pass(3 * HOUR + 58 * MIN);
  assert.equal(event.phase, 'build');
  assert.deepEqual(Object.keys(event.cuts), [], 'the clock alone cuts nothing before that');
  pass(3 * MIN);
  assert.equal(event.phase, 'finish');
  assert.deepEqual(engine.tasks.map((x) => x.status), ['todo', 'todo', 'cut', 'cut', 'cut']);
  assert.deepEqual(calls, ['cut']);
  assert.match(engine.notice.text, /T3, T4, T5\. Press h/);
  assert.equal(event.unseen.length, 3);
  assert.match(await read('crew/tasks.md'), /\[-\] T5 @frontend Export button \(after T4\) \(extra\)/, 'the words stay on the list');
  // What you bring back stays, with what it needs.
  assert.equal(event.bring('T5'), null);
  pass(5 * MIN);
  assert.deepEqual([status('T3'), status('T4'), status('T5')], ['cut', 'todo', 'todo']);
  assert.equal(turns.length, 0, 'none of this uses a model');
});

test('crew: extras go earlier when tasks take too long, the last ones first', async (t) => {
  const { engine, event, pass, status } = await timed(t, { hours: 5 });
  event.times = [40 * MIN, 45 * MIN, 50 * MIN];
  pass(MIN);
  assert.equal(event.unseen.length, 0, 'it fits');
  event.times = [80 * MIN, 85 * MIN, 90 * MIN];
  pass(MIN);
  // T1 and T4 one after the other, then T2 and what follows.
  assert.equal(status('T5'), 'cut');
  assert.deepEqual([status('T1'), status('T2')], ['todo', 'todo']);
  assert.equal(event.cuts.T5.why, 'time');
  assert.ok(event.readyAt() <= event.finishAt);
  // Even when the musts are late, they are yours to drop.
  event.times = [4 * HOUR, 4 * HOUR, 4 * HOUR];
  pass(MIN);
  assert.deepEqual(engine.tasks.map((x) => x.status), ['todo', 'todo', 'cut', 'cut', 'cut']);
});

test('crew: an extra that a must waits for, or that has begun, is not cut', async (t) => {
  const go = gate();
  const { engine, pass, status } = await timed(t, { tasks: '- [ ] T1 @backend Base (extra)\n- [ ] T2 @frontend Page (after T1)\n- [ ] T3 @tester Look (extra)', script: { tester: () => go.opened } });
  const job = engine.start('T3');
  await until(() => status('T3') === 'doing');
  pass(4 * HOUR + MIN);
  assert.deepEqual([status('T1'), status('T2'), status('T3')], ['todo', 'todo', 'doing']);
  go.open();
  await job;
});

test('crew: you leave things out yourself, and Enter on one brings it back', async (t) => {
  const { engine, event, status, turns } = await timed(t);
  assert.equal(event.cut('T1'), null);
  assert.deepEqual(['T1', 'T2', 'T3', 'T4'].map((id) => status(id)), ['cut', 'cut', 'cut', 'todo'], 'and what waits for it');
  assert.equal(event.unseen.length, 0, 'you know this already');
  await engine.start('T1');
  assert.equal(status('T1'), 'done');
  assert.equal(turns.length, 1);
  assert.match(event.cut('T1'), /done already/);
});

test('crew: a feature that an agent takes off the list does not disappear quietly', async (t) => {
  const { engine, event, put, read, time, status } = await timed(t);
  const text = await read('crew/tasks.md');
  await put('crew/tasks.md', text.replace('[ ] T3', '[-] T3').replace(/- \[ \] T4.*\n/, '').replace(' (after T4)', ''));
  engine.readBoard();
  engine.refresh();
  assert.deepEqual(event.unseen.map((c) => [c.id, c.why]), [['T3', 'crew']]);
  time.now += 4000;
  engine.refresh();
  assert.deepEqual(event.unseen.map((c) => [c.id, c.why]), [['T3', 'crew'], ['T4', 'gone']]);
  assert.equal(event.bring('T4'), null);
  assert.equal(status('T4'), 'todo');
  assert.match(await read('crew/tasks.md'), /- \[ \] T4 @backend Export \(extra\)/);
});

// ---- running against the clock

test('crew: musts start before extras, and agents hear about the time and the rules', async (t) => {
  const { engine, turns } = await timed(t, { tasks: '- [ ] T1 @backend Export (extra)\n- [ ] T2 @backend Tables' });
  engine.toggleAuto();
  await until(() => turns.some((x) => /Do task T1/.test(x.prompt)));
  assert.match(turns[0].prompt, /Do task T2/);
  assert.match(turns[0].prompt, /hackathon, and it ends in about 5 h/);
  assert.match(turns[0].prompt, /no reason to skip a check or to do something risky without asking/);
  await until(() => !engine.working.length);
  await engine.plan('a login');
  const plan = turns.at(-1).prompt;
  assert.match(plan, /\(extra\)/);
  assert.match(plan, /stand-in with saved answers/);
  assert.match(plan, /Never remove a feature/);
});

test('crew: permission and spending limits are the same as without a deadline', async (t) => {
  const given = [];
  const { engine, pass, status } = await timed(t, { tasks: '- [ ] T1 @backend Tables', budget: 1, script: { backend: ({ permission, allow }) => (given.push([permission, allow.length]), { kind: 'permission', text: 'npm publish', rules: ['Bash(npm publish)'], cost: 0.5 }) } });
  engine.toggleAuto();
  await until(() => engine.agent('backend').ask);
  assert.deepEqual(given, [['auto', 0]]);
  pass(4 * HOUR + 58 * MIN);
  assert.equal(given.length, 1, 'nobody answers for you');
  assert.equal(engine.agent('backend').ask.kind, 'permission');
  assert.equal(status('T1'), 'stuck');
  assert.equal(engine.meters.usd.limit, 1);
});

test('crew: when all is done the lead writes the sheet, once', async (t) => {
  const { engine, event, turns, read, pass } = await timed(t, { tasks: '- [ ] T1 @backend Tables\n- [ ] T2 @frontend Glow (extra)', script: { lead: async ({ write }) => write('crew/demo.md', SHEET) } });
  event.cut('T2');
  engine.toggleAuto();
  await until(() => event.sheet?.by === 'lead');
  const mine = turns.filter((x) => x.who === 'lead');
  assert.equal(mine.length, 1);
  assert.match(mine[0].prompt, /Judge questions/);
  assert.match(mine[0].prompt, /> Glow/, 'it knows what was left out');
  assert.equal(await read('crew/demo.md'), SHEET);
  assert.match(engine.notice.text, /3 questions/);
  pass(4 * HOUR + 40 * MIN);
  await until(() => !engine.working.length);
  assert.equal(turns.length, 2, 'not again when the last part begins');
});

test('crew: the app is tested first, and bugs come before the sheet until time is short', async (t) => {
  const found = { ok: false, problem: null, findings: [{ id: 'x', kind: 'number', title: '1,200 is wrong', detail: 'x', where: '/', steps: [], shot: null }], notes: [], skipped: [], pages: ['/'], actions: 1, tried: 1, report: null, ms: 1 };
  const { engine, event, turns, pass } = await timed(t, { tasks: '- [ ] T1 @backend Tables', tryApp: async () => structuredClone(found), script: { lead: async ({ write }) => write('crew/demo.md', SHEET) } });
  engine.setApp('files:.');
  engine.toggleAuto();
  await until(() => engine.tested && !engine.testing);
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(turns.length, 1);
  pass(4 * HOUR + 31 * MIN);
  await until(() => event.sheet?.by === 'lead');
  assert.match(turns.at(-1).prompt, /> 1,200 is wrong/);
});

test('crew: in the last part nothing new starts by itself, but Enter works', async (t) => {
  const { engine, pass, turns, status } = await timed(t, { tasks: '- [ ] T1 @backend Tables\n- [ ] T2 @frontend Page' });
  pass(4 * HOUR + 35 * MIN);
  engine.toggleAuto();
  assert.equal(engine.auto, false);
  assert.match(engine.notice.text, /2 tasks are open, but only the demo is left/);
  await until(() => !engine.working.length);
  await engine.start('T1');
  assert.equal(status('T1'), 'done');
  assert.ok(!turns.some((x) => /Do task T2/.test(x.prompt)));
});

test('crew: a crew that you stopped does not write a sheet by itself', async (t) => {
  const { engine, event, pass, turns } = await timed(t);
  engine.toggleAuto();
  engine.stopAll();
  await until(() => !engine.working.length);
  const before = turns.length;
  pass(4 * HOUR + 50 * MIN);
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(turns.length, before);
  assert.equal(event.sheet, null);
});

test('crew: with no money or plan left there is still a simple sheet, made without a model', async (t) => {
  const { engine, event, read, turns } = await timed(t, { budget: 1, tasks: '- [x] T1 @backend Save | meals\n- [ ] T2 @frontend Page' });
  engine.meters.usd.spent = 0.95;
  assert.equal(await event.prepare(), false);
  assert.equal(turns.length, 0);
  assert.equal(event.sheet.by, 'crewdraft');
  const text = await read('crew/demo.md');
  assert.match(text, /without a model/);
  assert.match(text, /- Save \| meals/);
  assert.match(text, /Page \(not finished\)/);
  assert.equal(questions(text).length, 8);
  // Your plan runs out until after the deadline.
  engine.meters.usd.spent = 0;
  engine.blocked.claude = Date.now() + 9 * HOUR;
  assert.equal(await event.prepare(), false);
  assert.match(engine.notice.text, /out of usage/);
  assert.equal(turns.length, 0);
});

test('crew: a reset after the deadline is said openly', async (t) => {
  const { engine, time } = await timed(t, { tasks: '- [ ] T1 @backend Tables', hours: 2, script: { backend: () => ({ kind: 'limit', text: '', until: Date.now() + 3 * HOUR }) } });
  await engine.start('T1');
  assert.match(engine.agent('backend').ask.text, /out of usage.*after your deadline/);
  engine.setDeadline(time.now + 5 * HOUR);
  assert.match(engine.event.about(Date.now() + 3 * HOUR), /leaves 2 h until your deadline/);
  // And the forecast knows that this agent cannot work before.
  engine.event.times = [MIN, MIN, MIN];
  assert.ok(engine.event.readyAt() >= time.now + 3 * HOUR);
});

test('sheet: yours is never replaced by the simple one, and neither is a good one', async (t) => {
  const { engine, event, put, read } = await timed(t, { budget: 1 });
  engine.meters.usd.spent = 1;
  await put('crew/demo.md', 'my own words');
  await event.prepare();
  assert.equal(await read('crew/demo.md'), 'my own words');
  assert.equal(event.sheet.by, 'you');
  const hash = await writeSheet(engine.dir, 'x', null);
  assert.equal(hash, null);
  await put('crew/demo.md', SHEET);
  event.sheet = null;
  await event.sheetDone();
  assert.equal(event.sheet.by, 'lead');
  await event.prepare();
  assert.equal(await read('crew/demo.md'), SHEET);
  assert.ok(simpleSheet(engine, event).includes('food waste app for hostels'));
  const tested = { ok: true, findings: [], actions: 0 };
  const sheet = (more) => simpleSheet({ dir: engine.dir, tasks: engine.tasks, app: engine.app, checks: engine.checks, proof: engine.proof, copies: engine.copies, tested: { ...tested, ...more } }, event);
  assert.match(sheet({}), /could not press anything/);
  assert.match(sheet({ actions: 3 }), /found nothing broken/);
});

test('crew: a sheet turn that failed is tried again as a sheet, not as a plan', async (t) => {
  let n = 0;
  const { engine, event, turns } = await timed(t, { script: { lead: async ({ write }) => (n++ ? write('crew/demo.md', SHEET) : { kind: 'failed', text: 'no connection', session: null }) } });
  await event.prepare();
  const lead = engine.agent('lead');
  assert.equal(lead.ask.kind, 'failed');
  lead.session = null;
  await engine.approve('lead');
  assert.match(turns.at(-1).prompt, /Write the demo sheet/);
  assert.equal(event.sheet.by, 'lead');
});

// ---- closing, sleeping and the end

test('crew: the clock goes on while CrewDraft is closed, and it says so', async (t) => {
  const { engine, event, time, again } = await timed(t);
  event.cut('T3');
  engine.toggleAuto();
  await engine.close();
  time.now += 2 * HOUR;
  const next = await again();
  assert.equal(next.event.left, 3 * HOUR);
  assert.equal(next.event.going, false);
  next.refresh();
  assert.match(next.notice.text, /away for 2 h.*did not work.*3 h left/);
  assert.equal(next.event.cuts.T3.why, 'you');
  assert.equal(next.auto, false, 'nothing starts by itself');
  await next.close();
  time.now += 4 * HOUR;
  const last = await again();
  last.refresh();
  assert.equal(last.event.phase, 'over');
  assert.match(last.notice.text, /Time is up/);
});

test('crew: at the end nothing is stopped, and nothing new begins', async (t) => {
  const go = gate();
  const { engine, event, pass, turns } = await timed(t, { tasks: '- [ ] T1 @backend Tables\n- [ ] T2 @frontend Page (after T1)', script: { backend: () => go.opened } });
  engine.toggleAuto();
  await until(() => turns.length === 1);
  pass(5 * HOUR + MIN);
  assert.equal(engine.auto, false);
  assert.match(engine.notice.text, /Time is up\. 2 tasks are not done\. 1 agent still works/);
  assert.equal(engine.agent('backend').status, 'working');
  go.open();
  await until(() => !engine.working.length);
  await new Promise((r) => setTimeout(r, 30));
  assert.ok(!turns.some((x) => /Do task T2/.test(x.prompt)));
  assert.equal(engine.event.taskWords(engine.tasks[1]), '', 'after it, work is normal again');
  // More time after all.
  assert.ok(engine.setDeadline(event.now + 2 * HOUR));
  assert.equal(event.phase, 'build');
});

test('crew: it calls you again when an agent waits, and names a task that takes long', async (t) => {
  const go = gate();
  const calls = [];
  const { engine, event, pass } = await timed(t, { tasks: '- [ ] T1 @backend Tables\n- [ ] T2 @frontend Page', script: { backend: () => ({ kind: 'question', text: 'Which?' }), frontend: () => go.opened } });
  engine.on('nudge', () => calls.push(1));
  await engine.start('T1');
  pass(4 * MIN);
  assert.equal(calls.length, 0);
  pass(2 * MIN);
  assert.equal(calls.length, 1);
  pass(5 * MIN);
  assert.equal(calls.length, 1, 'not every minute');
  assert.ok(event.waited >= 10 * MIN);
  const job = engine.start('T2');
  await until(() => engine.working.length);
  pass(21 * MIN);
  assert.match(engine.notice.text, /has been on T2 for 2\d min/);
  go.open();
  await job;
  assert.equal(event.times.length, 1);
});

test('crew: broken memory of a deadline does no harm', async (t) => {
  const { Hackathon } = await import('../src/crew/hackathon.js');
  const { engine, time } = await timed(t);
  for (const bad of [null, undefined, 7, {}, { start: 5 }, { start: 9, end: 3 }, { start: 'a', end: 'b' }]) assert.equal(Hackathon.load(engine, bad), null);
  const event = Hackathon.load(engine, { start: time.now, end: time.now + HOUR, cuts: { T3: { title: 'x', why: 'time' }, __proto__x: {}, T4: 5, T9: { title: 'y', why: 'nonsense' } }, kept: 'T1', times: [5, 'x', -1], sheet: 'x' });
  assert.deepEqual([Object.keys(event.cuts), [...event.kept], event.times, event.sheet], [['T3'], [], [5], null]);
});

// ---- the screens

test('screen: set a deadline, look at what was left out, bring it back', async (t) => {
  const time = { now: Date.now() };
  const { engine, status } = await scriptedCrew(t, TASKS, {}, { clock: () => time.now });
  const { app, until: see, type, screen } = openApp(t, { calm: true });
  const say = (text) => [...text].forEach((ch) => type(ch));
  app.open(new Room(engine));
  await see('5 tasks to go');
  type('h');
  await see('when is your deadline?');
  say('6');
  await see('Is that 6h or 6m?');
  type('\r');
  assert.equal(engine.event, null);
  say('h');
  await see('in 6 h.');
  type('\r');
  await see('left, build');
  assert.match(screen(), /extra: Dark mode/);
  time.now += 5 * HOUR;
  engine.refresh();
  await see('left out: Dark mode');
  assert.match(screen(), /TASKS 0\/2, 3 left out/);
  engine.notice = null;
  await see('Left out: T3 Dark mode, T4 Export');
  type('h');
  await see('had not started when the last part began');
  for (let i = 0; i < 4; i++) type('\x1b[B');
  type(' ');
  assert.deepEqual([status('T4'), status('T5')], ['todo', 'todo']);
  await see('you keep it');
  type('\x1b');
  await see('left, finish');
  assert.equal(engine.event.unseen.length, 0, 'seen now');
  type('h');
  await see('Left out');
  type('x');
  await see('Press x again');
  assert.ok(engine.event);
  type('x');
  await until(() => !engine.event);
  assert.equal(status('T3'), 'cut', 'the list stays as it is');
});

test('screen: read the sheet and practise the questions', async (t) => {
  const { engine, event, put } = await timed(t);
  await put('crew/demo.md', SHEET);
  await event.sheetDone();
  const { app, until: see, type, screen } = openApp(t, { calm: true });
  app.open(new DeadlineScreen(engine));
  await see('written by the lead');
  type('o');
  await see('Because.');
  type('\x1b');
  await see('Demo sheet: ready');
  type('p');
  await see('Answer aloud');
  assert.match(screen(), /1 of 3/);
  assert.doesNotMatch(screen(), /Me\./);
  type('\r');
  await see('Me.');
  type('n');
  await see('2 of 3');
  for (const key of '\ry\ry') type(key);
  await see('1 question needs more practice');
  type('\r');
  await see('1 of 1');
});

test('screen: small and odd windows, and random keys, do not break it', async (t) => {
  const { engine, event } = await timed(t);
  event.cut('T3');
  for (const [width, height] of [[50, 16], [84, 24], [200, 60]]) {
    const { app, type, screen } = openApp(t, { width, height, calm: true });
    app.open(new DeadlineScreen(engine));
    for (const key of ['', '\x1b[B', '\x1b[B', 'e', ' ', ' ', '+', '-', 't', '9', '\x1b', 'x', '\x1b[A']) {
      type(key);
      await new Promise((r) => setTimeout(r, 5));
      assert.ok(screen().split('\n').every((l) => [...l].length <= width));
    }
    app.open(new Practice([{ q: 'a '.repeat(300), answer: 'b '.repeat(900) }]));
    type('\r');
    await new Promise((r) => setTimeout(r, 5));
    assert.ok(screen().includes('I had that'));
  }
});

test('command: /hackathon sets the deadline', async (t) => {
  const { engine } = await scriptedCrew(t, TASKS);
  const { app, until: see, type } = openApp(t, { calm: true });
  app.open(new Room(engine));
  for (const ch of '/hackathon soon\r') type(ch);
  await see('Write how long');
  type('\x1b');
  for (const ch of '/hackathon 3h\r') type(ch);
  await see('left, build');
  assert.ok(Math.abs(engine.event.left - 3 * HOUR) < 5000);
});
