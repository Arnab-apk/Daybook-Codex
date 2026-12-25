// The tools that can run an agent. To add one, export the same things as these two.
import * as claude from './claude.js';
import * as codex from './codex.js';

export const HARNESSES = { claude, codex };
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
  return id;
}
