// Last look before anything is written: who is in the crew and where it goes.
import path from 'node:path';
import { drawKeys } from './app.js';
import { drawGround, drawPlayer, SPRITE } from './art.js';
import { wrap } from './canvas.js';
import { C, kitFor } from './colour.js';
import { Input } from './input.js';

export class Signing {
  careful = true;

  /** write(folder, force) sets up the crew. It throws to explain what is in the way. */
  constructor({ crew, picks, folder, write }) {
    Object.assign(this, { crew, picks, write, input: new Input({ value: folder, max: 400 }), problem: null, busy: false });
  }

  moving() {
    return true;
  }

  async key(key) {
    if (this.busy) return;
    if (key.name === 'esc') return this.close(null);
    const force = key.name === 'ctrl-f' && this.problem?.paths;
    if (key.name !== 'enter' && !force) {
      if (this.input.key(key)) this.problem = null;
      return;
    }
    this.busy = true;
    try {
      const folder = path.resolve(this.input.value.trim() || '.');
      await this.write(folder, Boolean(force));
      this.close({ folder });
    } catch (error) {
      this.problem = error;
    }
    this.busy = false;
    this.app.redraw();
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
    const bottom = H - 7;
    for (const role of this.crew) {
      if (y >= bottom) break;
      canvas.text(1, y, role.title, { fg: kitFor(role.id).shirt, bold: true });
      if (!role.skills.length) canvas.text(12, y++, 'plain Claude, no extra skill needed', { fg: C.grey });
      for (const skill of role.skills) {
        if (y >= bottom) break;
        const pick = this.picks.find((p) => p.skill?.name === skill.name);
        const x = canvas.text(12, y, skill.name, { fg: C.chalk }, 34);
        const tested = pick.verdict !== 'untested';
        canvas.text(Math.max(x + 2, 46), y, tested ? pick.reason : 'not tested, best match', { fg: tested ? C.pitch : C.grey });
        y++;
      }
    }
    const boxY = H - 6;
    canvas.box(1, boxY, W - 2, 3, { fg: this.problem ? C.coral : C.amber, title: 'Where should I set it up?', titleStyle: { fg: C.chalk, bold: true } });
    this.input.draw(canvas, 3, boxY + 1, W - 6, t);
    if (this.problem) wrap(this.problem.message.replace(/\nNothing was changed.*$/s, '').replace(/\n- /g, ' '), W - 2).slice(0, 2).forEach((line, i) => canvas.text(1, boxY + 3 + i, line, { fg: C.coral }));
    else canvas.text(1, boxY + 3, 'Nothing has been written yet.', { fg: C.grey });
    drawKeys(canvas, H - 1, [['Enter', 'set it up'], this.problem?.paths && ['Ctrl+F', 'replace those files'], ['Esc', 'back']]);
  }
}
