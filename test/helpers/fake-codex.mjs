// Stands in for `codex app-server`. Sends the same messages as Codex 0.174, in
// the same order. What it does depends on words in the prompt. In a tryout it
// behaves like 0.180, where a session can be limited to tools we bring.
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { createInterface } from 'node:readline';

const out = (m) => process.stdout.write(`${JSON.stringify(m)}\n`);
const store = path.join(process.env.CREWDRAFT_CACHE ?? process.cwd(), 'fake'); // Not in the project, or it would count as a change.
const file = (id) => path.join(store, `${id}.json`);
const now = Math.floor(Date.now() / 1000);
const limits = JSON.parse(process.env.FAKE_CODEX_LIMITS ?? 'null') ?? { primary: { usedPercent: 25, windowDurationMins: 300, resetsAt: now + 3600 }, secondary: { usedPercent: 60, windowDurationMins: 10080, resetsAt: now + 86400 * 3 }, planType: 'plus' };
const waiting = new Map();
let asked = 0; // The real one starts at 0 too, which is easy to mistake for "no id".
let thread, turn, memory, options;

const ask = (method, params) => new Promise((resolve) => {
  waiting.set(asked, resolve);
  out({ id: asked++, method, params: { threadId: thread, turnId: turn, startedAtMs: 0, ...params } });
});
const note = (method, params) => out({ method, params: { threadId: thread, turnId: turn, ...params } });
const item = (it) => {
  note('item/started', { item: { status: 'inProgress', ...it } });
  return (status = 'completed') => note('item/completed', { item: { ...it, status } });
};
const usage = (n) => {
  memory.tokens += n;
  const as = (t) => ({ inputTokens: t * 3, cachedInputTokens: t * 2, outputTokens: 0, reasoningOutputTokens: 0, totalTokens: t * 3 });
  note('thread/tokenUsage/updated', { tokenUsage: { total: as(memory.tokens), last: as(n), modelContextWindow: 1000 } });
};
const command = (cmd) => ({ type: 'commandExecution', id: `exec-${asked}`, command: `/bin/bash -lc '${cmd}'`, cwd: process.cwd(), commandActions: [{ type: 'unknown', command: cmd }] });
const finish = (status, error = null) => {
  writeFileSync(file(thread), JSON.stringify(memory));
  note('turn/completed', { turn: { id: turn, items: [], status, error } });
};
const say = (text) => {
  item({ type: 'agentMessage', id: `m${asked}`, text })();
  finish('completed');
};

/** A tryout: reads, then writes the solution when it has a skill. All through the tools it was given. */
async function solve() {
  const mode = process.env.FAKE_CODEX_MODE ?? '';
  const use = async (tool, args, more = {}) => (await ask('item/tool/call', { callId: `c${asked}`, namespace: null, tool, arguments: args, ...more })) ?? {};
  usage(1000);
  if (mode === 'signed-out') return finish('failed', { message: 'unexpected status 401 Unauthorized', codexErrorInfo: 'unauthorized' });
  if (mode === 'crash') process.exit(101);
  if (mode === 'hang') return;
  const seen = [await use('Glob', { pattern: '**/*' })];
  if (mode === 'hungry') return usage(10_000_000);
  if (mode === 'escape') seen.push(await use('Read', { path: '../../../../etc/passwd' }), await use('Write', { path: '../escaped.txt', content: 'x' }), await use('Bash', { command: 'id' }), await use('Read', { path: 'x' }, { namespace: 'other' }));
  const from = process.env.FAKE_SOLUTION;
  const skilled = /^# Skill:/.test(options.developerInstructions);
  if (from && skilled) for (const e of readdirSync(from, { recursive: true, withFileTypes: true })) {
    if (e.isFile()) await use('Write', { path: path.relative(from, path.join(e.parentPath, e.name)), content: readFileSync(path.join(e.parentPath, e.name), 'utf8') });
  }
  if (process.env.FAKE_LOG) appendFileSync(process.env.FAKE_LOG, `${JSON.stringify({ seen })}\n`);
  usage(skilled ? 900 : 500);
  say('Made it.');
}

async function work(prompt) {
  if (options.isolatedDynamicTools) return solve();
  memory.story += `\n${prompt.replace(/^Already done:.*$/m, '')}`;
  const { story } = memory;
  item({ type: 'userMessage', id: 'u' })();
  usage(1000);
  if (/#limit/.test(story)) {
    out({ method: 'account/rateLimits/updated', params: { rateLimits: { limitId: 'codex', primary: { usedPercent: 100, windowDurationMins: 300, resetsAt: now + 1800 }, secondary: null } } });
    return finish('failed', { message: "You've hit your usage limit.", codexErrorInfo: 'usageLimitExceeded' });
  }
  if (/#signed-out/.test(story)) return finish('failed', { message: 'unexpected status 401 Unauthorized', codexErrorInfo: 'unauthorized' });
  if (/#crash/.test(story)) {
    console.error('\x1b[2m2026-12-25\x1b[0m thread panicked: out of cheese');
    process.exit(101);
  }
  if (/#slow/.test(story)) return void item(command('npm run build'));
  if (/#hungry/.test(story)) return void usage(10_000_000);
  if (/#ask/.test(story) && !/blue/.test(story)) return say('NEEDS YOU: Which colour?');
  if (/#danger/.test(story) && !/said no/.test(story)) {
    const cmd = command('npm publish');
    const over = item(cmd);
    if (options.approvalsReviewer === 'auto_review') {
      over('declined');
      return say('I could not publish.');
    }
    const { decision } = await ask('item/commandExecution/requestApproval', { itemId: cmd.id, kind: 'command', command: cmd.command, cwd: cmd.cwd, reason: 'Publish it?' });
    if (decision === 'cancel') return finish('interrupted');
    over(decision === 'accept' ? 'completed' : 'declined');
  }
  const target = path.join(process.cwd(), 'src/codex.js');
  mkdirSync(path.dirname(target), { recursive: true });
  const change = item({ type: 'fileChange', id: 'f1', changes: [{ path: target, kind: { type: 'add' }, diff: '' }] });
  writeFileSync(target, `// ${thread}\n`);
  change();
  say(`**DONE:** ${options.developerInstructions?.match(/You are the (\w+) member/)?.[1] ?? 'lead'} finished`);
}

const handle = {
  initialize: () => ({ userAgent: 'fake' }),
  'account/read': () => ({ account: { type: 'chatgpt', planType: 'plus', email: null }, requiresOpenaiAuth: true }),
  'account/rateLimits/read': () => ({ rateLimits: { limitId: 'codex', ...limits } }),
  'model/list': () => ({ data: [{ id: 'gpt-9-sol', model: 'gpt-9-sol', displayName: 'GPT-9-Sol', description: 'For everyday work.', hidden: false, isDefault: true }, { id: 'gpt-9-old', model: 'gpt-9-old', hidden: true }] }),
  'thread/start': (p) => open(`t-${process.pid}-${Date.now()}`, p),
  'thread/resume': (p) => open(p.threadId, p),
  'turn/start': (p) => {
    turn = `turn-${Date.now()}`;
    const [{ text }] = p.input;
    if (process.env.FAKE_LOG) appendFileSync(process.env.FAKE_LOG, `${JSON.stringify({ codex: true, args: process.argv.slice(2), prompt: text, session: thread, options })}\n`);
    setTimeout(() => {
      note('turn/started', { turn: { id: turn, items: [], status: 'inProgress' } });
      work(text);
    }, 10);
    return { turn: { id: turn } };
  },
  'turn/interrupt': () => {
    setTimeout(() => finish('interrupted'), 10);
    return {};
  },
};
function open(id, p) {
  mkdirSync(store, { recursive: true });
  options = p;
  thread = id;
  memory = existsSync(file(id)) ? JSON.parse(readFileSync(file(id), 'utf8')) : { tokens: 0, story: '' };
  // An older Codex does not know the wish and says nothing about it.
  const old = process.env.FAKE_CODEX_MODE === 'old';
  if (p.isolatedDynamicTools && !old && (!p.baseInstructions || !p.developerInstructions || p.environments?.length !== 0 || !p.ephemeral)) throw new Error('explicit isolation requires more');
  return { thread: { id }, model: p.model ?? 'gpt-9-sol', reasoningEffort: null, instructionSources: old ? ['/home/you/.codex/AGENTS.md'] : [], ...(p.isolatedDynamicTools && !old && { isolatedDynamicTools: true }) };
}

createInterface({ input: process.stdin }).on('line', (line) => {
  const m = JSON.parse(line);
  if (m.method === undefined) return waiting.get(m.id)?.(m.result ?? {});
  if (m.id === undefined) return;
  const answer = handle[m.method];
  out(answer ? { id: m.id, result: answer(m.params ?? {}) } : { id: m.id, error: { code: -32601, message: `no ${m.method}` } });
}).on('close', () => process.exit(0));
