import { selectRuntimeSourceSeed } from './runtimeSourceGrantAuthority.js';
import {
  prepareRuntimeSourceSelection,
  prepareOriginalRuntimeSource,
  captureRuntimeSourceSeedCurrent,
  initializeRuntimeSourceOriginals,
  observeOriginalRuntimeSourceNamespace,
  readUnfinishedRuntimeSource,
} from './verifyRuntimeSourceCandidate.js';
import type {
  RuntimeSourcePreparationOptions,
  RuntimeSourceMaterialPreparation,
} from './verifyRuntimeSourceCandidate.js';
export { selectCurrentRuntimeSourceRecord } from './runtimeSourceGrantAuthority.js';
import {
  captureRuntimeSourceRecipeOriginalInput,
  captureRuntimeSourceStructuralHistory,
  type RuntimeSourceHistoryMemo,
  originalRuntimeSourceSelectionDigest,
  RuntimeSourceUnavailable,
} from './runtimeSourceGrantAuthority.js';
import { captureManagementRuntimeSourceLauncherSelection } from './captureRuntimeProcessOrigin.js';
import { isDeepStrictEqual } from 'node:util';
import { runtimeRecipeConfigurationSchema } from './runtimeSourceContracts.js';
import { resolveRuntimeSourceRecipe } from './runtimeRecipe.js';
export {
  resolveRuntimeSourceRecipe,
  assembleRuntimeSourcePublication,
  summarizeRuntimeSource,
  runtimeSourceManagementProfile,
} from './runtimeRecipe.js';
import { ManagementCommandError } from '../management/commandRecords.js';
import { passGuard, withVerificationPass } from '../adapters/fs/verificationPass.js';
import { managementValuesEqual } from '../management/identity.js';
import {
  PreparedRuntimeSourceBase,
  PreparedRuntimeSourceSeeds,
} from './PreparedRuntimeSourceSeed.js';
import { assertRuntimeSourceQualification } from './verifyRuntimeSourceCandidate.js';
import {
  matchesRuntimeSourceRecipe,
  runtimeSourceProcessOriginSchema,
  runtimeSourceRecipeIdentity,
} from './runtimeSourceProcessOrigin.js';
import type { RuntimeSourceRecord } from '../adapters/profile/FileRuntimeSourceIndex.js';
import type { CapturedHostFingerprintIdentity } from '../adapters/profile/FileHostFingerprintIdentity.js';
import type { StoredRuntimeSourceCommand } from '../management/commandRecords.js';
import type { ProviderManagementProfile } from '../management/profile.js';
import type { SecretFingerprintKdf } from '../management/secretFingerprint.js';
import type { PreparedRuntimeSourceSeed } from './PreparedRuntimeSourceSeed.js';
import type {
  RuntimeSourceGrant,
  RuntimeSourceRecipeSelection,
  RuntimeSourceReference,
  RuntimeRecipeConfiguration,
  RuntimeSourceManagementOriginal,
  RuntimeSourcePreparationFlight,
  RuntimeSourceRecipeOriginal as RuntimeSourceRecipeOriginalValue,
} from './runtimeSourceContracts.js';

import type { RuntimeMemberProfile } from './runtimeProfile.js';
const held = (): never => {
  throw new ManagementCommandError('held');
};
type SelectedSourceProof = Readonly<{ assertCurrent(): void }>;
const recipeOriginalToken = Symbol('runtime-source-recipe-original');

/** A checking-only original issued by one real preparation owner; DTOs carry no authority. */
export class RuntimeSourceRecipeOriginal {
  readonly #owner: RuntimeSourcePreparation;
  readonly #selection: RuntimeSourceRecipeSelection;
  readonly #recipe: RuntimeMemberProfile;
  readonly #reference: RuntimeSourceReference | undefined;
  readonly #current: () => void;
  readonly #original: () => void;
  readonly #metadataCurrent: () => void;
  readonly #prepare: (assertOperation: () => void) => Promise<() => void>;
  readonly #resolve: (recipe: RuntimeMemberProfile) => RuntimeMemberProfile;
  readonly #assertHeader: (identity: CapturedHostFingerprintIdentity) => void;
  #prepared: (() => void) | undefined;
  #base: Promise<PreparedRuntimeSourceBase> | undefined;
  #baseValue: PreparedRuntimeSourceBase | undefined;
  #baseHeader: CapturedHostFingerprintIdentity | undefined;
  readonly #baseWaiters = new Set<() => void>();
  #lost = false;
  #selectionLost = false;
  constructor(
    token: symbol,
    owner: RuntimeSourcePreparation,
    input: {
      selection: RuntimeSourceRecipeSelection;
      recipe: RuntimeMemberProfile;
      reference: RuntimeSourceReference | undefined;
      assertCurrent(): void;
      assertOriginal(): void;
      assertMetadataCurrent(): void;
      prepare(assertOperation: () => void): Promise<() => void>;
      resolve(recipe: RuntimeMemberProfile): RuntimeMemberProfile;
      assertHeader(identity: CapturedHostFingerprintIdentity): void;
    }
  ) {
    if (token !== recipeOriginalToken) held();
    this.#owner = owner;
    this.#selection = input.selection;
    this.#recipe = input.recipe;
    this.#reference = input.reference;
    this.#current = input.assertCurrent;
    this.#original = input.assertOriginal;
    this.#metadataCurrent = input.assertMetadataCurrent;
    this.#prepare = input.prepare;
    this.#resolve = input.resolve;
    this.#assertHeader = input.assertHeader;
    Object.freeze(this);
  }

  get reference(): RuntimeSourceReference | undefined {
    return this.#reference === undefined ? undefined : structuredClone(this.#reference);
  }
  assertCurrent(): void {
    if (this.#lost || this.#selectionLost) held();
    try {
      this.#current();
    } catch (error) {
      this.#selectionLost = true;
      throw error;
    }
  }
  private static owned(
    owner: RuntimeSourcePreparation,
    value: RuntimeSourceRecipeOriginalValue
  ): RuntimeSourceRecipeOriginal {
    if (
      !(value instanceof RuntimeSourceRecipeOriginal) ||
      !(#owner in value) ||
      value.#owner !== owner
    )
      return held();
    return value;
  }

  static async prepare(
    owner: RuntimeSourcePreparation,
    original: RuntimeSourceRecipeOriginalValue,
    assertOperation: () => void
  ): Promise<SelectedSourceProof> {
    const value = this.owned(owner, original);
    const check = () => {
      value.assertCurrent();
      try {
        assertOperation();
      } finally {
        value.assertCurrent();
      }
    };
    check();
    const prepared = await value.#prepare(check);
    check();
    prepared();
    value.#prepared = prepared;
    // The admitted source keeps its immutable original after publication. A later
    // current-source choice must not retire a run already bound to this original.
    // Before publication the caller also retains original.assertCurrent().
    return Object.freeze({ assertCurrent: () => value.assertPreparedOriginal() });
  }
  static resolve(
    owner: RuntimeSourcePreparation,
    original: RuntimeSourceRecipeOriginalValue,
    recipe: RuntimeMemberProfile
  ): RuntimeMemberProfile {
    const value = this.owned(owner, original);
    // A caller's wrong recipe is not observed loss of the actual stored original.
    if (!matchesRuntimeSourceRecipe(recipe, value.#recipe, value.#selection)) held();
    value.assertPreparedOriginal();
    const result = value.#resolve(recipe);
    value.assertPreparedOriginal();
    return result;
  }

  static describePrepared(
    owner: RuntimeSourcePreparation,
    original: RuntimeSourceRecipeOriginalValue,
    recipe: RuntimeMemberProfile
  ) {
    const value = this.owned(owner, original);
    this.resolve(owner, original, recipe);
    return { selection: structuredClone(value.#selection), reference: value.reference };
  }
  static assertSelection(
    owner: RuntimeSourcePreparation,
    original: RuntimeSourceRecipeOriginalValue,
    expected: RuntimeSourceRecipeSelection
  ): void {
    const value = this.owned(owner, original);
    const reference =
      expected.selection.kind === 'reference' ? expected.selection.reference : undefined;
    if (
      expected.selection.kind === 'current' ||
      !isDeepStrictEqual(expected.slot, value.#selection.slot) ||
      !isDeepStrictEqual(expected.scope, value.#selection.scope) ||
      expected.projectPath !== value.#selection.projectPath ||
      !isDeepStrictEqual(reference, value.#reference)
    )
      held();
    value.assertCurrent();
  }

  static assertOriginalSelection(
    owner: RuntimeSourcePreparation,
    original: RuntimeSourceRecipeOriginalValue,
    expected: RuntimeSourceRecipeSelection
  ): void {
    const value = this.owned(owner, original);
    const reference =
      expected.selection.kind === 'reference' ? expected.selection.reference : undefined;
    if (
      expected.selection.kind === 'current' ||
      !isDeepStrictEqual(expected.slot, value.#selection.slot) ||
      !isDeepStrictEqual(expected.scope, value.#selection.scope) ||
      expected.projectPath !== value.#selection.projectPath ||
      !isDeepStrictEqual(reference, value.#reference)
    )
      held();
    if (value.#lost) held();
    try {
      value.#original();
    } catch (error) {
      value.#lost = true;
      throw error;
    }
  }
  static async prepareLauncher(
    owner: RuntimeSourcePreparation,
    original: RuntimeSourceRecipeOriginalValue,
    recipe: RuntimeMemberProfile,
    identity: CapturedHostFingerprintIdentity,
    assertOperation: () => void,
    nativeOrigin: boolean
  ) {
    const value = this.owned(owner, original);
    const originalRecipe = structuredClone(recipe);
    const preparing = () => {
      if (!isDeepStrictEqual(recipe, originalRecipe)) held();
      assertOperation();
      if (!isDeepStrictEqual(recipe, originalRecipe)) held();
    };
    const prepared = value.#prepared
      ? Object.freeze({ assertCurrent: () => value.assertPreparedOriginal() })
      : await this.prepare(owner, original, preparing);
    preparing();
    const resolved = this.resolve(owner, original, recipe);
    identity.assertCurrent();
    value.#assertHeader(identity);
    const reference = value.#reference;
    const required =
      reference !== undefined &&
      nativeOrigin &&
      value.#recipe.windowsBroker !== undefined &&
      !(value.#recipe.provider === 'opencode' && value.#recipe.nativeGeneration === 'v2');
    let base: PreparedRuntimeSourceBase | undefined;
    if (required && value.#recipe.provider === 'opencode') {
      if (value.#baseHeader && value.#baseHeader.value !== identity.value) held();
      value.#baseHeader ??= identity;
      value.#baseWaiters.add(preparing);
      try {
        const current = () => {
          prepared.assertCurrent();
          let live = false;
          for (const waiter of value.#baseWaiters) {
            try {
              waiter();
              live = true;
            } catch {
              value.#baseWaiters.delete(waiter);
            }
          }
          if (!live) held();
          prepared.assertCurrent();
        };
        value.#base ??= PreparedRuntimeSourceBase.create(
          value.#recipe,
          identity,
          prepared.assertCurrent,
          current
        );
        const pending = value.#base;
        try {
          base = await pending;
        } catch (error) {
          if (value.#base === pending) value.#base = undefined;
          throw error;
        }
        base.read(value.#recipe, identity);
        value.#baseValue = base;
      } finally {
        value.#baseWaiters.delete(preparing);
      }
    }
    preparing();
    const assertCurrent = () => {
      prepared.assertCurrent();
      if (!isDeepStrictEqual(recipe, originalRecipe)) held();
      identity.assertCurrent();
      value.#assertHeader(identity);
      base?.read(value.#recipe, identity);
      prepared.assertCurrent();
    };
    // Project the qualified connection; keep the raw recipe immutable for source identity.
    const readProcessOrigin = () => {
      assertCurrent();
      if (!required || !reference) return undefined;
      const origin = runtimeSourceProcessOriginSchema.parse({
        ...reference,
        ...(resolved.provider === 'claude' && resolved.claudeConnection ? { claudeConnection: resolved.claudeConnection } : {}),
        ...(recipe.runtimeTransport ? { runtimeTransport: recipe.runtimeTransport } : {}),
        origin: {
          kind: 'runtime',
          scope: value.#selection.scope,
          projectPath: value.#selection.projectPath,
          teamId: value.#selection.scope.teamId,
          memberId: recipe.memberId,
          ...(base
            ? base.read(value.#recipe, identity)
            : { recipeIdentity: runtimeSourceRecipeIdentity(value.#recipe) }),
        },
      });
      assertCurrent();
      return origin;
    };
    assertCurrent();
    return Object.freeze({ assertCurrent, readProcessOrigin });
  }
  static preparedOrigin(
    owner: RuntimeSourcePreparation,
    original: RuntimeSourceRecipeOriginalValue,
    recipe: RuntimeMemberProfile,
    nativeOrigin: boolean
  ) {
    const value = this.owned(owner, original);
    const resolved = this.resolve(owner, original, recipe);
    if (
      !value.#reference ||
      !nativeOrigin ||
      !value.#recipe.windowsBroker ||
      (value.#recipe.provider === 'opencode' && value.#recipe.nativeGeneration === 'v2')
    )
      return undefined;
    const identity =
      value.#recipe.provider === 'opencode'
        ? (value.#baseValue ?? held()).read(value.#recipe, value.#baseHeader ?? held())
        : { recipeIdentity: runtimeSourceRecipeIdentity(value.#recipe) };
    value.assertPreparedOriginal();
    return runtimeSourceProcessOriginSchema.parse({
      ...value.#reference,
      ...(resolved.provider === 'claude' && resolved.claudeConnection ? { claudeConnection: resolved.claudeConnection } : {}),
      ...(recipe.runtimeTransport ? { runtimeTransport: recipe.runtimeTransport } : {}),
      origin: {
        kind: 'runtime',
        scope: value.#selection.scope,
        projectPath: value.#selection.projectPath,
        teamId: value.#selection.scope.teamId,
        memberId: recipe.memberId,
        ...identity,
      },
    });
  }

  static projectConfiguration(
    owner: RuntimeSourcePreparation,
    original: RuntimeSourceRecipeOriginalValue,
    project: (recipe: RuntimeMemberProfile) => RuntimeRecipeConfiguration
  ): RuntimeRecipeConfiguration {
    const value = this.owned(owner, original);
    const current = () => {
      value.assertCurrent();
      value.#metadataCurrent();
      value.assertCurrent();
    };
    current();
    const recipe = value.#resolve(structuredClone(value.#recipe));
    current();
    const projected = project(recipe);
    if (
      projected &&
      typeof projected === 'object' &&
      typeof Reflect.get(projected, 'then') === 'function'
    ) {
      void Promise.resolve(projected).catch(() => {});
      return held();
    }
    const result = structuredClone(projected);
    if (!runtimeRecipeConfigurationSchema.safeParse(result).success) held();
    current();
    if (result.provider !== recipe.provider) held();
    return result;
  }
  private assertPreparedOriginal(): void {
    if (this.#lost) held();
    const prepared = this.#prepared ?? held();
    try {
      withVerificationPass(() => passGuard(this, prepared));
    } catch (error) {
      this.#lost = true;
      throw error;
    }
  }
}

/** Deferred proof preparation only; it owns no native check, command claim or index write. */
export class RuntimeSourcePreparation {
  readonly proofs = new PreparedRuntimeSourceSeeds();
  private initialized = false;
  private initialization: Promise<void> | undefined;
  private readonly operations = new Set<Promise<void>>();
  private sealed = false;
  private originalsLost = false;
  private readonly historyMemo: RuntimeSourceHistoryMemo = {};
  private readonly seedCurrentGuards = new Map<
    string,
    {
      grant: RuntimeSourceGrant;
      seed: ProviderManagementProfile;
      fingerprintKdf: SecretFingerprintKdf;
      guard: () => void;
    }
  >();
  constructor(private readonly options: RuntimeSourcePreparationOptions) {}
  /** Whole history and checking-only Header reads; no material, Header creation or native work. */
  initializeMetadata(): SelectedSourceProof {
    this.assertSelectedCurrent();
    const history = this.captureStructuralHistory();
    this.assertSelectedCurrent();
    return Object.freeze({
      assertCurrent: () => {
        history.assertCurrent();
      },
    });
  }

  /**
   * Original receipt namespace only; never prepares material or admits a runnable profile.
   * Returns undefined for a retained Claude/Codex source, whose readback needs cold restoration.
   */
  observeOriginalOpenCodeSource(profileId: string, configRevision: string) {
    return observeOriginalRuntimeSourceNamespace(
      this.options,
      () => this.captureStructuralHistory(),
      () => this.assertSelectedCurrent(),
      profileId,
      configRevision
    );
  }
  private assertLeaseOriginal(): void {
    if (this.originalsLost) held();
    try {
      this.options.assertOriginal();
    } catch (error) {
      this.originalsLost = true;
      throw error;
    }
  }

  private assertParentOriginal(): void {
    if (this.originalsLost) held();
    try {
      this.assertLeaseOriginal();
      if (!isDeepStrictEqual(this.options.profile, this.options.originalProfile)) held();
      this.assertLeaseOriginal();
    } catch (error) {
      this.originalsLost = true;
      throw error;
    }
  }
  private assertSelectedCurrent(): void {
    this.assertParentOriginal();
    try {
      this.assertCurrent();
    } finally {
      this.assertParentOriginal();
    }
  }

  private captureStructuralHistory() {
    return captureRuntimeSourceStructuralHistory({
      commands: this.options.commands,
      read: this.options.readOriginal,
      ...(this.options.stateSignature ? { stateSignature: this.options.stateSignature } : {}),
      memo: this.historyMemo,
      validatePublication: this.options.validatePublication,
      assertOriginal: () => this.assertParentOriginal(),
      loseOriginal: () => {
        this.originalsLost = true;
      },
    });
  }
  captureManagementLauncherSourceSelection(
    coordinates: Pick<ProviderManagementProfile, 'profileId' | 'configRevision'>,
    supplied?: ProviderManagementProfile
  ): RuntimeSourceManagementOriginal {
    return captureManagementRuntimeSourceLauncherSelection(
      {
        profile: this.options.profile,
        proofs: this.proofs,
        assertCurrent: () => this.assertSelectedCurrent(),
        captureHistory: () => this.captureStructuralHistory(),
        captureOriginalFingerprintIdentity: this.options.captureOriginalFingerprintIdentity,
        track: (run, guard) => this.trackSelectedPreparation(run, guard),
      },
      coordinates,
      supplied
    );
  }
  private trackSelectedPreparation<T>(
    run: (assertCurrent: () => void) => Promise<T>,
    assertOperation: () => void
  ): RuntimeSourcePreparationFlight<T> {
    const dependency = Promise.withResolvers<void>();
    const settlement = Promise.withResolvers<Readonly<{ confirmed: true }>>();
    this.operations.add(dependency.promise);
    const current = () => {
      this.assertSelectedCurrent();
      const checked: unknown = assertOperation();
      if (checked !== undefined) {
        void Promise.resolve(checked).catch(() => {});
        held();
      }
      this.assertSelectedCurrent();
    };
    let result: Promise<T>;
    try {
      result = run(current);
    } catch (error) {
      result = Promise.reject(error);
    }
    const finish = () => {
      this.operations.delete(dependency.promise);
      dependency.resolve();
      settlement.resolve(Object.freeze({ confirmed: true }));
    };
    void result.then(finish, finish);
    return Object.freeze({ result, settlement: settlement.promise });
  }

  /** Checking-only configuration work participates in the existing owner's actual settlement. */
  observeConfiguration<T>(read: (assertCurrent: () => void) => Promise<T>): Promise<T> {
    return this.trackSelectedPreparation(read, () => {}).result;
  }

  /** Exact record verification uses this same owner's selected-preparation settlement. */
  prepareOriginalRecord(record: RuntimeSourceRecord, assertOperation: () => void): Promise<void> {
    return this.trackSelectedPreparation(current => this.prepareOriginal(record.grant,
      selectRuntimeSourceSeed(this.options.profile, record.grant, true),
      this.receipt(record.commandId), record, current), assertOperation).result;
  }

  captureRecipeSelection(raw: RuntimeSourceRecipeSelection): RuntimeSourceRecipeOriginal {
    const input = captureRuntimeSourceRecipeOriginalInput(
      {
        profile: this.options.profile,
        originalProfile: this.options.originalProfile,
        proofs: this.proofs,
        assertCurrent: () => this.assertSelectedCurrent(),
        captureHistory: () => this.captureStructuralHistory(),
        captureOriginalFingerprintIdentity: this.options.captureOriginalFingerprintIdentity,
        assertQualification: assertRuntimeSourceQualification,
        resolveRecipe: resolveRuntimeSourceRecipe,
      },
      raw
    );
    return new RuntimeSourceRecipeOriginal(recipeOriginalToken, this, input);
  }
  prepareRecipeSelection(original: RuntimeSourceRecipeOriginalValue, assertOperation: () => void) {
    return this.trackSelectedPreparation(
      (current) => RuntimeSourceRecipeOriginal.prepare(this, original, current),
      assertOperation
    );
  }

  assertRecipeSelection(
    original: RuntimeSourceRecipeOriginalValue,
    expected: RuntimeSourceRecipeSelection
  ): void {
    RuntimeSourceRecipeOriginal.assertSelection(this, original, expected);
  }
  assertRecipeOriginal(
    original: RuntimeSourceRecipeOriginalValue,
    expected: RuntimeSourceRecipeSelection
  ): void {
    RuntimeSourceRecipeOriginal.assertOriginalSelection(this, original, expected);
  }
  prepareLauncherRecipeSelection(
    original: RuntimeSourceRecipeOriginalValue,
    recipe: RuntimeMemberProfile,
    identity: CapturedHostFingerprintIdentity,
    assertOperation: () => void,
    nativeOrigin: boolean
  ) {
    return this.trackSelectedPreparation(
      (current) =>
        RuntimeSourceRecipeOriginal.prepareLauncher(
          this,
          original,
          recipe,
          identity,
          current,
          nativeOrigin
        ),
      assertOperation
    );
  }

  resolvePreparedRecipe(
    original: RuntimeSourceRecipeOriginalValue,
    recipe: RuntimeMemberProfile
  ): RuntimeMemberProfile {
    return RuntimeSourceRecipeOriginal.resolve(this, original, recipe);
  }
  projectRecipeConfiguration(
    original: RuntimeSourceRecipeOriginalValue,
    project: (recipe: RuntimeMemberProfile) => RuntimeRecipeConfiguration
  ): RuntimeRecipeConfiguration {
    return RuntimeSourceRecipeOriginal.projectConfiguration(this, original, project);
  }
  describePreparedRecipe(original: RuntimeSourceRecipeOriginalValue, recipe: RuntimeMemberProfile) {
    return RuntimeSourceRecipeOriginal.describePrepared(this, original, recipe);
  }

  preparedProcessOrigin(
    original: RuntimeSourceRecipeOriginalValue,
    recipe: RuntimeMemberProfile,
    nativeOrigin: boolean
  ) {
    return RuntimeSourceRecipeOriginal.preparedOrigin(this, original, recipe, nativeOrigin);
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
    try {
      this.options.assertCurrent();
    } finally {
      this.assertLeaseOriginal();
    }
    if (this.sealed) held();
  }

  get isInitialized(): boolean {
    this.assertCurrent();
    return this.initialized;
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
      await initializeRuntimeSourceOriginals(this.materialContext());
      this.initialized = true;
    });
    return this.initialization;
  }
  prepare(
    grant: RuntimeSourceGrant,
    commandId?: string,
    publication = false,
    assertCommandOriginal?: () => void
  ): Promise<void> {
    if (this.sealed) return Promise.reject(new ManagementCommandError('held'));
    const settlement = Promise.withResolvers<void>();
    this.operations.add(settlement.promise);
    const result = prepareRuntimeSourceSelection(
      this.materialContext(),
      grant,
      commandId,
      publication,
      assertCommandOriginal
    );
    void result.catch(() => {});
    return result.finally(() => {
      this.operations.delete(settlement.promise);
      settlement.resolve();
    });
  }

  current(seed: ProviderManagementProfile, grant: RuntimeSourceGrant): PreparedRuntimeSourceSeed {
    const identity = this.identity();
    const assertOriginal = this.seedCurrent(grant, seed, identity);
    return this.proofs.current(seed, identity.value.fingerprintKdf, assertOriginal);
  }
  /** A retained chain keeps the first actual receipt anchor; a new chain uses a strong proof. */
  initialRevision(grant: RuntimeSourceGrant, seed: ProviderManagementProfile): string {
    const first = this.options.read().records.find((row) => row.grant.targetId === grant.targetId);
    const original = first ? this.receipt(first.commandId) : readUnfinishedRuntimeSource(this.options.commands, grant);
    if (original) {
      const identity = this.identity();
      const assertOriginal = this.seedCurrent(grant, seed, identity);
      if (
        original.selectionDigest !==
        originalRuntimeSourceSelectionDigest(original, grant, seed, this.proofs, assertOriginal)
      )
        throw new RuntimeSourceUnavailable();
      return original.selectionDigest;
    }
    return this.current(seed, grant).selectionDigest(grant);
  }
  private prepareOriginal(
    grant: RuntimeSourceGrant,
    seed: ProviderManagementProfile,
    receipt: StoredRuntimeSourceCommand,
    record?: RuntimeSourceRecord,
    assertCommandOriginal?: () => void
  ): Promise<void> {
    return prepareOriginalRuntimeSource(
      this.materialContext(),
      grant,
      seed,
      receipt,
      record,
      assertCommandOriginal
    );
  }

  seedCurrent(
    grant: RuntimeSourceGrant,
    seed: ProviderManagementProfile,
    identity: CapturedHostFingerprintIdentity
  ): () => void {
    const key = JSON.stringify([
      grant.targetId,
      seed.provider,
      seed.profileId,
      seed.configRevision,
      identity.value.fingerprintKdf,
    ]);
    const existing = this.seedCurrentGuards.get(key);
    if (existing) {
      if (
        !managementValuesEqual(existing.grant, grant) ||
        !managementValuesEqual(existing.seed, seed) ||
        !managementValuesEqual(existing.fingerprintKdf, identity.value.fingerprintKdf)
      )
        held();
      return existing.guard;
    }
    const guard = captureRuntimeSourceSeedCurrent(this.materialContext(), grant, seed, identity);
    this.seedCurrentGuards.set(key, {
      grant: structuredClone(grant),
      seed: structuredClone(seed),
      fingerprintKdf: structuredClone(identity.value.fingerprintKdf),
      guard,
    });
    return guard;
  }
  private materialContext(): RuntimeSourceMaterialPreparation {
    return {
      options: this.options,
      proofs: this.proofs,
      assertCurrent: () => this.assertCurrent(),
      assertOriginal: () => this.assertLeaseOriginal(),
      initializeMetadata: () => this.initializeMetadata(),
      prepareOriginal: (...args) => this.prepareOriginal(...args),
      identity: (descriptor) => this.identity(descriptor),
      seedCurrent: (...args) => this.seedCurrent(...args),
      receipt: (commandId) => this.receipt(commandId),
      unfinished: (grant) => readUnfinishedRuntimeSource(this.options.commands, grant),
    };
  }

  identity(descriptor?: SecretFingerprintKdf): CapturedHostFingerprintIdentity {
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

}
