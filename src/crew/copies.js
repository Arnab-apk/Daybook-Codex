// Gives a task its own copy of the project: a detached git worktree in the
// cache, made from the project as it is now. The worktree belongs to our hidden
// history folder, so your own git gets no branches, commits or worktrees.
//
// Bringing the work back compares three pictures: how the project was when the
// copy was made, how it is now, and the copy. What you changed since is kept.
import { createHash, randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { copyFile, cp, mkdir, mkdtemp, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { cacheDir } from '../skills.js';
import { JUNK } from './history.js';
import { Packages } from './packages.js';

const NONE = '000000';
const REPO = '160000'; // How git notes a repository inside another one.
const isFile = (mode) => mode === '100644' || mode === '100755';
// Everyone adds lines to this one, so both sides are kept.
const SHARED_NOTES = 'crew/decisions.md';
// What a crew and its harness read, also when your git ignores it.
const EXTRAS = ['crew', 'CLAUDE.md', 'CLAUDE.local.md', 'AGENTS.md', '.mcp.json', '.codex', '.claude/agents', '.claude/skills', '.claude/commands', '.claude/rules', '.claude/settings.json', '.claude/settings.local.json'];
const IDENTITY = { GIT_AUTHOR_NAME: 'CrewDraft', GIT_AUTHOR_EMAIL: 'crewdraft@localhost', GIT_COMMITTER_NAME: 'CrewDraft', GIT_COMMITTER_EMAIL: 'crewdraft@localhost' };
const START = '<<<<<<< ';
const END = '>>>>>>> ';

export class Copies {
  constructor(history) {
    const name = createHash('sha256').update(path.basename(history.place)).digest('hex').slice(0, 10);
    // Short on purpose: Windows has a limit for whole paths.
    Object.assign(this, { history, root: path.join(cacheDir(), 'work', name), line: Promise.resolve() });
    this.packages = new Packages(history.dir, this.root);
  }

  /** One at a time: two results must not be put into the project together. */
  queue(job) {
    const next = this.line.then(job);
    this.line = next.catch(() => {});
    return next;
  }

  /** The project as it is now. Throws when there is no picture of it. */
  async now() {
    const tree = await this.history.snapshot();
    if (!tree) throw new Error(this.history.problem ?? 'Git could not read the project.');
    return tree;
  }

  /** What is in a picture of the project, one line for each file. */
  async list(tree) {
    return (await this.history.git(['ls-tree', '-r', '-z', tree])).split('\0').filter(Boolean);
  }

  /**
   * A new copy, as { dir, git, index, base }. base is the picture it was made
   * from, and packages says whether they are 'here', 'none' or too 'many'.
   */
  async create(name, { signal } = {}) {
    const { history } = this;
    const base = await this.now();
    // Git only notes that it is there. The agent would find an empty folder.
    const list = await this.list(base);
    const inner = list.find((l) => l.startsWith(REPO));
    if (inner) throw new Error(`${inner.split('\t')[1]} has a git repository of its own, and those files cannot be copied. Press i to work without copies.`);
    const dir = path.join(this.root, `${String(name).replace(/[^\w-]/g, '')}-${randomBytes(3).toString('hex')}`);
    await mkdir(this.root, { recursive: true });
    try {
      return await this.make(name, { dir, base, list, signal });
    } catch (error) {
      await this.remove({ dir });
      throw error;
    }
  }

  async make(name, { dir, base, list, signal }) {
    const { history } = this;
    const git = await history.queue(async () => {
      const commit = (await history.git(['commit-tree', '-m', `CrewDraft: the project when ${name} began`, base], { env: IDENTITY, input: '' })).trim();
      await history.run(['--git-dir', history.place, '-c', 'advice.detachedHead=false', 'worktree', 'add', '--detach', '--quiet', dir, commit]);
      return (await history.run(['rev-parse', '--absolute-git-dir'], { cwd: dir })).trim();
    });
    for (const extra of EXTRAS) {
      const from = path.join(history.dir, extra);
      if (existsSync(from)) await cp(from, path.join(dir, extra), { recursive: true, force: false, verbatimSymlinks: true });
    }
    // A list of files of our own, so that nothing the agent does with git counts.
    const copy = { dir, git, index: path.join(history.place, `copy-${path.basename(dir)}`), base };
    await copyFile(path.join(git, 'index'), copy.index);
    copy.extras = await this.ignored(copy);
    copy.packages = await this.packages.fill(dir, list, { signal });
    return copy;
  }

  /**
   * An agent may have cloned or started a repository in the copy. Git would skip
   * all files in there, so that inner history is moved out of the way first.
   */
  async open(copy) {
    const found = [];
    const walk = async (dir) => {
      for (const e of await readdir(path.join(copy.dir, dir), { withFileTypes: true })) {
        const file = path.join(dir, e.name);
        if (e.name === '.git') {
          if (dir) found.push(file);
        } else if (e.isDirectory() && !JUNK.includes(`${e.name}/`)) await walk(file);
      }
    };
    await walk('');
    if (!found.length) return;
    const aside = `${copy.dir}.aside`;
    await mkdir(aside, { recursive: true });
    for (const file of found) await rename(path.join(copy.dir, file), path.join(aside, randomBytes(4).toString('hex')));
    copy.opened = [...(copy.opened ?? []), ...found.map((f) => path.dirname(f).replaceAll('\\', '/'))];
  }

  /** How the copy looks now. */
  async snapshot(copy) {
    if (!existsSync(copy.dir)) throw new Error('Its copy of the project is gone.');
    await this.open(copy);
    await this.history.git(['add', '--all', '.'], { at: copy });
    return (await this.history.git(['write-tree'], { at: copy })).trim();
  }

  /** Files that git ignores and that nobody made by running a build. They stay behind. */
  async ignored(copy) {
    const list = (await this.history.git(['ls-files', '--others', '--ignored', '--exclude-standard', '--directory', '-z'], { at: copy })).split('\0').filter(Boolean);
    return list.filter((f) => f !== 'crew/tasks.md' && !f.endsWith('.log') && !JUNK.includes(`${path.posix.basename(f)}/`) && path.posix.basename(f) !== '.DS_Store' && !copy.extras?.includes(f));
  }

  /** Every file that differs, as path -> { was, mode, sha }. */
  async raw(from, to) {
    const out = (await this.history.git(['diff-tree', '-r', '-z', '--no-renames', '--no-abbrev', from, to])).split('\0');
    const rows = new Map();
    for (let i = 0; i + 1 < out.length; i += 2) {
      const [was, mode, , sha] = out[i].slice(1).split(' ');
      rows.set(out[i + 1], { was, mode, sha });
    }
    return rows;
  }

  /** Puts two versions of one text file together. Null when they are not text. */
  async mergeFile(file, sides, titles) {
    const place = await mkdtemp(path.join(tmpdir(), 'crewdraft-merge-'));
    try {
      const names = await Promise.all(sides.map(async (sha, i) => {
        const name = path.join(place, String(i));
        await writeFile(name, sha ? await this.history.git(['cat-file', 'blob', sha], { raw: true }) : '');
        return name;
      }));
      const args = ['merge-file', '-p', '-q', ...(file === SHARED_NOTES ? ['--union'] : []), ...titles.flatMap((t) => ['-L', t]), ...names];
      let clashes = 0;
      const merged = await this.history.run(args, { cwd: place, raw: true }).catch((error) => {
        // The exit code is the number of clashes. A real error is negative.
        if (!(error.code > 0 && error.code < 128)) return null;
        clashes = error.code;
        return error.out;
      });
      if (!merged) return null;
      return { clashes, sha: (await this.history.git(['hash-object', '-w', '--stdin'], { input: merged })).trim() };
    } finally {
      await rm(place, { recursive: true, force: true, maxRetries: 3 });
    }
  }

  /**
   * What `theirs` changed since `base`, put on top of `ours`. Returns the new
   * picture and the files where both changed the same thing. With `mark` those
   * get <<<<<<< marks, or their side when marks make no sense.
   */
  async merge({ base, ours, theirs, titles = ['your project', 'before', 'this task'], mark = false }) {
    const [mine, other] = await Promise.all([this.raw(base, ours), this.raw(base, theirs)]);
    const edits = [];
    const clashes = [];
    const inTheWay = (file) => [...mine].some(([p, r]) => r.mode !== NONE && (p.startsWith(`${file}/`) || file.startsWith(`${p}/`)));
    for (const [file, t] of other) {
      const o = mine.get(file);
      if (!o) {
        if (t.mode !== NONE && inTheWay(file)) clashes.push(file);
        else edits.push([file, t]);
        continue;
      }
      if (o.sha === t.sha && o.mode === t.mode) continue;
      const text = isFile(o.mode) && isFile(t.mode) && (isFile(t.was) || t.was === NONE);
      const before = text && t.was !== NONE ? (await this.history.git(['rev-parse', `${base}:${file}`])).trim() : null;
      const merged = text ? await this.mergeFile(file, [o.sha, before, t.sha], titles) : null;
      if (merged && (!merged.clashes || mark)) edits.push([file, { mode: t.mode === t.was ? o.mode : t.mode, sha: merged.sha }]);
      else if (mark && t.mode !== NONE) edits.push([file, t]);
      if (!merged || merged.clashes) clashes.push(file);
    }
    if (!edits.length) return { tree: ours, clashes };
    return { tree: await this.write(ours, edits), clashes };
  }

  /** A picture made from another one, without touching any real file. */
  async write(tree, edits) {
    const index = path.join(this.history.place, `merge-${randomBytes(4).toString('hex')}`);
    const env = { GIT_INDEX_FILE: index };
    try {
      await this.history.git(['read-tree', tree], { env });
      // Removals first, so that a file can take the place of a folder.
      const lines = edits.sort(([, a], [, b]) => (b.mode === NONE) - (a.mode === NONE)).map(([file, { mode, sha }]) => (mode === NONE ? `0 ${'0'.repeat(sha.length)}\t${file}\0` : `${mode} ${sha}\t${file}\0`));
      await this.history.git(['update-index', '-z', '--index-info'], { env, input: lines.join('') });
      return (await this.history.git(['write-tree'], { env })).trim();
    } finally {
      await rm(index, { force: true });
    }
  }

  /** Files that still have marks in them from an earlier merge. */
  async unsolved(copy, tree) {
    const left = [];
    for (const file of copy.marks ?? []) {
      const text = await this.history.git(['cat-file', 'blob', `${tree}:${file}`]).catch(() => '');
      if (text.split('\n').some((l) => l.startsWith(START)) && text.split('\n').some((l) => l.startsWith(END))) left.push(file);
    }
    return left;
  }

  /**
   * Puts what changed in `from`..`to` into the project. Nothing is written when
   * there is a clash. A file you save while this runs makes it look again.
   */
  land(from, to) {
    return this.queue(async () => {
      for (let i = 0; ; i++) {
        const now = await this.now();
        const { tree, clashes } = await this.merge({ base: from, ours: now, theirs: to });
        if (clashes.length) return { clashes };
        try {
          await this.history.queue(() => this.history.apply(now, tree));
        } catch (error) {
          if (i < 3) continue;
          throw error;
        }
        return { clashes, from: now, to: tree, files: await this.history.files(now, tree) };
      }
    });
  }

  /** Brings a finished copy back into the project, or an earlier picture of it. */
  async bring(copy, tree) {
    const to = tree ?? (await this.snapshot(copy));
    const clashes = await this.unsolved(copy, to);
    if (clashes.length) return { clashes };
    const got = { ...(await this.land(copy.base, to)), left: await this.ignored(copy) };
    if (!got.clashes.length) await this.packages.keep(copy.dir, await this.list(copy.base), await this.list(to));
    return got;
  }

  /**
   * Brings what changed in the project into the copy. Returns the files that
   * need a decision. Only the copy is written to, and with clashes only when
   * they may be marked there.
   */
  async update(copy, { mark = false } = {}) {
    const [ours, theirs] = [await this.snapshot(copy), await this.now()];
    const { tree, clashes } = await this.merge({ base: copy.base, ours, theirs, titles: ['this task', 'before', 'the project now'], mark });
    if (clashes.length && !mark) return clashes;
    await this.history.apply(ours, tree, { at: copy });
    copy.base = theirs;
    copy.marks = [...new Set([...(copy.marks ?? []), ...clashes])];
    return [...new Set([...clashes, ...(await this.unsolved(copy, tree))])];
  }

  /** Everything the copy changed, as a change to look at later. Null when there is none. */
  async changes(copy) {
    const to = await this.snapshot(copy);
    const files = await this.history.files(copy.base, to);
    return files.length ? { from: copy.base, to, files } : null;
  }

  /** Removes a copy. False when something still holds on to it, such as a server on Windows. */
  async remove(copy) {
    // Only ever folders that we made.
    if (path.dirname(path.resolve(copy.dir)) !== path.resolve(this.root)) return true;
    try {
      await rm(copy.dir, { recursive: true, force: true, maxRetries: 3 });
      await rm(`${copy.dir}.aside`, { recursive: true, force: true, maxRetries: 3 });
      await rm(path.join(this.history.place, `copy-${path.basename(copy.dir)}`), { force: true });
    } catch {
      return false;
    }
    await this.history.queue(() => this.history.run(['--git-dir', this.history.place, 'worktree', 'prune'])).catch(() => {});
    return true;
  }
}
