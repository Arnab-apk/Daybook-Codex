// Brings installed packages into a task's own copy of the project, so that its
// agent does not have to install them again.
//
// They come from the project, or from the shelf: the packages of the last task
// that changed them. The project itself never gets those, so without the shelf
// every new task would start from nothing.
import { createHash, randomBytes } from 'node:crypto';
import { constants, existsSync } from 'node:fs';
import { copyFile, lstat, mkdir, readdir, readlink, realpath, rename, rm, stat, symlink } from 'node:fs/promises';
import path from 'node:path';

const FOLDER = 'node_modules';
// What decides which packages belong to a project.
const DECIDES = new Set(['package.json', 'package-lock.json', 'npm-shrinkwrap.json', 'yarn.lock', 'pnpm-lock.yaml', 'pnpm-workspace.yaml', 'bun.lock', 'bun.lockb', '.npmrc', '.yarnrc.yml']);
// Beyond this, installing again is not slower.
const MOST = 60_000;
const WITHIN = 20_000;
const AT_ONCE = 8;
const SHELF = 'shelf-';

const isFolder = (dir) => lstat(dir).then((s) => s.isDirectory(), () => false);
const real = (dir) => realpath(dir).catch(() => dir);

/** The way from base to file, or null when file is somewhere else. */
function inside(base, file) {
  const way = path.relative(base, file);
  return way === '..' || way.startsWith(`..${path.sep}`) || path.isAbsolute(way) ? null : way;
}

/** list: lines of `git ls-tree -r`. Null when there is no package.json. */
export function needs(list) {
  const rows = list.filter((l) => DECIDES.has(path.posix.basename(l.slice(l.indexOf('\t') + 1))));
  const places = rows.map((l) => l.slice(l.indexOf('\t') + 1)).filter((f) => path.posix.basename(f) === 'package.json').map((f) => path.posix.dirname(f));
  if (!places.length) return null;
  return { places, key: createHash('sha256').update(rows.join('\0')).digest('hex').slice(0, 12) };
}

export class Packages {
  /** root: the folder that holds the copies. */
  constructor(project, root, { most = MOST, within = WITHIN } = {}) {
    Object.assign(this, { project, root, most, within, using: new Map(), tooMany: new Set() });
  }

  /** The folders below dir that hold packages, as ways from there. Never a link to somewhere else. */
  async folders(dir, places) {
    const found = await Promise.all(places.map((p) => isFolder(path.join(dir, p, FOLDER))));
    return places.filter((_, i) => found[i]).map((p) => path.join(p, FOLDER));
  }

  /** Every shelf there is. Normally one. */
  async shelves() {
    return (await readdir(this.root).catch(() => [])).filter((n) => n.startsWith(SHELF)).map((n) => path.join(this.root, n));
  }

  /** Where the packages for a new copy come from: the same ones, then your own, then the last ones we have. */
  async source({ places, key }) {
    const shelves = await this.shelves();
    const same = path.join(this.root, SHELF + key);
    for (const dir of [...(shelves.includes(same) ? [same] : []), this.project, ...shelves]) {
      const folders = await this.folders(dir, places);
      if (folders.length) return { dir, folders };
    }
    return null;
  }

  /** Copies packages to dir. Says 'here', 'none', or 'many' when it takes too long. Never leaves half of them. */
  async fill(dir, list, { signal } = {}) {
    const need = needs(list);
    const from = need && (await this.source(need));
    if (!from) return 'none';
    if (this.tooMany.has(from.dir)) return 'none';
    this.using.set(from.dir, (this.using.get(from.dir) ?? 0) + 1);
    const work = { until: Date.now() + this.within, left: this.most, signal };
    const made = [];
    try {
      for (const folder of from.folders) {
        // The project's folder may have gone from the copy, or be a file there.
        if (!(await isFolder(path.dirname(path.join(dir, folder)))) || existsSync(path.join(dir, folder))) continue;
        made.push(folder);
        await this.copy(from.dir, dir, folder, work);
      }
      return made.length ? 'here' : 'none';
    } catch (error) {
      await this.aside(dir, made);
      if (signal?.aborted || !error.tooMany) return 'none';
      this.tooMany.add(from.dir);
      return 'many';
    } finally {
      this.using.set(from.dir, this.using.get(from.dir) - 1);
    }
  }

  /** Half a package is worse than none. Moving is quick, and this place is removed with the copy. */
  async aside(dir, folders) {
    const place = `${dir}.aside`;
    await mkdir(place, { recursive: true });
    for (const folder of folders) {
      const full = path.join(dir, folder);
      if (!existsSync(full)) continue;
      await rename(full, path.join(place, randomBytes(4).toString('hex'))).catch(() => rm(full, { recursive: true, force: true, maxRetries: 3 }));
    }
  }

  /** Real copies, never links to the same file, because an agent may edit a package. */
  async copy(source, dest, folder, work) {
    const check = () => {
      work.signal?.throwIfAborted();
      if (work.left < 0 || Date.now() > work.until) throw Object.assign(new Error('Too many packages'), { tooMany: true });
    };
    const things = [];
    const folders = [folder];
    // Counted before anything is written.
    for (const at of folders) {
      check();
      const list = await readdir(path.join(source, at), { withFileTypes: true });
      work.left -= list.length;
      for (const e of list) {
        const file = path.join(at, e.name);
        if (e.isDirectory()) folders.push(file);
        else if (e.isSymbolicLink()) things.push([file, true]);
        else if (e.isFile()) things.push([file, false]);
      }
    }
    check();
    for (const at of folders) await mkdir(path.join(dest, at), { recursive: true });
    const roots = { source, project: [this.project, await real(this.project)], work: [this.root, await real(this.root)] };
    let next = 0;
    const worker = async () => {
      while (next < things.length) {
        check();
        const [file, link] = things[next++];
        if (link) await this.link(roots, dest, file);
        else await copyFile(path.join(source, file), path.join(dest, file), constants.COPYFILE_FICLONE);
      }
    };
    // All of them, so that nothing still writes after we gave up.
    const failed = (await Promise.allSettled(Array.from({ length: AT_ONCE }, worker))).find((r) => r.status === 'rejected');
    if (failed) throw failed.reason;
  }

  /** A link must not lead from the copy back into the project, or into a copy that is gone. */
  async link({ source, project, work }, dest, file) {
    const from = path.join(source, file);
    let target = await readlink(from);
    if (path.isAbsolute(target)) {
      // Packages on the shelf were in a copy once, and their links name that one.
      const once = work.map((base) => inside(base, target)).find(Boolean)?.split(path.sep).slice(1).join(path.sep);
      const way = once ?? project.map((base) => inside(base, target)).find((w) => w !== null);
      if (way !== undefined) target = path.join(dest, way);
    } else if (inside(source, path.resolve(path.dirname(from), target)) === null) target = path.resolve(path.dirname(from), target);
    // Only Windows needs to know the kind, and there it is nearly always a junction.
    const kind = process.platform === 'win32' && !(await stat(from).then((s) => s.isFile(), () => false)) ? 'junction' : null;
    await symlink(target, path.join(dest, file), kind);
  }

  /**
   * Puts the packages of finished work on the shelf. They are moved, so it costs
   * nothing. before and after are what the task began and ended with.
   */
  async keep(dir, before, after) {
    const need = needs(after);
    if (!need) return false;
    const place = path.join(this.root, SHELF + need.key);
    if (existsSync(place)) return false;
    // It used what you installed, so that is still right.
    if (needs(before)?.key === need.key && (await this.folders(this.project, need.places)).length) return false;
    const folders = await this.folders(dir, need.places);
    if (!folders.length) return false;
    const old = await this.shelves();
    const box = path.join(`${dir}.aside`, 'shelf');
    try {
      for (const folder of folders) {
        await mkdir(path.dirname(path.join(box, folder)), { recursive: true });
        await rename(path.join(dir, folder), path.join(box, folder));
      }
      await rename(box, place);
    } catch {
      return false; // Something still uses them. The next task installs its own.
    }
    for (const shelf of old) if (!this.using.get(shelf)) await rm(shelf, { recursive: true, force: true, maxRetries: 3 }).catch(() => {});
    return true;
  }
}
