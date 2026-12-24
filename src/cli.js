import { readFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { loadCatalog, loadSource, scout } from './scout.js';
import { buildSpec, defaultStack, detectExtras, detectKind, KINDS, NEEDS, STACKS } from './spec.js';
import { bold, chooseMany, choose, clean, cyan, dim, green, isInteractive, progress, red, say, table, yellow } from './ui.js';

const HELP = `
${bold('crewdraft')}  Skills try out. The best ones make your AI crew.

${bold('Usage')}
  npx crewdraft scout "food waste app for hostels"

${bold('Commands')}
  scout "idea"     Find skills that fit the idea. Free, changes nothing

${bold('Options')}
  --kind <kind>        ${Object.keys(KINDS).join(', ')}
  --stack <stack>      ${Object.keys(STACKS).join(', ')}
  --source <repo>      Also look in this GitHub repo (owner/name). Repeatable
  --rivals <n>         Skills competing for each job, 1 to 3. Default 2
  -y, --yes            Accept the suggestions, ask nothing
  --json               Print the result as JSON
  -h, --help           Show this help
  -v, --version        Show the version
`;

const OPTIONS = {
  kind: { type: 'string' },
  stack: { type: 'string' },
  source: { type: 'string', multiple: true, default: [] },
  rivals: { type: 'string', default: '2' },
  yes: { type: 'boolean', short: 'y', default: false },
  json: { type: 'boolean', default: false },
  help: { type: 'boolean', short: 'h', default: false },
  version: { type: 'boolean', short: 'v', default: false },
};

export class UsageError extends Error {}

function number(value, name, min, max, whole = true) {
  const n = Number(value);
  if (!Number.isFinite(n) || n < min || n > max || (whole && !Number.isInteger(n))) throw new UsageError(`--${name} must be a ${whole ? 'whole ' : ''}number from ${min} to ${max}.`);
  return n;
}

async function askSpec(idea, flags) {
  const choices = { kind: flags.kind, stack: flags.stack };
  if (!isInteractive() || flags.yes || flags.json) return buildSpec(idea, choices);
  buildSpec(idea, choices); // Fail on a bad flag before asking anything.
  choices.kind ??= await choose('What are you building?', Object.entries(KINDS).map(([value, label]) => ({ value, label })), detectKind(idea));
  choices.stack ??= await choose('Which stack?', Object.entries(STACKS).map(([value, s]) => ({ value, label: s.label })), defaultStack(choices.kind));
  choices.extras = await chooseMany('Does it need any of these?', ['auth', 'payments', 'ai', 'realtime'].map((value) => ({ value, label: NEEDS[value] })), detectExtras(idea));
  return buildSpec(idea, choices);
}

async function findSkills(spec, flags) {
  const pool = await loadCatalog();
  for (const repo of flags.source) {
    const { skills, skipped } = await loadSource(repo);
    // The user asked for this repo, so its version of a skill replaces ours.
    const ids = new Set(skills.map((s) => s.id));
    pool.splice(0, pool.length, ...pool.filter((s) => !ids.has(s.id)), ...skills);
    if (!flags.json) say(dim(`Added ${skills.length} skills from ${repo}${skipped.length ? `, skipped ${skipped.length}` : ''}.`));
  }
  const bar = progress(`Scouting ${pool.length} skills.`);
  let checked = 0;
  const result = await scout(spec, pool, { rivals: number(flags.rivals, 'rivals', 1, 3), onSkill: () => bar.update(`Checked ${++checked}`) });
  bar.done();
  return { ...result, scouted: pool.length };
}

function showScout(spec, { slots, removed, scouted }) {
  const found = slots.flatMap((s) => s.candidates);
  say(`\n${bold(clean(spec.idea))}`);
  say(dim(`${KINDS[spec.kind]}, ${STACKS[spec.stack].label}`));
  say(`\nScouted ${scouted} skills. ${bold(`${found.length} fit and passed the safety check.`)}\n`);
  for (const slot of slots) {
    say(cyan(slot.label));
    if (!slot.candidates.length) {
      say(dim(slot.coveredBy.length ? `  Part of ${slot.coveredBy.map(clean).join(' and ')}` : '  No skill for this yet. Plain Claude will handle it'));
      continue;
    }
    say(table(slot.candidates.map((c) => [bold(clean(c.skill.name)), dim(c.skill.repo), clean([c.skill.why, ...c.reasons].join('; '))])));
    for (const c of slot.candidates) for (const f of c.safety.findings) say(yellow(`  ! ${clean(c.skill.name)}: ${clean(f.message)}`));
  }
  for (const r of removed) say(red(`\nRemoved ${clean(r.id)}: ${clean(r.reason)}`));
}

const scoutJson = (spec, { slots, removed, scouted }) => ({
  spec,
  scouted,
  slots: slots.map((s) => ({
    need: s.need,
    candidates: s.candidates.map((c) => ({ id: c.skill.id, commit: c.skill.commit, sha256: c.skill.sha256, tokens: c.skill.tokens, score: Number(c.score.toFixed(2)), reasons: c.reasons, warnings: c.safety.findings })),
  })),
  removed,
});

export async function main(argv) {
  let parsed;
  try {
    parsed = parseArgs({ args: argv, options: OPTIONS, allowPositionals: true });
  } catch (error) {
    throw new UsageError(error.message.split('. ')[0]);
  }
  const { values: flags, positionals } = parsed;
  if (flags.version) return say(JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8')).version);
  if (flags.help || !positionals.length) return say(HELP);

  const [command, ...rest] = positionals;
  if (command === 'scout') {
    const spec = await askSpec(rest.join(' '), flags);
    const result = await findSkills(spec, flags);
    if (flags.json) return say(JSON.stringify(scoutJson(spec, result), null, 2));
    showScout(spec, result);
    return say(`\n${green('Nothing was installed.')}`);
  }
  throw new UsageError(`Unknown command "${command}".`);
}
