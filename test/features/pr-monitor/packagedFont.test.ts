import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

import { describe, expect, it, vi } from 'vitest';

import { observePackagedFont } from '../../../scripts/e2e/pr-monitor/packaged-font';
import { ORIGINAL_PIN } from '../../../scripts/e2e/pr-monitor/visual-original';

const require = createRequire(import.meta.url);
const font = readFileSync(
  path.join(
    path.dirname(require.resolve('@pr-monitor/react/inflight.css')),
    'assets/AlloVariable.woff2'
  )
);
const macPage =
  'file:///TEST/Agent%20Teams.app/Contents/Resources/app.asar/out/renderer/index.html';
const windowsPage = 'file:///C:/TEST/Agent%20Teams/resources/app.asar/out/renderer/index.html';

function fixture(pageUrl = macPage) {
  const listeners = new Map<string, (event: unknown) => void>();
  let body: unknown = { body: font.toString('base64'), base64Encoded: true };
  const client = {
    on: (method: string, callback: (event: unknown) => void) => {
      listeners.set(method, callback);
    },
    send: vi.fn(async (method: string, params?: Record<string, unknown>) => {
      if (method === 'Page.getFrameTree')
        return { frameTree: { frame: { id: 'TEST-main', url: pageUrl } } };
      expect(method).toBe('Network.getResponseBody');
      expect(params).toEqual({ requestId: 'TEST-font-request' });
      return body;
    }),
  };
  const witness = observePackagedFont(client);
  const url = new URL('./assets/AlloVariable-TEST.woff2', pageUrl).href;
  function received(overrides: Record<string, unknown> = {}) {
    listeners.get('Network.responseReceived')!({
      requestId: 'TEST-font-request',
      frameId: 'TEST-main',
      type: 'Font',
      response: { url },
      ...overrides,
    });
  }
  function finish() {
    listeners.get('Network.loadingFinished')!({ requestId: 'TEST-font-request' });
  }
  function fail() {
    listeners.get('Network.loadingFailed')!({ requestId: 'TEST-font-request' });
  }
  return {
    client,
    witness,
    received,
    finish,
    fail,
    url,
    setBody: (value: unknown) => {
      body = value;
    },
  };
}

describe('packaged Allo resource witness', () => {
  it.each([macPage, windowsPage])(
    'hashes the actual completed file Font response for %s',
    async (pageUrl) => {
      const f = fixture(pageUrl);
      f.received();
      f.finish();
      expect(await f.witness(ORIGINAL_PIN.fontSha256)).toEqual({
        source: 'CDP Network Font response',
        pageUrl,
        frameId: 'TEST-main',
        requestId: 'TEST-font-request',
        url: f.url,
        bytes: font.length,
        sha256: ORIGINAL_PIN.fontSha256,
        completed: true,
      });
      expect(f.client.send.mock.calls.map(([method]) => method)).toEqual([
        'Page.getFrameTree',
        'Network.getResponseBody',
      ]);
    }
  );

  it('requires a real observed Font response instead of trusting loaded CSS/font state alone', async () => {
    const f = fixture();
    await expect(f.witness(ORIGINAL_PIN.fontSha256)).rejects.toThrow('actual offline bundle');
    expect(f.client.send).toHaveBeenCalledTimes(1);
  });

  it.each([
    { frameId: 'TEST-other-frame' },
    { response: { url: 'https://TEST.invalid/AlloVariable.woff2' } },
    { response: { url: 'file:///TEST/other-bundle/AlloVariable.woff2' } },
    { type: 'Fetch' },
  ])('rejects a response outside the actual main-frame bundle Font load: %j', async (overrides) => {
    const f = fixture();
    f.received(overrides);
    f.finish();
    await expect(f.witness(ORIGINAL_PIN.fontSha256)).rejects.toThrow('actual offline bundle');
    expect(f.client.send).toHaveBeenCalledTimes(1);
  });

  it.each(['unfinished', 'failed'])('rejects a %s Font load', async (state) => {
    const f = fixture();
    f.received();
    if (state === 'failed') {
      f.finish();
      f.fail();
    }
    await expect(f.witness(ORIGINAL_PIN.fontSha256)).rejects.toThrow('actual offline bundle');
    expect(f.client.send).toHaveBeenCalledTimes(1);
  });

  it('rejects a successful font response whose actual bytes differ from the pinned Allo asset', async () => {
    const f = fixture();
    f.received();
    f.finish();
    f.setBody({ body: Buffer.from('TEST different font').toString('base64'), base64Encoded: true });
    await expect(f.witness(ORIGINAL_PIN.fontSha256)).rejects.toThrow('different Allo asset');
  });

  it('does not substitute an asset on disk when browser response bytes are unavailable', async () => {
    const f = fixture();
    f.received();
    f.finish();
    f.setBody({ body: '', base64Encoded: false });
    await expect(f.witness(ORIGINAL_PIN.fontSha256)).rejects.toThrow(
      'response bytes are unavailable'
    );
  });
});
