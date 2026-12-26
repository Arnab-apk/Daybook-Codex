// The full-screen app from start to finish: idea, scout, tryouts, crew, room.
import { existsSync } from 'node:fs';
import { mkdir, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { CARD_FILE, openCard } from '../card.js';
import { Engine } from '../crew/engine.js';
import { span, when } from '../crew/hackathon.js';
import { planCrew } from '../draft.js';
import { nameCrew } from '../names.js';
import { buildPicks, draftCrew } from '../flow.js';
import { advise } from '../crew/advice.js';
import { goOnline } from '../live.js';
import { loadCatalog, loadSource, scout } from '../scout.js';
import { hasGit } from '../setup.js';
import { cacheDir } from '../skills.js';
import { buildSpec } from '../spec.js';
import { planHeats, runHeats } from '../tryout/heats.js';
import { RUNNERS } from '../tryout/runners.js';
import { loadTasks } from '../tryout/tasks.js';
import { isTrusted, trust } from '../crew/record.js';
import { installed } from '../harness/index.js';
import { Accounts } from './accounts.js';
import { App } from './app.js';
import { DeadlineScreen } from './hackathon.js';
import { Home } from './home.js';
import { Race } from './race.js';
import { Room } from './room.js';
import { Scouting } from './scouting.js';
import { Signing } from './signing.js';
import { Terminal } from './term.js';
import { runTour, Welcome } from './tour.js';
import { Trust } from './trust.js';

async function suggestFolder(dir, name) {
  const files = await readdir(dir).catch(() => []);
  const empty = files.every((f) => f === '.git' || f === '.DS_Store');
  return empty ? path.resolve(dir) : path.resolve(dir, name);
}

/** From an idea to { folder, harness }, or null when the user backs out. */
async function createCrew(app, options, idea) {
  const pool = await loadCatalog();
  for (const repo of options.source) pool.push(...(await loadSource(repo)).skills);
  const find = async (choices, onSkill) => {
    const spec = buildSpec(idea, { kind: options.kind, stack: options.stack, ...choices });
    return { spec, scouted: pool.length, ...(await scout(spec, pool, { rivals: options.rivals, onSkill })) };
  };
  const tasks = await loadTasks();
  // New skills come out every day, so it looks online by itself. --offline stops that.
  const scouting = new Scouting({ idea, find, catalog: pool.length, online: options.offline ? null : goOnline, always: !options.offline, quick: options.hackathon });
  for (;;) {
    const line = await app.open(scouting);
    if (!line) return null;
    const { spec, slots } = line;
    // The one the crew will run on comes first. Tab switches to the other.
    const able = installed().filter((id) => RUNNERS[id]);
    const first = able.length && !able.includes(options.testOn) ? able[0] : (options.testOn ?? 'claude');
    // With only OpenCode there is nobody to run a tryout, so the best match plays.
    if (!able.length && installed().length) line.tryouts = false;
    const choices = (line.tryouts ? [first, ...installed().filter((id) => id !== first && RUNNERS[id])] : []).map((harness) => {
      const heats = planHeats(slots, tasks, harness).filter((h) => !options.only || options.only.includes(h.need));
      const runner = RUNNERS[harness];
      const model = (harness === first && options.model) || runner.model;
      const budget = runner.unit === 'usd' ? options.budget : options.tokenBudget;
      return { harness, heats, budget, model, run: (o) => runHeats(heats, { harness, rounds: options.rounds, parallel: options.parallel, model, ...o }) };
    });
    let outcome = null;
    let tested = null;
    if (choices[0]?.heats.length) {
      const raced = await app.open(new Race({ rounds: options.rounds, choices }));
      if (!raced) continue;
      outcome = raced.outcome;
      if (outcome) tested = choices.find((c) => c.harness === raced.harness);
    }
    const picks = buildPicks(slots, outcome?.results);
    const signed = await app.open(
      new Signing({
        crew: nameCrew(planCrew(spec, picks), spec),
        picks,
        runners: installed(),
        harness: options.harness ?? tested?.harness,
        folder: await suggestFolder(options.dir, spec.name),
        write: async (folder, force) => {
          await mkdir(folder, { recursive: true });
          await draftCrew(folder, spec, picks, { force, model: tested?.model ?? null, harness: tested?.harness });
        },
      }),
    );
    if (signed) return signed;
  }
}

/** Returns the closed engine, or null when the user does not trust the folder. */
async function openRoom(app, dir, options) {
  if (!(await isTrusted(dir))) {
    if (!(await app.open(new Trust(dir)))) return null;
    await trust(dir);
  }
  const card = existsSync(path.join(dir, CARD_FILE)) ? await openCard(dir).catch(() => null) : null;
  const engine = await new Engine(dir, { budget: options.budget, tokenBudget: options.tokenBudget, harness: options.harness, model: options.crewModel, effort: options.effort, permission: options.permission, mode: options.mode, ecoModels: options.ecoModels, isolate: options.isolate, keep: options.keep, hop: options.hop, checks: options.checks, repairs: options.repairs, advisor: options.offline ? null : advise }).load();
  const set = options.deadline && engine.setDeadline(options.deadline);
  // First the deadline, because the plan depends on it.
  if (options.hackathon && !set && !engine.event?.active) await app.open(new DeadlineScreen(engine));
  const room = new Room(engine, { name: card?.spec.idea ?? path.basename(dir) });
  const closed = app.open(room);
  if (options.hackathon && engine.event && !engine.tasks.length) room.ask('plan');
  await closed;
  await engine.close();
  return engine;
}

/** What it cost, in what each harness counts in. */
const total = (engine) => {
  const spent = engine.inUse.filter((m) => m.spent).map((m) => `${m.show(m.spent)}${m.unit}`);
  return spent.length ? `Used ${spent.join(' and ')} in total. ` : '';
};

/** The clock goes on without us, and people forget that the crew does not. */
const reminder = (engine) => (engine.event?.active ? `Your deadline is ${when(engine.event.end)}, in ${span(engine.event.left)}. The crew does not work while CrewDraft is closed.\n` : '');

/** options: the parsed flags. first: 'home', 'tour' or an idea to start with. */
export async function startApp(options, { tour = false, accounts = false, idea = '', term = new Terminal() } = {}) {
  const app = new App(term, { calm: options.calm, mute: options.mute, ...(options.talk && { talk: 'on' }) });
  // Little files that remember what you have seen before.
  const once = async (name, show) => {
    const mark = path.join(cacheDir(), name);
    if (existsSync(mark)) return;
    await show();
    await mkdir(path.dirname(mark), { recursive: true });
    await writeFile(mark, '');
  };
  // The first time, and whenever something is missing that nothing works without.
  const connect = async () => {
    const screen = () => app.open(new Accounts({ first: true }));
    if (!installed().length || !hasGit()) await screen();
    else await once('connected', screen);
  };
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
    if (accounts) return void (await app.open(new Accounts()));
    const here = path.resolve(options.dir);
    if (!tour && !idea && Engine.hasCrew(here)) {
      await connect();
      const engine = await openRoom(app, here, options);
      return engine ? `${reminder(engine)}${total(engine)}Come back any time with: crewdraft` : 'Nothing was started.';
    }
    if (tour) await runTour(app);
    await once('welcomed', async () => {
      if (!tour && (await app.open(new Welcome()))) await runTour(app);
    });
    await connect();
    for (;;) {
      if (!idea) {
        const answer = await app.open(new Home());
        if (!answer) return '';
        if (answer.tour) {
          await runTour(app);
          continue;
        }
        if (answer.accounts) {
          await app.open(new Accounts());
          continue;
        }
        idea = answer.idea;
      }
      const signed = await createCrew(app, options, idea);
      idea = '';
      if (!signed) continue;
      const { folder, harness } = signed;
      const engine = await openRoom(app, folder, { ...options, harness });
      return `Your crew is in ${folder}\n${engine ? reminder(engine) + total(engine) : ''}Come back with: cd ${JSON.stringify(folder)} && crewdraft`;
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
