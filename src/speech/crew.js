// The crew's own voice: the same one on every computer and on crewdraft.dev.
// The model runs in a process of its own that stays for a while, because
// loading it takes longer than speaking.
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { find } from '../harness/process.js';
import { getVoice, hasVoice, HOSTS, megabytes, voiceDir } from './files.js';
import { play, player } from './player.js';
import { loud, RATE, wavFile } from './sound.js';

const WORKER = fileURLToPath(new URL('./worker.js', import.meta.url));
/** A computer that needs longer than this before it can start is better off with its own voice. */
const PATIENCE = 15_000;
/** What it costs to have it, for everybody who is asked. */
export const OFFER = `${megabytes()} MB, downloaded once from ${HOSTS.join(' and ')}`;
/** Letters that are said in a second, about. */
const PACE = 14;
const seconds = (bytes) => bytes / 2 / RATE;

/**
 * How much sound must be ready before it may start, in seconds. A fast computer
 * makes sound quicker than it plays, so it starts at once. A slow one first
 * makes as much as it would fall behind.
 */
export function head({ expected, have, speed }) {
  return Math.max(0.4, (expected - have) * (1 - speed * 0.9));
}

export class CrewVoice {
  constructor({ dir = voiceDir(), platform = process.platform, env = process.env, worker = WORKER, installed = () => hasVoice(dir), fetch = getVoice, patience = PATIENCE } = {}) {
    Object.assign(this, { dir, platform, env, worker, installed, fetch, patience, child: null, ids: 0, ears: new Map() });
  }

  /** Whether it can speak here: the files are there, and something that plays them. */
  get ready() {
    return !this.broken && !this.env.SSH_CONNECTION && !this.env.SSH_TTY && this.installed() && Boolean(player(this.platform, this.env));
  }

  /** Downloads it. Only one at a time. */
  async get({ onProgress, signal } = {}) {
    if (this.getting) return this.getting;
    this.getting = this.fetch({ dir: this.dir, onProgress, signal });
    try {
      await this.getting;
      this.broken = false;
    } finally {
      this.getting = null;
    }
  }

  /** Says once why you hear the computer's voice, or null. */
  why() {
    const text = this.broken || this.failed ? "The natural voice did not work here, so this is your computer's own voice."
      : !this.installed() && !this.getting ? `This is your computer's own voice. /natural gets a better one (${OFFER}).` : null;
    if (!text || this.told === text) return null;
    return (this.told = text);
  }

  /** Gets the model ready before it is needed. */
  warm() {
    if (this.child || !this.ready) return;
    const child = (this.child = spawn(process.execPath, [this.worker, this.dir], { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'], env: this.env }));
    const gone = () => {
      if (this.child === child) this.child = null;
      this.takeSpare()?.kill();
      for (const ear of this.ears.values()) ear({ error: 'The voice stopped.' });
    };
    child.on('error', gone);
    child.on('exit', gone);
    child.stdin.on('error', () => {});
    createInterface({ input: child.stdout }).on('line', (line) => {
      const message = JSON.parse(line);
      // A model that does not load now will not load the next time either.
      if (message.error && !message.id) this.broken = true;
      this.ears.get(message.id)?.(message);
    });
    this.prepare();
    // Quitting CrewDraft does not wait for the voice. The worker sees that and ends.
    for (const one of [child, child.stdin, child.stdout]) one.unref();
  }

  /** The player of Windows starts slowly, so the next one is always ready. */
  prepare() {
    if (this.platform !== 'win32' || this.spare) return;
    const spare = (this.spare = play(player(this.platform, this.env), { env: this.env }));
    spare.on('error', () => {});
    spare.on('exit', () => this.spare === spare && (this.spare = null));
    spare.stdin.on('error', () => {});
    for (const one of [spare, spare.stdin, spare.stdout]) one.unref();
  }

  takeSpare() {
    const { spare } = this;
    this.spare = null;
    for (const one of [spare, spare?.stdin, spare?.stdout]) one?.ref();
    return spare;
  }

  send(message) {
    this.child?.stdin.write(`${JSON.stringify(message)}\n`);
  }

  /**
   * Says it. Resolves with true when it was said to the end, false when it was
   * stopped, and null when no sound came, so another voice can say it.
   */
  async say(text, { voice = 0, onLevel = () => {}, signal } = {}) {
    // Only dots or an emoji: there is nothing to say, and that is not a failure.
    if (signal?.aborted || !/[\p{L}\p{N}]/u.test(text)) return false;
    this.warm();
    if (!this.child) return null;
    this.failed = false;
    const id = ++this.ids;
    const queue = [];
    let wake = () => {};
    const push = (message) => (queue.push(message), wake());
    this.ears.set(id, push);
    const late = setTimeout(() => push({ error: 'It takes too long.' }), this.patience);
    // Keeps CrewDraft running while it speaks, also without the full-screen app.
    this.child.stdout.ref();
    const stop = () => push({ stopped: true });
    signal?.addEventListener('abort', stop, { once: true });
    const next = async () => {
      while (!queue.length) await new Promise((resolve) => (wake = resolve));
      return queue.shift();
    };
    this.send({ id, text, voice });
    const out = player(this.platform, this.env).whole ? new Files(this, onLevel) : new Stream(this, onLevel);
    out.failed = (reason) => push({ error: reason });
    try {
      const said = await this.pass(text, next, out, () => clearTimeout(late));
      this.failed = said === null && !out.heard;
      return this.failed ? null : Boolean(said);
    } finally {
      clearTimeout(late);
      signal?.removeEventListener('abort', stop);
      this.ears.delete(id);
      this.send({ stop: id });
      if (!this.ears.size) this.child?.stdout.unref();
      out.close();
      onLevel(0);
    }
  }

  /** Hands the sound on, once there is enough of it. */
  async pass(text, next, out, started) {
    const ready = [];
    let have = 0;
    let first = null;
    let going = false;
    for (;;) {
      const { sound, left, end, done, stopped, error } = await next();
      if (stopped) return false;
      if (error) return null;
      if (sound) {
        const bytes = Buffer.from(sound, 'base64');
        ready.push({ bytes, end });
        have += seconds(bytes.length);
        first ??= { at: performance.now(), have };
        const speed = (have - first.have) / ((performance.now() - first.at) / 1000 || Infinity);
        const expected = Math.max(text.length / PACE, have + left / PACE);
        if (ready.length > 1 && have >= head({ expected, have, speed })) going = true;
      }
      if (going || done) started();
      if (going || done) for (const { bytes, end: last } of ready.splice(0)) out.add(bytes, last);
      if (done) {
        // Either it ends, or you stop it, or the player gives up.
        const over = out.finish().then((fine) => (fine ? { over: true } : { error: 'No sound.' }));
        const last = await Promise.race([over, next()]);
        return last.over ? true : last.error ? null : false;
      }
    }
  }
}

/** How loud the sound is now, for the bars, from a clock in milliseconds. */
class Bars {
  constructor(onLevel) {
    this.levels = [];
    this.rest = Buffer.alloc(0);
    this.onLevel = onLevel;
  }

  add(bytes) {
    const all = Buffer.concat([this.rest, bytes]);
    const step = (RATE / 20) * 2;
    const whole = all.length - (all.length % step);
    this.levels.push(...loud(all.subarray(0, whole), RATE / 20));
    this.rest = all.subarray(whole);
  }

  follow(clock) {
    clearInterval(this.timer);
    this.timer = setInterval(() => this.onLevel(this.levels[Math.floor(clock() / 50)] ?? 0), 50);
  }

  stop() {
    clearInterval(this.timer);
  }
}

/** One player that gets the sound bit by bit. */
class Stream {
  constructor(crew, onLevel) {
    Object.assign(this, { crew, platform: crew.platform, env: crew.env, bars: new Bars(onLevel), heard: false });
  }

  add(bytes) {
    this.bars.add(bytes);
    if (!this.child) this.start();
    this.child.stdin.write(this.how.lines ? `${bytes.toString('base64')}\n` : bytes);
  }

  start() {
    this.how = player(this.platform, this.env);
    this.child = this.crew.takeSpare() ?? play(this.how, { env: this.env });
    this.crew.prepare();
    this.child.stdin.on('error', () => {});
    this.over = new Promise((resolve) => {
      this.child.on('error', () => resolve(false));
      this.child.on('close', (code) => resolve(code === 0));
    });
    this.over.then((fine) => !fine && this.failed('The sound cannot be played.'));
    if (this.how.lines) {
      // Windows tells how far it is, so the bars wait when the sound does.
      let at = 0;
      createInterface({ input: this.child.stdout }).on('line', (line) => {
        if (line === 'none') return this.failed('There is no speaker.');
        at = Number(line) || 0;
        if (at) this.heard = true;
      });
      this.bars.follow(() => at);
    } else {
      this.child.stdout.resume();
      const start = Date.now();
      this.bars.follow(() => {
        if (Date.now() - start > 500) this.heard = true;
        return Date.now() - start;
      });
    }
  }

  async finish() {
    if (!this.child) return false;
    if (this.how.lines) this.child.stdin.write('end\n');
    else this.child.stdin.end();
    return this.over;
  }

  close() {
    this.bars.stop();
    this.failed = () => {};
    this.child?.kill();
  }
}

/** For the Mac: one file for each sentence. The next one is ready before this one ends. */
class Files {
  constructor({ env }, onLevel) {
    Object.assign(this, { env, onLevel, heard: false, sentence: [], count: 0, last: Promise.resolve(true) });
    this.dir = mkdtempSync(path.join(tmpdir(), 'crewdraft-tell-'));
  }

  add(bytes, end) {
    this.sentence.push(bytes);
    if (end) this.flush();
  }

  flush() {
    const sound = Buffer.concat(this.sentence.splice(0));
    if (!sound.length) return;
    const file = path.join(this.dir, `${++this.count}.wav`);
    writeFileSync(file, wavFile(sound));
    this.last = this.last.then((fine) => fine && this.play(file, sound));
    this.last.then((fine) => !fine && this.failed('The sound cannot be played.'));
  }

  play(file, sound) {
    if (this.closed) return false;
    const program = find('afplay', this.env);
    const child = (this.child = play({ file: program.file, args: [...program.before, file] }, { env: this.env }));
    child.stdout.resume();
    this.bars = new Bars(this.onLevel);
    this.bars.add(sound);
    const start = Date.now();
    this.bars.follow(() => Date.now() - start);
    return new Promise((resolve) => {
      child.on('error', () => resolve(false));
      child.on('close', (code) => {
        this.bars.stop();
        if (code === 0) this.heard = true;
        resolve(code === 0);
      });
    });
  }

  finish() {
    this.flush();
    return this.last;
  }

  close() {
    this.closed = true;
    this.failed = () => {};
    this.bars?.stop();
    this.child?.kill();
    try {
      rmSync(this.dir, { recursive: true, force: true });
    } catch {
      // It is small, and in the temporary folder.
    }
  }
}
