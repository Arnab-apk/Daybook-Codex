// Finds, starts and stops the programs that do the work.
import { spawn, spawnSync } from 'node:child_process';
import { accessSync, constants, existsSync, statSync } from 'node:fs';
import path from 'node:path';

/**
 * Where a program is, or null. On Windows npm installs a .cmd, which only runs
 * through a shell.
 */
export function find(name, env = process.env) {
  const windows = process.platform === 'win32';
  for (const dir of (env.PATH ?? env.Path ?? '').split(path.delimiter).filter(Boolean)) {
    for (const file of windows ? [`${name}.exe`, `${name}.cmd`] : [name]) {
      const full = path.join(dir, file);
      if (windows) {
        if (existsSync(full)) return { file: file.endsWith('.cmd') ? `"${full}"` : full, before: [], shell: file.endsWith('.cmd') };
        continue;
      }
      try {
        accessSync(full, constants.X_OK);
        if (statSync(full).isFile()) return { file: full, before: [], shell: false };
      } catch {
        // Not here.
      }
    }
  }
  return null;
}

const groups = new WeakSet();

/** Stops a program and what it started. On Windows, killing the starter alone leaves the rest running. */
export function stopProgram(child, signal = 'SIGTERM') {
  if (child.exitCode !== null || child.signalCode !== null || !child.pid) return;
  if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
  else if (!groups.has(child)) child.kill(signal);
  else {
    try {
      process.kill(-child.pid, signal); // The shell and all it started.
    } catch {
      child.kill(signal);
    }
  }
}

// Closing the window must not leave agents behind that keep spending.
const running = new Set();

/** For a program that was started somewhere else: it ends when we do. */
export function keepTrack(child) {
  running.add(child);
  child.on('close', () => running.delete(child));
  child.on('error', () => running.delete(child));
}

process.on('exit', () => {
  for (const child of running) stopProgram(child);
});

/**
 * What to hand to `spawn`. With a shell it is one line, so the arguments are
 * quoted here. Prompts never go through here, only our own flags and rules.
 */
export function line({ file, before, shell }, args) {
  const list = [...before, ...args];
  return shell ? [[file, ...list.map((a) => (/^[\w./:=,-]+$/.test(a) ? a : `"${a.replaceAll('"', '')}"`))].join(' '), []] : [file, list];
}

/** Starts a program found with `find`. */
export function start(program, args, { cwd, stdio = ['pipe', 'pipe', 'pipe'], env } = {}) {
  const child = spawn(...line(program, args), { cwd, shell: program.shell, stdio, env, windowsHide: true });
  running.add(child);
  child.on('close', () => running.delete(child));
  child.on('error', () => running.delete(child));
  return child;
}

/** Runs a line that a person typed or chose, in the usual shell. Gets no input. */
export function startCommand(command, { cwd, env }) {
  const group = process.platform !== 'win32';
  const child = spawn(command, { cwd, env, shell: true, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true, detached: group });
  if (group) groups.add(child);
  running.add(child);
  child.on('close', () => running.delete(child));
  child.on('error', () => running.delete(child));
  return child;
}

/** Calls `each` with every complete line a stream sends. Returns a function that hands over what is left. */
export function readLines(stream, each) {
  let buffer = '';
  stream.setEncoding('utf8');
  stream.on('data', (chunk) => {
    buffer += chunk;
    const lines = buffer.split('\n');
    buffer = lines.pop();
    for (const line of lines) if (line.trim()) each(line);
  });
  return () => {
    if (buffer.trim()) each(buffer);
    buffer = '';
  };
}
