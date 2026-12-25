// Stands in for the `claude` program. Reads the same flags and prompt, writes
// files like an agent would and prints the same JSON. FAKE_MODE changes how.
import { cpSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const args = process.argv.slice(2);
const flag = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
let prompt = '';
for await (const chunk of process.stdin) prompt += chunk;

const mode = process.env.FAKE_MODE ?? '';
const say = (data) => console.log(JSON.stringify({ type: 'result', subtype: 'success', is_error: false, num_turns: 4, total_cost_usd: 0.1, modelUsage: { helper: { costUSD: 0.001 }, 'fake-model-1': { costUSD: 0.1 } }, ...data }));

if (process.env.FAKE_LOG) writeFileSync(process.env.FAKE_LOG, `${JSON.stringify({ args, prompt, cwd: process.cwd(), skill: flag('--append-system-prompt-file') ? readFileSync(flag('--append-system-prompt-file'), 'utf8') : null })}\n`, { flag: 'a' });

if (mode === 'signed-out') {
  say({ is_error: true, result: 'Not signed in. Run /login', total_cost_usd: 0 });
  process.exit(1);
}
if (mode === 'old') {
  console.error("error: unknown option '--restricted'");
  process.exit(1);
}
if (mode === 'crash') {
  console.error('Segmentation fault');
  process.exit(139);
}
if (mode === 'hang') await new Promise(() => setInterval(() => {}, 1000));

// "skilled" runs copy the reference solution, plain runs leave the starter.
const skilled = Boolean(flag('--append-system-prompt-file'));
const solution = process.env.FAKE_SOLUTION;
if (solution && (skilled || mode === 'all-good') && existsSync(solution)) cpSync(solution, path.resolve('.'), { recursive: true });
if (mode === 'over-budget') say({ subtype: 'error_max_budget_usd', is_error: true, total_cost_usd: 0.5 });
else say({ total_cost_usd: skilled ? 0.12 : 0.1 });
