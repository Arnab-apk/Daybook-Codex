// Connect Claude Code and Codex. Each one signs in its own way, in the browser.
import { signIn } from '../crew/session.js';
import { HARNESSES } from '../harness/index.js';
import { drawKeys } from './app.js';
import { spin } from './art.js';
import { C } from './colour.js';
import { drawWindows } from './usage.js';

const IDS = Object.keys(HARNESSES);

export class Accounts {
  /** look and connect can be replaced in tests. */
  constructor({ at = 0, first = false, look = (id) => HARNESSES[id].look(), connect = signIn, onChange = () => {} } = {}) {
    Object.assign(this, { at, first, look, connect, onChange, known: {}, busy: false, note: '' });
  }

  opened() {
    for (const id of IDS) this.check(id);
  }

  async check(id) {
    this.known[id] = null;
    const found = await Promise.resolve(this.look(id)).catch(() => ({ installed: true, signedIn: null, windows: [], models: [] }));
    this.known[id] = found;
    // Start on one that still needs you.
    if (IDS.every((i) => this.known[i]) && !this.moved) this.at = Math.max(0, IDS.findIndex((i) => this.known[i].installed && this.known[i].signedIn === false));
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
      this.at = (this.at + 1) % IDS.length;
      return;
    }
    if (['esc', 'q', ' '].includes(key.name)) return this.close(this.known);
    if (key.name === 'r') return this.opened();
    if (key.name !== 'enter') return;
    const { id } = this;
    const found = this.known[id];
    if (!found) return;
    const { title, install } = HARNESSES[id];
    if (!found.installed) return void (this.note = `${title}: ${install}`);
    if (found.signedIn) return this.close(this.known);
    this.busy = true;
    const problem = await this.app.term.lend(() => this.connect(id));
    this.busy = false;
    this.moved = false;
    if (problem) this.note = problem;
    await this.check(id);
    if (this.known[id].signedIn) this.onChange(id);
    else if (!problem) this.note = `${title} is still not connected. Press Enter to try again.`;
  }

  draw(canvas, { t }) {
    const { width: W, height: H } = canvas;
    const w = Math.min(74, W - 4);
    const x = Math.floor((W - w) / 2);
    let y = Math.max(1, Math.floor((H - 15) / 2));
    canvas.text(x, y, this.first ? 'Connect your accounts' : 'Accounts', { fg: C.amber, bold: true });
    canvas.text(x, y + 1, 'CrewDraft works with the plans you already have. One is enough.', { fg: C.grey }, w);
    y += 3;
    IDS.forEach((id, i) => {
      const { title, install } = HARNESSES[id];
      const found = this.known[id];
      const chosen = i === this.at;
      const [mark, word, fg] = !found ? [spin(t), 'checking', C.grey] : !found.installed ? ['○', 'not installed', C.coral] : found.signedIn ? ['●', 'connected', C.pitch] : found.signedIn === false ? ['○', 'not connected', C.coral] : ['○', 'could not check', C.amber];
      if (chosen) canvas.fill(x - 1, y, w + 1, 1, C.night);
      const bg = chosen ? C.night : undefined;
      canvas.text(x - 1, y, chosen ? '▌' : ' ', { fg: C.amber, bg });
      canvas.text(x + 1, y, mark, { fg, bg, bold: true });
      canvas.text(x + 3, y, title, { fg: C.chalk, bg, bold: true });
      canvas.text(x + 17, y, word + (found?.plan ? `, ${found.plan} plan` : ''), { fg, bg }, w - 17);
      if (found && found.installed && found.signedIn !== false) drawWindows(canvas, x + 3, y + 1, found, x + w);
      else if (found && !found.installed) canvas.text(x + 3, y + 1, install, { fg: C.grey }, w - 3);
      else if (found) canvas.text(x + 3, y + 1, 'Press Enter to sign in. It opens in your browser.', { fg: C.grey }, w - 3);
      this.app.area?.(x - 1, y, w, 1, () => {
        this.at = i;
        this.key({ name: 'enter' });
      });
      y += 4;
    });
    if (this.note) canvas.text(x, y, this.note, { fg: C.amber }, w);
    else canvas.text(x, y, 'CrewDraft never sees your password.', { fg: C.mist }, w);
    const found = this.known[this.id];
    const any = IDS.some((id) => this.known[id]?.signedIn);
    drawKeys(canvas, H - 1, [found?.installed && !found.signedIn && ['Enter', `connect ${HARNESSES[this.id].title}`], ['↑↓', 'choose'], ['r', 'check again'], ['Esc', any ? 'continue' : this.first ? 'later' : 'back']], 1, this.app);
  }
}
