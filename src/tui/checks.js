// What must pass before a task counts as done. The project only offers ideas.
// Nothing runs until you have seen what it is and chosen it.
import { MOST_REPAIRS } from '../crew/engine.js';
import { describeCheck, meaning } from '../crew/checks.js';
import { drawKeys } from './app.js';
import { wrap } from './canvas.js';
import { C } from './colour.js';
import { Input } from './input.js';

export class Checks {
  constructor(engine) {
    Object.assign(this, { engine, at: 0, input: null, whole: true, note: '' });
    // Kept as it was when this opened, so a row stays when you switch it off.
    this.rows = [...engine.checks, ...engine.ideas()].map((c) => ({ ...c }));
  }

  opened() {
    this.redraw = () => this.app.redraw();
    this.engine.on('change', this.redraw);
  }

  closed() {
    this.engine.off('change', this.redraw);
  }

  moving() {
    return Boolean(this.input);
  }

  chosen(row) {
    return this.engine.checks.some((c) => c.command === row.command);
  }

  toggle(row) {
    if (!row) return;
    if (this.chosen(row)) return this.engine.removeCheck(row.command);
    if (!this.whole) return void (this.note = 'Make the window bigger to read all of it first.');
    // Only what is on the screen. If it changed since, show the new one first.
    const now = meaning(this.engine.dir, row.command);
    if (now !== row.means) {
      row.means = now;
      return void (this.note = 'That script just changed. Read it, then press Space again.');
    }
    this.engine.addCheck(row.command, row.means);
  }

  key(key) {
    this.note = '';
    if (this.input) {
      if (key.name === 'esc') this.input = null;
      else if (key.name === 'enter') {
        const command = this.input.value.trim();
        this.input = null;
        if (!command) return;
        let i = this.rows.findIndex((r) => r.command === command);
        if (i < 0) i = this.rows.push({ command, means: meaning(this.engine.dir, command) }) - 1;
        this.at = i;
        // You typed it yourself, so it counts. A script behind it is shown first.
        if (this.rows[i].means === null && !this.chosen(this.rows[i])) this.toggle(this.rows[i]);
        else if (!this.chosen(this.rows[i])) this.note = 'This runs the script below. Press Space to choose it.';
      } else this.input.key(key);
      return;
    }
    switch (key.name) {
      case 'esc': case 'q': case 'k': return this.close();
      case 'up': case 'wheel-up': this.at = Math.max(0, this.at - 1); break;
      case 'down': case 'wheel-down': this.at = Math.min(Math.max(0, this.rows.length - 1), this.at + 1); break;
      case ' ': case 'enter': this.toggle(this.rows[this.at]); break;
      case 'w': this.input = new Input({ placeholder: 'a command that ends with an error when something is wrong, like npm test', max: 500 }); break;
      case '+': case '=': this.engine.setRepairs(this.engine.repairs + 1); break;
      case '-': this.engine.setRepairs(this.engine.repairs - 1); break;
      default:
    }
  }

  draw(canvas, { t }) {
    const { width: W, height: H } = canvas;
    const { engine, rows } = this;
    const w = Math.min(90, W - 5);
    canvas.text(3, 1, 'What must pass before a task is done?', { fg: C.chalk, bold: true }, W - 5);
    let y = 2;
    for (const line of wrap('CrewDraft runs these on your computer when an agent says it is done.', w)) canvas.text(3, y++, line, { fg: C.grey });
    y++;
    if (!rows.length) canvas.text(3, y++, 'Nothing found in this project yet. Press w to write one.', { fg: C.grey }, W - 5);
    const room = Math.max(1, Math.min(rows.length, Math.floor(H / 3)));
    const from = Math.max(0, Math.min(this.at - Math.floor(room / 2), rows.length - room));
    rows.slice(from, from + room).forEach((row, i) => {
      const here = from + i === this.at;
      const bg = here ? C.night : undefined;
      if (here) canvas.fill(2, y, w, 1, C.night);
      canvas.text(1, y, here ? '▌' : ' ', { fg: C.amber });
      const on = this.chosen(row);
      canvas.text(3, y, on ? '✓' : '○', { fg: on ? C.pitch : C.mist, bg, bold: true });
      canvas.text(5, y, row.command, { fg: here ? C.chalk : C.grey, bg, bold: on }, w - 4);
      this.app?.area?.(1, y, w, 1, () => (this.at = from + i));
      y++;
    });
    y++;
    // In full, or it cannot be chosen.
    const row = rows[this.at];
    this.whole = true;
    if (row) {
      const lines = wrap(row.means === null ? 'It is run as it is written here.' : `It runs the script\n${row.means}`, w - 2);
      const space = Math.max(1, Math.min(Math.floor(H / 3), H - y - 5));
      this.whole = lines.length <= space;
      lines.slice(0, space).forEach((line) => canvas.text(5, y++, line, { fg: C.grey }, w - 4));
      y++;
    }
    const alone = engine.repairs ? `the agent may fix it by itself, up to ${engine.repairs} ${engine.repairs === 1 ? 'time' : 'times'} for each task and within your limit. Then it waits.` : 'it waits for you. Your yes gives it one more turn.';
    for (const line of wrap(`When a check fails, ${alone}`, w)) if (y < H - 3) canvas.text(3, y++, line, { fg: C.chalk });
    y++;
    for (const task of engine.tasks) {
      const proof = engine.proof[task.id];
      if (!proof || y >= H - 3) continue;
      const bad = proof.results.find((r) => !r.ok);
      const extra = proof.shared ? ', while others worked in the same folder' : proof.moved ? ', before your last changes were added' : '';
      const x = canvas.text(3, y, bad ? '×' : '✓', { fg: bad ? C.coral : C.pitch, bold: true }) + 1;
      canvas.text(x, y++, `${task.id} ${(bad ? [bad] : proof.results).map(describeCheck).join(', ')}${extra}`, { fg: C.grey }, W - x - 2);
    }
    if (this.input) {
      const x = canvas.text(3, H - 2, 'Command ›', { fg: C.amber, bold: true }) + 1;
      this.input.draw(canvas, x, H - 2, W - x - 1, t);
      return drawKeys(canvas, H - 1, [['Enter', 'add'], ['Esc', 'cancel']], 1, this.app);
    }
    if (this.note) canvas.text(3, H - 2, this.note, { fg: C.amber }, W - 5);
    drawKeys(canvas, H - 1, [row && ['Space', this.chosen(row) ? 'leave out' : 'choose'], rows.length > 1 && ['↑↓', 'move'], ['w', 'write your own'], engine.repairs < MOST_REPAIRS && ['+', 'more tries alone'], engine.repairs > 0 && ['-', 'fewer'], ['Esc', 'back']], 1, this.app);
  }
}
