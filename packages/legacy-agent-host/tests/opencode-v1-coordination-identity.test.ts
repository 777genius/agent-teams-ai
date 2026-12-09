import assert from 'node:assert/strict';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import { OpenCodeClientFactory } from '@agent-teams/provider-implementations/opencode';

import { OpenCodeCoordinationEndpoint } from '../dist/adapters/providers/OpenCodeCoordinationEndpoint.js';
import {
  coordinationAgent,
  coordinationV1Permissions,
  openV1CoordinationSession,
} from '../dist/adapters/providers/OpenCodeCoordinationProbe.js';

import type { ModelProbeInput } from '../src/management/ModelProbeOwner.ts';
import type { OpenCodeManagementProfile } from '../src/management/profile.ts';
import type { TestContext } from 'node:test';

/** Metadata and the actual public Session driver only: no listener, native process, or model input. */
function fixture(t: TestContext, nativeSessionId: string) {
  const cwd = join(tmpdir(), 'TEST-v1-coordination-identity');
  let current = true,
    credentialReads = 0,
    creates = 0,
    stopped = 0;
  const requests: string[] = [],
    bound: string[] = [];
  const endpoint = new OpenCodeCoordinationEndpoint();
  t.mock.getter(endpoint, 'url', () => 'http://127.0.0.1:1/coordination');
  t.mock.method(endpoint, 'catalogCurrent', () => true);
  t.mock.method(endpoint, 'bindSession', (id: string) => {
    bound.push(id);
  });
  const profile: OpenCodeManagementProfile = {
    provider: 'opencode',
    profileId: 'TEST-profile',
    configRevision: 'TEST-revision',
    accountBinding: 'TEST-account',
    cwd,
    endpoint: 'http://127.0.0.1:1',
    timeoutMs: 1000,
    executable: { path: join(cwd, 'TEST-unused-native'), sha256: '0'.repeat(64) },
    get environment() {
      credentialReads++;
      return { TEST_CREDENTIAL: 'TEST-private-key' };
    },
  };
  const input: ModelProbeInput = {
    profileId: profile.profileId,
    configRevision: profile.configRevision,
    commandId: 'TEST-command',
    providerId: 'TEST-provider',
    modelId: 'TEST-provider/TEST-model',
  };
  const permission = coordinationV1Permissions();
  const config = {
    permission,
    plugin: [],
    default_agent: coordinationAgent,
    agent: {
      [coordinationAgent]: {
        permission,
        model: input.modelId,
        mode: 'primary',
        steps: 3,
      },
    },
    mcp: {
      coordination: {
        type: 'remote',
        url: endpoint.url,
        enabled: true,
        oauth: false,
        headers: { Authorization: 'Bearer ' + endpoint.bearerToken },
      },
    },
  };
  const fetchImpl = async (raw: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const request = new Request(raw, init),
      path = new URL(request.url).pathname;
    const route = request.method + ' ' + path;
    requests.push(route);
    if (route === 'GET /config') return Response.json(config);
    if (route === 'GET /provider')
      return Response.json({
        all: [{ id: input.providerId, models: { 'TEST-model': {} } }],
        default: {},
        connected: [],
      });
    if (route === 'GET /mcp') return Response.json({ coordination: { status: 'connected' } });
    if (route === 'POST /session') {
      assert.deepEqual(await request.json(), { title: 'Native local coordination check' });
      creates++;
      return Response.json({ id: nativeSessionId, directory: cwd });
    }
    if (route === 'GET /session/' + nativeSessionId)
      return Response.json({ id: nativeSessionId, directory: cwd });
    assert.fail('TEST unexpected native IO: ' + route);
  };
  const client = new OpenCodeClientFactory({ fetchImpl }).create(profile.endpoint);
  const opened: Awaited<ReturnType<typeof openV1CoordinationSession>>[] = [];
  t.after(async () => {
    for (const value of opened)
      assert.deepEqual(await value.driver.close(), { logicallyClosed: true, cleanup: 'confirmed' });
    assert.equal(stopped, opened.length);
    assert.equal(await endpoint.close(), true);
  });
  return {
    config,
    input,
    requests,
    bound,
    get credentialReads() {
      return credentialReads;
    },
    get creates() {
      return creates;
    },
    revoke() {
      current = false;
    },
    async open(deadline = Date.now() + 10_000) {
      const value = await openV1CoordinationSession({
        profile,
        input,
        endpoint,
        client,
        fetchImpl,
        deadline,
        signal: new AbortController().signal,
        isCurrent: () => current,
        confirmStopped: async () => {
          stopped++;
          return true;
        },
      });
      opened.push(value);
      return value;
    },
  };
}

test('V1 coordination gives identical admitted inputs distinct opaque identities without reading credentials', async (t) => {
  const first = fixture(t, 'ses_TESTfirst'),
    second = fixture(t, 'ses_TESTsecond');
  assert.deepEqual(first.input, second.input);
  const a = await first.open(),
    b = await second.open();
  assert.match(a.identity, /^[a-f0-9]{64}$/u);
  assert.match(b.identity, /^[a-f0-9]{64}$/u);
  assert.notEqual(a.identity, b.identity);
  assert.equal(first.credentialReads, 0);
  assert.equal(second.credentialReads, 0);
  assert.equal(a.driver.sessionRef, first.input.commandId);
  assert.equal(b.driver.sessionRef, second.input.commandId);
  for (const value of [a, b, a])
    assert.deepEqual(await value.driver.checkReadiness(), { ok: true, value: undefined });
  assert.deepEqual(first.bound, [a.nativeSessionId]);
  assert.deepEqual(second.bound, [b.nativeSessionId]);
  assert.equal(first.creates, 1);
  assert.equal(second.creates, 1);
});

test('V1 coordination still rejects revoked, expired, and invalid policy before allocating a session', async (t) => {
  for (const mode of ['revoked', 'expired', 'policy'] as const) {
    const f = fixture(t, 'ses_TESTrejected');
    if (mode === 'revoked') f.revoke();
    if (mode === 'policy') f.config.default_agent = 'TEST-other-agent';
    await assert.rejects(f.open(mode === 'expired' ? Date.now() - 1 : undefined), { code: 'held' });
    assert.equal(f.creates, 0);
    assert.deepEqual(f.bound, []);
  }
});

test('V1 coordination keeps the original owner-currentness check after admission', async (t) => {
  const f = fixture(t, 'ses_TESTcurrent');
  const opened = await f.open();
  f.revoke();
  assert.deepEqual(await opened.driver.checkReadiness(), {
    ok: false,
    code: 'dependency-unavailable',
  });
  assert.equal(f.creates, 1);
  assert.equal(f.credentialReads, 0);
});
