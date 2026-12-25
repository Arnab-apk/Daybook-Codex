// Voice typing. CrewDraft never listens itself: it uses the dictation that is
// built into the computer, and the words arrive like typed text.
import { spawn } from 'node:child_process';
import path from 'node:path';

/** Presses Windows + H, which opens voice typing for the window you are in. */
export const WINDOWS_H = `$k = Add-Type -PassThru -Name Keys -Namespace CrewDraft -MemberDefinition '[DllImport("user32.dll")] public static extern void keybd_event(byte key, byte scan, uint flags, System.UIntPtr extra);'
$none = [System.UIntPtr]::Zero
$k::keybd_event(0x5B, 0, 0, $none)
$k::keybd_event(0x48, 0, 0, $none)
$k::keybd_event(0x48, 0, 2, $none)
$k::keybd_event(0x5B, 0, 2, $none)`;

const press = (env) => new Promise((resolve) => {
  const shell = path.win32.join(env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const child = spawn(shell, ['-NoProfile', '-NonInteractive', '-Command', WINDOWS_H], { windowsHide: true, stdio: 'ignore', timeout: 10_000 });
  child.on('error', () => resolve(false));
  child.on('exit', (code) => resolve(code === 0));
});

/** Starts dictation where that is possible. Resolves with what to do next. */
export async function startDictation({ platform = process.platform, env = process.env, run = press } = {}) {
  // The microphone is on the computer in front of you, not on this one.
  const away = env.SSH_CONNECTION || env.SSH_TTY || env.WSL_DISTRO_NAME;
  if (platform === 'win32' && !away) return (await run(env)) ? 'Speak now.' : 'Press Windows + H and speak.';
  if (env.WSL_DISTRO_NAME) return 'Press Windows + H and speak.';
  if (platform === 'darwin' && !away) return "Press your Mac's dictation key, often Fn twice, and speak.";
  return 'Start the dictation of your own computer and speak.';
}
