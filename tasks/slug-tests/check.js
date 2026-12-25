// Breaks slug.js in small ways and counts how many the agent's tests notice.
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { runSandboxed } from '../../src/tryout/sandbox.js';

const BREAKS = [
  ['capital letters stay', '      .toLowerCase()\n', '', (s) => s.replace('[^a-z0-9]', '[^a-zA-Z0-9]')],
  ['accented letters are dropped', "      .normalize('NFKD')\n", ''],
  ['dashes pile up', '/[^a-z0-9]+/g', '/[^a-z0-9]/g'],
  ['dash left at the ends', "      .replace(/^-+|-+$/g, '')\n", ''],
  ['one character too long', '.slice(0, 50)', '.slice(0, 51)'],
  ['dash left after cutting', "      .slice(0, 50)\n      .replace(/-+$/g, '')", '      .slice(0, 50)'],
  ['empty titles stay empty', "|| 'untitled'", "|| ''"],
  ['numbers start at 1', 'let n = 2', 'let n = 1'],
  ['only tries one number', 'for (let n = 2; taken.includes(slug); n++) {', 'for (let n = 2; n === 2 && taken.includes(slug); n++) {'],
  ['number goes past the limit', 'base.slice(0, 50 - end.length)', 'base'],
  ['numbers on every slug', 'taken.includes(slug)', '(taken.includes(slug) || (n === 2 && taken.length > 0))'],
  ['accepts things that are not text', "if (typeof title !== 'string') throw new TypeError('title must be text');", 'title = String(title);'],
  ['throws the wrong kind of error', 'new TypeError', 'new Error'],
  ['underscores stay', '/[^a-z0-9]+/g', '/[^a-z0-9_]+/g'],
];

export default async function check({ dir }) {
  const original = await readFile(new URL('./starter/slug.js', import.meta.url), 'utf8').then((s) => s.replaceAll('\r\n', '\n'));
  const place = await mkdtemp(path.join(tmpdir(), 'crewdraft-slug-'));
  const run = async (name, code) => {
    const copy = path.join(place, name);
    await cp(dir, copy, { recursive: true, filter: (from) => !from.split(path.sep).includes('.claude') });
    await writeFile(path.join(copy, 'slug.js'), code);
    return runSandboxed(path.join(copy, 'slug.test.js'), [], { cwd: copy });
  };
  try {
    const hasTests = await readFile(path.join(dir, 'slug.test.js'), 'utf8').then((s) => /node:test/.test(s) && /makeSlug/.test(s), () => false);
    const good = hasTests && (await run('original', original)).ok;
    const checks = [{ name: 'tests pass on the working code', pass: good }];
    for (const [i, [name, from, to, extra]] of BREAKS.entries()) {
      const broken = (extra ?? ((s) => s))(original.replace(from, () => to));
      if (broken === original) throw new Error(`break "${name}" no longer matches slug.js`);
      // Tests that fail on good code would "catch" everything, so they get nothing.
      checks.push({ name: `notices when: ${name}`, pass: good && !(await run(`break-${i}`, broken)).ok });
    }
    return checks;
  } finally {
    await rm(place, { recursive: true, force: true });
  }
}
