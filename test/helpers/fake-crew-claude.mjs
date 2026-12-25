// Stands in for `claude -p --output-format stream-json`. What it does depends
// on words in the prompt, so tests read like a story.
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { createInterface } from 'node:readline';

const args = process.argv.slice(2);
const flag = (n) => (args.includes(n) ? args[args.indexOf(n) + 1] : undefined);
const allowed = args.flatMap((a, i) => (args[i - 1] === '--allowedTools' ? [a] : []));
// The prompt comes as a message, and the way in stays open to interrupt it.
let interrupt = () => {};
const prompt = await new Promise((resolve) => createInterface({ input: process.stdin }).on('line', (line) => {
  const m = JSON.parse(line);
  if (m.type === 'user') resolve(m.message.content);
  if (m.type === 'control_request' && m.request.subtype === 'interrupt') interrupt();
}));

const session = flag('--resume') ?? `s-${process.pid}-${Date.now()}`;
const store = path.join(process.cwd(), '.fake');
mkdirSync(store, { recursive: true });
const file = path.join(store, `${session}.json`);
const memory = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : { cost: 0, story: '' };
// A task prompt also names finished tasks. Their words are not for this agent.
memory.story += `\n${prompt.replace(/^Already done:.*$/m, '')}`;
if (process.env.FAKE_LOG) appendFileSync(process.env.FAKE_LOG, `${JSON.stringify({ args, prompt, session, allowed })}\n`);

const out = (e) => process.stdout.write(`${JSON.stringify({ session_id: session, ...e })}\n`);
const wait = (ms) => new Promise((r) => setTimeout(r, ms * Number(process.env.FAKE_SPEED ?? 1)));
const tool = (name, input) => out({ type: 'assistant', parent_tool_use_id: null, message: { content: [{ type: 'tool_use', name, input }] } });
const text = (t) => out({ type: 'assistant', parent_tool_use_id: null, message: { content: [{ type: 'text', text: t }] } });
const end = (result, extra = {}) => {
  memory.cost += extra.cost ?? 0.1;
  writeFileSync(file, JSON.stringify(memory));
  // Like the real one: a resumed session reports its whole cost.
  out({ type: 'result', subtype: 'success', is_error: false, result, total_cost_usd: memory.cost, usage: { input_tokens: 15, cache_read_input_tokens: 80, cache_creation_input_tokens: 5, output_tokens: 10 }, permission_denials: [], ...extra });
  process.exit(extra.is_error ? 1 : 0);
};

out({ type: 'system', subtype: 'init' });
const story = memory.story;
if (/Plan the work/.test(prompt)) {
  tool('Read', { file_path: path.resolve('crew/spec.md') });
  await wait(20);
  const board = path.resolve('crew/tasks.md');
  writeFileSync(board, `${readFileSync(board, 'utf8').trimEnd()}\n\n${process.env.FAKE_PLAN ?? '- [ ] T1 @backend Make the tables\n- [ ] T2 @frontend Make the page\n- [ ] T3 @tester Test it (after T1, T2)'}\n`);
  end('Planned.\n\n**DONE:** planned 3 tasks');
}
await wait(20);
if (/#slow/.test(story)) {
  tool('Bash', { command: 'npm run build' });
  if (!/#deaf/.test(story)) interrupt = () => end('', { subtype: 'error_during_execution', is_error: true, cost: 0.03 });
  await wait(60_000);
}
if (/#late-crash/.test(story) && !/Carry on/.test(prompt)) {
  text('Half way.');
  await wait(20);
  process.exit(139);
}
if (/#signed-out/.test(story)) end('Not signed in. Run /login', { is_error: true, cost: 0 });
if (/#silent-crash/.test(story)) process.exit(2);
if (/#ask/.test(story) && !/blue/.test(story)) end('I looked.\nNEEDS YOU: Which colour should the button be?');
if (/#danger/.test(story) && !allowed.includes('Bash(npm publish)') && !/said no/.test(story)) end('I could not publish.', { permission_denials: [{ tool_name: 'Bash', tool_input: { command: 'npm publish' } }] });
if (/#long-command/.test(story)) end('No.', { permission_denials: [{ tool_name: 'Bash', tool_input: { command: `npm run deploy ${'x'.repeat(200)} --and-delete-everything` } }] });
if (/#wild/.test(story)) end('I could not clean up.', { permission_denials: [{ tool_name: 'Bash', tool_input: { command: 'rm -rf build/*' } }] });
if (/#quiet/.test(story)) end('I think that is everything.');
if (/#costly/.test(story) && !/Carry on/.test(prompt)) end('', { subtype: 'error_max_budget_usd', is_error: true, cost: 1 });
text('Working on it.');
tool('Edit', { file_path: path.resolve('src/app.js') });
await wait(20);
end(`All good.\nDONE: ${flag('--agent') ?? 'lead'} finished`);
