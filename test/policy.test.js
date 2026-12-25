import { test } from 'node:test';
import assert from 'node:assert/strict';
import { allocation, chooseMode, forecast } from '../src/crew/policy.js';
import { main } from '../src/cli.js';

test('budget modes reserve concurrent turns and shrink only within the remaining balance', () => {
  const meter = { limit: 2, spent: 1.1, perTurn: 1, unit: '' };
  assert.equal(allocation(meter, 0, 'balanced').fits, false);
  assert.equal(allocation(meter, 0, 'eco').cap, 0.5);
  assert.equal(allocation(meter, 0.5, 'eco').fits, false);
  assert.deepEqual(allocation(meter, 0.5, 'adaptive', { title: 'Security review' }), { selected: 'performance', cap: 0.4, fits: true });
  assert.equal(allocation(meter, 0.66, 'adaptive').fits, false);
  const tokens = { limit: 100, perTurn: 31, spent: 0, unit: ' tokens' };
  assert.equal(allocation(tokens, 0, 'eco').cap, 15);
  assert.equal(allocation(tokens, 99, 'adaptive').fits, false);
});

test('adaptive routing favors complex work even with a low balance', () => {
  assert.equal(chooseMode('adaptive', { title: 'Docs' }, 1), 'eco');
  assert.equal(chooseMode('adaptive', { title: 'Ship', after: ['T1', 'T2'] }, 0.2), 'performance');
  assert.equal(chooseMode('adaptive', { title: 'Ship' }, 1), 'balanced');
});

test('forecast separates currencies, ignores unusable samples and limits history', () => {
  const meters = { usd: { limit: 4, spent: 1 }, tokens: { limit: 1000, spent: 100 } };
  const samples = { claude: [0, 1, 1, null], codex: [9999, ...Array(20).fill(100)] };
  const result = forecast({ meters, samples });
  assert.equal(result.usd.estimatedTurns, null);
  assert.deepEqual(result.tokens, { left: 900, samples: 20, averagePerTurn: 100, estimatedTurns: 9 });
  assert.deepEqual(forecast(), {});
});

test('invalid modes and option-like model names fail before opening the crew', async () => {
  await assert.rejects(main(['open', '--mode', 'unknown']), /Choose --mode/);
  await assert.rejects(main(['open', '--eco-codex=--flag']), /Invalid model/);
});
