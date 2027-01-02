import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import fsPromises, {
  chmod,
  mkdir,
  mkdtemp,
  open,
  readFile,
  readdir,
  readlink,
  realpath,
  rename,
  rm,
  writeFile,
} from 'node:fs/promises';
import type { FileHandle } from 'node:fs/promises';
import { createServer } from 'node:http';
import { registerHooks, syncBuiltinESMExports } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { setImmediate as flush } from 'node:timers/promises';
import { constants, runInNewContext } from 'node:vm';

import {
  startMockUpstream,
  nativeManagedRestartMarker,
  nativeManagedRestartRefusal,
} from '../../scripts/e2e/gateway-provider/mockUpstream.ts';
import {
  getOpenCodeRuntimeDeliveryStatusMessageId,
  getOpenCodeRuntimeDeliveryPollTimeoutMs,
  isCompletedOpenCodeRuntimeDeliveryStatus,
  isOpenCodeRuntimeDeliveryBlockerStillChecking,
} from '../../scripts/e2e/gettok-native/exhaustionProof.mts';
import { nativeOutputWitness } from '../../scripts/e2e/gettok-native/runtimeOutputWitness.mts';
import { assertSharedStatus } from '../../scripts/e2e/gettok-native/browserFlow.mts';
import {
  assertQualifiedRequests,
  captureActualOpenCodeRuntime,
  expectOutput,
  installActualOpenCode,
  nativeOpenCodeQualificationVersion,
  sendTurn,
} from '../../scripts/e2e/gettok-native/runtimeProof.mts';
import {
  failedJourneySource,
  nativeProcessDiagnostic,
  nativeRuntimeDiagnosticSummary,
  observeNativeControlPlane,
  captureOriginalModelProbeReceipts,
} from '../../scripts/e2e/gettok-native/runtimeDiagnostic.mts';
import {
  delay,
  finishNativeJourney,
  invokeBounded,
  captureNativeHostInputs,
  createDesktopFixture,
  nativeDesktopInheritedEnvironment,
  nativeStartupDiagnostic,
  poll,
  pollPauseMs,
  redactNativeEvidence,
  repo,
  withDeadline,
  type DesktopFixture,
  type Page,
} from '../../scripts/e2e/gettok-native/support.mts';
import { nativeLifecycleSummary } from '../../scripts/e2e/gettok-native/nativeLifecycle.mts';
import { retainDiagnosticEvidence } from '../../scripts/e2e/gettok-native/diagnosticEvidence.mts';
import { groupProcesses, stopOwnedGroup } from '../../scripts/e2e/task-folders/shutdown.ts';
import { serializedFunction } from '../../scripts/e2e/release-updater/serialized-function.mts';
import type { OpenCodeRuntimeStatus } from '../../src/shared/types/cliInstaller.ts';
import {
  assertPaidRunOwnership,
  matchesPaidBucketCost,
} from '../../scripts/e2e/gettok-native/usageProof.mts';

await test('structured evidence redaction preserves typed false values and exact source pins', () => {
  const value = redactNativeEvidence(
    {
      passed: false,
      message: 'false is a private fixture marker',
      sourceCommit: 'false',
      runtimeBinarySha256: 'a'.repeat(64),
      nativeArchiveSha256: 'b'.repeat(64),
      runtimeLock: { revision: 'false', integrity: 'sha512-synthetic' },
      credentials: { password: 'false', accessToken: 'false' },
    },
    (text) => text.replaceAll('false', '[SYNTHETIC_SECRET]')
  );
  assert.deepEqual(value, {
    passed: false,
    message: '[SYNTHETIC_SECRET] is a private fixture marker',
    sourceCommit: 'false',
    runtimeBinarySha256: 'a'.repeat(64),
    nativeArchiveSha256: 'b'.repeat(64),
    runtimeLock: { revision: 'false', integrity: 'sha512-synthetic' },
    credentials: { password: '[REDACTED]', accessToken: '[REDACTED]' },
  });
  assert.doesNotThrow(() => JSON.parse(JSON.stringify(value)));
});

for (const fault of ['none', 'EFBIG', 'write deadline', 'close deadline', 'rename deadline']) {
  await test(
    `fixture evidence publishes only complete JSON: ${fault}`,
    {
      skip: process.platform !== 'linux',
      timeout: 10_000,
    },
    async (t) => {
      const parent = await mkdtemp(path.join(os.tmpdir(), 'gettok-evidence-publication-'));
      const previousParent = process.env.GETTOK_NATIVE_E2E_TMP;
      const gate = Promise.withResolvers<void>();
      const entered = Promise.withResolvers<void>();
      const original = Object.assign(new Error('TEST-original-failure'), { code: 'EFBIG' });
      const expired = fault.endsWith('deadline');
      let publication: Promise<void> | undefined;
      let outcome: Promise<{ error?: unknown }> | undefined;
      let closedDescriptor: (() => number) | undefined;
      let staging = '';
      let suppliedDeadline: number | undefined;
      try {
        process.env.GETTOK_NATIVE_E2E_TMP = parent;
        const desktop = await createDesktopFixture({
          password: 'TEST-private-password',
          origin: 'http://127.0.0.1:18421',
          email: 'TEST@example.test',
          userId: '1',
          modelId: 'TEST-model',
          groupId: '2',
          profiles: [{ groupId: '2', groupName: 'Standard' }],
          subscriptionId: '3',
          meteredCost: true,
          denialWitness: '/TEST-unused-denial-witness',
        });
        const name = 'runtime-model-probes-after-failure.json';
        const filename = path.join(desktop.dirs.evidence, name);
        const previous = JSON.stringify({ complete: 'previous' }) + '\n';
        await writeFile(filename, previous, { mode: 0o600 });
        const sample = await open(filename, 'r');
        const prototype: Pick<FileHandle, 'writeFile'> = Object.getPrototypeOf(sample);
        await sample.close();
        const fileWrite = prototype.writeFile;
        const pathWrite = fsPromises.writeFile;
        const pauseWrite = async (
          candidate: string,
          partial: () => Promise<void>,
          full: () => Promise<void>
        ) => {
          staging = candidate;
          await partial();
          entered.resolve();
          await gate.promise;
          if (fault === 'EFBIG') throw original;
          await full();
        };
        // Exercise the physical write in both the previous path writer and the explicit file owner.
        t.mock.method(
          fsPromises,
          'writeFile',
          async (...args: Parameters<typeof fsPromises.writeFile>) => {
            const candidate = args[0];
            if (typeof candidate !== 'string' || path.dirname(candidate) !== desktop.dirs.evidence)
              return Reflect.apply(pathWrite, fsPromises, args);
            return pauseWrite(
              candidate,
              () => pathWrite(candidate, '{"partial":', args[2]),
              () => pathWrite(candidate, args[1], args[2])
            );
          }
        );
        t.mock.method(
          prototype,
          'writeFile',
          async function (this: FileHandle, ...args: Parameters<FileHandle['writeFile']>) {
            closedDescriptor = () => this.fd;
            staging = await readlink(`/proc/self/fd/${this.fd}`);
            if (fault === 'rename deadline') {
              await Reflect.apply(fileWrite, this, args);
              return;
            }
            if (fault === 'close deadline') {
              await Reflect.apply(fileWrite, this, args);
              const close = this.close.bind(this);
              t.mock.method(this, 'close', async () => {
                entered.resolve();
                await gate.promise;
                await close();
              });
              return;
            }
            assert.equal(typeof args[0], 'string');
            const contents = args[0] as string;
            return pauseWrite(
              staging,
              () => fileWrite.call(this, '{"partial":'),
              async () => {
                await this.truncate(0);
                await this.write(contents, 0, 'utf8');
              }
            );
          }
        );
        const pathRename = fsPromises.rename;
        t.mock.method(fsPromises, 'rename', async (...args: Parameters<typeof pathRename>) => {
          if (fault === 'rename deadline' && args[0] === staging) {
            entered.resolve();
            await gate.promise;
          }
          return Reflect.apply(pathRename, fsPromises, args);
        });
        syncBuiltinESMExports();
        const persist = desktop.evidence;
        desktop.evidence = (file, value, deadline, signal, elapsedDeadline) => {
          suppliedDeadline = deadline;
          publication = persist(file, value, deadline, signal, elapsedDeadline);
          return publication;
        };
        if (expired) t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 1000 });
        const operation = expired
          ? (async () => {
              try {
                throw original;
              } catch (error) {
                await captureOriginalModelProbeReceipts(desktop, async () => ({
                  diagnosticOnly: true,
                  correlation: 'per-record-snapshot',
                  code: 'unknown',
                  records: [],
                  unstableCount: 0,
                }));
                throw error;
              }
            })()
          : desktop.evidence(name, { complete: 'new', password: 'TEST-private-password' });
        outcome = operation.then(
          () => ({}),
          (error: unknown) => ({ error })
        );
        await Promise.race([
          entered.promise,
          outcome.then(() =>
            assert.fail('Publication settled before its physical write was observed')
          ),
        ]);
        assert.equal(
          await readFile(filename, 'utf8'),
          previous,
          'An incomplete replacement must leave the previous complete evidence unchanged'
        );
        assert.notEqual(staging, filename);
        assert(!staging.endsWith('.json'), 'The artifact JSON glob cannot include a staging file');
        assert.equal((await fsPromises.stat(staging)).mode & 0o777, 0o600);
        for (const entry of (await readdir(desktop.dirs.evidence)).filter((item) =>
          item.endsWith('.json')
        )) {
          const contents = await readFile(path.join(desktop.dirs.evidence, entry), 'utf8');
          assert.doesNotThrow(() => JSON.parse(contents));
        }
        if (expired) {
          let settled = false;
          void outcome.then(() => {
            settled = true;
          });
          t.mock.timers.tick(5000);
          await flush();
          assert.equal(
            settled,
            true,
            'The original failure cannot wait for write or close cleanup'
          );
          assert.equal(
            suppliedDeadline,
            6000,
            'Publication shares the original observation deadline'
          );
          assert.equal((await outcome).error, original);
          t.mock.timers.setTime(1000);
        }
        gate.resolve();
        const result = await outcome;
        await publication?.catch(() => undefined);
        assert.equal(result.error, fault === 'none' ? undefined : original);
        assert.equal(
          closedDescriptor?.(),
          -1,
          'The owned staging descriptor is closed after every result'
        );
        assert.deepEqual(
          (await readdir(desktop.dirs.evidence)).sort(),
          [name, 'source-pins.json'].sort()
        );
        if (fault === 'none')
          assert.deepEqual(JSON.parse(await readFile(filename, 'utf8')), {
            complete: 'new',
            password: '[REDACTED]',
          });
        else if (fault === 'rename deadline')
          assert.deepEqual(JSON.parse(await readFile(filename, 'utf8')), {
            phase: 'before-desktop-stop',
            observation: {
              diagnosticOnly: true,
              correlation: 'per-record-snapshot',
              code: 'unknown',
              records: [],
              unstableCount: 0,
            },
          });
        else assert.equal(await readFile(filename, 'utf8'), previous);
      } finally {
        gate.resolve();
        await outcome;
        await publication?.catch(() => undefined);
        t.mock.restoreAll();
        syncBuiltinESMExports();
        if (previousParent === undefined) delete process.env.GETTOK_NATIVE_E2E_TMP;
        else process.env.GETTOK_NATIVE_E2E_TMP = previousParent;
        await rm(parent, { recursive: true, force: true });
      }
    }
  );
}
await test('paid bucket evidence requires an actual finite cost within tolerance', () => {
  for (const invalid of [undefined, null, '', '5', Number.NaN, Infinity, -Infinity, 4])
    assert.equal(matchesPaidBucketCost(invalid, 5), false);
  assert.equal(matchesPaidBucketCost(5, Number.NaN), false);
  assert.equal(matchesPaidBucketCost(5, 5), true);
  assert.equal(matchesPaidBucketCost(5 + 1e-9, 5), true);
  assert.equal(matchesPaidBucketCost(0, 0), true);
});

await test('paid source evidence rejects a conflicting run even when a correct run exists', () => {
  type Run = Parameters<typeof assertPaidRunOwnership>[0][number];
  const original = {
    gatewayUsageRef: 'paid-source',
    teamName: 'original-team',
    agentName: 'alice',
    fundingSource: 'gettok',
    runtimeKind: 'opencode',
    appRunId: 'observed-run',
    sources: [
      {
        id: 'observed-run:binding',
        appRunId: 'observed-run',
        sourceType: 'runtime_trace',
        discoveredAt: '2026-12-08T00:00:00Z',
      },
    ],
  } as Run;
  const check = (runs: readonly Run[]) =>
    assertPaidRunOwnership(runs, 'paid-source', 'original-team', 'alice');
  check([original, { ...original, gatewayUsageRef: 'other-source', agentName: 'bob' }]);
  for (const conflict of [
    { ...original, agentName: 'bob' },
    { ...original, teamName: 'other-team' },
    { ...original, fundingSource: 'other' as const },
  ])
    assert.throws(() => check([original, conflict]), /Every run for the paid source/);
  assert.throws(
    () => check([{ ...original, appRunId: 'gateway-launch:pending', sources: [] }]),
    /actual OpenCode run/
  );
  assert.throws(() => check([]), /actual OpenCode run/);
});

await test('native request qualification rejects conflicting output token controls', () => {
  const call = {
    requestId: 'TEST-request',
    at: '2026-12-08T00:00:00Z',
    path: '/v1/chat/completions',
    model: 'fixture',
    authFingerprint: 'TEST-auth',
    inputTokens: 0,
    outputTokens: 0,
    requestBytes: 100,
    requestedMaxOutputTokens: 8192,
    outputTokenControls: ['max_tokens', 'max_completion_tokens'],
    bootstrapProof: false,
  } as const;
  assert.throws(() => assertQualifiedRequests([call]), /exactly one output-token limit field/);
  assert.doesNotThrow(() =>
    assertQualifiedRequests([{ ...call, outputTokenControls: ['max_tokens'] }])
  );
});

await test('native one-shot deadline does not retry or accept a stalled command', async () => {
  let attempts = 0;
  let settle!: (value: string) => void;
  const pending = new Promise<string>((resolve) => {
    settle = resolve;
  });
  const desktop = {
    page: {
      evaluate: () => {
        attempts += 1;
        return pending;
      },
    },
  } as unknown as DesktopFixture;
  await assert.rejects(
    sendTurn(
      desktop,
      'team',
      'team-lead',
      'synthetic',
      '12345678-1234-4234-8234-123456789abc',
      undefined,
      10
    ),
    /Timed out: native message admission/
  );
  assert.equal(attempts, 1);
  settle('late receipt');
  assert.equal(await pending, 'late receipt');
  assert.equal(await withDeadline('ordinary completion', async () => undefined, 100), undefined);
  const failure = new Error('original failure');
  await assert.rejects(
    withDeadline(
      'original failure',
      async () => {
        throw failure;
      },
      100
    ),
    (error) => error === failure
  );
});

await test('upstream arrival evidence includes rejected routes and malformed requests', async () => {
  const upstream = await startMockUpstream({ host: '127.0.0.1' });
  try {
    const unknown = await fetch(upstream.baseUrl + '/wrong-fallback-route', {
      method: 'POST',
      body: '{}',
    });
    assert.equal(unknown.status, 404);
    await unknown.arrayBuffer();
    const malformed = await fetch(upstream.baseUrl + '/v1/chat/completions', {
      method: 'POST',
      body: '{',
    });
    assert.equal(malformed.status, 400);
    await malformed.arrayBuffer();
    assert.equal(upstream.arrivalCount, 2);
    assert.equal(upstream.calls.length, 0);
    const valid = await fetch(upstream.baseUrl + '/v1/chat/completions', {
      method: 'POST',
      body: JSON.stringify({ model: 'fixture', messages: [] }),
    });
    assert.equal(valid.status, 200);
    await valid.arrayBuffer();
    assert.equal(upstream.arrivalCount, 3);
    assert.equal(upstream.calls.length, 1);
    const partialContent = await fetch(upstream.baseUrl + '/v1/chat/completions', {
      method: 'POST',
      body: JSON.stringify({
        model: 'fixture',
        messages: [
          {
            role: 'user',
            content: [null, {}, { type: 'text', text: 'Output only the single word PONG.' }],
          },
        ],
      }),
    });
    assert.equal(partialContent.status, 200);
    const result = (await partialContent.json()) as {
      choices: { message: { content: string } }[];
    };
    assert.equal(result.choices[0]?.message.content, 'PONG');
    assert.equal(upstream.arrivalCount, 4);
    assert.equal(upstream.calls.length, 2);
  } finally {
    await upstream.close();
  }
});

await test('bounded Host roster read times out without retrying the renderer', async () => {
  let reads = 0;
  let settle!: (value: string) => void;
  const pending = new Promise<string>((resolve) => {
    settle = resolve;
  });
  const page = {
    evaluate: () => {
      reads += 1;
      return pending;
    },
  } as unknown as DesktopFixture['page'];
  await assert.rejects(
    invokeBounded(page, 'agentBackend', 'invoke', { operation: 'team.roster.read' }, 10),
    /Timed out: agentBackend.invoke/
  );
  assert.equal(reads, 1);
  settle('late observation');
  assert.equal(await pending, 'late observation');
});

await test('native pass is published only after successful teardown', async () => {
  const events: string[] = [];
  let release!: () => void;
  const pending = new Promise<void>((resolve) => {
    release = resolve;
  });
  const finish = finishNativeJourney(
    async () => {
      events.push('cleanup started');
      await pending;
      events.push('cleanup finished');
    },
    async () => {
      events.push('passed.json');
    }
  );
  assert.deepEqual(events, ['cleanup started']);
  release();
  await finish;
  assert.deepEqual(events, ['cleanup started', 'cleanup finished', 'passed.json']);

  for (const stage of ['desktop stop', 'upstream close', 'cleanup evidence']) {
    const failure = new Error(stage);
    await assert.rejects(
      finishNativeJourney(
        async () => {
          throw failure;
        },
        async () => {
          assert.fail('failed cleanup must not publish a pass');
        }
      ),
      (error) => error === failure
    );
  }
});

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

await test('failure follow-up locates the exact owned fixture even without failed.json', {
  skip: process.platform !== 'linux',
}, async () => {
  const temporary = await realpath(await mkdtemp(path.join(os.tmpdir(), 'TEST-failure-discovery-')));
  try {
    const root = path.join(temporary, 'gettok-native-desktop-ABC123');
    const evidence = path.join(root, 'evidence');
    const log = path.join(temporary, 'native-joined-qualification.log');
    const marker = 'Native GetTok joined Desktop scenario failed. Evidence: ' + evidence;
    await mkdir(path.join(root, 'data'), { recursive: true, mode: 0o700 });
    await mkdir(evidence, { mode: 0o700 });
    await writeFile(path.join(root, '.gettok-native-e2e-owner'), root, { mode: 0o600 });
    const revision = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: repo, encoding: 'utf8' }).trim();
    const nativeArchiveSha256 = createHash('sha256').update(
      await readFile(path.join(repo, 'vendor/gettok/get-tok-native-client-0.1.0.tgz'))
    ).digest('hex');
    await writeFile(path.join(evidence, 'source-pins.json'), JSON.stringify({
      schemaVersion: 2, backendMode: 'normal-host', sourceCommit: revision, nativeArchiveSha256,
    }), { mode: 0o600 });
    await writeFile(log, 'unrelated ' + marker + '\n', { mode: 0o600 });
    await assert.rejects(failedJourneySource(temporary), { message: 'original_receipt_missing' });
    const older = path.join(temporary, 'gettok-native-desktop-OLD123');
    await mkdir(path.join(older, 'evidence'), { recursive: true, mode: 0o700 });
    await writeFile(path.join(older, 'evidence', 'failed.json'), '{"passed":false}', { mode: 0o600 });
    const markerLine = '\t' + marker + '\n';
    const tail = markerLine + 'x'.repeat(256 * 1024 - Buffer.byteLength(markerLine));
    await writeFile(log, 'prior-line\n' + tail, { mode: 0o600 });
    assert.equal((await failedJourneySource(temporary)).original, root);
    await rm(path.join(root, '.gettok-native-e2e-owner'));
    await assert.rejects(failedJourneySource(temporary), { message: 'owner_unverified' });
  } finally {
    await rm(temporary, { recursive: true, force: true });
  }
});

await test('control-plane timeout has publication time inside the existing failure budget', async (t) => {
  const entered = Promise.withResolvers<void>();
  const gate = Promise.withResolvers<void>();
  const original = fsPromises.realpath;
  const missing = '/TEST-owned-control-plane/data';
  const writes: unknown[] = [];
  const originalOpen = fsPromises.open;
  let ownerOpens = 0;
  t.mock.method(fsPromises, 'open', (...args: Parameters<typeof originalOpen>) => {
    if (String(args[0]).startsWith('/TEST-owned-control-plane/')) ownerOpens++;
    return Reflect.apply(originalOpen, fsPromises, args);
  });
  t.mock.method(fsPromises, 'realpath', async (...args: Parameters<typeof original>) => {
    if (String(args[0]) !== missing) return Reflect.apply(original, fsPromises, args);
    entered.resolve();
    await gate.promise;
    return missing;
  });
  syncBuiltinESMExports();
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 1000 });
  const pending = retainDiagnosticEvidence(
    { evidence: async (_name, value) => { writes.push(value); } },
    'runtime-control-plane-after-failure.json',
    (_deadline, signal, elapsedDeadline) =>
      observeNativeControlPlane(missing, 4500, signal, elapsedDeadline)
  );
  try {
    await Promise.race([
      entered.promise,
      pending.then(() => assert.fail('Capture settled before the blocked read')),
    ]);
    t.mock.timers.tick(4500);
    await flush();
    assert.equal(writes.length, 1);
    assert.equal((writes[0] as { code: string }).code, 'observation_deadline');
    await pending;
    t.mock.timers.setTime(1000);
    gate.resolve();
    await flush();
    assert.equal(ownerOpens, 0, 'Expired scan must not open an owner marker after rollback');
  } finally {
    gate.resolve();
    try {
      await pending;
      await flush();
    } finally {
      t.mock.restoreAll();
      syncBuiltinESMExports();
    }
  }
});

for (const delayed of ['directory open', 'directory stat', 'child open', 'child read', 'child close', 'monotonic only'] as const) {
  await test(`control-plane expiry during ${delayed} stops nested process reads`, {
    skip: process.platform !== 'linux',
    timeout: 15_000,
  }, async (t) => {
    const root = await realpath(await mkdtemp(path.join(os.tmpdir(), 'TEST-control-plane-')));
    const data = path.join(root, 'data');
    const profile = path.join(data, 'opencode', 'profiles', 'synthetic');
    const directory = path.join(profile, 'host-authority', 'synthetic');
    const gate = Promise.withResolvers<void>();
    const entered = Promise.withResolvers<void>();
    const controller = new AbortController();
    const calls: string[] = [];
    const handles: FileHandle[] = [];
    let elapsed = 0, wall = 1000, blocked = 0;
    let pending: ReturnType<typeof observeNativeControlPlane> | undefined;
    try {
      await mkdir(directory, { recursive: true, mode: 0o700 });
      await writeFile(path.join(root, '.gettok-native-e2e-owner'), root, { mode: 0o600 });
      const stat = await readFile('/proc/self/stat', 'utf8');
      const birth = stat.slice(stat.lastIndexOf(')') + 2).split(' ')[19];
      await writeFile(path.join(directory, 'current-custody.json'), JSON.stringify({
        phase: 'published', profileRoot: profile,
        reference: {
          platform: 'linux', profileRoot: profile, baseUrl: 'http://127.0.0.1:18423',
          nativePid: process.pid, nativeBirth: birth,
          custodianPid: process.pid, custodianBirth: birth,
        },
      }), { mode: 0o600 });
      const target = delayed === 'monotonic only' ? 'child open' : delayed;
      const pause = async (operation: string) => {
        calls.push(operation);
        if (operation === target && blocked < 2) {
          blocked++;
          if (blocked === 2) entered.resolve();
          await gate.promise;
        }
      };
      const originalOpen = fsPromises.open;
      t.mock.method(fsPromises, 'open', async (...args: Parameters<typeof originalOpen>) => {
        const handle = await Reflect.apply(originalOpen, fsPromises, args);
        const filename = String(args[0]);
        const isDirectory = filename === '/proc/' + process.pid;
        if (!isDirectory && !filename.startsWith('/proc/self/fd/')) return handle;
        handles.push(handle);
        const kind = isDirectory ? 'directory' : 'child';
        const originalStat = handle.stat.bind(handle);
        const originalRead = handle.read.bind(handle);
        const originalClose = handle.close.bind(handle);
        t.mock.method(handle, 'stat', async (...input: unknown[]) => {
          const value = await Reflect.apply(originalStat, handle, input);
          await pause(kind + ' stat');
          return value;
        });
        t.mock.method(handle, 'read', async (...input: unknown[]) => {
          const value = await Reflect.apply(originalRead, handle, input);
          await pause(kind + ' read');
          return value;
        });
        t.mock.method(handle, 'close', async () => {
          await originalClose();
          if (!isDirectory && delayed === 'child close') await pause('child close');
        });
        await pause(kind + ' open');
        return handle;
      });
      syncBuiltinESMExports();
      t.mock.method(Date, 'now', () => wall);
      t.mock.method(performance, 'now', () => elapsed);
      let fetches = 0;
      t.mock.method(globalThis, 'fetch', async () => {
        fetches++;
        throw new Error('Expired process observation must not contact an endpoint');
      });
      pending = observeNativeControlPlane(data, 5000, controller.signal, 5000);
      await Promise.race([
        entered.promise,
        pending.then(() => assert.fail('Control-plane observation settled before both process reads')),
      ]);
      const count = calls.length;
      elapsed = 5000;
      wall = 500;
      if (delayed !== 'monotonic only') controller.abort();
      gate.resolve();
      const result = await pending;
      assert.equal(result.code, 'observation_deadline');
      assert.deepEqual(calls.slice(count), [], 'Only handle cleanup may follow expiry');
      assert.equal(fetches, 0);
      assert(handles.every((handle) => handle.fd === -1));
    } finally {
      gate.resolve();
      try {
        await pending;
      } finally {
        t.mock.restoreAll();
        syncBuiltinESMExports();
        await rm(root, { recursive: true, force: true });
      }
    }
  });
}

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

// Canonical Host output qualification is covered by gettokNativeHostOutput.test.mts.

for (const scenario of [
  'numeric-boundary',
  'publication-between-reads',
  'stale-indicator-date',
  'stale-card-date',
  'background-refresh-after-tooltip',
  'publication-during-comparison',
  'stale-published-during-comparison',
  'stale-indicator-freshness',
  'stale-card-freshness',
  'stale-tooltip-freshness',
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
        : scenario === 'publication-between-reads' ||
            scenario === 'background-refresh-after-tooltip'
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
    const heading = {
      textContent: async () =>
        `Connected to Agent Teams AI · Fixture plan${scenario === 'stale-card-freshness' && reads === 4 ? ' · last known' : ''}`,
    };
    const card = {
      count: async () => 1,
      first: () => card,
      locator: (selector: string) =>
        selector === '[data-testid="gettok-subscription-headline"]' ? heading : paragraph,
      getByRole: () => ({
        click: async () => {
          refreshClicked = true;
        },
      }),
      textContent: async () => `Fixture plan ${detail()}`,
    };
    const indicator = {
      count: async () => 1,
      getAttribute: async () =>
        `Agent Teams AI subscription: Fixture plan\n${periodLine()}${scenario === 'stale-indicator-freshness' && reads === 4 ? '\nUpdated earlier · last known status' : ''}`,
      focus: async () => undefined,
    };
    const evidence: { name: string; value: unknown }[] = [];
    const desktop = {
      dirs: { evidence: '/synthetic-evidence' },
      evidence: async (name: string, value: unknown) => {
        evidence.push({ name, value });
      },
      page: {
        locator: (selector: string) => (selector.includes('indicator') ? indicator : card),
        evaluate: async (_fn: unknown, argument?: string) => {
          if (argument !== undefined) {
            assert.equal(argument, endsAt);
            return paidUntil;
          }
          reads += 1;
          if (scenario === 'background-refresh-after-tooltip' && reads >= 9) {
            return {
              sequence: 7,
              phase: 'connected',
              stale: false,
              refreshing: true,
              status: {
                observedAt: 'background-refresh',
                freshness: 'current',
                windows: [
                  {
                    kind: 'paid_period',
                    unlimited: false,
                    remaining: '1',
                    limit: '10',
                    unit: 'USD',
                    endsAt,
                  },
                ],
              },
            };
          }
          const changedDuringComparison =
            scenario === 'publication-during-comparison' ||
            scenario === 'stale-published-during-comparison';
          const stale = scenario === 'stale-published-during-comparison' && reads === 5;
          return {
            sequence:
              reads === 1 ? 1 : reads === 2 ? 2 : changedDuringComparison && reads >= 5 ? 6 : 4,
            phase: 'connected',
            stale,
            refreshing: refreshClicked && reads === 2,
            status: {
              observedAt: reads >= 3 ? 'after-refresh' : 'before-refresh',
              freshness: stale ? 'partial' : 'current',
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
          click: async () => {
            refreshClicked = true;
          },
          waitFor: async () => undefined,
          textContent: async () =>
            `${periodLine()}${scenario === 'stale-tooltip-freshness' && reads === 6 ? '\nUpdated earlier · last known status' : ''}`,
        }),
        screenshot: async () => Buffer.alloc(0),
        keyboard: { press: async () => undefined },
      },
    } as unknown as DesktopFixture;
    await assertSharedStatus(desktop);
    const interruptedComparison =
      scenario.endsWith('-freshness') || scenario.endsWith('-comparison');
    // Confirm after reading the DOM and reuse that observation for evidence.
    // A publication after qualification must not replace the accepted snapshot.
    assert.equal(reads, interruptedComparison ? 9 : 8);
    const confirmed = evidence.find((item) => item.name === 'shared-status-confirmed.json');
    assert(confirmed, 'Successful shared-status evidence is retained');
    if (
      scenario === 'publication-during-comparison' ||
      scenario === 'stale-published-during-comparison'
    ) {
      const value = confirmed.value as {
        sequence: number;
        stale: boolean;
        status: { freshness: string };
      };
      assert.equal(value.sequence, 6);
      assert.equal(value.stale, false);
      assert.equal(value.status.freshness, 'current');
    }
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

for (const elapsed of [239_999, 240_000, 270_000]) {
  await test(`native readiness response after ${elapsed}ms respects the original poll deadline`, async (t) => {
    let clock = 1000;
    t.mock.method(Date, 'now', () => clock);
    let reads = 0;
    const readiness = poll(
      'actual native team readiness',
      async () => {
        reads++;
        // Completion can beat the timer callback even though the absolute deadline passed.
        clock += elapsed;
        return 'ready';
      },
      240_000
    );
    if (elapsed < 240_000) assert.equal(await readiness, 'ready');
    else await assert.rejects(readiness, { message: 'Timed out: actual native team readiness' });
    assert.equal(reads, 1);
  });
}

await test(
  'native evidence polling backs off after a slow read and keeps the fast pace otherwise',
  { timeout: 5000 },
  async () => {
    assert.equal(pollPauseMs(5), 200);
    assert.equal(pollPauseMs(700), 700);
    assert.equal(pollPauseMs(60_000), 2000);
    assert.equal(pollPauseMs(Number.NaN), 2000);
    const reads: { start: number; end: number }[] = [];
    const value = await poll(
      'slow synthetic read',
      async () => {
        const start = Date.now();
        await delay(400);
        reads.push({ start, end: Date.now() });
        return reads.length === 2 && 'ready';
      },
      5000
    );
    assert.equal(value, 'ready');
    // A busy backend gets back at least the time its read took, not the 200 ms fast pace.
    assert(reads[1]!.start - reads[0]!.end >= 380);
  }
);

/** Start times of fast unsatisfied reads, satisfied on the given attempt (never when omitted). */
async function pollStarts(timeout: number, minPauseMs?: number, satisfiedOn?: number) {
  const starts: number[] = [];
  const gaps: number[] = [];
  const started = Date.now();
  let outcome: unknown;
  try {
    outcome = await poll(
      'synthetic Host read',
      () => {
        const at = Date.now() - started;
        const previous = starts.at(-1);
        if (previous !== undefined) gaps.push(at - previous);
        starts.push(at);
        return Promise.resolve(starts.length === satisfiedOn && 'ready');
      },
      timeout,
      minPauseMs
    );
  } catch (error) {
    outcome = error;
  }
  return { starts, gaps, outcome, elapsed: Date.now() - started };
}

await test(
  'a raised poll pause floor holds back the next fast read',
  { timeout: 5000 },
  async () => {
    const raised = await pollStarts(5000, 700, 2);
    assert.equal(raised.outcome, 'ready');
    assert.equal(raised.gaps.length, 1);
    assert(
      raised.gaps.every((gap) => gap >= 690),
      'The floor must apply to a fast read'
    );
    // Without a floor a fast read keeps the original 200 ms pace.
    const original = await pollStarts(5000, undefined, 2);
    assert.equal(original.outcome, 'ready');
    const [gap] = original.gaps;
    assert(gap >= 190 && gap < 690, `Unexpected default pause ${gap} ms`);
  }
);

await test(
  'a raised poll pause floor never moves the deadline or the timeout error',
  { timeout: 10_000 },
  async () => {
    // A floor longer than the whole budget: one attempt, then the timeout at the deadline.
    const single = await pollStarts(300, 5000);
    assert.match(String(single.outcome), /Timed out: synthetic Host read/);
    assert.equal(single.starts.length, 1);
    assert(single.elapsed >= 290 && single.elapsed < 1500, `Late timeout ${single.elapsed} ms`);
    // Several floors: every attempt starts before the deadline and the error follows it.
    const repeated = await pollStarts(700, 250);
    assert.match(String(repeated.outcome), /Timed out: synthetic Host read/);
    assert(repeated.starts.length >= 2);
    assert(repeated.starts.every((at) => at < 700));
    assert(repeated.gaps.every((gap) => gap >= 240));
    assert(
      repeated.elapsed >= 690 && repeated.elapsed < 1500,
      `Late timeout ${repeated.elapsed} ms`
    );
  }
);

for (const timeoutFirst of [true, false]) {
  await test(`an early poll pause timer waits until the ${timeoutFirst ? 'deadline' : 'next read'}`, async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'], now: 1000 });
    let wall = 1000;
    t.mock.method(Date, 'now', () => wall);
    const starts: number[] = [];
    let settled = false;
    const outcome = poll(
      'synthetic Host read',
      async () => {
        starts.push(wall);
        return !timeoutFirst && starts.length === 2 && 'ready';
      },
      timeoutFirst ? 300 : 1000,
      timeoutFirst ? 5000 : 250
    ).then(
      (value) => {
        settled = true;
        return value;
      },
      (error: unknown) => {
        settled = true;
        return error;
      }
    );
    await flush();
    const pause = timeoutFirst ? 300 : 250;
    // The timer fires with one wall-clock millisecond of this pause still outstanding.
    wall += pause - 1;
    t.mock.timers.tick(pause);
    await flush();
    assert.deepEqual(starts, [1000]);
    assert.equal(settled, false, 'An early wake must neither start a read nor finish the poll');
    wall++;
    t.mock.timers.tick(1);
    await flush();
    if (timeoutFirst) {
      assert.deepEqual(starts, [1000]);
      const error = await outcome;
      assert(error instanceof Error);
      assert.equal(error.message, 'Timed out: synthetic Host read');
    } else {
      assert.deepEqual(starts, [1000, 1250]);
      assert.equal(await outcome, 'ready');
    }
  });
}

await test('an early poll pause timer still stops at the monotonic deadline', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'], now: 1000 });
  let wall = 1000;
  let elapsed = 1000;
  t.mock.method(Date, 'now', () => wall);
  t.mock.method(performance, 'now', () => elapsed);
  let reads = 0;
  let settled = false;
  const outcome = poll('synthetic Host read', async () => {
    reads++;
    return false;
  }, 1000, 5000, 1300).catch((error: unknown) => {
    settled = true;
    return error;
  });
  await flush();
  wall = 1100;
  elapsed = 1299;
  t.mock.timers.tick(300);
  await flush();
  assert.equal(reads, 1);
  assert.equal(settled, false);
  elapsed = 1300;
  t.mock.timers.tick(1);
  const error = await outcome;
  assert(error instanceof Error);
  assert.equal(error.message, 'Timed out: synthetic Host read');
  assert.equal(reads, 1);
  assert.equal(wall, 1100, 'The monotonic deadline must stop the poll before the wall deadline');
});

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
      const count = Object.keys(controls).length;
      if (count === 0) assert.throws(qualify, /purchased output bounds/);
      else if (count > 1) assert.throws(qualify, /exactly one output-token limit field/);
      else if ('max_completion_tokens' in controls) qualify();
      else assert.throws(qualify, /one total-completion limit/);
    }
  } finally {
    await upstream.close();
  }
});

await test('native lifecycle evidence retains the newest bounded log tail', () => {
  const latest =
    'timestamp=2026-12-08T15:00:00.000Z level=INFO message=created id=ses_latest time.created=1796742000000';
  const source = [
    'timestamp=2026-12-08T14:00:00.000Z level=INFO message=created id=ses_early time.created=1796738400000',
    ...Array.from({ length: 4100 }, (_, index) => `unrelated-${index}`),
    latest,
  ].join('\n');
  const summary = nativeLifecycleSummary(source);
  assert.equal(summary.truncated, true);
  assert.deepEqual(
    summary.events.map((event) => event.event),
    ['session_created_observed']
  );
  assert.equal(summary.events[0].session, 1);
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
    const content = [
      '<path>/synthetic/README.md</path>',
      '<type>file</type>',
      '<content>',
      '1: # Disposable native GetTok Desktop fixture',
      '',
      '(End of file - total 1 lines)',
      '</content>',
    ].join('\n');
    const unrelated = await request([
      user,
      assistant,
      { role: 'tool', tool_call_id: 'call_unissued', content },
    ]);
    assert.equal(unrelated.status, 400);
    await unrelated.arrayBuffer();
    assert(!upstream.events.some((event) => event.kind === 'tool_result'));
    const replayedAcrossTurns = await request([
      user,
      { role: 'assistant', content: 'The previous turn is complete.' },
      { role: 'user', content: 'NATIVE_GETTOK_TOOL_READ in a new turn' },
      assistant,
      { role: 'tool', tool_call_id: toolCallId, content },
    ]);
    assert.equal(replayedAcrossTurns.status, 400);
    await replayedAcrossTurns.arrayBuffer();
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

await test('native managed restart witness accepts only the issued command and exact owner refusal', async () => {
  const upstream = await startMockUpstream({
    host: '127.0.0.1',
    nativeReadOnlyToolPath: '/synthetic/README.md',
    usage: () => ({ input: 0, output: 0 }),
  });
  try {
    const input = {
      commandId: 'native-restart',
      launchId: 'original-launch',
      memberId: 'paid',
      rosterRevision: 'a'.repeat(64),
      expectedGeneration: 'original-generation',
      action: 'restart',
    };
    const user = {
      role: 'user',
      content: `${nativeManagedRestartMarker} ${JSON.stringify(input)}`,
    };
    const tool = { type: 'function', function: { name: 'team_team_member_action_prepare' } };
    const request = (messages: unknown[], tools: unknown[] = [tool], stream = false) =>
      fetch(upstream.baseUrl + '/v1/chat/completions', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ model: 'gpt-5.1', messages, tools, stream }),
      });
    for (const catalog of [
      [],
      [tool, { ...tool, function: { name: 'other_team_member_action_prepare' } }],
    ]) {
      const refused = await request([user], catalog);
      assert.equal(refused.status, 400);
      await refused.arrayBuffer();
    }
    assert.equal(upstream.events.length, 0);
    const issued = await request([user]);
    assert.equal(issued.status, 200);
    const first = (await issued.json()) as {
      choices: {
        message: {
          role: string;
          tool_calls: { id: string; function: { name: string; arguments: string } }[];
        };
      }[];
    };
    const assistant = first.choices[0]!.message;
    const call = assistant.tool_calls[0]!;
    assert.equal(call.function.name, tool.function.name);
    assert.deepEqual(JSON.parse(call.function.arguments), input);
    const result = {
      role: 'tool',
      tool_call_id: call.id,
      content: JSON.stringify({ error: nativeManagedRestartRefusal }),
    };
    for (const content of [
      'timeout',
      JSON.stringify({ error: { code: 'internal' } }),
      JSON.stringify({ error: { code: 'hold' } }),
      JSON.stringify({ error: { code: 'hold', reason: 'other-owner' } }),
      JSON.stringify({ error: { ...nativeManagedRestartRefusal, secret: 'PRIVATE' } }),
    ]) {
      const rejected = await request([user, assistant, { ...result, content }]);
      assert.equal(rejected.status, 400);
      await rejected.arrayBuffer();
    }
    const otherCall = await request([user, assistant, { ...result, tool_call_id: 'unissued' }]);
    assert.equal(otherCall.status, 400);
    await otherCall.arrayBuffer();
    const otherCommand = await request([
      {
        ...user,
        content: `${nativeManagedRestartMarker} ${JSON.stringify({ ...input, commandId: 'other-command' })}`,
      },
      assistant,
      result,
    ]);
    assert.equal(otherCommand.status, 400);
    await otherCommand.arrayBuffer();
    for (const changed of [
      { expectedGeneration: 'other-generation' },
      { launchId: 'other-launch' },
      { memberId: 'other-member' },
      { rosterRevision: 'b'.repeat(64) },
      { rosterRevision: ['a'.repeat(64)] },
    ]) {
      const wrongIntent = await request([
        {
          ...user,
          content: `${nativeManagedRestartMarker} ${JSON.stringify({ ...input, ...changed })}`,
        },
        assistant,
        result,
      ]);
      assert.equal(wrongIntent.status, 400);
      await wrongIntent.arrayBuffer();
    }
    assert(!upstream.events.some((event) => event.kind === 'tool_result'));
    const accepted = await request([user, assistant, result]);
    assert.equal(accepted.status, 200);
    assert.match(await accepted.text(), /NATIVE_MANAGED_RESTART_HELD/);
    assert.deepEqual(
      upstream.events.map((event) => ({
        kind: event.kind,
        toolCallId: event.toolCallId,
        nativeCommandId: event.nativeCommandId,
        ...(event.refusal ? { refusal: event.refusal } : {}),
      })),
      [
        { kind: 'tool_call', toolCallId: call.id, nativeCommandId: input.commandId },
        {
          kind: 'tool_result',
          toolCallId: call.id,
          nativeCommandId: input.commandId,
          refusal: nativeManagedRestartRefusal,
        },
      ]
    );
    const duplicate = await request([user, assistant, result]);
    assert.equal(duplicate.status, 400);
    await duplicate.arrayBuffer();
    assert(upstream.calls.every((call) => call.inputTokens === 0 && call.outputTokens === 0));
  } finally {
    await upstream.close();
  }
});

await test('native managed restart uses the existing streaming tool-call and result protocol', async () => {
  const upstream = await startMockUpstream({
    host: '127.0.0.1',
    nativeReadOnlyToolPath: '/synthetic/README.md',
  });
  try {
    const input = {
      commandId: 'streamed-restart',
      launchId: 'launch',
      memberId: 'paid',
      rosterRevision: 'b'.repeat(64),
      expectedGeneration: 'generation',
      action: 'restart',
    };
    const user = {
      role: 'user',
      content: `${nativeManagedRestartMarker} ${JSON.stringify(input)}`,
    };
    const request = (messages: unknown[]) =>
      fetch(upstream.baseUrl + '/v1/chat/completions', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          model: 'gpt-5.1',
          messages,
          stream: true,
          tools: [
            { type: 'function', function: { name: 'mcp__team__team_member_action_prepare' } },
          ],
        }),
      });
    const response = await request([user]);
    assert.equal(response.status, 200);
    const stream = await response.text();
    const chunks = stream
      .split('\n')
      .filter((line) => line.startsWith('data: {'))
      .map((line) => JSON.parse(line.slice(6)));
    const call = chunks[0].choices[0].delta.tool_calls[0];
    assert.deepEqual(JSON.parse(call.function.arguments), input);
    assert.equal(chunks[1].choices[0].finish_reason, 'tool_calls');
    assert(stream.endsWith('data: [DONE]\n\n'));
    const result = await request([
      user,
      { role: 'assistant', tool_calls: [call] },
      {
        role: 'tool',
        tool_call_id: call.id,
        content: JSON.stringify({ error: nativeManagedRestartRefusal }),
      },
    ]);
    assert.equal(result.status, 200);
    assert.match(await result.text(), /NATIVE_MANAGED_RESTART_HELD/);
    assert.equal(upstream.events.length, 2);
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

// A failing Host anchor publishes finite identity facts before reading native activity.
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
    expectOutput(desktop, 'host-team:expected-owner', 'team-lead', secret, 'original-message'),
    /Exact Host runtime identity is required/
  );
  assert.equal(streamReads, 0);
  assert.equal(evidence.length, 1);
  const witness = evidence[0] as { stage: string; identity: { requestedTeam: boolean } };
  assert.equal(witness.stage, 'identity');
  assert.equal(witness.identity.requestedTeam, false);
  assert(!JSON.stringify(evidence).includes(secret));
});

// Historical legacy-stream diagnostics remain finite; they do not qualify canonical Host output.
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

await test('native exhaustion status follows the active delivery blocker before the current message', () => {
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
});

await test('native queued-delivery qualification outlives the in-flight relay lease', () => {
  assert.equal(getOpenCodeRuntimeDeliveryPollTimeoutMs(), 120_000);
  assert.equal(getOpenCodeRuntimeDeliveryPollTimeoutMs(null), 120_000);
  assert.equal(
    getOpenCodeRuntimeDeliveryPollTimeoutMs('current-message'),
    270_000,
    'A queued refusal must wait beyond the 4-minute in-flight relay lease'
  );
  assert.equal(getOpenCodeRuntimeDeliveryPollTimeoutMs(' blocker-message '), 270_000);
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
  assert.equal(isCompletedOpenCodeRuntimeDeliveryStatus({ ...responded, accepted: false }), false);
});

await test('poll budget bounds an unresponsive native renderer snapshot read', async () => {
  const started = Date.now();
  await assert.rejects(
    poll('unresponsive native snapshot', () => new Promise<false>(() => {}), 20),
    /Timed out: unresponsive native snapshot/
  );
  assert(
    Date.now() - started < 1_000,
    'an unresponsive renderer read must not hold the E2E indefinitely'
  );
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
  const nativeBinary = path.join(
    userData,
    'data/runtimes/opencode',
    nativeOpenCodeQualificationVersion,
    'opencode'
  );
  const manifestPath = path.join(userData, 'data/runtimes/opencode/current.json');
  await put(nativeBinary, 'TEST installed OpenCode bytes; not executable');
  const manifest = {
    schemaVersion: 1,
    version: nativeOpenCodeQualificationVersion,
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
        {
          provider: 'opencode',
          protocolRevision: nativeOpenCodeQualificationVersion,
          executable: { ...executable },
        },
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
    onSelectInstalled?: () => Promise<void> | void;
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
    version: nativeOpenCodeQualificationVersion,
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
      invalidateStatus: async (...args: unknown[]) => {
        assert.equal(args.length, 0, 'The ordinary Refresh selects the installed runtime');
        trace.push('select-installed');
        await state.onSelectInstalled?.();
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
      // Run the actual renderer closure, including the Host-aware public adapter
      // imported by invoke and the pathless status read used by pin observation.
      const key = `native-install-public-api-${randomUUID()}`;
      const globals = globalThis as unknown as Record<symbol, unknown>;
      globals[Symbol.for(key)] = api;
      const hooks = registerHooks({
        resolve(specifier, context, nextResolve) {
          if (specifier !== '/api/index.ts') return nextResolve(specifier, context);
          return {
            url: `data:text/javascript,${encodeURIComponent(`export const api = globalThis[Symbol.for(${JSON.stringify(key)})];`)}`,
            shortCircuit: true,
          };
        },
      });
      try {
        // eslint-disable-next-line sonarjs/code-eval
        const value: unknown = await runInNewContext(
          source,
          { window: { electronAPI: api } },
          { timeout: 1000, importModuleDynamically: constants.USE_MAIN_CONTEXT_DEFAULT_LOADER }
        );
        return (value === undefined ? undefined : JSON.parse(JSON.stringify(value))) as T;
      } finally {
        hooks.deregister();
        delete globals[Symbol.for(key)];
      }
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

await test('structured redaction retains ordinary Host input digests when fixture text overlaps', async () => {
  const fixture = await nativeHostPinFixture();
  try {
    const original = JSON.parse(
      await readFile(path.join(fixture.desktop.dirs.evidence, 'source-pins.json'), 'utf8')
    );
    const secrets = [
      original.host.node.archiveSha256,
      original.host.node.binarySha256,
      original.host.node.lockSha256,
      original.host.node.manifestSha256,
      original.host.host.entrySha256,
      original.host.host.packageSha256,
      original.host.host.dependencyLockSha256,
      ...Object.values(original.host.host.providerArchives),
    ] as string[];
    const written = redactNativeEvidence(original, (text) =>
      secrets.reduce((value, secret) => value.replaceAll(secret, '[SYNTHETIC_SECRET]'), text)
    );
    assert.deepEqual(written, original);
  } finally {
    await rm(fixture.root, { recursive: true, force: true });
  }
});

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
    assert.equal(observed.qualifiedVersion, nativeOpenCodeQualificationVersion);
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
      if (mismatch === 'public-version') fixture.state.runtime.version = '1.19.9';
      if (mismatch === 'template-version')
        fixture.profile.runtime.providerTemplates[0].protocolRevision = '1.19.9';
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
          JSON.stringify({ ...fixture.manifest, version: '1.19.4' })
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
