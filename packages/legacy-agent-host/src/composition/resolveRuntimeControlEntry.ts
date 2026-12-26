import { RuntimeOwnerError } from '../runtime/contracts.js';
import { assertCapturedRosterCurrent } from './teamRoster.js';
import { managementValuesEqual } from '../management/identity.js';
import { readMemberProfileOriginal, readMemberProfilePairs } from './createMemberEntry.js';
import { FileTeamRuntimeBindings } from '../adapters/team/FileTeamRuntimeBindings.js';
import { normalizeBinding } from '../runtime/identity.js';
import { boundaryCheck, withPhysicalChecks } from '../adapters/fs/ownerBoundaryCheck.js';
import type { HostedTeam, MemberEntry, RuntimeMemberObservation } from './MemberEntry.js';

/** Existing original-generation selection and operator authority, shared by Runtime control routes. */
export function resolveRuntimeControlEntry<
  T extends MemberEntry | RuntimeMemberObservation,
>(options: {
  entries: Iterable<T>;
  capturedTeam: HostedTeam | undefined;
  teamId: string;
  operation: string;
  parsed: { memberId: string; expectedGeneration?: string | undefined };
  principalId: string;
  assertWriter(): void;
}): T {
  const candidates = [...options.entries].filter(
    (candidate) =>
      candidate.profile.teamId === options.teamId &&
      candidate.profile.memberId === options.parsed.memberId
  );
  const entry = candidates.find((candidate) =>
    options.parsed.expectedGeneration === undefined
      ? candidate.team === options.capturedTeam
      : candidate.binding.generation === options.parsed.expectedGeneration ||
        (options.operation === 'restore' &&
          candidate.selection?.restore?.sourceBinding.generation ===
            options.parsed.expectedGeneration)
  );
  if (!entry)
    throw new RuntimeOwnerError(
      candidates.length && options.parsed.expectedGeneration ? 'conflict' : 'invalid'
    );
  options.assertWriter();
  const readOnly =
    options.operation === 'read' ||
    options.operation === 'checkpoints.read' ||
    options.operation.startsWith('activity.');
  if (
    !(readOnly
      ? entry.team.owner.withLaunchAuthority(options.principalId, 'read', () => true)
      : entry.team.owner.authorizeRuntimeAccess(options.principalId, entry.binding, 'control'))
  )
    throw new RuntimeOwnerError('forbidden');
  if (options.operation === 'open' || options.operation === 'restore')
    assertCapturedRosterCurrent(entry.team);
  if (
    options.operation !== 'restore' &&
    ((options.parsed.expectedGeneration !== undefined &&
      options.parsed.expectedGeneration !== entry.binding.generation) ||
      (!readOnly && entry.selection?.restore && options.parsed.expectedGeneration === undefined))
  )
    throw new RuntimeOwnerError('conflict');
  return entry;
}

/** Selection uses actual launch/member bindings; historical wrappers remain in the same inventory. */
export function selectRuntimePreparationRows(options: {
  rows: readonly import('./MemberEntry.js').RuntimeMemberPreparation[];
  teamId: string;
  launchId: string;
  memberIds?: readonly string[];
  bindings: readonly import('../runtime/contracts.js').RuntimeBinding[];
}) {
  const selected = options.bindings.filter(
    (binding) =>
      binding.teamId === options.teamId &&
      binding.runId === options.launchId &&
      (!options.memberIds || options.memberIds.includes(binding.memberId))
  );
  if (
    options.memberIds &&
    (new Set(options.memberIds).size !== options.memberIds.length ||
      selected.length !== options.memberIds.length)
  )
    throw new RuntimeOwnerError('hold');
  return selected.map((binding) => {
    const candidates = options.rows.map((row) => ({ row, observation: row.observation }));
    const original = selectRuntimeObservation(
      candidates.map((row) => row.observation),
      binding
    );
    const selected = candidates.find((row) => row.observation === original);
    if (!selected) throw new RuntimeOwnerError('hold');
    return selected.row;
  });
}

/** Historical aliases are usable only when each actual owner describes the same complete original. */
export function selectRuntimeObservation(
  rows: readonly RuntimeMemberObservation[],
  binding: import('../runtime/contracts.js').RuntimeBinding
): RuntimeMemberObservation {
  for (const row of rows) row.assertOriginal();
  const matches = rows.filter((row) => managementValuesEqual(row.binding, binding));
  const selected = matches[0];
  if (!selected || matches.some((row) => !sameRuntimeObservation(selected, row)))
    throw new RuntimeOwnerError('hold');
  for (const row of rows) row.assertOriginal();
  return selected;
}

function sameRuntimeObservation(a: RuntimeMemberObservation, b: RuntimeMemberObservation): boolean {
  const original = (row: RuntimeMemberObservation) => ({
    binding: row.binding,
    profilePairs: row.profilePairs,
    profile: row.profile,
    config: row.config,
    selection: row.selection,
    delivery: row.delivery,
  });
  return a.team.owner === b.team.owner && managementValuesEqual(original(a), original(b));
}

/** The existing capture owner supplies its exact inventory, registry locator and one synchronous merge. */
export async function prepareRuntimeSelectedMembers(options: {
  team: HostedTeam;
  teamId: string;
  launchId: string;
  rows: readonly import('./MemberEntry.js').RuntimeMemberPreparation[];
  bindings: readonly import('../runtime/contracts.js').RuntimeBinding[];
  memberIds?: readonly string[];
  readQualified(binding: import('../runtime/contracts.js').RuntimeBinding): MemberEntry | undefined;
  assertPreparationCurrent(): void;
  install(entries: MemberEntry[]): void;
  onPrepared?(entries: readonly MemberEntry[]): void;
}): Promise<{ team: HostedTeam; entries: MemberEntry[] }> {
  options.assertPreparationCurrent();
  const selected = selectRuntimePreparationRows(options),
    observations = selected.map((row) => row.observation);
  // One operation: physical at its entry and in the closing check before install; the member
  // preparations it runs share its verdict in between (simple-owner-checks-plan.md).
  const preparing = boundaryCheck(() => {
    options.assertPreparationCurrent();
    for (const observation of observations) observation.assertProfileIdentity();
  });
  try {
    preparing();
    const pending = selected.map((row, index) => {
      try {
        const observation = observations[index]!,
          prior = options.readQualified(observation.binding);
        if (!prior) return row.prepare(preparing);
        if (
          prior.team.owner !== options.team.owner ||
          !managementValuesEqual(prior.profile, { ...prior.profile, ...observation.profile }) ||
          !managementValuesEqual(
            { selection: readMemberProfileOriginal(prior).selection },
            { selection: observation.selection }
          ) ||
          !managementValuesEqual(
            { pairs: readMemberProfilePairs(prior) },
            { pairs: observation.profilePairs }
          )
        )
          return Promise.reject(new RuntimeOwnerError('hold'));
        return Promise.resolve(prior);
      } catch (error) {
        return Promise.reject(error);
      }
    });
    const settled = await Promise.allSettled(pending);
    preparing();
    const entries = settled.map((result) => {
      if (result.status === 'rejected') throw result.reason;
      return result.value;
    });
    for (const entry of entries) readMemberProfilePairs(entry);
    if (options.onPrepared) {
      const result: unknown = options.onPrepared(entries);
      if (result !== undefined) {
        void Promise.resolve(result).catch(() => {});
        throw new RuntimeOwnerError('hold');
      }
    }
    withPhysicalChecks(preparing); // The closing check before install.
    options.install(entries);
    options.assertPreparationCurrent();
    return { team: options.team, entries };
  } finally {
    preparing.end();
  }
}

/** Actual capture selection stays with its owner; this leaf only executes the supplied bounded resolver. */
export async function resolveRuntimeSelectedPreparation(
  options: {
    originals: readonly import('./RuntimeTeamCaptures.js').RuntimeOriginalInventory[];
    profile: import('./TeamHost.js').TeamHostProfile;
    active(original: import('./RuntimeTeamCaptures.js').RuntimeOriginalInventory): boolean;
    store(team: HostedTeam): import('../adapters/team/TeamOwnerStore.js').TeamOwnerStore;
    rows(
      original: import('./RuntimeTeamCaptures.js').RuntimeOriginalInventory
    ): import('./MemberEntry.js').RuntimeMemberPreparation[];
    record(
      store: Pick<
        import('../adapters/team/TeamOwnerStore.js').TeamOwnerStore,
        'directory' | 'read'
      >,
      launchId: string
    ): import('../team-launch/contracts.js').TeamLaunchRecord | undefined;
    readQualified(
      binding: import('../runtime/contracts.js').RuntimeBinding
    ): MemberEntry | undefined;
    install(
      team: HostedTeam,
      entries: MemberEntry[],
      mode: 'activate' | 'retain',
      initialCaptureCommandId?: string
    ): void;
  },
  input: {
    teamId: string;
    launchId?: string;
    memberIds?: readonly string[];
    assertPreparationCurrent(): void;
    onPrepared?(entries: readonly MemberEntry[]): void;
    initialCaptureCommandId?: string;
  }
) {
  input.assertPreparationCurrent();
  const candidates = options.originals.filter(
    (row) =>
      row.team.definition.binding.teamId === input.teamId &&
      (input.launchId === undefined
        ? options.active(row)
        : (row.team.launchId ?? row.team.definition.scope.runId) === input.launchId)
  );
  if (candidates.length !== 1) throw new RuntimeOwnerError('hold');
  const original = candidates[0]!,
    team = original.team,
    launchId = team.launchId ?? team.definition.scope.runId;
  if (input.initialCaptureCommandId !== undefined && !original.initial)
    throw new RuntimeOwnerError('hold');
  const store = options.store(team),
    active = options.active(original);
  const readBindings = () =>
    team.owner.withLaunchAuthority(options.profile.principalId, 'read', (_revision, current) => {
      const record = options.record({ directory: store.directory, read: current.read }, launchId),
        bindingsReader = new FileTeamRuntimeBindings(current);
      const bindings = record
        ? record.definition.members
            .filter((member) => !input.memberIds || input.memberIds.includes(member.memberId))
            .flatMap((member) =>
              member.binding
                ? [
                    normalizeBinding(
                      bindingsReader.current(member.binding)?.binding ?? member.binding
                    ),
                  ]
                : []
            )
        : team.definition.members.flatMap((member) =>
            member.delivery ? [normalizeBinding(member.delivery)] : []
          );
      return bindings.filter(
        (binding) => !input.memberIds || input.memberIds.includes(binding.memberId)
      );
    });
  const bindings = readBindings();
  return prepareRuntimeSelectedMembers({
    team,
    teamId: input.teamId,
    launchId,
    bindings,
    rows: options.rows(original),
    ...(input.memberIds ? { memberIds: input.memberIds } : {}),
    ...(input.onPrepared ? { onPrepared: input.onPrepared } : {}),
    readQualified: options.readQualified,
    assertPreparationCurrent: () => {
      input.assertPreparationCurrent();
      if (
        !options.originals.includes(original) ||
        options.active(original) !== active ||
        !managementValuesEqual(readBindings(), bindings)
      )
        throw new RuntimeOwnerError('hold');
    },
    install: (entries) =>
      options.install(team, entries, active ? 'activate' : 'retain', input.initialCaptureCommandId),
  });
}

/** Current selection is read from the same actual Team owner, not from entry-map population. */
export function isRuntimeInventoryActive(
  options: {
    teams: ReadonlyMap<string, HostedTeam>;
    principalId: string;
    originals: readonly import('./RuntimeTeamCaptures.js').RuntimeOriginalInventory[];
    nativeSuccessor(
      team: HostedTeam,
      registration: import('../team/runtimeRegistrationContracts.js').TeamRuntimeCapture
    ): boolean;
  },
  original: import('./RuntimeTeamCaptures.js').RuntimeOriginalInventory
): boolean {
  const base = options.teams.get(original.team.definition.binding.teamId);
  if (!base) throw new RuntimeOwnerError('hold');
  const selected = base.owner.runtimeCapture(options.principalId);
  if (selected) return original.registration?.launchId === selected.launchId;
  const native = options.originals.find(
    (row) =>
      row.registration &&
      row.team.definition.binding.teamId === base.definition.binding.teamId &&
      options.nativeSuccessor(base, row.registration)
  );
  return native ? native === original : original.initial;
}

/** Native append receipts preserve this original run and never select a replacement roster. */
export function isNativeRuntimeSuccessor(options: {
  team: HostedTeam;
  principalId: string;
  registration: import('../team/runtimeRegistrationContracts.js').TeamRuntimeCapture;
  readRecord(): import('../team-launch/contracts.js').TeamLaunchRecord | undefined;
  readSource(): import('./runtimeCaptureSource.js').RuntimeCaptureSource;
}): boolean {
  const { team, registration } = options;
  // Which edits lie between the capture and now is proved by the Team lineage below: an in-place edit
  // of the lead or of authored text leaves no row in the launch record.
  if (!options.readRecord()) return false;
  const source = options.readSource(),
    lead = source.members.find((member) => member.role === 'lead');
  const selected = registration.members.find((member) => member.memberId === lead?.memberId);
  if (!lead || !selected) return false;
  return team.owner.nativeRoster.capturedMemberCurrent(
    options.principalId,
    source.configurationRevision,
    {
      memberId: lead.memberId,
      name: lead.name,
      role: lead.role,
      settings: lead.settings,
      delivery: selected.delivery,
    },
    source.savedSettings
  );
}
