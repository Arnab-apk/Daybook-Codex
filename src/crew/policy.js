export const MODES = ['balanced', 'eco', 'adaptive', 'performance'];

// Model names come only from explicit CLI flags, never task text or a crew card.
export function chooseMode(mode, task, remaining) {
  if (mode !== 'adaptive') return mode;
  if (!task) return 'balanced';
  if (task.after?.length >= 2 || /\b(migration|security|concurrency|architecture|auth|payments)\b/i.test(task.title)) return 'performance';
  if (remaining <= 0.25 || /\b(readme|docs|rename|typo|formatting|comments)\b/i.test(task.title)) return 'eco';
  return 'balanced';
}

export function allocation(meter, reserved, mode, task) {
  const available = Math.max(0, meter.limit - meter.spent - reserved);
  const selected = chooseMode(mode, task, available / meter.limit);
  const floor = meter.unit ? 1 : 0.01;
  const normal = meter.perTurn;
  const min = Math.min(normal, Math.max(floor, normal / 4));
  const wanted = selected === 'eco' ? Math.min(normal, Math.max(floor, normal / 2)) : normal;
  let cap = mode === 'adaptive' ? Math.min(available, wanted) : wanted;
  if (cap !== normal) cap = Math.floor((cap + 1e-9) / floor) / (meter.unit ? 1 : 100);
  return { selected, cap, fits: cap >= min && cap <= available + 1e-9 };
}

export function forecast(crew) {
  const result = {};
  for (const [unit, harness] of [['usd', 'claude'], ['tokens', 'codex']]) {
    const m = crew?.meters?.[unit];
    if (!m) continue;
    const left = Math.max(0, m.limit - m.spent);
    const history = (crew.samples?.[harness] ?? []).filter((n) => Number.isFinite(n) && n > 0).slice(-20);
    const mean = history.length < 3 ? null : history.reduce((sum, n) => sum + n, 0) / history.length;
    result[unit] = { left, samples: history.length, averagePerTurn: mean, estimatedTurns: mean ? Math.floor(left / mean) : null };
  }
  return result;
}
