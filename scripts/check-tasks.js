// Proves the tasks themselves are fair: the reference solution must pass every
// hidden check and the untouched starter must not.
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { copyInto, grade, loadTasks } from '../src/tryout/tasks.js';

let bad = 0;
for (const task of await loadTasks()) {
  for (const part of ['solution', 'starter']) {
    const dir = await mkdtemp(path.join(tmpdir(), 'crewdraft-check-'));
    await copyInto(task, part, dir);
    const result = await grade(task, dir);
    await rm(dir, { recursive: true, force: true });
    const ok = part === 'solution' ? result.score === 1 : result.score < 0.5;
    if (!ok) bad++;
    console.log(`${ok ? 'ok  ' : 'BAD '} ${task.id} ${part} ${result.passed}/${result.total}`);
    if (!ok) for (const c of result.checks) if (c.pass !== (part === 'solution')) console.log(`       ${c.pass ? 'passed' : 'failed'}: ${c.name}`);
  }
}
process.exitCode = bad ? 1 : 0;
