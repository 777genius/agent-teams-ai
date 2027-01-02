import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import type { StatOptions } from 'node:fs';
import fsPromises, {
  chmod,
  link,
  lstat,
  mkdir,
  mkdtemp,
  open,
  readFile,
  realpath,
  rename,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import type { FileHandle } from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { setImmediate as flush } from 'node:timers/promises';
import { managementDigest } from '../../packages/legacy-agent-host/src/management/identity.ts';
import { createNativeFixtureRoot, type DesktopFixture } from '../../scripts/e2e/gettok-native/support.mts';
import { nativeLifecycleSummary } from '../../scripts/e2e/gettok-native/nativeLifecycle.mts';
import {
  captureOriginalModelProbeReceipts,
  nativeDiagnosticEngineBinary,
  observeNativeLifecycle,
  observeOriginalHostProbeDiagnostics,
  observeOriginalModelProbeReceipts,
  observeOriginalLaunchReceipt,
  projectOriginalHostProbeEvent,
  verifyFixtureDataRoot,
} from '../../scripts/e2e/gettok-native/runtimeDiagnostic.mts';

function diagnosticProbeIdentity(commandId: string) {
  return {
    schemaVersion: 1,
    profileId: 'PRIVATE_PROFILE',
    configRevision: 'PRIVATE_REVISION',
    fingerprint: managementDigest({ commandId, fixture: 'PRIVATE_FINGERPRINT' }),
    selectionDigest: managementDigest({ commandId, fixture: 'PRIVATE_SELECTION' }),
    resourceId: managementDigest({ commandId, fixture: 'PRIVATE_RESOURCE' }),
  };
}

function diagnosticReadinessEvidence(decision: 'allow' | 'block') {
  return {
    schemaVersion: 1,
    ordinary: decision === 'allow' ? 'confirmed' : 'unconfirmed',
    coordination: 'not-applicable',
    decision,
    reasons: decision === 'allow' ? [] : ['ordinary-unconfirmed'],
    routeDigest: managementDigest('PRIVATE_ROUTE'),
    configurationDigest: managementDigest('PRIVATE_CONFIGURATION'),
    accountDigest: managementDigest('PRIVATE_ACCOUNT'),
    metadata: {
      provider: 'custom',
      tools: null,
      modelListed: null,
      contextTokens: null,
      parameterCount: null,
      configuredContextTokens: null,
      trainedContextTokens: null,
      contextSource: 'unknown',
    },
  };
}

for (const delayed of ['read', 'write']) {
  await test(`failure model probe retention bounds a delayed ${delayed} before cleanup`, async (t) => {
    t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 1000 });
    const gate = Promise.withResolvers<void>();
    const writes: { name: string; value: unknown }[] = [];
    let settled = false;
    const desktop = {
      dirs: { data: '/owned-fixture/data' },
      evidence: async (name: string, value: unknown) => {
        writes.push({ name, value });
        if (delayed === 'write') await gate.promise;
      },
    } as Parameters<typeof captureOriginalModelProbeReceipts>[0];
    const pending = captureOriginalModelProbeReceipts(desktop, async (data) => {
      assert.equal(data, desktop.dirs.data);
      if (delayed === 'read') await gate.promise;
      return {
        diagnosticOnly: true,
        correlation: 'per-record-snapshot',
        code: 'unknown' as const,
        records: [],
        unstableCount: 0,
      };
    }).then(() => {
      settled = true;
    });
    try {
      await flush();
      t.mock.timers.tick(4999);
      await flush();
      assert.equal(settled, false);
      t.mock.timers.tick(1);
      await flush();
      assert.equal(settled, true, 'Cleanup must proceed after the five-second capture budget');
      assert.equal(writes.length, delayed === 'read' ? 0 : 1);
      if (delayed === 'write') {
        assert.equal(writes[0]!.name, 'runtime-model-probes-after-failure.json');
        assert.equal((writes[0]!.value as { phase: string }).phase, 'before-desktop-stop');
      }
      gate.resolve();
      await flush();
      assert.equal(writes.length, delayed === 'read' ? 0 : 1, 'No write begins after expiry');
    } finally {
      gate.resolve();
      await pending;
    }
  });
}

for (const delayed of [
  'on time', 'receipt read', 'owner marker read', 'replacement stat',
  'on time rejection', 'receipt read rejection',
]) {
  await test(`model probe capture stops follow-up I/O after expiry: ${delayed}`, {
    skip: process.platform !== 'linux',
  }, async (t) => {
    const root = await createNativeFixtureRoot(os.tmpdir());
    const data = path.join(root, 'data');
    const directory = path.join(root, 'user-data', 'agent-backend', 'host', 'store', 'management-commands');
    const marker = path.join(root, '.gettok-native-e2e-owner');
    const secondMarker = path.join(root, '.gettok-native-runtime-diagnostic-owner');
    const ids = ['preflight-one', 'preflight-two'].sort((a, b) =>
      managementDigest(a).localeCompare(managementDigest(b))
    );
    const first = path.join(directory, managementDigest(ids[0]) + '.json');
    const gate = Promise.withResolvers<void>();
    const started = Promise.withResolvers<void>();
    const writes: string[] = [];
    const events: string[] = [];
    let blocked: FileHandle | undefined;
    let blockedAt = 0;
    let observed: ReturnType<typeof observeOriginalModelProbeReceipts> | undefined;
    let capture: Promise<void> | undefined;
    let settled = false;
    const body = (commandId: string) => ({
      ...diagnosticProbeIdentity(commandId),
      kind: 'model.probe', commandId, providerId: 'gateway-fixture', modelId: 'gpt-5.1',
      phase: 'completed', ok: true, expiresAt: 1234, resourceHeld: false,
    });
    const publish = (filename: string, commandId: string) => {
      const value = body(commandId);
      return writeFile(filename, JSON.stringify({ ...value, digest: managementDigest(value) }), { mode: 0o600 });
    };
    const block = async (file: FileHandle) => {
      blocked = file;
      blockedAt = events.length;
      started.resolve();
      await gate.promise;
    };
    try {
      await mkdir(data, { mode: 0o700 });
      await mkdir(directory, { recursive: true, mode: 0o700 });
      for (const id of ids) await publish(path.join(directory, managementDigest(id) + '.json'), id);
      if (delayed === 'owner marker read') {
        await writeFile(marker, 'not the fixture owner');
        await writeFile(secondMarker, root, { mode: 0o600 });
      }
      const inodes = new Map<number, string>();
      for (const [filename, label] of [
        [marker, 'owner'], [first, 'first'],
        [path.join(directory, managementDigest(ids[1]) + '.json'), 'second'],
        ...(delayed === 'owner marker read' ? [[secondMarker, 'second owner']] : []),
      ]) inodes.set((await lstat(filename!)).ino, label!);
      const sample = await open(first, 'r');
      const prototype: Pick<FileHandle, 'stat' | 'read'> = Object.getPrototypeOf(sample);
      await sample.close();
      const { stat, read } = prototype;
      const handles = new Map<FileHandle, string>();
      let firstStats = 0;
      t.mock.method(prototype, 'stat', async function (this: FileHandle, options?: StatOptions) {
        const result = await stat.call(this, options);
        const label = typeof result.ino === 'number' ? inodes.get(result.ino) : undefined;
        if (label) {
          handles.set(this, label);
          events.push(`stat:${label}`);
          if (label === 'first' && ++firstStats === 2 && delayed === 'replacement stat') {
            const temporary = path.join(directory, '.tmp-completed');
            await publish(temporary, ids[0]!);
            await rename(temporary, first);
            inodes.set((await lstat(first)).ino, 'first');
            await block(this);
          }
        }
        return result;
      });
      t.mock.method(prototype, 'read', async function (this: FileHandle, ...args: unknown[]) {
        const label = handles.get(this);
        events.push(`read:${label}`);
        const result = await Reflect.apply(read, this, args);
        if (
          !blocked &&
          ((label === 'first' &&
            ['on time', 'receipt read', 'on time rejection', 'receipt read rejection'].includes(delayed)) ||
            (label === 'owner' && delayed === 'owner marker read'))
        ) {
          await block(this);
          if (delayed.endsWith('rejection'))
            throw Object.assign(new Error('TEST-private-receipt-read'), { code: 'EIO' });
        }
        return result;
      });
      const pathStat = fsPromises.lstat;
      t.mock.method(fsPromises, 'lstat', (...args: Parameters<typeof pathStat>) => {
        events.push(`lstat:${String(args[0])}`);
        return Reflect.apply(pathStat, fsPromises, args);
      });
      syncBuiltinESMExports();
      t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 1000 });
      capture = captureOriginalModelProbeReceipts({
        dirs: { data } as DesktopFixture['dirs'],
        evidence: async (name) => { writes.push(name); },
      }, (ownedData, deadline, signal, elapsedDeadline) => {
        observed = observeOriginalModelProbeReceipts(ownedData, deadline, signal, elapsedDeadline);
        return observed;
      }).then(() => { settled = true; });
      await Promise.race([
        started.promise,
        capture.then(() => assert.fail('Capture settled before the delayed filesystem operation')),
      ]);
      const onTime = delayed === 'on time' || delayed === 'on time rejection';
      t.mock.timers.tick(onTime ? 4999 : 5000);
      await flush();
      assert.equal(settled, !onTime, 'Cleanup is released at the original capture deadline');
      if (!onTime) t.mock.timers.setTime(1000);
      gate.resolve();
      const result = await observed!;
      await capture;
      assert.equal(blocked?.fd, -1, 'The handle retained by the delayed operation is always closed');
      if (onTime) {
        assert.equal(result.code, delayed === 'on time' ? 'observed' : 'operation_failed');
        assert.equal(result.records.length, delayed === 'on time' ? 2 : 0);
        assert.deepEqual(writes, ['runtime-model-probes-after-failure.json']);
      } else {
        assert.deepEqual(events.slice(blockedAt), [], 'No read, retry or next owner marker starts after expiry');
        assert.equal(result.code, 'observation_deadline');
        assert.deepEqual(result.records, []);
        assert.deepEqual(writes, []);
      }
    } finally {
      gate.resolve();
      try {
        await Promise.allSettled([observed, capture]);
      } finally {
        t.mock.restoreAll();
        syncBuiltinESMExports();
        await rm(root, { recursive: true, force: true });
      }
    }
  });
}

for (const completion of ['on time', 'at deadline', 'without deadline']) {
  await test(`fixture owner verification checks the completed marker close: ${completion}`, {
    skip: process.platform !== 'linux',
  }, async (t) => {
    const root = await createNativeFixtureRoot(os.tmpdir());
    const data = path.join(root, 'data');
    let closedDescriptor: number | undefined;
    let closes = 0;
    try {
      await mkdir(data, { mode: 0o700 });
      const sample = await open(path.join(root, '.gettok-native-e2e-owner'), 'r');
      const prototype: Pick<FileHandle, 'read'> = Object.getPrototypeOf(sample);
      const read = prototype.read;
      await sample.close();
      t.mock.timers.enable({ apis: ['Date'], now: 1000 });
      t.mock.method(prototype, 'read', async function (this: FileHandle, ...args: unknown[]) {
        const result = await Reflect.apply(read, this, args);
        if (result.bytesRead !== 0) return result;
        const close = this.close;
        t.mock.method(this, 'close', async () => {
          await close.call(this);
          closedDescriptor = this.fd;
          closes++;
          t.mock.timers.tick(completion === 'on time' ? 4999 : 5000);
        });
        return result;
      });
      const verification = verifyFixtureDataRoot(
        data,
        completion === 'without deadline' ? undefined : 6000
      );
      if (completion === 'at deadline')
        await assert.rejects(verification, { message: 'observation_deadline' });
      else await verification;
      assert.equal(closes, 1, 'The original marker handle closes exactly once');
      assert.equal(closedDescriptor, -1, 'Deadline rejection does not skip marker cleanup');
    } finally {
      t.mock.restoreAll();
      await rm(root, { recursive: true, force: true });
    }
  });
}

await test('fixture marker growth cannot cause an unbounded owner read', {
  skip: process.platform !== 'linux',
}, async (t) => {
  const root = await createNativeFixtureRoot(os.tmpdir());
  const data = path.join(root, 'data');
  const marker = path.join(root, '.gettok-native-e2e-owner');
  try {
    await mkdir(data, { mode: 0o700 });
    const inode = (await lstat(marker)).ino;
    const sample = await open(marker, 'r');
    const prototype: Pick<FileHandle, 'stat' | 'read'> = Object.getPrototypeOf(sample);
    await sample.close();
    const { stat, read } = prototype;
    let selected: FileHandle | undefined;
    let bytesRead = 0;
    t.mock.method(prototype, 'stat', async function (this: FileHandle, options?: StatOptions) {
      const result = await stat.call(this, options);
      if (result.ino === inode && !selected) {
        selected = this;
        await writeFile(marker, root + 'x'.repeat(4096), { mode: 0o600 });
      }
      return result;
    });
    t.mock.method(prototype, 'read', async function (this: FileHandle, ...args: unknown[]) {
      const result = await Reflect.apply(read, this, args);
      if (this === selected) bytesRead += result.bytesRead;
      return result;
    });
    await assert.rejects(verifyFixtureDataRoot(data), { message: 'owner_unverified' });
    assert.equal(bytesRead, 4096);
    assert.equal(selected?.fd, -1);
  } finally {
    t.mock.restoreAll();
    await rm(root, { recursive: true, force: true });
  }
});

for (const late of [false, true]) {
  await test(`fixture-root realpath rejection preserves the original deadline: ${late}`, async (t) => {
    const root = await createNativeFixtureRoot(os.tmpdir());
    let reads = 0;
    try {
      const missing = path.join(root, 'data');
      t.mock.method(Date, 'now', () => (++reads === 1 || !late ? 1000 : 6000));
      await assert.rejects(verifyFixtureDataRoot(missing, 6000),
        late ? { message: 'observation_deadline' } : { code: 'ENOENT' });
    } finally {
      t.mock.restoreAll();
      await rm(root, { recursive: true, force: true });
    }
  });
}

await test('native fixture ownership uses the canonical root for ordinary and aliased temp directories', async () => {
  const temporary = await realpath(await mkdtemp(path.join(os.tmpdir(), 'gettok-canonical-root-')));
  try {
    const target = path.join(temporary, 'actual');
    const alias = path.join(temporary, 'alias');
    await mkdir(target);
    await symlink(target, alias, process.platform === 'win32' ? 'junction' : 'dir');
    for (const location of [target, alias]) {
      const root = await createNativeFixtureRoot(location);
      assert.equal(root, await realpath(root));
      assert.equal(path.dirname(root), target);
      assert.equal(await readFile(path.join(root, '.gettok-native-e2e-owner'), 'utf8'), root);
    }
  } finally {
    await rm(temporary, { recursive: true, force: true });
  }
});

await test('runtime diagnostic accepts only hash-qualified original or exact staged OpenCode', async () => {
  const root = await realpath(await mkdtemp(path.join(os.tmpdir(), 'gettok-engine-pin-')));
  try {
    const original = path.join(root, 'gettok-native-desktop-fixture');
    const local = path.join(original, 'opencode');
    const staged = path.join(
      root,
      'native-gettok-opencode/node_modules/opencode-linux-x64/bin/opencode'
    );
    const unrelated = path.join(root, 'gettok-native-desktop-fixture-other/opencode');
    const contents = 'synthetic engine';
    const hash = createHash('sha256').update(contents).digest('hex');
    for (const binary of [local, staged, unrelated]) {
      await mkdir(path.dirname(binary), { recursive: true });
      await writeFile(binary, contents);
    }
    assert.equal(await nativeDiagnosticEngineBinary(root, original, local, hash), local);
    assert.equal(await nativeDiagnosticEngineBinary(root, original, staged, hash), staged);
    await assert.rejects(
      nativeDiagnosticEngineBinary(root, original, staged, 'incorrect'),
      /binary_mismatch/
    );
    await assert.rejects(
      nativeDiagnosticEngineBinary(root, original, unrelated, hash),
      /binary_mismatch/
    );
    await rm(staged);
    await symlink(unrelated, staged);
    await assert.rejects(
      nativeDiagnosticEngineBinary(root, original, staged, hash),
      /binary_mismatch/
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

/**
 * gettokNativeLifecycle.test.mts verifies finite native lifecycle evidence and
 * owned fixture reads. Synthetic private sentinels must never cross the summary
 * boundary, and malformed or unrelated filesystem entries must remain unavailable
 * to the evidence collector.
 */
const stamp = '2026-12-06T13:45:11.255Z';
const line = (message: string, extra = '', run = 'private-run') =>
  `timestamp=${stamp} level=INFO run=${run} message=${JSON.stringify(message)} ${extra}`.trim();

// Native SDK errors include private headers and request contents. Diagnostics
// must preserve only the finite failure class and numeric request measurements.
await test('native error facts omit credentials, URLs, messages and request payloads', () => {
  const secret = 'PRIVATE_NATIVE_ERROR_SENTINEL';
  const request = {
    model: secret,
    messages: [{ role: 'user', content: secret }],
    max_completion_tokens: 32000,
    tools: [{ type: 'function', function: { name: secret } }],
  };
  const error = {
    error: {
      name: 'AI_APICallError',
      statusCode: 400,
      url: `http://127.0.0.1/private?token=${secret}`,
      requestBodyValues: request,
      responseBody: JSON.stringify({
        error: { code: 'NATIVE_REQUEST_UNSUPPORTED', message: secret },
      }),
      headers: { authorization: `Bearer ${secret}` },
    },
  };
  const source = line(
    'stream error',
    `error=${JSON.stringify(JSON.stringify(error))} stack=${JSON.stringify('AI_APICallError: ' + secret)}`
  ).replace('level=INFO', 'level=ERROR');
  const event = nativeLifecycleSummary(source).events[0];
  assert.equal(event.errorClass, 'AI_APICallError');
  assert.equal(event.httpStatus, 400);
  assert.equal(event.admissionCode, 'NATIVE_REQUEST_UNSUPPORTED');
  assert.equal(event.requestValuesBytes, Buffer.byteLength(JSON.stringify(request)));
  assert.equal(event.maxCompletionTokens, 32000);
  assert.equal(event.maxTokens, null);
  assert.equal(event.toolCount, 1);
  const serialized = JSON.stringify(event);
  for (const privateValue of [secret, '127.0.0.1', 'Bearer', 'authorization', 'responseBody'])
    assert(!serialized.includes(privateValue));
  const unknown = nativeLifecycleSummary(
    line('stream error', `error=${JSON.stringify(secret + ' statusCode=999')}`).replace(
      'level=INFO',
      'level=ERROR'
    )
  ).events[0];
  assert.equal(unknown.errorClass, null);
  assert.equal(unknown.httpStatus, null);
  assert.equal(unknown.admissionCode, null);
  assert.equal(unknown.requestValuesBytes, null);
});

await test('native and ordinary subscription refusal codes remain finite diagnostic facts', () => {
  const privateValue = 'PRIVATE_NATIVE_REFUSAL_SENTINEL';
  for (const [code, expected] of [
    ['native_subscription_allowance_exhausted', 'native_subscription_allowance_exhausted'],
    ['USAGE_LIMIT_EXCEEDED', 'USAGE_LIMIT_EXCEEDED'],
    [privateValue, null],
  ] as const) {
    const error = {
      name: 'AI_APICallError',
      statusCode: 402,
      responseBody: JSON.stringify({ error: { code, message: privateValue } }),
    };
    const source = line('stream error', `error=${JSON.stringify(JSON.stringify(error))}`).replace(
      'level=INFO',
      'level=ERROR'
    );
    const event = nativeLifecycleSummary(source).events[0];
    assert.equal(event.errorClass, 'AI_APICallError');
    assert.equal(event.httpStatus, 402);
    assert.equal(event.admissionCode, expected);
    assert(!JSON.stringify(event).includes(privateValue));
  }
});

await test('native allowance exhaustion keeps its fixed GetTok code', () => {
  const error = {
    error: {
      name: 'AI_APICallError',
      statusCode: 402,
      responseBody: JSON.stringify({
        error: {
          code: 'native_subscription_allowance_exhausted',
          message: 'PRIVATE_NATIVE_SENTINEL',
        },
      }),
    },
  };
  const event = nativeLifecycleSummary(
    line('stream error', `error=${JSON.stringify(JSON.stringify(error))}`).replace(
      'level=INFO',
      'level=ERROR'
    )
  ).events[0];
  assert.equal(event.httpStatus, 402);
  assert.equal(event.admissionCode, 'native_subscription_allowance_exhausted');
  assert(!JSON.stringify(event).includes('PRIVATE_NATIVE_SENTINEL'));
});

// Structured fields expose bounded facts; flattened wrappers expose only a fixed leading class.
// These cases ensure free-form messages, request payloads and later labels never enter diagnostic evidence.
await test('structured and flattened native errors retain only fixed diagnostic facts', () => {
  const secret = 'PRIVATE_FLATTENED_NATIVE_SENTINEL';
  const structured = {
    name: 'AI_APICallError',
    statusCode: 503,
    responseBody: JSON.stringify({
      error: { code: 'NATIVE_REQUEST_UNSUPPORTED', message: secret },
    }),
  };
  const nested = nativeLifecycleSummary(
    line('stream error', `error.error=${JSON.stringify(JSON.stringify(structured))}`).replace(
      'level=INFO',
      'level=ERROR'
    )
  ).events[0];
  assert.equal(nested.errorClass, 'AI_APICallError');
  assert.equal(nested.httpStatus, 503);
  assert.equal(nested.admissionCode, 'NATIVE_REQUEST_UNSUPPORTED');
  assert(!JSON.stringify(nested).includes(secret));

  const flattened = nativeLifecycleSummary(
    line(
      'stream error',
      `error.error=${JSON.stringify('AI_APICallError: Bad Request ' + secret)}`
    ).replace('level=INFO', 'level=ERROR')
  ).events[0];
  assert.equal(flattened.errorClass, 'AI_APICallError');
  assert.equal(flattened.httpStatus, null);
  assert.equal(flattened.admissionCode, null);
  assert(!JSON.stringify(flattened).includes(secret));

  const informational = nativeLifecycleSummary(
    line('stream error', `error.error=${JSON.stringify('AI_APICallError: Bad Request ' + secret)}`)
  ).events[0];
  assert.equal(informational.level, 'INFO');
  assert.equal(informational.errorClass, null);
  assert(!JSON.stringify(informational).includes(secret));

  const stackOnly = nativeLifecycleSummary(
    line(
      'stream error',
      `error=${JSON.stringify('Bad Request ' + secret)} stack=${JSON.stringify('AI_APICallError: ' + secret)}`
    ).replace('level=INFO', 'level=ERROR')
  ).events[0];
  assert.equal(stackOnly.errorClass, 'AI_APICallError');
  assert.equal(stackOnly.httpStatus, null);
  assert.equal(stackOnly.admissionCode, null);
  assert(!JSON.stringify(stackOnly).includes(secret));

  const spoofed = nativeLifecycleSummary(
    line(
      'stream error',
      `error.error=${JSON.stringify('Bad Request AI_APICallError: ' + secret)}`
    ).replace('level=INFO', 'level=ERROR')
  ).events[0];
  assert.equal(spoofed.errorClass, null);
  assert(!JSON.stringify(spoofed).includes(secret));
});

// Conflicting free-form messages must never override structured SDK error fields.
// This case ties status, admission code, request size and token limits to the parsed error record.
await test('structured error facts ignore conflicting message and request text', () => {
  const secret = 'PRIVATE_CONFLICTING_ERROR_SENTINEL';
  const request = {
    model: secret,
    messages: [
      {
        role: 'user',
        content: 'AI_APICallError NATIVE_CONNECTION_REQUIRED HTTP 200',
      },
    ],
    max_completion_tokens: 32000,
  };
  const error = {
    error: {
      name: 'TypeError',
      message: 'HTTP 200 AI_APICallError NATIVE_CONNECTION_REQUIRED',
      statusCode: 400,
      requestBodyValues: request,
      responseBody: JSON.stringify({
        error: {
          code: 'NATIVE_REQUEST_UNSUPPORTED',
          message: 'AI_APICallError NATIVE_CONNECTION_REQUIRED HTTP 200',
        },
      }),
    },
  };
  const source = line(
    'stream error',
    `error=${JSON.stringify(JSON.stringify(error))} stack=${JSON.stringify('AI_APICallError statusCode=200 NATIVE_CONNECTION_REQUIRED ' + secret)}`
  ).replace('level=INFO', 'level=ERROR');
  const event = nativeLifecycleSummary(source).events[0];
  assert.equal(event.errorClass, 'TypeError');
  assert.equal(event.httpStatus, 400);
  assert.equal(event.admissionCode, 'NATIVE_REQUEST_UNSUPPORTED');
  assert.equal(event.maxCompletionTokens, 32000);
  assert.equal(event.requestValuesBytes, Buffer.byteLength(JSON.stringify(request)));
  const serialized = JSON.stringify(event);
  for (const privateValue of [secret, 'HTTP 200', 'NATIVE_CONNECTION_REQUIRED'])
    assert(!serialized.includes(privateValue));
});

await test('logfmt lifecycle projects milestones and ordinals without private data', () => {
  const secret = 'PRIVATE_PATH_CREDENTIAL_PROMPT_SENTINEL';
  const source = [
    line('creating instance', `directory=${JSON.stringify('/tmp/' + secret)}`),
    line('created', `id=ses_PrivateA time.created=1796564711255 title=${secret}`),
    line('loop', 'session.id=ses_PrivateA step=0'),
    line('process', 'session.id=ses_PrivateA messageID=msg_PrivateA'),
    line('stream', `session.id=ses_PrivateA providerID=${secret} modelID=${secret}`),
    line('llm runtime selected', `llm.runtime=ai-sdk llm.provider=${secret}`),
    line('cancel', `session.id=ses_PrivateA error=${JSON.stringify('secret \\" ' + secret)}`),
    line(
      'process',
      `session.id=ses_PrivateB messageID=msg_PrivateB stack=${secret}`,
      'other-run'
    ).replace('level=INFO', 'level=ERROR'),
  ].join('\n');
  const summary = nativeLifecycleSummary(source);
  assert.deepEqual(
    summary.events.map((event) => event.event),
    [
      'instance_create',
      'session_created_observed',
      'session_loop',
      'session_process',
      'llm_stream_start',
      'llm_runtime_selected',
      'session_cancel_requested',
      'session_process_error',
    ]
  );
  assert.equal(summary.events[2].session, 1);
  assert.equal(summary.events[2].step, 0);
  assert.equal(summary.events[5].runtime, 'ai-sdk');
  assert.equal(summary.events[7].run, 2);
  assert.equal(summary.events[7].session, 2);
  assert.equal(summary.events[7].level, 'ERROR');
  assert.equal(summary.completionProven, false);
  assert.equal(summary.truncated, false);
  assert.equal(summary.ignoredLines, 0);
  for (const value of [secret, 'ses_PrivateA', 'private-run', 'msg_PrivateB', 'other-run'])
    assert(!JSON.stringify(summary).includes(value));
});
await test('unknown labels, ambiguous events and malformed logfmt are discarded', () => {
  const valid = line('creating instance');
  const source = [
    line('PRIVATE_UNKNOWN_LABEL'),
    line('process'),
    line('created', 'id=not-a-session time.created=1796564711255'),
    line('cancel'),
    valid + ' message=cancel',
    valid + ' extra="unterminated',
    valid + ' extra="bad\\q"',
    valid.replace(stamp, '2026-02-31T13:45:11.255Z'),
    valid.replace('level=INFO', 'level=PRIVATE_LEVEL'),
    valid + ' extra=' + 'x'.repeat(16_384),
    valid.replace('message=', 'message="bad"tail='),
  ].join('\n');
  const summary = nativeLifecycleSummary(source);
  assert.equal(summary.events.length, 0);
  assert.equal(summary.ignoredLines, 11);
  assert(!JSON.stringify(summary).includes('PRIVATE'));
});
await test('lifecycle evidence bounds events, input, ordinals and fields', () => {
  const many = nativeLifecycleSummary(
    Array.from({ length: 300 }, (_, i) =>
      line('llm runtime selected', 'llm.runtime=PRIVATE_RUNTIME', 'run' + i)
    ).join('\n')
  );
  assert.equal(many.events.length, 256);
  // The bounded window retains the latest events, while ordinals remain bounded
  // and stable across the whole scanned tail.
  assert.equal(many.events[0].run, 45);
  assert.equal(many.events[19].run, 64);
  assert.equal(many.events[20].run, null);
  assert(many.events.every((event) => event.runtime === null));
  assert.equal(many.truncated, true);
  const lateError = nativeLifecycleSummary(
    [
      ...Array.from({ length: 300 }, () => line('creating instance')),
      line('process', 'session.id=ses_A messageID=msg_A').replace('level=INFO', 'level=ERROR'),
    ].join('\n')
  );
  assert.equal(lateError.events.length, 256);
  assert.equal(lateError.events.at(-1)?.event, 'session_process_error');
  assert.equal(lateError.truncated, true);
  assert.equal(nativeLifecycleSummary('x'.repeat(600_000)).truncated, true);
  assert.equal(nativeLifecycleSummary('\n'.repeat(5000)).truncated, true);
  const loop = nativeLifecycleSummary(line('loop', 'session.id=ses_A step=9999999999999999'));
  assert.equal(loop.events[0].step, null);
});

await test(
  'lifecycle reads require exact fixture ownership and reject links outside it',
  {
    skip: process.platform !== 'linux',
  },
  async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'native-lifecycle-owner-'));
    const data = path.join(root, 'data');
    const logDirectory = path.join(
      data,
      'opencode',
      'profiles',
      'scope-owned',
      'data',
      'opencode',
      'log'
    );
    try {
      await mkdir(logDirectory, { recursive: true, mode: 0o700 });
      const filename = path.join(logDirectory, 'opencode.log');
      const privateValue = 'PRIVATE_FILE_BODY_SENTINEL';
      await writeFile(filename, line('creating instance', `path=${privateValue}`) + '\n');
      assert.equal((await observeNativeLifecycle(data)).code, 'owner_unverified');
      await writeFile(path.join(root, '.gettok-native-e2e-owner'), root, { mode: 0o600 });
      const observed = await observeNativeLifecycle(data);
      assert.equal(observed.code, 'observed');
      assert.equal(observed.profiles.length, 1);
      assert.equal(observed.profiles[0].summary.events[0].event, 'instance_create');
      assert(!JSON.stringify(observed).includes(privateValue));
      assert(!JSON.stringify(observed).includes(root));
      const outside = path.join(root, 'outside.log');
      await writeFile(outside, line('creating instance') + '\n');
      await rm(filename);
      await symlink(outside, filename);
      assert.equal((await observeNativeLifecycle(data)).code, 'receipt_invalid');
      await rm(filename);
      execFileSync('mkfifo', ['-m', '600', filename], { timeout: 1000 });
      const started = Date.now();
      assert.equal((await observeNativeLifecycle(data)).code, 'receipt_invalid');
      assert(Date.now() - started < 2000, 'A special file must not defer owned cleanup');
      await rm(filename);
      await writeFile(
        filename,
        privateValue.repeat(30_000) + '\n' + line('creating instance') + '\n'
      );
      const bounded = await observeNativeLifecycle(data);
      assert.equal(bounded.code, 'observed');
      assert.equal(bounded.profiles[0].bytesRead, 524_288);
      assert.equal(bounded.profiles[0].sourceTruncated, true);
      assert.equal(bounded.profiles[0].summary.events.length, 1);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  }
);

const probeIdentity = { profileHash: 'a'.repeat(64), commandHash: 'b'.repeat(64), probeDigest: 'c'.repeat(64), hostPid: 42 };
const probeRecord = (fields: Record<string, unknown>, close = false) => ({
  v: 1, process: 'main', level: 'diagnostic',
  namespace: close ? 'Host:OpenCodeProbeClose' : 'Host:OpenCodeProbe',
  message: (close ? 'OpenCode probe close failure ' : 'OpenCode probe phase ') + JSON.stringify({ ...probeIdentity, ...fields }),
});
const probeFields = { phase: 'native-ready', sequence: 5, elapsedMs: 17 };
const probeCloseFields = { runState: 'threw', outcome: 'unknown', errorClass: 'held', stage: 'driver-close', reason: 'threw', runErrorCode: 'ECONNRESET', runCauseCode: null };
const metadataFields = {
  phase: 'config-deadline',
  code: 'ECONNREFUSED',
  status: null,
  source: 'OpenCodeManagementHost',
  line: 266,
  column: 17,
};
const metadataRecord = (fields: Record<string, unknown> = {}) => ({
  v: 1,
  process: 'main',
  level: 'diagnostic',
  namespace: 'Host:OpenCodeMetadata',
  message:
    'OpenCode metadata stage ' +
    JSON.stringify({
      profileHash: 'a'.repeat(64),
      mode: 'directory',
      providerHash: null,
      hostPid: 42,
      stage: 'native-failed',
      ...metadataFields,
      ...fields,
    }),
});

await test('original V1 metadata retains only the Main native-failed contract', () => {
  const providerFields = {
    phase: 'catalog-action',
    code: 'http_failure',
    status: 503,
    source: 'readOpenCodeCatalog',
    line: 0,
    column: 9_999_999,
  };
  const unknownFields = {
    phase: 'admission',
    code: null,
    status: null,
    source: null,
    line: null,
    column: null,
  };
  const rows = [
    metadataRecord(),
    metadataRecord({ mode: 'provider', providerHash: 'b'.repeat(64), ...providerFields }),
    metadataRecord(unknownFields),
  ];
  assert.deepEqual(rows.map(projectOriginalHostProbeEvent), [
    { kind: 'native-failed', ...metadataFields },
    { kind: 'native-failed', ...providerFields },
    { kind: 'native-failed', ...unknownFields },
  ]);
  const privateValue = 'PRIVATE_METADATA_SECRET_URL_AND_ERROR';
  const retained = projectOriginalHostProbeEvent({
    ...rows[0],
    path: privateValue,
    error: privateValue,
  });
  assert.deepEqual(retained, { kind: 'native-failed', ...metadataFields });
  assert(!JSON.stringify(retained).includes(privateValue));
  assert(!JSON.stringify(retained).includes('Hash'));
  assert(!JSON.stringify(retained).includes('hostPid'));
  for (const fields of [
    { stage: 'read-failed' },
    { stage: 'ready' },
    { phase: privateValue },
    { code: privateValue },
    { profileHash: privateValue },
    { mode: privateValue },
    { providerHash: 'b'.repeat(64) },
    { mode: 'provider' },
    { mode: 'provider', providerHash: privateValue },
    { hostPid: 1 },
    { hostPid: 2.5 },
    { hostPid: Number.MAX_SAFE_INTEGER + 1 },
    { status: 99 },
    { status: 600 },
    { status: 402.5 },
    { status: '402' },
    { source: privateValue },
    { source: null },
    { line: null },
    { column: null },
    { source: null, line: null },
    { line: -1 },
    { column: 10_000_000 },
    { line: 1.5 },
    { phase: ['admission'] },
    { code: ['held'] },
    { message: privateValue },
    { apiKey: privateValue },
    { responseBody: privateValue },
    { url: privateValue },
    { phase: undefined },
    { line: undefined },
  ])
    assert.equal(projectOriginalHostProbeEvent(metadataRecord(fields)), undefined);
  for (const outer of [
    { v: 2 },
    { process: 'renderer' },
    { level: 'error' },
    { namespace: 'Host:OpenCodeProbe' },
    { message: 'OpenCode metadata stage {' },
    { message: 'OpenCode metadata stage []' },
    { message: 'OpenCode metadata stage null' },
    { message: 'unrecognized ' + privateValue },
    { message: 'OpenCode metadata stage ' + privateValue.repeat(1000) },
  ])
    assert.equal(projectOriginalHostProbeEvent({ ...rows[0], ...outer }), undefined);
});

await test(
  'original V1 metadata failure reaches the existing bounded Host log observer',
  { skip: process.platform !== 'linux' },
  async () => {
    const root = await createNativeFixtureRoot(os.tmpdir());
    const data = path.join(root, 'data'),
      logs = path.join(root, 'user-data', 'logs');
    try {
      await mkdir(data, { mode: 0o700 });
      await mkdir(logs, { recursive: true, mode: 0o700 });
      await writeFile(
        path.join(logs, 'app-errors.1.ndjson'),
        JSON.stringify(probeRecord(probeFields)) + '\n'
      );
      await writeFile(
        path.join(logs, 'app-errors.ndjson'),
        [
          JSON.stringify(metadataRecord()),
          JSON.stringify(metadataRecord({ message: 'PRIVATE_METADATA_SECRET_URL_AND_ERROR' })),
          JSON.stringify(metadataRecord({ code: 'PRIVATE_METADATA_SECRET_URL_AND_ERROR' })),
          JSON.stringify(metadataRecord({ phase: 'catalog-action' })),
        ].join('\n')
      ); // The final metadata row is incomplete and cannot be retained.
      const observed = await observeOriginalHostProbeDiagnostics(data);
      assert.equal(observed.code, 'observed');
      assert.equal(observed.diagnosticOnly, true);
      assert.equal(observed.correlation, 'file-order-only');
      assert.deepEqual(
        observed.files.map((file) => file.state),
        ['read', 'read']
      );
      assert.deepEqual(observed.events, [
        { kind: 'probe', ...probeFields },
        { kind: 'native-failed', ...metadataFields },
      ]);
      assert.equal(observed.sourceTruncated, true);
      assert.equal(observed.eventsTruncated, false);
      assert(observed.events.every((event) => Buffer.byteLength(JSON.stringify(event)) <= 512));
      assert(Buffer.byteLength(JSON.stringify(observed)) <= 32_768);
      assert(!JSON.stringify(observed).includes('PRIVATE'));
      assert(!JSON.stringify(observed).includes(root));
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  }
);
await test('original Host probe retention accepts only Main decoder shapes and omits private fields', () => {
  const rows = [
    probeRecord(probeFields),
    probeRecord({ phase: 'identity-currentness-summary', sequence: 1, elapsedMs: 30, currentCalls: 2, currentElapsedMs: 27 }),
    probeRecord({ phase: 'first-submit-returned', sequence: 72, elapsedMs: 100, submitStatus: 'refused', submitCode: 'provider-failure', submitDelivery: 'known-not-sent' }),
    probeRecord({ phase: 'catalog-repeat', sequence: 60, elapsedMs: 80, catalogProviderPresent: true, catalogModelPresent: false }),
    probeRecord(probeCloseFields, true),
  ];
  assert.deepEqual(rows.map(projectOriginalHostProbeEvent), [
    { kind: 'probe', ...probeFields },
    { kind: 'probe', phase: 'identity-currentness-summary', sequence: 1, elapsedMs: 30, currentCalls: 2, currentElapsedMs: 27 },
    { kind: 'probe', phase: 'first-submit-returned', sequence: 72, elapsedMs: 100, submitStatus: 'refused', submitCode: 'provider-failure', submitDelivery: 'known-not-sent' },
    { kind: 'probe', phase: 'catalog-repeat', sequence: 60, elapsedMs: 80, catalogProviderPresent: true, catalogModelPresent: false },
    { kind: 'close', ...probeCloseFields },
  ]);
  const privateValue = 'PRIVATE_HOST_PROBE_SENTINEL';
  const retained = projectOriginalHostProbeEvent({ ...rows[0], path: privateValue, config: { apiKey: privateValue } });
  assert.deepEqual(retained, { kind: 'probe', ...probeFields });
  assert(!JSON.stringify(retained).includes(privateValue));
  for (const fields of [
    { phase: privateValue }, { sequence: 0 }, { sequence: 76 }, { sequence: 1.5 },
    { elapsedMs: -1 }, { elapsedMs: 3_600_001 }, { profileHash: privateValue }, { hostPid: 1 },
    { path: privateValue }, { phase: 'identity-currentness-summary' }, { currentCalls: 1, currentElapsedMs: 1 },
    { phase: 'identity-currentness-summary', currentCalls: 1_000_001, currentElapsedMs: 1 },
    { phase: 'identity-currentness-summary', currentCalls: 1, currentElapsedMs: 3_600_001 },
    { phase: 'catalog-repeat', catalogProviderPresent: true, catalogModelPresent: true },
    { catalogProviderPresent: false, catalogModelPresent: false },
  ]) assert.equal(projectOriginalHostProbeEvent(probeRecord({ ...probeFields, ...fields })), undefined);
  for (const fields of [
    { submitStatus: ['refused'] }, { submitDelivery: ['unobserved'] }, { submitCode: privateValue },
    { submitStatus: 'ok' }, { submitDelivery: privateValue },
  ]) assert.equal(projectOriginalHostProbeEvent(probeRecord({ phase: 'first-submit-returned', sequence: 1, elapsedMs: 1, submitStatus: 'refused', submitCode: 'provider-failure', submitDelivery: 'known-not-sent', ...fields })), undefined);
  for (const fields of [
    { runState: privateValue }, { outcome: privateValue }, { errorClass: privateValue },
    { stage: privateValue }, { reason: privateValue }, { runErrorCode: privateValue },
    { runCauseCode: privateValue }, { runErrorCode: undefined }, { runState: 'false' }, { message: privateValue },
  ]) assert.equal(projectOriginalHostProbeEvent(probeRecord({ ...probeCloseFields, ...fields }, true)), undefined);
  for (const outer of [
    { v: 2 }, { process: 'renderer' }, { level: 'error' }, { namespace: 'Host:Other' },
    { message: 'not the Main framing' }, { message: 'OpenCode probe phase {' },
  ]) assert.equal(projectOriginalHostProbeEvent({ ...rows[0], ...outer }), undefined);
  assert(!JSON.stringify(rows.map(projectOriginalHostProbeEvent)).includes('Hash'));
  assert(!JSON.stringify(rows.map(projectOriginalHostProbeEvent)).includes('hostPid'));
});

await test('original Host probe retained enums remain aligned with the Main decoder', async () => {
  const decoder = await readFile(new URL('../../src/features/agent-backend/main/infrastructure/decodeClaudeCloseDiagnostics.ts', import.meta.url), 'utf8') +
    await readFile(new URL('../../src/features/agent-backend/main/infrastructure/openCodeProbePhases.ts', import.meta.url), 'utf8');
  const collector = await readFile(new URL('../../scripts/e2e/gettok-native/runtimeDiagnostic.mts', import.meta.url), 'utf8');
  const values = (source: string, name: string) => {
    const match = new RegExp(String.raw`const ${name} = new Set\(\[([\s\S]*?)\]\);`).exec(source);
    assert.ok(match, name);
    return [...match[1].matchAll(/'([^']+)'/g)].map((value) => value[1]);
  };
  for (const name of [
    'nativeFailurePhases',
    'nativeFailureCodes',
    'probePhases',
    'currentnessPhases',
    'submitFailureCodes',
    'probeCloseRunStates',
    'probeCloseOutcomes',
    'probeCloseErrorClasses',
    'probeCloseStages',
    'probeCloseReasons',
    'probeCloseCodes',
  ]) {
    assert.deepEqual(
      values(collector, 'host' + name.charAt(0).toUpperCase() + name.slice(1)),
      values(decoder, name)
    );
  }
});

await test('original Host probe reads retain the last bounded complete rows from the two owned logs', { skip: process.platform !== 'linux' }, async () => {
  const root = await createNativeFixtureRoot(os.tmpdir());
  const data = path.join(root, 'data'), logs = path.join(root, 'user-data', 'logs');
  const current = path.join(logs, 'app-errors.ndjson'), rotated = path.join(logs, 'app-errors.1.ndjson');
  try {
    await mkdir(data, { mode: 0o700 });
    await mkdir(logs, { recursive: true, mode: 0o700 });
    const missing = await observeOriginalHostProbeDiagnostics(data);
    assert.equal(missing.code, 'unknown');
    assert.deepEqual(missing.files.map((file) => file.state), ['missing', 'missing']);
    await writeFile(rotated, JSON.stringify(probeRecord({ ...probeFields, elapsedMs: 1 })) + '\n');
    await writeFile(current, [
      ...Array.from({ length: 64 }, (_, index) => JSON.stringify(probeRecord({ ...probeFields, elapsedMs: index + 2 }))),
      JSON.stringify({ ...probeRecord(probeFields), private: 'PRIVATE_HOST_PROBE_SENTINEL'.repeat(1000) }),
      '{malformed}', JSON.stringify(probeRecord(probeCloseFields, true)),
    ].join('\n')); // The final close row is incomplete and must never be retained.
    const observed = await observeOriginalHostProbeDiagnostics(data);
    assert.equal(observed.code, 'observed');
    assert.deepEqual(observed.files.map((file) => file.state), ['read', 'read']);
    assert.equal(observed.events.length, 64);
    assert.equal(observed.events[0].elapsedMs, 2);
    assert.equal(observed.events.at(-1)?.elapsedMs, 65);
    assert.equal(observed.eventsTruncated, true);
    assert.equal(observed.sourceTruncated, true);
    assert(observed.events.every((event) => Buffer.byteLength(JSON.stringify(event)) <= 512));
    assert(Buffer.byteLength(JSON.stringify(observed)) <= 32_768);
    assert(!JSON.stringify(observed).includes('PRIVATE'));
    assert(!JSON.stringify(observed).includes(root));
    await writeFile(current, 'x'.repeat(2 * 1024 * 1024 + 1));
    const bounded = await observeOriginalHostProbeDiagnostics(data);
    assert.equal(bounded.code, 'observed');
    assert.equal(bounded.events.length, 1);
    assert.equal(bounded.files[1].state, 'refused');
    assert.equal(bounded.files[1].bytesRead, 0);
    assert.equal(bounded.sourceTruncated, true);
  } finally { await rm(root, { recursive: true, force: true }); }
});

await test('Host log completeness distinguishes optional rotation from dropped or unreadable rows', { skip: process.platform !== 'linux' }, async (t) => {
  const root = await createNativeFixtureRoot(os.tmpdir());
  const data = path.join(root, 'data'), logs = path.join(root, 'user-data', 'logs');
  const current = path.join(logs, 'app-errors.ndjson'), rotated = path.join(logs, 'app-errors.1.ndjson');
  const row = JSON.stringify(probeRecord(probeFields)) + '\n';
  const drop = { v: 1, process: 'main', level: 'warn', namespace: 'PersistentAppLog',
    message: 'Dropped 17 log entries because the write queue was full' };
  try {
    await mkdir(data, { mode: 0o700 });
    await mkdir(logs, { recursive: true, mode: 0o700 });
    await writeFile(current, row);
    const complete = await observeOriginalHostProbeDiagnostics(data);
    assert.equal(complete.code, 'observed');
    assert.deepEqual(complete.files.map(file => file.state), ['missing', 'read']);
    assert.equal(complete.sourceTruncated, false);
    for (const invalid of [{ ...drop, process: 'renderer' }, { ...drop, namespace: 'Other' },
      { ...drop, level: 'info' }, { ...drop, message: 'Dropped 0 log entries because the write queue was full' }]) {
      await writeFile(current, row + JSON.stringify(invalid) + '\n');
      assert.equal((await observeOriginalHostProbeDiagnostics(data)).sourceTruncated, false);
    }
    await writeFile(current, row + JSON.stringify(drop) + '\n');
    const dropped = await observeOriginalHostProbeDiagnostics(data);
    assert.equal(dropped.code, 'observed');
    assert.equal(dropped.sourceTruncated, true);
    assert.deepEqual(dropped.events, complete.events);
    assert(!JSON.stringify(dropped).includes(drop.message));
    await writeFile(rotated, row);
    await writeFile(current, row);
    const inode = (await lstat(current)).ino;
    const sample = await open(current, 'r');
    const prototype: Pick<FileHandle, 'read'> = Object.getPrototypeOf(sample);
    await sample.close();
    const read = prototype.read;
    t.mock.method(prototype, 'read', async function (this: FileHandle, ...args: unknown[]) {
      if ((await this.stat()).ino === inode)
        throw Object.assign(new Error('PRIVATE_LOG_READ_ERROR'), { code: 'EIO' });
      return Reflect.apply(read, this, args);
    });
    const incomplete = await observeOriginalHostProbeDiagnostics(data);
    assert.equal(incomplete.code, 'observed');
    assert.equal(incomplete.sourceTruncated, true);
    assert.deepEqual(incomplete.files.map(file => file.state), ['read', 'unavailable']);
    assert.deepEqual(incomplete.events, complete.events);
    assert(!JSON.stringify(incomplete).includes('PRIVATE'));
  } finally {
    t.mock.restoreAll();
    await rm(root, { recursive: true, force: true });
  }
});

await test('original Host probe reads refuse unowned roots and unsafe fixed log paths', { skip: process.platform !== 'linux' }, async () => {
  const root = await createNativeFixtureRoot(os.tmpdir());
  const data = path.join(root, 'data'), logs = path.join(root, 'user-data', 'logs');
  const current = path.join(logs, 'app-errors.ndjson'), marker = path.join(root, '.gettok-native-e2e-owner');
  const outside = path.join(root, 'outside.ndjson');
  try {
    await mkdir(data, { mode: 0o700 });
    await mkdir(logs, { recursive: true, mode: 0o700 });
    await writeFile(outside, JSON.stringify(probeRecord(probeFields)) + '\n');
    await rm(marker);
    assert.equal((await observeOriginalHostProbeDiagnostics(data)).code, 'owner_unverified');
    await writeFile(marker, root, { mode: 0o600 });
    for (const create of [() => symlink(outside, current), () => link(outside, current), () => mkdir(current)]) {
      await create();
      const observed = await observeOriginalHostProbeDiagnostics(data);
      assert.equal(observed.code, 'unknown');
      assert.equal(observed.files[1].state, 'refused');
      assert.deepEqual(observed.events, []);
      await rm(current, { recursive: true });
    }
    execFileSync('mkfifo', ['-m', '600', current], { timeout: 1000 });
    assert.equal((await observeOriginalHostProbeDiagnostics(data)).files[1].state, 'refused');
    await rm(current);
    await rm(logs, { recursive: true });
    const aliased = path.join(root, 'aliased-logs');
    await mkdir(aliased);
    await writeFile(path.join(aliased, 'app-errors.ndjson'), JSON.stringify(probeRecord(probeFields)) + '\n');
    await symlink(aliased, logs);
    const observed = await observeOriginalHostProbeDiagnostics(data);
    assert.equal(observed.files[1].state, 'refused');
    assert.deepEqual(observed.events, []);
  } finally { await rm(root, { recursive: true, force: true }); }
});
await test(
  'model probe receipt diagnostics distinguish lifecycle states without retaining private payloads',
  { skip: process.platform !== 'linux' },
  async () => {
    const root = await createNativeFixtureRoot(os.tmpdir());
    const data = path.join(root, 'data');
    const directory = path.join(
      root,
      'user-data',
      'agent-backend',
      'host',
      'store',
      'management-commands'
    );
    try {
      await mkdir(data, { mode: 0o700 });
      await mkdir(directory, { recursive: true, mode: 0o700 });
      const expected = [
        {
          commandId: 'team-preflight-running',
          providerId: 'gateway-fixture',
          modelId: 'gpt-5.1',
          phase: 'running',
          ok: false,
          expiresAt: 1234,
          resourceHeld: true,
        },
        {
          commandId: 'team-preflight-held',
          providerId: 'gateway-fixture',
          modelId: 'model@preview',
          phase: 'held',
          ok: false,
          expiresAt: 1234,
          resourceHeld: true,
        },
        {
          commandId: 'team-preflight-held-unheld',
          providerId: 'gateway-fixture',
          modelId: 'gpt-5.1',
          phase: 'held',
          ok: false,
          expiresAt: 1234,
          resourceHeld: false,
        },
        {
          commandId: 'team-preflight-completed',
          providerId: 'gateway-fixture',
          modelId: 'Model Preview #1',
          phase: 'completed',
          ok: true,
          expiresAt: 5678,
          resourceHeld: false,
          readinessDecision: 'allow',
        },
        {
          commandId: 'team-preflight-retired',
          providerId: 'gateway-fixture',
          modelId: 'gpt-5.1',
          phase: 'completed',
          ok: true,
          expiresAt: 5678,
          resourceHeld: false,
          readinessDecision: 'allow',
          readinessRetired: true,
        },
        {
          commandId: 'team-preflight-blocked',
          providerId: 'gateway-fixture',
          modelId: 'gpt-5.1',
          phase: 'completed',
          ok: false,
          expiresAt: 5678,
          resourceHeld: false,
          readinessDecision: 'block',
        },
        {
          commandId: 'team-preflight-ordinary-success',
          providerId: 'gateway-fixture',
          modelId: 'gpt-5.1',
          phase: 'completed',
          ok: true,
          expiresAt: 5678,
          resourceHeld: false,
        },
        {
          commandId: 'team-preflight-ordinary-failure',
          providerId: 'gateway-fixture',
          modelId: 'gpt-5.1',
          phase: 'completed',
          ok: false,
          expiresAt: 5678,
          resourceHeld: false,
        },
        {
          commandId: 'team-preflight-cancelled',
          providerId: 'gateway-fixture',
          modelId: 'gpt-5.1',
          phase: 'cancelled',
          ok: false,
          expiresAt: 5678,
          resourceHeld: false,
        },
      ];
      const originals = new Map<string, string>();
      for (const { readinessDecision, ...row } of expected) {
        const context = managementDigest({ commandId: row.commandId, context: 'PRIVATE_CONTEXT' });
        const selectionDigest = managementDigest({ providerId: row.providerId, modelId: row.modelId });
        const body = {
          ...diagnosticProbeIdentity(row.commandId),
          kind: 'model.probe',
          ...row,
          effort: 'high',
          modelContext: 'one-million',
          limits: { contextTokens: 32000, outputTokens: 4096 },
          ...(readinessDecision
            ? {
                purpose: 'native-local-readiness-v1',
                context,
                selectionDigest,
                readiness: {
                  context,
                  selectionDigest,
                  evidence: diagnosticReadinessEvidence(readinessDecision as 'allow' | 'block'),
                },
              }
            : {}),
        };
        const filename = path.join(directory, managementDigest(body.commandId) + '.json');
        const source = JSON.stringify({ ...body, digest: managementDigest(body) });
        await writeFile(filename, source, { mode: 0o600 });
        originals.set(filename, source);
      }
      const unrelated = {
        kind: 'oauth',
        commandId: 'other-command',
        privatePayload: 'PRIVATE_OTHER',
      };
      await writeFile(
        path.join(directory, managementDigest(unrelated.commandId) + '.json'),
        JSON.stringify(unrelated),
        { mode: 0o600 }
      );
      const observed = await observeOriginalModelProbeReceipts(data);
      assert.equal(observed.diagnosticOnly, true);
      assert.equal(observed.code, 'observed');
      assert.deepEqual(
        observed.records.sort((a, b) => String(a.commandId).localeCompare(String(b.commandId))),
        expected.sort((a, b) => a.commandId.localeCompare(b.commandId))
      );
      assert(!JSON.stringify(observed).includes('PRIVATE'));
      assert(!JSON.stringify(observed).includes(root));
      for (const [filename, source] of originals)
        assert.equal(await readFile(filename, 'utf8'), source);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  }
);

await test(
  'model probe receipt diagnostics fail closed on ownership, identity, bounds and unsafe files',
  { skip: process.platform !== 'linux' },
  async (t) => {
    const root = await createNativeFixtureRoot(os.tmpdir());
    const data = path.join(root, 'data');
    const directory = path.join(
      root,
      'user-data',
      'agent-backend',
      'host',
      'store',
      'management-commands'
    );
    const marker = path.join(root, '.gettok-native-e2e-owner');
    const base = {
      ...diagnosticProbeIdentity('team-preflight-current'),
      kind: 'model.probe',
      commandId: 'team-preflight-current',
      providerId: 'gateway-fixture',
      modelId: 'gpt-5.1',
      phase: 'held',
      ok: false,
      expiresAt: 1234,
      resourceHeld: true,
    };
    const filename = path.join(directory, managementDigest(base.commandId) + '.json');
    const publish = async (body: Record<string, unknown>, target = filename) =>
      writeFile(target, JSON.stringify({ ...body, digest: managementDigest(body) }), {
        mode: 0o600,
      });
    const refused = async (code: string) => {
      const result = await observeOriginalModelProbeReceipts(data);
      assert.equal(result.code, code);
      assert.deepEqual(result.records, []);
      assert(!JSON.stringify(result).includes('PRIVATE'));
    };
    try {
      await mkdir(data, { mode: 0o700 });
      await mkdir(directory, { recursive: true, mode: 0o700 });
      await publish(base);
      for (const patch of [
        { schemaVersion: undefined },
        { schemaVersion: 2 },
        { commandId: undefined },
        { profileId: undefined },
        { profileId: '' },
        { configRevision: undefined },
        { configRevision: 'x'.repeat(257) },
        { providerId: undefined },
        { fingerprint: undefined },
        { fingerprint: 'invalid' },
        { selectionDigest: undefined },
        { selectionDigest: 'invalid' },
        { resourceId: undefined },
        { resourceId: 'invalid' },
        { resourceHeld: undefined },
        { selectionFingerprintKdf: null },
        { selectionFingerprintKdf: { version: 2, salt: 'a'.repeat(32) } },
        { selectionFingerprintKdf: { version: 1, salt: 'a'.repeat(31) } },
        { commandId: 'other-command' },
        { phase: 'PRIVATE_UNKNOWN' },
        { modelId: 'PRIVATE\nMODEL' },
        { modelId: 'm'.repeat(257) },
        { ok: true },
        { phase: 'running', resourceHeld: false },
        { phase: 'completed', resourceHeld: true },
        { phase: 'completed', ok: true, resourceHeld: true },
        { phase: 'cancelled', resourceHeld: true },
        {
          phase: 'completed',
          ok: true,
          resourceHeld: false,
          readiness: { evidence: { decision: 'block' } },
        },
        {
          phase: 'completed',
          resourceHeld: false,
          readiness: { evidence: { decision: 'allow' } },
        },
        { phase: 'running', readiness: { evidence: { decision: 'block' } } },
        {
          phase: 'cancelled',
          resourceHeld: false,
          readiness: { evidence: { decision: 'block' } },
        },
        { readiness: { evidence: { decision: 'block' } } },
        { resourceHeld: false, readiness: { evidence: { decision: 'block' } } },
        ...[
          null, [], {}, { evidence: null }, { evidence: [] }, { evidence: {} },
          { evidence: { decision: null } }, { evidence: { decision: 'PRIVATE_DECISION' } },
        ].map((readiness) => ({ phase: 'completed', ok: false, resourceHeld: false, readiness })),
        { readiness: { evidence: { decision: 'PRIVATE_DECISION' } } },
        { privatePayload: 'PRIVATE_PAYLOAD' },
        { env: { TOKEN: 'PRIVATE_SECRET' } },
        { effort: 'unsupported' },
        { modelContext: 'unsupported' },
        { limits: { contextTokens: 100, outputTokens: 101 } },
        { payload: 'x'.repeat(65_537) },
      ]) {
        await t.test('refuses invalid retained model probe fields', async () => {
          await publish({ ...base, ...patch });
          await refused('receipt_invalid');
        });
      }
      await t.test('accepts an optional valid identity fingerprint descriptor', async () => {
        await publish({ ...base, selectionFingerprintKdf: { version: 1, salt: 'a'.repeat(32) } });
        const valid = await observeOriginalModelProbeReceipts(data);
        assert.equal(valid.code, 'observed');
        assert.equal(valid.records.length, 1);
        assert(!JSON.stringify(valid).includes('PRIVATE'));
        assert.equal(Object.hasOwn(valid.records[0]!, 'selectionFingerprintKdf'), false);
      });
      await t.test('requires valid UTF-8 while accepting a literal replacement character', async () => {
        await publish({ ...base, modelId: 'model\uFFFD' });
        const valid = await observeOriginalModelProbeReceipts(data);
        assert.equal(valid.code, 'observed');
        assert.equal(valid.records[0]?.modelId, 'model\uFFFD');
        const original = await readFile(filename);
        const marker = Buffer.from('\uFFFD');
        const offset = original.indexOf(marker);
        assert(offset >= 0);
        await writeFile(filename, Buffer.concat([
          original.subarray(0, offset),
          Buffer.from([0xff]),
          original.subarray(offset + marker.length),
        ]), { mode: 0o600 });
        await refused('receipt_invalid');
      });
      const context = managementDigest('PRIVATE_ORIGINAL_CONTEXT');
      await t.test('a preparation context requires its probe context', async () => {
        const preparationContext = managementDigest('PRIVATE_PREPARATION_CONTEXT');
        await publish({ ...base, context, preparationContext });
        const result = await observeOriginalModelProbeReceipts(data);
        assert.equal(result.code, 'observed');
        assert.equal(result.records.length, 1);
        assert(!JSON.stringify(result).includes(preparationContext));
        for (const patch of [
          { context: undefined, preparationContext },
          { context, preparationContext: null },
          { context, preparationContext: 'PRIVATE_INVALID' },
        ]) {
          await publish({ ...base, ...patch });
          await refused('receipt_invalid');
        }
      });
      for (const readinessRetired of [false, null, 1, 'true']) {
        await t.test('rejects malformed retirement markers', async () => {
          await publish({ ...base, readinessRetired });
          await refused('receipt_invalid');
        });
      }
      const selectionDigest = managementDigest('PRIVATE_ORIGINAL_SELECTION');
      const readiness = { context, selectionDigest, evidence: diagnosticReadinessEvidence('block') };
      await t.test('strict stored probe scope and origin require their original context and anchor', async () => {
        const readinessScope = {
          schemaVersion: 1, kind: 'native',
          teamBindingDigest: context, actionDigest: context, selectionDigest,
          sourceRevision: 'source', rosterRevision: 'roster', mechanismDigest: context,
          workspace: root, cutoff: 1234, destinationKeys: ['destination'],
        };
        await publish({ ...base, context, readinessScope, effort: 'high' });
        const scoped = await observeOriginalModelProbeReceipts(data);
        assert.equal(scoped.code, 'observed');
        assert.equal(Object.hasOwn(scoped.records[0]!, 'readinessScope'), false);
        assert.equal(Object.hasOwn(scoped.records[0]!, 'effort'), false);
        await publish({ ...base, readinessScope });
        await refused('receipt_invalid');
        await publish({ ...base, context, readinessScope: { ...readinessScope, extra: true } });
        await refused('receipt_invalid');
        await publish({ ...base, context, phase: 'running', nativeFileKeyWitness: 'PRIVATE_WITNESS' });
        await refused('receipt_invalid');
        const origin = {
          schemaVersion: 1, kind: 'team', ownerDigest: context, contextId: 'context',
          commandId: base.commandId, selectionDigest,
          workspaces: [{
            path: root,
            project: {
              sources: Array.from({ length: 4 }, (_, i) => ({
                root, path: path.join(root, String(i)), present: false, digest: context,
              })),
              providers: [], selectedPath: root, invalid: false,
            },
            global: { notConsulted: 'project-precedence' },
          }],
          approval: { notConsulted: 'no-private-target' },
        };
        const preparation = {
          originDigest: context, ownerDigest: origin.ownerDigest, contextId: origin.contextId,
          commandId: origin.commandId, selectionDigest, anchorCommandId: 'anchor', expiresAt: 1234,
        };
        const scopedOrigin = {
          ...base, context, selectionDigest, purpose: 'native-local-readiness-v1',
          localModelReadinessOrigin: origin, localModelReadinessPreparation: preparation,
        };
        await publish(scopedOrigin);
        assert.equal((await observeOriginalModelProbeReceipts(data)).code, 'observed');
        await publish({ ...scopedOrigin, localModelReadinessPreparation: undefined });
        await refused('receipt_invalid');
        await publish({ ...scopedOrigin, localModelReadinessPreparation: {
          ...preparation, commandId: 'other',
        } });
        await refused('receipt_invalid');
      });

      for (const purpose of ['native-local-coordination-v1', 'native-local-readiness-v1']) {
        for (const phase of ['running', 'held', 'cancelled', 'completed']) {
          await t.test(`requires a context for ${purpose} in phase ${phase}`, async () => {
            const body = {
              ...base,
              purpose,
              phase,
              context,
              selectionDigest,
              resourceHeld: phase === 'running' || phase === 'held',
              ...(purpose === 'native-local-readiness-v1' && phase === 'completed'
                ? { readiness }
                : {}),
            };
            await publish(body);
            const valid = await observeOriginalModelProbeReceipts(data);
            assert.equal(valid.code, 'observed');
            assert.equal(valid.records.length, 1);
            for (const invalid of [undefined, null, 'PRIVATE_CONTEXT', 'F'.repeat(64), 1]) {
              await publish({ ...body, context: invalid });
              await refused('receipt_invalid');
            }
          });
        }
      }
      for (const purpose of ['ordinary', 'PRIVATE_PURPOSE', null, 1]) {
        await t.test('refuses an unknown present purpose even with a valid context', async () => {
          await publish({ ...base, purpose, context });
          await refused('receipt_invalid');
        });
      }
      await t.test(
        'ordinary probes may omit context but cannot retain a malformed one',
        async () => {
          await publish(base);
          assert.equal((await observeOriginalModelProbeReceipts(data)).code, 'observed');
          await publish({ ...base, context: 'PRIVATE_CONTEXT' });
          await refused('receipt_invalid');
        }
      );
      const completed = {
        ...base,
        purpose: 'native-local-readiness-v1',
        phase: 'completed',
        resourceHeld: false,
        context,
        selectionDigest,
        readiness,
      };
      for (const [scenario, patch] of [
        ['missing readiness after failure', { readiness: undefined }],
        ['inconsistent allow', { ok: true, readiness: { ...readiness, evidence: { ...diagnosticReadinessEvidence('allow'), ordinary: 'unconfirmed' } } }],
        ['private evidence field', { readiness: { ...readiness, evidence: { ...readiness.evidence, privateDetail: 'PRIVATE_REASON' } } }],
        ['unexpected readiness envelope field', { readiness: { ...readiness, privateDetail: 'PRIVATE_REASON' } }],
        ['inconsistent block', { ok: true }],
        ['partial readiness evidence', { readiness: { ...readiness, evidence: { decision: 'block' } } }],
        ['missing readiness after success', { ok: true, readiness: undefined }],
        ['different context', { readiness: { ...readiness, context: managementDigest('PRIVATE_OTHER_CONTEXT') } }],
        ['different selection', { readiness: { ...readiness, selectionDigest: managementDigest('PRIVATE_OTHER_SELECTION') } }],
        ['missing context', { context: undefined, readiness: { ...readiness, context: undefined } }],
        ['missing selection', { selectionDigest: undefined, readiness: { ...readiness, selectionDigest: undefined } }],
        ['malformed context', { context: 'PRIVATE_CONTEXT', readiness: { ...readiness, context: 'PRIVATE_CONTEXT' } }],
        ['malformed selection', { selectionDigest: 'PRIVATE_SELECTION', readiness: { ...readiness, selectionDigest: 'PRIVATE_SELECTION' } }],
        ['ordinary purpose', { purpose: undefined }],
        ['coordination purpose', { purpose: 'native-local-coordination-v1' }],
      ] as const) {
        await t.test(`refuses a native readiness receipt with ${scenario}`, async () => {
          await publish({ ...completed, ...patch });
          await refused('receipt_invalid');
        });
      }
      await writeFile(filename, JSON.stringify({ ...base, digest: '0'.repeat(64) }), {
        mode: 0o600,
      });
      await refused('receipt_invalid');
      for (const malformed of [null, [], 42, 'PRIVATE_SCALAR', {}, { kind: null }]) {
        await writeFile(filename, JSON.stringify(malformed), { mode: 0o600 });
        await refused('receipt_invalid');
      }
      await writeFile(filename, 'PRIVATE_INVALID_JSON', { mode: 0o600 });
      await refused('receipt_invalid');
      await publish(base);
      await chmod(filename, 0o644);
      await refused('receipt_invalid');
      await rm(filename);
      const outside = path.join(root, 'outside.json');
      await publish(base, outside);
      for (const create of [() => symlink(outside, filename), () => link(outside, filename)]) {
        await create();
        await refused('receipt_invalid');
        await rm(filename);
      }
      await publish(base);
      await rm(marker);
      await refused('owner_unverified');
      await writeFile(marker, root, { mode: 0o600 });
      await writeFile(filename, 'x'.repeat(4 * 1024 * 1024 + 65_537), { mode: 0o600 });
      await refused('receipt_limit');
      await rm(filename);
      for (let i = 0; i < 65; i++) {
        const body = { ...base, commandId: `team-preflight-${i}` };
        await publish(body, path.join(directory, managementDigest(body.commandId) + '.json'));
      }
      await refused('receipt_limit');
      await rm(directory, { recursive: true });
      await mkdir(directory, { mode: 0o700 });
      for (let i = 0; i < 3; i++) {
        const body = {
          kind: 'runtime.source',
          commandId: `other-${i}`,
          payload: 'x'.repeat(3 * 1024 * 1024),
        };
        await publish(body, path.join(directory, managementDigest(body.commandId) + '.json'));
      }
      await refused('receipt_limit');
      await rm(directory, { recursive: true });
      await mkdir(directory, { mode: 0o700 });
      for (let i = 0; i < 40; i++) {
        const body = {
          ...base,
          commandId: `long-${i}-` + 'c'.repeat(240),
          providerId: 'p'.repeat(256),
          modelId: 'p'.repeat(256) + '/' + 'm'.repeat(256),
        };
        await publish(body, path.join(directory, managementDigest(body.commandId) + '.json'));
      }
      await refused('receipt_limit');
      await rm(directory, { recursive: true });
      await mkdir(directory, { mode: 0o700 });
      for (let i = 0; i < 129; i++)
        await writeFile(path.join(directory, `.tmp-${i}`), '', { mode: 0o600 });
      await refused('receipt_limit');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  }
);

await test(
  'model probe receipt diagnostics retain stable records across atomic publication',
  { skip: process.platform !== 'linux' },
  async (t) => {
    for (const scenario of [
      'one replacement',
      'two replacements',
      'replacement after final stat',
      'replacement before first stat',
      'unsafe replacement',
      'invalid replacement digest',
      'retry byte budget',
    ]) {
      await t.test(scenario, async (t) => {
        const root = await createNativeFixtureRoot(os.tmpdir());
        const data = path.join(root, 'data');
        const directory = path.join(
          root,
          'user-data',
          'agent-backend',
          'host',
          'store',
          'management-commands'
        );
        const [stableId, changingId] = ['preflight-one', 'preflight-two'].sort((a, b) =>
          managementDigest(a).localeCompare(managementDigest(b))
        );
        const stable = {
          ...diagnosticProbeIdentity(stableId!),
          kind: 'model.probe',
          commandId: stableId,
          providerId: 'gateway-fixture',
          modelId: 'gpt-5.1',
          phase: 'completed',
          ok: true,
          expiresAt: 1234,
          resourceHeld: false,
        };
        const changing = {
          ...stable,
          ...diagnosticProbeIdentity(changingId!),
          kind: scenario === 'retry byte budget' ? 'runtime.source' : 'model.probe',
          commandId: changingId,
          phase: 'running',
          ok: false,
          resourceHeld: true,
          ...(scenario === 'retry byte budget'
            ? { privatePayload: 'x'.repeat(4 * 1024 * 1024) }
            : { context: managementDigest('PRIVATE_CONTEXT') }),
        };
        const filename = path.join(directory, managementDigest(changingId) + '.json');
        const publish = (target: string, body: Record<string, unknown>) =>
          writeFile(target, JSON.stringify({ ...body, digest: managementDigest(body) }), {
            mode: 0o600,
          });
        try {
          await mkdir(data, { mode: 0o700 });
          await mkdir(directory, { recursive: true, mode: 0o700 });
          await publish(path.join(directory, managementDigest(stableId) + '.json'), stable);
          await publish(filename, changing);
          let inode = (await lstat(filename)).ino;
          let replacements = 0;
          const calls = new Map<number, number>();
          const sample = await open(filename, 'r');
          const prototype: Pick<FileHandle, 'stat'> = Object.getPrototypeOf(sample);
          await sample.close();
          const stat = prototype.stat;
          const observation = t.mock.method(
            prototype,
            'stat',
            async function (this: FileHandle, options?: StatOptions) {
              const result = await stat.call(this, options);
              if (typeof result.ino === 'number' && result.ino === inode) {
                const count = (calls.get(inode) ?? 0) + 1;
                calls.set(inode, count);
                const maximum = scenario === 'two replacements' ? 2 : 1;
                const boundary = scenario === 'replacement before first stat' ? 1 : 2;
                if (count === boundary && replacements < maximum) {
                  const temporary = path.join(directory, '.tmp-terminal');
                  const terminal = {
                    ...changing,
                    phase: 'completed',
                    ok: true,
                    resourceHeld: false,
                  };
                  await publish(temporary, terminal);
                  if (scenario === 'unsafe replacement') await chmod(temporary, 0o644);
                  if (scenario === 'invalid replacement digest')
                    await writeFile(
                      temporary,
                      JSON.stringify({ ...terminal, digest: '0'.repeat(64) })
                    );
                  await rename(temporary, filename);
                  inode = (await lstat(filename)).ino;
                  replacements++;
                  if (scenario === 'replacement after final stat') return result;
                  return stat.call(this, options);
                }
              }
              return result;
            }
          );
          try {
            const result = await observeOriginalModelProbeReceipts(data);
            assert.equal(
              replacements,
              scenario === 'two replacements' ? 2 : 1,
              `Expected real publication during observation; result=${result.code}, statCalls=${[...calls.values()].join(',')}`
            );
            assert.equal(result.diagnosticOnly, true);
            assert(!JSON.stringify(result).includes('PRIVATE'));
            assert(!JSON.stringify(result).includes(root));
            if (
              scenario === 'retry byte budget' ||
              scenario === 'unsafe replacement' ||
              scenario === 'invalid replacement digest'
            ) {
              assert.equal(
                result.code,
                scenario === 'retry byte budget' ? 'receipt_limit' : 'receipt_invalid'
              );
              assert.deepEqual(result.records, []);
              assert.equal(result.unstableCount, 0);
            } else {
              assert(result.records.some((record) => record.commandId === stableId));
              if (scenario !== 'two replacements') {
                assert.equal(result.code, 'observed');
                assert.equal(result.records.length, 2);
                assert.equal(
                  result.records.find((record) => record.commandId === changingId)?.ok,
                  true
                );
              } else {
                assert.equal(result.code, 'partial');
                assert.equal(result.unstableCount, 1);
                assert.equal(result.records.length, 1);
              }
            }
          } finally {
            observation.mock.restore();
          }
        } finally {
          await rm(root, { recursive: true, force: true });
        }
      });
    }
  }
);

await test(
  'durable launch snapshots select only the original bounded fixture journal',
  { skip: process.platform !== 'linux' },
  async (t) => {
    for (const scenario of [
      'valid',
      'no preparation',
      'partial preparation',
      'native addition',
      'native addition wrong fingerprint',
      'native addition foreign capture',
      'native addition wrong attempt',
      'native addition wrong generation',
      'native addition duplicate member',
      'live addition',
      'live addition pending',
      'live addition wrong digest',
      'live addition wrong attempt',
      'live addition wrong generation',
      'live addition compensated re-add',
      'private reason',
      'unbound failed',
      'unbound skipped',
      'unbound missing binding',
      'unbound allocated',
      'unbound claimed',
      'unbound native ready',
      'unbound context applied',
      'unbound usable',
      'unbound ever ready',
      'unbound control available',
      'unbound ready status',
      'unbound wrong reason',
      'unbound wrong skip policy',
      'foreign bound member',
      'bound missing host incarnation',
      'bound missing ever ready',
      'bound missing control available',
      'bound missing reason',
      'bound nonstring reason',
      'bound oversized reason',
      'malformed launch JSON',
      'malformed launch UTF-8',
      'late launch serialization',
      'missing',
      'wrong scope',
      'wrong roster',
      'wrong run',
      'foreign owner root',
      'wrong handle',
      'symlink',
      'hardlink',
      'oversize',
      'binding limit',
      'ambiguous',
      'directory limit',
      'member limit',
      'missing marker',
      'one replacement',
      'two replacements',
      'late replacement',
      'unsafe late replacement',
    ]) {
      await t.test(scenario, async (t) => {
        const root = await createNativeFixtureRoot(os.tmpdir()),
          data = path.join(root, 'data');
        const backend = path.join(root, 'user-data', 'agent-backend'),
          store = path.join(backend, 'host', 'store');
        const directory = path.join(store, 'teams', 'physical-project', '.host-owner', 'launches');
        const digest = (value: string) => createHash('sha256').update(value).digest('hex');
        const selectedRun =
          'host-run:' +
          encodeURIComponent(
            JSON.stringify(['original-handle', 'original-launch', 'original-roster'])
          );
        const filename = path.join(directory, digest(JSON.stringify('original-launch')) + '.json');
        const bindingFile = path.join(backend, 'bindings', digest('original-handle') + '.json');
        const scope = {
          projectId: 'local',
          workspaceId: 'local',
          teamId: 'physical-team',
          runId: 'registry-run',
          memberId: 'user',
          generation: '1',
        };
        const unbound = scenario.startsWith('unbound ');
        const definitions = ['team-lead', 'metered'].map((name, index) => ({
          memberId: `original-member-${index}`,
          name,
          skipped: scenario === 'unbound skipped' && index === 0,
          binding: unbound && index === 0 ? null : {
            backendId: 'desktop-host',
            teamId: scope.teamId,
            runId: 'original-launch',
            memberId: `original-member-${index}`,
            generation: 'original-generation',
          },
        }));
        const body = {
          schemaVersion: 1,
          definition: {
            launchId: 'original-launch',
            rosterRevision: 'original-roster',
            rosterScope: { ...scope },
            capture: {
              members: definitions.map(({ memberId, name }) => ({
                memberId,
                name,
                settings: 'PRIVATE_SETTINGS',
              })),
            },
            members: definitions.map(({ name: _name, ...value }) => value),
          },
          fingerprint: '',
          startCommandId: 'original-start',
          startedAtMs: 1000,
          sourceRosterRevision: 'original-roster',
          initialPrompt: 'PRIVATE_PROMPT',
          preparation: {
            sourceRosterRevision: 'original-roster',
            members: [{ configuration: 'PRIVATE_CONFIGURATION' }],
          },
          members: definitions.map(({ memberId }, index) => ({
            memberId,
            currentAttemptId: 'original-attempt',
            attempts: [
              {
                attemptId: 'original-attempt',
                hostIncarnation: 'PRIVATE_HOST',
                everReady: false,
                controlAvailable: false,
                status: 'pending-bootstrap',
                reason: index === 0 ? 'preparing' : 'opening',
                claimed: index !== 0,
                noAllocation: index === 0,
                nativeReady: false,
                contextApplied: false,
                usable: false,
                startedAtMs: 1000,
                deadlineMs: 2000,
                privateError: 'PRIVATE_ERROR',
                ...(unbound && index === 0 ? {
                  status: scenario === 'unbound skipped' ? 'skipped' : 'failed',
                  reason: scenario === 'unbound skipped' ? 'launch-policy' : 'runtime-unconfigured',
                  claimed: false,
                  noAllocation: true,
                  everReady: false,
                  controlAvailable: false,
                  startedAtMs: 0,
                  deadlineMs: 0,
                } : {}),
              },
            ],
          })),
        };
        const binding = {
          schemaVersion: 1,
          handleId: 'original-handle',
          owner: { ownerId: 'desktop-host', storageRoot: store },
          scope,
        };
        const publish = async (target: string, value = body) => {
          value.fingerprint = digest(JSON.stringify(value.definition));
          await writeFile(target, JSON.stringify(value), { mode: 0o600 });
        };
        try {
          await mkdir(data, { mode: 0o700 });
          await mkdir(path.dirname(bindingFile), { recursive: true, mode: 0o700 });
          await mkdir(directory, { recursive: true, mode: 0o700 });
          // TeamOwnerStore does not impose 0700 on every child, within its private Host root.
          await chmod(path.dirname(directory), 0o755);
          if (scenario === 'private reason')
            body.members[0]!.attempts[0]!.reason = 'PRIVATE_UNKNOWN_REASON';
          const unboundAttempt = body.members[0]!.attempts[0]!;
          if (scenario === 'unbound missing binding')
            Reflect.deleteProperty(body.definition.members[0]!, 'binding');
          if (scenario === 'unbound allocated') unboundAttempt.noAllocation = false;
          if (scenario === 'unbound claimed') unboundAttempt.claimed = true;
          if (scenario === 'unbound native ready') unboundAttempt.nativeReady = true;
          if (scenario === 'unbound context applied') unboundAttempt.contextApplied = true;
          if (scenario === 'unbound usable') unboundAttempt.usable = true;
          if (scenario === 'unbound ever ready') unboundAttempt.everReady = true;
          if (scenario === 'unbound control available') unboundAttempt.controlAvailable = true;
          if (scenario === 'unbound ready status') unboundAttempt.status = 'ready';
          if (scenario === 'unbound wrong reason') unboundAttempt.reason = 'preparation-unavailable';
          if (scenario === 'unbound wrong skip policy') body.definition.members[0]!.skipped = true;
          if (scenario === 'foreign bound member')
            body.definition.members[0]!.binding!.backendId = 'foreign-owner';
          for (const [name, key] of [
            ['bound missing host incarnation', 'hostIncarnation'],
            ['bound missing ever ready', 'everReady'],
            ['bound missing control available', 'controlAvailable'],
            ['bound missing reason', 'reason'],
          ])
            if (scenario === name) Reflect.deleteProperty(body.members[0]!.attempts[0]!, key!);
          if (scenario === 'bound nonstring reason')
            Object.assign(body.members[0]!.attempts[0]!, { reason: 42 });
          if (scenario === 'bound oversized reason')
            body.members[0]!.attempts[0]!.reason = 'x'.repeat(129);
          if (scenario === 'wrong scope') body.definition.rosterScope.teamId = 'other-team';
          if (scenario === 'no preparation') Reflect.deleteProperty(body, 'preparation');
          if (scenario === 'partial preparation') Reflect.deleteProperty(body.preparation, 'members');
          if (scenario === 'wrong roster') body.preparation.sourceRosterRevision = 'old-roster';
          if (scenario.startsWith('native addition') || scenario.startsWith('live addition')) {
            const native = scenario.startsWith('native addition');
            const memberId = scenario === 'native addition duplicate member'
              ? body.members[0]!.memberId : 'added-member';
            const member = {
              memberId, skipped: false,
              binding: { backendId: 'desktop-host', teamId: scope.teamId,
                runId: 'original-launch', memberId, generation: 'addition-generation' },
              configurationDigest: 'a'.repeat(64), configRevision: 'addition-config',
              contextDigest: 'b'.repeat(64), timeoutMs: 5000,
            };
            const commandId = 'addition-command';
            const rosterRevision = 'c'.repeat(64), requestDigest = 'd'.repeat(64);
            const sourceCaptureDigest = digest(JSON.stringify(body.definition.capture));
            const capture = {
              schemaVersion: 1, commandId, launchId: 'original-launch',
              member: { memberId, name: 'live-managed', role: 'member', settings: 'PRIVATE_ADDITION' },
              configurationRevision: rosterRevision,
              requestDigest, expectedRevision: rosterRevision, sourceCaptureDigest, previous: null,
            };
            if (scenario === 'native addition foreign capture') capture.launchId = 'other-launch';
            const intent = { kind: 'add', commandId, launchId: 'original-launch', memberId,
              source: null, previous: null, expectedRevision: rosterRevision, requestDigest, sourceCaptureDigest };
            if (native) {
              const input = { commandId, inputAuthority: 'e'.repeat(64), rosterRevision, member, capture };
              Object.assign(body, { nativeAdditions: [{ ...input, fingerprint:
                scenario === 'native addition wrong fingerprint' ? '0'.repeat(64) : digest(JSON.stringify(input)) }] });
            } else {
              Object.assign(body, { liveMembership: [{ intent, fingerprint: digest(JSON.stringify(intent)),
                phase: scenario === 'live addition pending' ? 'captured'
                  : scenario === 'live addition compensated re-add' ? 'compensated' : 'selected',
                rosterRevision, selected: member, capture, captureDigest:
                  scenario === 'live addition wrong digest' ? '0'.repeat(64) : digest(JSON.stringify(capture)) }] });
            }
            if (scenario !== 'native addition duplicate member') {
              const attemptId = scenario.endsWith('wrong attempt') ? 'foreign-attempt' :
                native ? 'native-add-' + digest(JSON.stringify({ commandId, memberId })) :
                  'live-' + digest(JSON.stringify(commandId));
              body.definition.members.push(scenario.endsWith('wrong generation')
                ? { ...member, binding: { ...member.binding, generation: 'foreign-generation' } }
                : member);
              body.members.push({ memberId, currentAttemptId: attemptId,
                attempts: [{ ...body.members[1]!.attempts[0]!, attemptId }] });
            }
            if (scenario === 'live addition compensated re-add') {
              const readdedId = 'readded-member', readdedCommand = 'readd-command';
              const next = { ...member, memberId: readdedId,
                binding: { ...member.binding, memberId: readdedId, generation: 'readded-generation' } };
              const nextCapture = { ...capture, commandId: readdedCommand,
                member: { ...capture.member, memberId: readdedId } };
              const nextIntent = { ...intent, commandId: readdedCommand, memberId: readdedId };
              (body as unknown as { liveMembership: unknown[] }).liveMembership.push({
                intent: nextIntent, fingerprint: digest(JSON.stringify(nextIntent)), phase: 'selected',
                rosterRevision, selected: next, capture: nextCapture,
                captureDigest: digest(JSON.stringify(nextCapture)),
              });
              const nextAttempt = 'live-' + digest(JSON.stringify(readdedCommand));
              body.definition.members.push(next);
              body.members.push({ memberId: readdedId, currentAttemptId: nextAttempt,
                attempts: [{ ...body.members[1]!.attempts[0]!, attemptId: nextAttempt }] });
            }
            body.definition.rosterRevision = digest(JSON.stringify({
              scope: body.definition.rosterScope, members: body.definition.members,
            }));
          }
          if (scenario === 'wrong run') body.definition.launchId = 'old-launch';
          if (scenario === 'foreign owner root')
            binding.owner.storageRoot = path.join(root, 'foreign');
          if (scenario === 'wrong handle') binding.handleId = 'other-handle';
          if (scenario === 'member limit')
            body.members = Array.from({ length: 17 }, () => body.members[0]!);
          await writeFile(
            bindingFile,
            JSON.stringify(binding) + (scenario === 'binding limit' ? ' '.repeat(16_384) : ''),
            { mode: 0o600 }
          );
          await publish(filename);
          if (scenario === 'malformed launch JSON')
            await writeFile(filename, '{"definition":', { mode: 0o600 });
          if (scenario === 'malformed launch UTF-8')
            await writeFile(filename, Buffer.from([0xc3, 0x28]), { mode: 0o600 });
          if (scenario === 'missing')
            await rename(
              filename,
              path.join(directory, digest(JSON.stringify('previous-launch')) + '.json')
            );
          if (scenario === 'missing marker') await rm(path.join(root, '.gettok-native-e2e-owner'));
          if (scenario === 'oversize') await writeFile(filename, ' '.repeat(1024 * 1024 + 1));
          if (scenario === 'symlink' || scenario === 'hardlink') {
            const original = path.join(directory, 'private-original');
            await rename(filename, original);
            if (scenario === 'symlink') await symlink(original, filename);
            else await link(original, filename);
          }
          if (scenario === 'ambiguous') {
            const other = path.join(store, 'teams', 'copied-project', '.host-owner', 'launches');
            await mkdir(other, { recursive: true, mode: 0o700 });
            await publish(path.join(other, path.basename(filename)));
          }
          if (scenario === 'directory limit')
            for (let index = 0; index < 64; index++)
              await mkdir(path.join(store, 'teams', `other-${index}`));
          let replacements = 0;
          if (scenario.endsWith('replacement') || scenario.endsWith('replacements')) {
            let inode = (await lstat(filename)).ino;
            const sample = await open(filename, 'r');
            const prototype: Pick<FileHandle, 'stat'> = Object.getPrototypeOf(sample);
            await sample.close();
            const stat = prototype.stat,
              counts = new Map<number, number>();
            t.mock.method(
              prototype,
              'stat',
              async function (this: FileHandle, options?: StatOptions) {
                const result = await stat.call(this, options);
                if (typeof result.ino === 'number' && result.ino === inode) {
                  const count = (counts.get(inode) ?? 0) + 1;
                  counts.set(inode, count);
                  if (count === 2 && replacements < (scenario === 'two replacements' ? 2 : 1)) {
                    const temporary = path.join(directory, '.tmp-original');
                    body.members[0]!.attempts[0]!.reason = 'opening';
                    body.members[0]!.attempts[0]!.claimed = true;
                    body.members[0]!.attempts[0]!.noAllocation = false;
                    await publish(temporary);
                    if (scenario === 'unsafe late replacement') await chmod(temporary, 0o644);
                    await rename(temporary, filename);
                    inode = (await lstat(filename)).ino;
                    replacements++;
                    if (scenario.includes('late replacement')) return result;
                    return stat.call(this, options);
                  }
                }
                return result;
              }
            );
          }
          const originalBinding = await readFile(bindingFile, 'utf8');
          let deadline: number | undefined;
          if (scenario === 'late launch serialization') {
            t.mock.timers.enable({ apis: ['Date'], now: 1000 });
            deadline = 6000;
            const stringify = JSON.stringify;
            t.mock.method(JSON, 'stringify', (...args: unknown[]) => {
              const result = Reflect.apply(stringify, JSON, args);
              const value = args[0] as { correlation?: unknown; code?: unknown } | undefined;
              if (value?.correlation === 'original-run-durable-snapshot' && value.code === 'observed')
                t.mock.timers.tick(5000);
              return result;
            });
          }
          const beforeObservation = Date.now();
          const observed = await observeOriginalLaunchReceipt(data, selectedRun, deadline);
          assert.equal(observed.diagnosticOnly, true);
          assert.equal(observed.correlation, 'original-run-durable-snapshot');
          assert.equal(new Date(observed.capturedAt).toISOString(), observed.capturedAt);
          assert(
            Date.parse(observed.capturedAt) >= beforeObservation &&
              Date.parse(observed.capturedAt) <= Date.now()
          );
          assert(!JSON.stringify(observed).includes('PRIVATE'));
          assert(!JSON.stringify(observed).includes(root));
          assert.equal(await readFile(bindingFile, 'utf8'), originalBinding);
          if (['valid', 'no preparation', 'partial preparation', 'native addition', 'live addition', 'live addition compensated re-add', 'private reason', 'unbound failed', 'unbound skipped', 'one replacement', 'late replacement'].includes(scenario)) {
            assert.equal(observed.code, 'observed');
            assert(observed.record);
            const members = observed.record.members as Record<string, unknown>[];
            assert.deepEqual(
              members.map((row) => row.memberName),
              ['team-lead', 'metered',
                ...(['native addition', 'live addition', 'live addition compensated re-add'].includes(scenario)
                  ? ['live-managed'] : []),
                ...(scenario === 'live addition compensated re-add' ? ['live-managed'] : [])]
            );
            if (scenario === 'native addition' || scenario === 'live addition') {
              assert.equal(members[2]!.storedStatus, 'pending-bootstrap');
              assert.equal(members[2]!.claimed, true);
              assert.equal(members[2]!.storedReason, 'opening');
            }
            assert.equal(
              members[0]!.storedReason,
              scenario === 'private reason'
                ? null
                : scenario === 'unbound failed'
                  ? 'runtime-unconfigured'
                : scenario === 'unbound skipped'
                  ? 'launch-policy'
                : ['one replacement', 'late replacement'].includes(scenario)
                  ? 'opening'
                  : 'preparing'
            );
            assert.equal(
              members[0]!.claimed,
              ['one replacement', 'late replacement'].includes(scenario)
            );
            assert.equal(members[1]!.storedReason, 'opening');
            assert.equal(members[1]!.claimed, true);
            if (unbound) {
              assert.equal(members[0]!.storedStatus, scenario === 'unbound failed' ? 'failed' : 'skipped');
              assert.equal(members[0]!.noAllocation, true);
              assert.equal(members[0]!.nativeReady, false);
              assert.equal(members[0]!.contextApplied, false);
              assert.equal(members[0]!.usable, false);
              assert.equal(members[0]!.startedAtMs, 0);
              assert.equal(members[0]!.deadlineMs, 0);
            }
            assert.equal(observed.record.configurationPreparationPublished, scenario === 'no preparation' ? false : null);
            assert.equal(observed.record.configurationPreparationFieldPresent, scenario !== 'no preparation');
            assert.equal(observed.record.storedCapturePhase, null);
            assert(!Object.hasOwn(observed.record, 'ready'));
          } else {
            const expected =
              scenario === 'late launch serialization'
                ? 'observation_deadline'
                : scenario === 'missing'
                  ? 'original_receipt_missing'
                  : scenario === 'ambiguous'
                  ? 'original_receipt_ambiguous'
                  : scenario === 'missing marker'
                    ? 'owner_unverified'
                    : scenario.includes('limit') || scenario === 'oversize'
                      ? 'receipt_limit'
                      : ['wrong scope', 'wrong roster', 'wrong run'].includes(scenario)
                        ? 'source_mismatch'
                        : 'receipt_invalid';
            assert.equal(observed.code, expected);
            assert.equal(observed.record, null);
          }
          if (scenario.endsWith('replacement') || scenario.endsWith('replacements'))
            assert.equal(replacements, scenario === 'two replacements' ? 2 : 1);
        } finally {
          await rm(root, { recursive: true, force: true });
        }
      });
    }
  }
);
