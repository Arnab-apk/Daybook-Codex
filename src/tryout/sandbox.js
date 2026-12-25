// Runs code written during a tryout with Node's permission model: it can read
// its own folder and nothing else, start no processes, and sees no environment
// variables, so no keys. Node 22 cannot block the network this way.
import { spawn } from 'node:child_process';
import { realpath } from 'node:fs/promises';
import path from 'node:path';

const MAX_OUTPUT = 1024 * 1024;

export async function runSandboxed(script, args = [], { cwd, read = [], timeout = 15_000 } = {}) {
  const folder = await realpath(cwd);
  const file = await realpath(script);
  const allowed = [folder, file, ...(await Promise.all(read.map((p) => realpath(p))))];
  const flags = ['--permission', '--no-warnings', ...allowed.flatMap((p) => [`--allow-fs-read=${p}`, `--allow-fs-read=${path.join(p, '*')}`])];
  // Newer Node versions also gate the network. One task starts a local server.
  if (process.allowedNodeEnvironmentFlags.has('--allow-net')) flags.push('--allow-net');
  const env = process.platform === 'win32' ? { SystemRoot: process.env.SystemRoot } : {};

  return new Promise((resolve) => {
    const child = spawn(process.execPath, [...flags, file, ...args], { cwd: folder, env, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    let err = '';
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill('SIGKILL');
    }, timeout);
    const keep = (text, chunk) => (text.length < MAX_OUTPUT ? text + chunk : text);
    child.stdout.on('data', (d) => (out = keep(out, d)));
    child.stderr.on('data', (d) => (err = keep(err, d)));
    child.on('error', (error) => {
      clearTimeout(timer);
      resolve({ ok: false, code: null, out, err: error.message, timedOut });
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ ok: code === 0 && !timedOut, code, out, err, timedOut });
    });
  });
}
