// Runs Codex once in a workspace and reports how many tokens it used.
//
// Codex normally works through a shell, reads your own instructions and starts
// your helpers. Here it gets none of that, only the five file tools from
// files.js. It has a mode for this, and tells us whether it really used it. An
// older Codex ignores the wish without a word, so without that answer the run
// does not count and nothing is sent to a model.
import { codexUsage } from '../crew/usage.js';
import { readFile } from 'node:fs/promises';
import { fresh, install, locate, Server } from '../harness/codex.js';
import { short } from '../harness/words.js';
import { AgentError } from './agent.js';
import { NAMES, toolbox, TOOLS } from './files.js';

/** What an agent may do here. Runs with different rules are never compared. */
export const RULES = `isolated: ${NAMES.join()}`;

const BASE = `You are a coding agent. You work alone in one project folder, with only the tools you are given: ${NAMES.join(', ')}. You cannot run commands or use the network, and nobody can answer questions. Look at the files first, then do the whole task by changing files in the folder. Check your work by reading it again. When you are done, say in one sentence what you made.`;
// Codex wants something here, so a run without a skill says that there is none.
const NO_SKILL = 'There is no extra guidance for this task.';
const OFF = ['hooks', 'plugins', 'apps', 'memories'].flatMap((name) => ['--disable', name]);

export async function runCodex(prompt, { cwd, model, perRun, skillFile, timeout = 15 * 60_000, signal }) {
  if (signal?.aborted) throw new AgentError('stopped');
  const program = locate();
  if (!program) throw new AgentError(`Codex is not installed. ${install}`);
  const skill = skillFile ? await readFile(skillFile, 'utf8') : NO_SKILL;
  const box = toolbox(cwd);
  const started = Date.now();
  let thread = null;
  let turn = null;
  let total;
  let turns = 0;
  let usedModel = null;
  let note = null;
  let over;
  const done = new Promise((resolve) => (over = resolve));

  const server = new Server(program, {
    cwd,
    args: OFF,
    onAsk(method, params) {
      if (method !== 'item/tool/call' || params.namespace) return null; // It gets an error.
      const { ok, text } = box.call(params.tool, params.arguments);
      return { result: { success: ok, contentItems: [{ type: 'inputText', text }] } };
    },
    onEvent(method, params) {
      if (method === 'turn/started') turn = params.turn.id;
      if (method === 'model/rerouted' && params.toModel) usedModel = params.toModel;
      if (method === 'thread/tokenUsage/updated') {
        total = params.tokenUsage?.total;
        turns++;
        if (fresh(total) > perRun) cut('hit the token cap');
      }
      if (method === 'turn/completed') over(params.turn);
    },
  });
  let force;
  function cut(why) {
    note ??= why;
    if (turn) server.ask('turn/interrupt', { threadId: thread, turnId: turn }).catch(() => {});
    else server.stop();
    force ??= setTimeout(() => server.stop(), 4000);
  }
  const stop = () => cut('stopped');
  signal?.addEventListener('abort', stop, { once: true });
  const clock = setTimeout(() => cut('ran out of time'), timeout);

  try {
    await server.hello({ experimentalApi: true });
    const opened = await server.ask('thread/start', {
      cwd, model: model ?? null, ephemeral: true, environments: [], isolatedDynamicTools: true, dynamicTools: TOOLS,
      baseInstructions: BASE, developerInstructions: skill, sandbox: 'read-only', approvalPolicy: 'never',
    }).catch((error) => {
      // A Codex that does not know these words is too old as well.
      if (/unknown (field|variant)|isolat|dynamic|experimental/i.test(error.message)) return {};
      throw error;
    });
    if (opened.isolatedDynamicTools !== true || opened.instructionSources?.length) {
      throw new AgentError('This Codex cannot be limited to file tools, so the test would not be fair. Update it with: npm install -g @openai/codex@latest');
    }
    thread = opened.thread.id;
    usedModel = opened.model;
    if (!note) await server.ask('turn/start', { threadId: thread, input: [{ type: 'text', text: prompt }] });
    const result = note ? null : await Promise.race([done, server.closed.then(() => null)]);
    if (signal?.aborted) throw new AgentError('stopped');
    if (!note && !result) throw new AgentError(server.reason());
    // Hitting the cap or the clock is a result: it used too much. A failed
    // sign-in or a limit is not, and must not count against anyone.
    if (!note && result.status !== 'completed') throw new AgentError(short(result.error?.message ?? 'Codex stopped before it was done', 300));
    return {
      cost: 0,
      tokens: total ? fresh(total) : note ? perRun : 0,
      usage: codexUsage(total),
      turns,
      ms: Date.now() - started,
      model: usedModel ?? model ?? null,
      effort: opened.reasoningEffort ?? null,
      note,
    };
  } catch (error) {
    if (signal?.aborted) throw new AgentError('stopped');
    if (error instanceof AgentError) throw error;
    throw new AgentError(/401|unauthorized|not logged in/i.test(error.message) ? 'Codex is not signed in. Run: codex login' : short(error.message, 300));
  } finally {
    clearTimeout(clock);
    signal?.removeEventListener('abort', stop);
    server.child.stdin.end();
    const wait = setTimeout(() => server.stop(), 1500);
    await server.closed;
    clearTimeout(wait);
    clearTimeout(force);
  }
}
