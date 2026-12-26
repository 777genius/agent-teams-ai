import { lstatSync, realpathSync } from 'node:fs';

import { FileHostFingerprintIdentity } from '../../../../packages/legacy-agent-host/src/adapters/profile/FileHostFingerprintIdentity';
import { prepareOpenCodeProbeAccount } from '../../../../packages/legacy-agent-host/src/composition/openCodeProbeAccount';
import { ManagementCommandError } from '../../../../packages/legacy-agent-host/src/management/commandRecords';
import { managementDigest } from '../../../../packages/legacy-agent-host/src/management/identity';
import { PreparedManagementTarget } from '../../../../packages/legacy-agent-host/src/management/PreparedManagementTarget';

import type { CapturedHostFingerprintIdentity } from '../../../../packages/legacy-agent-host/src/adapters/profile/FileHostFingerprintIdentity';
import type { ModelProbeInput } from '../../../../packages/legacy-agent-host/src/management/ModelProbeOwner';
import type { OpenCodeManagementProfile } from '../../../../packages/legacy-agent-host/src/management/profile';

const held = (): never => { throw new ManagementCommandError('held'); };

/** Fresh isolated TEST roots only; production Header adoption is not exercised here. */
export function captureMainProbeFingerprintIdentity(root: string) {
  const store = new FileHostFingerprintIdentity(root,
    { ownerId: 'TEST-main-owner', profileId: 'TEST-main-profile' }, () => {});
  return store.readExisting() ?? store.createInitial(() => {});
}

/** Source module instances match Vitest's existing native-boundary mocks; all proofs are real. */
export async function prepareMainOpenCodeProbeAccount(
  profile: OpenCodeManagementProfile,
  input: ModelProbeInput,
  identity: CapturedHostFingerprintIdentity,
  preparationCurrent: () => boolean = () => true
) {
  const directories = [...new Set([profile.cwd, ...[
    'HOME', 'XDG_CONFIG_HOME', 'XDG_DATA_HOME', 'XDG_CACHE_HOME',
  ].flatMap(name => profile.environment[name] === undefined ? [] : [profile.environment[name]!])])]
    .map(path => {
      const stat = lstatSync(path);
      if (!stat.isDirectory() || stat.isSymbolicLink() || realpathSync(path) !== path) held();
      return { path, dev: stat.dev, ino: stat.ino };
    });
  const lifetime = () => {
    identity.assertCurrent();
    for (const original of directories) {
      const stat = lstatSync(original.path);
      if (!stat.isDirectory() || stat.isSymbolicLink() || realpathSync(original.path) !== original.path ||
          stat.dev !== original.dev || stat.ino !== original.ino) held();
    }
  };
  const operation = () => { if (!preparationCurrent()) held(); };
  const isCurrent = () => { try { lifetime(); return true; } catch { return false; } };
  operation();
  const target = await PreparedManagementTarget.create(profile, {
    resourceId: managementDigest({ kind: 'TEST-main-opencode-resource', accountBinding: profile.accountBinding,
      directories: directories.map(directory => directory.path) }), directories,
  }, identity.value.fingerprintKdf, lifetime, operation);
  const account = await prepareOpenCodeProbeAccount({
    profile, input, inputMode: 'probe', target, isCurrent,
    assertOperationOriginal: () => { lifetime(); operation(); },
  });
  operation();
  return { target, account };
}
