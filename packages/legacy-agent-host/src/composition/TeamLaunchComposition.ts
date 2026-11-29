import { nativeAdditionDefinition } from '../team-launch/nativeLaunchAddition.js';
import { applyUnconfiguredMemberSelections } from '../team-launch/applyUnconfiguredMemberSelections.js';
import { liveRosterOriginalDefinition, validateLiveRosterLaunch } from '../team-launch/liveRosterMembership.js';
import type { ActionLaunchRecord } from '../team-launch/memberActions.js';
import { lstatSync } from 'node:fs';
import { join } from 'node:path';
import { TeamLaunchError } from '../team-launch/contracts.js';
import { TeamOwnerStore } from '../adapters/team/TeamOwnerStore.js';
import { TeamLaunchOwner } from '../team-launch/TeamLaunchOwner.js';
import { initialContextDigest } from '../team-launch/context.js';
import { runtimeDigest } from '../runtime/identity.js';
import type { HostedTeam } from './RuntimeTeamCoordinator.js';
import type { RuntimeBinding } from '../runtime/contracts.js';
import type { RuntimeLaunchPort } from '../team-launch/contracts.js';

export function memberInitialInstructions(
  name: string,
  role: string,
  teamName: string,
  cwd: string
): string {
  return `You are ${name}, ${role} of team ${teamName}. Work in ${cwd}. Use the team MCP tools for shared tasks and messages. Native conversation completion does not complete a shared task. Supply stable commandId values for mutations.`;
}

type CapturedReadinessRead = (owner: HostedTeam['owner'],
  input: Parameters<TeamLaunchOwner['readModelReadiness']>[0]) => ReturnType<TeamLaunchOwner['readModelReadiness']>;
const capturedReadinessReads = new WeakMap<TeamLaunchOwner, CapturedReadinessRead>();

/** Only the captured launch and owner can join this synchronous readiness read to the Team fence. */
export function readCapturedTeamModelReadiness(launch: TeamLaunchOwner, owner: HostedTeam['owner'],
  input: Parameters<TeamLaunchOwner['readModelReadiness']>[0]) {
  const read = capturedReadinessReads.get(launch);
  if (!read) throw new TeamLaunchError('hold', 'readiness-owner');
  return read(owner, input);
}

/** Static descriptor roster only. Future dynamic UI membership is a separate explicit intent. */
export function createCapturedTeamLaunch(options: {
  root: string;
  team: HostedTeam;
  principalId: string;
  hostIncarnation: string;
  members: {
    memberId: string;
    binding: RuntimeBinding;
    configurationDigest: string;
    instructions: string;
    configRevision: string;
    timeoutMs: number;
    runtimeGeneration: number;
    baseConfigurationDigest: string;
    restore?: import('../team-launch/contracts.js').ExpectedLaunchMember['restore'];
  }[];
  runtime: RuntimeLaunchPort;
  onProgress(): void;
}): TeamLaunchOwner {
  const definition = options.team.definition, owner = options.team.owner;
  const members = definition.members.map((member) => {
    const configured = options.members.find((item) => item.memberId === member.memberId);
    const delivery = member.delivery;
    return {
      memberId: member.memberId,
      binding:
        configured?.binding ??
        (delivery
          ? {
              backendId: delivery.backendId,
              teamId: delivery.teamId,
              runId: delivery.runId,
              memberId: delivery.memberId,
              generation: delivery.generation,
            }
          : null),
      configurationDigest: configured?.configurationDigest ?? null,
      contextDigest: configured ? initialContextDigest(configured.instructions) : null,
      configRevision: configured?.configRevision ?? null,
      skipped: member.launchPolicy === 'skip',
      timeoutMs: configured?.timeoutMs ?? 30_000,
      ...(configured
        ? {
            runtimeGeneration: configured.runtimeGeneration,
            baseConfigurationDigest: configured.baseConfigurationDigest,
            ...(configured.restore ? { restore: configured.restore } : {}),
          }
        : {}),
    };
  });
  const store = new TeamOwnerStore(options.root, definition.binding.teamName);
  let readinessRead = false;
  const boundedStore = {
    fenced: <T>(callback: () => T) => readinessRead
      ? owner.withLaunchAuthority(options.principalId, 'read', callback) : store.fenced(callback),
    read: <T>(name: string): T | undefined => {
      try {
        const stat = lstatSync(join(store.directory, name));
        if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 1024 * 1024)
          throw new TeamLaunchError('hold', 'record-budget');
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      }
      return store.read<T>(name);
    },
    write: (name: string, value: unknown) => store.write(name, value),
  };
  const original = boundedStore.read<ActionLaunchRecord>(`launches/${runtimeDigest(options.team.launchId ?? definition.scope.runId)}.json`);
  const preparedDefinition = applyUnconfiguredMemberSelections(
      {
        launchId: options.team.launchId ?? definition.scope.runId,
        rosterRevision: runtimeDigest({ scope: definition.scope, members }),
        rosterScope: definition.scope,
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
  });
  capturedReadinessReads.set(launch, (selectedOwner, input) => {
    if (selectedOwner !== owner || options.team.owner !== owner)
      throw new TeamLaunchError('hold', 'readiness-owner');
    const previous = readinessRead;
    readinessRead = true;
    try { return launch.readModelReadiness(input); }
    finally { readinessRead = previous; }
  });
  return launch;
}
