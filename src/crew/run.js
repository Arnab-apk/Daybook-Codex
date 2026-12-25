// One turn of one crew member: starts Claude Code, follows its event stream
// and says what it is doing, what it cost and whether it needs a person.
import path from 'node:path';
import { explain, startClaude, stopProgram } from '../tryout/agent.js';

export const PERMISSIONS = ['auto', 'acceptEdits', 'manual'];

/** Session ids go on a command line, so nothing that looks like an option. */
export const isSession = (id) => typeof id === 'string' && /^[A-Za-z0-9][\w-]{0,99}$/.test(id);

export function turnArgs({ role, session, perRun, model, permission = 'auto', allow = [] }) {
  const args = ['-p', '--output-format', 'stream-json', '--verbose', '--permission-mode', permission, '--permission-prompts', 'none', '--max-budget-usd', String(perRun)];
  if (role) args.push('--agent', `crew-${role}`); // The lead is a plain session.
  if (isSession(session)) args.push('--resume', session);
  if (model) args.push('--model', model);
  for (const rule of allow) args.push('--allowedTools', rule);
  return args;
}

const short = (text, max = 160) => {
  const line = String(text ?? '').replace(/\s+/g, ' ').trim();
  return line.length > max ? `${line.slice(0, max - 1)}…` : line;
};

/** What a tool call looks like to a person. */
export function describeTool(name, input = {}, cwd = process.cwd()) {
  const file = input.file_path ?? input.notebook_path ?? input.path;
  const where = file ? path.relative(cwd, file) || '.' : '';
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

/** Reads the last DONE: or NEEDS YOU: line of an answer. */
export function readOutcome(text) {
  const lines = String(text ?? '').split(/\r?\n/).map((l) => l.replace(/[*_`#>]/g, '').trim()).filter(Boolean);
  for (const line of lines.reverse()) {
    const m = line.match(/^(DONE|NEEDS YOU)\s*:\s*(.*)$/i);
    if (m) return { kind: m[1].toUpperCase() === 'DONE' ? 'done' : 'question', text: short(m[2], 400) };
  }
  return { kind: 'quiet', text: short(lines[0] ?? '', 400) };
}

/** Runs one turn. Resolves with how it ended, and never rejects. */
export function runTurn(prompt, { cwd, signal, onEvent = () => {}, ...options }) {
  return new Promise((resolve) => {
    const child = startClaude(turnArgs(options), { cwd });
    let buffer = '';
    let err = '';
    let session = options.session ?? null;
    let result = null;
    const denials = new Map();

    const handle = (line) => {
      let e;
      try {
        e = JSON.parse(line);
      } catch {
        return;
      }
      if (isSession(e.session_id)) session = e.session_id;
      // Messages with a parent belong to a helper the agent started itself.
      if (e.type === 'assistant' && !e.parent_tool_use_id) {
        for (const block of e.message?.content ?? []) {
          if (block.type === 'text' && block.text.trim()) onEvent({ type: 'text', text: block.text.trim() });
          if (block.type === 'tool_use') onEvent({ type: 'tool', name: block.name, text: describeTool(block.name, block.input, cwd) });
        }
      }
      if (e.type === 'system' && e.subtype === 'permission_denied') onEvent({ type: 'refused', text: `was not allowed to use ${e.tool_name ?? 'a tool'}` });
      if (e.type === 'result') result = e;
      for (const d of e.type === 'result' ? (e.permission_denials ?? []) : []) denials.set(JSON.stringify([d.tool_name, d.tool_input]), d);
    };

    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk) => {
      buffer += chunk;
      const lines = buffer.split('\n');
      buffer = lines.pop();
      lines.forEach(handle);
    });
    child.stderr.on('data', (d) => (err = (err + d).slice(-4000)));
    child.stdin.on('error', () => {});

    // Ask nicely first. Claude Code then stops the commands it started.
    let force;
    const stop = () => {
      stopProgram(child);
      force = setTimeout(() => stopProgram(child, 'SIGKILL'), 5000);
      force.unref();
    };
    if (signal?.aborted) stop();
    signal?.addEventListener('abort', stop, { once: true });

    const end = (outcome) => {
      clearTimeout(force);
      signal?.removeEventListener('abort', stop);
      resolve({ session, cost: Number(result?.total_cost_usd) || 0, ...outcome });
    };
    child.on('error', (error) => end({ kind: 'failed', text: error.code === 'ENOENT' ? 'Claude Code is not installed. Get it at https://claude.com/claude-code' : error.message }));
    child.on('close', () => {
      if (buffer.trim()) handle(buffer);
      if (signal?.aborted) return end({ kind: 'stopped', text: 'stopped by you' });
      if (!result) return end({ kind: 'failed', text: explain(err || 'Claude Code stopped without an answer') });
      if (result.subtype === 'error_max_budget_usd') return end({ kind: 'budget', text: 'reached its cost limit for one turn' });
      if (result.is_error) return end({ kind: 'failed', text: short(result.result ?? result.errors?.[0] ?? result.subtype, 300) });
      const outcome = readOutcome(result.result);
      if (outcome.kind !== 'done' && denials.size) {
        const wanted = [...denials.values()];
        return end({ kind: 'permission', text: wanted.map((d) => describeAsk(d, cwd)).join('\n'), rules: wanted.map(ruleFor) });
      }
      end(outcome);
    });
    child.stdin.end(prompt);
  });
}
