// Opens an agent's own Claude Code session, full screen, in this terminal.
import { spawn } from 'node:child_process';
import { findClaude } from '../tryout/agent.js';

/** Resolves with an error message, or null when all went well. */
export function startSession(dir, agent) {
  const { file, before, shell } = findClaude();
  const args = [...before, '--resume', agent.session, ...(agent.id === 'lead' ? [] : ['--agent', `crew-${agent.id}`])];
  return new Promise((resolve) => {
    // Ctrl+C belongs to Claude Code while it is open, not to us.
    const ignore = () => {};
    process.on('SIGINT', ignore);
    const child = spawn(file, args, { cwd: dir, shell, stdio: 'inherit' });
    const end = (message) => {
      process.off('SIGINT', ignore);
      resolve(message);
    };
    child.on('error', (error) => end(error.code === 'ENOENT' ? 'Claude Code is not installed.' : error.message));
    child.on('close', () => end(null));
  });
}
