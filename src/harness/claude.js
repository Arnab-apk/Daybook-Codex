import { claudeUsage } from '../crew/usage.js';
// Claude Code as a harness: one turn per process, read from its event stream.
import { tmpdir } from 'node:os';
import { find, readLines, start, stopProgram } from './process.js';
import { isSession, place, readOutcome, short, time } from './words.js';

export const title = 'Claude Code';
export const maker = 'Claude';
export const meter = 'usd';
export const pack = '@anthropic-ai/claude-code';
export const install = 'Get it at https://claude.com/claude-code';
const MISSING = `Claude Code is not installed. ${install}`;
const EDITS = new Set(['Write', 'Edit', 'MultiEdit', 'NotebookEdit']);

/** Where Claude Code is, or null. CREWDRAFT_AGENT names a script to run instead. */
export function locate(env = process.env) {
  if (env.CREWDRAFT_AGENT) return { file: process.execPath, before: [env.CREWDRAFT_AGENT], shell: false };
  return find('claude', env);
}

/** Turns what Claude Code prints on a bad start into something you can act on. */
export function explain(text) {
  const line = text.trim().split('\n').pop().slice(0, 300);
  return /unknown option|unknown argument/i.test(text) ? 'Your Claude Code is too old for this. Update it with: claude update' : line;
}

export function turnArgs({ role, session, perTurn, model, effort, permission = 'auto', allow = [] }) {
  const args = ['-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--include-partial-messages', '--permission-mode', permission, '--permission-prompts', 'none', '--max-budget-usd', String(perTurn)];
  if (role) args.push('--agent', `crew-${role}`); // The lead is a plain session.
  if (isSession(session)) args.push('--resume', session);
  if (model) args.push('--model', model);
  if (/^[a-z]{2,12}$/.test(effort ?? '')) args.push('--effort', effort);
  for (const rule of allow) args.push('--allowedTools', rule);
  return args;
}

/** What a tool call looks like to a person. */
export function describeTool(name, input = {}, cwd = process.cwd()) {
  const where = place(input.file_path ?? input.notebook_path ?? input.path, cwd);
  switch (name) {
    case 'Read': return `reads ${where}`;
    case 'Write': return `writes ${where}`;
    case 'Edit': case 'MultiEdit': case 'NotebookEdit': return `edits ${where}`;
    case 'Bash': case 'PowerShell': return `runs ${short(input.command, 120)}`;
    case 'Glob': case 'Grep': return `looks for ${short(input.pattern, 80)}`;
    case 'WebFetch': return `opens ${short(input.url, 100)}`;
    case 'WebSearch': return `searches for ${short(input.query, 80)}`;
    case 'Agent': case 'Task': return `asks a helper: ${short(input.description, 80)}`;
    case 'TodoWrite': case 'TaskCreate': case 'TaskUpdate': return 'updates its plan';
    default: return `uses ${name.replace(/^mcp__/, '').replaceAll('__', ' ')}`;
  }
}

/** Like describeTool, but never shortened: people approve what they read here. */
function describeAsk({ tool_name: name, tool_input: input = {} }, cwd) {
  if (typeof input.command === 'string') return `runs ${input.command.slice(0, 4000)}`;
  if (name === 'WebFetch') return `opens pages on ${String(input.url).slice(0, 2000)}`;
  return describeTool(name, input, cwd);
}

/**
 * The narrowest rule that allows one refused action, or null when a rule could
 * mean more than what was shown. `*` in a rule is a wildcard, and brackets and
 * commas change how a rule is read, so those go to the real session instead.
 */
export function ruleFor({ tool_name: tool, tool_input: input = {} }) {
  if (tool === 'Bash' || tool === 'PowerShell') {
    const command = input.command ?? '';
    // Windows may start Claude Code through cmd, which changes " and %.
    const unsafe = process.platform === 'win32' ? /[*()[\],\r\n\\"%^&|<>]|:$/ : /[*()[\],\r\n\\]|:$/;
    // Plain letters only. A hidden or look-alike character could make the
    // command on screen differ from the one that runs.
    return command && command.length < 500 && /^[\x20-\x7E]+$/.test(command) && !unsafe.test(command) ? `${tool}(${command})` : null;
  }
  if (tool === 'WebFetch') {
    try {
      const { hostname } = new URL(input.url);
      return /^[a-z0-9.-]+$/.test(hostname) ? `WebFetch(domain:${hostname})` : null;
    } catch {
      return null;
    }
  }
  return tool === 'WebSearch' ? 'WebSearch' : null;
}

/** How long an agent gets to end its turn itself, so that it can say what it used. */
const GRACE = 3000;

/**
 * Runs one turn. Resolves with how it ended, and never rejects. `guess` is set
 * instead of a cost when it worked but never said what that cost.
 */
export function runTurn(prompt, { cwd, signal, onEvent = () => {}, ...options }) {
  return new Promise((resolve) => {
    const program = locate();
    if (!program) return resolve({ kind: 'failed', text: MISSING, session: options.session ?? null, cost: 0 });
    if (signal?.aborted) return resolve({ kind: 'stopped', text: 'stopped by you', session: options.session ?? null, cost: 0 });
    const child = start(program, turnArgs(options), { cwd });
    let err = '';
    let session = options.session ?? null;
    let result = null;
    let model = null;
    let answered = false;
    let since = Date.now(); // When the model was asked, for its speed.
    let blocked = null; // When a used-up plan limit resets, if that is what stopped it.
    const denials = new Map();

    const send = (message) => child.stdin.writable && child.stdin.write(`${JSON.stringify(message)}\n`);
    // Ask nicely first. Claude Code then stops what it started and reports the
    // cost. A program that is killed cannot do that.
    let force;
    const stop = () => {
      if (force) return;
      send({ type: 'control_request', request_id: 'stop', request: { subtype: 'interrupt' } });
      force = setTimeout(() => {
        stopProgram(child);
        force = setTimeout(() => stopProgram(child, 'SIGKILL'), GRACE);
        force.unref();
      }, GRACE);
      force.unref();
    };

    const last = readLines(child.stdout, (line) => {
      let e;
      try {
        e = JSON.parse(line);
      } catch {
        return;
      }
      if (isSession(e.session_id) && e.session_id !== session) onEvent({ type: 'session', id: (session = e.session_id) });
      if (e.type === 'stream_event') {
        if (e.event?.type !== 'message_delta' || e.parent_tool_use_id) return;
        onEvent({ type: 'speed', tokens: e.event.usage?.output_tokens ?? 0, seconds: (Date.now() - since) / 1000 });
        since = Date.now();
        return;
      }
      // It works on after the start, and after each answer from a tool.
      if ((e.type === 'system' && e.subtype === 'init') || (e.type === 'user' && !e.parent_tool_use_id)) since = Date.now();
      if (e.type === 'assistant') answered = true;
      if (e.type === 'system' && e.subtype === 'init' && e.model) onEvent({ type: 'model', text: (model = e.model) });
      // Messages with a parent belong to a helper the agent started itself.
      if (e.type === 'assistant' && !e.parent_tool_use_id) {
        for (const block of e.message?.content ?? []) {
          if (block.type === 'text' && block.text.trim()) onEvent({ type: 'text', text: block.text.trim() });
          if (block.type === 'tool_use') onEvent({ type: 'tool', name: block.name, text: describeTool(block.name, block.input, cwd), files: EDITS.has(block.name) ? [place(block.input?.file_path ?? block.input?.notebook_path, cwd)] : [] });
        }
      }
      if (e.type === 'system' && e.subtype === 'permission_denied') onEvent({ type: 'refused', text: `was not allowed to use ${e.tool_name ?? 'a tool'}` });
      if (e.type === 'rate_limit_event') blocked = e.rate_limit_info?.status === 'rejected' && !e.rate_limit_info.isUsingOverage ? { until: time(e.rate_limit_info.resetsAt) } : null;
      // It would wait for hours in silence. Stop, so the person can decide.
      if (e.type === 'system' && e.subtype === 'api_retry' && e.usage_limit) {
        blocked = { until: time(e.usage_limit.resets_at), waiting: true };
        stop();
      }
      if (e.type === 'result') {
        result = e;
        child.stdin.end(); // Nothing more to say, so it can close.
        for (const d of e.permission_denials ?? []) denials.set(JSON.stringify([d.tool_name, d.tool_input]), d);
      }
    });
    child.stderr.on('data', (d) => (err = (err + d).slice(-4000)));
    child.stdin.on('error', () => {});
    signal?.addEventListener('abort', stop, { once: true });

    const end = (outcome) => {
      clearTimeout(force);
      signal?.removeEventListener('abort', stop);
      resolve({ session, model, usage: claudeUsage(result?.usage), cost: Number(result?.total_cost_usd) || 0, ...(!result && answered && { guess: options.perTurn }), ...outcome });
    };
    child.on('error', (error) => end({ kind: 'failed', text: error.code === 'ENOENT' ? MISSING : error.message }));
    child.on('close', () => {
      last();
      if (signal?.aborted) return end({ kind: 'stopped', text: 'stopped by you' });
      if (blocked?.waiting || (blocked && result?.is_error)) return end({ kind: 'limit', until: blocked.until, text: '' });
      if (!result) return end({ kind: 'failed', text: explain(err || 'Claude Code stopped without an answer') });
      if (result.subtype === 'error_max_budget_usd') return end({ kind: 'budget', text: 'reached its cost limit for one turn' });
      if (result.is_error) {
        const why = short(result.result || result.errors?.[0] || result.subtype, 300);
        if (/\b(usage|session|weekly|5-hour) limit\b/i.test(why)) return end({ kind: 'limit', until: null, text: why });
        return end({ kind: /not (signed|logged) in|run \/login|authentication_failed/i.test(why) ? 'signin' : 'failed', text: why });
      }
      const outcome = readOutcome(result.result);
      if (outcome.kind !== 'done' && denials.size) {
        const wanted = [...denials.values()];
        return end({ kind: 'permission', text: wanted.map((d) => describeAsk(d, cwd)).join('\n'), rules: wanted.map(ruleFor) });
      }
      end(outcome);
    });
    send({ type: 'user', message: { role: 'user', content: prompt } });
  });
}

/** True or false, or null when this version cannot say. */
function signedIn(program) {
  return new Promise((resolve) => {
    const child = start(program, ['auth', 'status'], { cwd: tmpdir() });
    let out = '';
    child.stdout.on('data', (d) => (out += d));
    child.stderr.resume();
    child.on('error', () => resolve(null));
    child.on('close', () => {
      try {
        resolve(JSON.parse(out).loggedIn === true);
      } catch {
        resolve(null);
      }
    });
    child.stdin.end();
  });
}

/**
 * Plan, limits and models, straight from Claude Code. Sends no prompt, so it is
 * free. The usage part is marked experimental there, so anything missing just
 * is not shown.
 */
export async function look({ timeout = 20_000 } = {}) {
  const program = locate();
  if (!program) return { installed: false, signedIn: false, windows: [], models: [] };
  const [found, known] = await Promise.all([askUsage(program, timeout), signedIn(program)]);
  return { ...found, signedIn: known };
}

function askUsage(program, timeout) {
  return new Promise((resolve) => {
    // In an empty place and without plugins, so it starts nothing else.
    const child = start(program, ['-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--no-session-persistence', '--strict-mcp-config', '--restricted'], { cwd: tmpdir() });
    const found = { installed: true, plan: null, windows: [], models: [] };
    const waiting = new Set(['hello', 'usage']);
    const timer = setTimeout(() => stopProgram(child), timeout);
    const last = readLines(child.stdout, (line) => {
      let e;
      try {
        e = JSON.parse(line);
      } catch {
        return;
      }
      if (e.type !== 'control_response') return;
      const { request_id: id, response = {}, subtype } = e.response ?? {};
      waiting.delete(id);
      if (subtype === 'success' && id === 'hello') found.models = (response.models ?? []).map((m) => ({ id: m.value, title: m.displayName ?? m.value, name: m.resolvedModel ?? null, efforts: m.supportedEffortLevels ?? [], about: short(String(m.description ?? '').split(' · ').slice(0, 2).join(' · '), 80) }));
      if (subtype === 'success' && id === 'usage') {
        found.plan = response.subscription_type ?? null;
        const { five_hour: day, seven_day: week } = response.rate_limits ?? {};
        for (const [name, w] of [['5h', day], ['week', week]]) if (typeof w?.utilization === 'number') found.windows.push({ name, used: w.utilization, until: time(w.resets_at) });
      }
      if (!waiting.size) child.stdin.end();
    });
    child.stderr.resume();
    child.stdin.on('error', () => {});
    child.on('error', () => {});
    child.on('close', () => {
      clearTimeout(timer);
      last();
      resolve(found);
    });
    child.stdin.write(`${JSON.stringify({ type: 'control_request', request_id: 'hello', request: { subtype: 'initialize' } })}\n`);
    child.stdin.write(`${JSON.stringify({ type: 'control_request', request_id: 'usage', request: { subtype: 'get_usage', skip_behaviors: true } })}\n`);
  });
}

/** Opens its own sign-in, in the browser. We never see a password. */
export const loginArgs = ['auth', 'login'];

/** The command that opens one agent's own session, full screen. */
export const sessionArgs = (agent) => ['--resume', agent.session, ...(agent.id === 'lead' ? [] : ['--agent', `crew-${agent.rival ?? agent.id}`]), ...(agent.model ? ['--model', agent.model] : [])];
