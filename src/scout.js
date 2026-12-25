// Ranks skills for each need in the spec and explains every pick.
import { readFile } from 'node:fs/promises';
import { ENOUGH, Form } from './crew/form.js';
import { NEEDS, STACKS, mentions } from './spec.js';
import { checkSkill } from './safety.js';
import { fetchSkill, latestCommit, listSkillFolders, SkillError } from './skills.js';

/** The hand-picked skills, with how each did in your projects. */
export async function loadCatalog() {
  if (process.env.CREWDRAFT_CATALOG === 'none') return []; // Only your own --source repos.
  const form = new Form();
  const { skills } = JSON.parse(await readFile(new URL('../catalog/catalog.json', import.meta.url), 'utf8'));
  return skills.map((s) => (form.of(s.name) ? { ...s, form: { ...form.of(s.name), chance: form.chance(s.name) } } : s));
}

// Used only for skills from --source, which nobody has sorted by hand.
const TOPICS = {
  ui: ['ui', 'interface', 'interfaces', 'frontend', 'css', 'design system', 'accessibility', 'landing page'],
  mobile: ['react native', 'expo', 'android', 'ios', 'flutter'],
  api: ['api', 'apis', 'rest', 'graphql', 'endpoint', 'endpoints'],
  data: ['database', 'databases', 'postgres', 'sql', 'schema', 'migrations', 'prisma', 'drizzle'],
  auth: ['auth', 'authentication', 'authorization', 'login', 'oauth', 'sso'],
  payments: ['payment', 'payments', 'stripe', 'razorpay', 'billing', 'checkout'],
  realtime: ['realtime', 'real-time', 'websocket', 'websockets'],
  ai: ['llm', 'rag', 'ai sdk', 'openai', 'claude api', 'embeddings'],
  security: ['security', 'vulnerability', 'vulnerabilities', 'owasp'],
  testing: ['test-driven', 'unit tests', 'integration tests', 'testing', 'playwright', 'vitest'],
  debugging: ['debug', 'debugging', 'root cause', 'diagnose'],
  deploy: ['deploy', 'deployment', 'ci/cd', 'launch', 'release'],
};

export function guessNeeds(name, description) {
  const text = `${name.replaceAll('-', ' ')} ${description}`;
  return Object.keys(TOPICS).filter((need) => mentions(text, TOPICS[need]));
}

/** Adds every usable skill of a GitHub repo to the pool, pinned to today's commit. */
export async function loadSource(repo) {
  const commit = await latestCommit(repo);
  const folders = await listSkillFolders(repo, commit);
  if (!folders.length) throw new SkillError(`${repo} has no skills (no SKILL.md files).`);
  const skills = [];
  const skipped = [];
  for (const folder of folders) {
    try {
      const s = await fetchSkill({ repo, path: folder, commit });
      if (!s.preloadable) skipped.push(`${s.name} (only runs when you call it)`);
      else skills.push({ id: `${repo}/${s.name}`, name: s.name, repo, path: folder, commit, sha256: s.sha256, tokens: s.tokens, covers: guessNeeds(s.name, s.description), stacks: [], why: s.description.slice(0, 90), description: s.description, added: true });
    } catch (error) {
      if (!(error instanceof SkillError)) throw error;
      skipped.push(`${folder} (${error.message})`);
    }
  }
  return { skills, skipped };
}

const STOP = new Set(['the', 'and', 'for', 'with', 'that', 'this', 'app', 'web', 'from', 'where', 'when', 'your', 'users', 'user', 'using', 'uses', 'tool', 'make', 'build', 'help', 'helps', 'project']);
const keywords = (text) => new Set(text.toLowerCase().match(/[a-z][a-z0-9.+-]{2,}/g)?.filter((w) => !STOP.has(w)) ?? []);

/** Higher is better. Returns null when the skill does not apply at all. */
export function scoreSkill(skill, need, spec) {
  const place = skill.covers.indexOf(need);
  if (place === -1) return null;
  const tags = STACKS[spec.stack].tags;
  const fits = skill.stacks.filter((s) => tags.includes(s));
  if (skill.stacks.length && !fits.length) return null;

  const reasons = [];
  let score = (place === 0 ? 3 : 1.5) + (skill.weight ?? 0);
  if (fits.length) {
    score += 1;
    reasons.push(`made for ${fits[0]}`);
  }
  if (skill.added) {
    score += 1;
    reasons.push('from a repo you added');
  }
  const idea = keywords(spec.idea);
  const shared = [...keywords(skill.description)].filter((w) => idea.has(w));
  if (shared.length) {
    score += Math.min(1, shared.length * 0.5);
    reasons.push(`mentions ${shared.slice(0, 2).join(' and ')}`);
  }
  // How it did in your own projects, once there is enough to go on.
  if (skill.form?.checked >= ENOUGH) {
    score += (skill.form.chance - 0.5) * 2;
    reasons.push(`passed at the first try in ${skill.form.first} of ${skill.form.checked} of your tasks`);
  }
  // The crew carries this text on every run, so long skills must earn it.
  score -= Math.min(3, skill.tokens / 2500);
  if (skill.tokens > 8000) reasons.push('very long, so it costs more on every run');
  return { score, reasons };
}

/** Up to `rivals` candidates per need. A skill competes for one need only. */
export function shortlist(spec, skills, { rivals = 2 } = {}) {
  const names = new Set();
  const slots = [];
  const usable = (skill, need) => scoreSkill(skill, need, spec)?.score > 0;
  // The first need a skill covers that this project has.
  const home = (skill) => skill.covers.find((need) => spec.needs.includes(need) && usable(skill, need));
  for (const need of spec.needs) {
    const ranked = skills
      .filter((skill) => home(skill) === need)
      .map((skill) => ({ skill, ...scoreSkill(skill, need, spec) }))
      .sort((a, b) => b.score - a.score || (a.skill.id < b.skill.id ? -1 : 1));
    const candidates = [];
    for (const c of ranked) {
      if (candidates.length === rivals) break;
      // Two skills with one name cannot sit in the same folder of a project.
      if (names.has(c.skill.name)) continue;
      names.add(c.skill.name);
      candidates.push(c);
    }
    slots.push({ need, label: NEEDS[need], candidates });
  }
  // Some needs have no skill of their own but are part of one picked elsewhere.
  for (const slot of slots) {
    if (slot.candidates.length) continue;
    slot.coveredBy = slots.flatMap((s) => s.candidates).filter((c) => c.skill.covers.includes(slot.need)).map((c) => c.skill.name);
  }
  return slots;
}

/**
 * Fetches and scans the shortlist. A skill that fails is replaced by the next
 * one in line, so one bad skill does not leave a need empty.
 */
export async function scout(spec, skills, { rivals = 2, scanner, onSkill = () => {} } = {}) {
  let pool = skills;
  const loaded = new Map();
  const removed = [];
  for (;;) {
    const slots = shortlist(spec, pool, { rivals });
    const fresh = slots.flatMap((s) => s.candidates).filter((c) => !loaded.has(c.skill.id));
    if (!fresh.length) {
      for (const c of slots.flatMap((s) => s.candidates)) Object.assign(c, loaded.get(c.skill.id));
      return { slots, removed };
    }
    const bad = new Set();
    await Promise.all(
      fresh.map(async ({ skill }) => {
        try {
          const files = await fetchSkill(skill);
          const safety = await checkSkill(files, { trusted: !skill.added, reviewed: skill.reviewed, scanner });
          loaded.set(skill.id, { files, safety });
          if (!safety.ok) {
            bad.add(skill.id);
            const why = safety.findings.find((f) => f.level === 'block');
            removed.push({ id: skill.id, reason: `${why.message} (${why.file}:${why.line})` });
          }
        } catch (error) {
          if (!(error instanceof SkillError)) throw error;
          bad.add(skill.id);
          removed.push({ id: skill.id, reason: error.message });
        }
        onSkill(skill);
      }),
    );
    pool = pool.filter((s) => !bad.has(s.id));
  }
}
