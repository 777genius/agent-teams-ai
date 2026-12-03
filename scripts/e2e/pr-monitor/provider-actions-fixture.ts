import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';

import {
  ENVIRONMENT,
  PRODUCTION_SHA,
  SHIPPING_PARENT_SHA,
  productionTime,
} from './production-fixture.ts';
import { shippingJobsFixture, shippingRunsFixture } from './provider-shipping-fixture.ts';
import {
  ETA_PR,
  fixtureRepository,
  fixtureTime,
  isQueuePhase,
  primaryHead,
  QUEUE_HEAD,
  rawPulls,
  REQUEUE_HEAD,
  repositoryIdentity,
} from './provider-board-fixture.ts';

import type { FixtureState } from './fixture-state.ts';
import type { FixtureRepository } from './provider-board-fixture.ts';

const definition = `name: TEST Build
on: [pull_request, merge_group]
jobs:
  gate:
    name: TEST gate
    runs-on: ubuntu-latest
    steps:
      - run: 'true'
  verify:
    name: TEST verify
    needs: gate
    runs-on: ubuntu-latest
    steps:
      - run: 'true'
`;

export const DEFINITION_BLOB = createHash('sha1')
  .update(`blob ${Buffer.byteLength(definition)}\0${definition}`)
  .digest('hex');

const pullRequestDefinition = `name: TEST Build
on: [pull_request]
jobs:
  prepare:
    name: TEST prepare
    runs-on: ubuntu-latest
    steps:
      - run: 'true'
  matrix:
    name: TEST matrix (linux, node24)
    needs: prepare
    runs-on: ubuntu-latest
    steps:
      - run: 'true'
`;

export const PR_DEFINITION_BLOB = createHash('sha1')
  .update(`blob ${Buffer.byteLength(pullRequestDefinition)}\0${pullRequestDefinition}`)
  .digest('hex');
export const workflowDefinitionCommit = (repository: FixtureRepository, id: number): string =>
  createHash('sha1').update(`TEST-executed-workflow-${repository}-${id}`).digest('hex');
const workflowNodeId = (repository: FixtureRepository, id: number) =>
  `TEST_WFR_${repository}_${id}`;

function baseRun(state: FixtureState, repository: FixtureRepository) {
  const head = primaryHead(state, repository);
  const identity = repositoryIdentity(repository);
  return {
    id: 40,
    node_id: workflowNodeId(repository, 40),
    workflow_id: 8,
    repository: identity,
    head_repository: identity,
    event: 'pull_request',
    head_branch: 'TEST-topic',
    pull_requests: [
      {
        number: state.phase.startsWith('eta-') && repository === 'fixture' ? ETA_PR : 3,
        head: { sha: head, repo: identity },
        base: { repo: identity },
      },
    ],
    name: 'TEST Build',
    path: '.github/workflows/ci.yml',
    head_sha: head,
    run_attempt: 2,
    status: 'completed',
    conclusion: 'success' as string | null,
    created_at: fixtureTime(state, -120_000),
    updated_at: fixtureTime(state),
    run_started_at: fixtureTime(state, -100_000) as string | null,
  };
}

function currentRun(state: FixtureState, repository: FixtureRepository) {
  const run = baseRun(state, repository);
  if (repository === 'fixture' && state.phase === 'head-running') return headRun(state, false);
  if (repository === 'fixture' && state.phase === 'pushed') return headRun(state, true);
  if (isQueuePhase(state) && repository === 'fixture')
    return { ...run, id: 50, node_id: workflowNodeId(repository, 50), run_attempt: 1 };
  if (state.phase === 'eta-ready' && repository === 'fixture') return run;
  if (state.phase.startsWith('eta-') && repository === 'fixture') {
    assert(state.etaStartedAt);
    return {
      ...run,
      id: 90,
      node_id: workflowNodeId(repository, 90),
      run_attempt: 1,
      status: state.phase === 'eta-running' ? 'in_progress' : 'completed',
      conclusion: state.phase === 'eta-running' ? null : 'success',
      created_at: state.etaStartedAt,
      run_started_at: state.etaStartedAt,
      updated_at: state.etaCompletedAt ?? state.etaStartedAt,
    };
  }
  const pending = state.phase === 'queued';
  return {
    ...run,
    status: pending ? 'queued' : 'completed',
    conclusion: pending ? null : 'success',
    run_started_at: pending ? null : run.run_started_at,
  };
}

function headRun(state: FixtureState, pushed: boolean) {
  const head = pushed ? 'c'.repeat(40) : (state.headSha ?? 'a'.repeat(40));
  const start = state.headRunStartedAt ?? fixtureTime(state, 60_000);
  const created = pushed
    ? (state.headPushedAt ?? fixtureTime(state, 180_000))
    : new Date(Date.parse(start) - 5000).toISOString();
  const cancelled = !pushed && state.headCancelledAt !== undefined;
  const identity = repositoryIdentity('fixture');
  return {
    ...baseRun(state, 'fixture'),
    id: pushed ? 61 : 60,
    node_id: workflowNodeId('fixture', pushed ? 61 : 60),
    run_attempt: 1,
    name: pushed ? 'TEST New head checks' : 'TEST Prior head checks',
    head_sha: head,
    pull_requests: [{ number: 3, head: { sha: head, repo: identity }, base: { repo: identity } }],
    status: pushed ? 'queued' : cancelled ? 'completed' : 'in_progress',
    conclusion: cancelled ? 'cancelled' : null,
    created_at: created,
    updated_at: cancelled ? state.headCancelledAt! : created,
    run_started_at: pushed ? null : start,
  };
}

function groupRun(state: FixtureState, requeued: boolean) {
  const terminal = requeued
    ? ['queue-succeeded', 'queue-merged'].includes(state.phase)
    : [
        'queue-cancelled',
        'queue-ejected',
        'queue-requeued',
        'queue-succeeded',
        'queue-merged',
      ].includes(state.phase);
  const queued = state.phase === 'queue-queued';
  const offset = requeued ? 120_000 : 0;
  return {
    ...baseRun(state, 'fixture'),
    id: requeued ? 71 : 70,
    node_id: workflowNodeId('fixture', requeued ? 71 : 70),
    run_attempt: 1,
    name: requeued ? 'TEST Merge group 2' : 'TEST Merge group 1',
    event: 'merge_group',
    head_sha: requeued ? REQUEUE_HEAD : QUEUE_HEAD,
    // Membership must come from the provider queue commit, never this branch label.
    head_branch: 'TEST-opaque-queue-ref',
    pull_requests: [],
    status: queued ? 'queued' : terminal ? 'completed' : 'in_progress',
    conclusion: terminal ? (requeued ? 'success' : 'cancelled') : null,
    created_at: fixtureTime(state, offset + 1000),
    run_started_at: queued ? null : fixtureTime(state, offset + 2000),
    updated_at: fixtureTime(state, offset + 60_000),
  };
}

export function historicalRuns(state: FixtureState, repository: FixtureRepository) {
  // Stable events and chronology are essential: the real reader caches this history across fixture phases.
  return [110, 111, 100, 101, 102].map((id, index) => ({
    ...baseRun(state, repository),
    id,
    node_id: workflowNodeId(repository, id),
    run_attempt: 1,
    event: id >= 110 ? 'pull_request' : 'merge_group',
    head_sha: createHash('sha1').update(`TEST-history-run-${repository}-${id}`).digest('hex'),
    head_branch: `TEST-history-${id}`,
    pull_requests: [],
    created_at: fixtureTime(state, -(index + 1) * 3_600_000),
    run_started_at: fixtureTime(state, -(index + 1) * 3_600_000 + 1000),
    updated_at: fixtureTime(
      state,
      -(index + 1) * 3_600_000 + 1000 + (120 + (id >= 110 ? id - 110 : id - 100) * 30) * 1000
    ),
  }));
}

function fixtureRun(state: FixtureState, repository: FixtureRepository, id: number) {
  const current = currentRun(state, repository);
  return id === current.id
    ? current
    : id === 60 || id === 61
      ? headRun(state, id === 61)
      : id === 40
        ? currentRun({ ...state, phase: 'passed' }, repository)
        : id === 50
          ? currentRun({ ...state, phase: 'queue-ready' }, repository)
          : id === 70 || id === 71
            ? groupRun(state, id === 71)
            : historicalRuns(state, repository).find((run) => run.id === id);
}

/** Raw immutable WorkflowRun.file facts; the production adapter must validate every identity field. */
export function workflowFilesFixture(
  state: FixtureState,
  request: { query: string; variables: Record<string, unknown> },
  available = true
) {
  assert(request.query.includes('RepositoryBoardWorkflowFiles'));
  const ids = request.variables.ids;
  assert(Array.isArray(ids) && ids.length > 0 && ids.length <= 2, 'Unbounded workflow file lookup');
  return {
    data: {
      nodes: ids.map((id: unknown) => {
        assert(typeof id === 'string');
        const match = /^TEST_WFR_(fixture|other-fixture)_(\d+)$/.exec(id);
        assert(match, 'Escaped owned TEST workflow nodes');
        const repository = fixtureRepository(match[1]);
        const run = fixtureRun(state, repository, Number(match[2]));
        assert(
          run && run.node_id === id && run.event === 'pull_request',
          'Unknown TEST PR workflow run'
        );
        const url = `https://github.com/TEST/${repository}/actions/runs/${run.id}`;
        return {
          id,
          url,
          runAttempt: run.run_attempt,
          event: run.event,
          createdAt: run.created_at,
          workflow: { databaseId: run.workflow_id },
          checkSuite: {
            commit: { oid: run.head_sha },
            repository: { id: run.repository.node_id, nameWithOwner: `TEST/${repository}` },
          },
          file: available
            ? {
                path: run.path,
                repositoryName: `TEST/${repository}`,
                repositoryFileUrl: `https://github.com/TEST/${repository}/blob/${workflowDefinitionCommit(repository, run.id)}/${run.path}`,
                viewerCanReadRepository: true,
                run: { id, url, runAttempt: run.run_attempt },
              }
            : null,
        };
      }),
    },
  };
}

function jobs(
  state: FixtureState,
  repository: FixtureRepository,
  run: ReturnType<typeof baseRun>,
  attempt: number
) {
  const link = (id: number) =>
    `https://github.com/TEST/${repository}/actions/runs/${run.id}/job/${id}`;
  if (run.event === 'merge_group') {
    const history = run.id >= 100;
    const start = Date.parse(run.run_started_at ?? run.created_at);
    const completed = history || run.status === 'completed';
    const finish = history ? Date.parse(run.updated_at) : start + 58_000;
    return {
      total_count: 2,
      jobs: [
        {
          id: run.id * 10 + 1,
          name: 'TEST gate',
          status: run.status === 'queued' ? 'queued' : 'completed',
          conclusion: run.status === 'queued' ? null : 'success',
          created_at: run.created_at,
          started_at: run.run_started_at,
          completed_at: run.status === 'queued' ? null : new Date(start + 30_000).toISOString(),
          html_url: link(run.id * 10 + 1),
        },
        {
          id: run.id * 10 + 2,
          name: 'TEST verify',
          status: run.status,
          conclusion: run.conclusion,
          created_at: run.created_at,
          started_at: run.run_started_at ? new Date(start + 30_000).toISOString() : null,
          completed_at: completed ? new Date(finish).toISOString() : null,
          html_url: link(run.id * 10 + 2),
        },
      ],
    };
  }
  const eta = run.id === 90;
  const prior = attempt === 1 && run.run_attempt > 1;
  const terminal = prior || run.status === 'completed';
  const jobId = run.id === 40 ? 200 + attempt : run.id * 10 + attempt;
  const start = prior ? fixtureTime(state, -115_000) : run.run_started_at;
  const prepared = start ? new Date(Date.parse(start) + 5000).toISOString() : null;
  return {
    total_count: 2,
    jobs: [
      {
        id: run.id * 10 + 7,
        name: 'TEST prepare',
        status: start ? 'completed' : 'queued',
        conclusion: start ? 'success' : null,
        created_at: run.created_at,
        started_at: start,
        completed_at: prepared,
        html_url: link(run.id * 10 + 7),
      },
      {
        id: jobId,
        name: 'TEST matrix (linux, node24)',
        status: prior ? 'completed' : run.status,
        conclusion: prior ? 'failure' : run.conclusion,
        created_at: run.created_at,
        started_at: prepared,
        completed_at: terminal
          ? eta
            ? state.etaCompletedAt
            : run.id === 60
              ? state.headCancelledAt
              : prior
                ? fixtureTime(state, -105_000)
                : run.updated_at
          : null,
        html_url: link(jobId),
      },
    ],
  };
}

function restPull(state: FixtureState, repository: FixtureRepository, number: number) {
  const pull = rawPulls(state, repository).find((row) => row.number === number);
  assert(pull, 'Unknown TEST REST pull request');
  const identity = repositoryIdentity(repository);
  return {
    number,
    title: pull.title,
    state: pull.state === 'OPEN' ? 'open' : 'closed',
    draft: pull.isDraft,
    merged_at: pull.mergedAt,
    merge_commit_sha: pull.mergeCommit?.oid ?? null,
    user: { login: pull.author.login, token: 'TEST_SECRET_PROVIDER_PAYLOAD' },
    head: {
      sha: pull.headRefOid,
      ref: pull.headRefName,
      repo: { ...identity, node_id: pull.headRepository.id },
    },
    base: {
      sha: pull.baseRefOid,
      ref: pull.baseRefName,
      repo: { ...identity, name: repository, owner: { login: 'TEST' } },
    },
    mergeable: true,
    mergeable_state: 'clean',
    created_at: pull.createdAt,
    updated_at: pull.updatedAt,
  };
}

export function restFixture(
  state: FixtureState,
  url: URL
): { body: unknown; headers?: Record<string, string>; status?: number } {
  const match = /^\/repos\/test\/([^/]+)\/(.*)$/i.exec(url.pathname);
  assert(match, 'Escaped TEST repository');
  const repository = fixtureRepository(match[1]);
  const resource = match[2]!;
  if (state.actionsUnavailable && repository === 'fixture' && resource.startsWith('actions/')) {
    return { status: 503, body: { message: 'TEST Actions source temporarily unavailable' } };
  }
  const current = currentRun(state, repository);
  const head = primaryHead(state, repository);
  const history = historicalRuns(state, repository);
  const mergedAt = productionTime(state);
  const page = Number(url.searchParams.get('page') ?? '1');
  if (resource === 'pulls') {
    const pulls = rawPulls(state, repository).filter((pull) => pull.state === 'OPEN');
    const size = Number(url.searchParams.get('per_page') ?? '100');
    assert(
      Number.isSafeInteger(size) &&
        size > 0 &&
        size <= 100 &&
        Number.isSafeInteger(page) &&
        page > 0
    );
    const next = new URL(url);
    next.searchParams.set('page', String(page + 1));
    return {
      body: pulls
        .slice((page - 1) * size, page * size)
        .map((pull) => restPull(state, repository, pull.number)),
      ...(page * size < pulls.length ? { headers: { Link: `<${next.href}>; rel="next"` } } : {}),
    };
  }
  const pullMatch = /^pulls\/(\d+)$/.exec(resource);
  if (pullMatch) return { body: restPull(state, repository, Number(pullMatch[1])) };
  if (resource === 'deployments' && mergedAt) {
    const commit = url.searchParams.get('sha');
    assert(commit === PRODUCTION_SHA || (state.shippingEvidence && commit === SHIPPING_PARENT_SHA));
    return {
      body:
        commit === PRODUCTION_SHA
          ? [{ id: 61, sha: PRODUCTION_SHA, environment: ENVIRONMENT, created_at: mergedAt }]
          : [],
    };
  }
  if (resource === 'deployments/61/statuses' && mergedAt)
    return {
      body: [
        {
          id: 62,
          state: 'success',
          created_at: new Date(Date.parse(mergedAt) + 60_000).toISOString(),
        },
      ],
    };
  if (resource.endsWith('/check-runs')) {
    const target = resource.split('/')[1];
    const checks =
      target === head
        ? [
            {
              id: 4,
              name: 'TEST CI',
              head_sha: head,
              status: current.status,
              conclusion: current.conclusion,
              app: { id: 9 },
              started_at: current.run_started_at,
              completed_at: current.status === 'completed' ? current.updated_at : null,
              html_url: `https://github.com/TEST/${repository}/runs/4`,
            },
          ]
        : [];
    return { body: { total_count: checks.length, check_runs: checks } };
  }
  if (resource.endsWith('/statuses')) return { body: [] };
  if (resource.endsWith('/reviews'))
    return {
      body: [
        {
          id: 5,
          user: { login: 'TEST-reviewer' },
          state: 'APPROVED',
          commit_id: isQueuePhase(state) || state.phase.startsWith('eta-') ? head : 'b'.repeat(40),
          submitted_at: fixtureTime(state),
          html_url: `https://github.com/TEST/${repository}/pull/3#review-5`,
        },
      ],
    };
  if (resource === 'actions/runs') {
    if (url.searchParams.get('event') === 'push') {
      assert.equal(url.searchParams.get('branch'), 'main');
      assert.equal(url.searchParams.get('per_page'), '100');
      assert.equal(page, 1, 'Shipping inventory must remain one bounded page');
      const runs = shippingRunsFixture(state, repository);
      return { body: { total_count: runs.length, workflow_runs: runs } };
    }
    if (url.searchParams.get('status') === 'success') {
      assert(
        /^\d{4}-\d{2}-\d{2}\.\.\d{4}-\d{2}-\d{2}$/.test(url.searchParams.get('created') ?? '')
      );
      return { body: { total_count: history.length, workflow_runs: page === 1 ? history : [] } };
    }
    const target = url.searchParams.get('head_sha');
    const shipping = shippingRunsFixture(state, repository).filter(
      (run) => run.head_sha === target
    );
    const runs =
      target === head
        ? [current]
        : repository === 'fixture' &&
            ((target === QUEUE_HEAD &&
              ['queue-queued', 'queue-running', 'queue-cancelled'].includes(state.phase)) ||
              (target === REQUEUE_HEAD &&
                ['queue-requeued', 'queue-succeeded'].includes(state.phase)))
          ? [groupRun(state, target === REQUEUE_HEAD)]
          : shipping;
    return { body: { total_count: runs.length, workflow_runs: page === 1 ? runs : [] } };
  }
  const runMatch = /^actions\/runs\/(\d+)(?:\/attempts\/(\d+))?(\/jobs)?$/.exec(resource);
  if (runMatch) {
    const id = Number(runMatch[1]);
    const shipping = shippingRunsFixture(state, repository).find((run) => run.id === id);
    if (shipping) {
      assert.equal(Number(runMatch[2] ?? shipping.run_attempt), shipping.run_attempt);
      return { body: runMatch[3] ? shippingJobsFixture(shipping) : shipping };
    }
    const run = fixtureRun(state, repository, id);
    assert(run, 'Unknown TEST workflow run');
    const attempt = Number(runMatch[2] ?? run.run_attempt);
    if (runMatch[3]) return { body: jobs(state, repository, run, attempt) };
    return {
      body:
        attempt === 1 && run.run_attempt === 2
          ? {
              ...run,
              run_attempt: 1,
              status: 'completed',
              conclusion: 'failure',
              run_started_at: fixtureTime(state, -115_000),
              updated_at: fixtureTime(state, -105_000),
            }
          : run,
    };
  }
  if (resource === 'contents/.github/workflows/ci.yml') {
    const ref = url.searchParams.get('ref');
    const fromFile = [40, 50, 60, 61, 90, 110, 111].some(
      (id) => ref === workflowDefinitionCommit(repository, id)
    );
    assert(
      fromFile ||
        [
          QUEUE_HEAD,
          REQUEUE_HEAD,
          ...history.filter((run) => run.event === 'merge_group').map((run) => run.head_sha),
        ].includes(ref ?? ''),
      'Unproven workflow definition source'
    );
    const content = fromFile ? pullRequestDefinition : definition;
    return {
      body: {
        type: 'file',
        path: '.github/workflows/ci.yml',
        encoding: 'base64',
        content: Buffer.from(content).toString('base64'),
        size: Buffer.byteLength(content),
        sha: fromFile ? PR_DEFINITION_BLOB : DEFINITION_BLOB,
      },
    };
  }
  throw new Error('Unexpected TEST fixture endpoint: ' + url.pathname);
}
