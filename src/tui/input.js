// One line of typing, with the keys people expect.
import { C } from './colour.js';
import { clipStart, graphemes, textWidth } from './canvas.js';

export class Input {
  constructor({ value = '', placeholder = '', max = 2000 } = {}) {
    Object.assign(this, { placeholder, max });
    this.set(value);
  }

  set(value) {
    this.parts = graphemes(value);
    this.at = this.parts.length;
  }

  get value() {
    return this.parts.join('');
  }

  key(key) {
    const { parts } = this;
    const wordLeft = () => {
      let i = this.at;
      while (i > 0 && parts[i - 1] === ' ') i--;
      while (i > 0 && parts[i - 1] !== ' ') i--;
      return i;
    };
    switch (key.name) {
      case 'left': this.at = Math.max(0, this.at - 1); return true;
      case 'right': this.at = Math.min(parts.length, this.at + 1); return true;
      case 'word-left': this.at = wordLeft(); return true;
      case 'word-right': {
        while (this.at < parts.length && parts[this.at] !== ' ') this.at++;
        while (this.at < parts.length && parts[this.at] === ' ') this.at++;
        return true;
      }
      case 'home': case 'ctrl-a': this.at = 0; return true;
      case 'end': case 'ctrl-e': this.at = parts.length; return true;
      case 'backspace': if (this.at) parts.splice(--this.at, 1); return true;
      case 'delete': case 'ctrl-d': parts.splice(this.at, 1); return true;
      case 'delete-word': case 'ctrl-w': {
        const from = wordLeft();
        parts.splice(from, this.at - from);
        this.at = from;
        return true;
      }
      case 'ctrl-u': parts.splice(0, this.at); this.at = 0; return true;
      case 'ctrl-k': parts.splice(this.at); return true;
      default: {
        if (!key.text) return false;
        // Pasted lines become spaces, so a paste can never press Enter.
        const typed = graphemes(key.text.replace(/\s+/g, ' ').replace(/[\u0000-\u001f\u007f-\u009f]/g, '')).slice(0, this.max - parts.length);
        // Joined through text, so a letter and its accent become one.
        const before = graphemes(parts.slice(0, this.at).join('') + typed.join(''));
        this.parts = [...before, ...parts.slice(this.at)];
        this.at = before.length;
        return true;
      }
    }
  }

  draw(canvas, x, y, w, t) {
    if (!this.parts.length) {
      canvas.text(x, y, '█', { fg: Math.floor(t * 2) % 2 ? C.dusk : C.amber });
      canvas.text(x + 2, y, this.placeholder, { fg: C.grey }, w - 2);
      return;
    }
    const before = clipStart(this.parts.slice(0, this.at).join(''), Math.max(1, w - 2));
    const at = canvas.text(x, y, before, { fg: C.chalk }, w);
    const under = this.parts[this.at] ?? ' ';
    canvas.text(at, y, under, { fg: 0x14161c, bg: Math.floor(t * 2) % 2 && this.idle ? C.dusk : C.amber });
    canvas.text(at + textWidth(under), y, this.parts.slice(this.at + 1).join(''), { fg: C.chalk }, x + w - at - textWidth(under));
  }
}
