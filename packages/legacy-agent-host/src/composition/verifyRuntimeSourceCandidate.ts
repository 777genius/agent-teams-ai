import { observeManagementNamespace } from '../management/readLegacyManagementTarget.js';
import { captureOpenCodeManagementCoordinates } from './captureOpenCodeManagementCoordinates.js';
import { captureRuntimeSourceStructuralHistory } from './runtimeSourceGrantAuthority.js';
import { managementValuesEqual } from '../management/identity.js';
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
const held = (): never => {
  throw new ManagementCommandError('held');
};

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
  family.assertCurrent();
  return { family, records, commands, tail: tails[0], assertReleased };
}

function observeSourceReceipt(
  state: RuntimeSourcePublicationPorts,
  receipt: StoredRuntimeSourceCommand,
  record?: RuntimeSourceRecord
) {
  if (receipt.publicationJson) readStoredRuntimeSourcePublication(receipt, record);
  const header =
    receipt.selectionFingerprintKdf === undefined
      ? undefined
      : (state.options.captureOriginalFingerprintIdentity?.(receipt) ?? held());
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

/** New current is metadata only; family debt is checked before any selected material work. */
export function readCurrentRuntimeSourceMetadata(
  state: RuntimeSourcePublicationPorts,
  grant: RuntimeSourceGrant,
  commandId?: string
): RuntimeSourceSummary {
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
  if (seed.provider === 'opencode' && seed.nativeGeneration === 'v2' && seed.embedded) {
    const reference = record?.candidate.openCodeConfiguration ?? seed.embedded.configurationSource;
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
  assertReceipt?.();
  frame.family.assertCurrent();
  state.assertWriter();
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

import { createHash } from 'node:crypto';
import { closeSync, constants, fstatSync, lstatSync, openSync, read, realpathSync } from 'node:fs';
import { verifyOpenCodeV2EmbeddedGraph } from '../adapters/providers/OpenCodeV2EmbeddedGraph.js';
import {
  captureOpenCodeConfigurationSource,
  OpenCodeConfigurationError,
} from '../adapters/providers/OpenCodeConfigurationSource.js';
import { ManagementCommandError } from '../management/commandRecords.js';
import { assertRuntimeSourceNativePolicy } from './runtimeSourceQualification.js';
import { runtimeDigest } from '../runtime/identity.js';
import {
  readOpenCodeConfiguredModel,
  selectOpenCodeV2ProviderConfiguration,
} from './openCodeSelectedProviderConfiguration.js';
import type { ProviderManagementProfile } from '../management/profile.js';
import type { RuntimeSourceCandidate } from './runtimeSourceContracts.js';

/** Persisted selections retain the seed qualification, even before native bytes are opened again. */
export function assertRuntimeSourceQualification(
  seed: ProviderManagementProfile,
  candidate: RuntimeSourceCandidate
): void {
  const held = (): never => {
    throw new ManagementCommandError('held');
  };
  assertRuntimeSourceNativePolicy(seed, candidate);
  if (
    candidate.executable.sha256 !== seed.executable.sha256 &&
    (!candidate.nativeCli || (seed.provider === 'opencode' && seed.nativeGeneration === 'v2'))
  )
    held();
  const embedded = seed.provider === 'opencode' ? seed.embedded : undefined;
  if (candidate.openCodePreferences && seed.provider !== 'opencode') held();
  if (
    candidate.openCodeConfiguration &&
    (!embedded || seed.provider !== 'opencode' || seed.nativeGeneration !== 'v2')
  )
    held();
  if (candidate.openCodeDefault && !candidate.openCodeConfiguration) held();
  if (
    candidate.sourceKind === 'captured' &&
    (candidate.executable.path !== seed.executable.path ||
      candidate.executable.sha256 !== seed.executable.sha256)
  )
    held();
  if (
    candidate.embedded &&
    (!embedded ||
      candidate.embedded.version !== embedded.version ||
      candidate.embedded.manifestSha256 !== embedded.manifestSha256 ||
      candidate.embedded.platform !== embedded.platform ||
      candidate.embedded.arch !== embedded.arch)
  )
    held();
}

/** Qualification precedes any native allocation; the whole immutable engine delivery remains pinned. */
export async function verifyRuntimeSourceCandidate(
  seed: ProviderManagementProfile,
  candidate: RuntimeSourceCandidate,
  assertCurrent: () => void
): Promise<void> {
  assertCurrent();
  assertRuntimeSourceQualification(seed, candidate);
  const configuration = candidate.openCodeConfiguration
    ? captureOpenCodeConfigurationSource(seed, candidate.openCodeConfiguration)
    : undefined;
  if (configuration && seed.provider === 'opencode') {
    const config = configuration.read(),
      selected = readOpenCodeConfiguredModel(config);
    if (
      runtimeDigest(selected ?? null) !== runtimeDigest(candidate.openCodeDefault ?? null) ||
      !(selected ?? seed.nativeModel)
    )
      throw new OpenCodeConfigurationError('configuration-changed');
    const effective =
      readOpenCodeConfiguredModel({
        model: candidate.openCodePreferences?.defaultModelId ?? undefined,
      }) ??
      selected ??
      seed.nativeModel;
    selectOpenCodeV2ProviderConfiguration(config, effective!, seed.environment);
  }
  const checks: Awaited<ReturnType<typeof verifyRuntimeSourceExecutable>>[] = [];
  try {
    checks.push(await verifyRuntimeSourceExecutable(candidate.executable, assertCurrent));
    if (candidate.nativeCli && candidate.nativeCli.executable.path !== candidate.executable.path)
      checks.push(
        await verifyRuntimeSourceExecutable(candidate.nativeCli.executable, assertCurrent)
      );
    const embedded = seed.provider === 'opencode' ? seed.embedded : undefined;
    if (embedded) await verifyOpenCodeV2EmbeddedGraph(candidate.embedded ?? embedded);
    for (const check of checks) check.assertCurrent();
    if (configuration && !configuration.isCurrent())
      throw new OpenCodeConfigurationError('configuration-changed');
  } finally {
    for (const check of checks) check.close();
  }
}

/** Bounded reads retain the original descriptor until the caller's synchronous acceptance. */
export async function verifyRuntimeSourceExecutable(
  executable: { path: string; sha256: string },
  assertOwnerCurrent: () => void
): Promise<{ assertCurrent(): void; close(): void }> {
  const held = (): never => {
    throw new ManagementCommandError('held');
  };
  assertOwnerCurrent();
  const path = executable.path;
  if (realpathSync(path) !== path) held();
  const before = lstatSync(path, { bigint: true });
  if (
    !before.isFile() ||
    before.isSymbolicLink() ||
    before.size > 1024n * 1024n * 1024n ||
    (process.platform !== 'win32' && (before.mode & 0o111n) === 0n)
  )
    held();
  const fd = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  let closed = false;
  const close = () => {
    if (!closed) {
      closed = true;
      closeSync(fd);
    }
  };
  const assertCurrent = () => {
    assertOwnerCurrent();
    if (closed || realpathSync(path) !== path) held();
    for (const after of [fstatSync(fd, { bigint: true }), lstatSync(path, { bigint: true })]) {
      if (
        !after.isFile() ||
        after.isSymbolicLink() ||
        before.dev !== after.dev ||
        before.ino !== after.ino ||
        before.size !== after.size ||
        before.mode !== after.mode ||
        before.mtimeNs !== after.mtimeNs ||
        before.ctimeNs !== after.ctimeNs
      )
        held();
    }
  };
  try {
    assertCurrent();
    const hash = createHash('sha256'),
      buffer = Buffer.allocUnsafe(64 * 1024),
      size = Number(before.size);
    let position = 0;
    while (position < size) {
      assertOwnerCurrent();
      const count = await new Promise<number>((resolve, reject) => {
        read(
          fd,
          buffer,
          0,
          Math.min(buffer.length, size - position),
          position,
          (error, bytesRead) => (error ? reject(error) : resolve(bytesRead))
        );
      });
      assertOwnerCurrent();
      if (count <= 0 || count > size - position) held();
      hash.update(buffer.subarray(0, count));
      position += count;
    }
    assertCurrent();
    if (hash.digest('hex') !== executable.sha256) held();
    return { assertCurrent, close };
  } catch (error) {
    close();
    throw error;
  }
}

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
  if (receipt.selectionFingerprintKdf !== undefined) {
    const identity = state.identity(receipt.selectionFingerprintKdf);
    const stable = state.seedCurrent(grant, seed, identity);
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
    originalRuntimeSourceSelectionDigest(receipt, grant, seed, state.proofs)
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
    originalRuntimeSourceSelectionDigest(receipt, record.grant, seed, state.preparation.proofs)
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

/** Current-generation retained metadata never derives or admits every stored source. */
export function readRetainedRuntimeSourceMetadata(
  state: RuntimeSourcePublicationPorts,
  grant: RuntimeSourceGrant
): RuntimeSourceSummary[] {
  const frame = state.familyOriginals(grant);
  frame.assertReleased();
  const selected = frame.records.filter(
    (row) => row.grant.contextId === grant.contextId && row.grant.projectPath === grant.projectPath
  );
  const result = [sourceMetadataSummary(state, grant)];
  for (const record of selected) {
    state.assertOriginalGrant(grant, record.grant);
    const receipt = state.commands.read(record.commandId);
    if (
      !receipt ||
      receipt.kind !== 'runtime.source' ||
      receipt.phase !== 'published' ||
      receipt.resourceHeld
    )
      held();
    const current = observeSourceReceipt(state, receipt, record);
    result.push(sourceMetadataSummary(state, grant, record));
    current();
  }
  frame.family.assertCurrent();
  return result;
}
