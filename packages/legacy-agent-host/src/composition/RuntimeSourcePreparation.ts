import { publishRuntimeSourceSchema, runtimeSourceNativeExecutableDigest } from './runtimeSourceContracts.js';
import { openCodeManagedPreferencesDigest } from './openCodeManagedPreferences.js';
import { providerManagementProfileSchema } from '../management/profile.js';
import { applyOpenCodeRuntimeSource } from './applyOpenCodeRuntimeSource.js';
import { qualifiedCodexProtocolRevision } from './runtimeSourceQualification.js';
import type { PublishRuntimeSource, RuntimeSourceSummary, publishRuntimeSourceRequestSchema } from './runtimeSourceContracts.js';
import type { z } from 'zod';
type PublishRuntimeSourceRequest = z.infer<typeof publishRuntimeSourceRequestSchema>;
import { ManagementCommandError } from '../management/commandRecords.js';
import { managementValuesEqual } from '../management/identity.js';
import { PreparedRuntimeSourceSeeds } from './PreparedRuntimeSourceSeed.js';
import {
  originalRuntimeSourceSelectionDigest, readStoredRuntimeSourcePublication,
  RuntimeSourceUnavailable, selectRuntimeSourceSeed,
} from './runtimeSourceGrantAuthority.js';
import type { FileRuntimeSourceIndex, RuntimeSourceRecord } from '../adapters/profile/FileRuntimeSourceIndex.js';
import type { CapturedHostFingerprintIdentity } from '../adapters/profile/FileHostFingerprintIdentity.js';
import type { ManagementCommandStore, StoredRuntimeSourceCommand } from '../management/commandRecords.js';
import type { ProviderManagementProfile } from '../management/profile.js';
import type { SecretFingerprintKdf } from '../management/secretFingerprint.js';
import type { PreparedRuntimeSourceSeed } from './PreparedRuntimeSourceSeed.js';
import type { RuntimeSourceGrant } from './runtimeSourceContracts.js';
import type { RuntimeSourceSeedProfile } from './runtimeSourceGrantAuthority.js';

const held = (): never => { throw new ManagementCommandError('held'); };
type Index = ReturnType<FileRuntimeSourceIndex['read']>;

/** Deferred proof preparation only; it owns no native check, command claim or index write. */
export class RuntimeSourcePreparation {
  readonly proofs = new PreparedRuntimeSourceSeeds();
  private initialized = false;
  private initialization: Promise<void> | undefined;
  private readonly operations = new Set<Promise<void>>();
  private sealed = false;

  constructor(private readonly options: {
    profile: RuntimeSourceSeedProfile;
    commands: ManagementCommandStore;
    read(): Index;
    assertCurrent(): void;
    captureFingerprintIdentity?(): CapturedHostFingerprintIdentity;
  }) {}

  sealPreparations(): void {
    this.sealed = true;
    this.proofs.sealPreparations();
  }

  async settlePreparations(): Promise<void> {
    await Promise.allSettled([this.initialization, this.proofs.settlePreparations()]);
    while (this.operations.size > 0) await Promise.all([...this.operations]);
    await this.proofs.settlePreparations();
  }

  private assertCurrent(): void {
    if (this.sealed) held();
    this.options.assertCurrent();
    if (this.sealed) held();
  }

  assertInitialized(): void {
    this.assertCurrent();
    if (!this.initialized) held();
  }

  /** A lost protected namespace may never be silently recreated, even for an ineligible seed. */
  assertFingerprintIdentityCreationEligible(): void {
    this.assertCurrent();
    this.options.read();
    for (const row of this.options.commands.list())
      if (row.kind === 'runtime.source' && row.selectionFingerprintKdf !== undefined) held();
    this.assertCurrent();
  }

  initialize(): Promise<void> {
    if (this.sealed) return Promise.reject(new ManagementCommandError('held'));
    this.initialization ??= Promise.resolve().then(async () => {
      this.assertCurrent();
      const index = this.options.read();
      // Every protected receipt retains the original namespace, including unfinished commands.
      for (const receipt of this.options.commands.list()) {
        if (receipt.kind !== 'runtime.source' || receipt.selectionFingerprintKdf === undefined) continue;
        readStoredRuntimeSourcePublication(receipt);
        this.identity(receipt.selectionFingerprintKdf);
      }
      for (const record of index.records) {
        const receipt = this.receipt(record.commandId);
        if (receipt.selectionFingerprintKdf === undefined) continue;
        let seed: ProviderManagementProfile;
        try { seed = selectRuntimeSourceSeed(this.options.profile, record.grant, true); }
        catch (error) { if (error instanceof RuntimeSourceUnavailable) continue; throw error; }
        try { await this.prepareOriginal(record.grant, seed, receipt, record); }
        catch (error) { if (!(error instanceof RuntimeSourceUnavailable)) throw error; }
      }
      this.assertCurrent();
      if (!managementValuesEqual(this.options.read(), index)) held();
      this.initialized = true;
    });
    return this.initialization;
  }

  prepare(grant: RuntimeSourceGrant, commandId?: string, publication = false,
    assertCommandOriginal?: () => void): Promise<void> {
    if (this.sealed) return Promise.reject(new ManagementCommandError('held'));
    const settlement = Promise.withResolvers<void>();
    this.operations.add(settlement.promise);
    const result = this.prepareActual(grant, commandId, publication, assertCommandOriginal);
    void result.catch(() => {});
    return result.finally(() => {
      this.operations.delete(settlement.promise);
      settlement.resolve();
    });
  }

  private async prepareActual(grant: RuntimeSourceGrant, commandId: string | undefined,
    publication: boolean, assertCommandOriginal?: () => void): Promise<void> {
    const current = () => { this.assertCurrent(); assertCommandOriginal?.(); this.assertCurrent(); };
    current();
    await this.initialize();
    current();
    const originalGrant = structuredClone(grant);
    const seed = selectRuntimeSourceSeed(this.options.profile, originalGrant);
    const records = this.options.read().records.filter(row => row.grant.targetId === originalGrant.targetId);
    const rawSaved = commandId === undefined ? undefined : this.options.commands.read(commandId);
    const saved = rawSaved === undefined ? undefined : rawSaved.kind === 'runtime.source' ? rawSaved : held();
    if (saved) await this.prepareOriginal(originalGrant, seed, saved,
      records.find(record => record.commandId === saved.commandId), assertCommandOriginal);
    for (const record of records) {
      current();
      await this.prepareOriginal(originalGrant, seed, this.receipt(record.commandId), record,
        record.commandId === commandId ? assertCommandOriginal : undefined);
    }
    current();
    const unfinished = this.unfinished(originalGrant);
    if (!records.length && unfinished && unfinished.commandId !== saved?.commandId)
      await this.prepareOriginal(originalGrant, seed, unfinished);
    if ((publication && !saved) || (!records.length && !unfinished && !saved)) {
      const identity = this.identity();
      await this.proofs.prepare(seed, identity.value.fingerprintKdf,
        this.seedCurrent(originalGrant, seed, identity), () => {
          current();
          if (!managementValuesEqual(grant, originalGrant)) held();
        });
    }
    current();
    if (!managementValuesEqual(grant, originalGrant) ||
        !managementValuesEqual(selectRuntimeSourceSeed(this.options.profile, originalGrant), seed) ||
        !managementValuesEqual(this.options.read().records.filter(row =>
          row.grant.targetId === originalGrant.targetId && (!assertCommandOriginal || row.commandId !== commandId)),
          records.filter(row => !assertCommandOriginal || row.commandId !== commandId)) ||
        (!assertCommandOriginal && !managementValuesEqual(commandId === undefined ? null :
          this.options.commands.read(commandId) ?? null, saved ?? null)))
      held();
  }

  current(seed: ProviderManagementProfile): PreparedRuntimeSourceSeed {
    const identity = this.identity();
    return this.proofs.current(seed, identity.value.fingerprintKdf);
  }

  /** A retained chain keeps the first actual receipt anchor; a new chain uses a strong proof. */
  initialRevision(grant: RuntimeSourceGrant, seed: ProviderManagementProfile): string {
    const first = this.options.read().records.find(row => row.grant.targetId === grant.targetId);
    const original = first ? this.receipt(first.commandId) : this.unfinished(grant);
    if (original) {
      if (original.selectionDigest !== originalRuntimeSourceSelectionDigest(original, grant, seed, this.proofs))
        throw new RuntimeSourceUnavailable();
      return original.selectionDigest;
    }
    return this.current(seed).selectionDigest(grant);
  }

  private async prepareOriginal(
    grant: RuntimeSourceGrant,
    seed: ProviderManagementProfile,
    receipt: StoredRuntimeSourceCommand,
    record?: RuntimeSourceRecord,
    assertCommandOriginal?: () => void
  ): Promise<void> {
    const original = structuredClone(receipt);
    const assertOriginal = () => {
      this.assertCurrent();
      assertCommandOriginal?.();
      if ((!assertCommandOriginal && !managementValuesEqual(this.options.commands.read(receipt.commandId) ?? null, original)) ||
          !managementValuesEqual(selectRuntimeSourceSeed(this.options.profile, grant, true), seed) ||
          (!assertCommandOriginal && record && !managementValuesEqual(this.options.read().records.find(row =>
            row.commandId === record.commandId) ?? null, record))) held();
      if (!record && original.publicationJson &&
          !managementValuesEqual(readStoredRuntimeSourcePublication(original).grant, grant)) held();
    };
    assertOriginal();
    if (receipt.selectionFingerprintKdf !== undefined) {
      const identity = this.identity(receipt.selectionFingerprintKdf);
      await this.proofs.prepare(seed, receipt.selectionFingerprintKdf,
        this.seedCurrent(grant, seed, identity), assertOriginal);
    }
    assertOriginal();
    if (receipt.selectionDigest !== originalRuntimeSourceSelectionDigest(receipt, grant, seed, this.proofs))
      throw new RuntimeSourceUnavailable();
  }

  private seedCurrent(
    grant: RuntimeSourceGrant, seed: ProviderManagementProfile, identity: CapturedHostFingerprintIdentity
  ): () => void {
    const originalSeed = structuredClone(seed), originalGrant = structuredClone(grant);
    return () => {
      this.assertCurrent();
      identity.assertCurrent();
      if (!managementValuesEqual(selectRuntimeSourceSeed(this.options.profile, originalGrant, true), originalSeed) ||
          !managementValuesEqual(seed, originalSeed) || !managementValuesEqual(grant, originalGrant)) held();
    };
  }

  private identity(descriptor?: SecretFingerprintKdf): CapturedHostFingerprintIdentity {
    this.assertCurrent();
    const identity = this.options.captureFingerprintIdentity?.() ?? held();
    identity.assertCurrent();
    if (descriptor && !managementValuesEqual(identity.value.fingerprintKdf, descriptor)) held();
    return identity;
  }

  private receipt(commandId: string): StoredRuntimeSourceCommand {
    const receipt = this.options.commands.read(commandId);
    if (!receipt || receipt.kind !== 'runtime.source') return held();
    return receipt;
  }

  private unfinished(grant: RuntimeSourceGrant): StoredRuntimeSourceCommand | undefined {
    const rows = [...this.options.commands.list()].filter((row): row is StoredRuntimeSourceCommand =>
      row.kind === 'runtime.source' && row.sourceId === grant.targetId && row.phase !== 'published' &&
      (row.phase !== 'held' || row.resourceHeld));
    if (rows.length > 1) held();
    return rows[0];
  }
}

/** Pure assembly after the owner has selected the exact original predecessor. */
export function assembleRuntimeSourcePublication(input: PublishRuntimeSourceRequest,
  seed: ProviderManagementProfile, previous?: RuntimeSourceRecord): PublishRuntimeSource {
    if ('candidate' in input) return input;
    const selection = input.nativeSelection;
    const embedded = selection.embedded ?? previous?.candidate.embedded;
    // Replay inherits only the original expected revision; current is never a repair/default source.
    return publishRuntimeSourceSchema.parse({
      grant: input.grant,
      commandId: input.commandId,
      expectedRevision: input.expectedRevision,
      candidate: {
        sourceKind: selection.sourceKind,
        executable:
          seed.provider === 'opencode' && seed.nativeGeneration === 'v2'
            ? (previous?.candidate.executable ?? seed.executable)
            : selection.nativeCli.executable,
        ...(embedded ? { embedded } : {}),
        nativeCli: selection.nativeCli,
        ...(previous?.candidate.openCodeConfiguration
          ? { openCodeConfiguration: previous.candidate.openCodeConfiguration } : {}),
        ...(previous?.candidate.openCodeDefault ? { openCodeDefault: previous.candidate.openCodeDefault } : {}),
        ...(previous?.candidate.openCodePreferences ? { openCodePreferences: previous.candidate.openCodePreferences } : {}),
      },
    });
}

/** Pure public projection; the caller retains seed/original qualification. */
export function summarizeRuntimeSource(grant: RuntimeSourceGrant, seed: ProviderManagementProfile,
  record: RuntimeSourceRecord | undefined, initialRevision: () => string): RuntimeSourceSummary {
    return {
      sourceId: grant.targetId,
      revision: record?.revision ?? initialRevision(),
      profileId: record ? `runtime-source:${record.revision}` : seed.profileId,
      configRevision: record ? `runtime-source:${record.revision}` : seed.configRevision,
      sourceKind: record?.candidate.sourceKind ?? 'captured',
      ...(seed.provider === 'codex' ? {
        nativeExecutableDigest: runtimeSourceNativeExecutableDigest(record?.candidate.executable ?? seed.executable),
      } : {}),
      ...(record?.candidate.openCodePreferences ? {
        preferencesDigest: openCodeManagedPreferencesDigest(record.candidate.openCodePreferences),
      } : {}),
      ...(record?.candidate.nativeCli ? { cliVersion: record.candidate.nativeCli.version } : {}),
      ...(seed.provider === 'opencode'
        ? {
            nativeGeneration: seed.nativeGeneration ?? 'v1',
            ...(seed.embedded ? { engineVersion: seed.embedded.version } : {}),
          }
        : {}),
    };
}

/** Pure projection after the owner has qualified this exact record and seed. */
export function runtimeSourceManagementProfile(
  record: RuntimeSourceRecord,
  seed: ProviderManagementProfile,
  selected: RuntimeSourceSummary
): ProviderManagementProfile {
  return providerManagementProfileSchema.parse({
    ...(seed.provider === 'opencode'
      ? applyOpenCodeRuntimeSource(seed, record.candidate)
      : structuredClone(seed)),
    ...(seed.provider === 'codex' && record.candidate.nativeCli
      ? { protocolRevision: record.candidate.nativeCli.version }
      : {}),
    profileId: selected.profileId,
    configRevision: selected.configRevision,
    executable: record.candidate.executable,
    ...(seed.provider === 'codex'
      ? {
          protocolRevision: qualifiedCodexProtocolRevision(
            record.candidate.nativeCli?.version ?? seed.protocolRevision
          ),
        }
      : {}),
  });
}
