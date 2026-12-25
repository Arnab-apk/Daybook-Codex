// Loads tryout tasks and scores a finished workspace with their hidden checks.
import { createHash } from 'node:crypto';
import { cp, readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { runSandboxed } from './sandbox.js';

export const TASKS_DIR = fileURLToPath(new URL('../../tasks/', import.meta.url));

export async function fingerprint(dir) {
  const hash = createHash('sha256');
  const entries = (await readdir(dir, { recursive: true, withFileTypes: true })).filter((e) => e.isFile());
  const files = entries.map((e) => path.relative(dir, path.join(e.parentPath, e.name)).split(path.sep).join('/')).sort();
  for (const file of files) hash.update(`${file}\0`).update((await readFile(path.join(dir, file), 'utf8')).replaceAll('\r\n', '\n')).update('\0');
  return hash.digest('hex').slice(0, 16);
}

export async function loadTasks() {
  const dirs = (await readdir(TASKS_DIR, { withFileTypes: true })).filter((d) => d.isDirectory()).map((d) => d.name).sort();
  return Promise.all(
    dirs.map(async (id) => {
      const dir = path.join(TASKS_DIR, id);
      const info = JSON.parse(await readFile(path.join(dir, 'task.json'), 'utf8'));
      return {
        ...info,
        id,
        dir,
        prompt: await readFile(path.join(dir, 'prompt.md'), 'utf8'),
        // Editing a task changes this, so old results are not mixed with new.
        version: await fingerprint(dir),
        starter: await fingerprint(path.join(dir, 'starter')),
        check: (await import(pathToFileURL(path.join(dir, 'check.js')).href)).default,
      };
    }),
  );
}

export const copyInto = (task, part, dir) => cp(path.join(task.dir, part), dir, { recursive: true });

/** Runs a script that lives with the task, out of the agent's sight. */
const probeRunner = (task, dir) => async (script, args = [], options = {}) => {
  const result = await runSandboxed(path.join(task.dir, script), args, { cwd: dir, ...options });
  let data = null;
  try {
    data = JSON.parse(result.out.trim().split('\n').pop());
  } catch {
    // The code under test crashed or printed something else.
  }
  return { ...result, data };
};

export async function grade(task, dir) {
  let checks;
  try {
    checks = await task.check({ dir, probe: probeRunner(task, dir), runFile: (file, options) => runSandboxed(path.join(dir, file), [], { cwd: dir, ...options }) });
  } catch (error) {
    checks = [{ name: `could not be checked: ${error.message.split('\n')[0].slice(0, 120)}`, pass: false }];
  }
  const passed = checks.filter((c) => c.pass).length;
  return { checks, passed, total: checks.length, score: checks.length ? passed / checks.length : 0 };
}

/** Builds the check list from names, so a crash still counts every check as failed. */
export const fromProbe = (names, data) => names.map((name) => ({ name, pass: data?.[name] === true }));
