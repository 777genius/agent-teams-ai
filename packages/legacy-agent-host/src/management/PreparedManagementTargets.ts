import { PreparedRuntimeTransport } from './runtimeTransport.js';
import type { RuntimeTransportReference } from './runtimeTransport.js';
import {
  modelProbeIdentitySchema,
  modelProbeCoordinationIdentitySchema,
} from './commandRecords.js';
import type { ModelProbeOwnerOptions, PendingProbePreparation } from './ModelProbeOwner.js';
import {
  oauthIdentitySchema as oauthIdentity,
  oauthStartOriginal,
  oauthCompletionOriginal,
  projectOAuthPendingSnapshot,
  projectOAuthAuthorization,
  storedOAuthCommandSchema,
} from './commandRecords.js';
import { managementDigest } from './identity.js';
import {
  deriveSecretFingerprint,
  SecretFingerprintError,
  secretFingerprintsEqual,
} from './secretFingerprint.js';
import type { SecretFingerprintKdf } from './secretFingerprint.js';
import type {
  OAuthStart,
  OAuthComplete,
  OAuthIdentity,
  StoredOAuthCommand,
} from './commandRecords.js';
import type { ProviderOAuthAuthorization, ProviderOAuthSnapshot } from './contracts.js';
import type {
  ActiveOAuth,
  PendingOAuth,
  PendingOAuthStart,
  PendingOAuthOriginal,
  OAuthOperationOptions,
} from './OAuthOperationOwner.js';
import { ManagementCommandError } from './commandRecords.js';
import { managementValuesEqual } from './identity.js';
import { PreparedManagementTarget } from './PreparedManagementTarget.js';
import type { ProviderManagementProfile } from './profile.js';
import type { CapturedHostFingerprintIdentity } from '../adapters/profile/FileHostFingerprintIdentity.js';

type Coordinates = { resourceId: string; directories: unknown };
type Waiter = { check(): void };
type Pending = {
  profile: ProviderManagementProfile;
  runtimeTransport?: PreparedRuntimeTransport;
  result: Promise<PreparedManagementTarget>;
  settled: Promise<void>;
  waiters: Set<Waiter>;
};

/** Prepared values are bounded by the coordinator's admitted profiles, never by request IDs. */
export class PreparedManagementTargets {
  private readonly prepared = new Map<string, PreparedManagementTarget>();
  private readonly pending = new Map<string, Pending>();
  private sealed = false;

  constructor(private readonly captureIdentity: () => CapturedHostFingerprintIdentity) {}

  sealPreparations(): void {
    this.sealed = true;
  }

  async settlePreparations(): Promise<void> {
    while (this.pending.size)
      await Promise.allSettled([...this.pending.values()].map((row) => row.settled));
  }

  private assertCurrent(): void {
    if (this.sealed) throw new ManagementCommandError('held');
  }

  current(profile: ProviderManagementProfile): PreparedManagementTarget {
    const original = this.prepared.get(profile.profileId);
    if (!original) throw new ManagementCommandError('held');
    original.assertMatches(profile);
    return original;
  }

  forSelection(profileId: string, configRevision: string): PreparedManagementTarget {
    const original = this.prepared.get(profileId);
    if (!original || original.target.configRevision !== configRevision)
      throw new ManagementCommandError('held');
    original.assertCurrent();
    return original;
  }

  captureRuntimeTransport(reference: RuntimeTransportReference | undefined): PreparedRuntimeTransport | undefined {
    if (reference === undefined) return undefined;
    const original = this.findRuntimeTransport(reference);
    if (!original) throw new ManagementCommandError('held');
    return original;
  }

  /** Only absence is optional; a present stale/foreign original never becomes a cache miss. */
  findRuntimeTransport(reference: RuntimeTransportReference): PreparedRuntimeTransport | undefined {
    this.assertCurrent();
    const target = this.prepared.get(`runtime-transport:${reference.fingerprint}`);
    if (!target) return undefined;
    const original = target.captureRuntimeTransport();
    if (!original?.matches(reference)) throw new ManagementCommandError('held');
    this.assertCurrent();
    return original;
  }

  async prepare(
    profile: ProviderManagementProfile,
    captureCoordinates: () => Coordinates,
    assertProfileCurrent: () => void,
    assertOperationCurrent: () => void,
    suppliedTransport?: PreparedRuntimeTransport
  ): Promise<PreparedManagementTarget> {
    let lost = false;
    const waiter: Waiter = {
      check: () => {
        if (lost) throw new ManagementCommandError('held');
        try {
          assertOperationCurrent();
          this.assertCurrent();
        } catch (error) {
          lost = true;
          throw error;
        }
      },
    };
    waiter.check();
    const runtimeTransport = suppliedTransport ?? this.captureRuntimeTransport(profile.runtimeTransport);
    if (profile.runtimeTransport) {
      if (!(runtimeTransport instanceof PreparedRuntimeTransport) ||
          !runtimeTransport.matches(profile.runtimeTransport)) throw new ManagementCommandError('held');
      runtimeTransport.assertProvider(profile.provider);
    } else if (runtimeTransport !== undefined) throw new ManagementCommandError('conflict');
    const ready = this.prepared.get(profile.profileId);
    if (ready) {
      ready.assertMatches(profile);
      if (runtimeTransport && !ready.captureRuntimeTransport()?.matchesPrepared(runtimeTransport))
        throw new ManagementCommandError('conflict');
      waiter.check();
      return ready;
    }
    let pending = this.pending.get(profile.profileId);
    if (pending && (!managementValuesEqual(pending.profile, profile) ||
        (runtimeTransport && !pending.runtimeTransport?.matchesPrepared(runtimeTransport))))
      throw new ManagementCommandError('conflict');
    if (!pending) {
      assertProfileCurrent();
      this.assertCurrent();
      const identity = this.captureIdentity();
      this.assertCurrent();
      const originalCoordinates = structuredClone(captureCoordinates());
      this.assertCurrent();
      const capturedProfile = structuredClone(profile);
      const lifetimeCurrent = () => {
        assertProfileCurrent();
        identity.assertCurrent();
        if (
          !managementValuesEqual(profile, capturedProfile) ||
          !managementValuesEqual(captureCoordinates(), originalCoordinates)
        )
          throw new ManagementCommandError('held');
      };
      lifetimeCurrent();
      const waiters = new Set([waiter]);
      const preparationCurrent = () => {
        this.assertCurrent();
        let live = false;
        for (const original of waiters) {
          try {
            original.check();
            live = true;
          } catch {
            waiters.delete(original);
          }
        }
        this.assertCurrent();
        if (!live) throw new ManagementCommandError('held');
      };
      const completion = Promise.withResolvers<PreparedManagementTarget>();
      const settlement = Promise.withResolvers<void>();
      pending = {
        profile: capturedProfile,
        ...(runtimeTransport ? { runtimeTransport } : {}),
        result: completion.promise,
        settled: settlement.promise,
        waiters,
      };
      this.pending.set(profile.profileId, pending);
      const originalPending = pending;
      // A synchronous throw must still settle the published slot, or settlePreparations() waits forever.
      let creation: Promise<PreparedManagementTarget>;
      try {
        creation = PreparedManagementTarget.create(
          capturedProfile,
          originalCoordinates,
          identity.value.fingerprintKdf,
          lifetimeCurrent,
          preparationCurrent,
          runtimeTransport
        );
      } catch (error) {
        creation = Promise.reject(error);
      }
      void creation
        .then((value) => {
          value.assertCurrent();
          preparationCurrent();
          if (this.pending.get(profile.profileId) === originalPending)
            this.prepared.set(profile.profileId, value);
          completion.resolve(value);
        })
        .catch((error) => {
          completion.reject(error);
        })
        .finally(() => {
          if (this.pending.get(profile.profileId) === originalPending)
            this.pending.delete(profile.profileId);
          settlement.resolve();
        });
    } else pending.waiters.add(waiter);
    try {
      const value = await pending.result;
      waiter.check();
      value.assertMatches(profile);
      this.assertCurrent();
      return value;
    } finally {
      pending.waiters.delete(waiter);
    }
  }
}

/** Stateless continuations retain only the original OAuth owner's required ports. */
export function createOAuthContinuations(ports: {
  options: OAuthOperationOptions;
  active(operationId: string): ActiveOAuth | undefined;
  pending(operationId: string): PendingOAuth | undefined;
  isSealed(): boolean;
  assertAdmission(): void;
  readOriginal(input: OAuthIdentity): StoredOAuthCommand | undefined;
  fenceChangedReceipt(entry: ActiveOAuth | undefined, close: boolean): void;
  snapshot(saved: StoredOAuthCommand, preferLive?: boolean): ProviderOAuthSnapshot;
  assertBound(entry: ActiveOAuth): void;
  assertStoredOriginal(entry: ActiveOAuth): void;
  assertCompletionCurrent(entry: ActiveOAuth): void;
  publishCompletion(
    entry: ActiveOAuth,
    commandId: string,
    proof: { fingerprint: string; fingerprintKdf?: SecretFingerprintKdf }
  ): void;
  retireVerification(pending: PendingOAuthOriginal): void;
  stopPendingStart(
    pending: PendingOAuthStart,
    reason: NonNullable<StoredOAuthCommand['reason']>
  ): Promise<void>;
  stop(entry: ActiveOAuth, reason: NonNullable<StoredOAuthCommand['reason']>): Promise<void>;
  publish(
    entry: ActiveOAuth,
    phase: StoredOAuthCommand['phase'],
    patch?: Partial<StoredOAuthCommand>
  ): void;
  retire(entry: ActiveOAuth, settled: boolean): void;
}) {
  async function verifyCapturedOriginal(
    pending: PendingOAuthOriginal
  ): Promise<ProviderOAuthSnapshot> {
    const input = pending.input;
    const saved = ports.readOriginal(input);
    if (
      !saved ||
      saved.commandId !== input.operationId ||
      saved.providerId !== input.providerId ||
      saved.methodIndex !== input.methodIndex
    )
      throw new ManagementCommandError('conflict');
    storedOAuthCommandSchema.parse(saved);
    if (saved.phase !== 'completed' || saved.resourceHeld || !saved.completionMethod)
      throw new ManagementCommandError('held');
    const original = (pending.original = structuredClone(saved));
    const active = ports.active(input.operationId);
    let lost = false;
    let header: { assertCurrent(): void } | undefined;
    const assertOriginal = () => {
      if (lost) throw new ManagementCommandError('held');
      try {
        ports.assertAdmission();
        if (
          pending.retired ||
          pending.abort.signal.aborted ||
          ports.pending(input.operationId) !== pending
        )
          throw new ManagementCommandError('held');
        header?.assertCurrent();
        const current = ports.readOriginal(input);
        const currentActive = ports.active(input.operationId);
        if (
          !current ||
          !managementValuesEqual(current, original) ||
          currentActive !== active ||
          (active &&
            (active.receiptConflict ||
              active.publicationUnknown ||
              !managementValuesEqual(active.saved, original)))
        )
          throw new ManagementCommandError('conflict');
        header?.assertCurrent();
      } catch (error) {
        lost = true;
        ports.fenceChangedReceipt(active, false);
        throw error;
      }
    };
    assertOriginal();
    if (original.selectionFingerprintKdf !== undefined) {
      if (!ports.options.captureOriginal) throw new ManagementCommandError('held');
      header = ports.options.captureOriginal(original);
      assertOriginal();
    }
    if (original.fingerprintKdf === undefined) throw new ManagementCommandError('held');
    const actualFingerprint = (await deriveFingerprint(input, original.fingerprintKdf)).fingerprint;
    assertOriginal();
    if (!secretFingerprintsEqual(original.fingerprint, actualFingerprint))
      throw new ManagementCommandError('conflict');
    return ports.snapshot(original, false);
  }

  async function replayStart(
    input: OAuthStart,
    saved: StoredOAuthCommand
  ): Promise<ProviderOAuthSnapshot> {
    const original = oauthStartOriginal(saved),
      active = ports.active(input.operationId);
    if (active && !managementValuesEqual(original, oauthStartOriginal(active.saved))) {
      ports.fenceChangedReceipt(active, false);
      throw new ManagementCommandError('conflict');
    }
    if (original.fingerprintKdf === undefined) throw new ManagementCommandError('held');
    const fingerprint = (await deriveFingerprint(input, original.fingerprintKdf)).fingerprint;
    ports.assertAdmission();
    let latest: StoredOAuthCommand | undefined;
    try {
      latest = ports.readOriginal(input);
    } catch (error) {
      ports.fenceChangedReceipt(active, false);
      throw error;
    }
    if (!latest || !managementValuesEqual(original, oauthStartOriginal(latest))) {
      ports.fenceChangedReceipt(active, false);
      throw new ManagementCommandError('conflict');
    }
    if (!secretFingerprintsEqual(original.fingerprint, fingerprint))
      throw new ManagementCommandError('conflict');
    return ports.snapshot(latest, false);
  }

  function read(raw: unknown): ProviderOAuthSnapshot | null {
    const input = oauthIdentity.parse(raw);
    ports.assertAdmission();
    const saved = ports.readOriginal(input);
    return saved ? ports.snapshot(saved) : null;
  }

  function authorization(raw: unknown): ProviderOAuthAuthorization | null {
    const input = oauthIdentity.parse(raw);
    ports.assertAdmission();
    const entry = ports.active(input.operationId);
    if (
      entry &&
      (entry.saved.profileId !== input.profileId ||
        entry.saved.configRevision !== input.configRevision)
    )
      throw new ManagementCommandError('conflict');
    const saved = ports.readOriginal(input);
    if (!saved) return null;
    if (
      !entry ||
      entry.retired ||
      !['waiting-for-code', 'waiting-for-browser'].includes(entry.saved.phase)
    )
      return null;
    ports.assertBound(entry);
    ports.assertStoredOriginal(entry);
    if (Date.now() >= entry.saved.expiresAt) throw new ManagementCommandError('held');
    return entry.authorization ? { ...entry.authorization } : null;
  }

  async function deriveFingerprint(
    input: OAuthComplete | OAuthStart,
    original?: SecretFingerprintKdf
  ) {
    try {
      return await deriveSecretFingerprint(
        'commandId' in input ? { commandId: input.commandId, code: input.code ?? null } : input,
        original
      );
    } catch (error) {
      if (error instanceof SecretFingerprintError)
        throw new ManagementCommandError(error.code === 'failed' ? 'held' : error.code);
      throw error;
    }
  }

  async function replayCompletion(
    input: OAuthComplete,
    saved: StoredOAuthCommand
  ): Promise<ProviderOAuthSnapshot> {
    const original = oauthCompletionOriginal(saved);
    if (original.completionCommandId !== input.commandId || !original.completionFingerprint)
      throw new ManagementCommandError('conflict');
    const active = ports.active(saved.commandId);
    const same = active && managementValuesEqual(original, oauthCompletionOriginal(active.saved));
    if (active && !active.retired && !same) {
      ports.fenceChangedReceipt(active, false);
      throw new ManagementCommandError('conflict');
    }
    const captured = same ? active : undefined;
    let fingerprint: string;
    if (original.completionFingerprintKdf === undefined) {
      fingerprint = managementDigest({ commandId: input.commandId, code: null });
      // Native browser completion may retain the code-capable method with this public identity.
      if (
        original.completionMethod === 'code' &&
        !secretFingerprintsEqual(original.completionFingerprint, fingerprint)
      )
        throw new ManagementCommandError('held');
      if (input.code !== undefined) throw new ManagementCommandError('conflict');
    } else
      fingerprint = (await deriveFingerprint(input, original.completionFingerprintKdf)).fingerprint;
    ports.assertAdmission();
    let latest: StoredOAuthCommand | undefined;
    try {
      latest = ports.readOriginal(input);
    } catch (error) {
      ports.fenceChangedReceipt(captured, false);
      throw error;
    }
    if (!latest || !managementValuesEqual(original, oauthCompletionOriginal(latest))) {
      ports.fenceChangedReceipt(captured, false);
      throw new ManagementCommandError('conflict');
    }
    if (!secretFingerprintsEqual(original.completionFingerprint, fingerprint))
      throw new ManagementCommandError('conflict');
    return ports.snapshot(latest, false);
  }

  async function prepareCompletion(
    entry: ActiveOAuth,
    input: OAuthComplete,
    saved: StoredOAuthCommand
  ): Promise<ProviderOAuthSnapshot> {
    const original = structuredClone(saved);
    const proof = await deriveFingerprint(input);
    ports.assertBound(entry);
    if (!managementValuesEqual(original, entry.saved)) {
      ports.fenceChangedReceipt(entry, true);
      throw new ManagementCommandError('conflict');
    }
    ports.assertCompletionCurrent(entry);
    ports.publishCompletion(entry, input.commandId, proof);
    void finish(entry, input.code);
    return ports.snapshot(entry.saved);
  }

  async function cancel(raw: unknown): Promise<ProviderOAuthSnapshot> {
    const input = oauthIdentity.parse(raw);
    ports.assertAdmission();
    const pending = ports.pending(input.operationId);
    const entry = ports.active(input.operationId);
    const captured =
      entry &&
      entry.saved.profileId === input.profileId &&
      entry.saved.configRevision === input.configRevision
        ? entry
        : undefined;
    if (entry && !captured) throw new ManagementCommandError('conflict');
    let saved: StoredOAuthCommand | undefined;
    try {
      saved = ports.readOriginal(input);
    } catch (error) {
      ports.fenceChangedReceipt(captured, true);
      throw error;
    }
    if (!saved) {
      if (!captured && pending?.mode === 'start' && !pending.transferred) {
        if (
          pending.input.profileId !== input.profileId ||
          pending.input.configRevision !== input.configRevision
        )
          throw new ManagementCommandError('conflict');
        await ports.stopPendingStart(pending, 'cancelled');
        return projectOAuthPendingSnapshot(pending);
      }
      ports.fenceChangedReceipt(captured, true);
      throw new ManagementCommandError(captured ? 'conflict' : 'invalid');
    }
    if (captured && !managementValuesEqual(captured.saved, saved)) {
      ports.fenceChangedReceipt(captured, true);
      throw new ManagementCommandError('conflict');
    }
    if (pending?.mode === 'verify-original') {
      if (
        pending.input.profileId !== input.profileId ||
        pending.input.configRevision !== input.configRevision
      )
        throw new ManagementCommandError('conflict');
      ports.retireVerification(pending);
    } else if (pending && !pending.transferred) {
      pending.retired = true;
      void ports.stopPendingStart(pending, 'cancelled');
    }
    if (saved.phase === 'completed' && !saved.resourceHeld) return ports.snapshot(saved, false);
    if (!entry) return ports.snapshot(saved);
    // Close only the original capture; never reselect a replacement after conflict.
    await ports.stop(entry, 'cancelled');
    return ports.snapshot(entry.saved);
  }

  async function authorize(
    entry: ActiveOAuth,
    fields: Record<string, string> | undefined
  ): Promise<void> {
    try {
      ports.assertCompletionCurrent(entry);
      const result = await entry.native.authorize(fields, entry.abort.signal);
      ports.assertCompletionCurrent(entry);
      entry.authorization = projectOAuthAuthorization(result);
      ports.publish(
        entry,
        result.completionMethod === 'code' ? 'waiting-for-code' : 'waiting-for-browser',
        { completionMethod: result.completionMethod }
      );
      if (entry.native.nativeCompletion) void observeNativeCompletion(entry);
    } catch {
      if (!entry.retired) await ports.stop(entry, 'native-outcome-unknown');
    }
  }

  async function observeNativeCompletion(entry: ActiveOAuth): Promise<void> {
    try {
      const ok = await entry.native.nativeCompletion;
      ports.assertCompletionCurrent(entry);
      while (entry.pendingCompletion) {
        await entry.pendingCompletion.settled;
        ports.assertCompletionCurrent(entry);
      }
      // An explicit code submission owns its original completion command and native outcome.
      if (entry.saved.completionCommandId) return;
      if (!ok) {
        await ports.stop(
          entry,
          entry.native.nativeRejectionConfirmed === true
            ? 'native-rejected'
            : 'native-outcome-unknown'
        );
        return;
      }
      if (!['waiting-for-code', 'waiting-for-browser'].includes(entry.saved.phase)) return;
      const commandId = `native:${managementDigest({ operationId: entry.saved.commandId })}`;
      ports.publishCompletion(entry, commandId, {
        fingerprint: managementDigest({ commandId, code: null }),
      });
      await finish(entry, undefined);
    } catch {
      if (!entry.retired) await ports.stop(entry, 'native-outcome-unknown');
    }
  }

  async function finish(entry: ActiveOAuth, code: string | undefined): Promise<void> {
    try {
      ports.assertCompletionCurrent(entry);
      const ok = await entry.native.complete(code, entry.abort.signal);
      ports.assertCompletionCurrent(entry);
      if (!ok) {
        await ports.stop(entry, 'native-outcome-unknown');
        return;
      }
      ports.publish(entry, 'completed', { resourceHeld: false });
      ports.retire(entry, true);
    } catch {
      if (!entry.retired) await ports.stop(entry, 'native-outcome-unknown');
    }
  }

  function emit(entry: ActiveOAuth): void {
    if (ports.isSealed()) return;
    try {
      ports.options.assertWriter();
      ports.options.onProgress?.(ports.snapshot(entry.saved));
    } catch {
      /* Original snapshot/sequence remains available after a delivery gap. */
    }
  }

  return {
    verifyCapturedOriginal,
    replayStart,
    read,
    authorization,
    fingerprint: deriveFingerprint,
    replayCompletion,
    prepareCompletion,
    cancel,
    authorize,
    observeNativeCompletion,
    finish,
    emit,
  };
}

interface ModelProbeContextualPorts {
  options: ModelProbeOwnerOptions;
  assertAdmission(): void;
  pending(commandId: string): PendingProbePreparation | undefined;
  register(commandId: string, pending: PendingProbePreparation): void;
  remove(commandId: string): void;
}
/** Registration, guards and final removal all address the original owner's pending map. */
export function prepareModelProbeContextual<T>(
  ports: ModelProbeContextualPorts,
  commandId: string,
  context: string | undefined,
  identityValue: unknown,
  action: (isCurrent: () => boolean, bindContext: (resolved: string) => void) => Promise<T>,
  originalOwner?: unknown
): Promise<T> {
  try {
    ports.assertAdmission();
    modelProbeIdentitySchema.shape.commandId.parse(commandId);
    if (context !== undefined) modelProbeCoordinationIdentitySchema.shape.context.parse(context);
    const capturedIdentity = structuredClone(identityValue);
    const original = ports.options.store.read(commandId);
    if (
      original &&
      (original.kind !== 'model.probe' ||
        (original.preparationContext !== undefined && original.preparationContext !== context))
    )
      throw new ManagementCommandError('conflict');
    const previous = ports.pending(commandId);
    if (previous) {
      if (
        previous.context !== context ||
        previous.originalOwner !== originalOwner ||
        !managementValuesEqual(previous.identity, capturedIdentity)
      )
        throw new ManagementCommandError('conflict');
      // The operation-tagged, full original input determines the private caller's result type.
      return previous.result as Promise<T>;
    }
    const completion = Promise.withResolvers<T>();
    const settlement = Promise.withResolvers<void>();
    const pending: PendingProbePreparation = {
      context,
      identity: capturedIdentity,
      originalOwner,
      original: structuredClone(original),
      result: completion.promise,
      settled: settlement.promise,
      retired: false,
      claimed: false,
    };
    ports.register(commandId, pending);
    const isCurrent = () => {
      try {
        ports.assertAdmission();
        if (
          pending.retired ||
          (!pending.claimed && ports.pending(commandId) !== pending) ||
          (!pending.claimed &&
            !managementValuesEqual(
              ports.options.store.read(commandId) ?? null,
              pending.original ?? null
            ))
        )
          throw new ManagementCommandError('held');
        return true;
      } catch {
        pending.retired = true;
        return false;
      }
    };
    const bindContext = (resolved: string) => {
      if (!isCurrent()) throw new ManagementCommandError('held');
      modelProbeCoordinationIdentitySchema.shape.context.parse(resolved);
      if (
        (pending.resolvedContext !== undefined && pending.resolvedContext !== resolved) ||
        (pending.original &&
          (pending.original.kind !== 'model.probe' || pending.original.context !== resolved))
      ) {
        pending.retired = true;
        throw new ManagementCommandError('conflict');
      }
      pending.resolvedContext = resolved;
    };
    void Promise.resolve()
      .then(() => {
        if (!isCurrent()) throw new ManagementCommandError('held');
        return action(isCurrent, bindContext);
      })
      .then((value) => {
        if (!isCurrent()) throw new ManagementCommandError('held');
        completion.resolve(value);
      })
      .catch((error) => {
        completion.reject(error);
      })
      .finally(() => {
        if (ports.pending(commandId) === pending) ports.remove(commandId);
        settlement.resolve();
      });
    return completion.promise;
  } catch (error) {
    return Promise.reject(error);
  }
}
