import { FileRuntimeSourceIndex } from '../adapters/profile/FileRuntimeSourceIndex.js';
import { FileManagementCommandStore } from '../adapters/providers/FileManagementCommandStore.js';
import { RuntimeSourceNativeVersion, closeRuntimeSourceCheck, verifyRuntimeSourceNative,
  settleRuntimeSourceCleanup, assertRuntimeSourceOriginal } from '../adapters/providers/RuntimeSourceNativeVersion.js';
import type { RuntimeSourceCustody } from '../adapters/providers/RuntimeSourceNativeVersion.js';
import { captureOpenCodeConfigurationSource, OpenCodeConfigurationError } from '../adapters/providers/OpenCodeConfigurationSource.js';
import {
  ManagementCommandError,
  storedRuntimeSourceCommandSchema,
} from '../management/commandRecords.js';
import { runtimeDigest } from '../runtime/identity.js';
import { managementValuesEqual } from '../management/identity.js';
import { RuntimeSourcePreparation, assembleRuntimeSourcePublication, summarizeRuntimeSource,
  runtimeSourceManagementProfile } from './RuntimeSourcePreparation.js';
import type { CapturedHostFingerprintIdentity } from '../adapters/profile/FileHostFingerprintIdentity.js';
import { runtimeMemberProfileSchema } from './runtimeProfile.js';
import { applyOpenCodeRuntimeSource } from './applyOpenCodeRuntimeSource.js';
import { readOpenCodeConfiguredModel, selectOpenCodeV2ProviderConfiguration } from './openCodeSelectedProviderConfiguration.js';
import {
  publishRuntimeSourceRequestSchema,
  runtimeSourceLookupSchema,
  runtimeSourceReadSchema,
  refreshRuntimeConfigurationSchema,
} from './runtimeSourceContracts.js';
import {
  assertRuntimeSourceQualification,
  verifyRuntimeSourceCandidate,
  verifyRuntimeSourceExecutable,
} from './verifyRuntimeSourceCandidate.js';
import { qualifiedCodexProtocolRevision, RuntimeSourceAdmissionError } from './runtimeSourceQualification.js';
import { runtimeSourceProcessOriginSchema, runtimeSourceRecipeIdentity } from './runtimeSourceProcessOrigin.js';
import type { RuntimeSourceProcessOrigin } from './runtimeSourceProcessOrigin.js';
import { RuntimeSourceUnavailable, readOriginalRuntimeSourcePublication, sameRuntimeSourceGrantAuthority,
  createStoredRuntimeSourcePublicationValidator, readStoredRuntimeSourcePublication, originalRuntimeSourceSelectionDigest,
  validateRuntimeSourceHistory, selectRuntimeSourceSeed, runtimeSourceNativeIdentityMatches,
  runtimeSourceGrantMatchesScope, assertRuntimeSourceScopeAvailable } from './runtimeSourceGrantAuthority.js';
import type { RuntimeSourceRecord } from '../adapters/profile/FileRuntimeSourceIndex.js';
import type { ProviderManagementProfile } from '../management/profile.js';
import type {
  ManagementCommandStore,
  StoredRuntimeSourceCommand,
} from '../management/commandRecords.js';
import type { TeamHostProfile } from './TeamHost.js';
import type { RuntimeMemberProfile } from './runtimeProfile.js';
import type { RegisteredProcessRootSource } from '../process/registeredProcessContracts.js';
import type {
  RuntimeSourceNativeCheck,
} from '../management/runtimeSourceVerification.js';
import type {
  RuntimeRecipeSources,
  RuntimeSourceGrant,
  RuntimeSourcePublication,
  RuntimeSourceReference,
  RuntimeSourceSummary,
  RuntimeSourceTeamScope,
  RuntimeSourceCandidate,
  PublishRuntimeSource,
} from './runtimeSourceContracts.js';

function fail(code: 'invalid' | 'conflict' | 'held'): never {
  throw new ManagementCommandError(code);
}

/** One leased index over immutable seed recipes. Native sessions and credentials stay with existing owners. */
export class RuntimeSourceIndex implements RuntimeRecipeSources {
  private readonly store: FileRuntimeSourceIndex;
  private readonly commands: ManagementCommandStore;
  private readonly preparation: RuntimeSourcePreparation;
  private readonly validatePublication = createStoredRuntimeSourcePublicationValidator();
  private readonly pending = new Map<
    string,
    { fingerprint: string; result: Promise<RuntimeSourcePublication>; custody: RuntimeSourceCustody }
  >();
  private readonly checks = new Map<string, RuntimeSourceCustody>();
  private sealed = false;
  private closing: Promise<void> | undefined;

  constructor(
    private readonly profile: TeamHostProfile,
    private readonly assertWriter: () => void,
    private readonly options: {
      processCustody?: RegisteredProcessRootSource;
      captureFingerprintIdentity?(): CapturedHostFingerprintIdentity;
      assertCleanupWriter?(): void;
      createNativeCheck?(
        seed: ProviderManagementProfile,
        candidate: RuntimeSourceCandidate,
        isCurrent: () => boolean
      ): RuntimeSourceNativeCheck;
    } = {}
  ) {
    this.assertAdmission();
    this.store = new FileRuntimeSourceIndex(profile.owner.storageRoot, options.assertCleanupWriter ?? assertWriter);
    this.commands = new FileManagementCommandStore(profile.owner.storageRoot);
    this.preparation = new RuntimeSourcePreparation({ profile, commands: this.commands,
      read: () => this.read(), assertCurrent: () => { this.assertWriter(); if (this.sealed) fail('held'); },
      ...(options.captureFingerprintIdentity ? { captureFingerprintIdentity: options.captureFingerprintIdentity } : {}),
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

  initialize(): Promise<void> { return this.preparation.initialize(); }
  assertFingerprintIdentityCreationEligible(): void { this.preparation.assertFingerprintIdentityCreationEligible(); }

  private assertAdmission(): void {
    if (this.sealed) fail('held');
    this.assertWriter();
    if (this.sealed) fail('held');
  }

  private custody(grant: RuntimeSourceGrant, commandId: string): RuntimeSourceCustody {
    this.assertAdmission();
    const retained = this.checks.get(commandId);
    if (retained) {
      if (!managementValuesEqual(retained.grant, grant)) fail('conflict');
      this.assertOriginal(retained);
      return retained;
    }
    const index = this.read(), saved = this.commands.read(commandId);
    if (saved && saved.kind !== 'runtime.source') fail('conflict');
    const entry: RuntimeSourceCustody = {
      commandId, grant: structuredClone(grant), receipt: saved,
      record: index.records.find(row => row.commandId === commandId),
      family: index.records.filter(row => row.grant.targetId === grant.targetId),
      originalLost: false, operations: new Set(),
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
    const settlement = Promise.withResolvers<void>();
    entry.operations.add(settlement.promise);
    const finish = () => {
      try { this.assertOriginal(entry, true); }
      finally {
        entry.operations.delete(settlement.promise);
        if (!entry.originalLost && entry.operations.size === 0 &&
            (!entry.check || entry.clean === true) && !entry.receipt?.resourceHeld &&
            entry.receipt?.phase !== 'verifying' && this.checks.get(entry.commandId) === entry)
          this.checks.delete(entry.commandId);
        settlement.resolve();
      }
    };
    let result: Promise<T>;
    try { result = run(); } catch (error) { result = Promise.reject(error); }
    return result.then(value => { finish(); return value; }, error => {
      try { finish(); } catch { /* Keep the original rejection and its retained negative custody. */ }
      throw error;
    });
  }

  private writeReceipt(entry: RuntimeSourceCustody, next: StoredRuntimeSourceCommand, cleanup = false): void {
    this.assertOriginal(entry, cleanup);
    if (next.commandId !== entry.commandId) fail('held');
    try {
      this.commands.write(next);
      (this.options.assertCleanupWriter ?? this.assertWriter)();
      if (this.checks.get(entry.commandId) !== entry ||
          !managementValuesEqual(this.commands.read(entry.commandId) ?? null, next)) fail('held');
      entry.receipt = structuredClone(next);
      this.assertOriginal(entry, true);
    } catch (error) { entry.originalLost = true; throw error; }
  }

  private writeIndex(entry: RuntimeSourceCustody, record: RuntimeSourceRecord, seedRevision: string): void {
    this.assertOriginal(entry);
    try {
      this.store.publish(record, seedRevision);
      (this.options.assertCleanupWriter ?? this.assertWriter)();
      const index = this.read(true), family = index.records.filter(row => row.grant.targetId === entry.grant.targetId);
      if (this.checks.get(entry.commandId) !== entry ||
          !managementValuesEqual(family, [...entry.family, record]) ||
          !managementValuesEqual(this.commands.read(entry.commandId) ?? null, entry.receipt ?? null)) fail('held');
      entry.record = structuredClone(record);
      entry.family = family;
      this.assertOriginal(entry, true);
    } catch (error) { entry.originalLost = true; throw error; }
  }

  async current(raw: unknown): Promise<RuntimeSourceSummary> {
    const { grant: requested } = runtimeSourceReadSchema.parse(raw), grant = this.bindGrant(requested);
    await this.preparation.prepare(grant);
    return this.currentPrepared({ grant });
  }

  private currentPrepared(raw: unknown): RuntimeSourceSummary {
    const { grant: requested } = runtimeSourceReadSchema.parse(raw),
      grant = this.bindGrant(requested),
      seed = this.seed(grant),
      index = this.read();
    const pointer = index.current.find((row) => row.sourceId === grant.targetId);
    const record = pointer
      ? index.records.find((row) => row.revision === pointer.revision)!
      : undefined;
    if (record && runtimeDigest(record.grant) !== runtimeDigest(grant)) fail('conflict');
    if (record) this.retainedSeed(record);
    const summary = this.summary(grant, seed, record);
    if (seed.provider === 'opencode' && seed.nativeGeneration === 'v2' && seed.embedded) {
      const reference = record?.candidate.openCodeConfiguration ?? seed.embedded.configurationSource;
      try {
        const current = captureOpenCodeConfigurationSource(seed, reference, () => !this.sealed,
          grant.projectPath === null ? 'global' : 'project');
        summary.configurationCurrent = reference !== undefined && current.isCurrent();
      } catch { summary.configurationCurrent = false; }
    }
    return summary;
  }

  async retained(raw: unknown): Promise<RuntimeSourceSummary[]> {
    const { grant: requested } = runtimeSourceReadSchema.parse(raw), grant = this.bindGrant(requested);
    await this.preparation.prepare(grant);
    const seed = this.seed(grant);
    const records = this.read().records.filter((row) => row.grant.targetId === grant.targetId);
    if (records.some((row) => runtimeDigest(row.grant) !== runtimeDigest(grant))) fail('conflict');
    for (const record of records) this.retainedSeed(record);
    return [
      this.summary(grant, seed),
      ...records.map((record) => this.summary(grant, seed, record)),
    ];
  }

  async lookup(raw: unknown): Promise<RuntimeSourcePublication | null> {
    const { grant: requested, commandId } = runtimeSourceLookupSchema.parse(raw),
      grant = this.bindGrant(requested, commandId);
    const entry = this.custody(grant, commandId);
    return this.operation(entry, async () => {
      if (!entry.receipt) return null;
      await this.preparation.prepare(grant, commandId, false, () => this.assertOriginal(entry));
      return this.lookupPrepared({ grant, commandId }, entry);
    });
  }

  private lookupPrepared(raw: unknown, entry: RuntimeSourceCustody): RuntimeSourcePublication | null {
    this.assertOriginal(entry);
    const { grant: requested, commandId } = runtimeSourceLookupSchema.parse(raw),
      grant = this.bindGrant(requested, commandId),
      seed = this.seed(grant);
    const saved = this.commands.read(commandId);
    if (!saved) return null;
    if (
      saved.kind !== 'runtime.source' ||
      saved.sourceId !== grant.targetId ||
      saved.selectionDigest !== originalRuntimeSourceSelectionDigest(saved, grant, seed, this.preparation.proofs)
    )
      fail('conflict');
    const record = this.read().records.find((row) => row.commandId === commandId);
    if (!record) {
      if (saved.phase === 'published') fail('held');
      if (saved.phase === 'verifying' && !entry.check)
        return { commandId, phase: 'held', reason: 'native-outcome-unknown' };
      return { commandId, phase: saved.phase, ...(saved.reason ? { reason: saved.reason } : {}) };
    }
    if (record.revision !== saved.revision || runtimeDigest(record.grant) !== runtimeDigest(grant))
      fail('held');
    this.retainedSeed(record);
    if (saved.phase !== 'published')
      this.writeReceipt(entry, { ...saved, phase: 'published', resourceHeld: false });
    return { commandId, phase: 'published', selection: this.summary(grant, seed, record) };
  }

  /** A restarted installer may finish one original journaled selection; it cannot invent a new one. */
  async recover(
    raw: unknown,
    admit: (profile: ProviderManagementProfile) => void
  ): Promise<RuntimeSourcePublication | null> {
    this.assertWriter();
    if (this.sealed) fail('held');
    const { grant: requested } = runtimeSourceReadSchema.parse(raw);
    const grant = this.bindGrant(requested);
    this.seed(grant);
    const unfinished = [...this.commands.list()].filter(
      (row): row is StoredRuntimeSourceCommand =>
        row.kind === 'runtime.source' &&
        row.sourceId === grant.targetId &&
        row.phase !== 'published' &&
        (row.phase !== 'held' || row.resourceHeld)
    );
    if (!unfinished.length) return null;
    if (unfinished.length !== 1) return fail('held');
    const saved = unfinished[0]!;
    const entry = this.custody(grant, saved.commandId);
    return this.operation(entry, async () => {
      await this.preparation.prepare(grant, saved.commandId, false, () => this.assertOriginal(entry));
      this.assertOriginal(entry);
      const input = this.publicationSnapshot(entry.receipt ?? fail('held'), grant);
      return this.publish(input, admit);
    });
  }

  private publicationSnapshot(
    saved: StoredRuntimeSourceCommand,
    grant: RuntimeSourceGrant
  ): PublishRuntimeSource {
    const input = readOriginalRuntimeSourcePublication(saved, value => this.seed(value), this.preparation.proofs);
    if (runtimeDigest(input.grant) !== runtimeDigest(grant)) return fail('held');
    return input;
  }

  /** Keep old fingerprints intact; only an equal authority set may reuse their original grant. */
  private bindGrant(grant: RuntimeSourceGrant, commandId?: string): RuntimeSourceGrant {
    let preparing: RuntimeSourceGrant | undefined;
    for (const entry of this.checks.values()) {
      if (commandId === undefined ? entry.grant.targetId !== grant.targetId : entry.commandId !== commandId) continue;
      if (!sameRuntimeSourceGrantAuthority(entry.grant, grant)) fail('conflict');
      this.assertOriginal(entry);
      if (entry.commandId === commandId) preparing = entry.grant;
    }
    this.seed(grant);
    const retained = this.read().records.find(record => record.grant.targetId === grant.targetId)?.grant;
    const command = commandId === undefined ? undefined : this.commands.read(commandId);
    if (command && command.kind !== 'runtime.source') return fail('conflict');
    let original = preparing ?? (command?.publicationJson
      ? readStoredRuntimeSourcePublication(command).grant : retained);
    if (original && retained && command && (command.phase !== 'held' || command.resourceHeld) &&
        runtimeDigest(original) !== runtimeDigest(retained)) return fail('held');
    if (!original) {
      const unfinished = [...this.commands.list()].filter((row): row is StoredRuntimeSourceCommand =>
        row.kind === 'runtime.source' && row.sourceId === grant.targetId &&
        row.phase !== 'published' && (row.phase !== 'held' || row.resourceHeld));
      if (unfinished.length > 1) return fail('held');
      if (unfinished[0]) original = readStoredRuntimeSourcePublication(unfinished[0]).grant;
    }
    if (!original) return grant;
    if (!sameRuntimeSourceGrantAuthority(original, grant)) return fail('conflict');
    return original;
  }

  async publish(
    raw: unknown,
    admit: (profile: ProviderManagementProfile) => void
  ): Promise<RuntimeSourcePublication> {
    this.assertWriter();
    if (this.sealed) fail('held');
    const requested = publishRuntimeSourceRequestSchema.parse(structuredClone(raw));
    requested.grant = this.bindGrant(requested.grant, requested.commandId);
    const entry = this.custody(requested.grant, requested.commandId);
    return this.operation(entry, async () => {
    await this.preparation.prepare(requested.grant, requested.commandId, true, () => this.assertOriginal(entry));
    const input = this.capturePublication(requested);
    const fingerprint = runtimeDigest(input),
      pending = this.pending.get(input.commandId);
    if (pending) {
      if (pending.fingerprint !== fingerprint) fail('conflict');
      return pending.result;
    }
    const result = this.publishCandidate(input, admit, entry);
    this.pending.set(input.commandId, { fingerprint, result, custody: entry });
    try {
      return await result;
    } finally {
      if (this.pending.get(input.commandId)?.result === result)
        this.pending.delete(input.commandId);
    }
    });
  }

  /** Same publication owner; retry resumes its original config snapshot, never captures a replacement. */
  async refreshConfiguration(
    raw: unknown,
    admit: (profile: ProviderManagementProfile) => void
  ): Promise<RuntimeSourcePublication> {
    this.assertWriter();
    if (this.sealed) fail('held');
    const input = refreshRuntimeConfigurationSchema.parse(raw);
    input.grant = this.bindGrant(input.grant, input.commandId);
    const entry = this.custody(input.grant, input.commandId);
    return this.operation(entry, async () => {
    await this.preparation.prepare(input.grant, input.commandId, true, () => this.assertOriginal(entry));
    const seed = this.seed(input.grant);
    const prior = this.commands.read(input.commandId);
    if (prior) {
      if (prior.kind !== 'runtime.source') fail('conflict');
      const original = this.publicationSnapshot(prior, input.grant);
      if (original.intent !== 'configuration' || original.expectedRevision !== input.expectedRevision)
        fail('conflict');
      return this.publish(original, admit);
    }
    if (seed.provider !== 'opencode') fail('invalid');
    if (this.currentPrepared({ grant: input.grant }).revision !== input.expectedRevision) fail('conflict');
    const previous = this.read().records.find(record => record.grant.targetId === input.grant.targetId &&
      record.revision === input.expectedRevision);
    const candidate: RuntimeSourceCandidate = { ...(previous?.candidate ??
      { sourceKind: 'captured', executable: seed.executable }) };
    if (input.openCodePreferences) candidate.openCodePreferences = input.openCodePreferences;
    if (seed.nativeGeneration === 'v2' && seed.embedded) {
      const captured = captureOpenCodeConfigurationSource(seed, undefined, () => !this.sealed,
        input.grant.projectPath === null ? 'global' : 'project');
      const config = captured.read(), configuredModel = readOpenCodeConfiguredModel(config);
      const selectedModel = readOpenCodeConfiguredModel({ model: candidate.openCodePreferences?.defaultModelId ?? undefined })
        ?? configuredModel ?? seed.nativeModel;
      if (!selectedModel) fail('invalid');
      selectOpenCodeV2ProviderConfiguration(config, selectedModel, seed.environment);
      candidate.openCodeConfiguration = captured.reference;
      delete candidate.openCodeDefault;
      if (configuredModel) candidate.openCodeDefault = configuredModel;
    } else if (seed.nativeGeneration === 'v2' || !input.openCodePreferences) fail('invalid');
    return this.publish({ grant: input.grant, commandId: input.commandId,
      expectedRevision: input.expectedRevision, intent: 'configuration', candidate }, admit);
    });
  }

  private capturePublication(raw: unknown): PublishRuntimeSource {
    const input = publishRuntimeSourceRequestSchema.parse(structuredClone(raw));
    input.grant = this.bindGrant(input.grant, input.commandId);
    if ('candidate' in input) return input;
    const seed = this.seed(input.grant),
      seedRevision = this.seedRevision(input.grant, seed);
    const previous =
      input.expectedRevision === seedRevision
        ? undefined
        : this.read().records.find(
            (row) =>
              row.grant.targetId === input.grant.targetId && row.revision === input.expectedRevision
          );
    if (
      (!previous && input.expectedRevision !== seedRevision) ||
      (previous && runtimeDigest(previous.grant) !== runtimeDigest(input.grant))
    )
      fail('conflict');
    return assembleRuntimeSourcePublication(input, seed, previous);
  }

  private async publishCandidate(
    input: PublishRuntimeSource,
    admit: (profile: ProviderManagementProfile) => void, entry: RuntimeSourceCustody
  ): Promise<RuntimeSourcePublication> {
    this.assertOriginal(entry);
    const seed = this.seed(input.grant);
    const fingerprint = runtimeDigest(input),
      prior = this.commands.read(input.commandId);
    if (prior) {
      if (prior.kind !== 'runtime.source' || prior.fingerprint !== fingerprint) fail('conflict');
      if (prior.phase === 'held' && prior.resourceHeld)
        await settleRuntimeSourceCleanup(entry, seed, input.candidate, this.transitions(entry));
      const known = this.lookupPrepared({ grant: input.grant, commandId: input.commandId }, entry);
      if (known?.phase === 'published' || known?.phase === 'held') return known;
    }
    if (this.currentPrepared({ grant: input.grant }).revision !== input.expectedRevision) fail('conflict');
    assertRuntimeSourceQualification(seed, input.candidate);
    if ((input.intent === 'configuration' && !input.candidate.openCodeConfiguration && !input.candidate.openCodePreferences) ||
        (input.candidate.openCodeConfiguration && input.candidate.openCodeConfiguration.scope !==
          (input.grant.projectPath === null ? 'global' : 'project'))) fail('invalid');
    this.assertSourceReleased(input.grant.targetId, input.commandId);
    const selection = {
      previousRevision: input.expectedRevision,
      commandId: input.commandId,
      grant: input.grant,
      candidate: input.candidate,
      ...(input.intent ? { intent: input.intent } : {}),
    };
    const record: RuntimeSourceRecord = { ...selection, revision: runtimeDigest(selection) };
    // Reject an unrepresentable selected default before reserving its publication command.
    const managementProfile = this.managementProfile(record, seed);
    let receipt: StoredRuntimeSourceCommand = prior ?? storedRuntimeSourceCommandSchema.parse({
      schemaVersion: 1,
      kind: 'runtime.source',
      commandId: input.commandId,
      profileId: seed.profileId,
      configRevision: seed.configRevision,
      providerId: seed.provider,
      fingerprint,
      selectionDigest: this.preparation.current(seed).selectionDigest(input.grant),
      selectionFingerprintKdf: this.preparation.current(seed).fingerprintKdf,
      resourceId: input.grant.targetId,
      resourceHeld: false,
      sourceId: input.grant.targetId,
      revision: record.revision,
      expectedRevision: input.expectedRevision,
      publicationJson: JSON.stringify(input),
      phase: 'prepared',
    });
    if (!prior) this.writeReceipt(entry, receipt);
    else {
      const saved = this.commands.read(input.commandId);
      if (!saved || saved.kind !== 'runtime.source') fail('held');
      receipt = saved;
    }
    const assertCurrent = () => this.assertOriginal(entry);
    try {
      await verifyRuntimeSourceCandidate(seed, input.candidate, assertCurrent);
    } catch (error) {
      if (receipt.resourceHeld || !['prepared', 'verified'].includes(receipt.phase)) throw error;
      this.assertOriginal(entry, true);
      const reason = error instanceof OpenCodeConfigurationError ? error.reason : 'source-changed';
      this.writeReceipt(entry, { ...entry.receipt!, phase: 'held', resourceHeld: false, reason }, true);
      throw new RuntimeSourceAdmissionError(reason);
    }
    if (input.candidate.nativeCli && receipt.phase !== 'verified') {
      this.assertSourceReleased(input.grant.targetId, input.commandId);
      receipt = await verifyRuntimeSourceNative(entry, seed, input.candidate, {
        ...this.transitions(entry), create: current => this.options.createNativeCheck?.(seed, input.candidate, current) ??
          new RuntimeSourceNativeVersion(seed, input.candidate, current, this.options.processCustody),
      });
    }
    if (receipt.phase === 'held')
      return {
        commandId: input.commandId,
        phase: 'held',
        ...(receipt.reason ? { reason: receipt.reason } : {}),
      };
    assertCurrent();
    const checks: Awaited<ReturnType<typeof verifyRuntimeSourceExecutable>>[] = [];
    try {
      checks.push(await verifyRuntimeSourceExecutable(input.candidate.executable, assertCurrent));
      if (input.candidate.nativeCli)
        checks.push(await verifyRuntimeSourceExecutable(input.candidate.nativeCli.executable, assertCurrent));
      for (const check of checks) check.assertCurrent();
      if (input.candidate.openCodeConfiguration)
        captureOpenCodeConfigurationSource(seed, input.candidate.openCodeConfiguration);
    } catch (error) {
      for (const check of checks) check.close();
      this.assertOriginal(entry, true);
      const reason = error instanceof OpenCodeConfigurationError ? error.reason : 'source-changed';
      this.writeReceipt(entry, {
        ...entry.receipt!,
        phase: 'held',
        resourceHeld: false,
        reason,
      }, true);
      throw new RuntimeSourceAdmissionError(reason);
    }
    try {
      const known = this.lookupPrepared({ grant: input.grant, commandId: input.commandId }, entry);
      if (known?.phase === 'published') return known;
      // No await separates original fd/path checks from the existing atomic publication.
      // Admission preserves auth/config bindings and cannot replace an admitted profile ID.
      this.assertOriginal(entry);
      admit(managementProfile);
      this.writeIndex(entry, record, this.seedRevision(input.grant, seed));
      this.writeReceipt(entry, { ...entry.receipt!, phase: 'published' });
      return {
        commandId: input.commandId,
        phase: 'published',
        selection: this.summary(input.grant, seed, record),
      };
    } finally {
      for (const check of checks) check.close();
    }
  }

  private assertSourceReleased(sourceId: string, commandId: string): void {
    for (const row of this.commands.list())
      if (
        row.kind === 'runtime.source' &&
        row.sourceId === sourceId &&
        row.commandId !== commandId &&
        (row.resourceHeld || ['prepared', 'verifying', 'verified'].includes(row.phase))
      )
        fail('held');
  }

  private identityMatches(seed: ProviderManagementProfile, candidate: RuntimeSourceCandidate,
    identity: { nativeVersion?: string | undefined; seedNativeVersion?: string | undefined } | undefined): boolean {
    return runtimeSourceNativeIdentityMatches(seed, candidate, identity);
  }

  private transitions(entry: RuntimeSourceCustody) {
    return { assertCurrent: (cleanup = false) => this.assertOriginal(entry, cleanup),
      write: (next: StoredRuntimeSourceCommand, cleanup = false) => this.writeReceipt(entry, next, cleanup) };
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
            if (entry.check && !closed.has(entry)) closed.set(entry, closeRuntimeSourceCheck(entry));
        };
        startCleanup();
        await this.preparation.settlePreparations();
        while ([...this.checks.values()].some(entry => entry.operations.size > 0))
          await Promise.all([...this.checks.values()].flatMap(entry => [...entry.operations]));
        await Promise.allSettled([...this.pending.values()].map(entry => entry.result));
        startCleanup();
        const clean = await Promise.all(closed.values());
        let originalLost = false;
        for (const entry of this.checks.values()) {
          try {
            this.assertOriginal(entry, true);
            if (entry.check && entry.clean === true && entry.receipt?.resourceHeld)
              this.writeReceipt(entry, { ...entry.receipt, phase: 'held', resourceHeld: false,
                reason: 'native-outcome-unknown' }, true);
            this.assertOriginal(entry, true);
            if (!entry.receipt?.resourceHeld && entry.receipt?.phase !== 'verifying' &&
                entry.operations.size === 0 && (!entry.check || entry.clean === true))
              this.checks.delete(entry.commandId);
          } catch { originalLost = true; }
        }
        (this.options.assertCleanupWriter ?? this.assertWriter)();
        if (originalLost || clean.some(value => !value) || this.checks.size > 0 ||
            [...this.commands.list()].some(row => row.kind === 'runtime.source' && row.resourceHeld)) fail('held');
      })();
      this.closing = closing;
      void closing.catch(() => { if (this.closing === closing) this.closing = undefined; });
    }
    return this.closing;
  }

  retainedManagementProfiles(): ProviderManagementProfile[] {
    return this.retainedManagementState().profiles;
  }

  /** Ineligible profiles remain known refusals; their original commands and fences are not removed. */
  retainedManagementState() {
    this.preparation.assertInitialized();
    const profiles: ProviderManagementProfile[] = [];
    const unavailable: { profileId: string; configRevision: string }[] = [];
    for (const record of this.read().records) {
      try { profiles.push(this.managementProfile(record)); }
      catch (error) {
        if (!(error instanceof RuntimeSourceUnavailable)) throw error;
        unavailable.push({ profileId: `runtime-source:${record.revision}`,
          configRevision: `runtime-source:${record.revision}` });
      }
    }
    return { profiles, unavailable, hasCommands: [...this.commands.list()].length !== 0 };
  }

  currentForRecipe(
    scope: RuntimeSourceTeamScope,
    projectPath: string,
    recipe: RuntimeMemberProfile
  ): RuntimeSourceReference | undefined {
    this.preparation.assertInitialized();
    const index = this.read();
    const available = index.current
      .map((pointer) => index.records.find((row) => row.revision === pointer.revision)!)
      .filter(record => record.grant.runtimeId === recipe.provider &&
        this.matchesScope(record.grant, scope, projectPath));
    const project = available.filter((record) => record.grant.projectPath === projectPath);
    const selected = project.length
      ? project
      : available.filter((record) => record.grant.projectPath === null);
    if (selected.length > 1) fail('held');
    const record = selected[0];
    if (record) this.assertReferenceAvailable({ sourceId: record.grant.targetId, revision: record.revision }, scope, projectPath);
    return record ? { sourceId: record.grant.targetId, revision: record.revision } : undefined;
  }

  resolveRecipe(
    reference: RuntimeSourceReference,
    scope: RuntimeSourceTeamScope,
    projectPath: string,
    recipe: RuntimeMemberProfile
  ): RuntimeMemberProfile {
    this.preparation.assertInitialized();
    const record = this.read().records.find(
      (row) => row.grant.targetId === reference.sourceId && row.revision === reference.revision
    );
    if (!record || !this.matchesScope(record.grant, scope, projectPath)) return fail('held');
    this.assertReferenceAvailable(reference, scope, projectPath);
    const seed = this.retainedSeed(record);
    if (seed.provider !== recipe.provider || seed.executable.sha256 !== recipe.executable.sha256)
      throw new RuntimeSourceUnavailable();
    if (
      recipe.provider === 'opencode' &&
      seed.provider === 'opencode' &&
      ((recipe.nativeGeneration ?? 'v1') !== (seed.nativeGeneration ?? 'v1') ||
        recipe.embedded?.manifestSha256 !== seed.embedded?.manifestSha256)
    )
      throw new RuntimeSourceUnavailable();
    return runtimeMemberProfileSchema.parse({
      ...(recipe.provider === 'opencode'
        ? applyOpenCodeRuntimeSource(recipe, record.candidate) : structuredClone(recipe)),
      ...(recipe.provider === 'codex' && record.candidate.nativeCli
        ? { protocolRevision: record.candidate.nativeCli.version } : {}),
      executable: record.candidate.executable,
      ...(seed.provider === 'codex' ? {
        protocolRevision: qualifiedCodexProtocolRevision(record.candidate.nativeCli?.version ?? seed.protocolRevision),
      } : {}),
    });
  }

  /** Private process metadata only; returned recipe/profile bytes and their retained digests stay unchanged. */
  processOrigin(reference: RuntimeSourceReference, scope: RuntimeSourceTeamScope,
    projectPath: string, recipe: RuntimeMemberProfile): RuntimeSourceProcessOrigin | undefined {
    this.resolveRecipe(reference, scope, projectPath, recipe);
    if (recipe.teamId !== scope.teamId) fail('held');
    if (!this.profile.processCustody || !('kind' in this.profile.processCustody) ||
        this.profile.processCustody.kind !== 'main-windows-v1') return undefined;
    return runtimeSourceProcessOriginSchema.parse({ sourceId: reference.sourceId, revision: reference.revision,
      origin: { kind: 'runtime', scope: { teamId: scope.teamId, projectId: scope.projectId,
        workspaceId: scope.workspaceId }, projectPath, teamId: recipe.teamId,
        memberId: recipe.memberId, recipeIdentity: runtimeSourceRecipeIdentity(recipe) } });
  }

  /** Source-management IDs already name one immutable revision; this does not consult the current pointer. */
  managementProcessOrigin(profile: ProviderManagementProfile): RuntimeSourceProcessOrigin | undefined {
    this.preparation.assertInitialized();
    const record = this.read().records.find(row => profile.profileId === `runtime-source:${row.revision}` &&
      profile.configRevision === `runtime-source:${row.revision}`);
    if (!record) return undefined;
    const seed = this.retainedSeed(record);
    if (!managementValuesEqual(this.managementProfile(record, seed), profile)) fail('held');
    return this.managementOrigin(record, seed);
  }

  private managementOrigin(record: RuntimeSourceRecord, seed: ProviderManagementProfile): RuntimeSourceProcessOrigin {
    return runtimeSourceProcessOriginSchema.parse({ sourceId: record.grant.targetId, revision: record.revision,
      origin: { kind: 'management', profileId: seed.profileId, configRevision: seed.configRevision } });
  }

  assertReferenceAvailable(reference: RuntimeSourceReference, scope: RuntimeSourceTeamScope, projectPath: string): void {
    this.preparation.assertInitialized();
    const record = this.read().records.find(row =>
      row.grant.targetId === reference.sourceId && row.revision === reference.revision);
    if (!record || !this.matchesScope(record.grant, scope, projectPath)) fail('held');
    this.retainedSeed(record);
    assertRuntimeSourceScopeAvailable(this.profile, record.grant, scope, projectPath);
  }

  private matchesScope(grant: RuntimeSourceGrant, scope: RuntimeSourceTeamScope, projectPath: string): boolean {
    return runtimeSourceGrantMatchesScope(grant, scope, projectPath);
  }

  private retainedSeed(record: RuntimeSourceRecord): ProviderManagementProfile {
    const seed = this.seed(record.grant, true), receipt = this.commands.read(record.commandId);
    if (!receipt || receipt.kind !== 'runtime.source') return fail('held');
    if (receipt.selectionDigest !== originalRuntimeSourceSelectionDigest(receipt, record.grant, seed, this.preparation.proofs))
      throw new RuntimeSourceUnavailable();
    assertRuntimeSourceQualification(seed, record.candidate);
    if (record.candidate.nativeCli && !this.identityMatches(seed, record.candidate, receipt)) fail('held');
    return seed;
  }

  private seed(raw: RuntimeSourceGrant, retained = false): ProviderManagementProfile {
    this.assertWriter();
    return selectRuntimeSourceSeed(this.profile, raw, retained);
  }

  private seedRevision(grant: RuntimeSourceGrant, seed: ProviderManagementProfile): string {
    return this.preparation.initialRevision(grant, seed);
  }

  private summary(
    grant: RuntimeSourceGrant,
    seed: ProviderManagementProfile,
    record?: RuntimeSourceRecord
  ): RuntimeSourceSummary {
    return summarizeRuntimeSource(grant, seed, record, () => this.seedRevision(grant, seed));
  }

  private managementProfile(record: RuntimeSourceRecord, seed = this.retainedSeed(record)): ProviderManagementProfile {
    return runtimeSourceManagementProfile(record, seed, this.summary(record.grant, seed, record));
  }

  private read(cleanup = false): ReturnType<FileRuntimeSourceIndex['read']> {
    if (!cleanup) this.assertAdmission();
    const index = this.store.read();
    validateRuntimeSourceHistory(index, this.commands, this.validatePublication);
    return index;
  }
}
