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
import type { HostWindowsLaunch } from '../owned-process/HostWindowsLaunch.js';
import type { CapturedHostFingerprintIdentity } from '../adapters/profile/FileHostFingerprintIdentity.js';
import type { SecretFingerprintKdf } from '../management/secretFingerprint.js';
import type { RuntimeLauncherSourceOriginal } from './captureRuntimeProcessOrigin.js';
import { noteVerificationFailure, withVerificationPass } from '../adapters/fs/verificationPass.js';
import { TeamOwnerStore } from '../adapters/team/TeamOwnerStore.js';
import { createHostPreparationTiming } from '../diagnostics/preparationTiming.js';
import { withOriginalCheckRegion, withPhysicalOriginalChecks } from './originalCheckRegion.js';
import { boundaryCheck } from '../adapters/fs/ownerBoundaryCheck.js';
import { displayVerdict } from './displayReadCache.js';
import { prepareRetainedHostLauncher } from './prepareRetainedHostLauncher.js';
import type { PreparedRuntimeMemberLaunch } from './prepareRetainedHostLauncher.js';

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
  storageRoot: string;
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
    observing = 0,
    authorityStore: TeamOwnerStore | undefined;
  // One synchronous check acquires this Team's authority lock once; each of its Team fences joins
  // the held lock and stays a physical boundary of its own (TeamOwnerStore.holdAuthority). It is
  // opened only where no Runtime member lock follows: around the Team part of `assertCurrent`, and
  // inside the member fence of each Runtime check of this preparation (member -> Team order).
  const holdAuthority = <T>(check: () => T): T => {
    if (lost) throw new RuntimeOwnerError('hold');
    let checking = false;
    try {
      try {
        authorityStore ??= new TeamOwnerStore(
          options.storageRoot,
          team.definition.binding.teamName,
          {
            createNamespace: false,
          }
        );
      } catch (error) {
        noteVerificationFailure(); // holdAuthority notes its own refusals
        throw error;
      }
      return authorityStore.holdAuthority(() => {
        checking = true;
        return check();
      });
    } catch (error) {
      // A store or lock refusal before the check loses the preparation as its first Team fence did.
      if (!checking) lost = true;
      throw error;
    }
  };
  const assertSnapshot = () => {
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
  };
  // Physical at entry, after an own write and in closing checks; nested ports between them compare
  // only the in-memory snapshot (simple-owner-checks-plan.md). A refusal loses the preparation.
  const lossy = (check: () => void) => () => {
    if (lost) throw new RuntimeOwnerError('hold');
    try {
      check();
    } catch (error) {
      lost = true;
      throw error;
    }
  };
  const assertCurrent = boundaryCheck(
    lossy(() => {
      const finishTiming = timing?.beginAuthority();
      try {
        assertSnapshot();
        // One read-only observation checks the actual profile originals and Team authority at both
        // boundaries. Nested source checks still validate every live in-memory input above and their
        // own credential/configuration files; they cannot reuse a result beyond this synchronous read.
        if (!observing)
          holdAuthority(() => {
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
          });
      } finally {
        finishTiming?.();
      }
    }),
    lossy(assertSnapshot)
  );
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
  // Inside one synchronous display read, the opening and closing physical checks of every
  // observation share one successful verdict while no authority write occurs (displayReadCache).
  // A refusal is never retained, and outside a display read each check runs in full.
  const displayOwner = {};
  const assertSnapshotCurrent = lossy(assertSnapshot);
  const bracket = () => {
    // The in-memory snapshot and an earlier loss are checked every time, never reused.
    assertSnapshotCurrent();
    displayVerdict(displayOwner, 'opencode-member-observation', () => {
      assertCurrent();
      return true;
    });
  };
  const observe = <T>(read: () => T): T => {
    bracket();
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
    bracket();
    return result;
  };
  // True means the original pending Runtime was also checked by the Launch attempt guard.
  let assertReadinessOriginal: (joinRuntime?: true) => boolean = () => false;
  // The Runtime check takes the member lock first and holds the Team lock inside it.
  preparation.wrapMemberCheck?.(holdAuthority);
  const assertLaunchSnapshot = () => {
    if (
      preparation.launch !== launchAdmission ||
      preparation.assertLaunchAttempt !== assertLaunchAttempt ||
      launchAdmission?.deadlineMs !== originalDeadlineMs
    )
      throw new RuntimeOwnerError('hold');
  };
  const checkPreparation = () => {
    assertCurrent();
    const finishLaunch = timing?.beginAuthorityPart(2);
    try {
      assertLaunchSnapshot();
      if (!assertReadinessOriginal(true)) preparation.assertCurrent();
    } finally {
      finishLaunch?.();
    }
  };
  // Only the OpenCode preparation shares capture checks; a non-OpenCode member prepares only the
  // retained Windows launcher, where every check stays physical (prepareRetainedHostLauncher.ts).
  const shared = originalProfile.provider === 'opencode';
  const assertPreparationStep = () => {
    const finishTiming = timing?.beginAuthority();
    try {
      // A retained launch loads its record before, inside and after the body of each Team fence
      // this step opens. Inside one fence body those loads share one physical capture check;
      // every other fence, the closing checks and the next physical step check again.
      return withVerificationPass(() =>
        shared
          ? withOriginalCheckRegion(checkPreparation)
          : withPhysicalOriginalChecks(checkPreparation)
      );
    } finally {
      finishTiming?.();
    }
  };
  const assertPreparationCurrent = boundaryCheck(assertPreparationStep, () => {
    assertCurrent();
    assertLaunchSnapshot();
    if (launchAdmission && (originalDeadlineMs === undefined || Date.now() >= originalDeadlineMs))
      throw new RuntimeOwnerError('hold');
  });
  const prepareLauncher = async (
    deadlineMs?: number
  ): Promise<PreparedRuntimeMemberLaunch | undefined> => {
    if (!needsLauncher || !options.retainedWindowsLaunch || !sourceOriginal) return undefined;
    return prepareRetainedHostLauncher({
      entry,
      windowsLaunch: options.retainedWindowsLaunch,
      source: sourceOriginal,
      ...(deadlineMs === undefined ? {} : { deadlineMs }),
      captureIdentity: () =>
        options.captureFingerprintIdentity?.(originalPairs.configurationIdentity?.fingerprintKdf),
      retainSettlement: (settlement) => preparation.retainSettlement(settlement),
      assertCurrent,
      assertPreparationCurrent,
      ...(timing ? { timing } : {}),
    });
  };
  const prepared = (async () => {
    assertPreparationCurrent();
    if (originalProfile.provider !== 'opencode') {
      const launch = await prepareLauncher(originalDeadlineMs);
      if (!launch) throw new RuntimeOwnerError('hold');
      assertPreparationCurrent();
      launch.assertCurrent();
      timing?.mark('prepared', 'return');
      // The closing checks run in a physical scope, as those of the OpenCode preparation below.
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
    const originalSource =
      originalProbe && reference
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
      // V1 and V2: the synchronous account, credential and configuration reads each call this
      // owner check from every nested source check; one observation brackets each such read.
      withAccountRead: observe,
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
    // The closing check before claim (RuntimeOpenPreparation.commit) and the synchronous start of
    // the allocation check every load, even of a step that a prepared source retained and calls
    // there. After its first await the allocation runs unscoped: a step then holds, because the
    // Runtime check of a claimed pending refuses (RuntimeOpenPreparation.check).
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
  // The preparation ends with its result: the claim, the allocation after its first await and the
  // Runtime member that keeps these guards check physically again, as every new operation does.
  const end = () => {
    assertCurrent.end();
    assertPreparationCurrent.end();
  };
  prepared.then(end, end);
  return prepared;
}
