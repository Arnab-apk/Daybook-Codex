// Runs in its own process, so the screen never waits for the voice. Started
// with the folder of the voice. Reads one JSON message a line: {id, text,
// voice} to say something and {stop} to end that. Answers in lines too:
// {ready}, {id, sound, left}, {id, done} or {id, error}. `sound` is 16 bit at
// 24,000 a second in base64, `left` says how much text is still to come, and
// `end` marks the end of a sentence.
import { createInterface } from 'node:readline';
import { CAST } from './files.js';
import { Speaker } from './model.js';
import { utterance } from './utterance.js';

const tell = (message) => process.stdout.write(`${JSON.stringify(message)}\n`);
/** Somebody who has said nothing for this long can give the memory back. */
const REST = 3 * 60_000;

let speaker = null;
let stopped = 0;
let work = Promise.resolve();
let rest;
const relax = () => {
  clearTimeout(rest);
  rest = setTimeout(() => process.exit(0), REST);
};

async function say({ id, text, voice }) {
  clearTimeout(rest);
  try {
    for await (const { sound, ...more } of utterance(speaker, text, CAST[Math.min(voice, CAST.length - 1)], () => stopped >= id)) {
      tell({ id, sound: sound.toString('base64'), ...more });
      // Lets a message to stop come in.
      await new Promise((resolve) => setImmediate(resolve));
    }
    tell({ id, done: true });
  } catch (error) {
    tell({ id, error: error.message });
  }
  relax();
}

// CrewDraft is gone when this closes.
createInterface({ input: process.stdin }).on('line', (line) => {
  const message = JSON.parse(line);
  if (message.stop) stopped = Math.max(stopped, message.stop);
  else work = work.then(() => say(message));
}).on('close', () => process.exit(0));

work = Speaker.open(process.argv[2]).then((made) => {
  speaker = made;
  tell({ ready: true });
  relax();
}, (error) => {
  tell({ error: error.message });
  process.exit(1);
});
