// Serves local git repos as if they were on GitHub, so tests need no network.
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

export function fakeGitHub(t) {
  const root = mkdtempSync(path.join(tmpdir(), 'crewdraft-test-'));
  const hub = path.join(root, 'hub');
  mkdirSync(hub);
  const env = {
    CREWDRAFT_CACHE: path.join(root, 'cache'),
    GIT_CONFIG_COUNT: '1',
    GIT_CONFIG_KEY_0: `url.${pathToFileURL(hub).href}/.insteadOf`,
    GIT_CONFIG_VALUE_0: 'https://github.com/',
  };
  const before = Object.fromEntries(Object.keys(env).map((k) => [k, process.env[k]]));
  Object.assign(process.env, env);
  t.after(() => {
    for (const [k, v] of Object.entries(before)) v === undefined ? delete process.env[k] : (process.env[k] = v);
    rmSync(root, { recursive: true, force: true });
  });

  return {
    root,
    env,
    /** files: { 'path/in/repo': 'text' } or { link: { to: 'target' } } */
    repo(name, files) {
      const dir = path.join(hub, `${name}.git`);
      mkdirSync(dir, { recursive: true });
      const git = (...args) =>
        execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', '-c', 'core.autocrlf=false', ...args], { cwd: dir, encoding: 'utf8' }).trim();
      git('init', '-q', '-b', 'main');
      git('config', 'uploadpack.allowFilter', 'true');
      git('config', 'uploadpack.allowAnySHA1InWant', 'true');
      for (const [file, content] of Object.entries(files)) {
        const full = path.join(dir, file);
        mkdirSync(path.dirname(full), { recursive: true });
        if (typeof content === 'object') symlinkSync(content.to, full);
        else writeFileSync(full, content);
      }
      git('add', '-A');
      git('commit', '-q', '-m', 'publish');
      return git('rev-parse', 'HEAD');
    },
  };
}

export const skillText = (name, description = `${name} help`, body = 'Do good work.') => `---\nname: ${name}\ndescription: ${description}\n---\n\n${body}\n`;
