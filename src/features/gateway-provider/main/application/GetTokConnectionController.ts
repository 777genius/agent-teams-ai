import { createHash, randomBytes } from 'node:crypto';

import { NativeClientError } from '@get-tok/native-client';

import { getTokLoopbackCallback } from '../infrastructure/getTokLoopbackCallback';

import { assertToken, restoredConnection } from './getTokConnectionState';
import { refreshGetTokToken } from './getTokTokenRefresh';

import type { GetTokManagedBinding, GetTokSnapshot } from '../../contracts';
import type { GetTokCredentialStore } from '../infrastructure/getTokCredentialStore';
import type { JsonGetTokConnectionStore } from '../infrastructure/JsonGetTokConnectionStore';
import type { createNativeClient, NativeTokenResult } from '@get-tok/native-client';

interface Dependencies {
  resource: string;
  client: ReturnType<typeof createNativeClient>;
  store: JsonGetTokConnectionStore;
  credentials: GetTokCredentialStore;
  /** Owns enrollment from durable intent through exchange settlement across Desktop owners. */
  withEnrollmentLock<T>(work: () => Promise<T>): Promise<T>;
  /** Serializes compare-and-save custody across Desktop owners sharing userData. */
  withCredentialLock<T>(work: () => Promise<T>): Promise<T>;
  openExternal(url: string): Promise<void>;
  publish(snapshot: GetTokSnapshot): void;
  onSignInSettled?(): void;
  onRefresh?(): Promise<void>;
  callback?: typeof getTokLoopbackCallback;
  now?: () => number;
}

/** One main-owned connection attempt, refresh owner and sanitized subscription read model. */
export class GetTokConnectionController {
  private view: GetTokSnapshot = {
    sequence: 0,
    phase: 'disconnected',
    status: null,
    models: [],
    refreshing: false,
    stale: true,
    message: null,
  };
  private attempt?: AbortController;
  private committingAttempt?: AbortController;
  private enrollmentAttempt?: AbortController;
  private cancellation?: { generation: number; work: Promise<void> };
  private attemptPriorReauthGrantId?: string;
  private signInWork?: Promise<void>;
  private attemptTimer?: ReturnType<typeof setTimeout>;
  private refreshWork?: Promise<void>;
  private refreshAgain = false;
  private revocationWork?: Promise<void>;
  private writes: Promise<unknown> = Promise.resolve();
  private tokenRefreshes = new Map<string, Promise<NativeTokenResult>>();
  private observedRefresh?: { grantId: string; accountId: string; revision: number };
  private timer?: ReturnType<typeof setInterval>;
  private generation = 0;
  constructor(private readonly deps: Dependencies) {}
  snapshot(): GetTokSnapshot {
    return structuredClone(this.view);
  }
  private publish(update: Partial<GetTokSnapshot>) {
    this.view = { ...this.view, ...update, sequence: this.view.sequence + 1 };
    this.deps.publish(this.snapshot());
  }
  private serialize<T>(action: () => Promise<T>): Promise<T> {
    const result = this.writes.then(action);
    this.writes = result.catch(() => undefined);
    return result;
  }
  private now(): number {
    return this.deps.now?.() ?? Date.now();
  }

  async start(): Promise<void> {
    // Only a process that owns the shared enrollment lock may downgrade an
    // interrupted intent. A second Desktop startup must not mark a live exchange unknown.
    await this.deps.withEnrollmentLock(() =>
      this.deps.store.mutate((stored) => {
        if (stored.resource && stored.resource !== this.deps.resource)
          throw new Error('Saved GetTok connection belongs to another service origin.');
        if (!stored.resource && (Object.keys(stored.connections).length > 0 || stored.enrollment))
          throw new Error('Saved GetTok connection has no confirmed service origin.');
        stored.resource = this.deps.resource;
        if (stored.enrollment) stored.enrollment.phase = 'unknown';
      }, { terminal: true })
    );
    const local = await this.deps.store.read();
    const restored = restoredConnection(local, this.tokenRefreshes);
    const grantId = local.currentGrantId;
    const current = grantId ? local.connections[grantId] : undefined;
    if (
      grantId && current?.refreshUnknown && !local.enrollment &&
      !current.revoked && !current.revocationPending
    )
      this.observedRefresh = { grantId, accountId: current.accountId, revision: current.revision };
    const pendingWithdrawal = Object.values(local.connections).some(
      (item) => item.revocationPending
    );
    this.publish({
      ...restored,
      message: pendingWithdrawal
        ? restored.phase === 'connected'
          ? 'The previous GetTok account is still disconnecting. Its saved history is retained; cleanup will retry automatically.'
          : 'Finishing the previous disconnect'
        : null,
    });
    await this.refresh();
    this.timer = setInterval(() => {
      void this.refresh().catch(() => undefined);
    }, 30_000);
    this.timer.unref();
  }
  stop(): void {
    void this.cancelSignIn().catch(() => undefined);
    if (this.timer) clearInterval(this.timer);
  }
  signIn(): Promise<void> {
    if (this.signInWork) return this.signInWork;
    const work = this.beginSignIn().finally(() => {
      if (this.signInWork !== work) return;
      this.signInWork = undefined;
      if (!this.attempt) this.deps.onSignInSettled?.();
    });
    this.signInWork = work;
    return work;
  }
  private async beginSignIn(): Promise<void> {
    if (this.attempt) return;
    const startingGeneration = this.generation;
    const available = await this.deps.credentials.available();
    if (startingGeneration !== this.generation) return;
    if (!available) {
      this.publish({
        stale: true,
        message: 'Unlock or enable your system keychain, then try GetTok sign-in again.',
      });
      return;
    }
    const local = await this.deps.store.read();
    if (startingGeneration !== this.generation) return;
    // An unknown receipt can be durable before its old worker finishes publishing.
    if (this.enrollmentAttempt)
      throw new Error('The previous GetTok sign-in is still being resolved.');
    // Browser approval can run concurrently, but only the enrollment owner
    // may replace a durable receipt when the callback is actually redeemed.
    const pendingDisconnectAccounts = new Set(
      Object.values(local.connections)
        .filter((item) => item.revocationPending && !item.revocationQueuedForSwitch)
        .map((item) => item.accountId)
    );
    const recoveringRevocationAccountId =
      !local.currentGrantId && pendingDisconnectAccounts.size === 1
        ? [...pendingDisconnectAccounts][0]
        : undefined;
    const attempt = new AbortController();
    const priorReauthGrantId =
      this.view.phase === 'reauth_required' ? local.currentGrantId : undefined;
    this.attempt = attempt;
    this.attemptPriorReauthGrantId = priorReauthGrantId;
    const generation = ++this.generation;
    const state = randomBytes(32).toString('base64url');
    const verifier = randomBytes(48).toString('base64url');
    this.attemptTimer = setTimeout(() => {
      // A deadline cannot undo selection once its durable commit has already started.
      void this.cancelSignIn().catch(() => undefined);
    }, 5 * 60_000);
    this.publish({ phase: 'authorizing', message: null });
    try {
      const callback = await (this.deps.callback ?? getTokLoopbackCallback)({
        state,
        issuer: this.deps.resource,
        signal: attempt.signal,
      });
      void this.finishSignIn({
        callback,
        attempt,
        generation,
        verifier,
        installationId: local.installationId,
        recoveringRevocationAccountId,
        priorReauthGrantId,
      }).catch(() => {
        if (this.generation === generation)
          this.publish({
            phase: 'reauth_required',
            stale: true,
            message:
              'GetTok recovery could not be saved. Check secure storage before trying again.',
          });
      });
      const begun = await this.deps.client.begin(
        {
          installationId: local.installationId,
          state,
          codeChallenge: createHash('sha256').update(verifier).digest('base64url'),
          redirectUri: callback.redirectUri,
        },
        attempt.signal
      );
      const url = new URL(begun.authorizationUrl);
      if (
        url.origin !== this.deps.resource ||
        url.username ||
        url.password ||
        attempt.signal.aborted
      )
        throw new Error('Invalid GetTok authorization origin.');
      await this.deps.openExternal(url.toString());
    } catch {
      if (this.attempt !== attempt || this.committingAttempt === attempt) return;
      const cancellationGeneration = this.generation + 1;
      await this.cancelSignIn();
      if (this.generation === cancellationGeneration)
        this.publish({ message: 'Could not open GetTok sign-in. Please try again.' });
    }
  }
  private async finishSignIn(input: {
    callback: Awaited<ReturnType<typeof getTokLoopbackCallback>>;
    attempt: AbortController;
    generation: number;
    verifier: string;
    installationId: string;
    recoveringRevocationAccountId?: string;
    priorReauthGrantId?: string;
  }) {
    const { callback, attempt, generation } = input;
    const enrollmentId = randomBytes(16).toString('hex');
    let exchanging = false;
    let custodyCommitted = false;
    let enrollmentMayExist = false;
    try {
      const code = await callback.result;
      const exchanged = await this.deps.withEnrollmentLock(async () => {
        try {
          const mayExchange = await this.serialize(() =>
            this.deps.withCredentialLock(async () => {
              if (attempt.signal.aborted || this.generation !== generation) return false;
              this.enrollmentAttempt = attempt;
              // Strict sync can fail after rename, leaving this attempt's intent visible.
              enrollmentMayExist = true;
              await this.deps.store.mutate((stored) => {
                const previousGrantId = stored.currentGrantId;
                stored.enrollment = {
                  previousGrantId,
                  previousRevision: previousGrantId
                    ? stored.connections[previousGrantId]?.revision
                    : undefined,
                  attemptId: enrollmentId,
                  phase: 'exchanging',
                };
              });
              // Cancellation can win while the durable intent is being written. The
              // authorization code is still unused, so remove only this attempt's intent.
              if (attempt.signal.aborted || this.generation !== generation) {
                await this.deps.store.mutate((stored) => {
                  if (stored.enrollment?.attemptId === enrollmentId) delete stored.enrollment;
                });
                return false;
              }
              return true;
            })
          );
          if (!mayExchange) return false;
          exchanging = true;
          const token = await this.deps.client.exchange(
            { code, codeVerifier: input.verifier, redirectUri: callback.redirectUri },
            attempt.signal
          );
          assertToken(token, input.installationId);
          // A pending explicit disconnect belongs to one account. Only a
          // same-account approval recovers that withdrawal; approving another
          // account is a normal sign-in and must not revoke the new grant.
          const recoveringRevocation =
            input.recoveringRevocationAccountId === token.connection.accountId;
          await this.serialize(async () =>
            this.deps.withCredentialLock(async () => {
              // A newer same-account approval may reuse the grant ID while returning
              // a higher revision. Never let a late older response roll custody back.
              const latest = await this.deps.store.read();
              const previous = latest.connections[token.connection.grantId];
              if (
                previous &&
                previous.accountId === token.connection.accountId &&
                previous.revision >= token.connection.revision
              ) {
                const confirmed =
                  latest.enrollment?.attemptId === enrollmentId
                    ? await this.deps.store.mutate((stored) => {
                        if (stored.enrollment?.attemptId === enrollmentId) delete stored.enrollment;
                        return structuredClone(stored);
                      })
                    : latest;
                exchanging = false;
                custodyCommitted = true;
                if (this.attempt === attempt && this.generation === generation)
                  this.publish({
                    ...restoredConnection(confirmed, this.tokenRefreshes),
                    status: null,
                    models: [],
                    stale: true,
                    message: null,
                  });
                this.settleAttempt(attempt);
                return;
              }
              // Issued credentials need custody or confirmed revocation even after cancellation.
              // A late result may rotate existing custody but cannot select another account.
              try {
                await this.deps.credentials.save(token);
              } catch {
                const { grantId, accountId, revision } = token.connection;
                await this.deps.store
                  .mutate((stored) => {
                    stored.connections[grantId] = { accountId, revision, revocationPending: true };
                  })
                  .catch(() => {
                    // Preserve enrollment uncertainty, but still attempt withdrawal with the issued token.
                  });
                try {
                  await this.deps.client.revoke(token.accessToken);
                  await this.deps.store.mutate((stored) => {
                    stored.connections[grantId] = {
                      accountId,
                      revision,
                      revocationPending: false,
                      revoked: true,
                    };
                    if (stored.currentGrantId === grantId) delete stored.currentGrantId;
                    for (const recipient of Object.values(stored.recipients))
                      if (recipient.grantId === grantId) recipient.phase = 'revoked';
                    // Clear only the intent this exchange owns, never a successor.
                    if (stored.enrollment?.attemptId === enrollmentId) delete stored.enrollment;
                  }, { terminal: true });
                  exchanging = false;
                  await this.deps.credentials.clear(token.connection.grantId);
                } catch {
                  /* Retain the known cleanup obligation if remote custody is uncertain. */
                }
                throw new Error('Secure GetTok credential storage failed.');
              }
              let cancelled = true;
              let withdrawn = false;
              const restored = await this.deps.store.mutate((stored) => {
                // The store may wait for another write or its disk read before invoking us.
                // Decide cancellation here, then claim the commit without yielding: a later
                // Cancel must not acknowledge withdrawal of an already committing selection.
                const existing = stored.connections[token.connection.grantId];
                const revoked = existing?.revoked === true;
                // A queued account-switch cleanup may be canceled by reselecting its
                // grant. An explicit or already dispatched withdrawal cannot.
                withdrawn = revoked || Boolean(existing?.revocationPending && !existing.revocationQueuedForSwitch);
                cancelled = withdrawn || attempt.signal.aborted || this.generation !== generation;
                if (!cancelled) this.committingAttempt = attempt;
                const retainCurrent = stored.currentGrantId === token.connection.grantId;
                // The native owner serializes one active grant for this exact account/installation.
                // A fresh same-account replacement ID proves earlier grants deny admission;
                // it does not claim that asynchronous physical key cleanup has completed.
                for (const [previousGrantId, previous] of Object.entries(stored.connections)) {
                  if (withdrawn || previousGrantId === token.connection.grantId) continue;
                  if (previous.accountId !== token.connection.accountId) {
                    // Successful switching withdraws this installation's retained old
                    // grants. Cancellation never disconnects the selected old account.
                    if (!cancelled && !recoveringRevocation && !previous.revoked && !previous.revocationPending) {
                      previous.revocationPending = true;
                      previous.revocationQueuedForSwitch = true;
                    }
                    continue;
                  }
                  previous.revoked = true;
                  previous.revocationPending = false;
                  delete previous.revocationQueuedForSwitch;
                  if (stored.currentGrantId === previousGrantId) delete stored.currentGrantId;
                  for (const recipient of Object.values(stored.recipients))
                    if (recipient.grantId === previousGrantId) recipient.phase = 'revoked';
                }
                stored.connections[token.connection.grantId] = {
                  accountId: token.connection.accountId,
                  revision: token.connection.revision,
                  ...(revoked ? { revoked: true } : {}),
                  revocationPending:
                    !revoked &&
                    (withdrawn || recoveringRevocation || (cancelled && !retainCurrent)),
                };
                if (!cancelled && !recoveringRevocation)
                  stored.currentGrantId = token.connection.grantId;
                if ((withdrawn || recoveringRevocation) && retainCurrent)
                  delete stored.currentGrantId;
                if (stored.enrollment?.attemptId === enrollmentId) delete stored.enrollment;
                return restoredConnection(stored, this.tokenRefreshes, input.priorReauthGrantId);
              });
              // Custody is confirmed now; a later cleanup failure cannot turn this
              // completed exchange, or a successor browser attempt, into unknown authority.
              exchanging = false;
              custodyCommitted = true;
              if (cancelled) {
                if (withdrawn) this.settleAttempt(attempt);
                if (!this.attempt)
                  this.publish({
                    ...restored,
                    stale: true,
                    message: withdrawn
                      ? 'This GetTok connection is disconnecting. Sign in again after cleanup finishes.'
                      : null,
                  });
                return;
              }
              // Selection is durably complete. Cleanup of a former account must not
              // retain the browser attempt or prevent withdrawal of this new account.
              this.settleAttempt(attempt);
              this.observedRefresh = undefined;
              this.publish({
                phase: recoveringRevocation ? 'revocation_pending' : 'connected',
                accountId: recoveringRevocation ? undefined : token.connection.accountId,
                status: null,
                models: [],
                stale: true,
                message: null,
              });
            })
          );
          return true;
        } catch (error) {
          if (exchanging && !custodyCommitted) {
            await this.deps.store.mutate((stored) => {
              const enrollment = stored.enrollment;
              if (enrollment?.attemptId !== enrollmentId) return;
              enrollment.phase = 'unknown';
              const previous = enrollment.previousGrantId
                ? stored.connections[enrollment.previousGrantId]
                : undefined;
              if (previous && previous.revision === enrollment.previousRevision)
                previous.refreshUnknown = true;
            });
          }
          throw error;
        }
      });
      if (!exchanged) return;
      await this.reconcileRevocation();
      if (!attempt.signal.aborted && this.generation === generation) await this.refresh();
    } catch {
      if (!exchanging && enrollmentMayExist) {
        // Exchange never began, so the authorization code remains unused.
        // Remove only this attempt's possibly-published intent.
        await this.deps.store
          .mutate((stored) => {
            if (stored.enrollment?.attemptId === enrollmentId) delete stored.enrollment;
          })
          .catch(() => undefined);
      }
      if (custodyCommitted) {
        if (this.generation === generation && !this.attempt)
          this.publish({ stale: true, message: 'GetTok cleanup is pending. Refresh to retry.' });
        return;
      }
      if (this.generation === generation || exchanging) {
        const current = await this.deps.store.read();
        if (
          (this.generation === generation || exchanging) &&
          (!this.attempt || this.attempt === attempt)
        )
          this.publish({
            ...restoredConnection(current, this.tokenRefreshes, input.priorReauthGrantId),
            stale: true,
            message:
              exchanging && current.enrollment?.attemptId === enrollmentId
                ? 'The sign-in result could not be confirmed. Sign in again to recover it.'
                : 'Sign-in did not finish. Please try again.',
          });
      }
    } finally {
      callback.close();
      this.settleAttempt(attempt);
      if (input.recoveringRevocationAccountId || attempt.signal.aborted) await this.refresh();
    }
  }
  /** Release only this settled attempt; a successor keeps its own timer and ownership. */
  private settleAttempt(attempt: AbortController): void {
    if (this.enrollmentAttempt === attempt) this.enrollmentAttempt = undefined;
    if (this.committingAttempt === attempt) this.committingAttempt = undefined;
    if (this.attempt !== attempt) return;
    this.attempt = undefined;
    this.attemptPriorReauthGrantId = undefined;
    if (this.attemptTimer) clearTimeout(this.attemptTimer);
    this.deps.onSignInSettled?.();
  }
  /** Cancellation wins before the synchronous selection decision; a claimed commit must finish. */
  async cancelSignIn(): Promise<void> {
    const attempt = this.attempt;
    if (attempt && this.committingAttempt === attempt)
      throw new Error('GetTok sign-in is already completing. Wait for its result.');
    const generation = ++this.generation;
    this.signInWork = undefined;
    if (!attempt) {
      if (this.cancellation) {
        // Repeated cancellation still invalidates a pending preflight, but shares
        // the original restoration instead of making that restoration obsolete.
        this.cancellation.generation = generation;
        return this.cancellation.work;
      }
      this.deps.onSignInSettled?.();
      return;
    }
    const priorReauthGrantId = this.attemptPriorReauthGrantId;
    attempt.abort();
    this.attempt = undefined;
    this.attemptPriorReauthGrantId = undefined;
    if (this.attemptTimer) clearTimeout(this.attemptTimer);
    this.deps.onSignInSettled?.();
    const cancellation = { generation, work: Promise.resolve() };
    this.cancellation = cancellation;
    cancellation.work = (async () => {
      const current = await this.deps.store.read();
      if (this.cancellation === cancellation && this.generation === cancellation.generation)
        this.publish({
          ...restoredConnection(current, this.tokenRefreshes, priorReauthGrantId),
          message: null,
        });
    })()
      .catch((error: unknown) => {
        if (this.cancellation === cancellation && this.generation === cancellation.generation)
          this.publish({
            phase: 'unavailable',
            stale: true,
            refreshing: false,
            message:
              'Could not confirm GetTok cancellation. Check local storage and refresh before trying again.',
          });
        throw error;
      })
      .finally(() => {
        if (this.cancellation === cancellation) this.cancellation = undefined;
      });
    return cancellation.work;
  }
  async token(grantId: string): Promise<NativeTokenResult> {
    const local = await this.deps.store.read();
    const connection = local.connections[grantId];
    if (!connection || connection.revoked || connection.revocationPending)
      throw new Error('GetTok sign-in is required.');
    const active = this.tokenRefreshes.get(grantId);
    if (active) return active;
    if (connection.refreshUnknown) throw new Error('GetTok sign-in is required.');
    const current = await this.deps.credentials.read(grantId);
    // The fast path must use the same confirmed revision as durable custody.
    if (
      !current ||
      current.connection.accountId !== connection.accountId ||
      current.connection.revision !== connection.revision
    )
      throw new Error('Sign in again to GetTok.');
    if (Date.parse(current.expiresAt) > this.now() + 30_000) return current;
    const generation = this.generation;
    const work = this.serialize(async () => {
      try {
        return await refreshGetTokToken(this.deps, grantId, current, () => this.now(), async () => {
          const latest = await this.deps.store.read();
          if (
            generation === this.generation &&
            latest.currentGrantId === grantId &&
            latest.connections[grantId]?.accountId === current.connection.accountId &&
            !latest.enrollment
          )
            this.publish({
              phase: 'reauth_required',
              stale: true,
              message: 'Sign in again to restore the GetTok connection.',
            });
        });
      } finally {
        this.tokenRefreshes.delete(grantId);
      }
    });
    this.tokenRefreshes.set(grantId, work);
    return work;
  }
  async current() {
    const local = await this.deps.store.read();
    if (!local.currentGrantId || local.enrollment || this.view.phase !== 'connected')
      throw new Error('Sign in to GetTok first.');
    const generation = this.generation;
    const token = await this.token(local.currentGrantId);
    return { token, grantId: local.currentGrantId, generation };
  }
  async assertCurrent(grantId: string, generation: number) {
    const local = await this.deps.store.read();
    if (generation !== this.generation || local.currentGrantId !== grantId)
      throw new Error('GetTok account changed during setup.');
    const current = local.connections[grantId];
    if (current?.refreshUnknown && !local.enrollment) {
      this.observedRefresh = {
        grantId,
        accountId: current.accountId,
        revision: current.revision,
      };
      this.publish({ phase: 'reauth_required', stale: true });
      throw new Error('GetTok sign-in is required.');
    }
  }
  assertGeneration(accountId: string, generation: number): void {
    if (
      generation !== this.generation ||
      this.view.phase !== 'connected' ||
      this.view.accountId !== accountId
    )
      throw new Error('GetTok account changed during setup.');
  }
  /** Serialize the dispatch boundary with withdrawal and account-selection writes. */
  withCurrentGrant<T>(
    grantId: string,
    accountId: string,
    generation: number,
    work: () => Promise<T>
  ): Promise<T> {
    return this.serialize(() =>
      this.deps.withCredentialLock(async () => {
        const local = await this.deps.store.read();
        const current = local.connections[grantId];
        if (
          generation !== this.generation ||
          this.view.phase !== 'connected' ||
          this.view.accountId !== accountId ||
          local.currentGrantId !== grantId ||
          local.enrollment ||
          !current ||
          current.accountId !== accountId ||
          current.revoked ||
          current.revocationPending ||
          current.refreshUnknown
        )
          throw new Error('GetTok account changed during setup.');
        return work();
      })
    );
  }
  refresh(): Promise<void> {
    if (this.refreshWork) {
      this.refreshAgain = true;
      return this.refreshWork;
    }
    this.refreshWork = (async () => {
      do {
        this.refreshAgain = false;
        await this.refreshCurrent();
      } while (this.refreshAgain);
    })().finally(() => {
      this.refreshWork = undefined;
    });
    return this.refreshWork;
  }
  private async refreshCurrent(): Promise<void> {
    await this.reconcileRevocation();
    const local = await this.deps.store.read();
    const grantId = local.currentGrantId;
    const current = grantId ? local.connections[grantId] : undefined;
    if (
      current &&
      this.view.accountId !== undefined &&
      this.view.accountId !== current.accountId &&
      this.view.phase !== 'authorizing'
    )
      this.publish({
        phase: local.enrollment ? 'reauth_required' : 'disconnected',
        accountId: undefined,
        status: null,
        models: [],
        stale: true,
      });
    if (
      grantId &&
      current?.refreshUnknown &&
      !this.tokenRefreshes.has(grantId) &&
      !this.attempt
    ) {
      // A different Desktop owner may still be rotating its one-use token.
      // Remember only this temporary refusal, not a server-required sign-in.
      if (
        !local.enrollment && !current.revoked && !current.revocationPending &&
        (this.view.phase === 'connected' ||
          this.view.phase === 'disconnected' ||
          this.observedRefresh?.grantId === grantId)
      )
        this.observedRefresh = { grantId, accountId: current.accountId, revision: current.revision };
      this.publish({ phase: 'reauth_required', stale: true });
      return;
    }
    const observed = this.observedRefresh;
    const recovered =
      observed && grantId === observed.grantId && current &&
      current.accountId === observed.accountId && current.revision >= observed.revision &&
      !current.refreshUnknown && !current.revoked && !current.revocationPending && !local.enrollment;
    if (
      !grantId || this.view.phase === 'authorizing' ||
      (this.view.phase === 'reauth_required' && !recovered)
    )
      return;
    // Keep the refusal published until token() confirms exact durable custody
    // and the server confirms the same grant. Never replay an uncertain token.
    const generation = this.generation;
    this.publish({ refreshing: true });
    try {
      const token = await this.token(grantId);
      const [status, models] = await Promise.all([
        this.deps.client.status(token.accessToken),
        this.deps.client.models(token.accessToken),
      ]);
      await this.assertCurrent(grantId, generation);
      if (status.accountId !== token.connection.accountId || status.grantId !== grantId)
        throw new Error('GetTok status ownership changed.');
      this.observedRefresh = undefined;
      this.publish({
        phase: 'connected',
        accountId: status.accountId,
        stale: false,
        message: Object.values(local.connections).some((item) => item.revocationPending)
          ? 'The previous GetTok account is still disconnecting. Its saved history is retained; cleanup will retry automatically.'
          : null,
        status: {
          observedAt: status.observedAt,
          available: status.available,
          reason: status.reason,
          subscription: status.subscription,
          windows: status.windows,
          freshness: status.freshness,
        },
        models: models.models
          .filter((model) => model.runtimeId === 'opencode' && model.protocol === 'openai-chat')
          .map((model) => ({
            id: model.id,
            displayName: model.displayName,
            groupId: model.groupId,
            subscriptionId: model.subscriptionId,
            runtimeId: 'opencode',
            available: model.available,
            reason: model.reason,
          })),
      });
      await this.deps.onRefresh?.().catch(() => {
        if (generation === this.generation && !this.attempt)
          this.publish({ message: 'GetTok participant cleanup is pending and will be retried.' });
      });
    } catch (error) {
      if (generation === this.generation) {
        const denied =
          error instanceof NativeClientError && (error.status === 401 || error.status === 403);
        if (denied) this.observedRefresh = undefined;
        this.publish({
          ...(denied ? { phase: 'reauth_required' as const } : {}),
          stale: true,
          message: this.view.status
            ? 'Could not update GetTok. The last known status is shown.'
            : 'Could not update GetTok. Refresh to retry.',
        });
      }
    } finally {
      if (generation === this.generation) this.publish({ refreshing: false });
    }
  }
  async validateBinding(binding: GetTokManagedBinding): Promise<void> {
    const local = await this.deps.store.read();
    const connection = local.connections[binding.grantId];
    if (
      local.currentGrantId !== binding.grantId ||
      local.enrollment ||
      connection?.accountId !== binding.accountId ||
      connection.revoked ||
      connection.revocationPending ||
      (connection.refreshUnknown && !this.tokenRefreshes.has(binding.grantId)) ||
      this.view.accountId !== binding.accountId ||
      this.view.phase !== 'connected'
    )
      throw new Error(
        'Reconnect this participant to the selected GetTok account before launching.'
      );
  }
  async readUsage(binding: GetTokManagedBinding, day: string) {
    const local = await this.deps.store.read();
    const current = local.currentGrantId && local.connections[local.currentGrantId];
    const grantId =
      current && current.accountId === binding.accountId ? local.currentGrantId! : binding.grantId;
    const token = await this.token(grantId);
    if (token.connection.accountId !== binding.accountId)
      throw new Error('GetTok usage ownership changed.');
    const usage = await this.deps.client.usage(token.accessToken, binding.bindingId, {
      startDate: day,
      endDate: day,
      keyId: binding.keyId,
    });
    if (usage.analyticsStatus !== 'available' || usage.timezone !== 'UTC')
      throw new Error('GetTok analytics are unavailable.');
    return usage.model_stats.map((row) => ({
      model: row.model,
      requests: row.requests,
      inputTokens: row.input_tokens,
      outputTokens: row.output_tokens,
      cacheCreationTokens: row.cache_creation_tokens,
      cacheReadTokens: row.cache_read_tokens,
      totalTokens:
        row.input_tokens + row.output_tokens + row.cache_creation_tokens + row.cache_read_tokens,
      apiEquivalentUsd: row.cost,
      billableUsd: row.actual_cost,
    }));
  }
  async openPortal(): Promise<void> {
    await this.deps.openExternal(new URL('/subscriptions', this.deps.resource).toString());
  }
  async disconnect(): Promise<void> {
    await this.cancelSignIn();
    ++this.generation;
    this.observedRefresh = undefined;
    await this.serialize(async () => {
      await this.deps.withCredentialLock(() =>
        this.deps.store.mutate((stored) => {
          const current = stored.currentGrantId && stored.connections[stored.currentGrantId];
          if (current) {
            current.revocationPending = true;
            delete current.revocationQueuedForSwitch;
          }
          delete stored.currentGrantId;
        }, { terminal: true })
      );
      this.publish({
        phase: 'revocation_pending',
        status: null,
        models: [],
        accountId: undefined,
        stale: true,
        message: null,
      });
    });
    await this.reconcileRevocation();
  }
  private reconcileRevocation(): Promise<void> {
    if (this.revocationWork) return this.revocationWork;
    this.revocationWork = this.reconcileRevocationNow().finally(() => {
      this.revocationWork = undefined;
    });
    return this.revocationWork;
  }
  private async reconcileRevocationNow(): Promise<void> {
    const local = await this.deps.store.read();
    for (const [grantId, candidate] of Object.entries(local.connections)) {
      if (!candidate.revoked && !candidate.revocationPending) continue;
      try {
        // Claim only this grant alongside selection and custody commits. The
        // remote request runs outside the queue so unrelated accounts can proceed.
        const token = await this.serialize(() =>
          this.deps.withCredentialLock(async () => {
            const current = (await this.deps.store.read()).connections[grantId];
            if (current?.revoked) {
              await this.deps.credentials.clear(grantId);
              return;
            }
            if (!current?.revocationPending) return;
            const credential = await this.deps.credentials.read(grantId);
            if (
              !credential ||
              credential.connection.grantId !== grantId ||
              credential.connection.accountId !== current.accountId
            )
              return;
            // Persist the irreversible dispatch claim before releasing the shared
            // custody lock. Other Desktop owners can no longer reselect this grant.
            if (current.revocationQueuedForSwitch)
              await this.deps.store.mutate((stored) => {
                delete stored.connections[grantId].revocationQueuedForSwitch;
              }, { terminal: true });
            return credential;
          })
        );
        if (!token) continue;
        await this.deps.client.revoke(token.accessToken);
        await this.serialize(() =>
          this.deps.withCredentialLock(async () => {
            await this.deps.store.mutate((stored) => {
              const current = stored.connections[grantId];
              if (!current) return;
              current.revoked = true;
              current.revocationPending = false;
              delete current.revocationQueuedForSwitch;
              if (stored.currentGrantId === grantId) delete stored.currentGrantId;
              for (const recipient of Object.values(stored.recipients))
                if (recipient.grantId === grantId) recipient.phase = 'revoked';
            }, { terminal: true });
            await this.deps.credentials.clear(grantId);
          })
        );
      } catch {
        /* Durable obligation survives network loss and restart. */
      }
    }
    const latest = await this.deps.store.read();
    if (
      !this.attempt &&
      !latest.currentGrantId &&
      Object.values(latest.connections).some((item) => item.revocationPending)
    )
      this.publish({
        phase: 'revocation_pending',
        stale: true,
        refreshing: false,
        message:
          'GetTok disconnect is pending. Retry after reconnecting, or sign in to the same GetTok account to recover secure custody and finish the disconnect.',
      });
    if (!this.attempt && !latest.currentGrantId && latest.enrollment)
      this.publish({
        phase: 'reauth_required',
        accountId: undefined,
        stale: true,
        refreshing: false,
        message:
          'An earlier sign-in result is unknown. Sign in again to recover it, or revoke this installation in GetTok.',
      });
    if (
      !this.attempt &&
      !latest.currentGrantId &&
      !latest.enrollment &&
      !Object.values(latest.connections).some((item) => item.revocationPending)
    )
      this.publish({
        phase: 'disconnected',
        accountId: undefined,
        stale: true,
        refreshing: false,
        message: null,
      });
  }
}
