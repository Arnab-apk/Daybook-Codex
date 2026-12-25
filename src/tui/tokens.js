import { lines, report } from '../crew/usage.js';
import { C } from './colour.js';

export class Tokens {
  constructor(engine) {
    this.engine = engine;
    this.offset = 0;
  }

  key({ name }) {
    if (name === 'down') this.offset++;
    else if (name === 'up') this.offset--;
    else this.close();
  }

  draw(canvas) {
    const { width, height } = canvas;
    const agents = Object.fromEntries(this.engine.agents.map((a) => [a.id, a]));
    const rows = lines(report(agents));
    const page = height - 5;
    this.offset = Math.max(0, Math.min(this.offset, rows.length - page));
    canvas.text(2, 1, 'CREW TOKENS   /   completed turns', { fg: C.amber, bold: true });
    rows.slice(this.offset, this.offset + page).forEach((line, i) =>
      canvas.text(2, i + 3, line, { fg: i + this.offset < 3 ? C.chalk : C.grey }, width - 4));
    canvas.text(2, height - 1, 'Up/down scroll   Any other key goes back', { fg: C.mist });
  }
}
