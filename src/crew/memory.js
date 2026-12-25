// Local, deterministic extracts. Never serialize permission rules, sessions or credentials.
export const redact = (s) => s.replace(/(?:bearer\s+|(?:password|secret|api[_-]?key|token)\s*[:=]\s*)\S+|(?:gh[pousr]_|sk-|npm_)[\w-]{10,}/gi, '[redacted]');
const clean = (s) => redact(String(s ?? '').replace(/[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/g, ' ')
  .replace(/\s+/g, ' ').trim());

export function compact(agent, changes = [], limit = 1600) {
  const feed = Array.isArray(agent.feed) ? agent.feed : [];
  const start = feed.findLastIndex((f) => f.kind === 'task');
  const entries = feed.slice(Math.max(0, start)).reverse();
  const seen = new Set();
  const facts = [];
  let budget = limit;
  function add(label, text, cap = 260) {
    const value = clean(text);
    if (!value || seen.has(value) || budget < 32) return;
    seen.add(value);
    const line = (label + ' ' + value).slice(0, Math.min(cap, budget - 1));
    budget -= line.length + 1;
    facts.push(line);
  }
  add('Task', entries.find((e) => e.kind === 'task')?.text ?? agent.task);
  add('Last issue', entries.find((e) => ['failed', 'ask'].includes(e.kind))?.text);
  const files = changes.filter((c) => c.agent === agent.id && c.task === agent.task && !c.undone)
    .flatMap((c) => c.files.filter((f) => !f.unsure).map((f) => f.path));
  if (files.length) add('Check files', [...new Set(files.reverse())].slice(0, 6).join(', '));
  for (const e of entries) {
    if (e.kind === 'you' && !/^(Allowed:|Not allowed:|Runs on |Carry on\.|Accepted as done\.)/.test(e.text)) {
      add('User note', e.text);
      break;
    }
  }
  for (const e of entries) {
    if (['text', 'tool', 'done'].includes(e.kind)) add(e.kind, e.text);
  }
  return facts.join('\n');
}

export function exportNotes(crew) {
  return Object.entries(crew?.agents ?? {}).filter(([, a]) => a.task).map(([id, a]) => ({
    agent: id, task: a.task, harness: a.harness, notes: compact({ ...a, id }, crew.changes),
  }));
}
