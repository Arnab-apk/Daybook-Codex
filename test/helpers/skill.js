// A small skill as the league or a duel hands it over, with its files.
import { createHash } from 'node:crypto';

export function hashFiles(name) {
  const data = Buffer.from(`---\nname: ${name}\ndescription: Does things.\n---\n\nDo things.\n`);
  return { name, repo: 'someone/skills', path: `skills/${name}`, commit: 'a'.repeat(40), sha256: createHash('sha256').update(data).digest('hex'), need: 'api', files: { files: [{ path: 'SKILL.md', data }] } };
}
