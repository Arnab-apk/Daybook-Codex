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

/** Stops a program and what it started. On Windows, killing the starter alone leaves the rest running. */
export function stopProgram(child, signal = 'SIGTERM') {
  if (child.exitCode !== null || child.signalCode !== null || !child.pid) return;
  if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
  else child.kill(signal);
}

// Closing the window must not leave agents behind that keep spending.
const running = new Set();
process.on('exit', () => {
  for (const child of running) stopProgram(child);
});

/** Starts a program found with `find`. Prompts never go through here, only our own flags. */
export function start({ file, before, shell }, args, { cwd, stdio = ['pipe', 'pipe', 'pipe'], env } = {}) {
  const list = [...before, ...args];
  // With a shell, Node joins the arguments itself, so they are quoted here.
  const safe = shell ? list.map((a) => (/^[\w./:=,-]+$/.test(a) ? a : `"${a.replaceAll('"', '')}"`)) : list;
  const child = spawn(file, safe, { cwd, shell, stdio, env, windowsHide: true });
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
