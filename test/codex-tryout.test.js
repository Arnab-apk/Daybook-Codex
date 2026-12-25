import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeCard, parseCard } from '../src/card.js';
import { describePick } from '../src/flow.js';
import { buildSpec } from '../src/spec.js';
import { AgentError, tryoutArgs } from '../src/tryout/agent.js';
import { runCodex, RULES } from '../src/tryout/codex.js';
import { NAMES } from '../src/tryout/files.js';
import { planHeats, preview, results, runHeats } from '../src/tryout/heats.js';
import { RUNNERS } from '../src/tryout/runners.js';
import { savedRuns, saveRun } from '../src/tryout/store.js';
import { loadTasks } from '../src/tryout/tasks.js';
import { Race } from '../src/tui/race.js';
import { cli } from './helpers/cli.js';
import { openApp } from './helpers/screen.js';

const tasks = await loadTasks();
const cart = tasks.find((x) => x.id === 'cart-bug');
const FAKE = fileURLToPath(new URL('./helpers/fake-codex.mjs', import.meta.url));
const candidate = (name) => ({ skill: { id: `acme/kit/${name}`, name }, files: { name, sha256: name.padEnd(64, '0'), body: `Body of ${name}`, files: [{ path: 'SKILL.md', data: Buffer.from('x') }] } });
const slots = (...names) => [{ need: 'debugging', label: 'Bug fixing', candidates: names.map(candidate) }];

async function setup(t, env = {}) {
  const home = await mkdtemp(path.join(tmpdir(), 'crewdraft-cx-'));
  const all = { CREWDRAFT_CACHE: path.join(home, 'cache'), CREWDRAFT_CODEX: FAKE, FAKE_LOG: path.join(home, 'log'), FAKE_CODEX_MODE: '', FAKE_SOLUTION: path.join(cart.dir, 'solution'), ...env };
  const before = Object.fromEntries(Object.keys(all).map((k) => [k, process.env[k]]));
  Object.assign(process.env, all);
  t.after(async () => {
    for (const [k, v] of Object.entries(before)) v === undefined ? delete process.env[k] : (process.env[k] = v);
    await rm(home, { recursive: true, force: true, maxRetries: 5 });
  });
  const cwd = path.join(home, 'place/work');
  await mkdir(cwd, { recursive: true });
  return { home, cwd, log: async () => (existsSync(all.FAKE_LOG) ? (await readFile(all.FAKE_LOG, 'utf8')).trim().split('\n').map(JSON.parse) : []) };
}

test('a skill is tested on Codex against plain Codex, and only counted in tokens', async (t) => {
  const { log } = await setup(t);
  const heats = planHeats(slots('fixer'), tasks, 'codex');
  assert.deepEqual(heats[0].arms.map((a) => a.name), ['plain Codex', 'fixer']);
  const out = await runHeats(heats, { rounds: 4, budget: 1_000_000 });
  assert.equal(out.stopped, null, out.stopped?.message);
  assert.deepEqual([out.harness, out.unit, out.done], ['codex', 'tokens', 8]);
  assert.equal(out.spent, 4 * 1500 + 4 * 1900);
  const [row] = out.results;
  assert.equal(row.winner.name, 'fixer');
  assert.match(row.winner.reason, /^passed \d+% more checks, 27% more tokens$/);
  assert.equal(row.winner.meanTokens, 1900);
  assert.equal(row.winner.meanCostUsd, null, 'no price is made up');
  assert.equal(row.winner.evidence.unit, 'tokens');
  assert.equal(row.baseline.usage.cached, 4 * 3000);

  const calls = (await log()).filter((l) => l.codex);
  assert.equal(calls.length, 8);
  for (const { options, prompt, args } of calls) {
    assert.equal(prompt, cart.prompt, 'both sides get the same prompt');
    assert.deepEqual(options.dynamicTools.map((x) => x.name), NAMES);
    assert.deepEqual(options.environments, []);
    assert.equal(options.sandbox, 'read-only');
    assert.equal(options.approvalPolicy, 'never');
    assert.equal(options.isolatedDynamicTools, true);
    assert.equal(options.ephemeral, true);
    assert.match(args.join(' '), /--disable hooks/);
    assert.doesNotMatch(JSON.stringify([args, { ...options, developerInstructions: '' }]), /danger|full-access|bypass/i);
  }
  assert.equal(new Set(calls.map((c) => c.options.baseInstructions)).size, 1);
  assert.equal(calls.filter((c) => /Body of fixer/.test(c.options.developerInstructions)).length, 4);

  // The second time it costs nothing.
  const again = await runHeats(planHeats(slots('fixer'), tasks, 'codex'), { rounds: 4, budget: 1_000_000 });
  assert.deepEqual([again.saved, again.done, again.spent], [8, 0, 0]);
  assert.equal(again.results[0].winner.name, 'fixer');
});

test('Codex and Claude Code get the same five tools', () => {
  const args = tryoutArgs({ perRun: 1 });
  assert.deepEqual(args[args.indexOf('--tools') + 1].split(',').sort(), [...NAMES].sort());
  assert.ok(!NAMES.some((n) => /bash|shell|exec|web|fetch/i.test(n)));
});

test('a Codex that cannot be limited is refused before anything is sent to a model', async (t) => {
  const { cwd, log } = await setup(t, { FAKE_CODEX_MODE: 'old' });
  await assert.rejects(runCodex('x', { cwd, perRun: 1000 }), (e) => e instanceof AgentError && /cannot be limited to file tools.*Update it/.test(e.message));
  assert.deepEqual(await log(), []);
  const out = await runHeats(planHeats(slots('fixer'), tasks, 'codex'), { rounds: 4 });
  assert.equal(out.stopped.why, 'agent');
  assert.equal(out.results[0].rivals[0].verdict, 'unsure');
});

test('the agent cannot leave its folder or find another tool', async (t) => {
  const { cwd, log, home } = await setup(t, { FAKE_CODEX_MODE: 'escape', FAKE_SOLUTION: '' });
  await writeFile(path.join(cwd, 'x'), 'x');
  await runCodex('x', { cwd, perRun: 100_000 });
  const { seen } = (await log()).find((l) => l.seen);
  assert.equal(seen[0].contentItems[0].text, 'x');
  assert.deepEqual(seen.slice(1, 4).map((s) => s.success), [false, false, false]);
  assert.match(seen[1].contentItems[0].text, /outside the project folder/);
  assert.match(seen[3].contentItems[0].text, /no tool called Bash/);
  assert.deepEqual(seen[4], {}, 'a tool from elsewhere gets an error');
  assert.deepEqual(await readdir(path.join(home, 'place')), ['work']);
});

test('tells problems apart: too much, too slow, stopped, signed out, crashed, missing', async (t) => {
  const { cwd } = await setup(t);
  const run = (mode, options = {}) => {
    process.env.FAKE_CODEX_MODE = mode;
    return runCodex('x', { cwd, perRun: 50_000, ...options });
  };
  const hungry = await run('hungry');
  assert.equal(hungry.note, 'hit the token cap');
  assert.ok(hungry.tokens > 50_000, 'what it really used is counted');
  assert.equal((await run('hang', { timeout: 700 })).note, 'ran out of time');
  const stop = new AbortController();
  setTimeout(() => stop.abort(), 300);
  await assert.rejects(run('hang', { signal: stop.signal }), /stopped/);
  await assert.rejects(run('', { signal: AbortSignal.abort() }), /stopped/);
  await assert.rejects(run('signed-out'), (e) => e instanceof AgentError && /401/.test(e.message));
  await assert.rejects(run('crash'), AgentError);
  process.env.CREWDRAFT_CODEX = '';
  const PATH = process.env.PATH;
  process.env.PATH = '';
  await assert.rejects(run(''), /not installed/);
  process.env.PATH = PATH;
});

test('the token budget is never passed by starting one run too many', async (t) => {
  await setup(t);
  for (const [budget, perRun, tokens] of [[1_000_000, 400_000, 400_000], [500_000, 100_000, 30_000], [50_000, 100_000, 1000]]) {
    const agent = async () => ({ cost: 0, tokens, turns: 1, ms: 1, model: 'm' });
    const out = await runHeats(planHeats(slots(`s${budget}`), tasks, 'codex'), { rounds: 20, budget, perRun, parallel: 3, agent });
    assert.ok(out.spent <= budget, `${out.spent} of ${budget}`);
    assert.equal(out.stopped.why, 'budget');
  }
});

test('results are kept apart by harness, model, task version, skill and cap', async (t) => {
  const { home } = await setup(t);
  const base = { harness: 'codex', rules: RULES, model: 'a', perRun: 100_000, task: { id: 'form', version: '1' }, sha256: 's1', name: 'x' };
  await saveRun(base, { score: 1, model: 'm', rules: RULES });
  assert.equal((await savedRuns(base)).length, 1);
  for (const other of [{ harness: 'claude' }, { model: 'b' }, { task: { id: 'form', version: '2' } }, { task: { id: 'other', version: '1' } }, { sha256: 's2' }, { sha256: undefined }, { perRun: 200_000 }, { rules: 'other limits' }]) {
    assert.deepEqual(await savedRuns({ ...base, ...other }), [], JSON.stringify(other));
  }
  // Another model behind the same name, or another effort, starts anew.
  await saveRun(base, { score: 1, model: 'm', effort: 'high', rules: RULES });
  assert.deepEqual((await savedRuns(base)).map((r) => r.effort), ['high']);
  await saveRun(base, { score: 1, model: 'n', effort: 'high', rules: RULES });
  assert.deepEqual((await savedRuns(base)).map((r) => r.model), ['n']);

  // Claude Code results from before this version are still found.
  const key = createHash('sha256').update([2, 'plain', 'form', '1', 0.5, 'sonnet'].join('\n')).digest('hex').slice(0, 32);
  await writeFile(path.join(home, 'cache/results', `${key}.json`), JSON.stringify({ runs: [{ score: 1, cost: 0.1, model: 'm', at: new Date().toISOString() }] }));
  assert.equal((await savedRuns({ harness: 'claude', rules: RUNNERS.claude.rules, model: 'sonnet', perRun: 0.5, task: base.task })).length, 1);
});

test('unlike runs are never compared', async (t) => {
  await setup(t);
  const run = (more) => ({ score: 1, cost: 0, tokens: 100, model: 'm', harness: 'codex', rules: RULES, effort: null, ...more });
  const heat = (plain, skill) => ({ harness: 'codex', need: 'ui', task: { id: 'form', version: '1' }, arms: [{ plain: true, name: 'plain Codex', runs: Array.from({ length: 5 }, () => run({ score: 0, ...plain })) }, { name: 'x', runs: Array.from({ length: 5 }, () => run(skill)) }] });
  assert.equal(results([heat({}, {})])[0].winner.name, 'x');
  for (const [other, words] of [[{ harness: 'claude' }, /different tools/], [{ rules: 'with a shell' }, /tool limits/], [{ model: 'n' }, /different models/], [{ effort: 'high' }, /thinking effort/]]) {
    const [row] = results([heat({}, other)]);
    assert.equal(row.winner, null);
    assert.equal(row.rivals[0].verdict, 'unsure');
    assert.match(row.rivals[0].reason, words);
  }
  const mixed = [...planHeats(slots('a'), tasks, 'codex'), ...planHeats(slots('a'), tasks, 'claude')];
  await assert.rejects(runHeats(mixed, { rounds: 4 }), /one harness/);
  await assert.rejects(preview(mixed), /one harness/);
});

test('a run does not count when the starting files are not the same', async (t) => {
  await setup(t);
  const heats = planHeats(slots('fixer'), [{ ...cart, starter: 'something else' }], 'codex');
  let calls = 0;
  const out = await runHeats(heats, { rounds: 4, agent: async () => calls++ });
  assert.equal(calls, 0);
  assert.equal(out.stopped.why, 'error');
  assert.match(out.stopped.message, /starting files of cart-bug were changed/);
});

test('the preview names its unit', async (t) => {
  await setup(t);
  const plan = await preview(planHeats(slots('a', 'b'), tasks, 'codex'), { rounds: 5 });
  assert.deepEqual(plan, { harness: 'codex', model: undefined, rounds: 5, saved: 0, remaining: 15, perRunTokens: 100_000, fullCapTokens: 1_500_000, budgetTokens: 2_000_000, fitsAtCap: true, canStart: true, tasks: plan.tasks });
  const usd = await preview(planHeats(slots('a', 'b'), tasks), { rounds: 5 });
  assert.deepEqual([usd.harness, usd.fullCapUsd, usd.budgetUsd, usd.fullCapTokens], ['claude', 7.5, 5, undefined]);
});

test('the command: which tool, which budget, and a yes first', async () => {
  const env = { CREWDRAFT_CATALOG: 'none', CREWDRAFT_CODEX: FAKE };
  const plan = await cli(['tryout', 'photo app', '--agent', 'codex', '--token-budget', '1.5M', '--plan', '--json'], { env });
  assert.equal(plan.code, 0, plan.err);
  assert.deepEqual([plan.json().harness, plan.json().budgetTokens, plan.json().model, plan.json().budgetUsd], ['codex', 1_500_000, null, undefined]);
  for (const [args, words] of [
    [['tryout', 'photo app', '--agent', 'codex', '--budget', '9', '--plan'], /Codex counts tokens, not dollars/],
    [['tryout', 'photo app', '--token-budget', 'lots', '--plan'], /--token-budget must be/],
    [['tryout', 'photo app', '--agent', 'gemini', '--plan'], /--agent must be one of/],
  ]) {
    const run = await cli(args, { env });
    assert.notEqual(run.code, 0);
    assert.match(run.err, words);
  }
});

test('a crew card says what its results are about', () => {
  const spec = buildSpec('photo app');
  const pick = { need: 'ui', skill: null, verdict: 'benched', scoreGap: 0, costGap: -0.2, runs: 5 };
  assert.equal(makeCard(spec, [pick]).harness, undefined, 'cards for Claude look as before');
  assert.equal(parseCard(JSON.stringify(makeCard(spec, [pick]))).harness, 'claude');
  assert.equal(parseCard(JSON.stringify(makeCard(spec, [pick], { harness: 'codex' }))).harness, 'codex');
  assert.throws(() => parseCard(JSON.stringify({ ...makeCard(spec, [pick]), harness: 'rm -rf' })), /unknown harness/);
  assert.equal(describePick(pick, 'codex'), 'no clear difference from plain Codex');
  assert.equal(describePick({ ...pick, verdict: 'drafted' }, 'codex'), 'same average score, 20% fewer tokens');
  assert.equal(describePick({ ...pick, verdict: 'drafted' }), 'same average score, 20% cheaper');
});

test('on screen: Tab tests on Codex, with its own limit', async (t) => {
  const { app, type, until, screen } = openApp(t);
  const started = [];
  const choice = (harness, model, budget) => {
    const heats = [{ harness, need: 'ui', label: 'Screens', task: { id: 'x', title: 'Build a page' }, arms: [{ name: RUNNERS[harness].plain, plain: true, runs: [] }, { name: 'look', id: 'look', runs: [] }] }];
    return { harness, heats, model, budget, run: async (o) => {
      started.push([harness, o.budget]);
      for (const arm of heats[0].arms) arm.runs = Array.from({ length: 5 }, () => ({ score: 1, cost: 0, tokens: 45_000, passed: 1, total: 1 }));
      return { harness, stopped: null, spent: 450_000, results: results(heats) };
    } };
  };
  const done = app.open(new Race({ rounds: 5, choices: [choice('claude', 'sonnet', 5), choice('codex', null, 2_000_000)] }));
  await until('on Claude Code, with sonnet');
  await until('$5.00, it stops');
  type('+');
  await until('$6.00');
  type('\t');
  await until('races plain Codex');
  await until('up to 10 on Codex');
  await until('2M tokens, it stops');
  type('+');
  await until('2.5M tokens');
  await new Promise((r) => setTimeout(r, 450));
  type('\r');
  await until('BENCHED');
  await until('100%  45k');
  assert.ok(!screen().includes('$'));
  assert.deepEqual(started, [['codex', 2_500_000]]);
  type('\r');
  assert.equal((await done).harness, 'codex');
});
