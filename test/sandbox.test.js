import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { runSandboxed } from '../src/tryout/sandbox.js';

async function run(t, code, options) {
  const cwd = await mkdtemp(path.join(tmpdir(), 'crewdraft-box-'));
  t.after(() => rm(cwd, { recursive: true, force: true }));
  await writeFile(path.join(cwd, 'a.mjs'), code);
  return runSandboxed(path.join(cwd, 'a.mjs'), [], { cwd, ...options });
}

test('can read its own folder', async (t) => {
  const r = await run(t, "import { readFileSync } from 'node:fs'; console.log(readFileSync('a.mjs', 'utf8').length > 0);");
  assert.equal(r.out.trim(), 'true');
  assert.ok(r.ok);
});

test('cannot read or write elsewhere, or start programs', async (t) => {
  const r = await run(
    t,
    `import fs from 'node:fs'; import cp from 'node:child_process'; import os from 'node:os';
     const tried = {};
     for (const [k, f] of Object.entries({ read: () => fs.readdirSync(os.homedir()), write: () => fs.writeFileSync('b.txt', 'x'), run: () => cp.execSync('echo hi') })) {
       try { f(); tried[k] = 'allowed'; } catch (e) { tried[k] = e.code; }
     }
     console.log(JSON.stringify(tried));`,
  );
  assert.deepEqual(JSON.parse(r.out), { read: 'ERR_ACCESS_DENIED', write: 'ERR_ACCESS_DENIED', run: 'ERR_ACCESS_DENIED' });
});

test('sees no keys from the environment', async (t) => {
  process.env.CREWDRAFT_TEST_SECRET = 'hunter2';
  t.after(() => delete process.env.CREWDRAFT_TEST_SECRET);
  const r = await run(t, 'console.log(JSON.stringify(process.env));');
  assert.ok(!r.out.includes('hunter2'));
});

test('an endless loop is stopped', async (t) => {
  const r = await run(t, 'for (;;);', { timeout: 500 });
  assert.equal(r.timedOut, true);
  assert.equal(r.ok, false);
});
