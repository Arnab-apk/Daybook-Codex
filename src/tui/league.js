// The skills of the crew as a league table that moves while the crew works,
// and the place to change who has which skill.
import { count } from '../crew/engine.js';
import { settled } from '../crew/board.js';
import { ENOUGH } from '../crew/form.js';
import { cleanWords, goOnline, installsOf, searches } from '../live.js';
import { checkSkill } from '../safety.js';
import { loadCatalog } from '../scout.js';
import { fetchSkill } from '../skills.js';
import { ROLES } from '../draft.js';
import { drawKeys } from './app.js';
import { spin } from './art.js';
import { wrap } from './canvas.js';
import { C, kitFor } from './colour.js';
import { Input } from './input.js';
import { flap } from './scouting.js';

const DOT = { first: ['●', C.pitch], later: ['●', C.amber], lost: ['×', C.coral], open: ['·', C.grey] };

export class League {
  /** Everything that needs a network can be replaced in tests. */
  constructor(engine, { agent = null, online = goOnline, catalog = loadCatalog, fetch = fetchSkill, check = checkSkill } = {}) {
    Object.assign(this, { engine, online, catalog, fetch, check, tab: agent ? engine.agents.findIndex((a) => a.id === agent) : 0, at: 0, input: null, note: null, busy: '', more: [], pool: [], since: 0 });
  }

  opened() {
    this.redraw = () => this.app.redraw();
    this.engine.on('change', this.redraw);
    this.engine.sawNews?.();
    this.catalog().then((pool) => {
      this.pool = pool;
      this.app.redraw();
    }, () => {});
  }

  closed() {
    this.engine.off('change', this.redraw);
    this.hunting?.abort();
  }

  moving() {
    return Boolean(this.input || this.busy) || this.app.clock - this.since < 1;
  }

  /** The lead plans and needs no skills, so its place is the table of everyone. */
  get agent() {
    return this.tab > 0 ? this.engine.agents[Math.min(this.tab, this.engine.agents.length - 1)] : null;
  }

  get rows() {
    const { engine, agent } = this;
    const used = engine.agents.flatMap((a) => a.skills);
    if (!agent) return engine.form.table(used).map((name) => ({ name, on: true, newer: this.newer(name), who: engine.agents.filter((a) => a.skills.includes(name)) }));
    const mine = engine.form.table(agent.skills).map((name) => ({ name, on: true, about: this.known(name)?.why, newer: this.newer(name) }));
    const needs = ROLES[agent.base]?.needs ?? [];
    // What fits the plan comes first, and says which tasks it is about.
    const fits = (engine.news?.fits ?? []).filter((f) => f.agent === agent.id && !agent.skills.includes(f.name));
    const also = (name) => fits.some((f) => f.name === name);
    const bench = this.pool.filter((s) => needs.includes(s.covers[0]) && !agent.skills.includes(s.name) && !also(s.name)).filter((s, i, all) => all.findIndex((x) => x.name === s.name) === i);
    return [
      ...mine,
      ...fits.map((f) => ({ name: f.name, on: false, about: `About ${f.tasks.join(' and ')}: ${f.words.join(', ')}. ${f.skill.why ?? ''}`, from: `fits ${f.tasks.join(', ')}${f.c ? `, new, ${installsOf(f.skill.installs)}` : ''}`, skill: f.skill, c: f.c })),
      ...this.more.filter((c) => c.agent === agent.id && !agent.skills.includes(c.skill.name) && !also(c.skill.name)).map((c) => ({ name: c.skill.name, on: false, about: c.skill.why, from: `online, ${installsOf(c.skill.installs)}`, c })),
      ...bench.map((s) => ({ name: s.name, on: false, about: s.why, from: 'hand-picked', skill: s })),
    ];
  }

  newer(name) {
    return this.engine.news?.newer.find((n) => n.name === name) ?? null;
  }

  /** Puts the newer version of the chosen skill in, for everyone who has it. */
  async update(row) {
    if (!row?.newer || this.busy) return;
    this.busy = 'Putting the newer version in';
    this.app.redraw();
    const problem = await this.engine.renew(row.newer);
    Object.assign(this, { busy: '', since: this.app.clock });
    this.note = problem ? { text: problem, fg: C.coral } : { text: `${row.name} is up to date. It counts from the next task on.`, fg: C.pitch };
    this.app.redraw();
  }

  known(name) {
    return this.engine.news?.fits?.find((f) => f.name === name)?.skill ?? this.more.find((c) => c.skill.name === name)?.skill ?? this.pool.find((s) => s.name === name);
  }

  async toggle(row) {
    const { agent, engine } = this;
    if (!row || !agent || this.busy) return;
    this.busy = row.on ? 'Taking it out' : 'Checking it';
    this.app.redraw();
    let problem;
    try {
      if (row.on) problem = await engine.equip(agent.id, { name: row.name }, false);
      else {
        const skill = row.c?.skill ?? row.skill;
        const files = row.c?.files ?? (await this.fetch(skill));
        const safety = row.c?.safety ?? (await this.check(files, { trusted: !skill.added, reviewed: skill.reviewed }));
        problem = safety.ok ? await engine.equip(agent.id, { name: skill.name, repo: skill.repo, path: skill.path, commit: skill.commit, sha256: skill.sha256, need: skill.covers[0], files }, true) : `Not safe: ${safety.findings.find((f) => f.level === 'block').message}`;
      }
    } catch (error) {
      problem = error.message;
    }
    this.busy = '';
    this.since = this.app.clock;
    this.note = problem ? { text: problem, fg: C.coral } : { text: row.on ? `${agent.title} works without ${row.name} from its next task on.` : `${agent.title} uses ${row.name} from its next task on.`, fg: C.pitch };
    this.app.redraw();
  }

  /** Online, for the chosen agent. From its open tasks when you type nothing, and then only in fixed words. */
  async hunt(words) {
    const { agent, engine } = this;
    if (!agent || this.busy) return;
    const open = engine.tasks.filter((t) => t.owner === agent.id && !settled(t)).map((t) => t.title);
    const list = words ? [{ words }] : searches([agent.title, ...open].join('. '), 2);
    const ask = list.map((q) => q.words);
    if (!ask.length) return void (this.note = { text: 'Nothing special in its tasks. Press / and say what it needs.', fg: C.grey });
    this.busy = `Looking online for ${ask.join(', ')}`;
    const stop = (this.hunting = new AbortController());
    const found = [];
    try {
      for (const q of list) {
        const skip = new Set([...engine.agents.flatMap((a) => a.skills), ...this.more.map((c) => c.skill.name), ...this.pool.map((s) => s.name)]);
        await this.online({ words: q.words, fits: q.fits, need: ROLES[agent.base]?.needs[0] ?? 'api' }, { skip, signal: stop.signal, onSkill: (c) => {
          found.push(c.skill.name);
          this.more.push({ ...c, agent: agent.id });
          this.app.redraw();
        } });
      }
      this.note = found.length ? { text: `Found ${found.length}. Read what it says, then press Space to use it.`, fg: C.pitch } : { text: `Nothing good online for ${ask.join(', ')}.`, fg: C.grey };
    } catch (error) {
      if (stop.signal.aborted) return;
      this.note = { text: `Could not look online: ${error.message}`, fg: C.coral };
    }
    this.busy = '';
    this.app.redraw();
  }

  key(key) {
    if (this.input) {
      if (key.name === 'esc') this.input = null;
      else if (key.name === 'enter') {
        const words = cleanWords(this.input.value);
        this.input = null;
        if (words.length > 1) this.hunt(words);
      } else this.input.key(key);
      return;
    }
    const { rows } = this;
    const tabs = this.engine.agents.length;
    switch (key.name) {
      case 'esc': case 'q': case 'w': return this.close();
      case 'left': case 'back-tab': Object.assign(this, { tab: (this.tab + tabs - 1) % tabs, at: 0, note: null }); break;
      case 'right': case 'tab': Object.assign(this, { tab: (this.tab + 1) % tabs, at: 0, note: null }); break;
      case 'up': case 'wheel-up': this.at = Math.max(0, this.at - 1); break;
      case 'down': case 'wheel-down': this.at = Math.min(Math.max(0, rows.length - 1), this.at + 1); break;
      case ' ': case 'enter': {
        const row = rows[Math.min(this.at, rows.length - 1)];
        // From the table of everyone, go to an agent that has it.
        if (!this.agent && row) Object.assign(this, { tab: this.engine.agents.indexOf(row.who[0]), at: Math.max(0, this.engine.form.table(row.who[0].skills).indexOf(row.name)) });
        else this.toggle(row);
        break;
      }
      case 'o': this.hunt(); break;
      case 'u': this.update(rows[Math.min(this.at, rows.length - 1)]); break;
      case '/': if (this.agent) this.input = new Input({ placeholder: 'what it should be good at, like maps or razorpay', max: 60 }); break;
      default:
    }
  }

  draw(canvas, { t }) {
    const { width: W, height: H } = canvas;
    const { engine, agent, rows } = this;
    canvas.text(2, 0, 'Skills', { fg: C.amber, bold: true });
    let x = 10;
    engine.agents.forEach((a, i) => {
      const on = i === this.tab;
      const word = i ? a.title : 'Everyone';
      if (x + word.length + 3 > W) return;
      const from = x;
      x = canvas.text(x, 0, on ? ` ${word} ` : word, on ? { fg: 0x14161c, bg: i ? kitFor(a.id).shirt : C.amber, bold: true } : { fg: i ? kitFor(a.id).shirt : C.grey }) + 2;
      this.app?.area?.(from, 0, x - from - 1, 1, () => Object.assign(this, { tab: i, at: 0 }));
    });
    const wide = W >= 90;
    const name = Math.min(34, Math.floor(W * 0.36));
    const cols = { form: 8 + name, first: 20 + name, tasks: 32 + name, tokens: 41 + name, who: 53 + name };
    const head = (at, text) => canvas.text(at, 2, text, { fg: C.mist, bold: true }, W - at - 1);
    head(7, 'SKILL');
    head(cols.form, 'FORM');
    head(cols.first, 'FIRST TRY');
    head(cols.tasks, 'TASKS');
    if (wide) head(cols.tokens, 'PER TASK');
    if (wide) head(cols.who, agent ? '' : 'WORKS FOR');
    const at = Math.min(this.at, Math.max(0, rows.length - 1));
    const room = Math.max(1, H - 10);
    const from = Math.max(0, Math.min(at - Math.floor(room / 2), rows.length - room));
    const table = engine.form.table(engine.agents.flatMap((a) => a.skills));
    rows.slice(from, from + room).forEach((row, i) => {
      const y = 3 + i;
      const chosen = from + i === at;
      const bg = chosen ? C.night : undefined;
      if (chosen) canvas.fill(0, y, W, 1, C.night);
      this.app?.area?.(0, y, W, 1, () => (this.at = from + i));
      const s = engine.form.of(row.name);
      const move = engine.form.moves[row.name] ?? 0;
      if (!agent) {
        canvas.text(1, y, String(table.indexOf(row.name) + 1).padStart(2), { fg: C.grey, bg });
        if (move) canvas.text(4, y, `${move > 0 ? '▲' : '▼'}${Math.abs(move)}`, { fg: move > 0 ? C.pitch : C.coral, bg, bold: true });
      } else canvas.text(2, y, row.on ? '●' : '○', { fg: row.on ? C.pitch : C.dusk, bg });
      canvas.text(7, y, this.app.calm ? row.name : flap(row.name, 0.2 + this.app.clock - this.since), { fg: row.on ? C.chalk : C.grey, bg, bold: chosen }, name);
      if (row.newer) canvas.text(5, y, '↑', { fg: row.newer.problem ? C.coral : C.sky, bg, bold: true });
      if (wide && !agent) canvas.text(cols.who, y, row.who.map((a) => a.title).join(', '), { fg: kitFor(row.who[0].id).shirt, bg }, W - cols.who - 1);
      if (!s) return void canvas.text(cols.form, y, row.from ?? (row.on ? 'no task yet' : ''), { fg: C.dusk, bg }, (wide && !agent ? cols.who : W) - cols.form - 1);
      s.last.forEach((mark, k) => canvas.text(cols.form + k, y, DOT[mark][0], { fg: DOT[mark][1], bg, bold: true }));
      canvas.text(cols.first, y, s.checked ? `${s.first} of ${s.checked}` : 'no checks', { fg: s.checked >= ENOUGH ? C.chalk : C.grey, bg });
      canvas.text(cols.tasks, y, String(s.tasks), { fg: C.grey, bg });
      if (wide && s.measured) canvas.text(cols.tokens, y, count(Math.round(s.tokens / s.measured)), { fg: C.grey, bg });
    });
    if (!rows.length) canvas.text(7, 3, agent ? 'It has no skills. Press / to find one online.' : 'This crew uses no extra skills yet. Choose an agent with ← →.', { fg: C.grey }, W - 8);

    const y = H - 6;
    for (let i = 0; i < W; i++) canvas.set(i, y - 1, '─', C.dusk);
    const row = rows[at];
    const about = row && (row.about ?? this.known(row.name)?.why);
    if (about) wrap(about, W - 4).slice(0, 2).forEach((text, i) => canvas.text(2, y + i, text, { fg: C.chalk }));
    const honest = 'Green passed its checks at the first try, amber after a repair, red was dropped or undone, grey had no checks. This is what happened in your projects, not proof. Tryouts are the fair test.';
    if (this.busy) canvas.text(2, y + 2, `${spin(t)} ${this.busy}`, { fg: C.sky }, W - 4);
    else if (row?.newer && !this.note) {
      const { problem, changed, skill, from } = row.newer;
      const text = problem ? `A newer version is out, but it did not pass our check: ${problem}. Keep the one you have.` : `A newer version is out${changed ? `, with ${changed} changed ${changed === 1 ? 'file' : 'files'}` : ''}. It passed our check, and nobody we know has read it. Press u to take it. See what changed: github.com/${skill.repo}/compare/${from.commit.slice(0, 7)}...${skill.commit.slice(0, 7)}`;
      wrap(text, W - 4).slice(0, 3).forEach((line, i) => canvas.text(2, y + 2 + i, line, { fg: problem ? C.coral : C.sky }));
    } else if (this.note) wrap(this.note.text, W - 4).slice(0, 2).forEach((text, i) => canvas.text(2, y + 2 + i, text, { fg: this.note.fg }));
    else wrap(engine.checks.length || !rows.some((r) => engine.form.of(r.name)?.tasks) ? honest : `${honest} Set a check with k, or every task stays grey.`, W - 4).slice(0, about ? 3 : 4).forEach((text, i) => canvas.text(2, y + 2 + i, text, { fg: C.mist }));
    if (this.input) {
      canvas.fill(0, H - 1, W, 1, C.night);
      const end = canvas.text(1, H - 1, 'Find online ›', { fg: C.amber, bg: C.night, bold: true }) + 1;
      return this.input.draw(canvas, end, H - 1, W - end - 1, t);
    }
    drawKeys(canvas, H - 1, [row && ['Space', agent ? (row.on ? 'take it out' : 'use it') : 'go to its agent'], row?.newer && !row.newer.problem && ['u', 'update it'], ['←→', 'agent'], agent && ['o', 'find online for its tasks'], agent && ['/', 'search'], ['Esc', 'back']], 1, this.app);
  }
}
