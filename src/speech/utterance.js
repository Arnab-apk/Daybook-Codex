// From words to finished sound, sentence by sentence. The app and the clips on
// crewdraft.dev both use this.
import { sentences } from './model.js';
import { RATE } from './sound.js';
import { pronounce } from './words.js';

/** Quiet between two sentences. */
const PAUSE = Buffer.alloc(RATE * 0.2 * 2);

/** Gives { sound, left, end }: 16 bit sound, how much text is still to come, and whether a sentence ends here. */
export async function* utterance(speaker, text, { id, gain }, stopped = () => false) {
  const all = sentences(pronounce(text));
  for (const [i, sentence] of all.entries()) {
    const left = all.slice(i + 1).join(' ').length;
    for await (const piece of speaker.say(sentence, id, { stopped })) {
      yield { sound: Buffer.from(Int16Array.from(piece, (v) => Math.max(-1, Math.min(1, v * gain)) * 32767).buffer), left };
    }
    if (stopped()) return;
    if (left) yield { sound: PAUSE, left, end: true };
  }
}
