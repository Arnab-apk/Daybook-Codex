// Stands in for `opencode`. Prints the same lines as OpenCode 1.19.6, in the
// same order. What it does depends on words in the prompt.
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const args = process.argv.slice(2);
const flag = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : null);

if (args[0] === 'models') {
  const model = (id, name, more) => `${id}\n${JSON.stringify({ id: id.split('/').slice(1).join('/'), providerID: id.split('/')[0], name, api: { url: 'https://example.test/v1' }, status: 'active', cost: { input: 0, output: 0 }, limit: { context: 200000, output: 8000 }, capabilities: { toolcall: true }, variants: { low: {}, medium: {}, high: {} }, ...more }, null, 2)}\n`;
  process.stdout.write(model('opencode/tiny-free', 'Tiny Free') + model('nvidia/big-1', 'Big 1', { cost: { input: 0.5, output: 2 } }) + model('nvidia/no-tools', 'No Tools', { capabilities: { toolcall: false } }) + model('mine/custom', 'Custom', { variants: {} }) + model('ollama/qwen', 'Qwen', { api: { url: 'http://127.0.0.1:11434/v1' }, variants: {} }));
  process.exit(0);
}

let prompt = '';
for await (const chunk of process.stdin) prompt += chunk;
const store = path.join(process.env.CREWDRAFT_CACHE ?? process.cwd(), 'fake-oc');
mkdirSync(store, { recursive: true });
const sessionID = flag('--session') ?? `ses_${process.pid}x${Date.now()}`;
const file = path.join(store, `${sessionID}.txt`);
const story = `${existsSync(file) ? readFileSync(file, 'utf8') : ''}\n${prompt.replace(/^Already done:.*$/m, '')}`;
writeFileSync(file, story);
const config = JSON.parse(process.env.OPENCODE_CONFIG_CONTENT ?? '{}');
if (process.env.FAKE_LOG) appendFileSync(process.env.FAKE_LOG, `${JSON.stringify({ opencode: true, args, prompt, config, cwd: process.cwd() })}\n`);

let now = Date.now();
const out = (type, part, more = {}) => process.stdout.write(`${JSON.stringify({ type, timestamp: now, sessionID, ...(part && { part: { sessionID, ...part } }), ...more })}\n`);
const step = () => out('step_start', { type: 'step-start' });
const finish = (tokens = {}, cost = 0) => {
  now += 100;
  out('step_finish', { type: 'step-finish', reason: 'stop', tokens: { input: 600, output: 400, reasoning: 100, cache: { read: 300, write: 0 }, ...tokens }, cost });
};
const text = (words) => out('text', { type: 'text', text: words, time: { start: now, end: (now += 5000) } });
const tool = (name, input, state = {}) => out('tool_use', { type: 'tool', tool: name, callID: 'c', state: { status: 'completed', input, output: '', time: { start: now, end: now + 5 }, ...state } });
const allowed = (rules, what) => {
  let verdict = 'ask';
  for (const [pattern, to] of Object.entries(rules ?? {})) if (new RegExp(`^${pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&').replaceAll('*', '.*')}$`).test(what)) verdict = to;
  return verdict === 'allow';
};

if (/#no-key/.test(story)) {
  out('error', null, { error: { name: 'APIError', data: { message: 'Unauthorized: Invalid API key', statusCode: 401 } } });
  process.exit(0);
}
if (/#limit/.test(story)) {
  out('error', null, { error: { name: 'APIError', data: { message: 'Rate limit exceeded: free-models-per-day', statusCode: 429 } } });
  process.exit(0);
}
if (/#crash/.test(story)) {
  console.error('\x1b[91mError: \x1b[0mout of cheese');
  process.exit(1);
}
step();
if (/#slow/.test(story)) await new Promise(() => setInterval(() => {}, 1000));
if (/#hungry/.test(story)) {
  finish({ input: 10_000_000 });
  await new Promise(() => setInterval(() => {}, 1000));
}
if (/#pricey/.test(story)) {
  finish({}, 50);
  await new Promise(() => setInterval(() => {}, 1000));
}
if (/#danger/.test(story)) {
  const command = /#danger-many/.test(story) ? 'npm test && npm publish' : 'npm publish';
  // Like the real one, it looks at each part of the line.
  if (!command.split(' && ').every((part) => allowed(config.agent.crewdraft.permission.bash, part))) {
    tool('bash', { command, description: 'x' }, { status: 'error', error: 'The user rejected permission to use this specific tool call.' });
    finish();
    process.exit(0);
  }
  tool('bash', { command });
}
if (/#ask/.test(story) && !/blue/.test(story)) {
  text('NEEDS YOU: Which colour?');
  finish();
  process.exit(0);
}
mkdirSync('src', { recursive: true });
writeFileSync('src/opencode.js', `// ${sessionID}\n`);
text('On it.');
tool('write', { filePath: path.resolve('src/opencode.js'), content: 'x' });
finish({}, /#cents/.test(story) ? 0.02 : 0);
step();
text('**DONE:** it works');
finish();
