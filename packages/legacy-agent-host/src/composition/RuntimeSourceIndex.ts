import { captureRuntimeSourceTransport } from './captureRuntimeSourceTransport.js';
import { retainedRuntimeAccountTemplateProfileId } from './runtimeAccountTemplateView.js';
import { readRuntimeSourceCurrentConfiguration } from './runtimeSourceConfiguration.js';
import {
  bindLegacyRuntimeSourceGrant,
  legacyRuntimeSourceProcessOrigin,
  runtimeSourceManagementOrigin,
  legacyRetainedManagementProfiles,
  retainedRuntimeSourceManagementState,
  currentRuntimeSourceRecipeReference,
  readLegacyRuntimeSourceRecipe,
  captureRuntimeSourcePendingIntent,
} from './runtimeRecipe.js';
import {
  publishRuntimeSourceCandidate,
  refreshRuntimeSourceConfiguration,
  captureRuntimeSourcePublicationInput,
  recoverRuntimeSourcePublication,
  readRuntimeSourcePublicationSnapshot,
  readRuntimeSourceManagementOriginal,
  readLegacyRuntimeSourceCurrent,
  readLegacyRuntimeSourceLookup,
  readLegacyRuntimeSourceRetained,
} from './createRuntimeSourceMethods.js';
import type {
  RuntimeSourceIndexOptions,
  RuntimeSourcePublicationPorts,
} from './createRuntimeSourceMethods.js';
import {
  FileRuntimeSourceIndex,
  createRuntimeSourceHistoryValidator,
} from '../adapters/profile/FileRuntimeSourceIndex.js';
import { FileManagementCommandStore } from '../adapters/providers/FileManagementCommandStore.js';
import { passObservation, verificationBarrier, withVerificationPass } from '../adapters/fs/verificationPass.js';
import {
  closeRuntimeSourceCheck,
  assertRuntimeSourceOriginal,
  canRetireRuntimeSourceCustody,
  runRuntimeSourceCustodyOperation,
} from '../adapters/providers/RuntimeSourceNativeVersion.js';
import type { RuntimeSourceCustody } from '../adapters/providers/RuntimeSourceNativeVersion.js';
import { ManagementCommandError } from '../management/commandRecords.js';
import { readInstalledRuntimeSourceAuthority } from './readProfile.js';
import { managementValuesEqual } from '../management/identity.js';
import {
  RuntimeSourcePreparation,
  summarizeRuntimeSource,
  runtimeSourceManagementProfile,
  resolveRuntimeSourceRecipe,
} from './RuntimeSourcePreparation.js';
import type { CapturedHostFingerprintIdentity } from '../adapters/profile/FileHostFingerprintIdentity.js';
import {
  runtimeSourcePublishInputSchema,
  runtimeSourceInputLookupSchema,
  runtimeSourceInputReadSchema,
  emptyRuntimeSourceRevision,
} from './runtimeSourceContracts.js';
import {
  assertRuntimeSourceOriginalGrant,
  readRuntimeSourceFamilyOriginals,
  readCurrentRuntimeSourceMetadata,
  lookupRuntimeSourceMetadata,
  readRetainedRuntimeSources,
  readPreparedLegacyRuntimeSourceSeed,
} from './verifyRuntimeSourceCandidate.js';
import type { RuntimeSourceProcessOrigin } from './runtimeSourceProcessOrigin.js';
import {
  selectRuntimeSourceSeed,
  sameRuntimeSourceGrantAuthority,
} from './runtimeSourceGrantAuthority.js';
import type { RuntimeSourceRecord } from '../adapters/profile/FileRuntimeSourceIndex.js';
import type { ProviderManagementProfile } from '../management/profile.js';
import type {
  ManagementCommandStore,
  StoredRuntimeSourceCommand,
  StoredOAuthCommand,
} from '../management/commandRecords.js';
import type { TeamHostProfile } from './teamHostProfile.js';
import type { RuntimeMemberProfile } from './runtimeProfile.js';
import type {
  RuntimeRecipeSources,
  RuntimeSourceGrant,
  RuntimeSourcePublication,
  RuntimeSourceReference,
  RuntimeSourceSummary,
  RuntimeSourceTeamScope,
  PublishRuntimeSource,
  RuntimeSourceRecipeSelection,
  RuntimeSourceRecipeOriginal,
  RuntimeRecipeConfiguration,
  RuntimeSourceManagementOriginal,
} from './runtimeSourceContracts.js';

function fail(code: 'invalid' | 'conflict' | 'held'): never {
  throw new ManagementCommandError(code);
}

/** One leased index over immutable seed recipes. Native sessions and credentials stay with existing owners. */
export class RuntimeSourceIndex implements RuntimeRecipeSources {
  private readonly store: FileRuntimeSourceIndex;
  private readonly commands: ManagementCommandStore;
  private readonly preparation: RuntimeSourcePreparation;
  private readonly publication = createRuntimeSourceHistoryValidator();
  private readonly validatePublication = this.publication.validatePublication;
  private readonly pending = new Map<
    string,
    {
      request: unknown;
      intent: PublishRuntimeSource;
      result: Promise<RuntimeSourcePublication>;
      custody: RuntimeSourceCustody;
    }
  >();
  private readonly checks = new Map<string, RuntimeSourceCustody>();
  private sealed = false;
  private closing: Promise<void> | undefined;

  constructor(
    private readonly profile: TeamHostProfile,
    private readonly assertWriter: () => void,
    private readonly options: RuntimeSourceIndexOptions = {}
  ) {
    const originalProfile = structuredClone(profile);
    this.assertAdmission();
    this.store = new FileRuntimeSourceIndex(
      profile.owner.storageRoot,
      options.assertCleanupWriter ?? assertWriter
    );
    this.commands = new FileManagementCommandStore(profile.owner.storageRoot);
    this.preparation = new RuntimeSourcePreparation({
      profile,
      originalProfile,
      commands: this.commands,
      validatePublication: this.validatePublication,
      read: () => this.read(),
      assertCurrent: () => {
        this.assertWriter();
        if (this.sealed) fail('held');
      },
      readOriginal: () => this.read(true),
      stateSignature: () => {
        const index = this.store.stateSignature();
        const commands = this.commands.stateSignature?.();
        return index === undefined || commands === undefined ? undefined : `${index}#${commands}`;
      },
      assertOriginal: options.assertCleanupWriter ?? assertWriter,
      ...(options.captureFingerprintIdentity
        ? { captureFingerprintIdentity: options.captureFingerprintIdentity }
        : {}),
      ...(options.captureOriginalFingerprintIdentity
        ? { captureOriginalFingerprintIdentity: options.captureOriginalFingerprintIdentity }
        : {}),
      ...(options.sourceAuthority ? { sourceAuthority: options.sourceAuthority } : {}),
    });
    const index = this.read();
    for (const receipt of this.commands.list()) {
      if (
        receipt.kind === 'runtime.source' &&
        receipt.phase === 'published' &&
        !index.records.some(
          (record) => record.commandId === receipt.commandId && record.revision === receipt.revision
        )
      )
        fail('held');
    }
  }

  initialize(): Promise<void> {
    return this.preparation.initialize();
  }
  initializeMetadata(): Readonly<{ assertCurrent(): void }> {
    return this.preparation.initializeMetadata();
  }
  captureTransport(raw: unknown, prepare: Parameters<typeof captureRuntimeSourceTransport>[2],
    assertOperation: () => void) {
    return captureRuntimeSourceTransport(this.publicationPorts(), raw, prepare, assertOperation);
  }
  managementOriginal(raw: unknown, assertCompleted: (saved: StoredOAuthCommand) => void) {
    return readRuntimeSourceManagementOriginal(this.publicationPorts(), raw, assertCompleted);
  }
  observeOriginalOpenCodeSource(profileId: string, configRevision: string) {
    return this.preparation.observeOriginalOpenCodeSource(profileId, configRevision);
  }
  captureManagementLauncherSourceSelection(
    selected: Pick<ProviderManagementProfile, 'profileId' | 'configRevision'>,
    raw?: ProviderManagementProfile
  ): RuntimeSourceManagementOriginal {
    return this.preparation.captureManagementLauncherSourceSelection(selected, raw);
  }
  prepareManagementProfile(original: RuntimeSourceManagementOriginal, assertOperation: () => void) {
    return original.prepare(assertOperation);
  }
  captureRecipeSelection(selection: RuntimeSourceRecipeSelection): RuntimeSourceRecipeOriginal {
    return this.preparation.captureRecipeSelection(selection);
  }
  assertRecipeSelection(
    original: RuntimeSourceRecipeOriginal,
    selection: RuntimeSourceRecipeSelection
  ): void {
    this.preparation.assertRecipeSelection(original, selection);
  }
  assertRecipeOriginal(
    original: RuntimeSourceRecipeOriginal,
    expected: RuntimeSourceRecipeSelection
  ): void {
    this.preparation.assertRecipeOriginal(original, expected);
  }
  prepareRecipeSelection(original: RuntimeSourceRecipeOriginal, assertOperation: () => void) {
    return this.preparation.prepareRecipeSelection(original, assertOperation);
  }
  prepareLauncherRecipeSelection(
    original: RuntimeSourceRecipeOriginal,
    recipe: RuntimeMemberProfile,
    identity: CapturedHostFingerprintIdentity,
    assertOperation: () => void
  ) {
    const custody = this.profile.processCustody;
    return this.preparation.prepareLauncherRecipeSelection(
      original,
      recipe,
      identity,
      assertOperation,
      custody !== undefined && 'kind' in custody && custody.kind === 'main-windows-v1'
    );
  }
  resolvePreparedRecipe(
    original: RuntimeSourceRecipeOriginal,
    recipe: RuntimeMemberProfile
  ): RuntimeMemberProfile {
    return this.preparation.resolvePreparedRecipe(original, recipe);
  }

  projectRecipeConfiguration(
    original: RuntimeSourceRecipeOriginal,
    project: (recipe: RuntimeMemberProfile) => RuntimeRecipeConfiguration
  ): RuntimeRecipeConfiguration {
    return this.preparation.projectRecipeConfiguration(original, project);
  }

  /** The selected original owns these coordinates; no global source initialization is consulted. */
  preparedProcessOrigin(
    original: RuntimeSourceRecipeOriginal,
    recipe: RuntimeMemberProfile
  ): RuntimeSourceProcessOrigin | undefined {
    const custody = this.profile.processCustody;
    return this.preparation.preparedProcessOrigin(
      original,
      recipe,
      custody !== undefined && 'kind' in custody && custody.kind === 'main-windows-v1'
    );
  }
  assertFingerprintIdentityCreationEligible(): void {
    this.preparation.assertFingerprintIdentityCreationEligible();
  }

  private assertAdmission(): void {
    if (this.sealed) fail('held');
    this.assertWriter();
    if (this.sealed) fail('held');
  }
  private readSourceAuthority() {
    return readInstalledRuntimeSourceAuthority(
      this.options.sourceAuthority ?? fail('held'),
      this.profile
    );
  }
  private familyOriginals(grant: RuntimeSourceGrant) {
    return withVerificationPass(() => readRuntimeSourceFamilyOriginals({
      profile: this.profile,
      grant,
      commands: this.commands,
      index: this.read(),
      checks: this.checks.values(),
      readAuthority: () => this.readSourceAuthority(),
    }));
  }

  private custody(grant: RuntimeSourceGrant, commandId: string): RuntimeSourceCustody {
    this.assertAdmission();
    const retained = this.checks.get(commandId);
    if (retained) {
      if (!managementValuesEqual(retained.grant, grant)) fail('conflict');
      this.assertOriginal(retained);
      return retained;
    }
    const index = this.read(),
      saved = this.commands.read(commandId);
    if (saved && saved.kind !== 'runtime.source') fail('conflict');
    const family = 'sourceAuthority' in grant ? this.familyOriginals(grant).family : undefined;
    // One synchronous projection: the per-row authority checks share a single physical verdict.
    const projectFamily = (records: RuntimeSourceRecord[]) => withVerificationPass(() => {
      family?.assertCurrent();
      return records.filter((row) => family ? family.includes(row.grant) : row.grant.targetId === grant.targetId);
    });
    const entry: RuntimeSourceCustody = {
      commandId,
      grant: structuredClone(grant),
      receipt: saved,
      record: index.records.find((row) => row.commandId === commandId),
      family: projectFamily(index.records),
      ...(family ? { familyId: family.familyId, projectFamily } : {}),
      originalLost: false,
      operations: new Set(),
    };
    this.checks.set(commandId, entry);
    this.assertOriginal(entry);
    return entry;
  }

  private assertOriginal(entry: RuntimeSourceCustody, cleanup = false): void {
    assertRuntimeSourceOriginal(entry, {
      assertLease: this.options.assertCleanupWriter ?? this.assertWriter,
      owns: () => this.checks.get(entry.commandId) === entry,
      records: () => this.read(true).records,
      receipt: () => this.commands.read(entry.commandId),
    });
    if (!cleanup) this.assertAdmission();
  }

  private operation<T>(entry: RuntimeSourceCustody, run: () => Promise<T>): Promise<T> {
    return runRuntimeSourceCustodyOperation(
      entry, run, () => this.assertOriginal(entry, true), () => this.retire(entry)
    );
  }

  private retire(entry: RuntimeSourceCustody): void {
    const eligible = () =>
      this.checks.get(entry.commandId) === entry &&
      this.pending.get(entry.commandId)?.custody !== entry &&
      canRetireRuntimeSourceCustody(entry);
    if (!eligible()) return;
    this.assertOriginal(entry, true);
    if (eligible()) this.checks.delete(entry.commandId);
  }

  private writeReceipt(
    entry: RuntimeSourceCustody,
    next: StoredRuntimeSourceCommand,
    cleanup = false
  ): void {
    this.assertOriginal(entry, cleanup);
    if (next.commandId !== entry.commandId) fail('held');
    try {
      this.commands.write(next);
      (this.options.assertCleanupWriter ?? this.assertWriter)();
      if (
        this.checks.get(entry.commandId) !== entry ||
        !managementValuesEqual(this.commands.read(entry.commandId) ?? null, next)
      )
        fail('held');
      entry.receipt = structuredClone(next);
      this.assertOriginal(entry, true);
    } catch (error) {
      entry.originalLost = true;
      throw error;
    }
  }

  private writeIndex(
    entry: RuntimeSourceCustody,
    record: RuntimeSourceRecord,
    seedRevision: string
  ): void {
    this.assertOriginal(entry);
    try {
      this.store.publish(record, seedRevision);
      (this.options.assertCleanupWriter ?? this.assertWriter)();
      const index = this.read(true),
        family = entry.projectFamily
          ? entry.projectFamily(index.records)
          : index.records.filter((row) => row.grant.targetId === entry.grant.targetId);
      if (
        this.checks.get(entry.commandId) !== entry ||
        !managementValuesEqual(family, [...entry.family, record]) ||
        !managementValuesEqual(this.commands.read(entry.commandId) ?? null, entry.receipt ?? null)
      )
        fail('held');
      entry.record = structuredClone(record);
      entry.family = family;
      this.assertOriginal(entry, true);
    } catch (error) {
      entry.originalLost = true;
      throw error;
    }
  }

  current(raw: unknown): Promise<RuntimeSourceSummary> {
    return readRuntimeSourceCurrentConfiguration(this.publicationPorts(), raw);
  }

  private currentPrepared(raw: unknown, commandId?: string): RuntimeSourceSummary {
    const { grant: requested } = runtimeSourceInputReadSchema.parse(raw),
      grant = this.bindGrant(requested);
    if ('sourceAuthority' in grant)
      return readCurrentRuntimeSourceMetadata(this.publicationPorts(), grant, commandId);
    return readLegacyRuntimeSourceCurrent(this.publicationPorts(), grant);
  }

  async retained(raw: unknown): Promise<RuntimeSourceSummary[]> {
    const { grant: requested } = runtimeSourceInputReadSchema.parse(raw),
      grant = this.bindGrant(requested);
    if ('sourceAuthority' in grant)
      return readRetainedRuntimeSources(this.publicationPorts(), grant);
    await this.preparation.prepare(grant);
    return readLegacyRuntimeSourceRetained(this.publicationPorts(), grant);
  }

  async lookup(raw: unknown): Promise<RuntimeSourcePublication | null> {
    const { grant: requested, commandId } = runtimeSourceInputLookupSchema.parse(raw),
      grant = this.bindGrant(requested, commandId);
    const entry = this.custody(grant, commandId);
    return this.operation(entry, async () => {
      if (!entry.receipt) return null;
      if ('sourceAuthority' in grant)
        return lookupRuntimeSourceMetadata(this.publicationPorts(), grant, entry);
      await this.preparation.prepare(grant, commandId, false, () => this.assertOriginal(entry));
      return this.lookupPrepared({ grant, commandId }, entry);
    });
  }

  private lookupPrepared(
    raw: unknown,
    entry: RuntimeSourceCustody
  ): RuntimeSourcePublication | null {
    this.assertOriginal(entry);
    const { grant: requested, commandId } = runtimeSourceInputLookupSchema.parse(raw),
      grant = this.bindGrant(requested, commandId);
    if ('sourceAuthority' in grant)
      return lookupRuntimeSourceMetadata(this.publicationPorts(), grant, entry);
    return readLegacyRuntimeSourceLookup(this.publicationPorts(), grant, commandId, entry);
  }

  /** A restarted installer may finish one original journaled selection; it cannot invent a new one. */
  recover(
    raw: unknown,
    admit: (profile: ProviderManagementProfile) => void
  ): Promise<RuntimeSourcePublication | null> {
    return recoverRuntimeSourcePublication(this.publicationPorts(), raw, admit);
  }

  private publicationSnapshot(
    saved: StoredRuntimeSourceCommand,
    grant: RuntimeSourceGrant
  ): PublishRuntimeSource {
    return readRuntimeSourcePublicationSnapshot(this.publicationPorts(), saved, grant);
  }

  private bindGrant(grant: RuntimeSourceGrant, commandId?: string): RuntimeSourceGrant {
    if ('sourceAuthority' in grant) {
      const original = this.familyOriginals(grant);
      original.family.assertCurrent();
      return grant;
    }
    return bindLegacyRuntimeSourceGrant(this.publicationPorts(), grant, commandId);
  }

  publish(
    raw: unknown,
    admit: (profile: ProviderManagementProfile) => void
  ): Promise<RuntimeSourcePublication> {
    try {
      this.assertAdmission();
      const requested = runtimeSourcePublishInputSchema.parse(structuredClone(raw));
      const pending = this.pending.get(requested.commandId);
      if (pending) {
        if (
          !sameRuntimeSourceGrantAuthority(pending.custody.grant, requested.grant) ||
          !managementValuesEqual(
            pending.intent,
            captureRuntimeSourcePendingIntent(this.publicationPorts(), {
              ...requested,
              grant: pending.custody.grant,
            })
          )
        )
          fail('conflict');
        this.assertOriginal(pending.custody);
        return pending.result;
      }
      const originalRequest = structuredClone(requested);
      requested.grant = this.bindGrant(requested.grant, requested.commandId);
      if ('sourceAuthority' in requested.grant)
        this.familyOriginals(requested.grant).assertReleased(requested.commandId);
      const input =
        'sourceAuthority' in requested.grant ? this.capturePublication(requested) : undefined;
      const intent = captureRuntimeSourcePendingIntent(this.publicationPorts(), requested);
      const entry = this.custody(requested.grant, requested.commandId);
      const completion = Promise.withResolvers<RuntimeSourcePublication>();
      const result = completion.promise;
      void result.catch(() => {});
      this.pending.set(requested.commandId, {
        request: originalRequest,
        intent,
        result,
        custody: entry,
      });
      const work = this.operation(entry, () =>
        this.publishCandidate(input ?? intent, admit, entry)
      );
      const finish = () => {
        if (this.pending.get(requested.commandId)?.result === result) {
          this.pending.delete(requested.commandId);
          this.retire(entry);
        }
      };
      void work.then(
        (value) => {
          try {
            finish();
            completion.resolve(value);
          } catch (error) {
            completion.reject(error);
          }
        },
        (error) => {
          try {
            finish();
          } catch {
            /* Keep the original failure and its retained negative custody. */
          }
          completion.reject(error);
        }
      );
      return result;
    } catch (error) {
      return Promise.reject(error);
    }
  }
  /** Same publication owner; retry resumes its original config snapshot, never captures a replacement. */
  refreshConfiguration(
    raw: unknown,
    admit: (profile: ProviderManagementProfile) => void
  ): Promise<RuntimeSourcePublication> {
    return refreshRuntimeSourceConfiguration(this.publicationPorts(), raw, admit);
  }

  private capturePublication(raw: unknown): PublishRuntimeSource {
    return captureRuntimeSourcePublicationInput(this.publicationPorts(), raw);
  }

  private publishCandidate(
    input: PublishRuntimeSource,
    admit: (profile: ProviderManagementProfile) => void,
    entry: RuntimeSourceCustody
  ): Promise<RuntimeSourcePublication> {
    return publishRuntimeSourceCandidate(this.publicationPorts(), input, admit, entry);
  }

  private assertSourceReleased(sourceId: string, commandId: string): void {
    const current = this.checks.get(commandId);
    if (current && 'sourceAuthority' in current.grant) {
      this.familyOriginals(current.grant).assertReleased(commandId);
      return;
    }
    for (const row of this.commands.list())
      if (
        row.kind === 'runtime.source' &&
        row.sourceId === sourceId &&
        row.commandId !== commandId &&
        (row.resourceHeld || ['prepared', 'verifying', 'verified'].includes(row.phase))
      )
        fail('held');
  }

  private transitions(entry: RuntimeSourceCustody) {
    return {
      assertCurrent: (cleanup = false) => this.assertOriginal(entry, cleanup),
      write: (next: StoredRuntimeSourceCommand, cleanup = false) =>
        this.writeReceipt(entry, next, cleanup),
    };
  }

  seal(): void {
    this.sealed = true;
    this.preparation.sealPreparations();
  }

  close(): Promise<void> {
    this.seal();
    if (!this.closing) {
      const closing = (async () => {
        const closed = new Map<RuntimeSourceCustody, Promise<boolean>>();
        const startCleanup = () => {
          for (const entry of this.checks.values())
            if (entry.check && !closed.has(entry))
              closed.set(entry, closeRuntimeSourceCheck(entry));
        };
        startCleanup();
        await this.preparation.settlePreparations();
        while ([...this.checks.values()].some((entry) => entry.operations.size > 0))
          await Promise.all([...this.checks.values()].flatMap((entry) => [...entry.operations]));
        await Promise.allSettled([...this.pending.values()].map((entry) => entry.result));
        startCleanup();
        const clean = await Promise.all(closed.values());
        let originalLost = false;
        for (const entry of this.checks.values()) {
          try {
            this.assertOriginal(entry, true);
            if (entry.check && entry.clean === true && entry.receipt?.resourceHeld)
              this.writeReceipt(
                entry,
                {
                  ...entry.receipt,
                  phase: 'held',
                  resourceHeld: false,
                  reason: 'native-outcome-unknown',
                },
                true
              );
            this.assertOriginal(entry, true);
            if (
              !entry.receipt?.resourceHeld &&
              entry.receipt?.phase !== 'verifying' &&
              entry.operations.size === 0 &&
              (!entry.check || entry.clean === true)
            )
              this.checks.delete(entry.commandId);
          } catch {
            originalLost = true;
          }
        }
        (this.options.assertCleanupWriter ?? this.assertWriter)();
        if (
          originalLost ||
          clean.some((value) => !value) ||
          this.checks.size > 0 ||
          [...this.commands.list()].some((row) => row.kind === 'runtime.source' && row.resourceHeld)
        )
          fail('held');
      })();
      this.closing = closing;
      void closing.catch(() => {
        if (this.closing === closing) this.closing = undefined;
      });
    }
    return this.closing;
  }

  retainedManagementProfiles(): ProviderManagementProfile[] {
    return legacyRetainedManagementProfiles(this.publicationPorts());
  }

  /** Ineligible profiles remain known refusals; their original commands and fences are not removed. */
  retainedManagementState() {
    return retainedRuntimeSourceManagementState(this.publicationPorts());
  }

  accountTemplateProfileId(reference: RuntimeSourceReference): string | undefined {
    this.assertAdmission();
    return retainedRuntimeAccountTemplateProfileId(this.read(true).records, reference);
  }

  currentForRecipe(
    scope: RuntimeSourceTeamScope,
    projectPath: string,
    recipe: RuntimeMemberProfile
  ): RuntimeSourceReference | undefined {
    return currentRuntimeSourceRecipeReference(this.publicationPorts(), scope, projectPath, recipe);
  }

  resolveRecipe(
    reference: RuntimeSourceReference,
    scope: RuntimeSourceTeamScope,
    projectPath: string,
    recipe: RuntimeMemberProfile
  ): RuntimeMemberProfile {
    const { record, seed } = readLegacyRuntimeSourceRecipe(
      this.publicationPorts(),
      reference,
      scope,
      projectPath
    );
    return resolveRuntimeSourceRecipe(record, seed, recipe);
  }

  /** Private process metadata only; returned recipe/profile bytes and their retained digests stay unchanged. */
  processOrigin(
    reference: RuntimeSourceReference,
    scope: RuntimeSourceTeamScope,
    projectPath: string,
    recipe: RuntimeMemberProfile
  ): RuntimeSourceProcessOrigin | undefined {
    this.resolveRecipe(reference, scope, projectPath, recipe);
    return legacyRuntimeSourceProcessOrigin(
      reference,
      scope,
      projectPath,
      recipe,
      Boolean(
        this.profile.processCustody &&
        'kind' in this.profile.processCustody &&
        this.profile.processCustody.kind === 'main-windows-v1'
      )
    );
  }

  /** Source-management IDs already name one immutable revision; this does not consult the current pointer. */
  managementProcessOrigin(
    profile: ProviderManagementProfile
  ): RuntimeSourceProcessOrigin | undefined {
    this.preparation.assertInitialized();
    const record = this.read().records.find(
      (row) =>
        profile.profileId === `runtime-source:${row.revision}` &&
        profile.configRevision === `runtime-source:${row.revision}`
    );
    if (!record) return undefined;
    const seed = this.retainedSeed(record);
    if (!managementValuesEqual(this.managementProfile(record, seed), profile)) fail('held');
    return runtimeSourceManagementOrigin(record, seed);
  }

  assertReferenceAvailable(
    reference: RuntimeSourceReference,
    scope: RuntimeSourceTeamScope,
    projectPath: string
  ): void {
    readLegacyRuntimeSourceRecipe(this.publicationPorts(), reference, scope, projectPath);
  }
  private retainedSeed(record: RuntimeSourceRecord): ProviderManagementProfile {
    return readPreparedLegacyRuntimeSourceSeed(this.publicationPorts(), record);
  }

  private seed(raw: RuntimeSourceGrant, retained = false): ProviderManagementProfile {
    this.assertWriter();
    return selectRuntimeSourceSeed(this.profile, raw, retained);
  }

  private seedRevision(grant: RuntimeSourceGrant, seed: ProviderManagementProfile): string {
    if ('sourceAuthority' in grant) return emptyRuntimeSourceRevision(grant.targetId);
    return this.preparation.initialRevision(grant, seed);
  }

  private summary(
    grant: RuntimeSourceGrant,
    seed: ProviderManagementProfile,
    record?: RuntimeSourceRecord
  ): RuntimeSourceSummary {
    return summarizeRuntimeSource(grant, seed, record, () => this.seedRevision(grant, seed));
  }

  private managementProfile(
    record: RuntimeSourceRecord,
    seed = this.retainedSeed(record)
  ): ProviderManagementProfile {
    return runtimeSourceManagementProfile(record, seed, this.summary(record.grant, seed, record));
  }

  private publicationPorts(): RuntimeSourcePublicationPorts {
    const readSealed = () => this.sealed;
    return {
      profile: this.profile,
      commands: this.commands,
      checks: this.checks.values(),
      retainedSeed: (record) => this.retainedSeed(record),
      preparation: this.preparation,
      identity: (descriptor) => this.preparation.identity(descriptor),
      seedCurrent: (...args) => this.preparation.seedCurrent(...args),
      options: this.options,
      get sealed() {
        return readSealed();
      },
      assertWriter: this.assertWriter,
      assertOriginalGrant: (requested, original) =>
        assertRuntimeSourceOriginalGrant(this.profile, requested, original, () =>
          this.readSourceAuthority()
        ),
      familyOriginals: (grant) => this.familyOriginals(grant),
      bindGrant: (grant, commandId) => this.bindGrant(grant, commandId),
      custody: (grant, commandId) => this.custody(grant, commandId),
      operation: (entry, run) => this.operation(entry, run),
      assertOriginal: (entry, cleanup) => this.assertOriginal(entry, cleanup),
      seed: (grant, retained) => this.seed(grant, retained),
      seedRevision: (grant, seed) => this.seedRevision(grant, seed),
      read: (cleanup) => this.read(cleanup),
      currentPrepared: (raw, commandId) => this.currentPrepared(raw, commandId),
      lookupPrepared: (raw, entry) => this.lookupPrepared(raw, entry),
      publicationSnapshot: (saved, grant) => this.publicationSnapshot(saved, grant),
      publish: (raw, admit) => this.publish(raw, admit),
      assertSourceReleased: (sourceId, commandId) => this.assertSourceReleased(sourceId, commandId),
      managementProfile: (record, seed) => this.managementProfile(record, seed),
      writeReceipt: (entry, receipt, cleanup) => this.writeReceipt(entry, receipt, cleanup),
      writeIndex: (entry, record, initial) => this.writeIndex(entry, record, initial),
      summary: (grant, seed, record) => this.summary(grant, seed, record),
      transitions: (entry) => this.transitions(entry),
    };
  }

  private read(cleanup = false): ReturnType<FileRuntimeSourceIndex['read']> {
    if (!cleanup) this.assertAdmission();
    // One validated index observation per pass, a copy per consumer; an injected writer is opaque.
    return passObservation(this.store, 'validated-read', () => {
      const index = this.store.read();
      this.publication.validateHistory(index, this.commands);
      if (!this.store.hostOwnedWriter) verificationBarrier('opaque-check');
      return index;
    }, (shared) => structuredClone(shared));
  }
}
