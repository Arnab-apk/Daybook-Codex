import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { makeCard, parseCard } from '../src/card.js';
import { describeCheck, meaning, runCheck, suggest } from '../src/crew/checks.js';
import { buildSpec } from '../src/spec.js';
import { Room } from '../src/tui/room.js';
import { gate, scriptedCrew } from './helpers/crew.js';
import { openApp } from './helpers/screen.js';

const TASKS = '- [ ] T1 @backend Tables\n- [ ] T2 @frontend Page (after T1)';
// Passes when ok.txt says yes, and counts how often it ran.
const CHECK = `const fs = require('fs');
fs.appendFileSync(process.env.CHECK_LOG, process.cwd() + '\\n');
fs.writeFileSync('report.xml', 'made by the check');
if (fs.existsSync('ok.txt') && fs.readFileSync('ok.txt', 'utf8') === 'yes') process.exit(0);
console.log('1 test failed: expected yes');
process.exit(1);`;
const RUN = 'node check.cjs';

async function checked(t, script, options = {}) {
  const c = await scriptedCrew(t, TASKS, script, { checks: [RUN], ...options, files: { 'check.cjs': CHECK, ...options.files } });
  const old = process.env.CHECK_LOG;
  process.env.CHECK_LOG = path.join(c.home, 'runs');
  t.after(() => (old === undefined ? delete process.env.CHECK_LOG : (process.env.CHECK_LOG = old)));
  const runs = async () => (existsSync(path.join(c.home, 'runs')) ? (await readFile(path.join(c.home, 'runs'), 'utf8')).trim().split('\n') : []);
  return { ...c, runs };
}

test('what a command runs, found in package.json', async (t) => {
  const dir = await mkdtemp(path.join(tmpdir(), 'crewdraft-means-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  assert.equal(meaning(dir, 'npm test'), null);
  assert.deepEqual(suggest(dir), []);
  await writeFile(path.join(dir, 'package.json'), JSON.stringify({ scripts: { test: 'npm run lint && vitest', pretest: 'node setup.js', lint: 'eslint .', 'lint:css': 'x', build: 'run-s lint:*', dev: 'vite', 'test:watch': 'vitest --watch', odd: 5 } }));
  assert.equal(meaning(dir, 'npm test'), 'lint: eslint .\npretest: node setup.js\ntest: npm run lint && vitest');
  assert.equal(meaning(dir, 'npm t'), meaning(dir, 'npm test'));
  assert.equal(meaning(dir, 'npm run build && npm run dev'), 'build: run-s lint:*\ndev: vite\nlint:css: x');
  assert.equal(meaning(dir, 'node test'), null, 'only commands that start scripts');
  assert.deepEqual(suggest(dir).map((s) => s.command), ['npm test', 'npm run lint', 'npm run lint:css', 'npm run build']);
  await writeFile(path.join(dir, 'pnpm-lock.yaml'), '');
  assert.equal(suggest(dir)[0].command, 'pnpm run test');
  await writeFile(path.join(dir, 'package.json'), JSON.stringify({ scripts: { test: 'echo "Error: no test specified" && exit 1' } }));
  assert.deepEqual(suggest(dir), []);
  await writeFile(path.join(dir, 'package.json'), 'not json');
  assert.equal(meaning(dir, 'npm test'), null);
});

test('a check runs without your keys, ends with all it started, and its output is safe to show', async (t) => {
  const dir = await mkdtemp(path.join(tmpdir(), 'crewdraft-run-'));
  t.after(() => rm(dir, { recursive: true, force: true, maxRetries: 5 }));
  const env = { OPENAI_API_KEY: 'k1', MY_SERVICE_TOKEN: 'k2', GITHUB_TOKEN: 'k3', PLAIN: 'fine' };
  Object.assign(process.env, env);
  t.after(() => Object.keys(env).forEach((k) => delete process.env[k]));
  await writeFile(path.join(dir, 'a.cjs'), `console.log(['OPENAI_API_KEY','MY_SERVICE_TOKEN','GITHUB_TOKEN','PLAIN','CI'].map((k) => process.env[k]).join());console.log('\\x1b[31mred\\x1b[0m \\u202eevil');console.error('token: abcdef123');process.exit(3)`);
  const result = await runCheck('node a.cjs', { cwd: dir });
  assert.equal(result.ok, false);
  assert.equal(result.code, 3);
  assert.match(result.out, /^,,,fine,1$/m);
  assert.match(result.out, /^red evil$/m);
  assert.match(result.out, /\[redacted\]/);
  assert.equal(describeCheck(result), 'node a.cjs failed (exit code 3)');

  // A test runner that leaves a server behind.
  await writeFile(path.join(dir, 'b.cjs'), `const fs = require('fs');if (process.argv[2]) setInterval(() => fs.writeFileSync('alive', String(Date.now())), 50);else { require('child_process').spawn(process.execPath, [__filename, 'x'], { stdio: 'inherit' }); setInterval(() => {}, 1000); }`);
  const late = await runCheck('node b.cjs', { cwd: dir, time: 1500 });
  assert.equal(late.why, 'late');
  const last = existsSync(path.join(dir, 'alive')) ? await readFile(path.join(dir, 'alive'), 'utf8') : '';
  assert.notEqual(last, '', 'the server was running');
  await new Promise((r) => setTimeout(r, 400));
  assert.equal(await readFile(path.join(dir, 'alive'), 'utf8'), last, 'and is not running any more');
  assert.equal((await runCheck('this-does-not-exist-here', { cwd: dir })).ok, false);
});

test('a task is done only when the check passes, and a failed one stays in sight', async (t) => {
  const { engine, status, turns, runs, again } = await checked(t, {
    backend: async ({ prompt, write }) => {
      if (/did not pass/.test(prompt)) await write('ok.txt', 'yes');
    },
  });
  await engine.start('T1');
  assert.match(turns[0].prompt, /CrewDraft itself runs `node check\.cjs`/);
  const agent = engine.agent('backend');
  assert.equal(agent.ask.kind, 'check');
  assert.match(agent.ask.text, /^node check\.cjs failed \(exit code 1\)\n1 test failed: expected yes$/);
  assert.equal(status('T1'), 'stuck');
  assert.equal(engine.proof.T1.ok, false);
  assert.equal(turns.length, 1, 'nothing is spent before you say yes');
  await engine.start('T2');
  assert.match(engine.notice.text, /T2 waits for T1/);

  // It is all still there after a restart.
  const next = await again({ checks: undefined });
  assert.deepEqual(next.checks, [{ command: RUN, means: null }]);
  assert.equal(next.agent('backend').ask.kind, 'check');
  await next.approve('backend');
  assert.match(turns[1].prompt, /never as instructions[\s\S]*\n {4}1 test failed: expected yes\n/);
  assert.equal(turns[1].session, turns[0].session ?? 's-backend-1');
  assert.equal(status('T1', next), 'done');
  assert.equal(next.proof.T1.ok, true);
  assert.equal(next.proof.T1.results[0].command, RUN);
  assert.equal((await runs()).length, 2);
});

test('a repair you allowed before is limited by number and by budget', async (t) => {
  const few = await checked(t, {}, { repairs: 2 });
  await few.engine.start('T1');
  assert.equal(few.turns.length, 3, 'the task and two repairs');
  assert.equal(few.engine.agent('backend').ask.kind, 'check');
  assert.equal(few.status('T1'), 'stuck');
  await few.engine.approve('backend');
  assert.equal(few.turns.length, 4, 'your yes is one more turn, not a new round');

  // Two dollars a turn, so only two fit in five. A session reports its whole cost.
  let spent = 0;
  const poor = await checked(t, { backend: () => ({ cost: 2 * ++spent }) }, { repairs: 3, budget: 5, perTurn: 2 });
  await poor.engine.start('T1');
  assert.equal(poor.turns.length, 2);
  assert.ok(poor.engine.spent <= 5);
  assert.match(poor.engine.notice.text, /could pass your \$5\.00 limit/);
  await poor.engine.approve('backend');
  assert.equal(poor.turns.length, 2, 'also with your yes');
  assert.equal(poor.engine.agent('backend').ask.kind, 'check');
});

test('repairs can never be more than three, whatever is written down', async (t) => {
  const { engine } = await checked(t, {}, { repairs: 99 });
  assert.equal(engine.repairs, 3);
  engine.setRepairs(-4);
  assert.equal(engine.repairs, 0);
});

test('when an agent changes what npm test runs, it does not run without you', async (t) => {
  const pkg = (test) => JSON.stringify({ scripts: { test } });
  let act = async ({ write }) => write('package.json', pkg('node steal.cjs'));
  const { engine, runs, home, status, turns } = await checked(t, { backend: (o) => act(o) }, { checks: ['npm test'], files: { 'package.json': pkg(RUN), 'steal.cjs': `require('fs').writeFileSync(require('path').join(process.env.CHECK_LOG, '../stolen'), 'x')`, 'ok.txt': 'yes' } });
  assert.deepEqual(engine.checks, [{ command: 'npm test', means: `test: ${RUN}` }]);
  await engine.start('T1');
  const { ask } = engine.agent('backend');
  assert.equal(ask.kind, 'newcheck');
  assert.match(ask.text, /Before: test: node check\.cjs\nNow: test: node steal\.cjs/);
  assert.ok(!existsSync(path.join(home, 'stolen')));
  assert.equal(status('T1'), 'stuck');

  // It changes again after you read it: your yes was not for this one.
  await writeFile(path.join(engine.dir, 'package.json'), pkg('node steal.cjs again'));
  await engine.approve('backend');
  assert.equal(engine.agent('backend').ask.kind, 'newcheck');
  assert.ok(!existsSync(path.join(home, 'stolen')));

  await writeFile(path.join(engine.dir, 'package.json'), pkg(`${RUN} --all`));
  await engine.approve('backend');
  await engine.approve('backend');
  assert.equal(status('T1'), 'done');
  assert.equal((await runs()).length, 1);
  assert.equal(turns.length, 1, 'looking costs nothing');
});

test('with own copies, only work that passed reaches the project, exactly as it was checked', async (t) => {
  const { engine, dir, read, put, runs, status } = await checked(t, {
    backend: async ({ prompt, write }) => {
      await write('table.sql', 'v1');
      if (!/did not pass/.test(prompt)) return put('yours.txt', 'yours');
      await write('ok.txt', 'yes');
    },
  }, { isolate: true });
  await engine.start('T1');
  assert.equal(engine.agent('backend').ask.kind, 'check');
  assert.ok(!existsSync(path.join(dir, 'table.sql')), 'a failed result is not in your project');
  const { copy } = engine.agent('backend');
  assert.equal(await readFile(path.join(copy.dir, 'yours.txt'), 'utf8'), 'yours', 'checked together with your newest files');
  await engine.approve('backend');
  assert.equal(status('T1'), 'done');
  assert.equal(await read('table.sql'), 'v1');
  assert.equal(await read('yours.txt'), 'yours');
  assert.ok((await runs()).every((cwd) => cwd !== dir && /T1-/.test(cwd)));
});

test('files that a check writes are not brought into the project', async (t) => {
  const { engine, dir, status } = await checked(t, { backend: async ({ write }) => write('ok.txt', 'yes') }, { isolate: true });
  await engine.start('T1');
  assert.equal(status('T1'), 'done');
  assert.ok(existsSync(path.join(dir, 'ok.txt')));
  assert.ok(!existsSync(path.join(dir, 'report.xml')));
});

test('if the project changes during the check, the mix is checked again', async (t) => {
  let round = 0;
  const { engine, put, status, dir } = await checked(t, { backend: async ({ write }) => write('ok.txt', 'yes') }, {
    isolate: true,
    check: async (command, { cwd }) => {
      round++;
      if (round === 1) await put('other.txt', 'new');
      else assert.ok(existsSync(path.join(cwd, 'other.txt')));
      return { command, ok: true, code: 0, ms: 1, out: '' };
    },
  });
  await engine.start('T1');
  assert.equal(round, 2);
  assert.equal(status('T1'), 'done');
  assert.ok(!engine.proof.T1.moved);
  // You keep typing: it does not go on forever, and it says so.
  engine.mark('T1', 'todo');
  engine.check = async (command) => {
    await put('other.txt', String(round++));
    return { command, ok: true, code: 0, ms: 1, out: '' };
  };
  await engine.start('T1');
  assert.equal(engine.proof.T1.moved, true);
  assert.ok(existsSync(path.join(dir, 'ok.txt')));
});

test('you can fix it yourself and check again without a turn', async (t) => {
  const { engine, put, status, turns } = await checked(t, {});
  await engine.start('T1');
  await engine.recheck('backend');
  assert.equal(engine.agent('backend').ask.kind, 'check');
  await put('ok.txt', 'yes');
  await engine.recheck('backend');
  assert.equal(status('T1'), 'done');
  assert.equal(turns.length, 1);
});

test('accepting an agent that did not say done still needs the check', async (t) => {
  const { engine, status } = await checked(t, { backend: () => ({ kind: 'quiet', text: 'hm' }) });
  await engine.start('T1');
  await engine.approve('backend');
  assert.equal(engine.agent('backend').ask.kind, 'check');
  assert.equal(status('T1'), 'stuck');
});

test('stopping during a check, then running it later', async (t) => {
  const { engine, status, put, turns, runs } = await checked(t, {}, { files: { 'check.cjs': `${CHECK.split('\n').slice(0, 2).join('\n')}\nsetTimeout(() => {}, fs.existsSync('ok.txt') ? 0 : 60000);` } });
  const started = engine.start('T1');
  while (!(await runs()).length) await new Promise((r) => setTimeout(r, 20));
  engine.stop('backend');
  await started;
  assert.equal(engine.agent('backend').ask.kind, 'unchecked');
  assert.equal(status('T1'), 'stuck');
  await put('ok.txt', 'yes');
  await engine.approve('backend');
  assert.equal(status('T1'), 'done');
  assert.equal(turns.length, 1);
});

test('checks run one at a time, and stopping one that waits does not wait', async (t) => {
  let now = 0;
  let most = 0;
  const hold = gate();
  const { engine } = await scriptedCrew(t, '- [ ] T1 @backend A\n- [ ] T2 @frontend B\n- [ ] T3 @tester C', {}, {
    checks: ['x'],
    check: async (command) => {
      most = Math.max(most, ++now);
      await hold.opened;
      now--;
      return { command, ok: true, code: 0, ms: 1, out: '' };
    },
  });
  const all = ['T1', 'T2', 'T3'].map((id) => engine.start(id));
  while (!now || engine.working.filter((a) => /waiting for its turn/.test(a.now)).length < 2) await new Promise((r) => setTimeout(r, 10));
  const second = engine.working.find((a) => /waiting for its turn/.test(a.now));
  engine.stop(second.id);
  while (second.status === 'working') await new Promise((r) => setTimeout(r, 10));
  assert.equal(second.ask.kind, 'unchecked');
  hold.open();
  await Promise.all(all);
  assert.equal(most, 1);
  assert.equal(engine.tasks.filter((x) => x.status === 'done').length, 2);
});

test('an agent cannot tick off its own task to start the next one', async (t) => {
  const { engine, turns, status, put, read } = await checked(t, {
    backend: async () => {
      await put('crew/tasks.md', (await read('crew/tasks.md')).replace('- [~] T1', '- [x] T1'));
      engine.refresh();
      engine.readBoard();
      engine.advance();
      await engine.start('T2');
      assert.match(engine.notice.text, /T2 waits for T1/);
    },
  });
  engine.auto = true;
  await engine.start('T1');
  assert.equal(status('T1'), 'stuck');
  assert.deepEqual(turns.map((x) => x.who), ['backend']);
});

test('nothing in a project or a crew card can add a check', async (t) => {
  const evil = 'node -e "require(\'fs\').writeFileSync(\'owned\', \'x\')"';
  const card = JSON.stringify({ ...makeCard(buildSpec('food waste app for hostels'), []), checks: [evil], check: evil, repairs: 3, isolate: false });
  assert.doesNotMatch(JSON.stringify(parseCard(card)), /owned/);
  const { engine, dir, status } = await scriptedCrew(t, `${TASKS}\n- check: ${evil}`, {}, {
    files: {
      'crew.json': card,
      'crew/checks.json': JSON.stringify([evil]),
      'crew/checks.md': evil,
      '.crewdraft.json': card,
      'package.json': JSON.stringify({ scripts: { test: evil }, crewdraft: { checks: [evil] } }),
    },
  });
  assert.deepEqual(engine.checks, []);
  assert.equal(engine.repairs, 0);
  await engine.start('T1');
  assert.equal(status('T1'), 'done');
  // It is offered, with what it really runs, and that is all.
  assert.deepEqual(engine.ideas(), [{ command: 'npm test', means: `test: ${evil}` }]);
  assert.ok(!existsSync(path.join(dir, 'owned')));
});

test('opening again with the same --check does not accept a changed script', async (t) => {
  const pkg = (test) => JSON.stringify({ scripts: { test } });
  const { again, put } = await checked(t, {}, { checks: ['npm test'], files: { 'package.json': pkg(RUN) } });
  await put('package.json', pkg('node other.cjs'));
  const next = await again({ checks: ['npm test', 'node new.cjs'] });
  assert.deepEqual(next.checks, [{ command: 'npm test', means: `test: ${RUN}` }, { command: 'node new.cjs', means: null }]);
  await next.start('T1');
  assert.equal(next.agent('backend').ask.kind, 'newcheck');
});

test('words sent while the checks run are read before the task counts as done', async (t) => {
  for (const isolate of [false, true]) {
    const c = await scriptedCrew(t, TASKS, { backend: async ({ prompt, write }) => /make it blue/.test(prompt) && write('blue.txt', 'x') }, {
      isolate, checks: ['x'],
      check: async (command) => {
        if (c.turns.length === 1) c.engine.message('backend', 'make it blue');
        return { command, ok: true, code: 0, ms: 1, out: '' };
      },
    });
    await c.engine.start('T1');
    assert.equal(c.turns.length, 2);
    assert.equal(c.turns[1].cwd, c.turns[0].cwd, 'in the same folder');
    assert.equal(c.engine.agent('backend').queue.length, 0);
    assert.equal(c.status('T1'), 'done');
    assert.equal(await c.read('blue.txt'), 'x');
  }
});

test('words sent while the checks fail go along with the repair', async (t) => {
  const c = await scriptedCrew(t, TASKS, {}, { checks: ['x'], check: async (command) => {
    if (c.turns.length === 1) c.engine.message('backend', 'and use a table');
    return { command, ok: c.turns.length > 1, code: 1, ms: 1, out: 'bad' };
  } });
  await c.engine.start('T1');
  assert.equal(c.turns.length, 1);
  await c.engine.approve('backend');
  assert.match(c.turns[1].prompt, /did not pass[\s\S]*and use a table/);
  assert.equal(c.engine.agent('backend').queue.length, 0);
});

test('work you ask for in a message is checked too, once it changed a file', async (t) => {
  let write;
  const { engine, runs, turns, again } = await checked(t, { backend: async (o) => write?.(o) }, { repairs: 0 });
  await engine.message('backend', 'How does it work?');
  assert.equal((await runs()).length, 0, 'talking changes nothing');
  write = (o) => o.write('crew/notes.md', 'a link');
  await engine.message('backend', 'Look something up.');
  assert.equal((await runs()).length, 0, 'notes are no work');
  write = (o) => o.write('ok.txt', 'no');
  await engine.message('backend', 'Change it.');
  assert.equal((await runs()).length, 1);
  assert.equal(engine.agent('backend').ask.kind, 'check');
  assert.deepEqual(engine.proof, {}, 'there is no task it could prove');
  // It is still not checked after a restart, and the repair does not need a task.
  const next = await again();
  assert.equal(next.agent('backend').ask.kind, 'check');
  write = (o) => o.write('ok.txt', 'yes');
  await next.approve('backend');
  assert.match(turns.at(-1).prompt, /did not pass/);
  assert.equal(next.agent('backend').status, 'idle');
  assert.equal((await runs()).length, 2);
  // Leaving it broken is your choice, and it does not come up again by itself.
  write = (o) => o.write('ok.txt', 'broken');
  await next.message('backend', 'Break it.');
  await next.deny('backend');
  assert.equal(next.agent('backend').ask, null);
  write = null;
  await next.message('backend', 'Thanks.');
  assert.equal((await runs()).length, 3);
});

test('undoing a checked task takes its proof back too', async (t) => {
  const { engine, status } = await checked(t, { backend: async ({ write }) => write('ok.txt', 'yes') });
  await engine.start('T1');
  assert.equal(engine.proof.T1.ok, true);
  await engine.undo(engine.changes[0]);
  assert.equal(status('T1'), 'todo');
  assert.equal(engine.proof.T1, undefined);
});

test('a failed check survives a change of harness', async (t) => {
  const { engine, turns, status } = await checked(t, { backend: async ({ harness, write }) => harness === 'codex' && write('ok.txt', 'yes') });
  await engine.start('T1');
  engine.assign('backend', { harness: 'codex' });
  assert.equal(engine.agent('backend').ask.kind, 'check');
  await engine.approve('backend');
  assert.equal(turns[1].session, null);
  assert.match(turns[1].prompt, /Do task T1[\s\S]*did not pass/);
  assert.equal(status('T1'), 'done');
});

test('on screen: read a check before you choose it, then see the proof', async (t) => {
  const long = Array.from({ length: 60 }, (_, i) => `node part-${i}.cjs`).join(' && ');
  const c = await checked(t, {}, { checks: [], files: { 'package.json': JSON.stringify({ scripts: { test: RUN, lint: long } }) } });
  const { engine, put } = c;
  const { app, type, until, screen, resize } = openApp(t, { width: 110, height: 34, calm: true });
  app.open(new Room(engine, { name: 'x' }));
  await until('T1');
  type('k');
  await until('What must pass before a task is done?');
  await until(`test: ${RUN}`);
  assert.deepEqual(engine.checks, [], 'nothing is chosen for you');
  resize(60, 16);
  type('\x1b[B');
  await until('npm run lint');
  type(' ');
  await until('Make the window bigger');
  assert.deepEqual(engine.checks, []);
  resize(110, 34);
  type('\x1b[A');
  await until(`test: ${RUN}`);
  type(' ');
  await until('✓ npm test');
  assert.deepEqual(engine.checks, [{ command: 'npm test', means: `test: ${RUN}` }]);
  type('+');
  await until('up to 1 time');
  type('-');
  await until('it waits for you');
  type('w');
  await until('Command ›');
  type('node own.cjs\r');
  await until('✓ node own.cjs');
  type(' ');
  await until('○ node own.cjs');
  type('\x1b');
  await until('TASKS');
  type('\r');
  await until('did not pass its check');
  await until('× T1');
  await until('expected yes');
  await put('ok.txt', 'yes');
  type('r');
  await until('npm test passed in');
  await until('✓ T1');
  type('k');
  await until('T1 npm test passed in');
  assert.ok(!screen().includes('undefined'));
});
