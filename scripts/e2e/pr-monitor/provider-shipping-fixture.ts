/** Raw provider run/attempt, ancestry and CheckRun→deployment facts for native E13. */
import assert from 'node:assert/strict';

import {
  ENVIRONMENT,
  PRODUCTION_SHA,
  SHIPPING_PARENT_SHA,
  SHIPPING_REPLACEMENT_SHA,
} from './production-fixture.ts';
import { fixtureTime, repositoryIdentity } from './provider-board-fixture.ts';

import type { FixtureState } from './fixture-state.ts';
import type { FixtureRepository } from './provider-board-fixture.ts';

export const SHIPPING_RUN = 80;
export const REPLACEMENT_RUN = 81;

export function shippingRunsFixture(state: FixtureState, repository: FixtureRepository) {
  if (
    repository !== 'fixture' ||
    !state.shippingEvidence ||
    !['production', 'rollback'].includes(state.phase)
  )
    return [];
  const replacing = state.shippingEvidence.startsWith('replacement');
  const identity = repositoryIdentity(repository);
  return [SHIPPING_RUN, ...(replacing ? [REPLACEMENT_RUN] : [])].map((id) => {
    const replacement = id === REPLACEMENT_RUN;
    const offset = replacement ? 80_000 : 10_000;
    return {
      id,
      node_id: `TEST_WFR_fixture_${id}`,
      workflow_id: 9,
      repository: identity,
      head_repository: identity,
      event: 'push',
      head_branch: 'main',
      pull_requests: [],
      name: replacement ? 'TEST replacement production build' : 'TEST shared production build',
      head_sha: replacement ? SHIPPING_REPLACEMENT_SHA : PRODUCTION_SHA,
      run_attempt: 1,
      status: 'completed',
      conclusion: !replacement && replacing ? 'cancelled' : 'success',
      created_at: fixtureTime(state, offset),
      run_started_at: fixtureTime(state, offset + 1000),
      updated_at: fixtureTime(state, offset + 55_000),
      html_url: `https://github.com/TEST/fixture/actions/runs/${id}`,
    };
  });
}

export function shippingJobsFixture(run: ReturnType<typeof shippingRunsFixture>[number]) {
  const start = Date.parse(run.run_started_at);
  return {
    total_count: 2,
    jobs: [1, 2].map((part) => ({
      id: run.id * 10 + part,
      node_id: `TEST_CR_${run.id}_${part}`,
      run_id: run.id,
      run_attempt: run.run_attempt,
      head_sha: run.head_sha,
      name: part === 1 ? 'TEST production verify' : 'TEST production deploy',
      status: 'completed',
      conclusion: part === 1 ? 'success' : run.conclusion,
      created_at: run.created_at,
      started_at: new Date(start + (part === 1 ? 0 : 20_000)).toISOString(),
      completed_at: part === 1 ? new Date(start + 19_000).toISOString() : run.updated_at,
      html_url: `${run.html_url}/job/${run.id * 10 + part}`,
    })),
  };
}

export function shippingGraphqlFixture(
  state: FixtureState,
  request: { query: string; variables: Record<string, unknown> }
) {
  assert(request.query.includes('RepositoryBoardShipping'));
  const { ids, includeDeployments } = request.variables;
  assert(
    Array.isArray(ids) && ids.length > 0 && ids.length <= 4 && new Set(ids).size === ids.length,
    'Unbounded shipping proof'
  );
  assert.equal(typeof includeDeployments, 'boolean');
  const runs = shippingRunsFixture(state, 'fixture');
  return {
    data: {
      nodes: ids.map((id: unknown) => {
        const run = runs.find((item) => item.node_id === id);
        assert(run, 'Escaped owned shipping run nodes');
        const repository = { id: run.repository.node_id };
        const included =
          run.id === REPLACEMENT_RUN
            ? state.shippingEvidence === 'replacement'
              ? [SHIPPING_REPLACEMENT_SHA, PRODUCTION_SHA, SHIPPING_PARENT_SHA]
              : [SHIPPING_REPLACEMENT_SHA]
            : state.shippingEvidence === 'unproven'
              ? [PRODUCTION_SHA]
              : [PRODUCTION_SHA, SHIPPING_PARENT_SHA];
        return {
          id: run.node_id,
          url: run.html_url,
          runAttempt: run.run_attempt,
          event: run.event,
          createdAt: run.created_at,
          workflow: { databaseId: run.workflow_id },
          checkSuite: {
            status: run.status.toUpperCase(),
            conclusion: run.conclusion.toUpperCase(),
            repository: {
              ...repository,
              nameWithOwner: 'TEST/fixture',
              defaultBranchRef: { name: 'main' },
            },
            branch: { name: 'main' },
            commit: {
              oid: run.head_sha,
              repository,
              history: {
                nodes: included.map((oid) => ({ oid, repository })),
                pageInfo: { hasNextPage: false },
              },
            },
            checkRuns: {
              nodes: shippingJobsFixture(run).jobs.map((job, index) => ({
                id: job.node_id,
                name: job.name,
                startedAt: job.started_at,
                completedAt: job.completed_at,
                status: job.status.toUpperCase(),
                conclusion: job.conclusion.toUpperCase(),
                repository,
                ...(includeDeployments
                  ? {
                      deployment:
                        index === 1
                          ? {
                              id: `TEST_DEPLOY_${run.id}`,
                              commitOid: run.head_sha,
                              environment: ENVIRONMENT,
                              repository,
                              latestStatus: {
                                state: run.conclusion === 'cancelled' ? 'INACTIVE' : 'SUCCESS',
                                createdAt: job.completed_at,
                              },
                              statuses: {
                                nodes: [
                                  {
                                    id: `TEST_DEPLOY_STATUS_${run.id}`,
                                    state: run.conclusion === 'cancelled' ? 'INACTIVE' : 'SUCCESS',
                                    environment: ENVIRONMENT,
                                    createdAt: job.completed_at,
                                  },
                                ],
                                pageInfo: { hasNextPage: false },
                              },
                            }
                          : null,
                    }
                  : {}),
              })),
              pageInfo: { hasNextPage: false },
            },
          },
        };
      }),
    },
  };
}
