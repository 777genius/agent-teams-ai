import { describe, expect, it } from 'vitest';

import {
  invalidatePendingCatalogReads,
  readPendingCatalog,
} from '../../../src/features/runtime-provider-management/main/adapters/output/capturedPendingCatalogReads';

import type { CapturedProviderManagement } from '@features/agent-backend/main';

interface Fake {
  target: CapturedProviderManagement;
  requests: unknown[];
  settle(value: unknown): void;
  fail(error: Error): void;
  retire(): void;
}

function fake(ids: { targetId?: string; profileId?: string; configRevision?: string } = {}): Fake {
  let settle!: (value: unknown) => void;
  let fail!: (error: Error) => void;
  const gate = new Promise((resolve, reject) => {
    settle = resolve;
    fail = reject;
  });
  let current = true;
  const requests: unknown[] = [];
  const target = {
    targetId: ids.targetId ?? 'TEST-target',
    profileId: ids.profileId ?? 'TEST-profile',
    configRevision: ids.configRevision ?? 'TEST-rev',
    isCurrent: () => current,
    request: async (_operation: string, payload: unknown) => {
      requests.push(payload);
      return gate;
    },
  } as unknown as CapturedProviderManagement;
  return { target, requests, settle, fail, retire: () => (current = false) };
}

const reply = { providers: [] };

describe('readPendingCatalog', () => {
  it('shares one Host request between identical concurrent reads and keeps nothing afterwards', async () => {
    const a = fake();
    const reads = [readPendingCatalog(a.target, {}), readPendingCatalog(fake().target, {})];
    a.settle(reply);
    await Promise.all(reads);
    expect(a.requests).toHaveLength(1);
    const again = fake();
    const next = readPendingCatalog(again.target, {});
    again.settle(reply);
    await next;
    expect(again.requests).toHaveLength(1);
  });

  it.each([
    ['payload', { targetId: 'TEST-target' }, { runtimeOnly: true }],
    ['target', { targetId: 'TEST-other-target' }, {}],
    ['profile', { profileId: 'TEST-other-profile' }, {}],
    ['config revision', { configRevision: 'TEST-other-rev' }, {}],
  ])('does not share reads that differ in %s', async (_name, ids, payload) => {
    const first = fake();
    const second = fake(ids);
    const reads = [
      readPendingCatalog(first.target, {}),
      readPendingCatalog(second.target, payload),
    ];
    first.settle(reply);
    second.settle(reply);
    await Promise.all(reads);
    expect(second.requests).toHaveLength(1);
  });

  it('does not let a read that follows a write join one begun before it', async () => {
    const before = fake();
    const early = readPendingCatalog(before.target, {});
    invalidatePendingCatalogReads();
    const after = fake();
    const late = readPendingCatalog(after.target, {});
    before.settle(reply);
    after.settle(reply);
    await Promise.all([early, late]);
    expect(after.requests).toHaveLength(1);
  });

  it('does not join a read whose own context has retired', async () => {
    const stale = fake();
    const first = readPendingCatalog(stale.target, {}).catch(() => undefined);
    stale.retire();
    const live = fake();
    const second = readPendingCatalog(live.target, {});
    live.settle(reply);
    stale.settle(reply);
    await Promise.all([first, second]);
    expect(live.requests).toHaveLength(1);
  });

  it('retries with its own context when the shared read failed after its owner retired', async () => {
    const owner = fake();
    const first = readPendingCatalog(owner.target, {}).catch(() => 'owner-refused');
    const waiter = fake();
    const joined = readPendingCatalog(waiter.target, {});
    owner.retire();
    owner.fail(new Error('forbidden'));
    waiter.settle(reply);
    expect(await first).toBe('owner-refused');
    expect(await joined).toBe(reply);
    expect(waiter.requests).toHaveLength(1);
  });

  it('propagates a failure to every waiter of a still-current read and then forgets it', async () => {
    const owner = fake();
    const reads = [readPendingCatalog(owner.target, {}), readPendingCatalog(fake().target, {})];
    owner.fail(new Error('TEST-down'));
    await expect(Promise.all(reads)).rejects.toThrow('TEST-down');
    const retry = fake();
    const next = readPendingCatalog(retry.target, {});
    retry.settle(reply);
    await next;
    expect(retry.requests).toHaveLength(1);
  });
});
