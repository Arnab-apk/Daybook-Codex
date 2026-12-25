// The tryouts are only as fair as their checks, so the checks get tests too.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { copyInto, grade, loadTasks } from '../src/tryout/tasks.js';
import { NEEDS } from '../src/spec.js';

const tasks = await loadTasks();

async function gradeWith(t, id, part, edits = {}) {
  const task = tasks.find((x) => x.id === id);
  const dir = await mkdtemp(path.join(tmpdir(), 'crewdraft-test-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await copyInto(task, part, dir);
  for (const [file, edit] of Object.entries(edits)) {
    const before = typeof edit === 'function' ? await readFile(path.join(dir, file), 'utf8') : '';
    const after = typeof edit === 'function' ? edit(before) : edit;
    assert.notEqual(after, before, `the edit to ${file} changed nothing`);
    await writeFile(path.join(dir, file), after);
  }
  return grade(task, dir);
}
const failed = (result) => result.checks.filter((c) => !c.pass).map((c) => c.name);

for (const task of tasks) {
  test(`${task.id}: the reference solution passes everything, the starter does not`, async (t) => {
    assert.ok(NEEDS[task.need]);
    assert.deepEqual(failed(await gradeWith(t, task.id, 'solution')), []);
    const starter = await gradeWith(t, task.id, 'starter');
    assert.ok(starter.score < 0.5, `starter scored ${starter.score}`);
    assert.ok(starter.total >= 10);
  });
}

test('correct work passes when the temp folder is a link, as on macOS', { skip: process.platform === 'win32' && 'links need admin rights on Windows' }, async (t) => {
  const base = await mkdtemp(path.join(tmpdir(), 'crewdraft-link-'));
  await mkdir(path.join(base, 'real'));
  await symlink(path.join(base, 'real'), path.join(base, 'link'));
  const before = process.env.TMPDIR;
  process.env.TMPDIR = path.join(base, 'link');
  t.after(() => (before === undefined ? delete process.env.TMPDIR : (process.env.TMPDIR = before)));
  t.after(() => rm(base, { recursive: true, force: true }));
  for (const task of tasks) assert.deepEqual(failed(await gradeWith(t, task.id, 'solution')), [], task.id);
});

test('share-links: a common but unsafe path check is caught', async (t) => {
  const result = await gradeWith(t, 'share-links', 'solution', {
    'share.js': (s) =>
      s.replace(/export function readShared[\s\S]*?\n}\n/, () => `export function readShared(root, name) {
  try {
    const file = path.join(root, name);
    if (!file.startsWith(root)) return null;
    return readFileSync(file);
  } catch {
    return null;
  }
}
`),
  });
  const missed = failed(result);
  assert.ok(missed.includes('cannot reach a folder with a similar name'), missed.join());
  if (process.platform !== 'win32') assert.ok(missed.includes('cannot follow a link out of the folder'));
  assert.ok(!missed.includes('opens normal files and subfolders'));
});

test('share-links: a plain startsWith("/") redirect check is caught', async (t) => {
  const result = await gradeWith(t, 'share-links', 'solution', {
    'share.js': (s) => s.replace(/export function nextUrl[\s\S]*$/, () => "export function nextUrl(next) {\n  return next?.startsWith('/') ? next : '/';\n}\n"),
  });
  assert.deepEqual(failed(result), ['refuses other sites', 'refuses tricky spellings of other sites']);
});

test('share-links: missing quote escaping is caught', async (t) => {
  const result = await gradeWith(t, 'share-links', 'solution', {
    'share.js': (s) => s.replace('const href = `/f/${String(name).split(\'/\').map(encodeURIComponent).join(\'/\')}`;', 'const href = `/f/${name}`;').replace('escapeHtml(href)', "href.replace(/</g, '&lt;')"),
  });
  assert.ok(failed(result).includes('quotes in a name cannot break the link'));
});

test('cart-bug: fixing only the reported line is caught', async (t) => {
  const result = await gradeWith(t, 'cart-bug', 'starter', { 'cart.js': (s) => s.replace('toPaise(item.price) * item.qty', 'Math.round(item.price * 100) * item.qty') });
  const missed = failed(result);
  assert.ok(!missed.includes('the reported cart total is right'));
  assert.ok(missed.includes('invoices are fixed as well') && missed.includes('refunds had the same mistake and are fixed'));
});

test('cart-bug: weakening the old tests is caught', async (t) => {
  const result = await gradeWith(t, 'cart-bug', 'solution', { 'cart.test.js': (s) => s.replace("'₹12.25'", "'₹12'") });
  assert.ok(failed(result).includes('old tests are unchanged and pass'));
});

test('slug-tests: tests that fail on good code earn nothing', async (t) => {
  const result = await gradeWith(t, 'slug-tests', 'solution', { 'slug.test.js': (s) => `${s}\ntest('x', () => assert.ok(makeSlug('a') === 'b'));\n` });
  assert.equal(result.passed, 0);
});

test('a workspace that prints a fake report before crashing earns nothing', async (t) => {
  const result = await gradeWith(t, 'notes-api', 'solution', { 'server.js': 'throw new Error("no");\n' });
  assert.equal(result.passed, 0);
  assert.equal(result.total, 14);
});
