import { describe, expect, it, vi } from 'vitest';

import { parseProductionTarget } from '../../../src/features/pr-monitor/contracts';
import { observeProductionTarget } from '../../../src/features/pr-monitor/main/adapters/output/productionTarget';

import type { MetadataRead } from '../../../src/features/pr-monitor/main/adapters/output/publicMetadata';
import type { RepositoryBoardSnapshot } from '@pr-monitor/core';

const board: RepositoryBoardSnapshot = {
  repository: { provider: 'github', owner: 'TEST', repo: 'fixture' },
  repositoryId: 'repo',
  defaultBranch: 'main',
  generatedAt: '2026-11-30T12:00:00Z',
  windowStart: '2026-11-29T06:00:00Z',
  pullRequests: [],
  coverage: {
    openPullRequests: 'complete',
    historyPullRequests: 'complete',
    metadata: 'complete',
    reviewThreads: 'complete',
    timeline: 'complete',
  },
  issues: [],
};
const config = {
  version: 1,
  environment: 'production',
  registry: null,
  health: {
    url: 'https://health.example.org/status',
    commitField: 'revision',
    healthyField: 'ready',
  },
};

describe('configured native production evidence', () => {
  it('admits only bounded exact deployment job mappings and preserves older settings', () => {
    expect(parseProductionTarget(config)).not.toHaveProperty('deployment');
    const deployment = { workflowId: 42, jobNames: ['Deploy API', 'Deploy web'] };
    expect(parseProductionTarget({ ...config, deployment })).toMatchObject({ deployment });
    for (const invalid of [
      { workflowId: -1, jobNames: ['Deploy'] },
      { workflowId: '42', jobNames: ['Deploy'] },
      { workflowId: 42, jobNames: [] },
      { workflowId: 42, jobNames: ['Deploy', 'Deploy'] },
      { workflowId: 42, jobNames: [' Deploy'] },
      { workflowId: 42, jobNames: ['Deploy\nother'] },
      { workflowId: 42, jobNames: Array.from({ length: 26 }, (_, index) => `job-${index}`) },
    ])
      expect(parseProductionTarget({ ...config, deployment: invalid })).toBeUndefined();
  });
  it.each([
    'http://health.example.org/status',
    'https://127.0.0.1/status',
    'https://[::ffff:127.0.0.1]/status',
    'https://health.example.org:8443/',
    'https://user:secret@health.example.org/',
    'https://health.example.org/?token=secret',
    'https://health.example.org/#fragment',
    'https://service.local/status',
  ])('rejects unsafe health configuration %s before network use', (url) => {
    expect(parseProductionTarget({ ...config, health: { ...config.health, url } })).toBeUndefined();
  });
  it('uses only configured JSON fields and never sends ambient credentials', async () => {
    const parsed = parseProductionTarget(config);
    expect(parsed).toBeTruthy();
    const commit = 'a'.repeat(40);
    const network = vi.fn<MetadataRead>(async () => ({
      status: 200,
      body: { revision: commit, ready: true, token: 'TEST-private' },
      headers: {},
      digest: null,
    }));
    const result = await observeProductionTarget(
      parsed!,
      board,
      new AbortController().signal,
      network
    );
    expect(result?.health).toMatchObject({ commit, healthy: true });
    expect(network).toHaveBeenCalledTimes(1);
    expect(network.mock.calls[0]?.[0]).not.toHaveProperty('registryToken');
    expect(JSON.stringify(result)).not.toContain('TEST-private');
  });
  it('does not interpret string health values or unavailable responses as healthy', async () => {
    const parsed = parseProductionTarget(config)!;
    const network = vi.fn<MetadataRead>(async () => ({
      status: 200,
      body: { revision: 'a'.repeat(7), ready: 'true' },
      headers: {},
      digest: null,
    }));
    const result = await observeProductionTarget(
      parsed,
      board,
      new AbortController().signal,
      network
    );
    expect(result?.health).toMatchObject({ commit: null, healthy: null });
    network.mockRejectedValueOnce(new Error('private network error'));
    expect(
      (await observeProductionTarget(parsed, board, new AbortController().signal, network))?.health
    ).toMatchObject({ commit: null, healthy: null });
  });
  it('performs no read for unconfigured sources or an already cancelled request', async () => {
    const network = vi.fn<MetadataRead>();
    const signal = new AbortController();
    const empty = parseProductionTarget({
      version: 1,
      environment: 'staging',
      registry: null,
      health: null,
    })!;
    expect(await observeProductionTarget(empty, board, signal.signal, network)).toMatchObject({
      health: null,
      registry: null,
    });
    signal.abort();
    expect(
      await observeProductionTarget(parseProductionTarget(config)!, board, signal.signal, network)
    ).toBeNull();
    expect(network).not.toHaveBeenCalled();
  });
});
