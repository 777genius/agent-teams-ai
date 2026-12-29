import type { PreparedOpenCodeReadinessOrigin } from '../adapters/providers/PreparedOpenCodeReadinessOrigin.js';
import { channel } from 'node:diagnostics_channel';
import type { ModelProbeOwnerOptions, PendingProbePreparation } from './ModelProbeOwner.js';
import { z } from 'zod';
import { managementDigest, managementValuesEqual } from './identity.js';
import { storedSkillCommandSchema } from '../skills/skillRecords.js';
import {
  ManagementCommandError,
  assertManagementTarget,
  nativeCoordinationPurpose,
  nativeLocalReadinessPurpose,
  modelProbeIdentitySchema,
  modelProbeCoordinationIdentitySchema,
  storedCredentialCommandSchema,
  storedOAuthCommandSchema,
  modelProbeEvidenceExpiresAt,
  modelReadinessReferenceSchema,
  storedModelProbeSchema,
  storedRuntimeSourceCommandSchema,
} from './commandIdentity.js';
import type {
  ReadinessPreparationAnchor,
  ModelReadinessProbeScope,
  ModelReadinessReference,
  StoredModelProbe,
} from './commandIdentity.js';
export {
  nativeCoordinationPurpose,
  nativeLocalReadinessPurpose,
  modelProbeIdentitySchema,
  modelProbeInputSchema,
  modelProbeCoordinationIdentitySchema,
  modelProbeEvidenceExpiresAt,
  projectModelProbeSnapshot,
  storedCredentialCommandSchema,
  storedOAuthCommandSchema,
  readinessSourceReferenceSchema,
  localModelReadinessOriginSchema,
  localModelReadinessPreparationSchema,
  nativeLocalReadinessEvidenceSchema,
  modelReadinessProbeScopeSchema,
  modelReadinessReferenceSchema,
  storedModelProbeSchema,
  legacyStoredRuntimeSourceCommandSchema,
  protectedStoredRuntimeSourceCommandSchema,
  storedRuntimeSourceCommandSchema,
} from './commandIdentity.js';
export type {
  NativeModelProbePurpose,
  ModelProbeInput,
  StoredCredentialCommand,
  StoredOAuthCommand,
  LocalModelReadinessOrigin,
  ReadinessSourceReference,
  LocalModelReadinessPreparation,
  ReadinessPreparationAnchor,
  NativeLocalReadinessEvidence,
  ModelReadinessProbeScope,
  ModelReadinessReference,
  StoredModelProbe,
  StoredRuntimeSourceCommand,
} from './commandIdentity.js';
import type { ManagementTarget } from './commandIdentity.js';
export {
  ManagementCommandError,
  assertManagementTarget,
  oauthIdentitySchema,
  oauthStartSchema,
  oauthCompleteSchema,
  oauthStartOriginal,
  oauthCompletionOriginal,
  projectOAuthSnapshot,
  projectOAuthPendingSnapshot,
  projectOAuthAuthorization,
} from './commandIdentity.js';
export type {
  ManagementTarget,
  OAuthStart,
  OAuthComplete,
  OAuthIdentity,
  OAuthCompletionInput,
} from './commandIdentity.js';
import { storedExtensionCommandSchema } from '../extensions/extensionRecords.js';
import type { ProviderModelProbeSnapshot } from './contracts.js';

export const storedManagementCommandSchema = z.union([
  z.discriminatedUnion('kind', [
    storedSkillCommandSchema,
    storedCredentialCommandSchema,
    storedOAuthCommandSchema,
    storedModelProbeSchema,
    storedExtensionCommandSchema,
  ]),
  storedRuntimeSourceCommandSchema,
]);
export type StoredManagementCommand = z.infer<typeof storedManagementCommandSchema>;
/** A targetless cancellation fences only one original private preparation. */
export const storedModelProbeCancellationSchema = z
  .object({
    schemaVersion: z.literal(1),
    kind: z.literal('model.probe.cancelled'),
    commandId: modelProbeIdentitySchema.shape.commandId,
    preparationContext: modelProbeCoordinationIdentitySchema.shape.context,
    resourceHeld: z.literal(false),
  })
  .strict();
export type StoredModelProbeCancellation = z.infer<typeof storedModelProbeCancellationSchema>;
export interface ManagementCommandStore {
  read(commandId: string): StoredManagementCommand | undefined;
  /** canonicalManagementValue() of exactly what read() returns now; undefined when absent. */
  readCanonical?(commandId: string): string | undefined;
  write(record: StoredManagementCommand): void;
  list(): Iterable<StoredManagementCommand>;
  readCancellation?(commandId: string): StoredModelProbeCancellation | undefined;
  writeCancellation?(record: StoredModelProbeCancellation): void;
  /**
   * Identity of an unchanged receipt file that this store has already fully verified, or
   * undefined when that cannot be shown cheaply. Equal signatures mean identical receipt content.
   */
  receiptSignature?(commandId: string): string | undefined;
  /** Combined identity of every receipt file, or undefined when it cannot be proven cheaply. */
  stateSignature?(): string | undefined;
}

export function readModelProbeCancellation(
  store: ManagementCommandStore,
  commandId: string,
  context: string
): boolean {
  modelProbeIdentitySchema.shape.commandId.parse(commandId);
  modelProbeCoordinationIdentitySchema.shape.context.parse(context);
  const original = store.readCancellation?.(commandId);
  if (!original) return false;
  const saved = storedModelProbeCancellationSchema.parse(original);
  if (saved.commandId !== commandId || saved.preparationContext !== context)
    throw new ManagementCommandError('conflict');
  return true;
}

export function retainModelProbeCancellation(
  store: ManagementCommandStore,
  commandId: string,
  context: string,
  pending?: PendingProbePreparation
): void {
  if (readModelProbeCancellation(store, commandId, context)) return;
  if (store.read(commandId)) throw new ManagementCommandError('conflict');
  if (pending) {
    if (pending.context !== context && pending.resolvedContext !== context)
      throw new ManagementCommandError('conflict');
    if (pending.claimed) throw new ManagementCommandError('held');
    pending.retired = true;
  }
  if (!store.writeCancellation || !store.readCancellation) throw new ManagementCommandError('held');
  store.writeCancellation({
    schemaVersion: 1,
    kind: 'model.probe.cancelled',
    commandId,
    preparationContext: context,
    resourceHeld: false,
  });
  if (!readModelProbeCancellation(store, commandId, context))
    throw new ManagementCommandError('held');
}
/** Private cold preparation carries the actual snapshot; it is not an observed readiness refusal. */
export class ModelReadinessPreparationRequired extends ManagementCommandError {
  readonly original: Readonly<StoredModelProbe>;
  constructor(original: Readonly<StoredModelProbe>) {
    super('held');
    this.original = Object.freeze(structuredClone(original));
  }
}

/** Select cleanup from actual active originals, not a replacement's claimed scope. */
export function selectTeamProbeCleanup(
  records: Iterable<StoredManagementCommand>,
  activeRecords: readonly StoredModelProbe[],
  debt: ReadonlyMap<string, ModelReadinessProbeScope | undefined>,
  teamBindingDigest: string,
  actionDigest?: string,
  destinationKey?: string
): { commands: StoredModelProbe[]; held: boolean } {
  const matches = (scope: ModelReadinessProbeScope | undefined) =>
    scope !== undefined &&
    scope.teamBindingDigest === teamBindingDigest &&
    (actionDigest === undefined || scope.actionDigest === actionDigest) &&
    (destinationKey === undefined ||
      (scope.destinationKeys.length === 1 && scope.destinationKeys[0] === destinationKey));
  const active = new Map(activeRecords.map((row) => [row.commandId, row]));
  const commands = new Map<string, StoredModelProbe>();
  let held = [...debt.values()].some(matches);
  for (const row of records) {
    if (row.kind !== 'model.probe' || !matches(row.readinessScope)) continue;
    const original = active.get(row.commandId);
    if (debt.has(row.commandId) || (original && !matches(original.readinessScope))) {
      held = true;
      continue;
    }
    commands.set(row.commandId, original ?? row);
  }
  for (const row of active.values()) {
    if (!matches(row.readinessScope)) continue;
    if (debt.has(row.commandId)) held = true;
    else commands.set(row.commandId, row);
  }
  return { commands: [...commands.values()], held };
}

/** A read follows only its captured live writer's full acknowledged row. */
export function createProbeReader(
  active: ReadonlyMap<string, { saved: StoredModelProbe; originalLost?: true }>,
  assertAdmission: () => void,
  hasDebt: (commandId: string) => boolean
) {
  return (
    original: Readonly<StoredModelProbe> | null,
    readOriginal: () => Readonly<StoredModelProbe> | null
  ): (() => boolean) => {
    const entry = original ? active.get(original.commandId) : undefined;
    let lost = !!entry && !managementValuesEqual(entry.saved, original);
    return () => {
      if (lost) return false;
      try {
        assertAdmission();
        const current = readOriginal();
        assertAdmission();
        lost =
          !!entry?.originalLost ||
          (!!current?.ok && hasDebt(current.commandId)) ||
          (entry !== undefined && entry.saved.readinessRetired !== original?.readinessRetired) ||
          !managementValuesEqual(current, entry?.saved ?? original);
        return !lost;
      } catch {
        lost = true;
        return false;
      }
    };
  };
}

/**
 * In-flight observation only. True while the live writer still runs this exact original row inside
 * its lease. It never qualifies an outcome, evidence or readiness: every other answer, including a
 * finished, replaced or uncertain original, requires the complete current read.
 */
export function createRunningProbeObserver(
  active: ReadonlyMap<string, { saved: StoredModelProbe; originalLost?: true }>,
  assertAdmission: () => void,
  hasDebt: (commandId: string) => boolean
) {
  return (original: Readonly<StoredModelProbe>): boolean => {
    assertAdmission();
    const entry = active.get(original.commandId);
    return (
      entry !== undefined &&
      !entry.originalLost &&
      !hasDebt(original.commandId) &&
      entry.saved.phase === 'running' &&
      Date.now() < entry.saved.expiresAt &&
      managementValuesEqual(entry.saved, original)
    );
  };
}

export function validateOriginalModelProbe(
  saved: StoredManagementCommand | undefined,
  input: Pick<ManagementTarget, 'profileId' | 'configRevision'>
): StoredModelProbe | undefined {
  if (!saved) return undefined;
  if (
    saved.kind !== 'model.probe' ||
    saved.profileId !== input.profileId ||
    saved.configRevision !== input.configRevision
  )
    throw new ManagementCommandError('conflict');
  return saved;
}

/** Read continuations observe the same actual probe owner and its uncertainty/debt. */
export function createModelProbeReads(ports: {
  options: ModelProbeOwnerOptions;
  assertAdmission(): void;
  original(input: z.infer<typeof modelProbeIdentitySchema>): StoredModelProbe | undefined;
  snapshot(saved: StoredModelProbe): ProviderModelProbeSnapshot;
  probeUncertain(saved: Readonly<StoredModelProbe>): boolean;
  preparing(commandId: string): PendingProbePreparation | undefined;
  preparedOrigin?(saved: StoredModelProbe): PreparedOpenCodeReadinessOrigin | undefined;
}) {
  const id = modelProbeIdentitySchema.shape.commandId;

  function readPreparation(commandId: string): {
    present: boolean;
    anchor?: ReadinessPreparationAnchor;
  } {
    ports.assertAdmission();
    const saved = ports.options.store.read(id.parse(commandId));
    if (!saved) return { present: false };
    if (saved.kind !== 'model.probe') throw new ManagementCommandError('conflict');
    const anchor = saved.localModelReadinessPreparation;
    if (anchor && anchor.anchorCommandId !== commandId)
      throw new ManagementCommandError('conflict');
    return { present: true, ...(anchor ? { anchor: structuredClone(anchor) } : {}) };
  }

  function readNativeReadiness(raw: unknown, prepared?: PreparedOpenCodeReadinessOrigin) {
    ports.assertAdmission();
    const input = modelProbeCoordinationIdentitySchema.parse(raw),
      saved = ports.original(input);
    if (!saved) return null;
    if (saved.purpose !== nativeLocalReadinessPurpose || saved.context !== input.context)
      throw new ManagementCommandError('conflict');
    assertManagementTarget(saved, ports.options.select(input.profileId, input.configRevision));
    if (
      ports.probeUncertain(saved) ||
      saved.phase !== 'completed' ||
      !saved.ok ||
      saved.readinessRetired ||
      saved.resourceHeld ||
      !saved.readiness ||
      saved.readiness.evidence.decision !== 'allow' ||
      saved.readiness.evidence.ordinary !== 'confirmed' ||
      !originCurrent(saved, prepared) ||
      Date.now() >= saved.expiresAt ||
      saved.readiness.context !== input.context ||
      saved.readiness.selectionDigest !== saved.selectionDigest
    )
      throw new ManagementCommandError('held');
    return Object.freeze({ ...ports.snapshot(saved), readiness: structuredClone(saved.readiness) });
  }

  function readRetainedProbe(commandId: string, context: string): Readonly<StoredModelProbe> {
    ports.assertAdmission();
    const saved = ports.options.store.read(id.parse(commandId));
    if (!saved || saved.kind !== 'model.probe' || saved.context !== context)
      throw new ManagementCommandError('conflict');
    return Object.freeze(structuredClone(saved));
  }

  function readScopedProbe(
    commandId: string,
    teamBindingDigest: string,
    selectionDigest: string
  ): Readonly<StoredModelProbe> {
    ports.assertAdmission();
    const saved = ports.options.store.read(id.parse(commandId));
    if (
      !saved ||
      saved.kind !== 'model.probe' ||
      !saved.context ||
      saved.readinessScope?.teamBindingDigest !== teamBindingDigest ||
      saved.readinessScope.selectionDigest !== selectionDigest
    )
      throw new ManagementCommandError('conflict');
    return Object.freeze(structuredClone(saved));
  }

  function captureReadinessReference(
    commandId: string,
    context: string,
    inspect: (saved: Readonly<StoredModelProbe>) => {
      target: ManagementTarget;
      originCurrent: boolean;
      accountDigest?: string;
    }
  ): ModelReadinessReference {
    let phase:
      | 'read'
      | 'inspect'
      | 'admission'
      | 'target'
      | 'scope'
      | 'retired'
      | 'completion'
      | 'probe-expiry'
      | 'scope-cutoff'
      | 'preparation-expiry'
      | 'origin'
      | 'purpose'
      | 'readiness'
      | 'account'
      | 'projection' = 'read';
    let reason: 'held' | 'threw' = 'threw';
    let probeCutoff: number | null = null,
      probeNow: number | null = null;
    let scopeCutoff: number | null = null,
      scopeNow: number | null = null;
    let preparationCutoff: number | null = null,
      preparationNow: number | null = null;
    const held: () => never = () => {
      reason = 'held';
      throw new ManagementCommandError('held');
    };
    try {
      const saved = readRetainedProbe(commandId, context);
      phase = 'inspect';
      const current = inspect(saved);
      phase = 'admission';
      ports.assertAdmission();
      phase = 'target';
      assertManagementTarget(saved, current.target);
      phase = 'scope';
      if (!saved.readinessScope) held();
      phase = 'retired';
      if (saved.readinessRetired) held();
      phase = 'completion';
      if (
        ports.probeUncertain(saved) ||
        saved.phase !== 'completed' ||
        !saved.ok ||
        saved.resourceHeld
      )
        held();
      // A completed team Launch check carries one evidence cutoff for its whole capture epoch; it
      // replaces the run-bound cutoffs below. Every identity, origin and account check still applies.
      const evidenceCutoff = saved.readinessScope.evidenceCutoff;
      phase = 'probe-expiry';
      if ((probeNow = Date.now()) >= (probeCutoff = modelProbeEvidenceExpiresAt(saved))) held();
      phase = 'scope-cutoff';
      if (
        evidenceCutoff === undefined &&
        (scopeNow = Date.now()) >= (scopeCutoff = saved.readinessScope.cutoff)
      )
        held();
      phase = 'preparation-expiry';
      if (
        evidenceCutoff === undefined &&
        saved.localModelReadinessPreparation &&
        (preparationNow = Date.now()) >=
          (preparationCutoff = saved.localModelReadinessPreparation.expiresAt)
      )
        held();
      phase = 'origin';
      if (!current.originCurrent) held();
      phase = 'purpose';
      if (saved.purpose !== undefined && saved.purpose !== nativeLocalReadinessPurpose) held();
      phase = 'readiness';
      if (
        saved.purpose === nativeLocalReadinessPurpose &&
        (!saved.readiness ||
          saved.readiness.context !== context ||
          saved.readiness.selectionDigest !== saved.selectionDigest ||
          saved.readiness.evidence.decision !== 'allow' ||
          saved.readiness.evidence.ordinary !== 'confirmed' ||
          saved.readiness.evidence.accountDigest !== current.accountDigest)
      )
        held();
      phase = 'account';
      if (
        (saved.nativeFileKeyWitness !== undefined && current.accountDigest === undefined) ||
        (saved.readinessScope.accountDigest !== undefined &&
          saved.readinessScope.accountDigest !== current.accountDigest)
      )
        held();
      phase = 'projection';
      return modelReadinessReferenceSchema.parse({
        commandId,
        context,
        profileId: saved.profileId,
        configRevision: saved.configRevision,
        fingerprint: saved.fingerprint,
        selectionDigest: saved.selectionDigest,
        resourceId: saved.resourceId,
        purpose: saved.purpose ?? 'ordinary',
        expiresAt: modelProbeEvidenceExpiresAt(saved),
        preparationDigest: managementDigest({
          scope: saved.readinessScope,
          anchor: saved.localModelReadinessPreparation ?? null,
          origin: saved.localModelReadinessOrigin ?? null,
          ...(saved.nativeFileKeyWitness === undefined
            ? {}
            : { nativeFileKeyWitness: managementDigest(saved.nativeFileKeyWitness) }),
        }),
        mechanismDigest: saved.readinessScope.mechanismDigest,
      });
    } catch (error) {
      if (error instanceof ModelReadinessPreparationRequired) throw error;
      if (refusalChannel.hasSubscribers)
        try {
          refusalChannel.publish({
            kind: 'reference',
            commandDigest: managementDigest(commandId),
            contextDigest: managementDigest(context),
            phase,
            reason,
            probeCutoff,
            probeNow,
            scopeCutoff,
            scopeNow,
            preparationCutoff,
            preparationNow,
          });
        } catch {
          /* The original refusal remains authoritative. */
        }
      throw error;
    }
  }

  function assertReadinessReference(
    reference: ModelReadinessReference,
    inspect: Parameters<typeof captureReadinessReference>[2]
  ): void {
    const input = modelReadinessReferenceSchema.parse(reference);
    if (
      managementDigest(input) !==
      managementDigest(captureReadinessReference(input.commandId, input.context, inspect))
    )
      throw new ManagementCommandError('conflict');
  }

  function readReadinessProvenance(
    reference: ModelReadinessReference,
    inspect: Parameters<typeof captureReadinessReference>[2]
  ): Readonly<StoredModelProbe> {
    const input = modelReadinessReferenceSchema.parse(reference);
    const saved = readRetainedProbe(input.commandId, input.context),
      current = inspect(saved);
    assertManagementTarget(saved, current.target);
    if (
      ports.probeUncertain(saved) ||
      !saved.readinessScope ||
      saved.phase !== 'completed' ||
      !saved.ok ||
      saved.resourceHeld ||
      !current.originCurrent ||
      saved.fingerprint !== input.fingerprint ||
      saved.selectionDigest !== input.selectionDigest ||
      saved.resourceId !== input.resourceId ||
      saved.profileId !== input.profileId ||
      saved.configRevision !== input.configRevision ||
      modelProbeEvidenceExpiresAt(saved) !== input.expiresAt ||
      (saved.purpose ?? 'ordinary') !== input.purpose ||
      saved.readinessScope.mechanismDigest !== input.mechanismDigest ||
      managementDigest({
        scope: saved.readinessScope,
        anchor: saved.localModelReadinessPreparation ?? null,
        origin: saved.localModelReadinessOrigin ?? null,
        ...(saved.nativeFileKeyWitness === undefined
          ? {}
          : { nativeFileKeyWitness: managementDigest(saved.nativeFileKeyWitness) }),
      }) !== input.preparationDigest ||
      (saved.purpose === undefined
        ? saved.readinessScope.kind !== 'native'
        : saved.purpose !== nativeLocalReadinessPurpose ||
          !saved.readiness ||
          saved.readiness.context !== input.context ||
          saved.readiness.selectionDigest !== saved.selectionDigest ||
          saved.readiness.evidence.decision !== 'allow' ||
          saved.readiness.evidence.ordinary !== 'confirmed' ||
          saved.readiness.evidence.accountDigest !== current.accountDigest) ||
      (saved.nativeFileKeyWitness !== undefined && current.accountDigest === undefined) ||
      (saved.readinessScope.accountDigest !== undefined &&
        saved.readinessScope.accountDigest !== current.accountDigest)
    )
      throw new ManagementCommandError('held');
    ports.assertAdmission();
    return saved;
  }

  function readNativeCoordination(raw: unknown): ProviderModelProbeSnapshot | null {
    ports.assertAdmission();
    const input = modelProbeCoordinationIdentitySchema.parse(raw),
      saved = ports.original(input);
    if (!saved) return null;
    if (saved.purpose !== nativeCoordinationPurpose || saved.context !== input.context)
      throw new ManagementCommandError('conflict');
    assertManagementTarget(saved, ports.options.select(input.profileId, input.configRevision));
    if (
      ports.probeUncertain(saved) ||
      saved.phase !== 'completed' ||
      !saved.ok ||
      saved.resourceHeld ||
      Date.now() >= saved.expiresAt
    )
      throw new ManagementCommandError('held');
    return ports.snapshot(saved);
  }

  function read(raw: unknown): ProviderModelProbeSnapshot | null {
    ports.assertAdmission();
    const input = modelProbeIdentitySchema.parse(raw),
      saved = ports.original(input);
    return saved ? ports.snapshot(saved) : null;
  }

  function readCurrent(raw: unknown, prepared?: PreparedOpenCodeReadinessOrigin): ProviderModelProbeSnapshot | null {
    ports.assertAdmission();
    const input = modelProbeIdentitySchema.parse(raw),
      saved = ports.original(input);
    if (!saved) return null;
    assertManagementTarget(saved, ports.options.select(input.profileId, input.configRevision));
    if (!originCurrent(saved, prepared)) throw new ManagementCommandError('held');
    return ports.snapshot(saved);
  }

  function readContextual(commandId: string, context: string): ProviderModelProbeSnapshot | null {
    ports.assertAdmission();
    const saved = ports.options.store.read(id.parse(commandId));
    if (!saved) return null;
    if (saved.kind !== 'model.probe' || saved.context !== context)
      throw new ManagementCommandError('conflict');
    return ports.snapshot(saved);
  }

  function readPreparationContextual(
    commandId: string,
    context: string,
    legacyIdentity?: (
      original: Readonly<StoredModelProbe>,
      readOriginal: () => unknown
    ) => { profileId: string; configRevision: string; context: string }
  ): Readonly<StoredModelProbe> | null {
    ports.assertAdmission();
    const saved = ports.options.store.read(id.parse(commandId));
    if (!saved) {
      const pending = ports.preparing(commandId);
      if (pending && pending.context !== context && pending.resolvedContext !== context)
        throw new ManagementCommandError('conflict');
      return null;
    }
    if (saved.kind !== 'model.probe') throw new ManagementCommandError('conflict');
    if ((saved.preparationContext ?? saved.context) !== context) {
      if (saved.preparationContext !== undefined || !legacyIdentity)
        throw new ManagementCommandError('conflict');
      const original = legacyIdentity(saved, () => ports.options.store.read(commandId));
      if (
        original.profileId !== saved.profileId ||
        original.configRevision !== saved.configRevision ||
        original.context !== saved.context
      )
        throw new ManagementCommandError('conflict');
    }
    ports.assertAdmission();
    if (!managementValuesEqual(saved, ports.options.store.read(commandId) ?? null))
      throw new ManagementCommandError('conflict');
    return Object.freeze(structuredClone(saved));
  }

  function originCurrent(saved: StoredModelProbe, prepared?: PreparedOpenCodeReadinessOrigin): boolean {
    if (!saved.localModelReadinessOrigin) return true;
    try {
      return (
        ports.options.readinessOriginCurrent?.(saved.localModelReadinessOrigin, saved, undefined,
          prepared ?? ports.preparedOrigin?.(saved)) === true
      );
    } catch {
      return false;
    }
  }

  return {
    readPreparation,
    readNativeReadiness,
    readRetainedProbe,
    readScopedProbe,
    captureReadinessReference,
    assertReadinessReference,
    readReadinessProvenance,
    readNativeCoordination,
    read,
    readCurrent,
    readContextual,
    readPreparationContextual,
    originCurrent,
  };
}

const refusalChannel = channel('agent-teams.legacy-host.first-refusal');
