import { createHash } from 'node:crypto';

import { describe, expect, it, vi } from 'vitest';

import {
  parseProductionTarget,
  summarizeProductionTarget,
} from '../../../src/features/pr-monitor/contracts';
import { observeProductionTarget } from '../../../src/features/pr-monitor/main/adapters/output/productionTarget';
import { accuracyBoard } from './observedAccuracyFixtures';

import type {
  MetadataRead,
  MetadataResponse,
} from '../../../src/features/pr-monitor/main/adapters/output/publicMetadata';

const commit = 'b'.repeat(40);
const images = ['test/application', 'test/worker', 'test/web', 'test/sidecar'];
const imageType = 'application/vnd.oci.image.manifest.v1+json';
const configuration = {
  version: 1,
  environment: 'production',
  registry: { image: images[0], tagMode: 'full-sha', additionalImages: [images[1]] },
  health: {
    url: 'https://health.example.org/status',
    commitField: 'commit',
    healthyField: 'healthy',
  },
};

function board() {
  const value = accuracyBoard();
  return {
    ...value,
    pullRequests: value.pullRequests.map((pr) => ({
      ...pr,
      state: 'merged' as const,
      mergedAt: value.generatedAt,
      mergeCommitSha: commit,
    })),
  };
}

function json(body: unknown, contentType = 'application/json'): MetadataResponse {
  const digest = 'sha256:' + createHash('sha256').update(JSON.stringify(body)).digest('hex');
  return {
    status: 200,
    body,
    digest,
    headers: { 'content-type': contentType, 'docker-content-digest': digest },
  };
}

function manifest(image: string, revision = commit): MetadataResponse {
  return json(
    {
      schemaVersion: 2,
      mediaType: imageType,
      annotations: {
        'org.opencontainers.image.revision': revision,
        'org.opencontainers.image.title': image,
      },
      layers: [{ digest: 'sha256:' + 'a'.repeat(64), size: 100 + images.indexOf(image) }],
    },
    imageType
  );
}

function network(failed?: string) {
  return vi.fn<MetadataRead>(async ({ url }) => {
    if (url.hostname === 'health.example.org') return json({ commit, healthy: true });
    expect(url.origin).toBe('https://ghcr.io');
    const image = images.find((value) => url.pathname.startsWith('/v2/' + value + '/manifests/'));
    expect(image).toBeDefined();
    if (image === failed) throw new Error('TEST private registry diagnostic');
    return manifest(image!);
  });
}

describe('bounded production images under one target', () => {
  it('preserves legacy settings and admits at most four distinct configured images', () => {
    const legacy = { ...configuration, registry: { image: images[0], tagMode: 'full-sha' } };
    expect(parseProductionTarget(legacy)).toEqual(legacy);
    expect(parseProductionTarget(configuration)).toEqual(configuration);
    const four = {
      ...configuration,
      registry: { ...configuration.registry, additionalImages: images.slice(1) },
    };
    expect(parseProductionTarget(four)).toEqual(four);
    expect(summarizeProductionTarget(parseProductionTarget(four)!)).toMatchObject({
      image: images[0],
      additionalImages: images.slice(1),
      tagMode: 'full-sha',
    });
    for (const additionalImages of [
      null,
      'test/worker',
      new Array<string>(1),
      [images[0]],
      [images[1], images[1]],
      ['../worker'],
      ['https://ghcr.io/test/worker'],
      [...images.slice(1), 'test/fifth'],
    ]) {
      expect(
        parseProductionTarget({
          ...configuration,
          registry: { ...configuration.registry, additionalImages },
        })
      ).toBeUndefined();
    }
  });

  it('collects distinct image digests with one unchanged target health observation', async () => {
    const read = network();
    const result = await observeProductionTarget(
      parseProductionTarget(configuration)!,
      board(),
      new AbortController().signal,
      read
    );
    expect(result?.registry).toMatchObject({
      image: images[0],
      commit,
      commitMatch: 'revision-matched',
      candidate: { digest: manifest(images[0]!).digest },
    });
    expect(result?.registries).toMatchObject([
      {
        image: images[1],
        commit,
        commitMatch: 'revision-matched',
        candidate: { digest: manifest(images[1]!).digest },
      },
    ]);
    expect(result?.health).toMatchObject({ commit, healthy: true });
    expect(read).toHaveBeenCalledTimes(5);
  });

  it('reads every image at the Core-selected shipping commit and rejects foreign shipping proof', async () => {
    const value = board();
    const buildCommit = 'c'.repeat(40);
    const shipping = {
      repositoryId: value.repositoryId,
      defaultBranch: 'main',
      observedAt: value.generatedAt,
      coverage: 'complete' as const,
      policy: { deployment: { workflowId: 42, jobNames: ['Deploy'] } },
      runs: [
        {
          run: {
            ...value.pullRequests[0]!.ci!.runs[0]!,
            id: 42,
            workflowId: 42,
            nodeId: 'TEST-shipping-run',
            repositoryId: value.repositoryId,
            headRepositoryId: value.repositoryId,
            event: 'push',
            headBranch: 'main',
            headSha: buildCommit,
            createdAt: value.generatedAt,
          },
          commitHistory: {
            repositoryId: value.repositoryId,
            headSha: buildCommit,
            commits: [buildCommit, commit],
            coverage: 'partial' as const,
          },
          deployments: [],
        },
      ],
    };
    for (const [repositoryId, expected] of [
      [value.repositoryId, buildCommit],
      ['TEST-foreign', commit],
    ] as const) {
      const read = vi.fn<MetadataRead>(async ({ url }) => {
        if (url.hostname === 'health.example.org') return json({ commit: expected, healthy: true });
        expect([expected, 'latest']).toContain(url.pathname.split('/').at(-1));
        const image = images.find((item) =>
          url.pathname.startsWith('/v2/' + item + '/manifests/')
        )!;
        return manifest(image, expected);
      });
      const result = await observeProductionTarget(
        parseProductionTarget(configuration)!,
        {
          ...value,
          shipping: { ...shipping, repositoryId },
        },
        new AbortController().signal,
        read
      );
      expect([result?.registry, ...(result?.registries ?? [])].map((item) => item?.commit)).toEqual(
        [expected, expected]
      );
      expect(read).toHaveBeenCalledTimes(5);
    }
  });

  it.each(images.slice(0, 2))(
    'retains the healthy sibling and health when %s fails',
    async (failed) => {
      const read = network(failed);
      const result = await observeProductionTarget(
        parseProductionTarget(configuration)!,
        board(),
        new AbortController().signal,
        read
      );
      const observed = [result?.registry, ...(result?.registries ?? [])];
      expect(observed).toHaveLength(2);
      expect(observed.find((item) => item?.image === failed)).toMatchObject({
        candidate: null,
        latest: null,
        commitMatch: 'unknown',
        relation: 'unknown',
      });
      expect(observed.find((item) => item?.image !== failed)?.candidate).not.toBeNull();
      expect(result?.health).toMatchObject({ commit, healthy: true });
      expect(JSON.stringify(result)).not.toContain('private registry diagnostic');
    }
  );

  it('bounds concurrent image requests while retaining all four configured observations', async () => {
    let release!: () => void;
    let entered!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const firstBatch = new Promise<void>((resolve) => {
      entered = resolve;
    });
    let active = 0;
    let peak = 0;
    const observed: string[] = [];
    const read = vi.fn<MetadataRead>(async (request) => {
      if (request.url.hostname === 'health.example.org') return json({ commit, healthy: true });
      const image = images.find((value) =>
        request.url.pathname.startsWith('/v2/' + value + '/manifests/')
      )!;
      observed.push(image);
      peak = Math.max(peak, ++active);
      if (observed.length === 2) entered();
      await gate;
      active--;
      return manifest(image);
    });
    const parsed = parseProductionTarget({
      ...configuration,
      registry: { ...configuration.registry, additionalImages: images.slice(1) },
    })!;
    const pending = observeProductionTarget(parsed, board(), new AbortController().signal, read);
    await firstBatch;
    expect(observed).toEqual(images.slice(0, 2));
    release();
    const result = await pending;
    expect([result?.registry, ...(result?.registries ?? [])].map((item) => item?.image)).toEqual(
      images
    );
    expect(peak).toBe(2);
    expect(read).toHaveBeenCalledTimes(9);
  });

  it('does not start queued images or publish observations after the grant is cancelled', async () => {
    const controller = new AbortController();
    let entered!: () => void;
    const firstBatch = new Promise<void>((resolve) => {
      entered = resolve;
    });
    let imageCalls = 0;
    const read = vi.fn<MetadataRead>(async ({ url, signal }) => {
      if (url.hostname === 'health.example.org') return json({ commit, healthy: true });
      if (++imageCalls === 2) entered();
      return new Promise((_, reject) =>
        signal.addEventListener('abort', () => reject(new Error('TEST cancelled')), { once: true })
      );
    });
    const parsed = parseProductionTarget({
      ...configuration,
      registry: { ...configuration.registry, additionalImages: images.slice(1) },
    })!;
    const pending = observeProductionTarget(parsed, board(), controller.signal, read);
    await firstBatch;
    controller.abort();
    expect(await pending).toBeNull();
    expect(imageCalls).toBe(2);
  });

  it('lets the free read slot collect other images while one image remains delayed', async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const seen = new Set<string>();
    const read = vi.fn<MetadataRead>(async ({ url }) => {
      if (url.hostname === 'health.example.org') return json({ commit, healthy: true });
      const image = images.find((value) =>
        url.pathname.startsWith('/v2/' + value + '/manifests/')
      )!;
      seen.add(image);
      if (image === images[0]) await gate;
      return manifest(image);
    });
    const parsed = parseProductionTarget({
      ...configuration,
      registry: { ...configuration.registry, additionalImages: images.slice(1) },
    })!;
    const pending = observeProductionTarget(parsed, board(), new AbortController().signal, read);
    try {
      await vi.waitFor(() => expect([...seen]).toEqual(images), { timeout: 500, interval: 5 });
    } finally {
      release();
      await pending;
    }
  });
});
