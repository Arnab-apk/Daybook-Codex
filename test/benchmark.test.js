import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { preview, results, runHeats } from '../src/tryout/heats.js';
import { saveRun } from '../src/tryout/store.js';
import { cli } from './helpers/cli.js';

function heat() {
  return { need: 'ui', task: { id: 'form', version: '1' },
    arms: [{ plain: true, name: 'plain Claude', runs: [] }, { name: 'design', sha256: 'a', runs: [] }] };
}

test('preview counts reusable runs without changing the heat or running an agent', async (t) => {
  const cache = await mkdtemp(path.join(tmpdir(), 'preview-'));
  const old = process.env.CREWDRAFT_CACHE;
  process.env.CREWDRAFT_CACHE = cache;
  t.after(async () => {
    if (old === undefined) delete process.env.CREWDRAFT_CACHE;
    else process.env.CREWDRAFT_CACHE = old;
    await rm(cache, { recursive: true, force: true });
  });
  const h = heat();
  const options = { model: 'sonnet', perRun: 0.5, budget: 0.25, rounds: 4 };
  await saveRun({ ...options, task: h.task }, { score: 0.5, model: 'm' });
  const p = await preview([h], options);
  assert.deepEqual([p.saved, p.remaining, p.canStart, p.fullCapUsd, p.fitsAtCap], [1, 7, false, 3.5, false]);
  assert.deepEqual(h, heat());
  const actual = await runHeats([h], options);
  assert.deepEqual([actual.saved, actual.total, actual.done], [p.saved, p.remaining, 0]);
  assert.equal((await preview([h], { ...options, model: 'other' })).saved, 0);
});

test('reports measured samples and refuses to award wins for model drift', () => {
  const h = heat();
  for (const arm of h.arms) {
    arm.runs = Array.from({ length: 5 }, () => ({ score: arm.plain ? 0 : 1, cost: 0.1, model: 'm', ms: 40 }));
    arm.runs[0].usage = { fresh: 10, cached: 90, writes: 0, output: 12 };
  }
  const [row] = results([h]);
  assert.equal(row.baseline.meanScore, 0);
  assert.equal(row.winner.meanScore, 1);
  assert.equal(row.winner.usage.missing, 4);
  assert.equal(row.winner.usage.hitRate, 0.9);
  assert.ok(row.winner.evidence.score.higher < 0.05);
  h.arms[1].runs[0].model = 'different';
  assert.equal(results([h])[0].winner, null);
  assert.equal(results([h])[0].rivals[0].verdict, 'unsure');
});

test('plan takes precedence over --yes and cannot silently start a draft', async () => {
  const run = await cli(['tryout', 'photo app', '--plan', '--yes', '--json'], { env: { CREWDRAFT_CATALOG: 'none' } });
  assert.equal(run.code, 0, run.err);
  assert.equal(run.json().remaining, 0);
  assert.match((await cli(['photo app', '--plan', '--yes'])).err, /Use --plan/);
});
