import { readRuntimeAllocationOriginal } from '../runtime/RuntimeOpenPreparation.js';
import { RuntimeOwnerError } from '../runtime/contracts.js';
import { runtimeDigest, normalizeBinding } from '../runtime/identity.js';
import { settledRuntimeWork } from '../runtime/settledRuntimeInput.js';
import type { RuntimeBinding, RuntimeSessionRecord } from '../runtime/contracts.js';
import type { TeamLaunchRecord } from '../team-launch/contracts.js';
import { unopenedGenerations } from '../team-launch/unopenedGenerations.js';
import { captureTeamAccountRead } from './captureTeamAccountRead.js';
import { lstatSync } from 'node:fs';
import { join } from 'node:path';
import { TeamOwnerStore } from '../adapters/team/TeamOwnerStore.js';
import { authorizeTeamGrant } from '../team/TeamDeliveryAuthority.js';
import { memberBinding } from '../team/DeliveryRecovery.js';
import { hostedTeamDefinitionSchema } from '../team-registry/definition.js';
import { liveRosterIdSchema, liveRosterHashSchema } from '../team/rosterContracts.js';
import { managementValuesEqual } from '../management/identity.js';
import type { OwnerState } from '../team/ownerState.js';
import type { DeliveryBinding } from '../team/contracts.js';
import type { TeamHostProfile } from './TeamHost.js';
import type { RuntimeOwner } from '../runtime/RuntimeOwner.js';

import type { MemberEntry, HostedTeam } from './MemberEntry.js';
import { withVerificationPass } from '../adapters/fs/verificationPass.js';
import { inDisplayRead } from './displayReadCache.js';
import { captureRuntimeReleaseCensus } from './runtimeReleaseCensus.js';
import { withOriginalCheckRegion } from './originalCheckRegion.js';
import type { CapturedProviderCurrent, TeamOwner } from '../team/TeamOwner.js';

/**
 * runtimeControlAuthority.ts checks the original Team and Runtime resources used
 * by control operations. Saved definitions, initial sessions and retained launches
 * can describe different generations, so a missing current launch cannot establish
 * that those original resources have been released or authorize another allocation.
 *
 * Control checks retain the owner's grant and namespace observations across the
 * operations they protect. Historical release proofs inspect every retained launch
 * and session, while an owner census keeps removed allocations visible after a
 * Desktop restart. Display reads never supply an action's release authority.
 */

/** A no-Launch Team may still own initial sessions. Inspect originals without preparing material. */
export function assertInitialRuntimeReleased(options: {
  profile: TeamHostProfile;
  teams: ReadonlyMap<string, HostedTeam>;
  teamId: string;
  runtime: Pick<RuntimeOwner, 'assertMemberReleased'>;
  assertCurrent(): void;
}): readonly DeliveryBinding[] {
  options.assertCurrent();
  const team = options.teams.get(options.teamId);
  if (!team) throw new RuntimeOwnerError('hold');
  const owner = team.owner,
    attached = structuredClone(team.definition),
    principalId = options.profile.principalId,
    ownerProfile = structuredClone(options.profile.owner);
  const slots = options.profile.teams.flatMap((definition, index) =>
    definition.binding.teamId === options.teamId ? [{ definition, index }] : []
  );
  if (slots.length > 1) throw new RuntimeOwnerError('hold');
  const slot = slots[0],
    original = hostedTeamDefinitionSchema.parse(slot?.definition ?? attached);
  if (
    !managementValuesEqual(original.binding, attached.binding) ||
    original.scope.runId !== attached.scope.runId ||
    new Set(original.members.map((member) => member.memberId)).size !== original.members.length ||
    new Set(original.members.map((member) => member.name)).size !== original.members.length
  )
    throw new RuntimeOwnerError('hold');
  const deliveries = original.members.filter((member) => member.delivery !== undefined);
  const initialSlots = () =>
    (options.profile.runtime?.members ?? []).flatMap((profile, index) =>
      profile.teamId === options.teamId ? [{ index, profile }] : []
    );
  const initial = structuredClone(initialSlots());
  if (
    new Set(initial.map((row) => row.profile.memberId)).size !== initial.length ||
    initial.some((row) => !deliveries.some((member) => member.memberId === row.profile.memberId))
  )
    throw new RuntimeOwnerError('hold');
  for (const member of deliveries) {
    const delivery = member.delivery!;
    if (
      delivery.backendId !== original.binding.backendId ||
      delivery.teamId !== options.teamId ||
      delivery.teamName !== original.binding.teamName ||
      delivery.runId !== original.scope.runId ||
      delivery.memberId !== member.memberId
    )
      throw new RuntimeOwnerError('hold');
  }
  const store = new TeamOwnerStore(options.profile.owner.storageRoot, original.binding.teamName, {
    createNamespace: false,
  });
  const inspect = () => {
    options.assertCurrent();
    if (
      options.teams.get(options.teamId) !== team ||
      team.owner !== owner ||
      options.profile.principalId !== principalId ||
      !managementValuesEqual(team.definition, attached) ||
      !managementValuesEqual(options.profile.owner, ownerProfile) ||
      !managementValuesEqual(initialSlots(), initial) ||
      (slot
        ? options.profile.teams[slot.index] === undefined ||
          !managementValuesEqual(options.profile.teams[slot.index], original)
        : options.profile.teams.some((row) => row.binding.teamId === options.teamId))
    )
      throw new RuntimeOwnerError('hold');
    return store.fenced(() => {
      const stat = lstatSync(join(store.directory, 'state.json'));
      if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 32 * 1024 * 1024)
        throw new RuntimeOwnerError('hold');
      const state = store.read<OwnerState>('state.json');
      if (
        !state ||
        state.schemaVersion !== 1 ||
        state.ready !== true ||
        !managementValuesEqual(state.binding, original.binding) ||
        !Array.isArray(state.members) ||
        state.members.length > 256 ||
        !Array.isArray(state.grants) ||
        state.grants.length > 1024 ||
        (state.runtimeCaptures !== undefined &&
          (!Array.isArray(state.runtimeCaptures) || state.runtimeCaptures.length > 0)) ||
        (state.removedMembers !== undefined &&
          (!Array.isArray(state.removedMembers) || state.removedMembers.length > 1024)) ||
        (state.rosterCommands !== undefined &&
          (!Array.isArray(state.rosterCommands) || state.rosterCommands.length > 1024)) ||
        state.rosterProjection !== undefined ||
        state.lifecycle?.cleanupPending ||
        state.lifecycle?.deletedAt ||
        (state.runtimeNeverLaunched !== undefined && state.runtimeNeverLaunched !== true)
      )
        throw new RuntimeOwnerError('hold');
      if (
        state.rosterCommands?.some(
          (receipt) =>
            !receipt ||
            typeof receipt !== 'object' ||
            Array.isArray(receipt) ||
            receipt.nativeCreation !== undefined
        )
      )
        throw new RuntimeOwnerError('hold');
      if (
        state.lifecycle !== undefined &&
        (!state.lifecycle ||
          typeof state.lifecycle !== 'object' ||
          Array.isArray(state.lifecycle) ||
          typeof state.lifecycle.cleanupPending !== 'boolean' ||
          typeof state.lifecycle.cleanupCommandId !== 'string' ||
          !state.lifecycle.cleanupCommandId ||
          Object.keys(state.lifecycle).some(
            (key) => !['cleanupPending', 'cleanupCommandId', 'deletedAt'].includes(key)
          ))
      )
        throw new RuntimeOwnerError('hold');
      for (const member of state.members)
        hostedTeamDefinitionSchema.shape.members.element.parse(member);
      for (const removed of state.removedMembers ?? []) {
        const { removedAt, removalCommandId, removalRevision, ...member } = removed;
        if (typeof removedAt !== 'string' || !removedAt) throw new RuntimeOwnerError('hold');
        if ((removalCommandId === undefined) !== (removalRevision === undefined))
          throw new RuntimeOwnerError('hold');
        if (removalCommandId !== undefined) {
          if (
            !liveRosterIdSchema.safeParse(removalCommandId).success ||
            !liveRosterHashSchema.safeParse(removalRevision).success
          )
            throw new RuntimeOwnerError('hold');
          const receipts = (state.rosterCommands ?? []).filter(
            (receipt) => receipt.commandId === removalCommandId
          );
          if (receipts.length !== 1 || receipts[0]!.revision !== removalRevision)
            throw new RuntimeOwnerError('hold');
        }
        hostedTeamDefinitionSchema.shape.members.element.parse(member);
      }
      for (const { revision, ...row } of state.grants) {
        hostedTeamDefinitionSchema.shape.grants.element.parse(row);
        if (revision !== undefined && (!Number.isSafeInteger(revision) || revision < 1))
          throw new RuntimeOwnerError('hold');
      }
      if (
        new Set(state.members.map((member) => member.memberId)).size !== state.members.length ||
        new Set(state.members.map((member) => member.name)).size !== state.members.length ||
        new Set(state.grants.map((grant) => grant.principalId)).size !== state.grants.length
      )
        throw new RuntimeOwnerError('hold');
      const grant = authorizeTeamGrant(state, store, principalId, 'read');
      if (
        state.grants.filter((row) => row.principalId === principalId).length !== 1 ||
        !Number.isSafeInteger(grant.revision ?? 1) ||
        (grant.revision ?? 1) < 1
      )
        throw new RuntimeOwnerError('hold');
      try {
        lstatSync(join(store.directory, 'launches', `${runtimeDigest(original.scope.runId)}.json`));
        throw new RuntimeOwnerError('hold');
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      }
      const members = [...state.members, ...(state.removedMembers ?? [])];
      const selected = members.filter((member) => member?.delivery !== undefined);
      if (new Set(selected.map((member) => member.memberId)).size !== selected.length)
        throw new RuntimeOwnerError('hold');
      for (const member of deliveries) {
        const matches = members.filter((row) => row.memberId === member.memberId);
        if (matches.length !== 1 || matches[0]!.name !== member.name)
          throw new RuntimeOwnerError('hold');
      }
      for (const member of selected) {
        const before = deliveries.find((row) => row.memberId === member.memberId);
        if (
          !before ||
          before.name !== member.name ||
          !managementValuesEqual(member.delivery, before.delivery)
        )
          throw new RuntimeOwnerError('hold');
      }
      if (!slot && (state.runtimeNeverLaunched !== true || deliveries.length || selected.length))
        throw new RuntimeOwnerError('hold');
      return structuredClone(state);
    });
  };
  const before = inspect();
  // Runtime-to-Team authority callbacks retain the existing lock order.
  for (const member of deliveries)
    options.runtime.assertMemberReleased(memberBinding(member.delivery!));
  if (!managementValuesEqual(inspect(), before)) throw new RuntimeOwnerError('hold');
  return deliveries.map((member) => structuredClone(member.delivery!));
}

/** Retain the trusted caller's grant epoch across async control/allocation fences. */
export function captureRuntimeControlAuthority(options: {
  entry: Pick<MemberEntry, 'team' | 'binding'>;
  principalId: string;
  assertWriter(): void;
  isSealed(): boolean;
  restore?: boolean;
}): (() => void) & { assertRestorePublication(binding: RuntimeBinding): void } {
  const { entry, principalId } = options;
  const original = structuredClone(entry.binding), owner = entry.team.owner;
  const revision = owner.withLaunchAuthority(principalId, 'read', (value) => value);
  const sameOriginal = (binding: RuntimeBinding) =>
    runtimeDigest(options.restore ? { ...binding, generation: original.generation } : binding) ===
      runtimeDigest(original);
  const check = (published?: RuntimeBinding) => {
    options.assertWriter();
    const current = published ?? entry.binding;
    if (
      options.isSealed() ||
      entry.team.owner !== owner ||
      !sameOriginal(entry.binding) ||
      !sameOriginal(current) ||
      !owner.withLaunchAuthority(
        principalId,
        'read',
        (value) =>
          // Both original read-only checks share the still-held Team lock. The
          // nested control check still revalidates its namespace and reads fresh state.
          value === revision &&
          owner.authorizeRuntimeAccess(principalId, current, 'control')
      )
    )
      throw new RuntimeOwnerError('forbidden');
  };
  return Object.freeze(Object.assign(() => check(), {
    assertRestorePublication(binding: RuntimeBinding) {
      if (!options.restore || !binding) throw new RuntimeOwnerError('forbidden');
      check(binding);
    },
  }));
}

interface DefaultAllocation {
  entry: MemberEntry;
  team: HostedTeam;
  owner: TeamOwner;
  binding: string;
  source: string;
  token: object;
  assertion: (mode?: unknown) => void;
}

// Function provenance only: no grant, currentness result or owner state is retained here.
const defaultAllocations = new WeakMap<() => void, DefaultAllocation>();
const freshAllocations = new WeakMap<
  () => void,
  { original: () => void; captured: DefaultAllocation; assertion: (mode?: unknown) => void }
>();

function sourceIdentity(team: HostedTeam): string {
  return runtimeDigest({
    definition: team.definition,
    capture: team.capture ?? null,
    configurationRevision: team.configurationRevision ?? null,
    launchId: team.launchId ?? null,
  });
}

function excludedFreshSelection(entry: MemberEntry): boolean {
  return !!(
    entry.liveRosterCapture ||
    entry.selection?.restore ||
    entry.selection?.checkpointSource ||
    entry.config.checkpointRef !== undefined
  );
}

function assertDefaultIdentity(captured: DefaultAllocation, entry: MemberEntry): void {
  if (
    entry !== captured.entry ||
    entry.team !== captured.team ||
    captured.team.owner !== captured.owner ||
    runtimeDigest(entry.binding) !== captured.binding ||
    sourceIdentity(captured.team) !== captured.source
  )
    throw new RuntimeOwnerError('forbidden');
}

/** The original default callback; only its private token can retain an inherited entry boundary. */
export function captureDefaultRuntimeAllocationAuthority(options: {
  entry: MemberEntry;
  team: HostedTeam;
  principalId: string;
  assertWriter(): void;
  isSealed(): boolean;
}): () => void {
  const { entry, team, principalId } = options;
  const captured = captureRuntimeControlAuthority(options);
  const withAuthorityRead = captureTeamAccountRead({
    entry,
    principalId,
    assertCurrent: options.assertWriter,
  });
  const token = Object.freeze({});
  const assertion = (mode?: unknown) =>
    withAuthorityRead(
      () => {
        team.owner.assertExecutionAllowed(principalId);
        captured();
      },
      mode === token ? true : undefined
    );
  // Native additions can use a distinct captured Team; their ordinary callback remains unchanged.
  if (entry.team === team)
    defaultAllocations.set(assertion, {
      entry,
      team,
      owner: team.owner,
      binding: runtimeDigest(entry.binding),
      source: sourceIdentity(team),
      token,
      assertion,
    });
  return assertion;
}

/** Called only by the original no-restore/no-selected-source openSession branch. */
export function bindDefaultFreshAllocationAuthority(
  assertion: () => void,
  entry: MemberEntry
): () => void {
  const captured = defaultAllocations.get(assertion);
  if (!captured) return assertion;
  assertDefaultIdentity(captured, entry);
  if (excludedFreshSelection(entry)) return assertion;
  const fresh = (mode?: unknown) =>
    captured.assertion(mode === captured.token ? captured.token : undefined);
  freshAllocations.set(fresh, { original: assertion, captured, assertion: fresh });
  return fresh;
}

/** Only exact original function identities can join the already-held same-Team provider fence. */
export function readDefaultFreshAllocationContinuation(
  assertion: () => void,
  entry: MemberEntry
): CapturedProviderCurrent | undefined {
  const delegated = readRuntimeAllocationOriginal(assertion),
    original = delegated ?? assertion;
  const fresh = freshAllocations.get(original);
  if (!fresh) return undefined;
  const allocate: (mode?: unknown) => void = assertion;
  return (owner, binding) => {
    const captured = fresh.captured;
    if (
      readRuntimeAllocationOriginal(assertion) !== delegated ||
      freshAllocations.get(original) !== fresh ||
      defaultAllocations.get(fresh.original) !== captured ||
      owner !== captured.owner ||
      runtimeDigest(binding) !== captured.binding ||
      excludedFreshSelection(entry)
    )
      throw new RuntimeOwnerError('forbidden');
    assertDefaultIdentity(captured, entry);
    allocate(captured.token);
  };
}

/** Original unavailable-material release predicate; the existing Captures owner supplies every reader. */
export function assertUnavailableRuntimeReleased(options: {
  unavailable: ReadonlyMap<
    string,
    readonly import('../team/runtimeRegistrationContracts.js').TeamRuntimeCapture[]
  >;
  teams: ReadonlyMap<string, HostedTeam>;
  store(team: HostedTeam): TeamOwnerStore;
  record(
    store: TeamOwnerStore,
    launchId: string
  ): import('../team-launch/contracts.js').TeamLaunchRecord | undefined;
  assertRecordScope(
    team: HostedTeam,
    record: import('../team-launch/contracts.js').TeamLaunchRecord | undefined
  ): void;
  source(
    team: HostedTeam,
    registration: import('../team/runtimeRegistrationContracts.js').TeamRuntimeCapture
  ): unknown;
  readRuntimeSiblings(
    binding: import('../runtime/contracts.js').RuntimeBinding
  ): import('../runtime/contracts.js').RuntimeSessionRecord[];
}): void {
  for (const [teamId, registrations] of options.unavailable) {
    const team = options.teams.get(teamId)!;
    const store = options.store(team);
    const original = new Map<string, { binding: RuntimeBinding; absentAllowed: boolean }>();
    const retain = (binding: RuntimeBinding | null | undefined, absentAllowed: boolean) => {
      if (!binding) return;
      const value = normalizeBinding(binding);
      if (value.backendId !== team.definition.binding.backendId || value.teamId !== teamId)
        throw new RuntimeOwnerError('hold');
      const key = runtimeDigest(value),
        previous = original.get(key);
      original.set(key, {
        binding: value,
        absentAllowed: absentAllowed && (previous?.absentAllowed ?? true),
      });
    };
    const inspect = (record: TeamLaunchRecord | undefined, bindings: readonly RuntimeBinding[]) => {
      const settled =
        record &&
        !record.memberActions?.some((row) => !['selected', 'refused'].includes(row.phase)) &&
        !record.liveMembership?.some(
          (row) => !['selected', 'removed', 'compensated', 'rejected'].includes(row.phase)
        ) &&
        !record.resumePreparations?.some((row) =>
          row.members.some(
            (member) =>
              !member.refused &&
              !record.restorations?.some((selected) => selected.commandId === member.commandId)
          )
        ) &&
        (!record.worktreePreparation ||
          record.worktreePreparation.completedSourceDigest !== undefined);
      if (record && !settled) throw new RuntimeOwnerError('hold');
      const unclaimed =
        !!record &&
        !!settled &&
        record.startCommandId === undefined &&
        record.startedAtMs === undefined &&
        record.preparation === undefined &&
        record.members.every((member) =>
          member.attempts.every((attempt) => attempt.claimed === false)
        );
      const unopened = record && unopenedGenerations(record);
      const neverOpened = (binding: RuntimeBinding | null) =>
        !!binding && !!unopened?.has(runtimeDigest(normalizeBinding(binding)));
      for (const binding of bindings) retain(binding, unclaimed || neverOpened(binding));
      for (const member of [
        ...(record?.definition.members ?? []),
        ...(record?.memberActions?.flatMap((row) => [row.source, row.selected]) ?? []),
        ...(record?.restorations?.map((row) => row.member) ?? []),
        ...(record?.nativeAdditions?.map((row) => row.member) ?? []),
        ...(record?.liveMembership?.flatMap((row) => [
          ...(row.intent.source ? [row.intent.source] : []),
          ...(row.selected ? [row.selected] : []),
        ]) ?? []),
      ]) {
        // An existing record of an unopened generation is still checked for release.
        retain(member.binding, unclaimed || neverOpened(member.binding));
        retain(member.restore?.sourceBinding, false);
      }
    };
    const seedRecord = options.record(store, team.definition.scope.runId);
    options.assertRecordScope(team, seedRecord);
    const initialBindings = team.definition.members.flatMap((member) =>
      member.delivery && !registrations.some((row) => row.launchId === member.delivery!.runId)
        ? [normalizeBinding(member.delivery)]
        : []
    );
    if (!seedRecord && registrations.length) {
      // A real first registration superseded the initial deliveries only after release.
      // This proves that transition, not that an initial allocation never existed.
      options.source(team, registrations[0]!);
      for (const binding of initialBindings) retain(binding, true);
    } else inspect(seedRecord, initialBindings);
    for (const registration of registrations) {
      options.source(team, registration); // Recheck the original registration/source, never a current seed.
      inspect(
        options.record(store, registration.launchId),
        registration.members.map((member) => normalizeBinding(member.delivery))
      );
    }
    const checked = new Map<string, RuntimeSessionRecord[]>();
    for (const { binding, absentAllowed } of original.values()) {
      const key = runtimeDigest({
        backendId: binding.backendId,
        teamId: binding.teamId,
        memberId: binding.memberId,
      });
      let siblings = checked.get(key);
      if (!siblings) {
        siblings = options.readRuntimeSiblings(binding);
        for (const row of siblings)
          if (
            row.phase !== 'closed' ||
            row.custody !== 'released' ||
            !settledRuntimeWork(row) ||
            row.checkpoints?.some((checkpoint) => checkpoint.status === 'capturing')
          )
            throw new RuntimeOwnerError('hold');
        checked.set(key, siblings);
      }
      if (
        !siblings.some(
          (row) => runtimeDigest(normalizeBinding(row.binding)) === runtimeDigest(binding)
        ) &&
        !absentAllowed
      )
        throw new RuntimeOwnerError('hold');
    }
  }
}

/**
 * assertRuntimeRosterReleased proves the original resource inventory released before
 * a saved definition changes. A Team without retained launches keeps its initial
 * resource proof; a cold historical roster checks every retained generation and
 * its current and removed owner allocations instead of claiming it never launched.
 * Every launch and session keeps its physical custody check, and the closing
 * census refuses resources omitted by a recreated profile or changed during the proof.
 */
export function assertRuntimeRosterReleased(
  ports: {
    options: Pick<
      import('./RuntimeTeamInitialization.js').RuntimeTeamCaptureOptions,
      'profile' | 'teams'
    >;
    store(team: HostedTeam): TeamOwnerStore;
    hasRuntimeOpening: typeof import('./createRuntimeLifecyclePorts.js').hasRuntimeOpening;
    readRuntimeCaptureRecord: typeof import('./retainedRuntimeCapture.js').readRuntimeCaptureRecord;
    assertRuntimeCaptureRecordScope: typeof import('./retainedRuntimeCapture.js').assertRuntimeCaptureRecordScope;
  },
  input: {
    teamId: string;
    members: readonly import('../team/contracts.js').TeamMember[];
    retainedLaunches: ReadonlyMap<
      string,
      import('./createRuntimeNativeMemberCreation.js').RetainedNativeLaunch
    >;
    runtime: import('../runtime/RuntimeOwner.js').RuntimeOwner;
    opening: ReadonlySet<Promise<unknown>>;
    excludeOpening?: Promise<unknown>;
    isCaptured: boolean;
    assertCurrent(): void;
  }
): void {
  // A release proof precedes a definition edit; it never takes a display read's shared verdicts.
  if (inDisplayRead()) throw new RuntimeOwnerError('hold');
  input.assertCurrent();
  if (ports.hasRuntimeOpening(input.opening, input.teamId, input.excludeOpening))
    throw new RuntimeOwnerError('hold');
  const retained = [...input.retainedLaunches.values()].filter(
    (row) => row.team.definition.binding.teamId === input.teamId
  );
  const team = ports.options.teams.get(input.teamId);
  if (!team) throw new RuntimeOwnerError('hold');
  const history = !input.isCaptured &&
    team.owner.runtimeCaptures(ports.options.profile.principalId).length > 0;
  const assertCensus = history
    ? captureRuntimeReleaseCensus({
        team,
        principalId: ports.options.profile.principalId,
        assertCurrent: input.assertCurrent,
      })
    : undefined;
  let releasedInitial: readonly DeliveryBinding[] = [];
  if (!retained.length || (!input.isCaptured && !history)) {
    releasedInitial = assertInitialRuntimeReleased({
      profile: ports.options.profile,
      teams: ports.options.teams,
      teamId: input.teamId,
      runtime: input.runtime,
      assertCurrent: input.assertCurrent,
    });
    // A first capture can already have a prepared Launch before its Team registration.
    // Keep checking that Launch after proving every original initial resource released.
    if (!retained.length) return;
  }
  const known = new Set<string>();
  const exactBindings = new Set<string>();
  const launches = new Set<string>();
  for (const row of retained) {
    input.assertCurrent();
    const launchId = row.team.launchId ?? row.team.definition.scope.runId,
      store = ports.store(row.team);
    launches.add(launchId);
    const read = () =>
      row.team.owner.withLaunchAuthority(
        ports.options.profile.principalId,
        'control',
        (_revision, original) => {
          const record = ports.readRuntimeCaptureRecord(
            { directory: store.directory, read: original.read },
            launchId
          );
          ports.assertRuntimeCaptureRecordScope(row.team, record);
          if (!record) throw new RuntimeOwnerError('hold');
          return record;
        }
      );
    const record = read();
    // The region covers the whole read. Only the record loads inside the read's own Team fence
    // share one capture check; its closing guard and Runtime reads after that fence check physically.
    withOriginalCheckRegion(() => row.launch.assertControlOriginal());
    if (
      record.memberActions?.some((action) => !['selected', 'refused'].includes(action.phase)) ||
      record.liveMembership?.some(
        (action) => !['selected', 'removed', 'compensated', 'rejected'].includes(action.phase)
      ) ||
      record.resumePreparations?.some((preparation) =>
        preparation.members.some(
          (member) =>
            !member.refused &&
            !record.restorations?.some((selected) => selected.commandId === member.commandId)
        )
      ) ||
      (record.worktreePreparation && !record.worktreePreparation.completedSourceDigest)
    )
      throw new RuntimeOwnerError('hold');
    const unclaimed = record.members.every((member) =>
      member.attempts.every((attempt) => !attempt.claimed)
    );
    const unopened = unopenedGenerations(record);
    const neverOpened = (binding: RuntimeBinding | null) =>
      !!binding && unopened.has(runtimeDigest(normalizeBinding(binding)));
    const bindings = new Map<string, { binding: RuntimeBinding; absentAllowed: boolean }>();
    const retain = (binding: RuntimeBinding | null | undefined, absentAllowed: boolean) => {
      if (!binding) return;
      const normalized = normalizeBinding(binding),
        key = runtimeDigest(normalized);
      if (
        normalized.teamId !== input.teamId ||
        normalized.backendId !== row.team.definition.binding.backendId ||
        normalized.runId !== launchId
      )
        throw new RuntimeOwnerError('hold');
      known.add(runtimeDigest({ memberId: normalized.memberId, runId: normalized.runId }));
      exactBindings.add(key);
      bindings.set(key, {
        binding: normalized,
        absentAllowed: absentAllowed && (bindings.get(key)?.absentAllowed ?? true),
      });
    };
    for (const member of [
      ...record.definition.members,
      ...(record.memberActions?.flatMap((action) => [action.source, action.selected]) ?? []),
      ...(record.restorations?.map((restore) => restore.member) ?? []),
      ...(record.nativeAdditions?.map((addition) => addition.member) ?? []),
      ...(record.liveMembership?.flatMap((action) => [
        ...(action.intent.source ? [action.intent.source] : []),
        ...(action.selected ? [action.selected] : []),
      ]) ?? []),
    ]) {
      retain(member.binding, unclaimed || neverOpened(member.binding));
      retain(member.restore?.sourceBinding, false);
    }
    for (const { binding, absentAllowed } of bindings.values()) {
      const observed = input.runtime.readCapturedSession(binding);
      if (observed.attached || (!observed.record && !absentAllowed))
        throw new RuntimeOwnerError('hold');
      input.runtime.assertMemberReleased(binding);
    }
    input.assertCurrent();
    if (!managementValuesEqual(read(), record)) throw new RuntimeOwnerError('hold');
  }
  // A cold historical roster cannot become a no-launch proof when initial profile slots disappear.
  // Its owner census must still match the exact generations and registrations checked above.
  assertCensus?.(exactBindings, launches);
  if (
    input.members.some(
      (member) =>
        member.delivery &&
        !known.has(
          runtimeDigest({
            memberId: member.memberId,
            runId: member.delivery.runId,
          })
        ) &&
        !releasedInitial.some(
          (delivery) =>
            delivery.memberId === member.memberId &&
            managementValuesEqual(delivery, member.delivery)
        )
    )
  )
    throw new RuntimeOwnerError('hold');
  input.assertCurrent();
}

interface RuntimeMemberAuthorityPorts {
  options: Pick<
    import('./RuntimeTeamCoordinatorOptions.js').RuntimeTeamCoordinatorOptions,
    'assertWriter'
  >;
  assertAvailable(teamId: string): void;
  isSealed(): boolean;
  readMemberProfilePairs: typeof import('./createMemberEntry.js').readMemberProfilePairs;
  assertCapturedRosterCurrent: typeof import('./teamRoster.js').assertCapturedRosterCurrent;
  readCapturedProviderAuthority: typeof import('./teamRoster.js').readCapturedProviderAuthority;
}
/** Entries whose profile pairs the active synchronous caller reads and compares itself next. */
const pairsComparedByCaller = new Set<MemberEntry>();

/**
 * Run `select`, whose member currentness check would read `entry`'s profile pairs, and then let
 * `compare` read and compare those pairs once, physically, in the same synchronous call. Only that
 * identical read of this exact entry is left to `compare`; every other member is read as before,
 * and a failed `select` never reaches `compare`. A display read inside `select` still reads its
 * own pairs: its verdict may be reused later in that read, without this comparison.
 */
export function selectThenComparePairs<T>(
  entry: MemberEntry,
  select: () => T,
  compare: () => void
): T {
  const owned = !pairsComparedByCaller.has(entry);
  if (owned) pairsComparedByCaller.add(entry);
  let result: T;
  try {
    result = select();
  } finally {
    if (owned) pairsComparedByCaller.delete(entry);
  }
  compare();
  return result;
}

export function assertRuntimeMemberCurrent(
  ports: RuntimeMemberAuthorityPorts,
  entry: MemberEntry,
  requireLiveEndpoint = true
): void {
  withVerificationPass(() => {
    ports.options.assertWriter();
    ports.assertAvailable(entry.binding.teamId);
    if (inDisplayRead() || !pairsComparedByCaller.has(entry)) ports.readMemberProfilePairs(entry);
    ports.assertCapturedRosterCurrent(entry.team, entry.profile.principalId);
    if (
      ports.isSealed() ||
      (requireLiveEndpoint &&
        entry.endpointExpiresAtMs !== undefined &&
        Date.now() >= entry.endpointExpiresAtMs) ||
      !entry.team.owner.authorizeMemberBinding(entry.binding, 'dispatch')
    )
      throw new RuntimeOwnerError('forbidden');
  });
}

export function readRuntimeProviderAuthority(
  ports: RuntimeMemberAuthorityPorts,
  entry: MemberEntry,
  onCurrent?: Parameters<RuntimeMemberAuthorityPorts['readCapturedProviderAuthority']>[3]
): 'current' | 'roster-not-applicable' {
  ports.options.assertWriter();
  ports.assertAvailable(entry.binding.teamId);
  if (
    ports.isSealed() ||
    (entry.endpointExpiresAtMs !== undefined && Date.now() >= entry.endpointExpiresAtMs)
  )
    throw new RuntimeOwnerError('forbidden');
  return ports.readCapturedProviderAuthority(
    entry.team,
    entry.profile.principalId,
    entry.binding,
    onCurrent
  );
}
