import { test } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { fetchSkill, isRepo, isRepoPath, latestCommit, listSkillFolders, parseFrontmatter } from '../src/skills.js';
import { fakeGitHub, skillText } from './helpers/fake-github.js';

test('reads quoted, folded and multi-line descriptions', () => {
  assert.equal(parseFrontmatter('---\nname: a\ndescription: "Use when: \\"x\\""\n---\nhi').fields.description, 'Use when: "x"');
  assert.equal(parseFrontmatter("---\ndescription: 'it''s'\n---\n").fields.description, "it's");
  assert.equal(parseFrontmatter('---\ndescription: >-\n  one\n  two\nname: b\n---\n').fields.description, 'one two');
  assert.equal(parseFrontmatter('---\r\nname: c\r\n---\r\nbody').body, 'body');
});

test('refuses names and folders that could escape', () => {
  for (const bad of ['a', 'a/b/c', '../x', '-x/y', 'a/..', 'https://github.com/a/b', 'a/b --upload-pack=x']) assert.equal(isRepo(bad), false, bad);
  for (const bad of ['../x', 'a/../b', '/etc', 'a//b', '-x', 'a/.git/hooks', 'a b']) assert.equal(isRepoPath(bad), false, bad);
  assert.ok(isRepo('vercel-labs/agent-skills'));
  assert.ok(isRepoPath('skills/frontend-design'));
});

test('fetches a pinned skill and spots any change', async (t) => {
  const hub = fakeGitHub(t);
  const commit = hub.repo('acme/kit', { 'skills/one/SKILL.md': skillText('one'), 'skills/one/ref/a.md': 'more', 'skills/two/SKILL.md': skillText('two') });
  assert.equal(await latestCommit('acme/kit'), commit);

  const source = { repo: 'acme/kit', path: 'skills/one', commit };
  const skill = await fetchSkill(source);
  assert.equal(skill.name, 'one');
  assert.deepEqual(skill.files.map((f) => f.path), ['SKILL.md', 'ref/a.md']);
  assert.equal((await fetchSkill({ ...source, sha256: skill.sha256 })).sha256, skill.sha256);

  writeFileSync(path.join(skill.dir, 'ref/a.md'), 'tampered');
  await assert.rejects(fetchSkill({ ...source, sha256: skill.sha256 }), /does not match its fingerprint/);
});

test('many folders of one repo can be fetched at the same time', async (t) => {
  const hub = fakeGitHub(t);
  const commit = hub.repo('acme/kit', Object.fromEntries([...'abcdef'].map((n) => [`${n}/SKILL.md`, skillText(n)])));
  const got = await Promise.all([...'abcdef'].map((p) => fetchSkill({ repo: 'acme/kit', path: p, commit })));
  assert.deepEqual(got.map((s) => s.name), [...'abcdef']);
});

test('lists skills but not test fixtures', async (t) => {
  const hub = fakeGitHub(t);
  const commit = hub.repo('acme/kit', { 'skills/a/SKILL.md': skillText('a'), 'tests/x/SKILL.md': skillText('x'), 'README.md': 'hi' });
  assert.deepEqual(await listSkillFolders('acme/kit', commit), ['skills/a']);
});

test('refuses links, bad names and unpinned commits', { skip: process.platform === 'win32' && 'links need admin rights on Windows' }, async (t) => {
  const hub = fakeGitHub(t);
  const commit = hub.repo('acme/kit', { 'l/SKILL.md': skillText('l'), 'l/secret': { to: '/etc/hostname' }, 'n/SKILL.md': skillText('../../evil') });
  await assert.rejects(fetchSkill({ repo: 'acme/kit', path: 'l', commit }), /contains a link/);
  await assert.rejects(fetchSkill({ repo: 'acme/kit', path: 'n', commit }), /unusable name/);
  await assert.rejects(fetchSkill({ repo: 'acme/kit', path: 'l', commit: 'main' }), /full commit id/);
});
