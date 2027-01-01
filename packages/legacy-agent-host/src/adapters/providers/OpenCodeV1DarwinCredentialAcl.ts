import { execFileSync } from 'node:child_process';
import { userInfo } from 'node:os';

type CredentialAclTarget = Readonly<{ path: string; privateObject: boolean }>;

/** One metadata-only ls reads the ordered objects; no credential bytes cross the process boundary. */
export function assertSafeDarwinCredentialAcls(targets: readonly CredentialAclTarget[]): void {
  if (!targets.length) throw new Error('Credential ACL unavailable');
  const listing = execFileSync('/bin/ls', ['-ldef', '--', ...targets.map(target => target.path)], {
    encoding: 'utf8', timeout: 5_000, maxBuffer: 1024 * 1024,
    env: { PATH: '/usr/bin:/bin', LC_ALL: 'C' }, stdio: ['ignore', 'pipe', 'pipe'],
  });
  validateDarwinCredentialAclListing(listing, targets, userInfo().username);
}

/** Reject missing, reordered or malformed ls output rather than guessing path ownership. */
export function validateDarwinCredentialAclListing(listing: string, targets: readonly CredentialAclTarget[], username: string): void {
  if (!targets.length || !username) throw new Error('Credential ACL unavailable');
  const readonly = new Set(['read', 'readattr', 'readextattr', 'readsecurity', 'execute', 'list', 'search',
    'file_inherit', 'directory_inherit', 'limit_inherit', 'only_inherit', 'inherited']);
  const trusted = [`user:${username}`, 'user:root'];
  let index = -1;
  for (const line of listing.trimEnd().split('\n')) {
    if (/^[d-][rwxStTs-]{9}[+@]?\s/u.test(line)) {
      index++;
      const target = targets[index];
      if (!target || !line.endsWith(' ' + target.path)) throw new Error('Credential ACL unavailable');
      continue;
    }
    const entry = /^\s*\d+:\s+(.+?)\s+(allow|deny)\s+(.+)$/u.exec(line);
    const target = targets[index];
    if (!entry || !target) throw new Error('Credential ACL unavailable');
    if (entry[2] === 'deny' || trusted.includes(entry[1]!)) continue;
    if (target.privateObject || entry[3]!.split(',').some(right => !readonly.has(right.trim())))
      throw new Error('Credential ACL is not private');
  }
  if (index !== targets.length - 1) throw new Error('Credential ACL unavailable');
}
