import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

import { buildInflightRows, projectRepositoryBoardToInflight } from '@pr-monitor/core';
import { createGitHubReader } from '@pr-monitor/github';

import { contextFixturePlugin } from './context-fixture.ts';
import { parseFixtureState } from './fixture-state.ts';
import { githubFixtureFetch } from './oauth-fixture.ts';
import {
  DEFINITION_BLOB,
  PR_DEFINITION_BLOB,
  restFixture,
  workflowDefinitionCommit,
  workflowFilesFixture,
} from './provider-actions-fixture.ts';
import { ETA_PR, graphqlFixture, QUEUE_HEAD, REQUEUE_HEAD } from './provider-board-fixture.ts';

import type { FixturePhase, FixtureState } from './fixture-state.ts';

const clock = Date.parse('2026-12-01T12:00:00Z');
function scenario(phase: FixturePhase = 'passed', workflowFilesAvailable = true) {
  const state: FixtureState = {
    phase,
    cliAuthenticated: true,
    oauthApproved: false,
    productionAt: new Date(clock - 5 * 60_000).toISOString(),
    headSha: 'a'.repeat(40),
    baseSha: 'b'.repeat(40),
    secondaryHeadSha: '9'.repeat(40),
    secondaryBaseSha: 'c'.repeat(40),
    etaStartedAt: new Date(clock - 30_000).toISOString(),
  };
  const graphqlCalls: { operation: string; variables: Readonly<Record<string, unknown>> }[] = [];
  const restCalls: string[] = [];
  let now = clock;
  const reader = createGitHubReader({
    now: () => new Date(now).toISOString(),
    graphql: async (request) => {
      graphqlCalls.push(request);
      const query =
        request.operation === 'repository-board-inventory'
          ? 'RepositoryBoardInventory'
          : request.operation === 'repository-board-details'
            ? 'RepositoryBoardPullRequestDetails'
            : request.operation === 'repository-board-workflow-files'
              ? 'RepositoryBoardWorkflowFiles'
              : null;
      assert(query, 'Unexpected repository board operation');
      const raw = { query, variables: { ...request.variables } };
      return {
        status: 200,
        headers: {},
        body:
          query === 'RepositoryBoardWorkflowFiles'
            ? workflowFilesFixture(state, raw, workflowFilesAvailable)
            : graphqlFixture(state, raw),
      };
    },
    transport: async (request) => {
      restCalls.push(request.path);
      const { body, headers } = restFixture(state, new URL(request.path, 'https://api.github.com'));
      return { status: 200, headers: headers ?? {}, body };
    },
  });
  const read = async (repository = 'fixture') => {
    now += 1000;
    assert(reader.repositoryBoard);
    const result = await reader.repositoryBoard({
      repository: { provider: 'github', owner: 'TEST', repo: repository },
      windowStart: new Date(now - 30 * 60 * 60_000).toISOString(),
      stageHistory: {},
    });
    assert(result.ok, JSON.stringify(result));
    return { board: result.value, view: projectRepositoryBoardToInflight(result.value) };
  };
  return { state, graphqlCalls, restCalls, read };
}

test('raw provider fixture paginates 301 open plus terminal history through the actual reader', async () => {
  const f = scenario('inventory');
  const { board } = await f.read();
  assert.equal(board.pullRequests.length, 303);
  assert.equal(board.pullRequests.filter((pull) => pull.state === 'open').length, 301);
  assert.equal(board.coverage.openPullRequests, 'complete');
  assert.equal(board.coverage.historyPullRequests, 'complete');
  assert.equal(board.coverage.metadata, 'complete');
  assert(
    board.pullRequests.some((pull) => pull.number === 1000 && pull.updatedAt.startsWith('2020-'))
  );
  assert(
    board.pullRequests.some(
      (pull) => pull.number === 1001 && pull.draft && pull.baseBranch === 'release/TEST'
    )
  );
  const inventory = f.graphqlCalls.filter(
    (call) => call.operation === 'repository-board-inventory'
  );
  assert.equal(inventory.length, 5);
  assert.deepEqual(
    inventory.slice(0, 4).map((call) => call.variables.after),
    [null, 'TEST-open-100', 'TEST-open-200', 'TEST-open-300']
  );
  assert.equal(
    f.graphqlCalls.filter((call) => call.operation === 'repository-board-details').length,
    31
  );
  assert(f.restCalls.length <= 40);
  assert(board.issues.some((issue) => issue.code === 'truncated'));
});

test('raw queue commit, own attempts and immutable definition produce comparable history and safe stack association', async () => {
  const f = scenario('queue-ready');
  const ready = await f.read();
  assert(ready.view.prs.find((pull) => pull.number === 3)?.needsYou.includes('ready-to-merge'));
  assert.equal(ready.view.prs.find((pull) => pull.number === 6)?.stackParent, 3);
  assert.equal(ready.view.prs.find((pull) => pull.number === 8)?.stackParent, null);
  f.state.phase = 'queue-queued';
  const queued = await f.read();
  assert.equal(
    queued.board.pullRequests.find((pull) => pull.number === 3)?.ci?.queue?.headSha,
    QUEUE_HEAD
  );
  f.state.phase = 'queue-running';
  const running = await f.read();
  const queue = running.board.pullRequests.find((pull) => pull.number === 3)?.ci?.queue;
  assert.equal(queue?.runs[0]?.definition?.blobSha, DEFINITION_BLOB);
  const span = running.view.prs
    .find((pull) => pull.number === 3)
    ?.spans.find((item) => item.kind === 'queue' && item.current === true);
  assert.equal(span?.stageHistory?.sampleCount, 3);
  assert(span?.calibration && span.calibration.sampleCount > 0);
  assert.equal(span.lanes?.length, 2);
  f.state.phase = 'queue-cancelled';
  await f.read();
  f.state.phase = 'queue-ejected';
  const ejected = await f.read();
  assert(
    ejected.view.prs
      .find((pull) => pull.number === 3)
      ?.spans.some(
        (item) => item.kind === 'queue' && item.current === false && item.outcome === 'cancelled'
      )
  );
  f.state.phase = 'queue-requeued';
  const requeued = await f.read();
  assert.equal(
    requeued.board.pullRequests.find((pull) => pull.number === 3)?.ci?.queue?.headSha,
    REQUEUE_HEAD
  );
  assert.equal(
    requeued.view.prs
      .find((pull) => pull.number === 3)
      ?.spans.filter((item) => item.kind === 'queue').length,
    2
  );
  f.state.phase = 'queue-succeeded';
  await f.read();
  f.state.phase = 'queue-merged';
  const merged = await f.read();
  assert.equal(
    merged.view.prs
      .find((pull) => pull.number === 3)
      ?.spans.filter((item) => item.kind === 'queue' && item.current === false).length,
    2
  );
  assert(
    f.restCalls.some((request) =>
      request.includes(`contents/.github/workflows/ci.yml?ref=${QUEUE_HEAD}`)
    )
  );
});

test('raw PR execution-file proof supplies an exact DAG, comparable replay history and observed ETA completion', async () => {
  const f = scenario('eta-ready');
  const ready = await f.read();
  assert.equal(ready.board.pullRequests[0]?.number, ETA_PR);
  assert.equal(ready.board.pullRequests[0]?.ci?.runs[0]?.id, 40);
  assert.equal(buildInflightRows(ready.view, clock + 1000)[0]?.forecast.segments.length, 0);
  f.state.phase = 'eta-running';
  const running = await f.read();
  const span = running.view.prs
    .find((pull) => pull.number === ETA_PR)
    ?.spans.find((item) => item.kind === 'checks' && item.current === true);
  assert(span && span.outcome === 'running');
  const run = running.board.pullRequests.find((pull) => pull.number === ETA_PR)?.ci?.runs[0];
  assert(run?.definition);
  assert.equal(run.definition.blobSha, PR_DEFINITION_BLOB);
  assert.equal(run.definition.commitSha, workflowDefinitionCommit('fixture', 90));
  assert.notEqual(run.definition.commitSha, run.headSha);
  assert.equal(run.definition.runBinding?.runId, 90);
  assert.equal(run.definition.runBinding?.attempt, 1);
  assert.equal(run.definition.runBinding?.headSha, f.state.headSha);
  assert.deepEqual(
    span.workflow?.map((job) => [job.id, job.needs]),
    [
      ['prepare', []],
      ['matrix', ['prepare']],
    ]
  );
  assert.equal(span.stageHistory?.sampleCount, 2);
  assert(span.calibration && span.calibration.sampleCount > 0);
  assert.notEqual(span.calibration.errorBandSeconds, null);
  assert(
    buildInflightRows(running.view, clock + 2000)
      .find((row) => row.pr.number === ETA_PR)
      ?.forecast.segments.some((segment) => segment.end > clock + 2000)
  );
  const proofCalls = f.graphqlCalls.filter(
    (call) => call.operation === 'repository-board-workflow-files'
  );
  assert.equal(
    proofCalls.length,
    4,
    'New execution proof should reuse the two cached PR history definitions'
  );
  assert(
    proofCalls.every((call) => Array.isArray(call.variables.ids) && call.variables.ids.length <= 2)
  );
  assert(
    !f.restCalls.some((request) =>
      request.includes(`/contents/.github/workflows/ci.yml?ref=${f.state.headSha}`)
    )
  );
  f.state.phase = 'eta-completed';
  f.state.etaCompletedAt = new Date(clock).toISOString();
  const completed = await f.read();
  const terminal = completed.view.prs
    .find((pull) => pull.number === ETA_PR)
    ?.spans.find((item) => item.id === span.id);
  assert.equal(terminal?.outcome, 'success');
  assert.equal(terminal.end, f.state.etaCompletedAt);
});

test('a missing executed PR file keeps the observed-job fallback explicitly uncalibrated', async () => {
  const f = scenario('eta-running', false);
  const running = await f.read();
  const span = running.view.prs
    .find((pull) => pull.number === ETA_PR)
    ?.spans.find((item) => item.kind === 'checks' && item.current === true);
  assert(span && span.outcome === 'running');
  assert.equal(span.workflow, null);
  assert.equal(span.calibration?.sampleCount, 0);
  assert.equal(span.calibration.factor, 1);
  assert.equal(span.calibration.errorBandSeconds, null);
  assert(f.graphqlCalls.some((call) => call.operation === 'repository-board-workflow-files'));
  assert(!f.restCalls.some((request) => request.includes('/contents/')));
});

test('a push changes run identity and exact known prior-head evidence supplies its later cancellation', async () => {
  const f = scenario('head-running');
  f.state.headRunStartedAt = new Date(clock - 30_000).toISOString();
  const running = await f.read();
  const old = running.board.pullRequests[0]?.ci?.runs[0];
  assert(old && old.id === 60 && old.status === 'in_progress');
  f.state.phase = 'pushed';
  f.state.headPushedAt = new Date(clock + 1000).toISOString();
  f.state.headCancelledAt = f.state.headPushedAt;
  const pushed = await f.read();
  const source = pushed.board.pullRequests[0]!;
  assert.equal(source.ci?.runs[0]?.id, 61);
  assert.equal(source.ci?.runs[0]?.headSha, 'c'.repeat(40));
  const historical = source.ci?.history?.find((entry) => entry.run.id === old.id)?.run;
  assert(
    historical && historical.headSha === old.headSha && historical.createdAt === old.createdAt
  );
  assert.equal(historical.conclusion, 'cancelled');
  const view = pushed.view.prs[0]!;
  assert(
    view.spans.some(
      (span) =>
        span.current === false &&
        span.outcome === 'cancelled' &&
        span.end === f.state.headCancelledAt
    )
  );
  assert(view.spans.some((span) => span.current === true && span.outcome === 'queued'));
  assert(!view.needsYou.includes('ready-to-merge'));
});

test('two TEST repositories remain separate raw identities; foreign endpoints are rejected', async () => {
  const f = scenario();
  const primary = await f.read();
  const secondary = await f.read('other-fixture');
  assert.notEqual(primary.board.repositoryId, secondary.board.repositoryId);
  assert.equal(secondary.board.pullRequests[0]?.title, 'TEST secondary project pull request');
  assert.equal(secondary.board.pullRequests[0]?.headSha, f.state.secondaryHeadSha);
  assert.throws(() =>
    restFixture(f.state, new URL('https://api.github.com/repos/real/project/pulls'))
  );
  assert.throws(() =>
    parseFixtureState(
      JSON.stringify({
        ...f.state,
        phase: 'eta-completed',
        etaStartedAt: undefined,
        etaCompletedAt: undefined,
      })
    )
  );
});

test('external CLI process returns conditional raw source responses and audits only owned repository requests', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'pr-monitor-provider-TEST-'));
  try {
    const statePath = path.join(root, 'state.json');
    const auditPath = path.join(root, 'audit.ndjson');
    await writeFile(statePath, JSON.stringify(scenario('eta-running').state));
    const executable = fileURLToPath(new URL('./gh-fixture.ts', import.meta.url));
    const args = [
      executable,
      'api',
      '--hostname',
      'github.com',
      '--method',
      'GET',
      '--include',
      `/repos/test/fixture/pulls/${ETA_PR}`,
    ];
    const env = {
      ...process.env,
      GH_TOKEN: 'TEST_PRIVATE_CLI_ACCESS',
      PR_MONITOR_E2E_STATE: statePath,
      PR_MONITOR_E2E_AUDIT: auditPath,
    };
    const response = await promisify(execFile)(process.execPath, args, { env });
    assert.match(response.stdout, /HTTP\/2.0 200/);
    assert.match(response.stdout, /TEST observed forecast pull request/);
    const etag = /ETag: (.+)\r\n/.exec(response.stdout)?.[1];
    assert(etag);
    await assert.rejects(
      promisify(execFile)(process.execPath, [...args, '--header', `If-None-Match: ${etag}`], {
        env,
      }),
      (error: unknown) =>
        typeof error === 'object' &&
        error !== null &&
        'stdout' in error &&
        typeof error.stdout === 'string' &&
        /HTTP\/2.0 304/.test(error.stdout)
    );
    assert(!(await readFile(auditPath, 'utf8')).includes('TEST_PRIVATE_CLI_ACCESS'));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('test-context registration compiles without a production hook or registry change', () => {
  const plugin = new Function(`return (${contextFixturePlugin('/TEST-owned-root')});`)() as {
    transform(source: string, id: string): string;
  };
  const transformed = plugin.transform(
    'contextRegistry.registerContext(localContext);',
    '/source/src/main/index.ts'
  );
  assert.match(transformed, /new ServiceContext/);
  assert.match(transformed, /new LocalFileSystemProvider/);
  assert.match(transformed, /TEST-pr-monitor-isolated-context/);
  assert.doesNotThrow(() => new Function(transformed));
  assert.throws(() => plugin.transform('changed marker', '/source/src/main/index.ts'));
  assert.equal(
    plugin.transform('export {};', '/source/src/features/pr-monitor/main/index.ts'),
    undefined
  );
});

test('raw Device Flow fixture keeps pending and slow_down as protocol errors and audits no credentials', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'pr-monitor-oauth-TEST-'));
  try {
    const statePath = path.join(root, 'state.json');
    const auditPath = path.join(root, 'audit.ndjson');
    const files = { statePath, auditPath, gh: path.join(root, 'unused-gh') };
    const state = {
      ...scenario().state,
      cliAuthenticated: false,
      oauthApproved: false,
      oauthSlowDown: false,
    };
    const request = {
      method: 'POST',
      body: new URLSearchParams({
        client_id: 'TEST_PUBLIC_CLIENT_ID',
        device_code: 'TEST_PRIVATE_DEVICE_CODE',
        grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
      }),
    };
    const exchange = () =>
      githubFixtureFetch('https://github.com/login/oauth/access_token', request, files);
    await writeFile(statePath, JSON.stringify(state));
    const pending = await exchange();
    assert.equal(pending.status, 400);
    assert.deepEqual(await pending.json(), { error: 'authorization_pending' });
    state.oauthSlowDown = true;
    await writeFile(statePath, JSON.stringify(state));
    const slow = await exchange();
    assert.equal(slow.status, 400);
    assert.deepEqual(await slow.json(), { error: 'slow_down', interval: 10 });
    state.oauthSlowDown = false;
    state.oauthApproved = true;
    await writeFile(statePath, JSON.stringify(state));
    const connected = await exchange();
    assert.equal(connected.status, 200);
    assert.equal(
      ((await connected.json()) as { access_token: string }).access_token,
      'TEST_PRIVATE_OAUTH_ACCESS'
    );
    const proof = await githubFixtureFetch(
      'https://api.github.com/graphql',
      {
        method: 'POST',
        headers: { authorization: 'Bearer TEST_PRIVATE_OAUTH_ACCESS' },
        body: JSON.stringify({
          query: 'query RepositoryBoardWorkflowFiles($ids: [ID!]!) { nodes(ids: $ids) { id } }',
          variables: { ids: ['TEST_WFR_fixture_40'] },
        }),
      },
      files
    );
    assert.equal(proof.status, 200);
    const proofBody = (await proof.json()) as {
      data: {
        nodes: {
          id: string;
          url: string;
          runAttempt: number;
          file: { repositoryFileUrl: string };
        }[];
      };
    };
    assert.equal(proofBody.data.nodes[0]?.url, 'https://github.com/TEST/fixture/actions/runs/40');
    assert.equal(proofBody.data.nodes[0]?.runAttempt, 2);
    assert.equal(
      proofBody.data.nodes[0]?.file.repositoryFileUrl,
      `https://github.com/TEST/fixture/blob/${workflowDefinitionCommit('fixture', 40)}/.github/workflows/ci.yml`
    );
    const auditText = await readFile(auditPath, 'utf8');
    const audit = auditText
      .trim()
      .split('\n')
      .map((line): { oauthResult?: string; at?: number; operation?: string; nodes?: number } =>
        JSON.parse(line)
      );
    assert.deepEqual(
      audit.flatMap((event) => (event.oauthResult ? [event.oauthResult] : [])),
      ['authorization_pending', 'slow_down', 'connected']
    );
    assert(audit.filter((event) => event.oauthResult).every((event) => Number.isFinite(event.at)));
    assert(
      audit.some((event) => event.operation === 'RepositoryBoardWorkflowFiles' && event.nodes === 1)
    );
    assert(!auditText.includes('TEST_PRIVATE'));
    assert.throws(() => parseFixtureState(JSON.stringify({ ...state, oauthSlowDown: 'yes' })));
    assert.throws(() =>
      parseFixtureState(JSON.stringify({ ...state, healthResponse: 'pretend-live' }))
    );
    for (const healthResponse of ['healthy', 'unhealthy', 'unavailable'])
      assert.equal(
        parseFixtureState(JSON.stringify({ ...state, healthResponse })).healthResponse,
        healthResponse
      );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
