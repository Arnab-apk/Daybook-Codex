// What could make the crew better right now: skills that fit the tasks of the
// plan, and newer versions of the skills it has. It runs when a plan is ready,
// before anybody builds, and once a day after that. It costs no tokens, and it
// only suggests: nothing is used before a person says so.
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { CARD_FILE, parseCard } from '../card.js';
import { ROLES } from '../draft.js';
import { settled } from './board.js';
import { goOnline, searches } from '../live.js';
import { checkSkill } from '../safety.js';
import { loadCatalog, scoreSkill } from '../scout.js';
import { fetchSkill, latestCommit, readSkill, SkillError } from '../skills.js';
import { fitting } from './fit.js';

const LEAD = 'lead';
/** Suggestions for one agent. A long list helps nobody. */
const EACH = 2;
const SEARCHES = 3;

const known = (error) => {
  if (!(error instanceof SkillError)) throw error;
  return null;
};

/** Which of these pinned skills have a newer version, and whether that one passes our check. */
export async function newerSkills(pins, { latest = latestCommit, fetch = fetchSkill, check = checkSkill, signal } = {}) {
  const heads = new Map();
  const found = [];
  for (const pin of pins) {
    if (signal?.aborted) break;
    if (!heads.has(pin.repo)) heads.set(pin.repo, await latest(pin.repo).catch(known));
    const commit = heads.get(pin.repo);
    if (!commit || commit === pin.commit) continue;
    // Moved, gone or renamed: what you have keeps working.
    const files = await fetch({ repo: pin.repo, path: pin.path, commit }).catch(known);
    if (!files || files.sha256 === pin.sha256 || files.name !== pin.name || !files.preloadable) continue;
    const before = await fetch(pin).catch(known);
    const old = new Map(before?.files.map((f) => [f.path, f.data]));
    const changed = before ? files.files.filter((f) => !old.get(f.path)?.equals(f.data)).length + [...old.keys()].filter((p) => !files.files.some((f) => f.path === p)).length : null;
    // Nobody has read the new one by hand, so it is checked like a stranger.
    const safety = await check(files, { trusted: false });
    found.push({ name: pin.name, from: pin, skill: { ...pin, commit, sha256: files.sha256, tokens: files.tokens }, files, changed, problem: safety.ok ? null : safety.findings.find((f) => f.level === 'block').message });
  }
  return found;
}

/**
 * Skills that fit the open tasks of an agent better than what it has.
 * agents: [{ id, title, base, skills }], tasks: [{ id, title, owner, status }].
 */
export async function fitSkills(dir, { agents, tasks, spec = null, form = null, catalog = loadCatalog, fetch = fetchSkill, online = goOnline, skip = [], signal } = {}) {
  const has = new Set([...agents.flatMap((a) => a.skills), ...skip]);
  const own = await Promise.all([...new Set(agents.flatMap((a) => a.skills))].map((name) => readSkill(path.join(dir, '.claude/skills', name)).then((s) => ({ name, description: s.description, text: s.body }), () => ({ name }))));
  // Some skills are only for one stack. Without a fixed one, the words of the plan decide.
  const pool = (await catalog()).filter((s) => !has.has(s.name) && (!spec || spec.stack === 'any' || !s.stacks?.length || scoreSkill(s, s.covers[0], spec)));
  const read = await Promise.all(pool.map((s) => fetch(s).then((f) => ({ name: s.name, description: f.description, text: f.body }), (e) => (known(e), { name: s.name, description: s.description }))));
  const people = agents.filter((a) => a.id !== LEAD).map((a) => ({ a, open: tasks.filter((t) => t.owner === a.id && !settled(t)) })).filter((p) => p.open.length);

  // Two agents can need the same search, so it runs once and both see what it finds.
  const wants = people.map(({ a, open }) => searches([a.title, ...open.map((t) => t.title)].join('. '), 2).map((q) => ({ ...q, a })));
  const queue = [0, 1].flatMap((i) => wants.map((list) => list[i])).filter((q, i, all) => q && all.findIndex((x) => x?.words === q.words) === i).slice(0, SEARCHES);
  const wanted = (id, words) => wants.some((list) => list.some((q) => q.a.id === id && q.words === words));
  const found = [];
  let problem = null;
  for (const q of online ? queue : []) {
    if (signal?.aborted) break;
    const taken = new Set([...has, ...pool.map((s) => s.name), ...found.map((f) => f.c.skill.name)]);
    try {
      await online({ words: q.words, fits: q.fits, need: ROLES[q.a.base]?.needs[0] ?? 'api' }, { skip: taken, signal, onSkill: (c) => found.push({ words: q.words, c }) });
    } catch (error) {
      problem = error.message;
    }
  }
  // Judged against all of them, because a word is only telling when few have it.
  const all = [...own, ...read, ...found.map(({ c }) => ({ name: c.skill.name, description: c.skill.description, text: c.files.body }))];
  const first = all.filter((s, i) => all.findIndex((x) => x.name === s.name) === i);
  const fits = people.flatMap(({ a, open }) => {
    const fit = fitting(first, open);
    const best = Math.max(0, ...a.skills.map((name) => fit[name]?.score ?? 0));
    const needs = ROLES[a.base]?.needs ?? [];
    const mine = [...pool.filter((s) => needs.includes(s.covers[0])).map((skill) => ({ skill })), ...found.filter((f) => wanted(a.id, f.words)).map(({ c }) => ({ skill: c.skill, c }))];
    // The words decide. What it did before and what it weighs settle close ones.
    const worth = (s) => fit[s.name].score + (form && form.of(s.name)?.checked >= 3 ? (form.chance(s.name) - 0.5) * 0.4 : 0) - Math.min(0.15, (s.tokens ?? 0) / 60_000);
    const good = mine.filter(({ skill }) => fit[skill.name].tasks.length && fit[skill.name].score > best).sort((x, y) => worth(y.skill) - worth(x.skill));
    // The best one, and then one for a task that it is not about.
    const pick = good.slice(0, 1);
    while (good.length && pick.length < EACH) {
      const covered = new Set(pick.flatMap((m) => fit[m.skill.name].tasks));
      const next = good.find((m) => !pick.includes(m) && fit[m.skill.name].tasks.some((id) => !covered.has(id)));
      if (!next) break;
      pick.push(next);
    }
    return pick.map((m) => ({ ...m, agent: a.id, name: m.skill.name, tasks: fit[m.skill.name].tasks, words: fit[m.skill.name].words }));
  });
  return { fits, problem };
}

/** Both at once, for a crew. Resolves with { fits, newer, problem }. */
export async function advise(dir, { agents, tasks, form, skip, signal }, parts = {}) {
  const card = await readFile(path.join(dir, CARD_FILE), 'utf8').then(parseCard).catch(() => null);
  const used = new Set(agents.flatMap((a) => a.skills));
  const pins = card?.picks.map((p) => p.skill).filter((s) => s && used.has(s.name)) ?? [];
  const [{ fits, problem }, newer] = await Promise.all([fitSkills(dir, { agents, tasks, form, skip, signal, spec: card?.spec, ...parts }), newerSkills(pins, { signal, ...parts })]);
  return { fits, newer, problem };
}
