// External GitHub CLI fixture. The production transport still executes a process.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { appendFileSync, readFileSync } from 'node:fs';

import { parseFixtureState } from './fixture-state.ts';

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
assert(
  /^\/repos\/test\/(?:fixture|other-fixture)\//i.test(url.pathname),
  'Escaped sandbox repository'
);
// The Device Flow fixture also reuses these provider responses after checking its Bearer token.
if (state.cliAuthenticated)
  assert.equal(process.env.GH_TOKEN, token, 'Unbound CLI repository read');
const respond = (status: number, body: unknown, headers: Record<string, string> = {}) => {
  appendFileSync(
    auditPath,
    JSON.stringify({
      responseStatus: status,
      path: url.pathname,
      query: url.search,
      phase: state.phase,
    }) + '\n'
  );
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
  // Auth and /user probes exit above. Only repository reads need the full
  // provider fixture graph; keep each real CLI process and identity check.
  const { restFixture } = await import('./provider-actions-fixture.ts');
  const { body, headers, status = 200 } = restFixture(state, url);
  if (status !== 200) respond(status, body, headers);
  else {
    const etag = `"${createHash('sha256').update(JSON.stringify(body)).digest('hex')}"`;
    const conditional = args.some(
      (arg, index) =>
        args[index - 1] === '--header' && arg.toLowerCase() === `if-none-match: ${etag}`
    );
    respond(conditional ? 304 : 200, conditional ? null : body, { ...headers, ETag: etag });
  }
}
