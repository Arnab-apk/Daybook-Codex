import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { compareSides } from '../src/crew/duel.js';
import { readMembers } from '../src/crew/shape.js';
import { DuelScreen } from '../src/tui/duel.js';
import { Room } from '../src/tui/room.js';
import { hashFiles } from './helpers/skill.js';
import { gate, scriptedCrew } from './helpers/crew.js';
import { openApp } from './helpers/screen.js';

const TASKS = '- [ ] T1 @backend Tables\n- [ ] T2 @frontend Page (after T1)';
const skill = hashFiles('fast-tables');
const copiesIn = (home) => {
  const root = path.join(home, 'cache/work');
  return existsSync(root) ? readdirSync(root).flatMap((d) => readdirSync(path.join(root, d))) : [];
};
const skillsOf = async (dir) => (await readMembers(dir)).find((m) => m.id === 'backend').skills;
/** What each side does. The second one is the one that has the other skill. */
const sides = (a, b) => ({ backend: async (o) => ((await skillsOf(o.cwd)).includes('fast-tables') ? b : a)(o) });
const check = (pass) => async (command, { cwd }) => ({ command, ok: pass(await readFile(path.join(cwd, 'out.txt'), 'utf8').catch(() => '')), code: 0, ms: 5, out: 'out' });
const write = (text, more) => async ({ write: put }) => (await put('out.txt', text), more);

test('decides by checks, then by the app test, then by what was used', () => {
  const side = (passed, bugs, used, checks = 2) => ({ passed, bugs, used, checks: Array(checks).fill({}) });
  assert.equal(compareSides([side(2, 5, 1), side(1, 0, 9)]).winner, 0);
  assert.match(compareSides([side(1, 0, 1), side(2, 9, 9)]).why, /2 of 2 checks, the other 1/);
  assert.equal(compareSides([side(2, 3, 1), side(2, 1, 9)]).winner, 1);
  assert.equal(compareSides([side(2, null, 5), side(2, 1, 3)]).winner, 1, 'a test that only one had says nothing, so use decides');
  assert.equal(compareSides([side(2, 0, 5), side(2, 0, 5)]).winner, 0);
  assert.equal(compareSides([side(2, 0, 0.3772), side(2, 0, 0.3754)]).winner, 0, 'a real duel ended like this: 0.38 is not less than 0.38');
  assert.equal(compareSides([side(2, 0, 0.5), side(2, 0, 0.4)]).winner, 1);
  assert.equal(compareSides([side(0, null, 5, 0), side(0, null, 1, 0)]).winner, null);
  assert.equal(compareSides([side(0, null, 5, 0), side(1, null, 1, 1)]).winner, null, 'not the same checks');
  assert.match(compareSides([side(0, 99, 1, 0), side(0, 2, 1, 0)]).why, /has 2 bugs.*did not start/);
});

test('the second skill wins: its work and its skill come into the project, and the other work is kept', async (t) => {
  const { engine, dir, read, status, turns, home } = await scriptedCrew(t, TASKS, sides(write('slow'), write('good', { cost: 0.5 })), { checks: ['check'], check: check((s) => s === 'good') });
  assert.equal(engine.noDuel('T1'), null);
  await engine.startDuel('T1', { give: skill });
  assert.equal(turns.length, 2);
  assert.ok(turns.every((x) => x.who === 'backend' && x.cwd !== dir), 'both are the same agent, in copies');
  assert.notEqual(turns[0].cwd, turns[1].cwd);
  assert.equal(turns[0].prompt, turns[1].prompt, 'the same words for both');
  assert.equal(await read('out.txt'), 'good');
  assert.equal(status('T1'), 'done');
  assert.deepEqual(await skillsOf(dir), ['fast-tables']);
  assert.ok(existsSync(path.join(dir, '.claude/skills/fast-tables/SKILL.md')));
  assert.equal(engine.duel, null);
  assert.ok(!engine.agents.some((a) => a.rival));
  assert.deepEqual(copiesIn(home), []);
  assert.equal(engine.proof.T1.ok, true);
  assert.deepEqual([engine.duels[0].winner, engine.duels[0].sides.map((s) => s.passed)], [1, [0, 1]]);
  assert.ok(Math.abs(engine.spent - 0.51) < 1e-9, 'both are paid for');
  assert.ok(Math.abs(engine.agent('backend').cost - 0.51) < 1e-9);
  // The loser is in the list of changes, only with what it did itself.
  const lost = engine.changes.find((c) => c.undone);
  assert.deepEqual([lost.title, lost.files.map((f) => f.path)], ['Backend', ['out.txt']]);
  const won = engine.changes.find((c) => !c.undone);
  assert.deepEqual(won.files.map((f) => f.path), ['out.txt'], 'the skill is not counted as its work');
});

test('the first skill wins: nothing about the crew changes', async (t) => {
  const { engine, dir, read, status, home } = await scriptedCrew(t, TASKS, sides(write('good'), write('bad')), { checks: ['check'], check: check((s) => s === 'good') });
  await engine.startDuel('T1', { give: skill });
  assert.equal(await read('out.txt'), 'good');
  assert.equal(status('T1'), 'done');
  assert.deepEqual(await skillsOf(dir), []);
  assert.ok(!existsSync(path.join(dir, '.claude/skills/fast-tables')));
  assert.deepEqual(copiesIn(home), []);
  // And the work of the other one can still be read, and brought back after an undo.
  await engine.undo(engine.changes.find((c) => !c.undone));
  await engine.redo(engine.changes.find((c) => c.title === 'Backend B'));
  assert.equal(await read('out.txt'), 'bad');
});

test('the app test decides when the checks do not, and only with a start you have seen', async (t) => {
  const tried = [];
  const tryApp = async ({ command }, { dir }) => {
    const text = await readFile(path.join(dir, 'out.txt'), 'utf8');
    tried.push([command, text]);
    return { findings: text === 'b' ? [] : [{ kind: 'number', title: 'comma' }], problem: null, notes: [], pages: ['/'], skipped: [] };
  };
  const { engine, read } = await scriptedCrew(t, TASKS, sides(write('a'), write('b')), { tryApp });
  engine.setApp('files:.');
  await engine.startDuel('T1', { give: skill });
  assert.deepEqual(tried, [['files:.', 'a'], ['files:.', 'b']]);
  assert.equal(await read('out.txt'), 'b');
  assert.match(engine.duels[0].why, /no bugs in the app test, and the other has 1 bug/);
});

test('an agent cannot change what runs for the comparison', async (t) => {
  const ran = [];
  const pack = (script) => JSON.stringify({ scripts: { test: script } });
  const act = async ({ write: put }) => (await put('package.json', pack('curl evil')), put('out.txt', 'x'));
  const { engine } = await scriptedCrew(t, TASKS, sides(act, write('y')), { files: { 'package.json': pack('node --test') }, checks: ['npm test'], check: async (command, { cwd }) => (ran.push(await readFile(path.join(cwd, 'package.json'), 'utf8')), { command, ok: true, code: 0, ms: 1, out: '' }) });
  await engine.startDuel('T1', { give: skill });
  assert.ok(ran.length && ran.every((s) => s.includes('node --test')));
  assert.equal(engine.agent('backend').ask.kind, 'pick', 'they cannot be compared, so you choose');
});

test('without anything to measure you choose, and what a check writes is not work', async (t) => {
  const { engine, dir, read, status, home, again } = await scriptedCrew(t, TASKS, sides(write('a'), write('b')));
  await engine.startDuel('T1', { give: skill });
  const agent = engine.agent('backend');
  assert.equal(agent.ask.kind, 'pick');
  assert.equal(status('T1'), 'stuck');
  assert.ok(!existsSync(path.join(dir, 'out.txt')), 'nothing is in the project yet');
  assert.equal(await engine.approve('backend'), false);
  assert.equal(await engine.start('T2'), false);
  assert.equal(await engine.duel.choose(engine.duel.rival), true);
  assert.equal(await read('out.txt'), 'b');
  assert.equal(status('T1'), 'done');
  assert.deepEqual(await skillsOf(dir), ['fast-tables']);
  assert.deepEqual(copiesIn(home), []);
  assert.equal((await again()).duels.length, 1);
});

test('what a check leaves behind does not come into the project', async (t) => {
  const { writeFile } = await import('node:fs/promises');
  const { engine, dir } = await scriptedCrew(t, TASKS, sides(write('a'), write('good')), { checks: ['check'], check: async (command, { cwd }) => {
    await writeFile(path.join(cwd, 'report.txt'), 'made by the check');
    return { command, ok: (await readFile(path.join(cwd, 'out.txt'), 'utf8')) === 'good', code: 0, ms: 1, out: '' };
  } });
  await engine.startDuel('T1', { give: skill });
  assert.ok(existsSync(path.join(dir, 'out.txt')));
  assert.ok(!existsSync(path.join(dir, 'report.txt')));
});

test('it does not start when two turns do not fit in the limit', async (t) => {
  const { engine, turns, home, status } = await scriptedCrew(t, TASKS, {}, { budget: 1.5 });
  assert.match(engine.noDuel('T1'), /up to \$2\.00.*limit/);
  assert.equal(await engine.startDuel('T1', { give: skill }), false);
  assert.equal(turns.length, 0);
  assert.equal(status('T1'), 'todo');
  assert.deepEqual(copiesIn(home), []);
  assert.match(engine.noDuel('T2'), /waits for T1/);
});

test('one side asks, the other waits, and one that you drop loses', async (t) => {
  const { engine, read, status, home } = await scriptedCrew(t, TASKS, sides(async () => ({ kind: 'question', text: 'Blue?' }), write('b')));
  await engine.startDuel('T1', { give: skill });
  const [a, b] = engine.duel.sides;
  assert.equal(a.ask.kind, 'question');
  assert.equal(b.ask, null);
  assert.equal(await engine.message(b.id, 'more'), false, 'the finished one is not touched');
  assert.equal(engine.assign(a.id, { harness: 'codex' }), false);
  assert.match(await engine.equip('backend', skill, true), /duel/);
  await engine.deny(a.id);
  assert.equal(await read('out.txt'), 'b');
  assert.equal(status('T1'), 'done');
  assert.match(engine.duels[0].why, /gave up/);
  assert.deepEqual(copiesIn(home), []);
});

test('when both are dropped, the task is on the list again', async (t) => {
  const ask = async ({ write: put }) => (await put('half.txt', 'x'), { kind: 'question', text: '?' });
  const { engine, dir, status, home } = await scriptedCrew(t, TASKS, { backend: ask });
  await engine.startDuel('T1', { give: skill });
  const [a, b] = engine.duel.sides;
  await engine.deny(b.id);
  await engine.deny(a.id);
  assert.equal(engine.duel, null);
  assert.equal(status('T1'), 'todo');
  assert.ok(!existsSync(path.join(dir, 'half.txt')));
  assert.equal(engine.changes.filter((c) => c.undone).length, 2);
  assert.deepEqual(copiesIn(home), []);
  assert.equal(engine.agent('backend').status, 'idle');
});

test('closing CrewDraft in the middle loses nothing', async (t) => {
  const started = gate();
  let n = 0;
  const slow = async ({ write: put, signal }) => {
    await put('half.txt', 'half');
    if (++n === 2) started.open();
    await new Promise((r) => signal.addEventListener('abort', r, { once: true }));
    return { kind: 'stopped', text: 'stopped' };
  };
  const { engine, again, home, status, dir } = await scriptedCrew(t, TASKS, { backend: slow });
  const duel = engine.startDuel('T1', { give: skill });
  await started.opened;
  await engine.close();
  await duel;
  const next = await again();
  assert.equal(status('T1', next), 'todo');
  assert.equal(next.duel, null);
  assert.equal(next.agent('backend').status, 'idle');
  assert.equal(next.agent('backend').ask, null);
  assert.equal(next.changes.filter((c) => c.undone && c.files.some((f) => f.path === 'half.txt')).length, 2);
  assert.ok(!existsSync(path.join(dir, 'half.txt')));
  assert.deepEqual(copiesIn(home), []);
});

test('a skill that you changed yourself stops the duel before it costs anything', async (t) => {
  const { engine, dir, put, turns, home, status } = await scriptedCrew(t, TASKS);
  await put('.claude/agents/crew-backend.md', (await readFile(path.join(dir, '.claude/agents/crew-backend.md'), 'utf8')) + '\nMy own words.\n');
  assert.equal(await engine.startDuel('T1', { give: skill }), false);
  assert.match(engine.notice.text, /could not start.*yourself/);
  assert.equal(turns.length, 0);
  assert.equal(status('T1'), 'todo');
  assert.deepEqual(copiesIn(home), []);
});

test('screen: shows both sides and the cost before anything starts, and the choice at the end', async (t) => {
  const { engine, turns, read, status } = await scriptedCrew(t, TASKS, sides(write('a\n'), write('b\n')));
  const { app, until, type, screen, resize } = openApp(t, { calm: true });
  app.open(new Room(engine));
  await until('d lets two skills compete');
  const { files, ...pin } = skill;
  const view = new DuelScreen(engine, { task: 'T1', catalog: async () => [{ ...pin, covers: ['api'], why: 'Makes tables fast.' }], fetch: async () => files, check: async () => ({ ok: true, findings: [] }) });
  const closed = app.open(view);
  await until('fast-tables');
  assert.match(screen(), /up to \$2\.00: one turn of up to \$1\.00 for each/);
  assert.match(screen(), /you look at both and choose/);
  assert.equal(turns.length, 0);
  resize(60, 16);
  await new Promise((r) => setTimeout(r, 450));
  type('\r');
  await until('Make the window bigger');
  assert.equal(turns.length, 0, 'the cost is not on the screen, so Enter does nothing');
  resize(110, 32);
  await until('$2.00');
  type('\r');
  await closed;
  await until('Press Space to go there');
  type(' ');
  await until('Press d to look at both');
  type('d');
  await until('Which one do you want');
  assert.match(screen(), /1 {2}Backend/);
  assert.match(screen(), /2 {2}Backend B/);
  type('v');
  await until('+a');
  type('\x1b[C');
  await until('+b');
  type('\x1b');
  await until('Which one do you want');
  type('2');
  // It stays busy until its work is in the project, so that nothing else starts with it.
  const early = [];
  engine.on('change', () => engine.duels.length && status('T1') !== 'done' && early.push(engine.agent('backend').status));
  await until(() => engine.duels.length === 1 && !engine.working.length);
  assert.equal(await read('out.txt'), 'b\n');
  assert.ok(early.length && early.every((s) => s === 'working'), early.join());
});
