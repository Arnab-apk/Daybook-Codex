// Asked before running a crew that was not set up on this computer. Claude Code
// and Codex skip this question when another program starts them.
import { activeFiles } from '../crew/record.js';
import { drawKeys } from './app.js';
import { wrap } from './canvas.js';
import { C } from './colour.js';

export class Trust {
  careful = true;

  constructor(dir) {
    this.dir = dir;
    this.active = activeFiles(dir);
  }

  key(key) {
    if (key.name === 'y') this.close(true);
    if (['n', 'esc', 'q', 'enter'].includes(key.name)) this.close(false);
  }

  draw(canvas) {
    const { width: W, height: H } = canvas;
    const w = Math.min(72, W - 4);
    const lines = [
      [this.dir, C.sky],
      ['', C.grey],
      ['Agents in this folder can change files and run commands. The folder was not set up by you with CrewDraft, so look at it first, above all at the .claude and .codex folders.', C.chalk],
      ...(this.active.length ? [['', C.grey], [`These files can run commands by themselves: ${this.active.join(', ')}`, C.coral]] : []),
    ].flatMap(([text, fg]) => wrap(text, w - 6).map((line) => [line, fg]));
    const x = Math.floor((W - w) / 2);
    const y = Math.max(0, Math.floor((H - lines.length - 4) / 2));
    canvas.box(x, y, w, lines.length + 4, { fg: C.amber, title: 'Do you trust this crew?', titleStyle: { fg: C.chalk, bold: true } });
    lines.forEach(([line, fg], i) => canvas.text(x + 3, y + 2 + i, line, { fg }));
    drawKeys(canvas, H - 1, [['y', 'yes, open it'], ['n', 'no']], 1, this.app);
  }
}
