import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Engine } from '../src/crew/engine.js';
import { autoEffort } from '../src/crew/policy.js';
import { pace, Speeds } from '../src/crew/speed.js';
import { crewFiles, planCrew, writeCrew } from '../src/draft.js';
import { modelName, sortLevels } from '../src/harness/index.js';
import * as opencode from '../src/harness/opencode.js';
import { buildSpec } from '../src/spec.js';
import { Accounts } from '../src/tui/accounts.js';
import { Runner } from '../src/tui/runner.js';
import { openApp } from './helpers/screen.js';

const helper = (name) => fileURLToPath(new URL(`./helpers/${name}`, import.meta.url));

async function setup(t, tasks, options = {}) {
  const dir = await mkdtemp(path.join(tmpdir(), 'crewdraft-opencode-'));
  const env = { CREWDRAFT_CACHE: path.join(dir, 'cache'), CREWDRAFT_AGENT: helper('nothing.mjs'), CREWDRAFT_CODEX: helper('nothing.mjs'), CREWDRAFT_OPENCODE: helper('fake-opencode.mjs'), FAKE_LOG: path.join(dir, 'cache/log') };
  const before = Object.fromEntries(Object.keys(env).map((k) => [k, process.env[k]]));
  Object.assign(process.env, env);
  await mkdir(env.CREWDRAFT_CACHE);
  const spec = buildSpec('food waste app for hostels');
  await writeCrew(dir, crewFiles(spec, planCrew(spec, [{ need: 'ui', skill: { name: 'look' } }]), []));
  await writeFile(path.join(dir, 'crew/tasks.md'), `${await readFile(path.join(dir, 'crew/tasks.md'), 'utf8')}${tasks}\n`);
  const engine = await new Engine(dir, { budget: 20, harness: 'opencode', model: 'nvidia/big-1', ...options }).load();
  t.after(async () => {
    await engine.close();
    for (const [k, v] of Object.entries(before)) v === undefined ? delete process.env[k] : (process.env[k] = v);
    await rm(dir, { recursive: true, force: true, maxRetries: 5 });
  });
  return { dir, engine, status: (id) => engine.tasks.find((x) => x.id === id).status, log: async () => (await readFile(env.FAKE_LOG, 'utf8')).trim().split('\n').map(JSON.parse) };
}

test('OpenCode does a task with its role, its skills, its model and its level', async (t) => {
  const { engine, status, log } = await setup(t, '- [ ] T1 @frontend Page');
  engine.assign('frontend', { harness: 'opencode', model: 'nvidia/big-1', effort: 'high' });
  await engine.start('T1');
  assert.equal(status('T1'), 'done');
  const [{ args, prompt, config }] = await log();
  assert.deepEqual(args, ['run', '--format', 'json', '--agent', 'crewdraft', '--title', 'CrewDraft', '--model', 'nvidia/big-1', '--variant', 'high']);
  assert.match(prompt, /- \.claude\/skills\/look\/SKILL\.md[\s\S]*Do task T1/);
  assert.ok(path.isAbsolute(config.instructions[0]) && config.instructions[0].endsWith(path.join('agents', 'crew-frontend.md')));
  const agent = engine.agent('frontend');
  assert.equal(agent.usedModel, 'nvidia/big-1');
  assert.equal(agent.feed.at(-1).text, 'it works');
  assert.ok(agent.feed.some((f) => f.text === 'writes src/opencode.js'));
  // Two answers of 600 fresh, 400 written and 100 thought.
  assert.equal(engine.meters.tokens.spent, 2200);
  assert.deepEqual(agent.usage.opencode, { fresh: 1200, cached: 600, writes: 0, output: 1000, measured: 1, missing: 0, input: 1800, hitRate: 600 / 1800 });
  // 500 tokens in 5 seconds.
  assert.equal(Math.round(engine.speeds.of('opencode', 'nvidia/big-1')), 100);
  assert.equal(Math.round(new Speeds().of('opencode', 'nvidia/big-1')), 100, 'remembered for the next crew');
});

test('a question, an answer, and the same session goes on', async (t) => {
  const { engine, status, log } = await setup(t, '- [ ] T1 @frontend Page #ask');
  await engine.start('T1');
  assert.equal(engine.agent('frontend').ask.text, 'Which colour?');
  await engine.message('frontend', 'blue');
  assert.equal(status('T1'), 'done');
  const [first, second] = await log();
  assert.equal(first.args.includes('--session'), false);
  assert.match(second.args[second.args.indexOf('--session') + 1], /^ses_/);
  assert.doesNotMatch(second.prompt, /SKILL\.md/, 'it knows its skills by now');
});

test('a yes allows exactly that command, and a line with more parts has to go to the real session', async (t) => {
  const { engine, status, log } = await setup(t, '- [ ] T1 @shipper Publish #danger\n- [ ] T2 @frontend Publish #danger-many');
  await engine.start('T1');
  assert.deepEqual([engine.agent('shipper').ask.kind, engine.agent('shipper').ask.text], ['permission', 'runs npm publish']);
  await engine.approve('shipper');
  assert.equal(status('T1'), 'done');
  const { bash } = (await log()).at(-1).config.agent.crewdraft.permission;
  assert.equal(bash['npm publish'], 'allow');
  assert.equal(Object.keys(bash).at(-1), 'npm publish');
  await engine.start('T2');
  assert.equal(engine.agent('frontend').ask.text, 'runs npm test && npm publish');
  assert.deepEqual(engine.agent('frontend').ask.rules, [null]);
});

test('what OpenCode may do by itself is short, and never code from the command line', () => {
  const auto = opencode.rules('auto');
  const verdict = (rules, what) => Object.entries(rules).reduce((v, [p, to]) => (new RegExp(`^${p.replace(/[.+^${}()|[\]\\]/g, '\\$&').replaceAll('*', '.*')}$`).test(what) ? to : v), 'ask');
  for (const ok of ['npm test', 'npm run build', 'node index.js', 'git status', 'ls src']) assert.equal(verdict(auto.bash, ok), 'allow', ok);
  for (const no of ['rm -rf /', 'curl x', 'git push', 'npm publish', 'node -e "x"', 'python -c "x"', 'npm install -g x', 'npx x', 'sudo ls', 'echo x']) assert.equal(verdict(auto.bash, no), 'ask', no);
  assert.deepEqual([auto.external_directory, auto.task, auto['*'], auto.read['*.env']], ['ask', 'deny', 'ask', 'ask']);
  assert.deepEqual(opencode.rules('acceptEdits').bash, { '*': 'ask' });
  assert.deepEqual(opencode.rules('manual').edit, { '*': 'ask' });
  for (const command of ['npm test; id', 'npm test > ~/.bashrc', 'ls *', 'a\nb', 'x $(id)', 'x `id`', 'x\u202ey']) assert.equal(opencode.readAsk({ tool: 'bash', state: { input: { command } } }, '/p').rule, null, command);
  assert.equal(opencode.readAsk({ tool: 'edit', state: { input: { filePath: '/etc/passwd' } } }, '/p').rule, null);
});

test('no key, a used-up limit, a crash and a stop each say what happened', async (t) => {
  const { engine } = await setup(t, '- [ ] T1 @frontend A #no-key\n- [ ] T2 @backend B #limit\n- [ ] T3 @tester C #crash\n- [ ] T4 @shipper D #slow');
  await Promise.all(['T1', 'T2', 'T3'].map((id) => engine.start(id)));
  assert.equal(engine.agent('frontend').ask.kind, 'signin');
  assert.equal(engine.agent('backend').ask.kind, 'limit');
  assert.deepEqual([engine.agent('tester').ask.kind, /out of cheese/.test(engine.agent('tester').ask.text)], ['failed', true]);
  const slow = engine.start('T4');
  for (let i = 0; i < 200 && !engine.agent('shipper').session; i++) await new Promise((r) => setTimeout(r, 20));
  engine.stop('shipper');
  await slow;
  assert.equal(engine.agent('shipper').ask.kind, 'stopped');
});

test('one turn cannot use more than its cap, in tokens or in dollars, and both limits count', async (t) => {
  const { engine } = await setup(t, '- [ ] T1 @frontend A #hungry\n- [ ] T2 @backend B #pricey\n- [ ] T3 @tester C #cents', { budget: 1.01 });
  await engine.start('T1');
  assert.equal(engine.agent('frontend').ask.kind, 'budget');
  engine.setLimit('tokens', 100_000_000);
  await engine.start('T3');
  assert.ok(Math.abs(engine.meters.usd.spent - 0.02) < 1e-9);
  await engine.start('T2');
  assert.match(engine.agent('backend').ask.text, /cost limit/);
  assert.match(engine.refusal(engine.agent('backend')), /could pass your \$1\.01 limit/);
  assert.equal(engine.refusal(engine.agent('frontend')), null, 'a free model may go on');
});

test('the models come from OpenCode: with a price, without the ones that cannot use tools', async (t) => {
  await setup(t, '');
  const found = await opencode.look();
  assert.deepEqual(found.models.map((m) => m.id), ['nvidia/big-1', 'mine/custom', 'ollama/qwen', 'opencode/tiny-free']);
  assert.deepEqual(found.models.map((m) => m.about), ['nvidia, $0.5/$2 per million tokens, reads 200k', 'mine, price not listed, reads 200k', 'ollama, on this computer, reads 200k', 'opencode, free, reads 200k']);
  assert.deepEqual(found.models[0].efforts, ['low', 'medium', 'high']);
  assert.deepEqual([found.signedIn, found.note], [true, '4 models, 2 free']);
  assert.equal(modelName('openrouter/qwen/qwen4-coder:free'), 'Qwen4 Coder');
  for (const bad of ['--auto', 'a b/c', 'x', '../../x', 'a/$(id)', 'a/b;c', '-a/b']) assert.equal(opencode.isModel(bad), false, bad);
});

test('auto quality starts low on easy work, high on hard work, and goes up after a failed check', async (t) => {
  const levels = ['low', 'medium', 'high', 'xhigh', 'max'];
  const task = (title, after = []) => ({ title, after });
  assert.equal(autoEffort(levels, task('Fix a typo in the readme')), 'low');
  assert.equal(autoEffort(levels, task('Build the booking page')), 'medium');
  assert.equal(autoEffort(levels, task('Build index.html, styles.css and src/app.js: add flatmates, show names as plain text')), 'medium', 'a detail does not make it small');
  assert.equal(autoEffort(levels, task('Write README.md and put the page online')), 'low');
  assert.equal(autoEffort(levels, task('Add login and payments')), 'high');
  assert.equal(autoEffort(levels, null), 'high', 'the plan');
  assert.equal(autoEffort(levels, task('Build the booking page'), 2), 'xhigh');
  assert.equal(autoEffort(levels, task('Add login'), 9), 'max');
  assert.equal(autoEffort(['low', 'high'], task('Build a page')), 'low');
  assert.equal(autoEffort([], task('x')), null);
  assert.deepEqual(sortLevels(['max', 'low', 'odd', 'high']), ['low', 'high', 'max']);

  const { engine, log } = await setup(t, '- [ ] T1 @frontend Fix a typo\n- [ ] T2 @backend Add login');
  await engine.survey({ force: true });
  for (const id of ['frontend', 'backend']) engine.assign(id, { harness: 'opencode', model: 'nvidia/big-1', effort: 'auto' });
  await engine.start('T1');
  await engine.start('T2');
  assert.deepEqual((await log()).map((l) => l.args.at(-1)), ['low', 'high']);
});

test('the chooser shows levels, speed and a search', async (t) => {
  const { engine } = await setup(t, '');
  engine.speeds.add('opencode', 'nvidia/big-1', { tokens: 610, seconds: 10 });
  const { app, type, until, screen } = openApp(t, { width: 110, height: 32 });
  const chosen = app.open(new Runner(engine, engine.agent('frontend')));
  await until('medium');
  assert.match(screen(), /Big 1 .*61 tok\/s/);
  assert.match(screen(), /QUALITY {3}default {2}auto {2}low {2}medium {2}high/);
  type('\x1b[C');
  await until('one up after a failed check');
  for (const ch of '/tiny') type(ch);
  await until(() => !screen().includes('Big 1'));
  type('\r');
  type('\r');
  assert.deepEqual(await chosen, { harness: 'opencode', model: 'opencode/tiny-free', effort: 'auto', everyone: false });
  assert.deepEqual([pace(null), pace(4.26), pace(61.4)], ['', '4.3 tok/s', '61 tok/s']);
});

test('accounts: OpenCode is ready with free models, and takes more keys', async (t) => {
  const { app, type, until } = openApp(t, { width: 100, height: 30 });
  let keys = 0;
  const model = { id: 'a/b' };
  const look = async (id) => (id === 'opencode' ? { installed: true, signedIn: true, windows: [], models: Array(12 + keys).fill(model), note: `${12 + keys} models, 12 free` } : { installed: false, signedIn: false, windows: [], models: [] });
  const accounts = new Accounts({ look, connect: async () => void (keys += 5), git: () => true });
  app.open(accounts);
  await until('12 models, 12 free');
  type('\x1b[A');
  await until('add a key');
  type('\r');
  await until('5 new models');
});
