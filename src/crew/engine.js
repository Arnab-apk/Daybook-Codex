// Runs a crew: who does what, what it costs and who is waiting for a person.
// Knows nothing about screens. The control room draws whatever this says.
import { EventEmitter } from 'node:events';
import { existsSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { mkdir, readdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { parseFrontmatter } from '../skills.js';
import { ROLES } from '../draft.js';
import { parseBoard, ready, setStatus } from './board.js';
import { runTurn } from './run.js';

const FEED_LIMIT = 400;
const PARALLEL = 3;

export const LEAD = 'lead';

const planPrompt = (wish) => `You lead the crew in crew/spec.md. Plan the work. Do not build anything yet.

${wish ? `The user says the first version must do this:\n${wish}\n` : 'The user gave no details. Choose sensible must-haves for the idea.'}

1. Fill "Who it is for", "Must have" (3 to 5 things), "Not now" and "It works when" in crew/spec.md. Keep what is already written there.
2. Fill crew/tasks.md with 5 to 12 tasks, one per line, below the comment and exactly in the format it shows. If there are tasks already, keep the finished ones as they are and give new ones the next free numbers. Owners are the names in .claude/agents without "crew-".
3. Start with the thinnest version that runs from end to end. Tasks that can run at the same time must not touch the same files. Give @tester a task after each part people will use.

End with one line: "DONE: " and a short summary of the plan, or "NEEDS YOU: " and one question if you truly cannot plan without the answer.`;

const taskPrompt = (task, tasks) => {
  const before = tasks.filter((t) => task.after.includes(t.id)).map((t) => `${t.id} (${t.title})`);
  return `Do task ${task.id} from crew/tasks.md: ${task.title}
${before.length ? `\nAlready done: ${before.join(', ')}.` : ''}
Do not change the marks in crew/tasks.md. End with your DONE or NEEDS YOU line.`;
};

export class Engine extends EventEmitter {
  constructor(dir, { budget = 5, perTurn = 1, model, permission = 'auto', turn = runTurn } = {}) {
    super();
    Object.assign(this, { dir: path.resolve(dir), budget, perTurn, model, permission, turn });
    this.agents = [];
    this.tasks = [];
    this.problems = [];
    this.spent = 0;
    this.auto = false;
    this.notice = null;
    this.closed = false;
  }

  get boardFile() {
    return path.join(this.dir, 'crew/tasks.md');
  }

  get stateFile() {
    return path.join(this.dir, '.crewdraft/state.json');
  }

  static hasCrew(dir) {
    return existsSync(path.join(dir, 'crew/tasks.md')) && existsSync(path.join(dir, '.claude/agents'));
  }

  async load() {
    const files = (await readdir(path.join(this.dir, '.claude/agents')).catch(() => [])).filter((f) => /^crew-[a-z][a-z-]*\.md$/.test(f)).sort();
    if (!files.length || !existsSync(this.boardFile)) throw new Error(`There is no crew in ${this.dir}. Start one with: crewdraft "your idea"`);
    const order = Object.keys(ROLES);
    const members = await Promise.all(
      files.map(async (file) => {
        const id = file.slice(5, -3);
        const text = await readFile(path.join(this.dir, '.claude/agents', file), 'utf8');
        const skills = text.match(/^skills:\n((?: +- .+\n)+)/m)?.[1].trim().split('\n').map((l) => l.replace(/^\s*- /, '')) ?? [];
        const title = parseFrontmatter(text).fields.description?.match(/^(\w+) member/)?.[1];
        return { id, title: title ?? ROLES[id]?.title ?? id, skills };
      }),
    );
    members.sort((a, b) => (order.indexOf(a.id) + 1 || 99) - (order.indexOf(b.id) + 1 || 99));
    this.agents = [{ id: LEAD, title: 'Lead', skills: [] }, ...members].map((a) => ({ ...a, status: 'idle', task: null, session: null, sessionCost: 0, cost: 0, turns: 0, now: '', feed: [], ask: null, allow: [], startedAt: 0 }));

    const saved = await readFile(this.stateFile, 'utf8').then(JSON.parse).catch(() => null);
    this.spent = Number(saved?.spent) || 0;
    if (Number(saved?.budget) > 0) this.budget = saved.budget;
    for (const agent of this.agents) {
      const old = saved?.agents?.[agent.id];
      if (!old) continue;
      for (const key of ['session', 'sessionCost', 'cost', 'turns', 'task', 'ask']) if (old[key] !== undefined) agent[key] = old[key];
      agent.feed = Array.isArray(old.feed) ? old.feed : [];
      if (agent.ask) agent.status = 'waiting';
    }
    this.readBoard();
    // Left over from a run that was closed half way.
    for (const t of this.tasks) if (t.status === 'doing' && !this.agents.some((a) => a.task === t.id)) this.mark(t.id, 'todo');
    return this;
  }

  readBoard() {
    try {
      const text = readFileSync(this.boardFile, 'utf8');
      const { tasks, problems } = parseBoard(text);
      const known = new Set(this.agents.map((a) => a.id));
      for (const t of tasks) if (!known.has(t.owner)) problems.push(`${t.id} belongs to @${t.owner}, who is not in this crew`);
      Object.assign(this, { tasks, problems, boardTime: statSync(this.boardFile).mtimeMs });
    } catch (error) {
      this.problems = [`crew/tasks.md cannot be read: ${error.code ?? error.message}`];
    }
  }

  /** Picks up edits made by people or agents. Call it now and then. */
  refresh() {
    let time = 0;
    try {
      time = statSync(this.boardFile).mtimeMs;
    } catch {
      // Reported by readBoard.
    }
    if (time === this.boardTime) return;
    this.readBoard();
    this.changed();
    this.advance();
  }

  /**
   * Reads, changes and writes in one go, with no `await` in between. Two agents
   * often finish together, and otherwise one would undo the other's mark.
   */
  mark(id, status) {
    try {
      const text = readFileSync(this.boardFile, 'utf8');
      const next = setStatus(text, id, status);
      if (next !== text) {
        writeFileSync(`${this.boardFile}.tmp`, next);
        renameSync(`${this.boardFile}.tmp`, this.boardFile);
      }
    } catch {
      // readBoard reports what is wrong with the file.
    }
    this.readBoard();
  }

  agent(id) {
    return this.agents.find((a) => a.id === id);
  }

  changed() {
    this.emit('change');
  }

  say(text) {
    this.notice = { text, at: Date.now() };
    this.changed();
  }

  log(agent, kind, text) {
    agent.feed.push({ kind, text: text.slice(0, 4000), at: Date.now() });
    if (agent.feed.length > FEED_LIMIT) agent.feed.splice(0, agent.feed.length - FEED_LIMIT);
  }

  get working() {
    return this.agents.filter((a) => a.status === 'working');
  }

  /** True when one more turn still fits, counting turns that are running now. */
  fits() {
    return this.spent + (this.working.length + 1) * this.perTurn <= this.budget + 1e-9;
  }

  async run(agent, prompt, { session = null } = {}) {
    if (this.closed) return false;
    if (agent.status === 'working') return this.say(`${agent.title} is busy. Wait, or stop it with s.`), false;
    if (!this.fits()) return this.say(`This could pass your $${this.budget.toFixed(2)} limit. Press + to raise it.`), false;
    if (!session) Object.assign(agent, { sessionCost: 0, allow: [] });
    const stop = new AbortController();
    Object.assign(agent, { status: 'working', ask: null, now: 'thinking', session, startedAt: Date.now(), stop });
    this.changed();
    const outcome = await this.turn(prompt, {
      cwd: this.dir,
      role: agent.id === LEAD ? null : agent.id,
      session,
      model: this.model,
      permission: this.permission,
      perRun: this.perTurn,
      allow: agent.allow,
      signal: stop.signal,
      onEvent: (e) => {
        if (e.type === 'tool') agent.now = e.text;
        this.log(agent, e.type, e.text);
        this.changed();
      },
    });
    // A resumed session reports its whole cost each time, so count the difference.
    const cost = Math.max(0, outcome.cost - agent.sessionCost);
    agent.sessionCost = Math.max(agent.sessionCost, outcome.cost);
    agent.cost += cost;
    agent.turns++;
    this.spent += cost;
    agent.session = outcome.session ?? agent.session;
    agent.stop = null;
    agent.now = '';
    this.readBoard(); // The agent may have changed the list, as the lead does.
    this.settle(agent, outcome);
    await this.save();
    this.changed();
    this.advance();
    return true;
  }

  settle(agent, { kind, text, rules }) {
    if (kind === 'done') {
      this.log(agent, 'done', text);
      if (agent.task) this.mark(agent.task, 'done');
      Object.assign(agent, { status: 'idle', task: null, ask: null });
      return;
    }
    this.log(agent, kind === 'failed' ? 'failed' : 'ask', text || kind);
    this.askedAt = Date.now();
    agent.status = 'waiting';
    agent.ask = { kind, text, ...(rules && { rules }) };
    if (agent.task) this.mark(agent.task, 'stuck');
  }

  /** Starts a task now. */
  async start(id) {
    this.readBoard();
    const task = this.tasks.find((t) => t.id === id);
    if (!task) return false;
    if (task.status === 'done') return this.say(`${id} is already done.`), false;
    const agent = this.agent(task.owner);
    if (!agent) return this.say(`${id} belongs to @${task.owner}, who is not in this crew.`), false;
    if (agent.status !== 'idle') return this.say(agent.status === 'waiting' ? `${agent.title} is waiting for you first.` : `${agent.title} is busy.`), false;
    const waiting = task.after.filter((d) => this.tasks.find((t) => t.id === d)?.status !== 'done');
    if (waiting.length) return this.say(`${id} waits for ${waiting.join(', ')}.`), false;
    if (!this.fits()) return this.run(agent, ''); // Explains the limit.
    agent.task = id;
    this.log(agent, 'task', `${id} ${task.title}`);
    this.mark(id, 'doing');
    return this.run(agent, taskPrompt(task, this.tasks));
  }

  /** With auto on, keeps every free agent busy with work that is ready. */
  advance() {
    if (!this.auto || this.closed) return;
    for (const task of ready(this.tasks)) {
      if (this.working.length >= PARALLEL) return;
      const agent = this.agent(task.owner);
      if (agent?.status !== 'idle' || agent.task) continue;
      if (!this.fits()) {
        this.auto = false;
        return this.say(`Paused: the next task could pass your $${this.budget.toFixed(2)} limit. Press + to raise it, then a.`);
      }
      this.start(task.id);
    }
    if (this.working.length) return;
    const left = this.tasks.filter((t) => t.status !== 'done').length;
    if (this.tasks.length && !left) {
      this.auto = false;
      this.emit('finished');
      this.say('Every task is done.');
    } else if (left && !this.agents.some((a) => a.status === 'waiting')) {
      this.auto = false;
      this.say(this.problems[0] ?? 'Nothing can start. Check crew/tasks.md.');
    }
  }

  toggleAuto() {
    this.auto = !this.auto;
    if (this.auto && !this.tasks.length) {
      this.auto = false;
      return this.say('No tasks yet. Press p to plan.');
    }
    this.changed();
    this.advance();
  }

  plan(wish = '') {
    const lead = this.agent(LEAD);
    if (this.working.length) return this.say('Wait until the crew is free, then plan.');
    lead.task = null;
    this.log(lead, 'you', wish || 'Plan the first version.');
    return this.run(lead, planPrompt(wish.trim()));
  }

  /** Sends words to an agent, in the session it already has. */
  message(id, text) {
    const agent = this.agent(id);
    if (!text.trim()) return false;
    if (agent.status === 'working') return this.say(`${agent.title} is busy. Stop it with s to say something now.`), false;
    this.log(agent, 'you', text);
    return this.resume(agent, text);
  }

  resume(agent, prompt) {
    if (agent.task && this.fits()) this.mark(agent.task, 'doing');
    return this.run(agent, prompt, { session: agent.session });
  }

  /** The user says yes to whatever the agent is waiting for. */
  async approve(id) {
    const agent = this.agent(id);
    const ask = agent.ask;
    if (!ask) return false;
    switch (ask.kind) {
      case 'permission': {
        if (!ask.rules?.length || ask.rules.some((r) => !r)) return this.say('This one is too broad to allow from here. Press o to open the session and answer there.'), false;
        if (!this.fits()) return this.run(agent, '');
        agent.allow = [...new Set([...agent.allow, ...ask.rules])];
        this.log(agent, 'you', `Allowed: ${ask.text}`);
        return this.resume(agent, `The user allowed this: ${ask.text}. Carry on, and end with your DONE or NEEDS YOU line.`);
      }
      case 'question':
        return this.say('It asked a question. Press m to answer.'), false;
      case 'quiet':
        this.log(agent, 'you', 'Accepted as done.');
        if (agent.task) this.mark(agent.task, 'done');
        Object.assign(agent, { status: 'idle', task: null, ask: null });
        await this.save();
        this.changed();
        this.advance();
        return true;
      default:
        this.log(agent, 'you', 'Carry on.');
        // Without a session there is nothing to continue, so begin again.
        if (!agent.session) {
          const task = this.tasks.find((t) => t.id === agent.task);
          return this.run(agent, task ? taskPrompt(task, this.tasks) : planPrompt(''));
        }
        return this.resume(agent, 'Carry on from where you stopped, and end with your DONE or NEEDS YOU line.');
    }
  }

  /** The user says no, or gives up on the task. It goes back on the list. */
  async deny(id) {
    const agent = this.agent(id);
    if (!agent.ask) return false;
    if (agent.ask.kind === 'permission' && agent.session) {
      this.log(agent, 'you', `Not allowed: ${agent.ask.text}`);
      return this.resume(agent, `The user said no to this: ${agent.ask.text}. Find another way, and end with your DONE or NEEDS YOU line.`);
    }
    this.log(agent, 'you', 'Dropped this task.');
    if (agent.task) this.mark(agent.task, 'todo');
    Object.assign(agent, { status: 'idle', task: null, ask: null, session: null });
    await this.save();
    this.changed();
    return true;
  }

  stop(id) {
    this.agent(id)?.stop?.abort();
  }

  stopAll() {
    this.auto = false;
    for (const a of this.agents) a.stop?.abort();
    this.changed();
  }

  changeBudget(by) {
    this.budget = Math.max(this.perTurn, Math.round((this.budget + by) * 100) / 100);
    this.save();
    this.changed();
  }

  save() {
    const agents = Object.fromEntries(this.agents.map((a) => [a.id, { session: a.session, sessionCost: a.sessionCost, cost: a.cost, turns: a.turns, task: a.task, ask: a.ask, feed: a.feed.slice(-60) }]));
    const text = JSON.stringify({ spent: this.spent, budget: this.budget, agents });
    this.saving = (this.saving ?? Promise.resolve()).then(async () => {
      const dir = path.dirname(this.stateFile);
      await mkdir(dir, { recursive: true });
      // Session notes are personal, so keep the folder out of git.
      await writeFile(path.join(dir, '.gitignore'), '*\n');
      await writeFile(`${this.stateFile}.tmp`, text);
      await rename(`${this.stateFile}.tmp`, this.stateFile);
    });
    return this.saving.catch(() => {});
  }

  /** Stops everyone and waits, so nothing keeps spending after the app closes. */
  async close() {
    this.closed = true;
    this.auto = false;
    const busy = this.working;
    for (const a of busy) a.stop?.abort();
    for (let i = 0; i < 120 && this.working.length; i++) await new Promise((r) => setTimeout(r, 50));
    await this.save();
  }
}
