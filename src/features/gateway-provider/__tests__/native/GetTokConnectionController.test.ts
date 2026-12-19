import { join } from 'node:path';

import { NativeClientError } from '@get-tok/native-client';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { JsonGetTokConnectionStore } from '../../main/infrastructure/JsonGetTokConnectionStore';

import { deferred, fixture, status } from './fixtures';

import type { NativeStatus, NativeTokenResult } from '@get-tok/native-client';

const fixtures: Awaited<ReturnType<typeof fixture>>[] = [];
afterEach(async () => {
  for (const f of fixtures.splice(0)) await f.close();
});
async function setup(options?: Parameters<typeof fixture>[0]) {
  const f = await fixture(options);
  fixtures.push(f);
  return f;
}
function observeCallbackCompletion(f: Awaited<ReturnType<typeof setup>>) {
  const callback = f.callback.getMockImplementation()!;
  const completed: Promise<void>[] = [];
  f.callback.mockImplementation(async () => {
    const original = await callback();
    const closed = deferred<void>();
    completed.push(closed.promise);
    return {
      ...original,
      close: () => {
        original.close();
        closed.resolve();
      },
    };
  });
  return completed;
}

describe('GetTok native connection custody', () => {
  it.each([true, false])('polls only while startup is active (stop=%s)', async (stop) => {
    const f = await setup();
    const entered = deferred<void>();
    const release = deferred<void>();
    const refresh = vi.spyOn(f.controller, 'refresh').mockImplementationOnce(async () => {
      entered.resolve(undefined);
      await release.promise;
    });
    const intervals = vi.spyOn(globalThis, 'setInterval');
    const startup = f.controller.start();
    try {
      await entered.promise;
      if (stop) f.controller.stop();
      release.resolve(undefined);
      await startup;
      const pollCalls = intervals.mock.calls.filter(([, delay]) => delay === 30_000);
      expect(pollCalls).toHaveLength(stop ? 0 : 1);
    } finally {
      release.resolve(undefined);
      await startup;
      f.controller.stop();
      intervals.mockRestore();
      refresh.mockRestore();
    }
  });

  it.each([undefined, 'https://another-service.example'])(
    'refuses saved credentials without the same confirmed origin (%s)',
    async (resource) => {
      const f = await setup();
      f.secrets.set('grant-1', f.token());
      await f.store.mutate((local) => {
        local.resource = resource;
        local.currentGrantId = 'grant-1';
        local.connections['grant-1'] = { accountId: '1', revision: 1 };
      });
      await expect(f.controller.start()).rejects.toThrow('service origin');
      expect(f.credentials.read).not.toHaveBeenCalled();
      expect(f.client.status).not.toHaveBeenCalled();
      expect(f.client.refresh).not.toHaveBeenCalled();
      expect(f.secrets.get('grant-1')).toEqual(f.token());
    }
  );

  it('restores the selected account while another account withdrawal remains pending', async () => {
    const f = await setup();
    f.secrets.set('grant-2', f.token('2', 'grant-2'));
    await f.store.mutate((local) => {
      local.connections['grant-1'] = { accountId: '1', revision: 1, revocationPending: true };
      local.connections['grant-2'] = { accountId: '2', revision: 1 };
      local.currentGrantId = 'grant-2';
    });
    f.client.status.mockResolvedValue(status('2', 'grant-2'));
    await f.controller.start();
    expect(f.publish.mock.calls[0]?.[0]).toMatchObject({
      phase: 'connected',
      accountId: '2',
    });
    expect(f.controller.snapshot()).toMatchObject({ phase: 'connected', accountId: '2' });
  });

  it('owns one browser attempt and publishes only sanitized account/status data', async () => {
    const f = await setup();
    await f.controller.start();
    await Promise.all([f.controller.signIn(), f.controller.signIn()]);
    expect(f.client.begin).toHaveBeenCalledTimes(1);
    const begin = vi.mocked(f.client.begin).mock.calls[0] as unknown as [
      { state: string; codeChallenge: string },
    ];
    expect(begin[0].state.length).toBeGreaterThan(32);
    expect(begin[0].codeChallenge).toMatch(/^[A-Za-z0-9_-]{43}$/);
    f.callbacks[0].resolve('synthetic-code');
    await vi.waitFor(() => expect(f.controller.snapshot().phase).toBe('connected'));
    expect((await f.store.read()).currentGrantId).toBe('grant-1');
    expect(JSON.stringify(f.publish.mock.calls)).not.toContain('fixture-access');
    expect(JSON.stringify(f.publish.mock.calls)).not.toContain('fixture-refresh');
    expect(f.controller.snapshot().models).toEqual([]);
  });

  it('projects only public subscription and allowance fields from status', async () => {
    const f = await setup();
    const expected = status();
    const remote = {
      ...expected,
      subscription: { ...expected.subscription!, credential: 'TEST-private-subscription' },
      windows: expected.windows.map((window) => ({ ...window, credential: 'TEST-private-window' })),
    };
    f.client.status.mockResolvedValue(remote);
    await f.connect();
    expect(f.controller.snapshot().status).toEqual({
      observedAt: expected.observedAt,
      available: expected.available,
      reason: expected.reason,
      subscription: expected.subscription,
      windows: expected.windows,
      freshness: expected.freshness,
    });
    expect(JSON.stringify(f.publish.mock.calls)).not.toContain('TEST-private');
  });

  it.each([false, true])(
    'clears retained revoked grants in one retriable vault pass (retry=%s)',
    async (retry) => {
      const f = await setup();
      const revoked = Array.from({ length: 100 }, (_, index) => `revoked-${index}`);
      await f.store.mutate((local) => {
        for (const grantId of revoked) {
          local.connections[grantId] = { accountId: '2', revision: 1, revoked: true };
          f.secrets.set(grantId, f.token('2', grantId));
        }
      });
      if (retry)
        vi.mocked(f.credentials.clearMany).mockRejectedValueOnce(
          new Error('Synthetic vault failure')
        );
      await f.connect();
      expect(f.credentials.clearMany).toHaveBeenCalledExactlyOnceWith(revoked);
      if (retry) {
        expect(revoked.every((grantId) => f.secrets.has(grantId))).toBe(true);
        await f.controller.refresh();
        expect(f.credentials.clearMany).toHaveBeenCalledTimes(2);
      }
      expect(revoked.some((grantId) => f.secrets.has(grantId))).toBe(false);
      expect(f.secrets.get('grant-1')).toEqual(f.token());
      expect(f.credentials.clear).not.toHaveBeenCalled();
      expect(
        vi.mocked(f.credentials.read).mock.calls.every(([grantId]) => grantId === 'grant-1')
      ).toBe(true);
      expect(f.client.revoke).not.toHaveBeenCalled();
      expect(f.controller.snapshot().phase).toBe('connected');
      expect(
        Object.values((await f.store.read()).connections).filter((entry) => entry.revoked)
      ).toHaveLength(100);
    }
  );

  it('starts a new sign-in after canceling a pending secure-storage preflight', async () => {
    const f = await setup();
    await f.controller.start();
    const preflight = deferred<boolean>();
    vi.mocked(f.credentials.available).mockReturnValueOnce(preflight.promise);
    const canceled = f.controller.signIn();
    await f.controller.cancelSignIn();
    const begin = deferred<Awaited<ReturnType<typeof f.client.begin>>>();
    f.client.begin.mockReturnValueOnce(begin.promise);
    const successor = f.controller.signIn();
    try {
      await vi.waitFor(() => expect(f.client.begin).toHaveBeenCalledTimes(1));
      preflight.resolve(false);
      await canceled;
      expect(f.controller.snapshot()).toMatchObject({ phase: 'authorizing', message: null });
      expect(f.controller.signIn()).toBe(successor);
      expect(f.client.begin).toHaveBeenCalledTimes(1);
    } finally {
      preflight.resolve(false);
      begin.resolve({
        attemptId: 'successor',
        authorizationUrl: 'https://gettok.example/native/authorize?request=successor',
        expiresAt: '2100-01-01T00:00:00Z',
      });
      await Promise.all([canceled, successor]);
      await f.controller.cancelSignIn();
      for (const callback of f.callbacks) callback.reject(new Error('synthetic cancel'));
    }
  });

  it('clears an enrollment intent when its durable write reports a post-rename sync failure before exchange', async () => {
    const f = await setup();
    await f.connect();
    const completed = observeCallbackCompletion(f);
    const mutate = f.store.mutate.bind(f.store);
    vi.spyOn(f.store, 'mutate').mockImplementationOnce(async (change, options) => {
      await mutate(change, options);
      throw new Error('synthetic directory sync failure after enrollment publication');
    });

    await f.controller.signIn();
    f.callbacks[0].resolve('synthetic-code');
    await vi.waitFor(() => expect(completed).toHaveLength(1));
    await Promise.all(completed);

    expect(f.client.exchange).not.toHaveBeenCalled();
    expect((await f.store.read()).enrollment).toBeUndefined();
    expect((await f.store.read()).currentGrantId).toBe('grant-1');
    expect(f.controller.snapshot()).toMatchObject({ phase: 'connected', accountId: '1' });
  });

  it('does not carry a previous grant refusal onto another account selected during sign-in', async () => {
    const f = await setup();
    f.client.refresh.mockRejectedValueOnce(new Error('synthetic account-one refresh failure'));
    await f.connect({ ...f.token(), expiresAt: '2026-12-05T00:00:00Z' });
    expect(f.controller.snapshot().phase).toBe('reauth_required');

    await f.controller.signIn();
    const next = f.token('2', 'grant-2');
    f.secrets.set('grant-2', next);
    await f.store.mutate((local) => {
      local.connections['grant-2'] = { accountId: '2', revision: 1 };
      local.currentGrantId = 'grant-2';
    });

    await f.controller.cancelSignIn();
    f.callbacks[0].reject(new Error('synthetic canceled browser callback'));
    await vi.waitFor(() =>
      expect(f.controller.snapshot()).toMatchObject({ phase: 'connected', accountId: '2' })
    );
  });

  it.each([false, true])(
    'retains subscription status only for the same restored account (peer switch: %s)',
    async (peerSwitch) => {
      const f = await setup();
      await f.connect();
      const prior = f.controller.snapshot();
      expect(prior.status?.subscription?.planName).toBe('Synthetic plan');
      const completed = observeCallbackCompletion(f);
      await f.controller.signIn();
      try {
        if (peerSwitch) {
          f.secrets.set('grant-2', f.token('2', 'grant-2'));
          await f.store.mutate((local) => {
            local.connections['grant-2'] = { accountId: '2', revision: 1 };
            local.currentGrantId = 'grant-2';
          });
        }
        await f.controller.cancelSignIn();
        expect(f.controller.snapshot()).toMatchObject(
          peerSwitch
            ? { phase: 'connected', accountId: '2', status: null, models: [], stale: true }
            : { phase: 'connected', accountId: '1', status: prior.status, models: prior.models }
        );
      } finally {
        if (peerSwitch) f.client.status.mockResolvedValue(status('2', 'grant-2'));
        f.callbacks[0].reject(new Error('synthetic canceled browser callback'));
        await Promise.all(completed);
      }
      expect(f.client.exchange).not.toHaveBeenCalled();
    }
  );

  it.each([1, 2, 3])(
    'does not exchange a callback after %s cancellations of the durable enrollment intent',
    async (cancellations) => {
      const f = await setup();
      await f.connect();
      const completed = observeCallbackCompletion(f);
      const persisted = deferred<void>();
      const release = deferred<void>();
      const mutate = f.store.mutate.bind(f.store);
      let paused = false;
      vi.spyOn(f.store, 'mutate').mockImplementation(async (change, options) => {
        const result = await mutate(change, options);
        if (!paused && (await f.store.read()).enrollment?.phase === 'exchanging') {
          paused = true;
          persisted.resolve();
          await release.promise;
        }
        return result;
      });
      await f.controller.signIn();
      f.callbacks[0].resolve('synthetic-cancel-after-enrollment');
      await persisted.promise;
      try {
        for (let index = 0; index < cancellations; index += 1) await f.controller.cancelSignIn();
        expect(f.controller.snapshot().phase).toBe('reauth_required');
      } finally {
        release.resolve();
        await Promise.all(completed);
      }
      expect(f.client.exchange).not.toHaveBeenCalled();
      expect((await f.store.read()).enrollment).toBeUndefined();
      await vi.waitFor(() =>
        expect(f.controller.snapshot()).toMatchObject({ phase: 'connected', accountId: '1' })
      );
    }
  );

  it('does not let another cancellation revive an enrollment rollback superseded by disconnect', async () => {
    const f = await setup();
    await f.connect();
    const completed = observeCallbackCompletion(f);
    const persisted = deferred<void>();
    const releaseIntent = deferred<void>();
    const readingRollback = deferred<void>();
    const releaseRollback = deferred<void>();
    const mutate = f.store.mutate.bind(f.store);
    const read = f.store.read.bind(f.store);
    let pausedIntent = false;
    let captureRollback = false;
    let pausedRollback = false;
    vi.spyOn(f.store, 'mutate').mockImplementation(async (change, options) => {
      const result = await mutate(change, options);
      if (!pausedIntent && (await read()).enrollment?.phase === 'exchanging') {
        pausedIntent = true;
        persisted.resolve();
        await releaseIntent.promise;
      }
      return result;
    });
    vi.spyOn(f.store, 'read').mockImplementation(async () => {
      const local = await read();
      if (captureRollback && !pausedRollback && !local.enrollment) {
        pausedRollback = true;
        readingRollback.resolve();
        await releaseRollback.promise;
      }
      return local;
    });
    await f.controller.signIn();
    f.callbacks[0].resolve('synthetic-canceled-enrollment');
    try {
      await persisted.promise;
      await f.controller.cancelSignIn();
      captureRollback = true;
      releaseIntent.resolve();
      await readingRollback.promise;
      await f.controller.disconnect('1');
      await f.controller.cancelSignIn();
      expect(f.controller.snapshot().phase).toBe('disconnected');
      f.publish.mockClear();
    } finally {
      releaseIntent.resolve();
      releaseRollback.resolve();
      await Promise.all(completed);
    }
    await f.controller.refresh();
    expect(f.client.exchange).not.toHaveBeenCalled();
    expect((await f.store.read()).currentGrantId).toBeUndefined();
    expect(f.controller.snapshot().phase).toBe('disconnected');
    expect(f.publish.mock.calls.some(([snapshot]) => snapshot.phase === 'connected')).toBe(false);
  });

  it.each(['cancel', 'sync-failure'] as const)(
    'preserves the earlier unknown enrollment when recovery does not exchange (%s)',
    async (outcome) => {
      const f = await setup();
      const previous = {
        attemptId: 'previous-unknown',
        previousGrantId: 'grant-1',
        previousRevision: 1,
        phase: 'unknown' as const,
      };
      f.secrets.set('grant-1', f.token());
      await f.store.mutate((local) => {
        local.currentGrantId = 'grant-1';
        local.connections['grant-1'] = { accountId: '1', revision: 1 };
        local.enrollment = previous;
      });
      await f.controller.start();
      const completed = observeCallbackCompletion(f);
      const persisted = deferred<void>();
      const release = deferred<void>();
      const mutate = f.store.mutate.bind(f.store);
      let paused = false;
      vi.spyOn(f.store, 'mutate').mockImplementation(async (change, options) => {
        const result = await mutate(change, options);
        if (!paused && (await f.store.read()).enrollment?.phase === 'exchanging') {
          paused = true;
          persisted.resolve();
          await release.promise;
          if (outcome === 'sync-failure') throw new Error('synthetic post-rename failure');
        }
        return result;
      });
      await f.controller.signIn();
      f.callbacks[0].resolve('synthetic-unused-recovery-code');
      try {
        await persisted.promise;
        if (outcome === 'cancel') await f.controller.cancelSignIn();
      } finally {
        release.resolve();
        await Promise.all(completed);
      }
      expect(f.client.exchange).not.toHaveBeenCalled();
      expect((await f.store.read()).enrollment).toEqual(previous);
      expect((await f.store.read()).currentGrantId).toBe('grant-1');
      await f.controller.refresh();
      expect(f.controller.snapshot().phase).toBe('reauth_required');
      await expect(f.controller.current()).rejects.toThrow('Sign in');
    }
  );

  it('holds managed access after restart with an unknown enrollment and former grant cleanup', async () => {
    const f = await setup();
    f.secrets.set('grant-1', f.token());
    f.secrets.set('grant-2', f.token('2', 'grant-2'));
    await f.store.mutate((local) => {
      local.currentGrantId = 'grant-1';
      local.connections['grant-1'] = { accountId: '1', revision: 1 };
      local.connections['grant-2'] = { accountId: '2', revision: 1, revocationPending: true };
      local.enrollment = { previousGrantId: 'grant-1', phase: 'exchanging' };
    });
    f.client.revoke.mockRejectedValue(new Error('synthetic cleanup unavailable'));
    await f.controller.start();
    expect((await f.store.read()).enrollment?.phase).toBe('unknown');
    expect(f.controller.snapshot().phase).toBe('reauth_required');
    await expect(f.controller.current()).rejects.toThrow('Sign in');
    expect(f.client.status).not.toHaveBeenCalled();
    expect(f.client.models).not.toHaveBeenCalled();
  });

  it('does not let periodic refresh dismiss an active browser authorization', async () => {
    const f = await setup();
    await f.controller.start();
    await f.controller.signIn();
    await f.controller.refresh();
    expect(f.controller.snapshot().phase).toBe('authorizing');
    await f.controller.cancelSignIn();
    f.callbacks[0].reject(new Error('cancelled fixture'));
  });

  it('restores the prior connection when repeated cancellation overlaps its pending read', async () => {
    const f = await setup();
    await f.connect();
    const completed = observeCallbackCompletion(f);
    await f.controller.signIn();
    const entered = deferred<void>();
    const release = deferred<void>();
    const read = f.store.read.bind(f.store);
    vi.spyOn(f.store, 'read').mockImplementationOnce(async () => {
      const local = await read();
      entered.resolve();
      await release.promise;
      return local;
    });
    const first = f.controller.cancelSignIn();
    await entered.promise;
    const second = f.controller.cancelSignIn();
    try {
      // The aborted worker can settle before Cancel's original restoration read.
      f.callbacks[0].resolve('synthetic-late-approval');
      await Promise.all(completed);
    } finally {
      release.resolve();
      await Promise.all([first, second]);
    }
    expect(f.controller.snapshot()).toMatchObject({ phase: 'connected', accountId: '1' });
    expect((await f.store.read()).currentGrantId).toBe('grant-1');
    expect(f.client.exchange).not.toHaveBeenCalled();
    expect(f.client.revoke).not.toHaveBeenCalled();
  });

  it.each([
    [1, 2],
    [2, 1],
  ])(
    'refuses a still-valid token when its revision differs from durable custody (%s, %s)',
    async (receiptRevision, credentialRevision) => {
      const f = await setup();
      await f.connect();
      await f.store.mutate((local) => {
        local.connections['grant-1'].revision = receiptRevision;
      });
      const token = f.token();
      f.secrets.set('grant-1', {
        ...token,
        connection: { ...token.connection, revision: credentialRevision },
      });

      await expect(f.controller.token('grant-1')).rejects.toThrow('Sign in again');
      expect(f.client.refresh).not.toHaveBeenCalled();

      const confirmed = {
        ...token,
        connection: { ...token.connection, revision: receiptRevision },
      };
      f.secrets.set('grant-1', confirmed);
      await expect(f.controller.token('grant-1')).resolves.toEqual(confirmed);
      expect(f.client.refresh).not.toHaveBeenCalled();
    }
  );

  it('retries a queued credential read failure without consuming a refresh token', async () => {
    const f = await setup();
    await f.connect();
    const expired = { ...f.token(), expiresAt: '2026-12-05T00:00:00Z' };
    f.secrets.set('grant-1', expired);
    vi.mocked(f.credentials.read)
      .mockResolvedValueOnce(expired)
      .mockRejectedValueOnce(new Error('synthetic queued secure read failed'));
    await expect(f.controller.token('grant-1')).rejects.toThrow('refresh could not start');
    expect(f.client.refresh).not.toHaveBeenCalled();
    expect((await f.store.read()).connections['grant-1'].refreshUnknown).toBeUndefined();
    expect(f.controller.snapshot().phase).toBe('connected');
    const refreshed = await f.controller.token('grant-1');
    expect(refreshed).toEqual(f.token());
    expect(f.client.refresh).toHaveBeenCalledTimes(1);
    expect((await f.store.read()).connections['grant-1'].refreshUnknown).toBeUndefined();
  });

  it('does not dispatch a consumed refresh token after an equal-revision custody change', async () => {
    const f = await setup();
    await f.connect();
    const expired = { ...f.token(), expiresAt: '2026-12-05T00:00:00Z' };
    const rotated = {
      ...f.token(),
      accessToken: 'fixture-rotated-access',
      refreshToken: 'fixture-rotated-refresh',
    };
    f.secrets.set('grant-1', expired);
    vi.mocked(f.credentials.read)
      .mockResolvedValueOnce(expired)
      .mockImplementationOnce(async () => {
        // Another owner completed rotation after this credential was read,
        // without changing the durable grant revision.
        f.secrets.set('grant-1', rotated);
        return expired;
      });

    await expect(f.controller.token('grant-1')).rejects.toThrow('refresh could not start');
    expect(f.client.refresh).not.toHaveBeenCalled();
    expect((await f.store.read()).connections['grant-1']).toEqual({
      accountId: '1',
      revision: 1,
    });
    expect(f.secrets.get('grant-1')).toEqual(rotated);
    await expect(f.controller.token('grant-1')).resolves.toEqual(rotated);
    expect(f.client.refresh).not.toHaveBeenCalled();
  });

  it('rolls back a published refresh intent when directory sync fails before dispatch', async () => {
    const f = await setup();
    await f.connect();
    const expired = { ...f.token(), expiresAt: '2026-12-05T00:00:00Z' };
    f.secrets.set('grant-1', expired);
    const mutate = f.store.mutate.bind(f.store);
    vi.spyOn(f.store, 'mutate').mockImplementationOnce(async (change, options) => {
      await mutate(change, options);
      throw new Error('synthetic directory sync failure after publication');
    });
    await expect(f.controller.token('grant-1')).rejects.toThrow('refresh could not start');
    expect(f.client.refresh).not.toHaveBeenCalled();
    expect((await f.store.read()).connections['grant-1'].refreshUnknown).toBeUndefined();
    expect(await f.controller.token('grant-1')).toEqual(f.token());
    expect(f.client.refresh).toHaveBeenCalledTimes(1);
  });

  it('retries after a rollback reports a post-rename sync error but the clean receipt is durable', async () => {
    const f = await setup();
    await f.connect();
    const expired = { ...f.token(), expiresAt: '2026-12-05T00:00:00Z' };
    f.secrets.set('grant-1', expired);
    const mutate = f.store.mutate.bind(f.store);
    let writes = 0;
    vi.spyOn(f.store, 'mutate').mockImplementation(async (change, options) => {
      await mutate(change, options);
      writes++;
      if (writes <= 2) throw new Error('synthetic directory sync failure after rename');
    });

    await expect(f.controller.token('grant-1')).rejects.toThrow('refresh could not start');
    expect(writes).toBe(2);
    expect(f.client.refresh).not.toHaveBeenCalled();
    expect((await f.store.read()).connections['grant-1']).toMatchObject({
      accountId: '1',
      revision: 1,
    });
    expect((await f.store.read()).connections['grant-1'].refreshUnknown).toBeUndefined();
    expect(f.controller.snapshot().phase).toBe('connected');

    await expect(f.controller.token('grant-1')).resolves.toEqual(f.token());
    expect(f.client.refresh).toHaveBeenCalledOnce();
  });

  it('does not roll back another owner refresh intent after a pre-rename write failure', async () => {
    const f = await setup();
    await f.connect();
    const expired = { ...f.token(), expiresAt: '2026-12-05T00:00:00Z' };
    f.secrets.set('grant-1', expired);
    const mutate = f.store.mutate.bind(f.store);
    vi.spyOn(f.store, 'mutate').mockImplementationOnce(async (change) => {
      // The mutator ran, but its write never published. Another owner acquired
      // the store and published its own intent before the first rollback.
      await change(await f.store.read());
      await mutate((stored) => {
        stored.connections['grant-1'].refreshUnknown = true;
        stored.connections['grant-1'].refreshAttemptId = 'foreign-refresh';
      });
      throw new Error('synthetic pre-rename failure');
    });
    await expect(f.controller.token('grant-1')).rejects.toThrow('refresh could not start');
    expect(f.client.refresh).not.toHaveBeenCalled();
    expect((await f.store.read()).connections['grant-1']).toMatchObject({
      refreshUnknown: true,
      refreshAttemptId: 'foreign-refresh',
      revision: 1,
    });
  });

  it('completes local withdrawal when secure saving fails after reissuing the selected grant', async () => {
    const f = await setup();
    await f.connect();
    await f.store.mutate((stored) => {
      stored.recipients['binding-1'] = {
        bindingId: 'binding-1',
        operationId: 'operation-1',
        expectedRevision: 0,
        accountId: '1',
        grantId: 'grant-1',
        request: {
          teamName: 'alpha',
          memberName: 'lead',
          modelId: 'fixture-model',
          groupId: '1',
          subscriptionId: '10',
          runtimeId: 'opencode',
        },
        phase: 'bound',
        revision: 1,
      };
    });
    const reissued = f.token();
    reissued.connection.revision = 2;
    f.client.exchange.mockResolvedValueOnce(reissued);
    vi.mocked(f.credentials.save).mockRejectedValueOnce(new Error('synthetic keychain failure'));
    await f.controller.signIn();
    f.callbacks[0].resolve('synthetic-code');
    await vi.waitFor(() => expect(f.client.revoke).toHaveBeenCalledWith('fixture-access-grant-1'));
    expect(f.credentials.save).toHaveBeenCalledWith(reissued);
    await vi.waitFor(async () => {
      const local = await f.store.read();
      expect(local.connections['grant-1']).toMatchObject({
        revision: 2,
        revoked: true,
        revocationPending: false,
      });
      expect(local.currentGrantId).toBeUndefined();
      expect(local.recipients['binding-1'].phase).toBe('revoked');
      expect(local.enrollment).toBeUndefined();
    });
    expect(f.secrets.has('grant-1')).toBe(false);
  });

  it('accepts exact durable custody when secure save reports a post-rename failure', async () => {
    const f = await setup();
    await f.controller.start();
    const completed = observeCallbackCompletion(f);
    const issued = {
      ...f.token(),
      accessToken: 'fixture-access-post-rename',
      refreshToken: 'fixture-refresh-post-rename',
    };
    f.client.exchange.mockResolvedValueOnce(issued);
    vi.mocked(f.credentials.save).mockImplementationOnce(async (value) => {
      f.secrets.set(value.connection.grantId, structuredClone(value));
      throw new Error('synthetic directory sync failure after vault rename');
    });

    await f.controller.signIn();
    f.callbacks[0].resolve('synthetic-code');
    await Promise.all(completed);

    expect(f.client.revoke).not.toHaveBeenCalled();
    expect(f.secrets.get('grant-1')).toEqual(issued);
    const local = await f.store.read();
    expect(local.enrollment).toBeUndefined();
    expect(local).toMatchObject({
      currentGrantId: 'grant-1',
      connections: { 'grant-1': { accountId: '1', revision: 1 } },
    });
    expect(f.controller.snapshot()).toMatchObject({ phase: 'connected', accountId: '1' });
  });

  it.each([true, false])(
    'attempts withdrawal after both secure save and pending receipt fail (confirmed=%s)',
    async (confirmed) => {
      const f = await setup();
      await f.controller.start();
      const completed = observeCallbackCompletion(f);
      vi.mocked(f.credentials.save).mockImplementationOnce(async () => {
        vi.spyOn(f.store, 'mutate').mockRejectedValueOnce(new Error('synthetic receipt failure'));
        throw new Error('synthetic keychain failure');
      });
      if (!confirmed) f.client.revoke.mockRejectedValueOnce(new Error('synthetic transport loss'));
      await f.controller.signIn();
      f.callbacks[0].resolve('synthetic-code');
      await Promise.all(completed);
      expect(f.client.revoke).toHaveBeenCalledExactlyOnceWith('fixture-access-grant-1');
      const local = await f.store.read();
      expect(local.currentGrantId).toBeUndefined();
      expect(f.secrets.has('grant-1')).toBe(false);
      if (confirmed) {
        expect(local.connections['grant-1']).toMatchObject({
          accountId: '1',
          revision: 1,
          revoked: true,
          revocationPending: false,
        });
        expect(local.enrollment).toBeUndefined();
      } else {
        expect(local.connections['grant-1']).toBeUndefined();
        expect(local.enrollment?.phase).toBe('unknown');
        await expect(f.controller.current()).rejects.toThrow('Sign in');
      }
    }
  );

  it('retains secure custody for withdrawal after one failed save and an uncertain revoke', async () => {
    const f = await setup();
    await f.controller.start();
    const completed = observeCallbackCompletion(f);
    vi.mocked(f.credentials.save).mockRejectedValueOnce(new Error('synthetic keychain failure'));
    f.client.revoke.mockRejectedValueOnce(new Error('synthetic transport loss'));
    await f.controller.signIn();
    f.callbacks[0].resolve('synthetic-code');
    await Promise.all(completed);

    expect(f.credentials.save).toHaveBeenCalledTimes(2);
    expect(f.secrets.get('grant-1')).toEqual(f.token());
    expect((await f.store.read()).connections['grant-1']).toMatchObject({
      accountId: '1',
      revision: 1,
      revocationPending: true,
    });
    expect((await f.store.read()).enrollment).toMatchObject({
      issuedGrantId: 'grant-1',
      phase: 'unknown',
    });
    expect(f.controller.snapshot().phase).toBe('reauth_required');

    await f.controller.refresh();
    expect(f.client.revoke).toHaveBeenCalledTimes(2);
    expect((await f.store.read()).connections['grant-1']).toMatchObject({
      revoked: true,
      revocationPending: false,
    });
    expect((await f.store.read()).enrollment).toBeUndefined();
    expect(f.secrets.has('grant-1')).toBe(false);
    expect(f.client.exchange).toHaveBeenCalledOnce();
    expect(f.controller.snapshot().phase).toBe('disconnected');
  });

  it('keeps missing withdrawal custody actionable across restart and recovers by same-account sign-in', async () => {
    const f = await setup();
    await f.controller.start();
    const completed = observeCallbackCompletion(f);
    const save = vi.mocked(f.credentials.save).getMockImplementation()!;
    vi.mocked(f.credentials.save).mockRejectedValue(new Error('synthetic unavailable keychain'));
    f.client.revoke.mockRejectedValue(new Error('synthetic transport loss'));
    await f.controller.signIn();
    f.callbacks[0].resolve('synthetic-code');
    await Promise.all(completed);
    const pending = await f.store.read();
    expect(f.credentials.save).toHaveBeenCalledTimes(2);
    expect(f.secrets.size).toBe(0);
    expect(pending.connections['grant-1']).toMatchObject({ revocationPending: true });
    expect(JSON.stringify(pending)).not.toContain('fixture-access');
    expect(JSON.stringify(pending)).not.toContain('fixture-refresh');

    f.client.revoke.mockResolvedValue({ revoked: true, cleanupPending: false });
    await f.controller.refresh();
    expect(f.client.revoke).toHaveBeenCalledOnce();
    expect(f.controller.snapshot().message).toContain('same Agent Teams AI account');
    expect(f.controller.snapshot().message).toContain('revoke this installation');
    expect(f.controller.snapshot().message).not.toContain('automatically');

    const restarted = f.createController();
    try {
      await restarted.start();
      await restarted.refresh();
      expect(restarted.snapshot().message).toContain('same Agent Teams AI account');
      expect((await f.store.read()).connections['grant-1'].revocationPending).toBe(true);
      expect(f.client.revoke).toHaveBeenCalledOnce();

      vi.mocked(f.credentials.save).mockImplementation(save);
      f.client.exchange.mockResolvedValue(f.token('1', 'grant-recovery'));
      await restarted.signIn();
      f.callbacks[1].resolve('synthetic-same-account-recovery');
      await vi.waitFor(async () => {
        const recovered = await f.store.read();
        expect(recovered.connections['grant-1'].revoked).toBe(true);
        expect(recovered.connections['grant-recovery']?.revoked).toBe(true);
        expect(recovered.enrollment).toBeUndefined();
        expect(restarted.snapshot().phase).toBe('disconnected');
      });
      expect(f.client.revoke).toHaveBeenCalledWith('fixture-access-grant-recovery');
      expect(f.client.exchange).toHaveBeenCalledTimes(2);
    } finally {
      restarted.stop();
    }
  });

  it.each(['missing', 'older-revision'] as const)(
    'does not promise automatic withdrawal with %s custody beside a healthy selected account',
    async (custody) => {
      const f = await setup();
      await f.store.mutate((local) => {
        local.connections['grant-1'] = { accountId: '1', revision: 2, revocationPending: true };
      });
      if (custody === 'older-revision') f.secrets.set('grant-1', f.token());
      f.client.status.mockResolvedValue(status('2', 'grant-2'));
      await f.connect(f.token('2', 'grant-2'));
      await f.controller.refresh();
      expect(f.controller.snapshot()).toMatchObject({ phase: 'connected', accountId: '2' });
      expect(f.controller.snapshot().message).toContain('same Agent Teams AI account');
      expect(f.controller.snapshot().message).not.toContain('automatically');
      expect((await f.store.read()).connections['grant-1'].revocationPending).toBe(true);
      expect(f.client.revoke).not.toHaveBeenCalled();
    }
  );

  it('retains uncertainty across restart and never retries a consumed refresh token', async () => {
    const f = await setup();
    const expired = { ...f.token(), expiresAt: '2026-12-05T00:00:00Z' };
    f.client.refresh.mockRejectedValueOnce(new Error('synthetic transport loss'));
    await f.connect(expired);
    expect(f.controller.snapshot().phase).toBe('reauth_required');
    expect((await f.store.read()).connections['grant-1'].refreshUnknown).toBe(true);
    await Promise.all([f.controller.refresh(), f.controller.refresh()]);
    await expect(f.controller.token('grant-1')).rejects.toThrow('sign-in');
    expect(f.client.refresh).toHaveBeenCalledTimes(1);
    expect(f.secrets.get('grant-1')?.refreshToken).toBe(expired.refreshToken);
  });

  it('persists refresh uncertainty before dispatch so a restart cannot replay an unresolved rotation', async () => {
    const f = await setup();
    await f.connect();
    f.secrets.set('grant-1', { ...f.token(), expiresAt: '2026-12-05T00:00:00Z' });
    const response = deferred<NativeTokenResult>();
    f.client.refresh.mockReturnValueOnce(response.promise);
    const interrupted = f.controller.token('grant-1');
    void interrupted.catch(() => undefined);
    await vi.waitFor(() => expect(f.client.refresh).toHaveBeenCalledTimes(1));
    expect((await f.store.read()).connections['grant-1'].refreshUnknown).toBe(true);
    f.controller.stop();
    const restarted = f.createController();
    try {
      await restarted.start();
      expect(restarted.snapshot().phase).toBe('reauth_required');
      await expect(restarted.token('grant-1')).rejects.toThrow('sign-in');
      expect(f.client.refresh).toHaveBeenCalledTimes(1);
    } finally {
      restarted.stop();
      response.reject(new Error('simulated process loss before rotated custody'));
      await expect(interrupted).rejects.toThrow('sign-in');
    }
  });

  it.each([false, true])(
    'recovers after another Desktop owner confirms rotated custody (cold observer=%s)',
    async (coldObserver) => {
      const f = await setup();
      await f.connect();
      const observer = f.createController();
      const response = deferred<NativeTokenResult>();
      const old = { ...f.token(), expiresAt: '2026-12-05T00:00:00Z' };
      const rotated = { ...f.token(), accessToken: 'fixture-rotated-access' };
      rotated.connection.revision = 2;
      if (!coldObserver) await observer.start();
      f.secrets.set('grant-1', old);
      f.client.refresh.mockReturnValueOnce(response.promise);
      const rotation = f.controller.token('grant-1');
      void rotation.catch(() => undefined);
      try {
        await vi.waitFor(() => expect(f.client.refresh).toHaveBeenCalledTimes(1));
        if (coldObserver) await observer.start();
        else await observer.refresh();
        expect(observer.snapshot().phase).toBe('reauth_required');
        await expect(observer.current()).rejects.toThrow('Sign in');
        expect(f.client.refresh).toHaveBeenCalledTimes(1);
        response.resolve(rotated);
        await expect(rotation).resolves.toEqual(rotated);
        expect((await f.store.read()).connections['grant-1'].refreshUnknown).toBeUndefined();
        // A cleared intent alone does not prove credential custody.
        f.secrets.set('grant-1', old);
        await observer.refresh();
        expect(observer.snapshot().phase).toBe('reauth_required');
        f.secrets.set('grant-1', rotated);
        await observer.refresh();
        expect(observer.snapshot()).toMatchObject({
          phase: 'connected',
          accountId: '1',
          stale: false,
        });
        expect(f.client.status).toHaveBeenLastCalledWith(rotated.accessToken);
        await expect(observer.current()).resolves.toMatchObject({
          token: rotated,
          grantId: 'grant-1',
        });
        expect(f.client.refresh).toHaveBeenCalledTimes(1);
      } finally {
        response.resolve(rotated);
        await rotation.catch(() => undefined);
        observer.stop();
      }
    }
  );

  it('shares an in-process refresh and clears its durable uncertainty only after saving rotated custody', async () => {
    const f = await setup();
    await f.connect();
    f.secrets.set('grant-1', { ...f.token(), expiresAt: '2026-12-05T00:00:00Z' });
    const response = deferred<NativeTokenResult>();
    f.client.refresh.mockReturnValueOnce(response.promise);
    const first = f.controller.token('grant-1');
    await vi.waitFor(() => expect(f.client.refresh).toHaveBeenCalledTimes(1));
    const second = f.controller.token('grant-1');
    const rotated = { ...f.token(), refreshToken: 'fixture-rotated-refresh' };
    response.resolve(rotated);
    expect(await first).toEqual(rotated);
    expect(await second).toEqual(rotated);
    expect(f.client.refresh).toHaveBeenCalledTimes(1);
    expect(f.secrets.get('grant-1')).toEqual(rotated);
    expect((await f.store.read()).connections['grant-1'].refreshUnknown).toBeUndefined();
  });

  it('recognizes same-revision refresh custody committed before a directory-sync error', async () => {
    const f = await setup();
    await f.connect();
    f.secrets.set('grant-1', { ...f.token(), expiresAt: '2026-12-05T00:00:00Z' });
    const rotated = {
      ...f.token(),
      accessToken: 'fixture-access-same-revision-rotated',
      refreshToken: 'fixture-refresh-same-revision-rotated',
      connection: { ...f.token().connection, revision: 1 },
    };
    f.client.refresh.mockResolvedValueOnce(rotated);
    const mutate = f.store.mutate.bind(f.store);
    let writes = 0;
    vi.spyOn(f.store, 'mutate').mockImplementation(async (change, options) => {
      writes += 1;
      const result = await mutate(change, options);
      if (writes === 2) throw new Error('synthetic directory sync failure after receipt rename');
      return result;
    });

    await expect(f.controller.token('grant-1')).resolves.toEqual(rotated);
    expect(f.secrets.get('grant-1')).toEqual(rotated);
    const receipt = (await f.store.read()).connections['grant-1'];
    expect(receipt.revision).toBe(1);
    expect(receipt.refreshUnknown).toBeUndefined();
    expect(receipt.refreshAttemptId).toBeUndefined();
    expect(f.controller.snapshot().phase).toBe('connected');
  });

  it('commits the returned rotated token when the first receipt publication fails', async () => {
    const f = await setup();
    const expired = { ...f.token(), expiresAt: '2026-12-05T00:00:00Z' };
    await f.connect();
    f.secrets.set('grant-1', expired);
    const rotated = {
      ...f.token(),
      refreshToken: 'fixture-rotated-after-receipt-failure',
      connection: { ...f.token().connection, revision: 2 },
    };
    f.client.refresh.mockResolvedValueOnce(rotated);
    const mutate = f.store.mutate.bind(f.store);
    let writes = 0;
    vi.spyOn(f.store, 'mutate').mockImplementation(async (change, options) => {
      writes += 1;
      if (writes === 2) throw new Error('synthetic pre-rename receipt write failure');
      return mutate(change, options);
    });

    await expect(f.controller.token('grant-1')).resolves.toEqual(rotated);
    expect(f.secrets.get('grant-1')).toEqual(rotated);
    const receipt = (await f.store.read()).connections['grant-1'];
    expect(receipt.revision).toBe(2);
    expect(receipt.refreshUnknown).toBeUndefined();
    expect(receipt.refreshAttemptId).toBeUndefined();
  });

  it.each([true, false])(
    'keeps rotated refresh custody after vault rename reports EIO (confirmed=%s)',
    async (confirmed) => {
      const f = await setup();
      await f.connect();
      const expired = { ...f.token(), expiresAt: '2026-12-05T00:00:00Z' };
      f.secrets.set('grant-1', expired);
      const rotated = {
        ...f.token(),
        accessToken: 'fixture-rotated-access',
        refreshToken: 'fixture-rotated-refresh',
        connection: { ...f.token().connection, revision: 2 },
      };
      f.client.refresh.mockResolvedValueOnce(rotated);
      vi.mocked(f.credentials.save).mockImplementationOnce(async (value) => {
        f.secrets.set(value.connection.grantId, structuredClone(value));
        if (!confirmed)
          vi.mocked(f.credentials.read).mockRejectedValue(new Error('vault confirmation EIO'));
        throw Object.assign(new Error('vault directory fsync after rename'), { code: 'EIO' });
      });
      if (confirmed) {
        await expect(f.controller.token('grant-1')).resolves.toEqual(rotated);
        await expect(f.controller.token('grant-1')).resolves.toEqual(rotated);
        expect((await f.store.read()).connections['grant-1']).toMatchObject({ revision: 2 });
        expect((await f.store.read()).connections['grant-1'].refreshUnknown).toBeUndefined();
      } else {
        await expect(f.controller.token('grant-1')).rejects.toThrow();
        await expect(f.controller.token('grant-1')).rejects.toThrow();
        expect((await f.store.read()).connections['grant-1']).toMatchObject({
          revision: 1,
          refreshUnknown: true,
        });
      }
      expect(f.secrets.get('grant-1')).toEqual(rotated);
      expect(f.client.refresh).toHaveBeenCalledExactlyOnceWith(expired.refreshToken);
      expect(f.credentials.save).toHaveBeenCalledExactlyOnceWith(rotated);
    }
  );

  it('lets a status read join a refresh still owned by this process', async () => {
    const f = await setup();
    await f.connect();
    f.secrets.set('grant-1', { ...f.token(), expiresAt: '2026-12-05T00:00:00Z' });
    const response = deferred<NativeTokenResult>();
    f.client.refresh.mockReturnValueOnce(response.promise);
    const rotation = f.controller.token('grant-1');
    await vi.waitFor(() => expect(f.client.refresh).toHaveBeenCalledTimes(1));
    const refresh = f.controller.refresh();
    try {
      await vi.waitFor(() => expect(f.controller.snapshot().refreshing).toBe(true));
      expect(f.controller.snapshot().phase).toBe('connected');
    } finally {
      response.resolve({ ...f.token(), refreshToken: 'fixture-rotated-refresh' });
    }
    await rotation;
    await refresh;
    expect(f.controller.snapshot()).toMatchObject({ phase: 'connected', stale: false });
    expect(f.client.status).toHaveBeenCalledTimes(2);
    expect(f.client.refresh).toHaveBeenCalledTimes(1);
  });

  it('does not disconnect a different account selected while the original request waits for the shared lock', async () => {
    const f = await setup();
    await f.connect();
    const entered = deferred<void>();
    const release = deferred<void>();
    const held = f.withCredentialLock(async () => {
      entered.resolve();
      await release.promise;
      f.secrets.set('grant-2', f.token('2', 'grant-2'));
      await f.store.mutate((stored) => {
        stored.connections['grant-2'] = { accountId: '2', revision: 1 };
        stored.currentGrantId = 'grant-2';
      });
    });
    await entered.promise;
    const disconnect = f.controller.disconnect('1');
    try {
      await vi.waitFor(async () => {
        expect((await f.store.read()).currentGrantId).toBe('grant-1');
      });
      release.resolve();
      await expect(disconnect).rejects.toThrow(
        'Agent Teams AI account changed before disconnect could commit.'
      );
    } finally {
      release.resolve();
      await held;
    }
    const local = await f.store.read();
    expect(local.currentGrantId).toBe('grant-2');
    expect(local.connections['grant-1'].revocationPending).not.toBe(true);
    expect(local.connections['grant-2'].revoked).not.toBe(true);
    expect(f.client.revoke).not.toHaveBeenCalled();
  });

  it('attempts a newly withdrawn account after joining an older revocation snapshot', async () => {
    const f = await setup();
    f.client.status.mockResolvedValue(status('2', 'grant-2'));
    await f.connect(f.token('2', 'grant-2'));
    f.secrets.set('grant-1', f.token());
    await f.store.mutate((local) => {
      local.connections['grant-1'] = { accountId: '1', revision: 1, revocationPending: true };
    });
    const entered = deferred<void>();
    const release = deferred<void>();
    f.client.revoke.mockImplementation(async (accessToken) => {
      if (accessToken === 'fixture-access-grant-1') {
        entered.resolve();
        await release.promise;
      }
      return { revoked: true, cleanupPending: false };
    });
    const refreshing = f.controller.refresh();
    await entered.promise;
    const withdrawing = f.controller.disconnect('2');
    try {
      await vi.waitFor(async () => {
        const local = await f.store.read();
        expect(local.currentGrantId).toBeUndefined();
        expect(local.connections['grant-2'].revocationPending).toBe(true);
      });
    } finally {
      release.resolve();
      await Promise.all([refreshing, withdrawing]);
    }
    expect(f.client.revoke.mock.calls.map(([token]) => token)).toEqual([
      'fixture-access-grant-1',
      'fixture-access-grant-2',
    ]);
    expect((await f.store.read()).connections['grant-2']).toMatchObject({
      revoked: true,
      revocationPending: false,
    });
    expect(f.controller.snapshot().phase).toBe('disconnected');
  });

  it('joins an in-flight withdrawal without an extra scan when disconnect adds no receipt', async () => {
    const f = await setup();
    f.secrets.set('grant-1', f.token());
    await f.store.mutate((local) => {
      local.connections['grant-1'] = { accountId: '1', revision: 1, revocationPending: true };
    });
    const entered = deferred<void>();
    const release = deferred<void>();
    f.client.revoke.mockImplementation(async () => {
      entered.resolve();
      await release.promise;
      throw new Error('synthetic lost revocation acknowledgement');
    });
    await f.controller.start();
    await entered.promise;
    f.publish.mockClear();
    const withdrawing = f.controller.disconnect('1');
    try {
      await vi.waitFor(() =>
        expect(f.publish).toHaveBeenCalledWith(
          expect.objectContaining({ phase: 'revocation_pending' })
        )
      );
    } finally {
      release.resolve();
      await withdrawing;
    }
    expect(f.client.revoke).toHaveBeenCalledTimes(1);
    expect((await f.store.read()).connections['grant-1'].revocationPending).toBe(true);
  });

  it('persists disconnect before remote work and retries a lost revoke acknowledgement', async () => {
    const f = await setup();
    await f.connect();
    f.client.revoke.mockRejectedValueOnce(new Error('ack lost'));
    await f.controller.disconnect('1');
    expect(f.controller.snapshot().phase).toBe('revocation_pending');
    expect((await f.store.read()).currentGrantId).toBeUndefined();
    expect((await f.store.read()).connections['grant-1'].revocationPending).toBe(true);
    await expect(f.controller.current()).rejects.toThrow('Sign in');
    await f.controller.refresh();
    expect(f.client.revoke).toHaveBeenCalledTimes(2);
    expect(f.client.revoke.mock.calls[0]).toEqual(f.client.revoke.mock.calls[1]);
    expect(f.controller.snapshot().phase).toBe('disconnected');
    expect(f.secrets.size).toBe(0);
  });

  it.each(['grant-1', 'grant-replacement'])(
    'recovers missing secure custody through same-account approval (%s) before finishing disconnect',
    async (returnedGrant) => {
      const f = await setup();
      await f.store.mutate((local) => {
        local.connections['grant-1'] = { accountId: '1', revision: 1, revocationPending: true };
      });
      await f.controller.start();
      expect(f.controller.snapshot().phase).toBe('revocation_pending');
      const recovered = f.token('1', returnedGrant);
      // Reissuing an existing grant increments its server-side revision.
      if (returnedGrant === 'grant-1') recovered.connection.revision = 2;
      f.client.exchange.mockResolvedValue(recovered);
      await f.controller.signIn();
      f.callbacks[0].resolve('synthetic-recovery-code');
      await vi.waitFor(() => expect(f.controller.snapshot().phase).toBe('disconnected'));
      const local = await f.store.read();
      expect(local.connections['grant-1']).toMatchObject({
        revoked: true,
        revocationPending: false,
      });
      expect(local.currentGrantId).toBeUndefined();
      expect(f.client.revoke).toHaveBeenCalledWith(`fixture-access-${returnedGrant}`);
      expect(f.secrets.size).toBe(0);
    }
  );

  it('selects a different approved account without treating it as recovery for the pending disconnect', async () => {
    const f = await setup();
    await f.store.mutate((local) => {
      local.connections['grant-1'] = { accountId: '1', revision: 1, revocationPending: true };
    });
    await f.controller.start();
    f.client.exchange.mockResolvedValue(f.token('2', 'approved-account-two'));
    await f.controller.signIn();
    f.callbacks[0].resolve('synthetic-code');
    await vi.waitFor(() =>
      expect(f.controller.snapshot()).toMatchObject({ phase: 'connected', accountId: '2' })
    );
    const local = await f.store.read();
    expect(local.currentGrantId).toBe('approved-account-two');
    expect(local.connections['grant-1']).toMatchObject({
      accountId: '1',
      revocationPending: true,
    });
    expect(local.connections['approved-account-two']).toMatchObject({
      accountId: '2',
      revocationPending: false,
    });
    expect(f.client.revoke).not.toHaveBeenCalledWith('fixture-access-approved-account-two');
  });

  it('does not let an older exchange overwrite a newer same-grant refresh', async () => {
    const f = await setup();
    await f.connect();
    const second = f.createController();
    const completed = observeCallbackCompletion(f);
    const older = {
      ...f.token(),
      accessToken: 'fixture-access-older',
      refreshToken: 'fixture-refresh-older',
      connection: { ...f.token().connection, revision: 2 },
    };
    const newer = {
      ...f.token(),
      accessToken: 'fixture-access-newer',
      refreshToken: 'fixture-refresh-newer',
      connection: { ...f.token().connection, revision: 3 },
    };
    const oldExchange = deferred<NativeTokenResult>();
    f.client.exchange.mockReturnValueOnce(oldExchange.promise);
    try {
      await f.controller.signIn();
      f.callbacks[0].resolve('older-code');
      await vi.waitFor(() => expect(f.client.exchange).toHaveBeenCalledTimes(1));
      f.secrets.set('grant-1', { ...f.token(), expiresAt: '2026-12-05T00:00:00Z' });
      f.client.refresh.mockResolvedValueOnce(newer);
      await expect(second.token('grant-1')).resolves.toEqual(newer);
      oldExchange.resolve(older);
      await Promise.all(completed);

      expect(f.secrets.get('grant-1')).toEqual(newer);
      expect((await f.store.read()).connections['grant-1']).toMatchObject({
        accountId: '1',
        revision: 3,
      });
      expect(f.controller.snapshot()).toMatchObject({ phase: 'connected', accountId: '1' });
      await expect(f.controller.current()).resolves.toMatchObject({
        token: newer,
        grantId: 'grant-1',
      });
    } finally {
      oldExchange.resolve(older);
      second.stop();
    }
  });

  it.each([false, true])(
    'keeps newer custody after an older refresh settles (failure: %s)',
    async (fails) => {
      const f = await setup();
      await f.connect();
      const expired = { ...f.token(), expiresAt: '2026-12-05T00:00:00Z' };
      f.secrets.set('grant-1', expired);
      const older = {
        ...f.token(),
        refreshToken: 'fixture-refresh-older',
        connection: { ...f.token().connection, revision: 2 },
      };
      const newer = {
        ...f.token(),
        refreshToken: 'fixture-refresh-newer',
        connection: { ...f.token().connection, revision: 3 },
      };
      const response = deferred<NativeTokenResult>();
      const second = f.createController();
      f.client.refresh.mockReturnValueOnce(response.promise);
      const refresh = f.controller.token('grant-1');
      try {
        await vi.waitFor(() => expect(f.client.refresh).toHaveBeenCalledTimes(1));
        f.client.exchange.mockResolvedValueOnce(newer);
        await second.signIn();
        f.callbacks[0].resolve('newer-exchange');
        await vi.waitFor(() => expect(second.snapshot().phase).toBe('connected'));
        if (fails) response.reject(new Error('synthetic older refresh failure'));
        else response.resolve(older);
        await expect(refresh).resolves.toEqual(newer);
        expect(f.controller.snapshot().phase).toBe('connected');
        expect(f.secrets.get('grant-1')).toEqual(newer);
        expect((await f.store.read()).connections['grant-1']).toMatchObject({
          accountId: '1',
          revision: 3,
        });
        expect((await f.store.read()).connections['grant-1'].refreshUnknown).toBeUndefined();
      } finally {
        response.resolve(older);
        await refresh.catch(() => undefined);
        second.stop();
      }
    }
  );

  it('serializes foreign enrollment until the first uncertain exchange has settled', async () => {
    const f = await setup();
    await f.connect();
    const waiting = deferred<void>();
    const other = f.createController(() => waiting.resolve());
    const completed = observeCallbackCompletion(f);
    const old = deferred<NativeTokenResult>();
    const successor = f.token('2', 'grant-2');
    f.client.exchange.mockImplementationOnce(() => old.promise).mockResolvedValueOnce(successor);
    f.client.status.mockResolvedValue(status('2', 'grant-2'));
    try {
      await f.controller.signIn();
      f.callbacks[0].resolve('older-code');
      await vi.waitFor(() => expect(f.client.exchange).toHaveBeenCalledTimes(1));
      const original = (await f.store.read()).enrollment;
      expect(original?.phase).toBe('exchanging');
      await other.signIn();
      f.callbacks[1].resolve('successor-code');
      await waiting.promise;
      expect(f.client.exchange).toHaveBeenCalledTimes(1);
      expect((await f.store.read()).enrollment).toEqual(original);
      old.reject(new Error('synthetic old exchange failure'));
      await vi.waitFor(async () => {
        expect(f.client.exchange).toHaveBeenCalledTimes(2);
        expect((await f.store.read()).currentGrantId).toBe('grant-2');
        expect(other.snapshot().phase).toBe('connected');
      });
      await Promise.all(completed);
      const local = await f.store.read();
      expect(local.currentGrantId).toBe('grant-2');
      expect(local.enrollment).toBeUndefined();
      expect(local.connections['grant-2'].refreshUnknown).toBeUndefined();
      await expect(other.current()).resolves.toMatchObject({
        grantId: 'grant-2',
        token: successor,
      });
    } finally {
      old.reject(new Error('synthetic cleanup'));
      other.stop();
    }
  });

  it('a cancelled late exchange cannot replace the selected account and is revoked', async () => {
    const f = await setup();
    await f.connect();
    const pending = deferred<NativeTokenResult>();
    f.client.exchange.mockImplementationOnce(() => pending.promise);
    await f.controller.signIn();
    f.callbacks[0].resolve('synthetic-code');
    await vi.waitFor(() => expect(f.client.exchange).toHaveBeenCalledTimes(1));
    await f.controller.cancelSignIn();
    pending.resolve(f.token('2', 'grant-2'));
    await vi.waitFor(() => expect(f.client.revoke).toHaveBeenCalledTimes(1));
    expect((await f.store.read()).currentGrantId).toBe('grant-1');
    expect(f.controller.snapshot().accountId).toBe('1');
    expect(f.controller.snapshot().phase).toBe('connected');
    await vi.waitFor(() => expect(f.secrets.has('grant-2')).toBe(false));
  });

  it('keeps a canceled in-flight exchange distinct from an orphaned preparation receipt', async () => {
    const f = await setup();
    await f.connect();
    const response = deferred<NativeTokenResult>();
    f.client.exchange.mockReturnValueOnce(response.promise);
    await f.controller.signIn();
    f.callbacks[0].resolve('synthetic-live-exchange-code');
    await vi.waitFor(() => expect(f.client.exchange).toHaveBeenCalledTimes(1));
    await f.controller.cancelSignIn();
    try {
      await expect(f.controller.signIn()).rejects.toThrow('still being resolved');
      expect(f.client.begin).toHaveBeenCalledTimes(1);
    } finally {
      response.reject(new Error('synthetic unknown exchange outcome'));
    }
    await vi.waitFor(async () => {
      expect((await f.store.read()).enrollment?.phase).toBe('unknown');
      expect(f.controller.snapshot().phase).toBe('reauth_required');
    });
    await f.controller.signIn();
    expect(f.client.begin).toHaveBeenCalledTimes(2);
    await f.controller.cancelSignIn();
    f.callbacks[1].reject(new Error('synthetic recovery canceled'));
    expect(f.client.exchange).toHaveBeenCalledTimes(1);
  });

  it('waits for the canceled exchange worker after its receipt becomes unknown', async () => {
    const f = await setup();
    await f.connect();
    const response = deferred<NativeTokenResult>();
    f.client.exchange.mockReturnValueOnce(response.promise);
    await f.controller.signIn();
    const closed = deferred<void>();
    const callback = await f.callback.mock.results[0].value;
    callback.close = () => closed.resolve();
    f.callbacks[0].resolve('synthetic-unconfirmed-exchange-code');
    await vi.waitFor(() => expect(f.client.exchange).toHaveBeenCalledTimes(1));
    await f.controller.cancelSignIn();

    const caughtRead = deferred<void>();
    const releaseRead = deferred<void>();
    const read = f.store.read.bind(f.store);
    vi.spyOn(f.store, 'read').mockImplementationOnce(async () => {
      const local = await read();
      caughtRead.resolve();
      await releaseRead.promise;
      return local;
    });
    response.reject(new Error('synthetic unresolved exchange outcome'));
    await caughtRead.promise;
    expect((await f.store.read()).enrollment?.phase).toBe('unknown');
    try {
      await expect(f.controller.signIn()).rejects.toThrow('still being resolved');
      expect(f.client.begin).toHaveBeenCalledTimes(1);
      expect(f.client.exchange).toHaveBeenCalledTimes(1);
    } finally {
      releaseRead.resolve();
      await closed.promise;
      // The failing baseline must also settle a wrongly admitted browser attempt.
      if (f.callbacks.length > 1) {
        await f.controller.cancelSignIn();
        f.callbacks[1].reject(new Error('synthetic unexpected successor canceled'));
      }
    }
    await vi.waitFor(() => expect(f.controller.snapshot().phase).toBe('reauth_required'));
    await f.controller.signIn();
    expect(f.client.begin).toHaveBeenCalledTimes(2);
    await f.controller.refresh();
    expect(f.controller.snapshot().phase).toBe('authorizing');
    await f.controller.cancelSignIn();
    f.callbacks[1].reject(new Error('synthetic recovery browser canceled'));
    expect(f.client.exchange).toHaveBeenCalledTimes(1);
  });

  it('lets cancellation win while the account selection waits for the receipt store', async () => {
    const f = await setup();
    await f.connect();
    const saved = deferred<void>();
    const releaseSave = deferred<void>();
    vi.mocked(f.credentials.save).mockImplementationOnce(async (token) => {
      f.secrets.set(token.connection.grantId, token);
      saved.resolve();
      await releaseSave.promise;
    });
    f.client.exchange.mockResolvedValueOnce(f.token('2', 'grant-2'));
    await f.controller.signIn();
    f.callbacks[0].resolve('synthetic-switch-code');
    await saved.promise;
    const entered = deferred<void>();
    const releaseStore = deferred<void>();
    const mutation = vi.spyOn(f.store, 'mutate');
    const blocker = f.store.mutate(async () => {
      entered.resolve();
      await releaseStore.promise;
    });
    await entered.promise;
    releaseSave.resolve();
    await vi.waitFor(() => expect(mutation).toHaveBeenCalledTimes(2));
    const cancelled = f.controller.cancelSignIn();
    releaseStore.resolve();
    await blocker;
    await cancelled;
    await vi.waitFor(() => expect(f.secrets.has('grant-2')).toBe(false));
    const local = await f.store.read();
    expect(local.currentGrantId).toBe('grant-1');
    expect(local.connections['grant-1'].revocationPending).not.toBe(true);
    expect(local.connections['grant-1'].revoked).not.toBe(true);
    expect(local.connections['grant-2'].revoked).toBe(true);
    expect(f.client.revoke).toHaveBeenCalledExactlyOnceWith('fixture-access-grant-2');
    expect(f.controller.snapshot()).toMatchObject({ phase: 'connected', accountId: '1' });
  });

  it('does not acknowledge cancellation after account selection has claimed its commit', async () => {
    const f = await setup();
    await f.connect();
    const entered = deferred<void>();
    const releaseCommit = deferred<void>();
    const mutate = f.store.mutate.bind(f.store);
    vi.spyOn(f.store, 'mutate').mockImplementation((change) =>
      mutate(async (local) => {
        const result = await change(local);
        if (local.currentGrantId === 'grant-2' && !local.connections['grant-1'].revoked) {
          entered.resolve();
          await releaseCommit.promise;
        }
        return result;
      })
    );
    f.client.exchange.mockResolvedValueOnce(f.token('2', 'grant-2'));
    f.client.status.mockResolvedValue(status('2', 'grant-2'));
    await f.controller.signIn();
    f.callbacks[0].resolve('synthetic-switch-code');
    await entered.promise;
    try {
      await expect(f.controller.cancelSignIn()).rejects.toThrow('already completing');
      expect(f.controller.snapshot().phase).toBe('authorizing');
    } finally {
      releaseCommit.resolve();
    }
    await vi.waitFor(() => expect(f.controller.snapshot().accountId).toBe('2'));
    await vi.waitFor(() => expect(f.secrets.has('grant-1')).toBe(false));
    expect((await f.store.read()).currentGrantId).toBe('grant-2');
    expect(f.client.revoke).toHaveBeenCalledExactlyOnceWith('fixture-access-grant-1');
  });

  it('persists withdrawal of the selected account while the former account cleanup waits', async () => {
    const f = await setup();
    await f.connect();
    const cleanup = deferred<{ revoked: true; cleanupPending: boolean }>();
    f.client.revoke.mockReturnValueOnce(cleanup.promise);
    f.client.exchange.mockResolvedValueOnce(f.token('2', 'grant-2'));
    f.client.status.mockResolvedValue(status('2', 'grant-2'));
    await f.controller.signIn();
    f.callbacks[0].resolve('synthetic-switch-code');
    await vi.waitFor(() => expect(f.client.revoke).toHaveBeenCalledWith('fixture-access-grant-1'));
    expect(f.controller.snapshot()).toMatchObject({ phase: 'connected', accountId: '2' });
    let withdrawalFailure: unknown;
    const withdrawal = f.controller.disconnect('2').catch((error: unknown) => {
      withdrawalFailure = error;
    });
    try {
      await vi.waitFor(async () => {
        expect(withdrawalFailure).toBeUndefined();
        const local = await f.store.read();
        expect(local.currentGrantId).toBeUndefined();
        expect(local.connections['grant-2'].revocationPending).toBe(true);
      });
      await expect(f.controller.current()).rejects.toThrow('Sign in');
    } finally {
      cleanup.resolve({ revoked: true, cleanupPending: false });
      await withdrawal;
      await f.controller.refresh();
    }
    expect(withdrawalFailure).toBeUndefined();
    const local = await f.store.read();
    expect(local.currentGrantId).toBeUndefined();
    expect(local.connections['grant-2'].revoked).toBe(true);
    expect(f.client.revoke).toHaveBeenCalledWith('fixture-access-grant-2');
    expect(f.controller.snapshot().phase).toBe('disconnected');
  });

  it('orders a foreign Desktop withdrawal after a managed publication in the shared grant fence', async () => {
    const f = await setup();
    await f.connect();
    const contending = deferred<void>();
    const other = f.createController(undefined, () => contending.resolve());
    const selected = await f.controller.current();
    const entered = deferred<void>();
    const release = deferred<void>();
    const published = f.controller.withCurrentGrant(
      selected.grantId,
      selected.token.connection.accountId,
      selected.generation,
      async () => {
        entered.resolve();
        await release.promise;
        expect((await f.store.read()).currentGrantId).toBe(selected.grantId);
      }
    );
    await entered.promise;
    let withdrawal: Promise<void> | undefined;
    try {
      withdrawal = other.disconnect('1');
      await contending.promise;
      expect((await f.store.read()).currentGrantId).toBe(selected.grantId);
    } finally {
      release.resolve();
      await published;
      await withdrawal;
    }
    expect((await f.store.read()).currentGrantId).toBeUndefined();
    expect((await f.store.read()).connections[selected.grantId].revoked).toBe(true);
  });

  it('keeps a successor browser attempt when completed selection cleanup later fails', async () => {
    const f = await setup();
    await f.connect();
    const cleanup = deferred<{ revoked: true; cleanupPending: boolean }>();
    f.client.revoke.mockReturnValueOnce(cleanup.promise);
    f.client.exchange.mockResolvedValueOnce(f.token('2', 'grant-2'));
    f.client.status.mockResolvedValue(status('2', 'grant-2'));
    await f.controller.signIn();
    f.callbacks[0].resolve('synthetic-switch-code');
    await vi.waitFor(() => expect(f.client.revoke).toHaveBeenCalledWith('fixture-access-grant-1'));
    try {
      await f.controller.signIn();
      expect(f.controller.snapshot().phase).toBe('authorizing');
      vi.spyOn(f.store, 'read').mockRejectedValueOnce(new Error('synthetic cleanup read failure'));
    } finally {
      cleanup.resolve({ revoked: true, cleanupPending: false });
      await f.controller.refresh().catch(() => undefined);
    }
    await vi.waitFor(() => expect(f.secrets.has('grant-1')).toBe(false));
    expect(f.controller.snapshot().phase).toBe('authorizing');
    const local = await f.store.read();
    expect(local.currentGrantId).toBe('grant-2');
    expect(local.connections['grant-2'].refreshUnknown).toBeUndefined();
    await f.controller.cancelSignIn();
    f.callbacks[1].reject(new Error('synthetic successor canceled'));
    expect(f.client.exchange).toHaveBeenCalledTimes(1);
  });

  it('does not dispatch a queued withdrawal after the same grant is selected again', async () => {
    const f = await setup();
    const completed = observeCallbackCompletion(f);
    await f.connect();
    f.secrets.set('grant-3', f.token('3', 'grant-3'));
    await f.store.mutate((local) => {
      local.connections = {
        'grant-3': { accountId: '3', revision: 1, revocationPending: true },
        ...local.connections,
      };
    });
    const thirdWithdrawal = deferred<{ revoked: true; cleanupPending: boolean }>();
    f.client.revoke.mockImplementation(async (access) =>
      access === 'fixture-access-grant-3'
        ? thirdWithdrawal.promise
        : { revoked: true, cleanupPending: false }
    );
    const reselected = {
      ...f.token(),
      accessToken: 'fixture-access-grant-1-reselected',
      connection: { ...f.token().connection, revision: 2 },
    };
    f.client.exchange
      .mockResolvedValueOnce(f.token('2', 'grant-2'))
      .mockResolvedValueOnce(reselected);
    f.client.status.mockImplementation(async (access) =>
      access === 'fixture-access-grant-2' ? status('2', 'grant-2') : status()
    );
    await f.controller.signIn();
    f.callbacks[0].resolve('synthetic-switch-to-second');
    await vi.waitFor(() => expect(f.client.revoke).toHaveBeenCalledWith('fixture-access-grant-3'));
    try {
      expect((await f.store.read()).currentGrantId).toBe('grant-2');
      await f.controller.signIn();
      f.callbacks[1].resolve('synthetic-return-to-first');
      await vi.waitFor(async () => {
        const local = await f.store.read();
        expect(local.currentGrantId).toBe('grant-1');
        expect(local.connections['grant-1'].revision).toBe(2);
      });
      expect(f.client.revoke).not.toHaveBeenCalledWith(reselected.accessToken);
    } finally {
      thirdWithdrawal.resolve({ revoked: true, cleanupPending: false });
      await Promise.all(completed);
      await f.controller.refresh();
    }
    const current = await f.store.read();
    expect(current.currentGrantId).toBe('grant-1');
    expect(current.connections['grant-1']).toMatchObject({ accountId: '1', revision: 2 });
    expect(current.connections['grant-1'].revoked).not.toBe(true);
    expect(f.secrets.get('grant-1')).toEqual(reselected);
    expect(f.client.revoke).not.toHaveBeenCalledWith(reselected.accessToken);
    expect(f.controller.snapshot()).toMatchObject({ phase: 'connected', accountId: '1' });
  });

  it('fences a grant with withdrawal in flight while another account remains selectable', async () => {
    const f = await setup();
    const completed = observeCallbackCompletion(f);
    await f.connect();
    const withdrawal = deferred<{ revoked: true; cleanupPending: boolean }>();
    f.client.revoke.mockReturnValueOnce(withdrawal.promise);
    const reissued = {
      ...f.token(),
      accessToken: 'fixture-access-grant-1-during-withdrawal',
      connection: { ...f.token().connection, revision: 2 },
    };
    f.client.exchange
      .mockResolvedValueOnce(f.token('2', 'grant-2'))
      .mockResolvedValueOnce(reissued)
      .mockResolvedValueOnce(f.token('3', 'grant-3'));
    f.client.status.mockImplementation(async (access) =>
      access === 'fixture-access-grant-3' ? status('3', 'grant-3') : status('2', 'grant-2')
    );
    await f.controller.signIn();
    f.callbacks[0].resolve('synthetic-switch-to-second');
    await vi.waitFor(() => expect(f.client.revoke).toHaveBeenCalledWith('fixture-access-grant-1'));
    try {
      await f.controller.signIn();
      f.callbacks[1].resolve('synthetic-return-during-withdrawal');
      await vi.waitFor(() => expect(f.credentials.save).toHaveBeenCalledWith(reissued));
      await vi.waitFor(async () => expect((await f.store.read()).enrollment).toBeUndefined());
      expect((await f.store.read()).currentGrantId).toBe('grant-2');
      expect(f.controller.snapshot()).toMatchObject({ phase: 'connected', accountId: '2' });
      await f.controller.signIn();
      f.callbacks[2].resolve('synthetic-select-unrelated-third');
      await vi.waitFor(async () => expect((await f.store.read()).currentGrantId).toBe('grant-3'));
    } finally {
      withdrawal.resolve({ revoked: true, cleanupPending: false });
      await Promise.all(completed);
      await f.controller.refresh();
    }
    const current = await f.store.read();
    expect(current.currentGrantId).toBe('grant-3');
    expect(current.connections['grant-1'].revoked).toBe(true);
    expect(f.client.revoke).not.toHaveBeenCalledWith('fixture-access-grant-3');
    expect(f.controller.snapshot()).toMatchObject({ phase: 'connected', accountId: '3' });
  });

  it('cannot restore an old sign-in view when a successor starts during cleanup error handling', async () => {
    const f = await setup();
    const completions = observeCallbackCompletion(f);
    await f.connect();
    const cleanup = deferred<{ revoked: true; cleanupPending: boolean }>();
    f.client.revoke.mockReturnValueOnce(cleanup.promise);
    f.client.exchange.mockResolvedValueOnce(f.token('2', 'grant-2'));
    await f.controller.signIn();
    f.callbacks[0].resolve('synthetic-switch-code');
    await vi.waitFor(() => expect(f.client.revoke).toHaveBeenCalledWith('fixture-access-grant-1'));
    const restoring = deferred<void>();
    const release = deferred<void>();
    const read = f.store.read.bind(f.store);
    const reads = vi
      .spyOn(f.store, 'read')
      .mockRejectedValueOnce(new Error('synthetic cleanup read failure'))
      .mockImplementationOnce(async () => {
        const local = await read();
        restoring.resolve();
        await release.promise;
        return local;
      });
    cleanup.resolve({ revoked: true, cleanupPending: false });
    // A completed exchange may finish cleanup without restoring any sign-in
    // view. If it does read to restore one, hold that actual captured receipt.
    const captured = await Promise.race([
      restoring.promise.then(() => true),
      completions[0].then(() => false),
    ]);
    if (!captured) reads.mockRestore();
    try {
      await f.controller.signIn();
      expect(f.controller.snapshot().phase).toBe('authorizing');
    } finally {
      release.resolve();
      await completions[0];
    }
    try {
      expect(f.controller.snapshot().phase).toBe('authorizing');
      expect(f.controller.snapshot().message).toBeNull();
      expect((await f.store.read()).currentGrantId).toBe('grant-2');
    } finally {
      await f.controller.cancelSignIn();
      f.callbacks[1].reject(new Error('synthetic successor canceled'));
      await Promise.all(completions);
      await f.controller.refresh();
    }
  });

  it.each(['cancel', 'decline'] as const)(
    'preserves durable reauthentication after sign-in %s',
    async (outcome) => {
      const f = await setup();
      f.client.refresh.mockRejectedValueOnce(new Error('synthetic unknown refresh outcome'));
      await f.connect({ ...f.token(), expiresAt: '2026-12-05T00:00:00Z' });
      expect(f.controller.snapshot().phase).toBe('reauth_required');
      await f.controller.signIn();
      if (outcome === 'cancel') await f.controller.cancelSignIn();
      f.callbacks[0].reject(new Error('synthetic sign-in did not complete'));
      await vi.waitFor(() => expect(f.controller.snapshot().phase).not.toBe('authorizing'));
      expect(f.controller.snapshot().phase).toBe('reauth_required');
      expect((await f.store.read()).connections['grant-1'].refreshUnknown).toBe(true);
      await expect(
        f.controller.validateBinding({
          kind: 'gettok',
          accountId: '1',
          grantId: 'grant-1',
          bindingId: 'binding-fixture',
          keyId: '100',
          revision: 1,
          runtimeId: 'opencode',
          modelId: 'fixture-model',
        })
      ).rejects.toThrow('Reconnect');
      expect(f.client.exchange).not.toHaveBeenCalled();
      expect(f.client.refresh).toHaveBeenCalledTimes(1);
    }
  );

  it('does not admit another Desktop account using the previous account status', async () => {
    const f = await setup();
    await f.connect();
    expect(f.controller.snapshot().status?.subscription?.planName).toBe('Synthetic plan');
    f.secrets.set('grant-2', f.token('2', 'grant-2'));
    await f.store.mutate((local) => {
      local.connections['grant-2'] = { accountId: '2', revision: 1 };
      local.currentGrantId = 'grant-2';
    });
    const binding = {
      kind: 'gettok' as const,
      accountId: '2',
      grantId: 'grant-2',
      bindingId: 'binding-2',
      keyId: '100',
      revision: 1,
      runtimeId: 'opencode' as const,
      modelId: 'fixture-model',
    };
    await expect(f.controller.validateBinding(binding)).rejects.toThrow('Reconnect');

    f.client.status.mockRejectedValueOnce(new Error('synthetic status timeout'));
    await f.controller.refresh();
    expect(f.controller.snapshot()).toMatchObject({
      status: null,
      models: [],
      stale: true,
    });
    expect(f.controller.snapshot().phase).not.toBe('connected');
    await expect(f.controller.validateBinding(binding)).rejects.toThrow('Reconnect');

    f.client.status.mockResolvedValue(status('2', 'grant-2'));
    await f.controller.refresh();
    expect(f.controller.snapshot()).toMatchObject({
      accountId: '2',
      phase: 'connected',
      stale: false,
    });
    await expect(f.controller.validateBinding(binding)).resolves.toBeUndefined();

    f.client.status.mockRejectedValueOnce(new Error('same account timeout'));
    await f.controller.refresh();
    expect(f.controller.snapshot()).toMatchObject({
      accountId: '2',
      phase: 'connected',
      stale: true,
    });
    expect(f.controller.snapshot().status?.subscription?.planName).toBe('Synthetic plan');
  });

  it('clears the cached subscription after a peer disconnects the selected grant', async () => {
    const f = await setup();
    await f.connect();
    expect(f.controller.snapshot().status?.subscription?.planName).toBe('Synthetic plan');
    const peer = f.createController();
    try {
      await peer.start();
      await peer.disconnect('1');
      expect((await f.store.read()).currentGrantId).toBeUndefined();
      await f.controller.refresh();
      expect(f.controller.snapshot()).toMatchObject({
        phase: 'disconnected',
        accountId: undefined,
        status: null,
        models: [],
        stale: true,
      });
    } finally {
      peer.stop();
    }
  });

  it('holds managed admission and recipient dispatch while a foreign enrollment is unresolved', async () => {
    const f = await setup();
    await f.connect();
    const selected = await f.controller.current();
    const binding = {
      kind: 'gettok' as const,
      accountId: '1',
      grantId: 'grant-1',
      bindingId: 'binding-fixture',
      keyId: '100',
      revision: 1,
      runtimeId: 'opencode' as const,
      modelId: 'fixture-model',
    };
    const dispatch = vi.fn(async () => undefined);
    await f.store.mutate((local) => {
      local.enrollment = { previousGrantId: 'grant-1', phase: 'unknown' };
    });
    expect(f.controller.snapshot().phase).toBe('connected');
    await expect(f.controller.validateBinding(binding)).rejects.toThrow('Reconnect');
    await expect(f.controller.current()).rejects.toThrow('Sign in');
    await expect(
      f.controller.withCurrentGrant(
        selected.grantId,
        selected.token.connection.accountId,
        selected.generation,
        dispatch
      )
    ).rejects.toThrow('Agent Teams AI account changed');
    expect(dispatch).not.toHaveBeenCalled();

    await f.store.mutate((local) => {
      delete local.enrollment;
    });
    await expect(f.controller.validateBinding(binding)).resolves.toBeUndefined();
    await expect(
      f.controller.withCurrentGrant(
        selected.grantId,
        selected.token.connection.accountId,
        selected.generation,
        dispatch
      )
    ).resolves.toBeUndefined();
    expect(dispatch).toHaveBeenCalledTimes(1);
  });

  it('does not let a queued local refresh admit dispatch during a foreign refresh', async () => {
    const f = await setup();
    await f.connect();
    const peer = f.createController();
    await peer.start();
    const selected = await f.controller.current();
    const peerSelected = await peer.current();
    const entered = deferred<void>();
    const publishIntent = deferred<void>();
    const peerWork = peer.withCurrentGrant(
      peerSelected.grantId,
      peerSelected.token.connection.accountId,
      peerSelected.generation,
      async () => {
        entered.resolve();
        await publishIntent.promise;
        // Model a peer publishing its durable refresh intent under the shared fence.
        await f.store.mutate((local) => {
          local.connections['grant-1'].refreshUnknown = true;
        });
      }
    );
    await entered.promise;
    const dispatch = vi.fn(async () => undefined);
    const admitted = f.controller.withCurrentGrant(
      selected.grantId,
      selected.token.connection.accountId,
      selected.generation,
      dispatch
    );
    const admissionCheck = expect(admitted).rejects.toThrow('Agent Teams AI account changed');
    // Queue refresh behind the recipient dispatch, while the peer still owns the fence.
    f.secrets.set('grant-1', { ...f.token(), expiresAt: '2026-12-05T00:00:00Z' });
    vi.mocked(f.credentials.read).mockClear();
    const refresh = f.controller.token('grant-1');
    const refreshCheck = expect(refresh).rejects.toThrow('refresh could not start');
    try {
      await vi.waitFor(() => expect(f.credentials.read).toHaveBeenCalledWith('grant-1'));
      await new Promise<void>((resolve) => setImmediate(resolve));
    } finally {
      publishIntent.resolve();
      await peerWork;
      peer.stop();
    }
    await Promise.all([admissionCheck, refreshCheck]);
    expect(dispatch).not.toHaveBeenCalled();
    expect(f.client.refresh).not.toHaveBeenCalled();
  });

  it('recovers a foreign account after its durable refresh marker clears', async () => {
    const f = await setup();
    await f.connect();
    f.secrets.set('grant-2', f.token('2', 'grant-2'));
    await f.store.mutate((local) => {
      local.connections['grant-2'] = { accountId: '2', revision: 1, refreshUnknown: true };
      local.currentGrantId = 'grant-2';
    });
    await f.controller.refresh();
    expect(f.controller.snapshot()).toMatchObject({ phase: 'reauth_required', status: null });
    await f.store.mutate((local) => {
      delete local.connections['grant-2'].refreshUnknown;
    });
    f.client.status.mockResolvedValue(status('2', 'grant-2'));
    await f.controller.refresh();
    expect(f.controller.snapshot()).toMatchObject({ phase: 'connected', accountId: '2' });
  });

  it('does not publish an old cleanup warning into a newer sign-in attempt', async () => {
    const cleanup = deferred<void>();
    const onRefresh = vi.fn(async (): Promise<void> => undefined);
    const f = await setup(onRefresh);
    await f.connect();
    f.client.status.mockClear();
    onRefresh.mockClear();
    onRefresh.mockReturnValueOnce(cleanup.promise);

    const refreshing = f.controller.refresh();
    await vi.waitFor(() => expect(onRefresh).toHaveBeenCalledOnce());
    await f.controller.signIn();
    expect(f.controller.snapshot()).toMatchObject({ phase: 'authorizing', message: null });

    cleanup.reject(new Error('synthetic old recipient cleanup failure'));
    await refreshing;
    expect(f.controller.snapshot()).toMatchObject({ phase: 'authorizing', message: null });

    await f.controller.cancelSignIn();
    f.callbacks[0].reject(new Error('synthetic browser cancel'));
  });

  it('does not publish a stale refresh failure after another Desktop selects a different account', async () => {
    const f = await setup();
    const expired = { ...f.token(), expiresAt: '2026-12-05T00:00:00Z' };
    await f.connect();
    f.secrets.set('grant-1', expired);
    const pending = deferred<NativeTokenResult>();
    f.client.refresh.mockReturnValueOnce(pending.promise);
    const refreshing = f.controller.token('grant-1');
    const rejected = expect(refreshing).rejects.toThrow('sign-in is required');
    await vi.waitFor(() => expect(f.client.refresh).toHaveBeenCalledOnce());

    const next = f.token('2', 'grant-2');
    f.secrets.set('grant-2', next);
    await f.store.mutate((local) => {
      local.connections['grant-2'] = { accountId: '2', revision: 1 };
      local.currentGrantId = 'grant-2';
    });
    pending.reject(new Error('synthetic old-account refresh failure'));
    await rejected;

    expect(f.controller.snapshot()).toMatchObject({ phase: 'connected', accountId: '1' });
    expect(f.controller.snapshot().phase).not.toBe('reauth_required');
    expect((await f.store.read()).currentGrantId).toBe('grant-2');
  });

  it('publishes reauth when a peer marks the selected grant unknown during status refresh', async () => {
    const f = await setup();
    await f.connect();
    f.client.status.mockClear();
    const pendingStatus = deferred<NativeStatus>();
    f.client.status.mockReturnValueOnce(pendingStatus.promise);

    const refreshing = f.controller.refresh();
    await vi.waitFor(() => expect(f.client.status).toHaveBeenCalledOnce());
    await f.store.mutate((local) => {
      local.connections['grant-1'].refreshUnknown = true;
      local.connections['grant-1'].refreshAttemptId = 'peer-refresh';
    });
    pendingStatus.resolve(status('1', 'grant-1'));
    await refreshing;

    expect(f.controller.snapshot()).toMatchObject({ phase: 'reauth_required', stale: true });
    await f.controller.refresh();
    expect(f.client.status).toHaveBeenCalledOnce();
  });

  it('coalesces refreshes while issuing a fresh status read after an account switch', async () => {
    const f = await setup();
    await f.connect();
    const oldStatus = deferred<NativeStatus>();
    f.client.status
      .mockImplementationOnce(() => oldStatus.promise)
      .mockResolvedValue(status('2', 'grant-2'));
    const refresh = f.controller.refresh();
    await vi.waitFor(() => expect(f.client.status).toHaveBeenCalledTimes(2));
    f.client.exchange.mockResolvedValue(f.token('2', 'grant-2'));
    await f.controller.signIn();
    f.callbacks[0].resolve('synthetic-code');
    await vi.waitFor(async () => expect((await f.store.read()).currentGrantId).toBe('grant-2'));
    oldStatus.resolve(status());
    await refresh;
    await vi.waitFor(() =>
      expect(f.controller.snapshot().status?.subscription?.planName).toBe('Synthetic plan')
    );
    expect(f.controller.snapshot().accountId).toBe('2');
    expect(f.controller.snapshot().stale).toBe(false);
  });

  it('rejects old status when a new sign-in starts during the current-grant read', async () => {
    const f = await setup();
    await f.connect();
    const currentRead = deferred<void>();
    const releaseRead = deferred<void>();
    const read = f.store.read.bind(f.store);
    f.client.status.mockImplementationOnce(async () => {
      vi.spyOn(f.store, 'read').mockImplementationOnce(async () => {
        const local = await read();
        currentRead.resolve();
        await releaseRead.promise;
        return local;
      });
      return status();
    });
    const refresh = f.controller.refresh();
    await currentRead.promise;
    try {
      await f.controller.signIn();
      expect(f.controller.snapshot().phase).toBe('authorizing');
    } finally {
      releaseRead.resolve();
    }
    await refresh;
    expect(f.controller.snapshot().phase).toBe('authorizing');
    await f.controller.cancelSignIn();
    f.callbacks[0].reject(new Error('fixture canceled'));
  });

  it('withdraws the former account grant on switch and retains a lost-ACK cleanup obligation', async () => {
    const f = await setup();
    await f.connect();
    f.client.revoke.mockRejectedValue(new Error('synthetic lost revoke acknowledgement'));
    f.client.exchange.mockResolvedValue(f.token('2', 'grant-2'));
    f.client.status.mockResolvedValue(status('2', 'grant-2'));
    await f.controller.signIn();
    f.callbacks[0].resolve('synthetic-switch-code');
    await vi.waitFor(() => {
      expect(f.controller.snapshot()).toMatchObject({
        accountId: '2',
        phase: 'connected',
        refreshing: false,
        stale: false,
      });
      expect(f.controller.snapshot().message).toContain('still disconnecting');
    });
    const pending = await f.store.read();
    expect(pending.currentGrantId).toBe('grant-2');
    expect(pending.connections['grant-1'].revocationPending).toBe(true);
    expect(f.client.revoke).toHaveBeenCalledWith('fixture-access-grant-1');
    expect(f.controller.snapshot().message).toContain('still disconnecting');
    f.client.revoke.mockResolvedValue({ revoked: true, cleanupPending: false });
    await f.controller.refresh();
    expect((await f.store.read()).connections['grant-1'].revoked).toBe(true);
    expect(f.secrets.has('grant-1')).toBe(false);
    expect(f.controller.snapshot().accountId).toBe('2');
  });

  it('clears a canceled same-account replacement whose owner receipt withdrew the old grant', async () => {
    const f = await setup();
    await f.connect();
    const pending = deferred<NativeTokenResult>();
    f.client.exchange.mockImplementationOnce(() => pending.promise);
    await f.controller.signIn();
    f.callbacks[0].resolve('synthetic-code');
    await vi.waitFor(() => expect(f.client.exchange).toHaveBeenCalledTimes(1));
    await f.controller.cancelSignIn();
    pending.resolve(f.token('1', 'grant-replacement'));
    await vi.waitFor(() => expect(f.controller.snapshot().phase).toBe('disconnected'));
    const local = await f.store.read();
    expect(local.currentGrantId).toBeUndefined();
    expect(local.connections['grant-1'].revoked).toBe(true);
    expect(local.connections['grant-replacement'].revoked).toBe(true);
    expect(f.secrets.size).toBe(0);
  });

  it('reads retained usage with its immutable key selector after same-account reconnection', async () => {
    const f = await setup();
    await f.connect(f.token('1', 'grant-new'));
    await f.store.mutate((state) => {
      state.connections['grant-old'] = { accountId: '1', revision: 1, revoked: true };
    });
    f.client.usage.mockResolvedValue({
      analyticsStatus: 'available',
      timezone: 'UTC',
      model_stats: [],
    });
    await f.controller.readUsage(
      {
        kind: 'gettok',
        accountId: '1',
        grantId: 'grant-old',
        bindingId: 'binding-old',
        keyId: '100',
        revision: 1,
        runtimeId: 'opencode',
        modelId: 'fixture-model',
      },
      '2026-12-01'
    );
    expect(f.client.usage).toHaveBeenCalledWith('fixture-access-grant-new', 'binding-old', {
      startDate: '2026-12-01',
      endDate: '2026-12-01',
      keyId: '100',
    });
  });
});

describe('joined Desktop connection guards', () => {
  it.each([false, true])(
    'resumes validation after a peer removes an unused enrollment intent (transient failure=%s)',
    async (transientFailure) => {
      const f = await setup();
      await f.connect();
      await f.store.mutate((local) => {
        local.enrollment = {
          attemptId: 'peer-unused-attempt',
          previousGrantId: 'grant-1',
          phase: 'exchanging',
        };
      });
      f.client.status.mockClear();
      await f.controller.refresh();
      expect(f.controller.snapshot().phase).toBe('reauth_required');
      expect(f.client.status).not.toHaveBeenCalled();
      await expect(f.controller.current()).rejects.toThrow('Sign in');

      await f.store.mutate((local) => {
        delete local.enrollment;
      });
      if (transientFailure) {
        f.client.status.mockRejectedValueOnce(new Error('synthetic temporary network failure'));
        await f.controller.refresh();
        expect(f.controller.snapshot().phase).toBe('reauth_required');
      }
      await f.controller.refresh();
      expect(f.controller.snapshot()).toMatchObject({
        phase: 'connected',
        accountId: '1',
        stale: false,
      });
      expect(f.client.status).toHaveBeenCalledWith(f.token().accessToken);
      expect((await f.controller.current()).grantId).toBe('grant-1');
    }
  );

  it.each([
    [401, 'grant-2'],
    [403, 'grant-2'],
    [401, 'grant-1'],
  ] as const)(
    'keeps denial %s scoped to its grant and revision while validating successor %s',
    async (denialStatus, successorGrantId) => {
      const f = await setup();
      await f.connect();
      f.client.status.mockRejectedValueOnce(
        new NativeClientError('NATIVE_UNAUTHORIZED', denialStatus)
      );
      await f.controller.refresh();
      expect(f.controller.snapshot().phase).toBe('reauth_required');
      f.client.status.mockClear();
      await f.store.mutate((local) => {
        local.enrollment = { previousGrantId: 'grant-1', phase: 'exchanging' };
      });
      await f.controller.refresh();
      await f.store.mutate((local) => {
        delete local.enrollment;
        local.connections['grant-1'].refreshUnknown = true;
      });
      await f.controller.refresh();
      await f.store.mutate((local) => {
        delete local.connections['grant-1'].refreshUnknown;
      });
      await f.controller.refresh();
      expect(f.controller.snapshot().phase).toBe('reauth_required');
      expect(f.client.status).not.toHaveBeenCalled();

      const successor = f.token('1', successorGrantId);
      if (successorGrantId === 'grant-1') successor.connection.revision = 2;
      await f.withCredentialLock(async () => {
        await f.credentials.save(successor);
        await f.store.mutate((local) => {
          local.connections[successorGrantId] = {
            accountId: '1',
            revision: successor.connection.revision,
          };
          local.currentGrantId = successorGrantId;
        });
      });
      f.client.status.mockResolvedValue(status('1', successorGrantId));
      await f.controller.refresh();
      expect(f.client.status).toHaveBeenCalledExactlyOnceWith(successor.accessToken);
      expect(f.controller.snapshot()).toMatchObject({
        phase: 'connected',
        accountId: '1',
        stale: false,
      });
    }
  );

  it('reconciles reauthentication after another Desktop completes a different healthy sign-in', async () => {
    const f = await setup();
    await f.connect();
    await f.store.mutate((state) => {
      state.connections['grant-1'].refreshUnknown = true;
      state.connections['grant-1'].refreshAttemptId = 'uncertain-old-owner';
    });
    await f.controller.refresh();
    expect(f.controller.snapshot()).toMatchObject({ phase: 'reauth_required', accountId: '1' });
    // The initial connect read is retained; neither refresh may retry the uncertain grant.
    expect(f.client.status).toHaveBeenCalledTimes(1);

    const otherDesktop = f.createController();
    try {
      await otherDesktop.start();
      expect(otherDesktop.snapshot()).toMatchObject({ phase: 'reauth_required', accountId: '1' });
      expect(f.client.status).toHaveBeenCalledTimes(1);
      f.client.exchange.mockResolvedValue(f.token('2', 'grant-2'));
      f.client.status.mockResolvedValue(status('2', 'grant-2'));
      await otherDesktop.signIn();
      f.callbacks[0].resolve('synthetic-other-desktop-switch');
      await vi.waitFor(() =>
        expect(otherDesktop.snapshot()).toMatchObject({ phase: 'connected', accountId: '2' })
      );
      expect(
        f.client.status.mock.calls.filter(([token]) => token === 'fixture-access-grant-1')
      ).toHaveLength(1);

      await f.controller.refresh();

      expect(f.client.status).toHaveBeenCalledWith('fixture-access-grant-2');
      expect(f.controller.snapshot()).toMatchObject({
        phase: 'connected',
        accountId: '2',
        stale: false,
      });
    } finally {
      otherDesktop.stop();
    }
  });

  it('does not clear a newer Desktop refresh attempt when an older pre-dispatch write rolls back', async () => {
    const f = await setup();
    await f.connect();
    const expired = {
      ...f.token(),
      expiresAt: '2026-12-05T00:00:00Z',
    };
    f.secrets.set('grant-1', expired);
    const otherOwner = new JsonGetTokConnectionStore(join(f.directory, 'connection.json'));
    const originalMutate = f.store.mutate.bind(f.store);
    let injected = false;
    vi.spyOn(f.store, 'mutate').mockImplementation(async (change, options) => {
      if (!injected) {
        injected = true;
        const staged = await f.store.read();
        await change(staged);
        await otherOwner.mutate((state) => {
          const pending = state.connections['grant-1'];
          pending.refreshUnknown = true;
          pending.refreshAttemptId = 'other-owner-attempt';
        });
        throw new Error('synthetic pre-dispatch directory sync failure');
      }
      return originalMutate(change, options);
    });

    await expect(f.controller.token('grant-1')).rejects.toThrow(
      'Agent Teams AI subscription refresh could not start. Retry the connection.'
    );
    const current = await otherOwner.read();
    expect(current.connections['grant-1'].refreshUnknown).toBe(true);
    expect(current.connections['grant-1'].refreshAttemptId).toBe('other-owner-attempt');
    expect(f.client.refresh).not.toHaveBeenCalled();
    expect(f.publish.mock.calls.some(([snapshot]) => snapshot.phase === 'reauth_required')).toBe(
      false
    );
  });

  it('keeps a newer browser authorization visible when an older token refresh fails', async () => {
    const f = await setup();
    await f.connect();
    f.secrets.set('grant-1', { ...f.token(), expiresAt: '2026-12-05T00:00:00Z' });
    const response = deferred<NativeTokenResult>();
    f.client.refresh.mockReturnValueOnce(response.promise);
    const rotation = f.controller.token('grant-1');
    const rejected = expect(rotation).rejects.toThrow('sign-in');
    try {
      await vi.waitFor(() => expect(f.client.refresh).toHaveBeenCalledTimes(1));
      await f.controller.signIn();
      expect(f.controller.snapshot()).toMatchObject({ phase: 'authorizing', message: null });
      response.reject(new Error('synthetic transport loss'));
      await rejected;
      expect((await f.store.read()).connections['grant-1'].refreshUnknown).toBe(true);
      expect(f.controller.snapshot()).toMatchObject({ phase: 'authorizing', message: null });
    } finally {
      response.reject(new Error('synthetic cleanup'));
      await rotation.catch(() => undefined);
      await f.controller.cancelSignIn();
      for (const callback of f.callbacks) callback.reject(new Error('synthetic cancel'));
    }
  });

  it('keeps a different approved account selected while the prior account withdrawal remains pending', async () => {
    const f = await setup();
    await f.store.mutate((local) => {
      local.connections['grant-1'] = { accountId: '1', revision: 1, revocationPending: true };
    });
    await f.controller.start();
    const approved = f.token('2', 'wrong-account-grant');
    f.client.exchange.mockResolvedValue(approved);
    f.client.status.mockResolvedValue(status('2', 'wrong-account-grant'));
    await f.controller.signIn();
    f.callbacks[0].resolve('synthetic-code');
    await vi.waitFor(() =>
      expect(f.controller.snapshot()).toMatchObject({ phase: 'connected', accountId: '2' })
    );
    const local = await f.store.read();
    expect(local.connections['grant-1']).toMatchObject({ revocationPending: true });
    expect(local.connections['wrong-account-grant']).toMatchObject({
      accountId: '2',
      revision: approved.connection.revision,
    });
    expect(local.connections['wrong-account-grant'].revocationPending).not.toBe(true);
    expect(local.currentGrantId).toBe('wrong-account-grant');
    expect(f.secrets.get('wrong-account-grant')).toEqual(approved);
    expect(f.client.revoke).not.toHaveBeenCalledWith('fixture-access-wrong-account-grant');
  });

  it('keeps newer same-grant exchange custody when an older refresh completes late', async () => {
    const f = await setup();
    await f.connect();
    const expired = { ...f.token(), expiresAt: '2026-12-05T00:00:00Z' };
    f.secrets.set('grant-1', expired);
    const older = {
      ...f.token(),
      refreshToken: 'fixture-refresh-older',
      connection: { ...f.token().connection, revision: 2 },
    };
    const newer = {
      ...f.token(),
      refreshToken: 'fixture-refresh-newer',
      connection: { ...f.token().connection, revision: 3 },
    };
    const response = deferred<NativeTokenResult>();
    const second = f.createController();
    f.client.refresh.mockReturnValueOnce(response.promise);
    const refresh = f.controller.token('grant-1');
    try {
      await vi.waitFor(() => expect(f.client.refresh).toHaveBeenCalledTimes(1));
      f.client.exchange.mockResolvedValueOnce(newer);
      await second.signIn();
      f.callbacks[0].resolve('newer-exchange');
      await vi.waitFor(() => expect(second.snapshot().phase).toBe('connected'));
      response.resolve(older);
      await expect(refresh).resolves.toEqual(newer);
      expect(f.secrets.get('grant-1')).toEqual(newer);
      expect((await f.store.read()).connections['grant-1']).toMatchObject({
        accountId: '1',
        revision: 3,
      });
      expect((await f.store.read()).connections['grant-1'].refreshUnknown).toBeUndefined();
    } finally {
      response.resolve(older);
      await refresh.catch(() => undefined);
      second.stop();
    }
  });

  it('keeps newer same-grant custody when an older refresh fails after a newer exchange', async () => {
    const f = await setup();
    await f.connect();
    const expired = { ...f.token(), expiresAt: '2026-12-05T00:00:00Z' };
    f.secrets.set('grant-1', expired);
    const newer = {
      ...f.token(),
      refreshToken: 'fixture-refresh-newer',
      connection: { ...f.token().connection, revision: 3 },
    };
    const response = deferred<NativeTokenResult>();
    const second = f.createController();
    f.client.refresh.mockReturnValueOnce(response.promise);
    const refresh = f.controller.token('grant-1');
    try {
      await vi.waitFor(() => expect(f.client.refresh).toHaveBeenCalledTimes(1));
      f.client.exchange.mockResolvedValueOnce(newer);
      await second.signIn();
      f.callbacks[0].resolve('newer-exchange');
      await vi.waitFor(() => expect(second.snapshot().phase).toBe('connected'));
      response.reject(new Error('synthetic stale refresh failure'));
      await expect(refresh).resolves.toEqual(newer);
      expect(f.secrets.get('grant-1')).toEqual(newer);
      const local = await f.store.read();
      expect(local.connections['grant-1']).toMatchObject({ accountId: '1', revision: 3 });
      expect(local.connections['grant-1'].refreshUnknown).toBeUndefined();
      expect(f.publish.mock.calls.some(([snapshot]) => snapshot.phase === 'reauth_required')).toBe(
        false
      );
    } finally {
      response.reject(new Error('synthetic cleanup failure'));
      await refresh.catch(() => undefined);
      second.stop();
    }
  });

  it('refuses to disconnect a different account selected by another Desktop after the renderer snapshot', async () => {
    const f = await setup();
    await f.connect();
    await f.store.mutate((local) => {
      local.connections['grant-2'] = { accountId: '2', revision: 1 };
      local.currentGrantId = 'grant-2';
    });
    await expect(f.controller.disconnect('1')).rejects.toThrow('account changed');
    const local = await f.store.read();
    expect(local.currentGrantId).toBe('grant-2');
    expect(local.connections['grant-2'].revocationPending).toBeUndefined();
    expect(f.client.revoke).not.toHaveBeenCalled();
  });

  it('waits for an already committing sign-in before disconnecting that same account', async () => {
    const f = await setup();
    await f.connect();
    const entered = deferred<void>();
    const release = deferred<void>();
    const mutate = f.store.mutate.bind(f.store);
    let paused = false;
    vi.spyOn(f.store, 'mutate').mockImplementation(async (change, options) => {
      const result = await mutate(change, options);
      const local = await f.store.read();
      if (
        !paused &&
        local.currentGrantId === 'grant-1' &&
        local.connections['grant-1'].revision === 2
      ) {
        paused = true;
        entered.resolve();
        await release.promise;
      }
      return result;
    });
    const reissued = f.token('1', 'grant-1');
    reissued.connection.revision = 2;
    f.client.exchange.mockResolvedValue(reissued);
    f.client.status.mockResolvedValue(status('1', 'grant-1'));
    await f.controller.signIn();
    f.callbacks[0].resolve('synthetic-reauthorize-code');
    await entered.promise;
    let disconnected = false;
    const disconnect = f.controller.disconnect('1').then(() => {
      disconnected = true;
    });
    try {
      await Promise.resolve();
      expect(disconnected).toBe(false);
      expect((await f.store.read()).connections['grant-1'].revocationPending).not.toBe(true);
    } finally {
      release.resolve();
      await disconnect;
    }
    expect(f.controller.snapshot().phase).toBe('disconnected');
    expect((await f.store.read()).currentGrantId).toBeUndefined();
    expect(f.client.revoke).toHaveBeenCalledWith('fixture-access-grant-1');
  });
  it('rejects recipient continuation while another Desktop owns a new enrollment', async () => {
    const f = await setup();
    await f.connect();
    const selected = await f.controller.current();
    await f.store.mutate((state) => {
      state.enrollment = {
        attemptId: 'foreign-enrollment',
        previousGrantId: selected.grantId,
        previousRevision: 1,
        phase: 'exchanging',
      };
    });
    await expect(f.controller.assertCurrent(selected.grantId, selected.generation)).rejects.toThrow(
      'account changed'
    );
  });
});

describe('joined Desktop readiness and enrollment completion', () => {
  it('does not install a polling interval after stop during startup', async () => {
    const f = await setup();
    const entered = deferred<void>();
    const release = deferred<void>();
    f.client.status.mockImplementationOnce(async () => {
      entered.resolve();
      await release.promise;
      return status();
    });
    const starting = f.connect();
    await entered.promise;
    const interval = vi.spyOn(globalThis, 'setInterval');
    try {
      f.controller.stop();
      release.resolve();
      await starting;
      expect(interval).not.toHaveBeenCalledWith(expect.any(Function), 30_000);
    } finally {
      interval.mockRestore();
    }
  });

  it('distinguishes an initial status failure from a stale known status', async () => {
    const f = await setup();
    f.client.status.mockRejectedValueOnce(new Error('status unavailable'));
    await f.connect();
    expect(f.controller.snapshot()).toMatchObject({
      status: null,
      message: 'Could not load Agent Teams AI subscription status. Refresh to retry.',
    });
    await f.controller.refresh();
    f.client.status.mockRejectedValueOnce(new Error('status unavailable'));
    await f.controller.refresh();
    expect(f.controller.snapshot().message).toBe(
      'Could not update Agent Teams AI subscription. The last known status is shown.'
    );
  });

  it('does not publish an old cleanup failure into a newer browser authorization', async () => {
    const entered = deferred<void>();
    const release = deferred<void>();
    const cleanup = vi.fn(async (): Promise<void> => undefined);
    const f = await setup({ onRefresh: cleanup });
    await f.connect();
    cleanup.mockImplementationOnce(async () => {
      entered.resolve();
      await release.promise;
    });
    const refreshing = f.controller.refresh();
    await entered.promise;
    try {
      await f.controller.signIn();
      expect(f.controller.snapshot().phase).toBe('authorizing');
    } finally {
      release.reject(new Error('old cleanup failed'));
      await refreshing;
    }
    expect(f.controller.snapshot().phase).toBe('authorizing');
    expect(f.controller.snapshot().message).not.toBe(
      'Agent Teams AI subscription participant cleanup is pending and will be retried.'
    );
    await f.controller.cancelSignIn();
    f.callbacks[0]?.reject(new Error('fixture canceled'));
  });

  it('readies the selected account and sign-in while an old withdrawal waits for the server', async () => {
    const f = await setup();
    f.secrets.set('grant-1', f.token());
    f.secrets.set('grant-2', f.token('2', 'grant-2'));
    await f.store.mutate((local) => {
      local.connections['grant-1'] = { accountId: '1', revision: 1, revocationPending: true };
      local.connections['grant-2'] = { accountId: '2', revision: 1 };
      local.currentGrantId = 'grant-2';
    });
    const entered = deferred<void>();
    const release = deferred<void>();
    f.client.revoke.mockImplementationOnce(async () => {
      entered.resolve();
      await release.promise;
      return { revoked: true, cleanupPending: false };
    });
    f.client.status.mockResolvedValue(status('2', 'grant-2'));
    let ready = false;
    const starting = f.controller.start().then(() => {
      ready = true;
    });
    await entered.promise;
    try {
      await vi.waitFor(() => expect(ready).toBe(true));
      expect(f.controller.snapshot()).toMatchObject({
        phase: 'connected',
        accountId: '2',
        stale: false,
      });
      expect((await f.controller.current()).grantId).toBe('grant-2');
      await expect(f.controller.token('grant-1')).rejects.toThrow();
      await f.controller.signIn();
      expect(f.client.begin).toHaveBeenCalledTimes(1);
      expect(f.controller.snapshot().phase).toBe('authorizing');
    } finally {
      release.resolve();
      await starting;
      await f.controller.refresh();
      await f.controller.cancelSignIn();
      f.callbacks[0]?.reject(new Error('synthetic browser canceled'));
    }
    expect((await f.store.read()).connections['grant-1']).toMatchObject({
      revoked: true,
      revocationPending: false,
    });
    expect(f.secrets.has('grant-1')).toBe(false);
  });

  it('retains another Desktop enrollment when failed secure custody finishes withdrawal', async () => {
    const f = await setup();
    await f.controller.start();
    const completed = observeCallbackCompletion(f);
    const withdrawal = deferred<{ revoked: true; cleanupPending: boolean }>();
    f.client.revoke.mockReturnValueOnce(withdrawal.promise);
    vi.mocked(f.credentials.save).mockRejectedValueOnce(new Error('synthetic keychain failure'));
    await f.controller.signIn();
    f.callbacks[0].resolve('synthetic-failed-custody');
    await vi.waitFor(() => expect(f.client.revoke).toHaveBeenCalledTimes(1));

    const otherOwner = new JsonGetTokConnectionStore(join(f.directory, 'connection.json'));
    const enrollment = { attemptId: 'newer-owner-enrollment', phase: 'exchanging' as const };
    await otherOwner.mutate((state) => {
      state.enrollment = enrollment;
    });
    withdrawal.resolve({ revoked: true, cleanupPending: false });
    await Promise.all(completed);

    const current = await otherOwner.read();
    expect(current.enrollment).toEqual(enrollment);
    expect(current.connections['grant-1']).toMatchObject({
      revoked: true,
      revocationPending: false,
    });
  });

  it.each([false, true])(
    'settles a stale same-grant exchange without clearing a newer enrollment (newer=%s)',
    async (hasNewerEnrollment) => {
      const f = await setup();
      await f.connect();
      const completed = observeCallbackCompletion(f);
      const response = deferred<NativeTokenResult>();
      f.client.exchange.mockReturnValueOnce(response.promise);
      await f.controller.signIn();
      f.callbacks[0].resolve('synthetic-stale-exchange');
      await vi.waitFor(() => expect(f.client.exchange).toHaveBeenCalledTimes(1));
      expect((await f.store.read()).enrollment?.attemptId).toBeTruthy();

      const newer = {
        ...f.token(),
        accessToken: 'fixture-access-newer',
        refreshToken: 'fixture-refresh-newer',
        connection: { ...f.token().connection, revision: 3 },
      };
      f.secrets.set('grant-1', newer);
      const otherOwner = new JsonGetTokConnectionStore(join(f.directory, 'connection.json'));
      await otherOwner.mutate((state) => {
        state.connections['grant-1'] = { accountId: '1', revision: 3 };
        if (hasNewerEnrollment)
          state.enrollment = { attemptId: 'newer-owner-enrollment', phase: 'exchanging' };
      });
      response.resolve({
        ...f.token(),
        connection: { ...f.token().connection, revision: 2 },
      });
      await Promise.all(completed);

      const current = await otherOwner.read();
      expect(current.connections['grant-1'].revision).toBe(3);
      expect(f.secrets.get('grant-1')).toEqual(newer);
      expect(f.credentials.save).not.toHaveBeenCalled();
      expect(f.client.revoke).not.toHaveBeenCalled();
      if (hasNewerEnrollment) {
        expect(current.enrollment?.attemptId).toBe('newer-owner-enrollment');
        expect(f.controller.snapshot().phase).toBe('reauth_required');
      } else {
        expect(current.enrollment).toBeUndefined();
        expect(f.controller.snapshot()).toMatchObject({ phase: 'connected', accountId: '1' });
        await expect(f.controller.current()).resolves.toMatchObject({ token: newer });
      }
    }
  );

  it('serializes another Desktop selection after a still-owned exchange settles', async () => {
    const f = await setup();
    await f.connect();
    const queued = deferred<void>();
    const second = f.createController(() => queued.resolve());
    const completed = observeCallbackCompletion(f);
    const response = deferred<NativeTokenResult>();
    const superseded = f.token('2', 'grant-2');
    const selected = f.token('3', 'grant-3');
    f.client.exchange.mockReturnValueOnce(response.promise).mockResolvedValueOnce(selected);
    f.client.status.mockImplementation(async (token) =>
      token === 'fixture-access-grant-3' ? status('3', 'grant-3') : status('2', 'grant-2')
    );
    try {
      await f.controller.signIn();
      f.callbacks[0].resolve('synthetic-superseded-exchange');
      await vi.waitFor(() => expect(f.client.exchange).toHaveBeenCalledTimes(1));
      await second.signIn();
      f.callbacks[1].resolve('synthetic-new-owner-selection');
      await queued.promise;
      // Every Desktop shares the enrollment lock: the successor cannot consume
      // its code until the earlier exchange has durable custody or withdrawal.
      expect(f.client.exchange).toHaveBeenCalledTimes(1);
      response.resolve(superseded);
      await vi.waitFor(() =>
        expect(second.snapshot()).toMatchObject({ phase: 'connected', accountId: '3' })
      );
      await Promise.all(completed);
      await f.controller.refresh();

      expect(f.controller.snapshot()).toMatchObject({ phase: 'connected', accountId: '3' });
      expect((await f.store.read()).currentGrantId).toBe('grant-3');
      await expect(f.controller.current()).resolves.toMatchObject({ token: selected });
      expect(f.client.revoke).toHaveBeenCalledWith('fixture-access-grant-2');
      expect(f.client.revoke).not.toHaveBeenCalledWith('fixture-access-grant-3');
    } finally {
      response.resolve(superseded);
      second.stop();
    }
  });
});
