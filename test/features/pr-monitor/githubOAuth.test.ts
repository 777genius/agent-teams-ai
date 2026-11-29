import { describe, expect, it, vi } from 'vitest';

import {
  createDeviceAuthorization,
  GitHubAuthorizationError,
} from '../../../src/features/pr-monitor/core/application/deviceAuthorization';
import { createGitHubAccounts } from '../../../src/features/pr-monitor/main/composition/githubAccounts';
import { createGitHubDeviceIssuer } from '../../../src/features/pr-monitor/main/infrastructure/githubOAuth';

const configuration = {
  clientId: 'TEST_CLIENT_ID',
  scope: '',
  permissionNotice: 'TEST GitHub App read permissions',
};
const deviceCode = {
  device_code: 'TEST_PRIVATE_DEVICE',
  user_code: 'TEST-CODE',
  verification_uri: 'https://github.com/login/device',
  expires_in: 900,
  interval: 5,
};
const access = {
  access_token: 'TEST_PRIVATE_ACCESS',
  refresh_token: 'TEST_PRIVATE_REFRESH',
  token_type: 'bearer',
  expires_in: 3600,
  refresh_token_expires_in: 7200,
};

function responses(...values: Response[]) {
  return vi.fn<typeof fetch>(async () => {
    const response = values.shift();
    if (!response) throw new Error('TEST_UNEXPECTED_REQUEST');
    return response;
  });
}

function accountFixture(fetcher: typeof fetch) {
  const readers = {
    get: vi.fn(async () => {
      throw new Error('TEST_UNEXPECTED_READER');
    }),
    dispose: vi.fn(),
  };
  const store = {
    read: vi.fn(async () => ({
      clientId: configuration.clientId,
      accountId: '123',
      accessToken: 'TEST_OLD_ACCESS',
      refreshToken: 'TEST_OLD_REFRESH',
      expiresAt: 0,
      refreshExpiresAt: 3_700_000,
    })),
    save: vi.fn(async () => {}),
    clear: vi.fn(async () => {}),
  };
  const accounts = createGitHubAccounts({
    readers,
    store,
    configuration,
    issuer: createGitHubDeviceIssuer(fetcher),
    cliAccount: async () => null,
    now: () => 10_000,
  });
  return { accounts, store, readers };
}

describe('bounded GitHub device issuer responses', () => {
  it('preserves terminal HTTP 401 when response cleanup rejects', async () => {
    const cancel = vi.fn(async () => {
      throw new Error('TEST_CLEANUP_FAILED');
    });
    const response = new Response(new ReadableStream({ cancel }), { status: 401 });
    const fetcher = vi.fn<typeof fetch>(async () => response);
    await expect(
      createGitHubDeviceIssuer(fetcher).identity('TEST_TOKEN', new AbortController().signal)
    ).rejects.toBeInstanceOf(GitHubAuthorizationError);
    expect(cancel).toHaveBeenCalledOnce();
  });

  it.each([
    { status: 200, failure: 'size' },
    { status: 200, failure: 'utf8' },
    { status: 400, failure: 'size' },
    { status: 400, failure: 'utf8' },
  ])(
    'cancels an unfinished $failure HTTP $status response without masking its original failure',
    async ({ status, failure }) => {
      const cancel = vi.fn(async () => {
        throw new Error('TEST_CLEANUP_FAILED');
      });
      const response = new Response(
        new ReadableStream({
          start(controller) {
            controller.enqueue(failure === 'size' ? new Uint8Array(65_537) : new Uint8Array([255]));
          },
          cancel,
        }),
        { status }
      );
      const fetcher = vi.fn<typeof fetch>(async () => response);
      const pending = createGitHubDeviceIssuer(fetcher).request({}, new AbortController().signal);
      if (failure === 'size') await expect(pending).rejects.toThrow('Invalid sign-in response.');
      else await expect(pending).rejects.toBeInstanceOf(TypeError);
      expect(cancel).toHaveBeenCalledOnce();
    }
  );

  it.each([
    { name: 'malformed JSON', body: '{' },
    { name: 'non-string error', body: JSON.stringify({ error: 42 }) },
    { name: 'empty error', body: JSON.stringify({ error: '' }) },
    { name: 'unbounded error', body: JSON.stringify({ error: 'x'.repeat(129) }) },
    { name: 'token success', body: JSON.stringify(access) },
    { name: 'device success', body: JSON.stringify(deviceCode) },
  ])('rejects HTTP 400 $name instead of accepting provider data', async ({ body }) => {
    const fetcher = responses(new Response(body, { status: 400 }));
    const issuer = createGitHubDeviceIssuer(fetcher);
    await expect(issuer.exchange({}, new AbortController().signal)).rejects.toBeInstanceOf(Error);
  });

  it('returns only the validated OAuth error and polling interval from HTTP 400', async () => {
    const fetcher = responses(
      Response.json(
        {
          error: 'slow_down',
          interval: 15,
          error_description: 'TEST_PRIVATE_PROVIDER_DETAIL',
          access_token: 'TEST_PRIVATE_UNTRUSTED_TOKEN',
        },
        { status: 400 }
      )
    );
    await expect(
      createGitHubDeviceIssuer(fetcher).exchange({}, new AbortController().signal)
    ).resolves.toEqual({ error: 'slow_down', interval: 15 });
  });

  it('does not accept OAuth error bodies from the user identity endpoint', async () => {
    const fetcher = responses(Response.json({ error: 'invalid_grant' }, { status: 400 }));
    await expect(
      createGitHubDeviceIssuer(fetcher).identity('TEST_ACCESS', new AbortController().signal)
    ).rejects.toThrow('GitHub sign-in failed.');
  });
});

describe('OAuth HTTP errors through the application', () => {
  it('honors HTTP 400 pending and slow_down until device authorization succeeds', async () => {
    let now = 0;
    const fetcher = responses(
      Response.json(deviceCode),
      Response.json({ error: 'authorization_pending' }, { status: 400 }),
      Response.json({ error: 'slow_down', interval: 15 }, { status: 400 }),
      Response.json(access),
      Response.json({ id: 123 })
    );
    const save = vi.fn(async () => {});
    const flow = createDeviceAuthorization({
      configuration,
      issuer: createGitHubDeviceIssuer(fetcher),
      now: () => now,
      newId: () => 'TEST_ATTEMPT',
      save,
    });
    const begun = await flow.begin();
    if (!begun.ok) throw new Error('TEST_BEGIN_FAILED');
    now = 5000;
    expect(await flow.poll(begun.value.attemptId)).toEqual({
      ok: true,
      value: { status: 'pending', retryAt: new Date(10_000).toISOString() },
    });
    now = 10_000;
    expect(await flow.poll(begun.value.attemptId)).toEqual({
      ok: true,
      value: { status: 'pending', retryAt: new Date(25_000).toISOString() },
    });
    now = 24_999;
    await flow.poll(begun.value.attemptId);
    expect(fetcher).toHaveBeenCalledTimes(3);
    now = 25_000;
    expect(await flow.poll(begun.value.attemptId)).toEqual({
      ok: true,
      value: { status: 'connected' },
    });
    expect(save).toHaveBeenCalledOnce();
    expect(fetcher).toHaveBeenCalledTimes(5);
  });

  it.each(['bad_refresh_token', 'invalid_grant'])(
    'returns to sign-in after HTTP 400 %s without rereading a retired credential',
    async (error) => {
      const fetcher = responses(Response.json({ error }, { status: 400 }));
      const f = accountFixture(fetcher);
      for (let attempt = 0; attempt < 2; attempt++) {
        expect(await f.accounts.connect(new AbortController().signal)).toMatchObject({
          error: { kind: 'sign_in_required' },
        });
      }
      expect(fetcher).toHaveBeenCalledOnce();
      expect(f.store.read).toHaveBeenCalledOnce();
      expect(f.store.save).not.toHaveBeenCalled();
      expect(f.readers.get).not.toHaveBeenCalled();
      expect(String(fetcher.mock.calls[0]?.[1]?.body)).not.toContain('client_secret');
    }
  );

  it('keeps HTTP 503 retryable even when its body contains a terminal OAuth error', async () => {
    const fetcher = responses(
      Response.json({ error: 'invalid_grant' }, { status: 503 }),
      Response.json(access),
      Response.json({ id: 123 }),
      Response.json({ id: 123 })
    );
    const f = accountFixture(fetcher);
    expect(await f.accounts.connect(new AbortController().signal)).toMatchObject({
      error: { kind: 'offline' },
    });
    expect(await f.accounts.connect(new AbortController().signal)).toMatchObject({ ok: true });
    expect(f.store.read).toHaveBeenCalledOnce();
    expect(f.store.save).toHaveBeenCalledOnce();
  });
});
