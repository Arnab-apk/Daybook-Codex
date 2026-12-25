// The control room: the whole crew at a glance, and one key for each thing you
// can do about it.
import { startSession } from '../crew/session.js';
import { LEAD } from '../crew/engine.js';
import { drawKeys, HASTY } from './app.js';
import { drawBar, drawCrowd, drawGround, drawPlayer, ease, spin, SPRITE } from './art.js';
import { clip, textWidth, wrap } from './canvas.js';
import { C, kitFor, mix } from './colour.js';
import { Help } from './help.js';
import { Input } from './input.js';

const MARK = {
  todo: ['○', C.grey],
  doing: ['●', C.amber],
  done: ['✓', C.pitch],
  stuck: ['!', C.coral],
};
const FEED = {
  text: ['', C.chalk],
  tool: ['›', C.grey],
  task: ['#', C.amber],
  you: ['»', C.sky],
  done: ['✓', C.pitch],
  ask: ['?', C.amber],
  refused: ['×', C.flame],
  failed: ['×', C.coral],
};
const SHORT = { Frontend: 'Front', Backend: 'Back', Tester: 'Test', Shipper: 'Ship' };
const money = (n) => `$${n.toFixed(2)}`;
const clock = (ms) => {
  const s = Math.max(0, Math.floor(ms / 1000));
  return s < 3600 ? `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}` : `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m`;
};

/** What the user can answer, for each reason an agent can be waiting. */
const ANSWERS = {
  permission: { title: 'wants your OK', keys: [['y', 'allow this'], ['n', 'refuse'], ['o', 'open session']] },
  question: { title: 'has a question', keys: [['m', 'answer'], ['n', 'drop task']] },
  quiet: { title: 'stopped without saying it is done', keys: [['y', 'accept as done'], ['m', 'reply'], ['n', 'drop task']] },
  budget: { title: 'used up its limit for one turn', keys: [['y', 'carry on'], ['n', 'drop task']] },
  failed: { title: 'ran into a problem', keys: [['y', 'try again'], ['m', 'say something'], ['n', 'drop task']] },
  stopped: { title: 'was stopped', keys: [['y', 'carry on'], ['m', 'say something'], ['n', 'drop task']] },
};

export class Room {
  constructor(engine, { name = '', coach = null } = {}) {
    Object.assign(this, { engine, name, coach, agentAt: 0, taskAt: 0, scroll: 0, input: null, quitting: false, shown: engine.spent, cheers: new Map(), done: new Set(), readable: true });
  }

  opened() {
    for (const t of this.engine.tasks) if (t.status === 'done') this.done.add(t.id);
    const waiting = this.engine.agents.findIndex((a) => a.ask);
    this.agentAt = waiting >= 0 ? waiting : 0;
    this.onChange = () => {
      this.celebrate();
      this.app.redraw();
    };
    this.engine.on('change', this.onChange);
    this.watch = setInterval(() => this.engine.refresh(), 1000);
  }

  closed() {
    clearInterval(this.watch);
    this.engine.off('change', this.onChange);
  }

  get agent() {
    return this.engine.agents[this.agentAt];
  }

  get task() {
    return this.engine.tasks[Math.min(this.taskAt, this.engine.tasks.length - 1)];
  }

  moving() {
    return Boolean(this.coach) || this.engine.agents.some((a) => a.status !== 'idle') || this.cheers.size > 0 || Math.abs(this.shown - this.engine.spent) > 0.002 || Boolean(this.input);
  }

  ticking() {
    return this.engine.working.length > 0;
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

  // ---- keys

  key(key) {
    if (this.input) return this.typing(key);
    if (this.coach?.intercept(key, this)) return;
    if (key.name !== 'q') this.quitting = false;
    const { engine, agent } = this;
    const pick = Number(key.name);
    if (pick >= 1 && pick <= engine.agents.length) return this.select(pick - 1);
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
      case 'page-down': this.scroll = Math.max(0, this.scroll - 8); break;
      case 'enter': {
        if (!this.task) return this.ask('plan');
        const owner = engine.agents.findIndex((a) => a.id === this.task.owner);
        if (owner >= 0) this.select(owner);
        engine.start(this.task.id);
        break;
      }
      case 'a': engine.toggleAuto(); break;
      case 'p': this.ask('plan'); break;
      case 'm': agent.status === 'working' ? engine.say(`${agent.title} is busy. Press s to stop it first.`) : this.ask('message'); break;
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
      case '+': case '=': engine.changeBudget(1); break;
      case '-': engine.changeBudget(-1); break;
      case '?': case 'h': this.app.open(new Help()); break;
      case 'q': this.quit(); break;
      default:
    }
    this.coach?.key?.(key, this);
  }

  select(i) {
    this.agentAt = i;
    this.scroll = 0;
    this.coach?.key?.({ name: 'select' }, this);
  }

  ask(mode) {
    const words = { plan: 'What must the first version do? Leave empty to let the lead decide', message: `Say something to ${this.agent.title}` };
    this.input = Object.assign(new Input({ placeholder: words[mode] }), { mode, agent: this.agent.id });
  }

  typing(key) {
    const { input } = this;
    if (key.name === 'esc') this.input = null;
    else if (key.name === 'enter') {
      if (input.mode === 'message' && !input.value.trim()) return;
      this.input = null;
      if (input.mode === 'plan') {
        this.select(this.engine.agents.findIndex((a) => a.id === LEAD));
        this.engine.plan(input.value);
      } else this.engine.message(input.agent, input.value);
      this.coach?.key?.({ name: `sent-${input.mode}` }, this);
    } else input.key(key);
  }

  async openSession() {
    const { agent, engine } = this;
    if (this.coach) return engine.say('In a real crew this opens the full Claude Code session.');
    if (agent.status === 'working') return engine.say(`${agent.title} is busy. Press s to stop it first.`);
    if (!agent.session) return engine.say(`${agent.title} has no session yet.`);
    const error = await this.app.term.lend(() => startSession(engine.dir, agent));
    engine.say(error ?? `Back from ${agent.title}'s session.`);
    engine.refresh();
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
    this.shown = ease(this.shown, this.engine.spent, frame.dt);
    this.header(canvas, W);
    const coachRows = this.coach ? this.coach.draw(canvas, 1, frame, this) : 0;
    let y = 1 + coachRows;
    const stadium = H - coachRows >= 24;
    y = stadium ? this.stadium(canvas, y, W, H - coachRows >= 30 ? 2 : 1, frame) : this.names(canvas, y, W, frame);

    const bottom = H - 2;
    const rows = bottom - y;
    if (W >= 76) {
      const left = Math.max(32, Math.min(56, Math.floor(W * 0.38)));
      this.tasks(canvas, 0, y, left, rows);
      this.feed(canvas, left, y, W - left, rows, frame);
    } else {
      const top = this.agent.ask ? Math.min(5, Math.floor(rows / 3)) : Math.floor(rows / 2);
      this.tasks(canvas, 0, y, W, top);
      this.feed(canvas, 0, y + top, W, rows - top, frame);
    }
    this.footer(canvas, H - 2, W, frame);
  }

  header(canvas, W) {
    const { engine } = this;
    canvas.fill(0, 0, W, 1, C.night);
    let x = canvas.text(1, 0, 'CREWDRAFT', { fg: C.amber, bg: C.night, bold: true });
    const part = engine.spent / engine.budget;
    const right = `${money(this.shown)} of ${money(engine.budget)}`;
    const barX = W - right.length - 13;
    canvas.text(W - right.length - 1, 0, right, { fg: part > 0.85 ? C.coral : C.chalk, bg: C.night });
    drawBar(canvas, barX, 0, 11, this.shown / engine.budget, part > 0.85 ? C.coral : [C.pitch, C.amber], mix(C.night, C.dusk, 0.6));
    const auto = engine.auto ? ' AUTO ' : ' manual ';
    canvas.text(barX - auto.length - 1, 0, auto, engine.auto ? { fg: 0x14161c, bg: C.pitch, bold: true } : { fg: C.grey, bg: C.night });
    x = canvas.text(x + 2, 0, this.name, { fg: C.grey, bg: C.night }, barX - auto.length - x - 4);
  }

  look(agent, now) {
    const cheer = this.cheers.get(agent.id);
    if (cheer && now > cheer.until) this.cheers.delete(agent.id);
    if (agent.status === 'working') return { pose: 'run', word: clock(Date.now() - agent.startedAt), fg: C.amber };
    if (agent.ask) return { pose: 'wave', word: 'needs you', fg: C.coral };
    if (cheer && now <= cheer.until) return { pose: 'cheer', word: 'done!', fg: C.pitch };
    return { pose: 'idle', word: agent.turns ? money(agent.cost) : 'ready', fg: C.grey };
  }

  stadium(canvas, y, W, crowd, { t }) {
    const { agents } = this.engine;
    const now = performance.now();
    drawCrowd(canvas, 0, y, W, crowd, t, this.cheers.size ? 1 : 0);
    const top = y + crowd;
    const slot = Math.floor(W / agents.length);
    agents.forEach((agent, i) => {
      const mid = i * slot + Math.floor(slot / 2);
      const x = mid - SPRITE.width / 2;
      const look = this.look(agent, now);
      const chosen = i === this.agentAt;
      const cheer = this.cheers.get(agent.id);
      if (cheer?.fresh) {
        cheer.fresh = false;
        this.app.party(mid, top + 1);
      }
      drawPlayer(canvas, x, top, agent.id, look.pose, t + i * 0.37);
      if (look.pose === 'wave') canvas.text(x + SPRITE.width + 1, top, ' ? ', { fg: 0x14161c, bg: Math.floor(t * 3) % 2 ? C.amber : C.coral, bold: true });
      drawGround(canvas, i * slot, top + 4, i === agents.length - 1 ? W - i * slot : slot, look.pose === 'run' ? t * 14 + i * 3 : i * slot);
      const label = clip(`${i + 1} ${agent.title}`, slot - 2);
      canvas.text(mid - Math.floor(textWidth(label) / 2), top + 5, label, { fg: kitFor(agent.id).shirt, bold: chosen, underline: chosen });
      canvas.text(mid - Math.floor(textWidth(look.word) / 2), top + 6, look.word, { fg: look.fg });
    });
    return top + 7;
  }

  /** The small-window version: one line, same information. */
  names(canvas, y, W, { t }) {
    let x = 1;
    this.engine.agents.forEach((agent, i) => {
      const look = this.look(agent, performance.now());
      const icon = look.pose === 'run' ? spin(t) : look.pose === 'wave' ? '?' : look.pose === 'cheer' ? '✓' : '·';
      x = canvas.text(x, y, icon, { fg: look.fg, bold: true }) + 1;
      x = canvas.text(x, y, W < 76 ? (SHORT[agent.title] ?? agent.title) : agent.title, { fg: kitFor(agent.id).shirt, underline: i === this.agentAt, bold: i === this.agentAt }) + 2;
    });
    return y + 1;
  }

  tasks(canvas, x, y, w, h) {
    const { tasks, problems } = this.engine;
    const done = tasks.filter((t) => t.status === 'done').length;
    canvas.box(x, y, w, h, { fg: C.dusk, title: tasks.length ? `Tasks ${done}/${tasks.length}` : 'Tasks', titleStyle: { fg: C.chalk, bold: true } });
    const room = h - 2;
    if (!tasks.length) {
      const text = problems[0] ?? 'No tasks yet. Press p and the lead will plan them with you.';
      wrap(text, w - 4).slice(0, room).forEach((line, i) => canvas.text(x + 2, y + 1 + i, line, { fg: problems.length ? C.coral : C.grey }));
      return;
    }
    const note = problems.length ? 1 : 0;
    const space = room - note;
    const at = Math.min(this.taskAt, tasks.length - 1);
    const from = Math.max(0, Math.min(at - Math.floor(space / 2), tasks.length - space));
    tasks.slice(from, from + space).forEach((task, i) => {
      const row = y + 1 + i;
      const chosen = from + i === at;
      const bg = chosen ? C.night : undefined;
      if (chosen) canvas.fill(x + 1, row, w - 2, 1, C.night);
      const [mark, fg] = MARK[task.status];
      canvas.text(x + 2, row, mark, { fg, bg, bold: true });
      const owner = canvas.text(x + 4, row, task.id.padEnd(4), { fg: C.grey, bg });
      const blocked = task.status === 'todo' && task.after.some((id) => tasks.find((t) => t.id === id)?.status !== 'done');
      canvas.text(owner, row, '▌', { fg: kitFor(task.owner).shirt, bg });
      canvas.text(owner + 2, row, task.title, { fg: task.status === 'done' || blocked ? C.grey : C.chalk, bg }, w - (owner - x) - 4);
    });
    if (note) canvas.text(x + 2, y + h - 2, problems[0], { fg: C.coral }, w - 4);
  }

  feed(canvas, x, y, w, h, { t }) {
    const { agent } = this;
    const kit = kitFor(agent.id);
    const title = [agent.title, ...(agent.task ? [agent.task] : agent.skills.slice(0, 2))].join(' · ');
    canvas.box(x, y, w, h, { fg: agent.ask ? C.amber : C.dusk, title, titleStyle: { fg: kit.shirt, bold: true } });
    const inner = w - 4;
    let bottom = y + h - 1;
    this.readable = true;

    if (agent.ask) bottom = this.question(canvas, x, y, w, bottom);
    else if (agent.status === 'working' && h > 3) {
      bottom--;
      canvas.text(x + 2, bottom, `${spin(t)} ${agent.now || 'thinking'}`, { fg: C.amber }, inner);
    }

    const room = bottom - y - 1;
    if (room <= 0) return;
    if (!agent.feed.length) {
      const hello = agent.id === LEAD ? 'I plan the work and split it up. Press p to start.' : `I use ${agent.skills.length ? agent.skills.join(', ') : 'no extra skills'}. My steps will show up here.`;
      wrap(hello, inner).slice(0, room).forEach((line, i) => canvas.text(x + 2, y + 1 + i, line, { fg: C.grey }));
      return;
    }
    const rows = [];
    // Enough entries to fill the box and whatever is scrolled past.
    for (let i = agent.feed.length - 1; i >= 0 && rows.length < room + this.scroll; i--) {
      const { kind, text } = agent.feed[i];
      const [icon, fg] = FEED[kind] ?? FEED.text;
      const lines = kind === 'tool' ? [clip(text, inner - 2)] : wrap(text, inner - (icon ? 2 : 0));
      rows.unshift(...lines.map((line, n) => ({ icon: n ? '' : icon, indent: icon ? 2 : 0, line, fg })));
    }
    this.scroll = Math.max(0, Math.min(this.scroll, rows.length - room));
    const end = rows.length - this.scroll;
    rows.slice(Math.max(0, end - room), end).forEach((row, i) => {
      if (row.icon) canvas.text(x + 2, y + 1 + i, row.icon, { fg: row.fg, bold: true });
      canvas.text(x + 2 + row.indent, y + 1 + i, row.line, { fg: row.fg }, inner - row.indent);
    });
    if (this.scroll) canvas.text(x + w - 14, y + h - 1, ' PgDn: newest ', { fg: C.amber });
  }

  /** What the agent waits for. Always in full, or `y` stays off. */
  question(canvas, x, y, w, bottom) {
    const { agent } = this;
    const { title } = ANSWERS[agent.ask.kind];
    const lines = agent.ask.text ? wrap(agent.ask.text, w - 4) : [];
    const most = Math.max(1, bottom - y - 3);
    const shown = lines.slice(0, most);
    this.readable = agent.ask.kind !== 'permission' || shown.length === lines.length;
    const top = bottom - shown.length - 2;
    for (let i = 1; i < w - 1; i++) canvas.set(x + i, top, '─', C.amber);
    canvas.text(x + 2, top, ` ${agent.title} ${title} `, { fg: C.amber, bold: true });
    shown.forEach((line, i) => canvas.text(x + 2, top + 1 + i, line, { fg: C.chalk }));
    drawKeys(canvas, bottom - 1, ANSWERS[agent.ask.kind].keys, x + 2);
    return top;
  }

  footer(canvas, y, W, { t }) {
    const { engine } = this;
    if (this.input) {
      const to = this.input.mode === 'plan' ? 'Plan' : engine.agent(this.input.agent).title;
      const x = canvas.text(1, y, `${to} ›`, { fg: C.amber, bold: true }) + 1;
      this.input.draw(canvas, x, y, W - x - 1, t);
      return drawKeys(canvas, y + 1, [['Enter', 'send'], ['Esc', 'cancel']]);
    }
    // A raised hand hides older messages, and a newer message hides the hand.
    const { notice } = engine;
    const fresh = notice && Date.now() - notice.at < 12_000 && !(engine.askedAt > notice.at && engine.agents.some((a) => a.ask));
    if (fresh) canvas.text(1, y, engine.notice.text, { fg: C.amber }, W - 2);
    else {
      const waiting = engine.agents.filter((a) => a.ask);
      const busy = engine.working.length;
      const text = waiting.length ? `${waiting.map((a) => a.title).join(' and ')} ${waiting.length === 1 ? 'needs' : 'need'} you.${this.agent.ask ? '' : ' Press Space to go there.'}` : busy ? `${busy} working.` : engine.tasks.length ? 'The crew is ready.' : 'Start by making a plan.';
      canvas.text(1, y, text, { fg: waiting.length ? C.coral : C.grey }, W - 2);
    }
    const { agent } = this;
    const working = agent.status === 'working';
    const open = engine.tasks.some((t) => t.status !== 'done');
    drawKeys(canvas, y + 1, [
      !open && ['p', engine.tasks.length ? 'plan more' : 'plan'],
      open && ['a', engine.auto ? 'stop auto' : 'start all'],
      open && ['Enter', 'start one'],
      working ? ['s', 'stop'] : ['m', 'message'],
      ['←→', 'agent'],
      ['↑↓', 'task'],
      agent.session && !working && ['o', 'open'],
      ['+-', 'budget'],
      ['?', 'help'],
      ['q', 'quit'],
    ]);
  }
}
