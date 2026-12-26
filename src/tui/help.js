import { C } from './colour.js';

const ROWS = [
  ['Run the crew'],
  ['p', 'Make or change the plan'],
  ['a', 'Start everything that is ready, and keep going'],
  ['Enter', 'Start only the chosen task'],
  ['s  S', 'Stop this agent, or all of them'],
  ['d', 'Skill duel: two agents build one task, the better result stays'],
  ['h', 'Hackathon: set a deadline, see what was left out, get the demo ready'],
  ['Answer an agent'],
  ['Space', 'Go to the next one that needs you'],
  ['y  n', 'Yes or no to what it asks'],
  ['m', 'Message it, even while it works. Ctrl+T to speak, and it answers aloud'],
  ['o', 'Open its full session in Claude Code, Codex or OpenCode'],
  ['Look closer'],
  ['t  w', 'Token usage. Skills: what fits, what is newer, live ranking'],
  ['v', 'See what it changed, and undo it'],
  ['← → ↑ ↓', 'Choose an agent, or a task. 1 to 6 work too'],
  ['/', 'Type a command instead of a key'],
  ['b', 'Test the app in a real browser, and hand out what is broken'],
  ['PgUp PgDn', 'Read back what it did. The mouse wheel works too'],
  ['Set things up'],
  ['x', 'Choose the tool, the model and its quality'],
  ['c', 'Connect your accounts'],
  ['k', 'Choose checks, like npm test, that must pass before a task is done'],
  ['i', 'Give each new task its own copy of the project, or stop that'],
  ['+ -', 'Raise or lower the spending limit'],
  ['l', 'Keep part of your plan free, and when to switch tools'],
  ['q', 'Quit. Sessions are kept for next time'],
];

export class Help {
  key() {
    this.close();
  }

  draw(canvas) {
    const { width: W, height: H } = canvas;
    const heads = ROWS.filter((r) => !r[1]).length;
    // One empty line before each group, when there is room for them.
    const airy = H >= ROWS.length + heads + 4;
    const x = Math.max(2, Math.floor((W - 60) / 2));
    let y = Math.max(0, Math.floor((H - ROWS.length - (airy ? heads : 0) - 2) / 2));
    for (const [key, text] of ROWS) {
      if (y >= H - 1) break;
      if (!text) {
        if (airy) y++;
        canvas.text(x, y++, key, { fg: C.chalk, bold: true });
        continue;
      }
      canvas.text(x + 2, y, key, { fg: C.amber, bold: true });
      canvas.text(x + 14, y++, text, { fg: C.grey }, W - x - 15);
    }
    canvas.text(1, H - 1, 'Any key goes back. To mark text with the mouse, hold Shift.', { fg: C.mist });
  }
}
