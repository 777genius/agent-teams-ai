import type { MemberEntry, MemberProfileOriginal, RuntimeMemberOriginal } from './MemberEntry.js';
import { FileTeamRuntimeBindings } from '../adapters/team/FileTeamRuntimeBindings.js';
import { RuntimeOwnerError } from '../runtime/contracts.js';
import { canonicalManagementValue, managementValuesEqual } from '../management/identity.js';
import { sameProfileDigestPair, validProfileDigestPairs } from '../management/commandIdentity.js';
import { readUnconfiguredInitialMember } from '../team-launch/applyUnconfiguredMemberSelections.js';
import type { DeliveryBinding } from '../team/contracts.js';
import type { TeamStore } from '../team/ports.js';
import type { RuntimeMemberProfile } from './runtimeProfile.js';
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
import {
  runtimeCaptureSourceSchema,
  sameRuntimeCaptureSource,
  runtimeCaptureRegistration,
  validateRuntimeCaptureMcpArtifacts,
} from './runtimeCaptureSource.js';
import { RetainedRuntimeRecipeOriginal } from './RetainedRuntimeRecipeOriginal.js';
import { originalCheckGuard } from './originalCheckRegion.js';
import type { RuntimeCaptureSource } from './runtimeCaptureSource.js';
import type { TeamHostProfile } from './TeamHost.js';
import type { RuntimeTeamCaptures } from './RuntimeTeamCaptures.js';
import type { HostedTeam } from './MemberEntry.js';
import type { TeamLaunchRecord } from '../team-launch/contracts.js';
import type { TeamRuntimeCapture } from '../team/runtimeRegistrationContracts.js';

function runtimeCaptureRecordPath(
  store: Pick<TeamOwnerStore, 'directory'>,
  launchId: string
): string | undefined {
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
  return path;
}

function validateRuntimeCaptureRecord(
  record: TeamLaunchRecord | undefined,
  launchId: string
): asserts record is TeamLaunchRecord {
  if (
    !record ||
    record.schemaVersion !== 1 ||
    !record.definition ||
    record.definition.launchId !== launchId ||
    record.fingerprint !== runtimeDigest(record.definition)
  )
    throw new TeamLaunchError('hold', 'capture-record');
  validateLaunchRecord(
    liveRosterValidationRecord(record),
    record.fingerprint,
    record.definition.members.length
  );
  validateNativeLaunchAdditions(record);
  validateMemberSelectionChain(record);
}

export function readRuntimeCaptureRecord(
  store: Pick<TeamOwnerStore, 'directory' | 'read'>,
  launchId: string
): TeamLaunchRecord | undefined {
  const path = runtimeCaptureRecordPath(store, launchId);
  if (path === undefined) return undefined;
  const record = store.read<TeamLaunchRecord>(path);
  validateRuntimeCaptureRecord(record, launchId);
  return record;
}

/** One fixed launch; every call reads and parses its actual original bytes. */
export function createRuntimeCaptureRecordReader(launchId: string) {
  let validated: string | undefined,
    invocation: object | undefined,
    reading = 0;
  const read = (
    store: Pick<TeamOwnerStore, 'directory' | 'read'>
  ): {
    record: TeamLaunchRecord | undefined;
    decoded?: object;
  } => {
    const previous = validated,
      original = {};
    validated = undefined;
    invocation = original;
    const nested = reading++ > 0;
    let completed: string | undefined;
    try {
      const path = runtimeCaptureRecordPath(store, launchId);
      if (path === undefined) return { record: undefined };
      const selected: {
        token?: object;
        entry?: { text: string; record: TeamLaunchRecord } | undefined;
      } = {};
      const value = store.read<unknown>(path, (text) => {
        selected.token = Object.freeze({});
        selected.entry = undefined;
        selected.entry = { text, record: JSON.parse(text) as TeamLaunchRecord };
        return selected.token;
      });
      const entry = value === selected.token ? selected.entry : undefined;
      const record = (entry ? entry.record : value) as TeamLaunchRecord | undefined;
      if (!entry || previous !== entry.text) validateRuntimeCaptureRecord(record, launchId);
      if (entry && Buffer.byteLength(entry.text, 'utf8') <= 1024 * 1024) completed = entry.text;
      return {
        record,
        ...(entry && !nested && invocation === original ? { decoded: original } : {}),
      };
    } finally {
      reading--;
      // A failed outer read discards any validation published by a reentrant read.
      validated = completed;
    }
  };
  // These originals previously belonged to the same capture closure; no matcher receives a row.
  const expectedSources: { source: RuntimeCaptureSource; canonical: string }[] = [];
  let sourceState:
    | {
        sourceSeen: boolean;
        selectedSeen: boolean;
        selectedSource?: RuntimeCaptureSource;
      }
    | undefined;
  const expectSource = (source: RuntimeCaptureSource) => {
    const canonical = canonicalManagementValue(source);
    expectedSources.push({ source, canonical });
  };
  const matchesSource = (value: unknown, current?: () => string) =>
    expectedSources.some(
      ({ source, canonical }) =>
        isDeepStrictEqual(value, source) ||
        (current ? current() : canonicalManagementValue(value)) === canonical
    );
  return Object.assign((store: Pick<TeamOwnerStore, 'directory' | 'read'>) => read(store).record, {
    beginSources(source?: RuntimeCaptureSource): void {
      if (sourceState) throw new TeamLaunchError('hold', 'capture-source');
      if (source !== undefined) expectSource(source);
      sourceState = { sourceSeen: source !== undefined, selectedSeen: false };
    },
    expectSource,
    matchesSource: (value: unknown) => matchesSource(value),
    selectSource(source: RuntimeCaptureSource): void {
      if (!sourceState) throw new TeamLaunchError('hold', 'capture-source');
      sourceState.selectedSource = source;
    },
    assertSources(store: Pick<TeamOwnerStore, 'directory' | 'read'>, team: HostedTeam): void {
      if (!sourceState) throw new TeamLaunchError('hold', 'capture-source');
      // read's validation finally completes before any scope/source check, as on ordinary reads.
      const observed = read(store),
        retained = observed.record;
      if (!retained) {
        if (sourceState.sourceSeen) throw new TeamLaunchError('hold', 'capture-record-lost');
        return;
      }
      assertRuntimeCaptureRecordScope(team, retained);
      if (sourceState.selectedSeen && retained.definition.members.length === 0)
        throw new TeamLaunchError('hold', 'capture-selection-lost');
      if (sourceState.selectedSource && retained.definition.members.length) {
        if (!sameRuntimeCaptureSource(retained.definition.capture, sourceState.selectedSource))
          throw new TeamLaunchError('hold', 'capture-selection-changed');
        sourceState.selectedSeen = true;
      }
      for (const value of [retained.worktreePreparation?.intent, retained.definition.capture]) {
        let canonical: string | undefined;
        // The decoder never exposed this row; fallback values keep every comparison.
        const current =
          observed.decoded === undefined
            ? undefined
            : () =>
                observed.decoded === invocation
                  ? (canonical ??= canonicalManagementValue(value))
                  : canonicalManagementValue(value);
        if (value !== undefined && !matchesSource(value, current))
          throw new TeamLaunchError('hold', 'capture-source-changed');
      }
      sourceState.sourceSeen = true;
    },
  });
}

export function assertRuntimeCaptureRecordScope(
  team: HostedTeam,
  record: TeamLaunchRecord | undefined
): void {
  for (const member of record?.definition.members ?? []) {
    if (!member.binding) continue;
    const binding = normalizeBinding(member.binding);
    if (
      binding.backendId !== team.definition.binding.backendId ||
      binding.teamId !== team.definition.binding.teamId ||
      binding.runId !== record!.definition.launchId ||
      binding.memberId !== member.memberId
    )
      throw new TeamLaunchError('hold', 'capture-binding');
  }
}

/** Actual source/registration custody only; private material availability is a separate capability. */
export function readRuntimeCaptureSourceOriginal(
  profile: TeamHostProfile,
  team: HostedTeam,
  registration: TeamRuntimeCapture,
  withSource?: (source: RuntimeCaptureSource, record: TeamLaunchRecord) => undefined
) {
  const store = new TeamOwnerStore(profile.owner.storageRoot, team.definition.binding.teamName, {
    createNamespace: false,
  });
  return team.owner.withLaunchAuthority(profile.principalId, 'read', (_revision, original) => {
    const record = readRuntimeCaptureRecord(
      { directory: store.directory, read: original.read },
      registration.launchId
    );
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
    if (
      expected.launchId !== registration.launchId ||
      runtimeDigest(expected.members) !== runtimeDigest(registration.members)
    )
      throw new TeamLaunchError('hold', 'capture-binding');
    // The sole captured composition continues its original binding read under this same fence.
    withSource?.(source, record);
    return source;
  });
}

/** Selected runnable readers also validate the actual material artifacts. */
export function readRetainedRuntimeCaptureSource(
  profile: TeamHostProfile,
  team: HostedTeam,
  registration: TeamRuntimeCapture
) {
  const source = readRuntimeCaptureSourceOriginal(profile, team, registration);
  validateRuntimeCaptureMcpArtifacts(profile, team, source);
  return source;
}

/** Readonly legacy identity uses the actual registration and bounded original launch source. */
export function retainedRuntimeCaptureTemplates(
  profile: TeamHostProfile,
  team: HostedTeam,
  source: RuntimeCaptureSource,
  assertCurrent?: () => void
): RetainedRuntimeRecipeOriginal {
  const owner = team.owner,
    ownerProfile = structuredClone(profile.owner);
  const binding = structuredClone(team.definition.binding),
    principalId = profile.principalId;
  const originalRegistration = owner
    .runtimeCaptures(principalId)
    .find((row) => row.commandId === source.commandId);
  if (!originalRegistration) throw new TeamLaunchError('hold', 'capture-binding');
  const registration = structuredClone(originalRegistration);
  return RetainedRuntimeRecipeOriginal.capture({
    teamId: binding.teamId,
    memberIds: source.members.map((member) => member.memberId),
    original: source,
    readOriginal: () => readRetainedRuntimeCaptureSource(profile, team, registration),
    assertCurrent: () => {
      assertCurrent?.();
      if (
        team.owner !== owner ||
        profile.principalId !== principalId ||
        !isDeepStrictEqual(profile.owner, ownerProfile) ||
        !isDeepStrictEqual(team.definition.binding, binding) ||
        !isDeepStrictEqual(
          owner
            .runtimeCaptures(principalId)
            .find((row) => row.commandId === registration.commandId),
          registration
        )
      )
        throw new TeamLaunchError('hold', 'capture-binding');
    },
  });
}

/** Presence does not grant actor read or confirm that original custody was released. */
function hasRetainedRuntime(profile: TeamHostProfile, team: HostedTeam): boolean {
  if (team.owner.hasRetainedRuntime()) return true;
  const store = new TeamOwnerStore(profile.owner.storageRoot, team.definition.binding.teamName, {
    createNamespace: false,
  });
  try {
    const stat = lstatSync(
      join(store.directory, 'launches', runtimeDigest(team.definition.scope.runId) + '.json')
    );
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 1024 * 1024)
      throw new TeamLaunchError('hold', 'capture-record');
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
  return false;
}

/** Product-only Teams have no Runtime inventory; retained history is still validated. */
export function needsRuntimeRestore(profile: TeamHostProfile, team: HostedTeam): boolean {
  return (
    hasRetainedRuntime(profile, team) ||
    !!profile.runtime?.members.some((member) => member.teamId === team.definition.binding.teamId)
  );
}

/** Missing current runtime does not erase original seed/capture history or its cleanup debt. */
export function hasRetainedTeamRuntime(
  profile: TeamHostProfile,
  teams: ReadonlyMap<string, HostedTeam>
): boolean {
  for (const team of teams.values()) if (hasRetainedRuntime(profile, team)) return true;
  return false;
}

function retainedMembers(record: TeamLaunchRecord | undefined) {
  return [
    ...(record?.definition.members ?? []),
    ...(record?.memberActions?.flatMap((action) => [action.source, action.selected]) ?? []),
    ...(record?.restorations?.map((restore) => restore.member) ?? []),
    ...(record?.nativeAdditions?.map((addition) => addition.member) ?? []),
    ...(record?.liveMembership?.flatMap((action) =>
      [action.intent.source, action.selected].filter(
        (member): member is NonNullable<typeof member> => member !== undefined && member !== null
      )
    ) ?? []),
  ];
}

/** Actual initial custody coordinates remain readable when no private recipe can be qualified. */
export function readInitialRuntimeBindings(options: {
  profile: TeamHostProfile;
  teams: ReadonlyMap<string, HostedTeam>;
  assertOriginal(): void;
}) {
  options.assertOriginal();
  const bindings = new Map<string, ReturnType<typeof normalizeBinding>>();
  for (const team of options.teams.values())
    team.owner.withLaunchAuthority(options.profile.principalId, 'read', (_revision, original) => {
      options.assertOriginal();
      const store = new TeamOwnerStore(
        options.profile.owner.storageRoot,
        team.definition.binding.teamName,
        { createNamespace: false }
      );
      {
        const record = readRuntimeCaptureRecord(
          { directory: store.directory, read: original.read },
          team.definition.scope.runId
        );
        assertRuntimeCaptureRecordScope(team, record);
        const retain = (raw: Parameters<typeof normalizeBinding>[0] | null | undefined) => {
          if (!raw) return;
          const binding = normalizeBinding(raw);
          if (
            binding.backendId !== team.definition.binding.backendId ||
            binding.teamId !== team.definition.binding.teamId ||
            binding.runId !== team.definition.scope.runId
          )
            throw new TeamLaunchError('hold', 'initial-custody-scope');
          bindings.set(runtimeDigest(binding), binding);
        };
        for (const member of team.definition.members)
          if (member.delivery?.runId === team.definition.scope.runId) retain(member.delivery);
        for (const member of retainedMembers(record)) {
          retain(member.binding);
          retain(member.restore?.sourceBinding);
        }
      }
    });
  options.assertOriginal();
  return [...bindings.values()];
}

/** One unavailable material record cannot erase the other actual originals that still need cleanup. */
export function readOriginalRuntimeBindings(options: {
  profile: TeamHostProfile;
  teams: ReadonlyMap<string, HostedTeam>;
  assertOriginal(): void;
}): { bindings: readonly import('../runtime/contracts.js').RuntimeBinding[]; complete: boolean } {
  options.assertOriginal();
  const bindings = new Map<string, ReturnType<typeof normalizeBinding>>();
  let complete = true;
  for (const team of options.teams.values()) {
    const retain = (
      raw: Parameters<typeof normalizeBinding>[0] | null | undefined,
      runId: string
    ) => {
      if (!raw) return;
      const binding = normalizeBinding(raw);
      if (
        binding.backendId !== team.definition.binding.backendId ||
        binding.teamId !== team.definition.binding.teamId ||
        binding.runId !== runId
      )
        throw new TeamLaunchError('hold', 'runtime-custody-scope');
      bindings.set(runtimeDigest(binding), binding);
    };
    try {
      // Retained coordinates grant no Runtime authority. A damaged launch can prevent the
      // current Team census from entering its callback, but cannot erase original cleanup work.
      options.assertOriginal();
      for (const member of team.definition.members)
        if (member.delivery) retain(member.delivery, member.delivery.runId);
      options.assertOriginal();
      if (!needsRuntimeRestore(options.profile, team)) continue;
      team.owner.withLaunchAuthority(options.profile.principalId, 'read', (_revision, original) => {
        options.assertOriginal();
        const store = new TeamOwnerStore(
          options.profile.owner.storageRoot,
          team.definition.binding.teamName,
          { createNamespace: false }
        );
        const read = (runId: string, required: boolean) => {
          try {
            {
              const record = readRuntimeCaptureRecord(
                { directory: store.directory, read: original.read },
                runId
              );
              assertRuntimeCaptureRecordScope(team, record);
              if (!record && required) throw new TeamLaunchError('hold', 'runtime-custody-missing');
              for (const member of retainedMembers(record)) {
                retain(member.binding, runId);
                retain(member.restore?.sourceBinding, runId);
              }
            }
          } catch {
            complete = false;
          }
        };
        read(team.definition.scope.runId, false);
        for (const registration of team.owner.runtimeCaptures(options.profile.principalId)) {
          for (const member of registration.members) retain(member.delivery, registration.launchId);
          read(registration.launchId, true);
        }
        options.assertOriginal();
      });
    } catch {
      complete = false;
    }
  }
  options.assertOriginal();
  return { bindings: [...bindings.values()], complete };
}

/** A material-free metadata view cannot silently drop an actual retained initial member. */
export function assertInitialRuntimeInventory(options: {
  profile: TeamHostProfile;
  team: HostedTeam;
  observations: readonly RuntimeMemberOriginal[];
  readRuntimeSiblings(
    binding: ReturnType<typeof normalizeBinding>
  ): import('../runtime/contracts.js').RuntimeSessionRecord[];
  assertOriginal(): void;
}): void {
  const { team } = options;
  const bindings = readInitialRuntimeBindings({
    profile: options.profile,
    teams: new Map([[team.definition.binding.teamId, team]]),
    assertOriginal: options.assertOriginal,
  });
  const store = new TeamOwnerStore(
    options.profile.owner.storageRoot,
    team.definition.binding.teamName,
    { createNamespace: false }
  );
  const record = team.owner.withLaunchAuthority(
    options.profile.principalId,
    'read',
    (_revision, original) =>
      readRuntimeCaptureRecord(
        { directory: store.directory, read: original.read },
        team.definition.scope.runId
      )
  );
  for (const binding of bindings) {
    const known = options.observations.some(
      (row) =>
        row.binding.backendId === binding.backendId &&
        row.binding.teamId === binding.teamId &&
        row.binding.runId === binding.runId &&
        row.binding.memberId === binding.memberId
    );
    if (
      !known &&
      (record?.definition.members.some((member) => member.memberId === binding.memberId) ||
        options.readRuntimeSiblings(binding).length)
    )
      throw new TeamLaunchError('hold', 'initial-custody-incomplete');
  }
  options.assertOriginal();
}

/** Reopen only original retained definitions through the actual launch factory. */
export function installRuntimeTeamLaunchMetadata(
  options: Parameters<typeof import('./createRuntimeTeamLaunch.js').installRuntimeTeamLaunch>[0] & {
    inventory: Pick<RuntimeTeamCaptures, 'readObservations' | 'assertOriginals'>;
  },
  team: HostedTeam,
  active: boolean,
  createLaunch: typeof import('./createRuntimeTeamLaunch.js').createRuntimeTeamLaunch
): void {
  const teamId = team.definition.binding.teamId,
    launchId = team.launchId ?? team.definition.scope.runId;
  const key = runtimeDigest({ teamId, launchId });
  const existing = options.retainedLaunches.get(key);
  if (existing) {
    if (existing.team !== team) throw new TeamLaunchError('hold', 'capture-owner-changed');
    if (active) {
      options.capturedTeams.set(teamId, team);
      options.launches.set(teamId, existing.launch);
    }
    return;
  }
  const entries: MemberEntry[] = [];
  // Owner of this launch's shared capture verdicts: one Team fence body of a release proof read or
  // of an OpenCode preparation step (originalCheckRegion.ts), or one display read, checks the
  // retained member captures once, however many of its launch loads bracket them. Every other
  // fence, read and action, and every later proof, step or display read, checks them again; the
  // writer lease is checked on every call.
  const originals = {};
  const launch = createLaunch({
    root: options.profile.owner.storageRoot,
    team,
    entries,
    principalId: options.profile.principalId,
    hostIncarnation: options.hostIncarnation,
    runtime: options.runtime,
    ...(options.modelReadiness ? { modelReadiness: options.modelReadiness } : {}),
    isCurrent: options.isCurrent,
    isSealed: options.isSealed,
    assertWriter: options.assertWriter,
    trackOpening: options.trackOpening,
    onProgress: options.onProgress,
    original: true,
    readObservations: () => options.inventory.readObservations(teamId, launchId),
    assertOriginal() {
      // The writer lease runs on every call. A display read shares only its own display verdict:
      // an original check region never shares there, and outside one it checks physically.
      originalCheckGuard(
        originals,
        () => options.assertWriter(),
        () => options.inventory.assertOriginals(teamId, launchId)
      );
    },
  });
  if (!launch) return;
  options.retainedLaunches.set(key, { team, entries, launch });
  if (active) {
    options.capturedTeams.set(teamId, team);
    options.launches.set(teamId, launch);
  }
}

/** Actual initial metadata retains its source row independently of any runnable profile proof. */
export function createInitialRuntimeMemberOriginal(options: {
  profile: TeamHostProfile;
  team: HostedTeam;
  delivery: DeliveryBinding;
  base: Pick<RuntimeMemberProfile, 'memberId'>;
  assertCurrent(): void;
}) {
  const { team } = options,
    owner = team.owner;
  const delivery = structuredClone(options.delivery),
    binding = normalizeBinding(delivery);
  const store = new TeamOwnerStore(
    options.profile.owner.storageRoot,
    team.definition.binding.teamName,
    { createNamespace: false }
  );
  const readRecord = createRuntimeCaptureRecordReader(delivery.runId);
  let seenRecord = false,
    seenPairs = false,
    lost = false;
  function held(): never {
    throw new RuntimeOwnerError('hold');
  }
  // Only decoded bytes survive a call; its actual original reader is revoked below.
  let bindingOriginal: Readonly<Pick<TeamStore, 'read'>> | undefined;
  const bindings = new FileTeamRuntimeBindings({
    read<T>(name: string, decode?: (text: string) => T): T | undefined {
      const original = bindingOriginal;
      if (!original) held();
      return original.read<T>(name, decode);
    },
  });
  const inspect = () => {
    if (lost) held();
    try {
      options.assertCurrent();
      if (
        team.owner !== owner ||
        team.launchId !== undefined ||
        team.capture !== undefined ||
        team.configurationRevision !== undefined ||
        !isDeepStrictEqual(options.delivery, delivery) ||
        options.base.memberId !== binding.memberId
      )
        held();
      return owner.withLaunchAuthority(
        options.profile.principalId,
        'read',
        (_revision, original) => {
          options.assertCurrent();
          const record = readRecord({ directory: store.directory, read: original.read });
          assertRuntimeCaptureRecordScope(team, record);
          if (!record) {
            if (seenRecord) held();
            return {
              record,
              unconfigured: undefined,
              value: { selection: undefined, pairs: undefined } satisfies MemberProfileOriginal,
            };
          }
          seenRecord = true;
          const unconfigured = readUnconfiguredInitialMember(record, binding);
          if (unconfigured) {
            const member = team.definition.members.find((row) => row.memberId === binding.memberId);
            if (
              seenPairs ||
              !member?.delivery ||
              !isDeepStrictEqual(normalizeBinding(member.delivery), binding) ||
              unconfigured.member.skipped !== (member.launchPolicy === 'skip')
            )
              held();
            return {
              record,
              unconfigured,
              value: { selection: undefined, pairs: undefined } satisfies MemberProfileOriginal,
            };
          }
          const previous = bindingOriginal;
          bindingOriginal = original;
          try {
            const value = bindings.profileOriginal(delivery);
            if (!value.pairs) held();
            seenPairs = true;
            return { record, unconfigured, value };
          } finally {
            bindingOriginal = previous;
          }
        }
      );
    } catch (error) {
      lost = true;
      throw error;
    }
  };
  const initial = (source: ReturnType<typeof inspect>): MemberProfileOriginal | undefined =>
    !source.record || source.unconfigured
      ? { selection: undefined, pairs: undefined }
      : initialRuntimeMemberProfileOriginal(source.record, options.base, delivery, held);
  function capture(initialSource: boolean) {
    const witness = (source: ReturnType<typeof inspect>) => ({
      present: source.record !== undefined,
      unconfigured: source.unconfigured,
      value: initialSource ? initial(source) : source.value,
    });
    const before = structuredClone(witness(inspect()));
    let capturedLost = false;
    return {
      value: structuredClone(before.value),
      assertCurrent() {
        if (capturedLost) held();
        try {
          if (!isDeepStrictEqual(witness(inspect()), before)) held();
        } catch (error) {
          capturedLost = true;
          throw error;
        }
      },
    };
  }
  return {
    readOriginal: () => structuredClone(inspect().value),
    captureCurrent() {
      const captured = capture(false);
      if (!captured.value) return held();
      return { ...captured, value: captured.value };
    },
    captureInitial: () => capture(true),
  };
}

/** Original initial-pair history projection, under the caller's actual original Team read. */
function initialRuntimeMemberProfileOriginal(
  record: TeamLaunchRecord,
  base: Pick<RuntimeMemberProfile, 'memberId'>,
  delivery: DeliveryBinding,
  held: () => never
): MemberProfileOriginal | undefined {
  const candidates = [
    ...(record.memberActions?.map((action) => action.source) ?? []),
    ...(record.restorations ?? []).flatMap(row => row.source ? [row.source] : []),
    ...record.definition.members,
  ].filter(
    (member) =>
      member.memberId === base.memberId &&
      member.binding &&
      managementValuesEqual(normalizeBinding(member.binding), normalizeBinding(delivery))
  );
  const member =
    candidates[0] ?? record.preparation?.members.find((row) => row.memberId === base.memberId);
  if (!member) return undefined;
  const configurationDigest = member.configurationDigest,
    baseConfigurationDigest = member.baseConfigurationDigest;
  if (
    !validProfileDigestPairs(member) ||
    typeof configurationDigest !== 'string' ||
    typeof baseConfigurationDigest !== 'string' ||
    candidates.some(
      (row) =>
        !sameProfileDigestPair(
          row.baseConfigurationDigest,
          row.baseConfigurationIdentity,
          baseConfigurationDigest,
          member.baseConfigurationIdentity
        )
    )
  )
    return held();
  return {
    selection: undefined,
    pairs: {
      configurationDigest,
      baseConfigurationDigest,
      ...(member.configurationIdentity
        ? { configurationIdentity: structuredClone(member.configurationIdentity) }
        : {}),
      ...(member.baseConfigurationIdentity
        ? { baseConfigurationIdentity: structuredClone(member.baseConfigurationIdentity) }
        : {}),
    },
  };
}
