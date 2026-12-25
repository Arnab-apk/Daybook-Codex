// Installs what is missing: Claude Code, Codex or Git. Only after you press a key.
import { spawn, spawnSync } from 'node:child_process';
import { accessSync, constants, existsSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { HARNESSES } from './harness/index.js';
import { find, line } from './harness/process.js';

const canWrite = (dir) => {
  try {
    accessSync(dir, constants.W_OK);
    return true;
  } catch {
    return false;
  }
};

/**
 * Where npm should put a program. A Node.js from the system often keeps its
 * programs where only an administrator may write. Then your home folder is used.
 */
export function npmArgs(pack, { platform = process.platform, prefix, home = homedir(), writable = canWrite } = {}) {
  const args = ['install', '-g', '--no-fund', '--no-audit'];
  const folder = prefix && existsSync(path.join(prefix, 'lib')) ? path.join(prefix, 'lib') : prefix;
  if (platform !== 'win32' && folder && !writable(folder)) args.push('--prefix', path.join(home, '.local'));
  return [...args, pack];
}

/** The command that installs Git here, or null when we do not know one. */
export function gitCommand({ platform = process.platform, has = (name) => Boolean(find(name)), root = process.getuid?.() === 0 } = {}) {
  if (platform === 'win32') return has('winget') ? ['winget', 'install', '--id', 'Git.Git', '-e', '--source', 'winget'] : null;
  if (has('brew')) return ['brew', 'install', 'git'];
  if (platform === 'darwin') return ['xcode-select', '--install'];
  const [, ...command] = [['apt-get', 'apt-get', 'install', '-y', 'git'], ['dnf', 'dnf', 'install', '-y', 'git'], ['pacman', 'pacman', '-S', '--noconfirm', 'git'], ['zypper', 'zypper', 'install', '-y', 'git'], ['apk', 'apk', 'add', 'git']].find(([name]) => has(name)) ?? [];
  if (!command.length) return null;
  return root ? command : has('sudo') ? ['sudo', ...command] : null;
}

export const hasGit = () => Boolean(find('git'));

/** Runs a program in this terminal, which has to be lent first. Resolves with whether it worked. */
function show(name, args) {
  const program = find(name);
  if (!program) return Promise.resolve(false);
  console.log(`\n> ${name} ${args.join(' ')}\n`);
  return new Promise((resolve) => {
    const ignore = () => {};
    process.on('SIGINT', ignore);
    const child = spawn(...line(program, args), { shell: program.shell, stdio: 'inherit' });
    const end = (ok) => {
      process.off('SIGINT', ignore);
      resolve(ok);
    };
    child.on('error', () => end(false));
    child.on('close', (code) => end(code === 0));
  });
}

/** Keeps the last words of a failed install on screen until you have read them. */
function pause(text) {
  console.log(`\n${text}`);
  return new Promise((resolve) => {
    process.stdin.resume();
    process.stdin.once('data', () => {
      process.stdin.pause();
      resolve();
    });
  });
}

/** Installs Claude Code or Codex with npm. Resolves with a problem, or null. */
export async function installHarness(id) {
  const { title, pack, install, locate } = HARNESSES[id];
  const npm = find('npm');
  if (!npm) return `npm was not found. ${install}`;
  const asked = spawnSync(...line(npm, ['prefix', '-g']), { shell: npm.shell, encoding: 'utf8', windowsHide: true });
  if (!(await show('npm', npmArgs(pack, { prefix: asked.stdout?.trim() || undefined })))) {
    await pause('That did not work. Press Enter to go back.');
    return `${title} could not be installed. ${install}`;
  }
  return locate() ? null : `${title} is installed. Open a new terminal and start crewdraft again to use it.`;
}

/** Installs Git with what this computer uses for that. Resolves with a problem, or null. */
export async function installGit() {
  const command = gitCommand();
  if (!command) return 'Please install Git from https://git-scm.com';
  const [name, ...args] = command;
  if (!(await show(name, args))) {
    await pause('That did not work. Press Enter to go back.');
    return 'Git could not be installed. Get it at https://git-scm.com';
  }
  return hasGit() ? null : 'Finish the Git install, then open a new terminal and start crewdraft again.';
}
