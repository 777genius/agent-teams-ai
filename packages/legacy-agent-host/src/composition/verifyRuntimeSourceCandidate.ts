import { observeManagementNamespace } from '../management/readLegacyManagementTarget.js';
import { captureOpenCodeManagementCoordinates } from './captureOpenCodeManagementCoordinates.js';
import { captureRuntimeSourceStructuralHistory } from './runtimeSourceGrantAuthority.js';
import { managementValuesEqual } from '../management/identity.js';
import { runtimeDigest } from '../runtime/identity.js';
import {
  RuntimeSourceUnavailable,
  selectRuntimeSourceSeed,
  readStoredRuntimeSourcePublication,
  originalRuntimeSourceSelectionDigest,
  runtimeSourceNativeIdentityMatches,
} from './runtimeSourceGrantAuthority.js';
import type {
  FileRuntimeSourceIndex,
  RuntimeSourceRecord,
} from '../adapters/profile/FileRuntimeSourceIndex.js';
import type {
  ManagementCommandStore,
  StoredRuntimeSourceCommand,
} from '../management/commandRecords.js';
import { verificationInterval } from '../adapters/fs/verificationPass.js';
import type { CapturedHostFingerprintIdentity } from '../adapters/profile/FileHostFingerprintIdentity.js';
import type { PreparedRuntimeSourceSeeds } from './PreparedRuntimeSourceSeed.js';
import type { RuntimeSourceGrant } from './runtimeSourceContracts.js';
import type { TeamHostProfile } from './teamHostProfile.js';
import type { InstalledRuntimeSourceAuthority } from './readProfile.js';
import type { SecretFingerprintKdf } from '../management/secretFingerprint.js';
import type { RuntimeSourceInstallationView } from './runtimeSourceGrantAuthority.js';
import { protectedRuntimeSourceInputSchema } from './runtimeSourceContracts.js';
import { isDeepStrictEqual } from 'node:util';

type Index = ReturnType<FileRuntimeSourceIndex['read']>;
function held(): never {
  throw new ManagementCommandError('held');
}

export {
  captureRuntimeSourceGrantAuthority,
  assertRuntimeSourceOriginalGrant,
  captureRuntimeSourceFamily,
} from './runtimeSourceGrantAuthority.js';
import {
  captureRuntimeSourceFamily,
  assertRuntimeSourceOriginalGrant,
} from './runtimeSourceGrantAuthority.js';
import type { RuntimeSourceCustody } from '../adapters/providers/RuntimeSourceNativeVersion.js';
import type { RuntimeSourcePublicationPorts } from './createRuntimeSourceMethods.js';
import type { RuntimeSourceSummary, RuntimeSourcePublication } from './runtimeSourceContracts.js';
import { emptyRuntimeSourceRevision } from './runtimeSourceContracts.js';

/** Structural family inventory. It never derives material or treats an index row as an ACK. */
export function readRuntimeSourceFamilyOriginals(options: {
  profile: TeamHostProfile;
  grant: RuntimeSourceGrant;
  commands: ManagementCommandStore;
  index: ReturnType<FileRuntimeSourceIndex['read']>;
  checks: Iterable<RuntimeSourceCustody>;
  readAuthority(): RuntimeSourceInstallationView;
}) {
  const family = captureRuntimeSourceFamily(options.profile, options.grant, options.readAuthority);
  const records = options.index.records.filter((record) => family.includes(record.grant));
  const commands: {
    receipt: StoredRuntimeSourceCommand;
    grant: RuntimeSourceGrant;
    record: RuntimeSourceRecord | undefined;
  }[] = [];
  for (const receipt of options.commands.list()) {
    if (receipt.kind !== 'runtime.source') continue;
    const record = options.index.records.find((row) => row.commandId === receipt.commandId);
    const grant = receipt.publicationJson
      ? readStoredRuntimeSourcePublication(receipt, record).grant
      : (record?.grant ?? held());
    if (family.includes(grant)) commands.push({ receipt, grant, record });
  }
  const tails = options.index.current.flatMap((pointer) => {
    const record = records.find((row) => row.revision === pointer.revision);
    if (
      !record ||
      record.grant.contextId !== options.grant.contextId ||
      record.grant.projectPath !== options.grant.projectPath
    )
      return [];
    if (!('sourceAuthority' in record.grant))
      assertRuntimeSourceOriginalGrant(
        options.profile,
        options.grant,
        record.grant,
        options.readAuthority
      );
    else if (record.grant.targetId !== options.grant.targetId) held();
    return [record];
  });
  if (tails.length > 1) held();
  const assertReleased = (exceptCommandId?: string) => {
    family.assertCurrent();
    for (const row of commands)
      if (
        row.receipt.commandId !== exceptCommandId &&
        (row.receipt.resourceHeld ||
          (row.record && row.receipt.phase !== 'published') ||
          ['prepared', 'verifying', 'verified'].includes(row.receipt.phase))
      )
        held();
    for (const entry of options.checks) {
      if (entry.commandId === exceptCommandId || !family.includes(entry.grant)) continue;
      if (
        entry.originalLost ||
        entry.operations.size > 0 ||
        (entry.check && entry.clean !== true) ||
        entry.receipt?.resourceHeld ||
        (entry.record && entry.receipt?.phase !== 'published')
      )
        held();
    }
    family.assertCurrent();
  };
  verificationInterval(); // The inventory's closing check observes the authority itself.
  family.assertCurrent();
  return { family, records, commands, tail: tails[0], assertReleased };
}

export function observeSourceReceipt(
  state: RuntimeSourcePublicationPorts,
  receipt: StoredRuntimeSourceCommand,
  record?: RuntimeSourceRecord
) {
  if (receipt.publicationJson) readStoredRuntimeSourcePublication(receipt, record);
  let header: CapturedHostFingerprintIdentity | undefined;
  try {
    header =
      receipt.selectionFingerprintKdf === undefined
        ? undefined
        : (state.options.captureOriginalFingerprintIdentity?.(receipt) ?? held());
  } catch {
    held();
  }
  const assertCurrent = () => {
    state.assertWriter();
    header?.assertCurrent();
    if (
      !managementValuesEqual(state.commands.read(receipt.commandId) ?? null, receipt) ||
      (record &&
        !managementValuesEqual(
          state.read().records.find((row) => row.commandId === record.commandId) ?? null,
          record
        )) ||
      (header &&
        !managementValuesEqual(header.value.fingerprintKdf, receipt.selectionFingerprintKdf))
    )
      held();
    state.assertWriter();
  };
  assertCurrent();
  return assertCurrent;
}

/** Pure legacy selection; preparation/custody and settlement remain in their existing owner. */
export function readUnfinishedRuntimeSource(commands: ManagementCommandStore, grant: RuntimeSourceGrant) {
  const rows = [...commands.list()].filter((row): row is StoredRuntimeSourceCommand =>
    row.kind === 'runtime.source' && row.sourceId === grant.targetId &&
    row.phase !== 'published' && (row.phase !== 'held' || row.resourceHeld));
  if (rows.length > 1) held();
  return rows[0];
}

function sourceMetadataSummary(
  state: RuntimeSourcePublicationPorts,
  grant: RuntimeSourceGrant,
  record?: RuntimeSourceRecord
): RuntimeSourceSummary {
  const seed = state.seed(grant);
  const summary = state.summary(record?.grant ?? grant, seed, record);
  if (record && 'sourceIdentity' in record) {
    summary.nativeGeneration = record.sourceIdentity.seedMetadata.nativeGeneration;
    if (record.sourceIdentity.seedMetadata.engineVersion === null) delete summary.engineVersion;
    else summary.engineVersion = record.sourceIdentity.seedMetadata.engineVersion;
  }
  return summary;
}

/** Original metadata is captured before selected configuration verification; it issues no effect authority. */
export function captureCurrentRuntimeSourceMetadata(
  state: RuntimeSourcePublicationPorts,
  grant: RuntimeSourceGrant,
  commandId?: string
) {
  state.assertWriter();
  const frame = state.familyOriginals(grant);
  frame.assertReleased(commandId);
  const record = frame.tail;
  let assertReceipt: (() => void) | undefined;
  if (record) {
    const receipt = state.commands.read(record.commandId);
    if (
      !receipt ||
      receipt.kind !== 'runtime.source' ||
      receipt.phase !== 'published' ||
      receipt.resourceHeld
    )
      return held();
    const entry = state.custody(grant, record.commandId);
    state.assertOriginal(entry);
    assertReceipt = observeSourceReceipt(state, receipt, record);
  }
  const seed = state.seed(grant);
  const summary = record
    ? sourceMetadataSummary(state, grant, record)
    : {
        ...state.summary(grant, seed),
        revision: emptyRuntimeSourceRevision(grant.targetId),
      };
  const assertCurrent = () => {
    state.assertWriter();
    assertReceipt?.();
    const next = state.familyOriginals(grant);
    next.assertReleased(commandId);
    if (!isDeepStrictEqual(next.records, frame.records) ||
        !isDeepStrictEqual(next.commands, frame.commands) ||
        !isDeepStrictEqual(next.tail, frame.tail) ||
        !isDeepStrictEqual(state.seed(grant), seed)) held();
    frame.family.assertCurrent();
    state.assertWriter();
  };
  assertCurrent();
  return { summary, seed, record, assertCurrent };
}

/** Internal revision reads remain synchronous; protected configuration is verified by public current(). */
export function readCurrentRuntimeSourceMetadata(
  state: RuntimeSourcePublicationPorts,
  grant: RuntimeSourceGrant,
  commandId?: string
): RuntimeSourceSummary {
  const { summary, seed, record, assertCurrent } = captureCurrentRuntimeSourceMetadata(state, grant, commandId);
  if (seed.provider === 'opencode' && seed.nativeGeneration === 'v2' && seed.embedded) {
    const reference = record?.candidate.openCodeConfiguration ?? seed.embedded.configurationSource;
    if (reference && 'version' in reference) return summary;
    try {
      const source = captureOpenCodeConfigurationSource(
        seed,
        reference,
        () => !state.sealed,
        grant.projectPath === null ? 'global' : 'project'
      );
      summary.configurationCurrent = reference !== undefined && source.isCurrent();
    } catch {
      summary.configurationCurrent = false;
    }
  }
  assertCurrent();
  return summary;
}

/** This lookup reports the actual original phase, including indexed but unacknowledged state. */
export function lookupRuntimeSourceMetadata(
  state: RuntimeSourcePublicationPorts,
  grant: RuntimeSourceGrant,
  entry: RuntimeSourceCustody
): RuntimeSourcePublication | null {
  state.assertOriginal(entry);
  const receipt = entry.receipt;
  if (!receipt) return null;
  const record = entry.record;
  const original = receipt.publicationJson
    ? readStoredRuntimeSourcePublication(receipt, record).grant
    : (record?.grant ?? held());
  state.assertOriginalGrant(grant, original);
  const assertReceipt = observeSourceReceipt(state, receipt, record);
  if (receipt.phase === 'published' && (!record || receipt.resourceHeld)) held();
  const result: RuntimeSourcePublication =
    receipt.phase === 'published' && record
      ? {
          commandId: receipt.commandId,
          phase: 'published',
          selection: sourceMetadataSummary(state, grant, record),
        }
      : receipt.phase === 'verifying' && !entry.check
        ? { commandId: receipt.commandId, phase: 'held', reason: 'native-outcome-unknown' }
        : {
            commandId: receipt.commandId,
            phase: receipt.phase,
            ...(receipt.reason ? { reason: receipt.reason } : {}),
          };
  assertReceipt();
  state.assertOriginal(entry);
  return result;
}

export interface RuntimeSourcePreparationOptions {
  profile: TeamHostProfile;
  sourceAuthority?: InstalledRuntimeSourceAuthority;
  originalProfile: TeamHostProfile;
  commands: ManagementCommandStore;
  read(): Index;
  readOriginal(): Index;
  /** Identity of the index and every receipt file now, or undefined when it cannot be proven cheaply. */
  stateSignature?(): string | undefined;
  validatePublication(saved: StoredRuntimeSourceCommand): void;
  assertCurrent(): void;
  assertOriginal(): void;
  captureFingerprintIdentity?(): CapturedHostFingerprintIdentity;
  captureOriginalFingerprintIdentity?(
    saved: StoredRuntimeSourceCommand
  ): CapturedHostFingerprintIdentity;
}
export interface RuntimeSourceMaterialPreparation {
  options: RuntimeSourcePreparationOptions;
  proofs: PreparedRuntimeSourceSeeds;
  assertCurrent(): void;
  assertOriginal(): void;
  initializeMetadata(): unknown;
  prepareOriginal(
    grant: RuntimeSourceGrant,
    seed: ProviderManagementProfile,
    receipt: StoredRuntimeSourceCommand,
    record?: RuntimeSourceRecord,
    assertCommandOriginal?: () => void
  ): Promise<void>;
  identity(descriptor?: SecretFingerprintKdf): CapturedHostFingerprintIdentity;
  seedCurrent(
    grant: RuntimeSourceGrant,
    seed: ProviderManagementProfile,
    identity: CapturedHostFingerprintIdentity
  ): () => void;
  receipt(commandId: string): StoredRuntimeSourceCommand;
  unfinished(grant: RuntimeSourceGrant): StoredRuntimeSourceCommand | undefined;
}

import { captureOpenCodeConfigurationSource } from '../adapters/providers/OpenCodeConfigurationSource.js';
import { ManagementCommandError } from '../management/commandRecords.js';
import type { ProviderManagementProfile } from '../management/profile.js';

export {
  assertRuntimeSourceQualification,
  verifyRuntimeSourceCandidate,
  verifyRuntimeSourceExecutable,
} from './runtimeSourceQualification.js';
import { assertRuntimeSourceQualification } from './runtimeSourceQualification.js';

export async function prepareRuntimeSourceSelection(
  state: RuntimeSourceMaterialPreparation,
  grant: RuntimeSourceGrant,
  commandId: string | undefined,
  publication: boolean,
  assertCommandOriginal?: () => void
): Promise<void> {
  const current = () => {
    state.assertCurrent();
    assertCommandOriginal?.();
    state.assertCurrent();
  };
  current();
  state.initializeMetadata();
  current();
  const originalGrant = structuredClone(grant);
  const seed = selectRuntimeSourceSeed(state.options.profile, originalGrant);
  const records = state.options
    .read()
    .records.filter((row) => row.grant.targetId === originalGrant.targetId);
  const rawSaved = commandId === undefined ? undefined : state.options.commands.read(commandId);
  const saved =
    rawSaved === undefined ? undefined : rawSaved.kind === 'runtime.source' ? rawSaved : held();
  if ('sourceAuthority' in originalGrant && publication) {
    const identity = state.identity(saved?.selectionFingerprintKdf);
    const stable = state.seedCurrent(originalGrant, seed, identity);
    await state.proofs.prepare(seed, identity.value.fingerprintKdf, stable, current);
    current();
    stable();
    if (!managementValuesEqual(grant, originalGrant)) held();
    return;
  }
  if (saved)
    await state.prepareOriginal(
      originalGrant,
      seed,
      saved,
      records.find((record) => record.commandId === saved.commandId),
      assertCommandOriginal
    );
  for (const record of records) {
    current();
    await state.prepareOriginal(
      originalGrant,
      seed,
      state.receipt(record.commandId),
      record,
      record.commandId === commandId ? assertCommandOriginal : undefined
    );
  }
  current();
  const unfinished = state.unfinished(originalGrant);
  if (!records.length && unfinished && unfinished.commandId !== saved?.commandId)
    await state.prepareOriginal(originalGrant, seed, unfinished);
  if ((publication && !saved) || (!records.length && !unfinished && !saved)) {
    const identity = state.identity();
    await state.proofs.prepare(
      seed,
      identity.value.fingerprintKdf,
      state.seedCurrent(originalGrant, seed, identity),
      () => {
        current();
        if (!managementValuesEqual(grant, originalGrant)) held();
      }
    );
  }
  current();
  if (
    !managementValuesEqual(grant, originalGrant) ||
    !managementValuesEqual(selectRuntimeSourceSeed(state.options.profile, originalGrant), seed) ||
    !managementValuesEqual(
      state.options
        .read()
        .records.filter(
          (row) =>
            row.grant.targetId === originalGrant.targetId &&
            (!assertCommandOriginal || row.commandId !== commandId)
        ),
      records.filter((row) => !assertCommandOriginal || row.commandId !== commandId)
    ) ||
    (!assertCommandOriginal &&
      !managementValuesEqual(
        commandId === undefined ? null : (state.options.commands.read(commandId) ?? null),
        saved ?? null
      ))
  )
    held();
}

export async function prepareOriginalRuntimeSource(
  state: RuntimeSourceMaterialPreparation,
  grant: RuntimeSourceGrant,
  seed: ProviderManagementProfile,
  receipt: StoredRuntimeSourceCommand,
  record?: RuntimeSourceRecord,
  assertCommandOriginal?: () => void
): Promise<void> {
  const original = structuredClone(receipt);
  const assertOriginal = () => {
    state.assertCurrent();
    assertCommandOriginal?.();
    if (
      (!assertCommandOriginal &&
        !managementValuesEqual(state.options.commands.read(receipt.commandId) ?? null, original)) ||
      !managementValuesEqual(selectRuntimeSourceSeed(state.options.profile, grant, true), seed) ||
      (!assertCommandOriginal &&
        record &&
        !managementValuesEqual(
          state.options.read().records.find((row) => row.commandId === record.commandId) ?? null,
          record
        ))
    )
      held();
    if (
      !record &&
      original.publicationJson &&
      !managementValuesEqual(readStoredRuntimeSourcePublication(original).grant, grant)
    )
      held();
  };
  assertOriginal();
  let stable: (() => void) | undefined;
  if (receipt.selectionFingerprintKdf !== undefined) {
    const identity = state.identity(receipt.selectionFingerprintKdf);
    stable = state.seedCurrent(grant, seed, identity);
    const proof = await state.proofs.prepare(
      seed,
      receipt.selectionFingerprintKdf,
      stable,
      assertOriginal
    );
    if (Object.hasOwn(receipt, 'sourceIdentity')) {
      const input = protectedRuntimeSourceInputSchema.parse(
        readStoredRuntimeSourcePublication(receipt, record)
      );
      const candidate = await proof.prepareCandidate(
        input.grant,
        input.candidate,
        stable,
        assertOriginal
      );
      if (
        !managementValuesEqual(
          proof.candidateIdentity(candidate, input.grant, input.candidate),
          input.sourceIdentity
        )
      )
        held();
    }
  }
  assertOriginal();
  if (
    receipt.selectionDigest !==
    originalRuntimeSourceSelectionDigest(receipt, grant, seed, state.proofs, stable)
  )
    throw new RuntimeSourceUnavailable();
}

export function captureRuntimeSourceSeedCurrent(
  state: RuntimeSourceMaterialPreparation,
  grant: RuntimeSourceGrant,
  seed: ProviderManagementProfile,
  identity: CapturedHostFingerprintIdentity
): () => void {
  const originalSeed = structuredClone(seed),
    originalGrant = structuredClone(grant);
  return () => {
    state.assertOriginal();
    identity.assertCurrent();
    if (
      !managementValuesEqual(
        selectRuntimeSourceSeed(state.options.profile, originalGrant, true),
        originalSeed
      ) ||
      !managementValuesEqual(seed, originalSeed) ||
      !managementValuesEqual(grant, originalGrant)
    )
      held();
  };
}

/** Cold source namespace and its existing physical Headers; no material preparation. */
export function observeOriginalRuntimeSourceNamespace(
  options: RuntimeSourcePreparationOptions,
  captureHistory: () => ReturnType<typeof captureRuntimeSourceStructuralHistory>,
  assertCurrent: () => void,
  profileId: string,
  configRevision: string
) {
  const captureHeaderHistory = () => {
    const history = captureHistory();
    const headers = history.rows.flatMap((row) => {
      if (row.selectionFingerprintKdf === undefined) return [];
      const identity = options.captureOriginalFingerprintIdentity?.(row) ?? held();
      identity.assertCurrent();
      if (!isDeepStrictEqual(identity.value.fingerprintKdf, row.selectionFingerprintKdf)) held();
      return [{ commandId: row.commandId, identity }];
    });
    const assertCurrent = () => {
      for (const header of headers)
        if (history.index.records.some((record) => record.commandId === header.commandId))
          header.identity.assertCurrent();
      const index = history.assertCurrent();
      for (const header of headers)
        if (history.index.records.some((record) => record.commandId === header.commandId))
          header.identity.assertCurrent();
      return index;
    };
    assertCurrent();
    return { ...history, headers, assertCurrent };
  };
  assertCurrent();
  const history = captureHeaderHistory();
  const record =
    history.index.records.find((row) => `runtime-source:${row.revision}` === profileId) ?? held();
  const profile = selectRuntimeSourceSeed(options.profile, record.grant, true);
  if (configRevision !== profileId) return held();
  if (profile.provider !== 'opencode') return undefined;
  const namespace = observeManagementNamespace(
    profile,
    () => captureOpenCodeManagementCoordinates(profile),
    () => {
      assertCurrent();
      history.assertCurrent();
    }
  );
  return Object.freeze({ ...namespace, nativeGeneration: profile.nativeGeneration ?? 'v1' });
}

/** Explicit legacy all-history preparation; selected production paths do not call this. */
export async function initializeRuntimeSourceOriginals(
  state: RuntimeSourceMaterialPreparation
): Promise<void> {
  state.assertCurrent();
  const index = state.options.read();
  // Every protected receipt retains the original namespace, including unfinished commands.
  for (const receipt of state.options.commands.list()) {
    if (receipt.kind !== 'runtime.source' || receipt.selectionFingerprintKdf === undefined)
      continue;
    readStoredRuntimeSourcePublication(receipt);
    state.identity(receipt.selectionFingerprintKdf);
  }
  for (const record of index.records) {
    const receipt = state.receipt(record.commandId);
    if (receipt.selectionFingerprintKdf === undefined) continue;
    let seed: ProviderManagementProfile;
    try {
      seed = selectRuntimeSourceSeed(state.options.profile, record.grant, true);
    } catch (error) {
      if (error instanceof RuntimeSourceUnavailable) continue;
      throw error;
    }
    try {
      await state.prepareOriginal(record.grant, seed, receipt, record);
    } catch (error) {
      if (!(error instanceof RuntimeSourceUnavailable)) throw error;
    }
  }
  state.assertCurrent();
  if (!managementValuesEqual(state.options.read(), index)) held();
}

/** Legacy initialized material reader; marked records require their selected nominal holder. */
export function readPreparedRuntimeSourceSelectionDigest(
  state: RuntimeSourcePublicationPorts,
  receipt: StoredRuntimeSourceCommand,
  grant: RuntimeSourceGrant,
  seed: ProviderManagementProfile
): string {
  const original =
    receipt.selectionFingerprintKdf === undefined
      ? undefined
      : state.seedCurrent(grant, seed, state.identity(receipt.selectionFingerprintKdf));
  return originalRuntimeSourceSelectionDigest(
    receipt,
    grant,
    seed,
    state.preparation.proofs,
    original
  );
}

export function readPreparedLegacyRuntimeSourceSeed(
  state: RuntimeSourcePublicationPorts,
  record: RuntimeSourceRecord
): ProviderManagementProfile {
  if ('sourceIdentity' in record) throw new RuntimeSourceUnavailable();
  const seed = state.seed(record.grant, true),
    receipt = state.commands.read(record.commandId);
  if (!receipt || receipt.kind !== 'runtime.source') return held();
  if (
    receipt.selectionDigest !==
    readPreparedRuntimeSourceSelectionDigest(state, receipt, record.grant, seed)
  )
    throw new RuntimeSourceUnavailable();
  assertRuntimeSourceQualification(seed, record.candidate);
  if (
    record.candidate.nativeCli &&
    !runtimeSourceNativeIdentityMatches(seed, record.candidate, receipt)
  )
    held();
  return seed;
}

/** Historical retained summary list; no grant or proof is reconstructed here. */
export function readLegacyRuntimeSourceRetained(
  state: RuntimeSourcePublicationPorts,
  grant: RuntimeSourceGrant
): RuntimeSourceSummary[] {
  const seed = state.seed(grant);
  const records = state.read().records.filter((row) => row.grant.targetId === grant.targetId);
  if (records.some((row) => runtimeDigest(row.grant) !== runtimeDigest(grant)))
    throw new ManagementCommandError('conflict');
  for (const record of records) state.retainedSeed(record);
  return [
    state.summary(grant, seed),
    ...records.map((record) => state.summary(grant, seed, record)),
  ];
}

/** Retained summaries follow actual selected material qualification; OAuth uses its own singleton read. */
export async function readRetainedRuntimeSources(
  state: RuntimeSourcePublicationPorts,
  grant: RuntimeSourceGrant
): Promise<RuntimeSourceSummary[]> {
  const frame = state.familyOriginals(grant);
  frame.assertReleased();
  const index = state.read(),
    seed = structuredClone(state.seed(grant));
  const rows = frame.records
    .filter(
      (row) =>
        row.grant.contextId === grant.contextId && row.grant.projectPath === grant.projectPath
    )
    .map((record) => {
      state.assertOriginalGrant(grant, record.grant);
      const entry = state.custody(record.grant, record.commandId),
        receipt = entry.receipt;
      if (
        !receipt ||
        receipt.phase !== 'published' ||
        receipt.resourceHeld ||
        !managementValuesEqual(entry.record, record)
      )
        held();
      const assertReceipt = observeSourceReceipt(state, receipt, record);
      return { record, receipt, entry, assertReceipt };
    });
  const current = () => {
    state.assertWriter();
    if (
      state.sealed ||
      !managementValuesEqual(state.read(), index) ||
      !managementValuesEqual(state.seed(grant), seed)
    )
      held();
    frame.family.assertCurrent();
    for (const row of rows) {
      state.assertOriginal(row.entry);
      row.assertReceipt();
    }
  };
  current();
  // The existing preparation owner retains base work; each actual command owns its selected C.
  const base = state.preparation.prepare(grant, undefined, true, current);
  const work = rows.map((row) =>
    state.operation(row.entry, async () => {
      await base;
      current();
      const selectedSeed = state.seed(row.record.grant, true);
      if ('sourceIdentity' in row.record) {
        const input = protectedRuntimeSourceInputSchema.parse(
          readStoredRuntimeSourcePublication(row.receipt, row.record)
        );
        let material = row.entry.sourceMaterial;
        if (!material) {
          const identity = state.identity(input.sourceIdentity.fingerprintKdf);
          const proof = state.preparation.proofs.current(
            selectedSeed,
            input.sourceIdentity.fingerprintKdf,
            state.seedCurrent(row.record.grant, selectedSeed, identity)
          );
          if (proof.selectionDigest(input.grant) !== input.sourceIdentity.selectionDigest)
            throw new RuntimeSourceUnavailable();
          const stable = () => {
            state.assertOriginal(row.entry);
            row.assertReceipt();
            if (!managementValuesEqual(state.seed(row.record.grant, true), selectedSeed)) held();
          };
          const candidate = await proof.prepareCandidate(
            input.grant,
            input.candidate,
            stable,
            current
          );
          current();
          material = Object.freeze({ seed: proof, candidate, input });
          if (
            !managementValuesEqual(
              proof.candidateIdentity(candidate, input.grant, input.candidate),
              input.sourceIdentity
            )
          )
            held();
          row.entry.sourceMaterial = material;
        }
        material.seed.assertMatches(selectedSeed, input.sourceIdentity.fingerprintKdf);
        if (
          !managementValuesEqual(material.input, input) ||
          !managementValuesEqual(
            material.seed.candidateIdentity(material.candidate, input.grant, input.candidate),
            input.sourceIdentity
          )
        )
          held();
      } else {
        await state.preparation.prepare(row.record.grant, row.record.commandId, false, current);
        current();
        state.retainedSeed(row.record);
      }
      assertRuntimeSourceQualification(selectedSeed, row.record.candidate);
      if (
        row.record.candidate.nativeCli &&
        !runtimeSourceNativeIdentityMatches(selectedSeed, row.record.candidate, row.receipt)
      )
        held();
      current();
      return state.summary(row.record.grant, selectedSeed, row.record);
    })
  );
  const settled = await Promise.allSettled([base, ...work]);
  for (const result of settled) if (result.status === 'rejected') throw result.reason;
  current();
  state.familyOriginals(grant).assertReleased();
  return [state.summary(grant, seed), ...(await Promise.all(work))];
}

/** Cold identities stay unavailable; the explicit legacy material initialization keeps its old projection. */
export function retainedRuntimeSourceManagementState(state: RuntimeSourcePublicationPorts) {
  const original = state.preparation.initializeMetadata();
  const initialized = state.preparation.isInitialized;
  const profiles: ProviderManagementProfile[] = [];
  const unavailable: { profileId: string; configRevision: string }[] = [];
  for (const record of state.read().records) {
    if (initialized) {
      try {
        profiles.push(state.managementProfile(record));
        continue;
      } catch (error) {
        if (!(error instanceof RuntimeSourceUnavailable)) throw error;
      }
    }
    unavailable.push({
      profileId: `runtime-source:${record.revision}`,
      configRevision: `runtime-source:${record.revision}`,
    });
  }
  const hasCommands = [...state.commands.list()].length !== 0;
  original.assertCurrent();
  return { profiles, unavailable, hasCommands };
}
