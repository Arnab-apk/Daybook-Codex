// OpenCode as a harness. It opens the door to every other provider: NVIDIA,
// OpenRouter, Groq, Gemini, models on your own computer, and free ones that
// need no key. One turn per process, read from its event stream. Keys stay in
// OpenCode. CrewDraft never sees them.
import { readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { find, readLines, start, stopProgram } from './process.js';
import { isSession, place, readOutcome, short } from './words.js';

export const title = 'OpenCode';
export const maker = 'OpenCode';
export const meter = 'tokens';
export const pack = 'opencode-ai';
export const install = 'Get it with: npm install -g opencode-ai';
/** A key can cost money for each word, so agents never move here by themselves. */
export const plans = false;
const MISSING = `OpenCode is not installed. ${install}`;
const AGENT = 'crewdraft';

/** Where OpenCode is, or null. CREWDRAFT_OPENCODE names a script to run instead. */
export function locate(env = process.env) {
  if (env.CREWDRAFT_OPENCODE) return { file: process.execPath, before: [env.CREWDRAFT_OPENCODE], shell: false };
  return find('opencode', env);
}

// What a project needs to be built and tested. OpenCode has no sandbox, so this
// list is short, and code given on the command line itself always asks.
const TOOLS = ['npm test', 'npm test *', 'npm run *', 'npm start', 'npm ci', 'npm install', 'npm install *', 'pnpm test', 'pnpm run *', 'pnpm install', 'pnpm add *', 'yarn', 'yarn test', 'yarn run *', 'yarn add *', 'bun test', 'bun test *', 'bun run *', 'bun install', 'bun add *', 'node *', 'python *', 'python3 *', 'pytest', 'pytest *', 'git status', 'git status *', 'git diff', 'git diff *', 'git log', 'git log *', 'git show *', 'ls', 'ls *', 'dir', 'dir *', 'pwd', 'cd *', 'cat *', 'head *', 'tail *', 'wc *', 'mkdir *', 'touch *'];
const CODE = ['node -*', 'python -c*', 'python3 -c*', 'npm run * -g*', 'npm install -g*', 'npm install --global*'];

/**
 * What it may do by itself. The last rule that fits counts. Helpers it starts
 * would have rules of their own, so there are none.
 */
export function rules(permission = 'auto', allow = []) {
  const bash = { '*': 'ask' };
  if (permission === 'auto') {
    for (const c of TOOLS) bash[c] = 'allow';
    for (const c of CODE) bash[c] = 'ask';
  }
  const edit = { '*': permission === 'manual' ? 'ask' : 'allow' };
  // OpenCode knows only yes or no for web pages, not which ones.
  let webfetch = permission === 'auto' ? 'allow' : 'ask';
  const own = { bash, edit };
  for (const rule of allow) {
    const [tool, what] = JSON.parse(rule);
    if (own[tool]) own[tool][what] = 'allow';
    else if (tool === 'webfetch') webfetch = 'allow';
  }
  const free = Object.fromEntries(['glob', 'grep', 'list', 'skill', 'todowrite', 'todoread', 'lsp'].map((tool) => [tool, 'allow']));
  return { '*': 'ask', ...free, read: { '*': 'allow', '*.env': 'ask', '*.env.*': 'ask', '*.env.example': 'allow' }, edit, bash, webfetch, websearch: 'ask', external_directory: 'ask', task: 'deny', question: 'deny' };
}

/** Our agent for this turn, next to whatever you set up in OpenCode yourself. */
export function config({ cwd = '.', role, permission, allow }, env = process.env) {
  let yours = {};
  try {
    yours = JSON.parse(env.OPENCODE_CONFIG_CONTENT ?? '{}') ?? {};
  } catch {
    // Not ours to repair.
  }
  const notes = role ? [path.join(path.resolve(cwd), '.claude/agents', `crew-${role}.md`)] : []; // It skips folders with a dot otherwise.
  return JSON.stringify({ ...yours, instructions: [...(yours.instructions ?? []), ...notes], agent: { ...yours.agent, [AGENT]: { mode: 'primary', description: 'A member of a CrewDraft crew', permission: rules(permission, allow) } } });
}

/** `provider/model`, and nothing that a shell or OpenCode could read as an option. */
export const isModel = (id) => typeof id === 'string' && /^[A-Za-z0-9][\w.@:-]*(\/[\w.@:~+-]+)+$/.test(id) && id.length < 160;

export function turnArgs({ session, model, effort }) {
  const args = ['run', '--format', 'json', '--agent', AGENT];
  // With a title it does not ask the model to think of one.
  if (isSession(session)) args.push('--session', session);
  else args.push('--title', 'CrewDraft');
  if (isModel(model)) args.push('--model', model);
  if (/^[a-z]{2,12}$/.test(effort ?? '')) args.push('--variant', effort);
  return args;
}

/** Files in a patch, which some models send instead of an edit. */
const patched = (text = '') => [...String(text).matchAll(/^\*\*\* (?:Add|Update|Delete) File: (.+)$/gm)].map((m) => m[1].trim());

export function describeTool(name, input = {}, cwd = process.cwd()) {
  const where = place(input.filePath ?? input.path, cwd);
  switch (name) {
    case 'read': return `reads ${where}`;
    case 'write': return `writes ${where}`;
    case 'edit': case 'multiedit': return `edits ${where}`;
    case 'patch': case 'apply_patch': return `edits ${patched(input.patchText).map((f) => place(f, cwd)).join(', ') || 'files'}`;
    case 'bash': return `runs ${short(input.command, 120)}`;
    case 'glob': case 'grep': return `looks for ${short(input.pattern, 80)}`;
    case 'list': return `looks around ${where || 'the folder'}`;
    case 'webfetch': return `opens ${short(input.url, 100)}`;
    case 'websearch': return `searches for ${short(input.query, 80)}`;
    case 'skill': return `opens its skill ${short(input.name, 60)}`;
    case 'todowrite': case 'todoread': return 'updates its plan';
    default: return `uses ${short(String(name).replaceAll('_', ' '), 80)}`;
  }
}

const CHANGES = new Set(['write', 'edit', 'multiedit', 'patch', 'apply_patch']);
/** Letters you can read, on one line, without anything that could mean more. */
const plain = (text) => typeof text === 'string' && text.length < 500 && /^[\x20-\x7E]+$/.test(text) && !/[*?]/.test(text);

/**
 * What it was not allowed to do: in full, and a rule for exactly that. OpenCode
 * looks at each part of a line on its own, so a line with more than one part
 * gets no rule. It could be put together again in another way.
 */
export function readAsk({ tool, state: { input = {} } = {} }, cwd) {
  if (tool === 'bash') {
    const command = String(input.command ?? '');
    const single = plain(command) && !/[;&|<>()`$\\{}]/.test(command) && !input.workdir;
    return { text: `runs ${command.slice(0, 4000)}${input.workdir ? ` in ${input.workdir}` : ''}`, rule: single ? JSON.stringify(['bash', command]) : null };
  }
  if (tool === 'webfetch') return { text: `opens ${String(input.url).slice(0, 2000)}\nA yes lets this agent open other web pages too.`, rule: JSON.stringify(['webfetch', '*']) };
  const file = place(input.filePath, cwd);
  if (CHANGES.has(tool)) return { text: describeTool(tool, input, cwd), rule: file && plain(file) && !file.startsWith('..') && !path.isAbsolute(file) ? JSON.stringify(['edit', file]) : null };
  return { text: describeTool(tool, input, cwd), rule: null };
}

/** The skills of a role. OpenCode finds them itself, but has to be told to look. */
async function skillsOf(cwd, role) {
  if (!role) return '';
  const text = await readFile(path.join(cwd, '.claude/agents', `crew-${role}.md`), 'utf8').catch(() => '');
  const skills = text.match(/^skills:\r?\n((?: +- .+\r?\n?)+)/m)?.[1].trim().split(/\r?\n/).map((l) => l.replace(/^\s*- /, '')) ?? [];
  const files = skills.map((s) => `- .claude/skills/${s}/SKILL.md`).join('\n');
  return `${skills.length ? `Read each of your skills from start to end before your first step, and work the way it says:\n${files}\n\n` : ''}`;
}

const numbers = (t) => t && [t.input, t.output].every((n) => Number.isFinite(n) && n >= 0);
const LIMIT = /rate.?limit|too many requests|\b429\b|quota|usage limit|insufficient.{0,12}(credit|balance|funds)|free.?models?.per.?day/i;
const SIGN_IN = /\b401\b|unauthori[sz]ed|invalid.{0,20}key|missing.{0,20}key|authentication|no credentials|not (logged|signed) in/i;

/** What went wrong, as something you can act on. */
export function failure(text) {
  const line = short(String(text).replace(/\x1b\[[0-9;]*m/g, ''), 300) || 'OpenCode stopped without an answer';
  if (LIMIT.test(line)) return { kind: 'limit', until: null, text: line };
  if (SIGN_IN.test(line)) return { kind: 'signin', text: line };
  if (/model.{0,40}not found|ProviderModelNotFound|unknown model/i.test(line)) return { kind: 'failed', text: `OpenCode does not have this model. Press x to choose another. ${line}` };
  return { kind: 'failed', text: line };
}

/** Runs one turn. Resolves with how it ended, and never rejects. */
export async function runTurn(prompt, { cwd, role, session = null, model, effort = null, permission = 'auto', perTurn = Infinity, perTurnUsd = Infinity, allow = [], signal, onEvent = () => {} }) {
  const program = locate();
  if (!program) return { kind: 'failed', text: MISSING, session, tokens: 0, cost: 0 };
  if (signal?.aborted) return { kind: 'stopped', text: 'stopped by you', session, tokens: 0, cost: 0 };
  const text = session ? prompt : (await skillsOf(cwd, role)) + prompt;
  const child = start(program, turnArgs({ session, model, effort }), { cwd, env: { ...process.env, OPENCODE_CONFIG_CONTENT: config({ cwd, role, permission, allow }), OPENCODE_DISABLE_AUTOUPDATE: '1' } });
  return new Promise((resolve) => {
    let id = isSession(session) ? session : null;
    let answer = '';
    let err = '';
    let error = null;
    let ended = null; // Set when we stop it ourselves, and why.
    let force;
    let cost = 0;
    const usage = { fresh: 0, cached: 0, writes: 0, output: 0 };
    let measured = false;
    const asks = [];
    // For the speed: when the model began to answer, and when it was done.
    let from = null;
    let until = null;
    const used = () => usage.fresh + usage.writes + usage.output;
    const cut = (outcome) => {
      ended ??= outcome;
      stopProgram(child);
      force ??= setTimeout(() => stopProgram(child, 'SIGKILL'), 3000);
      force.unref();
    };
    const last = readLines(child.stdout, (raw) => {
      let e;
      try {
        e = JSON.parse(raw);
      } catch {
        return;
      }
      if (isSession(e.sessionID) && e.sessionID !== id) onEvent({ type: 'session', id: (id = e.sessionID) });
      const { part = {} } = e;
      if (e.type === 'step_start') from ??= e.timestamp;
      if (e.type === 'text' && part.text?.trim()) {
        answer = part.text.trim();
        until = part.time?.end ?? e.timestamp;
        onEvent({ type: 'text', text: answer });
      }
      if (e.type === 'tool_use') {
        const { tool, state = {} } = part;
        until = Math.max(until ?? 0, state.time?.start ?? 0) || until;
        if (state.status === 'error' && /rejected permission|not allowed|denied/i.test(state.error ?? '')) {
          const ask = readAsk(part, cwd);
          // What our rules never allow is not a question for you.
          if (/rejected permission/i.test(state.error)) asks.push(ask);
          onEvent({ type: 'refused', text: `was not allowed: ${short(ask.text, 160)}` });
        } else {
          const files = CHANGES.has(tool) && state.status === 'completed' ? [state.input?.filePath, ...patched(state.input?.patchText)].filter(Boolean).map((f) => place(f, cwd)) : [];
          onEvent({ type: 'tool', name: tool, text: describeTool(tool, state.input, cwd), files });
        }
      }
      if (e.type === 'step_finish') {
        const t = part.tokens;
        if (numbers(t)) {
          measured = true;
          const out = t.output + (t.reasoning ?? 0);
          usage.fresh += t.input;
          usage.output += out;
          usage.cached += t.cache?.read ?? 0;
          usage.writes += t.cache?.write ?? 0;
          if (from && until > from) onEvent({ type: 'speed', tokens: out, seconds: (until - from) / 1000 });
        }
        from = e.timestamp;
        until = null;
        if (part.cost > 0) cost += part.cost;
        if (used() > perTurn) cut({ kind: 'budget', text: 'reached its token limit for one turn' });
        else if (cost > perTurnUsd) cut({ kind: 'budget', text: 'reached its cost limit for one turn' });
      }
      if (e.type === 'error') error = e.error?.data?.message ?? e.error?.message ?? e.error?.name ?? 'OpenCode ran into a problem';
    });
    child.stderr.on('data', (d) => (err = (err + d).slice(-4000)));
    child.stdin.on('error', () => {});
    child.stdin.end(text);
    const stop = () => cut({ kind: 'stopped', text: 'stopped by you' });
    signal?.addEventListener('abort', stop, { once: true });
    const end = (outcome) => {
      clearTimeout(force);
      signal?.removeEventListener('abort', stop);
      resolve({ session: id, model: isModel(model) ? model : null, usage: measured ? usage : null, tokens: used(), cost, ...(ended ?? outcome) });
    };
    child.on('error', (e) => end({ kind: 'failed', text: e.code === 'ENOENT' ? MISSING : e.message }));
    child.on('close', (code) => {
      last();
      if (error) return end(failure(error));
      if (asks.length) return end({ kind: 'permission', text: [...new Set(asks.map((a) => a.text))].join('\n'), rules: [...new Set(asks.map((a) => a.rule))] });
      if (!answer && !measured) return end(failure(err.trim().split('\n').pop() || (code ? `OpenCode stopped with code ${code}` : '')));
      end(readOutcome(answer));
    });
  });
}

/** Runs a short OpenCode command and gives back what it prints. */
function print(program, args, timeout) {
  return new Promise((resolve) => {
    // In an empty place, so that no project can add anything.
    const child = start(program, args, { cwd: tmpdir(), env: { ...process.env, OPENCODE_DISABLE_AUTOUPDATE: '1' } });
    let out = '';
    const timer = setTimeout(() => stopProgram(child), timeout);
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (d) => (out.length < 50_000_000 ? (out += d) : null));
    child.stderr.resume();
    child.stdin.on('error', () => {});
    child.on('error', () => resolve(null));
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve(code === 0 ? out : null);
    });
    child.stdin.end();
  });
}


/** `opencode models --verbose` prints a name and then what it knows, for each one. */
export function readModels(text) {
  const models = [];
  let id = null;
  let body = null;
  for (const row of String(text).split(/\r?\n/)) {
    if (body === null) {
      if (row === '{') body = '{';
      else if (isModel(row.trim())) id = row.trim();
      continue;
    }
    body += `\n${row}`;
    if (row !== '}') continue;
    try {
      const m = JSON.parse(body);
      // Without tools a model cannot write a file.
      if (id && m.capabilities?.toolcall !== false && !['deprecated', 'alpha'].includes(m.status)) {
        const { input = 0, output = 0 } = m.cost ?? {};
        const provider = m.providerID ?? id.split('/')[0];
        const size = m.limit?.context >= 1000 ? `, reads ${Math.round(m.limit.context / 1000)}k` : '';
        const local = /^https?:\/\/(localhost|127\.|\[::1\])/.test(m.api?.url ?? '');
        // No price can also mean that nobody wrote it down. Only for OpenCode's own models it means free.
        const free = !input && !output && (local || provider === 'opencode');
        const price = local ? 'on this computer' : free ? 'free' : input || output ? `$${input}/$${output} per million tokens` : 'price not listed';
        models.push({ id, title: short(m.name ?? id, 40), name: id, provider, free, about: `${provider}, ${price}${size}`, efforts: Object.keys(m.variants ?? {}).filter((v) => /^[a-z]{2,12}$/.test(v)) });
      }
    } catch {
      // One that cannot be read is left out.
    }
    id = body = null;
  }
  // Yours first, then the free ones.
  return models.sort((a, b) => (a.provider === 'opencode') - (b.provider === 'opencode'));
}

/** Which models there are. Sends no prompt, so it is free. */
export async function look({ timeout = 30_000 } = {}) {
  const program = locate();
  if (!program) return { installed: false, signedIn: false, windows: [], models: [] };
  const text = await print(program, ['models', '--verbose'], timeout);
  if (text === null) return { installed: true, signedIn: null, plan: null, windows: [], models: [], problem: 'OpenCode did not answer' };
  const models = readModels(text);
  const free = models.filter((m) => m.free).length;
  return { installed: true, signedIn: models.length > 0, plan: null, windows: [], models, note: models.length ? `${models.length} models${free ? `, ${free} free` : ''}` : 'no models yet' };
}

/** Asks which provider and for its key, in this terminal. We never see it. */
export const loginArgs = ['auth', 'login'];

export const sessionArgs = (agent) => ['--session', agent.session, ...(isModel(agent.model) ? ['--model', agent.model] : [])];
