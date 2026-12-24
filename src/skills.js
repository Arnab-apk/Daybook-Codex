// Fetches skills from GitHub at an exact commit, reads them and fingerprints them.
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { lstat, mkdir, readdir, readFile, rename, rm } from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';

const exec = promisify(execFile);

const REPO = /^[A-Za-z0-9][A-Za-z0-9-]*\/[A-Za-z0-9._-]+$/;
const COMMIT = /^[0-9a-f]{40}$/;
const NAME = /^[a-z0-9][a-z0-9-]{0,63}$/;
const MAX_FILES = 400;
const MAX_BYTES = 5 * 1024 * 1024;

export class SkillError extends Error {}

export function cacheDir() {
  if (process.env.CREWDRAFT_CACHE) return path.resolve(process.env.CREWDRAFT_CACHE);
  return path.join(process.env.XDG_CACHE_HOME || path.join(homedir(), '.cache'), 'crewdraft');
}

export const isRepo = (s) => typeof s === 'string' && REPO.test(s) && !s.endsWith('/..') && !s.endsWith('/.');
export const isCommit = (s) => typeof s === 'string' && COMMIT.test(s);
export const isSkillName = (s) => typeof s === 'string' && NAME.test(s);

/** A folder inside a repo. Refuses anything that could point outside it. */
export function isRepoPath(p) {
  if (typeof p !== 'string' || p.length > 300 || !/^[A-Za-z0-9._/-]*$/.test(p)) return false;
  return p === '' || p.split('/').every((part) => part && part !== '.' && part !== '..' && part !== '.git' && !part.startsWith('-'));
}

async function git(args, cwd) {
  try {
    const { stdout } = await exec('git', args, {
      cwd,
      env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
      maxBuffer: 32 * 1024 * 1024,
      timeout: 120_000,
    });
    return stdout.trim();
  } catch (error) {
    if (error.code === 'ENOENT') throw new SkillError('git is not installed, and CrewDraft needs it to fetch skills.');
    const reason = String(error.stderr || error.message).trim().split('\n').pop();
    throw new SkillError(`git ${args[0]} failed: ${reason}`);
  }
}

function remote(repo) {
  if (!isRepo(repo)) throw new SkillError(`"${repo}" is not a GitHub repo name. Use owner/name.`);
  return `https://github.com/${repo}.git`;
}

export async function latestCommit(repo) {
  const out = await git(['ls-remote', remote(repo), 'HEAD']);
  const sha = out.split(/\s/)[0];
  if (!isCommit(sha)) throw new SkillError(`Could not read the latest commit of ${repo}.`);
  return sha;
}

// Git locks a repo while it changes it, so work on one repo goes one at a time.
const queues = new Map();
function inTurn(key, job) {
  const result = (queues.get(key) ?? Promise.resolve()).then(job);
  queues.set(key, result.catch(() => {}));
  return result;
}

/** Downloads only the asked-for folders, once per commit. Returns the local copy. */
export function checkout(repo, commit, folders = []) {
  return inTurn(`${repo}@${commit}`, () => checkoutNow(repo, commit, folders));
}

async function checkoutNow(repo, commit, folders) {
  const url = remote(repo);
  if (!isCommit(commit)) throw new SkillError(`${repo}: a skill must be pinned to a full commit id.`);
  if (!folders.every(isRepoPath)) throw new SkillError(`${repo}: unsafe folder name.`);
  const base = path.join(cacheDir(), 'repos');
  const dir = path.join(base, `${repo.replace('/', '__')}@${commit}`);
  await mkdir(base, { recursive: true });

  if (!existsSync(dir)) {
    const temp = `${dir}.${process.pid}.${Date.now()}.tmp`;
    try {
      await mkdir(temp);
      await git(['init', '-q'], temp);
      // Line endings must stay as published or the fingerprint changes on Windows.
      await git(['config', 'core.autocrlf', 'false'], temp);
      await git(['config', 'core.symlinks', 'true'], temp);
      await git(['remote', 'add', 'origin', url], temp);
      await git(['sparse-checkout', 'set', '--no-cone', '/.crewdraft-none'], temp);
      await git(['fetch', '-q', '--depth', '1', '--filter=blob:none', 'origin', commit], temp);
      await git(['checkout', '-q', 'FETCH_HEAD'], temp);
      await rename(temp, dir);
    } catch (error) {
      await rm(temp, { recursive: true, force: true });
      if (!existsSync(dir)) throw error;
    }
  }
  const missing = folders.filter((f) => f && !existsSync(path.join(dir, f)));
  if (missing.length) await git(['sparse-checkout', 'add', ...missing.map((f) => `/${f}/`)], dir);
  return dir;
}

export async function listSkillFolders(repo, commit) {
  const dir = await checkout(repo, commit);
  const files = await git(['ls-tree', '-r', '--name-only', 'HEAD'], dir);
  return files
    .split('\n')
    .filter((f) => /(^|\/)SKILL\.md$/.test(f))
    .map((f) => path.posix.dirname(f))
    .map((f) => (f === '.' ? '' : f))
    .filter((f) => isRepoPath(f) && !/(^|\/)(tests?|fixtures?|examples?|evals?|node_modules)(\/|$)/i.test(f));
}

/** Reads the few frontmatter fields we need. Handles quoted, folded and block text. */
export function parseFrontmatter(text) {
  const match = text.replace(/^\uFEFF/, '').match(/^---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/);
  if (!match) return { fields: {}, body: text };
  const fields = {};
  const lines = match[1].split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(/^([A-Za-z][\w-]*):[ \t]*(.*)$/);
    if (!m) continue;
    const parts = [m[2]];
    while (i + 1 < lines.length && (/^[ \t]+/.test(lines[i + 1]) || lines[i + 1] === '')) parts.push(lines[++i].trim());
    let value = parts.join(' ').trim().replace(/^[|>][+-]?\s*/, '').trim();
    const quoted = value.match(/^(["'])([\s\S]*)\1$/);
    if (quoted) value = quoted[1] === '"' ? quoted[2].replace(/\\"/g, '"') : quoted[2].replace(/''/g, "'");
    fields[m[1]] = value;
  }
  return { fields, body: text.replace(/^\uFEFF/, '').slice(match[0].length) };
}

async function walk(root, rel = '', out = []) {
  for (const entry of (await readdir(path.join(root, rel))).sort()) {
    if (entry === '.git') continue;
    const relPath = rel ? `${rel}/${entry}` : entry;
    const info = await lstat(path.join(root, relPath));
    // A link could pull a private file into the user's project.
    if (info.isSymbolicLink()) throw new SkillError(`contains a link (${relPath}), which could point outside the skill`);
    if (info.isDirectory()) await walk(root, relPath, out);
    else if (info.isFile()) out.push({ path: relPath, size: info.size });
    if (out.length > MAX_FILES) throw new SkillError(`has more than ${MAX_FILES} files`);
  }
  return out;
}

/** Reads a skill folder: its name, files, size in tokens and fingerprint. */
export async function readSkill(dir) {
  if (!existsSync(path.join(dir, 'SKILL.md'))) throw new SkillError(`no SKILL.md in ${path.basename(dir)}`);
  const files = await walk(dir);
  if (files.reduce((sum, f) => sum + f.size, 0) > MAX_BYTES) throw new SkillError('is larger than 5 MB');
  files.sort((a, b) => (a.path < b.path ? -1 : 1));
  const hash = createHash('sha256');
  for (const file of files) {
    file.data = await readFile(path.join(dir, file.path));
    hash.update(`${file.path}\0${file.data.length}\0`).update(file.data);
  }
  const text = files.find((f) => f.path === 'SKILL.md').data.toString('utf8');
  const { fields, body } = parseFrontmatter(text);
  const name = fields.name || path.basename(dir);
  if (!isSkillName(name)) throw new SkillError(`has an unusable name: ${JSON.stringify(name).slice(0, 80)}`);
  return {
    name,
    description: (fields.description || '').replace(/\s+/g, ' '),
    // Claude Code cannot preload these into an agent, so a crew cannot use them.
    preloadable: fields['disable-model-invocation'] !== 'true',
    license: fields.license || '',
    tokens: Math.ceil(text.length / 4),
    sha256: hash.digest('hex'),
    text,
    body,
    files,
    dir,
  };
}

/** Fetches one pinned skill and, when a fingerprint is known, insists on it. */
export async function fetchSkill({ repo, path: folder, commit, sha256 }) {
  const root = await checkout(repo, commit, [folder]);
  const label = `${repo}/${folder}`;
  let skill;
  try {
    skill = await readSkill(path.join(root, folder));
  } catch (error) {
    if (error instanceof SkillError) throw new SkillError(`${label} ${error.message}`);
    throw error;
  }
  if (sha256 && skill.sha256 !== sha256) {
    throw new SkillError(`${label} does not match its fingerprint. Clear ${cacheDir()} and try again. If it still fails, do not use it.`);
  }
  return { ...skill, repo, path: folder, commit };
}
