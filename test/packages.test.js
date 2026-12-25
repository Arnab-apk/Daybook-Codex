// Installed packages come along into a task's own copy, and on to the next task.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync } from 'node:fs';
import { chmod, lstat, mkdir, mkdtemp, readFile, readlink, realpath, rename, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { needs, Packages } from '../src/crew/packages.js';
import { gate, scriptedCrew } from './helpers/crew.js';

const ONE = '- [ ] T1 @backend Tables';
const CHAIN = '- [ ] T1 @backend Tables\n- [ ] T2 @frontend Page (after T1)\n- [ ] T3 @tester Tests (after T2)';
const manifest = (...names) => JSON.stringify({ name: 'app', dependencies: Object.fromEntries(names.map((n) => [n, '1.0.0'])) });
const work = (home) => {
  const root = path.join(home, 'cache/work');
  return existsSync(root) ? readdirSync(root).flatMap((d) => readdirSync(path.join(root, d))) : [];
};
const shelves = (home) => work(home).filter((n) => n.startsWith('shelf-'));

test('a copy has the packages that you installed, and what an agent does to them stays there', async (t) => {
  const seen = {};
  const { engine, turns, read, home } = await scriptedCrew(t, ONE, {
    backend: async ({ cwd, read: mine, write }) => {
      seen.left = await mine('node_modules/left/index.js');
      seen.inner = await mine('packages/api/node_modules/right/index.js');
      seen.run = process.platform === 'win32' || ((await stat(path.join(cwd, 'node_modules/left/run.sh'))).mode & 0o100) !== 0;
      await write('node_modules/left/index.js', 'edited');
      await write('src/db.js', 'tables');
    },
  }, {
    isolate: true,
    files: { 'package.json': manifest('left'), 'packages/api/package.json': manifest('right'), 'node_modules/left/index.js': 'left', 'node_modules/left/run.sh': 'x', 'packages/api/node_modules/right/index.js': 'right' },
  });
  await chmod(path.join(engine.dir, 'node_modules/left/run.sh'), 0o755);
  await engine.start('T1');
  assert.deepEqual(seen, { left: 'left', inner: 'right', run: true });
  assert.match(turns[0].prompt, /Installed packages are here already, so install only what is missing/);
  assert.equal(await read('node_modules/left/index.js'), 'left', 'yours were not touched');
  assert.equal(await read('src/db.js'), 'tables');
  assert.deepEqual(work(home), [], 'the packages did not change, so nothing is kept');
  assert.deepEqual(engine.changes.flatMap((c) => c.files.map((f) => f.path)), ['src/db.js']);
});

test('what one task installs is there for the next one, and never in your project', async (t) => {
  const seen = {};
  const { engine, turns, dir, home } = await scriptedCrew(t, CHAIN, {
    backend: async ({ write }) => {
      await write('package.json', manifest('express'));
      await write('node_modules/express/index.js', 'express');
    },
    frontend: async ({ read, write }) => {
      seen.frontend = await read('node_modules/express/index.js');
      await write('package.json', manifest('express', 'react'));
      await write('node_modules/react/index.js', 'react');
    },
    tester: async ({ cwd }) => void (seen.tester = readdirSync(path.join(cwd, 'node_modules')).sort()),
  }, { isolate: true });
  await engine.start('T1');
  assert.match(turns[0].prompt, /Packages are not installed here/);
  const [first] = shelves(home);
  await engine.start('T2');
  assert.match(turns[1].prompt, /Installed packages are here already/);
  assert.equal(shelves(home).length, 1, 'only the newest ones take space');
  assert.notEqual(shelves(home)[0], first);
  await engine.start('T3');
  assert.deepEqual(seen, { frontend: 'express', tester: ['express', 'react'] });
  assert.equal(existsSync(path.join(dir, 'node_modules')), false);
  assert.deepEqual(work(home), shelves(home), 'the copies are gone');
});

test('packages that belong to the package.json of now win over the ones you installed before', async (t) => {
  let seen;
  const { engine, put } = await scriptedCrew(t, CHAIN, {
    backend: async ({ write }) => {
      await write('package.json', manifest('left', 'express'));
      await write('node_modules/express/index.js', 'express');
    },
    frontend: async ({ cwd }) => void (seen = readdirSync(path.join(cwd, 'node_modules')).sort()),
    tester: async ({ cwd }) => void (seen = readdirSync(path.join(cwd, 'node_modules')).sort()),
  }, { isolate: true, files: { 'package.json': manifest('left'), 'node_modules/left/index.js': 'left' } });
  await engine.start('T1');
  await engine.start('T2');
  assert.deepEqual(seen, ['express', 'left']);
  // You change it yourself and install. Yours fit again, so they are used.
  await put('package.json', manifest('mine'));
  await rm(path.join(engine.dir, 'node_modules'), { recursive: true });
  await put('node_modules/mine/index.js', 'mine');
  await engine.start('T3');
  assert.deepEqual(seen, ['mine']);
});

test('dropped and failed work puts nothing on the shelf', async (t) => {
  const install = async ({ write }) => {
    await write('package.json', manifest('bad'));
    await write('node_modules/bad/index.js', 'bad');
    return { kind: 'failed', text: 'no' };
  };
  const { engine, home } = await scriptedCrew(t, ONE, { backend: install }, { isolate: true });
  await engine.start('T1');
  await engine.deny('backend');
  assert.deepEqual(work(home), []);
});

test('too many packages: the task starts without them, and nobody waits a second time', async (t) => {
  const seen = [];
  const { engine, turns, home } = await scriptedCrew(t, CHAIN, {
    backend: ({ cwd }) => void seen.push(existsSync(path.join(cwd, 'node_modules'))),
    frontend: ({ cwd }) => void seen.push(existsSync(path.join(cwd, 'node_modules'))),
  }, { isolate: true, files: { 'package.json': manifest('a'), 'node_modules/a/1.js': '1', 'node_modules/a/2.js': '2', 'node_modules/a/3.js': '3' } });
  engine.copies.packages.most = 3;
  await engine.start('T1');
  await engine.start('T2');
  assert.deepEqual(seen, [false, false]);
  assert.match(turns[0].prompt, /Packages are not installed here/);
  assert.match(engine.agent('backend').feed.map((f) => f.text).join('\n'), /too many to bring along quickly/);
  assert.doesNotMatch(engine.agent('frontend').feed.map((f) => f.text).join('\n'), /too many/);
  assert.deepEqual(work(home), []);
});

test('time is up in the middle: never half of the packages', async (t) => {
  const { engine, home } = await scriptedCrew(t, ONE, { backend: ({ cwd }) => assert.equal(existsSync(path.join(cwd, 'node_modules')), false) }, { isolate: true, files: { 'package.json': manifest('a', 'b'), ...Object.fromEntries(Array.from({ length: 40 }, (_, i) => [`node_modules/a/${i}.js`, 'x'])) } });
  const { packages } = engine.copies;
  packages.within = 60_000;
  // Counting is done, and then it takes too long.
  packages.link = null;
  const copy = packages.copy.bind(packages);
  packages.copy = (from, to, folder, left) => {
    let asked = 0;
    return copy(from, to, folder, new Proxy(left, { get: (o, k) => (k === 'until' ? (asked++ > 20 ? 0 : Infinity) : o[k]) }));
  };
  await engine.start('T1');
  assert.equal(engine.agent('backend').status, 'idle');
  assert.match(engine.agent('backend').feed.map((f) => f.text).join('\n'), /too many to bring along quickly/);
  assert.deepEqual(work(home), []);
});

test('stopping an agent while its packages are copied does not wait for them', async (t) => {
  const { engine, turns } = await scriptedCrew(t, ONE, {}, { isolate: true, files: { 'package.json': manifest('a'), 'node_modules/a/1.js': '1' } });
  const [began, go] = [gate(), gate()];
  const { packages } = engine.copies;
  const source = packages.source.bind(packages);
  packages.source = async (need) => {
    const from = await source(need);
    began.open();
    await go.opened;
    return from;
  };
  const running = engine.start('T1');
  await began.opened;
  engine.stop('backend');
  go.open();
  await running;
  assert.equal(turns.length, 0);
  assert.equal(engine.agent('backend').ask.kind, 'stopped');
  assert.equal(existsSync(path.join(engine.agent('backend').copy.dir, 'node_modules')), false);
});

test('a copy that cannot be finished leaves nothing behind', async (t) => {
  const { engine, turns, home } = await scriptedCrew(t, ONE, {}, { isolate: true });
  engine.copies.ignored = async () => {
    throw new Error('disk is full');
  };
  await engine.start('T1');
  assert.equal(turns.length, 0);
  assert.match(engine.agent('backend').ask.text, /could not get its own copy of the project: disk is full/);
  assert.deepEqual(work(home), []);
  assert.doesNotMatch(await engine.history.run(['--git-dir', engine.history.place, 'worktree', 'list']), /T1-/);
});

test('links lead to the new copy, never back into your project or a copy that is gone', async (t) => {
  const home = await realpath(await mkdtemp(path.join(tmpdir(), 'crewdraft-links-')));
  t.after(() => rm(home, { recursive: true, force: true, maxRetries: 5 }));
  const [project, root] = [path.join(home, 'project'), path.join(home, 'work')];
  const [one, two] = [path.join(root, 'T1-aaaaaa'), path.join(root, 'T2-bbbbbb')];
  const put = async (file, text = '') => (await mkdir(path.dirname(file), { recursive: true }), writeFile(file, text));
  for (const base of [project, one, two]) await put(path.join(base, 'packages/api/index.js'), path.basename(base));
  await put(path.join(project, 'node_modules/left/index.js'), 'left');
  await put(path.join(home, 'lib/index.js'), 'lib');
  // This is what npm makes on Windows, and what `npm link` makes everywhere.
  await symlink(path.join(project, 'packages/api'), path.join(project, 'node_modules/api'), 'junction');
  await symlink(path.join(home, 'lib'), path.join(project, 'node_modules/lib'), 'junction');
  await symlink(path.join(home, 'nowhere'), path.join(project, 'node_modules/dead'), 'junction');
  const posix = process.platform !== 'win32';
  if (posix) {
    await symlink('../left/index.js', path.join(project, 'node_modules/left/self'));
    await symlink('../../lib', path.join(project, 'node_modules/near'));
  }
  const list = (key) => [`100644 blob ${key}\tpackage.json`, '100644 blob 1\tpackages/api/package.json'];
  const packages = new Packages(project, root);
  assert.equal(await packages.fill(one, list('a')), 'here');
  assert.equal(await readFile(path.join(one, 'node_modules/api/index.js'), 'utf8'), 'T1-aaaaaa');
  assert.equal(await readFile(path.join(one, 'node_modules/lib/index.js'), 'utf8'), 'lib');
  assert.ok((await lstat(path.join(one, 'node_modules/dead'))).isSymbolicLink());
  if (posix) {
    assert.equal(await readlink(path.join(one, 'node_modules/left/self')), '../left/index.js', 'as it was');
    assert.equal(await readFile(path.join(one, 'node_modules/near/index.js'), 'utf8'), 'lib');
  }

  assert.equal(await packages.keep(one, list('a'), list('b')), true);
  await rm(one, { recursive: true });
  assert.equal(await packages.fill(two, list('b')), 'here');
  assert.equal(await readFile(path.join(two, 'node_modules/api/index.js'), 'utf8'), 'T2-bbbbbb');
  assert.equal(await readFile(path.join(two, 'node_modules/lib/index.js'), 'utf8'), 'lib');
});

test('a shelf that someone is copying from is not taken away', async (t) => {
  const home = await mkdtemp(path.join(tmpdir(), 'crewdraft-shelf-'));
  t.after(() => rm(home, { recursive: true, force: true, maxRetries: 5 }));
  const root = path.join(home, 'work');
  const list = (key) => [`100644 blob ${key}\tpackage.json`];
  const packages = new Packages(path.join(home, 'project'), root);
  const install = async (name, file) => {
    await mkdir(path.join(root, name, 'node_modules'), { recursive: true });
    await writeFile(path.join(root, name, 'node_modules', file), file);
    return path.join(root, name);
  };
  await packages.keep(await install('T1-a', 'old.js'), list('0'), list('1'));
  await mkdir(path.join(root, 'T2-b'));
  const [began, go] = [gate(), gate()];
  const copy = packages.copy.bind(packages);
  packages.copy = async (...args) => (began.open(), await go.opened, copy(...args));
  const filling = packages.fill(path.join(root, 'T2-b'), list('1'));
  await began.opened;
  await packages.keep(await install('T3-c', 'new.js'), list('1'), list('2'));
  go.open();
  assert.equal(await filling, 'here');
  assert.ok(existsSync(path.join(root, 'T2-b/node_modules/old.js')));
  // The next change tidies up.
  await packages.keep(await install('T4-d', 'last.js'), list('2'), list('3'));
  assert.deepEqual(readdirSync(root).filter((n) => n.startsWith('shelf-')), [`shelf-${needs(list('3')).key}`]);
});

test('a project without package.json, and packages that are a link, are left alone', async (t) => {
  let seen;
  const { engine, dir, home } = await scriptedCrew(t, ONE, { backend: async ({ cwd }) => void (seen = await lstat(path.join(cwd, 'node_modules')).then((s) => s.isDirectory(), () => false)) }, { isolate: true, files: { 'package.json': manifest('a'), 'node_modules/a/index.js': 'a' } });
  await rename(path.join(dir, 'node_modules'), path.join(home, 'elsewhere'));
  await symlink(path.join(home, 'elsewhere'), path.join(dir, 'node_modules'), 'junction');
  await engine.start('T1');
  assert.equal(seen, false);
  assert.equal(needs(['100644 blob a\tsrc/app.py']), null);
});
