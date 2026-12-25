// Looks for skills online while you watch. It asks the public directory at
// skills.sh through its own program, the way a person would, and then fetches
// and checks each skill like any other. Nothing it finds is used by itself.
import { find, line } from './harness/process.js';
import { spawn } from 'node:child_process';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { checkSkill } from './safety.js';
import { guessNeeds } from './scout.js';
import { fetchSkill, isRepo, isSkillName, latestCommit, listSkillFolders, SkillError } from './skills.js';
import { topicsOf } from './names.js';
import { mentions } from './spec.js';

/** The version whose code we read. A newer one could do something else. */
const PROGRAM = 'skills@1.12.2';
/** Fewer installs says that hardly anyone has looked at it. */
const LEAST_INSTALLS = 100;
const MOST = 3; // For each thing we look for.
const LONGEST = 60_000;

/** `12.3K installs` as a number. */
const count = (n, unit = '') => Math.round(Number(n) * ({ k: 1e3, m: 1e6 }[unit.toLowerCase()] ?? 1));

/** Reads what `skills find` prints: `owner/repo@name 12.3K installs`. */
export function readFound(text) {
  const found = [];
  for (const row of String(text).replace(/\x1b\[[0-9;]*m/g, '').split(/\r?\n/)) {
    const m = row.trim().match(/^([\w.-]+\/[\w.-]+)@([a-z0-9-]+)\s+([\d.]+)([KMkm]?) installs?$/);
    if (m && isRepo(m[1]) && isSkillName(m[2])) found.push({ repo: m[1], name: m[2], installs: count(m[3], m[4]) });
  }
  return found;
}

/** Only letters, numbers and spaces go on the command line. */
export const cleanWords = (words) => String(words).toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60);

/** Asks the directory. Resolves with a list, and throws a SkillError when it cannot. */
export function searchOnline(words, { signal, program = find('npx') } = {}) {
  const query = cleanWords(words);
  if (query.length < 2) return Promise.resolve([]);
  if (!program) return Promise.reject(new SkillError('npx was not found. It comes with Node.js.'));
  return new Promise((resolve, reject) => {
    // It stays quiet about you: no usage reports.
    const env = { ...process.env, DISABLE_TELEMETRY: '1', DO_NOT_TRACK: '1', NO_COLOR: '1', npm_config_update_notifier: 'false' };
    const child = spawn(...line(program, ['--yes', PROGRAM, 'find', query]), { cwd: tmpdir(), env, shell: program.shell, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true, signal, timeout: LONGEST });
    let out = '';
    let err = '';
    child.stdout.on('data', (d) => (out = (out + d).slice(-100_000)));
    child.stderr.on('data', (d) => (err = (err + d).slice(-2000)));
    child.on('error', (error) => reject(error.name === 'AbortError' ? error : new SkillError(`could not start npx: ${error.message}`)));
    child.on('close', (code) => (code === 0 ? resolve(readFound(out)) : reject(new SkillError(err.trim().split('\n').pop()?.slice(0, 120) || 'skills.sh did not answer'))));
  });
}

/** Skills for one shop, exchange or engine, for selling, or for breaking in. Good ones, but not for an idea that does not name them. */
const ELSEWHERE = ['shopify', 'amazon', 'amz', 'tiktok', 'wix', 'vtex', 'woo', 'syncfusion', 'seo', 'marketing', 'ads', 'scraper', 'scraping', 'okx', 'dex', 'crypto', 'bitcoin', 'x402', 'trading', 'roblox', 'unity', 'godot', 'unreal', 'zoom', 'tauri', 'hunt', 'hack', 'bughunter', 'migration'];

/** The topics in a text that are worth a search, in fixed words, each search once. */
export function searches(text, most = 3) {
  const seen = new Set();
  const others = ELSEWHERE.filter((w) => !mentions(text, [w]));
  return topicsOf(text).filter((t) => t.search && !seen.has(t.search) && seen.add(t.search)).slice(0, most).map((topic) => ({ topic, words: topic.search, label: topic.title, fits: (name) => name.split('-').some((w) => topic.fit.test(w)) && !name.split('-').some((w) => others.includes(w)) }));
}

/**
 * What to look for: the topics of the idea, in fixed words. Your idea itself is
 * never sent. Words you type yourself are, because you chose them.
 */
export const questions = (spec) => searches(spec.idea).map(({ topic, ...q }) => ({ ...q, need: needOf(topic, spec) }));
const needOf = (topic, spec) => (topic.base.includes('ai') ? 'ai' : topic.base.includes('backend') ? (spec.needs.includes('payments') && topic.id === 'payments' ? 'payments' : 'api') : spec.kind === 'mobile' ? 'mobile' : 'ui');

/**
 * Finds skills for one question, fetches them at today's commit and checks
 * them. With `fits`, skills whose name is about something else are left out, and
 * the most used one comes first. Calls onSkill with a candidate for each that may be used. Resolves with
 * how many it looked at and what it left out.
 */
export async function goOnline({ words, need, fits }, { skip = new Set(), most = MOST, onSkill = () => {}, signal, search = searchOnline, scanner } = {}) {
  let found = (await search(words, { signal })).filter((s) => s.installs >= LEAST_INSTALLS && !skip.has(s.name));
  if (fits) found = found.filter((s) => fits(s.name)).sort((a, b) => b.installs - a.installs);
  const refused = [];
  let used = 0;
  for (const hit of found.slice(0, most * 3)) {
    if (used >= most || signal?.aborted) break;
    try {
      const commit = await latestCommit(hit.repo);
      const folders = await listSkillFolders(hit.repo, commit);
      const folder = folders.find((f) => path.posix.basename(f) === hit.name) ?? (folders.length === 1 ? folders[0] : undefined);
      if (folder === undefined) throw new SkillError('its folder was not found');
      const files = await fetchSkill({ repo: hit.repo, path: folder, commit });
      if (files.name !== hit.name && path.posix.basename(folder) !== hit.name) throw new SkillError('it was not found there');
      if (!files.preloadable) throw new SkillError('it only runs when you call it');
      if (skip.has(files.name)) continue;
      const safety = await checkSkill(files, { trusted: false, scanner });
      if (!safety.ok) throw new SkillError(safety.findings.find((f) => f.level === 'block').message);
      skip.add(files.name);
      used++;
      const skill = { id: `${hit.repo}/${files.name}`, name: files.name, repo: hit.repo, path: folder, commit, sha256: files.sha256, tokens: files.tokens, covers: [need, ...guessNeeds(files.name, files.description)], stacks: [], why: files.description.slice(0, 90), description: files.description, added: true, installs: hit.installs };
      onSkill({ skill, files, safety, score: 0, reasons: [`found online, ${installsOf(hit.installs)}`], online: true });
    } catch (error) {
      if (!(error instanceof SkillError)) throw error;
      refused.push({ id: `${hit.repo}/${hit.name}`, reason: error.message });
    }
  }
  return { looked: found.length, used, refused };
}

export const installsOf = (n) => `${n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1000 ? `${Math.round(n / 1000)}k` : n} installs`;
