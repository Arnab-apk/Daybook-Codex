// A skill duel: two agents build the same real task, each in its own copy of
// the project, with one skill of difference. The better result goes into the
// project, and its skill stays with the agent. The other one stays in the list
// of changes, so nothing is thrown away.
//
// The two are alike in everything else: the task, the files, the tool, the
// model and the limit. What decides is measured by CrewDraft and not said by
// the agents: your checks, then the app test, then what it used. When there is
// nothing to measure, you decide.
import { existsSync } from 'node:fs';
import { describeCheck, meaning } from './checks.js';
import { giveSkill, skillsOf, takeSkill } from './equip.js';
import { mergeUsage } from './usage.js';

const LEAD = 'lead';
const KEEP = 10;
/** An app that does not even start is worse than any number of bugs. */
const DEAD = 99;
const TEST_TIME = 90_000;
/** The same agent on the same task differs by this much from one time to the next, so less is no win. */
const CLOSE = 0.9;

/** What a side used: dollars, or tokens for the tools that report no price. */
const used = (engine, agent) => (engine.meterOf(agent) === engine.meters.usd ? agent.cost : agent.tokens) - (agent.usedBefore ?? 0);

/**
 * Who won, from what was measured: { winner: 0, 1 or null, why }. Null means
 * that a person has to choose.
 */
export function compareSides([a, b], show = String) {
  const checked = a.checks.length && b.checks.length && a.checks.length === b.checks.length;
  if (checked && a.passed !== b.passed) {
    const [best, rest] = a.passed > b.passed ? [a, b] : [b, a];
    return { winner: best === a ? 0 : 1, why: `it passed ${best.passed} of ${best.checks.length} checks, the other ${rest.passed}` };
  }
  const tested = Number.isFinite(a.bugs) && Number.isFinite(b.bugs);
  if (tested && a.bugs !== b.bugs) {
    const [best, rest] = a.bugs < b.bugs ? [a, b] : [b, a];
    const many = (n) => (n >= DEAD ? 'did not start' : `has ${n || 'no'} ${n === 1 ? 'bug' : 'bugs'}`);
    return { winner: best === a ? 0 : 1, why: `its app ${many(best.bugs)} in the app test, and the other ${many(rest.bugs)}` };
  }
  if (!checked && !tested) return { winner: null, why: 'there was no check or app test to compare them with' };
  if (a.used > 0 && b.used > 0 && Math.min(a.used, b.used) < CLOSE * Math.max(a.used, b.used)) return { winner: a.used < b.used ? 0 : 1, why: `both did equally well, and it used less: ${show(Math.min(a.used, b.used))} instead of ${show(Math.max(a.used, b.used))}` };
  return { winner: 0, why: 'both did equally well and used about the same, so nothing changes' };
}

export class Duel {
  /** What two turns may cost: { each, total } in what this tool counts in. */
  static cost(engine, agent, task) {
    const { cap } = engine.planTurn(agent, task);
    const { show, unit } = engine.meterOf(agent);
    return { cap, each: `${show(cap)}${unit}`, total: `${show(2 * cap)}${unit}` };
  }

  /** Why it cannot start, or null. */
  static refusal(engine, id) {
    if (engine.duel) return 'There is a skill duel already. One at a time.';
    if (!engine.copies) return 'A duel needs own copies of the project, and the history for that is off.';
    const task = engine.tasks.find((t) => t.id === id);
    if (!task) return 'There is no such task.';
    if (task.status === 'done') return `${id} is already done.`;
    if (task.status === 'cut') return `${id} was cut. Press h to bring it back.`;
    const agent = engine.agent(task.owner);
    if (!agent || agent.id === LEAD) return `${id} has nobody in the crew who can do it.`;
    if (agent.status !== 'idle') return agent.status === 'waiting' ? `${agent.title} is waiting for you first.` : `${agent.title} is busy.`;
    const waiting = task.after.filter((d) => !engine.isDone(d));
    if (waiting.length) return `${id} waits for ${waiting.join(', ')}.`;
    if (engine.unknown(agent) && engine.fits(agent, task)) return null; // It looks first, when it starts.
    const no = engine.refusal(agent, task);
    if (no) return no;
    const meter = engine.meterOf(agent);
    const reserved = engine.working.filter((a) => engine.meterOf(a) === meter).reduce((n, a) => n + (a.reserved ?? meter.perTurn), 0);
    const { cap, total } = Duel.cost(engine, agent, task);
    if (meter.spent + reserved + 2 * cap > meter.limit + 1e-9) return `A duel can use up to ${total}, and that ${engine.overLimit(agent)}.`;
    return null;
  }

  /**
   * change: { give, drop }. give is a skill for the second side, checked
   * before, with its files. drop are names of skills it works without.
   */
  static async start(engine, id, { give = null, drop = [] } = {}) {
    engine.readBoard();
    const no = Duel.refusal(engine, id);
    if (no) return engine.say(no), false;
    const task = engine.tasks.find((t) => t.id === id);
    const agent = engine.agent(task.owner);
    if (engine.unknown(agent)) return (await engine.lookFirst(agent)) && Duel.start(engine, id, { give, drop });
    const duel = (engine.duel = new Duel(engine, { task, agent, give, drop }));
    return duel.begin();
  }

  constructor(engine, { task, agent, give, drop }) {
    const skills = [...agent.skills.filter((s) => !drop.includes(s)), ...(give && !agent.skills.includes(give.name) ? [give.name] : [])];
    const rival = Object.assign(engine.recruit({ id: `${agent.id}~b`, title: `${agent.title} B`, skills, base: agent.base }), { rival: agent.id, harness: agent.harness, model: agent.model, effort: agent.effort });
    Object.assign(this, { engine, task: { id: task.id, title: task.title }, agent, rival, give, drop, said: new Map(), out: new Set(), over: false });
    agent.sinceDuel = engine.workOf(agent);
    agent.usedBefore = engine.meterOf(agent) === engine.meters.usd ? agent.cost : agent.tokens;
  }

  get sides() {
    return [this.agent, this.rival];
  }

  has(agent) {
    return this.sides.includes(agent);
  }

  /** True while this side still builds, or waits for an answer. */
  building(agent) {
    return !this.over && !this.said.has(agent) && !this.out.has(agent);
  }

  /** What to remember, in case CrewDraft is closed in the middle. */
  saved() {
    return { task: this.task.id, agent: this.agent.id, copies: this.sides.map((a) => a.copy && { ...a.copy, title: a.title }), reserved: this.rival.reserved ?? 0 };
  }

  async begin() {
    const { engine, agent, rival, task } = this;
    const now = engine.tasks.find((t) => t.id === task.id);
    engine.agents.push(rival);
    const stop = new AbortController();
    const { cap } = engine.planTurn(agent, now);
    engine.mark(task.id, 'doing');
    delete engine.proof[task.id];
    for (const a of this.sides) {
      Object.assign(a, { task: task.id, handover: '', session: null, sessionCost: 0, tries: 0, status: 'working', stop, reserved: cap, startedAt: Date.now(), now: 'making a copy of the project for the duel' });
      engine.log(a, 'task', `${task.id} ${task.title}`);
      engine.log(a, 'you', `Skill duel. You work with ${a.skills.join(', ') || 'no extra skill'}.`);
    }
    engine.changed();
    try {
      for (const a of this.sides) {
        a.copy = await engine.copies.create(`${task.id}${a === rival ? 'b' : 'a'}`, { signal: stop.signal });
        await engine.save();
      }
      await this.dress(rival.copy);
    } catch (error) {
      stop.abort();
      await this.end();
      engine.say(`The duel could not start: ${error.message.split('\n')[0]}`);
      return false;
    }
    for (const a of this.sides) Object.assign(a, { status: 'idle', stop: null, reserved: 0, now: '' });
    if (stop.signal.aborted || engine.closed) {
      await this.end();
      if (!engine.closed) engine.say('The duel was stopped before it began. Nothing was used.');
      return false;
    }
    const prompt = engine.taskText(now);
    await Promise.all(this.sides.map((a) => engine.run(a, prompt)));
    return true;
  }

  /** Gives the second copy its other skill. That is where its work begins, so it is not part of what it changed. */
  async dress(copy) {
    const { engine, agent, give, drop } = this;
    for (const name of drop) {
      const problem = await takeSkill(copy.dir, agent.id, name);
      if (problem) throw new Error(problem);
    }
    if (give) {
      const problem = await giveSkill(copy.dir, agent.id, give);
      if (problem) throw new Error(problem);
    }
    copy.base = await engine.copies.snapshot(copy);
    copy.extras = [...(copy.extras ?? []), ...(await engine.copies.ignored(copy))];
    const has = await skillsOf(copy.dir, agent.id);
    if (JSON.stringify([...has].sort()) !== JSON.stringify([...this.rival.skills].sort())) throw new Error('the other skill could not be put in.');
  }

  /** One side says it is done. */
  async finished(agent, text) {
    this.said.set(agent, text);
    this.engine.log(agent, 'done', text);
    Object.assign(agent, { status: 'idle', ask: null });
    await this.next(agent);
  }

  /** You drop one side. The other one goes on, and wins when it finishes. */
  async giveUp(agent) {
    const { engine } = this;
    if (this.over) {
      await this.end();
      engine.say('The duel is over and neither was kept. Press v to look at both or bring one back.');
    } else {
      engine.log(agent, 'you', 'Out of the duel.');
      this.out.add(agent);
      Object.assign(agent, { status: 'idle', ask: null, session: null });
      await this.shelve(agent);
      await this.next(agent);
    }
    await engine.save();
    engine.changed();
    await engine.next();
    return true;
  }

  async next(agent) {
    const { engine } = this;
    if (this.over) return;
    if (this.sides.every((a) => this.out.has(a))) {
      await this.end();
      return engine.say(`Both are out, so ${this.task.id} is back on the list.`);
    }
    const other = this.sides.find((a) => this.building(a));
    if (other) return engine.say(`${agent.title} ${this.out.has(agent) ? 'is out' : 'is finished'}. The duel ends when ${other.title} is too.`);
    if (!engine.closed) await this.judge();
  }

  // ---- who won

  async judge() {
    const { engine } = this;
    this.over = true;
    const alive = this.sides.filter((a) => !this.out.has(a));
    const stop = new AbortController();
    for (const a of alive) Object.assign(a, { status: 'working', stop, reserved: 0, startedAt: Date.now(), now: 'waits to be compared' });
    engine.changed();
    let result = { winner: 0, why: 'the other one gave up' };
    this.results = null;
    try {
      if (alive.length > 1) {
        this.results = [];
        for (const a of alive) this.results.push(await this.measure(a, stop.signal));
        result = stop.signal.aborted ? { winner: null, why: 'the comparison was stopped' } : compareSides(this.results, engine.meterOf(this.agent).show);
      }
    } catch (error) {
      result = { winner: null, why: `they could not be compared: ${error.message.split('\n')[0]}` };
    }
    for (const a of alive) Object.assign(a, { status: 'idle', stop: null, now: '' });
    if (engine.closed) return;
    if (result.winner !== null) return this.crown(alive[result.winner], result.why);
    this.why = result.why;
    const text = `${this.agent.title} and ${this.rival.title} are both finished, but ${result.why}. Press d to look at both and choose. Your project was not touched yet.`;
    engine.log(this.agent, 'ask', text);
    Object.assign(this.agent, { status: 'waiting', ask: { kind: 'pick', text }, askedAt: Date.now() });
    engine.askedAt = Date.now();
    engine.mark(this.task.id, 'stuck');
  }

  /** Runs your checks and the app test in the copy of one side. */
  async measure(agent, signal) {
    const { engine } = this;
    const { copy } = agent;
    const got = { title: agent.title, skills: agent.skills, checks: [], passed: 0, bugs: null, found: [], used: used(engine, agent), files: [] };
    const step = (now) => {
      agent.now = now;
      engine.changed();
    };
    const work = await engine.copies.snapshot(copy);
    got.files = await engine.history.files(copy.base, work);
    got.to = work;
    got.from = copy.base;
    for (const { command, means } of engine.checks) {
      if (signal.aborted) return got;
      // The agent changed what this runs. You have not seen it, so it does not run here.
      if (meaning(copy.dir, command) !== means) {
        engine.log(agent, 'text', `${command} was not run for the duel, because this work changes what it does.`);
        continue;
      }
      step(`CrewDraft runs ${command}`);
      const result = await engine.check(command, { cwd: copy.dir, signal });
      got.checks.push({ command, ok: result.ok });
      if (result.ok) got.passed++;
      engine.log(agent, result.ok ? 'passed' : 'failed', describeCheck(result));
    }
    if (engine.app && !signal.aborted && meaning(copy.dir, engine.app.command) === engine.app.means) {
      const test = await engine.tryApp({ command: engine.app.command }, { dir: copy.dir, out: engine.testsPlace('duel'), signal, time: TEST_TIME, onStep: (now) => step(`the app test ${now}`) });
      if (test.findings.length || !test.problem) {
        got.bugs = test.findings.some((f) => f.kind === 'start') ? DEAD : test.findings.length;
        got.found = test.findings.map((f) => f.title);
        engine.log(agent, got.bugs ? 'failed' : 'passed', got.bugs ? `the app test found: ${got.found.join('; ')}` : 'the app test found nothing broken');
      }
    }
    // What a check or the app wrote down is not the work of the agent.
    const after = await engine.copies.snapshot(copy);
    if (after !== work) await engine.history.apply(after, work, { at: copy });
    return got;
  }

  /** You choose, because there was nothing to measure. */
  async choose(agent) {
    if (!this.over || this.agent.ask?.kind !== 'pick' || !this.has(agent)) return false;
    const { engine } = this;
    this.agent.ask = null;
    await this.crown(agent, 'you chose it');
    await engine.save();
    engine.changed();
    await engine.next();
    return true;
  }

  /** The winner's work goes the way of every finished task: checked again with the newest project, then brought in. */
  async crown(winner, why) {
    const { engine, agent, rival, give, drop } = this;
    const loser = winner === agent ? rival : agent;
    const text = this.said.get(winner);
    const name = (a) => a.skills.join(', ') || 'no extra skill';
    const row = { task: this.task.id, about: this.task.title, sides: this.sides.map((a, i) => ({ title: a.title, skills: a.skills, ...(this.results?.[i] && { passed: this.results[i].passed, checks: this.results[i].checks.length, bugs: this.results[i].bugs, used: this.results[i].used }) })), winner: this.sides.indexOf(winner), why, at: Date.now() };
    await this.shelve(loser);
    const spent = engine.workOf(agent);
    const extra = engine.workOf(rival);
    // Both were paid for by the same agent. Only the winner's work counts for the skills.
    Object.assign(agent, { cost: agent.cost + rival.cost, tokens: agent.tokens + rival.tokens, turns: agent.turns + rival.turns });
    for (const [id, u] of Object.entries(rival.usage)) agent.usage[id] = agent.usage[id] ? mergeUsage(agent.usage[id], u) : u;
    if (winner === rival) {
      Object.assign(agent, { copy: rival.copy, session: rival.session, sessionCost: rival.sessionCost, routed: rival.routed, usedModel: rival.usedModel, usedEffort: rival.usedEffort, files: rival.files, allow: rival.allow });
      rival.copy = null;
      agent.feed.push(...rival.feed.slice(-20));
      agent.since = spent;
    } else agent.since = (agent.sinceDuel ?? 0) + extra;
    // Busy from here on, so that nothing else starts with it before its work is in the project.
    Object.assign(agent, { status: 'working', ask: null, startedAt: Date.now() });
    this.remove();
    engine.duels = [...engine.duels, row].slice(-KEEP);
    if (winner === rival) {
      for (const skill of drop) await this.settleSkill(await engine.swap(agent, { name: skill }, false));
      if (give) await this.settleSkill(await engine.swap(agent, give, true));
    }
    engine.log(agent, 'you', `The duel is over. ${winner.title} won with ${name(winner)}, because ${why}.`);
    engine.say(`${winner.title} won the duel with ${name(winner)}: ${why}. The other result is under v.`);
    await engine.settle(agent, { kind: 'done', text });
  }

  settleSkill(problem) {
    if (problem) this.engine.log(this.agent, 'failed', `The skill could not be changed: ${problem}`);
  }

  /** Puts the work of one side into the list of changes and removes its copy. */
  async shelve(agent) {
    const { engine } = this;
    const { copy } = agent;
    if (!copy) return;
    agent.copy = null;
    await putAside(engine, copy, { id: this.agent.id, title: agent.title, task: this.task.id });
  }

  /** Ends it without a winner. The task goes back on the list. */
  async end() {
    const { engine, agent, rival } = this;
    for (const a of this.sides) await this.shelve(a);
    Object.assign(agent, { cost: agent.cost + rival.cost, tokens: agent.tokens + rival.tokens, turns: agent.turns + rival.turns });
    for (const [id, u] of Object.entries(rival.usage)) agent.usage[id] = agent.usage[id] ? mergeUsage(agent.usage[id], u) : u;
    this.remove();
    Object.assign(agent, { status: 'idle', task: null, ask: null, session: null, sessionCost: 0, handover: '', stop: null, reserved: 0, now: '' });
    engine.mark(this.task.id, 'todo');
    await engine.save();
    engine.changed();
  }

  remove() {
    const { engine, rival } = this;
    engine.agents = engine.agents.filter((a) => a !== rival);
    engine.duel = null;
    delete this.agent.usedBefore;
    delete this.agent.sinceDuel;
  }

  /** CrewDraft was closed during a duel. What both made is kept, and the task starts over. */
  static async cutOff(engine, saved) {
    const agent = engine.agent(saved.agent);
    if (!agent || !engine.copies) return;
    if (saved.reserved > 0) engine.guess(agent, saved.reserved);
    for (const copy of saved.copies ?? []) if (copy?.dir) await putAside(engine, copy, { id: agent.id, title: copy.title ?? agent.title, task: saved.task });
    Object.assign(agent, { status: 'idle', task: null, ask: null, session: null, sessionCost: 0, handover: '', copy: null });
    engine.mark(saved.task, 'todo');
    engine.log(agent, 'text', `The skill duel for ${saved.task} was cut off, because CrewDraft closed. What both made is under v, and ${saved.task} is back on the list.`);
    engine.say(`The skill duel for ${saved.task} was cut off when CrewDraft closed. Press v for what both made.`);
  }
}

async function putAside(engine, copy, who) {
  if (existsSync(copy.dir)) {
    let work;
    try {
      work = await engine.copies.changes(copy);
    } catch {
      // It cannot be read, so it is not thrown away either.
      engine.say(`${who.title}'s work could not be read. It is still in ${copy.dir}`);
      return;
    }
    if (work) engine.record(who, { ...work, undone: true });
  }
  await engine.tidy(copy);
}
