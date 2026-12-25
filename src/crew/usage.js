// All buckets are disjoint. A missing counter is different from a measured zero.
const fields = ['fresh', 'cached', 'writes', 'output'];
const valid = (n) => Number.isSafeInteger(n) && n >= 0;

export function codexUsage(u) {
  if (!u || ![u.inputTokens, u.cachedInputTokens, u.outputTokens].every(valid) || u.cachedInputTokens > u.inputTokens) return null;
  return { fresh: u.inputTokens - u.cachedInputTokens, cached: u.cachedInputTokens, writes: 0, output: u.outputTokens };
}

export function claudeUsage(u) {
  if (!u || ![u.input_tokens, u.cache_read_input_tokens, u.cache_creation_input_tokens, u.output_tokens].every(valid)) return null;
  return { fresh: u.input_tokens, cached: u.cache_read_input_tokens, writes: u.cache_creation_input_tokens, output: u.output_tokens };
}

export function difference(total, previous) {
  if (!total || fields.some((k) => total[k] < (previous?.[k] ?? 0))) return null;
  return Object.fromEntries(fields.map((k) => [k, total[k] - (previous?.[k] ?? 0)]));
}

export function mergeUsage(...samples) {
  const sum = { fresh: 0, cached: 0, writes: 0, output: 0, measured: 0, missing: 0 };
  for (const u of samples) {
    if (!fields.every((k) => valid(u?.[k]))) {
      sum.missing++;
      continue;
    }
    for (const k of fields) sum[k] += u[k];
    sum.measured += u.measured ?? 1;
    sum.missing += u.missing ?? 0;
  }
  const input = sum.fresh + sum.cached + sum.writes;
  return { ...sum, input, hitRate: input ? sum.cached / input : null };
}

export function report(agents) {
  const rows = Object.entries(agents).flatMap(([id, a]) =>
    Object.entries(a.usage ?? {}).map(([harness, u]) => ({ id, harness, ...mergeUsage(u) })));
  return { total: mergeUsage(...rows), rows };
}

export function percent(rate) {
  if (rate == null) return 'n/a';
  return rate < 1 && rate >= 0.9995 ? '>99.9%' : (rate * 100).toFixed(1) + '%';
}

export function lines({ total, rows }) {
  if (!total.measured) return ['No measured crew turns yet.'];
  return [
    'Input ' + total.input + '   Output ' + total.output,
    'Fresh ' + total.fresh + '   Cache writes ' + total.writes,
    'Cache reads ' + total.cached + '   Hit rate ' + percent(total.hitRate),
    'Turns measured ' + total.measured + '   Missing ' + total.missing,
    '',
    ...rows.map((r) => r.id + ' / ' + r.harness + '   ' + percent(r.hitRate) + '   ' + r.input + ' in   ' + r.output + ' out'),
  ];
}
