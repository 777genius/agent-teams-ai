import { lstatSync, realpathSync } from 'node:fs';

import { FileHostFingerprintIdentity } from '../../dist/adapters/profile/FileHostFingerprintIdentity.js';

import { OpenCodeV2CredentialScope } from '../../dist/adapters/providers/OpenCodeV2CredentialScope.js';
import { PreparedOpenCodeV2Credential } from '../../dist/adapters/providers/PreparedOpenCodeV2Credential.js';
import { prepareOpenCodeProbeAccount } from '../../dist/composition/openCodeProbeAccount.js';
import { ManagementCommandError } from '../../dist/management/commandRecords.js';
import { managementDigest } from '../../dist/management/identity.js';
import { PreparedManagementTarget } from '../../dist/management/PreparedManagementTarget.js';
import type { OpenCodeManagementProfile } from '../../dist/management/profile.js';
import type { SecretFingerprintKdf } from '../../dist/management/secretFingerprint.js';

export const testOpenCodeFingerprintKdf: SecretFingerprintKdf = { version: 1, salt: '11'.repeat(16) };
const held = (): never => { throw new ManagementCommandError('held'); };

/** Actual nominal proofs in TEST directories; no native constructor or fabricated capability. */
export async function prepareOpenCodeTestAccount(
  profile: OpenCodeManagementProfile,
  input: Parameters<typeof prepareOpenCodeProbeAccount>[0]['input'],
  isCurrent: () => boolean = () => true,
  options: Pick<Parameters<typeof prepareOpenCodeProbeAccount>[0],
    'capturedOrigin' | 'inputMode' | 'configurationPurpose' | 'retainedReadinessOrigin'> = {}
) {
  const directories = [...new Set([profile.cwd, ...[
    'HOME', 'XDG_CONFIG_HOME', 'XDG_DATA_HOME', 'XDG_CACHE_HOME',
  ].flatMap(name => profile.environment[name] === undefined ? [] : [profile.environment[name]!])])]
    .map(path => {
      const value = lstatSync(path);
      if (!value.isDirectory() || value.isSymbolicLink() || realpathSync(path) !== path) held();
      return { path, dev: value.dev, ino: value.ino };
    });
  const assertCurrent = () => {
    if (!isCurrent()) held();
    for (const original of directories) {
      const value = lstatSync(original.path);
      if (!value.isDirectory() || value.isSymbolicLink() || realpathSync(original.path) !== original.path ||
          value.dev !== original.dev || value.ino !== original.ino) held();
    }
  };
  const target = await PreparedManagementTarget.create(profile, {
    resourceId: managementDigest({ kind: 'TEST-opencode-resource', accountBinding: profile.accountBinding,
      directories: directories.map(value => value.path) }), directories,
  }, testOpenCodeFingerprintKdf, assertCurrent);
  const account = await prepareOpenCodeProbeAccount({
    profile, input, target, isCurrent, assertOperationOriginal: assertCurrent, ...options,
  });
  return { target, account };
}

export async function prepareOpenCodeTestAuth(
  profile: Pick<OpenCodeManagementProfile, 'environment' | 'accountBinding'>,
  providerId: string,
  isCurrent: () => boolean = () => true
) {
  const assertCurrent = () => { if (!isCurrent()) held(); };
  return PreparedOpenCodeV2Credential.fresh(
    new OpenCodeV2CredentialScope(profile, providerId, isCurrent).capture(),
    assertCurrent, testOpenCodeFingerprintKdf
  );
}

/** Fresh isolated TEST roots only; production adoption policy is not exercised by this helper. */
export function captureOpenCodeTestFingerprintIdentity(root: string) {
  const store = new FileHostFingerprintIdentity(root, { ownerId: 'TEST-owner', profileId: 'TEST-host' }, () => {});
  return store.readExisting() ?? store.createInitial(() => {});
}
