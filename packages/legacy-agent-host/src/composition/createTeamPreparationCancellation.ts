import { managementValuesEqual } from '../management/identity.js';
import type { StoredModelProbe } from '../management/commandRecords.js';
import type { ModelProbeOwner } from '../management/ModelProbeOwner.js';
import type { ProviderModelProbeSnapshot } from '../management/contracts.js';
import type { TeamHostProfile } from './TeamHost.js';
import { TeamLaunchError } from '../team-launch/contracts.js';
import { createTeamLaunchPreparationInputSchema } from '../team-registry/createLaunchContracts.js';
import type { CreateTeamLaunchPreparationSnapshot } from '../team-registry/createLaunchContracts.js';

type Input = ReturnType<typeof createTeamLaunchPreparationInputSchema.parse>;
interface Ports {
  profile: TeamHostProfile;
  owner: ModelProbeOwner;
  input(raw: unknown): Input;
  assertCurrent(): void;
  probeCommand(preparationId: string, memberName: string): string;
  probeContext(input: Input, memberName: string): string;
  observationIdentity(
    input: Input,
    memberName: string,
    original: Readonly<StoredModelProbe>,
    readOriginal: () => unknown,
    current: () => void
  ): {
    profileId: string;
    configRevision: string;
    context: string;
  };
}

function capture(ports: Ports, raw: unknown) {
  const input = ports.input(raw);
  const actor = structuredClone({
    owner: ports.profile.owner,
    principalId: ports.profile.principalId,
  });
  const current = () => {
    ports.assertCurrent();
    if (
      !ports.profile.creation?.contextIds.includes(input.draft.contextId) ||
      !managementValuesEqual(input, createTeamLaunchPreparationInputSchema.parse(raw)) ||
      !managementValuesEqual(actor, {
        owner: ports.profile.owner,
        principalId: ports.profile.principalId,
      })
    )
      throw new TeamLaunchError('conflict', 'creation-source-changed');
  };
  const members = [
    { name: 'team-lead', model: input.draft.savedSettings.model },
    ...input.draft.members.map((member) => ({
      name: member.name,
      model: member.memberSettings.model,
    })),
  ];
  const identity = (name: string) => ({
    commandId: ports.probeCommand(input.preparationId, name),
    context: ports.probeContext(input, name),
    legacy: (original: Readonly<StoredModelProbe>, readOriginal: () => unknown) =>
      ports.observationIdentity(input, name, original, readOriginal, current),
  });
  return { input, current, members, identity };
}

function project(
  member: { name: string; model: string | undefined },
  commandId: string,
  saved: ProviderModelProbeSnapshot | null,
  cancelled: boolean
): CreateTeamLaunchPreparationSnapshot['probes'][number] {
  return {
    memberName: member.name,
    commandId,
    model: saved?.modelId ?? member.model ?? '__provider_default__',
    ...(saved?.effort === undefined ? {} : { effort: saved.effort }),
    ...(saved?.modelContext === undefined ? {} : { context: saved.modelContext }),
    phase: saved?.phase ?? (cancelled ? 'cancelled' : 'not-started'),
    ok: false,
    expiresAt: saved?.expiresAt ?? 0,
  };
}

/** Cold recovery observes only original receipts, never a new Header, target or native adapter. */
export function readCancelledCreateTeamPreparation(
  ports: Ports,
  raw: unknown
): CreateTeamLaunchPreparationSnapshot | undefined {
  const { input, current, members, identity } = capture(ports, raw);
  const cancellations = members.map((member) => {
    current();
    const key = identity(member.name);
    return ports.owner.isPreparationCancelled(key.commandId, key.context);
  });
  if (!cancellations.some(Boolean)) return undefined;
  let retainedDigest: string | undefined;
  const probes = members.map((member, index) => {
    current();
    const key = identity(member.name);
    if (cancellations[index]) return project(member, key.commandId, null, true);
    const original = ports.owner.readPreparationContextual(key.commandId, key.context, key.legacy);
    retainedDigest ??= original?.readinessScope?.sourceRevision;
    const saved =
      original?.context === undefined
        ? null
        : ports.owner.readContextual(key.commandId, original.context);
    if (
      original &&
      (!saved ||
        !managementValuesEqual(
          original,
          ports.owner.readPreparationContextual(key.commandId, key.context, key.legacy)
        ))
    )
      throw new TeamLaunchError('conflict', 'creation-original-changed');
    return project(member, key.commandId, saved, false);
  });
  for (let index = 0; index < members.length; index++) {
    const key = identity(members[index]!.name);
    if (ports.owner.isPreparationCancelled(key.commandId, key.context) !== cancellations[index])
      throw new TeamLaunchError('conflict', 'creation-original-changed');
  }
  current();
  return {
    preparationId: input.preparationId,
    draftDigest: retainedDigest ?? ports.probeContext(input, 'team-lead'),
    ready: false,
    probes,
  };
}

/** The existing management journal retains unstarted cancellation without inventing a native target. */
export async function cancelCreateTeamPreparation(
  ports: Ports,
  raw: unknown
): Promise<CreateTeamLaunchPreparationSnapshot> {
  const { input, current, members, identity } = capture(ports, raw);
  let retainedDigest: string | undefined;
  const probes: CreateTeamLaunchPreparationSnapshot['probes'] = [];
  for (const member of members) {
    current();
    const key = identity(member.name);
    let saved: ProviderModelProbeSnapshot | null = null;
    if (!ports.owner.isPreparationCancelled(key.commandId, key.context)) {
      const original = ports.owner.readPreparationContextual(
        key.commandId,
        key.context,
        key.legacy
      );
      retainedDigest ??= original?.readinessScope?.sourceRevision;
      if (original)
        saved = await ports.owner.cancelContextual(key.commandId, key.context, key.legacy);
      else ports.owner.cancelUnstartedPreparation(key.commandId, key.context);
    }
    current();
    probes.push(project(member, key.commandId, saved, true));
  }
  current();
  return {
    preparationId: input.preparationId,
    draftDigest: retainedDigest ?? ports.probeContext(input, 'team-lead'),
    ready: false,
    probes,
  };
}
