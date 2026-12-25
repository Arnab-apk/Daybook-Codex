import { C } from './colour.js';

const ROWS = [
  ['Run the crew'],
  ['p', 'Make or change the plan'],
  ['a', 'Start everything that is ready, and keep going'],
  ['Enter', 'Start only the chosen task'],
  ['s  S', 'Stop this agent, or all of them'],
  ['Answer an agent'],
  ['Space', 'Go to the next one that needs you'],
  ['y  n', 'Yes or no to what it asks'],
  ['m', 'Send it a message'],
  ['o', 'Open its full Claude Code session'],
  ['Move around'],
  ['← → 1-6', 'Choose an agent'],
  ['↑ ↓', 'Choose a task'],
  ['PgUp PgDn', 'Read back what an agent did'],
  ['+ -', 'Raise or lower the spending limit'],
  ['q', 'Quit. Sessions are kept for next time'],
];

export class Help {
  key() {
    this.close();
  }

  draw(canvas) {
    const w = Math.min(62, canvas.width - 2);
    const h = Math.min(ROWS.length + 4, canvas.height);
    const x = Math.floor((canvas.width - w) / 2);
    const y = Math.max(0, Math.floor((canvas.height - h) / 2));
    canvas.box(x, y, w, h, { fg: C.amber, title: 'Keys' });
    ROWS.slice(0, h - 3).forEach(([key, text], i) => {
      if (!text) canvas.text(x + 2, y + 1 + i, key, { fg: C.chalk, bold: true });
      else {
        canvas.text(x + 4, y + 1 + i, key, { fg: C.amber, bold: true });
        canvas.text(x + 16, y + 1 + i, text, { fg: C.grey }, w - 18);
      }
    });
    canvas.text(x + 2, y + h - 2, 'Press any key to go back', { fg: C.dusk });
  }
}
