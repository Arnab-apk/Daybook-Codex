// Remembers tryout runs, so nobody pays twice for the same test.
import { createHash } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { cacheDir } from '../skills.js';

const KEEP_DAYS = 30;

// Bump when tryouts change in a way that makes old results unfair to compare.
const RULES = 2;

/** What Claude Code runs were allowed to do before this was written down with each run. */
const FIRST_RULES = 'restricted: Read,Edit,Write,Glob,Grep';

// Harness, model, task, skill and cap each give results of their own. Claude
// Code came first and has no name here, so results you paid for stay valid.
function fileFor({ harness = 'claude', sha256, task, model, perRun }) {
  const key = [RULES, ...(harness === 'claude' ? [] : [harness]), sha256 ?? 'plain', task.id, task.version, perRun, model ?? 'default'].join('\n');
  return path.join(cacheDir(), 'results', `${createHash('sha256').update(key).digest('hex').slice(0, 32)}.json`);
}

async function load(file) {
  try {
    const { runs } = JSON.parse(await readFile(file, 'utf8'));
    return Array.isArray(runs) ? runs : [];
  } catch {
    return [];
  }
}

/** Runs that may be compared with a new one: done lately, with the same limits, by the same model. */
export async function savedRuns(arm) {
  const { rules = FIRST_RULES } = arm;
  const runs = (await load(fileFor(arm))).filter((r) => Date.now() - Date.parse(r.at) < KEEP_DAYS * 864e5 && (r.rules ?? FIRST_RULES) === rules);
  // "sonnet" can point to a new model next month. Do not mix the two.
  const latest = runs.at(-1);
  return runs.filter((r) => r.model === latest.model && (r.effort ?? null) === (latest.effort ?? null));
}

const queues = new Map();
export function saveRun(arm, run) {
  const file = fileFor(arm);
  const job = (queues.get(file) ?? Promise.resolve()).then(async () => {
    await mkdir(path.dirname(file), { recursive: true });
    const runs = [...(await load(file)), { ...run, at: new Date().toISOString() }];
    const temp = `${file}.${process.pid}.tmp`;
    await writeFile(temp, JSON.stringify({ harness: arm.harness ?? 'claude', skill: arm.sha256 ? arm.name : null, task: arm.task.id, model: arm.model ?? null, runs }));
    await rename(temp, file);
  });
  queues.set(file, job.catch(() => {}));
  return job;
}
