import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { chmodSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { fileURLToPath } from 'node:url';
import { CrewVoice, head } from '../src/speech/crew.js';
import { CAST, FILES, getVoice, hasVoice, removeVoice } from '../src/speech/files.js';
import { openMemory, Pieces, sentences, tensors } from '../src/speech/model.js';
import { WINDOWS_PLAYER } from '../src/speech/player.js';
import { loud, RATE, wavFile } from '../src/speech/sound.js';
import { pronounce } from '../src/speech/words.js';
import { COMMANDS } from '../src/tui/commands.js';
import { Room } from '../src/tui/room.js';
import { loudness, sayAloud } from '../src/voice.js';
import { openApp } from './helpers/screen.js';

const worker = fileURLToPath(new URL('./helpers/voice-worker.js', import.meta.url));
const folder = (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'crewdraft-speech-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
};
const file = (name, text) => ({ name, url: `https://files.example/${name}`, bytes: Buffer.byteLength(text), sha256: createHash('sha256').update(text).digest('hex') });
const shop = (texts) => async (url) => new Response(texts[path.basename(url)] ?? null, { status: path.basename(url) in texts ? 200 : 404 });

test('the voice is downloaded once, and only kept when it is the file we know', async (t) => {
  const dir = path.join(folder(t), 'voice');
  const files = [file('a', 'first'), file('b', 'second file')];
  await assert.rejects(getVoice({ dir, files, get: shop({ a: 'first', b: 'secret file' }) }), /not the file we know/);
  assert.deepEqual(readdirSync(dir), ['a'], 'what was fine is kept, and nothing half');
  await assert.rejects(getVoice({ dir, files, get: shop({ b: 'second file and more' }) }), /bigger/);
  await assert.rejects(getVoice({ dir, files, get: shop({}) }), /files\.example answered 404/);
  await assert.rejects(getVoice({ dir, files, get: async () => Promise.reject(new TypeError('fetch failed')) }), /cannot be reached/);
  assert.equal(hasVoice(dir, files), false);
  const seen = [];
  await getVoice({ dir, files, get: shop({ b: 'second file' }), onProgress: (part) => seen.push(part) });
  assert.equal(hasVoice(dir, files), true);
  assert.equal(seen.at(-1), 1);
  await getVoice({ dir, files, get: () => assert.fail('it is here already') });
  removeVoice(dir);
  assert.equal(existsSync(dir), false);
});

test('every file has a fixed version and a fingerprint', () => {
  for (const { url, sha256, bytes } of FILES) {
    assert.match(url, /^https:\/\/(huggingface\.co\/[\w-]+\/[\w-]+\/resolve\/[0-9a-f]{40}\/|cdn\.jsdelivr\.net\/npm\/onnxruntime-web@\d+\.\d+\.\d+\/)/);
    assert.match(sha256, /^[0-9a-f]{64}$/);
    assert.ok(bytes > 0);
  }
  for (const { id } of CAST) assert.ok(FILES.some((f) => f.name === `${id}.safetensors`));
});

test('names from a terminal are said, not spelled wrong', () => {
  assert.equal(pronounce('The SQLite file is in src/data, and npm test passes.'), 'The sequel lite file is in source slash data, and N P M test passes.');
  assert.equal(pronounce('Fixed src/loginPage.js.'), 'Fixed source slash login Page dot J S.');
  assert.equal(pronounce('Open localhost:3000 and/or wait 24/7, 50% done'), 'Open local host 3000 and or wait 24/7, 50 percent done');
  assert.equal(pronounce('Four of five tasks are done. The Tester needs your OK.'), 'Four of five tasks are done. The Tester needs your OK.');
});

test('text is cut into sentences that the model can say', () => {
  assert.deepEqual(sentences('all done. Version 0.5.0 is “ready” — look'), ['All done.', 'Version 0.5.0 is ready, look.']);
  assert.deepEqual(sentences('... !!'), []);
  const long = sentences(`${'word '.repeat(80)}end`);
  assert.ok(long.length > 1 && long.every((s) => s.length <= 241));
  assert.equal(sentences('x'.repeat(600)).length, 3);
});

test('reads the word list, the voice and the model of the download', () => {
  const field = (n, bytes) => Buffer.concat([Buffer.from([(n << 3) | 2, bytes.length]), bytes]);
  const piece = (text, score, kind = 1) => {
    const number = Buffer.alloc(5);
    number[0] = (2 << 3) | 5;
    number.writeFloatLE(score, 1);
    return field(1, Buffer.concat([field(1, Buffer.from(text)), number, Buffer.from([3 << 3, kind])]));
  };
  const pieces = new Pieces(Buffer.concat([piece('<unk>', 0, 2), piece('<0xC3>', 0, 6), piece('<0xA9>', 0, 6), piece('▁a', -1), piece('▁', -3), piece('b', -2), piece('ab', -9), piece('▁ab', -2)]));
  assert.deepEqual(pieces.encode('ab a'), [7, 3]);
  assert.deepEqual(pieces.encode('aé'), [3, 1, 2], 'a letter it does not know, as bytes');
  const list = Buffer.from(JSON.stringify({ x: { dtype: 'F32', shape: [2], data_offsets: [0, 8] } }));
  const size = Buffer.alloc(8);
  size.writeBigUInt64LE(BigInt(list.length));
  assert.deepEqual([...tensors(Buffer.concat([size, list, Buffer.from(Float32Array.of(1, 2).buffer)])).x.data], [1, 2]);
  const fixed = Buffer.from('ff0a0208020a0208010a0308e8070a0208100a020840ff', 'hex');
  assert.equal(openMemory(fixed).toString('hex'), 'ff0a0208020a0208010a031201780a0208100a020840ff');
  assert.throws(() => openMemory(Buffer.from('other')), /not the one we know/);
});

test('the sound and its bars are what the website uses too', () => {
  const sound = Buffer.alloc(RATE * 2);
  for (let i = 0; i < sound.length; i += 2) sound.writeInt16LE(i % 4 ? 6000 : -6000, i);
  assert.equal(loud(sound, RATE / 20).length, 20);
  assert.deepEqual(loudness(wavFile(sound)), loud(sound, RATE / 20));
});

test('a slow computer gets more of a head start than a fast one', () => {
  assert.equal(head({ expected: 10, have: 1, speed: 2 }), 0.4);
  assert.ok(head({ expected: 10, have: 1, speed: 0.5 }) > 4);
});

/** A computer with a player that writes down what it was given. */
function computer(t, { player = '', mac = false } = {}) {
  const dir = folder(t);
  const name = mac ? 'afplay' : 'aplay';
  const log = path.join(dir, 'heard');
  const body = player || (mac ? `fs.appendFileSync(${JSON.stringify(log)}, fs.readFileSync(process.argv[2]).subarray(44)); setTimeout(() => {}, 150);` : `process.stdin.on('data', (d) => fs.appendFileSync(${JSON.stringify(log)}, d)).on('end', () => setTimeout(() => {}, 700));`);
  writeFileSync(path.join(dir, name), `#!${process.execPath}\nconst fs = require('fs');\n${body}\n`);
  chmodSync(path.join(dir, name), 0o755);
  const voice = new CrewVoice({ platform: mac ? 'darwin' : 'linux', env: { PATH: dir }, worker, installed: () => true, patience: 1500 });
  t.after(() => voice.child?.kill());
  return { voice, heard: () => (existsSync(log) ? readFileSync(log).length / 2 / RATE : 0) };
}
const noFakes = { skip: process.platform === 'win32' };

test('a computer that is too busy to start in time uses its own voice', noFakes, async (t) => {
  const { voice, heard } = computer(t);
  assert.equal(await voice.say('slow'), null);
  assert.equal(heard(), 0);
});

test('the crew speaks with its own voice, and the bars follow it', noFakes, async (t) => {
  for (const mac of [false, true]) {
    const { voice, heard } = computer(t, { mac });
    const levels = [];
    assert.equal(await sayAloud('One. Two', { platform: 'linux', env: {}, natural: voice, onLevel: (l) => levels.push(l) }), true);
    assert.ok(Math.abs(heard() - 2.2) < 0.01, `${heard()}`);
    assert.ok(Math.max(...levels) > 0.5);
    assert.equal(levels.at(-1), 0);
    assert.equal(voice.why(), null);
  }
});

test('Esc stops the voice at once, and the next line still works', noFakes, async (t) => {
  const { voice } = computer(t);
  const stop = new AbortController();
  const said = voice.say(`${'Go on. '.repeat(50)}End`, { signal: stop.signal });
  await new Promise((resolve) => setTimeout(resolve, 600));
  const at = performance.now();
  stop.abort();
  assert.equal(await said, false);
  assert.ok(performance.now() - at < 200);
  assert.equal(await voice.say('Again', {}), true);
});

test('a line without words is skipped, and nobody says that the voice is broken', noFakes, async (t) => {
  const { voice } = computer(t);
  for (const text of ['...', '\u{1F600}', '']) assert.equal(await voice.say(text), false);
  assert.equal(voice.why(), null);
});

test('without the natural voice the computer speaks, and you are told why', noFakes, async (t) => {
  for (const text of ['silence', 'break']) {
    const { voice } = computer(t);
    assert.equal(await voice.say(text), null);
    assert.match(voice.why(), /did not work here/);
    assert.equal(voice.why(), null, 'once is enough');
  }
  const { voice: mute } = computer(t, { player: 'process.exit(1);' });
  assert.equal(await mute.say('Hello. There'), null, 'a player without a speaker');
  const none = new CrewVoice({ platform: 'linux', env: { PATH: '' }, installed: () => true });
  assert.equal(none.ready, false);
  const away = new CrewVoice({ env: { SSH_TTY: 'x' }, installed: () => true });
  assert.equal(away.ready, false);
  const fresh = new CrewVoice({ installed: () => false });
  assert.match(fresh.why(), /computer's own voice\. \/natural gets a better one \(\d+ MB, downloaded once/);
});

test('/natural tells the size first, and downloads only after yes', async (t) => {
  let here = false;
  let finish;
  let asked = 0;
  const natural = new CrewVoice({ installed: () => here, fetch: ({ onProgress }) => new Promise((resolve) => ((asked += 1), onProgress(0.5), (finish = resolve))) });
  const { app } = openApp(t, { natural });
  const engine = Object.assign(new EventEmitter(), { said: [], agents: [], say: (text) => engine.said.push(text) });
  const run = (words) => COMMANDS.find((c) => c.name === 'natural').run({ app, engine }, words);
  run('');
  assert.match(engine.said.at(-1), /\d+ MB.*Type \/natural yes/);
  assert.equal(asked, 0);
  run('yes');
  assert.match(engine.said.at(-1), /50%/);
  run('yes');
  assert.match(engine.said.at(-1), /on its way/);
  assert.equal(asked, 1);
  here = true;
  finish();
  await new Promise((resolve) => setImmediate(resolve));
  assert.match(engine.said.at(-1), /ready/);
  run('');
  assert.match(engine.said.at(-1), /has its natural voice/);
});

test('the room says once that this is not the natural voice', async (t) => {
  const natural = new CrewVoice({ installed: () => false });
  const { app, until } = openApp(t, { natural, talk: 'on' });
  const agent = { id: 'lead', title: 'Lead', harness: 'claude', model: null, status: 'idle', ask: null, feed: [], skills: [], queue: [], turns: 0 };
  const engine = Object.assign(new EventEmitter(), { agents: [agent], tasks: [], problems: [], changes: [], checks: [], proof: {}, limits: {}, keep: 0, auto: false, working: [], inUse: [], meters: {}, survey() {}, refresh() {}, agent: () => agent, say: (text) => (engine.notice = { text, at: Date.now() }) });
  void app.open(new Room(engine, { name: 'bus' }));
  agent.feed.push({ kind: 'done', text: 'Ready.' });
  engine.emit('change');
  await until(() => engine.notice);
  assert.match(engine.notice.text, /computer's own voice/);
});

test('nothing an agent says can become a command for the Windows player', () => {
  assert.match(WINDOWS_PLAYER, /FromBase64String/);
  assert.doesNotMatch(WINDOWS_PLAYER, /Invoke-Expression|iex/i);
});

test('Windows itself accepts the player', { skip: process.platform !== 'win32' }, async () => {
  const { spawnSync } = await import('node:child_process');
  const { stdout } = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', WINDOWS_PLAYER.replace(/\[CrewDraft\.Player\]::Run.*/, '[CrewDraft.Player].Name')], { encoding: 'utf8' });
  assert.equal(stdout.trim(), 'Player');
});
