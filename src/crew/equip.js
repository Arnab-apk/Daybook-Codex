// Gives an agent a skill in the middle of a project, or takes one away. It
// counts from its next task on, because a session keeps what it started with.
import { existsSync } from 'node:fs';
import { readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { CARD_FILE, parseCard } from '../card.js';
import { writeCrew } from '../draft.js';
import { readSkill } from '../skills.js';
import { changeMember, readMembers } from './shape.js';

const cardFile = (dir) => path.join(dir, CARD_FILE);

/** The skills one agent has, as its file says now. */
export const skillsOf = async (dir, id) => (await readMembers(dir)).find((m) => m.id === id)?.skills ?? [];

/** Changes the picks in crew.json and nothing else in it. */
async function changeCard(dir, change) {
  const text = await readFile(cardFile(dir), 'utf8').catch(() => null);
  if (text === null) return [];
  const raw = JSON.parse(text);
  parseCard(text); // Not a card we may write to, when this throws.
  const before = raw.picks;
  raw.picks = change(raw.picks);
  await writeFile(cardFile(dir), `${JSON.stringify(raw, null, 2)}\n`);
  return before;
}

/** Resolves with what went wrong, or null. `skill` is { name, repo, path, commit, sha256, need, files }. */
export async function giveSkill(dir, agentId, skill) {
  const member = (await readMembers(dir)).find((m) => m.id === agentId);
  if (!member) return 'This agent cannot have skills.';
  if (member.skills.includes(skill.name)) return null;
  try {
    if (skill.files) await writeCrew(dir, skill.files.files.map((f) => ({ path: `.claude/skills/${skill.name}/${f.path}`, data: f.data })));
  } catch (error) {
    return error.message.split('\n')[0].replace(/:$/, '.');
  }
  if (!(await changeMember(dir, agentId, { skills: [...member.skills, skill.name] }))) return `You changed .claude/agents/crew-${agentId}.md yourself, so add this line under skills there: - ${skill.name}`;
  await changeCard(dir, (picks) => (picks.some((p) => p.skill?.name === skill.name) || !skill.sha256 ? picks : [...picks, { need: skill.need, verdict: 'untested', skill: { name: skill.name, repo: skill.repo, path: skill.path, commit: skill.commit, sha256: skill.sha256 } }])).catch(() => {});
  return null;
}

/**
 * Puts the newer version of a skill in the place of the one the project has.
 * `item` is what newerSkills found. Resolves with what went wrong, or null.
 */
export async function renewSkill(dir, { name, from, skill, files }) {
  const folder = path.join(dir, '.claude/skills', name);
  const now = await readSkill(folder).catch(() => null);
  if (!now) return `${name} is not in this project any more.`;
  if (now.sha256 !== from.sha256) return `You changed ${name} yourself, so it stays the way it is.`;
  await writeCrew(dir, files.files.map((f) => ({ path: `.claude/skills/${name}/${f.path}`, data: f.data })), { force: true });
  for (const { path: old } of now.files) if (!files.files.some((f) => f.path === old)) await rm(path.join(folder, old));
  if ((await readSkill(folder)).sha256 !== skill.sha256) return `${name} was not written completely. Try again.`;
  await changeCard(dir, (picks) => picks.map((p) => (p.skill?.name === name ? { ...p, skill: { ...p.skill, commit: skill.commit, sha256: skill.sha256 } } : p)));
  return null;
}

export async function takeSkill(dir, agentId, name) {
  const members = await readMembers(dir);
  const member = members.find((m) => m.id === agentId);
  if (!member?.skills.includes(name)) return null;
  if (!(await changeMember(dir, agentId, { skills: member.skills.filter((s) => s !== name) }))) return `You changed .claude/agents/crew-${agentId}.md yourself, so take ${name} out there.`;
  if (members.some((m) => m !== member && m.skills.includes(name))) return null;
  // Nobody uses it any more. The folder goes too, unless you changed it.
  const picks = await changeCard(dir, (list) => list.filter((p) => p.skill?.name !== name)).catch(() => []);
  const pinned = picks.find((p) => p.skill?.name === name)?.skill.sha256;
  const folder = path.join(dir, '.claude/skills', name);
  if (pinned && existsSync(folder) && (await readSkill(folder).catch(() => null))?.sha256 === pinned) await rm(folder, { recursive: true });
  return null;
}
