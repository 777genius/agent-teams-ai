import { randomUUID } from 'node:crypto';
import { RuntimeOwnerError } from '../runtime/contracts.js';
import { normalizeBinding, runtimeDigest } from '../runtime/identity.js';
import { TeamLaunchError } from '../team-launch/contracts.js';
import { readGroupRuntime, selectCurrentGroupEntry } from './readGroupRuntime.js';
import { projectRuntimeMember } from './projectRuntimeMember.js';
import { projectRuntimeActivity } from './runtimeActivityProjection.js';
import { readCreatedLaunchAdmission } from './teamRoster.js';
import {
  runtimeCaptureSourceSchema,
  runtimeCaptureSourceSelections,
} from './runtimeCaptureSource.js';
import { readTeamSessionHistory } from './readTeamSessionHistory.js';
import { readHostTeamActivity } from './readHostTeamActivity.js';
import { readLeadObservation } from './readLeadObservation.js';
import { readRuntimeActivitySources } from './runtimeActivitySources.js';
import type { RuntimeActivityEntry } from './runtimeActivitySources.js';
import { readTeamConversation } from './readTeamConversation.js';
import { displayCurrent, displayVerdict } from './displayReadCache.js';
import type { RuntimeOwner } from '../runtime/RuntimeOwner.js';
import type { TeamConversationReadPort } from '../team/ownerMessageReads.js';
import type { TeamLaunchOwner } from '../team-launch/TeamLaunchOwner.js';
import type { RetainedNativeLaunch } from './createRuntimeNativeMemberCreation.js';
import type { HostedTeam, MemberEntry, RuntimeMemberObservation } from './MemberEntry.js';
import type { RuntimeBinding, RuntimeSessionRecord } from '../runtime/contracts.js';
import type {
  RuntimeActivityCursor,
  RuntimeActivityFeed,
  RuntimeActivitySnapshot,
} from '../runtime/activityContracts.js';
import type { JsonValue } from '../contracts.js';

/** Read-only views over the coordinator's existing maps and original authority callbacks. */
export function createRuntimeTeamReadViews(options: {
  teams: ReadonlyMap<string, HostedTeam>;
  principalId: string;
  entries: ReadonlyMap<string, MemberEntry>;
  readObservations?(teamId: string, launchId?: string): readonly RuntimeMemberObservation[];
  launches: ReadonlyMap<string, Pick<TeamLaunchOwner, 'read'>>;
  retainedLaunches: ReadonlyMap<string, RetainedNativeLaunch>;
  runtime: RuntimeOwner;
  assertWriter(): void;
  assertAvailable(teamId: string): void;
  isCurrent(entry: MemberEntry): boolean;
  isSealed(): boolean;
}) {
  const sessionHistoryPageKey = randomUUID();
  // Display reads reuse the same recent observation witnesses, so their own verdicts are reused too.
  const readEntries = (teamId: string): readonly RuntimeActivityEntry[] =>
    options.readObservations
      ? displayVerdict(options, `observations:${teamId}`, () => options.readObservations!(teamId),
        { reuse: (rows) => [...rows] })
      : [...options.entries.values()].filter((entry) => entry.binding.teamId === teamId);
  const isCurrent = (entry: RuntimeActivityEntry): boolean =>
    'assertOriginal' in entry
      ? displayCurrent(entry, 'observation-original', () => entry.assertOriginal())
      : options.isCurrent(entry);
  const assertCurrent = () => {
    options.assertWriter();
    if (options.isSealed()) throw new RuntimeOwnerError('hold');
  };
  const conversation: TeamConversationReadPort = (capture, mode) =>
    readTeamConversation(
      {
        team: options.teams.get(capture.binding.teamId),
        principalId: options.principalId,
        entries: readEntries(capture.binding.teamId),
        launches: options.retainedLaunches,
        runtime: options.runtime,
        assertCurrent: () => {
          options.assertWriter();
          options.assertAvailable(capture.binding.teamId);
          if (options.isSealed()) throw new RuntimeOwnerError('hold');
        },
      },
      capture,
      mode
    );
  const retainedLaunch = (teamId: string, launchId: string) => {
    options.assertAvailable(teamId);
    options.assertWriter();
    if (options.isSealed()) throw new TeamLaunchError('hold', 'sealed');
    return options.retainedLaunches.get(runtimeDigest({ teamId, launchId }));
  };
  return {
    launchAdmission(teamId: string, launchId: string, commandId: string) {
      const selected = retainedLaunch(teamId, launchId);
      if (!selected) throw new TeamLaunchError('hold', 'capture-unavailable');
      return readCreatedLaunchAdmission({
        selected,
        commandId,
        runtime: options.runtime,
        entries: [...options.entries.values()],
        ...(options.readObservations ? { readObservations: options.readObservations } : {}),
      });
    },
    modelReadinessCapture(
      teamId: string,
      input: Parameters<TeamLaunchOwner['readModelReadinessCapture']>[0]
    ) {
      return (
        retainedLaunch(teamId, input.launchId)?.launch.readModelReadinessCapture(input) ?? null
      );
    },
    launchSourceSelections(teamId: string, launchId: string) {
      const selected = retainedLaunch(teamId, launchId);
      if (!selected) throw new TeamLaunchError('hold', 'capture-source-unavailable');
      return selected.team.capture === undefined
        ? []
        : runtimeCaptureSourceSelections(runtimeCaptureSourceSchema.parse(selected.team.capture));
    },
    groupRun(teamId: string, memberName: string) {
      options.assertAvailable(teamId);
      const team = options.teams.get(teamId);
      const binding = team?.owner
        .crossTeamIdentity(options.principalId)
        .members.find((member) => member.name === memberName)?.delivery;
      return readGroupRuntime({
        entry: selectCurrentGroupEntry(options.entries.values(), binding),
        read: (binding) => options.runtime.readSession(binding),
        current: (entry) => !options.isSealed() && options.isCurrent(entry),
      });
    },
    crossTeamActiveInputs(binding: RuntimeBinding) {
      options.assertAvailable(binding.teamId);
      const entry = options.entries.get(runtimeDigest(normalizeBinding(binding)));
      if (!entry || !options.isCurrent(entry)) return [];
      const { record, attached } = options.runtime.readSession(binding);
      if (
        !attached ||
        !record ||
        record.sealed ||
        record.phase !== 'allocated' ||
        record.custody !== 'owned'
      )
        return [];
      return record.inputs
        .filter((input) => input.phase === 'claimed' || input.phase === 'consumed')
        .map((input) => structuredClone(input.intent));
    },
    projection(
      entry: MemberEntry | RuntimeMemberObservation,
      record: RuntimeSessionRecord | undefined,
      binding = entry.binding
    ): JsonValue {
      return projectRuntimeMember({
        entry,
        record,
        binding,
        runtime: options.runtime,
        isCurrent: () => 'profileIdentity' in entry && options.isCurrent(entry),
      });
    },
    activityProjection(
      entry: MemberEntry | RuntimeMemberObservation,
      source: RuntimeActivityFeed | RuntimeActivitySnapshot,
      requested?: RuntimeActivityCursor
    ): JsonValue {
      return projectRuntimeActivity({
        memberId: entry.profile.memberId,
        source,
        nativeReady:
          'latest' in source &&
          'profileIdentity' in entry &&
          !!entry.provider?.isReady() &&
          options.isCurrent(entry),
        ...(requested ? { requested } : {}),
      });
    },
    lead(teamId: string, kind: 'activity' | 'context') {
      options.assertAvailable(teamId);
      return readLeadObservation(
        {
          team: options.teams.get(teamId),
          principalId: options.principalId,
          entries: readEntries(teamId),
          runtime: options.runtime,
          launch: options.launches.get(teamId)?.read(),
          isCurrent,
          assertCurrent,
        },
        kind
      );
    },
    activity(teamId: string, kind: 'logs' | 'stats', raw: unknown) {
      options.assertAvailable(teamId);
      assertCurrent();
      const team = options.teams.get(teamId);
      team?.owner.withLaunchAuthority(options.principalId, 'read', () => {});
      const entries = readRuntimeActivitySources(
        readEntries(teamId),
        options.retainedLaunches,
        teamId
      );
      if (
        kind === 'logs' &&
        raw !== null &&
        typeof raw === 'object' &&
        !Array.isArray(raw) &&
        'scope' in raw
      ) {
        if (!team) throw new RuntimeOwnerError('invalid');
        return readTeamSessionHistory(
          {
            team,
            principalId: options.principalId,
            entries,
            launches: options.retainedLaunches,
            runtime: options.runtime,
            pageKey: sessionHistoryPageKey,
            assertCurrent,
          },
          raw
        );
      }
      return readHostTeamActivity(
        {
          team,
          principalId: options.principalId,
          entries,
          runtime: options.runtime,
          assertCurrent,
        },
        kind,
        raw
      );
    },
    conversation,
  };
}

/** Read the Coordinator original launch inventory without preparing a member. */
export function readInitialRuntimeEditable(
  ports: {
    profile: import('./TeamHost.js').TeamHostProfile;
    teams: ReadonlyMap<string, HostedTeam>;
    capturedTeams: ReadonlyMap<string, HostedTeam>;
    retainedLaunches: ReadonlyMap<string, RetainedNativeLaunch>;
    runtime: RuntimeOwner;
    assertWriter(): void;
    assertAvailable(teamId: string): void;
    isSealed(): boolean;
    hasOpening(teamId: string, exclude?: Promise<unknown>): boolean;
    assertInitialRuntimeReleased: typeof import('./runtimeControlAuthority.js').assertInitialRuntimeReleased;
  },
  teamId: string,
  exclude?: Promise<unknown>
): boolean {
  const assertCurrent = () => {
    ports.assertWriter();
    ports.assertAvailable(teamId);
    if (ports.isSealed() || ports.hasOpening(teamId, exclude)) throw new RuntimeOwnerError('hold');
  };
  assertCurrent();
  if (
    ports.capturedTeams.has(teamId) ||
    [...ports.retainedLaunches.values()].some(
      (retained) => retained.team.definition.binding.teamId === teamId
    )
  )
    return false;
  ports.assertInitialRuntimeReleased({
    profile: ports.profile,
    teams: ports.teams,
    teamId,
    runtime: ports.runtime,
    assertCurrent,
  });
  assertCurrent();
  return true;
}
