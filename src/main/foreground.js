'use strict';
// Watches which app is in front, so the overlay can hide while CS2 is
// minimized or another window is active, and come back when CS2 is selected.
//   Windows: listen for foreground changes outside the game process.
//   Linux:   polls xprop (X11). Other platforms: not supported (overlay stays as is).
// Emits 'change' with { name, pid, minimized } (name lowercase, no .exe).
const { spawn, execFile } = require('child_process');
const fs = require('fs');
const { EventEmitter } = require('events');

const PS_SCRIPT = `
$ErrorActionPreference = 'Stop'
Add-Type -ReferencedAssemblies System.Windows.Forms @"
using System;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Windows.Forms;
public static class DlFg {
  const uint Foreground = 3; // EVENT_SYSTEM_FOREGROUND
  delegate void Callback(IntPtr hook, uint type, IntPtr hwnd, int obj, int child, uint thread, uint time);
  static readonly Callback changed = (hook, type, hwnd, obj, child, thread, time) => Publish();
  static string last;
  [DllImport("user32.dll")] static extern IntPtr SetWinEventHook(uint min, uint max, IntPtr module,
      Callback callback, uint process, uint thread, uint flags);
  [DllImport("user32.dll")] static extern bool UnhookWinEvent(IntPtr hook);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr h);
  static void Publish() {
    // Sample the current window, since another switch may already be queued.
    IntPtr h = GetForegroundWindow();
    uint pid = 0;
    GetWindowThreadProcessId(h, out pid);
    string name = "";
    try { using (Process p = Process.GetProcessById((int)pid)) name = p.ProcessName; }
    catch (ArgumentException) {} // Window closed during the switch.
    catch (InvalidOperationException) {}
    catch (System.ComponentModel.Win32Exception) {}
    string line = name + "|" + pid + "|" + IsIconic(h);
    if (line == last) return;
    last = line;
    Console.WriteLine(line);
    Console.Out.Flush();
  }
  public static void Run() {
    IntPtr hook = SetWinEventHook(Foreground, Foreground, IntPtr.Zero, changed, 0, 0, 0);
    try {
      using (Timer timer = new Timer()) {
        // Recover missed notifications and handle desktops without WinEvent.
        timer.Interval = hook == IntPtr.Zero ? 20 : 1000;
        timer.Tick += (sender, args) => Publish();
        timer.Start();
        Publish();
        Application.Run();
      }
    } finally { if (hook != IntPtr.Zero) UnhookWinEvent(hook); }
  }
}
"@
[DlFg]::Run()
`;

/** Parses one watcher line "name|pid|True/False". */
function parseLine(line) {
  const [name = '', pid = '0', iconic = 'False'] = String(line).trim().split('|');
  return { name: name.toLowerCase().replace(/\.exe$/, ''), pid: Number(pid) || 0, minimized: /^true$/i.test(iconic) };
}

const CS2_NAMES = new Set(['cs2', 'csgo', 'csgo_linux64']);
const isCs2 = (fg) => !!fg && CS2_NAMES.has(fg.name) && !fg.minimized;
function shortcutContext(fg, editingOverlay) {
  // Electron can still report focus on an inactive window at startup.
  if (!fg || fg.minimized || !fg.pid) return '';
  if (fg.pid === process.pid) return editingOverlay ? 'editor' : '';
  return isCs2(fg) ? 'game' : '';
}

/**
 * Whether the overlay should be on screen.
 *   wanted   - the user has it switched on (button / hotkey)
 *   autoHide - setting: only show while CS2 is the active window
 *   fg       - latest foreground info, or null when unknown / unsupported
 *   editing  - layout edit mode (the overlay itself has focus then)
 */
function overlayShouldShow({ wanted, autoHide, fg, editing }) {
  if (!wanted) return false;
  if (!autoHide || editing || fg == null) return true;
  return isCs2(fg);
}

class ForegroundWatcher extends EventEmitter {
  constructor() { super(); this.current = null; this.proc = null; this.timer = null; this.stopped = false; this.supported = process.platform === 'win32' || process.platform === 'linux'; }

  start() {
    if (process.platform === 'win32') this.startWindows();
    else if (process.platform === 'linux') this.startLinux();
    return this;
  }

  set(fg) {
    if (this.stopped) return;
    const c = this.current;
    if (c === fg || (c && fg && c.name === fg.name && c.pid === fg.pid && c.minimized === fg.minimized)) return;
    this.current = fg;
    this.emit('change', fg);
  }

  startWindows() {
    const encoded = Buffer.from(PS_SCRIPT, 'utf16le').toString('base64');
    let buf = '';
    let p;
    try {
      p = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', encoded], { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
    } catch { this.unsupported(); return; }
    this.proc = p;
    p.stdout.on('data', (d) => {
      buf += d.toString();
      let i;
      while ((i = buf.indexOf('\n')) >= 0) { const line = buf.slice(0, i); buf = buf.slice(i + 1); if (line.trim()) this.set(parseLine(line)); }
    });
    p.on('error', () => this.unsupported());
    p.on('exit', () => {
      this.proc = null;
      if (!this.stopped) {
        this.set(null);
        setTimeout(() => !this.stopped && this.startWindows(), 3000);
      }
    });
  }

  startLinux() {
    const poll = () => {
      execFile('xprop', ['-root', '_NET_ACTIVE_WINDOW'], { timeout: 1000 }, (err, out) => {
        if (this.stopped) return;
        if (err) return err.code === 'ENOENT' ? this.unsupported() : this.set(null);
        const id = (out.match(/window id # (0x[0-9a-f]+)/i) || [])[1];
        if (!id || id === '0x0') return this.set(null);
        execFile('xprop', ['-id', id, '_NET_WM_PID', '_NET_WM_STATE', 'WM_CLASS'], { timeout: 1000 }, (e2, o2) => {
          if (e2 || this.stopped) return this.set(null);
          const pid = Number((o2.match(/_NET_WM_PID\(CARDINAL\) = (\d+)/) || [])[1]) || 0;
          let name = '';
          try { name = fs.readFileSync(`/proc/${pid}/comm`, 'utf8').trim(); } catch { /* no pid on the window */ }
          if (!name) name = (o2.match(/WM_CLASS\(STRING\) = "([^"]*)"/) || [])[1] || ''; // instance name, e.g. "cs2"
          this.set({ name: name.toLowerCase(), pid, minimized: /_NET_WM_STATE_HIDDEN/.test(o2) });
        });
      });
    };
    poll();
    this.timer = setInterval(poll, 400);
  }

  unsupported() {
    if (!this.supported) return;
    this.supported = false;
    this.current = null;
    clearInterval(this.timer);
    this.emit('unsupported');
    this.emit('change', null);
  }

  stop() {
    this.stopped = true;
    clearInterval(this.timer);
    if (this.proc) { try { this.proc.kill(); } catch { /* gone */ } }
  }
}

module.exports = { ForegroundWatcher, parseLine, overlayShouldShow, isCs2, shortcutContext };
