// Runs Claude Code once in a workspace and reports what it cost.
import { claudeUsage } from '../crew/usage.js';
import { explain, install, locate } from '../harness/claude.js';
import { start, stopProgram } from '../harness/process.js';

export class AgentError extends Error {}

const TOOLS = 'Read,Edit,Write,Glob,Grep';
/** What an agent may do here. Runs with different rules are never compared. */
export const RULES = `restricted: ${TOOLS}`;

export function tryoutArgs({ model, perRun, skillFile }) {
  const args = [
    '-p',
    '--output-format', 'json',
    // Leaves out personal settings, plugins, hooks, shell and web access, so
    // both sides start equal and a skill cannot reach further than the files.
    '--restricted',
    '--strict-mcp-config',
    '--tools', TOOLS,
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
    const program = locate();
    if (!program) return reject(new AgentError(`Claude Code is not installed. ${install}`));
    const started = Date.now();
    const child = start(program, tryoutArgs({ model, perRun, skillFile }), { cwd });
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
      reject(new AgentError(error.message));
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
        usage: claudeUsage(data?.usage),
        turns: data?.num_turns ?? null,
        ms: Date.now() - started,
        model: mainModel(data?.modelUsage) ?? model ?? null,
        note: timedOut ? 'ran out of time' : overBudget ? 'hit the cost cap' : null,
      });
    });
    child.stdin.end(prompt);
  });
}
