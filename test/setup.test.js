import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { HARNESSES } from '../src/harness/index.js';
import { gitCommand, npmArgs } from '../src/setup.js';

const on = (platform, programs, root = false) => gitCommand({ platform, has: (name) => programs.includes(name), root })?.join(' ') ?? null;

test('Git is installed the way each system does it, and never by guessing', () => {
  assert.equal(on('win32', ['winget']), 'winget install --id Git.Git -e --source winget');
  assert.equal(on('win32', []), null);
  assert.equal(on('darwin', ['brew']), 'brew install git');
  assert.equal(on('darwin', []), 'xcode-select --install');
  assert.equal(on('linux', ['apt-get', 'sudo']), 'sudo apt-get install -y git');
  assert.equal(on('linux', ['dnf'], true), 'dnf install -y git');
  assert.equal(on('linux', ['pacman']), null, 'no way to become administrator');
  assert.equal(on('linux', []), null);
});

test('npm uses your home folder when the usual place is closed', () => {
  const open = { platform: 'linux', prefix: '/usr', home: '/home/me', writable: () => true };
  assert.deepEqual(npmArgs('x', open), ['install', '-g', '--no-fund', '--no-audit', 'x']);
  assert.deepEqual(npmArgs('x', { ...open, writable: () => false }).slice(-3), ['--prefix', path.join('/home/me', '.local'), 'x']);
  assert.ok(!npmArgs('x', { ...open, platform: 'win32', writable: () => false }).includes('--prefix'));
});

test('what gets installed is the real thing', () => {
  assert.deepEqual(Object.values(HARNESSES).map((h) => h.pack), ['@anthropic-ai/claude-code', '@openai/codex', 'opencode-ai']);
});
