// The first-run tour. A practice crew does pretend work in a throwaway folder,
// so every key does the real thing and nothing costs money.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Engine, LEAD } from '../crew/engine.js';
import { crewFiles, planCrew, writeCrew } from '../draft.js';
import { nameCrew } from '../names.js';
import { buildSpec } from '../spec.js';
import { drawKeys } from './app.js';
import { drawLogo, drawPlayer, LOGO_WIDTH, SPRITE } from './art.js';
import { textWidth, wrap } from './canvas.js';
import { C } from './colour.js';
import { Room } from './room.js';

const PLAN = `- [ ] T1 @backend Create the tables for meals
- [ ] T2 @frontend Build the meals page
- [ ] T3 @tester Check a meal can be booked (after T1, T2)
- [ ] T4 @shipper Put it online (after T3)`;

const WORK = {
  plan: [['tool', 'reads crew/spec.md'], ['text', 'Students need to see meals and book one. I will keep the first version to that.'], ['tool', 'writes crew/tasks.md']],
  T1: [['tool', 'reads crew/decisions.md'], ['tool', 'writes db/schema.sql'], ['text', 'One table for meals, one for bookings.'], ['tool', 'runs npm run db:check'], ['tool', 'edits crew/decisions.md']],
  T2: [['tool', 'reads crew/spec.md'], ['tool', 'writes app/meals/page.tsx'], ['text', 'The page works. I still need a colour for the main button.']],
  'T2 more': [['text', 'Good choice.'], ['tool', 'edits app/globals.css'], ['tool', 'runs npm run dev']],
  T3: [['tool', 'writes tests/book-a-meal.test.ts'], ['tool', 'runs npm test'], ['text', 'Booking works, and booking twice is refused.']],
  T4: [['tool', 'runs npm run build'], ['text', 'The build is ready. Putting it online needs your OK.']],
  'T4 more': [['text', 'Got it.'], ['tool', 'edits README.md']],
};
const DONE = { T1: 'tables are ready and checked', T3: 'booking a meal works from start to finish' };

/** Same shape as runTurn, but it only pretends. `names` says who does which kind of work. */
export function practiceTurn(dir, pace = 1, names = {}) {
  const cost = {};
  return async (prompt, { harness, role, session, signal, onEvent }) => {
    const id = role === null ? 'plan' : (prompt.match(/Do task (T\d+)/)?.[1] ?? session);
    const steps = WORK[session ? `${id} more` : id] ?? [];
    const spent = (cents) => (cost[id] = (cost[id] ?? 0) + cents / 100);
    // Dollars for one, tokens for the other, like the real ones.
    const end = (outcome) => ({ session: id, ...(harness === 'codex' ? { tokens: Math.round((cost[id] ?? 0) * 200_000) } : { cost: cost[id] ?? 0 }), ...outcome });
    for (const [type, text] of steps) {
      await new Promise((r) => setTimeout(r, (650 + Math.random() * 650) * pace));
      if (signal.aborted) return end({ kind: 'stopped', text: 'stopped by you' });
      spent(2);
      onEvent({ type, text });
    }
    await new Promise((r) => setTimeout(r, 500 * pace));
    if (id === 'plan') {
      const file = path.join(dir, 'crew/tasks.md');
      // Below the comment that explains the format. Planning again starts over.
      const [intro] = (await readFile(file, 'utf8')).split(/(?<=-->)/);
      await writeFile(file, `${intro}\n\n${PLAN.replace(/@([a-z]+)/g, (_, base) => `@${names[base] ?? base}`)}\n`);
      return end({ kind: 'done', text: 'planned 4 tasks' });
    }
    if (id === 'T2' && !session) return end({ kind: 'question', text: 'What colour should the main button be?' });
    if (id === 'T4' && !session) return end({ kind: 'permission', text: 'runs vercel deploy --prod', rules: ['Bash(vercel deploy --prod)'] });
    return end({ kind: 'done', text: DONE[id] ?? (id === 'T2' ? 'the meals page is ready' : 'the app is ready to share') });
  };
}

/** Made-up numbers, for a crew that is made up too. */
const practiceLook = async (id) => ({
  installed: true,
  signedIn: true,
  plan: 'practice',
  windows: [{ name: '5h', used: id === 'codex' ? 12 : 38, until: Date.now() + 2 * 3600_000 }, { name: 'week', used: id === 'codex' ? 45 : 21, until: Date.now() + 70 * 3600_000 }],
  models: id === 'codex' ? [{ id: 'gpt-6.2-sol', name: 'gpt-6.2-sol', normal: true, about: 'For everyday work' }] : [{ id: 'sonnet', title: 'Sonnet', name: 'claude-sonnet-5-6', normal: true, about: 'For everyday work' }, { id: 'opus', title: 'Opus', name: 'claude-opus-5-6', about: 'For hard work' }],
});

const who = (engine, kind) => engine.agents.findIndex((a) => a.ask?.kind === kind);

const STEPS = [
  { say: 'This is your crew, with names that fit the idea. Each one is an AI agent with its own job.', keys: [['→', 'look at the next one']], done: (s) => s.selected },
  { say: 'The lead plans the work. Tell it what the first version must do, or just press Enter twice.', keys: [['p', 'make a plan']], done: ({ engine }) => engine.tasks.length > 0 && engine.agent(LEAD).status === 'idle', busy: ({ engine }) => engine.working.length > 0 && 'The lead is planning. Its steps show up on the right.' },
  { say: 'There is the plan. Each task has an owner, and some wait for others.', keys: [['a', 'start everything that is ready']], done: ({ engine }) => engine.auto || engine.working.length > 0 },
  { say: 'The clocks show who is working. If one gets stuck, it calls you and the others keep going.', keys: [], done: (s) => Boolean(s.asked = s.engine.agents[who(s.engine, 'question')]) },
  { say: ({ asked }) => `${asked.title} needs you. It has a question.`, keys: [['m', 'type an answer'], ['Enter', 'send it']], focus: 'question', done: ({ engine }) => who(engine, 'question') < 0 },
  { say: 'Answered, and it carries on where it stopped.', keys: [], done: ({ engine }) => who(engine, 'permission') >= 0 },
  { say: 'Shipper wants to run a command. Agents ask first when something could matter. Read it, then decide.', keys: [['y', 'allow exactly this'], ['n', 'refuse']], focus: 'permission', done: ({ engine }) => who(engine, 'permission') < 0 },
  { say: 'You are in charge. The top right shows what it used, and the crew stops at your limit.', keys: [], done: ({ engine }) => engine.tasks.every((t) => t.status === 'done') },
  { say: 'That is all of it! x chooses the tool and the model, w ranks the skills, v undoes changes, and / lists every command.', keys: [['Enter', 'build your own idea']], last: true },
];

export class Coach {
  constructor(engine) {
    Object.assign(this, { engine, at: 0, selected: false });
  }

  get step() {
    return STEPS[this.at];
  }

  intercept(key, room) {
    if (key.name === 'esc') return room.close('skipped'), true;
    if (this.step.last && key.name === 'enter') return room.close('finished'), true;
    return false;
  }

  key(key) {
    if (key.name === 'select') this.selected = true;
  }

  draw(canvas, y, { t }, room) {
    while (!this.step.last && this.step.done(this)) {
      this.at++;
      const { focus } = this.step;
      if (focus) room.agentAt = Math.max(0, who(this.engine, focus));
    }
    const W = canvas.width;
    const { say, keys, busy } = this.step;
    const text = busy?.(this) || (typeof say === 'function' ? say(this) : say);
    const lines = wrap(text, W - 14).slice(0, 2);
    canvas.fill(0, y, W, 3, 0x2a2410);
    const bg = 0x2a2410;
    canvas.text(1, y, `${this.at + 1} of ${STEPS.length}`, { fg: C.amber, bg, bold: true });
    lines.forEach((line, i) => canvas.text(9, y + i, line, { fg: C.chalk, bg }));
    if (!busy?.(this)) {
      let x = 9;
      for (const [key, label] of keys) {
        x = canvas.text(x, y + 2, ` ${key} `, { fg: 0x14161c, bg: Math.floor(t * 2) % 2 ? C.amber : C.chalk, bold: true });
        x = canvas.text(x + 1, y + 2, label, { fg: C.amber, bg }) + 2;
      }
    }
    const skip = 'Esc skips';
    canvas.text(W - skip.length - 1, y + 2, skip, { fg: C.grey, bg });
    return 3;
  }
}

/** Runs the tour. Resolves with 'finished' or 'skipped'. */
export async function runTour(app, { pace = 1 } = {}) {
  const dir = await mkdtemp(path.join(tmpdir(), 'crewdraft-tour-'));
  const spec = buildSpec('meal booking for a hostel');
  try {
    const crew = nameCrew(planCrew(spec, []), spec);
    await writeCrew(dir, crewFiles(spec, crew, []));
    const names = Object.fromEntries(crew.map((r) => [r.base, r.id]));
    const engine = await new Engine(dir, { budget: 5, perTurn: 0.5, turn: practiceTurn(dir, pace, names), look: practiceLook, history: false, harness: 'claude' }).load();
    for (const a of engine.agents) Object.assign(a, ['backend', 'shipper'].includes(a.base) ? { harness: 'codex', usedModel: 'gpt-6.2-sol' } : { usedModel: 'claude-sonnet-5-6' });
    const room = new Room(engine, { name: 'practice crew, nothing here costs money', coach: new Coach(engine) });
    const result = await app.open(room);
    await engine.close();
    return result === 'finished' ? 'finished' : 'skipped';
  } finally {
    await rm(dir, { recursive: true, force: true, maxRetries: 5 });
  }
}

/** Shown once, the very first time. */
export class Welcome {
  moving() {
    return true;
  }

  key(key) {
    if (key.name === 'enter' || key.name === 'y') this.close(true);
    if (key.name === 'esc' || key.name === 'n') this.close(false);
  }

  draw(canvas, { t }) {
    this.started ||= t;
    const { width: W, height: H } = canvas;
    const middle = (y, text, style) => canvas.text(Math.max(1, Math.floor((W - textWidth(text)) / 2)), y, text, style);
    let y = Math.max(1, Math.floor(H / 2) - 9);
    if (W > LOGO_WIDTH + 2) drawLogo(canvas, Math.floor((W - LOGO_WIDTH) / 2), y, t, { built: this.app.calm ? 1 : (t - this.started) / 0.9 });
    else middle(y + 1, 'CREWDRAFT', { fg: C.amber, bold: true });
    y += 5;
    middle(y, 'You have an idea. CrewDraft builds the AI team for it.', { fg: C.chalk, bold: true });
    ['Finds skills that fit your idea.', 'Tests them against plain Claude.', 'Puts the winners in a crew you control from here.'].forEach((line, i) => middle(y + 2 + i, line, { fg: C.grey }));
    if (H >= 22) ['lead', 'frontend', 'tester'].forEach((id, i) => drawPlayer(canvas, Math.floor(W / 2) + (i - 1) * 12 - SPRITE.width / 2, y + 6, id, i === 1 ? 'wave' : 'idle', t + i));
    middle(Math.min(H - 3, y + 12), 'New here? The tour takes about a minute and is free.', { fg: C.amber });
    drawKeys(canvas, H - 1, [['Enter', 'show me around'], ['Esc', 'skip']], Math.max(1, Math.floor(W / 2) - 16), this.app);
  }
}
