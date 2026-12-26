// The files of the crew's voice. They are too big for the npm package, so they
// are downloaded once, when you ask for them. Every address names one fixed
// version, and a file is only kept when its fingerprint is the one below.
import { createHash } from 'node:crypto';
import { createWriteStream, existsSync, mkdirSync, renameSync, rmSync, statSync } from 'node:fs';
import path from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { cacheDir } from '../skills.js';

const MODEL = 'https://huggingface.co/KevinAHM/pocket-tts-onnx/resolve/58a6d00cf13d239b6748cb0769f35c580a8f606c/onnx/english_2026-04';
const VOICES = 'https://huggingface.co/kyutai/pocket-tts-without-voice-cloning/resolve/0fc18535ef60b43603130f82832a2b6dbbe6b04b/languages/english_2026-04/embeddings';
const RUNTIME = 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.31.1/dist';

/** Name here, address, size in bytes and SHA-256. */
export const FILES = [
  ['ort.mjs', `${RUNTIME}/ort.wasm.min.mjs`, 53725, 'c21d9c326d453a4a61398270c804d5979e118540597cb0c07f7b3d64e6098234'],
  ['ort-wasm-simd-threaded.mjs', `${RUNTIME}/ort-wasm-simd-threaded.mjs`, 24738, '30ed0b5cd1182ede931fea448afb567d4dc705ec957af09f108a2be5f770dac3'],
  ['ort-wasm-simd-threaded.wasm', `${RUNTIME}/ort-wasm-simd-threaded.wasm`, 14848852, '4b884c203b0fa48d057be3332c65513ff85aa3c5bddd6946acc0fab7ecda001d'],
  ['bundle.json', `${MODEL}/bundle.json`, 24381, 'bab643150f437f37df080a710520ff39ed9ebd9a339f8ebdc739f7eddfc28b3f'],
  ['tokenizer.model', `${MODEL}/tokenizer.model`, 59339, 'd461765ae179566678c93091c5fa6f2984c31bbe990bf1aa62d92c64d91bc3f6'],
  ['text_conditioner.onnx', `${MODEL}/text_conditioner_int8.onnx`, 16388384, '24c0642bff11a4e1435c004d0c2aa6c68e093fadfa35f0f0dba849ac67f25ac3'],
  ['flow_lm_main.onnx', `${MODEL}/flow_lm_main_int8.onnx`, 76341079, 'f9bd8106b79a0192c1c43399ab938fb24900a95c1c599870d75a884e99000116'],
  ['flow_lm_flow.onnx', `${MODEL}/flow_lm_flow_int8.onnx`, 9962530, '3dd781ee5abee9e195320bf0106bebd6372a852b3b36352524ee78b40554635d'],
  ['mimi_decoder.onnx', `${MODEL}/mimi_decoder_int8.onnx`, 22684077, '3630450a3297a101792a6ac66619ebc70ab916b265e6220c2afaef8b1673f925'],
  ['alba.safetensors', `${VOICES}/alba.safetensors`, 6244152, '1b704240aa9da36ab32ac05c46a8a9172031c82bc07dbab9df834f0063b24985'],
  ['bill_boerst.safetensors', `${VOICES}/bill_boerst.safetensors`, 6539064, '8c3ebe6255b731079e91ce89fc2f660003d05ba3617fb999643c7a3b19828ec0'],
].map(([name, url, bytes, sha256]) => ({ name, url, bytes, sha256 }));

/** Where they come from, as you read it before the download. */
export const HOSTS = [...new Set(FILES.map((f) => new URL(f.url).host))];

/**
 * Who speaks: the lead is the first, everyone else in the crew the second.
 * Alba MacKenna recorded hers for this (CC BY 4.0), Bill Boerst reads for
 * LibriVox (CC0). One recording is quieter than the other, `gain` evens it out.
 */
export const CAST = [{ id: 'alba', gain: 0.95 }, { id: 'bill_boerst', gain: 2.6 }];

/** A new voice gets a new folder, so an old version of CrewDraft keeps its own. */
export const voiceDir = () => path.join(cacheDir(), 'voice-1');
export const megabytes = (files = FILES) => Math.round(files.reduce((sum, f) => sum + f.bytes, 0) / 1e6);

const there = (dir, { name, bytes }) => statSync(path.join(dir, name), { throwIfNoEntry: false })?.size === bytes;
/** Whether everything is on this computer. Files only get their name after the check. */
export const hasVoice = (dir = voiceDir(), files = FILES) => files.every((file) => there(dir, file));

/** Downloads what is missing. onProgress gets 0 to 1. Throws with a plain reason, and can be called again. */
export async function getVoice({ dir = voiceDir(), files = FILES, onProgress = () => {}, signal, get = fetch } = {}) {
  mkdirSync(dir, { recursive: true });
  const missing = files.filter((file) => !there(dir, file));
  const total = missing.reduce((sum, f) => sum + f.bytes, 0);
  let done = 0;
  for (const { name, url, bytes, sha256 } of missing) {
    const part = path.join(dir, `${name}.${process.pid}.part`);
    const hash = createHash('sha256');
    let size = 0;
    const check = new Transform({
      transform(piece, _, next) {
        size += piece.length;
        if (size > bytes) return next(new Error(`${name} is bigger than it should be.`));
        hash.update(piece);
        onProgress((done + size) / total);
        next(null, piece);
      },
    });
    try {
      const reply = await get(url, { signal }).catch((error) => {
        throw signal?.aborted ? error : new Error(`${new URL(url).host} cannot be reached.`);
      });
      if (!reply.ok || !reply.body) throw new Error(`${new URL(url).host} answered ${reply.status}.`);
      await pipeline(Readable.fromWeb(reply.body), check, createWriteStream(part), { signal });
      if (size !== bytes || hash.digest('hex') !== sha256) throw new Error(`${name} is not the file we know, so it was not kept.`);
      renameSync(part, path.join(dir, name));
    } finally {
      if (existsSync(part)) rmSync(part, { force: true });
    }
    done += bytes;
  }
}

export const removeVoice = (dir = voiceDir()) => rmSync(dir, { recursive: true, force: true });
