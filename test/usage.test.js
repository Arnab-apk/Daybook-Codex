import { test } from 'node:test';
import assert from 'node:assert/strict';
import { codexUsage, claudeUsage, difference, mergeUsage, percent, report } from '../src/crew/usage.js';

test('weighted hit rate counts writes once, skips missing observations and excludes output', () => {
  const a = claudeUsage({ input_tokens: 1, cache_creation_input_tokens: 2, cache_read_input_tokens: 7, output_tokens: 99 });
  const b = codexUsage({ inputTokens: 90, cachedInputTokens: 13, outputTokens: 1 });
  const { total } = report({ front: { usage: { claude: mergeUsage(a), codex: mergeUsage(b, null) } } });
  assert.deepEqual([total.input, total.output, total.hitRate, total.missing], [100, 100, 0.2, 1]);
  assert.equal(percent(0.99999), '>99.9%');
  assert.equal(percent(1), '100.0%');
});

test('missing or regressed counters are never reported as hits', () => {
  assert.equal(mergeUsage(null).hitRate, null);
  assert.equal(claudeUsage({}), null);
  assert.equal(codexUsage({ inputTokens: 5, cachedInputTokens: 6, outputTokens: 1 }), null);
  const u = codexUsage({ inputTokens: 10, cachedInputTokens: 4, outputTokens: 8 });
  assert.equal(difference(u, { ...u, output: 9 }), null);
  assert.deepEqual(difference(u, u), { cached: 0, output: 0, fresh: 0, writes: 0 });
});
