// Everything an agent used has to end up in the limit, also when it ends badly.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Engine } from '../src/crew/engine.js';
import { crewFiles, planCrew, writeCrew } from '../src/draft.js';
import { buildSpec } from '../src/spec.js';
import { gate, scriptedCrew } from './helpers/crew.js';

const helper = (name) => fileURLToPath(new URL(`./helpers/${name}`, import.meta.url));

/** A crew on the stand-in programs, so the real way of starting and stopping is used. */
async function real(t, tasks, options = {}) {
  const home = await mkdtemp(path.join(tmpdir(), 'crewdraft-spend-'));
  const dir = path.join(home, 'project');
  await mkdir(dir);
  const env = { CREWDRAFT_CACHE: path.join(home, 'cache'), CREWDRAFT_AGENT: helper('fake-crew-claude.mjs'), CREWDRAFT_CODEX: helper('fake-codex.mjs'), FAKE_LOG: path.join(home, 'log') };
  const before = Object.fromEntries(Object.keys(env).map((k) => [k, process.env[k]]));
  Object.assign(process.env, env);
  const spec = buildSpec('food waste app for hostels');
  await writeCrew(dir, crewFiles(spec, planCrew(spec, []), []));
  const board = path.join(dir, 'crew/tasks.md');
  await writeFile(board, `${await readFile(board, 'utf8')}${tasks}\n`);
  const open = () => new Engine(dir, { budget: 20, perTurn: 1, look: async () => ({ installed: true, windows: [], models: [] }), harness: 'claude', ...options }).load();
  const engines = [];
  t.after(async () => {
    for (const e of engines) await e.close();
    for (const [k, v] of Object.entries(before)) v === undefined ? delete process.env[k] : (process.env[k] = v);
    await rm(home, { recursive: true, force: true, maxRetries: 5 });
  });
  const next = async () => {
    engines.push(await open());
    return engines.at(-1);
  };
  return { engine: await next(), next };
}
const until = async (check) => {
  for (let i = 0; i < 500; i++) {
    if (check()) return;
    await new Promise((r) => setTimeout(r, 20));
  }
  assert.fail(`waited too long for ${check}`);
};
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} is not ${b}`);

test('a stopped turn is counted for exactly what it used, also when the task is dropped', async (t) => {
  const { engine } = await real(t, '- [ ] T1 @backend Tables #slow');
  const run = engine.start('T1');
  await until(() => engine.agent('backend').now.includes('npm run build'));
  engine.stop('backend');
  await run;
  assert.equal(engine.agent('backend').ask.kind, 'stopped');
  near(engine.spent, 0.03);
  await engine.deny('backend');
  near(engine.spent, 0.03);
});

test('a turn that ends without telling is counted as its whole cap', async (t) => {
  const { engine } = await real(t, '- [ ] T1 @backend Tables #late-crash\n- [ ] T2 @frontend Page #silent-crash');
  await engine.start('T1');
  assert.equal(engine.agent('backend').ask.kind, 'failed');
  near(engine.spent, 1);
  assert.match(engine.agent('backend').feed.map((f) => f.text).join('\n'), /did not say what this turn used.*\$1\.00/);
  assert.deepEqual(engine.samples.claude, [], 'a guess is no sample for the forecast');
  // When the session goes on it reports its real total, and the guess is not added again.
  await engine.approve('backend');
  near(engine.spent, 1);
  // One that never answered did not use anything.
  await engine.start('T2');
  near(engine.spent, 1);
});

test('an agent that does not listen is still stopped, and counted', { timeout: 30_000 }, async (t) => {
  const { engine } = await real(t, '- [ ] T1 @backend Tables #slow #deaf');
  const run = engine.start('T1');
  await until(() => engine.agent('backend').now.includes('npm run build'));
  const began = Date.now();
  engine.stop('backend');
  await run;
  assert.ok(Date.now() - began < 12_000);
  near(engine.spent, 1);
});

test('a turn that was running when CrewDraft was killed is counted, and its session goes on', async (t) => {
  for (const [harness, unit, cap] of [['claude', 'usd', 1], ['codex', 'tokens', 400_000]]) {
    const reached = gate();
    let first = true;
    const { engine, again, turns } = await scriptedCrew(t, '- [ ] T1 @backend Tables', {
      backend: async ({ onEvent }) => {
        if (!first) return { cost: 1.2, tokens: 1000 };
        first = false;
        onEvent({ type: 'session', id: 'half-way' });
        reached.open();
        await new Promise(() => {});
      },
    }, { harness });
    engine.start('T1');
    await reached.opened;
    await until(() => engine.agent('backend').session === 'half-way');
    await engine.save();
    const next = await again();
    near(next.meters[unit].spent, cap);
    assert.equal(next.agent('backend').session, 'half-way');
    assert.match(next.agent('backend').ask.text, /closed while it worked/);
    // Opening it once more does not count it twice.
    await next.save();
    near((await again()).meters[unit].spent, cap);
    await next.approve('backend');
    assert.equal(turns.at(-1).session, 'half-way');
    // Claude reports the whole session, so 1.20 is 0.20 more than the guess.
    near(next.meters[unit].spent, harness === 'claude' ? 1.2 : cap + 1000);
    engine.closed = true;
    engine.agent('backend').status = 'idle';
  }
});

test('the guess goes to the tool that ran the turn, also when you open with the other one', async (t) => {
  const reached = gate();
  const { engine, again } = await scriptedCrew(t, '- [ ] T1 @backend Tables', { backend: async () => (reached.open(), new Promise(() => {})) }, { harness: 'codex' });
  engine.start('T1');
  await reached.opened;
  const next = await again({ harness: 'claude' });
  assert.equal(next.meters.tokens.spent, 400_000);
  assert.equal(next.spent, 0);
  engine.closed = true;
  engine.agent('backend').status = 'idle';
});
