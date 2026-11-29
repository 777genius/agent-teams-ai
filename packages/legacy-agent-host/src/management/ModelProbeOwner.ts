import { channel } from 'node:diagnostics_channel';
import { z } from 'zod';
import { modelSelectionSchema } from '../modelSelection.js';

import {
  assertManagementTarget,
  createProbeReader,
  ManagementCommandError,
  ModelReadinessPreparationRequired,
  nativeLocalReadinessEvidenceSchema,
  modelReadinessProbeScopeSchema,
  modelReadinessReferenceSchema,
  selectTeamProbeCleanup,
  validateOriginalModelProbe,
} from './commandRecords.js';
export { ModelReadinessPreparationRequired } from './commandRecords.js';
import { managementDigest, managementValuesEqual } from './identity.js';
import { modelProbeLimitsSchema } from './modelLimits.js';
import { AcceptedOpenCodeV2FileKey, openCodeV2NativeFileWitnessSchema } from '../adapters/providers/OpenCodeV2SelectedFileKey.js';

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
} from './commandRecords.js';
import type { ProviderModelProbeSnapshot } from './contracts.js';
import type { ManagementResourceFence } from './ManagementResourceFence.js';
const refusalChannel = channel('agent-teams.legacy-host.first-refusal');
const id = z.string().min(1).max(256);
const identity = z.object({ commandId: id, profileId: id, configRevision: id }).strict();
const startSchema = identity
  .extend({
    providerId: id,
    modelId: modelSelectionSchema,
    limits: modelProbeLimitsSchema.optional(),
    effort: z
      .enum(['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max', 'ultra'])
      .optional(),
    modelContext: z.enum(['model-default', 'one-million']).optional(),
    context: z
      .string()
      .regex(/^[a-f0-9]{64}$/)
      .optional(),
  })
  .strict();
export type ModelProbeInput = z.infer<typeof startSchema>;
export const modelProbeInputSchema = startSchema;
export const nativeCoordinationPurpose = 'native-local-coordination-v1' as const;
export const nativeLocalReadinessPurpose = 'native-local-readiness-v1' as const;
export type NativeModelProbePurpose = typeof nativeCoordinationPurpose | typeof nativeLocalReadinessPurpose;
const coordinationIdentity = identity.extend({
  context: z.string().regex(/^[a-f0-9]{64}$/),
}).strict();
export interface NativeModelProbe {
  timeoutMs: number;
  run(signal: AbortSignal, originalDeadline?: number): Promise<boolean>;
  close(originalDeadline?: number): Promise<boolean>;
  /** Private adapter observation. Only the original owner can persist or qualify it. */
  readiness?(): NativeLocalReadinessEvidence | undefined;
  nativeFileKeyWitness?(): unknown;
}
export type ModelProbePreparation = (
  input: ModelProbeInput,
  isCurrent: () => boolean,
  purpose?: NativeModelProbePurpose,
  origin?: LocalModelReadinessOrigin
) => NativeModelProbe;
interface ActiveProbe {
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

interface PendingProbePreparation {
  context: string | undefined;
  resolvedContext?: string;
  identity: unknown;
  originalOwner: unknown;
  original: StoredManagementCommand | undefined;
  result: Promise<unknown>;
  retired: boolean;
  claimed: boolean;
}

/** Durable at-most-once admission for explicit model tests; lookup/restart cannot spend twice. */
export class ModelProbeOwner {
  private readonly active = new Map<string, ActiveProbe>();
  private readonly debt = new Map<string, ModelReadinessProbeScope | undefined>();
  private readonly preparing = new Map<string, PendingProbePreparation>();
  private sealed = false;
  readonly captureReadCurrent = createProbeReader(this.active, this.assertAdmission.bind(this), id => this.debt.has(id));
  constructor(
    private readonly options: {
      store: ManagementCommandStore;
      fence: ManagementResourceFence;
      assertWriter(): void;
      select(profileId: string, configRevision: string, original?: ManagementTarget): ManagementTarget;
      prepare: ModelProbePreparation;
      readinessOriginCurrent?(origin: LocalModelReadinessOrigin, input: ModelProbeInput,
        current?: () => boolean): boolean;
    }
  ) {}

  /** Register before asynchronous private identity work; no native or durable claim yet. */
  prepareContextual<T>(
    commandId: string,
    context: string | undefined,
    identityValue: unknown,
    action: (isCurrent: () => boolean, bindContext: (resolved: string) => void) => Promise<T>,
    originalOwner?: unknown
  ): Promise<T> {
    try {
      this.assertAdmission();
      id.parse(commandId);
      if (context !== undefined) coordinationIdentity.shape.context.parse(context);
      const capturedIdentity = structuredClone(identityValue);
      const original = this.options.store.read(commandId);
      if (original && (original.kind !== 'model.probe' ||
          original.preparationContext !== undefined && original.preparationContext !== context))
        throw new ManagementCommandError('conflict');
      const previous = this.preparing.get(commandId);
      if (previous) {
        if (previous.context !== context || previous.originalOwner !== originalOwner ||
            !managementValuesEqual(previous.identity, capturedIdentity))
          throw new ManagementCommandError('conflict');
        // The operation-tagged, full original input determines the private caller's result type.
        return previous.result as Promise<T>;
      }
      const completion = Promise.withResolvers<T>();
      const pending: PendingProbePreparation = {
        context, identity: capturedIdentity, originalOwner,
        original: structuredClone(original),
        result: completion.promise, retired: false, claimed: false,
      };
      this.preparing.set(commandId, pending);
      const isCurrent = () => {
        try {
          this.assertAdmission();
          if (pending.retired || !pending.claimed && this.preparing.get(commandId) !== pending ||
              !pending.claimed && !managementValuesEqual(
                this.options.store.read(commandId) ?? null, pending.original ?? null))
            throw new ManagementCommandError('held');
          return true;
        } catch { pending.retired = true; return false; }
      };
      const bindContext = (resolved: string) => {
        if (!isCurrent()) throw new ManagementCommandError('held');
        coordinationIdentity.shape.context.parse(resolved);
        if (pending.resolvedContext !== undefined && pending.resolvedContext !== resolved ||
            pending.original && (pending.original.kind !== 'model.probe' ||
              pending.original.context !== resolved)) {
          pending.retired = true;
          throw new ManagementCommandError('conflict');
        }
        pending.resolvedContext = resolved;
      };
      void Promise.resolve().then(() => {
        if (!isCurrent()) throw new ManagementCommandError('held');
        return action(isCurrent, bindContext);
      }).then(value => {
        if (!isCurrent()) throw new ManagementCommandError('held');
        completion.resolve(value);
      }).catch(error => { completion.reject(error); }).finally(() => {
        if (this.preparing.get(commandId) === pending) this.preparing.delete(commandId);
      });
      return completion.promise;
    } catch (error) { return Promise.reject(error); }
  }

  start(raw: unknown, guard: () => boolean = () => true,
    prepare: ModelProbePreparation = this.options.prepare): ProviderModelProbeSnapshot {
    return this.admit(startSchema.parse(raw), guard, undefined, undefined, undefined, prepare);
  }

  /** Private composition only. The strict public start parser cannot select this purpose. */
  startNativeCoordination(raw: unknown, guard: () => boolean,
    prepare: ModelProbePreparation = this.options.prepare): ProviderModelProbeSnapshot {
    const input = startSchema.extend({ context: coordinationIdentity.shape.context }).parse(raw);
    return this.admit(input, guard, nativeCoordinationPurpose, undefined, undefined, prepare);
  }

  /** Private compound proof; the public start parser cannot supply purpose or evidence. */
  startNativeReadiness(raw: unknown, guard: () => boolean, scope?: ModelReadinessProbeScope,
    prepare: ModelProbePreparation = this.options.prepare): ProviderModelProbeSnapshot {
    const input = startSchema.extend({ context: coordinationIdentity.shape.context }).parse(raw);
    return this.admit(input, guard, nativeLocalReadinessPurpose, undefined, scope, prepare);
  }

  /** Private preparation composition; never upgrades an already retained ordinary receipt. */
  startPrepared(raw: unknown, guard: () => boolean, prepared?: {
    anchor: ReadinessPreparationAnchor; origin?: LocalModelReadinessOrigin;
  }, scope?: ModelReadinessProbeScope,
    prepare: ModelProbePreparation = this.options.prepare): ProviderModelProbeSnapshot {
    this.assertAdmission();
    const input = startSchema.parse(raw), previous = this.options.store.read(input.commandId);
    if (previous) {
      if (previous.kind !== 'model.probe' || scope &&
          managementDigest(previous.readinessScope ?? null) !== managementDigest(scope) || prepared &&
          (managementDigest(previous.localModelReadinessPreparation ?? null) !== managementDigest(prepared.anchor) ||
           managementDigest(previous.localModelReadinessOrigin ?? null) !== managementDigest(prepared.origin ?? null)))
        throw new ManagementCommandError('conflict');
      return this.admit(input, guard, previous.purpose,
        previous.localModelReadinessPreparation ? {
          anchor: previous.localModelReadinessPreparation,
          ...(previous.localModelReadinessOrigin ? { origin: previous.localModelReadinessOrigin } : {}),
        } : undefined, previous.readinessScope, prepare);
    }
    return this.admit(input, guard, prepared?.origin ? nativeLocalReadinessPurpose : undefined, prepared, scope, prepare);
  }

  /** Original first-group record only. Absence and a historical record without origin are distinct. */
  readPreparation(commandId: string): { present: boolean; anchor?: ReadinessPreparationAnchor } {
    this.assertAdmission();
    const saved = this.options.store.read(id.parse(commandId));
    if (!saved) return { present: false };
    if (saved.kind !== 'model.probe') throw new ManagementCommandError('conflict');
    const anchor = saved.localModelReadinessPreparation;
    if (anchor && anchor.anchorCommandId !== commandId) throw new ManagementCommandError('conflict');
    return { present: true, ...(anchor ? { anchor: structuredClone(anchor) } : {}) };
  }

  /** B2 may consume only this original complete receipt, never a public ok boolean. */
  readNativeReadiness(raw: unknown) {
    this.assertAdmission();
    const input = coordinationIdentity.parse(raw), saved = this.original(input);
    if (!saved) return null;
    if (saved.purpose !== nativeLocalReadinessPurpose || saved.context !== input.context)
      throw new ManagementCommandError('conflict');
    assertManagementTarget(saved, this.options.select(input.profileId, input.configRevision));
    if (this.probeUncertain(saved) || saved.phase !== 'completed' || !saved.ok || saved.readinessRetired || saved.resourceHeld || !saved.readiness ||
        saved.readiness.evidence.decision !== 'allow' ||
        saved.readiness.evidence.ordinary !== 'confirmed' || !this.originCurrent(saved) ||
        Date.now() >= saved.expiresAt || saved.readiness.context !== input.context ||
        saved.readiness.selectionDigest !== saved.selectionDigest)
      throw new ManagementCommandError('held');
    return Object.freeze({ ...this.snapshot(saved), readiness: structuredClone(saved.readiness) });
  }

  /** Exact private inspection only. The caller still needs captureReadinessReference to qualify it. */
  readRetainedProbe(commandId: string, context: string): Readonly<StoredModelProbe> {
    this.assertAdmission();
    const saved = this.options.store.read(id.parse(commandId));
    if (!saved || saved.kind !== 'model.probe' || saved.context !== context)
      throw new ManagementCommandError('conflict');
    return Object.freeze(structuredClone(saved));
  }

  /** Original selection lookup by its explicit command, never a scan or latest-result fallback. */
  readScopedProbe(commandId: string, teamBindingDigest: string, selectionDigest: string): Readonly<StoredModelProbe> {
    this.assertAdmission();
    const saved = this.options.store.read(id.parse(commandId));
    if (!saved || saved.kind !== 'model.probe' || !saved.context ||
        saved.readinessScope?.teamBindingDigest !== teamBindingDigest ||
        saved.readinessScope.selectionDigest !== selectionDigest)
      throw new ManagementCommandError('conflict');
    return Object.freeze(structuredClone(saved));
  }

  /** Wait for the already admitted operation itself; never poll, admit or recreate it. */
  async awaitPrepared(commandId: string, context: string): Promise<void> {
    this.readRetainedProbe(commandId, context);
    const running = this.active.get(commandId)?.running;
    if (running) await running;
    this.readRetainedProbe(commandId, context);
  }

  captureReadinessReference(commandId: string, context: string, inspect: (saved: Readonly<StoredModelProbe>) => {
    target: ManagementTarget; originCurrent: boolean; accountDigest?: string;
  }): ModelReadinessReference {
    let phase: 'read' | 'inspect' | 'admission' | 'target' | 'scope' | 'retired' | 'completion' |
      'probe-expiry' | 'scope-cutoff' | 'preparation-expiry' | 'origin' | 'purpose' | 'readiness' |
      'account' | 'projection' = 'read';
    let reason: 'held' | 'threw' = 'threw';
    let probeCutoff: number | null = null, probeNow: number | null = null;
    let scopeCutoff: number | null = null, scopeNow: number | null = null;
    let preparationCutoff: number | null = null, preparationNow: number | null = null;
    const held: () => never = () => { reason = 'held'; throw new ManagementCommandError('held'); };
    try {
      const saved = this.readRetainedProbe(commandId, context);
      phase = 'inspect'; const current = inspect(saved);
      phase = 'admission'; this.assertAdmission();
      phase = 'target'; assertManagementTarget(saved, current.target);
      phase = 'scope'; if (!saved.readinessScope) held();
      phase = 'retired'; if (saved.readinessRetired) held();
      phase = 'completion'; if (this.probeUncertain(saved) || saved.phase !== 'completed' || !saved.ok || saved.resourceHeld) held();
      phase = 'probe-expiry'; if ((probeNow = Date.now()) >= (probeCutoff = saved.expiresAt)) held();
      phase = 'scope-cutoff'; if ((scopeNow = Date.now()) >= (scopeCutoff = saved.readinessScope.cutoff)) held();
      phase = 'preparation-expiry';
      if (saved.localModelReadinessPreparation &&
          (preparationNow = Date.now()) >= (preparationCutoff = saved.localModelReadinessPreparation.expiresAt)) held();
      phase = 'origin'; if (!current.originCurrent) held();
      phase = 'purpose'; if (saved.purpose !== undefined && saved.purpose !== nativeLocalReadinessPurpose) held();
      phase = 'readiness';
      if (saved.purpose === nativeLocalReadinessPurpose && (!saved.readiness ||
          saved.readiness.context !== context || saved.readiness.selectionDigest !== saved.selectionDigest ||
          saved.readiness.evidence.decision !== 'allow' || saved.readiness.evidence.ordinary !== 'confirmed' ||
          saved.readiness.evidence.accountDigest !== current.accountDigest)) held();
      phase = 'account';
      if (saved.nativeFileKeyWitness !== undefined && current.accountDigest === undefined ||
          saved.readinessScope.accountDigest !== undefined &&
          saved.readinessScope.accountDigest !== current.accountDigest) held();
      phase = 'projection';
      return modelReadinessReferenceSchema.parse({
        commandId, context, profileId: saved.profileId, configRevision: saved.configRevision,
        fingerprint: saved.fingerprint, selectionDigest: saved.selectionDigest, resourceId: saved.resourceId,
        purpose: saved.purpose ?? 'ordinary', expiresAt: saved.expiresAt,
        preparationDigest: managementDigest({ scope: saved.readinessScope,
          anchor: saved.localModelReadinessPreparation ?? null, origin: saved.localModelReadinessOrigin ?? null,
          ...(saved.nativeFileKeyWitness === undefined ? {} : { nativeFileKeyWitness: managementDigest(saved.nativeFileKeyWitness) }) }),
        mechanismDigest: saved.readinessScope.mechanismDigest,
      });
    } catch (error) {
      if (error instanceof ModelReadinessPreparationRequired) throw error;
      if (refusalChannel.hasSubscribers) try {
        refusalChannel.publish({ kind: 'reference', commandDigest: managementDigest(commandId),
          contextDigest: managementDigest(context), phase, reason,
          probeCutoff, probeNow, scopeCutoff, scopeNow, preparationCutoff, preparationNow });
      } catch { /* The original refusal remains authoritative. */ }
      throw error;
    }
  }

  assertReadinessReference(reference: ModelReadinessReference,
    inspect: Parameters<ModelProbeOwner['captureReadinessReference']>[2]): void {
    const input = modelReadinessReferenceSchema.parse(reference);
    if (managementDigest(input) !== managementDigest(this.captureReadinessReference(
      input.commandId, input.context, inspect))) throw new ManagementCommandError('conflict');
  }

  /** Historical source facts for a separately authorized same-target action, never a fresh grant. */
  readReadinessProvenance(reference: ModelReadinessReference,
    inspect: Parameters<ModelProbeOwner['captureReadinessReference']>[2]): Readonly<StoredModelProbe> {
    const input = modelReadinessReferenceSchema.parse(reference);
    const saved = this.readRetainedProbe(input.commandId, input.context), current = inspect(saved);
    assertManagementTarget(saved, current.target);
    if (this.probeUncertain(saved) || !saved.readinessScope || saved.phase !== 'completed' || !saved.ok || saved.resourceHeld ||
        !current.originCurrent || saved.fingerprint !== input.fingerprint ||
        saved.selectionDigest !== input.selectionDigest || saved.resourceId !== input.resourceId ||
        saved.profileId !== input.profileId || saved.configRevision !== input.configRevision ||
        saved.expiresAt !== input.expiresAt || (saved.purpose ?? 'ordinary') !== input.purpose ||
        saved.readinessScope.mechanismDigest !== input.mechanismDigest ||
        managementDigest({ scope: saved.readinessScope, anchor: saved.localModelReadinessPreparation ?? null,
          origin: saved.localModelReadinessOrigin ?? null,
          ...(saved.nativeFileKeyWitness === undefined ? {} : { nativeFileKeyWitness: managementDigest(saved.nativeFileKeyWitness) }) }) !== input.preparationDigest ||
        (saved.purpose === undefined ? saved.readinessScope.kind !== 'native' :
          saved.purpose !== nativeLocalReadinessPurpose || !saved.readiness ||
          saved.readiness.context !== input.context || saved.readiness.selectionDigest !== saved.selectionDigest ||
          saved.readiness.evidence.decision !== 'allow' || saved.readiness.evidence.ordinary !== 'confirmed' ||
          saved.readiness.evidence.accountDigest !== current.accountDigest) ||
        saved.nativeFileKeyWitness !== undefined && current.accountDigest === undefined ||
        saved.readinessScope.accountDigest !== undefined && saved.readinessScope.accountDigest !== current.accountDigest)
      throw new ManagementCommandError('held');
    this.assertAdmission();
    return saved;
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
  async cancelTeamPreparations(teamBindingDigest: string, actionDigest?: string, destinationKey?: string): Promise<void> {
    this.options.assertWriter();
    const { commands, held } = selectTeamProbeCleanup(this.options.store.list(),
      [...this.active.values()].map(entry => entry.saved), this.debt, teamBindingDigest, actionDigest, destinationKey);
    const results = await Promise.allSettled(commands.map(row => this.cancelRetained(row.commandId, row.context!)));
    if (held || results.some(result => result.status === 'rejected')) throw new ManagementCommandError('held');
  }

  /** Exact current proof only; running, held, historical text-only or expired rows cannot qualify. */
  readNativeCoordination(raw: unknown): ProviderModelProbeSnapshot | null {
    this.assertAdmission();
    const input = coordinationIdentity.parse(raw), saved = this.original(input);
    if (!saved) return null;
    if (saved.purpose !== nativeCoordinationPurpose || saved.context !== input.context)
      throw new ManagementCommandError('conflict');
    assertManagementTarget(saved, this.options.select(input.profileId, input.configRevision));
    if (this.probeUncertain(saved) || saved.phase !== 'completed' || !saved.ok || saved.resourceHeld || Date.now() >= saved.expiresAt)
      throw new ManagementCommandError('held');
    return this.snapshot(saved);
  }

  private admit(input: ModelProbeInput, guard: () => boolean,
    purpose?: NativeModelProbePurpose,
    prepared?: { anchor: ReadinessPreparationAnchor; origin?: LocalModelReadinessOrigin },
    scope?: ModelReadinessProbeScope,
    prepare: ModelProbePreparation = this.options.prepare
  ): ProviderModelProbeSnapshot {
    this.assertAdmission();
    const admittedAt = Date.now();
    const pending = this.preparing.get(input.commandId);
    if (pending && (pending.retired || (pending.resolvedContext ?? pending.context) !== input.context))
      throw new ManagementCommandError('conflict');
    const privateScope = scope ? modelReadinessProbeScopeSchema.parse(scope) : undefined;
    const isCurrent = () => {
      try {
        return guard() && (!prepared?.origin || Date.now() < prepared.anchor.expiresAt) &&
          (!privateScope || Date.now() < privateScope.cutoff);
      } catch {
        return false;
      }
    };
    if (!isCurrent()) throw new ManagementCommandError('held');
    const previous = this.options.store.read(input.commandId);
    const target = this.options.select(input.profileId, input.configRevision, previous);
    if (prepared?.origin && this.options.readinessOriginCurrent?.(prepared.origin, input, isCurrent) !== true)
      throw new ManagementCommandError('held');
    const original = purpose ? { ...input, purpose, target } : input;
    const committed = prepared ? { ...original, localModelReadinessPreparation: prepared.anchor,
      ...(prepared.origin ? { localModelReadinessOrigin: prepared.origin } : {}) } : original;
    // Replay carries the exact original marker, including its historical absence.
    const preparationContext = previous?.kind === 'model.probe' ? previous.preparationContext : pending?.context;
    const admitted = preparationContext === undefined ? committed :
      { ...committed, preparationContext };
    const fingerprint = managementDigest(privateScope ? { ...admitted, readinessScope: privateScope } : admitted);
    if (previous) {
      if (previous.kind !== 'model.probe' || previous.fingerprint !== fingerprint)
        throw new ManagementCommandError('conflict');
      assertManagementTarget(previous, target);
      return this.snapshot(previous);
    }
    if (prepared && Date.now() >= prepared.anchor.expiresAt) throw new ManagementCommandError('held');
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
        native.timeoutMs > (purpose ? 90000 : 180000)
      )
        throw new ManagementCommandError('invalid');
      const saved: StoredModelProbe = {
        schemaVersion: 1,
        ...target,
        kind: 'model.probe',
        ...(purpose ? { purpose } : {}),
        ...(prepared ? { localModelReadinessPreparation: structuredClone(prepared.anchor) } : {}),
        ...(prepared?.origin ? { localModelReadinessOrigin: structuredClone(prepared.origin) } : {}),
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
        expiresAt: prepared?.origin || privateScope
          ? Math.min(admittedAt + native.timeoutMs, prepared?.anchor.expiresAt ?? Infinity,
            privateScope?.cutoff ?? Infinity)
          : (purpose ? admittedAt : Date.now()) + native.timeoutMs,
      };
      if (!isCurrent()) throw new ManagementCommandError('held');
      claimWriteAttempted = true;
      this.options.store.write(saved);
      if (pending) pending.claimed = true;
      entry = { saved, native, abort: new AbortController(), retired: false, isCurrent };
      this.active.set(input.commandId, entry);
    } catch (error) {
      // A write exception can follow durable publication of the original claim.
      this.options.fence.release(target.resourceId, input.commandId, !claimWriteAttempted);
      throw error;
    }
    entry.timer = setTimeout(() => {
      void this.finish(entry, 'cancelled', false);
    }, purpose || privateScope ? Math.max(0, entry.saved.expiresAt - Date.now()) : entry.native.timeoutMs);
    entry.timer.unref();
    entry.running = this.run(entry);
    void entry.running;
    return this.snapshot(entry.saved);
  }

  read(raw: unknown): ProviderModelProbeSnapshot | null {
    this.assertAdmission();
    const input = identity.parse(raw),
      saved = this.original(input);
    return saved ? this.snapshot(saved) : null;
  }

  /** Team evidence is usable only for the same current physical account/config target. */
  readCurrent(raw: unknown): ProviderModelProbeSnapshot | null {
    this.assertAdmission();
    const input = identity.parse(raw),
      saved = this.original(input);
    if (!saved) return null;
    assertManagementTarget(saved, this.options.select(input.profileId, input.configRevision));
    if (!this.originCurrent(saved)) throw new ManagementCommandError('held');
    return this.snapshot(saved);
  }

  async cancel(raw: unknown): Promise<ProviderModelProbeSnapshot> {
    this.assertAdmission();
    const input = identity.parse(raw), saved = this.original(input);
    const pending = this.preparing.get(input.commandId);
    if (pending) {
      if (!saved) {
        const originalIdentity = z.object({ profileId: id, configRevision: id }).safeParse(pending.identity);
        if (!originalIdentity.success || originalIdentity.data.profileId !== input.profileId ||
            originalIdentity.data.configRevision !== input.configRevision)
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
    this.assertAdmission();
    const saved = this.options.store.read(id.parse(commandId));
    if (!saved) return null;
    if (saved.kind !== 'model.probe' || saved.context !== context)
      throw new ManagementCommandError('conflict');
    return this.snapshot(saved);
  }

  /** Private original selection only; this read grants no fresh target or native readiness. */
  readPreparationContextual(commandId: string, context: string,
    legacyIdentity?: (original: Readonly<StoredModelProbe>, readOriginal: () => unknown) =>
      { profileId: string; configRevision: string; context: string }
  ): Readonly<StoredModelProbe> | null {
    this.assertAdmission();
    const saved = this.options.store.read(id.parse(commandId));
    if (!saved) {
      const pending = this.preparing.get(commandId);
      if (pending && pending.context !== context && pending.resolvedContext !== context)
        throw new ManagementCommandError('conflict');
      return null;
    }
    if (saved.kind !== 'model.probe') throw new ManagementCommandError('conflict');
    if ((saved.preparationContext ?? saved.context) !== context) {
      if (saved.preparationContext !== undefined || !legacyIdentity)
        throw new ManagementCommandError('conflict');
      const original = legacyIdentity(saved, () => this.options.store.read(commandId));
      if (original.profileId !== saved.profileId || original.configRevision !== saved.configRevision ||
          original.context !== saved.context) throw new ManagementCommandError('conflict');
    }
    this.assertAdmission();
    if (!managementValuesEqual(saved, this.options.store.read(commandId) ?? null))
      throw new ManagementCommandError('conflict');
    return Object.freeze(structuredClone(saved));
  }

  /** Composition cleanup only: the retained context binds the exact original Team selection. */
  async cancelContextual(commandId: string, context: string,
    legacyIdentity?: (original: Readonly<StoredModelProbe>, readOriginal: () => unknown) =>
      { profileId: string; configRevision: string; context: string }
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
    return this.debt.has(saved.commandId) || !!entry &&
      (!!entry.originalLost || !managementValuesEqual(entry.saved, saved));
  }
  private snapshot(current: StoredModelProbe): ProviderModelProbeSnapshot {
    const held = this.probeUncertain(current) || current.phase === 'running' && !this.active.has(current.commandId);
    return {
      commandId: current.commandId,
      profileId: current.profileId,
      configRevision: current.configRevision,
      providerId: current.providerId,
      modelId: current.modelId,
      ...(current.effort === undefined ? {} : { effort: current.effort }),
      ...(current.modelContext === undefined ? {} : { modelContext: current.modelContext }),
      ...(current.context === undefined ? {} : { context: current.context }),
      ...(current.limits ? { limits: current.limits } : {}),
      phase: held ? 'held' : current.phase,
      ok: !held && current.phase === 'completed' && current.ok && !current.readinessRetired,
      expiresAt: current.expiresAt,
    };
  }
  private originCurrent(saved: StoredModelProbe): boolean {
    if (!saved.localModelReadinessOrigin) return true;
    try { return this.options.readinessOriginCurrent?.(saved.localModelReadinessOrigin, saved) === true; }
    catch { return false; }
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
      if (this.active.get(entry.saved.commandId) !== entry || !original ||
          !managementValuesEqual(original, entry.saved)) throw new ManagementCommandError('held');
    } catch {
      // A later identical row cannot undo uncertainty observed before physical cleanup.
      entry.originalLost = true;
      throw new ManagementCommandError('held');
    }
  }

  private async run(entry: ActiveProbe): Promise<void> {
    try {
      this.assertAdmission();
      if (!entry.isCurrent() || (entry.saved.purpose || entry.saved.readinessScope) && Date.now() >= entry.saved.expiresAt) {
        await this.finish(entry, 'cancelled', false);
        return;
      }
      assertManagementTarget(
        entry.saved,
        this.options.select(entry.saved.profileId, entry.saved.configRevision)
      );
      const ok = await entry.native.run(entry.abort.signal,
        entry.saved.purpose || entry.saved.readinessScope ? entry.saved.expiresAt : undefined);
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
        clean = await entry.native.close(entry.saved.purpose || entry.saved.readinessScope ? entry.saved.expiresAt : undefined);
      } catch {
        /* Unknown custody remains held. */
      }
      try {
        // Native cleanup belongs to this entry even if its durable original was replaced.
        // Only the exact original may receive that cleanup or readiness result.
        this.assertOriginal(entry);
        if (phase === 'completed' && (!entry.isCurrent() || !this.originCurrent(entry.saved) ||
            (entry.saved.purpose || entry.saved.readinessScope) && Date.now() >= entry.saved.expiresAt)) {
          phase = 'cancelled';
          ok = false;
        }
        let nativeFileKeyWitness: string | undefined;
        if (clean && phase === 'completed' && ok && entry.saved.context &&
            (entry.saved.purpose === nativeLocalReadinessPurpose && entry.readiness?.ordinary === 'confirmed' &&
              entry.readiness.decision === 'allow' ||
              entry.saved.purpose === undefined && entry.saved.readinessScope?.kind === 'native')) {
          try {
            const proof = entry.native.nativeFileKeyWitness?.();
            if (proof !== undefined) {
              if (!AcceptedOpenCodeV2FileKey.selected(proof, entry.saved.providerId, entry.saved.modelId) ||
                  !proof.filesCurrent()) throw new ManagementCommandError('held');
              nativeFileKeyWitness = openCodeV2NativeFileWitnessSchema.parse(proof.encoded);
            }
          } catch { phase = 'held'; ok = false; }
        }
        const completed: StoredModelProbe = {
          ...entry.saved,
          phase: clean ? phase : 'held',
          resourceHeld: !clean,
          ok: clean && phase === 'completed' && ok,
          ...(nativeFileKeyWitness === undefined ? {} : { nativeFileKeyWitness }),
          ...(clean && phase === 'completed' && entry.readiness ? { readiness: {
            context: entry.saved.context!, selectionDigest: entry.saved.selectionDigest,
            evidence: entry.readiness,
          } } : {}),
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

  seal(): void {
    this.sealed = true;
    for (const pending of this.preparing.values()) pending.retired = true;
    for (const entry of this.active.values()) void this.finish(entry, 'cancelled', false);
  }
  async close(): Promise<void> {
    this.seal();
    await Promise.allSettled(
      [...this.active.values()].map((entry) => this.finish(entry, 'cancelled', false))
    );
    if (this.debt.size) throw new ManagementCommandError('held');
  }
}
