import { forecast, MODES } from './crew/policy.js';
import { exportNotes } from './crew/memory.js';
import { lines, report } from './crew/usage.js';
import { readRecord, testsDir } from './crew/record.js';
import { existsSync } from 'node:fs';
import { mkdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { CARD_FILE, checkInstalled, openCard } from './card.js';
import { Engine } from './crew/engine.js';
import { readDeadline } from './crew/hackathon.js';
import { HARNESSES, installed, isHarness, PERMISSIONS } from './harness/index.js';
import { buildPicks, draftCrew, loadCrew } from './flow.js';
import { isRepo } from './skills.js';
import { loadCatalog, loadSource, scout } from './scout.js';
import { planHeats, preview, runHeats } from './tryout/heats.js';
import { RUNNERS } from './tryout/runners.js';
import { loadTasks } from './tryout/tasks.js';
import { buildSpec, defaultStack, detectExtras, detectKind, KINDS, NEEDS, STACKS } from './spec.js';
import { crewVoice, sayAloud } from './voice.js';
import { OFFER } from './speech/crew.js';
import { removeVoice } from './speech/files.js';
import { bold, chooseMany, choose, clean, confirm, cyan, dim, green, isInteractive, progress, red, say, table, yellow } from './ui.js';

const COMMANDS = ['scout', 'tryout', 'use', 'check', 'tour', 'open', 'accounts', 'test', 'hackathon', 'voice', 'tokens', 'cache', 'memory'];

const HELP = `
${bold('crewdraft')}  Skills try out. The best ones make your AI crew.

${bold('Usage')}
  crewdraft                                  Open the app
  crewdraft "food waste app for hostels"     Start with an idea

${bold('Commands')}
  memory compact    Print short handovers for active tasks (export for JSON)
  tokens forecast   Estimate remaining turns from recent measured usage
  tokens analyze    Show crew token counts and cache hit rates (also cache stats)
  tour              Take the one-minute tour. Free
  open              Open the control room of the crew in this folder
  accounts          Connect Claude Code, Codex and other providers, and see
                    what is left
  test              Use the app in this folder in a real browser and say what is
                    broken. Free, no tokens. Works without a crew too
  voice             Get a natural voice for the crew, and hear it. Free.
                    voice remove deletes it again
  hackathon "idea"  Build it before a deadline: extras go first when time runs
                    out, and you get a demo script and judge questions. Without
                    an idea it uses the crew in this folder
  scout "idea"      Only find skills that fit. Free, changes nothing
  tryout "idea"     Find skills and test them. Changes nothing
  use <card>        Set up a crew from a card: a file, a link or owner/repo
  check             See if the installed skills still match crew.json

${bold('Choosing')}
  --kind <kind>        ${Object.keys(KINDS).join(', ')}
  --stack <stack>      ${Object.keys(STACKS).join(', ')}
  --source <repo>      Also look in this GitHub repo (owner/name). Repeatable
  --rivals <n>         Skills competing for each job, 1 to 3. Default 2

${bold('Tryouts')} (these use your Claude or Codex plan, or credits)
  --plan               Preview tryout cache reuse and cost caps without model calls
  --no-tryouts         Pick by match only. Free
  --only <needs>       Test only these, like ui,api
  --rounds <n>         Runs per skill, 4 to 20. Default 5
  --agent codex        Test on Codex. Skills are only compared with plain Codex
                       then, never with Claude. Default: Claude Code
  --budget <usd>       Claude Code: stop before spending more. Default 5
  --token-budget <n>   Codex: stop before using more, like 500k. Default 2M
  --model <model>      Default: sonnet, or the one Codex picks itself
  --parallel <n>       Runs at the same time, 1 to 8. Default 3

${bold('Crew')}
  --agent <name>       claude, codex or opencode. Who runs the crew, and who
                       does the tryouts if you run any (not opencode yet).
                       You can also choose in the app, for each agent
  --mode <name>       balanced (default), eco, adaptive or performance
  --eco-claude <m>    Optional Claude model for new eco tasks
  --eco-codex <m>     Optional Codex model for new eco tasks
  --keep <percent>     Keep this much of your 5-hour and weekly limit free for
                       yourself, 0 to 90. The crew waits, then goes on by itself
  --switch             Use the other tool instead of waiting
  --isolate            Give each task its own copy of the project, so agents and
                       you never edit the same files. --no-isolate stops it
  --check <command>    A task is only done when this passes, like "npm test".
                       Repeatable. It runs on your computer
  --repairs <n>        How often an agent may fix a failed check by itself,
                       0 to 3. Default 0: it waits for your yes
  --crew-model <m>     Model for the crew. Default: the one it picks itself
  --effort <level>     How hard it thinks: a level the model has, like low or
                       high, or auto to choose one for each task
  --permission <mode>  auto (risky steps are reviewed first), acceptEdits (you
                       are asked about them) or manual (you are asked about
                       every change). Default auto

${bold('Hackathon')}
  --deadline <when>    How long, like 6h, or until when, like 18:30 or
                       "tomorrow 9am". Without it, you are asked

${bold('App test')}
  --start <command>    How your app starts, like "npm run dev". It runs on your
                       computer. Without it, you choose from what is found
  --url <address>      Test an app that runs already, like http://localhost:3000

${bold('Other')}
  --plain              Simple text instead of the full-screen app
  --calm               No animations. CREWDRAFT_CALM=1 does the same
  --mute               No sound when an agent needs you, and no voice
  --talk               The crew reads its answers and questions aloud
  --offline            Do not look for new skills or newer versions
  --dir <folder>       Where to set up the crew. Default: here
  --force              Replace files that are already there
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
  tryouts: { type: 'boolean', default: true },
  only: { type: 'string' },
  rounds: { type: 'string', default: '5' },
  plan: { type: 'boolean' },
  budget: { type: 'string' },
  'token-budget': { type: 'string' },
  model: { type: 'string' },
  parallel: { type: 'string', default: '3' },
  mode: { type: 'string', default: 'balanced' },
  'eco-claude': { type: 'string' },
  'eco-codex': { type: 'string' },
  agent: { type: 'string' },
  isolate: { type: 'boolean' },
  keep: { type: 'string' },
  switch: { type: 'boolean' },
  check: { type: 'string', multiple: true },
  repairs: { type: 'string' },
  deadline: { type: 'string' },
  start: { type: 'string' },
  url: { type: 'string' },
  'crew-model': { type: 'string' },
  effort: { type: 'string' },
  permission: { type: 'string', default: 'auto' },
  plain: { type: 'boolean', default: false },
  calm: { type: 'boolean', default: false },
  mute: { type: 'boolean', default: false },
  talk: { type: 'boolean', default: false },
  offline: { type: 'boolean', default: false },
  dir: { type: 'string', default: '.' },
  force: { type: 'boolean', default: false },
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

/** Tryouts run on what the crew will run on, or on what is there. */
const tester = (flags) => RUNNERS[flags.agent] ?? RUNNERS[installed().find((id) => RUNNERS[id]) ?? 'claude'];

/** `500k` or `2M`. */
function tokenBudget(flags) {
  if (flags['token-budget'] === undefined) return undefined;
  const [, n, unit = ''] = flags['token-budget'].match(/^(\d+(?:\.\d+)?)([km]?)$/i) ?? [];
  const tokens = Math.round(Number(n) * { '': 1, k: 1e3, m: 1e6 }[unit.toLowerCase()]);
  if (!(tokens >= 10_000 && tokens <= 1e9)) throw new UsageError('--token-budget must be a number of tokens, like 500k or 2M.');
  return tokens;
}

/** Dollars for Claude Code and tokens for Codex. One is never taken for the other. */
const limits = (flags) => ({ usd: number(flags.budget ?? String(RUNNERS.claude.budget), 'budget', 0.1, 1000, false), tokens: tokenBudget(flags) ?? RUNNERS.codex.budget });

function tryoutPlan(slots, tasks, flags) {
  const only = flags.only?.split(',').map((n) => n.trim()).filter(Boolean);
  for (const need of only ?? []) if (!tasks.some((t) => t.need === need)) throw new UsageError(`--only: there is no tryout for "${need}". Use: ${tasks.map((t) => t.need).join(', ')}`);
  return planHeats(slots, tasks, tester(flags).id).filter((h) => !only || only.includes(h.need));
}

function tryoutOptions(flags) {
  const runner = tester(flags);
  if (flags.model !== undefined && !/^[\w.@:/-]{1,80}$/.test(flags.model)) throw new UsageError('--model does not look like a model name.');
  const { usd, tokens } = limits(flags);
  return {
    harness: runner.id,
    rounds: number(flags.rounds, 'rounds', 4, 20),
    budget: runner.unit === 'usd' ? usd : tokens,
    parallel: number(flags.parallel, 'parallel', 1, 8),
    model: flags.model ?? runner.model,
  };
}

async function tryOut(heats, options, flags) {
  const { show, used } = RUNNERS[options.harness];
  const quiet = flags.json;
  const stop = new AbortController();
  const onInterrupt = () => {
    if (stop.signal.aborted) process.exit(130);
    stop.abort();
    if (!quiet) say(yellow('\nStopping. Finished runs are saved. Press Ctrl+C again to quit now.'));
  };
  process.on('SIGINT', onInterrupt);
  const bar = quiet ? { update() {}, done() {} } : progress('Tryouts.');
  try {
    const outcome = await runHeats(heats, {
      ...options,
      signal: stop.signal,
      onEvent(e) {
        if (quiet) return;
        if (e.type === 'plan') {
          bar.done();
          say(`\n${bold('Tryouts')}  ${e.total} runs${e.saved ? `, ${e.saved} already done before` : ''}, stops at ${show(options.budget)}\n`);
        }
        if (e.type === 'done') {
          bar.done();
          say(`  ${dim(e.heat.label)}  ${clean(e.arm.name)}  ${e.run.passed}/${e.run.total} checks  ${show(used(e.run))}${e.run.note ? yellow(`  ${e.run.note}`) : ''}`);
          bar.update(`${e.done}/${e.total} runs, ${show(e.spent)} used`);
        }
      },
    });
    bar.done();
    return outcome;
  } finally {
    process.off('SIGINT', onInterrupt);
  }
}

const VERDICT = {
  drafted: () => green('DRAFTED'),
  benched: () => yellow('BENCHED'),
  cut: () => red('CUT'),
  unsure: () => dim('UNSURE'),
};

function showResults(outcome) {
  say(`\n${bold('Results')}\n`);
  for (const heat of outcome.results) {
    say(cyan(heat.label));
    say(table(heat.rivals.map((r) => [bold(clean(r.name)), VERDICT[r.verdict](), r.reason])));
  }
  const { stopped } = outcome;
  if (stopped?.why === 'budget') say(yellow('\nStopped at the budget. Run it again to continue. Finished runs are saved.'));
  if (stopped?.why === 'agent') say(red(`\nStopped early: ${clean(stopped.message)}`) + '\nFinished runs are saved. Fix this and run it again to continue.');
  if (stopped?.why === 'error') say(red(`\nSomething broke in CrewDraft itself: ${clean(stopped.message)}`));
  if (stopped?.why === 'cancelled') say(yellow('\nStopped. Run it again to continue.'));
  const { title, show, unit } = RUNNERS[outcome.harness];
  say(dim(`\n${outcome.done} runs, ${show(outcome.spent)} ${unit === 'usd' ? `by ${title}'s own estimate` : `counted by ${title}, without what it read from cache`}.`));
}

function showCrew(crew, picks, testedOn) {
  say(`\n${bold('Your crew')}\n`);
  const reason = (name) => picks.find((p) => p.skill?.name === name);
  for (const role of crew) {
    say(`${cyan(role.title)}  ${dim(role.job)}`);
    if (!role.skills.length) say(dim(`  No extra skill. Plain ${testedOn === 'codex' ? 'Codex' : 'Claude'} does this well.`));
    else say(table(role.skills.map((s) => [bold(clean(s.name)), reason(s.name).verdict === 'untested' ? dim(`not tested, ${clean(reason(s.name).reason)}`) : green(clean(reason(s.name).reason))])));
  }
  const left = picks.filter((p) => !p.skill);
  if (left.length) say(dim(`\nLeft out: ${left.map((p) => clean(p.reason)).join('; ')}`));
}

async function setUp(dir, spec, picks, flags) {
  const target = path.resolve(dir);
  await mkdir(target, { recursive: true });
  const { crew, written } = await draftCrew(target, spec, picks, { force: flags.force, model: flags.model, harness: flags.testedOn });
  if (flags.json) return say(JSON.stringify({ spec, crew: crew.map((r) => ({ id: r.id, skills: r.skills.map((s) => s.id) })), written }, null, 2));
  showCrew(crew, picks, flags.testedOn);
  say(`\n${green(`Wrote ${written.length} files`)} to ${target}`);
  say(`\n${bold('Next')}\n  ${flags.dir === '.' ? '' : `cd ${clean(flags.dir)} && `}claude\n  then type ${bold('/crew-lead')}, or run ${bold('crewdraft')} for the control room`);
}

async function voiceCommand(rest, flags) {
  if (rest.length > 1 || (rest[0] && rest[0] !== 'remove')) throw new UsageError('Use crewdraft voice or crewdraft voice remove.');
  const natural = crewVoice();
  if (rest[0]) {
    removeVoice(natural.dir);
    return say("The natural voice is gone. The crew uses your computer's own voice again.");
  }
  if (!natural.installed()) {
    say(`The natural voice is ${OFFER}.\nIt works on this computer, without internet, and nothing the crew says is sent anywhere.`);
    if (!flags.yes && !(isInteractive() && (await confirm('Download it now?', true)))) return say('Nothing was downloaded. To say yes right away: crewdraft voice --yes');
    const bar = progress('Getting the voice.');
    const stop = new AbortController();
    const cancel = () => stop.abort();
    process.once('SIGINT', cancel);
    try {
      await natural.get({ signal: stop.signal, onProgress: (part) => bar.update(`${Math.floor(part * 100)}%`) });
    } catch (error) {
      if (stop.signal.aborted) return say('Stopped. What was complete is kept, so the next time is shorter.');
      throw new UsageError(`The voice could not be downloaded: ${error.message} Run it again to go on.`);
    } finally {
      bar.done();
      process.off('SIGINT', cancel);
    }
    say(green('The natural voice is here.'));
  }
  if (flags.mute) return undefined;
  const heard = await sayAloud('Hi, I am the lead of your crew. This is how I sound.', { natural }) && !natural.failed;
  if (heard) await sayAloud('And this is how the rest of the crew sounds.', { natural, voice: 1 });
  return say(heard ? 'The crew talks like this now. In the control room, Ctrl+T or /talk lets you hear it.' : yellow('It could not be played here. Is there a speaker, and is this your own computer? On Linux it needs paplay or aplay.'));
}

async function ideaCommand(command, idea, flags) {
  const options = tryoutOptions(flags);
  if (options.harness === 'codex' && flags.budget !== undefined && flags['token-budget'] === undefined && (command === 'tryout' || flags.tryouts)) throw new UsageError('Codex counts tokens, not dollars. Use --token-budget, like --token-budget 2M.');
  const tasks = await loadTasks();
  tryoutPlan([], tasks, flags); // Fail on a bad flag before asking anything.
  if (command === 'draft' && !flags.force && existsSync(path.join(flags.dir, CARD_FILE))) throw new UsageError(`There is already a crew here (${CARD_FILE}). Use another folder with --dir, or --force to replace it.`);
  const spec = await askSpec(idea, flags);
  const found = await findSkills(spec, flags);
  if (!flags.json) showScout(spec, found);
  if (command === 'scout') return flags.json ? say(JSON.stringify(scoutJson(spec, found), null, 2)) : say(`\n${green('Nothing was installed.')}`);

  let outcome = null;
  const heats = tryoutPlan(found.slots, tasks, flags);
  const { title, show, unit } = RUNNERS[options.harness];
  if (flags.plan) {
    const plan = await preview(heats, options);
    if (flags.json) return say(JSON.stringify(plan, null, 2));
    say(bold('Tryout preview') + '  ' + plan.saved + ' cached, ' + plan.remaining + ' new runs');
    for (const task of plan.tasks) {
      say(cyan(task.task));
      say(table(task.arms.map((a) => [clean(a.name), a.saved + ' cached', a.remaining + ' new'])));
    }
    say('On ' + title + '. At the per-run cap ' + show(plan.fullCapUsd ?? plan.fullCapTokens) + ' total. Budget ' + show(plan.budgetUsd ?? plan.budgetTokens) + '.');
    if (!plan.fitsAtCap) say(yellow(plan.canStart ? 'The budget may stop the tryout early.' : 'The budget cannot cover one run.'));
    return say('No model calls made.');
  }
  let test = command === 'tryout' || flags.tryouts;
  // Tryouts cost money, so a script has to ask for them with --yes.
  if (test && heats.length && !flags.yes) {
    const runs = heats.reduce((n, h) => n + h.arms.length, 0) * options.rounds;
    if (!isInteractive()) {
      if (command === 'tryout') throw new UsageError(`This would start up to ${runs} ${title} runs, up to ${show(options.budget)}. Add --yes to agree.`);
      throw new UsageError(`Add --yes to run tryouts (up to ${show(options.budget)}), or --no-tryouts to pick by match only.`);
    }
    say(`\nTryouts run ${title} up to ${runs} times. They stop before ${bold(show(options.budget))}.`);
    test = await confirm('Run the tryouts?', false);
    if (!test && command === 'tryout') return say('Nothing was run.');
  }
  if (test && heats.length) {
    outcome = await tryOut(heats, options, flags);
    if (command === 'tryout') {
      if (flags.json) say(JSON.stringify({ spec, ...outcome }, null, 2));
      else showResults(outcome);
      if (outcome.stopped && outcome.stopped.why !== 'budget') process.exitCode = 1;
      return;
    }
    if (!flags.json) showResults(outcome);
    if (outcome.stopped && outcome.stopped.why !== 'budget') {
      process.exitCode = 1;
      return flags.json ? say(JSON.stringify({ spec, ...outcome }, null, 2)) : say('\nNo crew was set up.');
    }
  } else if (command === 'tryout') return say('No tryout fits this idea yet.');

  const picks = buildPicks(found.slots, outcome?.results);
  if (isInteractive() && !flags.yes && !flags.json && !(await confirm(`\nSet up this crew in ${path.resolve(flags.dir)}?`, true))) return say('Nothing was written.');
  return setUp(flags.dir, spec, picks, { ...flags, model: outcome ? options.model : null, testedOn: options.harness });
}

async function useCommand(from, flags) {
  if (!from) throw new UsageError('Which card? For example: crewdraft use owner/repo');
  const trusted = new Set((await loadCatalog()).map((s) => s.sha256));
  const card = await loadCrew(from, { trusted });
  const blocked = [];
  if (!flags.json) say(`\n${bold(clean(card.spec.idea))}\n${dim(`${KINDS[card.spec.kind]}, ${STACKS[card.spec.stack].label}`)}\n`);
  for (const p of card.picks.filter((x) => x.skill)) {
    const known = trusted.has(p.skill.sha256);
    if (!flags.json) say(`  ${bold(p.skill.name)}  ${dim(`github.com/${p.skill.repo}`)}  ${known ? green('in our catalog') : yellow('not in our catalog')}`);
    for (const f of p.safety.findings) {
      if (!flags.json) say((f.level === 'block' ? red : yellow)(`    ! ${clean(f.message)} (${clean(f.file)}:${f.line})`));
      if (f.level === 'block') blocked.push(p.skill.name);
    }
  }
  if (blocked.length) throw new Error(`Not set up. These skills are not safe to use: ${[...new Set(blocked)].join(', ')}`);
  if (!flags.yes) {
    if (!isInteractive()) throw new UsageError('Add --yes to set up this crew.');
    if (!(await confirm('\nSet up this crew? Its results were measured by whoever made the card.', false))) return say('Nothing was written.');
  }
  // Their idea is not yours, and their words should not steer your agents.
  return setUp(flags.dir, { ...card.spec, idea: 'New project', name: 'new-project' }, card.picks, { ...flags, model: card.model, testedOn: card.harness });
}

/** Free, and without a crew. Ends with 1 when something is broken, so scripts can use it. */
async function testCommand(flags) {
  const { allGood, describeWalk, testApp } = await import('./apptest/index.js');
  const { startIdeas, startWords } = await import('./apptest/serve.js');
  const dir = path.resolve(flags.dir);
  if (flags.start !== undefined && flags.url !== undefined) throw new UsageError('Use --start or --url, not both.');
  if (flags.start !== undefined && (!flags.start.trim() || flags.start.length > 500 || /[\x00-\x1f\x7f]/.test(flags.start))) throw new UsageError('--start needs a command on one line, like --start "npm run dev".');
  let how = flags.url !== undefined ? { url: flags.url } : flags.start !== undefined ? { command: flags.start } : null;
  if (!how) {
    const ideas = startIdeas(dir);
    if (!ideas.length) throw new UsageError(`Nothing found in ${dir} that starts an app. Say how with --start "npm run dev", or --url http://localhost:3000 when it runs already.`);
    // It runs something on your computer, so a script has to name it.
    if (!isInteractive() || flags.json) throw new UsageError(`Say how the app starts. Found: ${ideas.map((i) => `--start ${JSON.stringify(i.command)}`).join(', ')}`);
    say('CrewDraft fills in forms and presses buttons. Use test data and test keys, never a real database.');
    const command = await choose('How does your app start? This runs on your computer.', [...ideas.map((i) => ({ value: i.command, label: `${clean(startWords(i.command))}${i.means ? dim(`  runs ${clean(i.means.replaceAll('\n', ', '))}`) : ''}` })), { value: null, label: 'Do not run anything' }], null);
    if (!command) return say('Nothing was run.');
    how = { command };
  }
  const stop = new AbortController();
  const onInterrupt = () => (stop.signal.aborted ? process.exit(130) : stop.abort());
  process.on('SIGINT', onInterrupt);
  const bar = flags.json ? { update() {}, done() {} } : progress('Testing the app.');
  let got;
  try {
    got = await testApp(how, { dir, out: path.join(testsDir(dir), 'cli'), signal: stop.signal, onStep: (now) => bar.update(`It ${clean(now)}`) });
  } finally {
    process.off('SIGINT', onInterrupt);
    bar.done();
  }
  if (!got.ok) process.exitCode = 1;
  if (flags.json) return say(JSON.stringify(got, null, 2));
  const n = got.findings.length;
  say(`\n${n ? red(bold(`${n} ${n === 1 ? 'thing is' : 'things are'} broken`)) : got.problem ? red('The test could not finish.') : (got.actions ? green : yellow)(bold(`${allGood(got)}.`))}`);
  if (got.problem && !n) say(clean(got.problem));
  if (got.pages.length) say(dim(describeWalk(got)));
  got.findings.forEach((f, i) => {
    say(`\n${bold(`${i + 1}. ${clean(f.title)}`)}`);
    for (const line of f.detail.split('\n')) say(`   ${clean(line)}`);
    f.steps.forEach((s, k) => say(dim(`   ${k + 1}) ${clean(s)}`)));
  });
  if (got.notes.length) say(`\n${bold('Not sure, so look yourself')}\n${got.notes.map((l) => `  ${clean(l)}`).join('\n')}`);
  if (got.skipped.length) say(dim(`\nNever pressed, because it cannot be undone: ${got.skipped.map(clean).join(', ')}`));
  if (got.report) say(`\nPictures and report: ${got.report}`);
  if (got.ok) say(dim('This finds what is wrong in any app. It does not know what yours should do.'));
}

async function checkCommand(flags) {
  const card = await openCard(flags.dir);
  const states = await checkInstalled(flags.dir, card.picks);
  if (flags.json) say(JSON.stringify(states, null, 2));
  else {
    const label = { ok: green('matches'), changed: red('changed since it was drafted'), missing: yellow('missing') };
    say(states.length ? table(states.map((s) => [bold(s.name), label[s.state]])) : 'This crew uses no extra skills.');
  }
  if (states.some((s) => s.state !== 'ok')) process.exitCode = 1;
}

async function appCommand(command, idea, flags) {
  if (!PERMISSIONS.includes(flags.permission)) throw new UsageError(`--permission must be one of: ${PERMISSIONS.join(', ')}`);
  if (flags['crew-model'] && !/^[\w.@:/-]{1,80}$/.test(flags['crew-model'])) throw new UsageError('--crew-model does not look like a model name.');
  const { harness: testOn, rounds, parallel } = tryoutOptions(flags);
  const { usd, tokens } = limits(flags);
  tryoutPlan([], await loadTasks(), flags);
  if (idea) buildSpec(idea, { kind: flags.kind, stack: flags.stack });
  if (command === 'open' && !Engine.hasCrew(flags.dir)) throw new UsageError(`There is no crew in ${path.resolve(flags.dir)}. Start one with: crewdraft "your idea"`);
  for (const repo of flags.source) if (!isRepo(repo)) throw new UsageError(`--source needs a GitHub repo like owner/name, not "${clean(repo)}".`);
  if (command === 'hackathon' && !idea && !Engine.hasCrew(flags.dir)) throw new UsageError('What do you want to build? For example: crewdraft hackathon "food waste app for hostels" --deadline 6h');
  const { startApp } = await import('./tui/start.js');
  const options = {
    hackathon: command === 'hackathon', deadline: flags.end,
    dir: flags.dir, kind: flags.kind, stack: flags.stack, source: flags.source, rivals: number(flags.rivals, 'rivals', 1, 3),
    only: flags.only?.split(',').map((n) => n.trim()), rounds, parallel, testOn, model: flags.model,
    budget: usd, tokenBudget: tokens, mode: flags.mode, isolate: flags.isolate, keep: flags.keep, hop: flags.switch, checks: flags.check, repairs: flags.repairs, ecoModels: { claude: flags['eco-claude'], codex: flags['eco-codex'] },
    harness: flags.agent ?? null, crewModel: flags['crew-model'] ?? null, effort: flags.effort ?? null, permission: flags.permission, mute: flags.mute, talk: flags.talk, offline: flags.offline || Boolean(process.env.CREWDRAFT_OFFLINE),
    calm: flags.calm || Boolean(process.env.CREWDRAFT_CALM) || Boolean(process.env.NO_COLOR),
  };
  const last = await startApp(options, { tour: command === 'tour', accounts: command === 'accounts', idea });
  if (last) say(last);
}

export async function main(argv) {
  let parsed;
  try {
    parsed = parseArgs({ args: argv, options: OPTIONS, allowPositionals: true, allowNegative: true });
  } catch (error) {
    throw new UsageError(error.message.split('. ')[0]);
  }
  const { values: flags, positionals } = parsed;
  if (flags.agent && !isHarness(flags.agent)) throw new UsageError(`--agent must be one of: ${Object.keys(HARNESSES).join(', ')}`);
  if (flags.agent && !RUNNERS[flags.agent] && positionals[0] === 'tryout') throw new UsageError(`Tryouts run on ${Object.keys(RUNNERS).join(' or ')}. ${HARNESSES[flags.agent].title} can run the crew: crewdraft open --agent ${flags.agent}`);
  if (flags.effort !== undefined && !/^[a-z]{2,12}$/.test(flags.effort)) throw new UsageError('--effort needs a level like low, medium or high, or auto.');
  if (!MODES.includes(flags.mode)) throw new UsageError('Choose --mode ' + MODES.join(', '));
  for (const key of ['eco-claude', 'eco-codex']) {
    if (flags[key] !== undefined && !/^[\w][\w.@:/-]{0,79}$/.test(flags[key])) throw new UsageError('Invalid model for --' + key);
  }
  if (flags.check?.some((c) => !c.trim() || c.length > 500 || /[\x00-\x1f\x7f]/.test(c))) throw new UsageError('--check needs a command on one line, like --check "npm test".');
  const keep = flags.keep === undefined ? undefined : number(flags.keep, 'keep', 0, 90);
  const repairs = flags.repairs === undefined ? undefined : number(flags.repairs, 'repairs', 0, 3);
  Object.assign(flags, { keep, repairs });
  if (flags.version) return say(JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8')).version);
  if (flags.help) return say(HELP);

  const [first, ...rest] = positionals;
  if (flags.plan && first !== 'tryout') throw new UsageError('Use --plan with crewdraft tryout "idea".');
  const isIdea = first && !COMMANDS.includes(first);
  if (flags.deadline !== undefined) {
    if (first !== 'hackathon') throw new UsageError('Use --deadline with crewdraft hackathon.');
    const { end, problem } = readDeadline(flags.deadline);
    if (problem) throw new UsageError(`--deadline: ${problem}`);
    flags.end = end;
  }
  if (first !== 'test' && (flags.start !== undefined || flags.url !== undefined)) throw new UsageError('Use --start and --url with crewdraft test.');
  // The app needs a real terminal. Pipes, scripts and --yes get plain text.
  const full = isInteractive() && process.env.TERM !== 'dumb' && !flags.plain && !flags.yes && !flags.json;
  if (first === 'tour' || first === 'open' || first === 'accounts' || first === 'hackathon' || !first || (isIdea && full && flags.tryouts && positionals.join(' ').trim().includes(' '))) {
    if (!full) {
      if (first) throw new UsageError(`"crewdraft ${first}" needs a normal terminal window.`);
      return say(HELP);
    }
    return appCommand(first, isIdea ? positionals.join(' ') : first === 'hackathon' ? rest.join(' ').trim() : '', flags);
  }
  if (!COMMANDS.includes(first)) {
    const idea = positionals.join(' ');
    if (!idea.trim().includes(' ')) throw new UsageError(`"${clean(idea)}" is not a command. For an idea, use a few words: crewdraft "food waste app for hostels"`);
    return ideaCommand('draft', idea, flags);
  }
  if (first === 'memory') {
    if (rest.length !== 1 || !['compact', 'export'].includes(rest[0])) throw new UsageError('Use crewdraft memory compact or memory export');
    const notes = exportNotes((await readRecord(flags.dir)).crew);
    return say(flags.json || rest[0] === 'export' ? JSON.stringify(notes, null, 2)
      : notes.map((n) => n.agent + '\n' + n.notes).join('\n\n') || 'No active tasks.');
  }
  if (first === 'tokens' && rest.length === 1 && rest[0] === 'forecast') {
    const estimate = forecast((await readRecord(flags.dir)).crew);
    return say(flags.json ? JSON.stringify(estimate, null, 2) : Object.entries(estimate).map(([unit, v]) =>
      unit + ' left ' + Number(v.left.toFixed(4)) + '   estimated turns ' + (v.estimatedTurns ?? 'n/a') + '   samples ' + v.samples
    ).join('\n') || 'No crew budget recorded.');
  }
  if (first === 'tokens' || first === 'cache') {
    const action = first === 'tokens' ? 'analyze' : 'stats';
    if (rest.length !== 1 || rest[0] !== action) throw new UsageError('Use crewdraft ' + first + ' ' + action);
    const { crew } = await readRecord(flags.dir);
    const stats = report(crew?.agents ?? {});
    return say(flags.json ? JSON.stringify(stats, null, 2) : lines(stats).join('\n'));
  }
  if (first === 'use') return useCommand(rest[0], flags);
  if (first === 'test') {
    if (rest.length) throw new UsageError('crewdraft test takes no idea. Say how the app starts with --start "npm run dev".');
    return testCommand(flags);
  }
  if (first === 'check') return checkCommand(flags);
  if (first === 'voice') return voiceCommand(rest, flags);
  return ideaCommand(first, rest.join(' '), flags);
}
