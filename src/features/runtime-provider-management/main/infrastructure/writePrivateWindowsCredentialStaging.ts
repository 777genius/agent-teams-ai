import { execFile } from 'node:child_process';
import { win32 } from 'node:path';

const WRITE_TIMEOUT_MS = 15_000;
const STAGING_PATH_ENV = 'AGENT_TEAMS_CREDENTIAL_STAGING_PATH';

// Windows PowerShell 5.1 supplies the .NET Framework FileStream overload that
// applies the owner and DACL at CreateNew, before any credential bytes exist.
const CREATE_PRIVATE_FILE = `
$ErrorActionPreference = 'Stop'
$identity = $null
$stream = $null
try {
  $identity = [System.Security.Principal.WindowsIdentity]::GetCurrent()
  $user = $identity.User
  if ($null -eq $user) { throw 'Missing current user' }
  $system = [System.Security.Principal.SecurityIdentifier]::new('S-1-5-18')
  $security = [System.Security.AccessControl.FileSecurity]::new()
  $security.SetOwner($user)
  $security.SetAccessRuleProtection($true, $false)
  foreach ($sid in @($user, $system)) {
    $rule = [System.Security.AccessControl.FileSystemAccessRule]::new(
      $sid,
      [System.Security.AccessControl.FileSystemRights]::FullControl,
      [System.Security.AccessControl.InheritanceFlags]::None,
      [System.Security.AccessControl.PropagationFlags]::None,
      [System.Security.AccessControl.AccessControlType]::Allow)
    $security.AddAccessRule($rule)
  }
  $stream = [System.IO.FileStream]::new(
    $env:AGENT_TEAMS_CREDENTIAL_STAGING_PATH,
    [System.IO.FileMode]::CreateNew,
    [System.Security.AccessControl.FileSystemRights]::Write,
    [System.IO.FileShare]::None,
    4096,
    [System.IO.FileOptions]::None,
    $security)
  [System.Console]::OpenStandardInput().CopyTo($stream)
  $stream.Dispose()
  $stream = $null
} catch {
  exit 1
} finally {
  if ($null -ne $stream) { $stream.Dispose() }
  if ($null -ne $identity) { $identity.Dispose() }
}
`;

/** Only stages the leaf; atomicCreateAsync owns syncing, no-replace publication and cleanup. */
export async function writePrivateWindowsCredentialStaging(
  temporaryPath: string,
  data: string | Buffer
): Promise<void> {
  const systemRoot = process.env.SystemRoot;
  if (
    process.platform !== 'win32' ||
    !systemRoot ||
    !win32.isAbsolute(systemRoot) ||
    !/^[a-z]:[\\/]/iu.test(systemRoot) ||
    /[\0\r\n]/u.test(systemRoot)
  )
    throw new Error('Private Windows credential creation is unavailable.');
  const powershell = win32.join(
    systemRoot,
    'System32',
    'WindowsPowerShell',
    'v1.0',
    'powershell.exe'
  );
  await new Promise<void>((resolve, reject) => {
    let inputFailed = false;
    const child = execFile(
      powershell,
      [
        '-NoLogo',
        '-NoProfile',
        '-NonInteractive',
        '-EncodedCommand',
        Buffer.from(CREATE_PRIVATE_FILE, 'utf16le').toString('base64'),
      ],
      {
        env: { SystemRoot: systemRoot, windir: systemRoot, [STAGING_PATH_ENV]: temporaryPath },
        timeout: WRITE_TIMEOUT_MS,
        maxBuffer: 1_024,
        windowsHide: true,
      },
      (error) => {
        // Never forward process diagnostics: paths, identities and credential bytes
        // are outside this error contract. Settle only after the writer has exited.
        if (error || inputFailed)
          reject(new Error('Private Windows provider credential creation failed.'));
        else resolve();
      }
    );
    if (!child.stdin) {
      inputFailed = true;
      child.kill();
      return;
    }
    child.stdin.once('error', () => {
      inputFailed = true;
      child.kill();
    });
    // Raw stdin preserves the existing UTF-8/binary bytes without putting the
    // credential in the process command line, environment, or a second file.
    child.stdin.end(data);
  });
}
