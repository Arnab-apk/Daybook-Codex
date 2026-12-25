// Who runs an agent: Claude Code or Codex, and which model.
import { HARNESSES, modelName } from '../harness/index.js';
import { drawKeys } from './app.js';
import { C, kitFor } from './colour.js';
import { drawWindows } from './usage.js';

const IDS = Object.keys(HARNESSES);

export class Runner {
  constructor(engine, agent) {
    Object.assign(this, { engine, agent, harness: agent.harness, picked: agent.model });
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
    return IDS.some((id) => this.engine.limits[id]?.looking);
  }

  get limits() {
    return this.engine.limits[this.harness];
  }

  /** The harness's own default comes first, then what it offers. */
  get models() {
    const list = this.limits?.models ?? [];
    const usual = list.find((m) => m.id === 'default' || m.normal);
    const rest = list.filter((m) => m.id !== 'default');
    const all = [{ id: null, title: 'Default', about: usual ? `${modelName(usual.name)}, what ${HARNESSES[this.harness].title} picks itself` : `What ${HARNESSES[this.harness].title} picks itself` }, ...rest.map((m) => ({ ...m, title: this.harness === 'codex' ? modelName(m.name) : m.title }))];
    if (this.picked && !all.some((m) => m.id === this.picked)) all.push({ id: this.picked, title: modelName(this.picked), about: 'chosen before' });
    return all;
  }

  choose(harness) {
    this.harness = harness;
    this.picked = harness === this.agent.harness ? this.agent.model : null;
  }

  key(key) {
    const { models } = this;
    const at = Math.max(0, models.findIndex((m) => m.id === this.picked));
    switch (key.name) {
      case 'esc': case 'q': return this.close(null);
      case 'left': case 'right': case 'tab': return this.choose(IDS[(IDS.indexOf(this.harness) + 1) % IDS.length]);
      case 'up': case 'wheel-up': this.picked = models[Math.max(0, at - 1)].id; break;
      case 'down': case 'wheel-down': this.picked = models[Math.min(models.length - 1, at + 1)].id; break;
      case 'c': return this.close({ connect: this.harness });
      case 'enter': case 'A': {
        const choice = { harness: this.harness, model: this.picked };
        if (this.limits?.installed === false) return;
        return this.close({ ...choice, everyone: key.name === 'A' });
      }
      default:
    }
  }

  draw(canvas) {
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
    canvas.text(x, y++, 'MODEL', { fg: C.mist, bold: true });
    const { models } = this;
    const at = Math.max(0, models.findIndex((m) => m.id === this.picked));
    const room = Math.max(1, H - y - 3);
    const from = Math.max(0, Math.min(at - Math.floor(room / 2), models.length - room));
    models.slice(from, from + room).forEach((m, i) => {
      const chosen = from + i === at;
      if (chosen) canvas.fill(x - 1, y + i, w, 1, C.night);
      const bg = chosen ? C.night : undefined;
      canvas.text(x - 2, y + i, chosen ? '▌' : ' ', { fg: C.amber });
      canvas.text(x, y + i, m.title, { fg: chosen ? C.chalk : C.grey, bg, bold: chosen }, 20);
      canvas.text(x + 21, y + i, m.about ?? '', { fg: chosen ? C.grey : C.mist, bg }, w - 23);
      this.app?.area?.(x - 1, y + i, w, 1, () => (this.picked = m.id));
    });
    const missing = this.limits?.installed === false;
    canvas.text(x, H - 2, missing ? HARNESSES[this.harness].install : this.harness !== this.agent.harness && this.agent.session ? 'It starts a new session and gets a summary of what was done so far.' : '', { fg: missing ? C.coral : C.grey }, w);
    drawKeys(canvas, H - 1, [!missing && ['Enter', `use for ${this.agent.title}`], !missing && ['A', 'use for everyone'], ['Tab', 'Claude or Codex'], ['↑↓', 'model'], this.limits?.signedIn === false && ['c', 'connect'], ['Esc', 'back']], 1, this.app);
  }
}
