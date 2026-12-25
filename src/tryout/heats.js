// Runs the tryouts: for each need, every rival and the same agent without a
// skill do the same task several times. Emits events so any screen can follow along.
import { mergeUsage } from '../crew/usage.js';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { AgentError } from './agent.js';
import { RUNNERS } from './runners.js';
import { savedRuns, saveRun } from './store.js';
import { copyInto, fingerprint, grade } from './tasks.js';
import { judge, pickWinner } from './verdict.js';

export const PLAIN = RUNNERS.claude.plain;
const runnerOf = (heat) => RUNNERS[heat?.harness ?? 'claude'];

/** One heat per need that has a task and at least one candidate. All on one harness. */
export function planHeats(slots, tasks, harness = 'claude') {
  return slots
    .filter((slot) => !slot.topic)
    .map((slot) => {
      const task = tasks.find((t) => t.need === slot.need);
      if (!task || !slot.candidates.length) return null;
      const arms = [{ name: RUNNERS[harness].plain, plain: true }, ...slot.candidates.map((c) => ({ name: c.skill.name, id: c.skill.id, sha256: c.files.sha256, files: c.files }))];
      return { harness, need: slot.need, label: slot.label, task, arms: arms.map((a) => ({ ...a, runs: [] })) };
    })
    .filter(Boolean);
}

export async function writeSkill(files, dir) {
  for (const file of files) {
    const target = path.join(dir, file.path);
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, file.data);
  }
}

async function runOnce({ heat, arm, model, perRun, signal, agent }) {
  const place = await mkdtemp(path.join(tmpdir(), 'crewdraft-run-'));
  const cwd = path.join(place, 'work');
  try {
    await copyInto(heat.task, 'starter', cwd);
    // Everyone starts from the same files, or the comparison means nothing.
    if (heat.task.starter && (await fingerprint(cwd)) !== heat.task.starter) throw new Error(`The starting files of ${heat.task.id} were changed.`);
    let skillFile;
    if (!arm.plain) {
      const home = `.claude/skills/${arm.files.name}`;
      await writeSkill(arm.files.files, path.join(cwd, home));
      // This is also how a crew member gets its skill: the full text, up front. Kept outside the workspace so the agent cannot edit it.
      skillFile = path.join(place, 'skill.md');
      await writeFile(skillFile, `# Skill: ${arm.files.name}\n\nThis skill is loaded for your work. Its other files are in \`${home}/\`. Follow it where it applies.\n\n${arm.files.body}`);
    }
    const usage = await agent(heat.task.prompt, { cwd, model, perRun, skillFile, signal });
    const result = await grade(heat.task, cwd);
    const { id: harness, rules } = runnerOf(heat);
    return { ...usage, harness, rules, score: result.score, passed: result.passed, total: result.total, failed: result.checks.filter((c) => !c.pass).map((c) => c.name) };
  } finally {
    await rm(place, { recursive: true, force: true, maxRetries: 3 });
  }
}

function summarize(runs, { unit }) {
  const mean = (key) => runs.length && runs.every((r) => Number.isFinite(r[key]))
    ? runs.reduce((sum, r) => sum + r[key], 0) / runs.length : null;
  return {
    runs: runs.length,
    models: [...new Set(runs.map((r) => r.model).filter(Boolean))],
    meanScore: mean('score'),
    meanCostUsd: runs.every((r) => r.cost > 0) ? mean('cost') : null,
    ...(unit === 'tokens' && { meanTokens: runs.every((r) => r.tokens > 0) ? mean('tokens') : null }),
    meanMs: mean('ms'),
    usage: mergeUsage(...runs.map((r) => r.usage)),
  };
}

/** Why two groups of runs cannot be compared, or null when they can. */
function unlike(runs) {
  const several = (key, usual) => new Set(runs.map((r) => r[key] ?? usual).filter((v) => v !== undefined)).size > 1;
  if (several('harness')) return 'done with different tools, they cannot be compared';
  if (several('rules')) return 'different tool limits, run it again';
  if (several('model')) return 'different models, rerun with a pinned model';
  if (several('effort', null)) return 'different thinking effort, run it again';
  return null;
}

export function results(heats) {
  return heats.map((heat) => {
    const runner = runnerOf(heat);
    const plain = heat.arms.find((a) => a.plain);
    const baseline = summarize(plain.runs, runner);
    const rivals = heat.arms.filter((a) => !a.plain).map((arm) => {
      const sample = summarize(arm.runs, runner);
      const reason = unlike([...plain.runs, ...arm.runs]);
      const decision = reason
        ? { verdict: 'unsure', reason, scoreGap: null, costGap: null }
        : judge([{ skill: arm.runs, plain: plain.runs }], runner);
      return { id: arm.id, name: arm.name, sha256: arm.sha256, ...sample, ...decision };
    });
    return { harness: runner.id, need: heat.need, label: heat.label, task: heat.task.id, version: heat.task.version, baseline, rivals, winner: pickWinner(rivals) };
  });
}

// Both the preview and the scheduler read the same cache keys and round limits.
async function cached(heat, arm, { model, perRun, rounds }) {
  const { id: harness, rules } = runnerOf(heat);
  return (await savedRuns({ ...arm, harness, rules, task: heat.task, model, perRun })).slice(-rounds);
}

/** One budget has one unit, so all heats of a tryout run on the same harness. */
function onlyRunner(heats, harness) {
  const runner = harness ? RUNNERS[harness] : runnerOf(heats[0]);
  if (heats.some((h) => runnerOf(h) !== runner)) throw new Error('One tryout runs on one harness.');
  return runner;
}

export async function preview(heats, { harness, model, rounds = 5, ...given } = {}) {
  const runner = onlyRunner(heats, harness);
  const { perRun = runner.perRun, budget = runner.budget } = given;
  const tasks = [];
  let saved = 0;
  let remaining = 0;
  for (const heat of heats) {
    const arms = [];
    for (const arm of heat.arms) {
      const runs = await cached(heat, arm, { model, perRun, rounds });
      saved += runs.length;
      remaining += rounds - runs.length;
      arms.push({ name: arm.name, saved: runs.length, remaining: rounds - runs.length });
    }
    tasks.push({ task: heat.task.id, need: heat.need, arms });
  }
  const fullCap = remaining * perRun;
  // Named by unit, so nobody adds dollars and tokens by accident.
  const sums = runner.unit === 'usd' ? { perRunUsd: perRun, fullCapUsd: fullCap, budgetUsd: budget } : { perRunTokens: perRun, fullCapTokens: fullCap, budgetTokens: budget };
  return { harness: runner.id, model, rounds, saved, remaining, ...sums,
    fitsAtCap: fullCap <= budget + 1e-9, canStart: remaining > 0 && budget + 1e-9 >= perRun, tasks };
}

/**
 * Starts a run only if its whole cap still fits in the budget. One job is
 * finished before the next begins, so a small budget gives a few clear answers
 * and not many half ones. Within a job the sides take turns, so stopping early
 * leaves them with a similar number of runs.
 */
export async function runHeats(heats, { harness, rounds = 5, parallel = 3, model, signal, onEvent = () => {}, ...given } = {}) {
  const runner = onlyRunner(heats, harness);
  const { budget = runner.budget, perRun = runner.perRun, agent = runner.run } = given;
  let saved = 0;
  for (const heat of heats) {
    for (const arm of heat.arms) {
      arm.runs = await cached(heat, arm, { model, perRun, rounds });
      saved += arm.runs.length;
    }
  }
  const jobs = [];
  for (const heat of heats) for (let round = 0; round < rounds; round++) for (const arm of heat.arms) if (arm.runs.length <= round) jobs.push({ heat, arm, round });
  const total = jobs.length;
  onEvent({ type: 'plan', total, saved });

  let spent = 0;
  let done = 0;
  let stopped = null;
  const active = new Set();
  const limits = () => (signal?.aborted ? 'cancelled' : spent + (active.size + 1) * perRun > budget + 1e-9 ? 'budget' : null);

  while (jobs.length || active.size) {
    while (jobs.length && active.size < parallel && !stopped) {
      const limit = limits();
      if (limit === 'budget' && active.size) break; // A cheap finish may free up room.
      if (limit) {
        stopped = { why: limit };
        break;
      }
      const job = jobs.shift();
      const { heat, arm } = job;
      onEvent({ type: 'start', heat, arm, round: job.round });
      const work = runOnce({ heat, arm, model, perRun, signal, agent })
        .then(async (run) => {
          spent += runner.used(run);
          arm.runs.push(run);
          done++;
          await saveRun({ ...arm, harness: runner.id, task: heat.task, model, perRun }, run);
          onEvent({ type: 'done', heat, arm, run, spent, done, total });
        })
        .catch((error) => {
          onEvent({ type: 'failed', heat, arm, message: error.message });
          // A sign-in problem or a rate limit will hit every run. Stop, keep
          // what is finished, and the next try picks up from here.
          if (!(error instanceof AgentError)) stopped ??= { why: 'error', message: error.stack };
          else stopped ??= signal?.aborted ? { why: 'cancelled' } : { why: 'agent', message: error.message };
        })
        .finally(() => active.delete(work));
      active.add(work);
    }
    if (!active.size) break;
    await Promise.race(active);
  }
  onEvent({ type: 'end', stopped, spent, done, total });
  return { harness: runner.id, unit: runner.unit, results: results(heats), spent, done, total, saved, stopped };
}
