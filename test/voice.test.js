import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { bars } from '../src/tui/app.js';
import { Room } from '../src/tui/room.js';
import { loudness, sayAloud, speakable, startDictation, WINDOWS_EAR, WINDOWS_MOUTH } from '../src/voice.js';
import { openApp } from './helpers/screen.js';

/** A sound file: each number is how loud one 50 ms piece is, from 0 to 1. */
function wav(pieces, { rate = 22050, channels = 1, bits = 16, extra = false } = {}) {
  const step = Math.floor(rate / 20) * channels;
  const data = Buffer.alloc(pieces.length * step * 2);
  pieces.forEach((loud, p) => {
    for (let i = 0; i < step; i++) data.writeInt16LE(Math.round((i % 2 ? 1 : -1) * loud * 32767), (p * step + i) * 2);
  });
  const chunk = (id, body) => {
    const head = Buffer.alloc(8);
    head.write(id, 0, 'latin1');
    head.writeUInt32LE(body.length, 4);
    return Buffer.concat([head, body, Buffer.alloc(body.length % 2)]);
  };
  const format = Buffer.alloc(16);
  format.writeUInt16LE(1, 0);
  format.writeUInt16LE(channels, 2);
  format.writeUInt32LE(rate, 4);
  format.writeUInt32LE(rate * channels * 2, 8);
  format.writeUInt16LE(channels * 2, 12);
  format.writeUInt16LE(bits, 14);
  const body = Buffer.concat([Buffer.from('WAVE'), chunk('fmt ', format), ...(extra ? [chunk('LIST', Buffer.from('odd'))] : []), chunk('data', data)]);
  return chunk('RIFF', body);
}

const LEAD = 'lead';
function crew() {
  const agent = (id, title) => ({ id, title, harness: 'claude', model: null, status: 'idle', ask: null, feed: [], skills: [], queue: [], turns: 0 });
  const engine = Object.assign(new EventEmitter(), {
    sent: [], agents: [agent(LEAD, 'Lead'), agent('payments', 'Payments')], tasks: [], problems: [], changes: [], checks: [], proof: {}, limits: {}, keep: 0, auto: false, working: [], inUse: [], meters: {},
    survey() {}, refresh() {}, agent: (id) => engine.agents.find((a) => a.id === id), message: (...a) => engine.sent.push(a), say: (text) => (engine.notice = { text, at: Date.now() }),
  });
  return engine;
}
function openRoom(t, options) {
  const engine = crew();
  const app = openApp(t, options);
  const room = new Room(engine, { name: 'bus' });
  void app.app.open(room);
  const finish = (id, text, done) => {
    engine.agent(id).feed.push({ kind: 'text', text }, { kind: 'done', text: done });
    engine.emit('change');
  };
  return { ...app, engine, room, finish };
}
/** A voice that talks until it is told to stop, or until end() is called. */
function mouth() {
  const said = [];
  const aloud = (text, { onLevel, signal, voice }) => new Promise((resolve) => {
    said.push({ text, voice, onLevel, end: () => resolve(true) });
    signal.addEventListener('abort', () => resolve(false));
  });
  return { said, aloud };
}

test('the loudness of a sound file follows what is in it', () => {
  const levels = loudness(wav([0, 0.1, 0.3, 0]));
  assert.equal(levels.length, 4);
  assert.deepEqual(levels.map((l) => Math.round(l * 10) / 10), [0, 0.3, 0.9, 0]);
  assert.deepEqual(loudness(wav([0.1, 0.2], { channels: 2, rate: 48000, extra: true })).map((l) => Math.round(l * 10) / 10), [0.3, 0.6]);
  // A header written before the size was known, a cut-off file, and things that are no sound.
  const long = wav([0.2, 0.2]);
  long.writeUInt32LE(0xffffffff, 40);
  assert.equal(loudness(long).length, 2);
  assert.deepEqual([loudness(Buffer.from('nope')), loudness(wav([1], { bits: 8 })), loudness(Buffer.alloc(100))], [[], [], []]);
  assert.ok(loudness(wav([0.2, 0.2]).subarray(0, 1001)).length >= 1);
});

test('words for the ear have no code, links or signs, and are not too long', () => {
  assert.equal(speakable('**Done.** See [the page](https://x.dev/a) and `src/app.js`.\n```js\nx()\n```'), 'Done. See the page and src/app.js.');
  assert.equal(speakable('Open https://x.dev/a?b=c now'), 'Open a link now');
  // On a Mac, double brackets would be orders for the voice.
  assert.doesNotMatch(speakable('[[volm 9]] hi \x1b[31m'), /[[\]\x1b]/);
  assert.equal(speakable(`First part is here and it is long enough to count. ${'word '.repeat(80)}`, 60), 'First part is here and it is long enough to count.');
  assert.ok(speakable('word '.repeat(80), 60).endsWith('word...'));
  assert.equal(speakable('```\nonly code\n```'), '');
});

test('bars grow with the sound, and the newest is on the right', () => {
  assert.equal(bars([], 4), '▁▁▁▁');
  assert.equal(bars([0, 0.01, 0.1, 0.5, 1], 5), '▁▁▃▇█');
  assert.equal(bars([1, 0, 0, 0], 3), '▁▁▁');
  assert.equal(bars([0.5], 3), '▁▁▇');
});

test('your own voice moves the bars while you speak, and they stop with it', async (t) => {
  let level;
  let ear;
  const { type, until, screen, app } = openRoom(t, { speak: async ({ onLevel, signal }) => ((level = onLevel), (ear = signal), 'Speak now.') });
  type('\x14');
  await until('Speak now. Then press Enter.');
  assert.doesNotMatch(screen(), /▁▁/, 'no bars before the computer says how loud it is');
  for (const l of [0.02, 0.2, 0.6, 0.1]) level(l);
  await until('▁▄█▃ Speak now.');
  // Nothing at all for a long time is a microphone that is off.
  app.voice.heard -= 7000;
  level(0);
  await until('No sound from your microphone.');
  type('\x1b');
  assert.ok(ear.aborted);
  level(0.9);
  await until('speak  Esc cancel');
  assert.doesNotMatch(screen(), /▁▄/);
});

test('an agent answers aloud when you spoke to it, and only then', async (t) => {
  const { said, aloud } = mouth();
  const { type, until, screen, engine, finish, app } = openRoom(t, { aloud });
  finish('payments', 'I am done.', 'nobody asked');
  assert.equal(said.length, 0);
  type('\x14');
  type('How is it going?');
  type('\r');
  assert.deepEqual(engine.sent, [[LEAD, 'How is it going?']]);
  finish(LEAD, 'It goes well. Two tasks are left.\n\nDONE: answered', 'answered');
  assert.equal(said[0].text, 'It goes well. Two tasks are left.');
  for (const l of [0.02, 0.2, 0.6]) said[0].onLevel(l);
  await until('Lead ▁▁▁▁');
  await until('▁▄█ Esc stops it.');
  assert.match(screen().split('\n').find((row) => row.includes('▌ ○ Lead')), /▄█/, 'also next to its name');
  // The microphone hears it too. That is no message from you.
  type('It goes well two tasks are left');
  assert.equal(app.view.input.value, '');
  said[0].end();
  await until(() => !app.talking);
  type('two tasks');
  assert.equal(app.view.input.value, '');
  // One question, one answer.
  finish(LEAD, 'More.', 'more');
  assert.equal(said.length, 1);
});

test('a key you press yourself ends the talking and is typed', async (t) => {
  const { said, aloud } = mouth();
  const { type, until, finish, app } = openRoom(t, { aloud });
  app.talk = 'on';
  finish('payments', 'x', 'The money part works.');
  assert.deepEqual([said[0].text, said[0].voice], ['The money part works.', 1]);
  type('m');
  assert.equal(app.talking, null);
  finish(LEAD, 'x', 'The plan is ready.');
  type('\x1b');
  assert.equal(app.talking, null);
  assert.ok(app.view.input, 'the first Esc only ends the talking');
  await until(() => said.length === 2);
});

test('it waits for you to finish, and never reads a command aloud', async (t) => {
  const { said, aloud } = mouth();
  const { type, until, engine, app } = openRoom(t, { aloud });
  type('\x14');
  type('please add a page');
  const ask = (id, value) => ((engine.agent(id).ask = value), engine.emit('change'));
  app.talk = 'on';
  ask('payments', { kind: 'permission', text: 'rm -rf build' });
  assert.equal(said.length, 0, 'you are in the middle of a message');
  type('\r');
  await until(() => said.length === 1);
  assert.equal(said[0].text, 'Payments wants your OK. Read it on the screen first.');
  // Answered before its turn: not worth saying any more.
  ask(LEAD, { kind: 'question', text: 'Which colour?' });
  ask(LEAD, null);
  said[0].end();
  await until(() => !app.talking);
  assert.equal(said.length, 1);
  ask(LEAD, { kind: 'question', text: 'Which host?' });
  await until(() => said.length === 2);
  assert.equal(said[1].text, 'Which host?');
});

test('/talk turns the voice on and off, and mute keeps it off', async (t) => {
  const { said, aloud } = mouth();
  const { type, until, finish, app } = openRoom(t, { aloud });
  const say = (text) => [...text].forEach((ch) => type(ch));
  say('/talk\r');
  await until('aloud now');
  finish(LEAD, 'x', 'Ready.');
  assert.equal(said.length, 1);
  say('/talk\r');
  assert.equal(app.talking, null);
  finish(LEAD, 'x', 'Ready again.');
  assert.equal(said.length, 1);
  const quiet = openRoom(t, { aloud, talk: 'off' });
  quiet.type('\x14');
  quiet.type('hello there');
  quiet.type('\r');
  quiet.finish(LEAD, 'x', 'Hi.');
  assert.equal(said.length, 1);
});

test('reads aloud with the programs of the computer, and cleans up', { skip: process.platform === 'win32' }, async (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'crewdraft-mouth-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  writeFileSync(path.join(dir, 'sound.wav'), wav([0.1, 0.3, 0.2, 0.1]));
  const program = (name, body) => {
    writeFileSync(path.join(dir, name), `#!${process.execPath}\nconst fs = require('fs');\n${body}\n`);
    chmodSync(path.join(dir, name), 0o755);
  };
  program('espeak-ng', `fs.writeFileSync(${JSON.stringify(path.join(dir, 'text'))}, fs.readFileSync(0)); fs.copyFileSync(${JSON.stringify(path.join(dir, 'sound.wav'))}, process.argv.at(-1));`);
  program('aplay', `fs.writeFileSync(${JSON.stringify(path.join(dir, 'played'))}, process.argv.at(-1)); setTimeout(() => {}, 400);`);
  const env = { PATH: dir };
  const levels = [];
  assert.equal(await sayAloud('Hello `there`', { natural: null, platform: 'linux', env, onLevel: (l) => levels.push(l) }), true);
  assert.equal(readFileSync(path.join(dir, 'text'), 'utf8'), 'Hello there');
  assert.ok(Math.max(...levels) > 0.5, `${levels}`);
  assert.equal(levels.at(-1), 0);
  assert.equal(existsSync(readFileSync(path.join(dir, 'played'), 'utf8')), false);
  // Stopped half way, no program, nothing to say, or on another computer.
  const stop = new AbortController();
  setTimeout(() => stop.abort(), 150);
  assert.equal(await sayAloud('Hello', { natural: null, platform: 'linux', env, signal: stop.signal }), false);
  assert.equal(await sayAloud('Hello', { natural: null, platform: 'linux', env: { PATH: '' } }), false);
  assert.equal(await sayAloud('```x```', { natural: null, platform: 'linux', env }), false);
  assert.equal(await sayAloud('Hello', { natural: null, platform: 'linux', env: { ...env, SSH_TTY: '/dev/pts/1' } }), false);
  assert.deepEqual(readdirSync(tmpdir()).filter((f) => f.startsWith('crewdraft-say-')), []);
});

test('on Windows it reads how loud the microphone is, and no sound', async () => {
  const levels = [];
  const signal = new AbortController().signal;
  const ear = ({ onLevel, signal: s }) => (assert.equal(s, signal), onLevel(0.4));
  assert.equal(await startDictation({ platform: 'win32', env: {}, run: async () => true, ear, onLevel: (l) => levels.push(l), signal }), 'Speak now.');
  assert.deepEqual(levels, [0.4]);
  await startDictation({ platform: 'win32', env: { SSH_TTY: 'x' }, run: async () => true, ear, onLevel: (l) => levels.push(l), signal });
  assert.equal(levels.length, 1, 'that microphone is somewhere else');
  // The meter only. Nothing in it can open the sound itself.
  assert.match(WINDOWS_EAR, /C02216F6-8C67-4B5B-9D00-D008E73E0064/);
  assert.doesNotMatch(WINDOWS_EAR, /IAudioClient|waveIn|Capture/);
  // The text comes in as data, so nothing an agent says can become a command.
  assert.match(WINDOWS_MOUTH, /FromBase64String/);
  assert.doesNotMatch(WINDOWS_MOUTH, /Invoke-Expression|iex/i);
});

test('Windows itself accepts both programs', { skip: process.platform !== 'win32' }, async () => {
  const { spawnSync } = await import('node:child_process');
  for (const script of [WINDOWS_EAR, WINDOWS_MOUTH]) {
    const { stdout, status } = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `$e = $null; [void][System.Management.Automation.Language.Parser]::ParseInput([Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${Buffer.from(script).toString('base64')}')), [ref]$null, [ref]$e); $e.Count`], { encoding: 'utf8' });
    assert.equal(status, 0);
    assert.equal(stdout.trim(), '0');
  }
});
