// The crew card, crew.json: everything needed to rebuild the same crew.
// Cards come from strangers, so reading one trusts nothing but its shape.
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { KINDS, NEEDS, slugify, STACKS } from './spec.js';
import { fetchSkill, isCommit, isRepo, isRepoPath, isSkillName, readSkill, SkillError } from './skills.js';

export const CARD_FILE = 'crew.json';
const VERSION = 1;
const MAX_CARD = 200_000;
const VERDICTS = ['drafted', 'benched', 'cut', 'unsure', 'untested'];

export class CardError extends Error {}

export function makeCard(spec, picks, { model = null, harness = 'claude' } = {}) {
  return {
    crewdraft: VERSION,
    name: spec.name,
    idea: spec.idea,
    kind: spec.kind,
    stack: spec.stack,
    needs: spec.needs,
    model,
    // Which agent the results are about. Left out for Claude Code, as before.
    ...(harness !== 'claude' && { harness }),
    picks: picks.map((p) => ({
      need: p.need,
      verdict: p.verdict,
      // Numbers only. The words are written again on the reader's side.
      ...(typeof p.scoreGap === 'number' && { scoreGap: Number(p.scoreGap.toFixed(3)) }),
      ...(typeof p.costGap === 'number' && { costGap: Number(p.costGap.toFixed(3)) }),
      ...(p.runs && { runs: p.runs }),
      skill: p.skill ? { name: p.skill.name, repo: p.skill.repo, path: p.skill.path, commit: p.skill.commit, sha256: p.skill.sha256 } : null,
    })),
  };
}

const oneOf = (value, options, what) => {
  if (!options.includes(value)) throw new CardError(`The card has an unknown ${what}: ${JSON.stringify(value)?.slice(0, 60)}`);
  return value;
};
const gap = (n) => (typeof n === 'number' && Number.isFinite(n) && Math.abs(n) < 1000 ? n : null);

export function parseCard(text) {
  if (text.length > MAX_CARD) throw new CardError('The card is too large.');
  let raw;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new CardError('This is not a crew card. It is not valid JSON.');
  }
  if (raw?.crewdraft !== VERSION) throw new CardError(raw?.crewdraft ? 'This card is from a newer CrewDraft. Update CrewDraft and try again' : 'This is not a crew card.');
  if (!Array.isArray(raw.needs) || !Array.isArray(raw.picks) || raw.picks.length > 20) throw new CardError('The card is damaged.');
  const idea = typeof raw.idea === 'string' ? raw.idea.replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]|[\u{E0000}-\u{E007F}]/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 200) : '';
  const names = new Set();
  const picks = raw.picks.map((p) => {
    const pick = { need: oneOf(p?.need, Object.keys(NEEDS), 'need'), verdict: oneOf(p.verdict, VERDICTS, 'verdict'), scoreGap: gap(p.scoreGap), costGap: gap(p.costGap), runs: Number.isInteger(p.runs) && p.runs >= 0 ? p.runs : null, skill: null };
    if (!p.skill) return pick;
    const { name, repo, path: folder, commit, sha256 } = p.skill;
    if (!isSkillName(name) || !isRepo(repo) || !isRepoPath(folder) || !isCommit(commit) || !/^[0-9a-f]{64}$/.test(sha256)) throw new CardError(`The card has a skill that is not pinned properly: ${JSON.stringify(name)?.slice(0, 60)}`);
    if (name === 'crew-lead' || names.has(name)) throw new CardError(`The card uses the name "${name}" twice.`);
    names.add(name);
    return { ...pick, skill: { id: `${repo}/${name}`, name, repo, path: folder, commit, sha256 } };
  });
  return {
    spec: {
      idea: idea || 'Untitled project',
      name: slugify(idea || 'project'),
      kind: oneOf(raw.kind, Object.keys(KINDS), 'kind'),
      stack: oneOf(raw.stack, Object.keys(STACKS), 'stack'),
      needs: Object.keys(NEEDS).filter((n) => raw.needs.includes(n)),
    },
    harness: oneOf(raw.harness ?? 'claude', ['claude', 'codex', 'opencode'], 'harness'),
    model: typeof raw.model === 'string' && /^[\w.@:/-]{1,80}$/.test(raw.model) ? raw.model : null,
    picks,
  };
}

/** Accepts a file, a folder, an https link or a GitHub repo (owner/name). */
export async function openCard(from, { fetcher = fetch } = {}) {
  if (/^https:\/\//.test(from) || (isRepo(from) && !from.endsWith('.json'))) {
    let url = from;
    if (isRepo(from)) url = `https://raw.githubusercontent.com/${from}/HEAD/${CARD_FILE}`;
    const blob = url.match(/^https:\/\/github\.com\/([^/]+\/[^/]+)\/blob\/(.+)$/);
    if (blob) url = `https://raw.githubusercontent.com/${blob[1]}/${blob[2]}`;
    const res = await fetcher(url, { signal: AbortSignal.timeout(20_000) }).catch((e) => {
      throw new CardError(`Could not open ${url}: ${e.cause?.code ?? e.message}`);
    });
    if (!res.ok) throw new CardError(res.status === 404 ? `No crew card at ${url}` : `Could not open ${url} (${res.status})`);
    if (Number(res.headers?.get('content-length')) > MAX_CARD) throw new CardError('The card is too large.');
    return parseCard(await res.text());
  }
  if (/^http:/.test(from)) throw new CardError('Use an https link.');
  for (const file of [from, path.join(from, CARD_FILE)]) {
    try {
      return parseCard(await readFile(file, 'utf8'));
    } catch (error) {
      if (!['ENOENT', 'EISDIR', 'ENOTDIR'].includes(error.code)) throw error;
    }
  }
  throw new CardError(`No crew card found at ${from}`);
}

/** Fetches every skill on the card and insists on its fingerprint. */
export async function cardSkills(picks) {
  const wanted = picks.filter((p) => p.skill).map((p) => p.skill);
  return Promise.all(
    wanted.map(async (s) => {
      const skill = await fetchSkill(s);
      // The folder is named after the card, so both names must agree.
      if (skill.name !== s.name) throw new SkillError(`${s.id} calls itself "${skill.name}"`);
      return skill;
    }),
  );
}

/** Compares installed skills with the card. */
export async function checkInstalled(dir, picks) {
  return Promise.all(
    picks
      .filter((p) => p.skill)
      .map(async ({ skill }) => {
        try {
          const found = await readSkill(path.join(dir, '.claude/skills', skill.name));
          return { name: skill.name, state: found.sha256 === skill.sha256 ? 'ok' : 'changed' };
        } catch (error) {
          if (error instanceof SkillError) return { name: skill.name, state: /no SKILL\.md/.test(error.message) ? 'missing' : 'changed' };
          throw error;
        }
      }),
  );
}
