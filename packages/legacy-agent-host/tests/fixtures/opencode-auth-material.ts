import assert from 'node:assert/strict';
import { existsSync, lstatSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { managementDigest } from '../../dist/management/identity.js';
import type { OpenCodeManagementProfile } from '../../dist/management/profile.js';

/** Independent historical fixture material; only the calling test's owned temporary namespace. */
export function testOpenCodeAuthMaterial(
  profile: Pick<OpenCodeManagementProfile, 'environment' | 'accountBinding'>, providerId: string,
) {
  const data = profile.environment.XDG_DATA_HOME!, home = profile.environment.HOME!;
  const identity = (path: string) => {
    const stat = lstatSync(path);
    assert.equal(stat.isDirectory(), true);
    assert.equal(stat.isSymbolicLink(), false);
    return { dev: stat.dev, ino: stat.ino };
  };
  const namespace = [...new Map([data, home].map(path => [path, identity(path)] as const))];
  const directory = join(data, 'opencode'), auth = join(directory, 'auth.json');
  const directories = existsSync(directory) ? [identity(directory)] : [];
  const store: unknown = existsSync(auth) ? JSON.parse(readFileSync(auth, 'utf8')) : {};
  assert.ok(store !== null && typeof store === 'object' && !Array.isArray(store));
  return { accountBinding: profile.accountBinding, providerId, namespace, directories,
    value: Object.hasOwn(store, providerId) ? Reflect.get(store, providerId) as unknown : null };
}

/** Author or compare actual pre-upgrade fixture rows; never used by production preparation. */
export const testLegacyOpenCodeAuthDigest = (
  profile: Pick<OpenCodeManagementProfile, 'environment' | 'accountBinding'>, providerId: string,
) => managementDigest(testOpenCodeAuthMaterial(profile, providerId));
