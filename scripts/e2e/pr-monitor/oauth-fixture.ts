// External issuer boundary for the real Electron Device Flow and fetch adapter.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { appendFile, readFile } from 'node:fs/promises';
import { promisify } from 'node:util';

import { parseFixtureState } from './fixture-state.ts';
import { PRODUCTION_HEAD, PRODUCTION_SHA, productionTime } from './production-fixture.ts';

interface FixtureFiles {
  statePath: string;
  auditPath: string;
  gh: string;
}

const run = promisify(execFile);
export async function githubFixtureFetch(
  url: string | URL,
  init: RequestInit | undefined,
  files: FixtureFiles
): Promise<Response> {
  const target = new URL(String(url));
  const state = parseFixtureState(await readFile(files.statePath, 'utf8'));
  const method = init?.method ?? 'GET';
  await appendFile(
    files.auditPath,
    JSON.stringify({ provider: 'oauth', path: target.pathname, method }) + '\n'
  );
  const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
    new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });
  if (target.hostname === 'github.com') {
    assert.equal(method, 'POST');
    assert(typeof init?.body === 'string' || init?.body instanceof URLSearchParams);
    const parameters = new URLSearchParams(init.body);
    assert.equal(parameters.get('client_id'), 'TEST_PUBLIC_CLIENT_ID');
    assert(!parameters.has('client_secret'), 'Backendless login used a client secret');
    if (target.pathname === '/login/device/code')
      return json({
        device_code: 'TEST_PRIVATE_DEVICE_CODE',
        user_code: 'TEST-CODE',
        verification_uri: 'https://github.com/login/device',
        expires_in: 900,
        interval: 5,
      });
    assert.equal(target.pathname, '/login/oauth/access_token');
    if (!state.oauthApproved) return json({ error: 'authorization_pending' });
    return json({
      access_token: 'TEST_PRIVATE_OAUTH_ACCESS',
      refresh_token: 'TEST_PRIVATE_OAUTH_REFRESH',
      token_type: 'bearer',
      expires_in: 3600,
      refresh_token_expires_in: 86400,
    });
  }
  assert.equal(target.hostname, 'api.github.com');
  const authorization = new Headers(init?.headers).get('authorization');
  if (target.pathname === '/graphql') {
    assert.equal(method, 'POST');
    if (state.phase === 'unauthorized') return json({ errors: [{ message: 'TEST_PRIVATE_PROVIDER_ERROR' }] }, 401);
    if (state.phase === 'limited') return json({ errors: [{ message: 'TEST_PRIVATE_PROVIDER_ERROR' }] }, 429, { 'Retry-After': '120' });
    if (state.phase === 'offline') return json({ errors: [{ message: 'TEST_PRIVATE_PROVIDER_ERROR' }] }, 503);
    assert(
      authorization === 'Bearer TEST_PRIVATE_OAUTH_ACCESS' ||
      (state.cliAuthenticated && authorization === 'Bearer TEST_PRIVATE_CLI_ACCESS'),
      'GraphQL request must use the scoped GitHub account credential'
    );
    assert(typeof init?.body === 'string');
    const request = JSON.parse(String(init.body)) as { query: string; variables: Record<string, unknown> };
    const operation = request.query.includes('RepositoryBoardInventory')
      ? 'RepositoryBoardInventory'
      : 'RepositoryBoardPullRequestDetails';
    assert(request.query.includes(operation), 'Unexpected repository board operation');
    await appendFile(
      files.auditPath,
      JSON.stringify({ provider: 'oauth', path: target.pathname, method, operation }) + '\n'
    );
    const headSha = state.phase === 'pushed' ? 'c'.repeat(40) : state.headSha ?? 'a'.repeat(40);
    const baseSha = state.baseSha ?? 'b'.repeat(40);
    const pull = {
      id: 'PR_node_3',
      number: 3,
      title: 'TEST deterministic pull request',
      url: 'https://github.com/TEST/fixture/pull/3',
      state: 'OPEN',
      isDraft: false,
      createdAt: '2026-11-28T12:00:00Z',
      updatedAt: '2026-11-28T12:05:00Z',
      closedAt: null,
      mergedAt: null,
      headRefName: 'TEST-topic',
      baseRefName: 'main',
      headRefOid: headSha,
      baseRefOid: baseSha,
      headRepository: { id: 'TEST-repository-node', nameWithOwner: 'TEST/fixture' },
      author: { login: 'TEST-contributor' },
      additions: 5,
      deletions: 2,
      changedFiles: 1,
      mergeCommit: null,
      mergeable: 'MERGEABLE',
      mergeStateStatus: 'CLEAN',
    };
    const mergedAt = productionTime(state);
    const merged = mergedAt ? { ...pull, id: 'PR_node_4', number: 4, title: 'TEST merged production change', url: 'https://github.com/TEST/fixture/pull/4', state: 'MERGED', createdAt: mergedAt, updatedAt: mergedAt, closedAt: mergedAt, mergedAt, headRefName: 'TEST-production-topic', headRefOid: PRODUCTION_HEAD, mergeCommit: { oid: PRODUCTION_SHA } } : null;
    if (request.query.includes('RepositoryBoardInventory')) {
      const states = request.variables.states as string[];
      return json({
        data: {
          repository: {
            id: 'TEST-repository-node',
            defaultBranchRef: { name: 'main' },
            pullRequests: {
              nodes: states.includes('OPEN') ? [pull] : merged ? [merged] : [],
              pageInfo: { hasNextPage: false, endCursor: null },
            },
          },
        },
      });
    }
    assert(request.query.includes('RepositoryBoardPullRequestDetails'));
    const ids = request.variables.ids as string[];
    return json({
      data: {
        nodes: ids.map((id) => id === 'PR_node_4' ? ({ id, mergeQueueEntry: null, reviewThreads: { totalCount: 0, pageInfo: { hasNextPage: false }, nodes: [] }, timelineItems: { pageInfo: { hasPreviousPage: false }, nodes: [{ __typename: 'MergedEvent', id: 'TEST-merged', createdAt: mergedAt, actor: { login: 'TEST-maintainer' } }] } }) : ({
          id,
          mergeQueueEntry: {
            id: 'TEST-queue-entry',
            position: 2,
            state: 'MERGEABLE',
            estimatedTimeToMerge: 180,
          },
          reviewThreads: {
            totalCount: 1,
            pageInfo: { hasNextPage: false },
            nodes: [{
              id: 'TEST-review-thread',
              isResolved: false,
              isOutdated: false,
              path: 'src/index.ts',
              line: 8,
              comments: {
                pageInfo: { hasNextPage: false },
                nodes: [{
                  id: 'TEST-review-comment',
                  author: { login: 'TEST-reviewer' },
                  body: 'Please handle this edge case.',
                  createdAt: '2026-11-28T12:04:00Z',
                  url: 'https://github.com/TEST/fixture/pull/3#discussion_r1',
                }],
              },
            }],
          },
          timelineItems: {
            pageInfo: { hasPreviousPage: false },
            nodes: [{
              __typename: 'AddedToMergeQueueEvent',
              id: 'TEST-enqueue-event',
              createdAt: '2026-11-28T12:03:00Z',
              actor: { login: 'TEST-maintainer' },
            }],
          },
        })),
      },
    });
  }
  assert.equal(method, 'GET');
  assert.equal(authorization, 'Bearer TEST_PRIVATE_OAUTH_ACCESS');
  if (target.pathname === '/user')
    return json({
      id: 123,
      login: 'TEST-user',
      private_provider_field: 'TEST_SECRET_PROVIDER_PAYLOAD',
    });
  let stdout: string;
  const conditional = new Headers(init?.headers).get('if-none-match');
  try {
    ({ stdout } = await run(
      process.platform === 'win32' ? (process.env.NODE_BINARY ?? 'node') : files.gh,
      [
        ...(process.platform === 'win32' ? [`${files.gh}.mjs`] : []),
        'api',
        '--hostname',
        'github.com',
        '--method',
        'GET',
        '--include',
        target.pathname + target.search,
        ...(conditional ? ['--header', `if-none-match: ${conditional}`] : []),
      ],
      { env: process.env }
    ));
  } catch (error) {
    if (
      typeof error !== 'object' ||
      error === null ||
      !('stdout' in error) ||
      typeof error.stdout !== 'string' ||
      !error.stdout.startsWith('HTTP/')
    )
      throw error;
    stdout = error.stdout;
  }
  const response = stdout.replaceAll('\r\n', '\n');
  const divider = response.indexOf('\n\n');
  const lines = response.slice(0, divider).split('\n');
  const statusLine = lines.shift();
  assert(statusLine && divider >= 0, 'Fixture must return a complete HTTP response.');
  const status = Number(statusLine.split(' ')[1]);
  const headers = Object.fromEntries(
    lines.map((line) => {
      const colon = line.indexOf(':');
      return [line.slice(0, colon), line.slice(colon + 1).trim()];
    })
  );
  return new Response(status === 304 ? null : response.slice(divider + 2), { status, headers });
}
