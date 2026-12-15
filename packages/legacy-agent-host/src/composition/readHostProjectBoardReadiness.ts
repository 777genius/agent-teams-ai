import { TeamOwnerStore } from '../adapters/team/TeamOwnerStore.js';
import { assertRuntimeCaptureRecordScope, readRuntimeCaptureRecord,
  readRuntimeCaptureSourceOriginal } from './retainedRuntimeCapture.js';
import type { HostedTeam } from './MemberEntry.js';
import type { TeamHostProfile } from './teamHostProfile.js';
import type { StoppedImportContext } from '../stopped-team-import/contracts.js';

/** Read only the original published import or retained launch owner facts; never qualify on a GET. */
export function readHostProjectBoardReadiness(options: {
  profile: TeamHostProfile;
  assertCurrent(): void;
  importOrigin?(teamId: string, contextId: string): StoppedImportContext | null;
}, team: HostedTeam): boolean {
  options.assertCurrent();
  const { profile } = options;
  const store = new TeamOwnerStore(profile.owner.storageRoot, team.definition.binding.teamName, { createNamespace: false });
  let ready = team.owner.withLaunchAuthority(profile.principalId, 'read', (_revision, original) => {
    const record = readRuntimeCaptureRecord({ directory: store.directory, read: original.read }, team.definition.scope.runId);
    assertRuntimeCaptureRecordScope(team, record);
    return record?.cohortReady !== undefined;
  });
  for (const registration of team.owner.runtimeCaptures(profile.principalId))
    readRuntimeCaptureSourceOriginal(profile, team, registration, (_source, record) => {
      ready ||= record.cohortReady !== undefined;
      return undefined;
    });
  ready ||= options.importOrigin?.(team.definition.binding.teamId, team.definition.scope.projectId) != null;
  options.assertCurrent();
  return ready;
}
