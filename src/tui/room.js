import { Tokens } from './tokens.js';
// The control room: the whole crew at a glance on the left, one agent in full
// on the right, and the next step always spelled out at the bottom.
import { LEAD, pace } from '../crew/engine.js';
import { openSession } from '../crew/session.js';
import { HARNESSES, modelName } from '../harness/index.js';
import { Accounts } from './accounts.js';
import { bars, drawKeys, HASTY } from './app.js';
import { spin } from './art.js';
import { clip, textWidth, wrap } from './canvas.js';
import { Changes } from './changes.js';
import { AppTest } from './apptest.js';
import { Checks } from './checks.js';
import { runCommand, suggest } from './commands.js';
import { C, kitFor, wear } from './colour.js';
import { DuelScreen } from './duel.js';
import { DeadlineScreen } from './hackathon.js';
import { settled } from '../crew/board.js';
import { span } from '../crew/hackathon.js';
import { Help } from './help.js';
import { Input } from './input.js';
import { League } from './league.js';
import { Limits } from './limits.js';
import { Runner } from './runner.js';
import { drawLeft } from './usage.js';

const WIDE = 84;
const MARK = {
  todo: ['○', C.mist],
  doing: ['●', C.amber],
  done: ['✓', C.pitch],
  stuck: ['?', C.coral],
  cut: ['–', C.mist],
};
const FEED = {
  text: ['', C.chalk],
  tool: ['', C.grey],
  task: ['', C.amber],
  you: ['›', C.sky],
  done: ['✓', C.pitch],
  ask: ['?', C.amber],
  refused: ['×', C.flame],
  failed: ['×', C.coral],
  passed: ['✓', C.sky],
};
/** The line every answer ends with. The outcome says the same. */
const ENDING = /^\W*(DONE|NEEDS YOU)\W*:/i;
const SHORT = { Frontend: 'Front', Backend: 'Back', Tester: 'Test', Shipper: 'Ship' };
const clock = (ms) => {
  const s = Math.max(0, Math.floor(ms / 1000));
  return s < 3600 ? `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}` : `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m`;
};

/** `5h 10m`, and seconds when it gets close. */
const countdown = (ms) => {
  const s = Math.ceil(ms / 1000);
  if (s >= 48 * 3600) return `${Math.floor(s / 86400)}d ${Math.floor((s % 86400) / 3600)}h`;
  return s >= 3600 ? `${Math.floor(s / 3600)}h ${String(Math.floor((s % 3600) / 60)).padStart(2, '0')}m` : `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};
export const PHASE = { plan: ['plan', C.sky], build: ['build', C.pitch], finish: ['finish', C.amber], demo: ['demo', C.coral], over: ['time is up', C.coral] };

/** What the user can answer, for each reason an agent can be waiting. */
const ANSWERS = {
  permission: { title: 'wants your OK', keys: [['y', 'allow this'], ['n', 'refuse'], ['o', 'open its session']] },
  question: { title: 'has a question', keys: [['m', 'answer'], ['n', 'drop the task']] },
  quiet: { title: 'stopped without saying it is done', keys: [['y', 'accept as done'], ['m', 'reply'], ['v', 'see changes'], ['n', 'drop the task']] },
  budget: { title: 'used up its limit for one turn', keys: [['y', 'carry on'], ['n', 'drop the task']] },
  failed: { title: 'ran into a problem', keys: [['y', 'try again'], ['x', 'use the other one'], ['m', 'say something'], ['n', 'drop the task']] },
  stopped: { title: 'was stopped', keys: [['y', 'carry on'], ['m', 'say something'], ['n', 'drop the task']] },
  limit: { title: 'is out of usage', keys: [['x', 'switch and carry on'], ['y', 'try again'], ['n', 'drop the task']] },
  check: { title: 'did not pass its check', keys: [['y', 'let it fix this'], ['r', 'check again, free'], ['n', 'drop the task'], ['m', 'say something']] },
  newcheck: { title: 'is done, but a check changed', keys: [['y', 'run that from now on'], ['m', 'say something'], ['n', 'drop the task']] },
  unchecked: { title: 'is not checked yet', keys: [['y', 'run the checks'], ['n', 'drop the task']] },
  clash: { title: 'is done, but the project changed too', keys: [['y', 'let it merge both'], ['o', 'open its session'], ['n', 'drop its work']] },
  handin: { title: 'could not hand in its work', keys: [['y', 'try again'], ['n', 'drop its work']] },
  pick: { title: 'and its rival are finished', keys: [['d', 'look and choose'], ['n', 'keep neither']] },
  signin: { title: 'needs you to sign in', keys: [['c', 'connect'], ['x', 'use the other one'], ['n', 'drop the task']] },
};

export class Room {
  constructor(engine, { name = '', coach = null } = {}) {
    Object.assign(this, { engine, name, coach, agentAt: 0, taskAt: 0, scroll: 0, input: null, quitting: false, cheers: new Map(), done: new Set(), waiting: new Set(), asked: new Set(), said: new Map(), readable: true });
  }

  opened() {
    for (const t of this.engine.tasks) if (t.status === 'done') this.done.add(t.id);
    for (const a of this.engine.agents) if (a.ask) this.waiting.add(a.id);
    for (const a of this.engine.agents) this.said.set(a.id, this.latest(a));
    const waiting = this.engine.agents.findIndex((a) => a.ask);
    this.agentAt = waiting >= 0 ? waiting : 0;
    const dress = () => this.engine.agents.forEach((a) => wear(a.id, a.base));
    dress();
    this.onChange = () => {
      dress();
      this.celebrate();
      this.callOut();
      this.narrate();
      this.invite();
      this.app.redraw();
    };
    this.engine.on('change', this.onChange);
    // Something was left out, or somebody waits for too long.
    this.onCall = () => this.app.alert?.();
    for (const name of ['cut', 'nudge']) this.engine.on(name, this.onCall);
    this.watch = setInterval(() => this.engine.refresh(), 1000);
    this.engine.survey();
    this.engine.seek?.();
    this.callOut();
  }

  closed() {
    this.app.quiet?.();
    clearInterval(this.watch);
    this.engine.off('change', this.onChange);
    for (const name of ['cut', 'nudge']) this.engine.off(name, this.onCall);
  }

  get agent() {
    // The crew can get smaller or larger while you watch.
    return this.engine.agents[Math.min(this.agentAt, this.engine.agents.length - 1)];
  }

  get task() {
    return this.engine.tasks[Math.min(this.taskAt, this.engine.tasks.length - 1)];
  }

  /** Changes can be shown when there is a history to read them from. */
  get changed() {
    return this.engine.changes?.length > 0;
  }

  moving() {
    return Boolean(this.coach) || this.engine.working.length > 0 || Boolean(this.engine.testing) || this.cheers.size > 0 || Boolean(this.input);
  }

  ticking() {
    return this.engine.working.length > 0 || Boolean(this.engine.event?.active);
  }

  celebrate() {
    for (const t of this.engine.tasks) {
      if (t.status !== 'done') this.done.delete(t.id);
      else if (!this.done.has(t.id)) {
        this.done.add(t.id);
        this.cheers.set(t.owner, { until: performance.now() + 1800, fresh: true });
      }
    }
  }

  /** A sound and the window title, for when you are looking somewhere else. */
  callOut() {
    const { engine, app } = this;
    const asking = engine.agents.filter((a) => a.ask);
    if (!this.coach && asking.some((a) => !this.waiting.has(a.id) && !this.heard(a))) app.alert?.();
    this.waiting = new Set(asking.map((a) => a.id));
    const what = asking.length ? `${asking.map((a) => a.title).join(', ')} ${asking.length === 1 ? 'needs' : 'need'} you` : engine.working.length ? `${engine.working.length} working` : 'ready';
    app.term?.title?.(`CrewDraft: ${what}`);
  }

  /** The last thing an agent said that is worth hearing: what it asks, or what it finished. */
  latest(agent) {
    return agent.ask ?? agent.feed.findLast((f) => f.kind === 'done') ?? null;
  }

  /** Whether you hear this agent: always, or because you spoke to it. */
  heard(agent) {
    return this.app.talk === 'on' || (this.app.talk === 'auto' && this.asked.has(agent.id));
  }

  /** Reads new answers and questions aloud. A command is for your eyes, not for your ears. */
  narrate() {
    this.engine.agents.forEach((agent, i) => {
      const now = this.latest(agent);
      if (now === (this.said.get(agent.id) ?? null)) return;
      this.said.set(agent.id, now);
      if (!now || !this.heard(agent)) return;
      const { ask, title } = agent;
      const reply = this.asked.delete(agent.id) && !ask && agent.feed.findLast((f) => f.kind === 'text')?.text.split('\n').filter((line) => !ENDING.test(line)).join('\n').trim();
      const text = !ask ? reply || now.text : ask.kind === 'question' ? ask.text : ['permission', 'newcheck'].includes(ask.kind) ? `${title} wants your OK. Read it on the screen first.` : `${title} ${(ANSWERS[ask.kind] ?? ANSWERS.stopped).title}.`;
      this.app.tell?.({ who: agent.id, title, text, voice: i, colour: kitFor(agent.id).shirt, still: () => !ask || agent.ask === ask, note: (why) => why && this.engine.say(why) });
    });
  }

  /** Asks once to connect an account that this crew needs. */
  invite() {
    if (this.invited || this.coach || this.input || this.app.view !== this) return;
    const missing = this.engine.agents.map((a) => a.harness).find((id) => this.engine.limits[id]?.signedIn === false && !this.engine.limits[id].looking);
    if (!missing) return;
    this.invited = true;
    this.connect(missing);
  }

  // ---- keys

  key(key) {
    if (this.input) return this.typing(key);
    if (this.coach?.intercept(key, this)) return;
    if (key.name !== 'q') this.quitting = false;
    const { engine, agent } = this;
    const pick = Number(key.name);
    if (key.name !== ' ' && pick >= 1 && pick <= engine.agents.length) return this.select(pick - 1);
    switch (key.name) {
      case 'left': case 'back-tab': return this.select((this.agentAt + engine.agents.length - 1) % engine.agents.length);
      case 'right': case 'tab': return this.select((this.agentAt + 1) % engine.agents.length);
      case 'up': this.taskAt = Math.max(0, Math.min(this.taskAt, engine.tasks.length - 1) - 1); break;
      case 'down': this.taskAt = Math.min(Math.max(0, engine.tasks.length - 1), this.taskAt + 1); break;
      case ' ': {
        // The next raised hand after this one, so repeated presses go round.
        const all = engine.agents.map((_, i) => (this.agentAt + 1 + i) % engine.agents.length);
        const next = all.find((i) => engine.agents[i].ask);
        next === undefined ? engine.say('Nobody needs you right now.') : this.select(next);
        break;
      }
      case 'page-up': this.scroll += 8; break;
      case 'wheel-up': this.scroll += 3; break;
      case 'page-down': this.scroll = Math.max(0, this.scroll - 8); break;
      case 'wheel-down': this.scroll = Math.max(0, this.scroll - 3); break;
      case 'enter': {
        if (!this.task) return this.ask('plan');
        const owner = engine.agents.findIndex((a) => a.id === this.task.owner);
        if (owner >= 0) this.select(owner);
        engine.start(this.task.id);
        break;
      }
      case 'a': engine.toggleAuto(); break;
      case 'p': this.ask('plan'); break;
      case 'm': this.ask('message'); break;
      case 'y':
        if (!agent.ask) engine.say(`${agent.title} is not waiting for anything.`);
        else if (Date.now() - (agent.askedAt ?? 0) < HASTY) engine.say('That just came in. Read it, then press y again.');
        else if (!this.readable) engine.say('Make the window bigger to read all of it first.');
        else engine.approve(agent.id);
        break;
      case 'n': agent.ask ? engine.deny(agent.id) : engine.say(`${agent.title} is not waiting for anything.`); break;
      case 's': agent.status === 'working' ? engine.stop(agent.id) : engine.say(`${agent.title} is not working.`); break;
      case 'S': engine.stopAll(); break;
      case 'o': this.openSession(); break;
      case 'x': this.chooseRunner(); break;
      case 't': this.app.open(new Tokens(engine)); break;
      case 'w': this.coach ? engine.say('In a real crew this ranks its skills live, and finds new ones.') : this.app.open(new League(engine)); break;
      case 'v': this.coach ? engine.say('In a real crew this shows every file it changed.') : this.app.open(new Changes(engine, { agent: agent.id })); break;
      case 'c': this.coach ? engine.say('In a real crew this connects your Claude and Codex accounts.') : this.connect(agent.harness); break;
      case 'k': this.coach ? engine.say('In a real crew this chooses what must pass before a task is done, such as npm test.') : this.app.open(new Checks(engine)); break;
      case 'b': this.coach ? engine.say('In a real crew this tests your app in a real browser, without using tokens.') : this.app.open(new AppTest(engine)); break;
      case 'd': this.coach ? engine.say('In a real crew this lets two skills build the same task, and keeps the better result.') : this.duel(); break;
      case 'h': this.coach ? engine.say('In a real crew this sets a deadline for a hackathon, and gets your demo ready.') : this.deadline(); break;
      case 'l': this.coach ? engine.say('In a real crew this keeps part of your plan free for you.') : this.app.open(new Limits(engine)); break;
      case 'r': engine.recheck(agent.id); break;
      case 'i': this.coach ? engine.say('In a real crew this gives each task its own copy of the project.') : engine.toggleIsolate(); break;
      case '+': case '=': engine.changeBudget(1, agent); break;
      case '-': engine.changeBudget(-1, agent); break;
      case '/': this.ask('command'); break;
      case '?': this.app.open(new Help()); break;
      case 'q': this.quit(); break;
      default:
    }
    this.coach?.key?.(key, this);
  }

  /** The deadline of a hackathon. After you set the first one, the plan is next. */
  async deadline() {
    const fresh = await this.app.open(new DeadlineScreen(this.engine));
    if (fresh === 'new' && !this.engine.tasks.length && !this.engine.working.length) this.ask('plan');
  }

  /** The screen of the duel, for the one that runs or for the chosen task. */
  duel() {
    const { engine } = this;
    const running = Boolean(engine.duel);
    const task = running ? null : engine.duelTask?.(this.task?.id);
    if (!running && !task) return engine.say(engine.tasks.some((t) => !settled(t)) ? 'No task can start now, so there is nothing for a duel.' : 'A duel needs a task that is not done. Press p to plan.');
    return this.app.open(new DuelScreen(engine, { task: task?.id }));
  }

  select(i) {
    this.agentAt = i;
    this.scroll = 0;
    this.coach?.key?.({ name: 'select' }, this);
  }

  ask(mode) {
    const busy = this.agent.status === 'working';
    const words = { command: 'type a command, or choose one with ↑ ↓', plan: 'What must the first version do? Leave empty to let the lead decide', message: busy ? `${this.agent.title} reads it after this step` : `Say something to ${this.agent.title}` };
    this.input = Object.assign(new Input({ placeholder: words[mode] }), { mode, agent: this.agent.id, pick: 0, problem: null });
  }

  /** Voice typing without a text field open: the words are for this agent. */
  listen() {
    if (!this.input) this.ask('message');
  }

  /** What you want to have built. The lead makes tasks of it. */
  plan(words) {
    this.select(this.engine.agents.findIndex((a) => a.id === LEAD));
    this.engine.plan(words);
  }

  /** Typing after a slash: the list follows, and Enter runs what is chosen. */
  command(key) {
    const { input } = this;
    const options = suggest(input.value, this.engine.agents);
    const chosen = options[Math.min(input.pick, options.length - 1)];
    const move = (to) => (input.pick = Math.max(0, Math.min(options.length - 1, to)));
    const fill = () => Object.assign(input, { pick: 0, problem: null }).set(chosen.fill);
    switch (key.name) {
      case 'esc': this.input = null; break;
      case 'up': move(input.pick - 1); break;
      case 'down': move(input.pick + 1); break;
      case 'tab': if (chosen) fill(); break;
      case 'enter':
        if (chosen && !chosen.ready) return fill();
        this.input = null;
        input.problem = runCommand(this, chosen?.fill ?? input.value);
        if (input.problem) this.input = input;
        break;
      default:
        if (key.name === 'backspace' && !input.value) return void (this.input = null);
        if (key.name === '/' && !input.value) return;
        if (input.key(key)) Object.assign(input, { pick: 0, problem: null });
    }
  }

  /** The commands that fit, right above the line you type on. */
  choices(canvas, bottom, W) {
    const { input } = this;
    const options = suggest(input.value, this.engine.agents);
    const rows = Math.max(1, Math.min(options.length, bottom - 4, 10));
    const at = Math.min(input.pick, options.length - 1);
    const from = Math.max(0, Math.min(at - rows + 1, options.length - rows));
    const top = bottom - rows;
    canvas.fill(0, top - 1, W, rows + 1, C.night);
    if (!options.length) return canvas.text(2, top, input.problem ?? 'No command fits. Press / alone to see them all.', { fg: C.coral, bg: C.night }, W - 3);
    options.slice(from, from + rows).forEach((option, i) => {
      const chosen = from + i === at;
      const bg = chosen ? C.dusk : C.night;
      if (chosen) canvas.fill(1, top + i, W - 2, 1, bg);
      let x = canvas.text(2, top + i, option.label, { fg: chosen ? C.chalk : C.amber, bg, bold: true });
      if (option.hint) x = canvas.text(x + 1, top + i, option.hint, { fg: chosen ? C.chalk : C.sky, bg });
      x = Math.max(x + 2, 34);
      canvas.text(x, top + i, chosen && input.problem ? input.problem : option.about, { fg: chosen && input.problem ? C.coral : C.chalk, bg }, W - x - 2);
      this.app?.area?.(1, top + i, W - 2, 1, () => {
        input.pick = from + i;
        this.command({ name: 'enter' });
      });
    });
    if (rows < options.length) canvas.text(W - 14, top - 1, `${at + 1} of ${options.length}`, { fg: C.mist, bg: C.night });
  }

  typing(key) {
    const { input } = this;
    if (input.mode === 'command') return this.command(key);
    if (key.name === 'esc') this.input = null;
    else if (key.name === 'enter') {
      if (input.mode === 'message' && !input.value.trim()) return;
      this.input = null;
      // Who is asked aloud answers aloud.
      if (this.app.voice) this.asked.add(input.mode === 'plan' ? LEAD : input.agent);
      if (input.mode === 'plan') this.plan(input.value);
      else this.engine.message(input.agent, input.value);
      // While you speak, the next message is one breath away.
      if (this.app.voice) this.ask('message');
      this.coach?.key?.({ name: `sent-${input.mode}` }, this);
    } else input.key(key);
  }

  async openSession() {
    const { agent, engine } = this;
    const { title } = HARNESSES[agent.harness];
    if (this.coach) return engine.say(`In a real crew this opens the full ${title} session.`);
    if (agent.status === 'working') return engine.say(`${agent.title} is busy. Press s to stop it first.`);
    if (!agent.session) return engine.say(`${agent.title} has no session yet.`);
    this.app.quiet();
    this.app.hush();
    const error = await this.app.term.lend(() => openSession(engine.place(agent), agent));
    engine.say(error ?? `Back from ${agent.title}'s session.`);
    engine.refresh();
  }

  async chooseRunner() {
    const { agent, engine } = this;
    if (agent.status === 'working') return engine.say(`${agent.title} is busy. Press s to stop it first.`);
    const choice = await this.app.open(new Runner(engine, agent));
    if (!choice) return;
    if (choice.connect) return this.connect(choice.connect);
    const who = choice.everyone ? engine.agents.filter((a) => a.status !== 'working') : [agent];
    for (const a of who) engine.assign(a.id, choice);
    engine.say(`${choice.everyone ? 'Everyone who is free' : agent.title} now runs on ${HARNESSES[choice.harness].title}${choice.model ? ` with ${modelName(choice.model)}` : ''}${choice.effort ? `, ${choice.effort} quality` : ''}.`);
  }

  connect(harness) {
    this.app.open(new Accounts({ at: Object.keys(HARNESSES).indexOf(harness), look: this.engine.look, onChange: (id) => this.engine.signedIn(id) }));
  }

  interrupt() {
    if (this.input) this.input = null;
    else this.quit();
  }

  quit() {
    const busy = this.engine.working.length;
    if (busy && !this.quitting) {
      this.quitting = true;
      return this.engine.say(`${busy === 1 ? '1 agent is' : `${busy} agents are`} working. Press q again to stop ${busy === 1 ? 'it' : 'them'} and quit.`);
    }
    this.close('quit');
  }

  // ---- drawing

  draw(canvas, frame) {
    const { width: W, height: H } = canvas;
    this.header(canvas, W);
    let y = 1 + (this.coach ? this.coach.draw(canvas, 1, frame, this) : 0);
    const bottom = H - 2;
    if (W >= WIDE) {
      const side = Math.max(32, Math.min(42, Math.floor(W * 0.34)));
      y++;
      for (let row = y; row < bottom - 1; row++) canvas.set(side, row, '│', C.night);
      this.sidebar(canvas, y, side, bottom - 1 - y, frame);
      this.pane(canvas, side + 2, y, W - side - 3, bottom - 1 - y, frame);
    } else {
      y = this.names(canvas, y, W, frame);
      const rows = bottom - y;
      if (rows > 12) {
        drawLeft(canvas, 1, y, HARNESSES[this.agent.harness].maker, this.engine.limits[this.agent.harness], W - 1);
        y++;
      }
      const { tasks } = this.engine;
      const list = this.agent.ask ? Math.min(3, Math.floor(rows / 4)) : Math.min(Math.max(1, tasks.length), Math.floor(rows / 3));
      this.tasks(canvas, 0, y, W, list + 1);
      this.pane(canvas, 1, y + list + 2, W - 2, bottom - y - list - 2, frame);
    }
    this.footer(canvas, H - 2, W, frame);
  }

  header(canvas, W) {
    const { engine } = this;
    canvas.text(1, 0, 'crewdraft', { fg: C.amber, bold: true });
    // What was spent, in what each harness counts in.
    let right = W - 1;
    for (const m of [...engine.inUse].reverse()) {
      const text = `${m.show(m.spent)} of ${m.show(m.limit)}${m.unit}`;
      right -= textWidth(text);
      canvas.text(right, 0, text, { fg: m.spent / m.limit > 0.85 ? C.coral : C.grey });
      right -= 3;
    }
    if (engine.auto) {
      right -= 4;
      canvas.text(right, 0, ' auto ', { fg: 0x14161c, bg: C.pitch, bold: true });
      right -= 2;
    }
    if (engine.isolate) {
      right -= 8;
      canvas.text(right, 0, ' copies ', { fg: C.sky });
      right -= 1;
    }
    let x = 12;
    const { event } = engine;
    if (event) {
      const [word, bg] = PHASE[event.phase];
      x = canvas.text(x, 0, event.active ? ` ${countdown(event.left)} left, ${word} ` : ` ${word} `, { fg: 0x14161c, bg, bold: true }, Math.max(0, right - x)) + 1;
    }
    canvas.text(x, 0, this.name, { fg: C.mist }, Math.max(0, right - x));
  }

  /** How one agent is doing, in a mark and a word. */
  look(agent, now, t) {
    const cheer = this.cheers.get(agent.id);
    if (cheer && now > cheer.until) this.cheers.delete(agent.id);
    if (agent.status === 'working') return { mark: spin(t), word: clock(Date.now() - agent.startedAt), fg: C.amber };
    if (agent.ask) return { mark: '?', word: 'needs you', fg: C.coral };
    if (cheer && now <= cheer.until) return { mark: '✓', word: 'done!', fg: C.pitch };
    if (agent.turns) return { mark: '●', word: 'ready', fg: C.mist };
    return { mark: '○', word: 'ready', fg: C.mist };
  }

  sidebar(canvas, y, w, h, { t }) {
    const { engine } = this;
    const { agents } = engine;
    const used = [...new Set(agents.map((a) => a.harness))].sort();
    const usage = used.length + 2;
    const now = performance.now();
    // A second line per agent, for who runs it, when there is room for it all.
    const spare = h - (agents.length + 2) - usage - Math.min(engine.tasks.length || 2, 12) - 1;
    const double = spare >= agents.length;
    canvas.text(2, y, 'AGENTS', { fg: C.mist, bold: true });
    let row = y + 1;
    agents.forEach((agent, i) => {
      const look = this.look(agent, now, t);
      const chosen = i === this.agentAt;
      const tall = double ? 2 : 1;
      if (chosen) canvas.fill(1, row, w - 1, tall, C.night);
      const bg = chosen ? C.night : undefined;
      if (chosen) for (let k = 0; k < tall; k++) canvas.text(0, row + k, '▌', { fg: kitFor(agent.id).shirt });
      canvas.text(2, row, look.mark, { fg: look.fg, bg, bold: true });
      const talking = !this.app?.calm && this.app?.talking?.who === agent.id && this.app.talking.levels;
      const word = talking ? bars(talking, 8) : agent.queue?.length ? `${agent.queue.length} unread` : look.word;
      const at = w - textWidth(word) - 1;
      canvas.text(4, row, agent.title, { fg: chosen ? C.chalk : kitFor(agent.id).shirt, bg, bold: chosen }, at - 5);
      canvas.text(at, row, word, { fg: talking ? kitFor(agent.id).shirt : look.fg, bg });
      if (double) canvas.text(4, row + 1, this.runner(agent), { fg: C.mist, bg }, w - 6);
      const cheer = this.cheers.get(agent.id);
      if (cheer?.fresh) {
        cheer.fresh = false;
        this.app.party(Math.floor(w / 2), row, 26);
      }
      this.app?.area?.(0, row, w, tall, () => this.select(i));
      row += tall;
    });
    const end = y + h;
    this.tasks(canvas, 0, row + 1, w, end - usage - row - 1);
    const title = canvas.text(2, end - usage + 1, 'USAGE LEFT', { fg: C.mist, bold: true });
    if (engine.keep) canvas.text(title + 2, end - usage + 1, `keeps ${engine.keep}%`, { fg: C.sky }, w - title - 3);
    used.forEach((id, i) => drawLeft(canvas, 2, end - used.length + i, HARNESSES[id].maker, engine.limits[id], w - 1));
  }

  /** `Codex, GPT-6.2 Sol` */
  runner(agent) {
    const model = modelName(agent.usedModel ?? agent.model);
    return `${HARNESSES[agent.harness].maker}${model ? `, ${model}` : ''}`;
  }

  /** The small-window version: one line, same information. */
  names(canvas, y, W, { t }) {
    let x = 1;
    this.engine.agents.forEach((agent, i) => {
      const look = this.look(agent, performance.now(), t);
      const from = x;
      x = canvas.text(x, y, look.mark, { fg: look.fg, bold: true }) + 1;
      x = canvas.text(x, y, SHORT[agent.title] ?? agent.title, { fg: kitFor(agent.id).shirt, underline: i === this.agentAt, bold: i === this.agentAt });
      this.app?.area?.(from, y, x - from, 1, () => this.select(i));
      x += 2;
    });
    return y + 1;
  }

  tasks(canvas, x, y, w, h) {
    const { tasks, problems } = this.engine;
    if (h < 2) return;
    const done = tasks.filter((t) => t.status === 'done').length;
    const cut = tasks.filter((t) => t.status === 'cut').length;
    canvas.text(x + 2, y, tasks.length ? `TASKS ${done}/${tasks.length - cut}${cut ? `, ${cut} left out` : ''}` : 'TASKS', { fg: C.mist, bold: true });
    const room = h - 1;
    if (!tasks.length) {
      const text = problems[0] ?? 'None yet. Press p to plan.';
      return wrap(text, w - 4).slice(0, room).forEach((line, i) => canvas.text(x + 2, y + 1 + i, line, { fg: problems.length ? C.coral : C.grey }));
    }
    const space = room - (problems.length ? 1 : 0);
    const at = Math.min(this.taskAt, tasks.length - 1);
    const from = Math.max(0, Math.min(at - Math.floor(space / 2), tasks.length - space));
    tasks.slice(from, from + space).forEach((task, i) => {
      const row = y + 1 + i;
      const chosen = from + i === at;
      const bg = chosen ? C.night : undefined;
      if (chosen) canvas.fill(x + 1, row, w - 1, 1, C.night);
      const proof = this.engine.proof?.[task.id];
      const [mark, fg] = task.status === 'stuck' && proof?.ok === false ? ['×', C.coral] : MARK[task.status];
      canvas.text(x + 2, row, mark, { fg, bg, bold: true });
      const blocked = task.status === 'todo' && task.after.some((id) => !settled(tasks.find((t) => t.id === id) ?? {}));
      const next = canvas.text(x + 4, row, task.id, { fg: kitFor(task.owner).shirt, bg }) + 1;
      canvas.text(next, row, `${task.status === 'cut' ? 'left out: ' : task.extra && !settled(task) ? 'extra: ' : ''}${task.title}`, { fg: settled(task) || blocked ? C.mist : chosen ? C.chalk : C.grey, bg }, w - (next - x) - 1);
      this.app?.area?.(x, row, w, 1, () => (this.taskAt = from + i));
    });
    if (from + space < tasks.length) canvas.text(x + w - 4, y, `+${tasks.length - from - space}`, { fg: C.mist });
    if (problems.length) canvas.text(x + 2, y + h - 1, problems[0], { fg: C.coral }, w - 3);
  }

  /** One agent: who it is, what it did, and what it wants. */
  pane(canvas, x, y, w, h, { t }) {
    const { agent, engine } = this;
    if (h < 2) return;
    const task = engine.tasks.find((k) => k.id === agent.task);
    const facts = agent.status === 'working' ? clock(Date.now() - agent.startedAt) : '';
    const name = canvas.text(x, y, agent.title, { fg: kitFor(agent.id).shirt, bold: true });
    canvas.text(name + 2, y, task ? `${task.id} ${task.title}` : agent.skills.join(', '), { fg: task ? C.chalk : C.mist }, w - (name - x) - 4 - facts.length);
    if (facts) canvas.text(x + w - facts.length, y, facts, { fg: C.amber });
    let top = y + 1;
    if (h > 8) {
      const spent = [agent.cost && engine.meters.usd.show(agent.cost), agent.tokens && `${engine.meters.tokens.show(agent.tokens)} tokens`].filter(Boolean).join(', ');
      canvas.text(x, top, `${HARNESSES[agent.harness].title}${agent.usedModel || agent.model ? `, ${modelName(agent.usedModel ?? agent.model)}` : ''}${agent.effort || agent.usedEffort ? `, ${agent.effort === 'auto' ? `auto${agent.usedEffort ? ` (${agent.usedEffort})` : ''}` : agent.effort ?? agent.usedEffort}` : ''}${agent.speed ? `, ${pace(agent.speed)}` : ''}${spent ? `, ${spent} so far` : ''}${engine.duel?.has(agent) ? ', in a skill duel' : agent.copy ? ', in its own copy' : ''}`, { fg: C.mist }, w);
      top += 2;
    }
    let bottom = y + h;
    this.readable = true;
    if (agent.ask) bottom = this.question(canvas, x, top, w, bottom) - 1;
    else if (agent.status === 'working' && h > 3) {
      bottom -= 1;
      canvas.text(x, bottom, `${spin(t)} ${agent.now || 'thinking'}`, { fg: C.amber }, w);
      bottom -= 1;
    }
    const room = bottom - top;
    if (room > 0) this.feed(canvas, x, top, w, room);
  }

  feed(canvas, x, y, w, room) {
    const { agent } = this;
    if (!agent.feed.length) {
      const hello = agent.id === LEAD ? 'I plan the work and split it up. Press p to start.' : `${agent.skills.length ? `I work with ${agent.skills.join(', ')}.` : 'I need no extra skills.'} What I do will show up here.`;
      return wrap(hello, w).slice(0, room).forEach((line, i) => canvas.text(x, y + i, line, { fg: C.grey }));
    }
    const rows = [];
    // Enough entries to fill the space and whatever is scrolled past.
    for (let i = agent.feed.length - 1; i >= 0 && rows.length < room + this.scroll; i--) {
      const { kind } = agent.feed[i];
      let { text } = agent.feed[i];
      // Shown elsewhere already: as the title, below as the question, or on the next line.
      if (kind === 'task' && agent.task && text.startsWith(`${agent.task} `)) continue;
      if (agent.ask && i === agent.feed.length - 1 && text === agent.ask.text) continue;
      if (kind === 'text') text = text.split('\n').filter((line) => !ENDING.test(line)).join('\n').trim();
      if (!text) continue;
      const [icon, fg] = FEED[kind] ?? FEED.text;
      const lines = kind === 'tool' ? [clip(text, w - 2)] : wrap(text, w - 2);
      const block = lines.map((line, n) => ({ icon: n ? '' : icon, line, fg, bold: kind === 'task' }));
      // Air between steps and words, so each stands on its own.
      if (i > 0 && !(kind === 'tool' && agent.feed[i - 1].kind === 'tool')) block.unshift({ line: '' });
      rows.unshift(...block);
    }
    while (rows.length && !rows[0].line) rows.shift();
    this.scroll = Math.max(0, Math.min(this.scroll, rows.length - room));
    const end = rows.length - this.scroll;
    rows.slice(Math.max(0, end - room), end).forEach((row, i) => {
      if (row.icon) canvas.text(x, y + i, row.icon, { fg: row.fg, bold: true });
      canvas.text(x + 2, y + i, row.line, { fg: row.fg, bold: row.bold }, w - 2);
    });
    if (this.scroll) canvas.text(x + w - 14, y + room - 1, ' PgDn: newest ', { fg: 0x14161c, bg: C.amber });
  }

  /** What the agent waits for. Always in full, or `y` stays off. */
  question(canvas, x, y, w, bottom) {
    const { agent } = this;
    const { title, keys } = ANSWERS[agent.ask.kind] ?? ANSWERS.stopped;
    const lines = agent.ask.text ? wrap(agent.ask.text, w - 3) : [];
    const most = Math.max(1, bottom - y - 2);
    const shown = lines.slice(0, most);
    this.readable = !['permission', 'newcheck'].includes(agent.ask.kind) || shown.length === lines.length;
    const top = bottom - shown.length - 2;
    for (let row = top; row < bottom; row++) canvas.text(x, row, '▌', { fg: C.amber });
    canvas.text(x + 2, top, `${agent.title} ${title}`, { fg: C.amber, bold: true }, w - 2);
    shown.forEach((line, i) => canvas.text(x + 2, top + 1 + i, line, { fg: C.chalk }));
    // After a message there is no task that could go back on the list.
    const fitting = agent.task ? keys : keys.map(([key, label]) => [key, label === 'drop the task' ? 'leave it' : label]);
    drawKeys(canvas, bottom - 1, fitting, x + 2, this.app, x + w);
    return top;
  }

  /** The one thing that moves things forward now. */
  nextStep() {
    const { engine, agent } = this;
    const waiting = engine.agents.filter((a) => a.ask);
    const { event } = engine;
    const long = event?.active && event.waited >= 5 * 60_000 ? ` The crew has waited ${span(event.waited)}.` : '';
    if (waiting.length) return { text: `${waiting.map((a) => a.title).join(' and ')} ${waiting.length === 1 ? 'needs' : 'need'} you.${long}${agent.ask ? '' : ' Press Space to go there.'}`, fg: C.coral };
    const lost = event?.unseen ?? [];
    if (lost.length) return { text: `Left out: ${lost.map((c) => `${c.id} ${c.title}`).join(', ')}. Press h to see why, or to bring ${lost.length === 1 ? 'it' : 'them'} back.`, fg: C.amber };
    if (engine.testing) return { text: `Testing the app in a browser: ${engine.testing.now}. Uses no tokens. Press b to watch.`, fg: C.sky };
    if (engine.pause) return { text: engine.pause, fg: C.amber };
    if (!engine.tasks.length) return { text: engine.working.length ? 'The lead is planning.' : `Start here: press p and say what the first version must do.${event ? '' : ' In a hackathon, press h first.'}`, fg: C.chalk };
    const open = engine.tasks.filter((t) => !settled(t)).length;
    if (engine.working.length) return { text: `${engine.working.length} working, ${open} to go.`, fg: C.grey };
    if (event && !event.active) return { text: `The time is up${open ? `, and ${open} ${open === 1 ? 'task is' : 'tasks are'} not done` : ''}. Press h for the demo sheet, or for a new deadline.`, fg: C.coral };
    if (event?.phase === 'demo') return { text: `${span(event.left)} left. ${event.sheet ? 'Press h, read the demo sheet and practise.' : 'Press h to get the demo sheet ready.'}${open ? ' Enter still starts the chosen task.' : ''}`, fg: C.coral };
    const ideas = engine.ideasForYou;
    if (open && engine.seeking) return { text: `${open} ${open === 1 ? 'task' : 'tasks'} to go. Looking for skills that fit them. Press a to start without waiting.`, fg: C.sky };
    if (open && ideas) return { text: `${open} ${open === 1 ? 'task' : 'tasks'} to go. ${ideas === 1 ? 'There is 1 idea' : `There are ${ideas} ideas`} for better skills: press w to look, or a to start.`, fg: C.chalk };
    if (open) return { text: `${open} ${open === 1 ? 'task' : 'tasks'} to go. Press a to start, or Enter for just the chosen one.${engine.copies && !engine.duels?.length && !engine.tasks.some((t) => t.status === 'done') && engine.duelTask() ? ' d lets two skills compete on it.' : ''}`, fg: C.chalk };
    const bugs = (engine.tested?.findings ?? []).filter((f) => !f.task).length;
    if (bugs) return { text: `All tasks are done, but the app test found ${bugs} ${bugs === 1 ? 'thing that is' : 'things that are'} broken. Press b to look.`, fg: C.coral };
    const proven = engine.checks?.length && engine.tasks.every((t) => t.status === 'cut' || engine.proof[t.id]?.ok);
    if (event) return { text: `All done, with ${span(event.left)} left. ${event.sheet && !event.stale ? 'Press h, read the demo sheet and practise.' : 'Press h to get the demo sheet ready.'}${engine.tested?.ok && engine.tested.actions ? '' : ' b tests the app in a browser.'}`, fg: C.pitch };
    return { text: `All done${proven ? ', and every task passed your checks' : ''}. ${engine.tested?.ok && engine.tested.actions ? 'The app test found nothing broken.' : 'Press b to test the app in a browser.'} v shows what changed, p plans more.`, fg: C.pitch };
  }

  footer(canvas, y, W, { t }) {
    const { engine, agent } = this;
    if (this.input) {
      const { mode } = this.input;
      const to = { command: '/', plan: 'Plan ›' }[mode] ?? `${engine.agent(this.input.agent).title} ›`;
      const x = canvas.text(1, y, to, { fg: C.amber, bold: true }) + (mode === 'command' ? 0 : 1);
      this.input.draw(canvas, x, y, W - x - 1, t);
      if (mode !== 'command') return drawKeys(canvas, y + 1, [['Enter', 'send'], ['Ctrl+T', 'speak'], ['Esc', 'cancel']], 1, this.app);
      this.choices(canvas, y, W);
      return drawKeys(canvas, y + 1, [['Enter', 'run it'], ['Tab', 'fill in'], ['↑↓', 'choose'], ['Esc', 'cancel']], 1, this.app);
    }
    // A raised hand hides older messages, and a newer message hides the hand.
    const { notice } = engine;
    const fresh = notice && Date.now() - notice.at < 12_000 && !(engine.askedAt > notice.at && engine.agents.some((a) => a.ask));
    const { text, fg } = fresh ? { text: notice.text, fg: C.amber } : this.nextStep();
    canvas.text(1, y, text, { fg }, W - 2);
    const open = engine.tasks.some((k) => !settled(k));
    const working = agent.status === 'working';
    drawKeys(canvas, y + 1, [
      open ? ['a', engine.auto ? 'stop auto' : 'start all'] : ['p', engine.tasks.length ? 'plan more' : 'plan'],
      engine.ideasForYou > 0 && ['w', `better skills (${engine.ideasForYou})`],
      ['m', 'message'],
      working && ['s', 'stop'],
      ['x', 'tool and model'],
      !open && engine.tasks.length > 0 && ['b', 'test the app'],
      engine.event && ['h', 'deadline and demo'],
      engine.duel && ['d', 'the duel'],
      this.changed && ['v', 'changes'],
      ['/', 'commands'],
      ['←→', 'agent'],
      ['?', 'all keys'],
      ['q', 'quit'],
    ], 1, this.app);
  }
}
