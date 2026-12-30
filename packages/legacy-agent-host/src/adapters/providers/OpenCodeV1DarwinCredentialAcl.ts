import { execFileSync } from 'node:child_process';
import { userInfo } from 'node:os';

/** Mirrors the runtime's macOS metadata-only ACL qualification. */
export function assertSafeDarwinCredentialAcl(file: string, privateObject: boolean): void {
  const listing = execFileSync('/bin/ls', ['-lde', file], {
    encoding: 'utf8', timeout: 5_000, env: { PATH: '/usr/bin:/bin', LC_ALL: 'C' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const lines = listing.trimEnd().split('\n');
  if (!/^[d-][rwxStTs-]{9}[+@]?\s/u.test(lines[0] ?? '')) throw new Error('Credential ACL unavailable');
  const readonly = new Set(['read', 'readattr', 'readextattr', 'readsecurity', 'execute', 'list', 'search',
    'file_inherit', 'directory_inherit', 'limit_inherit', 'only_inherit', 'inherited']);
  for (const line of lines.slice(1)) {
    const entry = /^\s*\d+:\s+(.+?)\s+(allow|deny)\s+(.+)$/u.exec(line);
    if (!entry) throw new Error('Credential ACL unavailable');
    if (entry[2] === 'deny' || [`user:${userInfo().username}`, 'user:root'].includes(entry[1]!)) continue;
    if (privateObject || entry[3]!.split(',').some(right => !readonly.has(right.trim())))
      throw new Error('Credential ACL is not private');
  }
}
