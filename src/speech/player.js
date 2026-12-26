// Plays sound while it is still being made. Every computer has a program for
// that already, except the Mac, which only plays files that are complete.
import { spawn } from 'node:child_process';
import path from 'node:path';
import { find } from '../harness/process.js';
import { RATE } from './sound.js';

export const powershell = (env) => path.win32.join(env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');

/**
 * Reads sound as lines of base64 and plays it without gaps. Writes how much was
 * heard, in milliseconds, twenty times a second. "end" is the last line.
 * It takes a second or two to start, so it can wait for its first line.
 */
export const WINDOWS_PLAYER = `Add-Type -TypeDefinition @'
using System; using System.Collections.Generic; using System.Runtime.InteropServices; using System.Threading;
namespace CrewDraft {
  [StructLayout(LayoutKind.Sequential)] struct Format { public short tag, channels; public int rate, bytes; public short align, bits, extra; }
  [StructLayout(LayoutKind.Sequential)] struct Header { public IntPtr data; public int length, recorded; public IntPtr user; public int flags, loops; public IntPtr next, reserved; }
  [StructLayout(LayoutKind.Sequential)] struct Time { public int type, value, more; }
  public static class Player {
    [DllImport("winmm.dll")] static extern int waveOutOpen(out IntPtr player, int device, ref Format format, IntPtr call, IntPtr user, int flags);
    [DllImport("winmm.dll")] static extern int waveOutPrepareHeader(IntPtr player, IntPtr header, int size);
    [DllImport("winmm.dll")] static extern int waveOutWrite(IntPtr player, IntPtr header, int size);
    [DllImport("winmm.dll")] static extern int waveOutGetPosition(IntPtr player, ref Time time, int size);
    static long written; static bool over;
    static void Say(IntPtr player, string line) {
      byte[] sound = Convert.FromBase64String(line);
      Header header = new Header(); header.data = Marshal.AllocHGlobal(sound.Length); header.length = sound.Length;
      Marshal.Copy(sound, 0, header.data, sound.Length);
      int size = Marshal.SizeOf(typeof(Header)); IntPtr place = Marshal.AllocHGlobal(size); Marshal.StructureToPtr(header, place, false);
      waveOutPrepareHeader(player, place, size); waveOutWrite(player, place, size);
      Interlocked.Add(ref written, sound.Length);
    }
    public static void Run(int rate) {
      string first = Console.In.ReadLine();
      if (first == null) return;
      Format format = new Format(); format.tag = 1; format.channels = 1; format.rate = rate; format.bytes = rate * 2; format.align = 2; format.bits = 16;
      IntPtr player;
      if (waveOutOpen(out player, -1, ref format, IntPtr.Zero, IntPtr.Zero, 0) != 0) { Console.Out.WriteLine("none"); return; }
      Say(player, first);
      Thread reader = new Thread(delegate() {
        string line;
        while ((line = Console.In.ReadLine()) != null && line != "end") {
          Say(player, line);
        }
        if (line == null) Environment.Exit(1);
        over = true;
      });
      reader.IsBackground = true; reader.Start();
      DateTime moved = DateTime.Now; int last = -1;
      while (true) {
        Time time = new Time(); time.type = 4; waveOutGetPosition(player, ref time, Marshal.SizeOf(typeof(Time)));
        if (time.value != last) { last = time.value; moved = DateTime.Now; }
        Console.Out.WriteLine((long)time.value * 1000 / (rate * 2)); Console.Out.Flush();
        if (over && time.value >= Interlocked.Read(ref written)) return;
        if (over && (DateTime.Now - moved).TotalSeconds > 3) return;
        Thread.Sleep(50);
      }
    }
  }
}
'@
[CrewDraft.Player]::Run(${RATE})
`;

/** The program that plays, and how it wants its sound. Null when there is none. */
export function player(platform, env) {
  if (platform === 'win32') return { file: powershell(env), args: ['-NoProfile', '-NonInteractive', '-Command', WINDOWS_PLAYER], lines: true };
  if (platform === 'darwin') return find('afplay', env) && { whole: true };
  const raw = [['paplay', ['--raw', '--format=s16le', `--rate=${RATE}`, '--channels=1']], ['aplay', ['-q', '-t', 'raw', '-f', 'S16_LE', '-r', String(RATE), '-c', '1', '-']]];
  for (const [name, args] of raw) {
    const program = find(name, env);
    if (program) return { file: program.file, args: [...program.before, ...args] };
  }
  return null;
}

export const play = ({ file, args }, { env }) => spawn(file, args, { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'], env });
