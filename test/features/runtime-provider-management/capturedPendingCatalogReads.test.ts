import { describe, expect, it } from 'vitest';

import { createPendingCatalogReads } from '../../../src/features/runtime-provider-management/main/adapters/output/capturedPendingCatalogReads';

import type { CapturedProviderManagement } from '@features/agent-backend/main';

function target(
  requests: { count: number; gate: Promise<unknown> },
  revision = 'TEST-rev'
) {
  return {
    targetId: 'TEST-target',
    profileId: 'TEST-profile',
    configRevision: revision,
    isCurrent: () => true,
    request: async () => {
      requests.count += 1;
      return requests.gate;
    },
  } as unknown as CapturedProviderManagement;
}

function gated() {
  let release!: (value: unknown) => void;
  const gate = new Promise((resolve) => (release = resolve));
  return { requests: { count: 0, gate }, release };
}

describe('createPendingCatalogReads', () => {
  it('shares one Host request between identical concurrent reads and keeps nothing afterwards', async () => {
    const { requests, release } = gated();
    const read = createPendingCatalogReads();
    const a = read(target(requests), {});
    const b = read(target(requests), {});
    release({ providers: [] });
    await Promise.all([a, b]);
    expect(requests.count).toBe(1);
    const again = read(target(requests), {});
    release({ providers: [] });
    await again;
    expect(requests.count).toBe(2);
  });

  it('does not share reads with different payload or config revision', async () => {
    const { requests, release } = gated();
    const read = createPendingCatalogReads();
    const reads = [
      read(target(requests), {}),
      read(target(requests), { runtimeOnly: true }),
      read(target(requests, 'TEST-rev-2'), {}),
    ];
    release({ providers: [] });
    await Promise.all(reads);
    expect(requests.count).toBe(3);
  });
});
