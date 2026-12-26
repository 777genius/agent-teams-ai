import { createHash, randomBytes } from 'node:crypto';

import { resolveGetTokPortalUrl } from '../../core/domain/getTokPortalUrl';
import { getTokLoopbackCallback } from '../infrastructure/getTokLoopbackCallback';

import { createGetTokConnectionAccess } from './getTokConnectionAccess';
import { refreshGetTokConnection } from './getTokConnectionRefresh';
import { assertToken, restoredConnection } from './getTokConnectionState';
import { saveGetTokEnrollmentCredentials } from './getTokEnrollmentCustody';
import { mapGetTokUsageRows } from './getTokUsageRows';
import { getTokWithdrawalMessage, reconcileGetTokRevocations } from './reconcileGetTokRevocations';

import type { GetTokManagedBinding, GetTokSnapshot } from '../../contracts';
import type { GetTokCredentialStore } from '../infrastructure/getTokCredentialStore';
import type {
  GetTokLocalState,
  JsonGetTokConnectionStore,
} from '../infrastructure/JsonGetTokConnectionStore';
import type { GetTokRefreshState } from './getTokConnectionRefresh';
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
  private cancellation?: {
    attempt: AbortController;
    generation: number;
    settled: boolean;
    work: Promise<void>;
  };
  private attemptPriorReauthGrantId?: string;
  private signInWork?: Promise<void>;
  private finishWork?: Promise<void>;
  private attemptTimer?: ReturnType<typeof setTimeout>;
  private refreshWork?: Promise<void>;
  private refreshAgain = false;
  private recipientCleanupWork?: Promise<void>;
  private revocationWork?: Promise<void>;
  private writes: Promise<unknown> = Promise.resolve();
  private tokenRefreshes = new Map<string, Promise<NativeTokenResult>>();
  private refreshState: GetTokRefreshState = {};
  private timer?: ReturnType<typeof setInterval>;
  private pollingGeneration = 0;
  private generation = 0;
  private readonly access: ReturnType<typeof createGetTokConnectionAccess>;
  constructor(private readonly deps: Dependencies) {
    this.access = createGetTokConnectionAccess({
      deps,
      generation: () => this.generation,
      snapshot: () => this.view,
      publish: (update) => this.publish(update),
      observeRefresh: (value) => {
        this.refreshState.observedRefresh = value;
      },
      now: () => this.now(),
      serialize: (action) => this.serialize(action),
      tokenRefreshes: this.tokenRefreshes,
    });
  }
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
    const pollingGeneration = ++this.pollingGeneration;
    // Only a process that owns the shared enrollment lock may downgrade an
    // interrupted intent. A second Desktop startup must not mark a live exchange unknown.
    await this.deps.withEnrollmentLock(() =>
      this.deps.store.mutate(
        (stored) => {
          if (stored.resource && stored.resource !== this.deps.resource)
            throw new Error(
              'Saved Agent Teams AI subscription connection belongs to another service origin.'
            );
          if (!stored.resource && (Object.keys(stored.connections).length > 0 || stored.enrollment))
            throw new Error(
              'Saved Agent Teams AI subscription connection has no confirmed service origin.'
            );
          stored.resource = this.deps.resource;
          if (stored.enrollment) stored.enrollment.phase = 'unknown';
        },
        { terminal: true }
      )
    );
    const local = await this.deps.store.read();
    const restored = restoredConnection(local, this.tokenRefreshes);
    const grantId = local.currentGrantId;
    const current = grantId ? local.connections[grantId] : undefined;
    if (
      grantId &&
      current?.refreshUnknown &&
      !local.enrollment &&
      !current.revoked &&
      !current.revocationPending
    )
      this.refreshState.observedRefresh = {
        grantId,
        accountId: current.accountId,
        revision: current.revision,
      };
    const pendingWithdrawal = Object.values(local.connections).some(
      (item) => item.revocationPending
    );
    this.publish({
      ...restored,
      message: pendingWithdrawal ? getTokWithdrawalMessage() : null,
    });
    await this.refresh({ backgroundRevocation: true });
    if (pollingGeneration !== this.pollingGeneration) return;
    if (this.timer) clearInterval(this.timer);
    this.timer = setInterval(() => {
      void this.refresh().catch(() => undefined);
    }, 30_000);
    this.timer.unref();
  }
  stop(): void {
    ++this.pollingGeneration;
    void this.cancelSignIn().catch(() => undefined);
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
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
        message: 'Unlock or enable your system keychain, then try Agent Teams AI sign-in again.',
      });
      return;
    }
    const local = await this.deps.store.read();
    if (startingGeneration !== this.generation) return;
    // An unknown receipt can be durable before its old worker finishes publishing.
    if (this.enrollmentAttempt)
      throw new Error('The previous Agent Teams AI sign-in is still being resolved.');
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
      const finishWork = this.finishSignIn({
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
              'Agent Teams AI subscription recovery could not be saved. Check secure storage before trying again.',
          });
      });
      this.finishWork = finishWork;
      void finishWork.finally(() => {
        if (this.finishWork === finishWork) this.finishWork = undefined;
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
        throw new Error('Invalid Agent Teams AI subscription authorization origin.');
      await this.deps.openExternal(url.toString());
    } catch {
      if (this.attempt !== attempt || this.committingAttempt === attempt) return;
      const cancellationGeneration = this.generation + 1;
      await this.cancelSignIn();
      if (this.generation === cancellationGeneration)
        this.publish({ message: 'Could not open Agent Teams AI sign-in. Please try again.' });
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
    let exchangeStarted = false;
    let custodyCommitted = false;
    let enrollmentMayExist = false;
    let previousEnrollment: GetTokLocalState['enrollment'];
    const rollbackUnusedEnrollment = () =>
      this.deps.store.mutate((stored) => {
        if (stored.enrollment?.attemptId !== enrollmentId) return;
        if (previousEnrollment) stored.enrollment = previousEnrollment;
        else delete stored.enrollment;
      });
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
                previousEnrollment = stored.enrollment;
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
                await rollbackUnusedEnrollment();
                return false;
              }
              return true;
            })
          );
          if (!mayExchange) return false;
          exchanging = true;
          exchangeStarted = true;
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
              if (
                (await saveGetTokEnrollmentCredentials(this.deps, token, enrollmentId)) ===
                'revoked'
              ) {
                exchanging = false;
                throw new Error('Secure Agent Teams AI subscription credential storage failed.');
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
                withdrawn =
                  revoked ||
                  Boolean(existing?.revocationPending && !existing.revocationQueuedForSwitch);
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
                    if (
                      !cancelled &&
                      !recoveringRevocation &&
                      !previous.revoked &&
                      !previous.revocationPending
                    ) {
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
                this.settleAttempt(attempt);
                if (!this.attempt)
                  this.publish({
                    ...restored,
                    stale: true,
                    message: withdrawn
                      ? 'This Agent Teams AI subscription connection is disconnecting. Sign in again after cleanup finishes.'
                      : null,
                  });
                return;
              }
              // Selection is durably complete. Cleanup of a former account must not
              // retain the browser attempt or prevent withdrawal of this new account.
              this.settleAttempt(attempt);
              this.refreshState = {};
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
          } else if (!exchangeStarted && enrollmentMayExist) {
            // A failed intent write can have published before reporting an error.
            // Restore only its exact predecessor while still owning enrollment.
            await this.serialize(() =>
              this.deps.withCredentialLock(rollbackUnusedEnrollment)
            ).catch(() => undefined);
          }
          throw error;
        }
      });
      if (!exchanged) {
        // Cancel may have observed our intent before the unused code was rolled back.
        // Restore only this cancellation's view, never a newer sign-in or disconnect.
        const cancellation = this.cancellation;
        if (enrollmentMayExist && attempt.signal.aborted && cancellation?.attempt === attempt) {
          await cancellation.work;
          const current = await this.deps.store.read();
          if (
            this.cancellation === cancellation &&
            this.generation === cancellation.generation &&
            !this.attempt &&
            this.view.phase === 'reauth_required'
          ) {
            const restored = restoredConnection(
              current,
              this.tokenRefreshes,
              input.priorReauthGrantId
            );
            this.publish({
              ...restored,
              ...(restored.accountId !== this.view.accountId
                ? { status: null, models: [], stale: true }
                : {}),
              message: null,
            });
          }
        }
        return;
      }
      await this.reconcileRevocation();
      if (!attempt.signal.aborted && this.generation === generation) await this.refresh();
    } catch {
      if (custodyCommitted) {
        if (this.generation === generation && !this.attempt)
          this.publish({
            stale: true,
            message: 'Agent Teams AI subscription cleanup is pending. Refresh to retry.',
          });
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
                ? 'The sign-in result could not be confirmed. Sign in to the same Agent Teams AI account to recover it, or revoke this installation in Agent Teams AI.'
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
    if (this.cancellation?.attempt === attempt && this.cancellation.settled)
      this.cancellation = undefined;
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
      throw new Error('Agent Teams AI sign-in is already completing. Wait for its result.');
    const generation = ++this.generation;
    this.signInWork = undefined;
    if (!attempt) {
      if (this.cancellation) {
        // Repeated cancellation retains its original rollback, but cannot reclaim
        // ownership after a newer sign-in or disconnect has superseded it.
        if (this.cancellation.generation === generation - 1)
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
    const cancellation = { attempt, generation, settled: false, work: Promise.resolve() };
    this.cancellation = cancellation;
    cancellation.work = (async () => {
      const current = await this.deps.store.read();
      if (this.cancellation === cancellation && this.generation === cancellation.generation) {
        const restored = restoredConnection(current, this.tokenRefreshes, priorReauthGrantId);
        this.publish({
          ...restored,
          ...(restored.accountId !== this.view.accountId
            ? { status: null, models: [], stale: true }
            : {}),
          message: null,
        });
      }
    })()
      .catch((error: unknown) => {
        if (this.cancellation === cancellation && this.generation === cancellation.generation)
          this.publish({
            phase: 'unavailable',
            stale: true,
            refreshing: false,
            message:
              'Could not confirm Agent Teams AI subscription cancellation. Check local storage and refresh before trying again.',
          });
        throw error;
      })
      .finally(() => {
        cancellation.settled = true;
        // An enrollment worker may still need to restore the view after removing
        // its unused intent; repeated Cancel must retain that exact owner.
        if (this.cancellation === cancellation && this.enrollmentAttempt !== attempt)
          this.cancellation = undefined;
      });
    return cancellation.work;
  }
  token(grantId: string): Promise<NativeTokenResult> {
    return this.access.token(grantId);
  }
  current() {
    return this.access.current();
  }
  assertCurrent(grantId: string, generation: number) {
    return this.access.assertCurrent(grantId, generation);
  }
  assertGeneration(accountId: string, generation: number): void {
    this.access.assertGeneration(accountId, generation);
  }
  withCurrentGrant<T>(
    grantId: string,
    accountId: string,
    generation: number,
    work: (credential: NativeTokenResult) => Promise<T>
  ): Promise<T> {
    return this.access.withCurrentGrant(grantId, accountId, generation, work);
  }
  refresh(options?: { backgroundRevocation?: boolean }): Promise<void> {
    if (this.refreshWork) {
      this.refreshAgain = true;
      return this.refreshWork;
    }
    this.refreshWork = (async () => {
      do {
        this.refreshAgain = false;
        await this.refreshCurrent(options);
      } while (this.refreshAgain);
    })().finally(() => {
      this.refreshWork = undefined;
    });
    return this.refreshWork;
  }
  private refreshCurrent(options?: { backgroundRevocation?: boolean }): Promise<void> {
    return refreshGetTokConnection({
      deps: this.deps,
      state: this.refreshState,
      reconcileRevocation: () => {
        const cleanup = this.reconcileRevocation();
        if (!options?.backgroundRevocation) return cleanup;
        // Retained withdrawals stay fenced while an unrelated healthy selection becomes ready.
        void cleanup.catch(() => undefined);
        return Promise.resolve();
      },
      token: (grantId) => this.token(grantId),
      assertCurrent: (grantId, generation) => this.assertCurrent(grantId, generation),
      publish: (update) => this.publish(update),
      hasAttempt: () => Boolean(this.attempt),
      hasTokenRefresh: (grantId) => this.tokenRefreshes.has(grantId),
      snapshot: () => this.view,
      getGeneration: () => this.generation,
      getPollingGeneration: () => this.pollingGeneration,
      getRecipientCleanup: () => this.recipientCleanupWork,
      setRecipientCleanup: (work) => {
        this.recipientCleanupWork = work;
      },
    });
  }
  validateBinding(binding: GetTokManagedBinding): Promise<void> {
    return this.access.validateBinding(binding);
  }
  async readUsage(binding: GetTokManagedBinding, day: string) {
    const local = await this.deps.store.read();
    const current = local.currentGrantId && local.connections[local.currentGrantId];
    const grantId =
      current && current.accountId === binding.accountId ? local.currentGrantId! : binding.grantId;
    const token = await this.token(grantId);
    if (token.connection.accountId !== binding.accountId)
      throw new Error('Agent Teams AI subscription usage ownership changed.');
    const usage = await this.deps.client.usage(token.accessToken, binding.bindingId, {
      startDate: day,
      endDate: day,
      keyId: binding.keyId,
    });
    if (usage.analyticsStatus !== 'available' || usage.timezone !== 'UTC')
      throw new Error('Agent Teams AI subscription analytics are unavailable.');
    return mapGetTokUsageRows(usage);
  }
  async openPortal(upgradeUrl?: string): Promise<void> {
    await this.deps.openExternal(resolveGetTokPortalUrl(this.deps.resource, upgradeUrl));
  }
  async disconnect(expectedAccountId: string): Promise<void> {
    const selectedAccountId = expectedAccountId.trim();
    if (!selectedAccountId) throw new Error('Select the Agent Teams AI account to disconnect.');
    if (this.committingAttempt) {
      const finishing = this.finishWork;
      if (!finishing)
        throw new Error('Agent Teams AI sign-in is already completing. Retry disconnect.');
      await finishing;
    }

    // Capture the user's intent before cancellation or lock acquisition yields.
    // Another Desktop may select a different account while this owner waits.
    const selected = await this.deps.store.read();
    const selectedGrantId = selected.currentGrantId;
    const selectedConnection = selectedGrantId ? selected.connections[selectedGrantId] : undefined;
    if (selectedConnection && selectedConnection.accountId !== selectedAccountId)
      throw new Error('Agent Teams AI account changed before disconnect. Refresh and retry.');
    if (selectedGrantId && !selectedConnection)
      throw new Error('The selected Agent Teams AI subscription connection is unavailable.');
    await this.cancelSignIn();
    ++this.generation;
    this.refreshState = {};
    let addedWithdrawal = false;
    await this.serialize(async () => {
      await this.deps.withCredentialLock(() =>
        this.deps.store.mutate(
          (stored) => {
            if (stored.currentGrantId !== selectedGrantId)
              throw new Error('Agent Teams AI account changed before disconnect could commit.');
            const current = selectedGrantId ? stored.connections[selectedGrantId] : undefined;
            if (
              selectedConnection &&
              (!current ||
                current.accountId !== selectedConnection.accountId ||
                current.revision !== selectedConnection.revision)
            )
              throw new Error('Agent Teams AI account changed before disconnect could commit.');
            addedWithdrawal = Boolean(current && !current.revoked && !current.revocationPending);
            if (current) {
              current.revocationPending = true;
              delete current.revocationQueuedForSwitch;
            }
            delete stored.currentGrantId;
          },
          { terminal: true }
        )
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
    await this.reconcileRevocation(addedWithdrawal);
  }
  private reconcileRevocation(addedWithdrawal = false): Promise<void> {
    if (this.revocationWork) {
      if (!addedWithdrawal) return this.revocationWork;
      // The existing scan may have captured its candidates before this receipt.
      // Join it, then coalesce a fresh pass for the newly committed withdrawal.
      const reconcile = () => this.reconcileRevocation();
      return this.revocationWork.then(reconcile, reconcile);
    }
    this.revocationWork = reconcileGetTokRevocations(
      this.deps,
      (action) => this.serialize(action),
      (update) => this.publish(update),
      () => Boolean(this.attempt),
      (needsAction) => {
        this.refreshState.withdrawalNeedsAction = needsAction;
      }
    ).finally(() => {
      this.revocationWork = undefined;
    });
    return this.revocationWork;
  }
}
