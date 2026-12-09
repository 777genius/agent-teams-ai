import {
  RuntimeSourceNativeVersion,
  qualifyRuntimeSourcePublication,
  settleRuntimeSourceCleanup,
} from '../adapters/providers/RuntimeSourceNativeVersion.js';
import {
  storedRuntimeSourceCommandSchema,
  storedOAuthCommandSchema,
} from '../management/commandRecords.js';
import { isDeepStrictEqual } from 'node:util';
import { runtimeDigest } from '../runtime/identity.js';
import {
  readOriginalRuntimeSourcePublication,
  readStoredRuntimeSourcePublication,
  sameRuntimeSourceGrantAuthority,
  originalRuntimeSourceSelectionDigest,
} from './runtimeSourceGrantAuthority.js';
import { assertRuntimeSourceQualification } from './verifyRuntimeSourceCandidate.js';
import {
  assembleRuntimeSourcePublication,
  prepareRuntimeSourcePublicationIdentity,
  prepareRuntimeSourcePredecessor,
} from './runtimeRecipe.js';
import {
  runtimeSourcePublishInputSchema,
  runtimeSourceInputReadSchema,
  refreshRuntimeConfigurationInputSchema,
  runtimeSourceManagementOriginalRequestSchema,
  runtimeSourceManagementOriginalResponseSchema,
  protectedRuntimeSourceInputSchema,
} from './runtimeSourceContracts.js';
import { captureOpenCodeConfigurationSource } from '../adapters/providers/OpenCodeConfigurationSource.js';
import {
  readOpenCodeConfiguredModel,
  selectOpenCodeV2ProviderConfiguration,
} from './openCodeSelectedProviderConfiguration.js';
import type {
  RuntimeSourceCustody,
  PreparedRuntimeSourceNativeCheck,
} from '../adapters/providers/RuntimeSourceNativeVersion.js';
import type { ProviderManagementProfile } from '../management/profile.js';
import type {
  ManagementCommandStore,
  StoredRuntimeSourceCommand,
  StoredManagementCommand,
  StoredOAuthCommand,
} from '../management/commandRecords.js';
import type { CapturedHostFingerprintIdentity } from '../adapters/profile/FileHostFingerprintIdentity.js';
import type { SecretFingerprintKdf } from '../management/secretFingerprint.js';
import type {
  FileRuntimeSourceIndex,
  RuntimeSourceRecord,
} from '../adapters/profile/FileRuntimeSourceIndex.js';
import type { RuntimeSourceNativeCheck } from '../management/runtimeSourceVerification.js';
import type { RegisteredProcessRootSource } from '../process/registeredProcessContracts.js';
import type { InstalledRuntimeSourceAuthority } from './readProfile.js';
import type { TeamHostProfile } from './teamHostProfile.js';
import type { RuntimeSourcePreparation } from './RuntimeSourcePreparation.js';
import type {
  RuntimeSourceGrant,
  RuntimeSourceCandidate,
  PublishRuntimeSource,
  RuntimeSourcePublication,
  RuntimeSourceSummary,
} from './runtimeSourceContracts.js';

function fail(code: 'invalid' | 'conflict' | 'held'): never {
  throw new ManagementCommandError(code);
}
export interface RuntimeSourceIndexOptions {
  sourceAuthority?: InstalledRuntimeSourceAuthority;
  processCustody?: RegisteredProcessRootSource;
  captureFingerprintIdentity?(): CapturedHostFingerprintIdentity;
  captureOriginalFingerprintIdentity?(
    saved: StoredManagementCommand
  ): CapturedHostFingerprintIdentity;
  assertCleanupWriter?(): void;
  prepareNativeCheck?(
    seed: ProviderManagementProfile,
    candidate: RuntimeSourceCandidate,
    assertCurrent: () => void
  ): Readonly<{
    result: Promise<PreparedRuntimeSourceNativeCheck>;
    settlement: Promise<Readonly<{ confirmed: boolean }>>;
  }>;
  createNativeCheck?(
    seed: ProviderManagementProfile,
    candidate: RuntimeSourceCandidate,
    isCurrent: () => boolean
  ): RuntimeSourceNativeCheck;
}
export interface RuntimeSourcePublicationPorts {
  profile: TeamHostProfile;
  commands: ManagementCommandStore;
  checks: Iterable<RuntimeSourceCustody>;
  retainedSeed(record: RuntimeSourceRecord): ProviderManagementProfile;
  preparation: RuntimeSourcePreparation;
  identity(descriptor?: SecretFingerprintKdf): CapturedHostFingerprintIdentity;
  seedCurrent(grant: RuntimeSourceGrant, seed: ProviderManagementProfile, identity: CapturedHostFingerprintIdentity): () => void;
  options: RuntimeSourceIndexOptions;
  readonly sealed: boolean;
  assertWriter(): void;
  assertOriginalGrant(requested: RuntimeSourceGrant, original: RuntimeSourceGrant): void;
  familyOriginals(
    grant: RuntimeSourceGrant
  ): ReturnType<
    typeof import('./verifyRuntimeSourceCandidate.js').readRuntimeSourceFamilyOriginals
  >;
  bindGrant(grant: RuntimeSourceGrant, commandId?: string): RuntimeSourceGrant;
  custody(grant: RuntimeSourceGrant, commandId: string): RuntimeSourceCustody;
  operation<T>(entry: RuntimeSourceCustody, run: () => Promise<T>): Promise<T>;
  assertOriginal(entry: RuntimeSourceCustody, cleanup?: boolean): void;
  seed(grant: RuntimeSourceGrant, retained?: boolean): ProviderManagementProfile;
  seedRevision(grant: RuntimeSourceGrant, seed: ProviderManagementProfile): string;
  read(cleanup?: boolean): ReturnType<FileRuntimeSourceIndex['read']>;
  currentPrepared(raw: unknown, commandId?: string): RuntimeSourceSummary;
  lookupPrepared(raw: unknown, entry: RuntimeSourceCustody): RuntimeSourcePublication | null;
  publicationSnapshot(
    saved: StoredRuntimeSourceCommand,
    grant: RuntimeSourceGrant
  ): PublishRuntimeSource;
  publish(
    raw: unknown,
    admit: (profile: ProviderManagementProfile) => void
  ): Promise<RuntimeSourcePublication>;
  assertSourceReleased(sourceId: string, commandId: string): void;
  managementProfile(
    record: RuntimeSourceRecord,
    seed?: ProviderManagementProfile
  ): ProviderManagementProfile;
  writeReceipt(
    entry: RuntimeSourceCustody,
    receipt: StoredRuntimeSourceCommand,
    cleanup?: boolean
  ): void;
  writeIndex(
    entry: RuntimeSourceCustody,
    record: RuntimeSourceRecord,
    initialRevision: string
  ): void;
  summary(
    grant: RuntimeSourceGrant,
    seed: ProviderManagementProfile,
    record?: RuntimeSourceRecord
  ): RuntimeSourceSummary;
  transitions(entry: RuntimeSourceCustody): {
    assertCurrent(cleanup?: boolean): void;
    write(next: StoredRuntimeSourceCommand, cleanup?: boolean): void;
  };
}

import { z } from 'zod';
import { ManagementCommandError } from '../management/commandRecords.js';
import { RuntimeSourceAdmissionError } from './runtimeSourceQualification.js';
import { OpenCodeConfigurationError } from '../adapters/providers/OpenCodeConfigurationSource.js';
import type { HostMethod } from '../index.js';
import type { JsonValue } from '../contracts.js';
import type { RuntimeSourceIndex } from './RuntimeSourceIndex.js';
import type { ProviderManagementCoordinator } from './ProviderManagementCoordinator.js';

/** Private Main-to-Host admission only. These names are absent from renderer and model-tool allowlists. */
export function createRuntimeSourceMethods(
  sources: RuntimeSourceIndex | undefined,
  management: ProviderManagementCoordinator | undefined,
  assertCurrent: () => void
): Record<string, HostMethod> {
  if (!sources || !management) return {};
  const actions: Record<string, (raw: unknown) => unknown> = {
    current: (raw) => sources.current(raw),
    retained: (raw) => sources.retained(raw),
    lookup: (raw) => sources.lookup(raw),
    'management-original': (raw) =>
      sources.managementOriginal(raw, (saved) => management.oauth.assertCompletedOriginal(saved)),
    publish: (raw) =>
      sources.publish(raw, (profile) => management.admitRuntimeSourceProfile(profile)),
    recover: (raw) =>
      sources.recover(raw, (profile) => management.admitRuntimeSourceProfile(profile)),
    refreshConfiguration: (raw) =>
      sources.refreshConfiguration(raw, (profile) => management.admitRuntimeSourceProfile(profile)),
  };
  return Object.fromEntries(
    Object.entries(actions).map(([name, action]) => [
      `runtime.source.${name}`,
      {
        lane: ['publish', 'recover', 'refreshConfiguration'].includes(name) ? 'work' : 'control',
        async handle(raw: unknown): Promise<JsonValue> {
          try {
            assertCurrent();
            return { ok: true, value: JSON.parse(JSON.stringify(await action(raw))) as JsonValue };
          } catch (error) {
            return {
              ok: false,
              ...(error instanceof RuntimeSourceAdmissionError ||
              error instanceof OpenCodeConfigurationError
                ? { reason: error.reason }
                : {}),
              code:
                error instanceof ManagementCommandError
                  ? error.code
                  : error instanceof z.ZodError
                    ? 'invalid'
                    : 'held',
            };
          }
        },
      },
    ])
  );
}
/** One completed OAuth original selects one published source; no material preparation occurs here. */
export function readRuntimeSourceManagementOriginal(
  state: RuntimeSourcePublicationPorts,
  raw: unknown,
  assertCompleted: (saved: StoredOAuthCommand) => void
) {
  const request = runtimeSourceManagementOriginalRequestSchema.parse(raw);
  state.assertWriter();
  const grant = request.grant,
    owner = state.profile.owner;
  if (
    grant.ownerId !== owner.ownerId ||
    grant.ownerRevision !== owner.revision ||
    grant.teamScopes.some(
      (scope) =>
        !state.profile.teams.some(
          (team) =>
            team.scope.teamId === scope.teamId &&
            team.scope.projectId === scope.projectId &&
            team.scope.workspaceId === scope.workspaceId
        )
    )
  )
    fail('conflict');
  const parsed = storedOAuthCommandSchema.safeParse(state.commands.read(request.operationId));
  if (!parsed.success) return fail('held');
  const oauth = parsed.data;
  if (
    oauth.commandId !== request.operationId ||
    oauth.phase !== 'completed' ||
    oauth.resourceHeld ||
    oauth.profileId !== oauth.configRevision ||
    !/^runtime-source:[a-f0-9]{64}$/.test(oauth.profileId)
  )
    fail('held');
  assertCompleted(oauth);
  const index = state.read(),
    revision = oauth.profileId.slice('runtime-source:'.length);
  const matches = index.records.filter((record) => record.revision === revision);
  if (matches.length !== 1) return fail('held');
  const record = matches[0]!;
  const receipt = state.commands.read(record.commandId);
  if (
    !receipt ||
    receipt.kind !== 'runtime.source' ||
    receipt.phase !== 'published' ||
    receipt.resourceHeld ||
    receipt.revision !== record.revision
  )
    return fail('held');
  if (receipt.publicationJson) readStoredRuntimeSourcePublication(receipt, record);
  else if (receipt.selectionFingerprintKdf || Object.hasOwn(receipt, 'sourceIdentity'))
    fail('held');
  const compared =
    'sourceAuthority' in grant && !('sourceAuthority' in record.grant)
      ? (() => {
          const { sourceAuthority: _authority, ...rest } = grant;
          return { ...rest, targetId: record.grant.targetId };
        })()
      : grant;
  if (!sameRuntimeSourceGrantAuthority(compared, record.grant)) fail('conflict');
  state.assertOriginalGrant(grant, record.grant);
  const marked = oauth.selectionFingerprintKdf
    ? oauth
    : receipt.selectionFingerprintKdf
      ? receipt
      : undefined;
  const header = marked
    ? (state.options.captureOriginalFingerprintIdentity?.(marked) ?? fail('held'))
    : undefined;
  if (header) {
    header.assertCurrent();
    if (
      header.value.ownerId !== owner.ownerId ||
      header.value.profileId !== owner.profileId ||
      [oauth, receipt].some(
        (saved) =>
          saved.selectionFingerprintKdf !== undefined &&
          !isDeepStrictEqual(saved.selectionFingerprintKdf, header.value.fingerprintKdf)
      )
    )
      fail('held');
  }
  const result = runtimeSourceManagementOriginalResponseSchema.parse({
    operationId: oauth.commandId,
    sourceId: record.grant.targetId,
    revision: record.revision,
    commandId: record.commandId,
    profileId: oauth.profileId,
    configRevision: oauth.configRevision,
  });
  state.assertWriter();
  assertCompleted(oauth);
  if (
    !isDeepStrictEqual(state.commands.read(oauth.commandId), oauth) ||
    !isDeepStrictEqual(state.commands.read(receipt.commandId), receipt) ||
    !isDeepStrictEqual(state.read(), index)
  )
    fail('held');
  state.assertOriginalGrant(grant, record.grant);
  header?.assertCurrent();
  assertCompleted(oauth);
  return result;
}

/** Exact completed replay returns metadata only, without re-admission or material preparation. */
function completedRuntimeSourceReplay(
  state: RuntimeSourcePublicationPorts,
  requested: PublishRuntimeSource,
  entry: RuntimeSourceCustody
): RuntimeSourcePublication | undefined {
  const saved = entry.receipt,
    record = entry.record;
  if (!('sourceAuthority' in requested.grant) || saved?.phase !== 'published') return;
  state.assertOriginal(entry);
  if (!record || saved.resourceHeld) return fail('held');
  if (saved.publicationJson) readStoredRuntimeSourcePublication(saved, record);
  else if ('sourceIdentity' in saved || 'sourceIdentity' in record) fail('held');
  const original = {
    grant: record.grant,
    commandId: saved.commandId,
    expectedRevision: saved.expectedRevision,
    candidate: record.candidate,
    ...(record.intent ? { intent: record.intent } : {}),
  };
  state.assertOriginalGrant(requested.grant, original.grant);
  if (!isDeepStrictEqual({ ...requested, grant: original.grant }, original)) fail('conflict');
  const result = state.lookupPrepared({ grant: entry.grant, commandId: saved.commandId }, entry);
  state.assertOriginal(entry);
  if (result?.phase !== 'published') return fail('held');
  return result;
}

export async function publishRuntimeSourceCandidate(
  state: RuntimeSourcePublicationPorts,
  requested: PublishRuntimeSource,
  admit: (profile: ProviderManagementProfile) => void,
  entry: RuntimeSourceCustody
): Promise<RuntimeSourcePublication> {
  state.assertOriginal(entry);
  const completed = completedRuntimeSourceReplay(state, requested, entry);
  if (completed) return completed;
  await prepareRuntimeSourcePredecessor(state, requested, entry);
  await state.preparation.prepare(requested.grant, requested.commandId, true, () =>
    state.assertOriginal(entry)
  );
  state.assertOriginal(entry);
  const seed = state.seed(requested.grant);
  if (
    !entry.record &&
    state.currentPrepared({ grant: entry.grant }, requested.commandId).revision !==
      requested.expectedRevision
  )
    fail('conflict');
  const {
    input,
    fingerprint,
    record,
    assertCurrent: assertMaterial,
  } = await prepareRuntimeSourcePublicationIdentity(state, requested, seed, entry);
  state.assertOriginal(entry);
  const prior = state.commands.read(input.commandId);
  if (prior) {
    if (prior.kind !== 'runtime.source' || prior.fingerprint !== fingerprint) fail('conflict');
    if (prior.phase === 'held' && prior.resourceHeld)
      await settleRuntimeSourceCleanup(entry, seed, input.candidate, state.transitions(entry));
    const known = state.lookupPrepared({ grant: entry.grant, commandId: input.commandId }, entry);
    if (
      known?.phase === 'published' ||
      (known?.phase === 'held' && !entry.record) ||
      (prior.phase === 'verifying' && !entry.check)
    )
      return known ?? fail('held');
  }
  assertRuntimeSourceQualification(seed, input.candidate);
  if (
    (input.intent === 'configuration' &&
      !input.candidate.openCodeConfiguration &&
      !input.candidate.openCodePreferences) ||
    (input.candidate.openCodeConfiguration &&
      input.candidate.openCodeConfiguration.scope !==
        (input.grant.projectPath === null ? 'global' : 'project'))
  )
    fail('invalid');
  state.assertSourceReleased(input.grant.targetId, input.commandId);
  // Reject an unrepresentable selected default before reserving its publication command.
  const managementProfile = state.managementProfile(record, seed);
  if (
    input.candidate.nativeCli &&
    !entry.record &&
    prior?.phase !== 'verified' &&
    state.options.prepareNativeCheck
  ) {
    if (!entry.nativePreparation) {
      const flight = state.options.prepareNativeCheck(seed, input.candidate, () =>
        state.assertOriginal(entry)
      );
      const [prepared, settled] = await Promise.allSettled([flight.result, flight.settlement]);
      if (settled.status !== 'fulfilled' || settled.value.confirmed !== true) fail('held');
      if (prepared.status !== 'fulfilled') throw prepared.reason;
      state.assertOriginal(entry);
      prepared.value.assertCurrent();
      entry.nativePreparation = prepared.value;
    }
    entry.nativePreparation.assertCurrent();
    state.assertOriginal(entry);
  }
  assertMaterial();
  const receipt: StoredRuntimeSourceCommand =
    prior ??
    storedRuntimeSourceCommandSchema.parse({
      schemaVersion: 1,
      kind: 'runtime.source',
      commandId: input.commandId,
      profileId: seed.profileId,
      configRevision: seed.configRevision,
      providerId: seed.provider,
      fingerprint,
      selectionDigest: state.preparation.current(seed, input.grant).selectionDigest(input.grant),
      selectionFingerprintKdf: state.preparation.current(seed, input.grant).fingerprintKdf,
      ...('sourceIdentity' in input ? { sourceIdentity: input.sourceIdentity } : {}),
      resourceId: input.grant.targetId,
      resourceHeld: false,
      sourceId: input.grant.targetId,
      revision: record.revision,
      expectedRevision: input.expectedRevision,
      publicationJson: JSON.stringify(input),
      phase: 'prepared',
    });
  if (!prior) state.writeReceipt(entry, receipt);
  else {
    const saved = state.commands.read(input.commandId);
    if (!saved || saved.kind !== 'runtime.source') fail('held');
  }
  return qualifyRuntimeSourcePublication(
    entry,
    seed,
    input.candidate,
    {
      ...state.transitions(entry),
      assertCurrent: (cleanup = false) => {
        state.assertOriginal(entry, cleanup);
        if (!cleanup) assertMaterial();
      },
      assertReleased: () => state.assertSourceReleased(input.grant.targetId, input.commandId),
      create: (current) => {
        if (state.options.prepareNativeCheck) {
          const prepared = entry.nativePreparation ?? fail('held');
          prepared.assertCurrent();
          const check = prepared.create(current);
          prepared.assertCurrent();
          return check;
        }
        return (
          state.options.createNativeCheck?.(seed, input.candidate, current) ??
          new RuntimeSourceNativeVersion(
            seed,
            input.candidate,
            current,
            state.options.processCustody
          )
        );
      },
    },
    () => {
      const known = state.lookupPrepared({ grant: entry.grant, commandId: input.commandId }, entry);
      if (known?.phase === 'published') return known;
      // No await separates original fd/path checks from the existing atomic publication.
      // Admission preserves auth/config bindings and cannot replace an admitted profile ID.
      assertMaterial();
      if ('sourceIdentity' in input) {
        if (!entry.record) state.writeIndex(entry, record, state.seedRevision(input.grant, seed));
        else if (!isDeepStrictEqual(entry.record, record)) fail('held');
        assertMaterial();
        admit(managementProfile);
        assertMaterial();
      } else {
        admit(managementProfile);
        state.writeIndex(entry, record, state.seedRevision(input.grant, seed));
      }
      const { reason: _reason, ...ack } = entry.receipt ?? fail('held');
      state.writeReceipt(entry, { ...ack, phase: 'published', resourceHeld: false });
      assertMaterial();
      return {
        commandId: input.commandId,
        phase: 'published',
        selection: state.summary(input.grant, seed, record),
      };
    }
  );
}

export async function refreshRuntimeSourceConfiguration(
  state: RuntimeSourcePublicationPorts,
  raw: unknown,
  admit: (profile: ProviderManagementProfile) => void
): Promise<RuntimeSourcePublication> {
  state.assertWriter();
  if (state.sealed) fail('held');
  const input = refreshRuntimeConfigurationInputSchema.parse(raw);
  input.grant = state.bindGrant(input.grant, input.commandId);
  const entry = state.custody(input.grant, input.commandId);
  return state.operation(entry, async () => {
    const prior = state.commands.read(input.commandId);
    const publishedOriginal =
      'sourceAuthority' in input.grant &&
      prior?.kind === 'runtime.source' &&
      prior.phase === 'published' &&
      Object.hasOwn(prior, 'sourceIdentity');
    if (!publishedOriginal)
      await state.preparation.prepare(input.grant, input.commandId, true, () =>
        state.assertOriginal(entry)
      );
    const seed = state.seed(input.grant);
    if (prior) {
      if (prior.kind !== 'runtime.source') fail('conflict');
      const original = state.publicationSnapshot(prior, input.grant);
      const previous = publishedOriginal
        ? state
            .familyOriginals(input.grant)
            .records.find((row) => row.revision === original.expectedRevision)
        : undefined;
      if (
        original.intent !== 'configuration' ||
        original.expectedRevision !== input.expectedRevision ||
        (publishedOriginal &&
          !isDeepStrictEqual(
            input.openCodePreferences ?? previous?.candidate.openCodePreferences,
            original.candidate.openCodePreferences
          ))
      )
        fail('conflict');
      if (publishedOriginal)
        return completedRuntimeSourceReplay(state, original, entry) ?? fail('held');
      return state.publish(original, admit);
    }
    if (seed.provider !== 'opencode') fail('invalid');
    if (
      state.currentPrepared({ grant: input.grant }, input.commandId).revision !==
      input.expectedRevision
    )
      fail('conflict');
    const previous =
      'sourceAuthority' in input.grant
        ? state.familyOriginals(input.grant).tail
        : state
            .read()
            .records.find(
              (record) =>
                record.grant.targetId === input.grant.targetId &&
                record.revision === input.expectedRevision
            );
    const candidate: RuntimeSourceCandidate = {
      ...(previous?.candidate ?? { sourceKind: 'captured', executable: seed.executable }),
    };
    if (input.openCodePreferences) candidate.openCodePreferences = input.openCodePreferences;
    if (seed.nativeGeneration === 'v2' && seed.embedded) {
      const captured = captureOpenCodeConfigurationSource(
        seed,
        undefined,
        () => !state.sealed,
        input.grant.projectPath === null ? 'global' : 'project'
      );
      const config = captured.read(),
        configuredModel = readOpenCodeConfiguredModel(config);
      const selectedModel =
        readOpenCodeConfiguredModel({
          model: candidate.openCodePreferences?.defaultModelId ?? undefined,
        }) ??
        configuredModel ??
        seed.nativeModel;
      if (!selectedModel) fail('invalid');
      selectOpenCodeV2ProviderConfiguration(config, selectedModel, seed.environment);
      candidate.openCodeConfiguration = captured.reference;
      delete candidate.openCodeDefault;
      if (configuredModel) candidate.openCodeDefault = configuredModel;
    } else if (seed.nativeGeneration === 'v2' || !input.openCodePreferences) fail('invalid');
    return state.publish(
      {
        grant: input.grant,
        commandId: input.commandId,
        expectedRevision: input.expectedRevision,
        intent: 'configuration',
        candidate,
      },
      admit
    );
  });
}

export function captureRuntimeSourcePublicationInput(
  state: RuntimeSourcePublicationPorts,
  raw: unknown
): PublishRuntimeSource {
  const input = runtimeSourcePublishInputSchema.parse(structuredClone(raw));
  input.grant = state.bindGrant(input.grant, input.commandId);
  if ('candidate' in input) return input;
  const seed = state.seed(input.grant),
    seedRevision = state.seedRevision(input.grant, seed);
  const previous =
    'sourceAuthority' in input.grant
      ? state
          .familyOriginals(input.grant)
          .records.find(
            (row) =>
              row.revision === input.expectedRevision &&
              row.grant.contextId === input.grant.contextId &&
              row.grant.projectPath === input.grant.projectPath
          )
      : input.expectedRevision === seedRevision
        ? undefined
        : state
            .read()
            .records.find(
              (row) =>
                row.grant.targetId === input.grant.targetId &&
                row.revision === input.expectedRevision
            );
  if (
    (!previous && input.expectedRevision !== seedRevision) ||
    (previous &&
      !('sourceAuthority' in input.grant) &&
      runtimeDigest(previous.grant) !== runtimeDigest(input.grant))
  )
    fail('conflict');
  return assembleRuntimeSourcePublication(input, seed, previous);
}

export async function recoverRuntimeSourcePublication(
  state: RuntimeSourcePublicationPorts,
  raw: unknown,
  admit: (profile: ProviderManagementProfile) => void
): Promise<RuntimeSourcePublication | null> {
  state.assertWriter();
  if (state.sealed) fail('held');
  const { grant: requested } = runtimeSourceInputReadSchema.parse(raw);
  const grant = state.bindGrant(requested);
  if ('sourceAuthority' in grant) {
    const frame = state.familyOriginals(grant);
    const unfinished = frame.commands.filter(
      (row) =>
        row.receipt.phase !== 'published' &&
        (row.record !== undefined || row.receipt.phase !== 'held' || row.receipt.resourceHeld)
    );
    if (unfinished.length === 0) {
      frame.assertReleased();
      return null;
    }
    if (unfinished.length !== 1) return fail('held');
    const selected = unfinished[0]!;
    state.assertOriginalGrant(grant, selected.grant);
    frame.assertReleased(selected.receipt.commandId);
    const entry = state.custody(grant, selected.receipt.commandId);
    return state.operation(entry, async () => {
      state.assertOriginal(entry);
      if ((selected.receipt.phase === 'verifying' || selected.receipt.resourceHeld) && !entry.check)
        return { commandId: entry.commandId, phase: 'held', reason: 'native-outcome-unknown' };
      await state.preparation.prepare(grant, entry.commandId, true, () =>
        state.assertOriginal(entry)
      );
      state.assertOriginal(entry);
      const input = state.publicationSnapshot(entry.receipt ?? fail('held'), grant);
      return state.publish(input, admit);
    });
  }
  state.seed(grant);
  const unfinished = [...state.commands.list()].filter(
    (row): row is StoredRuntimeSourceCommand =>
      row.kind === 'runtime.source' &&
      row.sourceId === grant.targetId &&
      row.phase !== 'published' &&
      (row.phase !== 'held' || row.resourceHeld)
  );
  if (!unfinished.length) return null;
  if (unfinished.length !== 1) return fail('held');
  const saved = unfinished[0]!;
  const entry = state.custody(grant, saved.commandId);
  return state.operation(entry, async () => {
    await state.preparation.prepare(grant, saved.commandId, false, () =>
      state.assertOriginal(entry)
    );
    state.assertOriginal(entry);
    const input = state.publicationSnapshot(entry.receipt ?? fail('held'), grant);
    return state.publish(input, admit);
  });
}

export function readRuntimeSourcePublicationSnapshot(
  state: RuntimeSourcePublicationPorts,
  saved: StoredRuntimeSourceCommand,
  grant: RuntimeSourceGrant
): PublishRuntimeSource {
  // This snapshot is request data for the same owner's later selected qualification.
  const input = Object.hasOwn(saved, 'sourceIdentity')
    ? readStoredRuntimeSourcePublication(saved)
    : readOriginalRuntimeSourcePublication(saved, (value) => state.seed(value), state.preparation.proofs,
        undefined, saved.selectionFingerprintKdf === undefined ? undefined
          : state.seedCurrent(grant, state.seed(grant), state.identity(saved.selectionFingerprintKdf)));
  state.assertOriginalGrant(grant, input.grant);
  if (Object.hasOwn(saved, 'sourceIdentity')) {
    const {
      sourceIdentity: _identity,
      predecessor: _predecessor,
      ...request
    } = protectedRuntimeSourceInputSchema.parse(input);
    return { ...request, grant };
  }
  return { ...input, grant };
}

/** Keep old fingerprints intact; only an equal authority set may reuse their original grant. */
/** Historical current projection, after the original selected seed was prepared. */
export function readLegacyRuntimeSourceCurrent(
  state: RuntimeSourcePublicationPorts,
  grant: RuntimeSourceGrant
): RuntimeSourceSummary {
  const seed = state.seed(grant),
    index = state.read();
  const pointer = index.current.find((row) => row.sourceId === grant.targetId);
  const record = pointer
    ? index.records.find((row) => row.revision === pointer.revision)!
    : undefined;
  if (record && runtimeDigest(record.grant) !== runtimeDigest(grant)) fail('conflict');
  if (record) state.retainedSeed(record);
  const summary = state.summary(grant, seed, record);
  if (seed.provider === 'opencode' && seed.nativeGeneration === 'v2' && seed.embedded) {
    const reference = record?.candidate.openCodeConfiguration ?? seed.embedded.configurationSource;
    try {
      const current = captureOpenCodeConfigurationSource(
        seed,
        reference,
        () => !state.sealed,
        grant.projectPath === null ? 'global' : 'project'
      );
      summary.configurationCurrent = reference !== undefined && current.isCurrent();
    } catch {
      summary.configurationCurrent = false;
    }
  }
  return summary;
}

/** Exact historical lookup, including its legacy acknowledgement behavior. */
export function readLegacyRuntimeSourceLookup(
  state: RuntimeSourcePublicationPorts,
  grant: RuntimeSourceGrant,
  commandId: string,
  entry: RuntimeSourceCustody
): RuntimeSourcePublication | null {
  const seed = state.seed(grant), saved = state.commands.read(commandId);
  if (!saved) return null;
  if (
    saved.kind !== 'runtime.source' ||
    saved.sourceId !== grant.targetId ||
    saved.selectionDigest !==
      originalRuntimeSourceSelectionDigest(saved, grant, seed, state.preparation.proofs,
        saved.selectionFingerprintKdf === undefined ? undefined
          : state.seedCurrent(grant, seed, state.identity(saved.selectionFingerprintKdf)))
  )
    fail('conflict');
  const record = state.read().records.find((row) => row.commandId === commandId);
  if (!record) {
    if (saved.phase === 'published') fail('held');
    if (saved.phase === 'verifying' && !entry.check)
      return { commandId, phase: 'held', reason: 'native-outcome-unknown' };
    return { commandId, phase: saved.phase, ...(saved.reason ? { reason: saved.reason } : {}) };
  }
  if (record.revision !== saved.revision || runtimeDigest(record.grant) !== runtimeDigest(grant))
    fail('held');
  state.retainedSeed(record);
  if (saved.phase !== 'published')
    state.writeReceipt(entry, { ...saved, phase: 'published', resourceHeld: false });
  return { commandId, phase: 'published', selection: state.summary(grant, seed, record) };
}

/** Historical retained summary list; no grant or proof is reconstructed here. */
export function readLegacyRuntimeSourceRetained(
  state: RuntimeSourcePublicationPorts,
  grant: RuntimeSourceGrant
): RuntimeSourceSummary[] {
  const seed = state.seed(grant);
  const records = state.read().records.filter((row) => row.grant.targetId === grant.targetId);
  if (records.some((row) => runtimeDigest(row.grant) !== runtimeDigest(grant))) fail('conflict');
  for (const record of records) state.retainedSeed(record);
  return [
    state.summary(grant, seed),
    ...records.map((record) => state.summary(grant, seed, record)),
  ];
}
