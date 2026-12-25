// Who runs an agent: which tool, which model, and how hard it thinks. All of
// it is what the tools themselves say they have.
import { pace } from '../crew/speed.js';
import { HARNESSES, modelName, sortLevels } from '../harness/index.js';
import { drawKeys } from './app.js';
import { C, kitFor } from './colour.js';
import { Input } from './input.js';
import { drawWindows } from './usage.js';

const IDS = Object.keys(HARNESSES);

export class Runner {
  constructor(engine, agent) {
    Object.assign(this, { engine, agent, harness: agent.harness, picked: agent.model, effort: agent.effort ?? null, input: null });
    // At a limit, the other one is most likely what you want.
    if (agent.ask?.kind === 'limit' && engine.spare(agent.harness)) this.choose(engine.spare(agent.harness));
  }

  opened() {
    this.redraw = () => this.app.redraw();
    this.engine.on('change', this.redraw);
    this.engine.survey({ only: IDS });
  }

  closed() {
    this.engine.off('change', this.redraw);
  }

  moving() {
    return Boolean(this.input) || IDS.some((id) => this.engine.limits[id]?.looking);
  }

  get limits() {
    return this.engine.limits[this.harness];
  }

  /** The harness's own default comes first, then what it offers. */
  get models() {
    const list = this.limits?.models ?? [];
    const usual = list.find((m) => m.id === 'default' || m.normal);
    const rest = list.filter((m) => m.id !== 'default');
    const words = (this.filter ?? '').toLowerCase().split(/\s+/).filter(Boolean);
    const all = [{ id: null, title: 'Default', about: usual ? `${modelName(usual.name)}, what ${HARNESSES[this.harness].title} picks itself` : `What ${HARNESSES[this.harness].title} picks itself` }, ...rest.map((m) => ({ ...m, title: this.harness === 'codex' ? modelName(m.name) : m.title }))];
    if (this.picked && !all.some((m) => m.id === this.picked)) all.push({ id: this.picked, title: modelName(this.picked), about: 'chosen before' });
    if (!words.length) return all;
    return all.filter((m) => m.id && words.every((w) => `${m.id} ${m.title} ${m.about}`.toLowerCase().includes(w)));
  }

  /** How hard the chosen model can think. Its own levels, plus ours that picks one for each task. */
  get levels() {
    const list = this.limits?.models ?? [];
    const model = list.find((m) => (this.picked ? m.id === this.picked : m.id === 'default' || m.normal));
    const efforts = sortLevels(model?.efforts);
    return efforts.length ? [null, 'auto', ...efforts] : [null];
  }

  speed(model) {
    const { harness } = this;
    const list = this.limits?.models ?? [];
    const name = model.id ? (model.name ?? model.id) : list.find((m) => m.id === 'default' || m.normal)?.name;
    return pace(this.engine.speeds?.of(harness, name) ?? null);
  }

  choose(harness) {
    this.harness = harness;
    const same = harness === this.agent.harness;
    Object.assign(this, { picked: same ? this.agent.model : null, effort: same ? (this.agent.effort ?? null) : null, filter: '' });
  }

  key(key) {
    if (this.input && !['up', 'down', 'enter', 'esc', 'tab'].includes(key.name)) {
      this.input.key(key);
      this.filter = this.input.value;
      if (this.models.length && !this.models.some((m) => m.id === this.picked)) this.pick(this.models[0].id);
      return;
    }
    const { models, levels } = this;
    const at = Math.max(0, models.findIndex((m) => m.id === this.picked));
    const level = Math.max(0, levels.indexOf(this.effort));
    switch (key.name) {
      case 'esc':
        if (this.input || this.filter) return Object.assign(this, { input: null, filter: '' });
        return this.close(null);
      case 'q': return this.close(null);
      case 'tab': return this.choose(IDS[(IDS.indexOf(this.harness) + 1) % IDS.length]);
      case 'back-tab': return this.choose(IDS[(IDS.indexOf(this.harness) + IDS.length - 1) % IDS.length]);
      case 'left': this.effort = levels[Math.max(0, level - 1)]; break;
      case 'right': this.effort = levels[Math.min(levels.length - 1, level + 1)]; break;
      case 'up': case 'wheel-up': if (models.length) this.pick(models[Math.max(0, at - 1)].id); break;
      case 'down': case 'wheel-down': if (models.length) this.pick(models[Math.min(models.length - 1, at + 1)].id); break;
      case '/': this.input = new Input({ placeholder: 'free, nvidia, qwen ...', max: 60 }); break;
      case 'c': return this.close({ connect: this.harness });
      case 'enter': case 'A': {
        if (this.input) return (this.input = null);
        const choice = { harness: this.harness, model: this.picked, effort: levels.includes(this.effort) ? this.effort : null };
        if (this.limits?.installed === false) return;
        return this.close({ ...choice, everyone: key.name === 'A' });
      }
      default:
    }
  }

  pick(id) {
    this.picked = id;
    if (!this.levels.includes(this.effort)) this.effort = null;
  }

  draw(canvas, { t = 0 } = {}) {
    const { width: W, height: H } = canvas;
    const w = Math.min(84, W - 4);
    const x = 3;
    canvas.text(x, 1, 'Who runs ', { fg: C.chalk, bold: true });
    canvas.text(x + 9, 1, `${this.agent.title}?`, { fg: kitFor(this.agent.id).shirt, bold: true });
    let y = 3;
    for (const id of IDS) {
      const chosen = id === this.harness;
      const limits = this.engine.limits[id];
      if (chosen) for (let i = 0; i < 2; i++) canvas.text(x - 2, y + i, '▌', { fg: C.amber });
      canvas.text(x, y, HARNESSES[id].title, { fg: chosen ? C.chalk : C.grey, bold: chosen });
      if (limits?.plan) canvas.text(x, y + 1, `${limits.plan} plan`, { fg: C.mist });
      drawWindows(canvas, x + 15, y, limits, x + w);
      this.app?.area?.(x - 2, y, w, 2, () => this.choose(id));
      y += 3;
    }
    const { models, levels } = this;
    const head = canvas.text(x, y, 'MODEL', { fg: C.mist, bold: true });
    if (this.input) {
      const from = canvas.text(head + 2, y, '/', { fg: C.amber, bold: true });
      this.input.draw(canvas, from, y, 40, t);
    } else if (this.filter) canvas.text(head + 2, y, `/${this.filter}  ${models.length} found`, { fg: C.sky });
    else if (models.length > 8) canvas.text(head + 2, y, `${models.length - 1}, press / to search`, { fg: C.mist });
    y++;
    const at = Math.max(0, models.findIndex((m) => m.id === this.picked));
    const room = Math.max(1, H - y - 6);
    const from = Math.max(0, Math.min(at - Math.floor(room / 2), models.length - room));
    models.slice(from, from + room).forEach((m, i) => {
      const chosen = from + i === at;
      if (chosen) canvas.fill(x - 1, y + i, w, 1, C.night);
      const bg = chosen ? C.night : undefined;
      canvas.text(x - 2, y + i, chosen ? '▌' : ' ', { fg: C.amber });
      canvas.text(x, y + i, m.title, { fg: chosen ? C.chalk : C.grey, bg, bold: chosen }, 20);
      const speed = this.speed(m);
      const end = x + w - (speed ? speed.length + 3 : 2);
      canvas.text(x + 21, y + i, m.about ?? '', { fg: chosen ? C.grey : C.mist, bg }, end - x - 21);
      if (speed) canvas.text(end, y + i, speed, { fg: C.sky, bg });
      this.app?.area?.(x - 1, y + i, w, 1, () => this.pick(m.id));
    });
    if (!models.length) canvas.text(x, y, 'No model fits. Esc clears the search.', { fg: C.grey }, w);
    // What you can turn up or down for this model.
    const row = H - 4;
    let q = canvas.text(x, row, 'QUALITY', { fg: C.mist, bold: true }) + 2;
    for (const level of levels) {
      const on = level === (levels.includes(this.effort) ? this.effort : null);
      const from = q;
      const word = level === null ? 'default' : level;
      q = canvas.text(q, row, on ? ` ${word} ` : word, on ? { fg: 0x14161c, bg: C.amber, bold: true } : { fg: C.grey }) + (on ? 1 : 2);
      this.app?.area?.(from, row, q - from - 1, 1, () => (this.effort = level));
    }
    const about = levels.length === 1 ? (this.limits?.looking ? 'Asking what this model can do.' : 'This model has no levels to choose from.') : this.effort === 'auto' ? (this.engine.checks?.length ? 'Low for easy tasks, high for hard ones, and one up after a failed check.' : 'Low for easy tasks, high for hard ones, one up after a failed check. Set one with k.') : this.effort ? 'Higher thinks longer. It uses more of your limit.' : `What ${HARNESSES[this.harness].title} uses by itself.`;
    canvas.text(x, row + 1, about, { fg: C.grey }, w);
    const missing = this.limits?.installed === false;
    canvas.text(x, H - 2, missing ? HARNESSES[this.harness].install : this.harness !== this.agent.harness && this.agent.session ? 'It starts a new session and gets a summary of what was done so far.' : '', { fg: missing ? C.coral : C.grey }, w);
    drawKeys(canvas, H - 1, [!missing && ['Enter', `use for ${this.agent.title}`], !missing && ['A', 'use for everyone'], ['Tab', 'other tool'], ['↑↓', 'model'], levels.length > 1 && ['←→', 'quality'], (this.limits?.signedIn === false || this.harness === 'opencode') && ['c', this.harness === 'opencode' ? 'add a key' : 'connect'], ['Esc', 'back']], 1, this.app);
  }
}
