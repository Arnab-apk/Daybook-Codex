// Gives a crew names that fit the project. First from the idea, with plain
// rules, so that it is free and instant. Later the lead can shape the crew
// again while it plans, because by then it knows what is needed.
import { mentions } from './spec.js';

/**
 * What a project can be about. `base` says whose work it is, and `search` is
 * what to look for online. Those are fixed words, so nothing you typed leaves
 * your computer. `fit` is a word that the name of a skill must have to be about
 * that.
 * Topics without a search are those where the directory had nothing useful when
 * we looked (December 2026): bookings gave bots that buy bus tickets.
 */
export const TOPICS = [
  { id: 'live-map', title: 'Live Map', base: ['frontend', 'mobile'], search: 'maplibre', fit: /^(maps?|mapbox|maplibre|leaflet|geo.*)$/, words: ['map', 'maps', 'bus', 'buses', 'cab', 'taxi', 'route', 'routes', 'location', 'locations', 'near me', 'nearby', 'gps', 'delivery', 'parking'], job: 'Owns the map and everything on it (places, routes and positions).' },
  { id: 'chat', title: 'Chat', base: ['frontend', 'mobile'], search: 'websocket', fit: /^websockets?$/, words: ['chat', 'chats', 'messages', 'messenger', 'messaging', 'support desk'], job: 'Owns the conversation (messages, who is online and what is unread).' },
  { id: 'gameplay', title: 'Gameplay', base: ['frontend', 'mobile'], search: 'web game', fit: /^games?$/, not: ['near me', 'nearby', 'find', 'scores', 'tickets', 'tournament'], words: ['game', 'games', 'puzzle', 'arcade', 'quiz', 'multiplayer', 'chess'], job: 'Owns how it plays (rules, controls, scores and feedback).' },
  { id: 'charts', title: 'Charts', base: ['frontend', 'mobile'], search: 'data visualization', fit: /^(visuali.*|charts?|dashboards?)$/, words: ['dashboard', 'analytics', 'charts', 'graphs', 'statistics', 'stats', 'metrics', 'reports'], job: 'Owns the numbers people see (charts, filters and tables).' },
  { id: 'gallery', title: 'Gallery', base: ['frontend', 'mobile'], search: 'image optimization', fit: /^(images?|photos?|videos?)$/, words: ['photo', 'photos', 'images', 'pictures', 'gallery', 'portfolio', 'video', 'videos', 'wallpaper'], job: 'Owns pictures and video (upload, sizes, previews and speed).' },
  { id: 'storefront', title: 'Storefront', base: ['frontend', 'mobile'], search: 'storefront', fit: /^(stores?|storefronts?|shop|ecommerce|commerce|checkout)$/, words: ['shop', 'store', 'ecommerce', 'e-commerce', 'marketplace', 'cart', 'menu', 'restaurant', 'catalog'], job: 'Owns the way to buy (products, search, cart and checkout pages).' },
  { id: 'money', title: 'Money', base: ['backend'], not: ['upi', 'razorpay', 'stripe', 'payment', 'payments', 'pay'], words: ['expenses', 'expense', 'budget', 'budgets', 'split bills', 'bill splitter', 'expense splitter', 'who owes', 'iou', 'savings', 'ledger'], job: 'Owns the amounts (what was spent, who owes what, and that not one cent gets lost).' },
  { id: 'payments', title: 'Payments', base: ['backend'], not: ['who owes', 'balances', 'split equally', 'paise', 'cents'], search: 'payment gateway', fit: /^(payments?|checkout)$/, words: ['payment', 'payments', 'upi', 'razorpay', 'stripe', 'billing', 'invoice', 'invoices', 'subscription', 'subscriptions', 'donation', 'donations', 'fees', 'wallet', 'split bills'], job: 'Owns money (amounts, who owes what, and proof of every payment).' },
  { id: 'bookings', title: 'Bookings', base: ['backend'], words: ['booking', 'bookings', 'appointment', 'appointments', 'reservation', 'reservations', 'schedule', 'scheduling', 'calendar', 'timetable', 'slots', 'attendance'], job: 'Owns times and places (free slots, double bookings and reminders).' },
  { id: 'stock', title: 'Stock', base: ['backend'], words: ['inventory', 'stock', 'warehouse', 'waste', 'supplies'], job: 'Owns what is there and how much (counts, changes and history).' },
  { id: 'live-feed', title: 'Live Feed', base: ['backend'], search: 'websocket', fit: /^websockets?$/, words: ['live', 'realtime', 'real-time', 'real time', 'tracking', 'tracker', 'notifications', 'alerts', 'scores'], job: 'Owns what changes by the second (updates, notifications and reconnecting).' },
  { id: 'speech', title: 'Speech', base: ['ai'], search: 'speech to text', fit: /^(speech|transcri.*|voice|audio)$/, words: ['voice', 'speech', 'transcribe', 'transcription', 'recordings', 'lecture', 'lectures', 'podcast', 'audio', 'call', 'calls'], job: 'Owns sound (recordings, turning speech into text, and long files).' },
  { id: 'assistant', title: 'Assistant', base: ['ai'], search: 'rag', fit: /^(rag|chatbot|retrieval)$/, words: ['chatbot', 'assistant', 'copilot', 'rag', 'tutor', 'agent', 'agents'], job: 'Owns the answers (what it may use, how it cites, and when it says it does not know).' },
  { id: 'matcher', title: 'Matcher', base: ['ai'], search: 'recommendation system', fit: /^(recom.*|recsys|matching)$/, words: ['recommend', 'recommends', 'recommendation', 'recommendations', 'matching', 'match', 'personalized', 'personalised'], job: 'Owns who or what fits together, and why.' },
];

/** Topics of an idea, best first: the one that is mentioned earliest wins. */
export function topicsOf(idea) {
  const text = ` ${idea.toLowerCase()} `;
  const place = (t) => (t.not && mentions(text, t.not) ? Infinity : Math.min(...t.words.map((w) => (mentions(text, [w]) ? text.indexOf(w) : Infinity))));
  return TOPICS.map((topic) => ({ topic, at: place(topic) })).filter((x) => x.at < Infinity).sort((a, b) => a.at - b.at).map((x) => x.topic);
}

const DULL = new Set(['app', 'apps', 'website', 'site', 'web', 'tool', 'tools', 'cli', 'api', 'bot', 'program', 'system', 'platform', 'software', 'service', 'project', 'portal', 'page', 'mobile', 'android', 'ios', 'simple', 'small', 'smart', 'new', 'used', 'old', 'local', 'best', 'free', 'online', 'live', 'real', 'time', 'tracker', 'manager', 'finder', 'helper', 'maker', 'builder', 'generator', 'dashboard', 'assistant',
  'the', 'and', 'for', 'with', 'that', 'this', 'from', 'where', 'when', 'your', 'our', 'their', 'its', 'over', 'into', 'near', 'who', 'what', 'how', 'can', 'will', 'has', 'have', 'are', 'people', 'users', 'user', 'everyone', 'someone', 'something',
  'build', 'create', 'make', 'makes', 'find', 'finds', 'split', 'track', 'tracks', 'tidy', 'tidies', 'manage', 'manages', 'share', 'shares', 'help', 'helps', 'show', 'shows', 'let', 'lets', 'get', 'send', 'sends', 'add', 'use', 'using', 'want', 'need', 'turn', 'turns', 'keep', 'keeps', 'check', 'checks', 'compare', 'plan', 'plans', 'rename', 'learn', 'record', 'records']);

/** The first word that says what it is about: `Bus` for a bus tracker. */
export function subjectOf(idea) {
  const word = idea.toLowerCase().match(/[a-z]+/g)?.find((w) => w.length >= 3 && w.length <= 10 && !DULL.has(w));
  return word ? word[0].toUpperCase() + word.slice(1) : '';
}

const REST = { frontend: 'Screens', mobile: 'App', backend: 'Data', ai: 'Brain' };

/** The same crew with names, jobs and task owners that fit the idea. */
export function nameCrew(crew, spec) {
  const topics = topicsOf(spec.idea);
  const subject = subjectOf(spec.idea);
  const taken = new Set(crew.map((r) => r.id));
  return crew.map((role) => {
    // Everyone knows what a tester does. The name for a small tool stays too.
    if (!REST[role.id] || role.title === 'Builder') return { ...role, base: role.id };
    const topic = topics.find((t) => t.base.includes(role.id) && !taken.has(t.id));
    const title = topic?.title ?? (subject ? `${subject} ${REST[role.id]}` : role.title);
    const id = topic?.id ?? (subject ? `${subject.toLowerCase()}-${REST[role.id].toLowerCase()}` : role.id);
    if (taken.has(id) && id !== role.id) return { ...role, base: role.id };
    taken.add(id);
    return { ...role, base: role.id, id, title, job: topic ? `${role.job} ${topic.job}` : role.job };
  });
}

export const BASES = ['frontend', 'mobile', 'backend', 'ai', 'tester', 'shipper'];
export const MOST_MEMBERS = 6;
const MEMBER = /^\s*[-*]\s+@([a-z][a-z-]{1,23})\s+\((\w+)\)\s+([A-Za-z0-9][A-Za-z0-9 &+-]{1,17}):\s+([\x20-\x7E]{8,300})$/;

const tidy = (row) => row.replace(/[*`]{1,2}(?=\S)|(?<=\S)[*`]{1,2}/g, '').replace(/[\u2018\u2019]/g, "'").replace(/[\u201c\u201d]/g, '').replace(/\s*[\u2013\u2014]\s*/g, ', ').replace(/\u2026/g, '...').normalize('NFKD').replace(/[\u0300-\u036f]/g, '');

/**
 * Reads the crew that the lead wants, from crew/crew.md. It comes from a model,
 * so only complete lines of plain letters count, and all of it or nothing.
 */
export function parseCrew(text) {
  const rows = String(text).replace(/<!--[\s\S]*?-->/g, '').split(/\r?\n/).filter((l) => /^\s*[-*]\s+[*`]*@/.test(l));
  if (!rows.length) return { members: [], problem: null };
  const members = [];
  for (const row of rows) {
    // Models like fancy quotes, long dashes and bold. The words are what counts.
    const [start, ...rest] = tidy(row).split(/:\s/);
    const m = `${start}: ${rest.join(', ').replace(/[^\x20-\x7E]+/g, '')}`.trimEnd().match(MEMBER);
    if (!m) return { members: [], problem: `this line does not fit the format: ${row.trim().slice(0, 80)}` };
    const [, id, base, title, job] = m;
    if (!BASES.includes(base)) return { members: [], problem: `@${id} has an unknown kind of work: ${base}` };
    if (id === 'lead') continue;
    if (members.some((x) => x.id === id)) return { members: [], problem: `@${id} is there twice` };
    members.push({ id, base, title: title.trim(), job: job.trim().replace(/[<>#]/g, '').replace(/\s+/g, ' ') });
  }
  if (members.length > MOST_MEMBERS) return { members: [], problem: `it has ${members.length} members, and ${MOST_MEMBERS} is the most` };
  return { members, problem: null };
}
