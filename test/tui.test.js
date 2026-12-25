import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Engine } from '../src/crew/engine.js';
import { crewFiles, planCrew, writeCrew } from '../src/draft.js';
import { buildSpec } from '../src/spec.js';
import { Canvas, clip, clipStart, textWidth, wrap } from '../src/tui/canvas.js';
import { C, colourDepth, encoder } from '../src/tui/colour.js';
import { Home } from '../src/tui/home.js';
import { Input } from '../src/tui/input.js';
import { Race } from '../src/tui/race.js';
import { Room } from '../src/tui/room.js';
import { Scouting } from '../src/tui/scouting.js';
import { Signing } from '../src/tui/signing.js';
import { readKeys } from '../src/tui/term.js';
import { practiceTurn, runTour, Welcome } from '../src/tui/tour.js';
import { Trust } from '../src/tui/trust.js';
import { fakeTerminal, openApp } from './helpers/screen.js';

const names = (text) => readKeys(text).keys.map((k) => k.name);

test('measures and cuts text by what it takes on screen', () => {
  assert.equal(textWidth('日本'), 4);
  assert.equal(textWidth('👩‍💻'), 2);
  assert.equal(textWidth('é'), 1);
  assert.equal(textWidth('हिन्दी'), 5);
  assert.equal(clip('日本語テキスト', 6), '日本…');
  assert.equal(clip('hello', 5), 'hello');
  assert.equal(clip('hello', 0), '');
  assert.equal(clipStart('hello', 3), 'llo');
  assert.deepEqual(wrap('one two three', 7), ['one two', 'three']);
  assert.deepEqual(wrap('abcdefghij', 4), ['abcd', 'efgh', 'ij']);
  assert.deepEqual(wrap('a\n\nb', 9), ['a', '', 'b']);
  for (const width of [1, 2, 3, 10]) for (const line of wrap('日本語 mixed 👩‍💻 textwithoutspaces', width)) assert.ok(textWidth(line) <= Math.max(width, 1), `${width}: ${line}`);
});

test('text from agents cannot send terminal codes', () => {
  const canvas = new Canvas(30, 2);
  canvas.text(0, 0, 'a\u001b[2Jb\u0007c\u202ed\u009b31m');
  assert.ok(!/[\u001b\u0007\u202e\u009b]/.test(canvas.toString()));
});

test('painting over half of a wide character removes all of it', () => {
  for (const [x, want] of [[0, 'x b'], [1, ' xb']]) {
    const canvas = new Canvas(4, 1);
    canvas.text(0, 0, '日b');
    canvas.text(x, 0, 'x');
    assert.equal(canvas.toString(), want);
  }
  const canvas = new Canvas(5, 1);
  canvas.text(0, 0, '日本');
  canvas.text(1, 0, '語');
  assert.equal(canvas.toString(), ' 語');
});

test('painting outside the screen is ignored', () => {
  const canvas = new Canvas(5, 2);
  canvas.text(3, 0, 'hello');
  canvas.text(-2, 1, 'abcdef');
  canvas.box(-5, -5, 50, 50);
  canvas.set(99, 99, 'x');
  assert.equal(canvas.toString().split('\n').length, 2);
});

test('keys, arrows and pastes', () => {
  assert.deepEqual(names('ab\r\x1b[A\x1bOB\t\x7f\x1b[Z\x03'), ['a', 'b', 'enter', 'up', 'down', 'tab', 'backspace', 'back-tab', 'ctrl-c']);
  assert.deepEqual(names('\x1b'), ['esc']);
  assert.deepEqual(readKeys('\x1b[200~y\rrm -rf\x1b[201~q').keys, [{ name: 'paste', text: 'y\rrm -rf' }, { name: 'q', text: 'q' }]);
  assert.deepEqual(readKeys('\x1b[200~half'), { keys: [], rest: '\x1b[200~half' });
  assert.deepEqual(readKeys('a\x1b['), { keys: [{ name: 'a', text: 'a' }], rest: '\x1b[' });
  assert.deepEqual(names('é👩'), ['é', '👩']);
  assert.deepEqual(names('\x1b[<0;10;10M\x1b[?1;2c'), [], 'unknown codes are dropped');
});

test('typing, editing and pasting on one line', () => {
  const input = new Input({ max: 30 });
  const type = (text) => readKeys(text).keys.forEach((k) => input.key(k));
  type('hello world\x1b[D\x1b[D\x7f');
  assert.equal(input.value, 'hello wold');
  type('\x17');
  assert.equal(input.value, 'hello ld');
  type('\x15new\x05!');
  assert.equal(input.value, 'newld!');
  type('\x1b[200~ a\r\nb\x1b[201~');
  assert.equal(input.value, 'newld! a b', 'a pasted line break never sends');
  type('x'.repeat(99));
  assert.equal([...input.value].length, 30);
  input.set('');
  type('e\u0301');
  assert.equal(input.parts.length, 1, 'an accent joins its letter');
  type('\x7f');
  assert.equal(input.value, '');
});

test('shows colours the terminal can handle', () => {
  assert.equal(colourDepth({ NO_COLOR: '1', COLORTERM: 'truecolor' }), 0);
  assert.equal(colourDepth({ TERM: 'xterm-256color' }), 8);
  assert.equal(colourDepth({ WT_SESSION: 'x' }), 24);
  assert.equal(colourDepth({ TERM: 'xterm' }), 4);
  assert.equal(encoder(24)(C.amber, -1, 1), '\x1b[0;1;38;2;255;197;61m');
  assert.match(encoder(8)(C.amber, -1, 0), /38;5;\d+m/);
  assert.match(encoder(4)(C.coral, C.pitch, 0), /^\x1b\[0;9\d;10\dm$/);
  assert.equal(encoder(0)(C.coral, -1, 0), '\x1b[0m');
});

test('puts the terminal back, and sends only rows that changed', () => {
  const { term, input, output } = fakeTerminal(40, 10);
  term.enter();
  assert.equal(input.raw, true);
  term.canvas.text(0, 0, 'one');
  term.canvas.text(0, 1, 'two');
  assert.ok(term.flush() > 0);
  assert.equal(term.flush(), 0);
  term.canvas.text(0, 1, 'TWO');
  output.sent = '';
  term.flush();
  assert.ok(output.sent.includes('TWO') && !output.sent.includes('one'));
  term.leave();
  term.leave();
  assert.equal(input.raw, false);
  assert.ok(output.sent.endsWith('\x1b[?25h\x1b[?1049l'));
  assert.equal(input.listenerCount('data'), 0);
});

test('lending the terminal gives it back even when the program fails', async () => {
  const { term, input } = fakeTerminal();
  term.enter();
  await assert.rejects(term.lend(async () => {
    assert.equal(input.raw, false);
    throw new Error('x');
  }));
  assert.equal(input.raw, true);
  term.leave();
});

// ---- screens

async function practice(t, options = {}) {
  const dir = await mkdtemp(path.join(tmpdir(), 'crewdraft-tui-'));
  process.env.CREWDRAFT_CACHE = path.join(dir, 'cache');
  const spec = buildSpec('meals for hostels');
  await writeCrew(dir, crewFiles(spec, planCrew(spec, []), []));
  const engine = await new Engine(dir, { budget: 5, perTurn: 0.5, turn: practiceTurn(dir, 0), ...options }).load();
  t.after(async () => {
    await engine.close();
    await rm(dir, { recursive: true, force: true, maxRetries: 5 });
  });
  return engine;
}

test('home: an idea goes in, an empty one does not', async (t) => {
  const { app, type, until, screen } = openApp(t);
  const answer = app.open(new Home());
  await until('What do you want to build?');
  type('\r');
  await until('Tell me in a few words');
  type('bus times app\r');
  assert.deepEqual(await answer, { idea: 'bus times app' });
  const again = app.open(new Home());
  type('\t\r');
  assert.ok((await again).idea.length > 5, 'Tab uses the example on screen');
  const left = app.open(new Home());
  type('\x1b');
  assert.equal(await left, null);
  void screen;
});

const candidate = (name, warn) => ({ skill: { id: `a/b/${name}`, name, repo: 'a/b', tokens: 900, why: 'helps', description: 'd' }, reasons: ['made for react'], files: {}, safety: { findings: warn ? [{ level: 'warn', message: 'runs commands' }] : [] } });

test('scout: change the line-up, the kind and the extras', async (t) => {
  const { app, type, until, screen } = openApp(t);
  const asked = [];
  const find = async (choices) => {
    asked.push(choices);
    const spec = buildSpec('bus times app', choices);
    return { spec, scouted: 2, removed: [{ id: 'evil/x' }], slots: [{ need: 'ui', label: 'Screens', candidates: [candidate('look', true), candidate('feel')] }, { need: 'data', label: 'Database', candidates: [], coveredBy: [] }] };
  };
  const line = app.open(new Scouting({ idea: 'bus times app', find, catalog: 2 }));
  await until('look');
  await until('runs commands');
  assert.match(screen(), /Removed as unsafe: evil\/x/);
  type('3');
  await until('✓ AI features');
  type('k');
  await until('Mobile app');
  assert.deepEqual(asked.at(-1), { kind: 'mobile' });
  await until('feel');
  type(' ');
  type('d');
  const { slots, tryouts } = await line;
  assert.equal(tryouts, false);
  assert.deepEqual(slots[0].candidates.map((c) => c.skill.name), ['feel']);
});

test('scout: an error is shown and can be tried again', async (t) => {
  const { app, type, until } = openApp(t);
  let n = 0;
  const find = async () => {
    if (!n++) throw new Error('git is not installed');
    return { spec: buildSpec('bus times'), scouted: 0, removed: [], slots: [] };
  };
  app.open(new Scouting({ idea: 'bus times', find, catalog: 0 }));
  await until('git is not installed');
  type('r');
  await until('No skills fit');
});

const heat = (runs = 0) => ({ need: 'ui', label: 'Screens', task: { id: 'x', title: 'Build a page' }, arms: ['plain Claude', 'look', 'feel'].map((name, i) => ({ name, plain: !i, id: i ? name : undefined, runs: Array.from({ length: runs }, () => ({ score: i === 1 ? 1 : 0.5, cost: 0.1, passed: 5, total: 10 })) })) });

test('tryouts: nothing starts without a yes, and the limit can change first', async (t) => {
  const { app, type, until } = openApp(t);
  const started = [];
  const heats = [heat()];
  const run = async (o) => {
    started.push(o.budget);
    o.onEvent({ type: 'plan', total: 15, saved: 0 });
    heats[0].arms = heat(5).arms;
    return { stopped: null, spent: 1, results: [{ need: 'ui', winner: { name: 'look' }, rivals: [{ name: 'look', verdict: 'drafted', reason: 'passed 50% more checks' }, { name: 'feel', verdict: 'benched', reason: 'no clear difference' }] }] };
  };
  const done = app.open(new Race({ heats, rounds: 5, budget: 5, perRun: 0.5, model: 'sonnet', run }));
  await until('Ready for tryouts?');
  type('\r\r'); // A double tap from the screen before.
  await new Promise((r) => setTimeout(r, 450));
  assert.deepEqual(started, []);
  type('++-');
  await until('$6.00');
  type('\r');
  await until('DRAFTED');
  await until('BENCHED');
  assert.deepEqual(started, [6]);
  type('\r');
  assert.equal((await done).outcome.results[0].winner.name, 'look');
});

test('tryouts: a sign-in problem is explained and can be continued', async (t) => {
  const { app, type, until } = openApp(t);
  let n = 0;
  const run = async () => ({ results: [], spent: 0, stopped: n++ ? null : { why: 'agent', message: 'Not signed in' } });
  app.open(new Race({ heats: [heat(1)], rounds: 5, budget: 5, perRun: 0.5, model: 'sonnet', run }));
  await until('Ready');
  await new Promise((r) => setTimeout(r, 450));
  type('\r');
  await until('Stopped: Not signed in. Fix it, then press r.');
  type('r');
  await until('Winners join the crew');
});

test('signing: files in the way are named, and replaced only when you say so', async (t) => {
  const { app, type, until } = openApp(t);
  const calls = [];
  const write = async (folder, force) => {
    calls.push([path.basename(folder), force]);
    if (!force) throw Object.assign(new Error('These files are already here and differ:\n- .claude/x.md\nNothing was changed.'), { paths: ['.claude/x.md'] });
  };
  const crew = planCrew(buildSpec('bus times app'), []);
  const done = app.open(new Signing({ crew, picks: [], folder: '/tmp/bus', write }));
  await until('Where should I set it up?');
  await new Promise((r) => setTimeout(r, 450));
  type('es\r');
  await until('.claude/x.md');
  type('\x06');
  assert.equal(path.basename((await done).folder), 'buses');
  assert.deepEqual(calls, [['buses', false], ['buses', true]]);
});

test('the control room: plan, run, answer, approve, finish', async (t) => {
  const engine = await practice(t);
  const { app, type, until, screen } = openApp(t);
  const closed = app.open(new Room(engine, { name: 'meals' }));
  await until('No tasks yet');
  type('p');
  await until('What must the first version do?');
  type('book a meal\r');
  await until('Tasks 0/4');
  type('a');
  await until('Frontend needs you. Press Space to go there.');
  type(' ');
  await until('Frontend has a question');
  await new Promise((r) => setTimeout(r, 450));
  type('y');
  await until('Press m to answer');
  type('m');
  await until('Say something to Frontend');
  type('green\r');
  await until('Shipper needs you');
  type(' ');
  await until('runs vercel deploy --prod');
  type('y');
  await until('That just came in');
  await new Promise((r) => setTimeout(r, 450));
  type('y');
  await until('Every task is done.');
  assert.match(screen(), /Tasks 4\/4/);
  type('q');
  assert.equal(await closed, 'quit');
});

test('the control room: quitting while someone works asks once', async (t) => {
  const engine = await practice(t, { turn: (_, { signal }) => new Promise((r) => signal.addEventListener('abort', () => r({ kind: 'stopped', text: '', cost: 0, session: 's' }))) });
  await writeFile(engine.boardFile, '- [ ] T1 @backend Tables\n');
  engine.refresh();
  const { app, type, until, screen } = openApp(t);
  const closed = app.open(new Room(engine));
  await until('T1');
  type('\r');
  await until('1 working');
  type('q');
  await until('Press q again to stop it and quit');
  type('s');
  await until('Backend was stopped');
  type('q');
  assert.equal(await closed, 'quit');
  void screen;
});

test('a command that does not fit on screen cannot be approved', async (t) => {
  const engine = await practice(t);
  const agent = engine.agent('backend');
  Object.assign(agent, { status: 'waiting', session: 's', ask: { kind: 'permission', text: `runs ${'word '.repeat(300)}`, rules: ['Bash(x)'] } });
  const { app, type, until, resize } = openApp(t, { width: 80, height: 20 });
  app.open(new Room(engine));
  await until('Backend wants your OK');
  type('y');
  await until('Make the window bigger to read all of it first.');
  assert.equal(agent.status, 'waiting');
  resize(200, 40);
  await until(() => app.view.readable);
  type('y');
  await until(() => agent.status !== 'waiting');
});

test('the tour can be finished by following it', async (t) => {
  const { app, type, until } = openApp(t);
  const tour = runTour(app, { pace: 0.02 });
  for (const [see, press] of [['This is your crew', '\x1b[C'], ['The lead plans the work', 'p'], ['What must the first', '\r'], ['There is the plan', 'a'], ['A hand is up!', 'm'], ['Say something to Frontend', 'blue\r'], ['Shipper wants to run a command', 'y'], ['That is all of it!', '\r']]) {
    await until(see);
    if (press === 'y') await new Promise((r) => setTimeout(r, 450));
    type(press);
  }
  assert.equal(await tour, 'finished');
});

test('the tour can be left at any point', async (t) => {
  const { app, type, until } = openApp(t);
  const tour = runTour(app, { pace: 0.02 });
  await until('This is your crew');
  type('p\r');
  type('\x1b');
  assert.equal(await tour, 'skipped');
});

test('a crew from someone else opens only after a clear yes', async (t) => {
  const { app, type, until } = openApp(t);
  for (const [press, answer] of [['\r', false], ['n', false], ['y', true]]) {
    const asked = app.open(new Trust(tmpdir()));
    await until('Do you trust this crew?');
    type('y'); // Too fast to have read it.
    await new Promise((r) => setTimeout(r, 450));
    type(press);
    assert.equal(await asked, answer);
  }
});

test('Ctrl+C always gets you out', async (t) => {
  const { app, type } = openApp(t);
  for (const view of [new Home(), new Welcome(), new Scouting({ idea: 'x', find: () => new Promise(() => {}), catalog: 1 }), new Race({ heats: [heat()], rounds: 5, budget: 5, perRun: 1, model: 'm', run: () => new Promise(() => {}) })]) {
    const closed = app.open(view);
    type('\x03');
    await closed;
  }
});

test('calm mode draws nothing while nothing happens', async (t) => {
  const { app, output, until } = openApp(t, { calm: true });
  app.open(new Home());
  await until('What do you want to build?');
  output.sent = '';
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(output.sent, '');
});

test('random keys at random sizes never break a screen', async (t) => {
  let seed = Number(process.env.SEED) || 20261225;
  const random = (n) => (seed = (seed * 48271) % 2147483647) % n;
  const keys = ['\r', '\t', '\x1b[A', '\x1b[B', '\x1b[C', '\x1b[D', ' ', 'a', 'm', 'y', 'n', 'p', 's', 'd', 'k', 'x', 'r', '1', '2', '3', '5', '9', '+', '-', '?', '\x7f', '\x1b[5~', '\x1b[6~', '日', '👩‍💻', '\x06', '\x17', '\x1b[200~paste\r\n\x1b[201~'];
  const engine = await practice(t);
  await writeFile(engine.boardFile, `${await readFile(engine.boardFile, 'utf8')}${Array.from({ length: 30 }, (_, i) => `- [ ] T${i + 1} @${['backend', 'frontend', 'nobody', 'tester'][i % 4]} ${'long 日本語 title '.repeat(i % 5)}x${i ? ` (after T${i})` : ''}`).join('\n')}\n`);
  engine.readBoard();
  for (const a of engine.agents) for (let i = 0; i < 50; i++) engine.log(a, ['text', 'tool', 'you', 'ask', 'odd'][i % 5], 'some words 👩‍💻 '.repeat(i % 9));
  const { app, type, resize, term } = openApp(t);
  const crew = planCrew(buildSpec('bus times app with ai and payments'), []);
  const find = async () => ({ spec: buildSpec('bus times'), scouted: 9, removed: [], slots: Array.from({ length: 9 }, (_, i) => ({ need: 'ui', label: `Job ${i}`, coveredBy: [], candidates: i % 3 ? [candidate(`s${i}`, i % 2), candidate(`t${i}`)] : [] })) });
  const make = [
    () => new Home(),
    () => new Welcome(),
    () => new Scouting({ idea: '日本語 idea '.repeat(9), find, catalog: 9 }),
    () => new Race({ heats: Array.from({ length: 7 }, () => heat(random(6))), rounds: 5, budget: 5, perRun: 0.5, model: 'm', run: async (o) => (o.onEvent({ type: 'plan', total: 9, saved: 1 }), { results: [], spent: 0, stopped: random(2) ? { why: 'budget' } : null }) }),
    () => new Signing({ crew, picks: [], folder: '/tmp/x', write: async () => { throw new Error('no '.repeat(200)); } }),
    () => new Room(engine, { name: '日本 '.repeat(30) }),
  ];
  for (let i = 0; i < 900; i++) {
    if (!app.view) app.open(make[random(make.length)]());
    if (random(5) === 0) resize(20 + random(180), 8 + random(60));
    type(keys[random(keys.length)]);
    app.frame();
    const { canvas } = term;
    for (let y = 0; y < canvas.height; y++) assert.ok(textWidth(canvas.row(y, () => '')) <= canvas.width, `row ${y} too wide after ${i} keys`);
    if (random(40) === 0) app.view?.close();
    if (i % 60 === 0) await new Promise((r) => setTimeout(r, 1));
  }
});
