// A pretend terminal: takes keys as text and shows what is on screen.
import { EventEmitter } from 'node:events';
import { App } from '../../src/tui/app.js';
import { Terminal } from '../../src/tui/term.js';

export function fakeTerminal(width = 110, height = 32, env = { COLORTERM: 'truecolor', TERM: 'xterm-256color' }) {
  const input = Object.assign(new EventEmitter(), { raw: false, setRawMode(on) { this.raw = on; }, setEncoding() {}, resume() {}, pause() {} });
  const output = Object.assign(new EventEmitter(), { isTTY: true, columns: width, rows: height, sent: '', write(text) { this.sent += text; } });
  const term = new Terminal({ input, output, env });
  return {
    term,
    input,
    output,
    screen: () => term.canvas.toString(),
    type: (text) => input.emit('data', text),
    resize(w, h) {
      Object.assign(output, { columns: w, rows: h });
      output.emit('resize');
    },
  };
}

export function openApp(t, { width, height, calm = false, speak = async () => 'Speak now.', aloud = async () => true, talk, natural = { warm() {}, why: () => null, installed: () => true } } = {}) {
  const fake = fakeTerminal(width, height);
  const app = new App(fake.term, { calm, speak, aloud, talk, natural });
  fake.term.enter();
  t.after(() => {
    app.stop();
    fake.term.leave();
  });
  const until = async (what, seconds = 8) => {
    const ok = typeof what === 'function' ? what : () => fake.screen().includes(what);
    for (let i = 0; i < seconds * 50; i++) {
      if (ok()) return;
      await new Promise((r) => setTimeout(r, 20));
    }
    throw new Error(`Never saw ${what}\n${fake.screen()}`);
  };
  return { ...fake, app, until };
}
