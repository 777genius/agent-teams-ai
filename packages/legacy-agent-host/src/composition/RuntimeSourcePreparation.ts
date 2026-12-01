import { isDeepStrictEqual } from 'node:util';
import { publishRuntimeSourceSchema, runtimeSourceNativeExecutableDigest,
  runtimeSourceRecipeSelectionSchema } from './runtimeSourceContracts.js';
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
  RuntimeSourceUnavailable, selectRuntimeSourceSeed, runtimeSourceGrantMatchesScope,
  assertRuntimeSourceScopeAvailable, runtimeSourceNativeIdentityMatches,
} from './runtimeSourceGrantAuthority.js';
import { assertRuntimeSourceQualification } from './verifyRuntimeSourceCandidate.js';
import { runtimeMemberProfileSchema } from './runtimeProfile.js';
import type { FileRuntimeSourceIndex, RuntimeSourceRecord } from '../adapters/profile/FileRuntimeSourceIndex.js';
import type { CapturedHostFingerprintIdentity } from '../adapters/profile/FileHostFingerprintIdentity.js';
import type { ManagementCommandStore, StoredRuntimeSourceCommand } from '../management/commandRecords.js';
import type { ProviderManagementProfile } from '../management/profile.js';
import type { SecretFingerprintKdf } from '../management/secretFingerprint.js';
import type { PreparedRuntimeSourceSeed } from './PreparedRuntimeSourceSeed.js';
import type { RuntimeSourceGrant, RuntimeSourceRecipeSelection, RuntimeSourceReference,
  RuntimeSourceTeamScope, RuntimeSourceRecipeOriginal as RuntimeSourceRecipeOriginalValue } from './runtimeSourceContracts.js';
import type { TeamHostProfile } from './teamHostProfile.js';
import type { RuntimeMemberProfile } from './runtimeProfile.js';

const held = (): never => { throw new ManagementCommandError('held'); };
type Index = ReturnType<FileRuntimeSourceIndex['read']>;
type SelectedSourceProof = Readonly<{ assertCurrent(): void }>;
const recipeOriginalToken = Symbol('runtime-source-recipe-original');
const recipeLabels = ['teamId', 'memberId', 'principalId', 'sessionId', 'generation', 'configRevision'] as const;

/** A checking-only original issued by one real preparation owner; DTOs carry no authority. */
export class RuntimeSourceRecipeOriginal {
  readonly #owner: RuntimeSourcePreparation;
  readonly #selection: RuntimeSourceRecipeSelection;
  readonly #recipe: RuntimeMemberProfile;
  readonly #reference: RuntimeSourceReference | undefined;
  readonly #current: () => void;
  readonly #prepare: (assertOperation: () => void) => Promise<() => void>;
  readonly #resolve: (recipe: RuntimeMemberProfile) => RuntimeMemberProfile;
  #prepared: (() => void) | undefined;
  #lost = false;

  constructor(token: symbol, owner: RuntimeSourcePreparation, input: {
    selection: RuntimeSourceRecipeSelection; recipe: RuntimeMemberProfile;
    reference: RuntimeSourceReference | undefined; assertCurrent(): void;
    prepare(assertOperation: () => void): Promise<() => void>;
    resolve(recipe: RuntimeMemberProfile): RuntimeMemberProfile;
  }) {
    if (token !== recipeOriginalToken) held();
    this.#owner = owner;
    this.#selection = input.selection;
    this.#recipe = input.recipe;
    this.#reference = input.reference;
    this.#current = input.assertCurrent;
    this.#prepare = input.prepare;
    this.#resolve = input.resolve;
    Object.freeze(this);
  }

  get reference(): RuntimeSourceReference | undefined {
    return this.#reference === undefined ? undefined : structuredClone(this.#reference);
  }

  assertCurrent(): void {
    if (this.#lost) held();
    try { this.#current(); } catch (error) { this.#lost = true; throw error; }
  }

  private static owned(owner: RuntimeSourcePreparation, value: RuntimeSourceRecipeOriginalValue): RuntimeSourceRecipeOriginal {
    if (!(value instanceof RuntimeSourceRecipeOriginal) || !(#owner in value) || value.#owner !== owner) return held();
    return value;
  }

  static async prepare(owner: RuntimeSourcePreparation, original: RuntimeSourceRecipeOriginalValue,
    assertOperation: () => void): Promise<SelectedSourceProof> {
    const value = this.owned(owner, original);
    const check = () => {
      value.assertCurrent();
      try { assertOperation(); } finally { value.assertCurrent(); }
    };
    check();
    const prepared = await value.#prepare(check);
    check();
    prepared();
    value.#prepared = prepared;
    return Object.freeze({ assertCurrent: () => value.assertPrepared() });
  }

  static resolve(owner: RuntimeSourcePreparation, original: RuntimeSourceRecipeOriginalValue,
    recipe: RuntimeMemberProfile): RuntimeMemberProfile {
    const value = this.owned(owner, original);
    // A caller's wrong recipe is not observed loss of the actual stored original.
    const supplied = { ...recipe }, expected = { ...value.#recipe };
    if (value.#selection.slot.kind === 'template') {
      if (recipe.teamId !== value.#selection.scope.teamId) held();
      for (const key of recipeLabels) { Reflect.deleteProperty(supplied, key); Reflect.deleteProperty(expected, key); }
    }
    if (!isDeepStrictEqual(supplied, expected)) held();
    value.assertPrepared();
    const result = value.#resolve(recipe);
    value.assertPrepared();
    return result;
  }

  private assertPrepared(): void {
    this.assertCurrent();
    (this.#prepared ?? held())();
    this.assertCurrent();
  }
}

function immutableSourceCommand(row: StoredRuntimeSourceCommand) {
  const { phase: _phase, resourceHeld: _held, nativeVersion: _native,
    seedNativeVersion: _seedNative, reason: _reason, ...original } = row;
  return original;
}

/** Deferred proof preparation only; it owns no native check, command claim or index write. */
export class RuntimeSourcePreparation {
  readonly proofs = new PreparedRuntimeSourceSeeds();
  private initialized = false;
  private initialization: Promise<void> | undefined;
  private readonly operations = new Set<Promise<void>>();
  private sealed = false;
  private originalsLost = false;

  constructor(private readonly options: {
    profile: TeamHostProfile;
    originalProfile: TeamHostProfile;
    commands: ManagementCommandStore;
    read(): Index;
    readOriginal(): Index;
    assertCurrent(): void;
    assertOriginal(): void;
    captureFingerprintIdentity?(): CapturedHostFingerprintIdentity;
    captureOriginalFingerprintIdentity?(saved: StoredRuntimeSourceCommand): CapturedHostFingerprintIdentity;
  }) {}

  /** Whole history and checking-only Header reads; no material, Header creation or native work. */
  initializeMetadata(): SelectedSourceProof {
    this.assertSelectedCurrent();
    const history = this.captureHistory();
    this.assertSelectedCurrent();
    return Object.freeze({ assertCurrent: () => { history.assertCurrent(); } });
  }

  private assertLeaseOriginal(): void {
    if (this.originalsLost) held();
    try { this.options.assertOriginal(); }
    catch (error) { this.originalsLost = true; throw error; }
  }

  private assertParentOriginal(): void {
    if (this.originalsLost) held();
    try {
      this.assertLeaseOriginal();
      if (!isDeepStrictEqual(this.options.profile, this.options.originalProfile)) held();
      this.assertLeaseOriginal();
    } catch (error) { this.originalsLost = true; throw error; }
  }

  private assertSelectedCurrent(): void {
    this.assertParentOriginal();
    try { this.assertCurrent(); } finally { this.assertParentOriginal(); }
  }

  private metadataFrame() {
    this.assertParentOriginal();
    try {
      const rows = [...this.options.commands.list()].filter((row): row is StoredRuntimeSourceCommand =>
        row.kind === 'runtime.source');
      // The preliminary row selects an existing Header; its canonical receipt read follows that pin.
      const headers = rows.flatMap(row => {
        if (row.selectionFingerprintKdf === undefined) return [];
        const identity = this.options.captureOriginalFingerprintIdentity?.(row) ?? held();
        identity.assertCurrent();
        if (!isDeepStrictEqual(identity.value.fingerprintKdf, row.selectionFingerprintKdf)) held();
        return [{ commandId: row.commandId, identity }];
      });
      const index = this.options.readOriginal();
      for (const row of rows) {
        if (!isDeepStrictEqual(this.options.commands.read(row.commandId), row)) held();
        if (row.selectionFingerprintKdf !== undefined) readStoredRuntimeSourcePublication(row);
        if (row.phase === 'published' && !index.records.some(record =>
          record.commandId === row.commandId && record.revision === row.revision)) held();
      }
      for (const record of index.records)
        if (!rows.some(row => row.commandId === record.commandId)) held();
      for (const { identity } of headers) identity.assertCurrent();
      this.assertParentOriginal();
      return { index, rows, headers };
    } catch (error) { this.originalsLost = true; throw error; }
  }

  private captureHistory() {
    const frame = this.metadataFrame();
    const assertCurrent = () => {
      this.assertParentOriginal();
      try {
        // Only immutable indexed receipts are retained by the shared lifetime. Unfinished
        // commands keep their original identity while their existing owner advances phase.
        for (const header of frame.headers)
          if (frame.index.records.some(record => record.commandId === header.commandId))
            header.identity.assertCurrent();
        const next = this.metadataFrame();
        for (const record of frame.index.records)
          if (!isDeepStrictEqual(next.index.records.find(row => row.commandId === record.commandId), record)) held();
        for (const row of frame.rows) {
          const current = next.rows.find(value => value.commandId === row.commandId);
          if (!current || !isDeepStrictEqual(immutableSourceCommand(current), immutableSourceCommand(row))) held();
          if (frame.index.records.some(record => record.commandId === row.commandId) &&
              !isDeepStrictEqual(current, row)) held();
        }
        return next.index;
      } catch (error) { this.originalsLost = true; throw error; }
    };
    return { ...frame, assertCurrent };
  }

  captureRecipeSelection(raw: RuntimeSourceRecipeSelection): RuntimeSourceRecipeOriginal {
    const selection = runtimeSourceRecipeSelectionSchema.parse(raw);
    const runtime = this.options.originalProfile.runtime;
    const recipe = (selection.slot.kind === 'member' ? runtime?.members : runtime?.providerTemplates)?.[selection.slot.index] ?? held();
    if (selection.slot.kind === 'member' && recipe.teamId !== selection.scope.teamId) held();
    this.assertSelectedCurrent();
    const history = this.captureHistory();
    const choice = selection.selection;
    const record = choice.kind === 'current'
      ? selectCurrentRuntimeSourceRecord(history.index, selection.scope, selection.projectPath, recipe.provider)
      : history.index.records.find(row => row.grant.targetId === choice.reference.sourceId &&
          row.revision === choice.reference.revision);
    if (choice.kind === 'reference' && !record) held();
    if (record && (record.grant.runtimeId !== recipe.provider ||
        !runtimeSourceGrantMatchesScope(record.grant, selection.scope, selection.projectPath))) held();
    if (record) assertRuntimeSourceScopeAvailable(this.options.profile, record.grant, selection.scope, selection.projectPath);
    const reference = record ? { sourceId: record.grant.targetId, revision: record.revision } : undefined;
    const receipt = record ? history.rows.find(row => row.commandId === record.commandId) ?? held() : undefined;
    let seed: ProviderManagementProfile | undefined;
    if (record) {
      try { seed = structuredClone(selectRuntimeSourceSeed(this.options.profile, record.grant, true)); }
      catch (error) { if (!(error instanceof RuntimeSourceUnavailable)) throw error; }
    }
    // This shared guard has no current-pointer relation, caller cutoff or preparation seal.
    const stable = () => {
      history.assertCurrent();
      if (record && seed && !isDeepStrictEqual(selectRuntimeSourceSeed(this.options.profile, record.grant, true), seed)) held();
    };
    const assertSelection = () => {
      const current = history.assertCurrent();
      if (choice.kind === 'current') {
        const selected = selectCurrentRuntimeSourceRecord(current, selection.scope, selection.projectPath, recipe.provider);
        if (!isDeepStrictEqual(selected, record)) held();
      }
    };
    const qualified = () => {
      stable();
      if (!record || !receipt) return;
      if (!seed) throw new RuntimeSourceUnavailable();
      if (receipt.selectionDigest !== originalRuntimeSourceSelectionDigest(receipt, record.grant, seed, this.proofs))
        throw new RuntimeSourceUnavailable();
      assertRuntimeSourceQualification(seed, record.candidate);
      if (record.candidate.nativeCli && !runtimeSourceNativeIdentityMatches(seed, record.candidate, receipt)) held();
    };
    const original = new RuntimeSourceRecipeOriginal(recipeOriginalToken, this, {
      selection, recipe: structuredClone(recipe), reference, assertCurrent: assertSelection,
      prepare: async assertOperation => {
        stable();
        assertOperation();
        if (record && receipt) {
          if (!seed) throw new RuntimeSourceUnavailable();
          if (receipt.selectionFingerprintKdf !== undefined)
            await this.proofs.prepare(seed, receipt.selectionFingerprintKdf, stable, assertOperation);
        }
        qualified();
        assertOperation();
        return qualified;
      },
      resolve: selected => record && seed ? resolveRuntimeSourceRecipe(record, seed, selected) : structuredClone(selected),
    });
    original.assertCurrent();
    this.assertSelectedCurrent();
    return original;
  }

  prepareRecipeSelection(original: RuntimeSourceRecipeOriginalValue, assertOperation: () => void) {
    const dependency = Promise.withResolvers<void>();
    const settlement = Promise.withResolvers<Readonly<{ confirmed: true }>>();
    this.operations.add(dependency.promise);
    const result = RuntimeSourceRecipeOriginal.prepare(this, original, () => {
      this.assertSelectedCurrent();
      const checked: unknown = assertOperation();
      if (checked !== undefined) { void Promise.resolve(checked).catch(() => {}); held(); }
      this.assertSelectedCurrent();
    });
    const finish = () => {
      this.operations.delete(dependency.promise);
      dependency.resolve();
      settlement.resolve(Object.freeze({ confirmed: true }));
    };
    void result.then(finish, finish);
    return Object.freeze({ result, settlement: settlement.promise });
  }

  resolvePreparedRecipe(original: RuntimeSourceRecipeOriginalValue, recipe: RuntimeMemberProfile): RuntimeMemberProfile {
    return RuntimeSourceRecipeOriginal.resolve(this, original, recipe);
  }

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
    if (this.sealed || this.originalsLost) held();
    this.assertLeaseOriginal();
    try { this.options.assertCurrent(); } finally { this.assertLeaseOriginal(); }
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
      this.assertLeaseOriginal();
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

/** Pure pointer selection; the real owner separately checks scope, history and material. */
export function selectCurrentRuntimeSourceRecord(index: Index, scope: RuntimeSourceTeamScope,
  projectPath: string, provider: RuntimeMemberProfile['provider']): RuntimeSourceRecord | undefined {
  const available = index.current.map(pointer => index.records.find(row => row.revision === pointer.revision)!)
    .filter(record => record.grant.runtimeId === provider && runtimeSourceGrantMatchesScope(record.grant, scope, projectPath));
  const project = available.filter(record => record.grant.projectPath === projectPath);
  const selected = project.length ? project : available.filter(record => record.grant.projectPath === null);
  if (selected.length > 1) held();
  return selected[0];
}

/** Existing recipe projection after the caller has qualified this exact record and seed. */
export function resolveRuntimeSourceRecipe(record: RuntimeSourceRecord, seed: ProviderManagementProfile,
  recipe: RuntimeMemberProfile): RuntimeMemberProfile {
  if (seed.provider !== recipe.provider || seed.executable.sha256 !== recipe.executable.sha256)
    throw new RuntimeSourceUnavailable();
  if (recipe.provider === 'opencode' && seed.provider === 'opencode' &&
      ((recipe.nativeGeneration ?? 'v1') !== (seed.nativeGeneration ?? 'v1') ||
        recipe.embedded?.manifestSha256 !== seed.embedded?.manifestSha256)) throw new RuntimeSourceUnavailable();
  return runtimeMemberProfileSchema.parse({
    ...(recipe.provider === 'opencode' ? applyOpenCodeRuntimeSource(recipe, record.candidate) : structuredClone(recipe)),
    ...(recipe.provider === 'codex' && record.candidate.nativeCli
      ? { protocolRevision: record.candidate.nativeCli.version } : {}),
    executable: record.candidate.executable,
    ...(seed.provider === 'codex' ? {
      protocolRevision: qualifiedCodexProtocolRevision(record.candidate.nativeCli?.version ?? seed.protocolRevision),
    } : {}),
  });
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
