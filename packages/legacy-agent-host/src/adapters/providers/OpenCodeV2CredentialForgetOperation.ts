import { ManagementCommandError } from '../../management/commandRecords.js';
import { OpenCodeV2CredentialScope } from './OpenCodeV2CredentialScope.js';

import type { CredentialCommand } from '../../management/CredentialCommandOwner.js';
import type { OpenCodeManagementProfile } from '../../management/profile.js';

const held = (): never => { throw new ManagementCommandError('held'); };

/** Explicit user removal of one provider's managed V2 key; no connect, probe or rollback. */
export function createOpenCodeV2CredentialForgetOperation(
  profile: OpenCodeManagementProfile,
  command: Extract<CredentialCommand, { kind: 'credential.forget' }>,
  isCurrent: () => boolean
) {
  if (profile.nativeGeneration !== 'v2' || !profile.embedded)
    throw new ManagementCommandError('invalid');
  let sealed = false;
  const ownerCurrent = () => !sealed && isCurrent();
  const scope = new OpenCodeV2CredentialScope(profile, command.providerId, ownerCurrent);
  const publication = scope.prepareForget();
  async function close(): Promise<boolean> {
    sealed = true;
    return true;
  }
  async function run(): Promise<{ ok: boolean; settled: boolean; rejected?: boolean }> {
    let settled = false;
    try {
      if (!ownerCurrent()) held();
      // Nothing left to remove is the completed outcome of the same explicit request.
      if (publication.before.present) publication.forget();
      settled = true;
      return { ok: true, settled: true };
    } catch {
      return { ok: false, settled };
    }
  }
  return { run, close };
}
