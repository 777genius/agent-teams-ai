import { z } from 'zod';

import { assertManagementTarget, ManagementCommandError } from '../management/commandRecords.js';
import { managementDigest, managementValuesEqual } from '../management/identity.js';
import { ManagementResourceFence } from '../management/ManagementResourceFence.js';
import {
  deriveSecretFingerprint,
  SecretFingerprintError,
  secretFingerprintsEqual,
} from '../management/secretFingerprint.js';
import { storedExtensionCommandSchema } from './extensionRecords.js';
import { nativeExtensionCommandSchema } from './nativeCommands.js';

import type {
  ManagementCommandStore,
  ManagementTarget,
  StoredManagementCommand,
} from '../management/commandRecords.js';
import type { CaptureManagementCommandRead } from '../management/readLegacyManagementTarget.js';
import type { SecretFingerprintKdf } from '../management/secretFingerprint.js';
import type { ExtensionMutationReceipt, StoredExtensionCommand } from './extensionRecords.js';
import type { NativeExtensionCommand } from './nativeCommands.js';

const id = z.string().min(1).max(256);
const selection = {
  profileId: id,
  configRevision: id,
  targetId: z.string().regex(/^[a-f0-9]{64}$/u),
  panel: z.enum(['plugins', 'mcp']),
  scope: z.enum(['user', 'global', 'project', 'local']),
};
const matchingSelection = (input: {
  panel: string;
  scope: string;
  command: NativeExtensionCommand;
}) =>
  input.command.action.startsWith(input.panel === 'plugins' ? 'plugin.' : 'mcp.') &&
  input.command.scope === input.scope;
export const extensionMutationSchema = z
  .object({ ...selection, commandId: id, command: nativeExtensionCommandSchema })
  .strict()
  .refine(matchingSelection);
const pendingSchema = z
  .object({ ...selection, command: nativeExtensionCommandSchema })
  .strict()
  .refine(matchingSelection);
type Input = z.infer<typeof extensionMutationSchema>;
type PendingInput = z.infer<typeof pendingSchema>;
type Selection = Pick<Input, 'profileId' | 'configRevision' | 'targetId' | 'panel' | 'scope'>;
const intent = (input: PendingInput) => ({
  targetId: input.targetId,
  panel: input.panel,
  scope: input.scope,
  command: input.command,
});

/** Finite extension commands use the original management journal/fence; lookup never dispatches. */
export class ExtensionMutationOwner {
  private readonly fence: ManagementResourceFence;
  private readonly preparations = new Set<Promise<void>>();
  private sealed = false;
  private cleanupDebt = false;
  constructor(
    private readonly options: {
      readonly store: ManagementCommandStore;
      readonly fence?: ManagementResourceFence;
      assertCurrent(): void;
      captureRead?: CaptureManagementCommandRead;
      select(
        input: Pick<Input, 'profileId' | 'configRevision' | 'targetId' | 'panel' | 'scope'>,
        original?: ManagementTarget
      ): ManagementTarget;
      perform(
        command: NativeExtensionCommand,
        targetId: string,
        assertOriginal: () => void,
        original: Pick<Input, 'profileId' | 'configRevision' | 'targetId' | 'panel' | 'scope'>
      ): Promise<{ ok: boolean; settled: boolean; completed?: boolean }>;
    }
  ) {
    this.fence = options.fence ?? new ManagementResourceFence(options.store.list());
  }

  sealPreparations(): void {
    this.sealed = true;
  }

  async close(): Promise<void> {
    this.sealPreparations();
    while (this.preparations.size) await Promise.allSettled([...this.preparations]);
    // Historical unresolved receipts remain read-only. Only this owner's uncertain work owes cleanup.
    if (this.cleanupDebt) throw new ManagementCommandError('held');
  }

  private retainPreparation<T>(action: () => Promise<T>): Promise<T> {
    const settlement = Promise.withResolvers<void>();
    this.preparations.add(settlement.promise);
    return action().finally(() => {
      this.preparations.delete(settlement.promise);
      settlement.resolve();
    });
  }

  private assertCurrent(current?: () => void): void {
    this.options.assertCurrent();
    if (this.sealed) throw new ManagementCommandError('held');
    current?.();
  }

  lookup(raw: unknown): ExtensionMutationReceipt | null {
    const input = z
      .object({ ...selection, commandId: id })
      .strict()
      .parse(raw);
    this.assertCurrent();
    const row = this.options.store.read(input.commandId);
    const saved = row?.kind === 'extension.mutation' ? this.original(row) : row;
    const read = this.observeRead(input, saved);
    if (read) {
      read.assertOriginal();
      return saved?.kind === 'extension.mutation' ? this.receipt(saved) : null;
    }
    const target = this.options.select(input, saved);
    if (!saved) return null;
    if (
      saved.kind !== 'extension.mutation' ||
      saved.targetId !== input.targetId ||
      saved.scope !== input.scope ||
      !saved.action.startsWith(input.panel === 'plugins' ? 'plugin.' : 'mcp.')
    )
      throw new ManagementCommandError('conflict');
    assertManagementTarget(saved, target);
    return this.receipt(saved);
  }

  /** Find only an original unresolved intent after app/Host restart, without a replacement command. */
  pending(raw: unknown, current?: () => void): Promise<ExtensionMutationReceipt | null> {
    return this.retainPreparation(async () =>
      this.pendingOriginal(pendingSchema.parse(raw), current)
    );
  }

  private pendingRows(input: PendingInput): StoredExtensionCommand[] {
    return [...this.options.store.list()]
      .filter(
        (row): row is StoredExtensionCommand =>
          row.kind === 'extension.mutation' &&
          row.targetId === input.targetId &&
          row.scope === input.scope &&
          row.action === input.command.action &&
          (row.phase === 'claimed' || row.phase === 'held')
      )
      .map((row) => this.original(row))
      .sort((a, b) => a.commandId.localeCompare(b.commandId));
  }

  private async pendingOriginal(
    input: PendingInput,
    current?: () => void
  ): Promise<ExtensionMutationReceipt | null> {
    this.assertCurrent(current);
    const captured = structuredClone(input);
    const candidates = this.pendingRows(input);
    const assertCandidates = () => {
      this.assertCurrent(current);
      if (
        !managementValuesEqual(input, captured) ||
        !managementValuesEqual(this.pendingRows(input), candidates)
      )
        throw new ManagementCommandError('held');
    };
    const matches: StoredExtensionCommand[] = [];
    for (const row of candidates) {
      if (input.command.action === 'mcp.install' && !Object.hasOwn(row, 'intentFingerprintKdf'))
        throw new ManagementCommandError('held');
      const digest = Object.hasOwn(row, 'intentFingerprintKdf')
        ? (await this.fingerprint(intent(input), row.intentFingerprintKdf)).fingerprint
        : managementDigest(intent(input));
      assertCandidates();
      if (secretFingerprintsEqual(row.intentDigest, digest)) matches.push(row);
    }
    assertCandidates();
    if (matches.length > 1) throw new ManagementCommandError('held');
    const read = this.observeRead(input, matches[0]);
    if (read) {
      if (matches[0] && matches[0].action !== input.command.action)
        throw new ManagementCommandError('conflict');
      read.assertOriginal();
      this.assertCurrent(current);
      return matches[0] ? this.receipt(matches[0]) : null;
    }
    const target = this.options.select(input, matches[0]);
    this.assertCurrent(current);
    if (!matches.length) return null;
    const original = matches[0]!;
    assertManagementTarget(original, target);
    return this.receipt(original);
  }

  execute(raw: unknown, current?: () => void): Promise<ExtensionMutationReceipt> {
    return this.retainPreparation(() => this.executeOriginal(raw, current));
  }

  private async executeOriginal(
    raw: unknown,
    current?: () => void
  ): Promise<ExtensionMutationReceipt> {
    const input = extensionMutationSchema.parse(raw);
    const captured = structuredClone(input);
    this.assertCurrent(current);
    const previous = this.options.store.read(input.commandId);
    if (previous) {
      const original = this.original(previous);
      if (original.action !== input.command.action) throw new ManagementCommandError('conflict');
      if (input.command.action === 'mcp.install' && !Object.hasOwn(original, 'fingerprintKdf'))
        throw new ManagementCommandError('held');
      const fingerprint = Object.hasOwn(original, 'fingerprintKdf')
        ? (await this.fingerprint(input, original.fingerprintKdf)).fingerprint
        : managementDigest(input);
      this.assertCurrent(current);
      if (
        !managementValuesEqual(input, captured) ||
        !managementValuesEqual(original, this.options.store.read(input.commandId)) ||
        original.targetId !== input.targetId ||
        !secretFingerprintsEqual(original.fingerprint, fingerprint) ||
        original.action !== input.command.action
      )
        throw new ManagementCommandError('conflict');
      const read = this.observeRead(input, original);
      if (read) read.assertOriginal();
      else assertManagementTarget(original, this.options.select(input, original));
      this.assertCurrent(current);
      return this.receipt(original);
    }
    const target = { ...this.options.select(input) };
    const pending = await this.pendingOriginal(
      {
        profileId: input.profileId,
        configRevision: input.configRevision,
        targetId: input.targetId,
        panel: input.panel,
        scope: input.scope,
        command: input.command,
      },
      current
    );
    if (pending) return pending;
    let preparationLost = false;
    const assertUnclaimed = () => {
      if (preparationLost) throw new ManagementCommandError('held');
      try {
        this.assertCurrent(current);
        if (!managementValuesEqual(input, captured) || this.options.store.read(input.commandId))
          throw new ManagementCommandError('conflict');
        assertManagementTarget(target, this.options.select(input));
        if (
          [...this.options.store.list()].some(
            (row) =>
              row.kind === 'extension.mutation' &&
              row.resourceId === target.resourceId &&
              (row.phase === 'claimed' || row.phase === 'held')
          )
        )
          throw new ManagementCommandError('held');
        this.assertCurrent(current);
      } catch (error) {
        preparationLost = true;
        throw error;
      }
    };
    assertUnclaimed();
    this.fence.reserve(target.resourceId, input.commandId);
    let saved: StoredExtensionCommand;
    let claimWriteAttempted = false;
    try {
      const proof =
        input.command.action === 'mcp.install'
          ? await this.fingerprint(input)
          : { fingerprint: managementDigest(input) };
      assertUnclaimed();
      const intentProof =
        input.command.action === 'mcp.install'
          ? await this.fingerprint(intent(input))
          : { fingerprint: managementDigest(intent(input)) };
      assertUnclaimed();
      saved = {
        schemaVersion: 1,
        commandId: input.commandId,
        profileId: target.profileId,
        configRevision: target.configRevision,
        providerId: 'anthropic',
        selectionDigest: target.selectionDigest,
        ...(target.selectionFingerprintKdf
          ? { selectionFingerprintKdf: structuredClone(target.selectionFingerprintKdf) }
          : {}),
        resourceId: target.resourceId,
        ...proof,
        targetId: input.targetId,
        intentDigest: intentProof.fingerprint,
        ...('fingerprintKdf' in intentProof
          ? { intentFingerprintKdf: intentProof.fingerprintKdf }
          : {}),
        kind: 'extension.mutation',
        action: input.command.action,
        scope: input.command.scope,
        phase: 'claimed',
        resourceHeld: true,
      };
      claimWriteAttempted = true;
      this.options.store.write(saved);
    } catch (error) {
      // A claim write may publish its rename before throwing; retain its uncertain resource.
      this.fence.release(target.resourceId, input.commandId, !claimWriteAttempted);
      if (claimWriteAttempted) this.cleanupDebt = true;
      throw error;
    }
    const assertOriginal = () => {
      this.assertCurrent(current);
      if (!managementValuesEqual(input, captured)) throw new ManagementCommandError('conflict');
      assertManagementTarget(saved, this.options.select(input));
    };
    let settled = false;
    try {
      assertOriginal();
      const result = await this.options.perform(input.command, input.targetId, assertOriginal, {
        profileId: input.profileId,
        configRevision: input.configRevision,
        targetId: input.targetId,
        panel: input.panel,
        scope: input.scope,
      });
      settled = result.settled;
      assertOriginal();
      saved.phase =
        result.ok && settled ? 'completed' : result.completed && settled ? 'failed' : 'held';
      saved.resourceHeld = !settled;
      saved.finishedAtMs = Date.now();
      this.options.store.write(saved);
      return this.receipt(saved);
    } catch {
      saved.phase = 'held';
      saved.resourceHeld = !settled;
      try {
        assertOriginal();
        this.options.store.write(saved);
      } catch {
        settled = false;
      }
      return this.receipt(saved);
    } finally {
      this.fence.release(target.resourceId, input.commandId, settled);
      if (!settled) this.cleanupDebt = true;
    }
  }

  private original(row: StoredManagementCommand): StoredExtensionCommand {
    const parsed = storedExtensionCommandSchema.safeParse(row);
    if (!parsed.success) throw new ManagementCommandError('conflict');
    return parsed.data;
  }

  private async fingerprint(value: unknown, original?: SecretFingerprintKdf) {
    try {
      return await deriveSecretFingerprint(value, original);
    } catch (error) {
      if (error instanceof SecretFingerprintError)
        throw new ManagementCommandError(error.code === 'failed' ? 'held' : error.code);
      throw error;
    }
  }

  private observeRead(input: Selection, original?: StoredManagementCommand) {
    const capture = this.options.captureRead;
    if (!capture || (original && original.selectionFingerprintKdf === undefined)) return undefined;
    if (
      original &&
      (original.kind !== 'extension.mutation' ||
        original.providerId !== 'anthropic' ||
        original.targetId !== input.targetId ||
        original.scope !== input.scope ||
        !original.action.startsWith(input.panel === 'plugins' ? 'plugin.' : 'mcp.'))
    )
      throw new ManagementCommandError('conflict');
    const read = capture(input, original);
    read.assertOriginal();
    return read;
  }

  private receipt(saved: StoredExtensionCommand): ExtensionMutationReceipt {
    return {
      commandId: saved.commandId,
      profileId: saved.profileId,
      configRevision: saved.configRevision,
      targetId: saved.targetId,
      action: saved.action,
      scope: saved.scope,
      phase:
        saved.phase === 'completed' ? 'completed' : saved.phase === 'failed' ? 'failed' : 'held',
    };
  }
}
