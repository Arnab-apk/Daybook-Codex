// What each agent changed, file by file, and a way to take it back.
import { drawKeys } from './app.js';
import { clip } from './canvas.js';
import { C, kitFor } from './colour.js';
import { spin } from './art.js';

const STATUS = { new: ['+', C.pitch], deleted: ['−', C.coral], changed: ['~', C.amber] };

export class Changes {
  constructor(engine, { agent, look = false } = {}) {
    // look: only to read, for work that is not decided yet.
    Object.assign(this, { engine, look, file: 0, scroll: 0, sure: false, lines: null, seen: '' });
    const last = engine.changes.findLastIndex((c) => c.agent === agent);
    this.at = last >= 0 ? last : engine.changes.length - 1;
  }

  opened() {
    this.load();
  }

  get change() {
    return this.engine.changes[this.at];
  }

  moving() {
    return this.lines === null;
  }

  async load() {
    const { change } = this;
    const file = change?.files[this.file];
    if (!file) return void (this.lines = []);
    const mine = (this.seen = `${this.at}/${this.file}`);
    this.lines = null;
    const patch = await this.engine.history.patch(change.from, change.to, [file.path]).catch(() => '');
    if (this.seen !== mine) return;
    const lines = patch.split('\n').slice(0, 20_000);
    // The lines above the first @@ only repeat the file name.
    const start = lines.findIndex((l) => l.startsWith('@@'));
    this.lines = start < 0 ? [/^Binary/m.test(patch) ? 'Not a text file.' : 'Nothing to show.'] : lines.slice(start, lines.at(-1) ? undefined : -1);
    this.app.redraw();
  }

  move(change, file) {
    Object.assign(this, { at: change, file, scroll: 0, sure: false });
    this.load();
  }

  async key(key) {
    const { changes } = this.engine;
    if (['esc', 'q', 'v'].includes(key.name)) return this.close();
    if (!this.change) return;
    if (this.sure) {
      this.sure = false;
      if (key.name === 'y') await (this.change.undone ? this.engine.redo(this.change) : this.engine.undo(this.change));
      return this.app.redraw();
    }
    switch (key.name) {
      case 'left': case 'back-tab': if (this.at > 0) this.move(this.at - 1, 0); break;
      case 'right': case 'tab': if (this.at < changes.length - 1) this.move(this.at + 1, 0); break;
      case 'up': if (this.file > 0) this.move(this.at, this.file - 1); break;
      case 'down': if (this.file < this.change.files.length - 1) this.move(this.at, this.file + 1); break;
      case 'page-up': this.scroll -= 10; break;
      case 'page-down': case ' ': this.scroll += 10; break;
      case 'wheel-up': this.scroll -= 3; break;
      case 'wheel-down': this.scroll += 3; break;
      case 'u': this.sure = !this.look; break;
      default:
    }
  }

  draw(canvas, { t }) {
    const { width: W, height: H } = canvas;
    const { change, engine } = this;
    if (!change) {
      canvas.text(3, 1, 'Changes', { fg: C.chalk, bold: true });
      canvas.text(3, 3, engine.history?.problem ?? 'No agent has changed a file yet.', { fg: C.grey }, W - 5);
      return drawKeys(canvas, H - 1, [['Esc', 'back']], 1, this.app);
    }
    let x = canvas.text(3, 1, change.title, { fg: kitFor(change.agent).shirt, bold: true });
    x = canvas.text(x + 2, 1, `${change.task ? `${change.task} ` : ''}${change.about}`, { fg: C.chalk }, W - x - 14);
    if (change.undone) canvas.text(x + 2, 1, 'undone', { fg: C.coral }, W - x - 14);
    const place = `${this.at + 1} of ${engine.changes.length}`;
    canvas.text(W - place.length - 2, 1, place, { fg: C.grey });

    const { files } = change;
    const shown = Math.min(files.length, Math.max(1, Math.floor((H - 7) / 3)));
    const from = Math.max(0, Math.min(this.file - Math.floor(shown / 2), files.length - shown));
    const wide = Math.max(24, W - 34);
    files.slice(from, from + shown).forEach((f, i) => {
      const y = 3 + i;
      const chosen = from + i === this.file;
      const bg = chosen ? C.night : undefined;
      if (chosen) canvas.fill(2, y, W - 4, 1, C.night);
      canvas.text(1, y, chosen ? '▌' : ' ', { fg: C.amber });
      const [mark, fg] = STATUS[f.status] ?? STATUS.changed;
      canvas.text(3, y, mark, { fg, bg, bold: true });
      const end = canvas.text(5, y, f.path, { fg: chosen ? C.chalk : C.grey, bg }, wide - 6);
      if (f.unsure) canvas.text(end + 1, y, '(maybe someone else)', { fg: C.mist, bg }, W - end - 16);
      const n = canvas.text(W - 15, y, `+${f.add}`.padStart(6), { fg: C.pitch, bg });
      canvas.text(n + 1, y, `−${f.del}`.padStart(5), { fg: C.coral, bg });
      this.app?.area?.(2, y, W - 4, 1, () => this.move(this.at, from + i));
    });

    const top = 4 + shown;
    const room = H - top - 2;
    if (this.lines === null) canvas.text(3, top, `${spin(t)} reading`, { fg: C.grey });
    else {
      this.scroll = Math.max(0, Math.min(this.scroll, this.lines.length - room));
      this.lines.slice(this.scroll, this.scroll + room).forEach((line, i) => {
        const y = top + i;
        if (line.startsWith('@@')) return canvas.text(3, y, clip(line.replace(/^@@.*?@@ ?/, '··· '), W - 5), { fg: C.mist });
        const fg = line[0] === '+' ? C.pitch : line[0] === '-' ? C.coral : C.grey;
        canvas.text(3, y, line.replaceAll('\t', '  ').replace(/\r$/, ''), { fg }, W - 5);
      });
      if (this.lines.length > room) canvas.text(W - 8, H - 2, `${Math.round((100 * (this.scroll + room)) / this.lines.length)}%`.padStart(5), { fg: C.mist });
    }
    if (this.sure) {
      const what = files.length === 1 ? 'this file' : `all ${files.length} files`;
      canvas.text(3, H - 2, change.undone ? `Put ${what} back into your project? What you changed since stays.` : `Take back ${what}, as they were before ${change.title} began?`, { fg: C.amber, bold: true }, W - 14);
      return drawKeys(canvas, H - 1, [['y', change.undone ? 'yes, bring back' : 'yes, undo'], ['n', 'no']], 1, this.app);
    }
    if (engine.notice && Date.now() - engine.notice.at < 8000) canvas.text(3, H - 2, engine.notice.text, { fg: C.amber }, W - 14);
    drawKeys(canvas, H - 1, [files.length > 1 && ['↑↓', 'file'], engine.changes.length > 1 && ['←→', 'other changes'], this.lines?.length > room && ['Space', 'scroll'], !this.look && ['u', change.undone ? 'bring back' : 'undo'], ['Esc', 'back']], 1, this.app);
  }
}
