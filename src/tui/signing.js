// Last look before anything is written: who is in the crew and where it goes.
import path from 'node:path';
import { HARNESSES } from '../harness/index.js';
import { drawKeys } from './app.js';
import { drawGround, drawPlayer, SPRITE } from './art.js';
import { textWidth, wrap } from './canvas.js';
import { C, kitFor, wear } from './colour.js';
import { Input } from './input.js';

export class Signing {
  careful = true;

  /**
   * write(folder, force) sets up the crew. It throws to explain what is in the
   * way. runners: the harnesses on this computer, the first one is the default.
   */
  constructor({ crew, picks, folder, write, runners = ['claude'], harness = runners[0] }) {
    Object.assign(this, { crew, picks, write, runners, harness: harness ?? 'claude', input: new Input({ value: folder, max: 400 }), problem: null, busy: false });
  }

  opened() {
    for (const role of this.crew) wear(role.id, role.base);
  }

  moving() {
    return true;
  }

  async key(key) {
    if (this.busy) return;
    if (key.name === 'esc') return this.close(null);
    if (key.name === 'tab') return this.next();
    const force = key.name === 'ctrl-f' && this.problem?.paths;
    if (key.name !== 'enter' && !force) {
      if (this.input.key(key)) this.problem = null;
      return;
    }
    this.busy = true;
    try {
      const folder = path.resolve(this.input.value.trim() || '.');
      await this.write(folder, Boolean(force));
      this.close({ folder, harness: this.harness });
    } catch (error) {
      this.problem = error;
    }
    this.busy = false;
    this.app.redraw();
  }

  next() {
    if (this.runners.length > 1) this.harness = this.runners[(this.runners.indexOf(this.harness) + 1) % this.runners.length];
  }

  draw(canvas, { t }) {
    const { width: W, height: H } = canvas;
    canvas.text(1, 0, 'Your crew', { fg: C.amber, bold: true });
    let y = 2;
    const slot = Math.floor(W / this.crew.length);
    if (H >= 26) {
      this.crew.forEach((role, i) => drawPlayer(canvas, i * slot + Math.floor((slot - SPRITE.width) / 2), y, role.id, 'idle', t + i * 0.4));
      drawGround(canvas, 0, y + 4, W, 0);
      y += 6;
    }
    const bottom = H - 9;
    // Names can be longer than Frontend, like Food Screens.
    const from = Math.max(12, ...this.crew.map((r) => textWidth(r.title) + 3));
    for (const role of this.crew) {
      if (y >= bottom) break;
      canvas.text(1, y, role.title, { fg: kitFor(role.id).shirt, bold: true });
      if (!role.skills.length) canvas.text(from, y++, 'no extra skill needed', { fg: C.grey });
      for (const skill of role.skills) {
        if (y >= bottom) break;
        const pick = this.picks.find((p) => p.skill?.name === skill.name);
        const x = canvas.text(from, y, skill.name, { fg: C.chalk }, 34);
        const tested = pick.verdict !== 'untested';
        canvas.text(Math.max(x + 2, 46), y, tested ? pick.reason : 'not tested, best match', { fg: tested ? C.pitch : C.grey });
        y++;
      }
    }
    let x = canvas.text(1, H - 8, 'Runs on', { fg: C.chalk, bold: true }) + 2;
    for (const id of Object.keys(HARNESSES)) {
      const here = this.runners.includes(id);
      const chosen = id === this.harness;
      const from = x;
      x = canvas.text(x, H - 8, `${chosen ? '●' : '○'} ${HARNESSES[id].title}${here ? '' : ' (not installed)'}`, { fg: chosen ? C.amber : here ? C.grey : C.mist, bold: chosen });
      if (here) this.app?.area?.(from, H - 8, x - from, 1, () => (this.harness = id));
      x += 3;
    }
    canvas.text(x, H - 8, 'You can change this for each agent later.', { fg: C.mist });
    const boxY = H - 6;
    canvas.box(1, boxY, W - 2, 3, { fg: this.problem ? C.coral : C.amber, title: 'Where should I set it up?', titleStyle: { fg: C.chalk, bold: true } });
    this.input.draw(canvas, 3, boxY + 1, W - 6, t);
    if (this.problem) wrap(this.problem.message.replace(/\nNothing was changed.*$/s, '').replace(/\n- /g, ' '), W - 2).slice(0, 2).forEach((line, i) => canvas.text(1, boxY + 3 + i, line, { fg: C.coral }));
    else canvas.text(1, boxY + 3, 'Nothing has been written yet.', { fg: C.grey });
    drawKeys(canvas, H - 1, [['Enter', 'set it up'], this.runners.length > 1 && ['Tab', 'other tool'], this.problem?.paths && ['Ctrl+F', 'replace those files'], ['Esc', 'back']], 1, this.app);
  }
}
