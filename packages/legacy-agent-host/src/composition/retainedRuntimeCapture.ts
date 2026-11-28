import { lstatSync } from 'node:fs';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { TeamOwnerStore } from '../adapters/team/TeamOwnerStore.js';
import { normalizeBinding, runtimeDigest } from '../runtime/identity.js';
import { TeamLaunchError } from '../team-launch/contracts.js';
import { validateLaunchRecord } from '../team-launch/validateLaunchRecord.js';
import { validateMemberSelectionChain } from '../team-launch/memberActions.js';
import { validateNativeLaunchAdditions } from '../team-launch/nativeLaunchAddition.js';
import { liveRosterValidationRecord } from '../team-launch/liveRosterMembership.js';
import { runtimeCaptureSourceSchema, runtimeCaptureRegistration,
  validateRuntimeCaptureMcpArtifacts } from './runtimeCaptureSource.js';
import { RetainedRuntimeRecipeOriginal } from './RetainedRuntimeRecipeOriginal.js';
import type { RuntimeCaptureSource } from './runtimeCaptureSource.js';
import type { TeamHostProfile } from './TeamHost.js';
import type { HostedTeam } from './MemberEntry.js';
import type { TeamLaunchRecord } from '../team-launch/contracts.js';
import type { TeamRuntimeCapture } from '../team/runtimeRegistrationContracts.js';

export function readRuntimeCaptureRecord(store: TeamOwnerStore, launchId: string): TeamLaunchRecord | undefined {
  const path = `launches/${runtimeDigest(launchId)}.json`;
  let stat;
  try {
    stat = lstatSync(join(store.directory, path));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw error;
  }
  if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 1024 * 1024)
    throw new TeamLaunchError('hold', 'capture-record');
  const record = store.read<TeamLaunchRecord>(path);
  if (
    !record ||
    record.schemaVersion !== 1 ||
    !record.definition ||
    record.definition.launchId !== launchId ||
    record.fingerprint !== runtimeDigest(record.definition)
  )
    throw new TeamLaunchError('hold', 'capture-record');
  validateLaunchRecord(liveRosterValidationRecord(record), record.fingerprint, record.definition.members.length);
  validateNativeLaunchAdditions(record);
  validateMemberSelectionChain(record);
  return record;
}


export function assertRuntimeCaptureRecordScope(team: HostedTeam, record: TeamLaunchRecord | undefined): void {
  for (const member of record?.definition.members ?? []) {
    if (!member.binding) continue;
    const binding = normalizeBinding(member.binding);
    if (binding.backendId !== team.definition.binding.backendId ||
        binding.teamId !== team.definition.binding.teamId || binding.runId !== record!.definition.launchId ||
        binding.memberId !== member.memberId)
      throw new TeamLaunchError('hold', 'capture-binding');
  }
}


export function readRetainedRuntimeCaptureSource(profile: TeamHostProfile, team: HostedTeam, registration: TeamRuntimeCapture) {
  const store = new TeamOwnerStore(profile.owner.storageRoot, team.definition.binding.teamName);
  const record = readRuntimeCaptureRecord(store, registration.launchId);
  assertRuntimeCaptureRecordScope(team, record);
  if (
    !record ||
    (record.worktreePreparation &&
      record.worktreePreparation.completedSourceDigest !==
        runtimeDigest(record.definition.capture))
  )
    throw new TeamLaunchError('hold', 'capture-record');
  const source = runtimeCaptureSourceSchema.parse(record.definition.capture);
  if (
    source.commandId !== registration.commandId ||
    source.configurationRevision !== registration.configurationRevision
  )
    throw new TeamLaunchError('hold', 'capture-source');
  const expected = runtimeCaptureRegistration(team, source);
  if (expected.launchId !== registration.launchId ||
      runtimeDigest(expected.members) !== runtimeDigest(registration.members))
    throw new TeamLaunchError('hold', 'capture-binding');
  validateRuntimeCaptureMcpArtifacts(profile, team, source);
  return source;
}


/** Readonly legacy identity uses the actual registration and bounded original launch source. */
export function retainedRuntimeCaptureTemplates(profile: TeamHostProfile, team: HostedTeam,
  source: RuntimeCaptureSource, assertCurrent?: () => void): RetainedRuntimeRecipeOriginal {
  const owner = team.owner, ownerProfile = structuredClone(profile.owner);
  const binding = structuredClone(team.definition.binding), principalId = profile.principalId;
  const originalRegistration = owner.runtimeCaptures(principalId).find(row =>
    row.commandId === source.commandId);
  if (!originalRegistration) throw new TeamLaunchError('hold', 'capture-binding');
  const registration = structuredClone(originalRegistration);
  return RetainedRuntimeRecipeOriginal.capture({
    teamId: binding.teamId, memberIds: source.members.map(member => member.memberId),
    original: source,
    readOriginal: () => readRetainedRuntimeCaptureSource(profile, team, registration),
    assertCurrent: () => {
      assertCurrent?.();
      if (team.owner !== owner || profile.principalId !== principalId ||
          !isDeepStrictEqual(profile.owner, ownerProfile) || !isDeepStrictEqual(team.definition.binding, binding) ||
          !isDeepStrictEqual(owner.runtimeCaptures(principalId).find(row =>
            row.commandId === registration.commandId), registration))
        throw new TeamLaunchError('hold', 'capture-binding');
    },
  });
}
