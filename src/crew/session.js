// Lends this terminal to Claude Code or Codex: to open an agent's own session,
// or to sign in.
import { spawn } from 'node:child_process';
import { HARNESSES } from '../harness/index.js';
import { line } from '../harness/process.js';

/** Resolves with an error message, or null when all went well. */
function lend(harness, args, { cwd, failed = null } = {}) {
  const { title, install, locate } = HARNESSES[harness];
  const program = locate();
  if (!program) return Promise.resolve(`${title} is not installed. ${install}`);
  return new Promise((resolve) => {
    // Ctrl+C belongs to the other program while it is open, not to us.
    const ignore = () => {};
    process.on('SIGINT', ignore);
    const child = spawn(...line(program, args), { cwd, shell: program.shell, stdio: 'inherit' });
    const end = (message) => {
      process.off('SIGINT', ignore);
      resolve(message);
    };
    child.on('error', (error) => end(error.code === 'ENOENT' ? `${title} is not installed.` : error.message));
    child.on('close', (code) => end(code === 0 ? null : failed));
  });
}

export const openSession = (dir, agent) => lend(agent.harness, HARNESSES[agent.harness].sessionArgs(agent), { cwd: dir });
export const signIn = (harness) => lend(harness, HARNESSES[harness].loginArgs, { failed: `The sign-in did not finish. Press Enter to try again, or run this yourself: ${harness} ${HARNESSES[harness].loginArgs.join(' ')}` });
