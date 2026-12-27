import { nativeAdditionDefinition } from '../team-launch/nativeLaunchAddition.js';
import { applyUnconfiguredMemberSelections } from '../team-launch/applyUnconfiguredMemberSelections.js';
import {
  liveRosterOriginalDefinition,
  validateLiveRosterLaunch,
} from '../team-launch/liveRosterMembership.js';
import type { ActionLaunchRecord } from '../team-launch/memberActions.js';
import { lstatSync } from 'node:fs';
import { join } from 'node:path';
import { TeamLaunchError } from '../team-launch/contracts.js';
import { TeamOwnerStore } from '../adapters/team/TeamOwnerStore.js';
import { TeamLaunchOwner } from '../team-launch/TeamLaunchOwner.js';
import { initialContextDigest } from '../team-launch/context.js';
import { runtimeDigest, normalizeBinding } from '../runtime/identity.js';
import { readMemberProfilePairs, readMemberProfileOriginal } from './createMemberEntry.js';
import { inDisplayRead } from './displayReadCache.js';
import { withOriginalCheckRegion } from './originalCheckRegion.js';
import { managementValuesEqual } from '../management/identity.js';
import type { HostedTeam, MemberEntry } from './MemberEntry.js';
import type {
  ExpectedLaunchMember,
  RuntimeLaunchPort,
  TeamLaunchOptions,
} from '../team-launch/contracts.js';
import type { TeamStore } from '../team/ports.js';

export function memberInitialInstructions(
  name: string,
  role: string,
  teamName: string,
  cwd: string
): string {
  return `You are ${name}, ${role} of team ${teamName}. Work in ${cwd}. Use the team MCP tools for shared tasks and messages. Native conversation completion does not complete a shared task. Supply stable commandId values for mutations.`;
}

type CapturedReadinessRead = (
  owner: HostedTeam['owner'],
  input: Parameters<TeamLaunchOwner['readModelReadiness']>[0]
) => ReturnType<TeamLaunchOwner['readModelReadiness']>;
const capturedReadinessReads = new WeakMap<TeamLaunchOwner, CapturedReadinessRead>();

/** Only the captured launch and owner can join this synchronous readiness read to the Team fence. */
export function readCapturedTeamModelReadiness(
  launch: TeamLaunchOwner,
  owner: HostedTeam['owner'],
  input: Parameters<TeamLaunchOwner['readModelReadiness']>[0]
) {
  const read = capturedReadinessReads.get(launch);
  if (!read) throw new TeamLaunchError('hold', 'readiness-owner');
  return read(owner, input);
}

interface CapturedTeamLaunchOptions {
  root: string;
  team: HostedTeam;
  principalId: string;
  hostIncarnation: string;
  runtime: RuntimeLaunchPort;
  onProgress(): void;
  initialCaptureCommandId?: string;
}

function capturedLaunchPorts(options: CapturedTeamLaunchOptions, createNamespace: boolean) {
  const owner = options.team.owner;
  const store = new TeamOwnerStore(options.root, options.team.definition.binding.teamName, {
    createNamespace,
  });
  let readinessRead = false;
  let originalRead: Readonly<Pick<TeamStore, 'read'>> | undefined;
  const authorizedRead = <T>(callback: () => T) =>
    owner.withLaunchAuthority(options.principalId, 'read', (_revision, original) => {
      const previous = originalRead;
      originalRead = original;
      try {
        return callback();
      } finally {
        originalRead = previous;
      }
    });
  const boundedStore: TeamLaunchOptions['store'] = {
    // A retained original launch loads its record before, inside and after each fence's callback:
    // one region per fence lets those loads share one physical capture check (originalCheckRegion.ts).
    fenced: <T>(callback: () => T) =>
      !createNamespace
        ? withOriginalCheckRegion(() => authorizedRead(callback))
        : readinessRead
          ? authorizedRead(callback)
          : store.fenced(callback),
    read: <T>(name: string, decode?: (text: string) => T): T | undefined => {
      try {
        const stat = lstatSync(join(store.directory, name));
        if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 1024 * 1024)
          throw new TeamLaunchError('hold', 'record-budget');
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      }
      return originalRead ? originalRead.read<T>(name, decode) : store.read<T>(name, decode);
    },
    write: (name: string, value: unknown) => {
      // A retained launch shares its original verdict within one display read (retainedRuntimeCapture),
      // so nothing may change its record there.
      if (!createNamespace && inDisplayRead())
        throw new TeamLaunchError('hold', 'display-read-write');
      store.write(name, value);
    },
  };
  const ports: Omit<TeamLaunchOptions, 'definition'> = {
    store: boundedStore,
    hostIncarnation: options.hostIncarnation,
    authorized: (action, callback) =>
      options.team.owner.withLaunchAuthority(options.principalId, action, callback),
    captureActor: () =>
      options.team.owner.withLaunchAuthority(
        options.principalId,
        'control',
        (authorityRevision) => ({ principalId: options.principalId, authorityRevision })
      ),
    runtime: options.runtime,
    onProgress: options.onProgress,
  };
  return {
    ports,
    retainReadiness(launch: TeamLaunchOwner) {
      capturedReadinessReads.set(launch, (selectedOwner, input) => {
        if (selectedOwner !== owner || options.team.owner !== owner)
          throw new TeamLaunchError('hold', 'readiness-owner');
        const previous = readinessRead;
        readinessRead = true;
        try {
          return launch.readModelReadiness(input);
        } finally {
          readinessRead = previous;
        }
      });
    },
  };
}

/** Check the actual original record without preparing profiles or publishing a fresh launch. */
export function reopenCapturedTeamLaunch(
  options: CapturedTeamLaunchOptions & {
    assertOriginal(): void;
  }
): TeamLaunchOwner | undefined {
  const { ports, retainReadiness } = capturedLaunchPorts(options, false);
  const launch = TeamLaunchOwner.reopenOriginal({
    ...ports,
    launchId: options.team.launchId ?? options.team.definition.scope.runId,
    assertOriginal: options.assertOriginal,
  });
  if (launch) retainReadiness(launch);
  return launch;
}

/** Static descriptor roster only. Future dynamic UI membership is a separate explicit intent. */
/** The same full expected-member projection is shared by fresh creation and selected initial publication. */
function capturedTeamLaunchMembers(
  options: Pick<CapturedTeamLaunchOptions, 'team'> & {
    members: { entry: MemberEntry; instructions: string }[];
  }
): ExpectedLaunchMember[] {
  const definition = options.team.definition;
  const members: ExpectedLaunchMember[] = definition.members.map((member) => {
    const configured = options.members.find(
      (item) => item.entry.profile.memberId === member.memberId
    );
    const entry = configured?.entry;
    const pairs = entry ? readMemberProfilePairs(entry) : undefined;
    const delivery = member.delivery;
    return {
      memberId: member.memberId,
      binding:
        entry?.binding ??
        (delivery
          ? {
              backendId: delivery.backendId,
              teamId: delivery.teamId,
              runId: delivery.runId,
              memberId: delivery.memberId,
              generation: delivery.generation,
            }
          : null),
      ...(pairs ?? { configurationDigest: null }),
      contextDigest: configured ? initialContextDigest(configured.instructions) : null,
      configRevision: entry?.config.configRevision ?? null,
      skipped: member.launchPolicy === 'skip',
      timeoutMs: entry?.profile.limits.timeoutMs ?? 30_000,
      ...(entry
        ? {
            runtimeGeneration: entry.profile.generation,
            ...(entry.selection?.restore ? { restore: entry.selection.restore } : {}),
          }
        : {}),
    };
  });
  return members;
}

export function createCapturedTeamLaunch(
  options: CapturedTeamLaunchOptions & {
    members: { entry: MemberEntry; instructions: string }[];
  }
): TeamLaunchOwner {
  const definition = options.team.definition;
  const members = capturedTeamLaunchMembers(options);
  const { ports, retainReadiness } = capturedLaunchPorts(options, true);
  const original = ports.store.read<ActionLaunchRecord>(
    `launches/${runtimeDigest(options.team.launchId ?? definition.scope.runId)}.json`
  );
  const preparedDefinition = applyUnconfiguredMemberSelections(
    {
      launchId: options.team.launchId ?? definition.scope.runId,
      rosterRevision: runtimeDigest({ scope: definition.scope, members }),
      rosterScope: definition.scope,
      ...(options.initialCaptureCommandId === undefined
        ? {}
        : {
            initialCaptureCommandId: options.initialCaptureCommandId,
          }),
      ...(options.team.capture === undefined ? {} : { capture: options.team.capture }),
      members,
    },
    original
  );
  let selectedDefinition = preparedDefinition;
  if (original?.liveMembership?.length) {
    validateLiveRosterLaunch(original);
    const before = liveRosterOriginalDefinition(original);
    const predecessor = { ...original, definition: before, fingerprint: runtimeDigest(before) };
    if (original.nativeAdditions?.length) nativeAdditionDefinition(preparedDefinition, predecessor);
    else if (runtimeDigest(before) !== runtimeDigest(preparedDefinition))
      throw new TeamLaunchError('hold', 'live-roster-original-base');
    selectedDefinition = structuredClone(original.definition);
  } else if (original?.nativeAdditions?.length)
    selectedDefinition = nativeAdditionDefinition(preparedDefinition, original);
  const launch = new TeamLaunchOwner({
    definition: selectedDefinition,
    ...ports,
  });
  retainReadiness(launch);
  return launch;
}

/** Qualified initial rows join their actual original launch without replacing its owner or siblings. */
export function publishPreparedInitialMembers(options: {
  profile: import('./TeamHost.js').TeamHostProfile;
  team: HostedTeam;
  launch: TeamLaunchOwner;
  entries: readonly MemberEntry[];
  runtime: Pick<import('../runtime/RuntimeOwner.js').RuntimeOwner, 'assertMemberReleased'>;
  readRuntimeSiblings(
    binding: import('../runtime/contracts.js').RuntimeBinding
  ): import('../runtime/contracts.js').RuntimeSessionRecord[];
  assertCurrent(): void;
}): void {
  const { team } = options;
  if (
    team.launchId !== undefined ||
    team.capture !== undefined ||
    team.configurationRevision !== undefined
  )
    return;
  const needed = options.entries.filter(
    (entry) => readMemberProfileOriginal(entry).pairs === undefined
  );
  if (!needed.length) return;
  const assertCurrent = () => {
    options.assertCurrent();
    for (const entry of needed) {
      const sources =
        options.profile.runtime?.members.filter(
          (row) => row.teamId === entry.profile.teamId && row.memberId === entry.profile.memberId
        ) ?? [];
      const member = team.definition.members.find((row) => row.memberId === entry.profile.memberId);
      if (
        entry.team !== team ||
        sources.length !== 1 ||
        !member?.delivery ||
        !managementValuesEqual(sources[0], entry.baseProfile) ||
        !managementValuesEqual(normalizeBinding(member.delivery), entry.binding)
      )
        throw new TeamLaunchError('hold', 'initial-member-original');
      readMemberProfilePairs(entry);
    }
  };
  assertCurrent();
  const members = capturedTeamLaunchMembers({
    team,
    members: needed.map((entry) => {
      const member = team.definition.members.find(
        (row) => row.memberId === entry.profile.memberId
      )!;
      return {
        entry,
        instructions: memberInitialInstructions(
          member.name,
          member.role,
          entry.delivery.teamName,
          entry.profile.cwd
        ),
      };
    }),
  }).filter((member) => needed.some((entry) => entry.profile.memberId === member.memberId));
  options.launch.publishInitialMembers(
    members,
    (binding) => {
      assertCurrent();
      if (options.readRuntimeSiblings(binding).length)
        throw new TeamLaunchError('hold', 'initial-member-runtime');
      options.runtime.assertMemberReleased(binding);
      if (options.readRuntimeSiblings(binding).length)
        throw new TeamLaunchError('hold', 'initial-member-runtime');
      assertCurrent();
    },
    assertCurrent
  );
}
