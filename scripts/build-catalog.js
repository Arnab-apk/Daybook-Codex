// Pins every hand-picked skill in sources.json and writes catalog.json.
import { readFile, writeFile } from 'node:fs/promises';
import { builtinCheck, skillspectorCheck } from '../src/safety.js';
import { checkout, fetchSkill, latestCommit } from '../src/skills.js';

const here = (f) => new URL(`../catalog/${f}`, import.meta.url);
const { skills: sources } = JSON.parse(await readFile(here('sources.json'), 'utf8'));

const commits = {};
for (const repo of new Set(sources.map((s) => s.repo))) {
  commits[repo] = await latestCommit(repo);
  await checkout(repo, commits[repo], sources.filter((s) => s.repo === repo).map((s) => s.path));
}

const skills = [];
for (const source of sources) {
  const skill = await fetchSkill({ ...source, commit: commits[source.repo] });
  if (!skill.preloadable) throw new Error(`${skill.name} cannot be preloaded into an agent, so a crew cannot use it.`);
  const { findings } = builtinCheck(skill);
  const blocked = findings.find((f) => f.level === 'block');
  if (blocked) throw new Error(`${skill.name}: ${blocked.message} (${blocked.file}:${blocked.line})`);
  const second = await skillspectorCheck(skill);
  if (second?.recommendation === 'DO_NOT_INSTALL' && !source.reviewed) throw new Error(`${skill.name}: SkillSpector flagged it (${second.score}/100). Read those lines, then add a "reviewed" note to sources.json.`);
  const id = `${source.repo}/${skill.name}`;
  if (skills.some((s) => s.id === id)) throw new Error(`Duplicate skill ${id}`);
  skills.push({
    id,
    name: skill.name,
    repo: source.repo,
    path: source.path,
    commit: commits[source.repo],
    sha256: skill.sha256,
    tokens: skill.tokens,
    covers: source.covers,
    stacks: source.stacks ?? [],
    weight: source.weight ?? 0,
    why: source.why,
    ...(source.reviewed && { reviewed: source.reviewed }),
    description: skill.description,
  });
  console.log(`${id}  ${skill.tokens} tokens${findings.length ? `  warnings: ${findings.map((f) => f.id).join(', ')}` : ''}${second ? `  SkillSpector ${second.score}/100` : ''}`);
}

await writeFile(here('catalog.json'), `${JSON.stringify({ version: 1, skills }, null, 2)}\n`);
console.log(`\nWrote ${skills.length} skills.`);
