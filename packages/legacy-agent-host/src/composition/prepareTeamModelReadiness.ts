export {
  captureActionModelReadiness,
  captureNativeRestartReadiness,
} from './captureActionModelReadiness.js';
export {
  prepareTeamModelReadiness,
  prepareMemberModelReadiness,
  prepareInitialMemberModelReadinessSource,
  attachMemberModelReadiness,
  prepareCapturedLaunchReadiness,
  captureLaunchModelReadiness,
} from './prepareOwnedTeamModelReadiness.js';
import { READINESS_EPOCH_MAX_MS } from '../management/readinessEpoch.js';
import {
  PreparedModelReadinessSource,
  inspectInitialRuntimeModelAdmission,
} from './PreparedModelReadinessSource.js';
import type { ReadinessManagement } from './PreparedModelReadinessSource.js';
import { channel } from 'node:diagnostics_channel';
import { z } from 'zod';
import { createModelReadinessTiming } from '../diagnostics/modelReadinessTiming.js';
import type { ModelReadinessAuthorityTiming } from '../diagnostics/modelReadinessTiming.js';
import { replaceRosterPayloadSchema } from '../team/rosterSchema.js';
import { teamModelProbeSelectionSchema } from './teamLaunchModelProbe.js';

import { captureOpenCodeReadinessOrigin } from '../adapters/providers/OpenCodeReadinessOrigin.js';
import { captureOpenCodeConfigurationSource } from '../adapters/providers/OpenCodeConfigurationSource.js';
import { selectOpenCodeV2CapturedConfiguration } from '../adapters/providers/OpenCodeV2ConfigurationSelection.js';
import { isOpenCodeV2ManagedFileSpelling } from '../adapters/providers/OpenCodeV2SelectedFileKey.js';

import { ManagementCommandError } from '../management/commandRecords.js';
import {
  ModelReadinessPreparationRequired,
  nativeLocalReadinessPurpose,
} from '../management/ModelProbeOwner.js';
import { managementDigest, managementValuesEqual } from '../management/identity.js';
import { runtimeDigest } from '../runtime/identity.js';
import { sameProfileDigestPair, validProfileDigestPairs } from '../management/commandIdentity.js';
import { readMemberProfilePairs } from './createMemberEntry.js';

import { hasV1NativeModelProbeIdentity } from './prepareTeamModelIdentity.js';

import type { ModelReadinessReference } from '../management/commandRecords.js';
import type { LocalModelReadinessPreparation } from '../management/commandRecords.js';
import type { OpenCodeManagementProfile } from '../management/profile.js';
import type { RuntimeMemberProfile } from './runtimeProfile.js';

import type { MemberEntry, MemberProfilePairs } from './MemberEntry.js';
import type { TeamLaunchOwner } from '../team-launch/TeamLaunchOwner.js';

import type { LaunchReadinessConsumer } from '../team-launch/launchReadiness.js';
import type { CreateTeamLaunchPreparationInput } from '../team-registry/createLaunchContracts.js';
import {
  captureOpenCodeProbeAccount,
  captureOpenCodeProbeAccountInspection,
} from './openCodeProbeAccount.js';
import type { PreparedModelFileKey } from './openCodeProbeAccount.js';
import type { PreparedOpenCodeAccount } from '../adapters/providers/PreparedOpenCodeAccount.js';
export { captureOpenCodeProbeAccount } from './openCodeProbeAccount.js';
export type { PreparedModelFileKey } from './openCodeProbeAccount.js';
import { projectReadinessLocatorSchema } from '../team-project-context/contracts.js';

import type { ProjectModelReadinessTransfer } from '../team-project-context/projectReadinessTransfer.js';

const readinessRefusal = channel('agent-teams.legacy-host.first-refusal');
const id = z
  .string()
  .min(1)
  .max(256)
  .refine((value) => !/[\0\r\n]/u.test(value));

/** Main resolves these exact retained intents; Host validates every receipt and publication join. */
export const localModelReadinessTransferSchema = z
  .object({
    preparationId: id,
    remainingMs: z.number().int().min(1).max(READINESS_EPOCH_MAX_MS),
    probes: z
      .array(
        z.object({ commandId: id, selection: z.lazy(() => teamModelProbeSelectionSchema) }).strict()
      )
      .min(1)
      .max(256),
    roster: z.object({ commandId: id, expected: replaceRosterPayloadSchema }).strict(),
    projectContext: projectReadinessLocatorSchema.optional(),
  })
  .strict()
  .refine(
    (value) =>
      new Set(value.probes.map((row) => JSON.stringify([row.commandId, row.selection]))).size ===
        value.probes.length && Buffer.byteLength(JSON.stringify(value)) <= 256 * 1024
  );
export type LocalModelReadinessTransfer = z.infer<typeof localModelReadinessTransferSchema>;

/** Only CreateTeamLaunchCoordinator constructs this internal mapping after exact registry/roster publication. */
export type CreationModelReadinessTransfer = {
  kind: 'create';
  input: CreateTeamLaunchPreparationInput;
  draftDigest: string;
  cutoff: number;
  roster: LocalModelReadinessTransfer['roster'];
  probes: { memberName: string; commandId: string; context: string }[];
};
export type CaptureModelReadinessTransfer =
  | LocalModelReadinessTransfer
  | CreationModelReadinessTransfer
  | ProjectModelReadinessTransfer;
export type LocalModelReadinessAction = {
  preparation: LocalModelReadinessPreparation;
  owner: unknown;
  handleId: string;
  scope: unknown;
};
export interface PreparedModelReadinessReference {
  readonly reference: ModelReadinessReference;
  readonly fileKey?: PreparedModelFileKey;
}
const preparedReferences = new WeakMap<
  PreparedModelReadinessReference,
  { source: PreparedModelReadinessSource; lost: boolean }
>();
type ReadinessLaunch = Pick<TeamLaunchOwner, 'readModelReadiness'>;
type FileHandoffOptions = {
  launch: ReadinessLaunch;
  entry: MemberEntry;
  hostIncarnation: string;
  assertCurrent(): void;
};
export interface MemberModelReadinessFileHandoff extends Readonly<MemberProfilePairs> {
  readonly launch: ReadinessLaunch;
  readonly entry: MemberEntry;
  readonly prepared: PreparedModelReadinessReference & { readonly fileKey: PreparedModelFileKey };
  readonly bindingDigest: string;
  readonly requestDigest: string;
  readonly expectedAttemptId: string;
  readonly hostIncarnation: string;
  readonly cutoff: number;
}
function held(): never {
  throw new ManagementCommandError('held');
}
type ReadinessProfilePairs = Pick<LaunchReadinessConsumer, keyof MemberProfilePairs>;
export function sameReadinessPairs(
  left: ReadinessProfilePairs,
  right: ReadinessProfilePairs
): boolean {
  return (
    validProfileDigestPairs(left) &&
    validProfileDigestPairs(right) &&
    sameProfileDigestPair(
      left.configurationDigest,
      left.configurationIdentity,
      right.configurationDigest,
      right.configurationIdentity
    ) &&
    sameProfileDigestPair(
      left.baseConfigurationDigest,
      left.baseConfigurationIdentity,
      right.baseConfigurationDigest,
      right.baseConfigurationIdentity
    )
  );
}
export function memberReadinessSelection(entry: MemberEntry) {
  const { configurationDigest, configurationIdentity } = readMemberProfilePairs(entry);
  return {
    binding: structuredClone(entry.binding),
    configRevision: entry.profile.configRevision,
    configurationDigest,
    ...(configurationIdentity ? { configurationIdentity } : {}),
  };
}

/** A competing invocation cannot retire a consumer while its original factory is queued. */
export function assertMemberModelReadinessFileHandoffsAvailable(
  entries: readonly MemberEntry[]
): void {
  if (entries.some((entry) => entry.modelReadinessFileHandoff !== undefined)) held();
}

function checkFileHandoff(options: FileHandoffOptions, handoff: MemberModelReadinessFileHandoff) {
  const { entry } = options;
  options.assertCurrent();
  if (
    handoff.launch !== options.launch ||
    handoff.entry !== entry ||
    handoff.hostIncarnation !== options.hostIncarnation ||
    handoff.bindingDigest !== runtimeDigest(entry.binding) ||
    !sameReadinessPairs(handoff, readMemberProfilePairs(entry)) ||
    handoff.requestDigest !== runtimeDigest(entry.config)
  )
    held();
  const current = options.launch.readModelReadiness(memberReadinessSelection(entry));
  if (
    !current.reference ||
    !managementValuesEqual(current.reference, handoff.prepared.reference) ||
    !sameReadinessPairs(current.consumer, handoff) ||
    current.consumer.cutoff !== handoff.cutoff ||
    Date.now() >= handoff.cutoff ||
    !handoff.prepared.fileKey.proof.filesCurrent()
  )
    held();
  options.assertCurrent();
  return current;
}

export function installMemberModelReadinessFileKey(
  options: FileHandoffOptions & {
    prepared: PreparedModelReadinessReference;
    expectedAttemptId: string;
  }
): MemberModelReadinessFileHandoff | undefined {
  options.assertCurrent();
  assertMemberModelReadinessFileHandoffsAvailable([options.entry]);
  const { fileKey, reference } = options.prepared,
    entry = options.entry;
  if (!fileKey) return undefined;
  if (fileKey.commandId !== reference.commandId || fileKey.context !== reference.context) held();
  const pairs = readMemberProfilePairs(entry),
    current = options.launch.readModelReadiness(memberReadinessSelection(entry));
  if (current.consumer.cutoff === undefined) held();
  const handoff: MemberModelReadinessFileHandoff = Object.freeze({
    launch: options.launch,
    entry,
    hostIncarnation: options.hostIncarnation,
    expectedAttemptId: options.expectedAttemptId,
    cutoff: current.consumer.cutoff,
    prepared: Object.freeze({
      reference: Object.freeze(structuredClone(reference)),
      fileKey: Object.freeze({ ...fileKey }),
    }),
    bindingDigest: runtimeDigest(entry.binding),
    ...pairs,
    requestDigest: runtimeDigest(entry.config),
  });
  checkFileHandoff(options, handoff);
  assertMemberModelReadinessFileHandoffsAvailable([entry]);
  entry.modelReadinessFileHandoff = handoff;
  return handoff;
}

export function readMemberModelReadinessFileKey(
  options: FileHandoffOptions
): PreparedModelFileKey | undefined {
  const handoff = options.entry.modelReadinessFileHandoff;
  if (!handoff) return undefined;
  checkFileHandoff(options, handoff);
  return handoff.prepared.fileKey;
}

function pendingFileHandoff(
  current: ReturnType<ReadinessLaunch['readModelReadiness']>,
  handoff: MemberModelReadinessFileHandoff
): boolean {
  const { attempt, consumer } = current;
  return (
    consumer.disposition === 'pending' &&
    attempt.attemptId === handoff.expectedAttemptId &&
    attempt.hostIncarnation === handoff.hostIncarnation &&
    attempt.claimed &&
    !attempt.noAllocation &&
    attempt.status === 'pending-bootstrap' &&
    attempt.reason === 'opening' &&
    attempt.startedAtMs > 0 &&
    attempt.deadlineMs > attempt.startedAtMs &&
    Date.now() < attempt.deadlineMs
  );
}

export function takeMemberModelReadinessFileKey(
  options: FileHandoffOptions & {
    config: MemberEntry['config'];
  }
): PreparedModelFileKey | undefined {
  const handoff = options.entry.modelReadinessFileHandoff;
  if (!handoff) return undefined;
  if (
    runtimeDigest(options.config) !== handoff.requestDigest ||
    !pendingFileHandoff(checkFileHandoff(options, handoff), handoff) ||
    options.entry.modelReadinessFileHandoff !== handoff
  )
    held();
  delete options.entry.modelReadinessFileHandoff;
  return handoff.prepared.fileKey;
}

export function settleMemberModelReadinessFileHandoff(
  options: FileHandoffOptions & {
    launch: ReadinessLaunch & Pick<TeamLaunchOwner, 'assertOpeningOriginal'>;
    handoff: MemberModelReadinessFileHandoff | undefined;
  }
): void {
  const { entry, handoff } = options;
  if (!handoff || entry.modelReadinessFileHandoff !== handoff) return;
  try {
    const current = checkFileHandoff(options, handoff);
    if (pendingFileHandoff(current, handoff)) return;
    const { attempt, consumer } = current;
    if (
      consumer.disposition === 'pending' &&
      attempt.attemptId === handoff.expectedAttemptId &&
      attempt.hostIncarnation === handoff.hostIncarnation &&
      !attempt.claimed &&
      attempt.noAllocation &&
      attempt.status === 'pending-bootstrap' &&
      attempt.reason === 'preparing' &&
      attempt.startedAtMs > 0 &&
      attempt.deadlineMs > attempt.startedAtMs &&
      Date.now() < attempt.deadlineMs
    ) {
      // A preparing journal row alone cannot retain an unclaimed handoff.
      options.launch.assertOpeningOriginal(entry.profile.memberId);
      if (!managementValuesEqual(current, checkFileHandoff(options, handoff))) held();
      options.launch.assertOpeningOriginal(entry.profile.memberId);
      if (entry.modelReadinessFileHandoff === handoff) return;
    }
  } catch {
    /* A failed read only discards this invocation's unused material. */
  }
  if (entry.modelReadinessFileHandoff === handoff) delete entry.modelReadinessFileHandoff;
}

export function sameCapturedModel(
  profile: OpenCodeManagementProfile,
  providerId: string,
  actual: string,
  expected: string
): boolean {
  // Private producers persist profile.model unchanged. A pre-fix V1 probe could have
  // tested the suffix despite retaining the nested native input, so it cannot qualify.
  return (
    actual === expected &&
    (profile.nativeGeneration === 'v2' ||
      !expected.startsWith(providerId + '/') ||
      hasV1NativeModelProbeIdentity(profile))
  );
}

/** Caller already validated its exact product publication; this never admits a replacement profile. */
export async function capturePreparedModelReference(options: {
  management: ReadinessManagement;
  profile: RuntimeMemberProfile;
  commandId: string;
  context: string;
  kind?: 'native';
  isCurrent(): boolean;
  withAccountRead?: <T>(read: () => T) => T;
  observeAccount?(account: ReturnType<typeof captureOpenCodeProbeAccount>): void;
}): Promise<PreparedModelReadinessReference> {
  let source: PreparedModelReadinessSource | undefined, reference: ModelReadinessReference;
  try {
    reference = readPreparedModelReference(
      options,
      false,
      undefined,
      undefined,
      (value) => {
        source = value;
      },
      true
    );
  } catch (error) {
    if (!(error instanceof ModelReadinessPreparationRequired)) throw error;
    source = await PreparedModelReadinessSource.prepare({
      management: options.management,
      profile: options.profile,
      original: error.original,
      assertCurrent: () => {
        if (!options.isCurrent()) held();
      },
      ...(options.withAccountRead ? { withAccountRead: options.withAccountRead } : {}),
    });
    if (!options.isCurrent()) held();
    reference = readPreparedModelReference(
      { ...options, ...(source.fileKey ? { fileKey: source.fileKey } : {}) },
      false,
      undefined,
      source
    );
  }
  if (!source) held();
  const result = { reference, ...(source.fileKey ? { fileKey: source.fileKey } : {}) };
  preparedReferences.set(result, { source, lost: false });
  return result;
}

function readPreparedModelReference(
  options: Parameters<typeof capturePreparedModelReference>[0] & { fileKey?: PreparedModelFileKey },
  memberInspection = false,
  accountTiming?: () => () => void,
  preparedSource?: PreparedModelReadinessSource,
  observeSource?: (source: PreparedModelReadinessSource) => void,
  captureMetadata = false
): ModelReadinessReference {
  return options.management.probes.captureReadinessReference(
    options.commandId,
    options.context,
    (saved) => {
      if (captureMetadata && !PreparedModelReadinessSource.metadataOnly(saved))
        throw new ModelReadinessPreparationRequired(saved);
      const inspect = () => {
        // The qualified invocation's fresh receipt also supplies candidate validation.
        // Its source/authority checks share the account fence before every expiry gate.
        const original = saved;
        const source =
          preparedSource ??
          (captureMetadata
            ? PreparedModelReadinessSource.captureMetadata(
                options.management,
                options.profile,
                original
              )
            : PreparedModelReadinessSource.read(options.management, options.profile, original));
        if (preparedSource) source.assertMatches(options.profile, original);
        observeSource?.(source);
        const candidate = source.profile;
        if (
          candidate.provider !== 'opencode' ||
          options.profile.provider !== 'opencode' ||
          !options.isCurrent() ||
          original.providerId !== options.profile.nativeOptions.providerId ||
          !sameCapturedModel(
            candidate,
            original.providerId,
            original.modelId,
            options.profile.model
          ) ||
          original.effort !== options.profile.nativeOptions.variant ||
          (options.kind !== 'native' && original.purpose !== nativeLocalReadinessPurpose) ||
          (original.purpose === undefined && original.readinessScope?.kind !== 'native') ||
          source.mechanismDigest !== original.readinessScope?.mechanismDigest
        )
          held();
        let inspected: ReturnType<typeof captureOpenCodeProbeAccountInspection> = undefined;
        if (
          saved.readiness ||
          saved.readinessScope?.accountDigest !== undefined ||
          saved.nativeFileKeyWitness !== undefined
        ) {
          const endAccount = accountTiming?.();
          try {
            inspected = captureOpenCodeProbeAccountInspection(
              candidate,
              saved,
              options.isCurrent,
              saved,
              saved.localModelReadinessOrigin,
              memberInspection
                ? () => options.management.readinessTarget(candidate, saved)
                : undefined,
              options.fileKey ?? source.fileKey,
              undefined,
              source.account
            );
          } finally {
            endAccount?.();
          }
        } else if (candidate.nativeGeneration === 'v2' && candidate.embedded?.configurationSource) {
          // Metadata inspects current file spelling; it does not qualify a retained material proof.
          const configuration = PreparedModelReadinessSource.metadataOnly(saved) &&
            !('version' in candidate.embedded.configurationSource)
            ? captureOpenCodeConfigurationSource(candidate, undefined, options.isCurrent,
                candidate.embedded.configurationSource.scope)
            : captureOpenCodeConfigurationSource(
                candidate,
                candidate.embedded.configurationSource,
                options.isCurrent
              );
          const selected = selectOpenCodeV2CapturedConfiguration(
            candidate,
            { providerId: saved.providerId, modelId: saved.modelId },
            configuration.read()
          );
          const home = candidate.environment.HOME;
          if (
            selected.apiKeyFile !== undefined &&
            (!home || !isOpenCodeV2ManagedFileSpelling(selected.apiKeyFile, home))
          )
            held();
          if (!configuration.isCurrent()) held();
        }
        if (inspected?.memberReference) {
          options.observeAccount?.(inspected.account);
          return inspected.memberReference;
        }
        const account = inspected?.account;
        const origin =
          inspected?.origin ??
          (saved.localModelReadinessOrigin
            ? captureOpenCodeReadinessOrigin(
                saved.localModelReadinessOrigin,
                candidate,
                saved.providerId,
                options.isCurrent,
                source.account?.readinessOrigin
              )
            : undefined);
        if (
          !options.isCurrent() ||
          (account && !account.isCurrent()) ||
          (saved.nativeFileKeyWitness !== undefined && !account)
        )
          held();
        options.observeAccount?.(account);
        return {
          target: options.management.readinessTarget(candidate, saved),
          originCurrent: (!origin || origin.isCurrent()) && options.isCurrent(),
          ...(account ? { accountDigest: account.digest } : {}),
        };
      };
      return options.withAccountRead ? options.withAccountRead(inspect) : inspect();
    }
  );
}

export function assertPreparedMemberModelReadiness(options: {
  management: ReadinessManagement;
  profile: RuntimeMemberProfile;
  prepared: PreparedModelReadinessReference;
  isCurrent(): boolean;
  withAccountRead?: <T>(read: () => T) => T;
}): void {
  const { reference, fileKey } = options.prepared,
    issued = preparedReferences.get(options.prepared);
  if (issued?.lost) held();
  try {
    const current = readPreparedModelReference(
      {
        ...options,
        commandId: reference.commandId,
        context: reference.context,
        ...(reference.purpose === 'ordinary' ? { kind: 'native' as const } : {}),
        ...(fileKey ? { fileKey } : {}),
      },
      false,
      undefined,
      issued?.source
    );
    if (!managementValuesEqual(reference, current)) held();
  } catch (error) {
    if (issued) issued.lost = true;
    throw error;
  }
}

/** Synchronous allocation check; no preparation/native effects are allowed at this boundary. */
export function inspectMemberModelReadiness(options: {
  management?: ReadinessManagement;
  launch: TeamLaunchOwner;
  entry: MemberEntry;
  assertCurrent(): void;
  withAccountRead?: <T>(read: () => T) => T;
  authorityTiming?: ModelReadinessAuthorityTiming;
  fileKey?: PreparedModelFileKey;
  preparedAccount?: PreparedOpenCodeAccount;
  preparation?: import('../runtime/contracts.js').RuntimeLaunchPreparationEvidence;
  hostIncarnation: string;
  phase?: 'preclaim' | 'allocation';
}): {
  assertCurrent(): void;
  consumerId: string;
  kind: 'preparation' | 'continuation' | 'initial';
  reference?: ModelReadinessReference;
  assertReadinessCredential?(scopeDigest: string): void;
} {
  const { entry, launch, preparedAccount } = options;
  const selected = memberReadinessSelection(entry);
  const original = launch.readModelReadiness(selected);
  if (original.consumer.initialProfile)
    return inspectInitialRuntimeModelAdmission({ ...options, phase: options.phase ?? 'preclaim' });
  const observedAccount: { value?: NonNullable<ReturnType<typeof captureOpenCodeProbeAccount>> } =
    {};
  let refusalObserved = false;
  let preparedSource: PreparedModelReadinessSource | undefined;
  const timings = createModelReadinessTiming(readinessRefusal);
  let authorityTiming: ModelReadinessAuthorityTiming | undefined;
  try {
    authorityTiming = options.authorityTiming;
  } catch {
    /* Optional observation cannot replace an authority check. */
  }
  const current = () => {
    if (refusalObserved) held();
    let phase = 'initial-authority',
      reason: 'held' | 'threw' = 'threw';
    let cutoff: number | null = null,
      observedAt: number | null = null;
    let failed = false;
    const timing = timings.begin(!refusalObserved, authorityTiming);
    const { boundary, beginAccount } = timing;
    try {
      options.assertCurrent();
      phase = 'read-consumer';
      boundary?.('readConsumer');
      const current = launch.readModelReadiness(selected),
        consumer = current.consumer;
      boundary?.();
      phase = 'identity';
      if (
        consumer.consumerId !== original.consumer.consumerId ||
        !sameReadinessPairs(consumer, readMemberProfilePairs(entry))
      ) {
        reason = 'held';
        held();
      }
      phase = 'continuation';
      if (consumer.continuation) {
        const restore = entry.selection?.restore;
        if (
          !restore ||
          restore.reference !== consumer.continuation.reference ||
          runtimeDigest(restore.sourceBinding) !==
            runtimeDigest(consumer.continuation.sourceBinding)
        ) {
          reason = 'held';
          held();
        }
        return;
      }
      phase = 'requirements';
      if (!options.management || !current.reference || consumer.cutoff === undefined) {
        reason = 'held';
        held();
      }
      phase = 'cutoff';
      if ((observedAt = Date.now()) >= (cutoff = consumer.cutoff)) {
        reason = 'held';
        held();
      }
      phase = 'reference';
      boundary?.('reference');
      const observed = readPreparedModelReference(
        {
          management: options.management,
          profile: entry.profile,
          commandId: current.reference.commandId,
          context: current.reference.context,
          ...(options.fileKey ? { fileKey: options.fileKey } : {}),
          ...(options.withAccountRead ? { withAccountRead: options.withAccountRead } : {}),
          ...(current.reference.purpose === 'ordinary' ? { kind: 'native' as const } : {}),
          observeAccount: (value) => {
            if (value) observedAccount.value = value;
            else delete observedAccount.value;
          },
          isCurrent: () => {
            const endAuthority = timing.beginAccountAuthority();
            try {
              options.assertCurrent();
              return true;
            } catch {
              return false;
            } finally {
              endAuthority();
            }
          },
        },
        true,
        beginAccount,
        preparedSource,
        (source) => {
          preparedSource = source;
        }
      );
      boundary?.();
      phase = 'equality';
      if (runtimeDigest(observed) !== runtimeDigest(current.reference)) {
        reason = 'held';
        held();
      }
      boundary?.('finalAuthority');
      phase = 'final-authority';
      options.assertCurrent();
    } catch (error) {
      failed = true;
      throw error;
    } finally {
      timing.finish();
      if (failed && !refusalObserved) {
        refusalObserved = true;
        try {
          if (readinessRefusal.hasSubscribers)
            readinessRefusal.publish({
              kind: 'consumer',
              actionDigest: runtimeDigest(original.consumer.actionId),
              groupDigest: runtimeDigest({
                commandDigest: runtimeDigest(original.consumer.groupCommandId ?? null),
                contextDigest: runtimeDigest(original.reference?.context ?? null),
              }),
              bindingDigest: managementDigest(selected.binding),
              consumerId: original.consumer.consumerId,
              phase,
              reason,
              cutoff,
              observedAt,
              currentCalls: timings.snapshot(),
            });
        } catch {
          /* Original TEST subscriber handles its own errors; preserve this refusal. */
        }
      }
    }
  };
  current();
  const retainedAccount = observedAccount.value;
  if (preparedAccount && retainedAccount?.assertPreparedCredential) {
    const read = () => {
      preparedAccount.assertIdentity();
      retainedAccount.assertPreparedCredential!(preparedAccount.credential);
    };
    if (options.withAccountRead) options.withAccountRead(read);
    else read();
  }
  return {
    assertCurrent: current,
    consumerId: original.consumer.consumerId,
    kind: original.consumer.continuation ? 'continuation' : 'preparation',
    ...(original.reference ? { reference: original.reference } : {}),
    ...(!original.consumer.continuation &&
    (observedAccount.value?.nativeCredentialScopeDigest !== undefined ||
      (observedAccount.value?.assertPreparedCredential !== undefined &&
        (!preparedAccount || preparedAccount.nativeCredentialScopeDigest !== undefined)))
      ? {
          assertReadinessCredential(scopeDigest: string) {
            current();
            const account = observedAccount.value;
            if (!account) held();
            const read = () => {
              if (!account.isCurrent()) return false;
              if (account.assertPreparedCredential) {
                if (!preparedAccount) held();
                preparedAccount.assertIdentity();
                account.assertPreparedCredential(preparedAccount.credential);
                return preparedAccount.nativeCredentialScopeDigest === scopeDigest;
              }
              return account.nativeCredentialScopeDigest === scopeDigest;
            };
            if (!(options.withAccountRead ? options.withAccountRead(read) : read())) held();
          },
        }
      : {}),
  };
}

export function consumeMemberModelReadiness(
  options: Parameters<typeof inspectMemberModelReadiness>[0]
) {
  const captured = inspectMemberModelReadiness({ ...options, phase: 'allocation' });
  options.launch.consumeModelReadiness(captured.consumerId);
  return captured;
}

/** The existing Runtime checkpoint validator owns continuation; this adds no fresh proof or clock. */
export function attachCheckpointModelReadiness(
  launch: TeamLaunchOwner,
  entry: MemberEntry,
  commandId: string,
  assertCurrent: () => void,
  policyCommandId?: string
): void {
  if (entry.profile.provider !== 'opencode') return;
  assertCurrent();
  const restore = entry.selection?.restore;
  if (!restore || restore.commandId !== commandId) held();
  const pairs = readMemberProfilePairs(entry),
    previous = launch.readModelReadinessSource(memberReadinessSelection(entry));
  if (previous?.consumer.continuation) {
    if (
      previous.consumer.disposition === 'retired' ||
      !sameReadinessPairs(previous.consumer, pairs) ||
      runtimeDigest(previous.consumer.continuation) !==
        runtimeDigest({ reference: restore.reference, sourceBinding: restore.sourceBinding })
    )
      held();
    return;
  }
  launch.attachModelReadiness({
    consumer: {
      memberId: entry.profile.memberId,
      actionId: commandId,
      actorDigest: runtimeDigest({ restore, binding: entry.binding }),
      inputDigest: runtimeDigest(restore),
      binding: entry.binding,
      ...pairs,
      configRevision: entry.profile.configRevision,
      continuation: { reference: restore.reference, sourceBinding: restore.sourceBinding },
      ...(policyCommandId ? { policyCommandId } : {}),
    },
  });
  assertCurrent();
}
