// Native Windows input with zero native modules: one persistent PowerShell process hosts a small
// C# class (user32 SendInput / SetCursorPos / GetCursorPos) and speaks JSON lines over stdio.
// All coordinates are physical virtual-screen pixels (the helper is per-monitor DPI aware).
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { createInterface } from 'node:readline'

const CSHARP = String.raw`
using System;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;

public static class LunaInput {
  [StructLayout(LayoutKind.Sequential)] public struct POINT { public int X; public int Y; }
  [StructLayout(LayoutKind.Sequential)] struct MOUSEINPUT { public int dx; public int dy; public uint mouseData; public uint dwFlags; public uint time; public IntPtr dwExtraInfo; }
  [StructLayout(LayoutKind.Sequential)] struct KEYBDINPUT { public ushort wVk; public ushort wScan; public uint dwFlags; public uint time; public IntPtr dwExtraInfo; }
  [StructLayout(LayoutKind.Sequential)] struct HARDWAREINPUT { public uint uMsg; public ushort wParamL; public ushort wParamH; }
  [StructLayout(LayoutKind.Explicit)] struct InputUnion { [FieldOffset(0)] public MOUSEINPUT mi; [FieldOffset(0)] public KEYBDINPUT ki; [FieldOffset(0)] public HARDWAREINPUT hi; }
  [StructLayout(LayoutKind.Sequential)] struct INPUT { public uint type; public InputUnion u; }

  [DllImport("user32.dll", SetLastError = true)] static extern uint SendInput(uint n, INPUT[] inputs, int size);
  [DllImport("user32.dll")] static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] static extern bool GetCursorPos(out POINT p);
  [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] static extern bool SetProcessDpiAwarenessContext(IntPtr v);
  [DllImport("user32.dll")] static extern bool SetProcessDPIAware();

  public static void Init() {
    try { if (!SetProcessDpiAwarenessContext(new IntPtr(-4))) SetProcessDPIAware(); } catch { SetProcessDPIAware(); }
  }

  static void Send(INPUT[] a) { SendInput((uint)a.Length, a, Marshal.SizeOf(typeof(INPUT))); }

  static INPUT Mouse(uint flags, uint data) {
    var i = new INPUT(); i.type = 0; i.u.mi.dwFlags = flags; i.u.mi.mouseData = data; return i;
  }
  static INPUT Key(ushort vk, ushort scan, uint flags) {
    var i = new INPUT(); i.type = 1; i.u.ki.wVk = vk; i.u.ki.wScan = scan; i.u.ki.dwFlags = flags; return i;
  }

  public static POINT Cursor() { POINT p; GetCursorPos(out p); return p; }
  public static void Move(int x, int y) { SetCursorPos(x, y); }

  public static void Click(string button, int count) {
    uint down = 0x2, up = 0x4;
    if (button == "right") { down = 0x8; up = 0x10; }
    if (button == "middle") { down = 0x20; up = 0x40; }
    for (int c = 0; c < count; c++) {
      Send(new INPUT[] { Mouse(down, 0), Mouse(up, 0) });
      if (c + 1 < count) Thread.Sleep(60);
    }
  }

  public static void Button(bool down) { Send(new INPUT[] { Mouse(down ? 0x2u : 0x4u, 0) }); }

  public static void Scroll(int clicks, bool horizontal) {
    Send(new INPUT[] { Mouse(horizontal ? 0x1000u : 0x800u, unchecked((uint)(clicks * 120))) });
  }

  static bool Extended(ushort vk) {
    return (vk >= 0x21 && vk <= 0x28) || vk == 0x2D || vk == 0x2E || vk == 0x5B || vk == 0x5C || vk == 0x6F || vk == 0x90;
  }

  public static void KeyDown(ushort vk) { Send(new INPUT[] { Key(vk, 0, Extended(vk) ? 1u : 0u) }); }
  public static void KeyUp(ushort vk) { Send(new INPUT[] { Key(vk, 0, (Extended(vk) ? 1u : 0u) | 2u) }); }

  public static void Type(string text) {
    foreach (char ch in text) {
      if (ch == '\r') continue;
      if (ch == '\n') { KeyDown(0x0D); KeyUp(0x0D); }
      else Send(new INPUT[] { Key(0, ch, 4), Key(0, ch, 4 | 2) });
      Thread.Sleep(4);
    }
  }

  public static string[] Foreground() {
    IntPtr h = GetForegroundWindow();
    var sb = new StringBuilder(512);
    GetWindowText(h, sb, 512);
    uint pid; GetWindowThreadProcessId(h, out pid);
    string name = "";
    try { name = Process.GetProcessById((int)pid).ProcessName; } catch { }
    return new string[] { sb.ToString(), name };
  }
}
`

const SCRIPT = `
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
${CSHARP}
'@
[LunaInput]::Init()
[Console]::Out.WriteLine('{"ready":true}')
while ($true) {
  $line = [Console]::In.ReadLine()
  if ($line -eq $null) { break }
  $r = @{ ok = $true }
  try {
    $q = $line | ConvertFrom-Json
    $r.id = $q.id
    switch ($q.op) {
      'cursor' { $p = [LunaInput]::Cursor(); $r.x = $p.X; $r.y = $p.Y }
      'move' { [LunaInput]::Move([int]$q.x, [int]$q.y) }
      'click' { [LunaInput]::Move([int]$q.x, [int]$q.y); Start-Sleep -Milliseconds 40; [LunaInput]::Click([string]$q.button, [int]$q.count) }
      'down' { [LunaInput]::Button($true) }
      'up' { [LunaInput]::Button($false) }
      'scroll' { [LunaInput]::Move([int]$q.x, [int]$q.y); [LunaInput]::Scroll([int]$q.clicks, [bool]$q.horizontal) }
      'keydown' { [LunaInput]::KeyDown([uint16]$q.vk) }
      'keyup' { [LunaInput]::KeyUp([uint16]$q.vk) }
      'type' { [LunaInput]::Type([string]$q.text) }
      'foreground' { $f = [LunaInput]::Foreground(); $r.title = $f[0]; $r.process = $f[1] }
      default { $r.ok = $false; $r.error = "unknown op $($q.op)" }
    }
  } catch { $r.ok = $false; $r.error = $_.Exception.Message }
  [Console]::Out.WriteLine(($r | ConvertTo-Json -Compress))
}
`

const VK: Record<string, number> = {
  enter: 0x0d, return: 0x0d, tab: 0x09, escape: 0x1b, esc: 0x1b, backspace: 0x08, delete: 0x2e, del: 0x2e, insert: 0x2d,
  space: 0x20, up: 0x26, down: 0x28, left: 0x25, right: 0x27, arrowup: 0x26, arrowdown: 0x28, arrowleft: 0x25, arrowright: 0x27,
  home: 0x24, end: 0x23, pageup: 0x21, pagedown: 0x22, ctrl: 0x11, control: 0x11, shift: 0x10, alt: 0x12, win: 0x5b,
  windows: 0x5b, meta: 0x5b, cmd: 0x5b, capslock: 0x14, printscreen: 0x2c, menu: 0x5d,
  ',': 0xbc, '.': 0xbe, '/': 0xbf, ';': 0xba, "'": 0xde, '[': 0xdb, ']': 0xdd, '\\': 0xdc, '-': 0xbd, '=': 0xbb, '`': 0xc0
}

export function vkFor(name: string): number | null {
  const k = name.trim().toLowerCase()
  if (VK[k] !== undefined) return VK[k]
  if (/^f([1-9]|1[0-9]|2[0-4])$/.test(k)) return 0x6f + Number(k.slice(1))
  if (/^[a-z]$/.test(k)) return k.toUpperCase().charCodeAt(0)
  if (/^[0-9]$/.test(k)) return k.charCodeAt(0)
  return null
}

const MODIFIERS = new Set([0x11, 0x10, 0x12, 0x5b])

interface Pending {
  resolve: (v: Record<string, unknown>) => void
  reject: (e: Error) => void
  timer: NodeJS.Timeout
}

export class WinInput {
  private proc: ChildProcessWithoutNullStreams | null = null
  private ready: Promise<void> | null = null
  private seq = 0
  private pending = new Map<number, Pending>()

  private start(): Promise<void> {
    if (this.ready) return this.ready
    this.ready = new Promise((resolve, reject) => {
      const encoded = Buffer.from(SCRIPT, 'utf16le').toString('base64')
      const p = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded], { windowsHide: true })
      this.proc = p
      let started = false
      const rl = createInterface({ input: p.stdout })
      rl.on('line', (line) => {
        let msg: Record<string, unknown>
        try {
          msg = JSON.parse(line)
        } catch {
          return
        }
        if (msg.ready && !started) {
          started = true
          resolve()
          return
        }
        const pend = this.pending.get(Number(msg.id))
        if (!pend) return
        clearTimeout(pend.timer)
        this.pending.delete(Number(msg.id))
        if (msg.ok) pend.resolve(msg)
        else pend.reject(new Error(String(msg.error ?? 'input helper error')))
      })
      let errText = ''
      p.stderr.on('data', (d) => (errText += String(d)))
      p.on('exit', () => {
        if (!started) reject(new Error(`input helper failed to start: ${errText.slice(0, 400)}`))
        for (const v of this.pending.values()) v.reject(new Error('input helper exited'))
        this.pending.clear()
        this.proc = null
        this.ready = null
      })
      setTimeout(() => !started && reject(new Error('input helper start timeout')), 20000)
    })
    return this.ready
  }

  private async call(op: string, args: Record<string, unknown> = {}): Promise<Record<string, unknown>> {
    await this.start()
    const id = ++this.seq
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id)
        reject(new Error(`input helper timeout (${op})`))
      }, 15000)
      this.pending.set(id, { resolve, reject, timer })
      this.proc!.stdin.write(`${JSON.stringify({ id, op, ...args })}\n`)
    })
  }

  async cursor(): Promise<{ x: number; y: number }> {
    const r = await this.call('cursor')
    return { x: Number(r.x), y: Number(r.y) }
  }

  move(x: number, y: number): Promise<unknown> {
    return this.call('move', { x: Math.round(x), y: Math.round(y) })
  }

  click(x: number, y: number, button: 'left' | 'right' | 'middle' = 'left', count = 1): Promise<unknown> {
    return this.call('click', { x: Math.round(x), y: Math.round(y), button, count })
  }

  async drag(x1: number, y1: number, x2: number, y2: number): Promise<void> {
    await this.move(x1, y1)
    await this.call('down')
    const steps = 12
    for (let i = 1; i <= steps; i++) {
      await this.move(x1 + ((x2 - x1) * i) / steps, y1 + ((y2 - y1) * i) / steps)
      await new Promise((r) => setTimeout(r, 15))
    }
    await this.call('up')
  }

  scroll(x: number, y: number, direction: 'up' | 'down' | 'left' | 'right', amount = 3): Promise<unknown> {
    const clicks = Math.max(1, Math.min(20, Math.round(amount)))
    const sign = direction === 'up' || direction === 'right' ? 1 : -1
    return this.call('scroll', { x: Math.round(x), y: Math.round(y), clicks: sign * clicks, horizontal: direction === 'left' || direction === 'right' })
  }

  type(text: string): Promise<unknown> {
    return this.call('type', { text })
  }

  async press(key: string): Promise<void> {
    const vk = vkFor(key)
    if (vk === null) throw new Error(`unknown key "${key}"`)
    await this.call('keydown', { vk })
    await this.call('keyup', { vk })
  }

  async hotkey(keys: string[]): Promise<void> {
    const vks = keys.map((k) => {
      const v = vkFor(k)
      if (v === null) throw new Error(`unknown key "${k}"`)
      return v
    })
    // modifiers first, released last
    vks.sort((a, b) => Number(MODIFIERS.has(b)) - Number(MODIFIERS.has(a)))
    try {
      for (const vk of vks) await this.call('keydown', { vk })
    } finally {
      for (const vk of [...vks].reverse()) await this.call('keyup', { vk }).catch(() => {})
    }
  }

  async foreground(): Promise<{ title: string; process: string }> {
    const r = await this.call('foreground')
    return { title: String(r.title ?? ''), process: String(r.process ?? '') }
  }

  dispose(): void {
    this.proc?.kill()
    this.proc = null
    this.ready = null
  }
}

export const winInput = new WinInput()
