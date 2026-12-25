import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { clockTime, count, Engine } from '../src/crew/engine.js';
import { crewFiles, planCrew, writeCrew } from '../src/draft.js';
import * as claude from '../src/harness/claude.js';
import * as codex from '../src/harness/codex.js';
import { modelName } from '../src/harness/index.js';
import { line } from '../src/harness/process.js';
import { cli } from './helpers/cli.js';
import { buildSpec } from '../src/spec.js';

const helper = (name) => fileURLToPath(new URL(`./helpers/${name}`, import.meta.url));

async function crew(t, tasks, options = {}, env = {}) {
  const dir = await mkdtemp(path.join(tmpdir(), 'crewdraft-harness-'));
  const all = { CREWDRAFT_CACHE: path.join(dir, 'cache'), CREWDRAFT_AGENT: helper('fake-crew-claude.mjs'), CREWDRAFT_CODEX: helper('fake-codex.mjs'), FAKE_LOG: path.join(dir, 'cache/log'), ...env };
  const before = Object.fromEntries(Object.keys(all).map((k) => [k, process.env[k]]));
  Object.assign(process.env, all);
  await mkdir(all.CREWDRAFT_CACHE);
  const spec = buildSpec('food waste app for hostels');
  await writeCrew(dir, crewFiles(spec, planCrew(spec, [{ need: 'ui', skill: { name: 'look' } }]), []));
  await writeFile(path.join(dir, 'crew/tasks.md'), `${await readFile(path.join(dir, 'crew/tasks.md'), 'utf8')}${tasks}\n`);
  const none = async () => ({ installed: true, windows: [], models: [] });
  const engine = await new Engine(dir, { budget: 20, harness: 'codex', look: none, ...options }).load();
  t.after(async () => {
    await engine.close();
    for (const [k, v] of Object.entries(before)) v === undefined ? delete process.env[k] : (process.env[k] = v);
    await rm(dir, { recursive: true, force: true, maxRetries: 5 });
  });
  const until = async (check, what) => {
    for (let i = 0; i < 400; i++) {
      if (check()) return;
      await new Promise((r) => setTimeout(r, 20));
    }
    assert.fail(`waited too long for: ${what}. ${JSON.stringify(engine.agents.map((a) => [a.id, a.harness, a.status, a.ask]))} ${engine.notice?.text}`);
  };
  return { dir, engine, until, again: (o = {}) => new Engine(dir, { look: none, ...o }).load(), status: (id) => engine.tasks.find((x) => x.id === id).status, log: async () => (await readFile(all.FAKE_LOG, 'utf8')).trim().split('\n').map(JSON.parse) };
}

test('Codex does a task with its role, its skills and the model it was given', async (t) => {
  const { engine, status, log } = await crew(t, '- [ ] T1 @frontend Page');
  engine.assign('frontend', { harness: 'codex', model: 'gpt-9-mini' });
  await engine.start('T1');
  assert.equal(status('T1'), 'done');
  const agent = engine.agent('frontend');
  assert.equal(agent.usedModel, 'gpt-9-mini');
  assert.deepEqual(agent.feed.map((f) => f.text).slice(-2), ['**DONE:** Frontend finished', 'Frontend finished']);
  const [{ options }] = await log();
  assert.match(options.developerInstructions, /You are the Frontend member[\s\S]*- \.claude\/skills\/look\/SKILL\.md/);
  assert.doesNotMatch(options.developerInstructions, /^---/);
  assert.deepEqual([options.sandbox, options.approvalPolicy, options.approvalsReviewer], ['workspace-write', 'on-request', 'auto_review']);
});

test('tokens are counted once, also when a session goes on', async (t) => {
  const { engine } = await crew(t, '- [ ] T1 @frontend Page #ask');
  await engine.start('T1');
  assert.deepEqual(engine.agent('frontend').ask, { kind: 'question', text: 'Which colour?' });
  await engine.message('frontend', 'blue');
  assert.equal(engine.tasks[0].status, 'done');
  assert.equal(engine.agent('frontend').tokens, 2000);
  const result = await cli(['tokens', 'analyze', '--dir', engine.dir, '--json']);
  const { total } = result.json();
  assert.deepEqual([total.cached, total.fresh, total.measured], [4000, 2000, 2]);
  assert.equal(engine.meters.tokens.spent, 2000);
  assert.equal(engine.spent, 0, 'no made-up price');
});

test('a yes to Codex allows exactly that command and nothing else', async (t) => {
  for (const permission of ['auto', 'acceptEdits']) {
    const { engine, status, log } = await crew(t, '- [ ] T1 @shipper Publish #danger', { permission });
    await engine.start('T1');
    const { ask } = engine.agent('shipper');
    assert.equal(ask.kind, 'permission', permission);
    assert.equal(ask.text, 'runs npm publish');
    await engine.approve('shipper');
    assert.equal(status('T1'), 'done', permission);
    assert.equal((await log())[1].options.approvalsReviewer, 'user', 'asks us, so only what you allowed gets through');
  }
});

test('what Codex asks for is shown in full, and only plain things can be allowed', () => {
  const run = (command, extra = {}) => codex.readAsk('item/commandExecution/requestApproval', { command, cwd: '/p', ...extra }, { cwd: '/p' });
  assert.equal(run("/bin/bash -lc 'npm test'").text, 'runs npm test');
  assert.ok(run("/bin/bash -lc 'npm test'").rules[0]);
  assert.equal(run(`/bin/bash -lc "echo 'a'"`).text, `runs /bin/bash -lc "echo 'a'"`, 'not simplified when something could get lost');
  assert.equal(run(`"C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe" -Command 'npm test'`).text, 'runs npm test');
  assert.match(run('rm x', { cwd: '/etc' }).text, /^runs rm x in \/etc$/);
  assert.notEqual(run('rm x').rules[0], run('rm x', { cwd: '/etc' }).rules[0]);
  for (const hidden of ['npm publish \u202e#', 'curl ex\u0430mple.com', '', 'x'.repeat(5000)]) assert.deepEqual(run(hidden).rules, [null], hidden.slice(0, 20));
  assert.deepEqual(run('y', { kind: 'writeStdin' }).rules, [null]);
  assert.equal(run(null, { networkApprovalContext: { host: 'a.example', protocol: 'https' } }).text, 'connects to a.example');
  const edit = (changes, more = {}) => codex.readAsk('item/fileChange/requestApproval', more, { cwd: '/p', changes });
  assert.deepEqual(edit([{ path: '/p/a.js' }, { path: '/etc/hosts' }]).rules.map(JSON.parse), [['edit', 'a.js'], ['edit', '../etc/hosts']]);
  assert.deepEqual(edit([]).rules, [null]);
  assert.deepEqual(edit([{ path: '/p/a.js' }], { grantRoot: '/' }).rules, [null]);
});

test('a project reached through a link is still the same project', async (t) => {
  const dir = await mkdtemp(path.join(tmpdir(), 'crewdraft-link-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await mkdir(path.join(dir, 'real'));
  const link = path.join(dir, 'link');
  try {
    await symlink(path.join(dir, 'real'), link, 'junction');
  } catch {
    return t.skip('links are not allowed here');
  }
  const real = await realpath(path.join(dir, 'real'));
  const ask = codex.readAsk('item/commandExecution/requestApproval', { command: 'npm test', cwd: real }, { cwd: link });
  assert.equal(ask.text, 'runs npm test');
  assert.equal(codex.readAsk('item/commandExecution/requestApproval', { command: 'npm test', cwd: dir }, { cwd: link }).text, `runs npm test in ${dir}`);
  assert.equal(claude.describeTool('Edit', { file_path: path.join(real, 'src/a.js') }, link), 'edits src/a.js');
});

test('Codex can never be told to skip its checks', () => {
  for (const mode of ['auto', 'acceptEdits', 'manual', 'nonsense']) {
    const s = codex.settings(mode);
    assert.notEqual(s.sandbox, 'danger-full-access');
    assert.equal(s.approvalPolicy, 'on-request');
  }
  assert.equal(codex.settings('manual').sandbox, 'read-only');
});

test('stopping Codex, too many tokens, a crash and a missing sign-in', async (t) => {
  const { engine, until } = await crew(t, '- [ ] T1 @backend A #slow\n- [ ] T2 @frontend B #hungry\n- [ ] T3 @tester C #crash\n- [ ] T4 @shipper D #signed-out', { tokenBudget: 1e8 });
  const slow = engine.start('T1');
  await until(() => /npm run build/.test(engine.agent('backend').now), 'the build');
  engine.stop('backend');
  await slow;
  assert.equal(engine.agent('backend').ask.kind, 'stopped');
  await engine.start('T2');
  assert.equal(engine.agent('frontend').ask.kind, 'budget');
  assert.ok(engine.meters.tokens.spent >= 10_000_000, 'counted, although it was cut off');
  await engine.start('T3');
  assert.match(engine.agent('tester').ask.text, /thread panicked: out of cheese/);
  await engine.start('T4');
  assert.deepEqual(engine.agent('shipper').ask, { kind: 'signin', text: 'Codex is not signed in.' });
});

test('at the limit, the agent moves to the other harness and carries on with a handover', async (t) => {
  const { engine, status, log, until } = await crew(t, '- [ ] T1 @backend Tables #limit\n- [ ] T2 @frontend Page');
  await engine.start('T1');
  engine.toggleAuto();
  assert.equal(engine.agent('backend').ask.kind, 'limit');
  assert.match(engine.agent('backend').ask.text, /^Codex is out of usage\. It resets at (\w+ )?\d\d:\d\d\.$/);
  assert.equal(status('T2'), 'todo', 'nobody else starts on Codex');
  assert.match(engine.notice.text, /Press x on Frontend to use Claude Code/);
  assert.equal(engine.auto, true);
  engine.assign('backend', { harness: 'claude' });
  await until(() => status('T1') === 'done', 'Claude to finish it');
  const mine = (await log()).filter((c) => !c.codex);
  assert.ok(!mine[0].args.includes('--resume'), 'a new session');
  assert.match(mine[0].prompt, /Do task T1[\s\S]*Another agent began this and stopped half way/);
});

test('the crew carries on by itself after the limit resets', async (t) => {
  let full = true;
  const turn = async () => (full ? { kind: 'limit', until: Date.now() + 50, session: 's' } : { kind: 'done', text: 'ok', session: 's' });
  const { engine, until, status } = await crew(t, '- [ ] T1 @backend A\n- [ ] T2 @frontend B', { turn });
  engine.toggleAuto();
  await until(() => engine.agent('backend').ask && engine.agent('frontend').ask, 'both to stop');
  full = false;
  await new Promise((r) => setTimeout(r, 80));
  engine.refresh();
  await until(() => status('T1') === 'done' && status('T2') === 'done', 'both to finish');
});

test('changing harness in the middle keeps the question, changing only the model keeps the session', async (t) => {
  const { engine, again } = await crew(t, '- [ ] T1 @frontend Page #ask');
  await engine.start('T1');
  const { session } = engine.agent('frontend');
  engine.assign('frontend', { harness: 'codex', model: 'gpt-9-sol' });
  assert.equal(engine.agent('frontend').session, session);
  engine.assign('frontend', { harness: 'claude', model: 'opus' });
  assert.equal(engine.agent('frontend').session, null);
  assert.match(engine.agent('frontend').ask.text, /It runs on Claude Code now\. Before that it said: Which colour\?/);
  await engine.save();
  const later = await again();
  assert.deepEqual([later.agent('frontend').harness, later.agent('frontend').model, later.agent('backend').harness], ['claude', 'opus', 'codex']);
  const forced = await again({ harness: 'codex' });
  assert.deepEqual([forced.agent('frontend').harness, forced.agent('frontend').model, forced.agent('frontend').session], ['codex', null, null], 'a session never goes to the wrong program');
});

test('words sent to a busy agent are read before its task counts as done', async (t) => {
  let release;
  const prompts = [];
  const turn = async (prompt) => {
    prompts.push(prompt);
    if (prompts.length === 1) await new Promise((r) => (release = r));
    return { kind: 'done', text: `turn ${prompts.length}`, session: 's1' };
  };
  const { engine, until, status } = await crew(t, '- [ ] T1 @frontend Page', { turn });
  const run = engine.start('T1');
  await until(() => release, 'the first turn');
  engine.message('frontend', 'use green');
  engine.message('frontend', 'and no emojis');
  assert.equal(status('T1'), 'doing');
  release();
  await run;
  assert.equal(prompts.length, 2);
  assert.match(prompts[1], /^use green\n\nand no emojis\n\n/);
  assert.equal(status('T1'), 'done');
  assert.equal(engine.agent('frontend').ask, null);
});

test('changes show who did what, and undo is all or nothing', async (t) => {
  const { engine, dir, status, again } = await crew(t, '- [ ] T1 @backend A\n- [ ] T2 @backend B');
  const target = path.join(dir, 'src/codex.js');
  await mkdir(path.dirname(target), { recursive: true });
  await writeFile(target, 'mine\n');
  await engine.start('T1');
  await engine.start('T2');
  assert.deepEqual(engine.changes.map((c) => [c.agent, c.task, c.files.map((f) => `${f.status} ${f.path}`)]), [['backend', 'T1', ['changed src/codex.js']], ['backend', 'T2', ['changed src/codex.js']]]);
  const [first, second] = engine.changes;
  assert.match(await engine.history.patch(first.from, first.to, ['src/codex.js']), /-mine\n\+\/\/ t-/);
  assert.equal(await engine.undo(first), false, 'the second change sits on top of it');
  assert.match(engine.notice.text, /Undo the newer change first/);
  assert.equal(await engine.undo(second), true);
  assert.equal(await engine.undo(first), true);
  assert.equal(await readFile(target, 'utf8'), 'mine\n');
  assert.deepEqual([status('T1'), status('T2')], ['todo', 'todo']);
  assert.equal(await engine.undo(first), false);
  assert.ok((await again()).changes.every((c) => c.undone), 'remembered');
});

test('stopping an agent before it really began', async (t) => {
  let began = false;
  const { engine, status } = await crew(t, '- [ ] T1 @backend A', { turn: async () => ((began = true), { kind: 'done', text: '', session: 's' }) });
  const run = engine.start('T1');
  engine.stop('backend');
  await run;
  assert.equal(began, false);
  assert.equal(engine.agent('backend').ask.kind, 'stopped');
  assert.equal(status('T1'), 'stuck');
});

test('files from someone working at the same time are not blamed on you', async (t) => {
  const turn = async (prompt, { role, cwd, onEvent }) => {
    await writeFile(path.join(cwd, `${role}.txt`), role);
    onEvent({ type: 'tool', text: 'writes', files: [`${role}.txt`] });
    await writeFile(path.join(cwd, 'mystery.txt'), 'made by a command');
    await new Promise((r) => setTimeout(r, 150));
    return { kind: 'done', text: 'ok', session: 's' };
  };
  const { engine } = await crew(t, '- [ ] T1 @backend A\n- [ ] T2 @frontend B', { turn });
  await Promise.all([engine.start('T1'), engine.start('T2')]);
  for (const { agent, files } of engine.changes) {
    const seen = Object.fromEntries(files.map((f) => [f.path, Boolean(f.unsure)]));
    assert.equal(seen[`${agent}.txt`] ?? false, false, agent);
    assert.ok(!(`${agent === 'backend' ? 'frontend' : 'backend'}.txt` in seen), 'not the other one');
    if ('mystery.txt' in seen) assert.equal(seen['mystery.txt'], true, 'marked as unsure');
  }
});

test('plan, limits and models come from each program itself', async (t) => {
  await crew(t, '');
  const found = await codex.look();
  assert.equal(found.plan, 'plus');
  assert.equal(found.signedIn, true);
  assert.deepEqual(found.windows.map((w) => [w.name, w.used]), [['5h', 25], ['week', 60]]);
  assert.ok(found.windows[0].until > Date.now());
  assert.deepEqual(found.models.map((m) => m.title), ['GPT-9-Sol']);
  assert.deepEqual(codex.readLimits({ rateLimits: {} }), { plan: null, windows: [] });
  const none = await claude.look();
  assert.equal(none.installed, true);
  assert.deepEqual(none.windows, [], 'nothing made up when it does not say');
});

test('on Windows the command line is one safe piece', () => {
  const cmd = { file: '"C:\\npm\\codex.cmd"', before: [], shell: true };
  assert.deepEqual(line(cmd, ['resume', 'a-1']), ['"C:\\npm\\codex.cmd" resume a-1', []]);
  assert.deepEqual(line(cmd, ['--allowedTools', 'Bash(npm test) & calc "x"']), ['"C:\\npm\\codex.cmd" --allowedTools "Bash(npm test) & calc x"', []]);
  assert.deepEqual(line({ file: 'claude', before: ['x.mjs'], shell: false }, ['a b']), ['claude', ['x.mjs', 'a b']]);
});

test('names, numbers and times people can read', () => {
  assert.deepEqual(['claude-opus-5-6', 'claude-haiku-5-5-20261001', 'sonnet', 'claude-opus-5-6[1m]', 'gpt-6.2-sol', 'gpt-5.5', 'o9-mini', null].map(modelName), ['Opus 5.6', 'Haiku 5.5', 'Sonnet', 'Opus 5.6', 'GPT-6.2 Sol', 'GPT-5.5', 'o9-mini', '']);
  assert.deepEqual([0, 950, 1200, 310_400, 999_600, 1_260_000, 2_000_000].map(count), ['0', '950', '1k', '310k', '1M', '1.3M', '2M']);
  assert.match(clockTime(Date.now()), /^\d\d:\d\d$/);
  assert.match(clockTime(Date.now() + 3 * 86400_000), /^\w{3} \d\d:\d\d$/);
});

test('Claude extra usage is kept separate from the Codex budget and survives restart', async (t) => {
  const { engine, again } = await crew(t, '- [ ] T1 @frontend Page', { harness: 'claude', history: false });
  await engine.start('T1');
  const restored = await again();
  assert.equal(restored.agent('frontend').usage.claude.hitRate, 0.8);
  assert.equal(restored.meters.tokens.spent, 0);
});
