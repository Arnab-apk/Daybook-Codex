// Runs Claude Code once in a workspace and reports what it cost.
import { spawn, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';

export class AgentError extends Error {}

/** Finds the program to start. npm installs a .cmd on Windows, which needs a shell. */
export function findClaude(env = process.env) {
  // For tests, and for anyone wrapping Claude Code in a script of their own.
  if (env.CREWDRAFT_AGENT) return { file: process.execPath, before: [env.CREWDRAFT_AGENT], shell: false };
  if (process.platform !== 'win32') return { file: 'claude', before: [], shell: false };
  for (const dir of (env.PATH ?? env.Path ?? '').split(path.delimiter)) {
    for (const name of ['claude.exe', 'claude.cmd']) {
      const file = path.join(dir, name);
      if (dir && existsSync(file)) return { file: name.endsWith('.cmd') ? `"${file}"` : file, before: [], shell: name.endsWith('.cmd') };
    }
  }
  return { file: 'claude.exe', before: [], shell: false };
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

export function startClaude(args, { cwd, stdin = 'pipe' } = {}) {
  const { file, before, shell } = findClaude();
  const list = [...before, ...args];
  // With a shell, Node joins the arguments itself, so they are quoted here.
  // They are all our own flags. The prompt goes through stdin, never through here.
  const safe = shell ? list.map((a) => (/^[\w./:=,-]+$/.test(a) ? a : `"${a.replaceAll('"', '')}"`)) : list;
  const child = spawn(file, safe, { cwd, shell, stdio: [stdin, 'pipe', 'pipe'], windowsHide: true });
  running.add(child);
  child.on('close', () => running.delete(child));
  child.on('error', () => running.delete(child));
  return child;
}

/** Turns what Claude Code prints on a bad start into something you can act on. */
export function explain(text) {
  const line = text.trim().split('\n').pop().slice(0, 300);
  return /unknown option|unknown argument/i.test(text) ? 'Your Claude Code is too old for this. Update it with: claude update' : line;
}

export function tryoutArgs({ model, perRun, skillFile }) {
  const args = [
    '-p',
    '--output-format', 'json',
    // Leaves out personal settings, plugins, hooks, shell and web access, so
    // both sides start equal and a skill cannot reach further than the files.
    '--restricted',
    '--strict-mcp-config',
    '--tools', 'Read,Edit,Write,Glob,Grep',
    '--permission-mode', 'acceptEdits',
    '--permission-prompts', 'none',
    '--no-session-persistence',
    '--max-budget-usd', String(perRun),
  ];
  if (model) args.push('--model', model);
  if (skillFile) args.push('--append-system-prompt-file', skillFile);
  return args;
}

/** Claude Code may use a small helper model too. The one that cost most did the work. */
function mainModel(usage = {}) {
  return Object.entries(usage).sort(([, a], [, b]) => (b.costUSD ?? 0) - (a.costUSD ?? 0))[0]?.[0];
}

export function runClaude(prompt, { cwd, model, perRun, skillFile, timeout = 15 * 60_000, signal }) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new AgentError('stopped'));
    const started = Date.now();
    const child = startClaude(tryoutArgs({ model, perRun, skillFile }), { cwd });
    let out = '';
    let err = '';
    let timedOut = false;
    const stop = () => stopProgram(child);
    const timer = setTimeout(() => {
      timedOut = true;
      stop();
    }, timeout);
    signal?.addEventListener('abort', stop, { once: true });
    const finish = () => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', stop);
    };
    child.stdout.on('data', (d) => (out += d));
    child.stderr.on('data', (d) => (err += d));
    child.stdin.on('error', () => {}); // The program may exit before reading it all.
    child.on('error', (error) => {
      finish();
      reject(new AgentError(error.code === 'ENOENT' ? 'Claude Code is not installed. Get it at https://claude.com/claude-code' : error.message));
    });
    child.on('close', () => {
      finish();
      if (signal?.aborted) return reject(new AgentError('stopped'));
      let data;
      try {
        data = JSON.parse(out.trim().split('\n').pop());
      } catch {
        if (!timedOut) return reject(new AgentError(explain(err || out || 'Claude Code gave no answer')));
      }
      // Hitting the cap or the clock is a result: the skill used too much.
      // A failed sign-in or a rate limit is not, and must not count against it.
      const overBudget = data?.subtype === 'error_max_budget_usd';
      if (data?.is_error && !overBudget) return reject(new AgentError(String(data.result ?? data.errors?.[0] ?? data.subtype ?? 'unknown error').slice(0, 300)));
      resolve({
        cost: Number(data?.total_cost_usd) || (timedOut ? perRun : 0),
        turns: data?.num_turns ?? null,
        ms: Date.now() - started,
        model: mainModel(data?.modelUsage) ?? model ?? null,
        note: timedOut ? 'ran out of time' : overBudget ? 'hit the cost cap' : null,
      });
    });
    child.stdin.end(prompt);
  });
}
