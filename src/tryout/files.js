// The five file tools an agent gets in a tryout, for harnesses that let us
// bring our own. The same five Claude Code gets there: read, write, edit, find
// and search, in one folder. No shell and no network, because there is no tool
// for it.
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

const MOST = 200_000; // Characters in one answer.
const BIGGEST = 1_000_000; // Characters in one file.
const LISTED = 500;
const DEEP = 20;

const S = (description) => ({ type: 'string', description });
const spec = (name, description, properties, required) => ({ type: 'function', name, description, inputSchema: { type: 'object', properties, required, additionalProperties: false } });

export const TOOLS = [
  spec('Read', 'Reads a text file in the project folder.', { path: S('Path inside the project folder'), offset: { type: 'integer', description: 'First line to read, from 1' }, limit: { type: 'integer', description: 'How many lines to read' } }, ['path']),
  spec('Write', 'Writes a whole text file in the project folder. Makes missing folders and replaces a file that is there.', { path: S('Path inside the project folder'), content: S('The whole new content') }, ['path', 'content']),
  spec('Edit', 'Replaces text in a file. old_string must be in the file exactly once, unless replace_all is true.', { path: S('Path inside the project folder'), old_string: S('The exact text to replace'), new_string: S('What to put there'), replace_all: { type: 'boolean' } }, ['path', 'old_string', 'new_string']),
  spec('Glob', 'Lists files by name, like **/*.js.', { pattern: S('A pattern with *, ** and ?') }, ['pattern']),
  spec('Grep', 'Finds lines that match a regular expression in the files of the project folder.', { pattern: S('A JavaScript regular expression'), path: S('Only in this file or folder'), ignore_case: { type: 'boolean' } }, ['pattern']),
];
export const NAMES = TOOLS.map((t) => t.name);

/** `**` is any folders, `*` is anything but a slash. */
export function globToRegExp(pattern) {
  let out = '';
  for (let i = 0; i < pattern.length; i++) {
    const c = pattern[i];
    if (c === '*' && pattern[i + 1] === '*') {
      i++;
      if (pattern[i + 1] === '/') {
        i++;
        out += '(?:[^/]+/)*';
      } else out += '.*';
    } else if (c === '*') out += '[^/]*';
    else if (c === '?') out += '[^/]';
    else if (c === '{' && pattern.indexOf('}', i) > 0) {
      const end = pattern.indexOf('}', i);
      out += `(?:${pattern.slice(i + 1, end).split(',').map((p) => p.replace(/[^\w-]/g, '\\$&')).join('|')})`;
      i = end;
    } else out += c.replace(/[^\w]/g, '\\$&');
  }
  return new RegExp(`^${out}$`, 'u');
}

/** Tools for one folder. call() answers { ok, text } and never throws. */
export function toolbox(folder) {
  const root = realpathSync(folder);
  const inside = (full) => full === root || full.startsWith(root + path.sep);

  /** The real place of a path, or an error when it is outside the folder. */
  function find(given) {
    if (typeof given !== 'string' || !given || given.length > 1000 || given.includes('\0')) throw new Error('Give a path inside the project folder.');
    const full = path.resolve(root, given);
    const name = path.relative(root, full);
    // On Windows a colon names a hidden stream, and some names are devices.
    if (!inside(full) || (process.platform === 'win32' && (name.includes(':') || /(^|\\)(con|prn|aux|nul|com\d|lpt\d)(\.[^\\]*)?$/i.test(name)))) throw new Error(`${given} is outside the project folder.`);
    // A link on the way could lead out. Look at the nearest part that exists.
    let there = full;
    while (!existsSync(there)) {
      if (lstatSync(there, { throwIfNoEntry: false })) throw new Error(`${given} is a broken link.`);
      there = path.dirname(there);
    }
    if (!inside(realpathSync(there))) throw new Error(`${given} is outside the project folder.`);
    return full;
  }
  const read = (given) => {
    const full = find(given);
    const info = statSync(full, { throwIfNoEntry: false });
    if (!info) throw new Error(`${given} does not exist.`);
    if (!info.isFile()) throw new Error(`${given} is not a file.`);
    if (info.size > BIGGEST * 4) throw new Error(`${given} is too large.`);
    return readFileSync(full, 'utf8');
  };
  const write = (given, text) => {
    if (typeof text !== 'string' || text.length > BIGGEST) throw new Error('The content must be text of at most 1 MB.');
    const full = find(given);
    if (full === root) throw new Error('Give the path of a file.');
    mkdirSync(path.dirname(full), { recursive: true });
    writeFileSync(full, text);
  };
  function list(from = root) {
    const files = [];
    const walk = (dir, deep) => {
      for (const e of readdirSync(dir, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
        const full = path.join(dir, e.name);
        if (e.isDirectory() && deep < DEEP) walk(full, deep + 1);
        else if (e.isFile()) files.push(path.relative(root, full).replaceAll('\\', '/'));
      }
    };
    if (statSync(from, { throwIfNoEntry: false })?.isFile()) return [path.relative(root, from).replaceAll('\\', '/')];
    if (existsSync(from)) walk(from, 0);
    return files;
  }

  const run = {
    Read({ path: file, offset = 1, limit = Infinity }) {
      const text = read(file);
      const lines = text.split('\n');
      const from = Math.max(1, Number(offset) || 1);
      const part = from === 1 && limit >= lines.length ? text : lines.slice(from - 1, from - 1 + limit).join('\n');
      return part.length > MOST ? `${part.slice(0, MOST)}\n[Cut here. Use offset and limit to read more.]` : part || '[Empty]';
    },
    Write({ path: file, content }) {
      write(file, content);
      return `Wrote ${file}.`;
    },
    Edit({ path: file, old_string: before, new_string: after, replace_all: all = false }) {
      const text = read(file);
      if (typeof before !== 'string' || !before || typeof after !== 'string') throw new Error('Give old_string and new_string.');
      const times = text.split(before).length - 1;
      if (!times) throw new Error(`old_string is not in ${file}. Read the file and copy the text exactly.`);
      if (times > 1 && !all) throw new Error(`old_string is ${times} times in ${file}. Add more lines around it, or use replace_all.`);
      write(file, all ? text.split(before).join(after) : text.replace(before, () => after));
      return `Edited ${file}.`;
    },
    Glob({ pattern }) {
      if (typeof pattern !== 'string' || pattern.length > 300) throw new Error('Give a pattern like **/*.js.');
      const match = globToRegExp(pattern.replace(/^\.\//, ''));
      const found = list().filter((f) => match.test(f));
      return found.length ? found.slice(0, LISTED).join('\n') + (found.length > LISTED ? `\n[${found.length - LISTED} more]` : '') : 'No files found.';
    },
    Grep({ pattern, path: where = '.', ignore_case: any = false }) {
      if (typeof pattern !== 'string' || pattern.length > 500) throw new Error('Give a shorter pattern.');
      new RegExp(pattern, 'u'); // Tells what is wrong with it.
      const files = list(find(where)).map((f) => [f, readFileSync(path.join(root, f), 'utf8').slice(0, BIGGEST)]).filter(([, t]) => !t.includes('\0'));
      // Some patterns take forever, and that must not stop everything else.
      const code = `const re = new RegExp(pattern, flags); const out = [];
        for (const [f, t] of JSON.parse(files)) t.split('\\n').forEach((l, i) => { if (out.length < ${LISTED} && re.test(l)) out.push(f + ':' + (i + 1) + ': ' + l.slice(0, 300)); }); out.join('\\n')`;
      let found;
      try {
        found = vm.runInNewContext(code, { pattern, flags: any ? 'iu' : 'u', files: JSON.stringify(files) }, { timeout: 2000 });
      } catch (error) {
        throw new Error(/timed out/.test(error.message) ? 'That pattern takes too long. Use a simpler one.' : error.message);
      }
      return found || 'Nothing found.';
    },
  };

  return {
    call(name, args) {
      try {
        if (!Object.hasOwn(run, name)) return { ok: false, text: `There is no tool called ${String(name).slice(0, 60)}. You have ${NAMES.join(', ')}.` };
        return { ok: true, text: String(run[name](args && typeof args === 'object' ? args : {})) };
      } catch (error) {
        // Never show where the folder really is.
        return { ok: false, text: error.message.replaceAll(root, '.').slice(0, 500) };
      }
    },
  };
}
