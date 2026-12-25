import { test } from 'node:test';
import assert from 'node:assert/strict';
import { History } from '../src/crew/history.js';
import { relevant } from '../src/crew/index.js';
import { savedRuns, saveRun } from '../src/tryout/store.js';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

test('concurrent agents reuse one immutable index and skip links and hidden files', async () => {
  const h = new History(process.cwd(), 'unused');
  const hash = 'a'.repeat(40);
  let calls = 0;
  h.git = async () => {
    calls++;
    return ['100644 blob ' + hash + '\tsrc/forms/booking.js', '100644 blob ' + hash + '\t.env', '120000 blob ' + hash + '\tbooking', '100644 blob ' + hash + '\tprivate/key.pem'].join('\0');
  };
  const [index, other] = await Promise.all([h.index(hash), h.index(hash)]);
  assert.equal(index, other);
  assert.equal(index.length, 1);
  assert.deepEqual(relevant(index, 'Fix booking forms'), ['src/forms/booking.js']);
  await h.index('b'.repeat(40));
  assert.equal(calls, 2);
});

test('failed git reads are retried and diffs use both tree ids', async () => {
  const h = new History(process.cwd(), 'unused');
  let n = 0;
  h.compare = async () => { if (!n++) throw Error('busy'); return []; };
  await assert.rejects(h.files('a','b'));
  await h.files('a','b');
  await h.files('a','b');
  await h.files('a','c');
  assert.equal(n, 3);
});

test('tryout scores under another cap are not comparable', async (t) => {
  const dir = await mkdtemp(path.join(tmpdir(), 'crew-cap-'));
  t.after(() => rm(dir, { force: true, recursive: true }));
  const old = process.env.CREWDRAFT_CACHE;
  process.env.CREWDRAFT_CACHE = dir;
  t.after(() => { if (old === undefined) delete process.env.CREWDRAFT_CACHE; else process.env.CREWDRAFT_CACHE = old; });
  const arm = { model: 'test', task: { id: 'api', version: 'v1' }, perRun: 0.2 };
  await saveRun(arm, { model: 'test', score: 1 });
  assert.equal((await savedRuns(arm)).length, 1);
  assert.equal((await savedRuns({ ...arm, perRun: 0.3 })).length, 0);
});
