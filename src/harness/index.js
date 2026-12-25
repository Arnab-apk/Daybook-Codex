// The tools that can run an agent. To add one, export the same things as these.
import * as claude from './claude.js';
import * as codex from './codex.js';
import * as opencode from './opencode.js';

export const HARNESSES = { claude, codex, opencode };
export const isHarness = (id) => Object.hasOwn(HARNESSES, id);
export const PERMISSIONS = ['auto', 'acceptEdits', 'manual'];

/** The ones on this computer. */
export const installed = () => Object.keys(HARNESSES).filter((id) => HARNESSES[id].locate());

export const runTurn = (prompt, { harness = 'claude', ...options }) => HARNESSES[harness].runTurn(prompt, options);

/** `claude-sonnet-5-6` reads better as `Sonnet 5.6`, and `gpt-6.2-sol` as `GPT-6.2 Sol`. */
export function modelName(name) {
  if (!name) return '';
  const id = name.replace(/\[.*\]$/, '');
  const c = id.match(/^(?:claude-)?(opus|sonnet|haiku|fable|mythos)(?:-(\d+)(?:-(\d{1,2}))?)?(?:-\d{8})?$/);
  if (c) return `${c[1][0].toUpperCase()}${c[1].slice(1)}${c[2] ? ` ${c[2]}${c[3] ? `.${c[3]}` : ''}` : ''}`;
  const g = id.match(/^gpt-([\d.]+)(?:-(.+))?$/i);
  if (g) return `GPT-${g[1]}${g[2] ? ` ${g[2].split('-').map((w) => w[0].toUpperCase() + w.slice(1)).join(' ')}` : ''}`;
  // `openrouter/qwen/qwen4-coder:free` is Qwen4 Coder to a person.
  return id.includes('/') ? id.split('/').at(-1).replace(/[:-]free$/, '').split(/[-_]/).map((w) => w && w[0].toUpperCase() + w.slice(1)).join(' ') : id;
}

/** From least to most work for the model. Each program has its own set, and this only sorts them. */
export const LEVELS = ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max', 'ultra'];
export const sortLevels = (list = []) => LEVELS.filter((l) => list.includes(l));
