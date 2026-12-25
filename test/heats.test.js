import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { locate } from '../src/harness/claude.js';
import { AgentError, runClaude, tryoutArgs } from '../src/tryout/agent.js';
import { PLAIN, planHeats, runHeats } from '../src/tryout/heats.js';
import { copyInto, loadTasks } from '../src/tryout/tasks.js';
import { fakeGitHub } from './helpers/fake-github.js';

const tasks = await loadTasks();
const cart = tasks.find((t) => t.id === 'cart-bug');
const FAKE = fileURLToPath(new URL('./helpers/fake-claude.mjs', import.meta.url));

const candidate = (name) => ({ skill: { id: `acme/kit/${name}`, name }, files: { name, sha256: name.padEnd(64, '0'), body: `Body of ${name}`, files: [{ path: 'SKILL.md', data: Buffer.from('x') }, { path: 'ref/more.md', data: Buffer.from('more') }] } });
const slots = (...names) => [{ need: 'debugging', label: 'Bug fixing', candidates: names.map(candidate) }, { need: 'deploy', label: 'Going live', candidates: [candidate('ship')] }];

/** An agent that solves the task when it has a skill. */
const solver = (options = {}) => {
  const calls = [];
  const agent = async (prompt, { cwd, skillFile, perRun }) => {
    calls.push({ prompt, skillFile, cwd, skill: skillFile ? readFileSync(skillFile, 'utf8') : null, refs: skillFile && existsSync(path.join(cwd, '.claude/skills')) });
    await new Promise((r) => setTimeout(r, 2));
    if (options.fail?.(calls.length)) throw new AgentError('rate limit reached');
    if (skillFile) await copyInto(cart, 'solution', cwd);
    return { cost: options.cost ?? 0.1, turns: 1, ms: 1, model: 'm', perRun };
  };
  return { agent, calls };
};

function setup(t, env = {}) {
  fakeGitHub(t); // Gives this test its own empty cache.
  const before = Object.fromEntries(Object.keys(env).map((k) => [k, process.env[k]]));
  Object.assign(process.env, env);
  t.after(() => {
    for (const [k, v] of Object.entries(before)) v === undefined ? delete process.env[k] : (process.env[k] = v);
  });
}

test('only needs with a task and a candidate get a heat, and plain Claude always plays', () => {
  const heats = planHeats([...slots('a', 'b'), { need: 'ui', label: 'x', candidates: [] }], tasks);
  assert.deepEqual(heats.map((h) => [h.need, h.arms.map((a) => a.name)]), [['debugging', [PLAIN, 'a', 'b']]]);
});

test('a skill that helps wins its heat', async (t) => {
  setup(t);
  const { agent, calls } = solver();
  const heats = planHeats(slots('fixer'), tasks);
  const out = await runHeats(heats, { rounds: 4, budget: 50, agent });
  assert.equal(out.done, 8);
  assert.equal(out.results[0].winner.name, 'fixer');
  assert.equal(out.results[0].rivals[0].verdict, 'drafted');
  const skilled = calls.find((c) => c.skill);
  assert.match(skilled.skill, /Body of fixer/);
  assert.ok(skilled.refs, 'the skill files are in the workspace');
  assert.ok(!skilled.skillFile.startsWith(skilled.cwd + path.sep), 'the agent cannot edit the skill text');
  assert.ok(calls.every((c) => c.prompt === cart.prompt), 'both sides get the same prompt');
});

test('results are reused, so a second tryout costs nothing', async (t) => {
  setup(t);
  await runHeats(planHeats(slots('fixer'), tasks), { rounds: 4, budget: 50, agent: solver().agent });
  const again = solver();
  const out = await runHeats(planHeats(slots('fixer', 'new'), tasks), { rounds: 4, budget: 50, agent: again.agent });
  assert.equal(out.saved, 8);
  assert.equal(again.calls.length, 4, 'only the new skill ran');
});

test('never starts a run that might not fit in the budget', async (t) => {
  setup(t);
  for (const [budget, perRun, cost] of [[1, 0.5, 0.5], [1, 0.3, 0.05], [0.4, 0.5, 0.1], [2, 0.5, 0.2]]) {
    const { agent } = solver({ cost });
    const events = [];
    const out = await runHeats(planHeats(slots(`s${budget}${perRun}`), tasks), { rounds: 30, budget, perRun, parallel: 3, agent, model: `m${budget}${perRun}`, onEvent: (e) => events.push(e) });
    assert.ok(out.spent <= budget + 1e-9, `spent ${out.spent} of ${budget}`);
    assert.equal(out.stopped.why, 'budget');
    assert.ok(out.spent > budget - perRun - cost - 1e-9, `left too much unused: ${out.spent} of ${budget}`);
    assert.equal(events.at(-1).type, 'end');
  }
});

test('a small budget finishes the first job instead of starting them all', async (t) => {
  setup(t);
  const two = [...slots('fixer').slice(0, 1), { need: 'testing', label: 'Tests', candidates: [candidate('tests')] }];
  const agent = async (prompt, { cwd, skillFile }) => {
    if (skillFile && prompt === cart.prompt) await copyInto(cart, 'solution', cwd);
    return { cost: 0.1, turns: 1, ms: 1, model: 'm' };
  };
  // Room for about 11 of the 20 runs.
  const out = await runHeats(planHeats(two, tasks), { rounds: 5, budget: 1.2, perRun: 0.2, parallel: 3, agent });
  assert.equal(out.stopped.why, 'budget');
  assert.equal(out.results[0].rivals[0].verdict, 'drafted');
  assert.equal(out.results[1].rivals[0].verdict, 'unsure');
});

test('a rate limit stops the tryout, keeps results, and the next try continues', async (t) => {
  setup(t);
  const first = await runHeats(planHeats(slots('fixer'), tasks), { rounds: 4, budget: 50, parallel: 1, agent: solver({ fail: (n) => n === 4 }).agent });
  assert.equal(first.stopped.why, 'agent');
  assert.match(first.stopped.message, /rate limit/);
  assert.equal(first.done, 3);
  const second = await runHeats(planHeats(slots('fixer'), tasks), { rounds: 4, budget: 50, agent: solver().agent });
  assert.equal(second.saved, 3);
  assert.equal(second.done, 5);
  assert.equal(second.stopped, null);
});

test('cancelling stops new runs', async (t) => {
  setup(t);
  const stop = new AbortController();
  const out = await runHeats(planHeats(slots('fixer'), tasks), { rounds: 10, budget: 50, parallel: 2, signal: stop.signal, agent: solver().agent, onEvent: (e) => e.type === 'done' && e.done === 2 && stop.abort() });
  assert.equal(out.stopped.why, 'cancelled');
  assert.ok(out.done <= 4);
});

test('leaves no temporary folders behind', async (t) => {
  setup(t);
  const count = async () => (await readdir(tmpdir())).filter((f) => f.startsWith('crewdraft-run-')).length;
  const before = await count();
  await runHeats(planHeats(slots('fixer'), tasks), { rounds: 2, budget: 50, agent: solver().agent });
  assert.equal(await count(), before);
});

test('runs the real program flags end to end', async (t) => {
  const log = path.join(tmpdir(), `fake-${process.pid}.log`);
  setup(t, { CREWDRAFT_AGENT: FAKE, FAKE_SOLUTION: path.join(cart.dir, 'solution'), FAKE_LOG: log });
  const out = await runHeats(planHeats(slots('fixer'), tasks), { rounds: 4, budget: 50, model: 'sonnet' });
  assert.equal(out.results[0].winner.name, 'fixer');
  assert.equal(out.results[0].rivals[0].reason, 'passed 80% more checks, 20% more expensive');
  const calls = readFileSync(log, 'utf8').trim().split('\n').map(JSON.parse);
  assert.equal(calls.length, 8);
  assert.ok(calls.every((c) => c.args.includes('--restricted') && c.args.includes('sonnet') && c.prompt === cart.prompt));
  assert.equal(calls.filter((c) => c.skill).length, 4);
});

test('tells problems apart: signed out, crashed, over budget, too slow, not installed', async (t) => {
  setup(t, { CREWDRAFT_AGENT: FAKE, FAKE_MODE: 'signed-out' });
  const go = (options) => runClaude('hi', { cwd: tmpdir(), perRun: 0.5, ...options });
  await assert.rejects(go(), (e) => e instanceof AgentError && /Not signed in/.test(e.message));
  process.env.FAKE_MODE = 'crash';
  await assert.rejects(go(), /Segmentation fault/);
  process.env.FAKE_MODE = 'old';
  await assert.rejects(go(), /too old for this\. Update it with: claude update/);
  process.env.FAKE_MODE = 'over-budget';
  assert.deepEqual((({ cost, note }) => ({ cost, note }))(await go()), { cost: 0.5, note: 'hit the cost cap' });
  process.env.FAKE_MODE = 'hang';
  assert.equal((await go({ timeout: 700 })).note, 'ran out of time');
  const stop = new AbortController();
  setTimeout(() => stop.abort(), 400);
  await assert.rejects(go({ signal: stop.signal }), /stopped/);
  delete process.env.CREWDRAFT_AGENT;
  const PATH = process.env.PATH;
  process.env.PATH = path.join(tmpdir(), 'nowhere');
  try {
    await assert.rejects(go(), /not installed/);
  } finally {
    process.env.PATH = PATH;
  }
});

test('the agent gets no shell and no web access', () => {
  const args = tryoutArgs({ perRun: 0.5 });
  const tools = args[args.indexOf('--tools') + 1].split(',');
  assert.ok(!tools.some((x) => /Bash|Web|Agent|PowerShell/.test(x)));
  assert.equal(locate({ CREWDRAFT_AGENT: 'x.mjs' }).before[0], 'x.mjs');
});
