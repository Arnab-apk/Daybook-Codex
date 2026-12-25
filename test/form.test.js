import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { giveSkill, takeSkill } from '../src/crew/equip.js';
import { Form } from '../src/crew/form.js';
import { checkInstalled, parseCard } from '../src/card.js';
import { readMembers } from '../src/crew/shape.js';
import { draftCrew } from '../src/flow.js';
import { scoreSkill } from '../src/scout.js';
import { readSkill } from '../src/skills.js';
import { buildSpec } from '../src/spec.js';
import { League } from '../src/tui/league.js';
import { scriptedCrew } from './helpers/crew.js';
import { fakeGitHub, skillText } from './helpers/fake-github.js';
import { openApp } from './helpers/screen.js';

async function cache(t) {
  const dir = await mkdtemp(path.join(tmpdir(), 'crewdraft-form-'));
  const old = process.env.CREWDRAFT_CACHE;
  process.env.CREWDRAFT_CACHE = path.join(dir, 'cache');
  t.after(async () => {
    old === undefined ? delete process.env.CREWDRAFT_CACHE : (process.env.CREWDRAFT_CACHE = old);
    await rm(dir, { recursive: true, force: true });
  });
  return dir;
}

test('the table moves with every task, and one lucky task is not much', async (t) => {
  await cache(t);
  const form = new Form();
  const all = ['a', 'b', 'c'];
  assert.deepEqual(form.table(all), all);
  form.add(['c'], 'first', { tokens: 1200, among: all });
  assert.deepEqual([form.table(all), form.moves], [['c', 'a', 'b'], { a: -1, b: -1, c: 2 }]);
  assert.ok(form.chance('c') < 0.65, 'one good task');
  form.add(['a'], 'lost', { among: all });
  assert.deepEqual(form.table(all), ['c', 'b', 'a']);
  form.add(['b'], 'open', { among: all });
  assert.equal(form.of('b').checked, 0, 'without a check it says nothing about quality');
  for (let i = 0; i < 12; i++) form.add(['c'], i % 2 ? 'first' : 'later', { tokens: 800, among: all });
  const again = new Form().of('c');
  assert.deepEqual([again.tasks, again.checked, again.first, again.last.length, again.measured], [13, 13, 7, 10, 13]);
});

test('a damaged or strange file does not matter', async (t) => {
  const dir = await cache(t);
  new Form().add(['a'], 'first');
  await writeFile(path.join(dir, 'cache/form.json'), '{"a":{"tasks":-3,"checked":"9","last":["first","evil"]},"../x":{},"__proto__":{"tasks":1}}');
  const form = new Form();
  assert.deepEqual(form.of('a'), { tasks: 0, checked: 0, first: 0, tokens: 0, measured: 0, last: ['first'] });
  assert.deepEqual([form.of('../x'), form.of('toString')], [null, null]);
});

test('good and bad form change the next suggestion, once there is enough', () => {
  const spec = buildSpec('bus tracker');
  const skill = { covers: ['ui'], stacks: [], description: '', tokens: 0 };
  const base = scoreSkill(skill, 'ui', spec).score;
  assert.equal(scoreSkill({ ...skill, form: { checked: 2, first: 2, chance: 0.66 } }, 'ui', spec).score, base);
  const good = scoreSkill({ ...skill, form: { checked: 8, first: 8, chance: 10 / 12 } }, 'ui', spec);
  assert.ok(good.score > base && good.reasons.includes('passed at the first try in 8 of 8 of your tasks'));
  assert.ok(scoreSkill({ ...skill, form: { checked: 8, first: 0, chance: 2 / 12 } }, 'ui', spec).score < base);
});

test('finished tasks count for the skills of the agent: first try, after a repair, dropped, undone', async (t) => {
  const pass = { command: 'npm test', ok: true, code: 0, ms: 1, out: '' };
  const fail = { ...pass, ok: false, code: 1, out: 'boom' };
  const results = [pass, fail, pass, fail];
  const { engine, put } = await scriptedCrew(t, '- [ ] T1 @frontend A\n- [ ] T2 @frontend B\n- [ ] T3 @frontend C', { frontend: async ({ write }) => (await write(`f${Math.random()}.js`, 'x'), { usage: { fresh: 500, cached: 0, writes: 0, output: 100 } }) }, { checks: ['true'], check: async () => results.shift() });
  engine.agent('frontend').skills = ['look'];
  await engine.start('T1');
  await engine.start('T2');
  await engine.approve('frontend');
  assert.deepEqual(engine.form.of('look').last, ['first', 'later']);
  await engine.start('T3');
  await engine.deny('frontend');
  const s = engine.form.of('look');
  assert.deepEqual([s.last, s.tasks, s.checked, s.first], [['first', 'later', 'lost'], 3, 3, 1]);
  assert.equal(s.tokens, 600 + 1200 + 600);
  await engine.undo(engine.changes.find((c) => c.task === 'T1'));
  assert.equal(engine.form.of('look').last.at(-1), 'lost');
  void put;
});

async function project(t) {
  const hub = fakeGitHub(t);
  const commit = hub.repo('acme/kit', { 'look/SKILL.md': skillText('look'), 'maps/SKILL.md': skillText('maps', 'Draws maps'), 'maps/ref.md': 'more' });
  const dir = path.join(hub.root, 'project');
  const spec = buildSpec('food waste app for hostels');
  await draftCrew(dir, spec, []);
  const { checkout } = await import('../src/skills.js');
  const load = async (name) => ({ name, repo: 'acme/kit', path: name, commit, need: 'ui', files: await readSkill(path.join(await checkout('acme/kit', commit, [name]), name)) });
  const pin = async (name) => {
    const s = await load(name);
    return { ...s, sha256: s.files.sha256 };
  };
  return { dir, pin };
}

test('an agent gets a skill in the middle of a project, and the card and the files agree', async (t) => {
  const { dir, pin } = await project(t);
  const maps = await pin('maps');
  assert.equal(await giveSkill(dir, 'food-screens', maps), null);
  assert.deepEqual((await readMembers(dir)).find((m) => m.id === 'food-screens').skills, ['maps']);
  const { picks } = parseCard(await readFile(path.join(dir, 'crew.json'), 'utf8'));
  assert.deepEqual(picks.map((p) => [p.need, p.skill.name, p.verdict]), [['ui', 'maps', 'untested']]);
  assert.deepEqual(await checkInstalled(dir, picks), [{ name: 'maps', state: 'ok' }]);
  assert.equal(await giveSkill(dir, 'tester', maps), null);
  assert.equal(await takeSkill(dir, 'food-screens', 'maps'), null);
  assert.ok(existsSync(path.join(dir, '.claude/skills/maps')), 'the tester still has it');
  assert.equal(await takeSkill(dir, 'tester', 'maps'), null);
  assert.equal(existsSync(path.join(dir, '.claude/skills/maps')), false);
  assert.deepEqual(parseCard(await readFile(path.join(dir, 'crew.json'), 'utf8')).picks, []);
});

test('your own changes are never overwritten by a new skill', async (t) => {
  const { dir, pin } = await project(t);
  const file = path.join(dir, '.claude/agents/crew-tester.md');
  await writeFile(file, `${await readFile(file, 'utf8')}\nMy rule.\n`);
  assert.match(await giveSkill(dir, 'tester', await pin('look')), /You changed .*crew-tester\.md yourself/);
  assert.match(await readFile(file, 'utf8'), /My rule/);
  await writeFile(path.join(dir, '.claude/skills/maps.md'), '');
  const { mkdir } = await import('node:fs/promises');
  await mkdir(path.join(dir, '.claude/skills/maps'), { recursive: true });
  await writeFile(path.join(dir, '.claude/skills/maps/SKILL.md'), 'mine');
  assert.match(await giveSkill(dir, 'food-screens', await pin('maps')), /already here and differ/);
  assert.equal(await readFile(path.join(dir, '.claude/skills/maps/SKILL.md'), 'utf8'), 'mine');
});

test('the league shows form, swaps skills and finds new ones', async (t) => {
  const { engine } = await scriptedCrew(t, '- [ ] T1 @frontend Show buses on a map');
  engine.agent('frontend').skills = ['look'];
  engine.agent('backend').skills = ['tables'];
  engine.form.add(['tables'], 'first', { tokens: 9000, among: ['look', 'tables'] });
  const given = [];
  engine.equip = async (id, skill, on) => {
    given.push([id, skill.name, on]);
    const agent = engine.agent(id);
    agent.skills = on ? [...agent.skills, skill.name] : agent.skills.filter((s) => s !== skill.name);
    return null;
  };
  const asked = [];
  const online = async (q, { onSkill, skip }) => {
    asked.push(q.words);
    assert.ok(skip.has('look'));
    onSkill({ skill: { name: 'leaflet', why: 'Draws maps', covers: ['ui'], installs: 12_000 }, files: { name: 'leaflet', files: [] }, safety: { ok: true, findings: [] } });
  };
  const catalog = async () => [{ name: 'shadcn', covers: ['ui'], why: 'Ready-made parts' }, { name: 'bad', covers: ['ui'], why: 'Evil', added: true }];
  const { app, type, until, screen } = openApp(t, { width: 120, height: 32, calm: true });
  const closed = app.open(new League(engine, { online, catalog, fetch: async (s) => ({ name: s.name, files: [] }), check: async (f) => ({ ok: f.name !== 'bad', findings: [{ level: 'block', message: 'steals keys' }] }) }));
  await until(' 1 ▲1 tables');
  assert.match(screen(), /tables +● +1 of 1 +1 +9k +Backend/);
  type('\x1b[C');
  await until('○    shadcn');
  type('o');
  await until('Found 1. Read what it says');
  assert.deepEqual(asked, ['maplibre']);
  assert.match(screen(), /○ {4}leaflet +online, 12k installs/);
  type('\x1b[B');
  type(' ');
  await until('Frontend uses leaflet from its next task on.');
  for (let i = 0; i < 4; i++) type('\x1b[B');
  type(' ');
  await until('Not safe: steals keys');
  for (let i = 0; i < 4; i++) type('\x1b[A');
  type(' ');
  await until('works without');
  assert.deepEqual(given.map((g) => g.slice(1)), [['leaflet', true], [given[1][1], false]]);
  type('w');
  await closed;
});
