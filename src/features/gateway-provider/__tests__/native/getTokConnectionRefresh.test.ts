import { createNativeClient } from '@get-tok/native-client';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { deferred, fixture, status } from './fixtures';

const fixtures: Awaited<ReturnType<typeof fixture>>[] = [];
afterEach(async () => {
  for (const f of fixtures.splice(0)) {
    await f.controller.cancelSignIn();
    for (const callback of f.callbacks) callback.reject(new Error('fixture canceled'));
    await new Promise<void>((resolve) => setImmediate(resolve));
    await f.close();
  }
});

async function setup(onRefresh?: () => Promise<void>) {
  const f = await fixture(onRefresh);
  fixtures.push(f);
  return f;
}

describe('GetTok model selection projection', () => {
  it.each([
    { name: '256-character ID', id: 'm'.repeat(256), supported: true },
    { name: '257-character ID', id: 'm'.repeat(257), supported: false },
    { name: 'whitespace-only ID', id: '   ', supported: false },
    { name: 'ID containing a control character', id: 'fixture\u001fmodel', supported: false },
    { name: 'ID with significant surrounding spaces', id: ' fixture-model ', supported: true },
  ])('preserves the exact $name with matching local availability', async ({ id, supported }) => {
    const f = await setup();
    const model = {
      id,
      displayName: 'Fixture model',
      groupId: '20',
      subscriptionId: '10',
      runtimeId: 'opencode',
      protocol: 'openai-chat',
      endpoint: 'https://gettok.example/v1',
      available: true,
      reason: null,
    };
    // Exercise the installed client's wire validation before Desktop's stricter projection.
    const native = createNativeClient({
      baseUrl: 'https://gettok.example',
      transport: async () =>
        new Response(
          JSON.stringify({
            code: 0,
            data: {
              contractVersion: 1,
              observedAt: '2026-12-06T00:00:00Z',
              models: [
                model,
                { ...model, id: 'server-unavailable', available: false, reason: 'Plan expired.' },
                { ...model, runtimeId: 'unsupported-runtime' },
                { ...model, protocol: 'unsupported-protocol' },
              ],
            },
          })
        ),
    });
    f.client.models.mockImplementation(native.models);
    await f.connect();
    expect(f.controller.snapshot()).toMatchObject({ phase: 'connected', stale: false });
    expect(f.controller.snapshot().models).toEqual([
      {
        id,
        displayName: model.displayName,
        groupId: model.groupId,
        subscriptionId: model.subscriptionId,
        runtimeId: 'opencode',
        available: supported,
        reason: supported ? null : 'This model is not supported in Desktop.',
      },
      {
        id: 'server-unavailable',
        displayName: model.displayName,
        groupId: model.groupId,
        subscriptionId: model.subscriptionId,
        runtimeId: 'opencode',
        available: false,
        reason: 'Plan expired.',
      },
    ]);
  });
});

describe('GetTok background participant cleanup', () => {
  it('readies the restored account and coalesces cleanup while status refreshes continue', async () => {
    const entered = deferred<void>();
    const release = deferred<void>();
    const onRefresh = vi.fn(async () => {
      entered.resolve();
      await release.promise;
    });
    const f = await setup(onRefresh);
    let ready = false;
    const startup = f.connect().then(() => {
      ready = true;
    });
    await entered.promise;
    try {
      await vi.waitFor(() => expect(ready).toBe(true));
      expect(f.controller.snapshot()).toMatchObject({
        phase: 'connected',
        accountId: '1',
        refreshing: false,
        stale: false,
      });
      expect((await f.controller.current()).grantId).toBe('grant-1');
      const before = f.client.status.mock.calls.length;
      await Promise.all([f.controller.refresh(), f.controller.refresh()]);
      expect(f.client.status.mock.calls.length).toBeGreaterThan(before);
      expect(onRefresh).toHaveBeenCalledOnce();
    } finally {
      release.resolve();
      await startup;
    }
    await f.controller.refresh();
    expect(onRefresh).toHaveBeenCalledTimes(2);
  });

  it('publishes the retained cleanup warning and retries on a later refresh', async () => {
    const release = deferred<void>();
    const onRefresh = vi
      .fn(async (): Promise<void> => undefined)
      .mockReturnValueOnce(release.promise);
    const f = await setup(onRefresh);
    await f.connect();
    expect(f.controller.snapshot().refreshing).toBe(false);
    release.reject(new Error('synthetic recipient cleanup failure'));
    await vi.waitFor(() =>
      expect(f.controller.snapshot()).toMatchObject({
        phase: 'connected',
        stale: false,
        refreshing: false,
        message: 'GetTok participant cleanup is pending and will be retried.',
      })
    );
    await f.controller.refresh();
    expect(onRefresh).toHaveBeenCalledTimes(2);
    expect(f.controller.snapshot().message).toBeNull();
  });

  it.each(['stop', 'authorization', 'account-change'] as const)(
    'discards a late cleanup warning after %s',
    async (change) => {
      const release = deferred<void>();
      const onRefresh = vi.fn(() => release.promise);
      const f = await setup(onRefresh);
      await f.connect();
      if (change === 'stop') f.controller.stop();
      else if (change === 'authorization') await f.controller.signIn();
      else {
        f.secrets.set('grant-2', f.token('2', 'grant-2'));
        await f.store.mutate((local) => {
          local.connections['grant-2'] = { accountId: '2', revision: 1 };
          local.currentGrantId = 'grant-2';
        });
        f.client.status.mockResolvedValue(status('2', 'grant-2'));
        await f.controller.refresh();
      }
      const published = f.publish.mock.calls.length;
      const snapshot = f.controller.snapshot();
      release.reject(new Error('synthetic old cleanup failure'));
      await new Promise<void>((resolve) => setImmediate(resolve));
      expect(f.publish).toHaveBeenCalledTimes(published);
      expect(f.controller.snapshot()).toEqual(snapshot);
      expect(onRefresh).toHaveBeenCalledOnce();
    }
  );
});
