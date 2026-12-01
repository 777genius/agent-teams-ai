// External GitHub CLI fixture. The production transport still executes a process.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { appendFileSync, readFileSync } from 'node:fs';

import { parseFixtureState } from './fixture-state.ts';
import { ENVIRONMENT, PRODUCTION_HEAD, PRODUCTION_SHA, productionTime } from './production-fixture.ts';

const statePath = process.env.PR_MONITOR_E2E_STATE;
const auditPath = process.env.PR_MONITOR_E2E_AUDIT;
assert(statePath && auditPath, 'Owned GitHub fixture configuration is required.');
const state = parseFixtureState(readFileSync(statePath, 'utf8'));
const args = process.argv.slice(2);
const token = 'TEST_PRIVATE_CLI_ACCESS';
appendFileSync(auditPath, JSON.stringify({ args, phase: state.phase }) + '\n');
if (args[0] === 'auth') {
  assert.deepEqual(args, ['auth', 'token', '--hostname', 'github.com']);
  if (!state.cliAuthenticated) process.exit(4);
  process.stdout.write(token + '\n');
  process.exit(0);
}
if (args[0] === 'api' && args[6] === '/user') {
  assert.deepEqual(args, [
    'api',
    '--hostname',
    'github.com',
    '--method',
    'GET',
    '--include',
    '/user',
    '--jq',
    '{id: .id}',
  ]);
  if (state.cliAuthenticated === false) {
    process.stderr.write('TEST authentication required');
    process.exit(4);
  }
  if (process.env.GH_TOKEN !== undefined) assert.equal(process.env.GH_TOKEN, token);
  process.stdout.write(
    'HTTP/2.0 200 Fixture\r\nContent-Type: application/json\r\n\r\n' + JSON.stringify({ id: 123 })
  );
  process.exit(0);
}
assert.deepEqual(args.slice(0, 6), [
  'api',
  '--hostname',
  'github.com',
  '--method',
  'GET',
  '--include',
]);
const url = new URL(args[6], 'https://api.github.com');
assert(url.pathname.toLowerCase().startsWith('/repos/test/fixture/'), 'Escaped sandbox repository');
// The Device Flow fixture also reuses these provider responses after checking its Bearer token.
if (state.cliAuthenticated)
  assert.equal(process.env.GH_TOKEN, token, 'Unbound CLI repository read');
const respond = (status: number, body: unknown, headers: Record<string, string> = {}) => {
  appendFileSync(auditPath, JSON.stringify({ responseStatus: status, path: url.pathname }) + '\n');
  process.stdout.write(
    `HTTP/2.0 ${status} Fixture\r\nContent-Type: application/json\r\n` +
      Object.entries(headers)
        .map(([key, value]) => `${key}: ${value}\r\n`)
        .join('') +
      '\r\n' +
      (status === 304 ? '' : JSON.stringify(body))
  );
  process.exitCode = status === 304 || status >= 400 ? 1 : 0;
};
if (state.phase === 'offline') {
  process.stderr.write('TEST provider detail that must never reach the renderer');
  process.exit(1);
}
if (state.phase === 'unauthorized') {
  respond(401, { message: 'TEST_SECRET_PROVIDER_PAYLOAD' });
} else if (state.phase === 'limited') {
  respond(429, { message: 'TEST_SECRET_PROVIDER_PAYLOAD' }, { 'Retry-After': '120' });
} else {
  const head = state.phase === 'pushed' ? 'c'.repeat(40) : state.headSha ?? 'a'.repeat(40);
  const baseSha = state.baseSha ?? 'b'.repeat(40);
  const pending = state.phase === 'queued' || state.phase === 'pushed';
  const times = { created_at: '2026-11-28T12:00:00Z', updated_at: '2026-11-28T12:05:00Z' };
  const pull = {
    number: 3,
    title: 'TEST deterministic pull request',
    state: 'open',
    draft: false,
    merged_at: null,
    user: { login: 'TEST-contributor', token: 'TEST_SECRET_PROVIDER_PAYLOAD' },
    head: { sha: head, ref: 'TEST-topic' },
    base: { sha: baseSha, ref: 'main', repo: { name: 'fixture', owner: { login: 'TEST' } } },
    mergeable: true,
    mergeable_state: 'clean',
    ...times,
  };
  const run = {
    id: 40,
    workflow_id: 8,
    repository: { id: 17, node_id: 'TEST-repository-node' },
    head_repository: { id: 17, node_id: 'TEST-repository-node' },
    event: 'pull_request',
    head_branch: 'TEST-topic',
    pull_requests: [{ number: 3, head: { sha: head, repo: { id: 17 } }, base: { repo: { id: 17 } } }],
    name: 'TEST Build',
    head_sha: head,
    run_attempt: 2,
    status: pending ? 'queued' : 'completed',
    conclusion: pending ? null : 'success',
    run_started_at: pending ? null : '2026-11-28T12:03:00Z',
    ...times,
  };
  const request = url.pathname;
  const mergedAt = productionTime(state);
  const deploymentAt = mergedAt ? new Date(Date.parse(mergedAt) + 60_000).toISOString() : null;
  let body: unknown;
  if (request.endsWith('/pulls')) body = [pull];
  else if (request.endsWith('/pulls/3')) body = pull;
  else if (request.endsWith('/pulls/4') && mergedAt) body = { ...pull, number: 4, title: 'TEST merged production change', state: 'closed', merged_at: mergedAt, merge_commit_sha: PRODUCTION_SHA, head: { sha: PRODUCTION_HEAD, ref: 'TEST-production-topic' }, created_at: mergedAt, updated_at: mergedAt };
  else if (request.endsWith('/deployments') && mergedAt) {
    assert.equal(url.searchParams.get('sha'), PRODUCTION_SHA);
    body = [{ id: 61, sha: PRODUCTION_SHA, environment: ENVIRONMENT, created_at: mergedAt }];
  }
  else if (request.endsWith('/deployments/61/statuses') && deploymentAt) body = [{ id: 62, state: 'success', created_at: deploymentAt }];
  else if (request.endsWith('/check-runs'))
    body = {
      total_count: 1,
      check_runs: [
        {
          id: 4,
          name: 'TEST CI',
          head_sha: head,
          status: pending ? 'queued' : 'completed',
          conclusion: pending ? null : 'success',
          app: { id: 9 },
          started_at: pending ? null : '2026-11-28T12:02:00Z',
          completed_at: pending ? null : '2026-11-28T12:05:00Z',
          html_url: 'https://github.com/TEST/fixture/runs/4',
        },
      ],
    };
  else if (request.endsWith('/statuses')) body = [];
  else if (request.endsWith('/reviews'))
    body = [
      {
        id: 5,
        user: { login: 'TEST-reviewer' },
        state: 'APPROVED',
        commit_id: 'b'.repeat(40),
        submitted_at: '2026-11-28T12:04:00Z',
        html_url: 'https://github.com/TEST/fixture/pull/3#review-5',
      },
    ];
  else if (request.endsWith('/actions/runs')) body = url.searchParams.get('head_sha') === PRODUCTION_SHA && mergedAt ? { total_count: 0, workflow_runs: [] } : { total_count: 1, workflow_runs: [run] };
  else if (request.endsWith('/attempts/1'))
    body = {
      ...run,
      run_attempt: 1,
      status: 'completed',
      conclusion: 'failure',
      run_started_at: '2026-11-28T12:01:00Z',
    };
  else if (request.endsWith('/jobs')) {
    const attempt = request.includes('/attempts/1/') ? 1 : 2;
    body = {
      total_count: 1,
      jobs: [
        {
          id: 200 + attempt,
          name: 'TEST matrix (linux, node24)',
          status: attempt === 2 && pending ? 'queued' : 'completed',
          conclusion: attempt === 1 ? 'failure' : pending ? null : 'success',
          created_at: '2026-11-28T12:03:00Z',
          started_at: attempt === 2 && pending ? null : '2026-11-28T12:03:20Z',
          completed_at: attempt === 2 && pending ? null : '2026-11-28T12:05:00Z',
          html_url: `https://github.com/TEST/fixture/actions/runs/40/job/${200 + attempt}`,
        },
      ],
    };
  } else throw new Error('Unexpected fixture endpoint: ' + request);
  const etag = `"${createHash('sha256').update(JSON.stringify(body)).digest('hex')}"`;
  const conditional = args.some(
    (arg, index) => args[index - 1] === '--header' && arg.toLowerCase() === `if-none-match: ${etag}`
  );
  respond(conditional ? 304 : 200, conditional ? null : body, { ETag: etag });
}
