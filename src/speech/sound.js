/** Sound as numbers: 16 bit, one channel, this many a second. */
export const RATE = 24000;

/** How loud 16 bit sound is, one number from 0 to 1 for every `step` values. */
export function loud(bytes, step) {
  const levels = [];
  for (let from = 0; from + 2 <= bytes.length; from += step * 2) {
    let sum = 0;
    let n = 0;
    for (let i = from; i + 2 <= Math.min(from + step * 2, bytes.length); i += 2, n++) sum += (bytes.readInt16LE(i) / 32768) ** 2;
    levels.push(Math.min(1, Math.sqrt(sum / Math.max(1, n)) * 3));
  }
  return levels;
}

/** The same sound as a WAV file. */
export function wavFile(sound) {
  const head = Buffer.alloc(44);
  head.write('RIFF', 0, 'latin1');
  head.writeUInt32LE(36 + sound.length, 4);
  head.write('WAVEfmt ', 8, 'latin1');
  head.writeUInt32LE(16, 16);
  head.writeUInt16LE(1, 20);
  head.writeUInt16LE(1, 22);
  head.writeUInt32LE(RATE, 24);
  head.writeUInt32LE(RATE * 2, 28);
  head.writeUInt16LE(2, 32);
  head.writeUInt16LE(16, 34);
  head.write('data', 36, 'latin1');
  head.writeUInt32LE(sound.length, 40);
  return Buffer.concat([head, sound]);
}
