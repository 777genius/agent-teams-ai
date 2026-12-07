/** Raw provider facts shared by the CLI and OAuth boundaries; no projected board data. */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';

import {
  PRODUCTION_HEAD,
  PRODUCTION_SHA,
  SHIPPING_PARENT_SHA,
  productionTime,
} from './production-fixture.ts';

import type { FixtureState } from './fixture-state.ts';

export type FixtureRepository = 'fixture' | 'other-fixture';
export const QUEUE_HEAD = '6'.repeat(40);
export const REQUEUE_HEAD = '7'.repeat(40);
export const QUEUE_MERGE = '8'.repeat(40);
export const INVENTORY_OPEN_COUNT = 301;
export const ETA_PR = 9;

export function repositoryIdentity(repository: FixtureRepository) {
  return repository === 'fixture'
    ? { id: 17, node_id: 'TEST-repository-node' }
    : { id: 18, node_id: 'TEST-secondary-repository-node' };
}

export function fixtureRepository(value: unknown): FixtureRepository {
  assert(typeof value === 'string');
  const name = value.toLowerCase();
  assert(name === 'fixture' || name === 'other-fixture', 'Escaped owned TEST repositories');
  return name;
}

export function fixtureTime(state: FixtureState, offsetMs = 0): string {
  return new Date(
    Date.parse(state.productionAt ?? '2026-11-28T12:00:00Z') + offsetMs
  ).toISOString();
}

export function primaryHead(state: FixtureState, repository: FixtureRepository): string {
  return repository === 'other-fixture'
    ? (state.secondaryHeadSha ?? '9'.repeat(40))
    : state.phase === 'pushed'
      ? 'c'.repeat(40)
      : (state.headSha ?? 'a'.repeat(40));
}

export function isQueuePhase(state: FixtureState): boolean {
  return state.phase.startsWith('queue-');
}

export function rawPulls(state: FixtureState, repository: FixtureRepository) {
  const secondary = repository === 'other-fixture';
  const identity = repositoryIdentity(repository);
  const primary = {
    id: `${secondary ? 'PR_B' : 'PR'}_node_3`,
    number: 3,
    title: secondary ? 'TEST secondary project pull request' : 'TEST deterministic pull request',
    url: `https://github.com/TEST/${repository}/pull/3`,
    state: 'OPEN',
    isDraft: false,
    createdAt: fixtureTime(state, -120_000),
    updatedAt: fixtureTime(state),
    closedAt: null as string | null,
    mergedAt: null as string | null,
    headRefName: 'TEST-topic',
    baseRefName: 'main',
    headRefOid: primaryHead(state, repository),
    baseRefOid: (secondary ? state.secondaryBaseSha : state.baseSha) ?? 'b'.repeat(40),
    headRepository: { id: identity.node_id, nameWithOwner: `TEST/${repository}` },
    author: { login: 'TEST-contributor' },
    additions: 5,
    deletions: 2,
    changedFiles: 1,
    mergeCommit: null as { oid: string } | null,
    mergeable: 'MERGEABLE',
    mergeStateStatus: 'CLEAN',
  };
  if (secondary) return [primary];
  if (state.phase.startsWith('eta-'))
    return [
      {
        ...primary,
        id: `PR_node_${ETA_PR}`,
        number: ETA_PR,
        title: 'TEST observed forecast pull request',
        url: `https://github.com/TEST/fixture/pull/${ETA_PR}`,
      },
    ];
  if (isQueuePhase(state)) {
    const forkSha = '4'.repeat(40);
    const extra = [
      {
        ...primary,
        id: 'PR_node_6',
        number: 6,
        title: 'TEST proven stacked child',
        headRefName: 'TEST-stacked-child',
        headRefOid: '1'.repeat(40),
        baseRefName: primary.headRefName,
        baseRefOid: primary.headRefOid,
      },
      {
        ...primary,
        id: 'PR_node_7',
        number: 7,
        title: 'TEST foreign fork branch',
        headRefName: 'TEST-only-fork',
        headRefOid: forkSha,
        headRepository: { id: 'TEST-fork-repository-node', nameWithOwner: 'TEST-fork/fixture' },
      },
      {
        ...primary,
        id: 'PR_node_8',
        number: 8,
        title: 'TEST unproven fork parent',
        headRefName: 'TEST-unproven-child',
        headRefOid: '2'.repeat(40),
        baseRefName: 'TEST-only-fork',
        baseRefOid: forkSha,
      },
    ].map((pull) => ({ ...pull, url: `https://github.com/TEST/fixture/pull/${pull.number}` }));
    const first =
      state.phase === 'queue-merged'
        ? {
            ...primary,
            state: 'MERGED',
            closedAt: fixtureTime(state, 180_000),
            mergedAt: fixtureTime(state, 180_000),
            updatedAt: fixtureTime(state, 180_000),
            mergeCommit: { oid: QUEUE_MERGE },
          }
        : primary;
    return [first, ...extra];
  }
  if (state.phase === 'inventory') {
    const extra = Array.from({ length: INVENTORY_OPEN_COUNT - 1 }, (_, index) => {
      const number = 1000 + index;
      return {
        ...primary,
        id: `PR_node_${number}`,
        number,
        title:
          index === 0
            ? 'TEST oldest open 2020'
            : index === 1
              ? 'TEST release branch draft'
              : `TEST paginated pull request ${number}`,
        url: `https://github.com/TEST/fixture/pull/${number}`,
        createdAt:
          index === 0 ? '2020-01-01T00:00:00Z' : fixtureTime(state, -3_600_000 - index * 1000),
        updatedAt: index === 0 ? '2020-01-01T00:00:00Z' : fixtureTime(state, -index * 1000),
        isDraft: index === 1,
        headRefName: index === 2 ? 'TEST-topic' : `TEST-page-${number}`,
        baseRefName: index === 1 ? 'release/TEST' : 'main',
        headRefOid: createHash('sha1').update(`TEST-source-head-${number}`).digest('hex'),
        headRepository:
          index === 2
            ? { id: 'TEST-fork-repository-node', nameWithOwner: 'TEST-fork/fixture' }
            : primary.headRepository,
      };
    });
    return [
      primary,
      ...extra,
      ...[900, 901].map((number) => ({
        ...primary,
        id: `PR_node_${number}`,
        number,
        state: number === 900 ? 'MERGED' : 'CLOSED',
        title: number === 900 ? 'TEST recently merged inventory' : 'TEST recently closed inventory',
        url: `https://github.com/TEST/fixture/pull/${number}`,
        headRefOid: createHash('sha1').update(`TEST-history-head-${number}`).digest('hex'),
        headRefName: `TEST-history-${number}`,
        closedAt: fixtureTime(state),
        mergedAt: number === 900 ? fixtureTime(state) : null,
        mergeCommit: number === 900 ? { oid: '5'.repeat(40) } : null,
      })),
    ];
  }
  const mergedAt = productionTime(state);
  return mergedAt
    ? [
        primary,
        {
          ...primary,
          id: 'PR_node_4',
          number: 4,
          title: 'TEST merged production change',
          url: 'https://github.com/TEST/fixture/pull/4',
          state: 'MERGED',
          createdAt: mergedAt,
          updatedAt: mergedAt,
          closedAt: mergedAt,
          mergedAt,
          headRefName: 'TEST-production-topic',
          headRefOid: PRODUCTION_HEAD,
          mergeCommit: { oid: PRODUCTION_SHA },
        },
        ...(state.shippingEvidence
          ? [
              {
                ...primary,
                id: 'PR_node_5',
                number: 5,
                title: 'TEST earlier merged companion',
                url: 'https://github.com/TEST/fixture/pull/5',
                state: 'MERGED',
                createdAt: fixtureTime(state, -180_000),
                updatedAt: fixtureTime(state, -60_000),
                closedAt: fixtureTime(state, -60_000),
                mergedAt: fixtureTime(state, -60_000),
                headRefName: 'TEST-companion-topic',
                headRefOid: '5'.repeat(40),
                mergeCommit: { oid: SHIPPING_PARENT_SHA },
              },
            ]
          : []),
      ]
    : [primary];
}

export function rawQueue(state: FixtureState, repository: FixtureRepository) {
  if (repository !== 'fixture') return null;
  if (!isQueuePhase(state))
    return state.phase === 'inventory' || state.phase.startsWith('eta-')
      ? null
      : { id: 'TEST-queue-entry', position: 2, state: 'MERGEABLE', estimatedTimeToMerge: 180 };
  if (['queue-ready', 'queue-ejected', 'queue-merged'].includes(state.phase)) return null;
  const requeued = state.phase === 'queue-requeued' || state.phase === 'queue-succeeded';
  return {
    id: requeued ? 'TEST-queue-entry-2' : 'TEST-queue-entry-1',
    position: requeued ? 1 : 2,
    state: 'MERGEABLE',
    estimatedTimeToMerge: 180,
    enqueuedAt: fixtureTime(state, requeued ? 120_000 : 0),
    headCommit: {
      oid: requeued ? REQUEUE_HEAD : QUEUE_HEAD,
      repository: { id: repositoryIdentity(repository).node_id },
    },
  };
}

type RawPull = ReturnType<typeof rawPulls>[number];

function detail(state: FixtureState, repository: FixtureRepository, pull: RawPull | undefined) {
  assert(pull, 'Unknown TEST pull request detail node');
  const number = pull.number;
  const legacy =
    repository === 'fixture' &&
    number === 3 &&
    !isQueuePhase(state) &&
    !state.phase.startsWith('eta-') &&
    state.phase !== 'inventory';
  const event = (type: string, id: string, offset: number) => ({
    __typename: type,
    id,
    createdAt: fixtureTime(state, offset),
    actor: { login: 'TEST-maintainer' },
  });
  const timeline = [];
  if (legacy || (number === 3 && isQueuePhase(state) && state.phase !== 'queue-ready'))
    timeline.push(event('AddedToMergeQueueEvent', 'TEST-enqueue-event-1', 0));
  if (
    number === 3 &&
    ['queue-ejected', 'queue-requeued', 'queue-succeeded', 'queue-merged'].includes(state.phase)
  )
    timeline.push({
      ...event('RemovedFromMergeQueueEvent', 'TEST-ejection-event', 90_000),
      reason: 'TEST merge group cancelled',
    });
  if (number === 3 && ['queue-requeued', 'queue-succeeded', 'queue-merged'].includes(state.phase))
    timeline.push(event('AddedToMergeQueueEvent', 'TEST-enqueue-event-2', 120_000));
  if (pull.state === 'MERGED')
    timeline.push({
      ...event('MergedEvent', `TEST-merged-${number}`, 0),
      createdAt: pull.mergedAt,
    });
  if (pull.state === 'CLOSED') timeline.push(event('ClosedEvent', `TEST-closed-${number}`, 0));
  return {
    id: pull.id,
    mergeQueueEntry: number === 3 ? rawQueue(state, repository) : null,
    reviewThreads: {
      totalCount: legacy ? 1 : 0,
      pageInfo: { hasNextPage: false },
      nodes: legacy
        ? [
            {
              id: 'TEST-review-thread',
              isResolved: false,
              isOutdated: false,
              path: 'src/index.ts',
              line: 8,
              comments: {
                pageInfo: { hasNextPage: false },
                nodes: [
                  {
                    id: 'TEST-review-comment',
                    author: { login: 'TEST-reviewer' },
                    body: 'Please handle this edge case.',
                    createdAt: fixtureTime(state),
                    url: 'https://github.com/TEST/fixture/pull/3#discussion_r1',
                  },
                ],
              },
            },
          ]
        : [],
    },
    timelineItems: { pageInfo: { hasPreviousPage: false }, nodes: timeline },
  };
}

export function graphqlFixture(
  state: FixtureState,
  request: { query: string; variables: Record<string, unknown> }
) {
  if (request.query.includes('RepositoryBoardInventory')) {
    assert(
      typeof request.variables.owner === 'string' &&
        request.variables.owner.toLowerCase() === 'test'
    );
    const repository = fixtureRepository(request.variables.name);
    assert.equal(request.variables.first, 100);
    const states = request.variables.states;
    assert(
      Array.isArray(states) &&
        states.every((value) => ['OPEN', 'CLOSED', 'MERGED'].includes(String(value)))
    );
    const history = !states.includes('OPEN');
    const pulls = rawPulls(state, repository).filter((pull) => states.includes(pull.state));
    const after = request.variables.after;
    assert(
      after === null || after === undefined || /^TEST-(?:open|history)-\d+$/.test(String(after))
    );
    const offset = typeof after === 'string' ? Number(after.split('-').at(-1)) : 0;
    const nodes = pulls.slice(offset, offset + 100);
    const hasNextPage = offset + nodes.length < pulls.length;
    return {
      data: {
        repository: {
          id: repositoryIdentity(repository).node_id,
          defaultBranchRef: { name: 'main' },
          pullRequests: {
            nodes,
            pageInfo: {
              hasNextPage,
              endCursor: hasNextPage
                ? `TEST-${history ? 'history' : 'open'}-${offset + nodes.length}`
                : null,
            },
          },
        },
      },
    };
  }
  assert(
    request.query.includes('RepositoryBoardPullRequestDetails'),
    'Unexpected repository board operation'
  );
  assert(Array.isArray(request.variables.ids));
  // Build the 303-row inventory once per repository in this request; later phases stay fresh.
  const pullsByRepository = new Map<FixtureRepository, Map<number, RawPull>>();
  return {
    data: {
      nodes: request.variables.ids.map((id: unknown) => {
        assert(typeof id === 'string');
        const match = /^(PR|PR_B)_node_(\d+)$/.exec(id);
        assert(match, 'Unknown TEST GraphQL node');
        const repository = match[1] === 'PR_B' ? 'other-fixture' : 'fixture';
        let pulls = pullsByRepository.get(repository);
        if (!pulls) {
          pulls = new Map(rawPulls(state, repository).map((pull) => [pull.number, pull]));
          pullsByRepository.set(repository, pulls);
        }
        return detail(state, repository, pulls.get(Number(match[2])));
      }),
    },
  };
}
