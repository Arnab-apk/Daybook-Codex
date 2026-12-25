// The crew grows and changes with the project. The lead writes who it wants in
// crew/crew.md, and this makes it so. Nobody who worked already is sent away,
// and a file you changed yourself is left alone.
import { existsSync } from 'node:fs';
import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { agentFile, COLOURS, leadFile, ROLES } from '../draft.js';
import { parseCrew } from '../names.js';
import { parseFrontmatter } from '../skills.js';

const MEMBER = /^crew-([a-z][a-z-]*)\.md$/;
const folder = (dir) => path.join(dir, '.claude/agents');
const fileOf = (dir, id) => path.join(folder(dir), `crew-${id}.md`);
const baseOf = (colour) => Object.keys(COLOURS).find((base) => COLOURS[base] === colour);

/** What an agent file says about its member. */
export function readMember(id, text) {
  const { fields } = parseFrontmatter(text);
  const about = String(fields.description ?? '').match(/^(.{1,24}?) member of the crew\. (.*) Use for tasks marked @/s);
  const skills = text.match(/^skills:\r?\n((?: +- .+\r?\n)+)/m)?.[1].trim().split(/\r?\n/).map((l) => l.replace(/^\s*- /, '')) ?? [];
  return { id, title: about?.[1] ?? ROLES[id]?.title ?? id, job: about?.[2] ?? '', base: baseOf(fields.color) ?? (ROLES[id] ? id : 'backend'), skills };
}

export async function readMembers(dir) {
  const files = (await readdir(folder(dir)).catch(() => [])).filter((f) => MEMBER.test(f)).sort();
  return Promise.all(files.map(async (f) => readMember(f.match(MEMBER)[1], await readFile(path.join(folder(dir), f), 'utf8'))));
}

const write = (member, kind) => agentFile({ ...member, skills: member.skills.map((name) => ({ name })) }, { kind });

/** The kind of project this file was written for, or null when somebody changed it since. */
async function untouched(dir, id) {
  const text = await readFile(fileOf(dir, id), 'utf8').catch(() => null);
  if (text === null) return null;
  const member = readMember(id, text);
  return ['web', 'cli'].find((kind) => write(member, kind) === text.replaceAll('\r\n', '\n')) ?? null;
}

/** Writes a member's file again with something changed. False when the file is yours by now. */
export async function changeMember(dir, id, change) {
  const kind = await untouched(dir, id);
  if (!kind) return false;
  const member = readMember(id, await readFile(fileOf(dir, id), 'utf8'));
  await writeFile(fileOf(dir, id), write({ ...member, ...change }, kind));
  return true;
}

/** Members of an earlier crew in this folder, when a new one takes over. */
export async function dropMembers(dir, keep) {
  for (const { id } of await readMembers(dir)) if (!keep.includes(id) && (await untouched(dir, id))) await rm(fileOf(dir, id));
}

/**
 * Makes the crew the way crew/crew.md says. `free(id)` tells whether a member
 * may still go. Returns { members, joined, left, renamed, problem }.
 */
export async function shapeCrew(dir, { free = () => true } = {}) {
  const now = await readMembers(dir);
  const same = { members: now, joined: [], left: [], renamed: [], problem: null };
  const text = await readFile(path.join(dir, 'crew/crew.md'), 'utf8').catch(() => null);
  if (text === null) return same;
  const { members: wanted, problem } = parseCrew(text);
  if (problem) return { ...same, problem };
  if (!wanted.length) return same;
  const kind = (await Promise.all(now.map((m) => untouched(dir, m.id)))).find(Boolean) ?? 'web';
  // Same kind of work, same skills. New ones are found with the skills screen.
  const skillsOf = (base) => [...new Set(now.filter((m) => m.base === base).flatMap((m) => m.skills))];
  const joined = [];
  const renamed = [];
  const left = [];
  await mkdir(folder(dir), { recursive: true });
  for (const w of wanted) {
    const old = now.find((m) => m.id === w.id);
    if (!old) {
      if (existsSync(fileOf(dir, w.id))) continue;
      await writeFile(fileOf(dir, w.id), write({ ...w, skills: skillsOf(w.base) }, kind));
      joined.push(w.title);
    } else if ((old.title !== w.title || old.job !== w.job) && (await changeMember(dir, w.id, { title: w.title, job: w.job })) && old.title !== w.title) renamed.push(w.title);
  }
  for (const old of now) {
    if (wanted.some((w) => w.id === old.id) || !free(old.id) || !(await untouched(dir, old.id))) continue;
    await rm(fileOf(dir, old.id));
    left.push(old.title);
  }
  const all = await readMembers(dir);
  const place = (m) => wanted.findIndex((w) => w.id === m.id) + 1 || 99;
  all.sort((a, b) => place(a) - place(b));
  // The same crew for `/crew-lead` in Claude Code itself.
  const lead = path.join(dir, '.claude/skills/crew-lead/SKILL.md');
  // The members may stand in another order there.
  const lines = (t) => t.split(/\r?\n/).sort().join('\n');
  const old = await readFile(lead, 'utf8').catch(() => '');
  if (lines(old) === lines(leadFile(now))) await writeFile(lead, leadFile(all));
  return { members: all, joined, left, renamed, problem: null };
}
