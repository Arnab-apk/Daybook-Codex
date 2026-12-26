// The checks you chose, such as `npm test`. A task is only done when they pass.
//
// They run on your computer, outside any agent's sandbox. So the list comes
// from you alone and is kept in the cache. Nothing in a project or a crew card
// can add to it. What a project offers is only shown, for you to choose from.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { startCommand, stopProgram } from '../harness/process.js';
import { redact } from './memory.js';

const TIME = 10 * 60_000;
const KEEP = 200_000;
// Names of variables that hold keys. A test must not spend money or publish.
const SECRET = /^(ANTHROPIC|OPENAI|CLAUDE|CODEX)_|(^|_)(API_?KEY|TOKEN|SECRET|PASSWORD|PASSWD|PRIVATE_KEY|ACCESS_KEY(_ID)?|CREDENTIALS?)$/i;
/** What a program we start may see of your environment: everything but the keys. */
export const publicEnv = (env = process.env) => Object.fromEntries(Object.entries(env).filter(([k]) => !SECRET.test(k)));
const COMMON = ['test', 'typecheck', 'type-check', 'check', 'lint', 'build'];
const RUNS_SCRIPTS = /\b(npm|pnpm|yarn|bun|npm-run-all|run-s|run-p)\b/;

function scripts(dir) {
  try {
    const found = JSON.parse(readFileSync(path.join(dir, 'package.json'), 'utf8')).scripts;
    return Object.fromEntries(Object.entries(found ?? {}).filter(([, text]) => typeof text === 'string'));
  } catch {
    return {};
  }
}

/**
 * What a command runs, for commands that start a script in package.json: that
 * script, the ones around it and the ones it starts. Null for anything else.
 * An agent can edit package.json, so the name alone says little.
 */
export function meaning(dir, command) {
  const all = scripts(dir);
  const found = new Set();
  const look = (text) => {
    if (!RUNS_SCRIPTS.test(text)) return;
    for (let word of text.split(/[\s;&|()"']+/)) {
      if (word === 't' || word === 'tst') word = 'test';
      const hits = word.endsWith('*') ? Object.keys(all).filter((n) => n.startsWith(word.replace(/\*+$/, ''))) : [word];
      for (const hit of hits) for (const name of [`pre${hit}`, hit, `post${hit}`]) {
        if (!Object.hasOwn(all, name) || found.has(name)) continue;
        found.add(name);
        look(all[name]);
      }
    }
  };
  look(command);
  return found.size ? [...found].sort().map((name) => `${name}: ${all[name]}`).join('\n') : null;
}

/** Checks this project could have, as { command, means }. Only ideas: none is chosen. */
export function suggest(dir) {
  const has = (file) => existsSync(path.join(dir, file));
  const tool = has('pnpm-lock.yaml') ? 'pnpm' : has('yarn.lock') ? 'yarn' : has('bun.lock') || has('bun.lockb') ? 'bun' : 'npm';
  const all = scripts(dir);
  const names = Object.keys(all).filter((n) => /^[\w:.-]{1,60}$/.test(n) && COMMON.some((c) => n === c || n.startsWith(`${c}:`)) && !/no test specified/.test(all[n]) && !/watch/.test(n));
  const rank = (n) => COMMON.findIndex((c) => n === c || n.startsWith(`${c}:`));
  const found = names.sort((a, b) => rank(a) - rank(b) || a.localeCompare(b)).slice(0, 8).map((n) => (n === 'test' && tool === 'npm' ? 'npm test' : `${tool} run ${n}`));
  let python = has('pytest.ini');
  try {
    python ||= readdirSync(path.join(dir, 'tests')).some((f) => /^test_.*\.py$/.test(f));
  } catch {
    // No tests folder.
  }
  if (python) found.push('python -m pytest');
  if (has('Cargo.toml')) found.push('cargo test');
  if (has('go.mod')) found.push('go test ./...');
  return found.map((command) => ({ command, means: meaning(dir, command) }));
}

export const readable = (text) => redact(text.replace(/\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g, '').replace(/\r\n?/g, '\n').replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/g, ''));

/** Runs one check. Resolves with what happened, and never rejects. */
export function runCheck(command, { cwd, time = TIME, signal } = {}) {
  return new Promise((resolve) => {
    const started = Date.now();
    const env = { ...publicEnv(), CI: '1', NO_COLOR: '1', FORCE_COLOR: '0' };
    const child = startCommand(command, { cwd, env });
    let out = '';
    let why = null;
    let force;
    const stop = (reason) => {
      why ??= reason;
      stopProgram(child);
      force ??= setTimeout(() => stopProgram(child, 'SIGKILL'), 3000);
    };
    const timer = setTimeout(() => stop('late'), time);
    const abort = () => stop('stopped');
    const take = (d) => (out = (out + d).slice(-KEEP));
    child.stdout.setEncoding('utf8').on('data', take);
    child.stderr.setEncoding('utf8').on('data', take);
    const end = (code, message = '') => {
      clearTimeout(timer);
      clearTimeout(force);
      signal?.removeEventListener('abort', abort);
      const lines = readable(out + message).trimEnd().split('\n').slice(-60);
      resolve({ command, ok: code === 0 && !why, code, ms: Date.now() - started, ...(why && { why }), out: lines.join('\n').slice(-4000) });
    };
    child.on('error', (error) => end(null, error.message));
    child.on('close', (code) => end(code));
    if (signal?.aborted) abort();
    else signal?.addEventListener('abort', abort, { once: true });
  });
}

export const seconds = (ms) => (ms < 9950 ? `${Math.max(0.1, ms / 1000).toFixed(1)}s` : `${Math.round(ms / 1000)}s`);

/** `npm test failed (exit code 1)` */
export function describeCheck({ command, ok, code, ms, why }) {
  if (ok) return `${command} passed in ${seconds(ms)}`;
  if (why === 'late') return `${command} took longer than ${Math.round(ms / 60_000) || 1} min and was stopped`;
  if (why === 'stopped') return `${command} was stopped`;
  return `${command} failed${code === null ? '' : ` (exit code ${code})`}`;
}
