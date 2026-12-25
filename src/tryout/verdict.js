// Decides whether a skill earned its place. The question is always "is it
// better than the same agent without it", and "we cannot tell" is an allowed answer.

export const MIN_RUNS = 4;
const SURE = 0.05;
const MIN_GAIN = 0.03;
const MIN_COST_GAP = 0.1;
const SHUFFLES = 4000;

const mean = (list) => list.reduce((a, b) => a + b, 0) / list.length;

// A fixed seed: the same results always give the same verdict.
function randomizer(seed = 20261225) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Chance of a gap this big if the skill made no difference (permutation test).
 * Runs are shuffled only within a task, so an easy task cannot pass for a good
 * skill. Returns the chance for "higher" and for "lower".
 */
export function chance(tasks) {
  const gap = (groups) => mean(groups.map(({ skill, plain }) => mean(skill) - mean(plain)));
  const real = gap(tasks);
  const random = randomizer();
  let higher = 1;
  let lower = 1;
  for (let i = 0; i < SHUFFLES; i++) {
    const mixed = gap(
      tasks.map(({ skill, plain }) => {
        const all = [...skill, ...plain];
        for (let j = all.length - 1; j > 0; j--) {
          const k = Math.floor(random() * (j + 1));
          [all[j], all[k]] = [all[k], all[j]];
        }
        return { skill: all.slice(0, skill.length), plain: all.slice(skill.length) };
      }),
    );
    if (mixed >= real - 1e-9) higher++;
    if (mixed <= real + 1e-9) lower++;
  }
  return { gap: real, higher: higher / (SHUFFLES + 1), lower: lower / (SHUFFLES + 1) };
}

const percent = (n) => `${Math.round(Math.abs(n) * 100)}%`;

/**
 * tasks: [{ skill: runs, plain: runs }], where a run has a score and what it
 * used. The second part says how to read and name that: dollars by default,
 * tokens for a harness that reports no price.
 */
export function judge(tasks, { used = (r) => r.cost, less = 'cheaper', more = 'more expensive', plain: baseline = 'plain Claude', unit = 'usd' } = {}) {
  const usable = tasks.filter((t) => t.skill.length >= MIN_RUNS && t.plain.length >= MIN_RUNS);
  const runs = Math.min(...tasks.flatMap((t) => [t.skill.length, t.plain.length]));
  if (!usable.length) {
    return { verdict: 'unsure', reason: runs > 0 && Number.isFinite(runs) ? `only ${runs} runs each, needs ${MIN_RUNS}` : 'not tested yet', scoreGap: null, costGap: null };
  }
  const score = chance(usable.map((t) => ({ skill: t.skill.map((r) => r.score), plain: t.plain.map((r) => r.score) })));
  const priced = usable.every((t) => [...t.skill, ...t.plain].every((r) => used(r) > 0));
  const cost = priced ? chance(usable.map((t) => ({ skill: t.skill.map((r) => Math.log(used(r))), plain: t.plain.map((r) => Math.log(used(r))) }))) : null;
  const costGap = cost ? Math.exp(cost.gap) - 1 : null;
  const facts = {
    scoreGap: score.gap, costGap,
    evidence: {
      shuffles: SHUFFLES,
      score: { higher: score.higher, lower: score.lower },
      cost: cost && { higher: cost.higher, lower: cost.lower },
      unit,
    },
  };
  const price = costGap === null ? '' : `, ${percent(costGap)} ${costGap < 0 ? less : more}`;

  if (score.gap >= MIN_GAIN && score.higher <= SURE) return { verdict: 'drafted', reason: `passed ${percent(score.gap)} more checks${price}`, ...facts };
  if (score.gap <= -MIN_GAIN && score.lower <= SURE) return { verdict: 'cut', reason: `passed ${percent(score.gap)} fewer checks${price}`, ...facts };
  // An inconclusive quality test cannot establish a tie. Break ties on cost
  // only for identical observed scores on every task, regardless of run order.
  const sorted = (runs) => runs.map((r) => r.score).sort((a, b) => a - b);
  const tied = tasks.every(({ skill, plain }) => {
    if (skill.length < MIN_RUNS || skill.length !== plain.length) return false;
    const other = sorted(plain);
    return sorted(skill).every((s, i) => Number.isFinite(s) && s === other[i]);
  });
  if (cost && tied && costGap <= -MIN_COST_GAP && cost.lower <= SURE) return { verdict: 'drafted', reason: `matching observed scores, ${percent(costGap)} ${less}`, ...facts };
  if (cost && tied && costGap >= MIN_COST_GAP && cost.higher <= SURE) return { verdict: 'cut', reason: `matching observed scores, ${percent(costGap)} ${more}`, ...facts };
  return { verdict: 'benched', reason: `no clear difference from ${baseline}`, ...facts };
}

/** The winner of one heat, or null when the agent did just as well without a skill. */
export function pickWinner(results) {
  const rank = (r) => [-(r.scoreGap ?? 0), r.costGap ?? 0];
  return (
    results
      .filter((r) => r.verdict === 'drafted')
      .sort((a, b) => rank(a)[0] - rank(b)[0] || rank(a)[1] - rank(b)[1])[0] ?? null
  );
}
