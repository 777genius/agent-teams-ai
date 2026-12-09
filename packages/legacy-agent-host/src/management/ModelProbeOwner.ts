import { assertReadinessOriginAdmission, preparedReadinessOrigin, type PreparedOpenCodeReadinessOrigin } from '../adapters/providers/PreparedOpenCodeReadinessOrigin.js';
import { z } from 'zod';
import { createModelProbeReads } from './commandRecords.js';
import { prepareModelProbeContextual } from './PreparedManagementTargets.js';

import {
  assertManagementTarget,
  createProbeReader,
  ManagementCommandError,
  modelProbeIdentitySchema as identity,
  modelProbeCoordinationIdentitySchema as coordinationIdentity,
  modelProbeInputSchema as startSchema,
  projectModelProbeSnapshot,
  nativeCoordinationPurpose,
  nativeLocalReadinessPurpose,
  nativeLocalReadinessEvidenceSchema,
  modelReadinessProbeScopeSchema,
  selectTeamProbeCleanup,
  validateOriginalModelProbe,
} from './commandRecords.js';
export {
  ModelReadinessPreparationRequired,
  modelProbeInputSchema,
  nativeCoordinationPurpose,
  nativeLocalReadinessPurpose,
} from './commandRecords.js';
export type { ModelProbeInput, NativeModelProbePurpose } from './commandRecords.js';
import { PURPOSE_PROBE_MAX_MS } from './readinessEpoch.js';
import { managementDigest, managementValuesEqual } from './identity.js';
import {
  AcceptedOpenCodeV2FileKey,
  openCodeV2NativeFileWitnessSchema,
} from '../adapters/providers/OpenCodeV2SelectedFileKey.js';

import type {
  LocalModelReadinessOrigin,
  ManagementCommandStore,
  ReadinessPreparationAnchor,
  ManagementTarget,
  NativeLocalReadinessEvidence,
  StoredModelProbe,
  StoredManagementCommand,
  ModelReadinessProbeScope,
  ModelReadinessReference,
  ModelProbeInput,
  NativeModelProbePurpose,
} from './commandRecords.js';
import type { ProviderModelProbeSnapshot } from './contracts.js';
import type { ManagementResourceFence } from './ManagementResourceFence.js';
const id = identity.shape.commandId;
/**
 * Native cleanup of a deadline-bound probe must finish inside the same admitted window, otherwise its
 * custody stays held. The cancel therefore fires this much before the deadline, leaving time to stop
 * and confirm the native process instead of cancelling at the instant cleanup is already late.
 */
export const probeCleanupReserveMs = 8_000;
export interface NativeModelProbe {
  timeoutMs: number;
  run(signal: AbortSignal, originalDeadline?: number): Promise<boolean>;
  close(originalDeadline?: number): Promise<boolean>;
  /** Private adapter observation. Only the original owner can persist or qualify it. */
  readiness?(): NativeLocalReadinessEvidence | undefined;
  nativeFileKeyWitness?(): unknown;
}
export type ModelProbePreparation = ((
  input: ModelProbeInput,
  isCurrent: () => boolean,
  purpose?: NativeModelProbePurpose,
  origin?: LocalModelReadinessOrigin
) => NativeModelProbe) & { readonly readinessOrigin?: PreparedOpenCodeReadinessOrigin };
interface ActiveProbe {
  readinessOrigin?: PreparedOpenCodeReadinessOrigin;
  saved: StoredModelProbe;
  native: NativeModelProbe;
  abort: AbortController;
  timer?: NodeJS.Timeout;
  closing?: Promise<void>;
  retired: boolean;
  originalLost?: true;
  isCurrent(): boolean;
  readiness?: NativeLocalReadinessEvidence;
  running?: Promise<void>;
}

export interface PendingProbePreparation {
  context: string | undefined;
  resolvedContext?: string;
  identity: unknown;
  originalOwner: unknown;
  original: StoredManagementCommand | undefined;
  result: Promise<unknown>;
  settled: Promise<void>;
  retired: boolean;
  claimed: boolean;
}

export interface ModelProbeOwnerOptions {
  store: ManagementCommandStore;
  fence: ManagementResourceFence;
  assertWriter(): void;
  select(profileId: string, configRevision: string, original?: ManagementTarget): ManagementTarget;
  prepare: ModelProbePreparation;
  readinessOriginCurrent?(
    origin: LocalModelReadinessOrigin,
    input: ModelProbeInput,
    current?: () => boolean,
    prepared?: PreparedOpenCodeReadinessOrigin
  ): boolean;
}

/** Durable at-most-once admission for explicit model tests; lookup/restart cannot spend twice. */
export class ModelProbeOwner {
  private readonly active = new Map<string, ActiveProbe>();
  private readonly debt = new Map<string, ModelReadinessProbeScope | undefined>();
  private readonly preparing = new Map<string, PendingProbePreparation>();
  private sealed = false;
  private readonly reads: ReturnType<typeof createModelProbeReads>;
  readonly captureReadCurrent = createProbeReader(
    this.active,
    this.assertAdmission.bind(this),
    (id) => this.debt.has(id)
  );
  constructor(private readonly options: ModelProbeOwnerOptions) {
    this.reads = createModelProbeReads({
      options,
      assertAdmission: () => this.assertAdmission(),
      original: (input) => this.original(input),
      snapshot: (saved) => this.snapshot(saved),
      probeUncertain: (saved) => this.probeUncertain(saved),
      preparing: (id) => this.preparing.get(id),
      preparedOrigin: (saved) => this.active.get(saved.commandId)?.readinessOrigin,
    });
  }

  /** Register before asynchronous private identity work; no native or durable claim yet. */
  prepareContextual<T>(
    commandId: string,
    context: string | undefined,
    identityValue: unknown,
    action: (isCurrent: () => boolean, bindContext: (resolved: string) => void) => Promise<T>,
    originalOwner?: unknown
  ): Promise<T> {
    return prepareModelProbeContextual(
      {
        options: this.options,
        assertAdmission: () => this.assertAdmission(),
        pending: (id) => this.preparing.get(id),
        register: (id, pending) => this.preparing.set(id, pending),
        remove: (id) => this.preparing.delete(id),
      },
      commandId,
      context,
      identityValue,
      action,
      originalOwner
    );
  }

  start(
    raw: unknown,
    guard: () => boolean = () => true,
    prepare: ModelProbePreparation = this.options.prepare
  ): ProviderModelProbeSnapshot {
    return this.admit(startSchema.parse(raw), guard, undefined, undefined, undefined, prepare);
  }

  /** Private composition only. The strict public start parser cannot select this purpose. */
  startNativeCoordination(
    raw: unknown,
    guard: () => boolean,
    prepare: ModelProbePreparation = this.options.prepare
  ): ProviderModelProbeSnapshot {
    const input = startSchema.extend({ context: coordinationIdentity.shape.context }).parse(raw);
    return this.admit(input, guard, nativeCoordinationPurpose, undefined, undefined, prepare);
  }

  /** Private compound proof; the public start parser cannot supply purpose or evidence. */
  startNativeReadiness(
    raw: unknown,
    guard: () => boolean,
    scope?: ModelReadinessProbeScope,
    prepare: ModelProbePreparation = this.options.prepare
  ): ProviderModelProbeSnapshot {
    const input = startSchema.extend({ context: coordinationIdentity.shape.context }).parse(raw);
    return this.admit(input, guard, nativeLocalReadinessPurpose, undefined, scope, prepare);
  }

  /** Private preparation composition; never upgrades an already retained ordinary receipt. */
  startPrepared(
    raw: unknown,
    guard: () => boolean,
    prepared?: {
      anchor: ReadinessPreparationAnchor;
      origin?: LocalModelReadinessOrigin;
    },
    scope?: ModelReadinessProbeScope,
    prepare: ModelProbePreparation = this.options.prepare
  ): ProviderModelProbeSnapshot {
    this.assertAdmission();
    const input = startSchema.parse(raw),
      previous = this.options.store.read(input.commandId);
    if (previous) {
      if (
        previous.kind !== 'model.probe' ||
        (scope && managementDigest(previous.readinessScope ?? null) !== managementDigest(scope)) ||
        (prepared &&
          (managementDigest(previous.localModelReadinessPreparation ?? null) !==
            managementDigest(prepared.anchor) ||
            managementDigest(previous.localModelReadinessOrigin ?? null) !==
              managementDigest(prepared.origin ?? null)))
      )
        throw new ManagementCommandError('conflict');
      return this.admit(
        input,
        guard,
        previous.purpose,
        previous.localModelReadinessPreparation
          ? {
              anchor: previous.localModelReadinessPreparation,
              ...(previous.localModelReadinessOrigin
                ? { origin: previous.localModelReadinessOrigin }
                : {}),
            }
          : undefined,
        previous.readinessScope,
        prepare
      );
    }
    return this.admit(
      input,
      guard,
      prepared?.origin ? nativeLocalReadinessPurpose : undefined,
      prepared,
      scope,
      prepare
    );
  }

  /** Original first-group record only. Absence and a historical record without origin are distinct. */
  readPreparation(commandId: string): { present: boolean; anchor?: ReadinessPreparationAnchor } {
    return this.reads.readPreparation(commandId);
  }

  /** B2 may consume only this original complete receipt, never a public ok boolean. */
  readNativeReadiness(raw: unknown, prepared?: PreparedOpenCodeReadinessOrigin) {
    return this.reads.readNativeReadiness(raw, prepared);
  }

  /** Exact private inspection only. The caller still needs captureReadinessReference to qualify it. */
  readRetainedProbe(commandId: string, context: string): Readonly<StoredModelProbe> {
    return this.reads.readRetainedProbe(commandId, context);
  }

  /** Original selection lookup by its explicit command, never a scan or latest-result fallback. */
  readScopedProbe(
    commandId: string,
    teamBindingDigest: string,
    selectionDigest: string
  ): Readonly<StoredModelProbe> {
    return this.reads.readScopedProbe(commandId, teamBindingDigest, selectionDigest);
  }

  /** Wait for the already admitted operation itself; never poll, admit or recreate it. */
  async awaitPrepared(commandId: string, context: string): Promise<void> {
    this.readRetainedProbe(commandId, context);
    const running = this.active.get(commandId)?.running;
    if (running) await running;
    this.readRetainedProbe(commandId, context);
  }

  captureReadinessReference(
    commandId: string,
    context: string,
    inspect: (saved: Readonly<StoredModelProbe>) => {
      target: ManagementTarget;
      originCurrent: boolean;
      accountDigest?: string;
    }
  ): ModelReadinessReference {
    return this.reads.captureReadinessReference(commandId, context, inspect);
  }

  assertReadinessReference(
    reference: ModelReadinessReference,
    inspect: Parameters<ModelProbeOwner['captureReadinessReference']>[2]
  ): void {
    return this.reads.assertReadinessReference(reference, inspect);
  }

  /** Historical source facts for a separately authorized same-target action, never a fresh grant. */
  readReadinessProvenance(
    reference: ModelReadinessReference,
    inspect: Parameters<ModelProbeOwner['captureReadinessReference']>[2]
  ): Readonly<StoredModelProbe> {
    return this.reads.readReadinessProvenance(reference, inspect);
  }

  /** Writer-only cleanup survives sealed work admission and revoked operator grants. */
  async cancelRetained(commandId: string, context: string): Promise<void> {
    this.options.assertWriter();
    const command = id.parse(commandId),
      entry = this.active.get(command);
    if (entry && entry.saved.context !== context) throw new ManagementCommandError('conflict');
    if (this.debt.has(command)) throw new ManagementCommandError('held');
    let retired: StoredModelProbe | undefined;
    try {
      if (entry) this.assertOriginal(entry);
      const saved = entry?.saved ?? this.options.store.read(command);
      if (!saved || saved.kind !== 'model.probe' || saved.context !== context)
        throw new ManagementCommandError('conflict');
      retired = { ...saved, readinessRetired: true };
      this.options.store.write(retired);
      if (entry) entry.saved = retired;
    } catch (error) {
      if (!entry && retired) this.debt.set(command, structuredClone(retired.readinessScope));
      if (!entry) throw error;
      // The matching original still owns cleanup, never a replacement receipt.
      entry.originalLost = true;
      await this.finish(entry, 'held', false);
      throw new ManagementCommandError('held');
    }
    if (entry) await this.finish(entry, 'cancelled', false);
    if (this.debt.has(command)) throw new ManagementCommandError('held');
    try {
      this.options.assertWriter();
      const original = this.options.store.read(command);
      if (
        !original ||
        original.kind !== 'model.probe' ||
        original.context !== context ||
        !original.readinessRetired ||
        original.resourceHeld ||
        entry?.originalLost ||
        !managementValuesEqual(original, entry?.saved ?? retired)
      )
        throw new ManagementCommandError('held');
    } catch (error) {
      if (entry) entry.originalLost = true;
      this.debt.set(command, structuredClone((entry?.saved ?? retired).readinessScope));
      throw error;
    }
  }
  /** Traversal is cleanup only; no successful-proof selection or new management target. */
  async cancelTeamPreparations(
    teamBindingDigest: string,
    actionDigest?: string,
    destinationKey?: string
  ): Promise<void> {
    this.options.assertWriter();
    const { commands, held } = selectTeamProbeCleanup(
      this.options.store.list(),
      [...this.active.values()].map((entry) => entry.saved),
      this.debt,
      teamBindingDigest,
      actionDigest,
      destinationKey
    );
    const results = await Promise.allSettled(
      commands.map((row) => this.cancelRetained(row.commandId, row.context!))
    );
    if (held || results.some((result) => result.status === 'rejected'))
      throw new ManagementCommandError('held');
  }

  /** Exact current proof only; running, held, historical text-only or expired rows cannot qualify. */
  readNativeCoordination(raw: unknown): ProviderModelProbeSnapshot | null {
    return this.reads.readNativeCoordination(raw);
  }

  private admit(
    input: ModelProbeInput,
    guard: () => boolean,
    purpose?: NativeModelProbePurpose,
    prepared?: { anchor: ReadinessPreparationAnchor; origin?: LocalModelReadinessOrigin },
    scope?: ModelReadinessProbeScope,
    prepare: ModelProbePreparation = this.options.prepare
  ): ProviderModelProbeSnapshot {
    this.assertAdmission();
    const admittedAt = Date.now();
    const pending = this.preparing.get(input.commandId);
    if (
      pending &&
      (pending.retired || (pending.resolvedContext ?? pending.context) !== input.context)
    )
      throw new ManagementCommandError('conflict');
    const privateScope = scope ? modelReadinessProbeScopeSchema.parse(scope) : undefined;
    const isCurrent = () => {
      try {
        return (
          guard() &&
          (!prepared?.origin || Date.now() < prepared.anchor.expiresAt) &&
          (!privateScope || Date.now() < privateScope.cutoff)
        );
      } catch {
        return false;
      }
    };
    if (!isCurrent()) throw new ManagementCommandError('held');
    const previous = this.options.store.read(input.commandId);
    const target = this.options.select(input.profileId, input.configRevision, previous);
    const originProof = preparedReadinessOrigin(prepare);
    if (prepared?.origin) assertReadinessOriginAdmission(prepared.origin, input, originProof, !previous);
    if (
      prepared?.origin &&
      this.options.readinessOriginCurrent?.(prepared.origin, input, isCurrent, originProof) !== true
    )
      throw new ManagementCommandError('held');
    const original = purpose ? { ...input, purpose, target } : input;
    const committed = prepared
      ? {
          ...original,
          localModelReadinessPreparation: prepared.anchor,
          ...(prepared.origin ? { localModelReadinessOrigin: prepared.origin } : {}),
        }
      : original;
    // Replay carries the exact original marker, including its historical absence.
    const preparationContext =
      previous?.kind === 'model.probe' ? previous.preparationContext : pending?.context;
    const admitted =
      preparationContext === undefined ? committed : { ...committed, preparationContext };
    const fingerprint = managementDigest(
      privateScope ? { ...admitted, readinessScope: privateScope } : admitted
    );
    if (previous) {
      if (previous.kind !== 'model.probe' || previous.fingerprint !== fingerprint)
        throw new ManagementCommandError('conflict');
      assertManagementTarget(previous, target);
      return this.snapshot(previous);
    }
    if (prepared && Date.now() >= prepared.anchor.expiresAt)
      throw new ManagementCommandError('held');
    this.options.fence.reserve(target.resourceId, input.commandId);
    let entry: ActiveProbe;
    let claimWriteAttempted = false;
    try {
      // Trusted composition may bind one operation's private process origin.
      // Replay and failed resource admission never capture a new native owner.
      const native = prepare(input, isCurrent, purpose, prepared?.origin);
      if (
        !Number.isSafeInteger(native.timeoutMs) ||
        native.timeoutMs < 1 ||
        native.timeoutMs > PURPOSE_PROBE_MAX_MS
      )
        throw new ManagementCommandError('invalid');
      const saved: StoredModelProbe = {
        schemaVersion: 1,
        ...target,
        kind: 'model.probe',
        ...(purpose ? { purpose } : {}),
        ...(prepared ? { localModelReadinessPreparation: structuredClone(prepared.anchor) } : {}),
        ...(prepared?.origin
          ? { localModelReadinessOrigin: structuredClone(prepared.origin) }
          : {}),
        ...(privateScope ? { readinessScope: privateScope } : {}),
        commandId: input.commandId,
        providerId: input.providerId,
        modelId: input.modelId,
        ...(input.effort === undefined ? {} : { effort: input.effort }),
        ...(input.modelContext === undefined ? {} : { modelContext: input.modelContext }),
        ...(input.context === undefined ? {} : { context: input.context }),
        ...(pending?.context === undefined ? {} : { preparationContext: pending.context }),
        ...(input.limits ? { limits: input.limits } : {}),
        fingerprint,
        phase: 'running',
        resourceHeld: true,
        ok: false,
        expiresAt:
          prepared?.origin || privateScope
            ? Math.min(
                admittedAt + native.timeoutMs,
                prepared?.anchor.expiresAt ?? Infinity,
                privateScope?.cutoff ?? Infinity
              )
            : (purpose ? admittedAt : Date.now()) + native.timeoutMs,
      };
      if (!isCurrent()) throw new ManagementCommandError('held');
      claimWriteAttempted = true;
      this.options.store.write(saved);
      if (pending) pending.claimed = true;
      entry = { saved, native, abort: new AbortController(), retired: false, isCurrent,
        ...(originProof ? { readinessOrigin: originProof } : {}) };
      this.active.set(input.commandId, entry);
    } catch (error) {
      // A write exception can follow durable publication of the original claim.
      this.options.fence.release(target.resourceId, input.commandId, !claimWriteAttempted);
      throw error;
    }
    entry.timer = setTimeout(
      () => {
        void this.finish(entry, 'cancelled', false);
      },
      purpose || privateScope
        ? Math.max(0, entry.saved.expiresAt - Date.now() - probeCleanupReserveMs)
        : entry.native.timeoutMs
    );
    entry.timer.unref();
    entry.running = this.run(entry);
    void entry.running;
    return this.snapshot(entry.saved);
  }

  read(raw: unknown): ProviderModelProbeSnapshot | null {
    return this.reads.read(raw);
  }

  /** Team evidence is usable only for the same current physical account/config target. */
  readCurrent(raw: unknown, prepared?: PreparedOpenCodeReadinessOrigin): ProviderModelProbeSnapshot | null {
    return this.reads.readCurrent(raw, prepared);
  }

  /** An active observation uses only its original owner's already verified source proof. */
  readActiveCurrent(raw: unknown): ProviderModelProbeSnapshot | undefined {
    this.assertAdmission();
    const input = identity.parse(raw), entry = this.active.get(input.commandId);
    if (!entry) return undefined;
    this.assertOriginal(entry);
    const value = this.reads.readCurrent(input);
    this.assertOriginal(entry);
    if (!value) throw new ManagementCommandError('held');
    return value;
  }

  async cancel(raw: unknown): Promise<ProviderModelProbeSnapshot> {
    this.assertAdmission();
    const input = identity.parse(raw),
      saved = this.original(input);
    const pending = this.preparing.get(input.commandId);
    if (pending) {
      if (!saved) {
        const originalIdentity = z
          .object({ profileId: id, configRevision: id })
          .safeParse(pending.identity);
        if (
          !originalIdentity.success ||
          originalIdentity.data.profileId !== input.profileId ||
          originalIdentity.data.configRevision !== input.configRevision
        )
          throw new ManagementCommandError('conflict');
      }
      pending.retired = true;
    }
    if (!saved) throw new ManagementCommandError('invalid');
    const entry = this.active.get(input.commandId);
    if (entry) await this.finish(entry, 'cancelled', false);
    else if (saved.phase === 'held' && !saved.resourceHeld) {
      // Abandon an unavailable model observation only after confirmed native
      // release. This settles cancellation without ever replaying its input.
      const cancelled: StoredModelProbe = { ...saved, phase: 'cancelled', ok: false };
      this.options.store.write(cancelled);
      return this.snapshot(cancelled);
    }
    return this.snapshot(entry?.saved ?? saved);
  }

  /** Composition cleanup only: the retained context binds the exact original Team selection. */
  readContextual(commandId: string, context: string): ProviderModelProbeSnapshot | null {
    return this.reads.readContextual(commandId, context);
  }

  /** Private original selection only; this read grants no fresh target or native readiness. */
  readPreparationContextual(
    commandId: string,
    context: string,
    legacyIdentity?: (
      original: Readonly<StoredModelProbe>,
      readOriginal: () => unknown
    ) => { profileId: string; configRevision: string; context: string }
  ): Readonly<StoredModelProbe> | null {
    return this.reads.readPreparationContextual(commandId, context, legacyIdentity);
  }

  /** Composition cleanup only: the retained context binds the exact original Team selection. */
  async cancelContextual(
    commandId: string,
    context: string,
    legacyIdentity?: (
      original: Readonly<StoredModelProbe>,
      readOriginal: () => unknown
    ) => { profileId: string; configRevision: string; context: string }
  ): Promise<ProviderModelProbeSnapshot> {
    this.assertAdmission();
    id.parse(commandId);
    const pending = this.preparing.get(commandId);
    const saved = this.readPreparationContextual(commandId, context, legacyIdentity);
    if (!saved) {
      if (pending) {
        if (pending.context !== context && pending.resolvedContext !== context)
          throw new ManagementCommandError('conflict');
        pending.retired = true;
      }
      throw new ManagementCommandError('conflict');
    }
    // The authoritative original has priority over any speculative preparation of its ID.
    if (pending) pending.retired = true;
    const entry = this.active.get(commandId);
    if (entry) await this.finish(entry, 'cancelled', false);
    else if (saved.phase === 'held' && !saved.resourceHeld) {
      const cancelled: StoredModelProbe = { ...saved, phase: 'cancelled', ok: false };
      this.options.store.write(cancelled);
      return this.snapshot(cancelled);
    }
    return this.snapshot(entry?.saved ?? saved);
  }

  private original(input: z.infer<typeof identity>): StoredModelProbe | undefined {
    return validateOriginalModelProbe(this.options.store.read(input.commandId), input);
  }

  private probeUncertain(saved: Readonly<StoredModelProbe>): boolean {
    const entry = this.active.get(saved.commandId);
    return (
      this.debt.has(saved.commandId) ||
      (!!entry && (!!entry.originalLost || !managementValuesEqual(entry.saved, saved)))
    );
  }
  private snapshot(current: StoredModelProbe): ProviderModelProbeSnapshot {
    const held =
      this.probeUncertain(current) ||
      (current.phase === 'running' && !this.active.has(current.commandId));
    return projectModelProbeSnapshot(current, held);
  }
  private originCurrent(saved: StoredModelProbe): boolean {
    return this.reads.originCurrent(saved);
  }
  private assertAdmission(): void {
    this.options.assertWriter();
    if (this.sealed) throw new ManagementCommandError('held');
  }
  private assertOriginal(entry: ActiveProbe): void {
    try {
      if (entry.originalLost) throw new ManagementCommandError('held');
      this.options.assertWriter();
      const original = this.options.store.read(entry.saved.commandId);
      if (
        this.active.get(entry.saved.commandId) !== entry ||
        !original ||
        !managementValuesEqual(original, entry.saved)
      )
        throw new ManagementCommandError('held');
    } catch {
      // A later identical row cannot undo uncertainty observed before physical cleanup.
      entry.originalLost = true;
      throw new ManagementCommandError('held');
    }
  }

  private async run(entry: ActiveProbe): Promise<void> {
    try {
      this.assertAdmission();
      if (
        !entry.isCurrent() ||
        ((entry.saved.purpose || entry.saved.readinessScope) && Date.now() >= entry.saved.expiresAt)
      ) {
        await this.finish(entry, 'cancelled', false);
        return;
      }
      assertManagementTarget(
        entry.saved,
        this.options.select(entry.saved.profileId, entry.saved.configRevision)
      );
      const ok = await entry.native.run(
        entry.abort.signal,
        entry.saved.purpose || entry.saved.readinessScope ? entry.saved.expiresAt : undefined
      );
      if (!entry.retired) this.assertOriginal(entry);
      if (!entry.retired && entry.saved.purpose === nativeLocalReadinessPurpose) {
        const evidence = nativeLocalReadinessEvidenceSchema.parse(entry.native.readiness?.());
        if (ok !== (evidence.decision === 'allow')) throw new ManagementCommandError('held');
        entry.readiness = evidence;
      }
      if (!entry.retired) await this.finish(entry, 'completed', ok);
    } catch {
      if (!entry.retired) await this.finish(entry, 'held', false);
    }
  }

  private finish(entry: ActiveProbe, phase: StoredModelProbe['phase'], ok: boolean): Promise<void> {
    if (entry.closing) return entry.closing;
    entry.retired = true; // Fence before abort or physical close; late success cannot win cancellation.
    entry.abort.abort();
    if (entry.timer) clearTimeout(entry.timer);
    entry.closing = Promise.resolve().then(async () => {
      let clean = false;
      try {
        clean = await entry.native.close(
          entry.saved.purpose || entry.saved.readinessScope ? entry.saved.expiresAt : undefined
        );
      } catch {
        /* Unknown custody remains held. */
      }
      try {
        // Native cleanup belongs to this entry even if its durable original was replaced.
        // Only the exact original may receive that cleanup or readiness result.
        this.assertOriginal(entry);
        if (
          phase === 'completed' &&
          (!entry.isCurrent() ||
            !this.originCurrent(entry.saved) ||
            ((entry.saved.purpose || entry.saved.readinessScope) &&
              Date.now() >= entry.saved.expiresAt))
        ) {
          phase = 'cancelled';
          ok = false;
        }
        let nativeFileKeyWitness: string | undefined;
        if (
          clean &&
          phase === 'completed' &&
          ok &&
          entry.saved.context &&
          ((entry.saved.purpose === nativeLocalReadinessPurpose &&
            entry.readiness?.ordinary === 'confirmed' &&
            entry.readiness.decision === 'allow') ||
            (entry.saved.purpose === undefined && entry.saved.readinessScope?.kind === 'native'))
        ) {
          try {
            const proof = entry.native.nativeFileKeyWitness?.();
            if (proof !== undefined) {
              if (
                !AcceptedOpenCodeV2FileKey.selected(
                  proof,
                  entry.saved.providerId,
                  entry.saved.modelId
                ) ||
                !proof.filesCurrent()
              )
                throw new ManagementCommandError('held');
              nativeFileKeyWitness = openCodeV2NativeFileWitnessSchema.parse(proof.encoded);
            }
          } catch {
            phase = 'held';
            ok = false;
          }
        }
        const completed: StoredModelProbe = {
          ...entry.saved,
          phase: clean ? phase : 'held',
          resourceHeld: !clean,
          ok: clean && phase === 'completed' && ok,
          ...(nativeFileKeyWitness === undefined ? {} : { nativeFileKeyWitness }),
          ...(clean && phase === 'completed' && entry.readiness
            ? {
                readiness: {
                  context: entry.saved.context!,
                  selectionDigest: entry.saved.selectionDigest,
                  evidence: entry.readiness,
                },
              }
            : {}),
        };
        if (phase === 'completed')
          assertManagementTarget(
            completed,
            this.options.select(completed.profileId, completed.configRevision)
          );
        this.assertOriginal(entry);
        this.options.store.write(completed);
        entry.saved = completed;
      } catch {
        entry.originalLost = true;
        clean = false;
        entry.saved.phase = 'held';
        entry.saved.ok = false;
        entry.saved.resourceHeld = true;
      }
      this.options.fence.release(entry.saved.resourceId, entry.saved.commandId, clean);
      if (!clean) this.debt.set(entry.saved.commandId, structuredClone(entry.saved.readinessScope));
      if (this.active.get(entry.saved.commandId) === entry)
        this.active.delete(entry.saved.commandId);
    });
    return entry.closing;
  }

  sealPreparations(): void {
    this.sealed = true;
    for (const pending of this.preparing.values()) pending.retired = true;
  }
  async settlePreparations(): Promise<void> {
    while (this.preparing.size)
      await Promise.allSettled([...this.preparing.values()].map((pending) => pending.settled));
  }
  seal(): void {
    this.sealPreparations();
    for (const entry of this.active.values()) void this.finish(entry, 'cancelled', false);
  }
  async close(): Promise<void> {
    this.seal();
    await Promise.allSettled(
      [...this.active.values()]
        .map((entry) => this.finish(entry, 'cancelled', false))
        .concat(this.settlePreparations())
    );
    await Promise.allSettled(
      [...this.active.values()].map((entry) => this.finish(entry, 'cancelled', false))
    );
    if (this.debt.size) throw new ManagementCommandError('held');
  }
}
