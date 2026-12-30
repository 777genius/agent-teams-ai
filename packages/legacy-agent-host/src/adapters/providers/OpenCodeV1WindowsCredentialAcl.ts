import { execFileSync } from 'node:child_process';
import path from 'node:path';

type Rule = { sid: string; type: string; rights?: number; inheritOnly?: boolean };
type Snapshot = { path: string; userSid: string; ownerSid: string; rules: Rule[] };
const installer = 'S-1-5-80-956008885-3418522649-1831038044-1853292631-2271478464';
const sid = (value: string) => {
  if (typeof value !== 'string' || !/^S-1-(?:0|[1-9]\d{0,14}|0x[\da-fA-F]{12})(?:-(?:0|[1-9]\d{0,9})){1,15}$/u.test(value)) return false;
  const [, , authority, ...rest] = value.split('-');
  return Number(authority) <= 0xffffffffffff && rest.every(part => Number(part) <= 0xffffffff);
};

/** Validate exact ordered observations from the current Windows user's token. */
export function validateWindowsCredentialAcls(paths: readonly string[], value: unknown): void {
  const rows = Array.isArray(value) ? value : [value];
  if (paths.length < 2 || rows.length !== paths.length) throw new Error('Credential ACL unavailable');
  let user: string | undefined;
  const readOrCreateDirectory = 1 | 4 | 8 | 32 | 128 | 131072 | 1048576 | 0x80000000 | 0x20000000;
  if (process.env.TEST_ISSUE1316_ACL_DIAGNOSTIC === "1") console.error("TEST-ACL-SUMMARY", JSON.stringify(rows.map((row, index) => {
    const r = row as Snapshot;
    const role = (principal: string) => principal === r.userSid ? "user" : principal === "S-1-5-18" ? "system" :
      principal === "S-1-5-32-544" ? "admins" : principal === installer ? "installer" : "other";
    return { index, owner: role(r.ownerSid), rules: Array.isArray(r.rules) ? r.rules.map(rule => ({
      principal: role(rule.sid), type: rule.type, rights: rule.rights, inheritOnly: rule.inheritOnly,
    })) : null };
  })));
  for (const [index, item] of rows.entries()) {
    if (!item || typeof item !== 'object') throw new Error('Credential ACL unavailable');
    const row = item as Snapshot;
    if (row.path !== paths[index] || !sid(row.userSid) || (user !== undefined && row.userSid !== user) ||
      !Array.isArray(row.rules) || !row.rules.length) throw new Error('Credential ACL unavailable');
    user = row.userSid;
    const trusted = [user, 'S-1-5-18', 'S-1-5-32-544', installer];
    if (!trusted.includes(row.ownerSid)) throw new Error('Credential ACL unavailable');
    for (const rule of row.rules) {
      if (!rule || !sid(rule.sid) || !['Allow', 'Deny'].includes(rule.type) || typeof rule.inheritOnly !== 'boolean')
        throw new Error('Credential ACL unavailable');
      if (rule.type === 'Deny' || rule.inheritOnly || trusted.includes(rule.sid)) continue;
      if (!Number.isSafeInteger(rule.rights) || rule.rights! < -0x80000000 || rule.rights! > 0xffffffff ||
        (rule.rights! & ~readOrCreateDirectory) !== 0) throw new Error('Credential ACL unavailable');
    }
    if (index === 0 || index === paths.length - 1) {
      if (![user, 'S-1-5-32-544'].includes(row.ownerSid) ||
        !row.rules.some(rule => rule.sid === user && rule.type === 'Allow') ||
        row.rules.some(rule => rule.type !== 'Allow' || ![user, 'S-1-5-18', 'S-1-5-32-544'].includes(rule.sid)))
        throw new Error('Credential ACL unavailable');
    }
  }
}

/** Metadata only. Read one private directory, every ancestor, and the selected key in one process. */
export function assertWindowsCredentialAcls(paths: readonly string[], file: string): void {
  try {
    const all = [...paths, file];
    const literals = all.map(value => `'${value.replace(/'/gu, "''")}'`).join(',');
    const bootstrap = "$ErrorActionPreference='Stop'; $PSModuleAutoLoadingPreference='None'; $env:PSModulePath=[System.IO.Path]::Combine($PSHOME,'Modules'); Import-Module -Name ([System.IO.Path]::Combine($PSHOME,'Modules\\Microsoft.PowerShell.Utility\\Microsoft.PowerShell.Utility.psd1')) -ErrorAction Stop; ";
    const script = `$u=[System.Security.Principal.WindowsIdentity]::GetCurrent().User.Value; @(${literals}) | ForEach-Object { $p=$_; $a=if ([System.IO.Directory]::Exists($p)) { [System.IO.Directory]::GetAccessControl($p) } else { [System.IO.File]::GetAccessControl($p) }; @{path=$p;userSid=$u;ownerSid=$a.GetOwner([System.Security.Principal.SecurityIdentifier]).Value;rules=@($a.GetAccessRules($true,$true,[System.Security.Principal.SecurityIdentifier]) | ForEach-Object { @{sid=$_.IdentityReference.Value;type=$_.AccessControlType.ToString();rights=[long]$_.FileSystemRights;inheritOnly=[bool]($_.PropagationFlags -band [System.Security.AccessControl.PropagationFlags]::InheritOnly)} })} } | ConvertTo-Json -Compress -Depth 5`;
    const root = process.env.SystemRoot ?? 'C:\\Windows';
    const psHome = path.win32.join(root, 'System32', 'WindowsPowerShell', 'v1.0');
    const output = execFileSync(path.win32.join(psHome, 'powershell.exe'), ['-NoProfile', '-NonInteractive', '-EncodedCommand',
      Buffer.from(bootstrap + script, 'utf16le').toString('base64')], { encoding: 'utf8', timeout: 10_000, maxBuffer: 1024 * 1024,
      windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], env: { SystemRoot: root, WINDIR: root,
        PATH: path.win32.join(root, 'System32'), PSModulePath: path.win32.join(psHome, 'Modules'),
        ...(process.env.TEMP ? { TEMP: process.env.TEMP } : {}), ...(process.env.TMP ? { TMP: process.env.TMP } : {}) } });
    validateWindowsCredentialAcls(all, JSON.parse(output) as unknown);
  } catch (error) { console.error('TEST-ACL-ERROR', error instanceof Error ? error.message : typeof error); throw new Error('Credential ACL unavailable'); }
}
