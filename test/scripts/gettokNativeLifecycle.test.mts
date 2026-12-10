import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createNativeFixtureRoot } from '../../scripts/e2e/gettok-native/support.mts';
import { nativeLifecycleSummary } from '../../scripts/e2e/gettok-native/nativeLifecycle.mts';
import {
  nativeDiagnosticEngineBinary,
  observeNativeLifecycle,
} from '../../scripts/e2e/gettok-native/runtimeDiagnostic.mts';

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
