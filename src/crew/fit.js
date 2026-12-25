// How well a skill fits the tasks of a plan, from their words alone. It is
// free and instant, so it can run before anybody builds. It says what a skill
// is about, not whether it helps: tryouts and checks say that.
const DULL = new Set(['the', 'and', 'for', 'with', 'that', 'this', 'from', 'into', 'when', 'where', 'who', 'what', 'how', 'use', 'using', 'used', 'user', 'users', 'your', 'you', 'its', 'our', 'their', 'them', 'they', 'can', 'will', 'should', 'must', 'not', 'are', 'was', 'has', 'have', 'all', 'any', 'each', 'one', 'two', 'per', 'via', 'only', 'also', 'more', 'most', 'less', 'than', 'then', 'after', 'before', 'while', 'about', 'over', 'out', 'off', 'new', 'old', 'own', 'same', 'other', 'such', 'like', 'without', 'against', 'every', 'between', 'does', 'done', 'may',
  'add', 'make', 'build', 'create', 'write', 'set', 'setup', 'get', 'put', 'let', 'keep', 'show', 'run', 'runs', 'start', 'stop', 'save', 'open', 'read', 'work', 'works', 'working', 'help', 'need', 'needs', 'want', 'check', 'change', 'update', 'remove', 'list', 'look', 'find', 'give', 'take', 'ask', 'say', 'see', 'try', 'plan', 'task', 'tasks', 'code', 'file', 'files', 'folder', 'project', 'app', 'apps', 'application', 'tool', 'tools', 'thing', 'things', 'way', 'time', 'line', 'lines', 'name', 'names', 'first', 'last', 'good', 'best', 'better', 'right', 'full', 'simple', 'small', 'whole', 'real', 'main', 'src', 'index', 'readme', 'md', 'json', 'package', 'skill', 'skills', 'agent', 'agents', 'claude', 'example', 'following', 'whenever', 'across', 'available', 'including', 'include', 'based', 'ensure', 'support', 'handle', 'practice', 'practices', 'guide', 'pattern', 'patterns', 'implement', 'implementing', 'implementation', 'develop', 'development',
  'which', 'next', 'back', 'say', 'drop', 'know', 'answer', 'report', 'shared', 'minimal', 'spec', 'local', 'locally', 'input', 'bad', 'plain', 'text', 'data', 'dependency', 'dependencies', 'variable', 'variables', 'environment', 'npm', 'node', 'module', 'end', 'part', 'large', 'call', 'result', 'results', 'against', 'question', 'questions', 'step', 'steps', 'note', 'notes', 'choose', 'review', 'failure', 'failures']);
/** Words that mean the same in a plan and in a skill. */
const SAME = { rupee: 'money', paise: 'money', amount: 'money', currency: 'money', login: 'auth', signin: 'auth', authentication: 'auth', authorization: 'auth', oauth: 'auth', db: 'database', postgresql: 'postgres', sql: 'database', sqlite: 'database', schema: 'database', table: 'database', screen: 'ui', page: 'ui', interface: 'ui', frontend: 'ui', layout: 'ui', css: 'ui', styles: 'ui', endpoint: 'api', route: 'api', deploy: 'hosting', deployment: 'hosting', online: 'hosting', publish: 'hosting', launch: 'hosting', ship: 'hosting', live: 'realtime', a11y: 'accessibility', accessible: 'accessibility', graph: 'chart', visualization: 'chart', dashboard: 'chart', bug: 'debug', debugging: 'debug', cause: 'debug', diagnose: 'debug' };

const root = (w) => {
  const plain = w.length > 4 ? w.replace(/(?:ies)$/, 'y').replace(/([^aeiou])(?:es|s)$/, '$1').replace(/([aeiou][a-z]?)s$/, '$1') : w;
  return SAME[w] ?? SAME[plain] ?? SAME[w.replace(/s$/, '')] ?? plain;
};
/** One word that few skills have, or two that some have. */
const ABOUT = 0.45;

/** The words that say something, each in one form. */
export const wordsOf = (text) => (String(text).toLowerCase().replace(/real-time/g, 'realtime').match(/[a-z][a-z0-9]{2,}/g) ?? []).filter((w) => !DULL.has(w)).map(root).filter((w) => !DULL.has(w));

/**
 * skills: [{ name, description, text }], tasks: [{ id, title }]. Returns for each
 * skill, by its name, { score, tasks, words }: how much of the work it is about
 * from 0 to 1, which tasks those are, and the words they share.
 */
export function fitting(skills, tasks) {
  const docs = skills.map((s) => {
    const said = new Set(wordsOf(`${s.name.replaceAll('-', ' ')} ${s.description ?? ''}`));
    const body = new Map();
    for (const w of wordsOf(s.text ?? '')) body.set(w, (body.get(w) ?? 0) + 1);
    return { name: s.name, said, body };
  });
  // A word that every skill has says nothing about any of them.
  const rare = (w) => {
    const n = docs.filter((d) => d.said.has(w) || (d.body.get(w) ?? 0) > 2).length;
    return n ? Math.max(0, Math.log((docs.length + 1) / (n + 0.5))) / Math.log(docs.length + 1) : 0;
  };
  const weight = new Map();
  const spoken = new Map(); // How the plan wrote it, for showing.
  const list = tasks.map((t) => {
    // What stands in brackets is a detail, like (npm test runs it).
    const title = String(t.title).replace(/\([^()]*\)/g, ' ');
    for (const w of title.toLowerCase().match(/[a-z][a-z0-9]{2,}/g) ?? []) if (!spoken.has(wordsOf(w)[0])) spoken.set(wordsOf(w)[0], w);
    const words = [...new Set(wordsOf(title))];
    for (const w of words) if (!weight.has(w)) weight.set(w, rare(w));
    return { id: t.id, words };
  });
  return Object.fromEntries(docs.map((d) => {
    const shared = new Map();
    const hits = [];
    let sum = 0;
    for (const t of list) {
      let said = 0;
      let deep = 0;
      for (const w of t.words) {
        if (d.said.has(w)) {
          said += weight.get(w);
          shared.set(w, (shared.get(w) ?? 0) + weight.get(w));
        } else deep += Math.min(1, (d.body.get(w) ?? 0) / 8) * weight.get(w);
      }
      sum += 1 - Math.exp(-(said + deep * 0.15));
      // The skill itself has to say that it is about this. Words deep in its text are not enough.
      if (said >= ABOUT) hits.push(t.id);
    }
    return [d.name, { score: list.length ? sum / list.length : 0, tasks: hits, words: [...shared].filter(([w]) => d.said.has(w)).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([w]) => spoken.get(w) ?? w) }];
  }));
}
