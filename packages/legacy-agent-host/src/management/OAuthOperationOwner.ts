import {
  assertManagementTarget,
  ManagementCommandError,
  oauthStartSchema as startSchema,
  oauthCompleteSchema as completeSchema,
  projectOAuthSnapshot,
  storedOAuthCommandSchema,
} from './commandRecords.js';
import type {
  OAuthStart,
  OAuthIdentity,
  OAuthCompletionInput as CompletionInput,
} from './commandRecords.js';
import { managementDigest, managementValuesEqual } from './identity.js';
import { createOAuthContinuations } from './PreparedManagementTargets.js';
import type { SecretFingerprintKdf } from './secretFingerprint.js';

import type {
  ManagementCommandStore,
  ManagementTarget,
  StoredOAuthCommand,
} from './commandRecords.js';
import type { ProviderOAuthAuthorization, ProviderOAuthSnapshot } from './contracts.js';
import type { ManagementResourceFence } from './ManagementResourceFence.js';

/** Captured native conversation. prepare() does not allocate; close seals even pending allocation. */
export interface OAuthNativeConversation {
  readonly timeoutMs: number;
  /** Native browser callbacks may complete while the optional paste-code UI remains open. */
  readonly nativeCompletion?: Promise<boolean>;
  /** Finite native failure witness, independent of whether original cleanup succeeds. */
  readonly nativeRejectionConfirmed?: boolean;
  authorize(
    fields: Record<string, string> | undefined,
    signal: AbortSignal
  ): Promise<
    ProviderOAuthAuthorization & {
      completionMethod: 'auto' | 'code';
    }
  >;
  complete(code: string | undefined, signal: AbortSignal): Promise<boolean>;
  close(): Promise<boolean>;
}

export interface PendingOAuthStart {
  mode: 'start';
  input: OAuthStart;
  originalInput: OAuthStart;
  result: Promise<ProviderOAuthSnapshot>;
  settled: Promise<void>;
  abort: AbortController;
  target?: ManagementTarget;
  native?: OAuthNativeConversation;
  expiresAt: number;
  timer?: NodeJS.Timeout;
  closing?: Promise<void>;
  reason?: NonNullable<StoredOAuthCommand['reason']>;
  retired: boolean;
  transferred: boolean;
  claimWriteAttempted: boolean;
  receiptConflict?: true;
  resourceHeld: boolean;
}

export interface PendingOAuthOriginal {
  mode: 'verify-original';
  input: OAuthStart;
  original?: StoredOAuthCommand;
  result: Promise<ProviderOAuthSnapshot>;
  settled: Promise<void>;
  reject(error: unknown): void;
  abort: AbortController;
  retired: boolean;
}
export type PendingOAuth = PendingOAuthStart | PendingOAuthOriginal;

export interface ActiveOAuth {
  saved: StoredOAuthCommand;
  native: OAuthNativeConversation;
  abort: AbortController;
  authorization?: ProviderOAuthAuthorization;
  timer?: NodeJS.Timeout;
  closing?: Promise<void>;
  pendingCompletion?: {
    input: CompletionInput;
    result: Promise<ProviderOAuthSnapshot>;
    settled: Promise<void>;
  };
  publicationUnknown?: true;
  receiptConflict?: true;
  retired: boolean;
}

export interface OAuthOperationOptions {
  store: ManagementCommandStore;
  fence: ManagementResourceFence;
  assertWriter(): void;
  select(profileId: string, configRevision: string): ManagementTarget;
  prepare(input: OAuthStart): OAuthNativeConversation;
  prepareSelection?(
    input: OAuthStart,
    assertOriginal: () => void
  ): Promise<(() => OAuthNativeConversation) | void>;
  captureOriginal?(saved: StoredOAuthCommand): { assertCurrent(): void };
  onProgress?(snapshot: ProviderOAuthSnapshot): void;
}

/** One flow per auth namespace. Reconnect, code submission and cancel never reselect a native host. */
export class OAuthOperationOwner {
  private readonly active = new Map<string, ActiveOAuth>();
  private readonly pendingStarts = new Map<string, PendingOAuth>();
  private readonly cleanupDebt = new Set<string>();
  private sealed = false;
  private readonly continuations: ReturnType<typeof createOAuthContinuations>;

  constructor(private readonly options: OAuthOperationOptions) {
    this.continuations = createOAuthContinuations({
      options,
      active: (id) => this.active.get(id),
      pending: (id) => this.pendingStarts.get(id),
      isSealed: () => this.sealed,
      assertAdmission: () => this.assertAdmission(),
      readOriginal: (input) => this.readOriginal(input),
      fenceChangedReceipt: (entry, close) => this.fenceChangedReceipt(entry, close),
      snapshot: (saved, preferLive) => this.snapshot(saved, preferLive),
      assertBound: (entry) => this.assertBound(entry),
      assertStoredOriginal: (entry) => this.assertStoredOriginal(entry),
      assertCompletionCurrent: (entry) => this.assertCompletionCurrent(entry),
      publishCompletion: (entry, commandId, proof) =>
        this.publishCompletion(entry, commandId, proof),
      retireVerification: (pending) => this.retireVerification(pending),
      stopPendingStart: (pending, reason) => this.stopPendingStart(pending, reason),
      stop: (entry, reason) => this.stop(entry, reason),
      publish: (entry, phase, patch) => this.publish(entry, phase, patch),
      retire: (entry, settled) => this.retire(entry, settled),
    });
  }

  start(raw: unknown): Promise<ProviderOAuthSnapshot> {
    try {
      const input = startSchema.parse(raw);
      const operationId = input.operationId;
      this.assertAdmission();
      const original = this.pendingStarts.get(operationId);
      if (original) {
        if (original.mode !== 'start' || !managementValuesEqual(original.input, input))
          throw new ManagementCommandError('conflict');
        return original.result;
      }
      const result = Promise.withResolvers<ProviderOAuthSnapshot>();
      const settlement = Promise.withResolvers<void>();
      const pending: PendingOAuthStart = {
        mode: 'start',
        input,
        originalInput: structuredClone(input),
        result: result.promise,
        settled: settlement.promise,
        abort: new AbortController(),
        expiresAt: Date.now(),
        retired: false,
        transferred: false,
        claimWriteAttempted: false,
        resourceHeld: false,
      };
      this.pendingStarts.set(operationId, pending);
      const clear = () => {
        if (this.pendingStarts.get(operationId) === pending) this.pendingStarts.delete(operationId);
        settlement.resolve();
      };
      void this.prepareStart(pending).then(
        (snapshot) => {
          clear();
          result.resolve(snapshot);
        },
        (error) => {
          clear();
          result.reject(error);
        }
      );
      return result.promise;
    } catch (error) {
      return Promise.reject(error);
    }
  }

  /** Check one actual released original for the bounded source metadata join. */
  assertCompletedOriginal(saved: StoredOAuthCommand): void {
    this.assertReleasedOriginal(saved, 'completed');
  }

  assertCancelledOriginal(saved: StoredOAuthCommand): void {
    this.assertReleasedOriginal(saved, 'cancelled');
  }

  private assertReleasedOriginal(
    saved: StoredOAuthCommand,
    phase: 'completed' | 'cancelled'
  ): void {
    this.assertAdmission();
    const original = storedOAuthCommandSchema.parse(saved);
    if (
      original.phase !== phase ||
      original.resourceHeld ||
      (phase === 'completed' && !original.completionMethod) ||
      this.pendingStarts.has(original.commandId)
    )
      throw new ManagementCommandError('held');
    const current = this.readOriginal({
      operationId: original.commandId,
      profileId: original.profileId,
      configRevision: original.configRevision,
    });
    const active = this.active.get(original.commandId);
    if (
      !current ||
      !managementValuesEqual(current, original) ||
      (active &&
        (active.receiptConflict ||
          active.publicationUnknown ||
          !managementValuesEqual(active.saved, original)))
    )
      throw new ManagementCommandError('held');
  }

  /** Verify one completed durable original without preparing or claiming a current target. */
  verifyOriginal(raw: unknown): Promise<ProviderOAuthSnapshot> {
    try {
      const input = startSchema.parse(raw);
      this.assertAdmission();
      const previous = this.pendingStarts.get(input.operationId);
      if (previous) {
        if (
          previous.mode !== 'verify-original' ||
          previous.retired ||
          !managementValuesEqual(previous.input, input)
        )
          throw new ManagementCommandError('conflict');
        return previous.result;
      }
      const result = Promise.withResolvers<ProviderOAuthSnapshot>();
      const settlement = Promise.withResolvers<void>();
      const pending: PendingOAuthOriginal = {
        mode: 'verify-original',
        input,
        result: result.promise,
        settled: settlement.promise,
        reject: result.reject,
        abort: new AbortController(),
        retired: false,
      };
      this.pendingStarts.set(input.operationId, pending);
      const clear = () => {
        if (this.pendingStarts.get(input.operationId) === pending)
          this.pendingStarts.delete(input.operationId);
        settlement.resolve();
      };
      void this.continuations.verifyCapturedOriginal(pending).then(
        (snapshot) => {
          clear();
          result.resolve(snapshot);
        },
        (error) => {
          clear();
          result.reject(error);
        }
      );
      return pending.result;
    } catch (error) {
      return Promise.reject(error);
    }
  }

  private retireVerification(pending: PendingOAuthOriginal): void {
    pending.retired = true;
    pending.abort.abort();
    pending.reject(new ManagementCommandError('held'));
  }

  private async prepareStart(pending: PendingOAuthStart): Promise<ProviderOAuthSnapshot> {
    const input = pending.input;
    try {
      const active = this.active.get(input.operationId);
      if (
        active &&
        (active.saved.profileId !== input.profileId ||
          active.saved.configRevision !== input.configRevision)
      )
        throw new ManagementCommandError('conflict');
      let previous: StoredOAuthCommand | undefined;
      try {
        previous = this.readOriginal(input);
      } catch (error) {
        this.fenceChangedReceipt(active, false);
        throw error;
      }
      if (previous) return await this.continuations.replayStart(input, previous);
      if (active) {
        this.fenceChangedReceipt(active, false);
        throw new ManagementCommandError('conflict');
      }
      if (this.cleanupDebt.has(input.operationId)) throw new ManagementCommandError('held');
      let construct: (() => OAuthNativeConversation) | void = undefined;
      if (this.options.prepareSelection) {
        const assertUnclaimed = () => {
          try {
            this.assertAdmission();
            if (
              pending.retired ||
              pending.abort.signal.aborted ||
              this.pendingStarts.get(input.operationId) !== pending ||
              !managementValuesEqual(input, pending.originalInput) ||
              this.options.store.read(input.operationId)
            )
              throw new ManagementCommandError('held');
          } catch (error) {
            pending.retired = true;
            throw error;
          }
        };
        assertUnclaimed();
        construct = await this.options.prepareSelection(input, assertUnclaimed);
        assertUnclaimed();
      }
      const target = structuredClone(this.options.select(input.profileId, input.configRevision));
      this.options.fence.reserve(target.resourceId, input.operationId);
      pending.target = target;
      pending.resourceHeld = true;
      const admittedAt = Date.now();
      const native = construct ? construct() : this.options.prepare(input); // Construction only, no native allocation.
      pending.native = native;
      const timeout = native.timeoutMs;
      if (!Number.isSafeInteger(timeout) || timeout < 1 || timeout > 17 * 60_000)
        throw new ManagementCommandError('invalid');
      pending.expiresAt = admittedAt + timeout;
      pending.timer = setTimeout(
        () => {
          void this.stopPendingStart(pending, 'expired');
        },
        Math.max(0, pending.expiresAt - Date.now())
      );
      pending.timer.unref();
      this.assertPendingStart(pending);
      const proof = await this.continuations.fingerprint(input);
      this.assertPendingStart(pending);
      try {
        if (this.options.store.read(input.operationId))
          throw new ManagementCommandError('conflict');
      } catch (error) {
        pending.receiptConflict = true;
        throw error;
      }
      this.assertPendingStart(pending);
      const saved: StoredOAuthCommand = {
        schemaVersion: 1,
        ...target,
        commandId: input.operationId,
        kind: 'oauth',
        providerId: input.providerId,
        methodIndex: input.methodIndex,
        ...proof,
        phase: 'authorizing',
        completionMethod: null,
        resourceHeld: true,
        sequence: 1,
        expiresAt: pending.expiresAt,
      };
      pending.claimWriteAttempted = true;
      this.options.store.write(saved);
      this.assertPendingStart(pending);
      const entry: ActiveOAuth = { saved, native, abort: pending.abort, retired: false };
      pending.transferred = true;
      pending.resourceHeld = false;
      if (pending.timer) clearTimeout(pending.timer);
      this.active.set(input.operationId, entry);
      entry.timer = setTimeout(
        () => {
          void this.stop(entry, 'expired');
        },
        Math.max(0, saved.expiresAt - Date.now())
      );
      entry.timer.unref();
      this.continuations.emit(entry);
      void this.continuations.authorize(entry, input.fields);
      return this.snapshot(saved);
    } catch (error) {
      await this.stopPendingStart(
        pending,
        pending.timer && Date.now() >= pending.expiresAt ? 'expired' : 'native-outcome-unknown'
      );
      throw error;
    }
  }

  private assertPendingStart(pending: PendingOAuthStart): void {
    this.assertAdmission();
    if (
      !pending.target ||
      !managementValuesEqual(pending.input, pending.originalInput) ||
      pending.retired ||
      pending.transferred ||
      this.pendingStarts.get(pending.originalInput.operationId) !== pending ||
      Date.now() >= pending.expiresAt
    )
      throw new ManagementCommandError('held');
    assertManagementTarget(
      pending.target,
      this.options.select(pending.input.profileId, pending.input.configRevision)
    );
  }

  private stopPendingStart(
    pending: PendingOAuthStart,
    reason: NonNullable<StoredOAuthCommand['reason']>
  ): Promise<void> {
    if (pending.transferred) return Promise.resolve();
    if (pending.closing) return pending.closing;
    pending.retired = true;
    pending.reason = reason;
    if (pending.timer) clearTimeout(pending.timer);
    pending.closing = Promise.resolve().then(async () => {
      let clean = !pending.native;
      try {
        if (pending.native) clean = await pending.native.close();
      } catch {
        clean = false;
      }
      if (
        pending.target &&
        this.pendingStarts.get(pending.originalInput.operationId) === pending &&
        !pending.transferred
      ) {
        try {
          if (this.options.store.read(pending.originalInput.operationId))
            pending.receiptConflict = true;
        } catch {
          pending.receiptConflict = true;
        }
        clean = clean && !pending.claimWriteAttempted && !pending.receiptConflict;
        this.options.fence.release(
          pending.target.resourceId,
          pending.originalInput.operationId,
          clean
        );
        pending.resourceHeld = !clean;
        if (!clean) this.cleanupDebt.add(pending.originalInput.operationId);
      }
    });
    pending.abort.abort();
    return pending.closing;
  }

  read(raw: unknown): ProviderOAuthSnapshot | null {
    return this.continuations.read(raw);
  }

  /** Private Host→Main reply. Never emit this payload as public progress or journal it. */
  authorization(raw: unknown): ProviderOAuthAuthorization | null {
    return this.continuations.authorization(raw);
  }
  complete(raw: unknown): Promise<ProviderOAuthSnapshot> {
    try {
      const input = completeSchema.parse(raw);
      this.assertAdmission();
      const entry = this.active.get(input.operationId);
      const captured =
        entry &&
        entry.saved.profileId === input.profileId &&
        entry.saved.configRevision === input.configRevision
          ? entry
          : undefined;
      if (entry && !captured) throw new ManagementCommandError('conflict');
      const closeChanged =
        captured !== undefined && !captured.retired && !captured.saved.completionCommandId;
      let saved: StoredOAuthCommand | undefined;
      try {
        saved = this.readOriginal(input);
      } catch (error) {
        this.fenceChangedReceipt(captured, closeChanged);
        throw error;
      }
      if (!saved) {
        this.fenceChangedReceipt(captured, closeChanged);
        throw new ManagementCommandError(captured ? 'conflict' : 'invalid');
      }
      if (saved.completionCommandId) return this.continuations.replayCompletion(input, saved);
      if (!entry || entry.retired) return Promise.resolve(this.snapshot(saved));
      this.assertCompletionCurrent(entry);
      if (
        !['waiting-for-code', 'waiting-for-browser'].includes(entry.saved.phase) ||
        (entry.saved.completionMethod === 'code') !== (input.code !== undefined)
      )
        throw new ManagementCommandError('invalid');
      const value = { commandId: input.commandId, code: input.code ?? null };
      if (entry.pendingCompletion) {
        if (!managementValuesEqual(entry.pendingCompletion.input, value))
          throw new ManagementCommandError('conflict');
        return entry.pendingCompletion.result;
      }
      if (input.code === undefined) {
        this.publishCompletion(entry, input.commandId, { fingerprint: managementDigest(value) });
        void this.continuations.finish(entry, undefined);
        return Promise.resolve(this.snapshot(entry.saved));
      }
      const result = Promise.withResolvers<ProviderOAuthSnapshot>();
      const settled = Promise.withResolvers<void>();
      const pending = { input: value, result: result.promise, settled: settled.promise };
      entry.pendingCompletion = pending;
      const clear = () => {
        if (entry.pendingCompletion === pending) delete entry.pendingCompletion;
      };
      void this.continuations.prepareCompletion(entry, input, saved).then(
        (snapshot) => {
          clear();
          result.resolve(snapshot);
          settled.resolve();
        },
        (error) => {
          clear();
          result.reject(error);
          settled.resolve();
        }
      );
      return pending.result;
    } catch (error) {
      return Promise.reject(error);
    }
  }

  /** Pure original-record gate, also usable after seal while cleanup owns the capture. */
  private assertStoredOriginal(entry: ActiveOAuth, expected = entry.saved): void {
    this.options.assertWriter();
    if (
      this.active.get(expected.commandId) !== entry ||
      entry.receiptConflict ||
      entry.publicationUnknown
    )
      throw new ManagementCommandError('held');
    let stored;
    try {
      stored = this.options.store.read(expected.commandId);
    } catch (error) {
      entry.receiptConflict = true;
      throw error;
    }
    if (stored?.kind !== 'oauth' || !managementValuesEqual(stored, expected)) {
      entry.receiptConflict = true;
      throw new ManagementCommandError('conflict');
    }
  }

  private writeOriginal(
    entry: ActiveOAuth,
    expected: StoredOAuthCommand,
    next: StoredOAuthCommand
  ): void {
    this.assertStoredOriginal(entry, expected);
    try {
      this.options.store.write(next);
    } catch (error) {
      entry.publicationUnknown = true;
      throw error;
    }
  }

  private assertCompletionCurrent(entry: ActiveOAuth): void {
    this.assertBound(entry);
    try {
      this.assertStoredOriginal(entry);
    } catch (error) {
      void this.stop(entry, 'native-outcome-unknown');
      throw error;
    }
    if (Date.now() >= entry.saved.expiresAt) {
      void this.stop(entry, 'expired');
      throw new ManagementCommandError('held');
    }
  }

  private fenceChangedReceipt(entry: ActiveOAuth | undefined, close: boolean): void {
    if (!entry || this.active.get(entry.saved.commandId) !== entry) return;
    entry.receiptConflict = true;
    if (close) void this.stop(entry, 'native-outcome-unknown');
  }

  private publishCompletion(
    entry: ActiveOAuth,
    commandId: string,
    proof: { fingerprint: string; fingerprintKdf?: SecretFingerprintKdf }
  ): void {
    this.assertBound(entry);
    const next: StoredOAuthCommand = {
      ...entry.saved,
      phase: 'completing',
      sequence: entry.saved.sequence + 1,
      completionCommandId: commandId,
      completionFingerprint: proof.fingerprint,
      ...(proof.fingerprintKdf ? { completionFingerprintKdf: proof.fingerprintKdf } : {}),
    };
    try {
      this.writeOriginal(entry, entry.saved, next);
    } catch (error) {
      void this.stop(entry, 'native-outcome-unknown');
      throw error;
    }
    entry.saved = next;
    this.continuations.emit(entry);
  }

  async cancel(raw: unknown): Promise<ProviderOAuthSnapshot> {
    return this.continuations.cancel(raw);
  }
  sealPreparations(): void {
    this.sealed = true;
    for (const pending of this.pendingStarts.values()) {
      if (pending.mode === 'verify-original') this.retireVerification(pending);
      else if (!pending.transferred) void this.stopPendingStart(pending, 'owner-changed');
    }
  }

  async settlePreparations(): Promise<void> {
    while (this.pendingStarts.size)
      await Promise.allSettled([...this.pendingStarts.values()].map((pending) => pending.settled));
  }

  seal(): void {
    this.sealPreparations();
    for (const entry of this.active.values()) {
      entry.retired = true;
      entry.abort.abort();
      if (entry.timer) clearTimeout(entry.timer);
    }
  }

  async close(): Promise<void> {
    this.seal();
    const entries = [...this.active.values()];
    const pending = [...this.pendingStarts.values()].filter(
      (entry): entry is PendingOAuthStart => entry.mode === 'start' && !entry.transferred
    );
    await Promise.allSettled([
      ...entries.map((entry) => this.stop(entry, 'cancelled')),
      ...pending.map((entry) => this.stopPendingStart(entry, 'cancelled')),
      this.settlePreparations(),
    ]);
    const remaining = [...this.active.values()];
    await Promise.allSettled(remaining.map((entry) => this.stop(entry, 'cancelled')));
    if (
      this.cleanupDebt.size ||
      entries.some((entry) => entry.saved.resourceHeld) ||
      remaining.some((entry) => entry.saved.resourceHeld) ||
      pending.some((entry) => entry.resourceHeld)
    )
      throw new ManagementCommandError('held');
  }

  private assertAdmission(): void {
    this.options.assertWriter();
    if (this.sealed) throw new ManagementCommandError('held');
  }

  private assertBound(entry: ActiveOAuth): void {
    this.assertAdmission();
    if (
      entry.retired ||
      entry.receiptConflict ||
      entry.publicationUnknown ||
      this.active.get(entry.saved.commandId) !== entry
    )
      throw new ManagementCommandError('held');
    assertManagementTarget(
      entry.saved,
      this.options.select(entry.saved.profileId, entry.saved.configRevision)
    );
  }

  private readOriginal(input: OAuthIdentity): StoredOAuthCommand | undefined {
    const pending = this.pendingStarts.get(input.operationId);
    let saved;
    try {
      saved = this.options.store.read(input.operationId);
    } catch (error) {
      if (pending?.mode === 'verify-original') this.retireVerification(pending);
      throw error;
    }
    if (
      pending?.mode === 'verify-original' &&
      pending.original &&
      !managementValuesEqual(saved, pending.original)
    )
      this.retireVerification(pending);
    if (!saved) return undefined;
    if (
      saved.kind !== 'oauth' ||
      saved.profileId !== input.profileId ||
      saved.configRevision !== input.configRevision
    )
      throw new ManagementCommandError('conflict');
    return saved;
  }

  private snapshot(saved: StoredOAuthCommand, preferLive = true): ProviderOAuthSnapshot {
    return projectOAuthSnapshot(saved, this.active.get(saved.commandId), preferLive);
  }

  private publish(
    entry: ActiveOAuth,
    phase: StoredOAuthCommand['phase'],
    patch: Partial<StoredOAuthCommand> = {}
  ): void {
    this.assertBound(entry);
    const next = { ...entry.saved, ...patch, phase, sequence: entry.saved.sequence + 1 };
    try {
      this.writeOriginal(entry, entry.saved, next);
    } catch (error) {
      void this.stop(entry, 'native-outcome-unknown');
      throw error;
    }
    entry.saved = next;
    this.continuations.emit(entry);
  }

  private stop(
    entry: ActiveOAuth,
    reason: NonNullable<StoredOAuthCommand['reason']>
  ): Promise<void> {
    if (entry.closing) return entry.closing;
    let expected = structuredClone(entry.saved),
      publicationAllowed = true;
    entry.retired = true; // Fence before abort/await; late native replies cannot publish.
    entry.closing = Promise.resolve().then(async () => {
      let clean = false;
      try {
        clean = await entry.native.close();
      } catch {
        /* Retain unknown writer custody. */
      }
      if (!publicationAllowed || entry.publicationUnknown || entry.receiptConflict) clean = false;
      const final: StoredOAuthCommand = {
        ...entry.saved,
        phase: !clean
          ? 'held'
          : reason === 'native-rejected'
            ? 'failed'
            : reason === 'cancelled' || reason === 'expired'
              ? 'cancelled'
              : 'held',
        resourceHeld: !clean,
        sequence: entry.saved.sequence + 1,
      };
      if (publicationAllowed) {
        try {
          this.writeOriginal(entry, expected, final);
          entry.saved = final;
        } catch {
          clean = false;
        }
      }
      if (!clean) {
        entry.saved = { ...final, phase: 'held', resourceHeld: true };
      }
      this.continuations.emit(entry);
      this.retire(entry, clean);
    });
    entry.abort.abort();
    delete entry.authorization;
    if (entry.timer) clearTimeout(entry.timer);

    const cancelling: StoredOAuthCommand = {
      ...entry.saved,
      phase: 'cancelling',
      reason,
      sequence: entry.saved.sequence + 1,
      resourceHeld: true,
    };
    try {
      this.writeOriginal(entry, expected, cancelling);
      expected = cancelling;
    } catch {
      publicationAllowed = false;
    }
    // Live cleanup progress is separate from the last confirmed durable predecessor.
    entry.saved = cancelling;
    this.continuations.emit(entry);
    return entry.closing;
  }

  private retire(entry: ActiveOAuth, settled: boolean): void {
    entry.retired = true;
    delete entry.authorization;
    if (entry.timer) clearTimeout(entry.timer);
    this.options.fence.release(entry.saved.resourceId, entry.saved.commandId, settled);
    if (!settled) this.cleanupDebt.add(entry.saved.commandId);
    if (this.active.get(entry.saved.commandId) === entry) this.active.delete(entry.saved.commandId);
  }
}
