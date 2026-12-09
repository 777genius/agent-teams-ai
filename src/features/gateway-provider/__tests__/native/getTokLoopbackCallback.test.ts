// @vitest-environment node
import { describe, expect, it } from 'vitest';

import { getTokLoopbackCallback } from '../../main/infrastructure/getTokLoopbackCallback';

const state = 'synthetic-state-32-bytes-long-enough';
const issuer = 'https://gettok.example';

describe('native sign-in loopback receiver', () => {
  it('keeps the attempt pending for invalid correlation and accepts only its exact callback', async () => {
    const abort = new AbortController();
    const callback = await getTokLoopbackCallback({ state, issuer, signal: abort.signal });
    const url = new URL(callback.redirectUri);
    expect(url.hostname).toBe('127.0.0.1');
    expect(url.pathname).toBe('/gettok/callback');
    let accepted = false;
    void callback.result.then(
      () => {
        accepted = true;
      },
      () => undefined
    );
    try {
      const invalidQueries: Record<string, string>[] = [
        { state: 'wrong-state', iss: issuer, code: 'synthetic-code' },
        { state, iss: 'https://unrelated.example', code: 'synthetic-code' },
        { state, iss: issuer },
        { state, iss: issuer, code: 'synthetic-code', error: 'access_denied' },
        { state, iss: issuer, code: '', error: 'access_denied' },
        { state, iss: issuer, error: '' },
        { state, iss: issuer, error: ' ' },
      ];
      for (const query of invalidQueries) {
        const response = await fetch(`${url}?${new URLSearchParams(query)}`);
        expect(response.status).toBe(400);
      }
      const duplicated = await fetch(
        `${url}?${new URLSearchParams({ state, iss: issuer, code: 'a' })}&code=b`
      );
      expect(duplicated.status).toBe(400);
      expect(accepted).toBe(false);
      const response = await fetch(
        `${url}?${new URLSearchParams({ state, iss: issuer, code: 'synthetic-code' })}`
      );
      expect(response.status).toBe(200);
      expect(response.headers.get('cache-control')).toBe('no-store');
      expect(response.headers.get('content-security-policy')).toContain("default-src 'none'");
      expect(await callback.result).toBe('synthetic-code');
    } finally {
      callback.close();
    }
  });
  it('releases the listener on cancellation and refuses an already-aborted attempt', async () => {
    const abort = new AbortController();
    const callback = await getTokLoopbackCallback({ state, issuer, signal: abort.signal });
    const cancelled = expect(callback.result).rejects.toThrow('cancelled');
    abort.abort();
    await cancelled;
    await expect(getTokLoopbackCallback({ state, issuer, signal: abort.signal })).rejects.toThrow(
      'cancelled'
    );
  });
  it('settles an explicitly declined correlated attempt without yielding a code', async () => {
    const abort = new AbortController();
    const callback = await getTokLoopbackCallback({ state, issuer, signal: abort.signal });
    const declined = expect(callback.result).rejects.toThrow('declined');
    const response = await fetch(
      `${callback.redirectUri}?${new URLSearchParams({ state, iss: issuer, error: 'access_denied' })}`
    );
    expect(response.status).toBe(200);
    await declined;
    callback.close();
  });
  it('cancels while the TCP listener is still opening', async () => {
    const abort = new AbortController();
    const opening = getTokLoopbackCallback({ state, issuer, signal: abort.signal });
    abort.abort();
    await expect(opening).rejects.toThrow('cancelled');
  });
});
