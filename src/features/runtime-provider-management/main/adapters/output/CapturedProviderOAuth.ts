import { createHash } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';

import {
  canonicalManagementValue,
  deriveSecretFingerprint,
  secretFingerprintsEqual,
} from '@agent-teams/legacy-agent-host/management/secret-fingerprint';

import {
  captureOAuthConnectInput as captureConnectInput,
  captureOAuthIntent as captureIntent,
  captureOAuthManagementInput,
  createOAuthIntent,
  decodeOAuthAuthorization,
  decodeOAuthSnapshot,
  failedOAuthControl as failed,
  matchesOAuthRoute as matchesRoute,
  oauthCleanupPhases as cleanupPhases,
  oauthIntentValues,
  presentOAuthAuthorization,
  projectOAuthProgress,
  sameOAuthIntent as sameIntent,
  validOAuthOperationId,
} from '../../infrastructure/FileProviderOAuthIntentStore';

import { managementValue } from './capturedManagementCatalog';

import type * as Dto from '../../../contracts';
import type {
  CapturedOAuthRequestScope,
  CapturedOAuthSelectedRoute,
  CapturedPendingOAuth,
  LegacyPendingOAuth,
  OAuthConnectInput,
  OAuthPresentation,
  PendingOAuth,
  PreparedOAuth,
  PreparedOAuthOutcome,
} from '../../infrastructure/FileProviderOAuthIntentStore';
import type {
  ProviderOAuthIntent,
  ProviderOAuthIntentStore,
} from '../../infrastructure/FileProviderOAuthIntentStore';
import type { ProviderOAuthSnapshot } from '@agent-teams/legacy-agent-host/management/contracts';
import type { CapturedProviderManagement } from '@features/agent-backend/main';

export interface CapturedProviderOAuthDependencies {
  intents: ProviderOAuthIntentStore;
  restore(intent: ProviderOAuthIntent): Promise<CapturedProviderManagement>;
  openExternal(url: string): Promise<void>;
  emitProgress?(event: Dto.RuntimeProviderOAuthProgressDto): void;
}
/** Main owns original routing and browser opening; Host owns native OAuth lifecycle and credentials. */
export class CapturedProviderOAuth {
  private readonly active = new Map<string, PendingOAuth>();
  private readonly listeners = new Set<(event: Dto.RuntimeProviderOAuthProgressDto) => void>();
  constructor(private readonly deps: CapturedProviderOAuthDependencies) {}

  subscribe(listener: (event: Dto.RuntimeProviderOAuthProgressDto) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  connect(target: CapturedProviderManagement, input: OAuthConnectInput): Promise<void> {
    try {
      const captured = captureConnectInput(input);
      const result = this.enter(
        captured.operationId,
        ['direct', target.targetId, captured],
        async () => ({ target, input: captured })
      );
      const pending = this.active.get(captured.operationId);
      if (!pending || pending.mode !== 'legacy' || pending.result !== result)
        throw new Error('OAuth operation replaced');
      if (!pending.directResult) pending.directResult = result.then(() => undefined);
      return pending.directResult;
    } catch (error) {
      return Promise.reject(error);
    }
  }

  connectPrepared(
    input: Dto.RuntimeProviderManagementConnectInput,
    prepare: (assertCurrent: () => void) => Promise<PreparedOAuth | null>
  ): Promise<CapturedProviderManagement | null> {
    try {
      const captured = {
        ...input,
        metadata: input.metadata ? { ...input.metadata } : input.metadata,
      };
      if (!validOAuthOperationId(captured.oauthOperationId))
        throw new Error('OAuth intent invalid');
      return this.enter(captured.oauthOperationId, ['prepared', captured], prepare);
    } catch (error) {
      return Promise.reject(error);
    }
  }

  connectCaptured(
    input: Dto.RuntimeProviderManagementConnectInput,
    captureScope: () => CapturedOAuthRequestScope,
    prepare: (
      route: CapturedOAuthSelectedRoute,
      assertCurrent: () => void
    ) => Promise<PreparedOAuth | null>,
    finalize: (
      target: CapturedProviderManagement,
      assertCurrent: () => void
    ) => Promise<Dto.RuntimeProviderManagementConnectResponse>
  ): Promise<Dto.RuntimeProviderManagementConnectResponse> {
    try {
      const { request, operationId } = captureOAuthManagementInput(input);
      const identity = canonicalManagementValue(['captured', request]);
      const running = this.active.get(operationId);
      if (running) {
        if (running.mode !== 'captured' || running.identity !== identity || !running.scope)
          throw new Error('OAuth intent conflict');
        this.assertFresh(running);
        running.scope.assertCurrent();
        captureScope().assertCurrent();
        this.assertFresh(running);
        return running.result;
      }
      const result = Promise.withResolvers<Dto.RuntimeProviderManagementConnectResponse>();
      const pending: CapturedPendingOAuth = {
        mode: 'captured',
        request,
        operationId,
        identity,
        result: result.promise,
        cancelled: false,
        original: Promise.resolve().then(async () =>
          captureIntent(await this.deps.intents.read(operationId))
        ),
        createAttempted: false,
        startAttempted: false,
      };
      this.active.set(operationId, pending);
      const retire = () => {
        if (this.active.get(operationId) === pending) this.active.delete(operationId);
      };
      void this.admitCaptured(pending, captureScope, prepare, finalize).then(
        (value) => {
          retire();
          result.resolve(value);
        },
        (error) => {
          retire();
          result.reject(error);
        }
      );
      return pending.result;
    } catch (error) {
      return Promise.reject(error);
    }
  }

  private async admitCaptured(
    pending: CapturedPendingOAuth,
    captureScope: () => CapturedOAuthRequestScope,
    prepare: (
      route: CapturedOAuthSelectedRoute,
      assertCurrent: () => void
    ) => Promise<PreparedOAuth | null>,
    finalize: (
      target: CapturedProviderManagement,
      assertCurrent: () => void
    ) => Promise<Dto.RuntimeProviderManagementConnectResponse>
  ): Promise<Dto.RuntimeProviderManagementConnectResponse> {
    let captureError: unknown;
    try {
      pending.scope = captureScope();
      pending.assertContext = () => pending.scope!.assertCurrent();
      this.assertFresh(pending);
    } catch (error) {
      captureError = error;
    }
    const original = await pending.original;
    if (captureError instanceof Error) throw captureError;
    if (captureError !== undefined) return Promise.reject(captureError);
    this.assertFresh(pending);
    const route = (pending.route = await pending.scope!.identify());
    const scope = pending.scope!;
    pending.assertContext = () => {
      scope.assertCurrent();
      route.assertCurrent();
    };
    this.assertFresh(pending);
    if (original) return this.verifyCapturedOriginal(pending, original);
    const target = await this.admit(
      pending,
      (async () => {
        try {
          this.assertFresh(pending);
          const value = await prepare(route, () => this.assertFresh(pending));
          this.assertFresh(pending);
          if (value && value.target.targetIdentity?.kind !== 'source-family')
            throw new Error('OAuth target identity unavailable');
          return { value };
        } catch (error) {
          return { error };
        }
      })()
    );
    this.assertFresh(pending);
    if (pending.completion) return pending.completion;
    if (!target) throw new Error('OAuth authentication method unavailable');
    const result = await finalize(target, () => this.assertFresh(pending));
    this.assertFresh(pending);
    return result;
  }

  private async verifyCapturedOriginal(
    pending: CapturedPendingOAuth,
    saved: ProviderOAuthIntent
  ): Promise<Dto.RuntimeProviderManagementConnectResponse> {
    const request = pending.request;
    const input = captureConnectInput({
      operationId: pending.operationId,
      runtimeId: 'opencode',
      providerId: request.providerId,
      methodIndex: request.authMethodIndex!,
      authOptionId: request.authOptionId ?? `oauth:${request.authMethodIndex}`,
      displayName: saved.displayName,
      ...(request.metadata ? { fields: request.metadata } : {}),
    });
    if (!matchesRoute(saved, saved.targetId, input, saved.targetIdentity))
      throw new Error('OAuth intent conflict');
    const check = async () => {
      this.assertFresh(pending);
      if (pending.originalLost) throw new Error('OAuth original unavailable');
      try {
        await this.assertOriginal(saved);
      } catch (error) {
        pending.originalLost = true;
        throw error;
      }
      this.assertFresh(pending);
    };
    await check();
    const target = await pending.route!.restore(saved);
    this.assertFresh(pending);
    if (!matchesRoute(saved, target.targetId, input, target.targetIdentity))
      throw new Error('OAuth intent conflict');
    pending.target = target;
    pending.input = input;
    const scope = pending.scope!,
      route = pending.route!;
    const profileId = target.profileId,
      configRevision = target.configRevision;
    pending.assertContext = () => {
      scope.assertCurrent();
      route.assertCurrent();
      if (
        !target.isCurrent() ||
        target.targetId !== saved.targetId ||
        target.profileId !== profileId ||
        target.configRevision !== configRevision
      )
        throw new Error('OAuth context changed');
    };
    await check();
    const values = oauthIntentValues(saved.targetId, input, saved.targetIdentity);
    const proof =
      saved.fingerprintKdf === undefined
        ? createHash('sha256').update(JSON.stringify(values)).digest('hex')
        : (await deriveSecretFingerprint(values, saved.fingerprintKdf)).fingerprint;
    await check();
    if (!secretFingerprintsEqual(saved.fingerprint, proof))
      throw new Error('OAuth intent conflict');
    decodeOAuthSnapshot(
      managementValue(
        await target.request('oauth.verify-original', {
          operationId: input.operationId,
          providerId: input.providerId,
          methodIndex: input.methodIndex,
          ...(input.fields ? { fields: input.fields } : {}),
        })
      ),
      saved,
      target,
      true
    );
    await check();
    return {
      schemaVersion: 1,
      runtimeId: 'opencode',
      completion: {
        kind: 'completed-original',
        operationId: saved.operationId,
        providerId: saved.providerId,
        methodIndex: saved.methodIndex,
        authOptionId: saved.authOptionId,
      },
    };
  }

  private enter(
    operationId: string,
    request: unknown,
    prepare: (assertCurrent: () => void) => Promise<PreparedOAuth | null>
  ): Promise<CapturedProviderManagement | null> {
    // Compare only this live captured request; never retain a fast secret fingerprint.
    const identity = canonicalManagementValue(request);
    const running = this.active.get(operationId);
    if (running) {
      if (running.mode !== 'legacy' || running.identity !== identity)
        throw new Error('OAuth intent conflict');
      return running.result;
    }
    const completion = Promise.withResolvers<CapturedProviderManagement | null>();
    const pending: LegacyPendingOAuth = {
      mode: 'legacy',
      operationId,
      identity,
      cancelled: false,
      result: completion.promise,
      original: Promise.resolve().then(async () =>
        captureIntent(await this.deps.intents.read(operationId))
      ),
      createAttempted: false,
      startAttempted: false,
    };
    this.active.set(operationId, pending);
    // Capture the caller's original context now, before the journal read can yield.
    // Observe early preparation failures while original discovery is still pending.
    // The async function captures original context synchronously before the journal read yields.
    // Both synchronous preparation throws and rejected promises retain their original error.
    const preparation: Promise<PreparedOAuthOutcome> = (async () => {
      try {
        return { value: await prepare(() => this.assertPending(pending)) };
      } catch (error) {
        return { error };
      }
    })();
    const retire = () => {
      if (this.active.get(operationId) === pending) this.active.delete(operationId);
    };
    void this.admit(pending, preparation).then(
      (target) => {
        retire();
        completion.resolve(target);
      },
      (error: unknown) => {
        retire();
        completion.reject(error);
      }
    );
    return pending.result;
  }

  private assertPending(pending: PendingOAuth): void {
    if (pending.cancelled || this.active.get(pending.operationId) !== pending)
      throw new Error('Original sign-in operation cancelled');
  }

  private assertFresh(pending: PendingOAuth): void {
    this.assertPending(pending);
    pending.assertContext?.();
  }

  private async assertOriginal(intent: ProviderOAuthIntent): Promise<void> {
    if (!sameIntent(captureIntent(await this.deps.intents.read(intent.operationId)), intent))
      throw new Error('OAuth intent conflict');
  }

  private async replay(
    pending: PendingOAuth,
    target: CapturedProviderManagement,
    input: OAuthConnectInput,
    saved: ProviderOAuthIntent
  ): Promise<CapturedProviderManagement> {
    if (!matchesRoute(saved, target.targetId, input)) throw new Error('OAuth intent conflict');
    const values = oauthIntentValues(saved.targetId, input, saved.targetIdentity);
    const fingerprint =
      saved.fingerprintKdf === undefined
        ? createHash('sha256').update(JSON.stringify(values)).digest('hex')
        : (await deriveSecretFingerprint(values, saved.fingerprintKdf)).fingerprint;
    this.assertPending(pending);
    if (!secretFingerprintsEqual(saved.fingerprint, fingerprint))
      throw new Error('OAuth intent conflict');
    await this.assertOriginal(saved);
    this.assertPending(pending);
    const original = await this.deps.restore(saved);
    this.assertPending(pending);
    if (original.targetId !== saved.targetId) throw new Error('OAuth intent conflict');
    await this.assertOriginal(saved);
    this.assertPending(pending);
    const snapshot = this.snapshot(
      await original.request('oauth.read', { operationId: saved.operationId }),
      saved,
      original
    );
    this.assertPending(pending);
    await this.assertOriginal(saved);
    this.assertPending(pending);
    if (snapshot.phase !== 'completed')
      throw new Error('Original OAuth operation remains unconfirmed');
    return original;
  }

  private async admit(
    pending: PendingOAuth,
    preparation: Promise<PreparedOAuthOutcome>
  ): Promise<CapturedProviderManagement | null> {
    try {
      const previous = await pending.original;
      this.assertPending(pending);
      const outcome = await preparation;
      this.assertPending(pending);
      if ('error' in outcome) throw outcome.error;
      const prepared = outcome.value;
      if (!prepared) return null;
      const input = captureConnectInput(prepared.input),
        target = prepared.target;
      if (pending.mode === 'legacy' && target.targetIdentity !== undefined)
        throw new Error('OAuth captured target requires its original-first route');
      if (input.operationId !== pending.operationId) throw new Error('OAuth intent conflict');
      pending.target = target;
      pending.input = input;
      if (previous) return await this.replay(pending, target, input, previous);
      const targetId = target.targetId,
        profileId = target.profileId,
        configRevision = target.configRevision;
      const assertContext = pending.assertContext;
      pending.assertContext = () => {
        assertContext?.();
        prepared.assertCurrent?.();
        if (
          !target.isCurrent() ||
          target.targetId !== targetId ||
          target.profileId !== profileId ||
          target.configRevision !== configRevision
        )
          throw new Error('OAuth context changed');
      };
      this.assertFresh(pending);
      const derived = await deriveSecretFingerprint(
        oauthIntentValues(targetId, input, target.targetIdentity)
      );
      this.assertFresh(pending);
      const intent = createOAuthIntent(target, input, pending.mode === 'captured', derived);
      pending.candidate = intent;
      pending.createAttempted = true;
      pending.creation = this.deps.intents.create(intent);
      const created = await pending.creation;
      this.assertPending(pending);
      if (!created) {
        const winner = captureIntent(await this.deps.intents.read(intent.operationId));
        this.assertPending(pending);
        if (!winner) throw new Error('OAuth intent conflict');
        if (pending.mode === 'captured') {
          pending.completion = await this.verifyCapturedOriginal(pending, winner);
          return pending.target;
        }
        return await this.replay(pending, target, input, winner);
      }
      await this.assertOriginal(intent);
      this.assertFresh(pending);
      await this.run(target, intent, pending, input.fields);
      this.assertFresh(pending);
      return target;
    } catch (error) {
      if (pending.startAttempted && pending.target && pending.candidate) {
        try {
          const snapshot = this.snapshot(
            await pending.target.request('oauth.cancel', { operationId: pending.operationId }),
            pending.candidate,
            pending.target
          );
          this.clearOriginalPresentation(pending, pending.target, pending.candidate, snapshot);
        } catch {
          /* Original routing remains available for explicit reconciliation. */
        }
        throw new Error('Original sign-in operation unconfirmed');
      }
      throw error;
    }
  }

  private clearOriginalPresentation(
    pending: PendingOAuth | undefined,
    target: CapturedProviderManagement,
    intent: ProviderOAuthIntent,
    snapshot: ProviderOAuthSnapshot
  ): void {
    if (
      !pending ||
      !cleanupPhases.has(snapshot.phase) ||
      !pending.startAttempted ||
      pending.target !== target ||
      target.targetId !== intent.targetId
    )
      return;
    const assertOwner = () => {
      if (this.active.get(pending.operationId) !== pending)
        throw new Error('OAuth operation replaced');
      pending.assertContext?.();
    };
    try {
      assertOwner();
      const previous = pending.cleanupProgress;
      if (previous && snapshot.sequence <= previous.sequence) return;
      const publicPhase =
        snapshot.phase === 'completed'
          ? 'completing'
          : snapshot.phase === 'held' || snapshot.phase === 'failed'
            ? 'failed'
            : 'cancelled';
      pending.cleanupProgress = {
        sequence: snapshot.sequence,
        publicPhase,
        completionMethod: snapshot.completionMethod,
      };
      if (
        previous?.publicPhase === publicPhase &&
        previous.completionMethod === snapshot.completionMethod
      )
        return;
      this.emit(intent, snapshot, undefined, assertOwner);
    } catch {
      /* Only the still-current original presentation may be cleared. */
    }
  }

  private snapshot(
    value: unknown,
    intent: ProviderOAuthIntent,
    target: CapturedProviderManagement
  ): ProviderOAuthSnapshot {
    return decodeOAuthSnapshot(managementValue(value), intent, target);
  }

  private emit(
    intent: ProviderOAuthIntent,
    snapshot: ProviderOAuthSnapshot,
    presentation: OAuthPresentation | undefined,
    assertCurrent: () => void
  ): void {
    const event = projectOAuthProgress(intent, snapshot, presentation);
    // Only canonical, sanitized presentation leaves Main; private replies and journals stay separate.
    for (const listener of [this.deps.emitProgress, ...this.listeners]) {
      assertCurrent();
      try {
        listener?.({ ...event });
      } catch {
        /* A renderer listener cannot alter native auth ownership. */
      }
    }
  }

  private async run(
    target: CapturedProviderManagement,
    intent: ProviderOAuthIntent,
    pending: PendingOAuth,
    fields?: Record<string, string>
  ): Promise<void> {
    const assertCurrent = () => this.assertFresh(pending);
    assertCurrent();
    pending.startAttempted = true;
    let snapshot = this.snapshot(
      await target.request('oauth.start', {
        operationId: intent.operationId,
        providerId: intent.providerId,
        methodIndex: intent.methodIndex,
        ...(fields ? { fields } : {}),
      }),
      intent,
      target
    );
    assertCurrent();
    const presentNativeInstructions = intent.runtimeId !== 'claude';
    const expiresAt = snapshot.expiresAt;
    const assertPresentationCurrent = () => {
      assertCurrent();
      if (Date.now() >= expiresAt) throw new Error('OAuth expired');
    };
    let presentation: OAuthPresentation | undefined;
    let opened = false,
      autoSubmitted = false,
      sequence = 0;
    for (;;) {
      assertCurrent();
      if (snapshot.sequence < sequence) throw new Error('OAuth progress regressed');
      if (
        !['waiting-for-code', 'waiting-for-browser'].includes(snapshot.phase) &&
        !(snapshot.phase === 'completing' && snapshot.completionMethod === 'auto')
      )
        presentation = undefined;
      if (presentation) assertPresentationCurrent();
      if (snapshot.sequence > sequence) {
        if (cleanupPhases.has(snapshot.phase))
          this.clearOriginalPresentation(pending, target, intent, snapshot);
        else this.emit(intent, snapshot, presentation, assertCurrent);
        sequence = snapshot.sequence;
      }
      if (snapshot.phase === 'completed') return;
      if (
        snapshot.phase === 'held' ||
        snapshot.phase === 'cancelled' ||
        snapshot.phase === 'failed'
      )
        throw new Error('OAuth outcome unconfirmed');
      if (Date.now() >= snapshot.expiresAt) {
        await target.request('oauth.cancel', { operationId: intent.operationId });
        throw new Error('OAuth expired');
      }
      if (!opened && ['waiting-for-code', 'waiting-for-browser'].includes(snapshot.phase)) {
        assertPresentationCurrent();
        const privateReply = managementValue(
          await target.request('oauth.authorization', { operationId: intent.operationId })
        );
        assertPresentationCurrent();
        if (privateReply === null) {
          // A code/cancel may have won between progress and this private read.
          snapshot = this.snapshot(
            await target.request('oauth.read', { operationId: intent.operationId }),
            intent,
            target
          );
          continue;
        }
        const { authorization, url } = decodeOAuthAuthorization(
          privateReply,
          presentNativeInstructions
        );
        assertPresentationCurrent();
        opened = true; // Never repeat an uncertain external-open effect.
        if (authorization.browserOwner !== undefined && authorization.browserOwner !== 'native')
          throw new Error('OAuth browser owner unavailable');
        if (authorization.browserOwner !== 'native') await this.deps.openExternal(url.href);
        assertCurrent();
        if (presentNativeInstructions) {
          // An opener may outlive cancellation or a context switch. Re-read this exact operation
          // before exposing any sanitized native presentation, within its original expiry.
          assertPresentationCurrent();
          const observed = this.snapshot(
            await target.request('oauth.read', { operationId: intent.operationId }),
            intent,
            target
          );
          assertPresentationCurrent();
          if (
            observed.sequence < snapshot.sequence ||
            (observed.sequence === snapshot.sequence && observed.phase !== snapshot.phase) ||
            observed.completionMethod !== snapshot.completionMethod ||
            observed.expiresAt !== expiresAt
          )
            throw new Error('OAuth progress changed');
          snapshot = observed;
          if (snapshot.phase === 'waiting-for-code' || snapshot.phase === 'waiting-for-browser') {
            presentation = presentOAuthAuthorization(intent.providerId, authorization);
            this.emit(intent, snapshot, presentation, assertCurrent);
            sequence = snapshot.sequence;
          }
          continue;
        }
      }
      if (snapshot.phase === 'waiting-for-browser' && !autoSubmitted) {
        assertPresentationCurrent();
        autoSubmitted = true;
        snapshot = this.snapshot(
          await target.request('oauth.complete', {
            operationId: intent.operationId,
            commandId: `${intent.operationId}:auto`,
          }),
          intent,
          target
        );
        continue;
      }
      await delay(100);
      assertCurrent();
      snapshot = this.snapshot(
        await target.request('oauth.read', { operationId: intent.operationId }),
        intent,
        target
      );
    }
  }

  async submitCode(
    input: Dto.RuntimeProviderManagementSubmitOAuthCodeInput
  ): Promise<Dto.RuntimeProviderManagementOAuthControlResponse> {
    const { operationId, code } = input;
    try {
      if (typeof code !== 'string' || !code.trim() || code.length > 16384) return failed();
      const intent = await this.deps.intents.read(operationId);
      if (!intent) return failed();
      const target = await this.deps.restore(intent);
      if (!target.isCurrent()) return failed();
      const result = this.snapshot(
        await target.request('oauth.complete', {
          operationId,
          commandId: `${operationId}:code`,
          code,
        }),
        intent,
        target
      );
      return ['completing', 'completed'].includes(result.phase) ? { ok: true } : failed();
    } catch {
      return failed();
    }
  }

  async cancel(
    input: Dto.RuntimeProviderManagementCancelOAuthInput
  ): Promise<Dto.RuntimeProviderManagementOAuthControlResponse> {
    const { operationId } = input;
    const pending = this.active.get(operationId);
    if (pending) pending.cancelled = true;
    const assertOriginalToken = () => {
      const current = this.active.get(operationId);
      if (pending && current && current !== pending) throw new Error('OAuth operation replaced');
    };
    try {
      let intent = captureIntent(await (pending?.original ?? this.deps.intents.read(operationId)));
      assertOriginalToken();
      if (pending?.createAttempted) {
        let created: boolean | undefined;
        try {
          created = await pending.creation;
        } catch {
          /* Reconcile the uncertain original only. */
        }
        assertOriginalToken();
        const retained = captureIntent(await this.deps.intents.read(operationId));
        assertOriginalToken();
        if (created === true && pending.candidate) {
          intent = pending.candidate;
          if (!pending.startAttempted)
            return sameIntent(retained, intent) ? { ok: true } : failed();
        } else if (created === false) {
          intent = retained;
        } else {
          if (!pending.candidate || !sameIntent(retained, pending.candidate)) return failed();
          intent = pending.candidate;
        }
      } else if (!intent && pending) {
        // A settled no-write attempt cannot authorize a late control of a successor.
        if (this.active.get(operationId) !== pending) return { ok: true };
        intent = captureIntent(await this.deps.intents.read(operationId));
        assertOriginalToken();
        if (this.active.get(operationId) !== pending) return intent ? failed() : { ok: true };
        if (!intent) return { ok: true };
      }
      if (!intent) return failed();
      if (
        pending?.target &&
        pending.input &&
        !matchesRoute(intent, pending.target.targetId, pending.input, pending.target.targetIdentity)
      )
        return failed();
      const target = pending?.target ?? (await this.deps.restore(intent));
      assertOriginalToken();
      if (target.targetId !== intent.targetId) return failed();
      const profileId = target.profileId,
        configRevision = target.configRevision;
      await this.assertOriginal(intent);
      assertOriginalToken();
      const snapshot = this.snapshot(
        await target.request('oauth.cancel', { operationId }),
        intent,
        target
      );
      assertOriginalToken();
      if (pending) this.clearOriginalPresentation(pending, target, intent, snapshot);
      else if (cleanupPhases.has(snapshot.phase)) {
        const assertPresentation = () => {
          if (
            this.active.has(operationId) ||
            target.targetId !== intent.targetId ||
            target.profileId !== profileId ||
            target.configRevision !== configRevision ||
            !target.isCurrent()
          )
            throw new Error('OAuth presentation changed');
        };
        try {
          assertPresentation();
          await this.assertOriginal(intent);
          assertOriginalToken();
          this.emit(intent, snapshot, undefined, assertPresentation);
        } catch {
          /* Stale presentation cannot change the confirmed original native control result. */
        }
      }
      // A confirmed completion wins; cancelling never deletes those credentials.
      return snapshot.phase === 'cancelled' ? { ok: true } : failed();
    } catch {
      return failed();
    }
  }
}
