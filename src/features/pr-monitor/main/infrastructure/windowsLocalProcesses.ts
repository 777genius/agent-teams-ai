import { containingProcessRoot, localProcessProbe } from './localProcessProbe';
import { MAX_LOCAL_PROCESSES, MAX_PROCESS_COMMAND_BYTES } from './localProcessTypes';

import type { LocalProcessRead, LocalProcessRecord } from './localProcessTypes';

// Windows has no public Get-Process working-directory property. Read only the
// bounded CurrentDirectory UNICODE_STRING of processes owned by this user's SID.
// No elevation, debug privilege, environment, or remote writes are used.
const CWD_READER = String.raw`
using System;
using System.Runtime.InteropServices;
using System.Text;
public static class MonitorProcessDirectory {
  [DllImport("kernel32.dll", SetLastError=true)] static extern IntPtr OpenProcess(uint access, bool inherit, int pid);
  [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr handle);
  [DllImport("kernel32.dll", SetLastError=true)] static extern bool ReadProcessMemory(IntPtr handle, IntPtr address, byte[] buffer, int size, out IntPtr read);
  [DllImport("ntdll.dll")] static extern int NtQueryInformationProcess(IntPtr handle, int kind, [Out] IntPtr[] data, int size, out int returned);
  static byte[] Read(IntPtr handle, long address, int length) {
    if (address <= 0 || length < 1 || length > 4096) throw new InvalidOperationException();
    var bytes = new byte[length]; IntPtr read;
    if (!ReadProcessMemory(handle, new IntPtr(address), bytes, length, out read) || read.ToInt64() != length) throw new InvalidOperationException();
    return bytes;
  }
  static long Pointer(IntPtr handle, long address, bool wide) {
    var bytes = Read(handle, address, wide ? 8 : 4);
    return wide ? BitConverter.ToInt64(bytes, 0) : BitConverter.ToUInt32(bytes, 0);
  }
  public static string ReadDirectory(int pid) {
    IntPtr handle = OpenProcess(0x410, false, pid);
    if (handle == IntPtr.Zero) return null;
    try {
      bool wide = IntPtr.Size == 8;
      var information = new IntPtr[6]; int returned;
      if (NtQueryInformationProcess(handle, 0, information, IntPtr.Size * 6, out returned) != 0) return null;
      long peb = information[1].ToInt64();
      if (wide) {
        var wow64 = new IntPtr[1];
        if (NtQueryInformationProcess(handle, 26, wow64, IntPtr.Size, out returned) != 0) return null;
        if (wow64[0] != IntPtr.Zero) { peb = wow64[0].ToInt64(); wide = false; }
      }
      long parameters = Pointer(handle, peb + (wide ? 0x20 : 0x10), wide);
      long directory = parameters + (wide ? 0x38 : 0x24);
      var descriptor = Read(handle, directory, wide ? 16 : 8);
      int length = BitConverter.ToUInt16(descriptor, 0);
      int maximum = BitConverter.ToUInt16(descriptor, 2);
      long buffer = wide ? BitConverter.ToInt64(descriptor, 8) : BitConverter.ToUInt32(descriptor, 4);
      if (length < 2 || length > maximum || length > 4096 || length % 2 != 0) return null;
      return Encoding.Unicode.GetString(Read(handle, buffer, length));
    } catch { return null; }
    finally { CloseHandle(handle); }
  }
}`;

export function windowsLocalProcessScript(roots: readonly string[]): string {
  // JSON data is encoded before inserting into a fixed script. Paths cannot
  // become PowerShell syntax, even when they contain quotes or substitutions.
  const encodedRoots = Buffer.from(JSON.stringify(roots), 'utf8').toString('base64');
  return [
    '$ErrorActionPreference = "Stop"',
    '$ProgressPreference = "SilentlyContinue"',
    `$roots = @(ConvertFrom-Json ([Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${encodedRoots}'))))`,
    `$source = @'\n${CWD_READER}\n'@`,
    'Add-Type -TypeDefinition $source',
    '$sid = [Security.Principal.WindowsIdentity]::GetCurrent().User.Value',
    '$sessionId = [System.Diagnostics.Process]::GetCurrentProcess().SessionId',
    // First read only process identity/name/parentage in this interactive
    // session. Seed known agent/runtime executables, then retain their complete
    // descendant trees and bounded ancestor chains. This avoids expensive
    // owner/CWD probes for unrelated desktop processes without dropping
    // cmd/PowerShell/git intermediates needed for same-worktree attribution.
    '$processes = @(Get-CimInstance -Query "SELECT ProcessId, ParentProcessId, Name FROM Win32_Process WHERE SessionId = $sessionId")',
    '$byPid = @{}; $childrenByParent = @{}',
    'foreach ($process in $processes) {',
    '  $processId = [int]$process.ProcessId',
    '  $byPid[$processId] = $process',
    '  $parentId = [int]$process.ParentProcessId',
    '  if (!$childrenByParent.ContainsKey($parentId)) { $childrenByParent[$parentId] = New-Object Collections.Generic.List[object] }',
    '  $childrenByParent[$parentId].Add($process)',
    '}',
    "$seedNames = @('node.exe', 'node', 'bun.exe', 'bun', 'python.exe', 'python', 'python3.exe', 'claude.exe', 'claude', 'codex.exe', 'codex', 'opencode.exe', 'opencode', 'cursor.exe', 'cursor', 'cursor-agent.exe', 'cursor-agent', 'windsurf.exe', 'windsurf', 'gemini.exe', 'gemini', 'kiro.exe', 'kiro', 'kiro-cli.exe', 'kiro-cli', 'kimi.exe', 'kimi', 'pi.exe', 'pi', 'copilot.exe', 'copilot', 'devin.exe', 'devin', 'grok.exe', 'grok', 'aider.exe', 'aider')",
    '$partial = $false',
    '$seedMatches = @($processes | Where-Object { $_.Name -in $seedNames })',
    '$seeds = @($seedMatches | Select-Object -First 128)',
    'if ($seedMatches.Count -gt $seeds.Count) { $partial = $true }',
    '$selected = New-Object "System.Collections.Generic.HashSet[int]"',
    'foreach ($seed in $seeds) {',
    '  $cursor = $seed',
    '  for ($depth = 0; $cursor -and $depth -lt 16; $depth++) {',
    '    if ($selected.Count -ge 2048) { $partial = $true; break }',
    '    [void]$selected.Add([int]$cursor.ProcessId)',
    '    $cursor = $byPid[[int]$cursor.ParentProcessId]',
    '  }',
    '  if ($selected.Count -ge 2048) { break }',
    '}',
    '$queue = New-Object "System.Collections.Generic.Queue[int]"',
    '$expanded = New-Object "System.Collections.Generic.HashSet[int]"',
    'foreach ($seed in $seeds) { if ($selected.Contains([int]$seed.ProcessId)) { $queue.Enqueue([int]$seed.ProcessId) } }',
    'while ($queue.Count -gt 0) {',
    '  $parentId = $queue.Dequeue()',
    '  if (!$expanded.Add($parentId)) { continue }',
    '  foreach ($child in $childrenByParent[$parentId]) {',
    '    $childId = [int]$child.ProcessId',
    '    if ($selected.Count -ge 2048 -and !$selected.Contains($childId)) { $partial = $true; $queue.Clear(); break }',
    // Queue even when already selected: the ancestor pass may have preselected
    // this intermediate, but its other children still need descendant traversal.
    '    [void]$selected.Add($childId)',
    '    $queue.Enqueue($childId)',
    '  }',
    '}',
    '$rows = New-Object Collections.Generic.List[object]',
    '$inspected = 0',
    // CommandLine is deliberately absent until ownership and cwd are admitted.
    '$candidates = @($processes | Where-Object { $selected.Contains([int]$_.ProcessId) } | Select-Object -First 2048)',
    'foreach ($candidate in $candidates) {',
    '  try {',
    '    $owner = Invoke-CimMethod -InputObject $candidate -MethodName GetOwnerSid',
    '    if ($owner.ReturnValue -ne 0 -or $owner.Sid -ne $sid) { continue }',
    '    if (++$inspected -gt 2048 -or $rows.Count -ge 128) { $partial = $true; break }',
    '    $processId = [int]$candidate.ProcessId',
    '    $initial = Get-CimInstance -Query ("SELECT Handle, ProcessId, ParentProcessId, CreationDate FROM Win32_Process WHERE ProcessId = " + $processId)',
    '    if (!$initial -or (Invoke-CimMethod -InputObject $initial -MethodName GetOwnerSid).Sid -ne $sid) { $partial = $true; continue }',
    '    $cwd = [MonitorProcessDirectory]::ReadDirectory($processId)',
    '    if (!$cwd) { $partial = $true; continue }',
    '    $cwd = [IO.Path]::GetFullPath($cwd).TrimEnd([IO.Path]::DirectorySeparatorChar)',
    '    $admitted = $false',
    '    foreach ($root in $roots) {',
    '      $rootPath = [IO.Path]::GetFullPath($root).TrimEnd([IO.Path]::DirectorySeparatorChar)',
    '      if ($cwd.Equals($rootPath, [StringComparison]::OrdinalIgnoreCase) -or $cwd.StartsWith($rootPath + [IO.Path]::DirectorySeparatorChar, [StringComparison]::OrdinalIgnoreCase)) { $admitted = $true; break }',
    '    }',
    '    if (!$admitted) { continue }',
    '    $current = Get-CimInstance -Query ("SELECT Handle, ProcessId, ParentProcessId, CreationDate, CommandLine FROM Win32_Process WHERE ProcessId = " + $processId)',
    '    $currentOwner = Invoke-CimMethod -InputObject $current -MethodName GetOwnerSid',
    '    $afterCwd = [MonitorProcessDirectory]::ReadDirectory($processId)',
    '    if (!$current -or $currentOwner.Sid -ne $sid -or $current.CreationDate -ne $initial.CreationDate -or !$afterCwd -or !([IO.Path]::GetFullPath($afterCwd).TrimEnd([IO.Path]::DirectorySeparatorChar)).Equals($cwd, [StringComparison]::OrdinalIgnoreCase)) { $partial = $true; continue }',
    '    $command = [string]$current.CommandLine',
    '    if (!$command -or $command.Length -gt 16384) { $partial = $true; continue }',
    '    $rows.Add(@{ pid = $processId; parentPid = [int]$current.ParentProcessId; cwd = $cwd; command = $command; startedAt = $current.CreationDate.ToUniversalTime().ToString("o") })',
    '  } catch { $partial = $true }',
    '}',
    '@{ processes = @($rows.ToArray()); partial = $partial } | ConvertTo-Json -Compress -Depth 3',
  ].join('\n');
}

export function parseWindowsLocalProcesses(
  value: string,
  roots: readonly string[]
): LocalProcessRead {
  const parsed: unknown = JSON.parse(value);
  if (
    !parsed ||
    typeof parsed !== 'object' ||
    !('processes' in parsed) ||
    !Array.isArray(parsed.processes)
  )
    return { processes: [], coverage: 'unavailable' };
  let partial =
    !('partial' in parsed) ||
    parsed.partial !== false ||
    parsed.processes.length > MAX_LOCAL_PROCESSES;
  const processes: LocalProcessRecord[] = [];
  for (const value of parsed.processes.slice(0, MAX_LOCAL_PROCESSES) as unknown[]) {
    if (!value || typeof value !== 'object') {
      partial = true;
      continue;
    }
    const row = value as Record<string, unknown>;
    const startedAt = typeof row.startedAt === 'string' ? Date.parse(row.startedAt) : NaN;
    if (
      typeof row.pid !== 'number' ||
      !Number.isSafeInteger(row.pid) ||
      row.pid <= 0 ||
      typeof row.parentPid !== 'number' ||
      !Number.isSafeInteger(row.parentPid) ||
      row.parentPid < 0 ||
      typeof row.cwd !== 'string' ||
      !containingProcessRoot(row.cwd, roots) ||
      typeof row.command !== 'string' ||
      !row.command ||
      row.command.length > MAX_PROCESS_COMMAND_BYTES ||
      !Number.isFinite(startedAt)
    ) {
      partial = true;
      continue;
    }
    processes.push({
      pid: row.pid,
      parentPid: row.parentPid,
      cwd: row.cwd,
      command: row.command,
      startedAt,
      startIdentity: `windows:${startedAt}`,
    });
  }
  return { processes, coverage: partial ? 'partial' : 'complete' };
}

export async function readWindowsLocalProcesses(
  roots: readonly string[],
  signal: AbortSignal
): Promise<LocalProcessRead> {
  const script = windowsLocalProcessScript(roots);
  const output = await localProcessProbe(
    'powershell.exe',
    [
      '-NoProfile',
      '-NonInteractive',
      '-EncodedCommand',
      Buffer.from(script, 'utf16le').toString('base64'),
    ],
    signal,
    4 * 1024 * 1024
  );
  return parseWindowsLocalProcesses(output, roots);
}
