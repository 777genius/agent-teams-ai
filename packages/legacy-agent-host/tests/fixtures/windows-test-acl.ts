import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { lstat, realpath, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';

export class WindowsTestAclError extends Error {
  /** Finite process metadata only; never include command, stderr, paths or credentials. */
  static fromProcessFailure(error: unknown): WindowsTestAclError {
    let phase = 'startup';
    let reason = 'process_failure';
    let errno = 'none';
    let exit = 'none';
    let detail = 'none';
    let leafCheck: string | undefined;
    let ownerKind = 'unknown';
    let observerTokenOwnerMatch = 'unknown';
    let nodePrimaryOwnerKind = 'unknown';
    let nodePrimaryUserMatch = 'unknown';
    if (typeof error === 'object' && error !== null) {
      if ('stdout' in error && typeof error.stdout === 'string') {
        for (const line of error.stdout.split(/\r?\n/)) {
          if (/^phase:(owner|set_acl|read_acl|verify_acl)$/.test(line)) phase = line.slice(6);
          if (/^detail:leaf-(dacl|owner|principal|access|rights|propagation)$/.test(line))
            detail = line.slice(7);
          if (
            /^check:(leaf_dacl_missing|leaf_raw_ace_count|leaf_rule_count|leaf_owner_mismatch|leaf_principal_count|leaf_access_type|leaf_rights|leaf_propagation)$/.test(line)
          )
            leafCheck = line.slice(6);
          if (/^leaf-owner-kind:(user|system|administrators|other|unknown)$/.test(line))
            ownerKind = line.slice('leaf-owner-kind:'.length);
          if (/^leaf-observer-token-owner-match:(true|false|unknown)$/.test(line))
            observerTokenOwnerMatch = line.slice('leaf-observer-token-owner-match:'.length);
          if (/^leaf-node-primary-owner-kind:(user|system|administrators|other|unknown)$/.test(line))
            nodePrimaryOwnerKind = line.slice('leaf-node-primary-owner-kind:'.length);
          if (/^leaf-node-primary-user-match:(true|false|unknown)$/.test(line))
            nodePrimaryUserMatch = line.slice('leaf-node-primary-user-match:'.length);
        }
      }
      if ('code' in error) {
        if (typeof error.code === 'string' && /^E[A-Z0-9_]{1,48}$/.test(error.code)) {
          errno = error.code;
          reason =
            error.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER' ? 'output_limit' : 'spawn_failure';
        } else if (
          typeof error.code === 'number' &&
          Number.isInteger(error.code) &&
          error.code >= -2147483648 &&
          // Node preserves Windows GetExitCodeProcess DWORD values as numbers.
          error.code <= 4294967295
        ) {
          reason = 'process_exit';
          exit = String(error.code);
        }
      }
      if (
        reason === 'process_failure' &&
        'killed' in error &&
        error.killed === true &&
        'signal' in error &&
        error.signal === 'SIGTERM'
      )
        reason = 'timeout';
    }
    const owner =
      detail === 'leaf-owner'
        ? `; owner_kind=${ownerKind}; observer_token_owner_match=${observerTokenOwnerMatch}` +
          `; node_primary_owner_kind=${nodePrimaryOwnerKind}; node_primary_user_match=${nodePrimaryUserMatch}`
        : '';
    return new WindowsTestAclError(
      `Private Windows TEST ACL qualification failed: reason=${reason}; phase=${phase}; errno=${errno}; exit=${exit}; detail=${detail}${leafCheck === undefined ? '' : `; check=${leafCheck}`}${owner}`
    );
  }
}

/** Fresh Windows TEST directories need an explicit private DACL before auth is
 * written. POSIX mode bits alone do not enforce this boundary on Windows. */
export async function protectWindowsTestDirectory(directory: string): Promise<void> {
  assert.equal(process.platform, 'win32');
  assert(path.isAbsolute(directory) && /(?:^|[\\/])TEST-[^\\/]+(?:[\\/]|$)/.test(directory));
  const stat = await lstat(directory);
  assert(stat.isDirectory() && !stat.isSymbolicLink());
  assert.equal(await realpath(directory), directory);
  const script = `
$ErrorActionPreference = 'Stop'
[Console]::Out.WriteLine('phase:owner')
$sid = [System.Security.Principal.WindowsIdentity]::GetCurrent().User
$system = [System.Security.Principal.SecurityIdentifier]::new('S-1-5-18')
$acl = [System.Security.AccessControl.DirectorySecurity]::new()
$acl.SetOwner($sid)
$acl.SetAccessRuleProtection($true, $false)
$inherit = [System.Security.AccessControl.InheritanceFlags]::ContainerInherit -bor [System.Security.AccessControl.InheritanceFlags]::ObjectInherit
foreach ($principal in @($sid, $system)) {
  $acl.AddAccessRule([System.Security.AccessControl.FileSystemAccessRule]::new($principal, 'FullControl', $inherit, 'None', 'Allow'))
}
[Console]::Out.WriteLine('phase:set_acl')
Set-Acl -LiteralPath $env:OPENCODE_TEST_AUTH_DIRECTORY -AclObject $acl
[Console]::Out.WriteLine('phase:read_acl')
$observed = Get-Acl -LiteralPath $env:OPENCODE_TEST_AUTH_DIRECTORY
[Console]::Out.WriteLine('phase:verify_acl')
if (!$observed.AreAccessRulesProtected -or $observed.GetOwner([System.Security.Principal.SecurityIdentifier]).Value -ne $sid.Value) { throw 'Private TEST ACL missing' }
$rules = @($observed.GetAccessRules($true, $true, [System.Security.Principal.SecurityIdentifier]))
if ($rules.Count -ne 2) { throw 'Unexpected TEST access rule' }
foreach ($rule in $rules) {
  if ($rule.IdentityReference.Value -notin @($sid.Value, $system.Value) -or $rule.AccessControlType -ne 'Allow' -or $rule.FileSystemRights -ne 'FullControl' -or $rule.InheritanceFlags -ne $inherit -or $rule.PropagationFlags -ne 'None' -or $rule.IsInherited) { throw 'Unexpected TEST access rule' }
}
`;
  await runWindowsTestAcl(directory, script);
}

async function runWindowsTestAcl(directory: string, script: string): Promise<string> {
  const programFiles = process.env.ProgramFiles;
  assert(programFiles && path.win32.isAbsolute(programFiles));
  const powershellRoot = path.win32.join(programFiles, 'PowerShell', '7');
  const env: NodeJS.ProcessEnv = {
    OPENCODE_TEST_AUTH_DIRECTORY: directory,
    OPENCODE_TEST_ACL_NODE_PID: String(process.pid),
  };
  for (const key of ['SystemRoot', 'WINDIR', 'PATH', 'Path', 'PATHEXT', 'COMSPEC', 'TMP', 'TEMP']) {
    if (process.env[key]) env[key] = process.env[key];
  }
  env.PSModulePath = path.win32.join(powershellRoot, 'Modules');
  try {
    const result = await promisify(execFile)(
      path.win32.join(powershellRoot, 'pwsh.exe'),
      ['-NoProfile', '-NonInteractive', '-Command', script],
      {
        env,
        timeout: 15_000,
        maxBuffer: 4096,
      }
    );
    return result.stdout;
  } catch (error: unknown) {
    throw WindowsTestAclError.fromProcessFailure(error);
  }
}

/** Observe an actual product-created TEST leaf. This never changes its DACL. */
export async function assertWindowsTestFileAcl(file: string): Promise<{
  ownerSid: string;
  rules: { sid: string; rights: string; propagation: string; inherited: boolean }[];
}> {
  assert.equal(process.platform, 'win32');
  assert(path.isAbsolute(file) && /(?:^|[\\/])TEST-[^\\/]+(?:[\\/]|$)/.test(file));
  const before = await lstat(file, { bigint: true });
  assert(before.isFile() && !before.isSymbolicLink() && before.nlink === 1n);
  assert.equal(await realpath(file), file);
  const output = await runWindowsTestAcl(
    file,
    `
$ErrorActionPreference = 'Stop'
[Console]::Out.WriteLine('phase:owner')
$sid = [System.Security.Principal.WindowsIdentity]::GetCurrent().User
$system = [System.Security.Principal.SecurityIdentifier]::new('S-1-5-18')
[Console]::Out.WriteLine('phase:read_acl')
$observed = Get-Acl -LiteralPath $env:OPENCODE_TEST_AUTH_DIRECTORY
$raw = [System.Security.AccessControl.RawSecurityDescriptor]::new($observed.GetSecurityDescriptorBinaryForm(), 0)
$rules = @($observed.GetAccessRules($true, $true, [System.Security.Principal.SecurityIdentifier]))
[Console]::Out.WriteLine('phase:verify_acl')
if ($null -eq $raw.DiscretionaryAcl) { [Console]::Out.WriteLine('detail:leaf-dacl'); [Console]::Out.WriteLine('check:leaf_dacl_missing'); throw 'Private TEST file ACL missing' }
if ($raw.DiscretionaryAcl.Count -ne 2) { [Console]::Out.WriteLine('detail:leaf-dacl'); [Console]::Out.WriteLine('check:leaf_raw_ace_count'); throw 'Private TEST file ACL missing' }
if ($rules.Count -ne 2) { [Console]::Out.WriteLine('detail:leaf-dacl'); [Console]::Out.WriteLine('check:leaf_rule_count'); throw 'Private TEST file ACL missing' }
if ($observed.GetOwner([System.Security.Principal.SecurityIdentifier]).Value -ne $sid.Value) {
  [Console]::Out.WriteLine('detail:leaf-owner')
  [Console]::Out.WriteLine('check:leaf_owner_mismatch')
  $leafOwnerKind = 'unknown'
  $observerTokenOwnerMatch = 'unknown'
  try {
    $leafOwner = $raw.Owner.Value
    if ($leafOwner -eq $sid.Value) { $leafOwnerKind = 'user' }
    elseif ($leafOwner -eq $system.Value) { $leafOwnerKind = 'system' }
    elseif ($leafOwner -eq 'S-1-5-32-544') { $leafOwnerKind = 'administrators' }
    elseif ($null -ne $leafOwner) { $leafOwnerKind = 'other' }
    # This is the observing PowerShell token, not the original Node creator.
    $observerTokenOwner = [System.Security.Principal.WindowsIdentity]::GetCurrent().Owner
    if ($null -ne $observerTokenOwner -and $null -ne $leafOwner) {
      $observerTokenOwnerMatch = ($observerTokenOwner.Value -eq $leafOwner).ToString().ToLowerInvariant()
    }
  } catch { }
  [Console]::Out.WriteLine('leaf-owner-kind:' + $leafOwnerKind)
  [Console]::Out.WriteLine('leaf-observer-token-owner-match:' + $observerTokenOwnerMatch)
  # This observes the calling Node primary token now, not its file-creating worker's token.
  $nodePrimaryOwnerKind = 'unknown'
  $nodePrimaryUserMatch = 'unknown'
  $nodeProcessHandle = [IntPtr]::Zero
  $nodeTokenHandle = [IntPtr]::Zero
  $nodeIdentity = $null
  try {
    [uint32]$nodeProcessId = 0
    if ($env:OPENCODE_TEST_ACL_NODE_PID -cmatch '^[1-9][0-9]{0,9}$' -and
        [uint32]::TryParse($env:OPENCODE_TEST_ACL_NODE_PID, [ref]$nodeProcessId)) {
      $null = Add-Type -TypeDefinition @'
public static class WindowsTestAclNodePrimaryToken {
  [System.Runtime.InteropServices.DllImport("kernel32.dll", SetLastError = true)]
  public static extern System.IntPtr OpenProcess(uint access, bool inheritHandle, uint processId);
  [System.Runtime.InteropServices.DllImport("advapi32.dll", SetLastError = true)]
  [return: System.Runtime.InteropServices.MarshalAs(System.Runtime.InteropServices.UnmanagedType.Bool)]
  public static extern bool OpenProcessToken(System.IntPtr process, uint access, out System.IntPtr token);
  [System.Runtime.InteropServices.DllImport("kernel32.dll", SetLastError = true)]
  [return: System.Runtime.InteropServices.MarshalAs(System.Runtime.InteropServices.UnmanagedType.Bool)]
  public static extern bool CloseHandle(System.IntPtr handle);
}
'@
      $nodeProcessHandle = [WindowsTestAclNodePrimaryToken]::OpenProcess(0x1000, $false, $nodeProcessId)
      if ($nodeProcessHandle -ne [IntPtr]::Zero -and
          [WindowsTestAclNodePrimaryToken]::OpenProcessToken($nodeProcessHandle, 0x0008, [ref]$nodeTokenHandle)) {
        $nodeIdentity = [System.Security.Principal.WindowsIdentity]::new($nodeTokenHandle)
        $nodeUser = $nodeIdentity.User
        $nodeOwner = $nodeIdentity.Owner
        if ($null -ne $nodeUser -and $null -ne $nodeOwner) {
          if ($nodeOwner.Equals($nodeUser)) { $nodePrimaryOwnerKind = 'user' }
          elseif ($nodeOwner.Equals($system)) { $nodePrimaryOwnerKind = 'system' }
          elseif ($nodeOwner.Value -eq 'S-1-5-32-544') { $nodePrimaryOwnerKind = 'administrators' }
          else { $nodePrimaryOwnerKind = 'other' }
          $nodePrimaryUserMatch = if ($nodeUser.Equals($sid)) { 'true' } else { 'false' }
        }
      }
    }
  } catch { } finally {
    try { if ($null -ne $nodeIdentity) { $nodeIdentity.Dispose() } } catch { }
    try { if ($nodeTokenHandle -ne [IntPtr]::Zero) { [void][WindowsTestAclNodePrimaryToken]::CloseHandle($nodeTokenHandle) } } catch { }
    try { if ($nodeProcessHandle -ne [IntPtr]::Zero) { [void][WindowsTestAclNodePrimaryToken]::CloseHandle($nodeProcessHandle) } } catch { }
  }
  try {
    [Console]::Out.WriteLine('leaf-node-primary-owner-kind:' + $nodePrimaryOwnerKind)
    [Console]::Out.WriteLine('leaf-node-primary-user-match:' + $nodePrimaryUserMatch)
  } catch { }
  throw 'Private TEST file ACL missing'
}
foreach ($principal in @($sid, $system)) {
  $selected = @($rules | Where-Object { $_.IdentityReference.Value -eq $principal.Value })
  if ($selected.Count -ne 1) { [Console]::Out.WriteLine('detail:leaf-principal'); [Console]::Out.WriteLine('check:leaf_principal_count'); throw 'Unexpected TEST file access rule' }
  if ($selected[0].AccessControlType -ne 'Allow') { [Console]::Out.WriteLine('detail:leaf-access'); [Console]::Out.WriteLine('check:leaf_access_type'); throw 'Unexpected TEST file access rule' }
  if ($selected[0].FileSystemRights -ne 'FullControl') { [Console]::Out.WriteLine('detail:leaf-rights'); [Console]::Out.WriteLine('check:leaf_rights'); throw 'Unexpected TEST file access rule' }
  if ($selected[0].PropagationFlags -ne 'None') { [Console]::Out.WriteLine('detail:leaf-propagation'); [Console]::Out.WriteLine('check:leaf_propagation'); throw 'Unexpected TEST file access rule' }
}
$receipt = @{ ownerSid = $sid.Value; rules = @($rules | ForEach-Object { @{ sid = $_.IdentityReference.Value; rights = $_.FileSystemRights.ToString(); propagation = $_.PropagationFlags.ToString(); inherited = $_.IsInherited } }) }
[Console]::Out.WriteLine('receipt:' + ($receipt | ConvertTo-Json -Depth 4 -Compress))
`
  );
  const after = await lstat(file, { bigint: true });
  assert(after.isFile() && !after.isSymbolicLink());
  for (const key of ['dev', 'ino', 'size', 'nlink', 'mtimeNs', 'ctimeNs'] as const) {
    assert.equal(after[key], before[key], 'TEST leaf changed during DACL observation');
  }
  const lines = output.split(/\r?\n/).filter((line) => line.startsWith('receipt:'));
  assert.equal(lines.length, 1, 'One native TEST leaf ACL observation required');
  const line = lines[0];
  assert(line !== undefined);
  const value: unknown = JSON.parse(line.slice('receipt:'.length));
  assert(value && typeof value === 'object' && !Array.isArray(value));
  assert.deepEqual(Object.keys(value).sort(), ['ownerSid', 'rules']);
  assert(
    'ownerSid' in value &&
      typeof value.ownerSid === 'string' &&
      /^S-1-(?:\d+-)*\d+$/.test(value.ownerSid)
  );
  assert('rules' in value && Array.isArray(value.rules) && value.rules.length === 2);
  const rules = value.rules.map((rule: unknown) => {
    assert(rule && typeof rule === 'object' && !Array.isArray(rule));
    assert.deepEqual(Object.keys(rule).sort(), ['inherited', 'propagation', 'rights', 'sid']);
    assert('sid' in rule && typeof rule.sid === 'string');
    assert('rights' in rule && rule.rights === 'FullControl');
    assert('propagation' in rule && rule.propagation === 'None');
    assert('inherited' in rule && typeof rule.inherited === 'boolean');
    return {
      sid: rule.sid,
      rights: rule.rights,
      propagation: rule.propagation,
      inherited: rule.inherited,
    };
  });
  assert.deepEqual(rules.map((rule) => rule.sid).sort(), [value.ownerSid, 'S-1-5-18'].sort());
  return { ownerSid: value.ownerSid, rules };
}

/** A synthetic noncredential leaf proves the native oracle rejects extra access. */
export async function qualifyWindowsTestFileAclRefusal(directory: string): Promise<void> {
  assert.equal(process.platform, 'win32');
  assert(path.isAbsolute(directory) && /(?:^|[\\/])TEST-[^\\/]+(?:[\\/]|$)/.test(directory));
  const stat = await lstat(directory);
  assert(stat.isDirectory() && !stat.isSymbolicLink());
  assert.equal(await realpath(directory), directory);
  const file = path.join(directory, `TEST-acl-negative-${randomUUID()}.txt`);
  await writeFile(file, 'TEST noncredential ACL control', { flag: 'wx', mode: 0o600 });
  try {
    await assertWindowsTestFileAcl(file);
    await runWindowsTestAcl(
      file,
      `
$ErrorActionPreference = 'Stop'
$acl = Get-Acl -LiteralPath $env:OPENCODE_TEST_AUTH_DIRECTORY
$everyone = [System.Security.Principal.SecurityIdentifier]::new('S-1-1-0')
$acl.AddAccessRule([System.Security.AccessControl.FileSystemAccessRule]::new($everyone, 'Read', 'Allow'))
Set-Acl -LiteralPath $env:OPENCODE_TEST_AUTH_DIRECTORY -AclObject $acl
`
    );
    await assert.rejects(
      () => assertWindowsTestFileAcl(file),
      (error: unknown) =>
        error instanceof WindowsTestAclError &&
        error.message ===
          'Private Windows TEST ACL qualification failed: reason=process_exit; phase=verify_acl; errno=none; exit=1; detail=leaf-dacl; check=leaf_raw_ace_count'
    );
  } finally {
    await rm(file);
  }
}
