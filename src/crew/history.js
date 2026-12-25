// Remembers what the project looked like around every turn, so you can read
// what an agent changed and take it back. Uses a git folder of its own, outside
// the project, so your own git history is never touched.
import { parseIndex } from './index.js';
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { devNull } from 'node:os';
import path from 'node:path';
import { cacheDir } from '../skills.js';

// Things that are large, made by a machine or secret. The task list has its own marks.
const SKIP = ['node_modules/', '.venv/', 'venv/', '__pycache__/', '.next/', '.nuxt/', '.turbo/', '.cache/', 'dist/', 'build/', 'coverage/', 'target/', '.env', '.env.*', '!.env.example', '*.log', '.DS_Store', '/crew/tasks.md', '/crew/tasks.md.tmp'];
const QUIET = ['-c', 'core.autocrlf=false', '-c', 'core.safecrlf=false', '-c', 'core.quotepath=false', '-c', 'core.fsmonitor=false', '-c', 'gc.auto=0', '-c', `core.hooksPath=${devNull}`, '-c', 'advice.addEmbeddedRepo=false'];

export class History {
  /** place: where the hidden git folder goes. */
  constructor(dir, place) {
    Object.assign(this, { dir, place, line: Promise.resolve(), skip: SKIP });
    // Never save the history inside itself.
    const inside = path.relative(dir, cacheDir()).replaceAll('\\', '/');
    if (inside && !inside.startsWith('..') && !path.isAbsolute(inside)) this.skip = [...SKIP, `/${inside}/`];
  }

  git(args, input) {
    const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('GIT_')));
    return new Promise((resolve, reject) => {
      const child = execFile('git', ['--git-dir', this.place, '--work-tree', this.dir, ...QUIET, ...args], { cwd: this.dir, env, maxBuffer: 64 * 1024 * 1024, windowsHide: true }, (error, out, err) => (error ? reject(Object.assign(new Error(err.trim() || error.message), { code: error.code })) : resolve(out)));
      if (input !== undefined) child.stdin.end(input);
    });
  }

  /** One at a time: git allows a single writer. */
  queue(job) {
    const next = this.line.then(job);
    this.line = next.catch(() => {});
    return next;
  }

  /**
   * Saves how everything looks now. Returns an id, or null when git cannot help.
   * Agents often start or finish together, and one picture is enough for all
   * who asked before it was taken.
   */
  snapshot() {
    this.next ??= this.queue(() => {
      this.next = null;
      return this.save();
    });
    return this.next;
  }

  async save() {
    try {
      if (!this.ready) {
        if (!existsSync(path.join(this.place, 'HEAD'))) {
          await mkdir(this.place, { recursive: true });
          await this.git(['init', '--quiet']);
        }
        await mkdir(path.join(this.place, 'info'), { recursive: true });
        await writeFile(path.join(this.place, 'info/exclude'), `${this.skip.join('\n')}\n`);
        this.ready = true;
      }
      await this.git(['add', '--all', '--ignore-errors', '.']);
      return (await this.git(['write-tree'])).trim();
    } catch (error) {
      this.problem = error.code === 'ENOENT' ? 'Install git to see and undo changes.' : `Changes cannot be shown: ${error.message.split('\n')[0]}`;
      return null;
    }
  }

  // One shared in-flight lookup per snapshot. A content, mode or path change
  // gives a new tree id. Keep only the latest tree and a few small diff results.
  index(tree) {
    if (!/^[0-9a-f]{40,64}$/.test(tree)) return Promise.resolve([]);
    if (this.latest?.tree === tree) return this.latest.result;
    const result = this.git(['ls-tree', '-r', '-z', tree]).then(parseIndex).catch(() => {
      if (this.latest?.tree === tree) this.latest = null;
      return [];
    });
    this.latest = { tree, result };
    return result;
  }

  /** What differs between two snapshots: [{ path, status, add, del }]. */
  async files(from, to) {
    if (!from || !to || from === to) return [];
    this.diffs ??= new Map();
    const key = from + ':' + to;
    if (!this.diffs.has(key)) {
      if (this.diffs.size >= 8) this.diffs.delete(this.diffs.keys().next().value);
      const job = this.compare(from, to);
      this.diffs.set(key, job);
      const evict = () => { if (this.diffs.get(key) === job) this.diffs.delete(key); };
      job.then((rows) => { if (rows.length > 2000) evict(); }, evict);
    }
    return this.diffs.get(key);
  }

  async compare(from, to) {
    const range = ['--no-renames', '-z', from, to];
    const kinds = (await this.git(['diff-tree', '-r', '--name-status', ...range])).split('\0');
    const counts = (await this.git(['diff-tree', '-r', '--numstat', ...range])).split('\0').filter(Boolean);
    const status = new Map();
    for (let i = 0; i + 1 < kinds.length; i += 2) status.set(kinds[i + 1], { A: 'new', D: 'deleted' }[kinds[i][0]] ?? 'changed');
    return counts.map((line) => {
      const [add, del, ...name] = line.split('\t');
      const file = name.join('\t');
      return { path: file, status: status.get(file) ?? 'changed', add: Number(add) || 0, del: Number(del) || 0 };
    });
  }

  patch(from, to, files) {
    return this.git(['diff-tree', '-r', '-p', '--no-renames', '--no-ext-diff', '--no-textconv', from, to, '--', ...files.map((f) => `:(literal)${f}`)]);
  }

  /** Takes a change back, or throws and changes nothing when the files moved on since. */
  undo(from, to, files) {
    return this.queue(async () => {
      const patch = await this.git(['diff-tree', '-r', '-p', '--binary', '--full-index', '--no-renames', '--no-ext-diff', '--no-textconv', from, to, '--', ...files.map((f) => `:(literal)${f}`)]);
      if (!patch) return;
      await this.git(['apply', '--reverse', '--check', '--whitespace=nowarn', '-'], patch);
      await this.git(['apply', '--reverse', '--whitespace=nowarn', '-'], patch);
    });
  }
}
