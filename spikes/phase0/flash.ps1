# Writes a line for each console window that becomes visible. Windows tells us, so a very short flash is seen as well.
param([string]$Out, [int]$Seconds = 90)
Add-Type @"
using System; using System.Text; using System.IO; using System.Runtime.InteropServices; using System.Diagnostics;
public static class F { delegate void P(IntPtr h, uint e, IntPtr w, int o, int c, uint t, uint ms);
[DllImport("user32.dll")] static extern IntPtr SetWinEventHook(uint a, uint b, IntPtr m, P p, uint pid, uint tid, uint f);
[DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern int GetClassNameW(IntPtr h, StringBuilder s, int n); [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern int GetWindowTextW(IntPtr h, StringBuilder s, int n); [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint p); [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
[StructLayout(LayoutKind.Sequential)] struct M { public IntPtr h; public uint m; public IntPtr w, l; public uint t; public int x, y; } [DllImport("user32.dll")] static extern bool PeekMessage(out M m, IntPtr h, uint a, uint b, uint r); [DllImport("user32.dll")] static extern IntPtr DispatchMessage(ref M m);
static string Title(IntPtr h) { System.Threading.Thread.Sleep(30); var s = new StringBuilder(300); GetWindowTextW(h, s, 300); return s.ToString(); } static P keep; public static void Run(string file, int secs) { var w = new StreamWriter(file) { AutoFlush = true }; keep = (hk, e, h, o, c, t, ms) => { if (o != 0 || h == IntPtr.Zero) return; var s = new StringBuilder(200); GetClassNameW(h, s, 200); var k = s.ToString(); if (k != "ConsoleWindowClass" && k != "CASCADIA_HOSTING_WINDOW_CLASS") return; uint p; GetWindowThreadProcessId(h, out p); string n = "?"; try { n = Process.GetProcessById((int)p).ProcessName; } catch {} w.WriteLine(DateTime.UtcNow.ToString("HH:mm:ss.fff") + " " + k + " pid=" + p + " " + n + " title=[" + Title(h) + "] visible=" + IsWindowVisible(h)); };
SetWinEventHook(0x8002, 0x8002, IntPtr.Zero, keep, 0, 0, 0); w.WriteLine("watching"); var sw = Stopwatch.StartNew(); M m; while (sw.Elapsed.TotalSeconds < secs) { while (PeekMessage(out m, IntPtr.Zero, 0, 0, 1)) DispatchMessage(ref m); System.Threading.Thread.Sleep(5); } w.WriteLine("end"); } }
"@
[F]::Run($Out, $Seconds)
