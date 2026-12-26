// Stands in for the voice model: a loud second for each sentence, or trouble.
import { createInterface } from 'node:readline';

const tell = (message) => process.stdout.write(`${JSON.stringify(message)}\n`);
const piece = Buffer.alloc(24000);
for (let i = 0; i < piece.length; i += 2) piece.writeInt16LE(i % 4 ? 8000 : -8000, i);
let stopped = 0;
createInterface({ input: process.stdin }).on('line', async (line) => {
  const { id, text, voice, stop } = JSON.parse(line);
  if (stop) return void (stopped = stop);
  if (text === 'silence') return;
  if (text === 'slow') return tell({ id, sound: piece.toString('base64'), left: 200 });
  if (text === 'break') process.exit(1);
  const all = text.split('. ');
  for (const [i] of all.entries()) {
    for (let n = 0; n < 2; n++) {
      if (stopped >= id) return;
      tell({ id, sound: piece.toString('base64'), left: all.length - i - 1, voice });
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    if (i < all.length - 1) tell({ id, sound: Buffer.alloc(9600).toString('base64'), left: 1, end: true });
  }
  tell({ id, done: true });
}).on('close', () => process.exit(0));
tell({ ready: true });
