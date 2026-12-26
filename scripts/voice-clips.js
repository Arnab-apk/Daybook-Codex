// Makes the clips of crewdraft.dev with the same code, model and voice as the
// app, so both sound the same. Needs the crew's voice (crewdraft voice).
//   node scripts/voice-clips.js out '{"lead":[0,"All done."],"tester":[1,"One test fails."]}'
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { CAST, voiceDir } from '../src/speech/files.js';
import { Speaker } from '../src/speech/model.js';
import { loud, RATE, wavFile } from '../src/speech/sound.js';
import { utterance } from '../src/speech/utterance.js';

const [out, lines] = process.argv.slice(2);
mkdirSync(out, { recursive: true });
const speaker = await Speaker.open(process.env.CREWDRAFT_VOICE_DIR ?? voiceDir());
const bars = {};
for (const [name, [voice, text]] of Object.entries(JSON.parse(lines))) {
  const pieces = [];
  for await (const { sound } of utterance(speaker, text, CAST[voice])) pieces.push(sound);
  const sound = Buffer.concat(pieces);
  writeFileSync(path.join(out, `${name}.wav`), wavFile(sound));
  bars[name] = loud(sound, RATE / 20).map((level) => Number(level.toFixed(3)));
  console.log(`${name}: ${(sound.length / 2 / RATE).toFixed(2)} s`);
}
writeFileSync(path.join(out, 'bars.json'), `${JSON.stringify(bars)}\n`);
process.exit(0);
