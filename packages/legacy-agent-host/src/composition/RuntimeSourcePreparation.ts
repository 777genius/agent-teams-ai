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

  constructor(private readonly options: {
    profile: RuntimeSourceSeedProfile;
    commands: ManagementCommandStore;
    read(): Index;
    assertCurrent(): void;
    captureFingerprintIdentity?(): CapturedHostFingerprintIdentity;
  }) {}

  assertInitialized(): void {
    this.options.assertCurrent();
    if (!this.initialized) held();
  }

  /** A lost protected namespace may never be silently recreated, even for an ineligible seed. */
  assertFingerprintIdentityCreationEligible(): void {
    this.options.assertCurrent();
    this.options.read();
    for (const row of this.options.commands.list())
      if (row.kind === 'runtime.source' && row.selectionFingerprintKdf !== undefined) held();
    this.options.assertCurrent();
  }

  initialize(): Promise<void> {
    this.initialization ??= Promise.resolve().then(async () => {
      this.options.assertCurrent();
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
      this.options.assertCurrent();
      if (!managementValuesEqual(this.options.read(), index)) held();
      this.initialized = true;
    });
    return this.initialization;
  }

  async prepare(grant: RuntimeSourceGrant, commandId?: string, publication = false): Promise<void> {
    await this.initialize();
    this.options.assertCurrent();
    const originalGrant = structuredClone(grant);
    const seed = selectRuntimeSourceSeed(this.options.profile, originalGrant);
    const records = this.options.read().records.filter(row => row.grant.targetId === originalGrant.targetId);
    const rawSaved = commandId === undefined ? undefined : this.options.commands.read(commandId);
    const saved = rawSaved === undefined ? undefined : rawSaved.kind === 'runtime.source' ? rawSaved : held();
    if (saved) await this.prepareOriginal(originalGrant, seed, saved,
      records.find(record => record.commandId === saved.commandId));
    for (const record of records)
      await this.prepareOriginal(originalGrant, seed, this.receipt(record.commandId), record);
    const unfinished = this.unfinished(originalGrant);
    if (!records.length && unfinished && unfinished.commandId !== saved?.commandId)
      await this.prepareOriginal(originalGrant, seed, unfinished);
    if ((publication && !saved) || (!records.length && !unfinished && !saved)) {
      const identity = this.identity();
      await this.proofs.prepare(seed, identity.value.fingerprintKdf,
        this.seedCurrent(originalGrant, seed, identity), () => {
          this.options.assertCurrent();
          if (!managementValuesEqual(grant, originalGrant)) held();
        });
    }
    this.options.assertCurrent();
    if (!managementValuesEqual(grant, originalGrant) ||
        !managementValuesEqual(selectRuntimeSourceSeed(this.options.profile, originalGrant), seed) ||
        !managementValuesEqual(this.options.read().records.filter(row =>
          row.grant.targetId === originalGrant.targetId), records) ||
        !managementValuesEqual(commandId === undefined ? null : this.options.commands.read(commandId) ?? null, saved ?? null))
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
    record?: RuntimeSourceRecord
  ): Promise<void> {
    const original = structuredClone(receipt);
    const assertOriginal = () => {
      this.options.assertCurrent();
      if (!managementValuesEqual(this.options.commands.read(receipt.commandId) ?? null, original) ||
          !managementValuesEqual(selectRuntimeSourceSeed(this.options.profile, grant, true), seed) ||
          (record && !managementValuesEqual(this.options.read().records.find(row =>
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
      this.options.assertCurrent();
      identity.assertCurrent();
      if (!managementValuesEqual(selectRuntimeSourceSeed(this.options.profile, originalGrant, true), originalSeed) ||
          !managementValuesEqual(seed, originalSeed) || !managementValuesEqual(grant, originalGrant)) held();
    };
  }

  private identity(descriptor?: SecretFingerprintKdf): CapturedHostFingerprintIdentity {
    this.options.assertCurrent();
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
