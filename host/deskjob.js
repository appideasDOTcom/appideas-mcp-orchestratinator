/**
 * A Job object for each desk's Claude Code, on Windows (0.19.9 P18).
 *
 * NOT USED FOR DESKS: the host puts no desk in a job (costmo, 0.19.9 review:
 * "Back to 0.19.8 = Mac"), so what a desk's tools leave in the background
 * outlives every end of the desk, as on a Mac. Measured on real Claude Code
 * 2.1.346 (core-windows, 2026-12-20): in a job of ours with no limits a `&`
 * command died with claude.exe on every exit (a Start new, a kill), with no
 * end sent and with none of ours open; with BREAKAWAY_OK, alone or with
 * SILENT_BREAKAWAY_OK, it left our job at once for another and a Leave's end
 * could not reach it. No setting kept it in our job past claude.exe's exit,
 * which an end on Leave and quit alone needs (docs/backlog.md). Nothing in
 * the host calls this file since 0.19.10 (Q5): endLeftover asked endDesk of
 * every leftover and uninstall, and was always told 'none'. It is kept, with
 * its rows in test:host, as the measured route, for when that is taken up
 * again.
 *
 * The host ends a desk with `taskkill /PID <claude> /T /F` (Agent.kill,
 * endLeftover), which walks parent links. A Bash tool's command run in the
 * background, by `&` or by Claude Code's run_in_background, is started by
 * a bash that exits at once, so its process has no parent left to walk
 * from: on 2.1.346 both `sleep 911 &` and a run_in_background `sleep 912`
 * outlived the desk that taskkill /T had ended (core-windows, measured
 * through stream-JSON as a desk runs). A job is inherited at creation, not
 * walked, so a desk's Claude Code put in a job of its own takes every
 * process it ever starts with it: both sleeps, both bashes and Claude Code
 * itself were in the job, and TerminateJobObject left none of them. Claude
 * Code does not start anything with CREATE_BREAKAWAY_FROM_JOB (a job that
 * forbids it ran both commands), and AssignProcessToJobObject takes a
 * claude.exe already in Node's own job (jobs nest on Windows 8 and later).
 *
 * Node has no call for jobs, so one hidden PowerShell per host makes them,
 * its C# given as text (a .ps1 goes to powershell as text: an asar path is
 * one it cannot open), and is told by a line on its input. Each job is
 * named by the desk's pid in this logon's namespace, so a later run of the
 * host reaches the job of a desk an earlier run left (Host.adoptLeftover,
 * endLeftover). Windows takes an object's name away with its last handle
 * (the job lives on while a process is in it, but nameless: measured, a
 * later helper found nothing), so a copy of the handle is put in the desk's
 * own Claude Code, and the name lasts as long as the desk does.
 *
 * Deliberately NOT kill-on-close. A desk outlives a host that was killed
 * (0.19.7 item 6: detached, so it finishes its turn and the next run takes
 * it up), and the helper is the host's child, so a job that ended with its
 * last handle would end every desk with the host, or with a PowerShell
 * somebody ended in Task Manager. So a job ends only when the host ends that
 * desk, or once that desk's Claude Code has gone (what it left running goes
 * with it, as its own stop would on a Mac).
 *
 * Anything that fails here leaves today's behaviour: Agent.kill still runs
 * taskkill /T after the job, and a helper that cannot start is said once in
 * the host log, never on a desk.
 */
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { join } from 'node:path';
import { warn } from './log.js';

const PS = String.raw`
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
Add-Type -TypeDefinition @"
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
public static class OrchDeskJob {
  [DllImport("kernel32.dll", SetLastError=true, CharSet=CharSet.Unicode)] static extern IntPtr CreateJobObject(IntPtr a, string n);
  [DllImport("kernel32.dll", SetLastError=true, CharSet=CharSet.Unicode)] static extern IntPtr OpenJobObject(uint acc, bool inh, string n);
  [DllImport("kernel32.dll", SetLastError=true)] static extern IntPtr OpenProcess(uint acc, bool inh, uint pid);
  [DllImport("kernel32.dll", SetLastError=true)] static extern bool AssignProcessToJobObject(IntPtr job, IntPtr proc);
  [DllImport("kernel32.dll", SetLastError=true)] static extern bool TerminateJobObject(IntPtr job, uint code);
  [DllImport("kernel32.dll", SetLastError=true)] static extern bool CloseHandle(IntPtr h);
  [DllImport("kernel32.dll")] static extern IntPtr GetCurrentProcess();
  [DllImport("kernel32.dll", SetLastError=true)] static extern bool DuplicateHandle(IntPtr sp, IntPtr h, IntPtr tp, out IntPtr th, uint acc, bool inh, uint opt);
  [DllImport("kernel32.dll", SetLastError=true)] static extern IntPtr CreateToolhelp32Snapshot(uint flags, uint pid);
  [DllImport("kernel32.dll", SetLastError=true, CharSet=CharSet.Unicode)] static extern bool Process32FirstW(IntPtr snap, ref ENTRY e);
  [DllImport("kernel32.dll", SetLastError=true, CharSet=CharSet.Unicode)] static extern bool Process32NextW(IntPtr snap, ref ENTRY e);
  [DllImport("kernel32.dll", SetLastError=true)] static extern bool GetProcessTimes(IntPtr p, out long created, out long exited, out long kernel, out long user);
  [StructLayout(LayoutKind.Sequential, CharSet=CharSet.Unicode)] struct ENTRY {
    public uint dwSize; public uint cntUsage; public uint th32ProcessID; public IntPtr th32DefaultHeapID; public uint th32ModuleID;
    public uint cntThreads; public uint th32ParentProcessID; public int pcPriClassBase; public uint dwFlags;
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst=260)] public string szExeFile;
  }
  static long Started(uint pid) {
    // PROCESS_QUERY_LIMITED_INFORMATION
    IntPtr h = OpenProcess(0x1000, false, pid);
    if (h == IntPtr.Zero) return 0;
    long c, x, k, u;
    bool ok = GetProcessTimes(h, out c, out x, out k, out u);
    CloseHandle(h);
    return ok ? c : 0;
  }
  // What the desk's process has started already, all the way down: a .cmd's
  // cmd.exe or a wrapper starts Claude Code at once, before this helper has
  // the first pid in its job, and a process started before then is not in it
  // (core-windows, 0.19.9: a wrapped desk's background command outlived its
  // job). Only a child that started after its parent, so a pid Windows gave
  // out again under an old parent id is not taken.
  static void Below(IntPtr job, uint pid) {
    IntPtr snap = CreateToolhelp32Snapshot(0x2, 0);
    if (snap == IntPtr.Zero || snap == new IntPtr(-1)) return;
    var kids = new Dictionary<uint, List<uint>>();
    try {
      ENTRY e = new ENTRY(); e.dwSize = (uint)Marshal.SizeOf(typeof(ENTRY));
      for (bool more = Process32FirstW(snap, ref e); more; more = Process32NextW(snap, ref e)) {
        List<uint> list;
        if (!kids.TryGetValue(e.th32ParentProcessID, out list)) { list = new List<uint>(); kids[e.th32ParentProcessID] = list; }
        list.Add(e.th32ProcessID);
      }
    } finally { CloseHandle(snap); }
    var todo = new Queue<uint>(); todo.Enqueue(pid);
    var seen = new HashSet<uint>(); seen.Add(pid);
    while (todo.Count > 0) {
      uint parent = todo.Dequeue();
      List<uint> list;
      if (!kids.TryGetValue(parent, out list)) continue;
      long born = Started(parent);
      foreach (uint child in list) {
        if (!seen.Add(child)) continue;
        long at = Started(child);
        if (born == 0 || at == 0 || at < born) continue;
        IntPtr c = OpenProcess(0x0100 | 0x0001, false, child);
        if (c == IntPtr.Zero) continue;
        AssignProcessToJobObject(job, c);
        CloseHandle(c);
        todo.Enqueue(child);
      }
    }
  }
  static Dictionary<uint, IntPtr> held = new Dictionary<uint, IntPtr>();
  static string Name(uint pid) { return "Local\\orchestratinator-desk-" + pid; }
  public static string Hold(uint pid) {
    IntPtr job;
    if (!held.TryGetValue(pid, out job)) {
      job = CreateJobObject(IntPtr.Zero, Name(pid));
      if (job == IntPtr.Zero) return "no job " + Marshal.GetLastWin32Error();
      held[pid] = job;
    }
    // PROCESS_SET_QUOTA | PROCESS_TERMINATE, what assigning takes, and
    // PROCESS_DUP_HANDLE for the copy below
    IntPtr p = OpenProcess(0x0100 | 0x0001 | 0x0040, false, pid);
    if (p == IntPtr.Zero) return "no process " + Marshal.GetLastWin32Error();
    bool ok = AssignProcessToJobObject(job, p);
    int e = Marshal.GetLastWin32Error();
    // A copy of the handle inside the desk's own process, never used there:
    // Windows takes a name away with the last handle, so without it the
    // name went with this helper and a later run found nothing.
    IntPtr copy;
    if (ok) DuplicateHandle(GetCurrentProcess(), job, p, out copy, 0, false, 2);
    CloseHandle(p);
    if (ok) Below(job, pid);
    return ok ? "held" : "not assigned " + e;
  }
  public static string End(uint pid) {
    IntPtr job;
    bool mine = held.TryGetValue(pid, out job);
    // JOB_OBJECT_TERMINATE: an earlier run's job, by its name
    if (!mine) job = OpenJobObject(0x0008, false, Name(pid));
    if (job == IntPtr.Zero) return "none";
    bool ok = TerminateJobObject(job, 1);
    int e = Marshal.GetLastWin32Error();
    CloseHandle(job);
    held.Remove(pid);
    return ok ? "ended" : "not ended " + e;
  }
}
"@
[Console]::Out.WriteLine('ready')
while ($true) {
  $line = [Console]::In.ReadLine()
  if ($line -eq $null) { break }
  $w = $line.Split(' ')
  $said = 'unknown'
  try {
    if ($w[0] -eq 'hold') { $said = [OrchDeskJob]::Hold([uint32]$w[1]) }
    elseif ($w[0] -eq 'end') { $said = [OrchDeskJob]::End([uint32]$w[1]) }
  } catch { $said = 'failed ' + $_.Exception.Message }
  [Console]::Out.WriteLine($w[0] + ' ' + $w[1] + ' ' + $said)
}
`;

const ANSWER_MS = 10_000;
let helper = null;
let failedSaid = false;

const on = () => process.platform === 'win32' && process.env.ORCH_DESK_JOBS !== 'off';
const powershell = () => join(process.env.SystemRoot || process.env.SYSTEMROOT || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');

function started() {
  if (helper) return helper;
  const script = Buffer.from(PS, 'utf16le').toString('base64');
  let child;
  try {
    child = spawn(powershell(), ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', script], { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
  } catch (err) { said(err.message); return null; }
  helper = child;
  // Its own, so a helper that ends answers only what was asked of it.
  const waits = new Map(); // `${verb} ${pid}` -> [resolve]
  child.waits = waits;
  let stderr = '';
  child.stderr.on('data', (d) => { stderr = (stderr + d).slice(-600); });
  child.stdin.on('error', () => { /* exit says it */ });
  // A PowerShell that could not be started is no helper: the next ask tries again.
  child.on('error', (err) => { if (helper === child) helper = null; said(err.message); });
  child.on('exit', (code) => {
    if (helper === child) helper = null;
    if (code) said(`PowerShell ended with ${code}${stderr.trim() ? `: ${stderr.trim().split(/\r?\n/)[0]}` : ''}`);
    for (const [, list] of waits) for (const r of list) r(null);
    waits.clear();
  });
  createInterface({ input: child.stdout }).on('line', (line) => {
    // A helper that has started, so a later failure is said again (QA,
    // 0.19.9's review, Low 3). Only at its start: a hold that keeps failing
    // is said once.
    if (line.trim() === 'ready') { failedSaid = false; return; }
    const [verb, pid, ...rest] = line.trim().split(' ');
    const what = rest.join(' ');
    if (verb === 'hold' && what !== 'held') said(`pid ${pid}: ${what}`);
    const list = waits.get(`${verb} ${pid}`);
    if (list?.length) { list.shift()(what); if (!list.length) waits.delete(`${verb} ${pid}`); }
  });
  // Never kept alive for its own sake: a host with no desks left exits.
  child.unref(); child.stdout.unref?.(); child.stderr.unref?.(); child.stdin.unref?.();
  return child;
}

function said(why) {
  if (failedSaid) return;
  failedSaid = true;
  warn(`a desk's processes could not be put in a job of its own (${why}); a desk is ended by taskkill, and what its tools ran in the background may outlive it`);
}

/** For the suites: how many times anything was asked of the helper. */
export let asks = 0;
function ask(verb, pid) {
  asks++;
  const h = started();
  if (!h || !Number.isInteger(pid) || pid <= 0) return Promise.resolve(null);
  return new Promise((resolve) => {
    const key = `${verb} ${pid}`;
    const timer = setTimeout(() => resolve(null), ANSWER_MS);
    timer.unref();
    const list = h.waits.get(key) ?? [];
    list.push((v) => { clearTimeout(timer); resolve(v); });
    h.waits.set(key, list);
    try { h.stdin.write(`${key}\n`); } catch { resolve(null); }
  });
}

/** Put a desk's Claude Code in a job of its own. Resolves 'held', or why not, or null. */
export const holdDesk = (pid) => (on() ? ask('hold', pid) : Promise.resolve(null));
/** End everything in a desk's job, this run's or an earlier one's. Resolves 'ended', 'none', or null. */
export const endDesk = (pid) => (on() ? ask('end', pid) : Promise.resolve(null));
/** For the suites. */
export function stopHelper({ keepSaid = false } = {}) {
  const h = helper; helper = null;
  if (!keepSaid) failedSaid = false;
  if (!h || h.exitCode !== null) return Promise.resolve();
  const gone = new Promise((r) => h.once('exit', r));
  try { h.stdin.end(); } catch { /* gone */ }
  return gone;
}
