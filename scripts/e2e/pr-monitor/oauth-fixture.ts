// External issuer boundary for the real Electron Device Flow and fetch adapter.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { appendFile, readFile } from 'node:fs/promises';
import { promisify } from 'node:util';

import { parseFixtureState } from './fixture-state.ts';
import { workflowFilesFixture } from './provider-actions-fixture.ts';
import { graphqlFixture } from './provider-board-fixture.ts';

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
    JSON.stringify({ provider: 'oauth', path: target.pathname, method, phase: state.phase }) + '\n'
  );
  const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { 'content-type': 'application/json', ...headers },
    });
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
    const oauthResult =
      state.oauthSlowDown === true
        ? 'slow_down'
        : state.oauthApproved
          ? 'connected'
          : 'authorization_pending';
    await appendFile(
      files.auditPath,
      JSON.stringify({
        provider: 'oauth',
        path: target.pathname,
        method,
        oauthResult,
        at: Date.now(),
      }) + '\n'
    );
    if (oauthResult === 'slow_down') return json({ error: 'slow_down', interval: 10 }, 400);
    if (oauthResult === 'authorization_pending')
      return json({ error: 'authorization_pending' }, 400);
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
    if (state.phase === 'unauthorized')
      return json({ errors: [{ message: 'TEST_PRIVATE_PROVIDER_ERROR' }] }, 401);
    if (state.phase === 'limited')
      return json({ errors: [{ message: 'TEST_PRIVATE_PROVIDER_ERROR' }] }, 429, {
        'Retry-After': '120',
      });
    if (state.phase === 'offline')
      return json({ errors: [{ message: 'TEST_PRIVATE_PROVIDER_ERROR' }] }, 503);
    assert(
      authorization === 'Bearer TEST_PRIVATE_OAUTH_ACCESS' ||
        (state.cliAuthenticated && authorization === 'Bearer TEST_PRIVATE_CLI_ACCESS'),
      'GraphQL request must use the scoped GitHub account credential'
    );
    assert(typeof init?.body === 'string');
    const request = JSON.parse(String(init.body)) as {
      query: string;
      variables: Record<string, unknown>;
    };
    const operation = [
      'RepositoryBoardInventory',
      'RepositoryBoardPullRequestDetails',
      'RepositoryBoardWorkflowFiles',
    ].find((name) => request.query.includes(name));
    assert(operation, 'Unexpected repository board operation');
    await appendFile(
      files.auditPath,
      JSON.stringify({
        provider: 'oauth',
        path: target.pathname,
        method,
        operation,
        phase: state.phase,
        states: request.variables.states,
        after: request.variables.after,
        repository: request.variables.name,
        nodes: Array.isArray(request.variables.ids) ? request.variables.ids.length : undefined,
      }) + '\n'
    );
    return json(
      operation === 'RepositoryBoardWorkflowFiles'
        ? workflowFilesFixture(state, request)
        : graphqlFixture(state, request)
    );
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
