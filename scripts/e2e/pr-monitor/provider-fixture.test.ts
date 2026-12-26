import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

import {
  buildInflightRows,
  projectRepositoryBoardToInflight,
  repositoryBoardProductionCommit,
} from '@pr-monitor/core';
import {
  createFetchTransport,
  createGitHubReader,
  createRepositoryBoardReader,
} from '@pr-monitor/github';

import { contextFixturePlugin } from './context-fixture.ts';
import { writeExecutableFixture } from './executable-fixture.ts';
import { parseFixtureState, writeFixtureState } from './fixture-state.ts';
import { githubFixtureFetch } from './oauth-fixture.ts';
import { assertRestoredHistory, historyRunFacts } from './history-scenario.ts';
import {
  ENVIRONMENT,
  HEALTH_HOST,
  IMAGE,
  SECONDARY_IMAGE,
  PRODUCTION_SHA,
  SHIPPING_PARENT_SHA,
  SHIPPING_REPLACEMENT_SHA,
  productionMetadataBanner,
} from './production-fixture.ts';
import {
  DEFINITION_BLOB,
  PR_DEFINITION_BLOB,
  restFixture,
  workflowDefinitionCommit,
  workflowFilesFixture,
} from './provider-actions-fixture.ts';
import {
  ETA_PR,
  graphqlFixture,
  QUEUE_HEAD,
  REQUEUE_HEAD,
  repositoryIdentity,
} from './provider-board-fixture.ts';
import {
  shippingGraphqlFixture,
  SHIPPING_RUN,
  REPLACEMENT_RUN,
} from './provider-shipping-fixture.ts';

import type { FixturePhase, FixtureState } from './fixture-state.ts';

const clock = Date.parse('2026-12-01T12:00:00Z');

for (const credential of ['cli', 'device'] as const) {
  test(`held raw GraphQL with ${credential} credentials distinguishes release, revocation and timeout`, async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'pr-monitor-revocation-TEST-'));
    const files = {
      statePath: path.join(root, 'state.json'),
      auditPath: path.join(root, 'audit.ndjson'),
      gh: path.join(root, 'TEST-unused-gh'),
    };
    const audit = async (id: string) => {
      const rows = (await readFile(files.auditPath, 'utf8'))
        .split('\n')
        .filter(Boolean)
        .map((line): Record<string, unknown> => JSON.parse(line));
      return rows.filter((row) => row.provider === 'held-inventory' && row.id === id);
    };
    const waitEvent = async (id: string, event: string) => {
      const deadline = Date.now() + 2000;
      do {
        const row = (await audit(id)).find((item) => item.event === event);
        if (row) return row;
        await delay(5);
      } while (Date.now() < deadline);
      throw new Error('Missing held raw provider event: ' + event);
    };
    try {
      await writeFile(files.auditPath, '');
      for (const outcome of ['release', 'abort', 'timeout'] as const) {
        const id = `TEST-${credential}-${outcome}`;
        const state: FixtureState = {
          phase: 'passed',
          cliAuthenticated: credential === 'cli',
          oauthApproved: credential === 'device',
          holdOpenInventory: id,
        };
        await writeFixtureState(files.statePath, state);
        const controller = new AbortController();
        const transport = createFetchTransport({
          getToken: async () =>
            credential === 'cli' ? 'TEST_PRIVATE_CLI_ACCESS' : 'TEST_PRIVATE_OAUTH_ACCESS',
          fetch: (input, init) =>
            githubFixtureFetch(input instanceof Request ? input.url : input, init, files),
        });
        const graphql = transport.graphql;
        assert(graphql, 'The installed fetch transport must expose its native GraphQL adapter');
        let settled = false;
        const result = graphql({
          operation: 'repository-board-inventory',
          variables: { owner: 'TEST', name: 'fixture', states: ['OPEN'], first: 100, after: null },
          signal: controller.signal,
        });
        void result.then(
          () => {
            settled = true;
          },
          () => {
            settled = true;
          }
        );
        const started = await waitEvent(id, 'started');
        assert.equal(settled, false, 'Raw response completed without explicit release');
        if (outcome === 'timeout') {
          controller.abort(new DOMException('TEST transport deadline', 'TimeoutError'));
          await assert.rejects(result, { name: 'TimeoutError' });
          assert.deepEqual(
            (await audit(id)).map((row) => row.event),
            ['started', 'timed-out'],
            'A transport timeout must not qualify revocation or release'
          );
          continue;
        }
        if (outcome === 'abort') {
          controller.abort();
          const aborted = await waitEvent(id, 'aborted');
          assert.equal(aborted.abortName, 'AbortError');
          assert.equal(settled, false, 'Abort prematurely hid the late raw provider response');
        }
        await writeFixtureState(files.statePath, { ...state, releaseOpenInventory: id });
        const response = await result;
        assert.equal(response.status, 200);
        assert(JSON.stringify(response.body).includes('TEST deterministic pull request'));
        const rows = await audit(id);
        assert.deepEqual(
          rows.map((row) => row.event),
          outcome === 'abort' ? ['started', 'aborted', 'released'] : ['started', 'released']
        );
        const released = rows.at(-1)!;
        assert.equal(released.aborted, outcome === 'abort');
        assert.equal(released.abortName, outcome === 'abort' ? 'AbortError' : null);
        for (let index = 1; index < rows.length; index++) {
          const previous = rows[index - 1]!.monotonicNs;
          const current = rows[index]!.monotonicNs;
          assert(typeof previous === 'string' && typeof current === 'string');
          assert(BigInt(previous) < BigInt(current), 'Provider receipt order is not monotonic');
        }
        assert(typeof started.monotonicNs === 'string');
      }
      const receipt = await readFile(files.auditPath, 'utf8');
      assert(!receipt.includes('TEST_PRIVATE'), 'Provider receipt disclosed a credential');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
}

test('a transport timeout during held-state read or release receipt cannot return a late success', async (context) => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'pr-monitor-timeout-race-TEST-'));
  const files = {
    statePath: path.join(root, 'state.json'),
    auditPath: path.join(root, 'audit.ndjson'),
    gh: path.join(root, 'TEST-unused-gh'),
  };
  try {
    for (const credential of ['cli', 'device'] as const) {
      for (const boundary of ['state-read', 'release-receipt'] as const) {
        await writeFile(files.auditPath, '');
        const id = `TEST-timeout-${credential}-${boundary}`;
        await writeFixtureState(files.statePath, {
          phase: 'passed',
          cliAuthenticated: credential === 'cli',
          oauthApproved: credential === 'device',
          holdOpenInventory: id,
          releaseOpenInventory: id,
        });
        const controller = new AbortController();
        const timeout = () =>
          controller.abort(new DOMException('TEST deadline during release', 'TimeoutError'));
        const originalRead = fs.promises.readFile;
        const originalAppend = fs.promises.appendFile;
        let stateReads = 0;
        let raced = false;
        try {
          // Keep the actual disk operation, but deterministically expire the real
          // signal after its I/O completes and before the fixture resumes.
          context.mock.method(
            fs.promises,
            'readFile',
            async (...args: Parameters<typeof originalRead>) => {
              const value = await originalRead(...args);
              if (args[0] === files.statePath && ++stateReads === 2 && boundary === 'state-read') {
                raced = true;
                timeout();
              }
              return value;
            }
          );
          context.mock.method(
            fs.promises,
            'appendFile',
            async (...args: Parameters<typeof originalAppend>) => {
              await originalAppend(...args);
              if (
                args[0] === files.auditPath &&
                typeof args[1] === 'string' &&
                JSON.parse(args[1]).event === 'released' &&
                boundary === 'release-receipt'
              ) {
                raced = true;
                timeout();
              }
            }
          );
          syncBuiltinESMExports();
          const transport = createFetchTransport({
            getToken: async () =>
              credential === 'cli' ? 'TEST_PRIVATE_CLI_ACCESS' : 'TEST_PRIVATE_OAUTH_ACCESS',
            fetch: (input, init) =>
              githubFixtureFetch(input instanceof Request ? input.url : input, init, files),
          });
          const graphql = transport.graphql;
          assert(graphql);
          await assert.rejects(
            graphql({
              operation: 'repository-board-inventory',
              variables: {
                owner: 'TEST',
                name: 'fixture',
                states: ['OPEN'],
                first: 100,
                after: null,
              },
              signal: controller.signal,
            }),
            { name: 'TimeoutError' },
            `${credential}/${boundary} returned success after its real signal timed out`
          );
          assert(raced, 'The test never reached its actual awaited release boundary');
          const events = (await readFile(files.auditPath, 'utf8'))
            .split('\n')
            .filter(Boolean)
            .map((line): Record<string, unknown> => JSON.parse(line))
            .filter((row) => row.provider === 'held-inventory');
          assert(events.some((event) => event.event === 'timed-out'));
          assert(!events.some((event) => event.event === 'aborted'));
        } finally {
          context.mock.restoreAll();
          syncBuiltinESMExports();
        }
      }
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('raw production fixture serves distinct authenticated images and isolates one registry failure', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'pr-monitor-images-TEST-'));
  try {
    const files = {
      statePath: path.join(root, 'state.json'),
      auditPath: path.join(root, 'audit.ndjson'),
    };
    await writeFile(
      files.statePath,
      JSON.stringify({
        phase: 'production',
        cliAuthenticated: true,
        oauthApproved: false,
        productionAt: new Date(clock - 60_000).toISOString(),
      })
    );
    const source = [
      "Object.defineProperty(process,'type',{value:'browser'});",
      productionMetadataBanner(files),
      "const assert=require('node:assert/strict'),https=require('node:https'),fs=require('node:fs'),crypto=require('node:crypto');",
      "function get(url,headers={}){return new Promise((resolve,reject)=>{const request=https.request(new URL(url),{method:'GET',agent:false,headers,lookup(_host,_options,done){done(null,[{address:'8.8.8.8',family:4}]);}},response=>{const chunks=[];response.on('data',chunk=>chunks.push(chunk));response.on('error',reject);response.on('end',()=>{const bytes=Buffer.concat(chunks);resolve({status:response.statusCode,headers:response.headers,bytes,body:JSON.parse(bytes.toString())});});});request.on('error',reject);request.end();});}",
      '(async()=>{const images=' +
        JSON.stringify([IMAGE, SECONDARY_IMAGE]) +
        ',commit=' +
        JSON.stringify(PRODUCTION_SHA) +
        ',digests=[];',
      "for(const image of images){const url='https://ghcr.io/v2/'+image+'/manifests/'+commit;const challenge=await get(url);assert.equal(challenge.status,401);assert(challenge.headers['www-authenticate'].includes('scope=\"repository:'+image+':pull\"'));const token=await get('https://ghcr.io/token?service=ghcr.io&scope='+encodeURIComponent('repository:'+image+':pull'));assert.equal(token.status,200);const response=await get(url,{Authorization:'Bearer '+token.body.token});assert.equal(response.status,200);assert.equal(response.body.annotations['org.opencontainers.image.revision'],commit);assert.equal(response.body.annotations['org.opencontainers.image.title'],image);const digest='sha256:'+crypto.createHash('sha256').update(response.bytes).digest('hex');assert.equal(response.headers['docker-content-digest'],digest);digests.push(digest);}",
      'const statePath=' +
        JSON.stringify(files.statePath) +
        ";const state=JSON.parse(fs.readFileSync(statePath,'utf8'));state.secondaryRegistryUnavailable=true;fs.writeFileSync(statePath,JSON.stringify(state));",
      "const statuses=[];for(const image of images){statuses.push((await get('https://ghcr.io/v2/'+image+'/manifests/'+commit,{Authorization:'Bearer TEST-ANONYMOUS-PULL'})).status);}assert.deepEqual(statuses,[200,500]);assert.notEqual(digests[0],digests[1]);",
      "state.secondaryRegistryUnavailable=false;state.shippingEvidence='replacement';fs.writeFileSync(statePath,JSON.stringify(state));const replacement=" +
        JSON.stringify(SHIPPING_REPLACEMENT_SHA) +
        ';',
      "for(const image of images){const response=await get('https://ghcr.io/v2/'+image+'/manifests/'+replacement,{Authorization:'Bearer TEST-ANONYMOUS-PULL'});assert.equal(response.status,200);assert.equal(response.body.annotations['org.opencontainers.image.revision'],replacement);}",
      'const health=await get(' +
        JSON.stringify('https://' + HEALTH_HOST + '/status') +
        ');assert.equal(health.body.commit,replacement);process.stdout.write(JSON.stringify({digests,statuses,replacement:health.body.commit}));})().catch(error=>{process.stderr.write(String(error));process.exitCode=1;});',
    ].join('\n');
    const result = await promisify(execFile)(process.execPath, [
      '--max-old-space-size=128',
      '--eval',
      source,
    ]);
    const receipt: unknown = JSON.parse(result.stdout);
    assert(receipt && typeof receipt === 'object' && 'statuses' in receipt);
    assert.deepEqual(receipt.statuses, [200, 500]);
    const audit = await readFile(files.auditPath, 'utf8');
    assert(
      audit.includes('/v2/' + IMAGE + '/manifests/') &&
        audit.includes('/v2/' + SECONDARY_IMAGE + '/manifests/')
    );
    assert(
      !audit.includes('TEST_SECRET_PROVIDER_PAYLOAD') && !audit.includes('TEST-ANONYMOUS-PULL')
    );
    assert.equal(
      parseFixtureState(await readFile(files.statePath, 'utf8')).secondaryRegistryUnavailable,
      false
    );
    assert.equal(
      parseFixtureState(await readFile(files.statePath, 'utf8')).shippingEvidence,
      'replacement'
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

function scenario(
  phase: FixturePhase = 'passed',
  workflowFilesAvailable = true,
  expectedRepositoryId?: string,
  history?: {
    load(
      scope: { repositoryId: string; policyKey: string },
      signal?: AbortSignal
    ): Promise<unknown | null>;
    stage(
      scope: { repositoryId: string; policyKey: string },
      checkpoint: unknown,
      signal?: AbortSignal
    ): Promise<void>;
  },
  observeDeployments = true
) {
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
  const options: Parameters<typeof createGitHubReader>[0] = {
    observeDeployments,
    ...(history ? { history } : {}),
    ...(expectedRepositoryId ? { expectedRepositoryId } : {}),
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
              : request.operation === 'repository-board-shipping'
                ? 'RepositoryBoardShipping'
                : null;
      assert(query, 'Unexpected repository board operation');
      const raw = { query, variables: { ...request.variables } };
      return {
        status: 200,
        headers: {},
        body:
          query === 'RepositoryBoardWorkflowFiles'
            ? workflowFilesFixture(state, raw, workflowFilesAvailable)
            : query === 'RepositoryBoardShipping'
              ? shippingGraphqlFixture(state, raw)
              : graphqlFixture(state, raw),
      };
    },
    transport: async (request) => {
      restCalls.push(request.path);
      if (!workflowFilesAvailable && /\/contents\/\.github\/workflows(?:\/|$)/.test(request.path))
        return { status: 404, headers: {}, body: null };
      const {
        body,
        headers,
        status = 200,
      } = restFixture(state, new URL(request.path, 'https://api.github.com'));
      return { status, headers: headers ?? {}, body };
    },
  };
  const reader = createGitHubReader(options);
  const read = async (repository = 'fixture') => {
    now += 1000;
    assert(reader.repositoryBoard);
    const result = await reader.repositoryBoard({
      repository: { provider: 'github', owner: 'TEST', repo: repository },
      windowStart: new Date(now - 30 * 60 * 60_000).toISOString(),
      stageHistory: {},
      includeDeployments: state.phase === 'production' || state.phase === 'rollback',
    });
    assert(result.ok, JSON.stringify(result));
    return { board: result.value, view: projectRepositoryBoardToInflight(result.value) };
  };
  const identity = async (repository = 'fixture') =>
    createRepositoryBoardReader({
      ...options,
      maxBoardGraphQLCalls: 1,
      maxBoardPages: 1,
      maxBoardDetails: 1,
    }).read({
      repository: { provider: 'github', owner: 'TEST', repo: repository },
      windowStart: new Date(now).toISOString(),
    });
  return { state, graphqlCalls, restCalls, reader, read, identity };
}

async function assertShippingCapability(observeDeployments: boolean) {
  const f = scenario(
    'production',
    observeDeployments,
    repositoryIdentity('fixture').node_id,
    undefined,
    observeDeployments
  );
  for (const mode of ['unproven', 'shared', 'replacement-unproven', 'replacement'] as const) {
    f.state.shippingEvidence = mode;
    const beforeGraphql = f.graphqlCalls.length;
    const beforeRest = f.restCalls.length;
    const { board } = await f.read();
    assert.equal(board.shipping?.coverage, 'complete');
    // The actual host attaches the selected target after its provider read. Keep
    // that environment input explicit here so deployment evidence is selected.
    const withTarget = {
      ...board,
      production: {
        environment: ENVIRONMENT,
        observedAt: board.generatedAt,
        health: null,
        registry: null,
      },
    };
    const view = projectRepositoryBoardToInflight(withTarget);
    const first = view.prs.find((pr) => pr.number === 4);
    const companion = view.prs.find((pr) => pr.number === 5);
    assert(first && companion);
    assert.equal(
      board.pullRequests.find((pr) => pr.number === 5)?.mergeCommitSha,
      SHIPPING_PARENT_SHA
    );
    const expectedRun = mode === 'replacement' ? REPLACEMENT_RUN : SHIPPING_RUN;
    assert.equal(first.shippedBy?.runId, expectedRun);
    if (mode === 'unproven') {
      assert.deepEqual(first.shippedBy.withPrs, []);
      assert.equal(companion.shippedBy, null);
    } else {
      assert.equal(companion.shippedBy?.runId, expectedRun);
      assert.deepEqual(first.shippedBy.withPrs, [5]);
      assert.deepEqual(companion.shippedBy.withPrs, [4]);
    }
    if (mode === 'replacement-unproven') assert.equal(first.shippedBy.outcome, 'cancelled');
    if (mode === 'replacement') {
      assert.equal(
        repositoryBoardProductionCommit(withTarget, ENVIRONMENT),
        SHIPPING_REPLACEMENT_SHA
      );
      for (const pr of [first, companion]) {
        assert(
          pr.spans.some(
            (span) =>
              span.current === false &&
              span.outcome === 'cancelled' &&
              span.url?.includes('/runs/' + SHIPPING_RUN)
          )
        );
        if (observeDeployments) {
          assert(
            pr.spans.some(
              (span) =>
                span.current === true && span.kind === 'deploy' && span.outcome === 'success'
            )
          );
          assert(pr.markers.some((marker) => marker.kind === 'deployed'));
        }
      }
    } else assert.equal(repositoryBoardProductionCommit(withTarget, ENVIRONMENT), PRODUCTION_SHA);
    if (!observeDeployments) {
      assert(board.pullRequests.every((pr) => pr.ci?.deployments === undefined));
      assert(board.shipping.runs.every((entry) => entry.deployments.length === 0));
      for (const pr of [first, companion]) {
        assert.deepEqual(pr.deploymentReports, []);
        assert(!pr.spans.some((span) => span.kind === 'deploy'));
        assert(!pr.markers.some((marker) => marker.kind === 'deployed'));
      }
    }
    const proofs = f.graphqlCalls
      .slice(beforeGraphql)
      .filter((call) => call.operation === 'repository-board-shipping');
    assert.equal(proofs.length, 1);
    assert.deepEqual(proofs[0]!.variables, {
      ids: mode.startsWith('replacement')
        ? ['TEST_WFR_fixture_81', 'TEST_WFR_fixture_80']
        : ['TEST_WFR_fixture_80'],
      includeDeployments: observeDeployments,
    });
    const rest = f.restCalls.slice(beforeRest);
    assert.equal(rest.filter((url) => url.includes('event=push&branch=main')).length, 1);
    assert(rest.length <= 40, 'Small native shipping fixture escaped its existing REST bound');
    assert(
      f.graphqlCalls.length - beforeGraphql <= 40,
      'Shipping escaped the shared GraphQL bound'
    );
  }
}
for (const observeDeployments of [true, false])
  test(`raw shared shipping preserves ancestry and replacement with deployment access ${observeDeployments}`, () =>
    assertShippingCapability(observeDeployments));

test('raw fixtures resolve each grant identity with exactly one existing GraphQL inventory call', async () => {
  for (const repository of ['fixture', 'other-fixture'] as const) {
    const f = scenario('inventory');
    const result = await f.identity(repository);
    assert(result.ok, JSON.stringify(result));
    assert.equal(result.value.repositoryId, repositoryIdentity(repository).node_id);
    assert.equal(f.graphqlCalls.length, 1, 'Identity must not page or expand PR metadata');
    assert.equal(f.graphqlCalls[0]?.operation, 'repository-board-inventory');
    assert.deepEqual(f.graphqlCalls[0]?.variables, {
      owner: 'TEST',
      name: repository,
      states: ['OPEN'],
      first: 100,
      after: null,
    });
    assert.equal(f.restCalls.length, 0, 'Identity must not start legacy or CI REST reads');
  }
});

test('raw REST base repository identity matches GraphQL and passes strict bound legacy readers', async () => {
  for (const name of ['fixture', 'other-fixture'] as const) {
    const expectedRepositoryId = repositoryIdentity(name).node_id;
    const f = scenario('passed', true, expectedRepositoryId);
    const repository = { provider: 'github' as const, owner: 'TEST', repo: name };
    const listed = await f.reader.list({ repository });
    assert(listed.ok, JSON.stringify(listed));
    assert(listed.value.items.length > 0);
    assert(listed.value.items.every((item) => item.repositoryId === expectedRepositoryId));
    const selected = await f.reader.get({ pullRequest: { repository, number: 3 } });
    assert(selected.ok, JSON.stringify(selected));
    assert.equal(selected.value.pullRequest.repositoryId, expectedRepositoryId);
    const board = await f.read(name);
    assert.equal(board.board.repositoryId, expectedRepositoryId);
  }
});

test('bound raw readers reject the other fixture identity before returning legacy or board data', async () => {
  const f = scenario('passed', true, repositoryIdentity('fixture').node_id);
  const repository = { provider: 'github' as const, owner: 'TEST', repo: 'other-fixture' };
  const results = [
    await f.reader.list({ repository }),
    await f.reader.get({ pullRequest: { repository, number: 3 } }),
    await f.reader.repositoryBoard!({
      repository,
      windowStart: new Date(clock - 30 * 60 * 60_000).toISOString(),
    }),
  ];
  for (const result of results) {
    assert.equal(result.ok, false, 'A bound grant exposed another repository identity');
    if (!result.ok) assert.equal(result.error.kind, 'invalid_request');
    assert(!('value' in result), 'An identity failure retained a private source payload');
  }
});

test('raw startup and refresh details preserve the exact complete unresolved review thread', async () => {
  const f = scenario('queued', true, repositoryIdentity('fixture').node_id);
  for (let read = 0; read < 2; read++) {
    const { board, view } = await f.read();
    const pull = board.pullRequests.find((item) => item.number === 3);
    assert(pull, 'The actual reader did not return the fixture pull request');
    assert.equal(board.coverage.reviewThreads, 'complete');
    assert.equal(pull.reviewThreadCount, 1);
    assert.equal(pull.reviewThreadsComplete, true);
    assert.equal(pull.reviewThreads.length, 1);
    const thread = pull.reviewThreads[0]!;
    assert.equal(thread.id, 'TEST-review-thread');
    assert.equal(thread.isResolved, false);
    assert.equal(thread.isOutdated, false);
    assert.equal(thread.commentsComplete, true);
    assert.equal(thread.comments[0]?.body, 'Please handle this edge case.');
    const projected = view.prs.find((item) => item.number === 3);
    assert(projected, 'The original projection omitted the fixture pull request');
    assert.equal(projected.unresolvedThreads, 1);
    assert.equal(projected.reviewThreadsComplete, true);
  }
  assert.equal(
    f.graphqlCalls.filter((call) => call.operation === 'repository-board-details').length,
    2,
    'Each observation must read raw review details through the installed provider'
  );
});

test('raw detail batches preserve mixed repository order, duplicates and phase freshness', () => {
  const state: FixtureState = {
    phase: 'inventory',
    cliAuthenticated: true,
    oauthApproved: false,
    productionAt: new Date(clock).toISOString(),
  };
  const details = (ids: unknown[]) => {
    const result = graphqlFixture(state, {
      query: 'RepositoryBoardPullRequestDetails',
      variables: { ids },
    });
    assert(result.data.nodes);
    return result.data.nodes;
  };
  const ids = [
    'PR_B_node_3',
    'PR_node_900',
    'PR_node_3',
    'PR_node_901',
    'PR_B_node_3',
    'PR_node_900',
  ];
  const inventory = details(ids);
  assert.deepEqual(
    inventory.map((pull) => pull.id),
    ids
  );
  assert.deepEqual(
    inventory.map((pull) => pull.timelineItems.nodes.map((event) => event.__typename)),
    [[], ['MergedEvent'], [], ['ClosedEvent'], [], ['MergedEvent']]
  );
  assert.deepEqual(inventory[1], inventory[5]);
  assert.notEqual(inventory[1], inventory[5], 'Duplicate IDs still receive independent details');
  assert.throws(
    () => details(['PR_node_900', 'PR_B_node_900']),
    /Unknown TEST pull request detail node/,
    'A primary repository node must not satisfy a secondary repository lookup'
  );
  state.phase = 'passed';
  const passed = details(['PR_node_3', 'PR_B_node_3']);
  assert.deepEqual(
    passed.map((pull) => pull.reviewThreads.totalCount),
    [1, 0]
  );
  assert.throws(() => details(['PR_node_900']), /Unknown TEST pull request detail node/);
  state.phase = 'inventory';
  assert.deepEqual(details(ids), inventory, 'A later request must use its current fixture phase');
  assert.deepEqual(details([]), []);
  assert.throws(() => details(['PR_node_9999']), /Unknown TEST pull request detail node/);
  assert.throws(() => details(['FOREIGN_node_3']), /Unknown TEST GraphQL node/);
  assert.throws(() => details([3]), { name: 'AssertionError' });
});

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

async function assertQueueHistoryCapability(workflowFilesAvailable: boolean) {
  const f = scenario('queue-ready', workflowFilesAvailable);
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
  assert.equal(queue?.runs[0]?.id, 70);
  assert.equal(queue.runs[0]?.attempt, 1);
  assert.equal(queue.runs[0]?.headSha, QUEUE_HEAD);
  assert.deepEqual(
    queue.runs[0]?.jobs.map((job) => job.name),
    ['TEST gate', 'TEST verify']
  );
  const span = running.view.prs
    .find((pull) => pull.number === 3)
    ?.spans.find((item) => item.kind === 'queue' && item.current === true);
  assert(span);
  if (workflowFilesAvailable) {
    assert.equal(queue.runs[0]?.definition?.blobSha, DEFINITION_BLOB);
    assert.equal(span.stageHistory?.sampleCount, 3);
    assert(span.calibration && span.calibration.sampleCount > 0);
  } else {
    assert.equal(queue.runs[0]?.definition, undefined);
    assert.equal(span.workflow, null);
    assert.equal(span.historyKey, null);
    assert.equal(span.stageHistory, undefined);
    assert.equal(span.calibration?.state, 'uncalibrated');
    assert.equal(span.calibration.sampleCount, 0);
    assert.equal(span.calibration.factor, 1);
    assert.equal(span.calibration.errorBandSeconds, null);
  }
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
}
for (const workflowFilesAvailable of [true, false])
  test(`raw queue transitions retain identity and history with workflow access ${workflowFilesAvailable}`, () =>
    assertQueueHistoryCapability(workflowFilesAvailable));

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

test('an Actions-only outage preserves current repository authorization and marks CI evidence partial', async () => {
  const f = scenario('eta-completed');
  f.state.etaCompletedAt = new Date(clock).toISOString();
  const before = await f.read();
  assert(before.board.pullRequests.find((pull) => pull.number === ETA_PR)?.ci?.runs.length);
  f.state.actionsUnavailable = true;
  assert.equal(
    restFixture(f.state, new URL('https://api.github.com/repos/TEST/fixture/actions/runs')).status,
    503
  );
  assert.equal(
    restFixture(f.state, new URL('https://api.github.com/repos/TEST/other-fixture/actions/runs'))
      .status,
    undefined
  );
  const outage = await f.read();
  assert.equal(outage.board.repositoryId, before.board.repositoryId);
  const pull = outage.board.pullRequests.find((entry) => entry.number === ETA_PR);
  assert(pull);
  assert.notEqual(pull.ci?.coverage, 'complete');
  f.state.actionsUnavailable = false;
  const recovered = await f.read();
  assert.equal(
    recovered.board.pullRequests.find((entry) => entry.number === ETA_PR)?.ci?.coverage,
    'complete'
  );
});

async function assertRestoredHistoryCapability(workflowFilesAvailable: boolean) {
  let saved: string | null = null;
  const loads: { repositoryId: string; policyKey: string }[] = [];
  const scopes: { repositoryId: string; policyKey: string }[] = [];
  const history = {
    async load(scope: { repositoryId: string; policyKey: string }): Promise<unknown | null> {
      loads.push(scope);
      // Cross an actual serialization boundary; never share the old reader's in-memory state.
      return saved === null ? null : (JSON.parse(saved) as unknown);
    },
    async stage(scope: { repositoryId: string; policyKey: string }, checkpoint: unknown) {
      scopes.push(scope);
      saved = JSON.stringify(checkpoint);
    },
  };
  const repositoryId = repositoryIdentity('fixture').node_id;
  const first = scenario('eta-completed', workflowFilesAvailable, repositoryId, history);
  first.state.etaCompletedAt = new Date(clock).toISOString();
  const before = await first.read();
  const original = before.board.pullRequests
    .find((pull) => pull.number === ETA_PR)
    ?.ci?.runs.find((run) => run.id === 90);
  assert(original && saved !== null, 'Production reader did not stage its real completed history');
  const expected = historyRunFacts(original);
  const replacement = scenario('eta-completed', workflowFilesAvailable, repositoryId, history);
  replacement.state.etaCompletedAt = first.state.etaCompletedAt;
  replacement.state.actionsUnavailable = true;
  assert.notEqual(replacement.reader, first.reader);
  const restored = await replacement.read();
  assertRestoredHistory(restored.board, expected);
  assert.equal(loads.length, 2);
  assert.deepEqual(
    loads[1],
    scopes[0],
    'Replacement reader changed the immutable repository/policy scope'
  );
  assert(replacement.graphqlCalls.some((call) => call.operation === 'repository-board-inventory'));
  assert(replacement.restCalls.some((request) => request.includes('/actions/')));
  replacement.state.actionsUnavailable = false;
  const recovered = await replacement.read();
  const ci = recovered.board.pullRequests.find((pull) => pull.number === ETA_PR)?.ci;
  assert.equal(ci?.coverage, 'complete');
  const terminal = ci.history?.filter((item) => item.run.id === 90 && item.run.attempt === 1);
  assert(terminal && terminal.length === 1);
  assert.deepEqual(historyRunFacts(terminal[0]!.run), expected);
  if (!workflowFilesAvailable) assert.equal(terminal[0]!.run.definition, undefined);
}
for (const workflowFilesAvailable of [true, false])
  test(`a separate production reader restores and deduplicates serialized history with workflow access ${workflowFilesAvailable}`, () =>
    assertRestoredHistoryCapability(workflowFilesAvailable));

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
  assert.equal(span.stageHistory, undefined);
  assert.equal(span.historyKey, null);
  const run = running.board.pullRequests.find((pull) => pull.number === ETA_PR)?.ci?.runs[0];
  assert(run && run.id === 90 && run.attempt === 1 && run.headSha === f.state.headSha);
  assert.equal(run.definition, undefined);
  assert.equal(run.jobs.length, 2);
  assert(
    buildInflightRows(running.view, clock + 1000)
      .find((row) => row.pr.number === ETA_PR)
      ?.forecast.segments.some(
        (segment) => segment.kind === 'checks' && segment.end > clock + 1000
      ),
    'Observed jobs lost their explicitly uncalibrated forecast'
  );
  assert(f.graphqlCalls.some((call) => call.operation === 'repository-board-workflow-files'));
  assert(!f.restCalls.some((request) => request.includes('/contents/')));
  f.state.phase = 'eta-completed';
  f.state.etaCompletedAt = new Date(clock + 2000).toISOString();
  const completed = await f.read();
  const observed = completed.board.pullRequests
    .find((pull) => pull.number === ETA_PR)
    ?.ci?.runs.find((item) => item.id === run.id);
  assert(observed && observed.status === 'completed' && observed.conclusion === 'success');
  assert.equal(observed.definition, undefined);
  assert.equal(observed.updatedAt, f.state.etaCompletedAt);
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

test('CLI auth and identity probes succeed without the repository fixture graph', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'pr-monitor-cli-probes-TEST-'));
  try {
    const fixtureRoot = path.join(root, 'isolated');
    fs.mkdirSync(fixtureRoot);
    await writeFile(path.join(fixtureRoot, 'package.json'), JSON.stringify({ type: 'module' }));
    const executable = path.join(fixtureRoot, 'gh-fixture.ts');
    fs.copyFileSync(fileURLToPath(new URL('./gh-fixture.ts', import.meta.url)), executable);
    fs.copyFileSync(
      fileURLToPath(new URL('./fixture-state.ts', import.meta.url)),
      path.join(fixtureRoot, 'fixture-state.ts')
    );
    assert.equal(fs.existsSync(path.join(fixtureRoot, 'provider-actions-fixture.ts')), false);

    const statePath = path.join(root, 'state.json');
    const auditPath = path.join(root, 'audit.ndjson');
    await writeFile(statePath, JSON.stringify(scenario().state));
    await writeFile(auditPath, '');
    const env = {
      ...process.env,
      GH_TOKEN: 'TEST_PRIVATE_CLI_ACCESS',
      PR_MONITOR_E2E_STATE: statePath,
      PR_MONITOR_E2E_AUDIT: auditPath,
    };
    const auth = await promisify(execFile)(
      process.execPath,
      [executable, 'auth', 'token', '--hostname', 'github.com'],
      { env }
    );
    assert.equal(auth.stdout.trim(), 'TEST_PRIVATE_CLI_ACCESS');

    const identity = await promisify(execFile)(
      process.execPath,
      [
        executable,
        'api',
        '--hostname',
        'github.com',
        '--method',
        'GET',
        '--include',
        '/user',
        '--jq',
        '{id: .id}',
      ],
      { env }
    );
    assert.match(identity.stdout, /HTTP\/2.0 200/);
    assert.match(identity.stdout, /"id":123/);

    const audit = (await readFile(auditPath, 'utf8'))
      .trim()
      .split('\n')
      .map((line): Record<string, unknown> => JSON.parse(line));
    assert.equal(audit.length, 2);
    assert.deepEqual(
      audit.map((entry) => (entry.args as string[])[0]),
      ['auth', 'api']
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('concurrent executable fixtures retain native launchers and lazy repository chunks', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "pr-monitor-compiled-TEST-#' space-"));
  try {
    const executable = path.join(root, process.platform === 'win32' ? 'gh.cmd' : 'gh');
    const runtime = path.join(
      root,
      process.platform === 'win32' ? 'deny-runtime.cmd' : 'deny-runtime'
    );
    await Promise.all([
      writeExecutableFixture(executable, new URL('./gh-fixture.ts', import.meta.url)),
      writeExecutableFixture(runtime, new URL('./deny-runtime.ts', import.meta.url)),
    ]);
    const directories = fs
      .readdirSync(root, { withFileTypes: true })
      .filter((entry) => entry.isDirectory());
    assert.equal(directories.length, 2, 'Concurrent builds must have separate owned outputs');
    const ghDirectory = directories.find((entry) =>
      entry.name.startsWith(path.basename(executable) + '.compiled-')
    );
    assert(ghDirectory);
    const ghBuild = path.join(root, ghDirectory.name);
    const chunks = fs.readdirSync(ghBuild).filter((name) => /^chunk-.*\.mjs$/.test(name));
    assert(chunks.length > 0, 'The repository fixture must remain a lazy ESM chunk');
    for (const chunk of chunks) await rm(path.join(ghBuild, chunk));

    const statePath = path.join(root, 'state.json');
    const auditPath = path.join(root, 'audit.ndjson');
    const runtimeAudit = path.join(root, 'runtime.ndjson');
    await writeFixtureState(statePath, scenario().state);
    const env = {
      ...process.env,
      GH_TOKEN: 'TEST_PRIVATE_CLI_ACCESS',
      PR_MONITOR_E2E_STATE: statePath,
      PR_MONITOR_E2E_AUDIT: auditPath,
      PR_MONITOR_E2E_RUNTIME_AUDIT: runtimeAudit,
      PR_MONITOR_E2E_RUNTIME_VERSION: 'TEST compiled runtime',
    };
    const invoke = async (file: string, args: string[]) => {
      if (process.platform === 'win32') {
        const shim = await readFile(file, 'utf8');
        assert(shim.includes(`"%_prog%" "${file}.mjs" %*`));
        return promisify(execFile)(process.execPath, [`${file}.mjs`, ...args], {
          env,
          timeout: 10_000,
        });
      }
      return promisify(execFile)(file, args, { env, timeout: 10_000 });
    };
    const auth = await invoke(executable, ['auth', 'token', '--hostname', 'github.com']);
    assert.equal(auth.stdout, 'TEST_PRIVATE_CLI_ACCESS\n');
    const identity = await invoke(executable, [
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
    assert.equal(
      identity.stdout,
      'HTTP/2.0 200 Fixture\r\nContent-Type: application/json\r\n\r\n{"id":123}'
    );
    await assert.rejects(
      invoke(executable, [
        'api',
        '--hostname',
        'github.com',
        '--method',
        'GET',
        '--include',
        '/repos/test/fixture/pulls/3',
      ]),
      (error: unknown) =>
        typeof error === 'object' &&
        error !== null &&
        'stderr' in error &&
        typeof error.stderr === 'string' &&
        error.stderr.includes('ERR_MODULE_NOT_FOUND')
    );
    const version = await invoke(runtime, ['--version']);
    assert.equal(version.stdout, 'TEST compiled runtime\n');
    await assert.rejects(invoke(runtime, ['TEST-denied-launch']), { code: 77 });
    assert.deepEqual(
      (await readFile(runtimeAudit, 'utf8'))
        .trim()
        .split('\n')
        .map((line): unknown => JSON.parse(line)),
      [['--version'], ['TEST-denied-launch']]
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('compiled CLI children preserve source bytes, conditional responses and fresh authorization state', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'pr-monitor-provider-TEST-'));
  try {
    const statePath = path.join(root, 'state.json');
    const auditPath = path.join(root, 'audit.ndjson');
    const sourceAuditPath = path.join(root, 'source-audit.ndjson');
    await writeFile(statePath, JSON.stringify(scenario('eta-running').state));
    const source = new URL('./gh-fixture.ts', import.meta.url);
    const executable = path.join(root, process.platform === 'win32' ? 'gh.cmd' : 'gh');
    await writeExecutableFixture(executable, source);
    const args = [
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
    const invoke = async (entry: string, probe: string[], audit: string) => {
      try {
        const output = await promisify(execFile)(process.execPath, [entry, ...probe], {
          env: { ...env, PR_MONITOR_E2E_AUDIT: audit },
          timeout: 10_000,
        });
        return { code: 0, stdout: output.stdout, stderr: output.stderr };
      } catch (error) {
        assert(typeof error === 'object' && error !== null);
        assert('code' in error && typeof error.code === 'number');
        assert('stdout' in error && typeof error.stdout === 'string');
        assert('stderr' in error && typeof error.stderr === 'string');
        return { code: error.code, stdout: error.stdout, stderr: error.stderr };
      }
    };
    const compare = async (probe: string[]) => {
      const maintained = await invoke(fileURLToPath(source), probe, sourceAuditPath);
      const compiled = await invoke(`${executable}.mjs`, probe, auditPath);
      assert.deepEqual(compiled, maintained);
      assert.equal(await readFile(auditPath, 'utf8'), await readFile(sourceAuditPath, 'utf8'));
      return compiled;
    };
    const authArgs = ['auth', 'token', '--hostname', 'github.com'];
    const userArgs = [
      'api',
      '--hostname',
      'github.com',
      '--method',
      'GET',
      '--include',
      '/user',
      '--jq',
      '{id: .id}',
    ];
    const auth = await compare(authArgs);
    assert.equal(auth.code, 0);
    assert.equal(auth.stdout.trim(), 'TEST_PRIVATE_CLI_ACCESS');
    const identity = await compare(userArgs);
    assert.equal(identity.code, 0);
    assert.match(identity.stdout, /HTTP\/2.0 200/);
    assert.match(identity.stdout, /"id":123/);
    await writeFixtureState(statePath, {
      ...scenario('eta-running').state,
      cliAuthenticated: false,
    });
    for (const probe of [authArgs, userArgs]) {
      const denied = await compare(probe);
      assert.equal(denied.code, 4);
      assert.equal(denied.stdout, '');
    }
    await writeFixtureState(statePath, scenario('eta-running').state);
    const response = await compare(args);
    assert.equal(response.code, 0);
    assert.match(response.stdout, /HTTP\/2.0 200/);
    assert.match(response.stdout, /TEST observed forecast pull request/);
    const etag = /ETag: (.+)\r\n/.exec(response.stdout)?.[1];
    assert(etag);
    const conditional = await compare([...args, '--header', `If-None-Match: ${etag}`]);
    assert.equal(conditional.code, 1);
    assert.match(conditional.stdout, /HTTP\/2.0 304/);
    assert.equal(conditional.stdout.split('\r\n\r\n')[1], '');
    await writeFixtureState(statePath, {
      ...scenario('eta-running').state,
      actionsUnavailable: true,
    });
    const unavailable = await compare([
      ...args.slice(0, -1),
      '/repos/test/fixture/actions/runs',
      '--header',
      `If-None-Match: ${etag}`,
    ]);
    assert.equal(unavailable.code, 1);
    assert.match(unavailable.stdout, /HTTP\/2.0 503/);
    const unaffected = await compare(args);
    assert.equal(unaffected.code, 0);
    assert.match(unaffected.stdout, /HTTP\/2.0 200/);
    for (const [phase, status] of [
      ['unauthorized', 401],
      ['limited', 429],
    ] as const) {
      await writeFixtureState(statePath, scenario(phase).state);
      const rejected = await compare(args);
      assert.equal(rejected.code, 1);
      assert.match(rejected.stdout, new RegExp(`HTTP/2.0 ${status}`));
    }
    await writeFixtureState(statePath, scenario('eta-running').state);
    assert.deepEqual(await compare(args), response);
    assert(!(await readFile(auditPath, 'utf8')).includes('TEST_PRIVATE_CLI_ACCESS'));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('CLI and OAuth credentials each verify both raw identities with one audited GraphQL call', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'pr-monitor-identity-TEST-'));
  try {
    const files = {
      statePath: path.join(root, 'state.json'),
      auditPath: path.join(root, 'audit.ndjson'),
      gh: path.join(root, 'unused-gh'),
    };
    await writeFile(files.statePath, JSON.stringify(scenario().state));
    for (const token of ['TEST_PRIVATE_CLI_ACCESS', 'TEST_PRIVATE_OAUTH_ACCESS']) {
      for (const name of ['fixture', 'other-fixture'] as const) {
        const transport = createFetchTransport({
          getToken: async () => token,
          fetch: async (url, init) => {
            assert(typeof url === 'string' || url instanceof URL);
            return githubFixtureFetch(url, init, files);
          },
        });
        const result = await createRepositoryBoardReader({
          transport,
          maxBoardGraphQLCalls: 1,
          maxBoardPages: 1,
          maxBoardDetails: 1,
        }).read({
          repository: { provider: 'github', owner: 'TEST', repo: name },
          windowStart: new Date(clock).toISOString(),
        });
        assert(result.ok, JSON.stringify(result));
        assert.equal(result.value.repositoryId, repositoryIdentity(name).node_id);
      }
    }
    const text = await readFile(files.auditPath, 'utf8');
    const events = text
      .trim()
      .split('\n')
      .map((line): Record<string, unknown> => JSON.parse(line));
    const queries = events.filter((event) => event.operation !== undefined);
    assert.equal(events.length, 8, 'Identity must perform exactly four credential-bound requests');
    assert.equal(queries.length, 4);
    assert(queries.every((event) => event.operation === 'RepositoryBoardInventory'));
    assert.deepEqual(
      queries.map((event) => event.repository),
      ['fixture', 'other-fixture', 'fixture', 'other-fixture']
    );
    for (const query of queries) {
      assert.deepEqual(query.states, ['OPEN']);
      assert.equal(query.after, null);
    }
    assert(!text.includes('TEST_PRIVATE'));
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

test('both native credentials route the fixed shipping document and its explicit deployment opt-in', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'pr-monitor-shipping-TEST-'));
  try {
    const files = {
      statePath: path.join(root, 'state.json'),
      auditPath: path.join(root, 'audit.ndjson'),
      gh: path.join(root, 'unused-gh'),
    };
    await writeFile(
      files.statePath,
      JSON.stringify({ ...scenario('production').state, shippingEvidence: 'replacement' })
    );
    for (const token of ['TEST_PRIVATE_CLI_ACCESS', 'TEST_PRIVATE_OAUTH_ACCESS']) {
      const transport = createFetchTransport({
        getToken: async () => token,
        fetch: async (url, init) => {
          assert(typeof url === 'string' || url instanceof URL);
          assert(typeof init?.body === 'string');
          const request = JSON.parse(init.body) as { query: string };
          assert.match(request.query, /query RepositoryBoardShipping/);
          assert.match(request.query, /history\(first:\s*100\)/);
          assert.match(request.query, /deployment\s+@include\(if:\s*\$includeDeployments\)/);
          return githubFixtureFetch(url, init, files);
        },
      });
      assert(transport.graphql);
      for (const includeDeployments of [false, true]) {
        const response = await transport.graphql({
          operation: 'repository-board-shipping',
          variables: { ids: ['TEST_WFR_fixture_81', 'TEST_WFR_fixture_80'], includeDeployments },
        });
        assert.equal(response.status, 200);
        const body = response.body as ReturnType<typeof shippingGraphqlFixture>;
        const deployedJob = body.data.nodes[0]!.checkSuite.checkRuns.nodes[1]!;
        assert.equal('deployment' in deployedJob, includeDeployments);
        if (includeDeployments)
          assert.equal(deployedJob.deployment?.commitOid, SHIPPING_REPLACEMENT_SHA);
      }
    }
    const audit = await readFile(files.auditPath, 'utf8');
    const calls = audit
      .trim()
      .split('\n')
      .map((line): Record<string, unknown> => JSON.parse(line))
      .filter((event) => event.operation === 'RepositoryBoardShipping');
    assert.equal(calls.length, 4);
    assert(calls.every((event) => event.nodes === 2));
    assert(!audit.includes('TEST_PRIVATE'));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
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
