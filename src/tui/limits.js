// How much of your plans the crew may use, and what happens when it gets there.
import { MOST_KEPT } from '../crew/engine.js';
import { HARNESSES } from '../harness/index.js';
import { drawKeys } from './app.js';
import { wrap } from './canvas.js';
import { C } from './colour.js';
import { drawWindows } from './usage.js';

const IDS = Object.keys(HARNESSES);

export class Limits {
  constructor(engine) {
    this.engine = engine;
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

  key(key) {
    const { engine } = this;
    switch (key.name) {
      case 'esc': case 'q': case 'l': return this.close();
      case '+': case '=': case 'up': case 'right': engine.setKeep(engine.keep + 10); break;
      case '-': case 'down': case 'left': engine.setKeep(engine.keep - 10); break;
      case ' ': case 'enter': engine.toggleHop(); break;
      default:
    }
  }

  draw(canvas) {
    const { width: W, height: H } = canvas;
    const { engine } = this;
    const w = Math.min(84, W - 5);
    canvas.text(3, 1, 'How much of your plan may the crew use?', { fg: C.chalk, bold: true }, W - 5);
    let y = 3;
    for (const id of IDS) {
      canvas.text(3, y, HARNESSES[id].title, { fg: C.chalk }, 14);
      y += drawWindows(canvas, 17, y, engine.limits[id], W - 1) + 1;
    }
    canvas.text(3, y++, engine.keep ? `Keep ${engine.keep}% free for me` : 'All of it', { fg: C.amber, bold: true });
    const words = engine.keep
      ? `When less than ${engine.keep}% of a 5-hour or weekly limit is left, no new work starts. What is running is finished first. With auto on, the crew goes on by itself after the reset.`
      : 'The crew works until a limit is used up. Press + to keep a part for yourself.';
    for (const line of wrap(words, w)) if (y < H - 4) canvas.text(3, y++, line, { fg: C.grey });
    y++;
    canvas.text(3, y, engine.hop ? '✓' : '○', { fg: engine.hop ? C.pitch : C.mist, bold: true });
    canvas.text(5, y++, 'Use the other tool instead of waiting', { fg: C.chalk }, W - 7);
    const other = 'The agent gets a summary and goes on there. That uses your other plan, and it stays there until you change it with x.';
    for (const line of wrap(other, w - 2)) if (y < H - 2) canvas.text(5, y++, line, { fg: C.grey });
    drawKeys(canvas, H - 1, [engine.keep < MOST_KEPT && ['+', 'keep more'], engine.keep > 0 && ['-', 'keep less'], ['Space', engine.hop ? 'do not switch' : 'allow switching'], ['Esc', 'back']], 1, this.app);
  }
}
