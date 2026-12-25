import { codexUsage, difference } from '../crew/usage.js';
// Codex as a harness. Talks to `codex app-server`, the same way its editor
// extension does, because only that asks before it runs something risky.
import { readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { find, readLines, start, stopProgram } from './process.js';
import { isSession, place, readOutcome, short, time } from './words.js';

export const title = 'Codex';
export const maker = 'Codex';
export const meter = 'tokens'; // Codex reports tokens, never a price.
export const pack = '@openai/codex';
export const install = 'Get it with: npm install -g @openai/codex';
const MISSING = `Codex is not installed. ${install}`;
const { version } = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8'));
const CLIENT = { name: 'crewdraft', title: 'CrewDraft', version };

/** Where Codex is, or null. CREWDRAFT_CODEX names a script to run instead. */
export function locate(env = process.env) {
  if (env.CREWDRAFT_CODEX) return { file: process.execPath, before: [env.CREWDRAFT_CODEX], shell: false };
  return find('codex', env);
}

/** One running app-server and the messages going back and forth. */
export class Server {
  constructor(program, { cwd, args = [], onEvent = () => {}, onAsk = () => null }) {
    this.child = start(program, ['app-server', ...args], { cwd });
    this.waiting = new Map();
    this.count = 0;
    this.err = '';
    this.child.stderr.on('data', (d) => (this.err = (this.err + d).slice(-4000)));
    this.child.stdin.on('error', () => {});
    const last = readLines(this.child.stdout, (line) => {
      let m;
      try {
        m = JSON.parse(line);
      } catch {
        return;
      }
      // Codex numbers its own requests from 0, so only `undefined` means none.
      if (m.id !== undefined && m.method) return this.send({ id: m.id, ...(onAsk(m.method, m.params ?? {}) ?? { error: { code: -32601, message: 'CrewDraft cannot do this' } }) });
      if (m.method) return onEvent(m.method, m.params ?? {});
      const job = this.waiting.get(m.id);
      this.waiting.delete(m.id);
      m.error ? job?.reject(new Error(m.error.message ?? 'Codex refused a request')) : job?.resolve(m.result ?? {});
    });
    this.closed = new Promise((resolve) => {
      const over = (error) => {
        last();
        for (const job of this.waiting.values()) job.reject(error ?? new Error(this.reason()));
        this.waiting.clear();
        resolve(error);
      };
      this.child.on('error', (error) => over(error));
      this.child.on('close', () => over());
    });
  }

  /** Why it stopped, from its log. Log lines carry colours and a time. */
  reason() {
    const lines = this.err.replace(/\x1b\[[0-9;]*m/g, '').split('\n').map((l) => l.trim()).filter((l) => l && !/bubblewrap/.test(l));
    return short(lines.at(-1) ?? 'Codex stopped without an answer', 300);
  }

  send(message) {
    if (this.child.stdin.writable) this.child.stdin.write(`${JSON.stringify(message)}\n`);
  }

  ask(method, params = {}) {
    return new Promise((resolve, reject) => {
      this.waiting.set(++this.count, { resolve, reject });
      this.send({ id: this.count, method, params });
    });
  }

  async hello(capabilities) {
    await this.ask('initialize', { clientInfo: CLIENT, ...(capabilities && { capabilities }) });
    this.send({ method: 'initialized' });
  }

  stop(signal) {
    stopProgram(this.child, signal);
  }
}

/** `/bin/bash -lc 'npm test'` is `npm test` to a person. Only when nothing gets lost. */
export function unwrap(command = '') {
  return command.match(/^\S*\b(?:ba|z)?sh -l?c '([^']*)'$/)?.[1] ?? command.match(/^"?[^"']*\b(?:powershell|pwsh)(?:\.exe)?"?(?: -NoProfile)? -Command '([^']*)'$/i)?.[1] ?? command;
}

/** What Codex is doing, in the same words as the other harness. Null when there is nothing to tell. */
export function describeItem(item, cwd) {
  switch (item.type) {
    case 'commandExecution': {
      const seen = (item.commandActions ?? []).filter((a) => a.type !== 'unknown');
      if (seen.length && seen.length === item.commandActions.length) {
        const [first] = seen;
        const more = seen.length > 1 ? ` and ${seen.length - 1} more` : '';
        if (first.type === 'read') return `reads ${place(first.path ?? first.name, cwd)}${more}`;
        if (first.type === 'search') return `looks for ${short(first.query ?? first.command, 80)}${more}`;
        return `looks around ${first.path ? place(first.path, cwd) : 'the folder'}${more}`;
      }
      // Its own short form, without the shell around it.
      const [only, more] = item.commandActions ?? [];
      return `runs ${short(unwrap(only && !more ? only.command : item.command), 120)}`;
    }
    case 'fileChange': {
      const [first, ...rest] = item.changes ?? [];
      if (!first) return null;
      const verb = { add: 'writes', delete: 'deletes' }[first.kind?.type] ?? 'edits';
      return `${verb} ${place(first.path, cwd)}${rest.length ? ` and ${rest.length} more` : ''}`;
    }
    case 'mcpToolCall': return `uses ${short(`${item.server} ${item.tool}`, 80)}`;
    case 'webSearch': return `searches for ${short(item.query, 80)}`;
    case 'imageView': return `looks at ${place(item.path, cwd)}`;
    case 'collabAgentToolCall': return 'asks a helper';
    case 'contextCompaction': return 'sums up what happened so far';
    default: return null;
  }
}

/** Only plain letters, line ends and tabs. Anything else could hide what it says. */
const plain = (text) => /^[\x20-\x7E\n\t]+$/.test(text) && text.length < 4000;

/**
 * One thing Codex asks for: what to show, and a rule that allows exactly that
 * and nothing more. No rule means it cannot be allowed with one key.
 */
export function readAsk(method, params, { cwd, changes = [] } = {}) {
  if (method === 'item/fileChange/requestApproval') {
    const files = changes.map((c) => place(c.path, cwd));
    const known = files.length && files.every(plain) && !params.grantRoot;
    return { text: files.length ? `edits ${files.join(', ')}` : 'edits files', rules: known ? files.map((f) => JSON.stringify(['edit', f])) : [null] };
  }
  const host = params.networkApprovalContext?.host;
  if (host) return { text: `connects to ${host}`, rules: [/^[a-z0-9.-]+$/i.test(host) ? JSON.stringify(['connect', host]) : null] };
  const command = params.command ?? '';
  const where = params.cwd && place(params.cwd, cwd) !== '.' ? ` in ${params.cwd}` : '';
  if ((params.kind ?? 'command') !== 'command') return { text: `types into a running program${command ? `: ${unwrap(command)}` : ''}`, rules: [null] };
  return { text: `runs ${unwrap(command)}${where}`, rules: [command && plain(command + where) ? JSON.stringify(['run', params.cwd ?? '', command]) : null] };
}

/** Role and skills for a session. Codex has no crew files of its own, so it gets ours. */
async function briefing(cwd, role) {
  if (!role) return null;
  const text = await readFile(path.join(cwd, '.claude/agents', `crew-${role}.md`), 'utf8');
  const [, head = '', body = text] = text.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n([\s\S]*)$/) ?? [];
  const skills = head.match(/^skills:\r?\n((?: +- .+\r?\n?)+)/m)?.[1].trim().split(/\r?\n/).map((l) => l.replace(/^\s*- /, '')) ?? [];
  const extra = skills.length ? `\nYour skills are in these files. Read each one from start to end before your first step and work the way it says. Files it mentions are next to it.\n${skills.map((s) => `- .claude/skills/${s}/SKILL.md`).join('\n')}\n` : '';
  return body.trim() + '\n' + extra;
}

/** How much Codex may do by itself, for each of our permission modes. */
export function settings(permission, allow = []) {
  return {
    sandbox: permission === 'manual' ? 'read-only' : 'workspace-write',
    approvalPolicy: 'on-request',
    // In auto, Codex checks risky steps itself. Once you allowed something, it
    // has to come to us, because only we know what you said yes to.
    approvalsReviewer: permission === 'auto' && !allow.length ? 'auto_review' : 'user',
  };
}

/** Tokens that were not read from cache, which is what mostly counts against a plan. */
export const fresh = (u = {}) => Math.max(0, (u.inputTokens ?? 0) - (u.cachedInputTokens ?? 0)) + (u.outputTokens ?? 0);

export function readLimits({ rateLimits, rateLimitsByLimitId } = {}) {
  const found = rateLimitsByLimitId?.codex ?? rateLimits ?? {};
  const windows = [found.primary, found.secondary].filter((w) => typeof w?.usedPercent === 'number').map((w) => {
    const hours = (w.windowDurationMins ?? 0) / 60;
    const name = !hours ? 'limit' : hours >= 167 && hours <= 169 ? 'week' : hours < 48 ? `${Math.round(hours)}h` : `${Math.round(hours / 24)}d`;
    return { name, used: w.usedPercent, until: time(w.resetsAt) };
  });
  return { plan: found.planType && found.planType !== 'unknown' ? found.planType : null, windows };
}

/** Runs one turn. Resolves with how it ended, and never rejects. */
export async function runTurn(prompt, { cwd, role, session = null, model, effort = null, permission = 'auto', perTurn = Infinity, allow = [], signal, onEvent = () => {} }) {
  const program = locate();
  if (!program) return { kind: 'failed', text: MISSING, session, tokens: 0 };
  const allowed = new Set(allow);
  const changes = new Map();
  const refused = [];
  let thread = isSession(session) ? session : null;
  let turn = null;
  let used = null;
  let base = null;
  let previous, usage;
  let since = Date.now(); // When the model was asked, for its speed.
  let answer = '';
  let ended = null; // Set when we stop the turn ourselves, and why.
  let usedModel = null;
  let limits = null;
  let over;
  const done = new Promise((resolve) => (over = resolve));

  let force;
  const cut = (outcome) => {
    ended ??= outcome;
    if (turn) server.ask('turn/interrupt', { threadId: thread, turnId: turn }).catch(() => {});
    else server.stop();
    force ??= setTimeout(() => server.stop(), 4000);
    force.unref();
  };

  const server = new Server(program, {
    cwd,
    onAsk(method, params) {
      if (method === 'item/commandExecution/requestApproval' || method === 'item/fileChange/requestApproval') {
        const ask = readAsk(method, params, { cwd, changes: changes.get(params.itemId) });
        if (ask.rules.every((r) => r && allowed.has(r))) return { result: { decision: 'accept' } };
        // Stop here and let the person read it. After a yes it asks again.
        cut({ kind: 'permission', ...ask });
        return { result: { decision: 'cancel' } };
      }
      if (method === 'item/tool/requestUserInput') {
        cut({ kind: 'question', text: (params.questions ?? []).map((q) => [q.question, ...(q.options ?? []).map((o) => `- ${o.label}`)].join('\n')).join('\n').slice(0, 2000) || 'It has a question.' });
        return { result: { answers: {} } };
      }
      if (method === 'item/permissions/requestApproval') {
        onEvent({ type: 'refused', text: 'asked for wider access and did not get it' });
        return { result: { permissions: {} } };
      }
      if (method === 'mcpServer/elicitation/request') return { result: { action: 'decline' } };
      return null;
    },
    onEvent(method, params) {
      if (method === 'account/rateLimits/updated') {
        const next = readLimits(params);
        if (next.windows.length) limits = next;
        return;
      }
      if (params.threadId && thread && params.threadId !== thread) return; // A helper it started.
      if (method === 'turn/started') [turn, since] = [params.turn.id, Date.now()];
      if (method === 'thread/tokenUsage/updated') {
        const counters = params.tokenUsage;
        const total = fresh(counters?.total);
        const current = codexUsage(counters?.total);
        const active = turn && params.turnId === turn;
        if (previous === undefined) {
          // A lifetime total alone cannot identify the first delta after resume.
          const last = codexUsage(counters?.last) ?? (isSession(session) ? null : current);
          previous = active ? (last ? difference(current, last) : null) : current;
        }
        if (active) usage = previous ? difference(current, previous) : null;
        if (active && counters?.last) {
          onEvent({ type: 'speed', tokens: counters.last.outputTokens ?? 0, seconds: (Date.now() - since) / 1000 });
          since = Date.now();
        }
        // A resumed session first repeats what earlier turns used.
        base ??= active ? total - fresh(counters?.last ?? counters?.total) : total;
        used = total - base;
        if (used > perTurn) cut({ kind: 'budget', text: 'reached its token limit for one turn' });
      }
      if (method === 'item/started') {
        const { item } = params;
        if (item.type === 'fileChange') changes.set(item.id, item.changes ?? []);
        const text = describeItem(item, cwd);
        if (text) onEvent({ type: 'tool', name: item.type, text, files: (item.type === 'fileChange' ? item.changes ?? [] : []).map((c) => place(c.path, cwd)) });
      }
      if (method === 'item/completed') {
        const { item } = params;
        // It goes on when the tool has answered.
        if (['commandExecution', 'fileChange', 'mcpToolCall', 'webSearch'].includes(item.type)) since = Date.now();
        if (item.type === 'agentMessage' && item.text?.trim()) onEvent({ type: 'text', text: (answer = item.text.trim()) });
        if (item.status === 'declined' && !ended) {
          refused.push(item);
          onEvent({ type: 'refused', text: `was not allowed: ${describeItem(item, cwd)}` });
        }
      }
      if (method === 'model/rerouted' && params.toModel) onEvent({ type: 'model', text: (usedModel = params.toModel) });
      if (method === 'turn/completed') over(params.turn);
    },
  });

  const stop = () => cut({ kind: 'stopped', text: 'stopped by you' });
  if (signal?.aborted) stop();
  signal?.addEventListener('abort', stop, { once: true });

  let outcome;
  try {
    await server.hello();
    const options = { cwd, model: model ?? null, developerInstructions: await briefing(cwd, role), ...settings(permission, allow) };
    const opened = thread ? await server.ask('thread/resume', { threadId: thread, excludeTurns: true, ...options }) : await server.ask('thread/start', options);
    thread = opened.thread.id;
    onEvent({ type: 'session', id: thread });
    onEvent({ type: 'model', text: (usedModel = opened.model) });
    if (!ended) {
      await server.ask('turn/start', { threadId: thread, input: [{ type: 'text', text: prompt }], ...(/^[a-z]{2,12}$/.test(effort ?? '') && { effort }) });
      const result = await Promise.race([done, server.closed.then(() => null)]);
      if (ended) outcome = ended;
      else if (!result) outcome = { kind: 'failed', text: server.reason() };
      else if (result.status === 'failed') outcome = failure(result.error, limits);
      else if (result.status === 'interrupted') outcome = { kind: 'stopped', text: 'stopped before it was done' };
      else {
        outcome = readOutcome(answer);
        if (outcome.kind !== 'done' && refused.length) outcome = refusals(refused, cwd);
      }
    }
  } catch (error) {
    outcome = error.code === 'ENOENT' ? { kind: 'failed', text: MISSING } : failed(short(error.message, 300));
  }
  signal?.removeEventListener('abort', stop);
  server.child.stdin.end();
  const wait = setTimeout(() => server.stop(), 1500);
  await server.closed;
  clearTimeout(wait);
  clearTimeout(force);
  return { session: thread, model: usedModel, usage, tokens: Math.max(0, used ?? 0), limits, ...(ended ?? outcome) };
}

const SIGN_IN = { kind: 'signin', text: 'Codex is not signed in.' };
const failed = (text) => (/unauthorized|401|not logged in|authentication required|sign in/i.test(text) ? SIGN_IN : { kind: 'failed', text });

function failure(error, limits) {
  const info = error?.codexErrorInfo;
  if (info === 'usageLimitExceeded') {
    const full = limits?.windows.filter((w) => w.used >= 100 && w.until).map((w) => w.until) ?? [];
    return { kind: 'limit', until: full.length ? Math.max(...full) : null, text: short(error.message, 300) };
  }
  return info === 'unauthorized' ? SIGN_IN : failed(short(error?.message ?? 'Codex ran into a problem', 300));
}

/** Things Codex's own check refused, turned into something you can allow. */
function refusals(items, cwd) {
  const asks = items.map((item) => (item.type === 'fileChange' ? readAsk('item/fileChange/requestApproval', {}, { cwd, changes: item.changes }) : readAsk('item/commandExecution/requestApproval', { command: item.command, cwd: item.cwd }, { cwd })));
  const texts = [...new Set(asks.map((a) => a.text))];
  return { kind: 'permission', text: texts.join('\n'), rules: [...new Set(asks.flatMap((a) => a.rules))] };
}

/** Plan, limits and models. Sends no prompt, so it is free. */
export async function look({ timeout = 20_000 } = {}) {
  const program = locate();
  if (!program) return { installed: false, signedIn: false, windows: [], models: [] };
  const server = new Server(program, { cwd: tmpdir() });
  const timer = setTimeout(() => server.stop(), timeout);
  const found = { installed: true, signedIn: null, plan: null, windows: [], models: [] };
  try {
    await server.hello();
    const [account, usage, models] = await Promise.allSettled([server.ask('account/read'), server.ask('account/rateLimits/read'), server.ask('model/list')]);
    if (account.value) found.signedIn = Boolean(account.value.account) || account.value.requiresOpenaiAuth === false;
    if (usage.value) Object.assign(found, readLimits(usage.value));
    found.plan ??= account.value?.account?.planType ?? null;
    found.models = (models.value?.data ?? []).filter((m) => !m.hidden).map((m) => ({ id: m.id, title: m.displayName ?? m.id, name: m.model, about: short(m.description, 80), efforts: (m.supportedReasoningEfforts ?? []).map((r) => r.reasoningEffort), normal: m.isDefault === true }));
  } catch (error) {
    found.problem = short(error.message, 120);
  }
  server.child.stdin.end();
  const wait = setTimeout(() => server.stop(), 1500);
  await server.closed;
  clearTimeout(timer);
  clearTimeout(wait);
  return found;
}

/** Opens its own sign-in, in the browser. We never see a password. */
export const loginArgs = ['login'];

/** The command that opens one agent's own session, full screen. */
export const sessionArgs = (agent) => ['resume', agent.session, ...(agent.model ? ['--model', agent.model] : [])];
