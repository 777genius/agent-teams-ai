import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmod, mkdir, mkdtemp, readFile, realpath, rename, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { runInNewContext } from 'node:vm';

import {
  getOpenCodeRuntimeDeliveryStatusMessageId,
  getOpenCodeRuntimeDeliveryPollTimeoutMs,
  isCompletedOpenCodeRuntimeDeliveryStatus,
  isOpenCodeRuntimeDeliveryBlockerStillChecking,
} from '../../scripts/e2e/gettok-native/exhaustionProof.mts';
import { nativeOutputWitness } from '../../scripts/e2e/gettok-native/runtimeOutputWitness.mts';

import { startMockUpstream } from '../../scripts/e2e/gateway-provider/mockUpstream.ts';
import { assertSharedStatus } from '../../scripts/e2e/gettok-native/browserFlow.mts';
import {
  assertQualifiedRequests,
  captureActualOpenCodeRuntime,
  expectOutput,
  installActualOpenCode,
} from '../../scripts/e2e/gettok-native/runtimeProof.mts';
import {
  nativeProcessDiagnostic,
  nativeRuntimeDiagnosticSummary,
  observeNativeControlPlane,
} from '../../scripts/e2e/gettok-native/runtimeDiagnostic.mts';
import {
  delay,
  captureNativeHostInputs,
  nativeDesktopInheritedEnvironment,
  nativeStartupDiagnostic,
  poll,
  type DesktopFixture,
  type Page,
} from '../../scripts/e2e/gettok-native/support.mts';
import { groupProcesses, stopOwnedGroup } from '../../scripts/e2e/task-folders/shutdown.ts';
import { serializedFunction } from '../../scripts/e2e/release-updater/serialized-function.mts';
import type { OpenCodeRuntimeStatus } from '../../src/shared/types/cliInstaller.ts';

await test('process diagnostics require the exact birth and discard private or unbounded fields', () => {
  const secret = 'PRIVATE_PROCESS_COMM_PATH_AND_WAIT';
  const fields = Array.from({ length: 20 }, () => '0');
  fields[0] = 'R';
  fields[11] = '123';
  fields[12] = '45';
  fields[17] = '6';
  fields[19] = '789';
  const stat = () => `1234 (${secret}) ${fields.join(' ')}\n`;
  assert.deepEqual(nativeProcessDiagnostic(stat(), '789', 'pipe_write\n'), {
    state: 'R',
    userTicks: 123,
    systemTicks: 45,
    threads: 6,
    wait: 'pipe_write',
  });
  assert.equal(nativeProcessDiagnostic(stat(), '790', 'pipe_write'), null);
  assert.equal(nativeProcessDiagnostic('malformed', '789', secret), null);
  assert.equal(nativeProcessDiagnostic(stat().repeat(100), '789', secret), null);
  fields[0] = secret;
  fields[11] = '9007199254740992';
  fields[12] = '-1';
  fields[17] = secret;
  const projected = nativeProcessDiagnostic(stat(), '789', secret);
  assert.deepEqual(projected, {
    state: 'other',
    userTicks: null,
    systemTicks: null,
    threads: null,
    wait: 'other',
  });
  assert(!JSON.stringify(projected).includes(secret));
});

await test('runtime diagnostic projects finite codes without private CLI config or exception strings', () => {
  const privateValue = 'PRIVATE_NATIVE_DIAGNOSTIC_SENTINEL';
  const value = nativeRuntimeDiagnosticSummary({
    ok: false,
    durationMs: Number.NaN,
    error: {
      message: `OpenCode selected readiness authority changed during execution proof (${privateValue})`,
    },
    data: {
      state: privateValue,
      modelId: privateValue,
      config: { apiKey: privateValue },
      missing: Array.from({ length: 20 }, () => privateValue),
      launchAllowed: privateValue,
    },
    snapshot: { authorization: privateValue },
    diagnostics: [privateValue],
  });
  assert.equal(value.errorCode, 'post_probe_authority_unavailable');
  assert.equal(value.state, 'unknown');
  assert.equal(value.launchAllowed, false);
  assert.equal(value.durationMs, null);
  assert.equal(value.missing.length, 8);
  assert.equal(value.authorityPhase, null);
  assert.equal(value.authorityErrorClass, null);
  assert(!JSON.stringify(value).includes(privateValue));
  assert.equal(
    nativeRuntimeDiagnosticSummary({
      ok: false,
      error: { message: 'OpenCode request timed out after 15000ms for /session/status' },
    }).errorCode,
    'native_request_timeout'
  );
});

await test('runtime diagnostic retains exact authority exception phase and class', () => {
  const privateValue = 'PRIVATE_AUTHORITY_EXCEPTION_DETAILS';
  for (const [prefix, errorCode] of [
    [
      'OpenCode selected readiness authority changed during execution proof',
      'post_probe_authority_unavailable',
    ],
    [
      'OpenCode selected readiness host/config/auth/project/MCP authority is unavailable',
      'pre_probe_authority_unavailable',
    ],
  ]) {
    for (const [phase, errorClass] of [
      ['initial', 'Error'],
      ['live_config', 'Error'],
      ['app_mcp', 'TypeError'],
      ['project_behavior', 'RangeError'],
      ['profile_scope', 'SyntaxError'],
      ['effective_agents', 'Error'],
      ['authority_checks', 'non_error'],
      ['behavior_evidence', 'Error'],
    ]) {
      const value = nativeRuntimeDiagnosticSummary({
        ok: false,
        error: {
          message: `${prefix} (exception:${phase}:${errorClass})`,
          stack: privateValue,
          headers: { authorization: privateValue },
        },
        data: { config: { apiKey: privateValue } },
      });
      assert.equal(value.errorCode, errorCode);
      assert.equal(value.authorityPhase, phase);
      assert.equal(value.authorityErrorClass, errorClass);
      assert(!JSON.stringify(value).includes(privateValue));
    }
  }
});

await test('runtime diagnostic discards unknown and contaminated authority exception text', () => {
  const privateValue = 'PRIVATE_AUTHORITY_PATH_OR_HEADER';
  for (const prefix of [
    'OpenCode selected readiness authority changed during execution proof',
    'OpenCode selected readiness host/config/auth/project/MCP authority is unavailable',
  ]) {
    const valid = `${prefix} (exception:live_config:Error)`;
    for (const message of [
      undefined,
      null,
      1,
      { toString: () => valid },
      `${privateValue} ${valid}`,
      ` ${valid}`,
      `${valid} ${privateValue}`,
      `${valid}\n${privateValue}`,
      `${valid}\n`,
      `${valid}\r\n`,
      `${valid}\u2028`,
      `${valid}\u2029`,
      `${prefix} (exception:${privateValue}:Error)`,
      `${prefix} (exception:live_config:${privateValue})`,
      `${prefix} (exception:live_config:URIError)`,
      `${prefix} (exception:live_config:Error:${privateValue})`,
      `${prefix} (selected_config_match:provider)`,
      prefix,
    ]) {
      const value = nativeRuntimeDiagnosticSummary({ ok: false, error: { message } });
      assert.equal(value.authorityPhase, null);
      assert.equal(value.authorityErrorClass, null);
      assert(!JSON.stringify(value).includes(privateValue));
    }
    for (const ok of [true, undefined, 'false']) {
      const value = nativeRuntimeDiagnosticSummary({ ok, error: { message: valid } });
      assert.equal(value.errorCode, null);
      assert.equal(value.authorityPhase, null);
      assert.equal(value.authorityErrorClass, null);
    }
  }
});

await test(
  'owned runtime observation is unauthenticated and rejects stale or foreign receipts',
  {
    timeout: 15_000,
    skip: process.platform !== 'linux',
  },
  async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'native-observer-test-'));
    const data = path.join(root, 'data'),
      profile = path.join(data, 'opencode', 'profiles', 'synthetic');
    const directory = path.join(profile, 'host-authority', 'synthetic');
    const file = path.join(directory, 'current-custody.json');
    const secret = 'PRIVATE_NATIVE_CONTROL_SENTINEL';
    let stall = false;
    const seen: { authorization?: string; cookie?: string; url?: string }[] = [];
    const server = createServer((request, response) => {
      seen.push({
        authorization: request.headers.authorization,
        cookie: request.headers.cookie,
        url: request.url,
      });
      if (stall) return;
      response.writeHead(401, { 'content-type': 'application/json' });
      response.end(JSON.stringify({ private: secret }));
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    try {
      const address = server.address();
      assert(address && typeof address !== 'string');
      await mkdir(directory, { recursive: true, mode: 0o700 });
      await writeFile(path.join(root, '.gettok-native-e2e-owner'), root, { mode: 0o600 });
      const stat = await readFile('/proc/self/stat', 'utf8');
      const birth = stat.slice(stat.lastIndexOf(')') + 2).split(' ')[19];
      const reference = {
        platform: 'linux',
        profileRoot: profile,
        baseUrl: `http://127.0.0.1:${address.port}`,
        nativePid: process.pid,
        nativeBirth: birth,
        custodianPid: process.pid,
        custodianBirth: birth,
        authorization: 'Basic ' + Buffer.from('opencode:' + secret).toString('base64'),
      };
      const save = async (value: unknown) => {
        await writeFile(file, JSON.stringify(value), { mode: 0o600 });
        await chmod(file, 0o600);
      };
      await save({ phase: 'published', profileRoot: profile, reference });
      const observed = await observeNativeControlPlane(data);
      assert.equal(observed.code, 'observed');
      assert.equal(observed.authentication, 'none');
      assert.equal(seen.length, 3);
      assert(
        seen.every((request) => request.authorization === undefined && request.cookie === undefined)
      );
      assert.deepEqual(seen.map((request) => request.url).sort(), [
        '/config',
        '/global/health',
        '/session/status',
      ]);
      assert(observed.hosts[0].nativeAlive && observed.hosts[0].nativeAliveAfter);
      for (const observation of [
        observed.hosts[0].nativeProcess,
        observed.hosts[0].custodianProcess,
      ]) {
        assert(observation);
        assert.deepEqual(Object.keys(observation).sort(), [
          'state',
          'systemTicks',
          'threads',
          'userTicks',
          'wait',
        ]);
        for (const counter of [observation.userTicks, observation.systemTicks, observation.threads])
          assert(typeof counter === 'number' && Number.isSafeInteger(counter) && counter >= 0);
        assert(observation.threads! > 0);
      }
      assert(
        observed.hosts[0].endpoints.every(
          (endpoint) => endpoint.status === 401 && endpoint.code === 'unauthenticated_response'
        )
      );
      assert(!JSON.stringify(observed).includes(secret));
      assert(!JSON.stringify(observed).includes(reference.authorization));
      assert(!JSON.stringify(observed).includes(root));
      await save({
        phase: 'published',
        profileRoot: profile,
        reference: { ...reference, nativeBirth: '0' },
      });
      const stale = await observeNativeControlPlane(data);
      assert.equal(stale.hosts[0].nativeAlive, false);
      assert.equal(stale.hosts[0].endpoints.length, 0);
      assert.equal(stale.hosts[0].nativeProcess, null);
      assert.equal(stale.hosts[0].custodianProcess, null);
      await save({
        phase: 'published',
        profileRoot: profile,
        reference: { ...reference, custodianBirth: '0' },
      });
      const staleCustodian = await observeNativeControlPlane(data);
      assert.equal(staleCustodian.hosts[0].custodianAlive, false);
      assert.equal(staleCustodian.hosts[0].endpoints.length, 0);
      assert.equal(staleCustodian.hosts[0].nativeProcess, null);
      assert.equal(staleCustodian.hosts[0].custodianProcess, null);
      await save({
        phase: 'published',
        profileRoot: profile,
        reference: { ...reference, baseUrl: 'http://192.0.2.1:9999' },
      });
      assert.equal((await observeNativeControlPlane(data)).code, 'receipt_invalid');
      await save({ phase: 'published', profileRoot: profile, reference });
      await chmod(file, 0o644);
      assert.equal((await observeNativeControlPlane(data)).code, 'receipt_invalid');
      await chmod(file, 0o600);
      await rm(path.join(root, '.gettok-native-e2e-owner'));
      assert.equal((await observeNativeControlPlane(data)).code, 'owner_unverified');
      assert.equal(seen.length, 3, 'Rejected receipt scopes must not contact any endpoint');
      await writeFile(path.join(root, '.gettok-native-e2e-owner'), root, { mode: 0o600 });
      stall = true;
      const started = Date.now();
      const stalled = await observeNativeControlPlane(data);
      assert(
        Date.now() - started < 7000,
        'All concurrent observations must share the five-second bound'
      );
      assert.equal(stalled.code, 'observed');
      assert(
        stalled.hosts[0].endpoints.every(
          (endpoint) => endpoint.status === null && endpoint.code === 'timeout'
        )
      );
    } finally {
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await rm(root, { recursive: true, force: true });
    }
  }
);

await test('native child environment preserves inherited install identity without parent application data', () => {
  for (const ci of ['true', 'false']) {
    const inherited = nativeDesktopInheritedEnvironment({
      CI: ci,
      PNPM_HOME: '/synthetic/pnpm-home',
      PATH: '/synthetic/bin',
      pnpm_config_verify_deps_before_run: 'error',
      HOME: '/synthetic/parent-home',
      XDG_DATA_HOME: '/synthetic/parent-data',
      XDG_CACHE_HOME: '/synthetic/parent-cache',
      XDG_STATE_HOME: '/synthetic/parent-state',
      PRIVATE_NATIVE_SENTINEL: 'must-not-cross',
      AGENT_TEAMS_BACKEND: 'legacy',
      AGENT_TEAMS_HOST_CANDIDATE: '1',
      AGENT_TEAMS_BACKEND_DESCRIPTOR_PATH: '/TEST/private-descriptor',
      AGENT_TEAMS_BACKEND_DESCRIPTOR_SHA256: 'PRIVATE_DESCRIPTOR_SHA',
      CLAUDE_AGENT_TEAMS_ORCHESTRATOR_CLI_PATH: '/TEST/old-fork',
      CLAUDE_MULTIMODEL_OPENCODE_BIN_PATH: '/TEST/foreign-opencode',
      OPENCODE_BIN_PATH: '/TEST/other-opencode',
    });
    assert.deepEqual(inherited, {
      PATH: '/synthetic/bin',
      CI: ci,
      PNPM_HOME: '/synthetic/pnpm-home',
      pnpm_config_verify_deps_before_run: 'error',
    });
  }
});

await test('native child environment does not invent absent package-manager values', () => {
  const inherited = nativeDesktopInheritedEnvironment({ PATH: '/synthetic/bin' });
  assert.deepEqual(inherited, { PATH: '/synthetic/bin' });
  assert.equal(Object.hasOwn(inherited, 'CI'), false);
  assert.equal(Object.hasOwn(inherited, 'PNPM_HOME'), false);
  assert.equal(Object.hasOwn(inherited, 'pnpm_config_verify_deps_before_run'), false);
});

await test('startup diagnostics preserve only finite public classes when every input contains private data', () => {
  const secret = 'SYNTHETIC_PRIVATE_STARTUP_SENTINEL';
  const callback = `http://127.0.0.1:48123/gettok/callback?code=${secret}&state=${secret}`;
  const diagnostic = nativeStartupDiagnostic({
    stage: 'cdp-wait',
    logs: `ERR_PNPM_ELIFECYCLE\nMissing X server\nBearer ${secret}\n${callback}`.repeat(1024),
    exitCode: 1,
    signal: null,
    spawnErrorCode: null,
  });
  assert.equal(diagnostic.failureClass, 'display');
  assert.equal(diagnostic.stage, 'cdp-wait');
  assert.equal(diagnostic.exitCode, 1);
  const unknown = nativeStartupDiagnostic({
    stage: secret,
    logs: `${callback}\n${secret}`,
    exitCode: Number.NaN,
    signal: secret,
    spawnErrorCode: { code: secret, message: callback },
  });
  assert.equal(unknown.stage, 'unknown');
  assert.equal(unknown.exitCode, null);
  assert.equal(unknown.signal, 'OTHER');
  assert.equal(unknown.spawnCode, 'OTHER');
  for (const result of [diagnostic, unknown]) {
    assert.deepEqual(Object.keys(result).sort(), [
      'exitCode',
      'failureClass',
      'markers',
      'owner',
      'schemaVersion',
      'signal',
      'spawnCode',
      'stage',
    ]);
    assert(Object.values(result.markers).every((value) => typeof value === 'boolean'));
    const serialized = JSON.stringify(result);
    assert(serialized.length < 4096);
    assert(!serialized.includes(secret));
    assert(!serialized.includes(callback));
    assert(!serialized.includes('http://'));
    assert(!serialized.includes('Bearer'));
  }
});

// OpenCode sessions have no Claude JSONL summary. Only exact assistant text
// from the selected public UI stream may establish this turn's output.
await test('strict runtime evidence requires bound public OpenCode UI assistant chunks', async () => {
  const token = 'STRICT_LAUNCH_NATIVE_LEAD';
  let reads = 0;
  let observedAt = 0;
  let legacyReads = 0;
  const desktop = {
    page: {
      evaluate: async (
        _fn: unknown,
        input: { section: string; method: string; args: unknown[] }
      ) => {
        if (input.section === 'teams' && input.method === 'getMemberLogs') {
          legacyReads += 1;
          return [{ lastOutputPreview: token }];
        }
        if (input.section === 'teams' && input.method === 'getTeamAgentRuntime') {
          return {
            teamName: 'synthetic-team',
            runId: reads === 5 ? 'foreign-run' : 'actual-run',
            members: { 'team-lead': { providerId: 'opencode', runtimeSessionId: 'ses_current' } },
          };
        }
        assert.equal(input.section, 'memberLogStream');
        assert.equal(input.method, 'getMemberLogStream');
        assert.deepEqual(input.args, [
          'synthetic-team',
          'team-lead',
          { laneId: 'primary', forceRefresh: true },
        ]);
        reads += 1;
        const response = {
          type: 'assistant',
          role: 'assistant',
          sessionId: 'ses_current',
          isMeta: false,
          level: 'info',
          content: [{ type: 'text', text: token }],
        };
        const segment = {
          actor: { memberName: 'team-lead', sessionId: 'ses_current' },
          source: { provider: 'opencode_runtime', laneId: 'primary', sessionId: 'ses_current' },
          chunks: [{ chunkType: 'ai', responses: [response] }],
        };
        if (reads === 1) segment.source.provider = 'claude_transcript';
        if (reads === 2) segment.actor.memberName = 'metered';
        if (reads === 3) segment.source.sessionId = 'ses_foreign';
        if (reads === 4) segment.source.laneId = 'secondary:opencode:metered';
        if (reads === 6) response.role = 'user';
        if (reads === 7) response.level = 'error';
        if (reads === 8) response.content = [{ type: 'thinking', text: token }];
        if (reads === 9) response.content = [{ type: 'text', text: `Error quoting ${token}` }];
        if (reads === 10) response.isMeta = true;
        if (reads === 11) response.sessionId = 'ses_foreign';
        if (reads === 12) response.content = [{ type: 'text', text: `  ${token}\n` }];
        return { segments: [segment] };
      },
    },
    evidence: async () => {
      observedAt = reads;
    },
  } as unknown as DesktopFixture;
  await expectOutput(desktop, 'synthetic-team', 'team-lead', token);
  assert.equal(legacyReads, 0, 'Claude summaries cannot prove an OpenCode turn');
  assert.equal(observedAt, 12);
});

for (const scenario of [
  'numeric-boundary',
  'publication-between-reads',
  'stale-indicator-date',
  'stale-card-date',
  'background-refresh-after-tooltip',
] as const) {
  await test(`shared status waits for one complete paid-period value: ${scenario}`, async () => {
    let reads = 0;
    let refreshClicked = false;
    const remaining = () =>
      scenario === 'background-refresh-after-tooltip' ||
      (scenario === 'publication-between-reads' && reads > 4)
        ? '2'
        : '3';
    const displayed = () =>
      scenario === 'background-refresh-after-tooltip' && reads === 4
        ? '1'
        : scenario === 'publication-between-reads' || scenario === 'background-refresh-after-tooltip'
          ? '2'
          : scenario === 'numeric-boundary' && reads === 4
            ? '13'
            : '3';
    const endsAt = '2027-01-01T00:00:00Z';
    const paidUntil = 'Jan 1, 2027, 12:00 AM';
    const displayedDate = (surface: 'indicator' | 'card') =>
      scenario === `stale-${surface}-date` && reads === 4 ? 'Dec 1, 2026, 12:00 AM' : paidUntil;
    const periodLine = () =>
      `Paid period: ${displayed()} / 10 USD · until ${displayedDate('indicator')}`;
    const detail = () => `${displayed()} USD remaining · paid until ${displayedDate('card')}`;
    const paragraph = { first: () => paragraph, textContent: async () => detail() };
    const card = {
      count: async () => 1,
      first: () => card,
      locator: () => paragraph,
      getByRole: () => ({ click: async () => { refreshClicked = true; } }),
      textContent: async () => `Fixture plan ${detail()}`,
    };
    const indicator = {
      count: async () => 1,
      getAttribute: async () => `GetTok subscription: Fixture plan\n${periodLine()}`,
      focus: async () => undefined,
    };
    const evidence: { name: string; value: unknown }[] = [];
    const desktop = {
      dirs: { evidence: '/synthetic-evidence' },
      evidence: async (name: string, value: unknown) => { evidence.push({ name, value }); },
      page: {
        locator: (selector: string) => (selector.includes('indicator') ? indicator : card),
        evaluate: async (_fn: unknown, argument?: string) => {
          if (argument !== undefined) {
            assert.equal(argument, endsAt);
            return paidUntil;
          }
          reads += 1;
          if (scenario === 'background-refresh-after-tooltip' && reads >= 7) {
            return {
              sequence: 7,
              phase: 'connected',
              stale: false,
              refreshing: true,
              status: {
                observedAt: 'background-refresh',
                freshness: 'current',
                windows: [
                  { kind: 'paid_period', unlimited: false, remaining: '1', limit: '10', unit: 'USD', endsAt },
                ],
              },
            };
          }
          return {
            sequence: reads === 1 ? 1 : reads === 2 ? 2 : 4,
            phase: 'connected',
            stale: false,
            refreshing: refreshClicked && reads === 2,
            status: {
              observedAt: reads >= 3 ? 'after-refresh' : 'before-refresh',
              freshness: 'current',
              windows: [
                {
                  kind: 'paid_period',
                  unlimited: false,
                  remaining: remaining(),
                  limit: '10',
                  unit: 'USD',
                  endsAt,
                },
              ],
            },
          };
        },
        getByRole: () => ({
          click: async () => { refreshClicked = true; },
          waitFor: async () => undefined,
          textContent: async () => periodLine(),
        }),
        screenshot: async () => Buffer.alloc(0),
        keyboard: { press: async () => undefined },
      },
    } as unknown as DesktopFixture;
    await assertSharedStatus(desktop);
    // One pre-click snapshot, two refresh lifecycle observations, two matching-surface
    // reads and one tooltip read. Success evidence reuses that exact successful observation.
    assert.equal(reads, 6);
    const confirmed = evidence.find((item) => item.name === 'shared-status-confirmed.json');
    assert(confirmed, 'Successful shared-status evidence is retained');
    if (scenario === 'background-refresh-after-tooltip') {
      const value = confirmed.value as {
        refreshing: boolean;
        status: { observedAt: string; paidPeriod: { remaining: string } };
        indicatorLabel: string;
      };
      assert.equal(value.refreshing, false);
      assert.equal(value.status.observedAt, 'after-refresh');
      assert.equal(value.status.paidPeriod.remaining, '2');
      assert.equal(value.indicatorLabel.includes('2 / 10 USD'), true);
    }
  });
}

await test(
  'shared status failure evidence is bounded and preserves the original error',
  { timeout: 12_000 },
  async () => {
    const evidence: unknown[] = [];
    const pending = new Promise<never>(() => undefined);
    const card = { count: async () => 1, first: () => card };
    const indicator = { count: async () => 1 };
    const desktop = {
      dirs: { evidence: '/synthetic-evidence' },
      evidence: async (_name: string, value: unknown) => {
        evidence.push(value);
      },
      page: {
        locator: (selector: string) => (selector.includes('indicator') ? indicator : card),
        evaluate: () => pending,
      },
    } as unknown as DesktopFixture;
    await assert.rejects(
      assertSharedStatus(desktop),
      /Timed out: pre-refresh native subscription snapshot/
    );
    assert.deepEqual(evidence, [{ observed: false }]);
  }
);

await test(
  'native evidence polling bounds an unresponsive in-flight read',
  { timeout: 2000 },
  async () => {
    let rejectRead: (error: Error) => void = () => undefined;
    const pending = new Promise<never>((_, reject) => {
      rejectRead = reject;
    });
    const started = Date.now();
    try {
      await assert.rejects(
        poll('unresponsive synthetic read', () => pending, 25),
        /Timed out/
      );
      assert(Date.now() - started < 1000);
    } finally {
      rejectRead(new Error('Late synthetic read rejection'));
    }
    await delay(0);
  }
);

await test('native request qualification checks the actual single total-completion control', async () => {
  const upstream = await startMockUpstream({ host: '127.0.0.1' });
  try {
    for (const controls of [
      { max_completion_tokens: 8192 },
      { max_tokens: 8192 },
      {},
      { max_tokens: 8192, max_completion_tokens: 8192 },
    ]) {
      const response = await fetch(upstream.baseUrl + '/v1/chat/completions', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          model: 'gpt-5.1',
          messages: [{ role: 'user', content: 'Output only the single word PONG.' }],
          ...controls,
        }),
      });
      assert.equal(response.status, 200);
      await response.arrayBuffer();
      const call = upstream.calls.at(-1);
      assert(call);
      assert.deepEqual([...call.outputTokenControls].sort(), Object.keys(controls).sort());
      const qualify = () =>
        assertQualifiedRequests([call], {
          outputTokens: 8192,
          outputControl: 'max_completion_tokens',
        });
      if (Object.keys(controls).length === 1 && 'max_completion_tokens' in controls) qualify();
      else assert.throws(qualify, /purchased output bounds|one total-completion limit/);
    }
  } finally {
    await upstream.close();
  }
});

await test('native read evidence requires the issued tool call identity', async () => {
  const upstream = await startMockUpstream({
    host: '127.0.0.1',
    nativeReadOnlyToolPath: '/synthetic/README.md',
  });
  try {
    const user = { role: 'user', content: 'NATIVE_GETTOK_TOOL_READ' };
    const request = async (messages: unknown[]) =>
      fetch(upstream.baseUrl + '/v1/chat/completions', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: 'Bearer synthetic-owned-test',
        },
        body: JSON.stringify({
          model: 'gpt-5.1',
          messages,
          tools: [{ type: 'function', function: { name: 'read', parameters: { type: 'object' } } }],
        }),
      });
    const issued = await request([user]);
    assert.equal(issued.status, 200);
    const first = (await issued.json()) as {
      choices: { message: { tool_calls: { id: string }[] } }[];
    };
    const assistant = first.choices[0].message;
    const toolCallId = assistant.tool_calls[0].id;
    const content = '# Disposable native GetTok Desktop fixture';
    const unrelated = await request([
      user,
      assistant,
      { role: 'tool', tool_call_id: 'call_unissued', content },
    ]);
    assert.equal(unrelated.status, 400);
    await unrelated.arrayBuffer();
    assert(!upstream.events.some((event) => event.kind === 'tool_result'));
    const matched = await request([
      user,
      assistant,
      { role: 'tool', tool_call_id: toolCallId, content },
    ]);
    assert.equal(matched.status, 200);
    assert.match(await matched.text(), /NATIVE_TOOL_RESULT_OK/);
    assert(
      upstream.events.some(
        (event) => event.kind === 'tool_result' && event.toolCallId === toolCallId
      )
    );
  } finally {
    await upstream.close();
  }
});

await test('native cancellation evidence distinguishes a new held request from an older cancellation', async () => {
  const upstream = await startMockUpstream({
    host: '127.0.0.1',
    nativeReadOnlyToolPath: '/synthetic/README.md',
  });
  const first = new AbortController();
  const second = new AbortController();
  const pending: Promise<unknown>[] = [];
  const begin = (controller: AbortController) => {
    const response = fetch(upstream.baseUrl + '/v1/chat/completions', {
      method: 'POST',
      signal: controller.signal,
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        model: 'gpt-5.1',
        messages: [{ role: 'user', content: 'NATIVE_GETTOK_HOLD' }],
      }),
    }).catch(() => undefined);
    pending.push(response);
    return response;
  };
  try {
    const firstResponse = begin(first);
    const firstHold = await poll(
      'first owned hold',
      async () => upstream.events.find((event) => event.kind === 'hold_started'),
      2000
    );
    assert(upstream.heldRequestIds.includes(firstHold.requestId));
    first.abort();
    await firstResponse;
    await poll(
      'first owned cancellation',
      async () =>
        upstream.events.find(
          (event) => event.kind === 'cancelled' && event.requestId === firstHold.requestId
        ),
      2000
    );

    const secondResponse = begin(second);
    const secondHold = await poll(
      'second owned hold',
      async () =>
        upstream.events.find(
          (event) => event.kind === 'hold_started' && event.requestId !== firstHold.requestId
        ),
      2000
    );
    assert(upstream.events.some((event) => event.kind === 'cancelled'));
    assert(upstream.heldRequestIds.includes(secondHold.requestId));
    assert(
      !upstream.events.some(
        (event) => event.kind === 'cancelled' && event.requestId === secondHold.requestId
      )
    );
    const beforeStop = upstream.events.length;
    second.abort();
    await secondResponse;
    await poll(
      'second owned cancellation after stop',
      async () =>
        upstream.events
          .slice(beforeStop)
          .find((event) => event.kind === 'cancelled' && event.requestId === secondHold.requestId),
      2000
    );
    assert(!upstream.heldRequestIds.includes(secondHold.requestId));
  } finally {
    first.abort();
    second.abort();
    await upstream.close();
    await Promise.allSettled(pending);
  }
});

await test(
  'existing owned-group cleanup waits for a surviving descendant after its wrapper exits',
  {
    timeout: 20_000,
    skip: process.platform === 'win32',
  },
  async () => {
    const childSource =
      "process.on('SIGTERM', () => {}); console.log('READY'); setInterval(() => {}, 1000);";
    const wrapperSource = `
    const { spawn } = require('node:child_process');
    const child = spawn(process.execPath, ['-e', ${JSON.stringify(childSource)}], { stdio: ['ignore', 'pipe', 'ignore'] });
    child.stdout.once('data', () => { process.stdout.write('READY'); process.exit(0); });
  `;
    const wrapper = spawn(process.execPath, ['-e', wrapperSource], {
      detached: true,
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    const group = wrapper.pid;
    assert(group);
    let ready = false;
    wrapper.stdout.on('data', () => {
      ready = true;
    });
    try {
      await poll('owned wrapper has exited', async () => ready && wrapper.exitCode === 0, 2000);
      assert((await groupProcesses(group)).some((item) => item.pid !== group));
      await stopOwnedGroup(group);
      assert.equal((await groupProcesses(group)).length, 0);
    } finally {
      await stopOwnedGroup(group);
    }
  }
);

// A failing anchor must publish finite identity facts before any public stream read.
await test('output witness retains preflight identity refusal without private values', async () => {
  const secret = 'PRIVATE_OUTPUT_IDENTITY_SENTINEL';
  const evidence: unknown[] = [];
  let streamReads = 0;
  const desktop = {
    page: {
      evaluate: async (_fn: unknown, input: { section: string; method: string }) => {
        if (input.method === 'getTeamAgentRuntime')
          return {
            teamName: secret,
            runId: secret,
            members: { 'team-lead': { providerId: 'opencode', runtimeSessionId: secret } },
          };
        streamReads++;
        throw Error(secret);
      },
    },
    evidence: async (_name: string, value: unknown) => {
      evidence.push(value);
    },
  } as unknown as DesktopFixture;
  await assert.rejects(
    expectOutput(desktop, 'expected-team', 'team-lead', secret),
    /Exact OpenCode runtime identity is required/
  );
  assert.equal(streamReads, 0);
  assert.equal(evidence.length, 1);
  const witness = evidence[0] as { stage: string; identity: { requestedTeam: boolean } };
  assert.equal(witness.stage, 'identity');
  assert.equal(witness.identity.requestedTeam, false);
  assert(!JSON.stringify(evidence).includes(secret));
});

// Unknown provider diagnostics and every transcript field remain outside evidence.
await test('output witness counts strict predicates and allowlists diagnostics only', () => {
  const secret = 'PRIVATE_OUTPUT_BODY_SENTINEL';
  const runtime = {
    teamName: secret,
    runId: secret,
    members: { 'team-lead': { providerId: 'opencode', runtimeSessionId: secret } },
  };
  const response = {
    type: 'assistant',
    role: 'assistant',
    sessionId: secret,
    content: secret,
    isMeta: false,
    level: 'info',
  };
  const segment = {
    source: {
      provider: 'opencode_runtime',
      label: 'OpenCode runtime',
      sessionId: secret,
      laneId: 'primary',
    },
    actor: { memberName: 'team-lead', sessionId: secret },
    chunks: [{ chunkType: 'ai', responses: [response] }],
  };
  const input = {
    team: secret,
    member: 'team-lead',
    laneId: 'primary',
    sessionId: secret,
    token: secret,
    runtime,
    current: runtime,
    stream: {
      segments: [segment],
      coverage: [
        { provider: 'opencode_runtime', status: 'skipped', reason: 'opencode_runtime_unavailable' },
        { provider: secret, status: secret, reason: secret },
      ],
      warnings: [
        { code: 'opencode_runtime_timeout', message: secret },
        { code: secret, message: secret },
      ],
    },
  } as unknown as Parameters<typeof nativeOutputWitness>[0];
  const witnessed = nativeOutputWitness(input);
  assert.equal(witnessed.counts.exactResponses, 1);
  assert.equal(witnessed.identity.currentRun, true);
  assert.deepEqual(witnessed.coverage[1], { provider: 'other', status: 'other', reason: 'other' });
  assert.deepEqual(witnessed.warningCodes, ['opencode_runtime_timeout', 'other']);
  assert(!JSON.stringify(witnessed).includes(secret));
  segment.source.sessionId = 'wrong-session';
  assert.equal(nativeOutputWitness(input).counts.exactResponses, 0);
  segment.source.sessionId = secret;
  response.content = 'Quoted ' + secret;
  assert.equal(nativeOutputWitness(input).counts.exactResponses, 0);
});

await test(
  'native exhaustion status follows the active delivery blocker before the current message',
  () => {
    assert.equal(
      getOpenCodeRuntimeDeliveryStatusMessageId('current-message', ' blocker-message '),
      'blocker-message'
    );
    assert.equal(
      getOpenCodeRuntimeDeliveryStatusMessageId('current-message', '  '),
      'current-message'
    );
    assert.equal(
      getOpenCodeRuntimeDeliveryStatusMessageId('current-message', null),
      'current-message'
    );

    assert.equal(
      isOpenCodeRuntimeDeliveryBlockerStillChecking({
        userVisibleImpact: { state: 'checking' },
        responsePending: false,
      }),
      true
    );
    assert.equal(
      isOpenCodeRuntimeDeliveryBlockerStillChecking({
        userVisibleImpact: { state: 'error' },
        responsePending: true,
      }),
      false,
      'A blocker error must not be copied onto the newly sent message'
    );
    assert.equal(isOpenCodeRuntimeDeliveryBlockerStillChecking({ responsePending: true }), true);
    assert.equal(isOpenCodeRuntimeDeliveryBlockerStillChecking({ responsePending: false }), false);
  }
);

await test('native queued-delivery qualification outlives the in-flight relay lease', () => {
  assert.equal(getOpenCodeRuntimeDeliveryPollTimeoutMs(), 120_000);
  assert.equal(getOpenCodeRuntimeDeliveryPollTimeoutMs(null), 120_000);
  assert.equal(
    getOpenCodeRuntimeDeliveryPollTimeoutMs('current-message'),
    270_000,
    'A queued refusal must wait beyond the 4-minute in-flight relay lease'
  );
  assert.equal(
    getOpenCodeRuntimeDeliveryPollTimeoutMs(' blocker-message '),
    270_000
  );
});

await test('native next-turn gate waits for the previous delivery ledger commit', () => {
  const responded = {
    accepted: true,
    ledgerStatus: 'responded' as const,
    responsePending: false,
  };
  assert.equal(isCompletedOpenCodeRuntimeDeliveryStatus(responded), true);
  assert.equal(
    isCompletedOpenCodeRuntimeDeliveryStatus({ ...responded, responsePending: true }),
    false
  );
  assert.equal(
    isCompletedOpenCodeRuntimeDeliveryStatus({ ...responded, ledgerStatus: 'retry_scheduled' }),
    false
  );
  assert.equal(
    isCompletedOpenCodeRuntimeDeliveryStatus({ ...responded, accepted: false }),
    false
  );
});

await test('poll budget bounds an unresponsive native renderer snapshot read', async () => {
  const started = Date.now();
  await assert.rejects(
    poll('unresponsive native snapshot', () => new Promise<false>(() => {}), 20),
    /Timed out: unresponsive native snapshot/
  );
  assert(Date.now() - started < 1_000, 'an unresponsive renderer read must not hold the E2E indefinitely');
});

/** Unit fixtures exercise read-only pin guards; they never execute these synthetic binaries. */
async function nativeHostPinFixture() {
  const root = await realpath(await mkdtemp(path.join(os.tmpdir(), 'gettok-host-pins-')));
  const repository = path.join(root, 'checkout');
  const userData = path.join(root, 'user-data');
  const evidence = path.join(root, 'evidence');
  const hash = (value: string) => createHash('sha256').update(value).digest('hex');
  const put = async (filename: string, value: string) => {
    await mkdir(path.dirname(filename), { recursive: true, mode: 0o700 });
    await writeFile(filename, value, { mode: 0o600 });
  };
  const platform = `${process.platform}-${process.arch}`;
  const nodeDirectory = path.join(
    repository,
    'resources/legacy-agent-host/node/v24.21.0',
    platform
  );
  const nodeBinary = path.join(nodeDirectory, process.platform === 'win32' ? 'node.exe' : 'node');
  const hostEntry = path.join(repository, 'packages/legacy-agent-host/dist/cli.js');
  await put(nodeBinary, 'TEST staged Node bytes; not executable');
  await put(hostEntry, 'TEST built Host bytes; not executable');
  await put(
    path.join(repository, 'legacy-host.lock.json'),
    JSON.stringify({
      schemaVersion: 1,
      nodeVersion: '24.21.0',
      platforms: { [platform]: { sha256: hash('TEST Node archive') } },
    })
  );
  await put(
    path.join(nodeDirectory, 'manifest.json'),
    JSON.stringify({
      schemaVersion: 1,
      platform,
      version: '24.21.0',
      executable: path.basename(nodeBinary),
      archiveSha256: hash('TEST Node archive'),
      binarySha256: hash('TEST staged Node bytes; not executable'),
    })
  );
  await put(
    path.join(repository, 'packages/legacy-agent-host/package.json'),
    JSON.stringify({
      dependencies: {
        '@agent-teams/provider-implementations': 'file:../../vendor/TEST-provider.tgz',
        '@agent-teams/provider-session-contracts': 'file:../../vendor/TEST-contracts.tgz',
      },
    })
  );
  await put(path.join(repository, 'vendor/TEST-provider.tgz'), 'TEST provider archive');
  await put(path.join(repository, 'vendor/TEST-contracts.tgz'), 'TEST contracts archive');
  await put(path.join(repository, 'pnpm-lock.yaml'), 'TEST dependency lock');
  await put(
    path.join(evidence, 'source-pins.json'),
    JSON.stringify({
      schemaVersion: 2,
      backendMode: 'normal-host',
      host: await captureNativeHostInputs(repository),
    })
  );
  const nativeBinary = path.join(userData, 'data/runtimes/opencode/1.19.4/opencode');
  const manifestPath = path.join(userData, 'data/runtimes/opencode/current.json');
  await put(nativeBinary, 'TEST installed OpenCode bytes; not executable');
  const manifest = {
    schemaVersion: 1,
    version: '1.19.4',
    platformPackage: 'opencode-' + platform,
    binaryPath: nativeBinary,
    integrity: 'sha512-' + createHash('sha512').update('TEST native archive').digest('base64'),
    installedAt: '2026-01-01T00:00:00.000Z',
  };
  await put(manifestPath, JSON.stringify(manifest));
  // These are selection-file fixtures only, never a live Host or process receipt.
  const selectionRoot = path.join(userData, 'agent-backend/host');
  const storageRoot = path.join(selectionRoot, 'store');
  const profilePath = path.join(selectionRoot, 'profile.json');
  const descriptorPath = path.join(selectionRoot, 'descriptor.json');
  const selectionPath = path.join(selectionRoot, 'current-selection.json');
  const ownerRef = { ownerId: 'TEST-owner', revision: 'TEST-owner-revision' };
  const profileId = 'TEST-profile';
  const executable = {
    path: nativeBinary,
    sha256: hash('TEST installed OpenCode bytes; not executable'),
  };
  const profile = {
    owner: {
      ...ownerRef,
      storageRoot,
      profileId,
      nodeSha256: hash('TEST staged Node bytes; not executable'),
      hostEntrySha256: hash('TEST built Host bytes; not executable'),
    },
    runtime: {
      providerTemplates: [
        { provider: 'opencode', protocolRevision: '1.19.4', executable: { ...executable } },
      ],
    },
    management: [
      {
        provider: 'opencode',
        profileId: 'TEST-management',
        configRevision: 'TEST-config',
        executable: { ...executable },
      },
    ],
  };
  const descriptor = {
    defaultOwner: ownerRef,
    owners: [
      {
        ...ownerRef,
        storageRoot,
        profile: {
          profileId,
          nodeExecutable: nodeBinary,
          nodeSha256: profile.owner.nodeSha256,
          hostEntry,
          hostEntrySha256: profile.owner.hostEntrySha256,
          env: {
            LEGACY_AGENT_HOST_PROFILE_PATH: profilePath,
            LEGACY_AGENT_HOST_PROFILE_SHA256: '',
          },
        },
      },
    ],
    management: [
      {
        owner: ownerRef,
        runtimeId: 'opencode',
        contextId: 'local',
        projectPath: null,
        profileId: 'TEST-management',
        configRevision: 'TEST-config',
      },
    ],
  };
  const publishSelection = async () => {
    const profileBytes = JSON.stringify(profile);
    await put(profilePath, profileBytes);
    descriptor.owners[0].profile.env.LEGACY_AGENT_HOST_PROFILE_SHA256 = hash(profileBytes);
    const descriptorBytes = JSON.stringify(descriptor);
    await put(descriptorPath, descriptorBytes);
    await put(
      selectionPath,
      JSON.stringify({
        version: 1,
        descriptor: { path: descriptorPath, sha256: hash(descriptorBytes) },
      })
    );
  };
  await publishSelection();
  const sourceRevision = hash('TEST selected source');
  const trace: string[] = [];
  const state: {
    installed: boolean;
    requiresRestart: boolean;
    connectionState: 'ready' | 'hold';
    runtime: OpenCodeRuntimeStatus;
    statusReads: number;
    onStatus?: (read: number) => Promise<void> | void;
  } = {
    installed: true,
    requiresRestart: false,
    connectionState: 'ready',
    statusReads: 0,
    runtime: {
      installed: true,
      state: 'ready',
      nativeGeneration: 'v1',
      source: 'captured-host',
      sourceRevision,
    },
  };
  const restartRequired = {
    installed: true,
    state: 'failed',
    source: 'app-managed',
    version: '1.19.4',
    error: 'OpenCode is installed locally. Restart the app to make it available for teams.',
  };
  const api = {
    openCodeRuntime: {
      getStatus: async () => {
        trace.push('status');
        await state.onStatus?.(++state.statusReads);
        if (!state.installed) return { installed: false, state: 'idle', source: 'missing' };
        return state.requiresRestart ? { ...restartRequired } : { ...state.runtime };
      },
      install: async () => {
        trace.push('install');
        state.installed = true;
        state.requiresRestart = true;
        return { ...restartRequired };
      },
    },
    agentBackend: {
      getConnections: async () => {
        trace.push('connections');
        return { state: state.connectionState, bindings: [] };
      },
    },
    cliInstaller: {
      getStatus: async (options: unknown) => {
        assert.equal(JSON.stringify(options), JSON.stringify({ providerStatusMode: 'defer' }));
        trace.push('host-status');
        return {
          installed: true,
          installedVersion: 'desktop-host',
          displayName: 'Agent Teams Host',
          binaryPath: null,
        };
      },
    },
  };
  const page: Pick<Page, 'evaluate'> = {
    async evaluate<T, A = undefined>(
      fn: ((arg: A) => T | Promise<T>) | string,
      arg?: A
    ): Promise<T> {
      const source =
        typeof fn === 'string' ? fn : `(${serializedFunction(fn)})(${JSON.stringify(arg)})`;
      // Run the actual renderer closure, including its ordinary IPC method names.
      // eslint-disable-next-line sonarjs/code-eval
      const value: unknown = await runInNewContext(
        source,
        { window: { electronAPI: api } },
        { timeout: 1000 }
      );
      return (value === undefined ? undefined : JSON.parse(JSON.stringify(value))) as T;
    },
  };
  const desktop = {
    dirs: { 'user-data': userData, evidence },
    page,
    stop: async () => {
      trace.push('stop');
    },
    start: async () => {
      trace.push('start');
      state.requiresRestart = false;
      return page;
    },
    evidence: async (name: string, value: unknown) =>
      put(path.join(evidence, name), JSON.stringify(value)),
  } as unknown as DesktopFixture;
  return {
    root,
    repository,
    desktop,
    state,
    trace,
    nodeBinary,
    hostEntry,
    nativeBinary,
    manifestPath,
    manifest,
    profile,
    descriptor,
    selectionPath,
    publishSelection,
    sourceRevision,
  };
}

await test('normal Host native installation restarts once and observes pathless fresh public status', async () => {
  const fixture = await nativeHostPinFixture();
  try {
    fixture.state.installed = false;
    const observed = await installActualOpenCode(fixture.desktop, fixture.repository);
    assert.deepEqual(fixture.trace, [
      'status',
      'install',
      'stop',
      'start',
      'status',
      'connections',
      'host-status',
      'status',
      'connections',
      'host-status',
      'status',
    ]);
    assert.equal(observed.version, undefined, 'Raw captured status must remain versionless');
    assert.equal(Object.hasOwn(observed, 'version'), false);
    assert.equal(observed.qualifiedVersion, '1.19.4');
    assert.equal(observed.nativeGeneration, 'v1');
    assert.equal(observed.sourceRevision, fixture.sourceRevision);
    assert.equal(
      observed.binarySha256,
      createHash('sha256')
        .update(await readFile(fixture.nativeBinary))
        .digest('hex')
    );
    assert.equal(Object.hasOwn(observed, 'binaryPath'), false);
    assert.deepEqual(
      JSON.parse(
        await readFile(path.join(fixture.desktop.dirs.evidence, 'opencode-runtime.json'), 'utf8')
      ),
      observed
    );
    await assert.rejects(
      readFile(path.join(fixture.desktop.dirs.evidence, 'opencode-install-failure.json')),
      { code: 'ENOENT' }
    );
  } finally {
    await rm(fixture.root, { recursive: true, force: true });
  }
});

for (const mismatch of [
  'public-version',
  'template-version',
  'selected-binary',
  'selected-owner',
  'selected-node-path',
] as const) {
  await test(`versionless Host native qualification still refuses ${mismatch}`, async () => {
    const fixture = await nativeHostPinFixture();
    try {
      if (mismatch === 'public-version') fixture.state.runtime.version = '1.19.5';
      if (mismatch === 'template-version')
        fixture.profile.runtime.providerTemplates[0].protocolRevision = '1.19.5';
      if (mismatch === 'selected-binary')
        fixture.profile.management[0].executable.sha256 = 'f'.repeat(64);
      if (mismatch === 'selected-owner') fixture.profile.owner.ownerId = 'TEST-foreign-owner';
      if (mismatch === 'selected-node-path') {
        const differentPath = fixture.nodeBinary + '.foreign';
        await writeFile(differentPath, await readFile(fixture.nodeBinary));
        fixture.descriptor.owners[0].profile.nodeExecutable = differentPath;
      }
      await fixture.publishSelection();
      const expected = {
        'public-version': /real installer manifest must match/,
        'template-version': /Original installed V1 protocol changed/,
        'selected-binary': /Original installed native pin changed/,
        'selected-owner': /Original Host owner changed/,
        'selected-node-path': /Selected original Host must use the staged Node/,
      };
      await assert.rejects(
        captureActualOpenCodeRuntime(fixture.desktop, fixture.repository),
        expected[mismatch]
      );
      assert(!fixture.trace.some((call) => ['install', 'stop', 'start'].includes(call)));
    } finally {
      await rm(fixture.root, { recursive: true, force: true });
    }
  });
}

await test('unrelated failed native status does not trigger an install or a restart', async () => {
  const fixture = await nativeHostPinFixture();
  try {
    fixture.state.runtime.state = 'failed';
    fixture.state.runtime.error = 'TEST unrelated source refusal';
    await assert.rejects(
      installActualOpenCode(fixture.desktop, fixture.repository),
      /ordinary installer restart transition/
    );
    assert.deepEqual(fixture.trace, ['status']);
  } finally {
    await rm(fixture.root, { recursive: true, force: true });
  }
});

await test('a restart-required status after the one normal restart still fails without another retry', async () => {
  const fixture = await nativeHostPinFixture();
  try {
    fixture.state.installed = false;
    fixture.state.runtime.state = 'failed';
    fixture.state.runtime.error =
      'OpenCode is installed locally. Restart the app to make it available for teams.';
    await assert.rejects(
      installActualOpenCode(fixture.desktop, fixture.repository),
      /become ready after the ordinary restart/
    );
    assert.deepEqual(fixture.trace, ['status', 'install', 'stop', 'start', 'status']);
    const receipt = JSON.parse(
      await readFile(
        path.join(fixture.desktop.dirs.evidence, 'opencode-install-failure.json'),
        'utf8'
      )
    );
    assert.equal(receipt.step, 'ready-status');
    assert.equal(receipt.lastStatus.read, 'post-restart');
    assert.equal(receipt.lastStatus.value.refusal, 'restart-required');
    assert.equal(receipt.lastSelection, null);
  } finally {
    await rm(fixture.root, { recursive: true, force: true });
  }
});

await test('native install failure evidence rejects private or malformed public fields', async () => {
  const fixture = await nativeHostPinFixture();
  const secret = 'PRIVATE_INSTALL_PATH_TOKEN_CONFIG_AND_ERROR';
  try {
    Object.assign(fixture.state.runtime, {
      state: secret,
      version: `1.19.4-${secret}`,
      nativeGeneration: secret,
      source: secret,
      sourceRevision: secret,
      binaryPath: secret,
      error: secret.repeat(256),
      environment: { TEST_TOKEN: secret },
      config: { apiKey: secret },
    });
    await assert.rejects(
      installActualOpenCode(fixture.desktop, fixture.repository),
      /become ready after the ordinary restart/
    );
    const raw = await readFile(
      path.join(fixture.desktop.dirs.evidence, 'opencode-install-failure.json'),
      'utf8'
    );
    assert(!raw.includes(secret));
    assert(raw.length < 1024, 'Failure evidence must remain bounded independently of raw status');
    const receipt = JSON.parse(raw);
    assert.equal(receipt.passed, false);
    assert.equal(receipt.step, 'ready-status');
    assert.equal(receipt.errorClass, 'ERR_ASSERTION');
    assert.deepEqual(receipt.lastStatus, {
      read: 'initial',
      value: {
        installed: true,
        state: 'other',
        version: null,
        nativeGeneration: null,
        source: 'other',
        sourceRevisionPresent: true,
        refusal: 'other',
      },
    });
    assert.equal(receipt.lastSelection, null);
    assert.equal(receipt.sourcePinsMatched, false);
    assert.deepEqual(fixture.trace, ['status']);
  } finally {
    await rm(fixture.root, { recursive: true, force: true });
  }
});

for (const evidenceFails of [false, true]) {
  await test(`native install preserves the original RPC error when failure evidence ${evidenceFails ? 'fails' : 'succeeds'}`, async () => {
    const fixture = await nativeHostPinFixture();
    try {
      fixture.state.installed = false;
      const secret = 'PRIVATE_INSTALL_EXCEPTION';
      const refusal = evidenceFails
        ? 'Provider management outcome unavailable'
        : 'Native runtime status context changed';
      const original = Object.assign(new Error(`${secret}: ${refusal}`), { code: secret });
      fixture.state.onStatus = (read) => {
        if (read === 2) throw original;
      };
      let receipt: unknown;
      const persist = fixture.desktop.evidence.bind(fixture.desktop);
      fixture.desktop.evidence = async (name, value) => {
        fixture.trace.push('failure-evidence');
        assert.equal(name, 'opencode-install-failure.json');
        receipt = value;
        if (evidenceFails)
          throw Object.assign(new Error('TEST evidence write refused'), { code: 'ENOSPC' });
        await persist(name, value);
      };
      await assert.rejects(
        installActualOpenCode(fixture.desktop, fixture.repository),
        (error) => error === original
      );
      assert.deepEqual(fixture.trace, [
        'status',
        'install',
        'stop',
        'start',
        'status',
        'failure-evidence',
      ]);
      const raw = JSON.stringify(receipt);
      assert(!raw.includes(secret));
      const observed = JSON.parse(raw);
      assert.equal(observed.step, 'post-restart-status');
      assert.equal(
        observed.errorClass,
        evidenceFails ? 'management-outcome-unavailable' : 'status-context-changed'
      );
      assert.equal(observed.lastStatus.read, 'install');
      assert.equal(observed.lastStatus.value.refusal, 'restart-required');
      assert.equal(observed.lastSelection, null);
      await assert.rejects(
        readFile(path.join(fixture.desktop.dirs.evidence, 'opencode-runtime.json')),
        { code: 'ENOENT' }
      );
    } finally {
      await rm(fixture.root, { recursive: true, force: true });
    }
  });
}

for (const failure of [
  'source-pins-match',
  'manifest-schema',
  'selection-match',
  'installation-match',
] as const) {
  await test(`native install failure evidence identifies the original ${failure} boundary`, async () => {
    const fixture = await nativeHostPinFixture();
    try {
      if (failure === 'source-pins-match')
        await writeFile(
          path.join(fixture.desktop.dirs.evidence, 'source-pins.json'),
          JSON.stringify({
            schemaVersion: 2,
            backendMode: 'normal-host',
            host: null,
          })
        );
      if (failure === 'manifest-schema')
        await writeFile(
          fixture.manifestPath,
          JSON.stringify({ ...fixture.manifest, schemaVersion: 2 })
        );
      fixture.state.onStatus = async (read) => {
        if (read !== 3) return;
        if (failure === 'selection-match') fixture.state.runtime.sourceRevision = 'f'.repeat(64);
        if (failure === 'installation-match')
          await writeFile(fixture.nativeBinary, 'TEST changed native');
      };
      await assert.rejects(installActualOpenCode(fixture.desktop, fixture.repository));
      const receipt = JSON.parse(
        await readFile(
          path.join(fixture.desktop.dirs.evidence, 'opencode-install-failure.json'),
          'utf8'
        )
      );
      assert.equal(receipt.step, failure);
      assert.equal(receipt.errorClass, 'ERR_ASSERTION');
      assert.equal(receipt.lastStatus.read, 'initial');
      assert.equal(receipt.sourcePinsMatched, failure !== 'source-pins-match');
      assert.equal(receipt.selectionMatched, failure === 'installation-match');
      assert.equal(receipt.installationMatched, false);
      assert.equal(receipt.hostInputsMatched, false);
      const selectionTrace = ['connections', 'host-status', 'status'];
      assert.deepEqual(fixture.trace, [
        'status',
        ...(failure === 'source-pins-match' ? [] : selectionTrace),
        ...(['selection-match', 'installation-match'].includes(failure) ? selectionTrace : []),
      ]);
      assert.equal(
        receipt.lastSelection?.read ?? null,
        failure === 'source-pins-match' ? null : failure === 'manifest-schema' ? 'before' : 'after'
      );
      assert.equal(
        receipt.installationRead,
        failure === 'source-pins-match'
          ? null
          : failure === 'installation-match'
            ? 'repeat'
            : 'first'
      );
    } finally {
      await rm(fixture.root, { recursive: true, force: true });
    }
  });
}

for (const changed of [
  'newer-staged-node',
  'node-bytes',
  'host-held',
  'foreign-native',
  'manifest-version',
  'status-after-await',
  'native-after-await',
  'host-after-await',
  'descriptor-after-await',
] as const) {
  await test(`ordinary native pins reject ${changed} without altering source metadata`, async () => {
    const fixture = await nativeHostPinFixture();
    try {
      if (changed === 'newer-staged-node')
        await mkdir(path.join(fixture.repository, 'resources/legacy-agent-host/node/v99.0.0'), {
          mode: 0o700,
        });
      if (changed === 'node-bytes') await writeFile(fixture.nodeBinary, 'TEST replaced Node');
      if (changed === 'host-held') fixture.state.connectionState = 'hold';
      if (changed === 'foreign-native') {
        const foreign = path.join(fixture.root, 'TEST-foreign-native');
        await writeFile(foreign, 'TEST unrelated native');
        await writeFile(
          fixture.manifestPath,
          JSON.stringify({ ...fixture.manifest, binaryPath: foreign })
        );
      }
      if (changed === 'manifest-version')
        await writeFile(
          fixture.manifestPath,
          JSON.stringify({ ...fixture.manifest, version: '1.19.5' })
        );
      fixture.state.onStatus = async (read) => {
        if (read !== 2) return;
        if (changed === 'status-after-await') fixture.state.runtime.sourceRevision = 'f'.repeat(64);
        if (changed === 'native-after-await')
          await writeFile(fixture.nativeBinary, 'TEST replaced native');
        if (changed === 'host-after-await')
          await writeFile(fixture.hostEntry, 'TEST replaced Host');
        if (changed === 'descriptor-after-await') {
          const replacement = fixture.selectionPath + '.replacement';
          await writeFile(replacement, await readFile(fixture.selectionPath));
          await rename(replacement, fixture.selectionPath);
        }
      };
      const originalPins = await readFile(
        path.join(fixture.desktop.dirs.evidence, 'source-pins.json')
      );
      const originalManifest = await readFile(fixture.manifestPath);
      const observation = captureActualOpenCodeRuntime(fixture.desktop, fixture.repository);
      if (changed === 'descriptor-after-await')
        await assert.rejects(observation, /Original Host file identity changed/);
      else await assert.rejects(observation);
      assert.deepEqual(
        await readFile(path.join(fixture.desktop.dirs.evidence, 'source-pins.json')),
        originalPins
      );
      assert.deepEqual(await readFile(fixture.manifestPath), originalManifest);
      assert(!fixture.trace.some((call) => ['install', 'stop', 'start'].includes(call)));
    } finally {
      await rm(fixture.root, { recursive: true, force: true });
    }
  });
}
