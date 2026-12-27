import { isDeepStrictEqual } from 'node:util';

import type { CapturedHostFingerprintIdentity } from '../adapters/profile/FileHostFingerprintIdentity.js';
import type {
  HostLauncherSourceSelection,
  RuntimeSourceProcessOrigin,
} from '../composition/runtimeSourceProcessOrigin.js';

export function matchesWindowsLaunchSourceOrigin(
  selected: HostLauncherSourceSelection | undefined,
  origin: RuntimeSourceProcessOrigin | undefined,
  header: CapturedHostFingerprintIdentity
): boolean {
  if (!selected || !origin) return selected === origin;
  if (selected.sourceId !== origin.sourceId || selected.revision !== origin.revision) return false;

  const source = origin.origin;
  if (selected.kind === 'management-source') {
    return (
      source.kind === 'management' &&
      selected.profileId === source.profileId &&
      selected.configRevision === source.configRevision
    );
  }
  return (
    source.kind === 'runtime' &&
    isDeepStrictEqual(selected.scope, source.scope) &&
    selected.memberId === source.memberId &&
    selected.projectPath === source.projectPath &&
    selected.scope.teamId === source.teamId &&
    (!source.baseIdentity ||
      isDeepStrictEqual(source.baseIdentity.fingerprintKdf, header.value.fingerprintKdf))
  );
}
