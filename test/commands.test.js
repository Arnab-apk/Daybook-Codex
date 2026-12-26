import { test } from 'node:test';
import assert from 'node:assert/strict';
import { amount, COMMANDS, suggest } from '../src/tui/commands.js';
import { Room } from '../src/tui/room.js';
import { Scouting } from '../src/tui/scouting.js';
import { startDictation, WINDOWS_H } from '../src/voice.js';
import { openApp } from './helpers/screen.js';
import { EventEmitter } from 'node:events';

const LEAD = 'lead';
/** An engine that only writes down what it is asked. */
function pretend() {
  const asked = [];
  const agent = (id, title) => ({ id, title, harness: 'claude', model: null, status: 'free', ask: null, feed: [], skills: [], queue: [], turns: 0 });
  const meter = (unit, limit, perTurn) => ({ show: (n) => `${n}`, unit, spent: 0, limit, perTurn });
  const engine = Object.assign(new EventEmitter(), {
    asked, agents: [agent(LEAD, 'Lead'), agent('frontend', 'Frontend'), agent('backend', 'Backend'), agent('tester', 'Tester')],
    tasks: [], problems: [], changes: [], checks: [], proof: {}, limits: {}, keep: 0, auto: false, working: [], inUse: [],
    meters: { usd: meter('', 5, 1), tokens: meter(' tokens', 2e6, 4e5) },
    survey() {}, refresh() {}, agent: (id) => engine.agents.find((a) => a.id === id),
    say: (text) => (engine.notice = { text, at: Date.now() }),
  });
  for (const name of ['plan', 'message', 'stop', 'stopAll', 'toggleAuto', 'setKeep', 'setLimit', 'toggleIsolate', 'approve', 'deny', 'start', 'changeBudget']) engine[name] = (...a) => void asked.push([name, ...a]);
  return engine;
}

function openRoom(t, options) {
  const engine = pretend();
  const app = openApp(t, options);
  const room = new Room(engine, { name: 'bus' });
  const closed = app.app.open(room);
  return { ...app, engine, room, closed, asked: engine.asked };
}

test('/ lists the commands, filters them and runs the chosen one', async (t) => {
  const { type, until, screen, asked } = openRoom(t);
  type('/');
  await until('/plan');
  assert.match(screen(), /1 of \d+/);
  type('p');
  type('l');
  await until(() => !screen().includes('/start'));
  type('\t');
  for (const ch of 'a login page') type(ch);
  type('\r');
  assert.deepEqual(asked, [['plan', 'a login page']]);
  // Without words it asks for them.
  type('/');
  type('\r');
  await until('Plan ›');
});

test('/tell finds the agent from the start of its name, and needs a message', async (t) => {
  const { type, until, asked, room } = openRoom(t);
  for (const key of ['/', 't', 'e', '\r']) type(key);
  await until('/tell backend');
  assert.deepEqual(asked, []);
  for (const key of ['b', '\r']) type(key);
  for (const ch of 'use sqlite') type(ch);
  type('\r');
  assert.deepEqual(asked, [['message', 'backend', 'use sqlite']]);
  assert.equal(room.agent.id, 'backend');
});

test('/stop stops one agent or everyone, and says when a name is wrong', async (t) => {
  const { type, until, engine, asked, room } = openRoom(t);
  engine.agent('tester').status = 'working';
  const say = (text) => [...text].forEach((ch) => type(ch));
  say('/stop tester\r');
  assert.deepEqual(asked, [['stop', 'tester']]);
  say('/stop nobody\r');
  await until('There is no agent called nobody.');
  assert.equal(asked.length, 1);
  assert.ok(room.input);
  type('\x1b');
  say('/stop all\r');
  assert.deepEqual(asked.at(-1), ['stopAll']);
});

test('/budget and /limits take an amount, and nothing else', async (t) => {
  const { type, until, asked } = openRoom(t);
  const say = (text) => [...text].forEach((ch) => type(ch));
  say('/budget 500k\r');
  say('/budget $7.5\r');
  say('/limits 20\r');
  assert.deepEqual(asked, [['setLimit', 'tokens', 500_000], ['setLimit', 'usd', 7.5], ['setKeep', 20]]);
  say('/budget lots\r');
  await until('Say dollars for Claude Code');
  type('\x1b');
  say('/limits 95\r');
  await until('from 0 to 90');
  assert.equal(asked.length, 3);
  assert.deepEqual([amount('5'), amount('2m'), amount('$2m'), amount('0'), amount('5000'), amount('5k'), amount('-1')], [{ meter: 'usd', limit: 5 }, { meter: 'tokens', limit: 2e6 }, null, null, null, null, null]);
});

test('an unknown command does nothing, and every command has a name of its own', async (t) => {
  const { type, until, asked, room } = openRoom(t);
  [...'/deploy\r'].forEach((ch) => type(ch));
  await until('There is no command /deploy.');
  assert.deepEqual(asked, []);
  type('\x1b');
  assert.equal(room.input, null);
  assert.equal(new Set(COMMANDS.map((c) => c.name)).size, COMMANDS.length);
  for (const c of COMMANDS) assert.equal(suggest(c.name)[0].command.name, c.name);
});

test('voice: words fill the message, and the field opens again for the next one', async (t) => {
  let asked = 0;
  const { type, until, app, asked: sent, room } = openRoom(t, { speak: async () => (asked++, 'Speak now.') });
  type('\x14');
  await until('Speak now. Then press Enter.');
  assert.equal(asked, 1);
  type('Yes, and stop all of it.');
  type('\r');
  assert.deepEqual(sent, [['message', LEAD, 'Yes, and stop all of it.']]);
  assert.ok(room.input);
  type('\x1b'); // Ends the voice typing first.
  assert.equal(app.voice, null);
  assert.ok(room.input);
  type('\x1b');
  assert.equal(room.input, null);
});

test('voice: spoken words never press keys when no text field is open', async (t) => {
  const { type, engine, asked, app, screen, until } = openRoom(t);
  engine.agents[0].ask = { kind: 'permission', text: 'rm -rf /' };
  await until('wants your OK');
  type('yes stop all quit');
  type('y n S q');
  type('No.');
  type('see');
  type('gy');
  assert.deepEqual(asked, []);
  assert.ok(screen().includes('crewdraft'));
  // One key at a time still works, and so does a key that is held down.
  type('n');
  type('++-');
  assert.deepEqual(asked.map((a) => a[0]), ['deny', 'changeBudget', 'changeBudget', 'changeBudget']);
  const picked = app.open(new Scouting({ idea: 'x', find: () => new Promise(() => {}), catalog: 1 }));
  type('\x14'); // Nothing to type in: nothing to speak in.
  assert.equal(app.voice, null);
  type('\x1b');
  await picked;
});

test('voice: opens what the computer has, or says which key does', async () => {
  let pressed = 0;
  const run = async () => (pressed++, true);
  const ear = () => {}; // On a computer with a microphone the real one goes on for ten minutes.
  assert.equal(await startDictation({ platform: 'win32', env: {}, run, ear }), 'Speak now.');
  assert.equal(await startDictation({ platform: 'win32', env: {}, run: async () => false, ear }), 'Press Windows + H and speak.');
  assert.match(await startDictation({ platform: 'win32', env: { SSH_CONNECTION: '1' }, run }), /your own computer/);
  assert.match(await startDictation({ platform: 'darwin', env: {}, run }), /dictation key/);
  assert.match(await startDictation({ platform: 'linux', env: {}, run }), /your own computer/);
  assert.equal(await startDictation({ platform: 'linux', env: { WSL_DISTRO_NAME: 'Ubuntu' }, run }), 'Press Windows + H and speak.');
  assert.equal(pressed, 1);
  // Only the keys Windows and H, and both are let go again.
  assert.deepEqual([...WINDOWS_H.matchAll(/keybd_event\((0x..), 0, (\d)/g)].map((m) => `${m[1]}:${m[2]}`), ['0x5B:0', '0x48:0', '0x48:2', '0x5B:2']);
});
