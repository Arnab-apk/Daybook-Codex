// The skill duel on screen: first who plays against whom and what it can cost,
// and at the end both results side by side.
import { Duel } from '../crew/duel.js';
import { checkSkill } from '../safety.js';
import { loadCatalog } from '../scout.js';
import { fetchSkill } from '../skills.js';
import { drawKeys } from './app.js';
import { spin } from './art.js';
import { wrap } from './canvas.js';
import { Changes } from './changes.js';
import { C, kitFor } from './colour.js';
import { League } from './league.js';

const names = (skills) => skills.join(', ') || 'no extra skill';

export class DuelScreen {
  /** Everything that needs a network can be replaced in tests. */
  constructor(engine, { task, catalog = loadCatalog, fetch = fetchSkill, check = checkSkill } = {}) {
    Object.assign(this, { engine, id: task, catalog, fetch, check, at: 0, busy: '', note: '', whole: true });
    const { duel } = engine;
    // Behind a screen of its own, so that a finished duel stays readable here.
    if (!duel && task) {
      this.agent = engine.agent(engine.tasks.find((t) => t.id === task).owner);
      this.league = new League(engine, { agent: this.agent.id });
    }
  }

  get careful() {
    return !this.engine.duel;
  }

  opened() {
    this.redraw = () => this.app.redraw();
    this.engine.on('change', this.redraw);
    this.catalog().then((pool) => {
      this.pool = pool;
      if (this.league) this.league.pool = pool;
      this.app.redraw();
    }, () => {});
  }

  closed() {
    this.engine.off('change', this.redraw);
  }

  moving() {
    return Boolean(this.busy || this.engine.working.length);
  }

  /** What the second agent could use instead, best match first. */
  get rows() {
    if (!this.league) return [];
    const mine = this.agent.skills;
    const need = (name) => this.league.known(name)?.covers?.[0];
    const others = this.league.rows.filter((r) => !r.on).slice(0, 12).map((r) => {
      const skill = r.c?.skill ?? r.skill;
      // It takes the place of the one that does the same job.
      const drop = mine.filter((name) => need(name) && need(name) === skill.covers?.[0]);
      return { ...r, skill, drop, about: r.about };
    });
    const plain = mine.length ? [{ name: 'no extra skill', plain: true, drop: [...mine], from: 'plain', about: 'The same agent without its skills. This shows whether they are worth their tokens.' }] : [];
    return [...others, ...plain];
  }

  other(row) {
    const kept = this.agent.skills.filter((s) => !row.drop.includes(s));
    return row.plain ? kept : [...kept, row.name];
  }

  async start(row) {
    const { engine, id } = this;
    if (!row || this.busy) return;
    if (!this.whole) return void (this.note = 'Make the window bigger to read all of it first.');
    const no = engine.noDuel(id);
    if (no) return void (this.note = no);
    let give = null;
    if (!row.plain) {
      this.busy = `Checking ${row.name}`;
      this.app.redraw();
      try {
        const { skill } = row;
        const files = row.c?.files ?? (await this.fetch(skill));
        const safety = row.c?.safety ?? (await this.check(files, { trusted: !skill.added, reviewed: skill.reviewed }));
        if (!safety.ok) throw new Error(`Not safe: ${safety.findings.find((f) => f.level === 'block').message}`);
        give = { name: skill.name, repo: skill.repo, path: skill.path, commit: skill.commit, sha256: skill.sha256, need: skill.covers[0], files };
      } catch (error) {
        Object.assign(this, { busy: '', note: error.message.split('\n')[0] });
        return this.app.redraw();
      }
      this.busy = '';
      // You went back while it was still checking, so you do not want it any more.
      if (this.app.view !== this) return;
    }
    engine.startDuel(id, { give, drop: row.drop });
    this.close();
  }

  key(key) {
    const { engine } = this;
    this.note = '';
    if (['esc', 'q', 'd'].includes(key.name)) return this.close();
    if (engine.duel) {
      const { duel } = engine;
      if (duel.agent.ask?.kind !== 'pick') return;
      if (key.name === '1' || key.name === '2') {
        duel.choose(duel.sides[Number(key.name) - 1]);
        return this.close();
      }
      if (key.name === 'v') this.look();
      return;
    }
    const { rows } = this;
    switch (key.name) {
      case 'up': case 'wheel-up': this.at = Math.max(0, this.at - 1); break;
      case 'down': case 'wheel-down': this.at = Math.min(Math.max(0, rows.length - 1), this.at + 1); break;
      case 'enter': case 'y': this.start(rows[Math.min(this.at, rows.length - 1)]); break;
      default:
    }
  }

  /** Both results in the screen that you know from v, only to read. */
  look() {
    const { engine } = this;
    const { duel } = engine;
    const changes = duel.sides.map((a, i) => ({ agent: a.id, title: a.title, task: duel.task.id, about: names(a.skills), ...duel.results?.[i] && { from: duel.results[i].from, to: duel.results[i].to, files: duel.results[i].files } })).filter((c) => c.files?.length);
    if (!changes.length) return void (this.note = 'Neither of them changed a file.');
    this.app.open(new Changes({ changes, history: engine.history }, { agent: duel.agent.id, look: true }));
  }

  draw(canvas, frame) {
    canvas.text(3, 1, 'Skill duel', { fg: C.amber, bold: true });
    if (this.engine.duel) this.both(canvas, frame);
    else if (this.agent && this.engine.agents.includes(this.agent)) this.setup(canvas, frame);
    if (this.note) canvas.text(3, canvas.height - 2, this.note, { fg: C.coral }, canvas.width - 5);
  }

  setup(canvas, { t }) {
    const { width: W, height: H } = canvas;
    const { engine, agent, rows, id } = this;
    const task = engine.tasks.find((k) => k.id === id);
    if (!task) return this.close();
    const w = Math.min(96, W - 5);
    canvas.text(15, 1, `${id} ${task.title}`, { fg: C.chalk }, W - 17);
    let y = 3;
    for (const line of wrap(`Two agents build this task, each in its own copy of the project. The better result goes into your project, and its skill stays with ${agent.title}.`, w)) canvas.text(3, y++, line, { fg: C.grey });
    y++;
    const at = Math.min(this.at, Math.max(0, rows.length - 1));
    const row = rows[at];
    const colour = kitFor(agent.id).shirt;
    const x = 5 + Math.max(agent.title.length + 2, 8);
    canvas.text(3, y, agent.title, { fg: colour, bold: true });
    canvas.text(x, y++, names(agent.skills), { fg: C.chalk }, W - x - 2);
    if (row) {
      canvas.text(3, y, `${agent.title} B`, { fg: C.sky, bold: true });
      canvas.text(x, y++, names(this.other(row)), { fg: C.chalk }, W - x - 2);
    }
    y++;
    const { each, total } = Duel.cost(engine, agent, task);
    const judge = [engine.checks.length && 'your checks', engine.app && 'the app test'].filter(Boolean).join(', then ');
    const foot = [
      [`It can use up to ${total}: one turn of up to ${each} for each, where this task usually takes one. Answers and repairs come on top, as always.`, C.amber],
      [judge ? `What decides: ${judge}, then the lower use.` : 'There are no checks and no app test yet, so you look at both and choose. Set a check with k, or the app test with b.', C.grey],
      ['One duel is one try and not proof: luck plays a part too.', C.mist],
    ].flatMap(([text, fg]) => wrap(text, w).map((line) => [line, fg]));
    const about = row?.about ? wrap(row.about, w).slice(0, 2) : [];
    const room = Math.max(1, H - y - foot.length - about.length - 5);
    canvas.text(3, y++, 'SECOND AGENT USES', { fg: C.mist, bold: true });
    if (!rows.length) canvas.text(5, y++, this.pool ? `No other skill for ${agent.title} is known. Press Esc, then w, to find one online.` : 'Looking', { fg: C.grey }, W - 7);
    const from = Math.max(0, Math.min(at - Math.floor(room / 2), rows.length - room));
    rows.slice(from, from + room).forEach((r, i) => {
      const here = from + i === at;
      const bg = here ? C.night : undefined;
      if (here) canvas.fill(2, y, w, 1, C.night);
      canvas.text(1, y, here ? '▌' : ' ', { fg: C.amber });
      const end = canvas.text(3, y, r.name, { fg: here ? C.chalk : C.grey, bg, bold: here }, Math.floor(w * 0.6));
      canvas.text(end + 2, y, r.from ?? '', { fg: C.mist, bg }, W - end - 3);
      this.app?.area?.(1, y, w, 1, () => (this.at = from + i));
      y++;
    });
    y++;
    for (const line of about) canvas.text(3, y++, line, { fg: C.chalk });
    // What it can cost has to be on the screen, or Enter stays off.
    this.whole = y + foot.length <= H - 1;
    for (const [line, fg] of foot) if (y < H - 2) canvas.text(3, y++, line, { fg }, W - 4);
    if (this.busy) canvas.text(3, H - 2, `${spin(t)} ${this.busy}`, { fg: C.sky }, W - 5);
    drawKeys(canvas, H - 1, [row && ['Enter', `start the duel, up to ${total}`], rows.length > 1 && ['↑↓', 'choose the skill'], ['Esc', 'back']], 1, this.app);
  }

  both(canvas, { t }) {
    const { width: W, height: H } = canvas;
    const { engine } = this;
    const { duel } = engine;
    canvas.text(15, 1, `${duel.task.id} ${duel.task.title}`, { fg: C.chalk }, W - 17);
    const half = Math.floor((W - 6) / 2);
    const { show, unit } = engine.meterOf(duel.agent);
    const pick = duel.agent.ask?.kind === 'pick';
    duel.sides.forEach((a, i) => {
      const x = 3 + i * (half + 2);
      let y = 3;
      canvas.text(x, y++, `${pick ? `${i + 1}  ` : ''}${a.title}`, { fg: i ? C.sky : kitFor(a.id).shirt, bold: true }, half);
      for (const line of wrap(names(a.skills), half).slice(0, 2)) canvas.text(x, y++, line, { fg: C.chalk });
      y++;
      const r = duel.results?.[i];
      const state = duel.out.has(a) ? 'out of the duel' : a.status === 'working' ? `${spin(t)} ${a.now || 'thinking'}` : a.ask && !pick ? 'needs you' : 'finished';
      canvas.text(x, y++, state, { fg: a.status === 'working' ? C.amber : a.ask && !pick ? C.coral : C.grey }, half);
      if (!r) return;
      const lines = [
        r.checks.length ? [`${r.passed} of ${r.checks.length} checks passed`, r.passed === r.checks.length ? C.pitch : C.coral] : ['no checks', C.mist],
        r.bugs === null ? ['no app test', C.mist] : r.found.length ? [`app test: ${r.found.length} broken`, C.coral] : ['app test: nothing broken', C.pitch],
        [`used ${show(r.used)}${unit}`, C.grey],
        [`${r.files.length} ${r.files.length === 1 ? 'file' : 'files'} changed`, C.grey],
        ...r.files.slice(0, Math.max(0, H - y - 8)).map((f) => [`  ${f.path} +${f.add} −${f.del}`, C.mist]),
      ];
      for (const [text, fg] of lines) canvas.text(x, y++, text, { fg }, half);
    });
    if (pick) canvas.text(3, H - 2, this.note ? '' : `Which one do you want in your project? ${duel.why[0].toUpperCase()}${duel.why.slice(1)}.`, { fg: C.amber }, W - 5);
    drawKeys(canvas, H - 1, [pick && ['1', `keep ${duel.agent.title}`], pick && ['2', `keep ${duel.rival.title}`], pick && ['v', 'read both'], ['Esc', 'back']], 1, this.app);
  }
}
