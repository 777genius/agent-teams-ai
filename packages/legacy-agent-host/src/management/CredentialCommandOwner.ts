import { z } from 'zod';

import { assertManagementTarget, ManagementCommandError } from './commandRecords.js';
import { managementDigest, managementValuesEqual } from './identity.js';
import { ManagementResourceFence } from './ManagementResourceFence.js';
import { advanceOpenCodeV2Credential } from './openCodeV2CredentialRecord.js';
import {
  deriveSecretFingerprint,
  SecretFingerprintError,
  secretFingerprintsEqual,
} from './secretFingerprint.js';
import type { OpenCodeV2CredentialProgress } from './openCodeV2CredentialRecord.js';
import type { SecretFingerprint, SecretFingerprintKdf } from './secretFingerprint.js';
import type {
  CaptureManagementCommandRead,
  OriginalManagementRead,
} from './readLegacyManagementTarget.js';

import type { ProviderCredentialFailure, ProviderCredentialReceipt } from './contracts.js';
import type {
  ManagementCommandStore,
  ManagementTarget,
  StoredCredentialCommand,
  StoredManagementCommand,
} from './commandRecords.js';

const id = z.string().min(1).max(256);
const common = { commandId: id, profileId: id, configRevision: id, providerId: id };
export const credentialCommandSchema = z.discriminatedUnion('kind', [
  z
    .object({
      ...common,
      kind: z.literal('credential.set'),
      key: z
        .string()
        .min(1)
        .max(64 * 1024),
      metadata: z.record(id, z.string().max(8192)).optional(),
    })
    .strict(),
  z.object({ ...common, kind: z.literal('credential.forget') }).strict(),
  z
    .object({
      ...common,
      kind: z.literal('credential.refresh'),
      // Consumer-owned reuse policy; the Host applies it to the actual credential namespace.
      reuseWindowMs: z.number().int().min(0).max(300_000).optional(),
    })
    .strict(),
]);
export type CredentialCommand = z.infer<typeof credentialCommandSchema>;

export type CredentialCommandReceipt = ProviderCredentialReceipt;
export type CredentialCommandStore = ManagementCommandStore;
export type CredentialTarget = ManagementTarget;
/** A settled failure carries its cause and the earlier key's fate only when both are final. */
export type CredentialEffectResult = {
  ok: boolean;
  settled: boolean;
  rejected?: boolean;
  failure?: ProviderCredentialFailure;
  previousKey?: 'kept' | 'none';
};
export type CredentialProgressWriter = (value: OpenCodeV2CredentialProgress) => void;
export type CredentialCommandEffect = (
  command: CredentialCommand,
  target: CredentialTarget,
  progress: CredentialProgressWriter,
  assertOriginal: () => void
) => Promise<CredentialEffectResult>;

/** A settled final outcome never blocks a new Connect; an unfinished or unknown one does. */
export function isTerminalCredentialOutcome(row: {
  terminalRejection?: true | undefined;
  failure?: ProviderCredentialFailure | undefined;
}): boolean {
  return row.terminalRejection === true || row.failure !== undefined;
}

/** Durable management intents. Secrets are hashed for matching, never persisted in the journal. */
export class CredentialCommandOwner {
  private readonly fence: ManagementResourceFence;
  private readonly preparations = new Set<Promise<void>>();
  private sealed = false;
  private cleanupDebt = false;

  constructor(
    private readonly options: {
      store: CredentialCommandStore;
      assertCurrent(): void;
      captureRead?: CaptureManagementCommandRead;
      restoreOriginalSelection?(
        input: Pick<ManagementTarget, 'profileId' | 'configRevision'>,
        originals: readonly StoredManagementCommand[]
      ): Promise<void> | undefined;
      select(
        profileId: string,
        configRevision: string,
        original?: ManagementTarget
      ): CredentialTarget;
      prepareSelection?(
        input: CredentialCommand,
        assertOriginal: () => void,
        original?: StoredManagementCommand
      ): Promise<void | CredentialCommandEffect>;
      perform: CredentialCommandEffect;
      fence?: ManagementResourceFence;
      validate?(command: CredentialCommand, assertOriginal: () => void): void | Promise<void>;
      assertPrepared?(command: CredentialCommand): void;
    }
  ) {
    this.fence = options.fence ?? new ManagementResourceFence(options.store.list());
  }

  sealPreparations(): void {
    this.sealed = true;
  }

  async settlePreparations(): Promise<void> {
    while (this.preparations.size) await Promise.allSettled([...this.preparations]);
  }

  async close(): Promise<void> {
    this.sealPreparations();
    await this.settlePreparations();
    if (
      this.cleanupDebt ||
      [...this.options.store.list()].some(
        (row) => row.kind.startsWith('credential.') && row.resourceHeld
      )
    )
      throw new ManagementCommandError('held');
  }

  private retainPreparation(
    action: () => Promise<CredentialCommandReceipt>
  ): Promise<CredentialCommandReceipt> {
    const settlement = Promise.withResolvers<void>();
    this.preparations.add(settlement.promise);
    return action().finally(() => {
      this.preparations.delete(settlement.promise);
      settlement.resolve();
    });
  }

  private assertCurrent(): void {
    this.options.assertCurrent();
    if (this.sealed) throw new ManagementCommandError('held');
  }

  lookup(raw: unknown): CredentialCommandReceipt | null {
    const input = z
      .object({ commandId: id, profileId: id, configRevision: id })
      .strict()
      .parse(raw);
    this.assertCurrent();
    const saved = this.options.store.read(input.commandId);
    if (
      saved &&
      saved.kind !== 'credential.set' &&
      saved.kind !== 'credential.forget' &&
      saved.kind !== 'credential.refresh'
    )
      throw new ManagementCommandError('conflict');
    const original = this.observeRead(input, saved);
    if (!original) {
      const target = this.options.select(input.profileId, input.configRevision, saved);
      if (saved) assertManagementTarget(saved, target);
    }
    if (!saved) return null;
    original?.assertOriginal();
    return this.receipt(saved);
  }

  /** Original unfinished set only; no credentials, replay, inferred completion or new journal. */
  pending(raw: unknown): CredentialCommandReceipt | null {
    const input = z
      .object({ profileId: id, configRevision: id, providerId: id })
      .strict()
      .parse(raw);
    this.assertCurrent();
    const matches: StoredCredentialCommand[] = [];
    for (const row of this.options.store.list()) {
      if (
        row.kind !== 'credential.set' ||
        row.profileId !== input.profileId ||
        row.configRevision !== input.configRevision ||
        row.providerId !== input.providerId ||
        row.phase === 'completed' ||
        isTerminalCredentialOutcome(row)
      )
        continue;
      const original = this.observeRead(input, row);
      if (!original)
        assertManagementTarget(
          row,
          this.options.select(input.profileId, input.configRevision, row)
        );
      original?.assertOriginal();
      matches.push(row);
    }
    if (matches.length > 1) throw new ManagementCommandError('conflict');
    if (!matches.length && !this.observeRead(input))
      this.options.select(input.profileId, input.configRevision);
    return matches[0] ? this.receipt(matches[0]) : null;
  }

  /** Retained control may compare the original secret fingerprint, but can never claim or mutate. */
  resume(raw: unknown): Promise<CredentialCommandReceipt> {
    return this.retainPreparation(() => this.resumeOriginal(raw));
  }

  private async resumeOriginal(raw: unknown): Promise<CredentialCommandReceipt> {
    const command = credentialCommandSchema.parse(raw);
    this.assertCurrent();
    const original = this.options.store.read(command.commandId);
    if (!original) throw new ManagementCommandError('conflict');
    return this.replayOriginal(command, original);
  }

  private async replayOriginal(
    command: CredentialCommand,
    original: StoredManagementCommand
  ): Promise<CredentialCommandReceipt> {
    // A cold derived source may not yet be registered. Join only its existing restoration,
    // while retaining the exact journal row. This does not prepare a fresh credential target.
    if (
      this.options.restoreOriginalSelection &&
      original.profileId === command.profileId &&
      original.configRevision === command.configRevision &&
      original.kind === command.kind &&
      original.providerId === command.providerId
    ) {
      const retained = structuredClone(original);
      const restoring = this.options.restoreOriginalSelection(command, [original]);
      if (restoring) {
        await restoring;
        this.assertCurrent();
        if (
          !managementValuesEqual(original, retained) ||
          !managementValuesEqual(this.options.store.read(command.commandId) ?? null, retained)
        )
          throw new ManagementCommandError('held');
      }
    }
    const read = this.observeRead(command, original);
    if (read) return this.replay(command, original, { read });
    if (this.options.prepareSelection) await this.prepareSelection(command, original);
    const target = { ...this.options.select(command.profileId, command.configRevision, original) };
    return this.replay(command, original, { target });
  }

  execute(raw: unknown): Promise<CredentialCommandReceipt> {
    return this.retainPreparation(() => this.executeOriginal(raw));
  }

  private async executeOriginal(raw: unknown): Promise<CredentialCommandReceipt> {
    const command = credentialCommandSchema.parse(raw);
    const input = structuredClone(command);
    this.assertCurrent();
    const previous = this.options.store.read(command.commandId);
    if (previous) return this.replayOriginal(command, previous);
    const preparedPerform = this.options.prepareSelection
      ? await this.prepareSelection(command)
      : undefined;
    const target = { ...this.options.select(command.profileId, command.configRevision) };
    let preparationLost = false;
    const assertUnclaimed = () => {
      if (preparationLost) throw new ManagementCommandError('held');
      try {
        this.assertCurrent();
        if (!managementValuesEqual(command, input)) throw new ManagementCommandError('conflict');
        assertManagementTarget(
          target,
          this.options.select(command.profileId, command.configRevision)
        );
        if (this.options.store.read(command.commandId))
          throw new ManagementCommandError('conflict');
        this.assertCurrent();
      } catch (error) {
        preparationLost = true;
        throw error;
      }
    };
    const validation = this.options.validate?.(command, assertUnclaimed);
    if (validation) await validation;
    assertUnclaimed();
    this.options.assertPrepared?.(command);
    assertUnclaimed();
    this.fence.reserve(target.resourceId, command.commandId);
    let saved: StoredCredentialCommand;
    let claimWriteAttempted = false;
    try {
      const proof =
        command.kind === 'credential.set'
          ? await this.fingerprint(command)
          : { fingerprint: managementDigest(command) };
      assertUnclaimed();
      this.options.assertPrepared?.(command);
      assertUnclaimed();
      saved = {
        schemaVersion: 1,
        commandId: command.commandId,
        profileId: target.profileId,
        configRevision: target.configRevision,
        kind: command.kind,
        providerId: command.providerId,
        selectionDigest: target.selectionDigest,
        ...(target.selectionFingerprintKdf
          ? { selectionFingerprintKdf: structuredClone(target.selectionFingerprintKdf) }
          : {}),
        resourceId: target.resourceId,
        ...proof,
        phase: 'claimed',
        resourceHeld: true,
      };
      claimWriteAttempted = true;
      this.options.store.write(saved);
    } catch (error) {
      // A write can commit its rename before throwing. Never release that uncertain claim.
      this.fence.release(target.resourceId, command.commandId, !claimWriteAttempted);
      if (claimWriteAttempted) this.cleanupDebt = true;
      throw error;
    }
    let settled = false,
      publicationUnknown = false;
    // saved remains the last acknowledged original. Uncertainty cannot be healed by a catch write.
    const assertOriginal = () => {
      if (publicationUnknown) throw new ManagementCommandError('held');
      try {
        this.assertCurrent();
        if (!managementValuesEqual(command, input)) throw new ManagementCommandError('conflict');
        assertManagementTarget(
          saved,
          this.options.select(command.profileId, command.configRevision)
        );
        const original = this.options.store.read(command.commandId);
        if (!original || !managementValuesEqual(saved, original))
          throw new ManagementCommandError('conflict');
        this.assertCurrent();
      } catch (error) {
        publicationUnknown = true;
        throw error;
      }
    };
    const publish = (next: StoredCredentialCommand) => {
      assertOriginal();
      try {
        this.options.store.write(next);
      } catch (error) {
        publicationUnknown = true;
        throw error;
      }
      saved = next;
    };
    try {
      assertOriginal();
      const reused = this.reusableRefresh(command, target);
      const result = reused
        ? { ok: true, settled: true }
        : await (preparedPerform ?? this.options.perform.bind(this.options))(
            command,
            target,
            (progress) => {
              assertOriginal();
              const next = advanceOpenCodeV2Credential(saved.openCodeV2, progress);
              if (command.kind !== 'credential.set' || !next)
                throw new ManagementCommandError('conflict');
              publish({ ...saved, openCodeV2: next });
            },
            assertOriginal
          );
      settled = result.settled;
      assertOriginal();
      const completedAt = Date.now();
      const next: StoredCredentialCommand = {
        ...saved,
        phase: result.ok && settled ? 'completed' : 'held',
        resourceHeld: !settled,
        finishedAtMs: this.finishTime(target.resourceId),
      };
      if (!result.ok && settled && result.failure && result.previousKey) {
        next.failure = result.failure;
        next.previousKey = result.previousKey;
      } else if (!result.ok && settled && result.rejected === true) next.terminalRejection = true;
      if (next.phase === 'completed' && command.kind === 'credential.refresh')
        next.refreshCompletedAtMs = reused?.refreshCompletedAtMs ?? completedAt;
      publish(next);
      return this.receipt(saved);
    } catch {
      // A lost response/publication is UNKNOWN. Never replay the mutation under a new process.
      const held: StoredCredentialCommand = { ...saved, phase: 'held', resourceHeld: !settled };
      delete held.refreshCompletedAtMs;
      delete held.terminalRejection;
      delete held.failure;
      delete held.previousKey;
      try {
        publish(held);
      } catch {
        settled = false;
      }
      return this.receipt(held);
    } finally {
      this.fence.release(target.resourceId, command.commandId, settled && !publicationUnknown);
      if (!settled || publicationUnknown) this.cleanupDebt = true;
    }
  }

  private async prepareSelection(
    command: CredentialCommand,
    original?: StoredManagementCommand
  ): Promise<void | CredentialCommandEffect> {
    const captured = structuredClone(original);
    const input = structuredClone(command);
    let lost = false;
    const check = () => {
      if (lost) throw new ManagementCommandError('held');
      try {
        this.assertCurrent();
        if (!managementValuesEqual(command, input)) throw new ManagementCommandError('conflict');
        if (
          !managementValuesEqual(
            captured ?? null,
            this.options.store.read(command.commandId) ?? null
          )
        )
          throw new ManagementCommandError('conflict');
      } catch (error) {
        lost = true;
        throw error;
      }
    };
    check();
    const effect = await this.options.prepareSelection?.(command, check, original);
    check();
    return effect;
  }

  private async fingerprint(
    command: CredentialCommand,
    original?: SecretFingerprintKdf
  ): Promise<SecretFingerprint> {
    try {
      return await deriveSecretFingerprint(command, original);
    } catch (error) {
      if (error instanceof SecretFingerprintError)
        throw new ManagementCommandError(error.code === 'failed' ? 'held' : error.code);
      throw error;
    }
  }

  private async replay(
    command: CredentialCommand,
    original: StoredManagementCommand,
    observation: { target: CredentialTarget } | { read: OriginalManagementRead }
  ): Promise<CredentialCommandReceipt> {
    if (original.kind !== command.kind || original.providerId !== command.providerId)
      throw new ManagementCommandError('conflict');
    if ('read' in observation) observation.read.assertOriginal();
    else assertManagementTarget(original, observation.target);
    const identity = this.commandIdentity(original);
    if (command.kind === 'credential.set' && identity.fingerprintKdf === undefined)
      throw new ManagementCommandError('held');
    const fingerprint =
      identity.fingerprintKdf === undefined
        ? managementDigest(command)
        : (await this.fingerprint(command, identity.fingerprintKdf)).fingerprint;
    this.assertCurrent();
    if ('read' in observation) observation.read.assertNamespace();
    else
      assertManagementTarget(
        observation.target,
        this.options.select(command.profileId, command.configRevision, original)
      );
    const latest = this.options.store.read(command.commandId);
    if (
      !latest ||
      latest.kind !== command.kind ||
      !managementValuesEqual(identity, this.commandIdentity(latest)) ||
      !secretFingerprintsEqual(identity.fingerprint, fingerprint)
    )
      throw new ManagementCommandError('conflict');
    if ('read' in observation) observation.read.assertNamespace();
    return this.receipt(latest);
  }

  private observeRead(
    input: { profileId: string; configRevision: string },
    original?: StoredManagementCommand
  ) {
    const capture = this.options.captureRead;
    if (!capture) return undefined;
    const read = capture(input, original);
    read.assertOriginal();
    // Exact receipt and namespace reads do not select a private material target.
    return read;
  }

  private commandIdentity(saved: StoredCredentialCommand) {
    return {
      schemaVersion: saved.schemaVersion,
      commandId: saved.commandId,
      profileId: saved.profileId,
      configRevision: saved.configRevision,
      kind: saved.kind,
      providerId: saved.providerId,
      selectionDigest: saved.selectionDigest,
      selectionFingerprintKdf: saved.selectionFingerprintKdf
        ? { ...saved.selectionFingerprintKdf }
        : undefined,
      resourceId: saved.resourceId,
      fingerprint: saved.fingerprint,
      fingerprintKdf: saved.fingerprintKdf ? { ...saved.fingerprintKdf } : undefined,
    };
  }

  /** Reuse never extends the original rotation window or crosses credential namespaces. */
  private reusableRefresh(
    command: CredentialCommand,
    target: CredentialTarget
  ): StoredCredentialCommand | undefined {
    if (command.kind !== 'credential.refresh' || !command.reuseWindowMs) return undefined;
    let latest: StoredCredentialCommand | undefined;
    for (const row of this.options.store.list()) {
      if (row.resourceId !== target.resourceId || row.commandId === command.commandId) continue;
      // Older/uncertain records cannot prove the current credential generation.
      if (!row.kind.startsWith('credential.') || !('finishedAtMs' in row) || !row.finishedAtMs)
        return undefined;
      if (!latest || row.finishedAtMs > latest.finishedAtMs!)
        latest = row as StoredCredentialCommand;
    }
    const completedAt = latest?.refreshCompletedAtMs;
    const elapsed = completedAt === undefined ? -1 : Date.now() - completedAt;
    // Wall-clock rollback must not immediately rotate a token again. Match the
    // consumer's existing conservative reuse policy until time catches up.
    return latest?.kind === 'credential.refresh' &&
      latest.phase === 'completed' &&
      completedAt !== undefined &&
      elapsed <= command.reuseWindowMs
      ? latest
      : undefined;
  }

  private finishTime(resourceId: string): number {
    let time = Date.now();
    for (const row of this.options.store.list())
      if (row.resourceId === resourceId && 'finishedAtMs' in row && row.finishedAtMs !== undefined)
        time = Math.max(time, row.finishedAtMs + 1);
    return time;
  }

  private receipt(saved: StoredCredentialCommand): CredentialCommandReceipt {
    return {
      commandId: saved.commandId,
      profileId: saved.profileId,
      configRevision: saved.configRevision,
      kind: saved.kind,
      providerId: saved.providerId,
      phase: saved.phase === 'completed' ? 'completed' : 'held',
      ...(saved.failure
        ? {
            reason: saved.failure,
            ...(saved.previousKey ? { previousKey: saved.previousKey } : {}),
          }
        : saved.terminalRejection &&
            saved.openCodeV2?.phase === 'probe-completed' &&
            saved.openCodeV2.verification?.ok === false
          ? { reason: 'verification-rejected' as const }
          : {}),
    };
  }
}
