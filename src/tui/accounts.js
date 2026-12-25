// Get the tools ready: install them when they are missing, then sign in or add
// a key. Each one does that its own way, and we never see it.
import { signIn } from '../crew/session.js';
import { HARNESSES } from '../harness/index.js';
import { hasGit, installGit, installHarness } from '../setup.js';
import { drawKeys } from './app.js';
import { spin } from './art.js';
import { wrap } from './canvas.js';
import { C } from './colour.js';
import { drawWindows } from './usage.js';

const IDS = Object.keys(HARNESSES);

export class Accounts {
  /** Everything that touches the computer can be replaced in tests. */
  constructor({ at = 0, first = false, look = (id) => HARNESSES[id].look(), connect = signIn, install = installHarness, git = hasGit, addGit = installGit, onChange = () => {} } = {}) {
    Object.assign(this, { at, first, look, connect, install, git, addGit, onChange, known: {}, busy: false, note: '', noGit: !git() });
  }

  opened() {
    for (const id of IDS) this.check(id);
  }

  async check(id) {
    this.known[id] = null;
    const found = await Promise.resolve(this.look(id)).catch(() => ({ installed: true, signedIn: null, windows: [], models: [] }));
    this.known[id] = found;
    // Start on the one that is closest to ready.
    if (IDS.every((i) => this.known[i]) && !this.moved) {
      const next = IDS.findIndex((i) => this.known[i].installed && this.known[i].signedIn === false);
      this.at = next >= 0 ? next : Math.max(0, IDS.findIndex((i) => !this.known[i].installed));
    }
    this.app.redraw();
  }

  get id() {
    return IDS[this.at];
  }

  moving() {
    return IDS.some((id) => !this.known[id]);
  }

  async key(key) {
    if (this.busy) return;
    this.note = '';
    if (key.name === 'up' || key.name === 'down') {
      this.moved = true;
      this.at = (this.at + (key.name === 'up' ? IDS.length - 1 : 1)) % IDS.length;
      return;
    }
    if (['esc', 'q', ' '].includes(key.name)) return this.close(this.known);
    if (key.name === 'r') return (this.noGit = !this.git()), this.opened();
    if (key.name === 'g' && this.noGit) {
      this.note = (await this.lend(() => this.addGit())) ?? '';
      this.noGit = !this.git();
      return this.app.redraw();
    }
    if (key.name !== 'enter') return;
    const { id } = this;
    const found = this.known[id];
    if (!found) return;
    // OpenCode can have as many keys as you like.
    const more = HARNESSES[id].plans === false;
    if (found.signedIn && !more) return this.close(this.known);
    this.moved = true; // Stay on this one until it is ready.
    if (!found.installed) {
      const problem = await this.lend(() => this.install(id));
      if (!problem) await this.check(id);
      if (problem || !this.known[id].installed) {
        this.note = problem ?? `${HARNESSES[id].title} is still missing. ${HARNESSES[id].install}`;
        return this.app.redraw();
      }
      if (this.known[id].signedIn) return this.ready(id);
    }
    const before = this.known[id].models.length;
    // Straight on to the sign-in, also right after installing.
    const problem = await this.lend(() => this.connect(id));
    if (problem) this.note = problem;
    await this.check(id);
    if (more && !problem) this.note = this.known[id].models.length > before ? `${this.known[id].models.length - before} new models. Choose them with x in the control room.` : 'Nothing new was added.';
    if (this.known[id].signedIn) this.ready(id);
    else if (!problem) this.note = `${HARNESSES[id].title} is still not connected. Press Enter to try again.`;
  }

  ready(id) {
    this.moved = false;
    this.onChange(id);
    this.app.redraw();
  }

  async lend(job) {
    this.busy = true;
    try {
      return await this.app.term.lend(job);
    } finally {
      this.busy = false;
    }
  }

  draw(canvas, { t }) {
    const { width: W, height: H } = canvas;
    const w = Math.min(74, W - 4);
    const x = Math.floor((W - w) / 2);
    const gap = H >= 22 ? 4 : 3;
    let y = Math.max(0, Math.floor((H - 6 - gap * IDS.length) / 2));
    canvas.text(x, y, this.first ? 'Connect your accounts' : 'Accounts', { fg: C.amber, bold: true });
    canvas.text(x, y + 1, 'One is enough. No plan? OpenCode has free models and takes any key.', { fg: C.grey }, w);
    y += 3;
    IDS.forEach((id, i) => {
      const { title } = HARNESSES[id];
      const found = this.known[id];
      const chosen = i === this.at;
      const [mark, word, fg] = !found ? [spin(t), 'checking', C.grey] : !found.installed ? ['○', 'not installed', C.coral] : found.signedIn ? ['●', HARNESSES[id].plans === false ? 'ready' : 'connected', C.pitch] : found.signedIn === false ? ['○', 'not connected', C.coral] : ['○', 'could not check', C.amber];
      if (chosen) canvas.fill(x - 1, y, w + 1, 1, C.night);
      const bg = chosen ? C.night : undefined;
      canvas.text(x - 1, y, chosen ? '▌' : ' ', { fg: C.amber, bg });
      canvas.text(x + 1, y, mark, { fg, bg, bold: true });
      canvas.text(x + 3, y, title, { fg: C.chalk, bg, bold: true });
      canvas.text(x + 17, y, word + (found?.plan ? `, ${found.plan} plan` : ''), { fg, bg }, w - 17);
      if (found && found.installed && found.signedIn !== false) drawWindows(canvas, x + 3, y + 1, found, x + w);
      else if (found && !found.installed) canvas.text(x + 3, y + 1, HARNESSES[id].plans === false ? 'For free models, NVIDIA, OpenRouter, Ollama and more. Enter installs it.' : 'Press Enter to install it with npm and sign in.', { fg: C.grey }, w - 3);
      else if (found) canvas.text(x + 3, y + 1, 'Press Enter to sign in. It opens in your browser.', { fg: C.grey }, w - 3);
      this.app.area?.(x - 1, y, w, 1, () => {
        this.at = i;
        this.key({ name: 'enter' });
      });
      y += gap;
    });
    if (this.noGit) canvas.text(x, y++, 'Git is missing. CrewDraft needs it to fetch skills. Press g to install it.', { fg: C.coral }, w);
    if (this.note) wrap(this.note, w).slice(0, 2).forEach((text, i) => canvas.text(x, y + i, text, { fg: C.amber }));
    else canvas.text(x, y, 'CrewDraft never sees your passwords or keys.', { fg: C.mist }, w);
    const found = this.known[this.id];
    const any = IDS.some((id) => this.known[id]?.signedIn);
    drawKeys(canvas, H - 1, [found && (!found.signedIn || HARNESSES[this.id].plans === false) && ['Enter', found.signedIn ? 'add a key' : `${found.installed ? 'connect' : 'install'} ${HARNESSES[this.id].title}`], this.noGit && ['g', 'install Git'], ['↑↓', 'choose'], ['r', 'check again'], ['Esc', any ? 'continue' : this.first ? 'later' : 'back']], 1, this.app);
  }
}
