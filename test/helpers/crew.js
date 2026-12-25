// A crew in a temporary folder whose agents do what the test says.
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Engine } from '../../src/crew/engine.js';
import { crewFiles, planCrew, writeCrew } from '../../src/draft.js';
import { buildSpec } from '../../src/spec.js';

/**
 * script: { frontend: async ({ cwd, prompt, write, read, signal }) => outcome }.
 * Leaving out the outcome means the agent says it is done.
 */
export async function scriptedCrew(t, tasks, script = {}, { files = {}, ...options } = {}) {
  const home = await mkdtemp(path.join(tmpdir(), 'crewdraft-copies-'));
  const dir = path.join(home, 'project');
  await mkdir(dir);
  const old = process.env.CREWDRAFT_CACHE;
  process.env.CREWDRAFT_CACHE = path.join(home, 'cache');
  const spec = buildSpec('food waste app for hostels');
  await writeCrew(dir, crewFiles(spec, planCrew(spec, []), []));
  const put = async (file, text, base = dir) => {
    const full = path.join(base, file);
    await mkdir(path.dirname(full), { recursive: true });
    await writeFile(full, text);
  };
  for (const [file, text] of Object.entries(files)) await put(file, text);
  const board = path.join(dir, 'crew/tasks.md');
  await writeFile(board, `${await readFile(board, 'utf8')}${tasks}\n`);
  const turns = [];
  const turn = async (prompt, given) => {
    const who = given.role ?? 'lead';
    turns.push({ who, prompt, cwd: given.cwd, session: given.session, harness: given.harness, perTurn: given.perTurn });
    const act = script[who];
    const result = await act?.({ ...given, prompt, write: (f, text) => put(f, text, given.cwd), read: (f) => readFile(path.join(given.cwd, f), 'utf8') });
    return { kind: 'done', text: 'ok', cost: 0.01, session: given.session ?? `s-${who}-${turns.length}`, ...result };
  };
  const open = async (more = {}) => new Engine(dir, { budget: 20, perTurn: 1, look: async () => ({ installed: true, windows: [], models: [] }), harness: 'claude', turn, ...options, ...more }).load();
  const engine = await open();
  const engines = [engine];
  t.after(async () => {
    for (const e of engines) await e.close();
    if (old === undefined) delete process.env.CREWDRAFT_CACHE;
    else process.env.CREWDRAFT_CACHE = old;
    await rm(home, { recursive: true, force: true, maxRetries: 5 });
  });
  return {
    home, dir, engine, turns, put,
    read: (file) => readFile(path.join(dir, file), 'utf8'),
    status: (id, e = engine) => e.tasks.find((x) => x.id === id).status,
    /** The same crew as if CrewDraft was started again. */
    again: async (more) => {
      const next = await open(more);
      engines.push(next);
      return next;
    },
  };
}

/** A promise you can open from outside. */
export function gate() {
  let open;
  const opened = new Promise((r) => (open = r));
  return { open, opened };
}
