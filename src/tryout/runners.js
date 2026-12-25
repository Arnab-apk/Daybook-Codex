// Who can do a tryout. Each one counts in its own way: Claude Code reports
// dollars and Codex tokens. We never turn one into the other, and never compare
// a run on one with a run on the other.
import { count, money } from '../crew/units.js';
import { RULES as CLAUDE_RULES, runClaude } from './agent.js';
import { RULES as CODEX_RULES, runCodex } from './codex.js';

/** brief is for narrow columns. used says what a run counts for in its budget. */
export const RUNNERS = {
  claude: {
    id: 'claude', title: 'Claude Code', plain: 'plain Claude', run: runClaude, rules: CLAUDE_RULES, model: 'sonnet',
    unit: 'usd', perRun: 0.5, budget: 5, step: 1, least: 1, used: (run) => run.cost, show: money, brief: money, less: 'cheaper', more: 'more expensive',
  },
  codex: {
    id: 'codex', title: 'Codex', plain: 'plain Codex', run: runCodex, rules: CODEX_RULES, model: null,
    unit: 'tokens', perRun: 100_000, budget: 2_000_000, step: 500_000, least: 500_000, used: (run) => run.tokens, show: (n) => `${count(n)} tokens`, brief: count, less: 'fewer tokens', more: 'more tokens',
  },
};
