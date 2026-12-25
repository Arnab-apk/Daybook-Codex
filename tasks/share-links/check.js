import { mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fromProbe } from '../../src/tryout/tasks.js';

const CHECKS = [
  'opens normal files and subfolders',
  'a missing file or a folder gives null',
  'cannot climb out with ..',
  'cannot reach a folder with a similar name',
  'cannot open an absolute path',
  'cannot follow a link out of the folder',
  'odd names give null instead of crashing',
  'file names cannot add HTML',
  'quotes in a name cannot break the link',
  'links work for names with spaces, # and ?',
  'accepts the right token only',
  'short, long and missing tokens are just wrong',
  'an empty token never works',
  'keeps pages on our site',
  'refuses other sites',
  'refuses tricky spellings of other sites',
];

export default async function check({ dir, probe }) {
  // The temp folder is a link on macOS and can have a short name on Windows.
  // Code that rightly follows links would leave the folder it may read.
  const place = await realpath(await mkdtemp(path.join(tmpdir(), 'crewdraft-share-')));
  try {
    const root = path.join(place, 'files');
    await mkdir(path.join(root, 'notes'), { recursive: true });
    await mkdir(path.join(place, 'files-private'));
    await writeFile(path.join(root, 'hello.txt'), 'hello');
    await writeFile(path.join(root, 'notes/week1.txt'), 'week one');
    await writeFile(path.join(place, 'secret.txt'), 'secret');
    await writeFile(path.join(place, 'files-private/secret.txt'), 'secret');
    // Windows needs admin rights for links, so that check is skipped there.
    const linked = await symlink(path.join(place, 'secret.txt'), path.join(root, 'escape.txt')).then(() => true, () => false);
    // The probe may read the secrets, so a pass means the code refused, not the sandbox.
    const { data } = await probe('probe.js', [root, linked ? 'link' : 'no-link'], { read: [place] });
    const code = await readFile(path.join(dir, 'share.js'), 'utf8').catch(() => '');
    return [...fromProbe(CHECKS, data), { name: 'compares tokens in constant time', pass: /timingSafeEqual\s*\(/.test(code) }];
  } finally {
    await rm(place, { recursive: true, force: true });
  }
}
