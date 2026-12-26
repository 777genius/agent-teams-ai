import { stopLeadRestart } from './executeLeadSettingsRestart.js';
import { RuntimeOwnerError } from '../runtime/contracts.js';
import { isDeepStrictEqual } from 'node:util';
import { RuntimeSessionPreparation } from '../runtime/RuntimeOpenPreparation.js';
import type { RuntimeSessionPreparationRequest } from '../runtime/RuntimeOpenPreparation.js';
import type { RuntimeLaunchPort } from '../team-launch/contracts.js';
import type { RuntimeTeamLaunchOptions } from './createRuntimeTeamLaunch.js';
import {
  bindDefaultFreshAllocationAuthority,
  selectThenComparePairs,
} from './runtimeControlAuthority.js';
import { runtimeDigest } from '../runtime/identity.js';
import { markConfirmedDispose, pendingOpenEntries } from './confirmedDisposeSteps.js';
import { managementValuesEqual } from '../management/identity.js';
import { TeamOwnerStore } from '../adapters/team/TeamOwnerStore.js';
import { FileTeamRuntimeBindings } from '../adapters/team/FileTeamRuntimeBindings.js';
import {
  createMemberObservation,
  qualifyMemberObservation,
  readMemberProfilePairs,
} from './createMemberEntry.js';
import { readRuntimeCaptureRecord } from './retainedRuntimeCapture.js';
import { withPhysicalOriginalChecks } from './originalCheckRegion.js';
import type { RuntimeOwner } from '../runtime/RuntimeOwner.js';
import type { RuntimeBinding } from '../runtime/contracts.js';
import type { MemberEntry, HostedTeam } from './MemberEntry.js';
import type { TeamRuntimeDeliveryPort, TeamBinding } from '../team/contracts.js';
import { closeLaunchResumeOnStop } from './prepareLaunchResume.js';
import { releaseStopped } from './releaseStopped.js';
import type { TeamLaunchOwner } from '../team-launch/TeamLaunchOwner.js';
import type { ModelProbeOwner } from '../management/ModelProbeOwner.js';
import { withCheckBracket, withVerificationPass } from '../adapters/fs/verificationPass.js';

/** Revoke and join the exact existing member endpoint; no replacement is constructed. */
export async function closeRuntimeEndpoint(entry: MemberEntry): Promise<void> {
  entry.endpoint?.revoke();
  await entry.endpoint?.close();
}

const openingScope = Symbol('runtime-opening-scope');
export interface RuntimeOpeningScope {
  teamId: string;
  memberId?: string;
  operation: string;
  commandId?: string;
  input?: unknown;
  continuation?: object;
}
type ScopedOpening = Promise<unknown> & { readonly [openingScope]?: Readonly<RuntimeOpeningScope> };

/** Metadata on the existing owned promise is a locator, never another authority registry. */
export function registerRuntimeOpening<T>(
  opening: Set<Promise<unknown>>,
  work: Promise<T> | ((pending: Promise<T>) => Promise<T>),
  scope?: RuntimeOpeningScope
): Promise<T> {
  const original =
    scope &&
    (() => {
      const { continuation, ...metadata } = scope;
      return { ...structuredClone(metadata), ...(continuation ? { continuation } : {}) };
    })();
  if (original?.commandId !== undefined)
    for (const pending of opening) {
      const known = (pending as ScopedOpening)[openingScope];
      if (
        known?.teamId !== original.teamId ||
        known.operation !== original.operation ||
        known.commandId !== original.commandId
      )
        continue;
      const { continuation: previous, ...previousMetadata } = known;
      const { continuation: next, ...nextMetadata } = original;
      if (previous !== next || !managementValuesEqual(previousMetadata, nextMetadata))
        throw new RuntimeOwnerError('conflict');
      return pending as Promise<T>;
    }
  const deferred = typeof work === 'function' ? Promise.withResolvers<T>() : undefined;
  const pending = deferred ? deferred.promise : (work as Promise<T>);
  if (original) Object.defineProperty(pending, openingScope, { value: Object.freeze(original) });
  opening.add(pending);
  const settled = () => {
    opening.delete(pending);
  };
  void pending.then(settled, settled);
  if (deferred && typeof work === 'function') {
    try {
      void work(pending).then(deferred.resolve, deferred.reject);
    } catch (error) {
      deferred.reject(error);
    }
  }
  return pending;
}

/**
 * Unknown work conservatively belongs to every Team; an explicit read excludes only itself.
 * A model-probe read or waiting status never changes runtime custody, so a caller polling a
 * running probe must not make that same probe look like a competing opening.
 */
export function hasRuntimeOpening(
  opening: ReadonlySet<Promise<unknown>>,
  teamId: string,
  exclude?: Promise<unknown>
): boolean {
  for (const pending of opening) {
    if (pending === exclude) continue;
    const scope = (pending as ScopedOpening)[openingScope];
    if (scope?.operation === 'probe.read' || scope?.operation === 'probe.status') continue;
    if (!scope || scope.teamId === teamId) return true;
  }
  return false;
}

/** Original captured cleanup only; no selection, generation allocation, input admission or native retry. */
export function createRuntimeLifecyclePorts(options: {
  runtime: RuntimeOwner;
  entries: ReadonlyMap<string, MemberEntry>;
  delivery: TeamRuntimeDeliveryPort;
  assertWriter(): void;
  closeEndpoint(entry: MemberEntry): Promise<void>;
  assertAvailable?(binding: Parameters<RuntimeOwner['stopCapturedSession']>[0]): void;
  readiness?: {
    retainedLaunches: ReadonlyMap<string, { team: HostedTeam; launch: TeamLaunchOwner }>;
    probes: Pick<ModelProbeOwner, 'cancelTeamPreparations'>;
  };
}) {
  return {
    delivery: options.delivery,
    runtime: {
      readCapturedSession: options.runtime.readCapturedSession.bind(options.runtime),
      ...(options.readiness
        ? {
            async cancelPreparations(binding: TeamBinding) {
              options.assertWriter();
              const retained = [...options.readiness!.retainedLaunches.values()].filter(
                (row) => runtimeDigest(row.team.definition.binding) === runtimeDigest(binding)
              );
              for (const row of retained) {
                row.launch.abandonPreparation();
                row.launch.retireModelReadiness();
              }
              const [probes] = await Promise.allSettled([
                options.readiness!.probes.cancelTeamPreparations(runtimeDigest(binding)),
              ]);
              // The lifecycle caller starts physical Stop before this first continuation.
              const launches = await Promise.allSettled(
                retained.map((row) => row.launch.settlePreparations())
              );
              options.assertWriter();
              if (
                probes!.status !== 'fulfilled' ||
                launches.some((row) => row.status !== 'fulfilled')
              )
                throw new RuntimeOwnerError('hold');
            },
          }
        : {}),
      async stopCapturedSession(binding: Parameters<RuntimeOwner['stopCapturedSession']>[0]) {
        options.assertWriter();
        options.assertAvailable?.(binding);
        const launch = options.readiness?.retainedLaunches.get(
          runtimeDigest({ teamId: binding.teamId, launchId: binding.runId })
        )?.launch;
        stopLeadRestart(options.runtime, binding.teamId, binding.memberId, binding.generation);
        const closed = closeLaunchResumeOnStop(launch, binding, undefined, true);
        const entry = options.entries.get(runtimeDigest(binding));
        let result = await options.runtime.stopCapturedSession(binding);
        options.assertWriter();
        if (entry) {
          const provider = entry.provider;
          if (provider && !(await provider.cleanup())) throw new RuntimeOwnerError('hold');
          await options.closeEndpoint(entry);
          result = await releaseStopped(options.runtime, entry, result, options.assertWriter);
        }
        options.assertWriter();
        closed();
        return result;
      },
    },
  };
}

/** A refused original still seals every later launch and already-owned provider. */
export function sealRuntimeEntries(
  launches: Iterable<{ launch: Pick<TeamLaunchOwner, 'seal'> }>,
  entries: Iterable<{ provider?: { seal(): void } }>
): void {
  let failure: { error: unknown } | undefined;
  for (const { launch } of launches) {
    try {
      launch.seal();
    } catch (error) {
      failure ??= { error };
    }
  }
  for (const entry of entries) {
    try {
      entry.provider?.seal();
    } catch (error) {
      failure ??= { error };
    }
  }
  if (failure) throw failure.error;
}

/** Preserve the first seal refusal after joining the original owned cleanup. */
export async function closeRuntimeAfterSeal(
  seal: () => void,
  close: () => Promise<void>
): Promise<void> {
  let failure: { error: unknown } | undefined;
  try {
    seal();
  } catch (error) {
    failure = { error };
  }
  try {
    await close();
  } catch (error) {
    failure ??= { error };
  }
  if (failure) throw failure.error;
}

/** Existing owned cleanup continues for every installed entry before retained unavailable debt is checked. */
export async function closeRuntimeEntries(options: {
  runtime: RuntimeOwner;
  entries: ReadonlyMap<string, MemberEntry>;
  originalBindings?: readonly RuntimeBinding[];
  opening: ReadonlySet<Promise<unknown>>;
  pumping?: Promise<void>;
  disposeWake(): Promise<unknown>;
  closeEndpoint(entry: MemberEntry): Promise<void>;
  assertUnavailableReleased(): void;
}): Promise<void> {
  const pendingOpens = pendingOpenEntries(options.runtime, options.entries.values());
  const openingEntries = [...options.entries.values()].filter((entry) => {
    try {
      return !!entry.provider && !options.runtime.readCapturedSession(entry.binding).attached;
    } catch {
      return !!entry.provider;
    } // A corrupt record must not skip original owned cleanup.
  });
  const originals = new Map(
    (options.originalBindings ?? []).map((binding) => [
      runtimeDigest(binding),
      structuredClone(binding),
    ])
  );
  for (const entry of options.entries.values())
    originals.set(runtimeDigest(entry.binding), structuredClone(entry.binding));
  const stopBinding = async (binding: RuntimeBinding) => {
    const original = options.runtime.readCapturedSession(binding);
    if (!original.record) {
      options.runtime.assertMemberReleased(binding);
      return undefined;
    }
    return options.runtime.stopCapturedSession(binding);
  };
  const stop = (entry: MemberEntry) => stopBinding(entry.binding);
  const stopping = [...originals.values()].map(stopBinding);
  const cleanup = async (entry: MemberEntry) => (entry.provider ? entry.provider.cleanup() : true);
  const openingCleanup = new Map(openingEntries.map((entry) => [entry, cleanup(entry)]));
  await Promise.allSettled([
    options.disposeWake(),
    ...stopping,
    ...openingCleanup.values(),
    ...options.opening,
    ...(options.pumping ? [options.pumping] : []),
  ]);
  await options.runtime.stoppedOpens.settle(); // A Stop's release that followed its open.
  let complete = true;
  for (const binding of originals.values()) {
    try {
      const state = await stopBinding(binding);
      if (state && (state.phase !== 'closed' || state.custody !== 'released')) complete = false;
    } catch {
      complete = false;
    }
  }
  for (const entry of options.entries.values()) {
    try {
      const state = await stop(entry);
      if (state && (state.phase !== 'closed' || state.custody !== 'released')) complete = false;
    } catch {
      complete = false;
    }
    try {
      const confirmed = await (openingCleanup.get(entry) ?? cleanup(entry));
      if (!confirmed) complete = false;
      else if (pendingOpens.has(entry)) markConfirmedDispose(options.runtime, entry.binding);
    } catch {
      complete = false;
    }
    try {
      await options.closeEndpoint(entry);
    } catch {
      complete = false;
    }
  }
  try {
    options.assertUnavailableReleased();
  } catch {
    complete = false;
  }
  if (!complete) throw new RuntimeOwnerError('hold');
}

/** Bind only fully prepared capture candidates; the caller retains the whole promise before publication. */
export async function prepareCapturedRuntimeEntries(options: {
  root: string;
  ownerId: string;
  principalId: string;
  team: HostedTeam;
  prepared: Awaited<
    ReturnType<typeof import('./createRuntimeTeamLaunch.js').prepareRuntimeCaptureProfiles>
  >;
  captureFingerprintIdentity(
    descriptor?: Readonly<import('../management/secretFingerprint.js').SecretFingerprintKdf>
  ): import('../adapters/profile/FileHostFingerprintIdentity.js').CapturedHostFingerprintIdentity;
  assertOriginal(): void;
  assertPreparationCurrent(): void;
}): Promise<MemberEntry[]> {
  const { team, prepared } = options;
  const launchId = team.launchId ?? team.definition.scope.runId;
  const store = new TeamOwnerStore(options.root, team.definition.binding.teamName, {
    createNamespace: false,
  });
  const entries: MemberEntry[] = [];
  for (const baseProfile of prepared.profiles) {
    const initial = team.definition.members.find(
      (member) => member.memberId === baseProfile.memberId
    )?.delivery;
    if (!initial) throw new RuntimeOwnerError('hold');
    const readOriginal = () =>
      team.owner.withLaunchAuthority(options.principalId, 'read', (_revision, original) => {
        options.assertOriginal();
        const record = readRuntimeCaptureRecord(
          { directory: store.directory, read: original.read },
          launchId
        );
        if (
          record &&
          record.definition.members.length === 0 &&
          record.members.length === 0 &&
          record.startCommandId === undefined &&
          record.startedAtMs === undefined &&
          record.preparation === undefined &&
          (record.worktreePreparation !== undefined ||
            record.readiness?.capture?.phase === 'capturing')
        )
          return { selection: undefined, pairs: undefined };
        return new FileTeamRuntimeBindings(original).profileOriginal(initial);
      });
    const observation = createMemberObservation({
      ownerId: options.ownerId,
      team,
      baseProfile,
      readOriginal,
      assertOriginal: options.assertOriginal,
      captureFingerprintIdentity: options.captureFingerprintIdentity,
    });
    const preparedBaseIdentity = prepared.identities.get(baseProfile.memberId);
    if (!preparedBaseIdentity) throw new RuntimeOwnerError('hold');
    const entry = await qualifyMemberObservation({
      observation,
      baseProfile,
      identity: prepared.identity,
      preparedBaseIdentity,
      readOriginal,
      assertStableOriginal: prepared.assertStableOriginal,
      assertPreparationCurrent: options.assertPreparationCurrent,
    });
    entry.readProcessOrigin = () => {
      entry.baseProfileIdentity.assertCurrent();
      return prepared.readProcessOrigin(baseProfile.memberId);
    };
    entries.push(entry);
  }
  options.assertPreparationCurrent();
  return entries;
}

/** Aggregate preparation and consumption use the same selected entry and Runtime pending owner. */
export function createRuntimeLaunchOpeningPorts(
  options: Pick<
    RuntimeTeamLaunchOptions,
    'entries' | 'runtime' | 'team' | 'isCurrent' | 'isSealed' | 'assertWriter' | 'trackOpening'
  >,
  readLaunch: () => TeamLaunchOwner
): Pick<RuntimeLaunchPort, 'prepareMember' | 'open'> {
  const { entries, runtime } = options;
  const selected = (memberId: string) => {
    const entry = entries.find((row) => row.profile.memberId === memberId);
    if (!entry || options.isSealed() || !options.isCurrent(entry))
      throw new RuntimeOwnerError('hold');
    return entry;
  };
  const request = (
    entry: MemberEntry,
    launch: TeamLaunchOwner
  ): RuntimeSessionPreparationRequest => {
    const restore = entry.selection?.restore;
    if (restore)
      return {
        kind: 'restore',
        sourceBinding: structuredClone(restore.sourceBinding),
        reference: restore.reference,
        binding: structuredClone(entry.binding),
        config: structuredClone(entry.config),
        ...(entry.selection!.restoreSource
          ? { sourceConfigRevision: entry.selection!.restoreSource.configRevision }
          : {}),
      };
    const sourceBinding = launch.readFreshMemberSource(entry.binding);
    return {
      kind: 'open',
      binding: structuredClone(entry.binding),
      config: structuredClone(entry.config),
      ...(sourceBinding ? { sourceBinding: structuredClone(sourceBinding) } : {}),
    };
  };
  return {
    prepareMember(memberId, assertAuthority, original) {
      original.assertCurrent();
      const entry = selected(memberId),
        launch = readLaunch(),
        input = request(entry, launch);
      const profile = structuredClone(entry.profile),
        pairs = readMemberProfilePairs(entry);
      // The selected member's own currentness check leaves its profile pair read to the comparison
      // right after it: one physical read per check instead of two identical ones. An unreadable
      // pair stays a hold, as when the member check itself observed it.
      const comparePairs = () => {
        let current: ReturnType<typeof readMemberProfilePairs>;
        try {
          current = readMemberProfilePairs(entry);
        } catch {
          throw new RuntimeOwnerError('hold');
        }
        if (!isDeepStrictEqual(current, pairs)) throw new RuntimeOwnerError('hold');
      };
      const selectMember = () => selected(memberId);
      const stable = () =>
        withVerificationPass(() => {
          options.assertWriter();
          if (
            options.entries !== entries ||
            options.runtime !== runtime ||
            selectThenComparePairs(entry, selectMember, comparePairs) !== entry ||
            readLaunch() !== launch ||
            !isDeepStrictEqual(entry.profile, profile) ||
            !isDeepStrictEqual(request(entry, launch), input)
          )
            throw new RuntimeOwnerError('hold');
        });
      // Each evidence check is one check bracket: the launch guards repeated by its member reads
      // run in full once and once more when it closes (withCheckBracket).
      const assertAttempt: typeof original.assertAttempt = (before, current) =>
        withCheckBracket(() => {
          stable();
          const phase = original.assertAttempt(before, current);
          stable();
          return phase;
        });
      const evidence = Object.freeze({
        deadlineMs: original.deadlineMs,
        assertCurrent: () =>
          withCheckBracket(() => {
            stable();
            original.assertCurrent();
            stable();
          }),
        assertClaimed: () =>
          withCheckBracket(() => {
            stable();
            original.assertClaimed();
            stable();
          }),
        assertAttempt,
      });
      const authority =
        input.kind === 'open' && !input.sourceBinding && assertAuthority
          ? bindDefaultFreshAllocationAuthority(assertAuthority, entry)
          : input.kind === 'open' && input.sourceBinding
            ? () => {
                if (!assertAuthority) throw new RuntimeOwnerError('hold');
                assertAuthority();
                if (
                  !isDeepStrictEqual(
                    launch.readFreshMemberSource(entry.binding),
                    input.sourceBinding
                  )
                )
                  throw new RuntimeOwnerError('hold');
              }
            : assertAuthority;
      evidence.assertCurrent();
      return runtime.prepareSession(input, authority, evidence);
    },
    async open(memberId, assertAuthority, prepared) {
      await options.trackOpening(
        () => {
          assertAuthority?.();
          const entry = selected(memberId);
          if (!(prepared instanceof RuntimeSessionPreparation)) throw new RuntimeOwnerError('hold');
          // The prepared original check, the claim commit and the synchronous start of the
          // allocation check every retained capture physically, whatever they call.
          return withPhysicalOriginalChecks(() =>
            RuntimeSessionPreparation.prototype.open.call(prepared, request(entry, readLaunch()))
          );
        },
        {
          teamId: options.team.definition.binding.teamId,
          memberId,
          operation: 'launch.member.open',
        }
      );
    },
  };
}
