// Gets the app of a project running, so that a browser can open it: with the
// command you chose, or as plain files. It ends when the test ends.
import { existsSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { createServer as createSocket } from 'node:net';
import path from 'node:path';
import { meaning, publicEnv, readable } from '../crew/checks.js';
import { startCommand, stopProgram } from '../harness/process.js';

const START_TIME = 90_000;
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.wasm': 'application/wasm' };
const ADDRESS = /https?:\/\/(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1?\])(?::\d{2,5})?(?:\/[\w./-]*)?/g;
const FILES = 'files:';

/** Folders where a page without a server usually is. */
const PLACES = ['.', 'public', 'dist', 'build', 'out', 'docs'];

/** Only this computer. A test presses buttons, so it never goes to somebody's real site. */
export function isLocal(url) {
  try {
    const { protocol, hostname, username } = new URL(url);
    return /^https?:$/.test(protocol) && !username && ['localhost', '127.0.0.1', '[::1]'].includes(hostname);
  } catch {
    return false;
  }
}

/**
 * How this app could be started, as { command, means }. Only ideas, like the
 * checks: an agent wrote package.json, and this runs on your computer.
 */
export function startIdeas(dir) {
  const has = (file) => existsSync(path.join(dir, file));
  let scripts = {};
  try {
    scripts = JSON.parse(readFileSync(path.join(dir, 'package.json'), 'utf8')).scripts ?? {};
  } catch {
    // No package.json, or not one that can be read.
  }
  const tool = has('pnpm-lock.yaml') ? 'pnpm' : has('yarn.lock') ? 'yarn' : has('bun.lock') || has('bun.lockb') ? 'bun' : 'npm';
  const found = ['dev', 'start', 'preview', 'serve'].filter((n) => typeof scripts[n] === 'string').map((n) => `${tool} run ${n}`);
  if (!found.length) for (const file of ['server.js', 'server.mjs', 'app.js', 'index.js']) if (has(file) && /\blisten\s*\(/.test(readFileSync(path.join(dir, file), 'utf8'))) found.push(`node ${file}`);
  const plain = PLACES.filter((p) => has(path.join(p, 'index.html'))).map((p) => `${FILES}${p}`);
  return [...found, ...plain].map((command) => ({ command, means: meaning(dir, command) }));
}

/** `files:public` in words. */
export const startWords = (command) => (command.startsWith(FILES) ? `Open ${path.posix.join(command.slice(FILES.length), 'index.html')} as it is, without a server` : command);

/** Shows the files of one folder to this computer, and nothing outside of it. */
export async function serveFiles(folder) {
  const root = realpathSync(folder);
  const server = createServer((request, response) => {
    const end = (code, body = '', type = 'text/plain') => response.writeHead(code, { 'content-type': type, 'cache-control': 'no-store' }).end(body);
    try {
      const name = decodeURIComponent(new URL(request.url, 'http://x').pathname);
      if (name.split(/[\\/]/).some((p) => p.startsWith('.'))) return end(404, 'Not found');
      let file = path.join(root, name);
      if (existsSync(file) && statSync(file).isDirectory()) file = path.join(file, 'index.html');
      if (!existsSync(file)) return end(404, 'Not found');
      file = realpathSync(file);
      if (!file.startsWith(root + path.sep)) return end(404, 'Not found');
      return end(200, readFileSync(file), TYPES[path.extname(file).toLowerCase()] ?? 'application/octet-stream');
    } catch {
      return end(400, 'Bad request');
    }
  });
  await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve));
  return { url: `http://127.0.0.1:${server.address().port}/`, close: () => new Promise((resolve) => {
    server.close(resolve);
    server.closeAllConnections();
  }) };
}

const freePort = () => new Promise((resolve, reject) => {
  const s = createSocket();
  s.once('error', reject).listen(0, '127.0.0.1', () => {
    const { port } = s.address();
    s.close(() => resolve(port));
  });
});

/** What answers at an address: 'page', 'other' or null. */
async function answers(url) {
  try {
    const response = await fetch(url, { headers: { accept: 'text/html' }, redirect: 'manual', signal: AbortSignal.timeout(15_000) });
    await response.body?.cancel();
    return /text\/html/.test(response.headers.get('content-type') ?? '') || (response.status >= 300 && response.status < 400) ? 'page' : 'other';
  } catch {
    return null;
  }
}

const needsInstall = (dir) => {
  try {
    const { dependencies, devDependencies } = JSON.parse(readFileSync(path.join(dir, 'package.json'), 'utf8'));
    return Object.keys({ ...dependencies, ...devDependencies }).length > 0 && !existsSync(path.join(dir, 'node_modules'));
  } catch {
    return false;
  }
};

/**
 * Starts the app and waits until it answers. Resolves with { url, close } or
 * with { problem, out, crash }. crash says that the app itself seems broken,
 * and not something that is missing on this computer.
 */
export async function startApp(command, { dir, signal, time = START_TIME } = {}) {
  if (command.startsWith(FILES)) {
    const folder = path.join(dir, command.slice(FILES.length));
    if (!existsSync(path.join(folder, 'index.html'))) return { problem: `There is no index.html in ${command.slice(FILES.length)} any more.`, crash: false };
    return serveFiles(folder);
  }
  if (needsInstall(dir)) return { problem: 'Its packages are not installed yet. Run your install command first, such as: npm install', crash: false };
  const port = await freePort();
  const child = startCommand(command, { cwd: dir, env: { ...publicEnv(), PORT: String(port), BROWSER: 'none', NO_COLOR: '1', FORCE_COLOR: '0' } });
  let out = '';
  let ended = null;
  const take = (d) => (out = (out + d).slice(-100_000));
  child.stdout.setEncoding('utf8').on('data', take);
  child.stderr.setEncoding('utf8').on('data', take);
  const closed = new Promise((resolve) => {
    child.on('error', (error) => resolve((ended = error.message)));
    child.on('close', (code) => resolve((ended ??= `it ended${code === null ? '' : ` with exit code ${code}`}`)));
  });
  const close = async () => {
    stopProgram(child);
    const force = setTimeout(() => stopProgram(child, 'SIGKILL'), 3000);
    await closed;
    clearTimeout(force);
  };
  const tail = () => readable(out).trimEnd().split('\n').slice(-25).join('\n').slice(-2500);
  const until = Date.now() + time;
  let other = null;
  while (Date.now() < until && !signal?.aborted) {
    // The address it prints, and the port that we asked it to use.
    const said = [...new Set(readable(out).match(ADDRESS) ?? [])].map((u) => u.replace('0.0.0.0', 'localhost').replace('[::]', 'localhost'));
    for (const url of [...said, `http://localhost:${port}/`]) {
      const kind = await answers(url);
      if (kind === 'page') return { url, close };
      if (kind && !other) other = { url, at: Date.now() };
    }
    // Often the API answers first and the page a moment later.
    if (other && Date.now() - other.at > 8000) return { url: other.url, close };
    if (ended) return { problem: `It did not start: ${ended}.`, out: tail(), crash: true };
    await Promise.race([closed, new Promise((r) => setTimeout(r, 250))]);
  }
  await close();
  if (signal?.aborted) return { problem: 'Stopped.', crash: false };
  return { problem: `Nothing answered in ${Math.round(time / 1000)} seconds. CrewDraft looks for an address like http://localhost:3000 in what it prints, and at the port in PORT.`, out: tail(), crash: true };
}
