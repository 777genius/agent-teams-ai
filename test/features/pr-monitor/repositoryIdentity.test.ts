import { describe, expect, it, vi } from 'vitest';

import { readRepositoryIdentity } from '../../../src/features/pr-monitor/main/adapters/output/repositoryIdentity';

import type { GitHubTransport } from '@pr-monitor/github';

const repository = { provider: 'github' as const, owner: 'TEST', repo: 'fixture' };
function fixture() {
  const graphql = vi.fn<NonNullable<GitHubTransport['graphql']>>(async () => ({
    status: 200,
    headers: {},
    body: {
      data: {
        repository: {
          id: 'TEST-repository',
          defaultBranchRef: { name: 'main' },
          pullRequests: {
            nodes: [],
            pageInfo: { hasNextPage: true, endCursor: 'TEST-next-page' },
          },
        },
      },
    },
  }));
  const rest = vi.fn(async () => ({ status: 500, headers: {}, body: null }));
  const transport: GitHubTransport = Object.assign(rest, { graphql });
  return { transport, rest, graphql };
}

describe('account-bound repository identity witness', () => {
  it('uses exactly one supported inventory call even when inventory pagination is incomplete', async () => {
    const f = fixture();
    const signal = new AbortController().signal;
    expect(await readRepositoryIdentity(f.transport, repository, signal)).toEqual({
      ok: true,
      value: 'TEST-repository',
    });
    expect(f.rest).not.toHaveBeenCalled();
    expect(f.graphql).toHaveBeenCalledExactlyOnceWith({
      operation: 'repository-board-inventory',
      variables: {
        owner: 'TEST',
        name: 'fixture',
        states: ['OPEN'],
        first: 100,
        after: null,
      },
      signal,
    });
  });

  it.each([
    [401, 'unauthorized'],
    [403, 'forbidden'],
  ] as const)(
    'preserves authority failure %s without inventing an identity',
    async (status, kind) => {
      const f = fixture();
      f.graphql.mockResolvedValueOnce({ status, headers: {}, body: null });
      expect(
        await readRepositoryIdentity(f.transport, repository, new AbortController().signal)
      ).toMatchObject({ ok: false, error: { kind } });
    }
  );

  it('rejects missing identity and does not fall back to the repository slug', async () => {
    const f = fixture();
    f.graphql.mockResolvedValueOnce({
      status: 200,
      headers: {},
      body: { data: { repository: { id: '' } } },
    });
    expect(
      await readRepositoryIdentity(f.transport, repository, new AbortController().signal)
    ).toMatchObject({ ok: false });
  });

  it('does not start provider work for a retired connect attempt', async () => {
    const f = fixture();
    const controller = new AbortController();
    controller.abort();
    expect(await readRepositoryIdentity(f.transport, repository, controller.signal)).toMatchObject({
      ok: false,
      error: { kind: 'aborted' },
    });
    expect(f.graphql).not.toHaveBeenCalled();
    expect(f.rest).not.toHaveBeenCalled();
  });
});
