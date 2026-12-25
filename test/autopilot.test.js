// Keeping a part of your plan free, and moving to the other tool when you allow it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { Room } from '../src/tui/room.js';
import { cli } from './helpers/cli.js';
import { gate, scriptedCrew } from './helpers/crew.js';
import { openApp } from './helpers/screen.js';

const FAKE = (name) => fileURLToPath(new URL(`./helpers/${name}`, import.meta.url));
const TWO = '- [ ] T1 @backend Tables\n- [ ] T2 @frontend Page (after T1)';
const HOUR = 3600_000;

/** used: what each tool has used of its 5 hours and its week. Change it during a test. */
async function pilot(t, tasks, script, { used, signedIn = {}, ...options } = {}) {
  const env = { CREWDRAFT_AGENT: FAKE('nothing.mjs'), CREWDRAFT_CODEX: FAKE('nothing.mjs'), CREWDRAFT_OPENCODE: FAKE('nothing.mjs') };
  const before = Object.fromEntries(Object.keys(env).map((k) => [k, process.env[k]]));
  Object.assign(process.env, env);
  t.after(() => Object.entries(before).forEach(([k, v]) => (v === undefined ? delete process.env[k] : (process.env[k] = v))));
  const state = { used, until: Date.now() + HOUR };
  const look = async (id) => {
    const u = state.used[id];
    return u && { installed: true, signedIn: signedIn[id] ?? true, models: [], windows: u.map((n, i) => ({ name: ['5h', 'week'][i], used: n, until: i ? Date.now() + 90 * HOUR : state.until })) };
  };
  const c = await scriptedCrew(t, tasks, script, { look, ...options });
  await c.engine.survey({ force: true, only: ['claude', 'codex'] });
  return { ...c, state };
}
/** The 5-hour window is over, without waiting for it. */
const reset = (engine) => (engine.limits.claude.windows[0].until = Date.now() - 1);
const says = (engine, words) => until(() => words.test(engine.notice?.text));
const until = async (check) => {
  for (let i = 0; i < 300; i++) {
    if (check()) return;
    await new Promise((r) => setTimeout(r, 10));
  }
  assert.fail(`waited too long for ${check}`);
};

test('off by default: nothing changes at 99 percent', async (t) => {
  const { engine, turns } = await pilot(t, TWO, {}, { used: { claude: [99, 99] } });
  assert.equal(engine.keep, 0);
  await engine.start('T1');
  assert.equal(turns.length, 1);
});

test('nothing new starts below the level you keep, what runs is finished, and it goes on after the reset', async (t) => {
  const { engine, turns, state, status } = await pilot(t, TWO, { backend: async () => void (state.used = { claude: [85, 10] }) }, { used: { claude: [70, 10] }, keep: 20 });
  engine.toggleAuto();
  await until(() => status('T1') === 'done');
  await says(engine, /15% left/);
  assert.match(engine.notice.text, /^Paused: Claude Code has 15% left of its 5-hour limit and you keep 20%\. It resets at (\w+ )?\d\d:\d\d\. Press l to change that\./);
  assert.deepEqual([turns.length, engine.auto], [1, true]);
  state.used = { claude: [0, 10] };
  engine.refresh();
  assert.equal(turns.length, 1, 'not before the reset');
  reset(engine);
  for (let i = 0; i < 400 && status('T2') !== 'done'; i++) {
    engine.refresh();
    await new Promise((r) => setTimeout(r, 10));
  }
  assert.equal(status('T2'), 'done', 'by itself, after the reset');
});

test('after the reset it asks first, because you may have used the new window yourself', async (t) => {
  const { engine, turns, state } = await pilot(t, TWO, {}, { used: { claude: [90, 0] }, keep: 20 });
  engine.toggleAuto();
  await says(engine, /10% left/);
  state.used = { claude: [95, 0] };
  reset(engine);
  engine.refresh();
  await says(engine, /has 5% left/);
  assert.equal(turns.length, 0);
});

test('it counts for everything that would start a turn, and your words wait', async (t) => {
  let act = async () => ({ kind: 'question', text: 'Which colour?' });
  const { engine, turns, state } = await pilot(t, TWO, { backend: (o) => act(o) }, { used: { claude: [10, 10] }, keep: 30 });
  await engine.start('T1');
  state.used = { claude: [10, 75] };
  await engine.survey({ force: true });
  assert.equal(await engine.message('backend', 'blue'), false);
  assert.match(engine.notice.text, /25% left this week and you keep 30%/);
  assert.equal(engine.agent('backend').ask.kind, 'question');
  assert.deepEqual(engine.agent('backend').queue, ['blue']);
  await engine.start('T2');
  await engine.plan('more');
  assert.equal(turns.length, 1);
  // You decide otherwise, and what you said is not lost.
  engine.setKeep(20);
  act = async () => {};
  await engine.message('backend', 'and round');
  assert.match(turns[1].prompt, /and round[\s\S]*blue/);
  assert.deepEqual(engine.agent('backend').queue, []);
});

test('it never starts before it knows what is left', async (t) => {
  const answer = gate();
  const { engine, turns } = await scriptedCrew(t, TWO, {}, { keep: 20, look: async () => (await answer.opened, { installed: true, signedIn: true, models: [], windows: [{ name: '5h', used: 90, until: Date.now() + HOUR }] }) });
  engine.toggleAuto();
  const starting = engine.start('T1');
  assert.match(engine.notice.text, /Looking at what is left/);
  assert.equal(turns.length, 0);
  answer.open();
  assert.equal(await starting, false);
  await says(engine, /10% left/);
  assert.equal(turns.length, 0);
});

test('what you ask for in that moment is done as soon as it knows, once', async (t) => {
  const early = async (keep = 20) => {
    const answer = gate();
    const c = await scriptedCrew(t, TWO, { backend: async () => ({ kind: 'question', text: 'Which colour?' }) }, { keep, look: async () => (await answer.opened, { installed: true, signedIn: true, models: [], windows: [{ name: '5h', used: 10, until: Date.now() + HOUR }] }) });
    return { ...c, answer };
  };
  const plan = await early();
  const jobs = [plan.engine.plan('split the bills'), plan.engine.plan('split the bills')];
  assert.match(plan.engine.notice.text, /Looking at what is left/);
  plan.answer.open();
  await Promise.all(jobs);
  assert.equal(plan.turns.length, 1);
  assert.match(plan.turns[0].prompt, /split the bills/);

  const start = await early();
  const starting = [start.engine.start('T1'), start.engine.start('T1')];
  start.answer.open();
  await Promise.all(starting);
  assert.equal(start.turns.length, 1);

  // After a restart: an answer, and a yes that must not go to another question.
  const talk = await early(0);
  talk.answer.open();
  await talk.engine.start('T1');
  const late = gate();
  const next = await talk.again({ keep: 20, look: async () => (await late.opened, { installed: true, signedIn: true, models: [], windows: [] }) });
  const agent = next.agent('backend');
  const words = next.message('backend', 'blue');
  agent.ask = { kind: 'failed', text: 'old' };
  const yes = next.approve('backend');
  agent.ask = { kind: 'question', text: 'Which colour?' };
  late.open();
  assert.equal(await yes, false);
  await words;
  assert.equal(talk.turns.length, 2);
  assert.match(talk.turns[1].prompt, /blue/);
});

test('a tool that does not share its limits works on, and you are told', async (t) => {
  const { engine, turns } = await pilot(t, TWO, {}, { used: { claude: [] }, keep: 20 });
  await engine.start('T1');
  assert.equal(turns.length, 1);
  assert.match(engine.agent('backend').feed.map((f) => f.text).join('\n'), /does not share its limits, so 20% cannot be kept free/);
});

test('it switches to the other tool only when you allow it, and only when that one has room', async (t) => {
  const no = await pilot(t, TWO, {}, { used: { claude: [90, 0], codex: [10, 0] }, keep: 20 });
  no.engine.toggleAuto();
  assert.equal(no.turns.length, 0);
  assert.match(no.engine.notice.text, /Press x on Backend to use Codex/);

  const yes = await pilot(t, TWO, {}, { used: { claude: [90, 0], codex: [10, 0] }, keep: 20, hop: true });
  yes.engine.toggleAuto();
  await until(() => yes.status('T2') === 'done');
  assert.deepEqual(yes.turns.map((x) => x.harness), ['codex', 'codex']);
  assert.match(yes.engine.agent('backend').feed.map((f) => f.text).join('\n'), /Runs on Codex from now on/);

  for (const [codex, signedIn] of [[[85, 0], {}], [[10, 0], { codex: false }]]) {
    const both = await pilot(t, TWO, {}, { used: { claude: [90, 0], codex }, signedIn, keep: 20, hop: true });
    both.engine.toggleAuto();
    assert.equal(both.turns.length, 0);
    assert.match(both.engine.notice.text, /^Paused: Claude Code/);
    assert.equal(both.engine.agent('backend').harness, 'claude');
  }
});

test('a tool that runs out half way hands over by itself, when you allow it', async (t) => {
  const { engine, turns, status } = await pilot(t, TWO, { backend: async ({ harness }) => (harness === 'claude' ? { kind: 'limit', until: Date.now() + HOUR } : {}) }, { used: { claude: [50, 0], codex: [10, 0] }, hop: true });
  await engine.start('T1');
  await until(() => status('T1') === 'done');
  assert.deepEqual(turns.map((x) => x.harness), ['claude', 'codex']);
  assert.match(turns[1].prompt, /Another agent began this/);
});

test('both choices are remembered, and stay within bounds', async (t) => {
  const { engine, again } = await pilot(t, TWO, {}, { used: { claude: [0, 0] } });
  engine.setKeep(20);
  engine.toggleHop();
  await engine.save();
  const next = await again();
  assert.deepEqual([next.keep, next.hop], [20, true]);
  next.setKeep(500);
  assert.equal(next.keep, 90);
  next.setKeep(-5);
  assert.equal(next.keep, 0);
  assert.equal((await again({ keep: 40, hop: false })).keep, 40);
});

test('the command checks the level', async () => {
  for (const level of ['95', '-1', 'lots']) assert.match((await cli(['open', `--keep=${level}`])).err, /--keep must be a whole number from 0 to 90/);
});

test('on screen: choose what to keep and whether to switch', async (t) => {
  const { engine } = await pilot(t, TWO, {}, { used: { claude: [57, 20], codex: [10, 5] } });
  const { app, type, until: see } = openApp(t, { width: 110, height: 30, calm: true });
  app.open(new Room(engine, { name: 'x' }));
  await see('T1');
  type('l');
  await see('How much of your plan may the crew use?');
  await see('43% left');
  await see('All of it');
  type('++');
  await see('Keep 20% free');
  type(' ');
  await see('✓ Use the other tool instead of waiting');
  assert.deepEqual([engine.keep, engine.hop], [20, true]);
  type('-');
  await see('Keep 10% free');
  type('\x1b');
  await see('keeps 10%');
  engine.toggleHop();
  engine.setKeep(50);
  type('a');
  await see('Paused: Claude Code has 43% left');
  engine.notice = null;
  engine.changed();
  await see('Paused. Claude Code has 43% left of its 5-hour limit and you keep 50%.');
});
