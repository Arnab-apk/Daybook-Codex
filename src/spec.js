// Turns a one-line idea into a small spec. Plain rules, no model calls, so it
// is free, instant and gives the same answer every time.

export const KINDS = {
  web: 'Web app',
  mobile: 'Mobile app',
  api: 'API or backend service',
  cli: 'Command-line tool',
};

// Order matters: scout and draft work through needs in this order.
export const NEEDS = {
  ui: 'Screens and design',
  mobile: 'Mobile app',
  api: 'API',
  data: 'Database',
  auth: 'Logins and roles',
  payments: 'Payments',
  realtime: 'Live updates',
  ai: 'AI features',
  security: 'Safe handling of user input',
  testing: 'Tests',
  debugging: 'Bug fixing',
  deploy: 'Going live',
};

export const STACKS = {
  'nextjs-supabase': { label: 'Next.js + Supabase', tags: ['react', 'nextjs', 'supabase', 'postgres', 'vercel'] },
  'react-node': { label: 'React + Node + Postgres', tags: ['react', 'postgres', 'node'] },
  'expo-supabase': { label: 'Expo + Supabase', tags: ['react', 'expo', 'supabase', 'postgres'] },
  node: { label: 'Node.js', tags: ['node'] },
  any: { label: 'No fixed stack', tags: [] },
};

const KIND_WORDS = [
  ['cli', ['cli', 'command line', 'command-line', 'terminal tool', 'npm package']],
  ['mobile', ['mobile app', 'android', 'ios', 'iphone', 'react native', 'expo app', 'phone app']],
  ['api', ['api', 'backend', 'microservice', 'webhook', 'rest service']],
];

const NEED_WORDS = {
  auth: ['login', 'log in', 'sign in', 'sign up', 'signup', 'account', 'accounts', 'role', 'roles', 'admin', 'member', 'members', 'user', 'users', 'student', 'students', 'teacher', 'teachers', 'patient', 'patients', 'tenant', 'tenants', 'marketplace', 'portal', 'dashboard'],
  payments: ['payment', 'payments', 'pay', 'checkout', 'subscription', 'subscriptions', 'billing', 'invoice', 'invoices', 'upi', 'razorpay', 'stripe', 'donation', 'donations', 'ecommerce', 'e-commerce', 'shop', 'store', 'marketplace', 'fees'],
  ai: ['ai', 'chatbot', 'gpt', 'llm', 'copilot', 'assistant', 'summarize', 'summarise', 'summaries', 'summary', 'recommend', 'recommends', 'recommendation', 'recommendations', 'rag', 'voice agent', 'agent', 'agents', 'predict', 'predicts', 'prediction', 'classify', 'classifies', 'generates'],
  realtime: ['live', 'realtime', 'real-time', 'real time', 'chat', 'multiplayer', 'tracking', 'notification', 'notifications', 'collaborative'],
  data: ['database', 'records', 'inventory', 'booking', 'bookings', 'catalog', 'directory', 'log', 'logs', 'history', 'track', 'tracks', 'tracker', 'analytics', 'report', 'reports'],
};

const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export function mentions(text, words) {
  return words.some((w) => new RegExp(`(^|[^a-z0-9])${escape(w)}($|[^a-z0-9])`, 'i').test(text));
}

export function detectKind(idea) {
  for (const [kind, words] of KIND_WORDS) if (mentions(idea, words)) return kind;
  return 'web';
}

export function defaultStack(kind) {
  return { web: 'nextjs-supabase', mobile: 'expo-supabase', api: 'react-node', cli: 'node' }[kind];
}

/** Extras the idea hints at. The user can change them before anything runs. */
export function detectExtras(idea) {
  return ['auth', 'payments', 'ai', 'realtime'].filter((need) => mentions(idea, NEED_WORDS[need]));
}

export function slugify(text, max = 40) {
  const slug = text.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  return slug.slice(0, max).replace(/-+$/g, '') || 'my-project';
}

export function buildSpec(idea, choices = {}) {
  const text = String(idea ?? '').replace(/\s+/g, ' ').trim();
  if (text.length < 3) throw new Error('Tell me the idea in a few words, for example: crewdraft "food waste app for hostels"');
  const kind = choices.kind ?? detectKind(text);
  if (!KINDS[kind]) throw new Error(`Unknown kind "${kind}". Use one of: ${Object.keys(KINDS).join(', ')}`);
  const stack = choices.stack ?? defaultStack(kind);
  if (!STACKS[stack]) throw new Error(`Unknown stack "${stack}". Use one of: ${Object.keys(STACKS).join(', ')}`);
  const extras = choices.extras ?? detectExtras(text);

  const wanted = new Set(['testing', 'debugging', ...extras]);
  if (kind === 'web') ['ui', 'data', 'api', 'deploy'].forEach((n) => wanted.add(n));
  if (kind === 'mobile') ['mobile', 'data', 'api'].forEach((n) => wanted.add(n));
  if (kind === 'api') ['api', 'data', 'deploy'].forEach((n) => wanted.add(n));
  if (kind === 'cli' && mentions(text, NEED_WORDS.data)) wanted.add('data');
  // Anything that takes input from strangers needs someone thinking about abuse.
  if (kind !== 'cli' || wanted.has('auth') || wanted.has('payments')) wanted.add('security');

  return { idea: text, name: slugify(text), kind, stack, needs: Object.keys(NEEDS).filter((n) => wanted.has(n)) };
}
