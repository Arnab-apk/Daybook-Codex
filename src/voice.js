// Talking with the crew. CrewDraft never records you: the dictation that is
// built into your computer writes down your words, and we only read how loud
// the microphone is, for the bars. Agents answer with the crew's voice when you
// downloaded it, and with the computer's own voice otherwise. Both work on this
// computer, so it costs nothing and nothing is sent anywhere by us.
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { find } from './harness/process.js';
import { CrewVoice } from './speech/crew.js';
import { powershell } from './speech/player.js';
import { loud } from './speech/sound.js';

/** Presses Windows + H, which opens voice typing for the window you are in. */
export const WINDOWS_H = `$k = Add-Type -PassThru -Name Keys -Namespace CrewDraft -MemberDefinition '[DllImport("user32.dll")] public static extern void keybd_event(byte key, byte scan, uint flags, System.UIntPtr extra);'
$none = [System.UIntPtr]::Zero
$k::keybd_event(0x5B, 0, 0, $none)
$k::keybd_event(0x48, 0, 0, $none)
$k::keybd_event(0x48, 0, 2, $none)
$k::keybd_event(0x5B, 0, 2, $none)
`;

/**
 * Prints how loud the usual microphone is, 0 to 1000, twenty times a second.
 * Windows keeps that number for its own volume bars. No sound is read. It ends
 * when CrewDraft closes the pipe, or after ten minutes.
 */
export const WINDOWS_EAR = `Add-Type -TypeDefinition @'
using System; using System.Runtime.InteropServices;
namespace CrewDraft {
  [ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")] class Devices { }
  [ComImport, Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IDevices { [PreserveSig] int Skip(); [PreserveSig] int GetDefault(int flow, int role, out IDevice device); }
  [ComImport, Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IDevice { [PreserveSig] int Activate(ref Guid id, int context, IntPtr with, [MarshalAs(UnmanagedType.IUnknown)] out object made); }
  [ComImport, Guid("C02216F6-8C67-4B5B-9D00-D008E73E0064"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IMeter { [PreserveSig] int GetPeak(out float peak); }
  public static class Ear {
    static IMeter meter;
    public static bool Open() {
      IDevice device; object made; Guid id = typeof(IMeter).GUID;
      if (((IDevices)(object)new Devices()).GetDefault(1, 0, out device) != 0) return false;
      if (device.Activate(ref id, 23, IntPtr.Zero, out made) != 0) return false;
      meter = (IMeter)made; return true;
    }
    public static int Level() { float peak; return meter.GetPeak(out peak) == 0 ? (int)(peak * 1000) : 0; }
  }
}
'@
if (-not [CrewDraft.Ear]::Open()) { [Console]::Out.WriteLine('none'); exit }
$end = [DateTime]::Now.AddMinutes(10)
while ([DateTime]::Now -lt $end) { try { [Console]::Out.WriteLine([CrewDraft.Ear]::Level()); [Console]::Out.Flush() } catch { exit }; Start-Sleep -Milliseconds 50 }
`;

/** Reads text from its input, writes it as speech to the file in CREWDRAFT_WAV, says so, and then plays it. */
export const WINDOWS_MOUTH = `Add-Type -AssemblyName System.Speech
$text = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String([Console]::In.ReadLine()))
$voice = New-Object System.Speech.Synthesis.SpeechSynthesizer
$voice.Rate = 1
$all = @($voice.GetInstalledVoices() | Where-Object { $_.Enabled -and $_.VoiceInfo.Culture.Name -like 'en*' })
if ($all.Count) { $voice.SelectVoice($all[[int]$env:CREWDRAFT_VOICE % $all.Count].VoiceInfo.Name) }
$voice.SetOutputToWaveFile($env:CREWDRAFT_WAV)
$voice.Speak($text)
$voice.Dispose()
$player = New-Object System.Media.SoundPlayer $env:CREWDRAFT_WAV
$player.Load()
[Console]::Out.WriteLine('ready')
[Console]::Out.Flush()
$player.PlaySync()
`;

const shell = (script, { env = process.env, signal, more = {} } = {}) => spawn(powershell(env), ['-NoProfile', '-NonInteractive', '-Command', script], { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'], signal, env: { ...env, ...more } });

/** Calls `each` with every line, and resolves when the program ends. */
const read = (child, each) => new Promise((resolve) => {
  let rest = '';
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (d) => {
    const lines = (rest + d).split(/\r?\n/);
    rest = lines.pop();
    lines.forEach(each);
  });
  child.stdin?.on('error', () => {});
  child.on('error', () => resolve(false));
  child.on('close', (code) => resolve(code === 0));
});

const press = (env) => {
  const child = shell(WINDOWS_H, { env });
  const timer = setTimeout(() => child.kill(), 10_000);
  return read(child, () => {}).finally(() => clearTimeout(timer));
};
const hear = ({ env, onLevel, signal }) => void read(shell(WINDOWS_EAR, { env, signal }), (line) => /^\d+$/.test(line) && onLevel(Number(line) / 1000));

/**
 * Starts dictation where that is possible. Resolves with what to do next. While
 * it runs, onLevel gets how loud you are, from 0 to 1, where the computer tells.
 */
export async function startDictation({ platform = process.platform, env = process.env, run = press, ear = hear, onLevel = () => {}, signal } = {}) {
  // The microphone is on the computer in front of you, not on this one.
  const away = env.SSH_CONNECTION || env.SSH_TTY || env.WSL_DISTRO_NAME;
  if (platform === 'win32' && !away) {
    ear({ env, onLevel, signal });
    return (await run(env)) ? 'Speak now.' : 'Press Windows + H and speak.';
  }
  if (env.WSL_DISTRO_NAME) return 'Press Windows + H and speak.';
  if (platform === 'darwin' && !away) return "Press your Mac's dictation key, often Fn twice, and speak.";
  return 'Start the dictation of your own computer and speak.';
}

/** How loud a WAV file is, in steps of 50 ms, from 0 to 1. Empty when it is not one we can read. */
export function loudness(wav) {
  if (wav.length < 44 || wav.toString('latin1', 0, 4) !== 'RIFF' || wav.toString('latin1', 8, 12) !== 'WAVE') return [];
  let at = 12;
  let format = null;
  while (at + 8 <= wav.length) {
    const id = wav.toString('latin1', at, at + 4);
    // Some programs write the header before they know the size.
    const size = Math.min(wav.readUInt32LE(at + 4), wav.length - at - 8);
    if (id === 'fmt ') format = { kind: wav.readUInt16LE(at + 8), channels: wav.readUInt16LE(at + 10), rate: wav.readUInt32LE(at + 12), bits: wav.readUInt16LE(at + 22) };
    if (id === 'data') {
      if (!format || format.bits !== 16 || !format.channels || !format.rate) return [];
      return loud(wav.subarray(at + 8, at + 8 + size), Math.floor(format.rate / 20) * format.channels);
    }
    at += 8 + size + (size % 2);
  }
  return [];
}

/** Words for the ear: no code, links or signs, and not too long. */
export function speakable(text, most = 220) {
  const plain = String(text).replace(/```[\s\S]*?(```|$)/g, ' ').replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').replace(/https?:\/\/\S+/g, 'a link').replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g, ' ').replace(/[*_`#>|~{}[\]<>\\]/g, '').replace(/\s+/g, ' ').trim();
  if (plain.length <= most) return plain;
  const cut = plain.slice(0, most);
  const end = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('? '), cut.lastIndexOf('! '));
  return end > most / 3 ? cut.slice(0, end + 1) : `${cut.slice(0, cut.lastIndexOf(' '))}...`;
}

/** The programs that make speech and play it, for this computer. Null when it has none. */
function mouth(platform, wav, env) {
  if (platform === 'darwin') return { make: [find('say', env), ['-f', '-', '-o', wav, '--file-format=WAVE', '--data-format=LEI16@22050']], play: [find('afplay', env), [wav]] };
  const player = find('paplay', env) ?? find('aplay', env);
  const maker = find('espeak-ng', env) ?? find('espeak', env);
  return maker && player ? { make: [maker, ['--stdin', '-w', wav]], play: [player, [wav]] } : null;
}

let crew = null;
/** The crew's voice on this computer. One for the whole program, because it is big. */
export const crewVoice = () => (crew ??= new CrewVoice());

/**
 * Reads text aloud, with the crew's voice when it is here. onLevel follows the sound while it plays. Where there is
 * more than one voice, `voice` is a number that picks one. Resolves with true
 * when it was said to the end, and false when it was stopped or cannot be.
 */
export async function sayAloud(text, { platform = process.platform, env = process.env, onLevel = () => {}, signal, voice = 0, natural = crewVoice() } = {}) {
  const words = speakable(text);
  // Over SSH it would talk in an empty room.
  if (!words || signal?.aborted || env.SSH_CONNECTION || env.SSH_TTY) return false;
  if (natural?.ready) {
    const said = await natural.say(words, { voice, onLevel, signal });
    if (said !== null) return said;
    if (signal?.aborted) return false;
  }
  const dir = mkdtempSync(path.join(tmpdir(), 'crewdraft-say-'));
  const wav = path.join(dir, 'say.wav');
  let timer;
  const follow = () => {
    const levels = loudness(readFileSync(wav));
    const start = Date.now();
    timer = setInterval(() => onLevel(levels[Math.floor((Date.now() - start) / 50)] ?? 0), 50);
  };
  const once = ([program, args], input) => {
    const child = spawn(program.file, [...program.before, ...args], { stdio: ['pipe', 'pipe', 'ignore'], signal, env });
    child.stdin.on('error', () => {});
    child.stdin.end(input);
    return read(child, () => {});
  };
  try {
    if (platform === 'win32') {
      const child = shell(WINDOWS_MOUTH, { env, signal, more: { CREWDRAFT_WAV: wav, CREWDRAFT_VOICE: String(voice) } });
      const over = read(child, (line) => line === 'ready' && follow());
      child.stdin.end(`${Buffer.from(words, 'utf8').toString('base64')}\n`);
      return await over;
    }
    const can = mouth(platform, wav, env);
    if (!can?.make[0] || !can.play[0] || !(await once(can.make, words))) return false;
    follow();
    return await once(can.play, '');
  } catch {
    return false;
  } finally {
    clearInterval(timer);
    onLevel(0);
    try {
      rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
    } catch {
      // Windows can hold on to a sound for a moment. It is a small file in the temporary folder.
    }
  }
}
