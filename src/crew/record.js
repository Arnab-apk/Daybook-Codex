// What this computer remembers about a crew: whether you trust the folder, and
// where each agent left off. Kept outside the project on purpose. A file in the
// project could come from someone else, with a limit or an approval you never
// gave.
import { createHash } from 'node:crypto';
import { existsSync, realpathSync } from 'node:fs';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { cacheDir } from '../skills.js';

const fileFor = (dir, ending = 'json') => {
  const place = path.resolve(dir);
  const real = existsSync(place) ? realpathSync(place) : place;
  return path.join(cacheDir(), 'crews', `${createHash('sha256').update(real).digest('hex').slice(0, 24)}.${ending}`);
};

/** Where the history of a project's files is kept. */
export const historyDir = (dir) => fileFor(dir, 'git');

/** Where the reports of the app tester go. */
export const testsDir = (dir) => fileFor(dir, 'tests');

export async function readRecord(dir) {
  try {
    const record = JSON.parse(await readFile(fileFor(dir), 'utf8'));
    return record && typeof record === 'object' ? record : {};
  } catch {
    return {};
  }
}

const queues = new Map();
export function updateRecord(dir, changes) {
  const file = fileFor(dir);
  const job = (queues.get(file) ?? Promise.resolve()).then(async () => {
    await mkdir(path.dirname(file), { recursive: true });
    const next = JSON.stringify({ ...(await readRecord(dir)), ...changes, dir: path.resolve(dir) });
    await writeFile(`${file}.tmp`, next);
    await rename(`${file}.tmp`, file);
  });
  queues.set(file, job.catch(() => {}));
  return job;
}

/** Files that make Claude Code, Codex or OpenCode run commands or start servers by themselves. */
const ACTIVE = ['opencode.json', 'opencode.jsonc', '.opencode', '.claude/settings.json', '.claude/settings.local.json', '.mcp.json', '.codex/config.toml', '.codex/hooks.json', '.codex/rules'];
export const activeFiles = (dir) => ACTIVE.filter((f) => existsSync(path.join(dir, f)));

export const isTrusted = async (dir) => (await readRecord(dir)).trusted === true;
export const trust = (dir) => updateRecord(dir, { trusted: true });
