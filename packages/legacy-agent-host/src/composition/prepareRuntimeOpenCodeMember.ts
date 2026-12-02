import { isDeepStrictEqual } from 'node:util';
import { RuntimeOwnerError } from '../runtime/contracts.js';
import { runtimeDigest } from '../runtime/identity.js';
import { assertLaunchReadinessConsumable } from '../team-launch/launchReadiness.js';
import { captureMemberProviderAuthority } from './captureMemberProviderAuthority.js';
import { teamModelProbeProfile } from './teamLaunchModelProbe.js';
import { prepareOpenCodeProbeAccount } from './openCodeProbeAccount.js';
import { prepareInitialMemberModelReadinessSource, readMemberModelReadinessFileKey } from './prepareTeamModelReadiness.js';
import { AcceptedOpenCodeV2FileKey } from '../adapters/providers/OpenCodeV2SelectedFileKey.js';
import type { PreparedModelFileKey } from './openCodeProbeAccount.js';
import {
  prepareOpenCodeV2EmbeddedCheckpoint, readOpenCodeV2EmbeddedCheckpoint,
} from '../adapters/providers/OpenCodeV2EmbeddedCheckpoint.js';
import type { PreparedOpenCodeV2EmbeddedCheckpoint } from '../adapters/providers/OpenCodeV2EmbeddedCheckpoint.js';
import type { PreparedOpenCodeAccount } from '../adapters/providers/PreparedOpenCodeAccount.js';
import type { ProviderManagementCoordinator } from './ProviderManagementCoordinator.js';
import type { MemberEntry } from './MemberEntry.js';
import type { TeamLaunchOwner } from '../team-launch/TeamLaunchOwner.js';
import type { RuntimeOwner } from '../runtime/RuntimeOwner.js';
import type { RuntimeOpenPreparationContext, RuntimePreparedOpen } from '../runtime/contracts.js';
import type { CapturedProviderCurrent } from '../team/TeamOwner.js';
import type { OpenConfig } from '@agent-teams/provider-session-contracts';

export interface PreparedRuntimeMemberProvider {
  readonly entry: MemberEntry;
  readonly account: PreparedOpenCodeAccount;
  readonly checkpoint?: PreparedOpenCodeV2EmbeddedCheckpoint;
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
  modelReadiness?: Pick<ProviderManagementCoordinator,
    'probes' | 'readinessTarget' | 'prepareProfileTarget' | 'captureFingerprintIdentity'>;
  readinessLaunch?(entry: MemberEntry): TeamLaunchOwner | undefined;
  isSealed(): boolean;
  assertWriter(): void;
  assertCurrent(entry: MemberEntry): void;
  beforeTeamAuthority?(entry: MemberEntry): void;
  assertProviderAuthority?(entry: MemberEntry, onCurrent?: CapturedProviderCurrent): 'current' | 'roster-not-applicable';
  readRuntime: RuntimeOwner['readCapturedSession'];
}

/** Native account/checkpoint preparation finishes before Runtime publishes any opening intent. */
export function prepareRuntimeOpenCodeMember(
  options: PreparationOptions,
  request: OpenConfig,
  preparation: RuntimeOpenPreparationContext,
  open: (request: OpenConfig, assertAllocation?: () => void,
    prepared?: PreparedRuntimeMemberProvider) => ReturnType<RuntimePreparedOpen['open']>
): Promise<RuntimePreparedOpen> | undefined {
  const { checkpointRef: _checkpointRef, ...config } = request;
  const entry = [...options.entries.values()].find(candidate => isDeepStrictEqual(candidate.config, config));
  if (!entry || options.isSealed() || entry.provider) throw new RuntimeOwnerError('hold');
  if (entry.profile.provider !== 'opencode') return undefined;
  if (!isDeepStrictEqual(entry.binding, preparation.binding)) throw new RuntimeOwnerError('forbidden');
  const management = options.modelReadiness;
  if (!management) throw new RuntimeOwnerError('hold');
  const originalRequest = structuredClone(request), originalProfile = structuredClone(entry.profile);
  const team = entry.team, owner = team.owner;
  const authority = captureMemberProviderAuthority({
    entry, request, profileId: options.profileId, hostIncarnation: options.hostIncarnation,
    assertWriter: options.assertWriter,
    assertCurrent: () => options.assertCurrent(entry),
    readRuntime: () => options.readRuntime(entry.binding),
    ...(options.beforeTeamAuthority ? { beforeTeamAuthority: () => options.beforeTeamAuthority!(entry) } : {}),
    ...(options.assertProviderAuthority ? {
      assertProviderAuthority: (onCurrent?: CapturedProviderCurrent) => options.assertProviderAuthority!(entry, onCurrent),
    } : {}),
  });
  let lost = false, observing = 0;
  const assertCurrent = () => {
    if (lost) throw new RuntimeOwnerError('hold');
    try {
      if (options.isSealed() || ![...options.entries.values()].includes(entry) ||
          entry.team !== team || team.owner !== owner || !isDeepStrictEqual(entry.profile, originalProfile) ||
          !isDeepStrictEqual(request, originalRequest)) throw new RuntimeOwnerError('hold');
      // Inside one synchronous observation `observe` has just proved this exact Team authority and
      // proves it again right after; nested source checks must not re-enter its file fence for every
      // read. The fence is a point-in-time probe, not a held lock.
      if (!observing) authority.assertCurrent();
    } catch (error) { lost = true; throw error; }
  };
  const current = () => { try { assertCurrent(); return true; } catch { return false; } };
  /** The prepared account, credential and file sources call `current` for each nested read.
   * A synchronous observation proves Team authority once before and once after them instead:
   * no other Host code can run in between, and every effect still checks again outside it. */
  const observe = <T>(read: () => T): T => {
    if (observing) return read();
    assertCurrent();
    let result: T;
    observing++;
    try { result = read(); } finally { observing--; }
    if (result !== null && (typeof result === 'object' || typeof result === 'function') &&
        typeof (result as { then?: unknown }).then === 'function') {
      lost = true;
      throw new RuntimeOwnerError('hold');
    }
    assertCurrent();
    return result;
  };
  let assertReadinessOriginal = () => {};
  const assertPreparationCurrent = () => { assertCurrent(); assertReadinessOriginal(); preparation.assertCurrent(); };
  return (async () => {
    assertPreparationCurrent();
    // The Runtime reader already detached and retained the FULL original payload before this call.
    const originalCheckpoint = request.checkpointRef && originalProfile.nativeGeneration === 'v2'
      ? readOpenCodeV2EmbeddedCheckpoint(preparation.checkpoint?.value) : undefined;
    if (Boolean(request.checkpointRef) !== Boolean(preparation.checkpoint)) throw new RuntimeOwnerError('hold');
    const launch = options.readinessLaunch?.(entry);
    if (!launch) throw new RuntimeOwnerError('hold');
    const selected = { binding: structuredClone(entry.binding), configRevision: entry.profile.configRevision,
      configurationDigest: runtimeDigest(entry.profile) };
    const readiness = structuredClone(launch.readModelReadiness(selected));
    const handoff = entry.modelReadinessFileHandoff;
    const readFileKey = () => readMemberModelReadinessFileKey({
      launch, entry, hostIncarnation: options.hostIncarnation, assertCurrent,
    });
    const readinessFileKey = readFileKey();
    assertReadinessOriginal = () => {
      try {
        if (options.readinessLaunch?.(entry) !== launch || entry.modelReadinessFileHandoff !== handoff ||
            readFileKey() !== readinessFileKey || !isDeepStrictEqual(launch.readModelReadiness(selected), readiness))
          throw new RuntimeOwnerError('hold');
        // Keep the already claimed Launch cutoff; never publish an opening row for expired preparation.
        assertLaunchReadinessConsumable(readiness.consumer, () => readiness.attempt);
      } catch (error) { lost = true; throw error; }
    };
    assertPreparationCurrent();
    await prepareInitialMemberModelReadinessSource({ launch, entry, isCurrent: () => {
      try { assertPreparationCurrent(); return true; } catch { return false; }
    } });
    assertPreparationCurrent();
    const profile = await teamModelProbeProfile(originalProfile,
      management.captureFingerprintIdentity(), assertCurrent, assertPreparationCurrent);
    assertPreparationCurrent();
    if (profile.provider !== 'opencode') throw new RuntimeOwnerError('hold');
    const target = await management.prepareProfileTarget(profile, assertPreparationCurrent);
    assertPreparationCurrent();
    if (originalCheckpoint?.credential &&
        !isDeepStrictEqual(originalCheckpoint.credential.fingerprintKdf, target.fingerprintKdf))
      throw new RuntimeOwnerError('hold');
    let account = await prepareOpenCodeProbeAccount({
      profile,
      input: { providerId: originalProfile.nativeOptions.providerId, modelId: originalProfile.model,
        ...(originalProfile.nativeOptions.variant === undefined ? {} : { effort: originalProfile.nativeOptions.variant }) },
      target, isCurrent: current, assertOperationOriginal: assertPreparationCurrent,
    });
    assertPreparationCurrent();
    const checkpoint = originalCheckpoint && preparation.checkpoint
      ? await prepareOpenCodeV2EmbeddedCheckpoint({
          request, readCheckpoint: preparation.checkpoint.readCheckpoint,
          ...(account.configuration?.selectedFile ? { source: account.configuration.selectedFile } : {}),
          ...(account.credential ? { credential: account.credential } : {}),
          assertCurrent, assertPreparationCurrent,
        }) : undefined;
    assertPreparationCurrent();
    const checkpointFileKey = checkpoint?.fileKeyOriginal instanceof AcceptedOpenCodeV2FileKey
      ? checkpoint.fileKeyOriginal : undefined;
    if (readinessFileKey && checkpointFileKey &&
        readinessFileKey.proof.encoded !== checkpointFileKey.encoded) throw new RuntimeOwnerError('hold');
    const knownFileKey = checkpointFileKey ?? readinessFileKey?.proof;
    if (knownFileKey) {
      account = await account.withFileKey(profile, knownFileKey, assertPreparationCurrent,
        knownFileKey === checkpointFileKey ? checkpoint : undefined);
      assertPreparationCurrent();
    }
    const assertPrepared = () => observe(() => {
      account.assertCurrent();
      checkpoint?.assertMatches(request, account);
    });
    const assertRuntimeCurrent = () => {
      if (!observe(() => account.runtimeCurrent())) throw new RuntimeOwnerError('hold');
    };
    const captured: PreparedRuntimeMemberProvider = Object.freeze({
      entry, account, ...(checkpoint ? { checkpoint } : {}), ...(readinessFileKey ? { readinessFileKey } : {}),
      assertCurrent: assertPrepared, assertRuntimeCurrent, observe,
    });
    assertPrepared();
    return Object.freeze({
      assertCurrent: () => { assertReadinessOriginal(); assertPrepared(); },
      open: (next: OpenConfig, assertAllocation?: () => void) => {
        assertPrepared();
        if (!isDeepStrictEqual(next, originalRequest)) throw new RuntimeOwnerError('conflict');
        return open(next, assertAllocation, captured);
      },
    });
  })();
}
