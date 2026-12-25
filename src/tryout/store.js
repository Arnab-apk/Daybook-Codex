// Remembers tryout runs, so nobody pays twice for the same test.
import { createHash } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { cacheDir } from '../skills.js';

const KEEP_DAYS = 30;

// Bump when tryouts change in a way that makes old results unfair to compare.
const RULES = 2;

function fileFor({ sha256, task, model, perRun }) {
  const key = [RULES, sha256 ?? 'plain', task.id, task.version, perRun, model ?? 'default'].join('\n');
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

export async function savedRuns(arm) {
  const runs = (await load(fileFor(arm))).filter((r) => Date.now() - Date.parse(r.at) < KEEP_DAYS * 864e5);
  // "sonnet" can point to a new model next month. Do not mix the two.
  const latest = runs.at(-1)?.model;
  return runs.filter((r) => r.model === latest);
}

const queues = new Map();
export function saveRun(arm, run) {
  const file = fileFor(arm);
  const job = (queues.get(file) ?? Promise.resolve()).then(async () => {
    await mkdir(path.dirname(file), { recursive: true });
    const runs = [...(await load(file)), { ...run, at: new Date().toISOString() }];
    const temp = `${file}.${process.pid}.tmp`;
    await writeFile(temp, JSON.stringify({ skill: arm.sha256 ? arm.name : null, task: arm.task.id, model: arm.model ?? null, runs }));
    await rename(temp, file);
  });
  queues.set(file, job.catch(() => {}));
  return job;
}
