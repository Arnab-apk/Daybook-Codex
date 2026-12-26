// Turns text into speech on this computer, with Kyutai's Pocket TTS model. The
// model works in small steps of 80 ms, so it can be stopped at any moment. The
// same words with the same voice give the same sound on every computer: chance
// comes from a fixed seed, and the runtime is the same WebAssembly everywhere.
//
// The order of the steps follows pocket_tts_onnx.py by KevinAHM and Kyutai's
// pocket-tts (MIT).
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { Worker } from 'node:worker_threads';

/** The setting that people liked best in Kyutai's own test of this model. */
const TEMPERATURE = 0.3;
const SEED = 42;
/** Above this the model says that the sentence is over. */
const OVER = -4;
const FRAMES_A_SECOND = 12.5;
/** More room is added in steps, because a bigger memory is a slower one. */
const ROOM = 32;

/** The parts of a protobuf message, as [field, value]. A value is a number or bytes. */
function* parts(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let at = 0;
  const number = () => {
    let value = 0;
    for (let shift = 1; ; shift *= 128) {
      const byte = bytes[at++];
      value += (byte & 127) * shift;
      if (byte < 128) return value;
    }
  };
  while (at < bytes.length) {
    const tag = number();
    const kind = tag & 7;
    if (kind === 0) yield [tag >>> 3, number()];
    else if (kind === 2) {
      const size = number();
      yield [tag >>> 3, bytes.subarray(at, (at += size))];
    } else if (kind === 5) yield [tag >>> 3, view.getFloat32((at += 4) - 4, true)];
    else throw new Error('This is not a word list we can read.');
  }
}

/** Cuts text into the word pieces that the model knows (a SentencePiece unigram model). */
export class Pieces {
  constructor(bytes) {
    this.ids = new Map();
    this.bytes = new Map();
    this.longest = 1;
    let lowest = Infinity;
    let id = 0;
    for (const [field, value] of parts(bytes)) {
      if (field !== 1) continue;
      const { 1: name, 2: score = 0, 3: kind = 1 } = Object.fromEntries(parts(value));
      const text = Buffer.from(name).toString('utf8');
      if (kind === 6) this.bytes.set(parseInt(text.slice(3, 5), 16), id);
      else if (kind === 1 || kind === 4) {
        this.ids.set(text, { id, score });
        this.longest = Math.max(this.longest, text.length);
        lowest = Math.min(lowest, score);
      }
      id++;
    }
    this.strange = lowest - 10;
  }

  encode(text) {
    const all = `▁${text.replaceAll(' ', '▁')}`;
    const best = [{ score: 0 }];
    for (let end = 1; end <= all.length; end++) {
      for (let from = Math.max(0, end - this.longest); from < end; from++) {
        if (!best[from]) continue;
        const known = this.ids.get(all.slice(from, end));
        // A sign that is in no piece is written as its bytes.
        const single = from === end - [...all.slice(from, end)][0].length;
        if (!known && !single) continue;
        const score = best[from].score + (known?.score ?? this.strange);
        if (!best[end] || score > best[end].score) best[end] = { score, from, ids: known ? [known.id] : [...Buffer.from(all.slice(from, end))].map((b) => this.bytes.get(b) ?? 0) };
      }
    }
    const ids = [];
    for (let end = all.length; end > 0; end = best[end].from) ids.unshift(...best[end].ids);
    return ids;
  }
}

/** Reads the numbers in a .safetensors file. */
export function tensors(bytes) {
  const size = Number(bytes.readBigUInt64LE(0));
  const list = JSON.parse(bytes.toString('utf8', 8, 8 + size));
  delete list.__metadata__;
  return Object.fromEntries(Object.entries(list).map(([name, { dtype, shape, data_offsets: [from, to] }]) => {
    const raw = Uint8Array.from(bytes.subarray(8 + size + from, 8 + size + to)).buffer;
    const Kind = { F32: Float32Array, I64: BigInt64Array }[dtype];
    return [name, { shape, data: Kind ? new Kind(raw) : null }];
  }));
}

/**
 * The model was saved with a memory of a fixed 1000 steps, 49 MB that is copied
 * for every 80 ms of sound. It only looks at the steps that are filled, so the
 * size may be open. In the file, "1000" (08 e8 07) and "any size, named x"
 * (12 01 78) are both three bytes.
 */
export function openMemory(model) {
  const fixed = Buffer.from('0a0208020a0208010a0308e8070a0208100a020840', 'hex');
  const open = Buffer.from('0a0208020a0208010a031201780a0208100a020840', 'hex');
  const copy = Buffer.from(model);
  let found = 0;
  for (let at = copy.indexOf(fixed); at >= 0; at = copy.indexOf(fixed, at + 1), found++) open.copy(copy, at);
  if (!found) throw new Error('The voice model is not the one we know.');
  return copy;
}

/** Small steps of chance that are the same every time (mulberry32), as normal numbers. */
function chance(seed) {
  let state = seed;
  const next = () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), state | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return () => Math.sqrt(-2 * Math.log(next() || 1e-9)) * Math.cos(2 * Math.PI * next());
}

/** Sentences, each short enough for the model. */
export function sentences(text, most = 240) {
  const clean = text.replace(/[‘’ʼ]/g, "'").replace(/[“”„«»"]/g, '').replace(/\s*[–—]\s*/g, ', ').replace(/…/g, '...').replace(/\s+/g, ' ').trim();
  const found = clean.match(/.+?(?:[.!?]+(?=\s)|$)/g) ?? [];
  const out = [];
  for (let one of found.map((s) => s.trim())) {
    while (one.length > most) {
      const cut = Math.max(one.lastIndexOf(', ', most), one.lastIndexOf('; ', most)) + 1 || one.lastIndexOf(' ', most) + 1 || most;
      out.push(one.slice(0, cut).trim());
      one = one.slice(cut).trim();
    }
    if (/[\p{L}\p{N}]/u.test(one)) out.push(one);
  }
  // The model learned from sentences that begin and end like one.
  return out.map((s) => s[0].toUpperCase() + s.slice(1)).map((s) => (/[\p{L}\p{N})]$/u.test(s) ? `${s}.` : s));
}

/**
 * The runtime was made for web pages. To use more than one thread it first
 * fetches its own file and gives it a new address, which Node.js cannot import.
 * Here the file simply keeps the address that it has.
 */
function useFiles() {
  const { fetch } = globalThis;
  const { createObjectURL, revokeObjectURL } = URL;
  const ours = (it) => typeof it === 'string' && it.startsWith('file:');
  globalThis.fetch = (it, ...more) => (ours(it) ? Promise.resolve({ blob: async () => it }) : fetch(it, ...more));
  URL.createObjectURL = (it) => (ours(it) ? it : createObjectURL(it));
  URL.revokeObjectURL = (it) => (ours(it) ? undefined : revokeObjectURL(it));
}

async function runtime(dir, threads) {
  useFiles();
  const ort = await import(pathToFileURL(path.join(dir, 'ort.mjs')).href);
  ort.env.wasm.numThreads = threads;
  ort.env.wasm.wasmPaths = { mjs: pathToFileURL(path.join(dir, 'ort-wasm-simd-threaded.mjs')).href };
  ort.env.wasm.wasmBinary = readFileSync(path.join(dir, 'ort-wasm-simd-threaded.wasm'));
  ort.env.logLevel = 'error';
  const load = (name, change = (b) => b) => ort.InferenceSession.create(change(readFileSync(path.join(dir, name))), { executionProviders: ['wasm'], logSeverityLevel: 3, enableCpuMemArena: false, enableMemPattern: false });
  return { ort, load };
}

/** The memory of a model before it has heard anything. */
function empty(ort, { dtype, shape, fill }) {
  const size = shape.reduce((a, b) => a * b, 1);
  const Kind = { float32: Float32Array, int64: BigInt64Array, bool: Uint8Array }[dtype];
  const value = { nan: NaN, ones: 1, zeros: 0, empty: 0 }[fill];
  return new ort.Tensor(dtype, new Kind(size).fill(dtype === 'int64' ? BigInt(value) : value), shape);
}

/** Runs a step, and keeps what the model has to remember for the next one. */
async function step(session, feeds, state, manifest) {
  const result = await session.run({ ...feeds, ...state });
  for (const { input_name: from, output_name: to } of manifest) state[from] = result[to];
  return result;
}

/** The last model: it makes sound of what the others decided. */
export async function openSound(dir) {
  const { ort, load } = await runtime(dir, 1);
  const { mimi_state_manifest: plan } = JSON.parse(readFileSync(path.join(dir, 'bundle.json'), 'utf8'));
  const session = await load('mimi_decoder.onnx');
  let state;
  return async ({ latent, first }) => {
    if (first) state = Object.fromEntries(plan.map((entry) => [entry.input_name, empty(ort, entry)]));
    return (await step(session, { latent: new ort.Tensor('float32', latent, [1, latent.length / 32, 32]) }, state, plan))[session.outputNames[0]].data;
  };
}

/** The same in a thread of its own, so the next words are decided while the last ones become sound. */
async function soundThread(dir) {
  const thread = new Worker(new URL('./sound-thread.js', import.meta.url), { workerData: dir });
  const waiting = [];
  const settle = (how, value) => waiting.shift()?.[how](value);
  await new Promise((resolve, reject) => {
    thread.once('message', resolve);
    thread.once('error', reject);
  });
  thread.on('message', (sound) => (sound.problem ? settle('reject', new Error(sound.problem)) : settle('resolve', sound)));
  thread.on('error', (error) => waiting.splice(0).forEach(({ reject }) => reject(error)));
  return (work) => {
    const sound = new Promise((resolve, reject) => waiting.push({ resolve, reject }));
    // Somebody who was stopped does not wait for it any more.
    sound.catch(() => {});
    thread.postMessage(work);
    return sound;
  };
}

export class Speaker {
  /** Loads the model from a folder with the files of files.js. */
  static async open(dir) {
    // Up to three threads add the numbers up in the same order, so the sound is
    // the same on every computer. Two leave more of it to the crew.
    const { ort, load } = await runtime(dir, 2);
    const me = new Speaker();
    Object.assign(me, { ort, dir, plan: JSON.parse(readFileSync(path.join(dir, 'bundle.json'), 'utf8')), pieces: new Pieces(readFileSync(path.join(dir, 'tokenizer.model'))), voices: new Map() });
    const sound = soundThread(dir);
    sound.catch(() => {});
    me.words = await load('text_conditioner.onnx');
    me.main = await load('flow_lm_main.onnx', openMemory);
    me.flow = await load('flow_lm_flow.onnx');
    me.sound = await sound;
    return me;
  }

  tensor(type, data, dims) {
    return new this.ort.Tensor(type, data, dims);
  }

  /** What the model remembers after it has heard a voice. */
  voice(name) {
    if (!this.voices.has(name)) {
      const saved = tensors(readFileSync(path.join(this.dir, `${name}.safetensors`)));
      const state = {};
      for (const entry of this.plan.flow_lm_state_manifest) {
        const cache = saved[`${entry.module}/cache`];
        if (entry.key === 'cache') state[entry.input_name] = this.tensor('float32', cache.data, cache.shape);
        else if (entry.key === 'step') state[entry.input_name] = this.tensor('int64', BigInt64Array.of(BigInt(cache.shape[2])), entry.shape);
        else state[entry.input_name] = empty(this.ort, entry);
      }
      this.voices.set(name, { state, used: saved[`${this.plan.flow_lm_state_manifest[0].module}/cache`].shape[2] });
    }
    return this.voices.get(name);
  }

  /** The same memory with place for `slots` steps. */
  grow(state, used, slots) {
    const next = { ...state };
    for (const { key, input_name: name } of this.plan.flow_lm_state_manifest) {
      if (key !== 'cache') continue;
      const { dims: [two, one, had, ...rest], data } = state[name];
      const step = rest[0] * rest[1];
      const bigger = new Float32Array(two * slots * step).fill(NaN);
      for (let half = 0; half < two; half++) bigger.set(data.subarray(half * had * step, (half * had + used) * step), half * slots * step);
      next[name] = this.tensor('float32', bigger, [two, one, slots, ...rest]);
    }
    return next;
  }

  /**
   * Says one sentence. Gives pieces of sound as they are ready: numbers from -1
   * to 1, 24,000 a second. Ends early when `stopped()` is true.
   */
  async *say(sentence, voice, { stopped = () => false } = {}) {
    const { flow_lm_state_manifest: plan } = this.plan;
    const normal = chance(SEED);
    const spread = Math.sqrt(TEMPERATURE);
    const ids = this.pieces.encode(sentence);
    const heard = this.voice(voice);
    let used = heard.used;
    let slots = used + ids.length + ROOM;
    let state = this.grow(heard.state, used, slots);
    const words = (await this.words.run({ token_ids: this.tensor('int64', BigInt64Array.from(ids, BigInt), [1, ids.length]) }))[this.words.outputNames[0]];
    await step(this.main, { sequence: this.tensor('float32', new Float32Array(0), [1, 0, 32]), text_embeddings: this.tensor('float32', words.data, [1, ids.length, 1024]) }, state, plan);
    used += ids.length;
    const nothing = this.tensor('float32', new Float32Array(0), [1, 0, 1024]);
    const from = this.tensor('float32', Float32Array.of(0), [1, 1]);
    const to = this.tensor('float32', Float32Array.of(1), [1, 1]);
    // Never longer than about twice what these words need.
    const most = Math.ceil((ids.length / 3 + 2) * FRAMES_A_SECOND);
    const tail = sentence.split(' ').length <= 4 ? 5 : 3;
    let last = new Float32Array(32).fill(NaN);
    let over = null;
    let ready = [];
    // Sound that is being made, the oldest first, and how many of it are done.
    const making = [];
    let made = 0;
    let started = false;
    for (let frame = 0; frame < most; frame++) {
      // Finished sound and a message to stop can come in here.
      await new Promise((resolve) => setImmediate(resolve));
      if (stopped()) return;
      if (used + 1 > slots) state = this.grow(state, used, (slots += ROOM));
      const out = await step(this.main, { sequence: this.tensor('float32', last, [1, 1, 32]), text_embeddings: nothing }, state, plan);
      used++;
      if (over === null && out.eos_logit.data[0] > OVER) over = frame;
      const noise = Float32Array.from({ length: 32 }, () => normal() * spread);
      const { flow_dir: way } = await this.flow.run({ c: out.conditioning, s: from, t: to, x: this.tensor('float32', noise, [1, 32]) });
      last = noise.map((n, i) => n + way.data[i]);
      ready.push(last);
      const end = (over !== null && frame >= over + tail) || frame === most - 1;
      if (end || ready.length >= 6) {
        const latent = Float32Array.from({ length: ready.length * 32 }, (_, i) => ready[Math.floor(i / 32)][i % 32]);
        const sound = this.sound({ latent, first: !started });
        started = true;
        sound.then(() => made++, () => made++);
        making.push(sound);
        ready = [];
      }
      if (end) break;
      for (; made > 0; made--) yield await making.shift();
    }
    for (const sound of making) {
      if (stopped()) return;
      yield await sound;
    }
  }
}
