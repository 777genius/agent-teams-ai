import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';

import type { FixtureCdp } from './cdp.ts';

interface FontResponse {
  requestId: string;
  frameId: string;
  url: string;
  finished: boolean;
  failed: boolean;
}

export interface PackagedFontReceipt {
  source: 'CDP Network Font response';
  pageUrl: string;
  frameId: string;
  requestId: string;
  url: string;
  bytes: number;
  sha256: string;
  completed: true;
}

/** Install before Network.enable/navigation: file:// has no Resource Timing entries,
 * and Network retains font response bytes before Chromium releases the decoded font buffer.
 * The observer belongs to this CDP connection and is retired with that connection.
 */
export function observePackagedFont(client: Pick<FixtureCdp, 'on' | 'send'>) {
  const fonts = new Map<string, FontResponse>();
  client.on('Network.responseReceived', (event) => {
    if (
      !isRecord(event) ||
      event.type !== 'Font' ||
      typeof event.requestId !== 'string' ||
      typeof event.frameId !== 'string' ||
      !isRecord(event.response) ||
      typeof event.response.url !== 'string' ||
      !/\/Allo[^/]*\.woff2(?:$|[?#])/.test(event.response.url)
    )
      return;
    fonts.set(event.requestId, {
      requestId: event.requestId,
      frameId: event.frameId,
      url: event.response.url,
      finished: false,
      failed: false,
    });
  });
  for (const method of ['Network.loadingFinished', 'Network.loadingFailed']) {
    client.on(method, (event) => {
      if (!isRecord(event) || typeof event.requestId !== 'string') return;
      const font = fonts.get(event.requestId);
      if (!font) return;
      if (method === 'Network.loadingFinished') font.finished = true;
      else font.failed = true;
    });
  }
  return async (expectedSha256: string): Promise<PackagedFontReceipt> => {
    const result = await client.send('Page.getFrameTree');
    assert(isRecord(result) && isRecord(result.frameTree) && isRecord(result.frameTree.frame));
    const frame = result.frameTree.frame;
    assert(typeof frame.id === 'string' && typeof frame.url === 'string');
    const page = new URL(frame.url);
    assert.equal(page.protocol, 'file:', 'Packaged font witness used a dev server');
    const bundle = new URL('.', page).href;
    const font = [...fonts.values()].find(
      (entry) =>
        entry.frameId === frame.id &&
        entry.finished &&
        !entry.failed &&
        new URL(entry.url).protocol === 'file:' &&
        new URL(entry.url).href.startsWith(bundle)
    );
    assert(font, 'Allo was not read from the actual offline bundle');
    const body = await client.send('Network.getResponseBody', { requestId: font.requestId });
    assert(
      isRecord(body) && typeof body.body === 'string' && body.base64Encoded === true,
      'Loaded Allo response bytes are unavailable'
    );
    const bytes = Buffer.from(body.body, 'base64');
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    assert.equal(sha256, expectedSha256, 'Packaged renderer used a different Allo asset');
    return {
      source: 'CDP Network Font response',
      pageUrl: page.href,
      frameId: frame.id,
      requestId: font.requestId,
      url: font.url,
      bytes: bytes.length,
      sha256,
      completed: true,
    };
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
