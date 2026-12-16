import { join } from 'node:path';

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
      message: 'Could not load GetTok status. Refresh to retry.',
    });
    await f.controller.refresh();
    f.client.status.mockRejectedValueOnce(new Error('status unavailable'));
    await f.controller.refresh();
    expect(f.controller.snapshot().message).toBe(
      'Could not update GetTok. The last known status is shown.'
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
      'GetTok participant cleanup is pending and will be retried.'
    );
    await f.controller.cancelSignIn();
    f.callbacks[0]?.reject(new Error('fixture canceled'));
  });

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

  it('does not exchange a callback when cancellation wins after the durable enrollment intent', async () => {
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
    await f.controller.cancelSignIn();
    release.resolve();
    await vi.waitFor(() => expect(completed).toHaveLength(1));
    await Promise.all(completed);
    expect(f.client.exchange).not.toHaveBeenCalled();
    expect((await f.store.read()).enrollment).toBeUndefined();
    await vi.waitFor(() =>
      expect(f.controller.snapshot()).toMatchObject({ phase: 'connected', accountId: '1' })
    );
  });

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
    release.resolve();
    await Promise.all([first, second]);
    f.callbacks[0].reject(new Error('synthetic canceled browser'));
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
    const enrollment = { operationId: 'newer-owner-enrollment', phase: 'exchanging' as const };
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

    await expect(f.controller.token('grant-1')).rejects.toThrow('GetTok sign-in is required.');
    const current = await otherOwner.read();
    expect(current.connections['grant-1'].refreshUnknown).toBe(true);
    expect(current.connections['grant-1'].refreshAttemptId).toBe('other-owner-attempt');
    expect(f.client.refresh).not.toHaveBeenCalled();
    expect(f.publish.mock.calls.some(([snapshot]) => snapshot.phase === 'reauth_required')).toBe(
      false
    );
  });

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

  it('does not let an older failed enrollment mark a newer Desktop grant uncertain', async () => {
    const f = await setup();
    await f.connect();
    const second = f.createController();
    await second.start();
    const firstExchange = deferred<NativeTokenResult>();
    const secondExchange = deferred<NativeTokenResult>();
    f.client.exchange
      .mockReturnValueOnce(firstExchange.promise)
      .mockReturnValueOnce(secondExchange.promise);

    try {
      await f.controller.signIn();
      f.callbacks[0].resolve('older-enrollment-code');
      await vi.waitFor(() => expect(f.client.exchange).toHaveBeenCalledTimes(1));

      await second.signIn();
      f.callbacks[1].resolve('newer-enrollment-code');
      await vi.waitFor(() => expect(f.client.exchange).toHaveBeenCalledTimes(2));

      const beforeFailure = await f.store.read();
      const newerOperationId = beforeFailure.enrollment?.operationId;
      expect(newerOperationId).toBeTruthy();

      firstExchange.reject(new Error('older exchange outcome is unknown'));
      await vi.waitFor(async () => {
        const current = await f.store.read();
        expect(current.enrollment?.operationId).toBe(newerOperationId);
      });
      expect((await f.store.read()).connections['grant-1'].refreshUnknown).toBeUndefined();

      secondExchange.resolve(f.token('2', 'grant-2'));
      await vi.waitFor(async () => {
        expect((await f.store.read()).currentGrantId).toBe('grant-2');
      });
    } finally {
      second.stop();
    }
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

  it('recovers a same-revision rotation after its final receipt is published but sync rejects', async () => {
    const f = await setup();
    await f.connect();
    f.secrets.set('grant-1', { ...f.token(), expiresAt: '2026-12-05T00:00:00Z' });
    const rotated = {
      ...f.token(),
      accessToken: 'fixture-rotated-access',
      refreshToken: 'fixture-rotated-refresh',
    };
    f.client.refresh.mockResolvedValueOnce(rotated);
    const mutate = f.store.mutate.bind(f.store);
    vi.spyOn(f.store, 'mutate')
      .mockImplementationOnce(mutate)
      .mockImplementationOnce(async (change, options) => {
        await mutate(change, options);
        throw new Error('synthetic directory sync failure after final receipt publication');
      });
    expect(await f.controller.token('grant-1')).toEqual(rotated);
    expect(f.client.refresh).toHaveBeenCalledTimes(1);
    expect((await f.store.read()).connections['grant-1'].refreshUnknown).toBeUndefined();
    expect(f.controller.snapshot().phase).toBe('connected');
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
      const completed = observeCallbackCompletion(f);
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
      // The disconnected view can precede the callback's final recovery refresh.
      await completed[0];
      await f.controller.refresh();
    }
  );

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

  it('does not let a late older exchange overwrite newer same-grant credential custody', async () => {
    const f = await setup();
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
    const newExchange = deferred<NativeTokenResult>();
    f.client.exchange
      .mockImplementationOnce(async () => oldExchange.promise)
      .mockImplementationOnce(async () => newExchange.promise);

    try {
      await f.controller.signIn();
      await second.signIn();
      f.callbacks[0].resolve('older-code');
      await vi.waitFor(() => expect(f.client.exchange).toHaveBeenCalledTimes(1));
      f.callbacks[1].resolve('newer-code');
      await vi.waitFor(() => expect(f.client.exchange).toHaveBeenCalledTimes(2));

      newExchange.resolve(newer);
      await vi.waitFor(() => expect(second.snapshot().phase).toBe('connected'));
      oldExchange.resolve(older);
      await Promise.all(completed);

      expect(f.secrets.get('grant-1')).toMatchObject({
        accessToken: 'fixture-access-newer',
        refreshToken: 'fixture-refresh-newer',
        connection: { revision: 3 },
      });
      expect((await f.store.read()).connections['grant-1']).toMatchObject({
        accountId: '1',
        revision: 3,
      });
      // The superseded browser attempt must also restore the durable selection.
      expect(f.controller.snapshot()).toMatchObject({ phase: 'connected', accountId: '1' });
      expect(second.snapshot()).toMatchObject({ phase: 'connected', accountId: '1' });
      await expect(f.controller.current()).resolves.toMatchObject({
        token: newer,
        grantId: 'grant-1',
      });
    } finally {
      oldExchange.resolve(older);
      newExchange.resolve(newer);
      second.stop();
    }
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
      expect((await f.store.read()).enrollment?.operationId).toBeTruthy();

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
          state.enrollment = { operationId: 'newer-owner-enrollment', phase: 'exchanging' };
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
        expect(current.enrollment?.operationId).toBe('newer-owner-enrollment');
        expect(f.controller.snapshot().phase).toBe('reauth_required');
      } else {
        expect(current.enrollment).toBeUndefined();
        expect(f.controller.snapshot()).toMatchObject({ phase: 'connected', accountId: '1' });
        await expect(f.controller.current()).resolves.toMatchObject({ token: newer });
      }
    }
  );

  it('restores another Desktop selection when it supersedes a still-owned exchange', async () => {
    const f = await setup();
    await f.connect();
    const second = f.createController();
    const completed = observeCallbackCompletion(f);
    const response = deferred<NativeTokenResult>();
    const superseded = f.token('2', 'grant-2');
    const selected = f.token('3', 'grant-3');
    f.client.exchange.mockReturnValueOnce(response.promise).mockResolvedValueOnce(selected);
    f.client.status.mockResolvedValue(status('3', 'grant-3'));
    try {
      await f.controller.signIn();
      f.callbacks[0].resolve('synthetic-superseded-exchange');
      await vi.waitFor(() => expect(f.client.exchange).toHaveBeenCalledTimes(1));
      await second.signIn();
      f.callbacks[1].resolve('synthetic-new-owner-selection');
      await vi.waitFor(() =>
        expect(second.snapshot()).toMatchObject({ phase: 'connected', accountId: '3' })
      );
      response.resolve(superseded);
      await Promise.all(completed);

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
    await Promise.resolve();
    expect(disconnected).toBe(false);
    expect((await f.store.read()).connections['grant-1'].revocationPending).not.toBe(true);
    release.resolve();
    await disconnect;
    expect(f.controller.snapshot().phase).toBe('disconnected');
    expect((await f.store.read()).currentGrantId).toBeUndefined();
    expect(f.client.revoke).toHaveBeenCalledWith('fixture-access-grant-1');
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
