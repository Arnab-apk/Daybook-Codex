// The steps shared by the plain commands and the full-screen app.
import { existsSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { CARD_FILE, cardSkills, makeCard, openCard } from './card.js';
import { activeFiles, trust } from './crew/record.js';
import { ConflictError, crewFiles, crewText, planCrew, writeCrew } from './draft.js';
import { nameCrew } from './names.js';
import { dropMembers } from './crew/shape.js';
import { checkSkill } from './safety.js';
import { RUNNERS } from './tryout/runners.js';

/** One pick per need, from tryout results where there are any. */
export function buildPicks(slots, heatResults = []) {
  // Skills from online are extra: each one you switched on comes along, untested.
  const extra = slots.filter((s) => s.topic).flatMap((s) => s.candidates.map((c) => ({ need: s.need, skill: c.skill, files: c.files, verdict: 'untested', reason: c.reasons[0] })));
  return slots
    .filter((slot) => !slot.topic)
    .filter((slot) => slot.candidates.length)
    .map((slot) => {
      const best = slot.candidates[0];
      const heat = heatResults.find((h) => h.need === slot.need);
      const tested = heat?.rivals.filter((r) => r.verdict !== 'unsure') ?? [];
      // No result to go on, so the best match plays and is marked as untested.
      if (!tested.length) return { need: slot.need, skill: best.skill, files: best.files, verdict: 'untested', reason: best.reasons[0] ?? best.skill.why };
      if (heat.winner) {
        const { skill, files } = slot.candidates.find((c) => c.skill.id === heat.winner.id);
        return { need: slot.need, skill, files, verdict: 'drafted', reason: heat.winner.reason, scoreGap: heat.winner.scoreGap, costGap: heat.winner.costGap, runs: heat.winner.runs };
      }
      const closest = [...tested].sort((a, b) => b.scoreGap - a.scoreGap)[0];
      return { need: slot.need, skill: null, files: null, verdict: closest.verdict, reason: `${closest.name}: ${closest.reason}`, scoreGap: closest.scoreGap, costGap: closest.costGap, runs: closest.runs };
    })
    .concat(extra);
}

/** Writes the crew and its card. Returns what was written. */
export async function draftCrew(dir, spec, picks, { force = false, model = null, harness = 'claude' } = {}) {
  const active = activeFiles(dir); // Before we add anything.
  const crew = nameCrew(planCrew(spec, picks), spec);
  const files = crewFiles(spec, crew, picks.filter((p) => p.skill).map((p) => p.files));
  const card = Buffer.from(`${JSON.stringify(makeCard(spec, picks, { model, harness }), null, 2)}\n`);
  const cardPath = path.join(dir, CARD_FILE);
  if (existsSync(cardPath) && !force && !(await readFile(cardPath)).equals(card)) throw new ConflictError([CARD_FILE]);
  // A crew that was here before would mix with this one.
  if (force) await dropMembers(dir, crew.map((r) => r.id));
  const written = await writeCrew(dir, files, { force });
  await writeFile(cardPath, card);
  // The list of the crew before would bring its members back at the next plan.
  if (force) await writeFile(path.join(dir, 'crew/crew.md'), crewText(crew));
  // A folder that already had hooks or servers in it gets a question first.
  if (!active.length) await trust(dir);
  return { crew, written: [...written, CARD_FILE] };
}

const GAP = (n) => `${Math.round(Math.abs(n) * 100)}%`;

/** Rebuilds the words from the card's numbers. A card cannot bring its own text. */
export function describePick(pick, harness = 'claude') {
  const { plain, less, more } = RUNNERS[harness];
  if (pick.verdict === 'untested') return 'not tested';
  if (pick.verdict === 'unsure') return 'too few runs to tell';
  if (pick.verdict === 'benched') return `no clear difference from ${plain}`;
  const cost = pick.costGap === null ? '' : `, ${GAP(pick.costGap)} ${pick.costGap < 0 ? less : more}`;
  if (pick.scoreGap === null) return pick.verdict;
  if (pick.scoreGap === 0) return `same average score${cost}`;
  return `passed ${GAP(pick.scoreGap)} ${pick.scoreGap > 0 ? 'more' : 'fewer'} checks${cost}`;
}

/** Opens a card and fetches and scans its skills. Changes nothing. */
export async function loadCrew(from, { scanner, fetcher, trusted = new Set() } = {}) {
  const card = await openCard(from, { fetcher });
  const skills = await cardSkills(card.picks);
  const byName = new Map(skills.map((s) => [s.name, s]));
  const picks = await Promise.all(
    card.picks.map(async (pick) => {
      if (!pick.skill) return { ...pick, files: null, reason: describePick(pick, card.harness) };
      const files = byName.get(pick.skill.name);
      // Only the exact version we picked by hand counts as trusted.
      const safety = await checkSkill(files, { trusted: trusted.has(pick.skill.sha256), scanner });
      return { ...pick, files, safety, reason: describePick(pick, card.harness) };
    }),
  );
  return { ...card, picks };
}
