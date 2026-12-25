// The full-screen app from start to finish: idea, scout, tryouts, crew, room.
import { existsSync } from 'node:fs';
import { mkdir, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { CARD_FILE, openCard } from '../card.js';
import { Engine } from '../crew/engine.js';
import { planCrew } from '../draft.js';
import { buildPicks, draftCrew } from '../flow.js';
import { loadCatalog, loadSource, scout } from '../scout.js';
import { cacheDir } from '../skills.js';
import { buildSpec } from '../spec.js';
import { planHeats, runHeats } from '../tryout/heats.js';
import { loadTasks } from '../tryout/tasks.js';
import { isTrusted, trust } from '../crew/record.js';
import { App } from './app.js';
import { Home } from './home.js';
import { Race } from './race.js';
import { Room } from './room.js';
import { Scouting } from './scouting.js';
import { Signing } from './signing.js';
import { Terminal } from './term.js';
import { runTour, Welcome } from './tour.js';
import { Trust } from './trust.js';

const PER_RUN = 0.5;

async function suggestFolder(dir, name) {
  const files = await readdir(dir).catch(() => []);
  const empty = files.every((f) => f === '.git' || f === '.DS_Store');
  return empty ? path.resolve(dir) : path.resolve(dir, name);
}

/** From an idea to a folder with a crew in it, or null when the user backs out. */
async function createCrew(app, options, idea) {
  const pool = await loadCatalog();
  for (const repo of options.source) pool.push(...(await loadSource(repo)).skills);
  const find = async (choices, onSkill) => {
    const spec = buildSpec(idea, { kind: options.kind, stack: options.stack, ...choices });
    return { spec, scouted: pool.length, ...(await scout(spec, pool, { rivals: options.rivals, onSkill })) };
  };
  const tasks = await loadTasks();
  const scouting = new Scouting({ idea, find, catalog: pool.length });
  for (;;) {
    const line = await app.open(scouting);
    if (!line) return null;
    const { spec, slots } = line;
    const heats = line.tryouts ? planHeats(slots, tasks).filter((h) => !options.only || options.only.includes(h.need)) : [];
    let outcome = null;
    if (heats.length) {
      const race = new Race({ heats, rounds: options.rounds, budget: options.budget, perRun: PER_RUN, model: options.model, run: (o) => runHeats(heats, { rounds: options.rounds, perRun: PER_RUN, parallel: options.parallel, model: options.model, ...o }) });
      const raced = await app.open(race);
      if (!raced) continue;
      outcome = raced.outcome;
    }
    const picks = buildPicks(slots, outcome?.results);
    const signed = await app.open(
      new Signing({
        crew: planCrew(spec, picks),
        picks,
        folder: await suggestFolder(options.dir, spec.name),
        write: async (folder, force) => {
          await mkdir(folder, { recursive: true });
          await draftCrew(folder, spec, picks, { force, model: outcome ? options.model : null });
        },
      }),
    );
    if (signed) return signed.folder;
  }
}

/** Returns the closed engine, or null when the user does not trust the folder. */
async function openRoom(app, dir, options) {
  if (!(await isTrusted(dir))) {
    if (!(await app.open(new Trust(dir)))) return null;
    await trust(dir);
  }
  const card = existsSync(path.join(dir, CARD_FILE)) ? await openCard(dir).catch(() => null) : null;
  const engine = await new Engine(dir, { budget: options.budget, model: options.crewModel, permission: options.permission }).load();
  await app.open(new Room(engine, { name: card?.spec.idea ?? path.basename(dir) }));
  await engine.close();
  return engine;
}

/** options: the parsed flags. first: 'home', 'tour' or an idea to start with. */
export async function startApp(options, { tour = false, idea = '', term = new Terminal() } = {}) {
  const app = new App(term, { calm: options.calm });
  const seen = path.join(cacheDir(), 'welcomed');
  const crash = (error) => {
    term.leave();
    console.error(error);
    process.exit(1);
  };
  const ended = () => {
    term.leave();
    process.exit(0);
  };
  process.on('uncaughtException', crash);
  process.on('unhandledRejection', crash);
  process.on('SIGTERM', ended);
  process.on('SIGHUP', ended);
  term.enter();
  try {
    const here = path.resolve(options.dir);
    if (!tour && !idea && Engine.hasCrew(here)) {
      const engine = await openRoom(app, here, options);
      return engine ? `Spent $${engine.spent.toFixed(2)} in total. Come back any time with: npx crewdraft` : 'Nothing was started.';
    }
    const isNew = !existsSync(seen);
    if (tour || (isNew && (await app.open(new Welcome())))) await runTour(app);
    if (isNew) {
      await mkdir(path.dirname(seen), { recursive: true });
      await writeFile(seen, '');
    }
    for (;;) {
      if (!idea) {
        const answer = await app.open(new Home());
        if (!answer) return '';
        if (answer.tour) {
          await runTour(app);
          continue;
        }
        idea = answer.idea;
      }
      const folder = await createCrew(app, options, idea);
      idea = '';
      if (!folder) continue;
      const engine = await openRoom(app, folder, options);
      return `Your crew is in ${folder}\n${engine ? `Spent $${engine.spent.toFixed(2)} in total. ` : ''}Come back with: cd ${JSON.stringify(folder)} && npx crewdraft`;
    }
  } finally {
    app.stop();
    term.leave();
    process.off('uncaughtException', crash);
    process.off('unhandledRejection', crash);
    process.off('SIGTERM', ended);
    process.off('SIGHUP', ended);
  }
}
