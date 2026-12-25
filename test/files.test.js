import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { globToRegExp, toolbox } from '../src/tryout/files.js';

async function box(t) {
  const home = await mkdtemp(path.join(tmpdir(), 'crewdraft-files-'));
  t.after(() => rm(home, { recursive: true, force: true }));
  const dir = path.join(home, 'work');
  await mkdir(path.join(dir, 'src'), { recursive: true });
  await writeFile(path.join(home, 'secret.txt'), 'secret');
  await writeFile(path.join(home, 'work-too.txt'), 'neighbour');
  await writeFile(path.join(dir, 'src/a.js'), 'one\ntwo $& two\nthree\n');
  const { call } = toolbox(dir);
  return { home, dir, ok: (name, args) => { const r = call(name, args); assert.ok(r.ok, r.text); return r.text; }, no: (name, args) => { const r = call(name, args); assert.ok(!r.ok, r.text); return r.text; } };
}

test('read, write, edit, find and search in one folder', async (t) => {
  const { ok, no, dir } = await box(t);
  assert.equal(ok('Read', { path: 'src/a.js' }), 'one\ntwo $& two\nthree\n');
  assert.equal(ok('Read', { path: 'src/a.js', offset: 2, limit: 1 }), 'two $& two');
  ok('Write', { path: 'new/deep/b.css', content: 'x' });
  assert.equal(await readFile(path.join(dir, 'new/deep/b.css'), 'utf8'), 'x');
  ok('Edit', { path: 'src/a.js', old_string: 'one', new_string: '$& $1' });
  assert.match(await readFile(path.join(dir, 'src/a.js'), 'utf8'), /^\$& \$1\n/);
  assert.match(no('Edit', { path: 'src/a.js', old_string: 'two', new_string: '2' }), /2 times/);
  ok('Edit', { path: 'src/a.js', old_string: 'two', new_string: '2', replace_all: true });
  assert.match(no('Edit', { path: 'src/a.js', old_string: 'two', new_string: '2' }), /not in src\/a\.js/);
  assert.equal(ok('Glob', { pattern: '**/*.{js,css}' }), 'new/deep/b.css\nsrc/a.js');
  assert.equal(ok('Glob', { pattern: '*.js' }), 'No files found.');
  assert.equal(ok('Grep', { pattern: '^THR', ignore_case: true }), 'src/a.js:3: three');
  assert.equal(ok('Grep', { pattern: 'three', path: 'new' }), 'Nothing found.');
  assert.match(no('Grep', { pattern: '(' }), /Invalid regular expression/);
  assert.match(no('Bash', { command: 'ls' }), /no tool called Bash/);
  assert.match(no('constructor', {}), /no tool/);
  assert.match(no('Read', null), /Give a path/);
});

test('nothing outside the folder can be read or written', async (t) => {
  const { no, home, dir } = await box(t);
  for (const p of ['../secret.txt', path.join(home, 'secret.txt'), 'src/../../secret.txt', '../work-too.txt', '..', '/etc/passwd', 'a\0b', '']) {
    assert.doesNotMatch(no('Read', { path: p }), /neighbour|root:/);
    no('Write', { path: p, content: 'x' });
  }
  assert.equal(await readFile(path.join(home, 'secret.txt'), 'utf8'), 'secret');
  if (process.platform === 'win32') {
    for (const p of ['a.txt:hidden', 'NUL', 'src\\con.txt', 'C:\\Windows\\win.ini', '\\\\server\\share']) no('Write', { path: p, content: 'x' });
    return;
  }
  await symlink(home, path.join(dir, 'out'));
  await symlink(path.join(home, 'secret.txt'), path.join(dir, 'file'));
  await symlink(path.join(home, 'made-by-link.txt'), path.join(dir, 'later'));
  no('Read', { path: 'out/secret.txt' });
  no('Read', { path: 'file' });
  no('Write', { path: 'out/x.txt', content: 'x' });
  no('Write', { path: 'later', content: 'x' });
  assert.ok(!existsSync(path.join(home, 'made-by-link.txt')));
});

test('a pattern that takes forever does not stop everything', async (t) => {
  const { no, dir } = await box(t);
  await writeFile(path.join(dir, 'long.txt'), `${'a'.repeat(60)}!`);
  const started = Date.now();
  assert.match(no('Grep', { pattern: '^(a+)+$' }), /takes too long/);
  assert.ok(Date.now() - started < 10_000);
});

test('patterns for names', () => {
  assert.ok(globToRegExp('**/*.js').test('a.js'));
  assert.ok(globToRegExp('**/*.js').test('x/y/a.js'));
  assert.ok(!globToRegExp('*.js').test('x/a.js'));
  assert.ok(globToRegExp('.claude/**').test('.claude/skills/x/SKILL.md'));
  assert.ok(!globToRegExp('a.js').test('abjs'));
});
