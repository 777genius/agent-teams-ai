// @vitest-environment node
import { createHash } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { downloadOpenCodePackage } from '../../../src/features/opencode-runtime-installer/main/infrastructure/nativePackageDownload';
import { downloadV2SupportArchive } from '../../../src/features/opencode-runtime-installer/main/infrastructure/v2SupportArchive';

// Each published progress re-renders the whole Provider settings page. A per-chunk
// flood kept the renderer busy for the entire download and starved CDP/UI input.
const CHUNKS = 5000;
const chunk = Buffer.alloc(16, 1);
const total = CHUNKS * chunk.length;

function stubChunkedDownload(contentLength: string | null): void {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => {
      let sent = 0;
      const body = new ReadableStream<Uint8Array>({
        pull(controller) {
          if (sent++ < CHUNKS) controller.enqueue(new Uint8Array(chunk));
          else controller.close();
        },
      });
      return new Response(body, {
        status: 200,
        headers: contentLength === null ? {} : { 'content-length': contentLength },
      });
    })
  );
}

describe('OpenCode download progress', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('publishes each visible V1 percent once instead of every chunk', async () => {
    stubChunkedDownload(String(total));
    const progress = vi.fn();
    const buffer = await downloadOpenCodePackage('https://example.test/opencode.tgz', progress);

    expect(buffer.length).toBe(total);
    const percents = progress.mock.calls.map(([value]) => value.percent);
    expect(percents.length).toBeLessThanOrEqual(101);
    expect(new Set(percents).size).toBe(percents.length);
    expect(percents.at(-1)).toBe(100);
  });

  it('publishes an unknown-length V1 download once', async () => {
    stubChunkedDownload(null);
    const progress = vi.fn();
    await downloadOpenCodePackage('https://example.test/opencode.tgz', progress);

    expect(progress).toHaveBeenCalledTimes(1);
    expect(progress.mock.calls[0][0]).toMatchObject({ phase: 'downloading', percent: undefined });
  });

  it('reports each whole V2 support archive percent once', async () => {
    stubChunkedDownload(String(total));
    const directory = await mkdtemp(path.join(os.tmpdir(), 'opencode-download-progress-'));
    try {
      const archive = Buffer.concat(Array.from({ length: CHUNKS }, () => chunk));
      const progress = vi.fn();
      await downloadV2SupportArchive(
        'https://example.test/support.zip',
        path.join(directory, 'support.zip'),
        { archive: { bytes: total, sha256: createHash('sha256').update(archive).digest('hex') } },
        progress
      );

      expect(progress.mock.calls.length).toBeLessThanOrEqual(101);
      expect(progress.mock.calls.at(-1)).toEqual([total, total]);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });
});
