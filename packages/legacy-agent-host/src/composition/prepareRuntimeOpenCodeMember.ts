import { isDeepStrictEqual } from 'node:util';
import { RuntimeOwnerError } from '../runtime/contracts.js';
import { readMemberProfilePairs } from './createMemberEntry.js';
import { assertLaunchReadinessConsumable } from '../team-launch/launchReadiness.js';
import { captureMemberProviderAuthority } from './captureMemberProviderAuthority.js';
import { teamModelProbeProfile } from './teamLaunchModelProbe.js';
import { prepareOpenCodeProbeAccount } from './openCodeProbeAccount.js';
import { PreparedModelReadinessSource } from './PreparedModelReadinessSource.js';
import {
  prepareInitialMemberModelReadinessSource,
  readMemberModelReadinessFileKey,
} from './prepareTeamModelReadiness.js';
import { AcceptedOpenCodeV2FileKey } from '../adapters/providers/OpenCodeV2SelectedFileKey.js';
import type { PreparedModelFileKey } from './openCodeProbeAccount.js';
import {
  prepareOpenCodeV2EmbeddedCheckpoint,
  readOpenCodeV2EmbeddedCheckpoint,
} from '../adapters/providers/OpenCodeV2EmbeddedCheckpoint.js';
import type { PreparedOpenCodeV2EmbeddedCheckpoint } from '../adapters/providers/OpenCodeV2EmbeddedCheckpoint.js';
import type { PreparedOpenCodeAccount } from '../adapters/providers/PreparedOpenCodeAccount.js';
import { PreparedOpenCodeV2MemberBinding } from '../adapters/providers/PreparedOpenCodeV2MemberBinding.js';
import type { ProviderManagementCoordinator } from './ProviderManagementCoordinator.js';
import type { MemberEntry } from './MemberEntry.js';
import type { TeamLaunchOwner } from '../team-launch/TeamLaunchOwner.js';
import type { RuntimeOwner } from '../runtime/RuntimeOwner.js';
import type { RuntimeOpenPreparationContext, RuntimePreparedOpen } from '../runtime/contracts.js';
import type { CapturedProviderCurrent } from '../team/TeamOwner.js';
import type { OpenConfig } from '@agent-teams/provider-session-contracts';
import type {
  HostWindowsLaunch,
  PreparedHostLauncher,
} from '../owned-process/HostWindowsLaunch.js';
import type { CapturedHostFingerprintIdentity } from '../adapters/profile/FileHostFingerprintIdentity.js';
import type { SecretFingerprintKdf } from '../management/secretFingerprint.js';
import type { RuntimeLauncherSourceOriginal } from './captureRuntimeProcessOrigin.js';
import type { RuntimeSourceProcessOrigin } from './runtimeSourceProcessOrigin.js';
import { withVerificationPass } from '../adapters/fs/verificationPass.js';
import { createHostPreparationTiming } from '../diagnostics/preparationTiming.js';
import { withOriginalCheckRegion, withPhysicalOriginalChecks } from './originalCheckRegion.js';

export interface PreparedRuntimeMemberLaunch {
  readonly entry: MemberEntry;
  readonly launcher: PreparedHostLauncher;
  readonly processOrigin: RuntimeSourceProcessOrigin | undefined;
  assertCurrent(): void;
}

export interface PreparedRuntimeMemberProvider {
  readonly entry: MemberEntry;
  readonly account: PreparedOpenCodeAccount;
  readonly checkpoint?: PreparedOpenCodeV2EmbeddedCheckpoint;
  readonly memberBinding?: PreparedOpenCodeV2MemberBinding;
  readonly readinessFileKey?: PreparedModelFileKey;
  assertCurrent(): void;
  assertRuntimeCurrent(): void;
  /** One synchronous read-only observation of this member's prepared sources; see `observe` below. */
  observe<T>(read: () => T): T;
}

interface PreparationOptions {
  entries: ReadonlyMap<string, MemberEntry>;
  profileId: string;
  hostIncarnation: string;
  retainedWindowsLaunch?: HostWindowsLaunch;
  captureFingerprintIdentity?(
    descriptor?: Readonly<SecretFingerprintKdf>
  ): CapturedHostFingerprintIdentity;
  captureLauncherSource?(entry: MemberEntry): RuntimeLauncherSourceOriginal;
  modelReadiness?: Pick<
    ProviderManagementCoordinator,
    'probes' | 'readinessTarget' | 'prepareProfileTarget' | 'captureFingerprintIdentity'
  >;
  readinessLaunch?(entry: MemberEntry): TeamLaunchOwner | undefined;
  isSealed(): boolean;
  assertWriter(): void;
  assertCurrent(entry: MemberEntry): void;
  beforeTeamAuthority?(entry: MemberEntry): void;
  assertProviderAuthority?(
    entry: MemberEntry,
    onCurrent?: CapturedProviderCurrent
  ): 'current' | 'roster-not-applicable';
  readRuntime: RuntimeOwner['readCapturedSession'];
}

/** Native account/checkpoint preparation finishes before Runtime publishes any opening intent. */
export function prepareRuntimeOpenCodeMember(
  options: PreparationOptions,
  request: OpenConfig,
  preparation: RuntimeOpenPreparationContext,
  open: (
    request: OpenConfig,
    assertAllocation?: () => void,
    prepared?: PreparedRuntimeMemberProvider,
    launch?: PreparedRuntimeMemberLaunch
  ) => ReturnType<RuntimePreparedOpen['open']>
): Promise<RuntimePreparedOpen> | undefined {
  const { checkpointRef: _checkpointRef, ...config } = request;
  const entry = [...options.entries.values()].find((candidate) =>
    isDeepStrictEqual(candidate.config, config)
  );
  if (!entry || options.isSealed() || entry.provider) throw new RuntimeOwnerError('hold');
  if (entry.profile.provider !== 'opencode' && !options.retainedWindowsLaunch) return undefined;
  if (!isDeepStrictEqual(entry.binding, preparation.binding))
    throw new RuntimeOwnerError('forbidden');
  const launchAdmission = preparation.launch;
  const assertLaunchAttempt = preparation.assertLaunchAttempt;
  const originalDeadlineMs = launchAdmission?.deadlineMs;
  const management = options.modelReadiness;
  if (entry.profile.provider === 'opencode' && !management) throw new RuntimeOwnerError('hold');
  const sourceOriginal = options.captureLauncherSource?.(entry);
  const needsLauncher =
    options.retainedWindowsLaunch &&
    (entry.profile.provider !== 'opencode' || entry.profile.nativeGeneration !== 'v2');
  if (needsLauncher && !sourceOriginal) throw new RuntimeOwnerError('hold');
  const timing = createHostPreparationTiming();
  timing?.mark('entry', 'enter');
  const originalRequest = structuredClone(request),
    originalBaseProfile = structuredClone(entry.baseProfile),
    originalProfile = structuredClone(entry.profile),
    originalBinding = structuredClone(entry.binding),
    originalConfig = structuredClone(entry.config),
    baseProfileIdentity = entry.baseProfileIdentity,
    profileIdentity = entry.profileIdentity,
    readProfilePairs = entry.readProfilePairs,
    readProfileOriginal = entry.readProfileOriginal,
    originalPairs = readMemberProfilePairs(entry);
  const team = entry.team,
    owner = team.owner;
  const authority = captureMemberProviderAuthority({
    entry,
    request,
    profileId: options.profileId,
    hostIncarnation: options.hostIncarnation,
    assertWriter: options.assertWriter,
    assertCurrent: () => options.assertCurrent(entry),
    readRuntime: () => options.readRuntime(entry.binding),
    ...(options.beforeTeamAuthority
      ? { beforeTeamAuthority: () => options.beforeTeamAuthority!(entry) }
      : {}),
    ...(options.assertProviderAuthority
      ? {
          assertProviderAuthority: (onCurrent?: CapturedProviderCurrent) =>
            options.assertProviderAuthority!(entry, onCurrent),
        }
      : {}),
  });
  let lost = false,
    observing = 0;
  const assertCurrent = () => {
    if (lost) throw new RuntimeOwnerError('hold');
    const finishTiming = timing?.beginAuthority();
    try {
      if (
        options.isSealed() ||
        ![...options.entries.values()].includes(entry) ||
        entry.team !== team ||
        team.owner !== owner ||
        entry.baseProfileIdentity !== baseProfileIdentity ||
        entry.profileIdentity !== profileIdentity ||
        entry.readProfilePairs !== readProfilePairs ||
        entry.readProfileOriginal !== readProfileOriginal ||
        !isDeepStrictEqual(entry.baseProfile, originalBaseProfile) ||
        !isDeepStrictEqual(entry.profile, originalProfile) ||
        !isDeepStrictEqual(entry.binding, originalBinding) ||
        !isDeepStrictEqual(entry.config, originalConfig) ||
        !isDeepStrictEqual(request, originalRequest)
      )
        throw new RuntimeOwnerError('hold');
      // One read-only observation checks the actual profile originals and Team authority at both
      // boundaries. Nested source checks still validate every live in-memory input above and their
      // own credential/configuration files; they cannot reuse a result beyond this synchronous read.
      if (!observing) {
        const finishPairs = timing?.beginAuthorityPart(0);
        try {
          if (!isDeepStrictEqual(readMemberProfilePairs(entry), originalPairs))
            throw new RuntimeOwnerError('hold');
        } finally {
          finishPairs?.();
        }
        const finishOwner = timing?.beginAuthorityPart(1);
        try {
          authority.assertCurrent();
        } finally {
          finishOwner?.();
        }
      }
    } catch (error) {
      lost = true;
      throw error;
    } finally {
      finishTiming?.();
    }
  };
  const current = () => {
    try {
      assertCurrent();
      return true;
    } catch {
      return false;
    }
  };
  /** Account, credential and file sources call `current` for each nested read. Full physical
   * profile/Team checks bracket this read-only scope; effects and asynchronous work are outside it. */
  const observe = <T>(read: () => T): T => {
    assertCurrent();
    let result: T;
    observing++;
    try {
      result = read();
    } finally {
      observing--;
    }
    if (
      result !== null &&
      (typeof result === 'object' || typeof result === 'function') &&
      typeof (result as { then?: unknown }).then === 'function'
    ) {
      lost = true;
      throw new RuntimeOwnerError('hold');
    }
    assertCurrent();
    return result;
  };
  // True means the original pending Runtime was also checked by the Launch attempt guard.
  let assertReadinessOriginal: (joinRuntime?: true) => boolean = () => false;
  const checkPreparation = () => {
    assertCurrent();
    const finishLaunch = timing?.beginAuthorityPart(2);
    try {
      if (
        preparation.launch !== launchAdmission ||
        preparation.assertLaunchAttempt !== assertLaunchAttempt ||
        launchAdmission?.deadlineMs !== originalDeadlineMs
      )
        throw new RuntimeOwnerError('hold');
      if (!assertReadinessOriginal(true)) preparation.assertCurrent();
    } finally {
      finishLaunch?.();
    }
  };
  // Only the OpenCode preparation shares capture checks; a non-OpenCode member prepares only the
  // retained Windows launcher, where every check stays physical.
  const shared = originalProfile.provider === 'opencode';
  const assertPreparationCurrent = () => {
    const finishTiming = timing?.beginAuthority();
    try {
      // A retained launch loads its record before, inside and after the body of each Team fence
      // this step opens. Inside one fence body those loads share one physical capture check;
      // every other fence, the closing checks and the next step check again.
      return withVerificationPass(() =>
        shared
          ? withOriginalCheckRegion(checkPreparation)
          : withPhysicalOriginalChecks(checkPreparation)
      );
    } finally {
      finishTiming?.();
    }
  };
  /** The step handed to the retained Windows launcher and its source checks every load. */
  const assertLauncherPreparationCurrent = () =>
    withPhysicalOriginalChecks(assertPreparationCurrent);
  const prepareLauncher = async (
    deadlineMs?: number
  ): Promise<PreparedRuntimeMemberLaunch | undefined> => {
    if (!needsLauncher || !options.retainedWindowsLaunch || !sourceOriginal) return undefined;
    assertLauncherPreparationCurrent();
    sourceOriginal.assertCurrent();
    const identity = options.captureFingerprintIdentity?.(
      originalPairs.configurationIdentity?.fingerprintKdf
    );
    if (!identity) throw new RuntimeOwnerError('hold');
    const selected = sourceOriginal.prepare(identity, assertLauncherPreparationCurrent);
    preparation.retainSettlement(selected.settlement);
    const [result, settlement] = await Promise.allSettled([selected.result, selected.settlement]);
    if (settlement.status !== 'fulfilled' || !settlement.value.confirmed)
      throw new RuntimeOwnerError('hold');
    if (result.status !== 'fulfilled') throw result.reason;
    assertLauncherPreparationCurrent();
    result.value.assertCurrent();
    const stable = () => {
      assertCurrent();
      sourceOriginal.assertCurrent();
      result.value.assertCurrent();
      identity.assertCurrent();
    };
    const flight = options.retainedWindowsLaunch.prepareLauncher({
      identity,
      assertOriginal: stable,
      assertPreparing: assertLauncherPreparationCurrent,
      ...(sourceOriginal.selection === undefined ? {} : { selection: sourceOriginal.selection }),
      ...(deadlineMs === undefined ? {} : { parentDeadlineMs: deadlineMs }),
    });
    preparation.retainSettlement(flight.settlement);
    const [prepared, settled] = await Promise.allSettled([flight.result, flight.settlement]);
    if (settled.status !== 'fulfilled' || !settled.value.confirmed)
      throw new RuntimeOwnerError('hold');
    if (prepared.status !== 'fulfilled') throw prepared.reason;
    assertLauncherPreparationCurrent();
    stable();
    const origin = result.value.readProcessOrigin();
    prepared.value.assertProcessOrigin(origin);
    const check = () => {
      stable();
      prepared.value.assertProcessOrigin(origin);
      if (!isDeepStrictEqual(result.value.readProcessOrigin(), origin))
        throw new RuntimeOwnerError('hold');
    };
    check();
    return Object.freeze({
      entry,
      launcher: prepared.value,
      processOrigin: origin,
      assertCurrent: check,
    });
  };
  return (async () => {
    assertPreparationCurrent();
    if (originalProfile.provider !== 'opencode') {
      const launch = await prepareLauncher(originalDeadlineMs);
      if (!launch) throw new RuntimeOwnerError('hold');
      assertPreparationCurrent();
      launch.assertCurrent();
      // The closing checks before claim and allocation check every load, whatever they call.
      return Object.freeze({
        assertCurrent: () => withPhysicalOriginalChecks(launch.assertCurrent),
        open: (next: OpenConfig, assertAllocation?: () => void) =>
          withPhysicalOriginalChecks(() => {
            launch.assertCurrent();
            if (!isDeepStrictEqual(next, originalRequest)) throw new RuntimeOwnerError('conflict');
            return open(next, assertAllocation, undefined, launch);
          }),
      });
    }
    if (!management) throw new RuntimeOwnerError('hold');
    // The Runtime reader already detached and retained the FULL original payload before this call.
    const originalCheckpoint =
      request.checkpointRef && originalProfile.nativeGeneration === 'v2'
        ? readOpenCodeV2EmbeddedCheckpoint(preparation.checkpoint?.value)
        : undefined;
    if (Boolean(request.checkpointRef) !== Boolean(preparation.checkpoint))
      throw new RuntimeOwnerError('hold');
    const launch = options.readinessLaunch?.(entry);
    if (!launch) throw new RuntimeOwnerError('hold');
    const selected = {
      binding: structuredClone(entry.binding),
      configRevision: entry.profile.configRevision,
      configurationDigest: originalPairs.configurationDigest,
      ...(originalPairs.configurationIdentity
        ? { configurationIdentity: originalPairs.configurationIdentity }
        : {}),
    };
    const readiness = structuredClone(launch.readModelReadiness(selected));
    const handoff = entry.modelReadinessFileHandoff;
    const readFileKey = () =>
      readMemberModelReadinessFileKey({
        launch,
        entry,
        hostIncarnation: options.hostIncarnation,
        assertCurrent,
      });
    const readinessFileKey = readFileKey();
    let assertProbeOriginal = () => {};
    assertReadinessOriginal = (joinRuntime) => {
      try {
        const observed = launch.readModelReadiness(selected);
        assertProbeOriginal();
        const { attempt: originalAttempt, ...originalReadiness } = readiness;
        const { attempt: currentAttempt, ...currentReadiness } = observed;
        if (
          options.readinessLaunch?.(entry) !== launch ||
          entry.modelReadinessFileHandoff !== handoff ||
          readFileKey() !== readinessFileKey ||
          !isDeepStrictEqual(currentReadiness, originalReadiness)
        )
          throw new RuntimeOwnerError('hold');
        if (!launchAdmission) {
          if (!isDeepStrictEqual(currentAttempt, originalAttempt))
            throw new RuntimeOwnerError('hold');
          assertLaunchReadinessConsumable(readiness.consumer, () => currentAttempt);
          return false;
        } else {
          // Only the same aggregate opening can authorize its exact preclaim-to-claim transition.
          const joined = joinRuntime === true && assertLaunchAttempt !== undefined;
          const phase = joined
            ? assertLaunchAttempt(originalAttempt, currentAttempt)
            : launchAdmission.assertAttempt(originalAttempt, currentAttempt);
          if (
            preparation.launch !== launchAdmission ||
            launchAdmission.deadlineMs !== originalDeadlineMs ||
            originalAttempt.deadlineMs !== originalDeadlineMs ||
            currentAttempt.deadlineMs !== originalDeadlineMs ||
            originalDeadlineMs === undefined ||
            !Number.isFinite(originalDeadlineMs) ||
            Date.now() >= originalDeadlineMs
          )
            throw new RuntimeOwnerError('hold');
          if (phase === 'preparing') {
            if (
              currentAttempt.claimed ||
              !currentAttempt.noAllocation ||
              currentAttempt.startedAtMs <= 0 ||
              currentAttempt.deadlineMs <= currentAttempt.startedAtMs ||
              readiness.consumer.disposition === 'retired'
            )
              throw new RuntimeOwnerError('hold');
            if (!readiness.consumer.initialProfile)
              assertLaunchReadinessConsumable(readiness.consumer, () => currentAttempt);
          } else if (phase === 'retained') {
            if (
              !originalAttempt.claimed ||
              originalAttempt.noAllocation ||
              !isDeepStrictEqual(currentAttempt, originalAttempt)
            )
              throw new RuntimeOwnerError('hold');
            assertLaunchReadinessConsumable(readiness.consumer, () => currentAttempt);
          } else if (phase === 'claimed') {
            assertLaunchReadinessConsumable(readiness.consumer, () => currentAttempt);
          } else throw new RuntimeOwnerError('hold');
          return joined;
        }
      } catch (error) {
        lost = true;
        throw error;
      }
    };
    assertPreparationCurrent();
    timing?.mark('initial-readiness', 'enter');
    await prepareInitialMemberModelReadinessSource({
      launch,
      entry,
      isCurrent: () => {
        try {
          assertPreparationCurrent();
          return true;
        } catch {
          return false;
        }
      },
    });
    timing?.mark('initial-readiness', 'return');
    assertPreparationCurrent();
    // V1's file-valued key remains opaque only under its exact admitted origin.
    // Retain the qualified probe source, never recapture an origin from current files.
    const reference = originalProfile.nativeGeneration !== 'v2' ? readiness.reference : undefined;
    const originalProbe = reference
      ? management.probes.readRetainedProbe(reference.commandId, reference.context)
      : undefined;
    const originalSource = originalProbe && reference
      ? PreparedModelReadinessSource.read(management, originalProfile, originalProbe)
      : undefined;
    if (originalSource && reference) {
      const source = originalSource;
      assertProbeOriginal = () =>
        source.assertMatches(
          originalProfile,
          management.probes.readRetainedProbe(reference.commandId, reference.context)
        );
      assertPreparationCurrent();
    }
    timing?.mark('profile', 'enter');
    const profile = await teamModelProbeProfile(
      originalProfile,
      management.captureFingerprintIdentity(),
      assertCurrent,
      assertPreparationCurrent
    );
    timing?.mark('profile', 'return');
    assertPreparationCurrent();
    if (profile.provider !== 'opencode') throw new RuntimeOwnerError('hold');
    timing?.mark('target', 'enter');
    const target = await management.prepareProfileTarget(profile, assertPreparationCurrent);
    timing?.mark('target', 'return');
    assertPreparationCurrent();
    if (
      originalCheckpoint?.credential &&
      !isDeepStrictEqual(originalCheckpoint.credential.fingerprintKdf, target.fingerprintKdf)
    )
      throw new RuntimeOwnerError('hold');
    timing?.mark('account', 'enter');
    let account = await prepareOpenCodeProbeAccount({
      profile,
      input: {
        providerId: originalProfile.nativeOptions.providerId,
        modelId: originalProfile.model,
        ...(originalProfile.nativeOptions.variant === undefined
          ? {}
          : { effort: originalProfile.nativeOptions.variant }),
      },
      target,
      isCurrent: current,
      assertOperationOriginal: assertPreparationCurrent,
      ...(originalProfile.nativeGeneration !== 'v2' ? { withAccountRead: observe } : {}),
      ...(originalProbe?.localModelReadinessOrigin
        ? { capturedOrigin: originalProbe.localModelReadinessOrigin }
        : {}),
      ...(originalSource?.account?.readinessOrigin
        ? { retainedReadinessOrigin: originalSource.account.readinessOrigin }
        : {}),
    });
    timing?.mark('account', 'return');
    assertPreparationCurrent();
    const checkpoint =
      originalCheckpoint && preparation.checkpoint
        ? await prepareOpenCodeV2EmbeddedCheckpoint({
            request,
            readCheckpoint: preparation.checkpoint.readCheckpoint,
            ...(account.configuration?.selectedFile
              ? { source: account.configuration.selectedFile }
              : {}),
            ...(account.credential ? { credential: account.credential } : {}),
            assertCurrent,
            assertPreparationCurrent,
          })
        : undefined;
    assertPreparationCurrent();
    const checkpointFileKey =
      checkpoint?.fileKeyOriginal instanceof AcceptedOpenCodeV2FileKey
        ? checkpoint.fileKeyOriginal
        : undefined;
    if (
      readinessFileKey &&
      checkpointFileKey &&
      readinessFileKey.proof.encoded !== checkpointFileKey.encoded
    )
      throw new RuntimeOwnerError('hold');
    const knownFileKey = checkpointFileKey ?? readinessFileKey?.proof;
    if (knownFileKey) {
      timing?.mark('file-key', 'enter');
      account = await account.withFileKey(
        profile,
        knownFileKey,
        assertPreparationCurrent,
        knownFileKey === checkpointFileKey ? checkpoint : undefined
      );
      timing?.mark('file-key', 'return');
      assertPreparationCurrent();
    }
    const memberBinding =
      originalProfile.nativeGeneration === 'v2' && originalProfile.protocolRevision === '2.1.4'
        ? await PreparedOpenCodeV2MemberBinding.prepare({
            profile: entry.profile,
            binding: entry.binding,
            request,
            fingerprintKdf: target.fingerprintKdf,
            ...(checkpoint ? { checkpoint } : {}),
            assertCurrent,
            assertPreparationCurrent,
          })
        : undefined;
    assertPreparationCurrent();
    const launchPreparation = await prepareLauncher(readiness.attempt.deadlineMs);
    assertPreparationCurrent();
    const assertPrepared = () =>
      observe(() => {
        account.assertCurrent();
        checkpoint?.assertMatches(request, account);
        memberBinding?.assertMatches(entry.profile, entry.binding, request);
      });
    const assertRuntimeCurrent = () => {
      if (!observe(() => account.runtimeCurrent())) throw new RuntimeOwnerError('hold');
    };
    const captured: PreparedRuntimeMemberProvider = Object.freeze({
      entry,
      account,
      ...(checkpoint ? { checkpoint } : {}),
      ...(memberBinding ? { memberBinding } : {}),
      ...(readinessFileKey ? { readinessFileKey } : {}),
      assertCurrent: assertPrepared,
      assertRuntimeCurrent,
      observe,
    });
    assertPrepared();
    timing?.mark('prepared', 'return');
    // The closing checks before claim (RuntimeOpenPreparation.commit) and allocation check every
    // load, even of a step that a prepared source retained and rechecks there.
    return Object.freeze({
      assertCurrent: () =>
        withPhysicalOriginalChecks(() => {
          assertReadinessOriginal();
          assertPrepared();
          launchPreparation?.assertCurrent();
        }),
      open: (next: OpenConfig, assertAllocation?: () => void) =>
        withPhysicalOriginalChecks(() => {
          assertPrepared();
          if (!isDeepStrictEqual(next, originalRequest)) throw new RuntimeOwnerError('conflict');
          launchPreparation?.assertCurrent();
          return open(next, assertAllocation, captured, launchPreparation);
        }),
    });
  })();
}
