import assert from 'node:assert/strict';

import { it as test } from 'vitest';

import { createPreparationTimingRecorder } from '../../../packages/legacy-agent-host/src/diagnostics/preparationTiming';
import { noteTeamAuthorityLock } from '../../../packages/legacy-agent-host/src/diagnostics/teamAuthorityCounters';
import { createCapturedHostDiagnostics } from '../../../src/features/agent-backend/main/infrastructure/createCapturedHostDiagnostics';
import { decodeClaudeCloseDiagnostics } from '../../../src/features/agent-backend/main/infrastructure/decodeClaudeCloseDiagnostics';
import { createHostPreparationTimingDecoder } from '../../../src/features/agent-backend/main/infrastructure/decodeHostPreparationTiming';
import { buildHostDescriptor } from '../../../src/main/composition/buildHostProfile';
import { addLogSink } from '../../../src/shared/utils/logger';

import type { HostPreparationTiming } from '../../../src/features/agent-backend/main/infrastructure/decodeHostPreparationTiming';
import type { HostProfileFacts } from '../../../src/main/composition/buildHostProfile';

const prefix = 'legacy-agent-host: preparation-timing ';
const valid = {
  ordinal: 1,
  stage: 'account',
  edge: 'enter',
  atMs: 100,
  elapsedMs: 80,
  authorityCount: 2,
  authorityTotalMs: 20,
  authorityMaxMs: 12,
};
const frame = (value: unknown = valid) => prefix + JSON.stringify(value) + '\n';
const decodeTo = (values: HostPreparationTiming[]) =>
  decodeClaudeCloseDiagnostics(
    () => {},
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    (value) => {
      values.push(value);
    }
  );

test('disabled preparation timing performs no clock or sink work', () => {
  const recorder = createPreparationTimingRecorder({
    enabled: false,
    now: () => assert.fail('clock while disabled'),
    write: () => assert.fail('sink while disabled'),
  });
  assert.equal(recorder.begin(), undefined);
});

test('records original stage edges and counts nested synchronous authority only once', () => {
  const lines: string[] = [];
  let now = 10;
  const timing = createPreparationTimingRecorder({
    enabled: true,
    now: () => now,
    write: (line) => {
      lines.push(line);
    },
  }).begin()!;
  timing.mark('entry', 'enter');
  const outer = timing.beginAuthority();
  now = 12;
  const inner = timing.beginAuthority();
  now = 17;
  inner?.();
  now = 20;
  outer?.();
  outer?.();
  timing.mark('account', 'enter');
  now = 50;
  timing.mark('account', 'return');
  const records: HostPreparationTiming[] = [];
  const decode = decodeTo(records);
  for (const line of lines) {
    assert.ok(Buffer.byteLength(line) <= 256);
    const bytes = Buffer.from(line);
    decode(bytes.subarray(0, 7));
    decode(bytes.subarray(7));
  }
  assert.deepEqual(records, [
    {
      ordinal: 1,
      stage: 'entry',
      edge: 'enter',
      atMs: 10,
      elapsedMs: 0,
      authorityCount: 0,
      authorityTotalMs: 0,
      authorityMaxMs: 0,
    },
    {
      ordinal: 1,
      stage: 'account',
      edge: 'enter',
      atMs: 20,
      elapsedMs: 10,
      authorityCount: 1,
      authorityTotalMs: 10,
      authorityMaxMs: 10,
    },
    {
      ordinal: 1,
      stage: 'account',
      edge: 'return',
      atMs: 50,
      elapsedMs: 40,
      authorityCount: 1,
      authorityTotalMs: 10,
      authorityMaxMs: 10,
    },
  ]);
});

test('authority sub-spans are bounded, inclusive and preserve nested accounting', () => {
  const lines: string[] = [], records: HostPreparationTiming[] = [];
  let now = 10;
  const timing = createPreparationTimingRecorder({
    enabled: true, now: () => now, write: (line) => lines.push(line),
  }).begin()!;
  assert.equal(timing.beginAuthorityPart(0), undefined);
  const finish = timing.beginAuthority();
  const pairs = timing.beginAuthorityPart(0);
  now = 12;
  const nestedPairs = timing.beginAuthorityPart(0);
  now = 14;
  nestedPairs?.();
  now = 15;
  pairs?.();
  pairs?.();
  const owner = timing.beginAuthorityPart(1);
  now = 22;
  owner?.();
  const launch = timing.beginAuthorityPart(2);
  now = 28;
  launch?.();
  finish?.();
  timing.mark('account', 'enter');
  const decode = createHostPreparationTimingDecoder((row) => { records.push(row); });
  for (const line of lines) {
    assert.ok(Buffer.byteLength(line) <= 256);
    decode(line.trimEnd());
  }
  assert.deepEqual(records, [{
    ordinal: 1, stage: 'account', edge: 'enter', atMs: 28, elapsedMs: 18,
    authorityCount: 1, authorityTotalMs: 18, authorityMaxMs: 18, partsMs: [5, 7, 6],
  }]);
});

test('Team authority locks count only inside this preparation authority checks', () => {
  const lines: string[] = [], records: HostPreparationTiming[] = [];
  let now = 10;
  const timing = createPreparationTimingRecorder({
    enabled: true, now: () => now, write: (line) => lines.push(line),
  }).begin()!;
  noteTeamAuthorityLock(); // Outside any authority check of this preparation.
  timing.mark('entry', 'enter');
  const first = timing.beginAuthority();
  noteTeamAuthorityLock();
  const nested = timing.beginAuthority();
  noteTeamAuthorityLock();
  nested?.();
  now = 14;
  first?.();
  const second = timing.beginAuthority();
  now = 16;
  second?.();
  timing.mark('account', 'enter');
  const decode = createHostPreparationTimingDecoder((row) => { records.push(row); });
  for (const line of lines) {
    assert.ok(Buffer.byteLength(line) <= 256);
    decode(line.trimEnd());
  }
  assert.deepEqual(records, [
    { ordinal: 1, stage: 'entry', edge: 'enter', atMs: 10, elapsedMs: 0,
      authorityCount: 0, authorityTotalMs: 0, authorityMaxMs: 0 },
    { ordinal: 1, stage: 'account', edge: 'enter', atMs: 16, elapsedMs: 6,
      authorityCount: 2, authorityTotalMs: 6, authorityMaxMs: 4, teamLocks: 2 },
  ]);
  const rejected: HostPreparationTiming[] = [];
  const strict = createHostPreparationTimingDecoder((row) => { rejected.push(row); });
  for (const teamLocks of [0, 1.5, -1, '2', 1_000_001]) strict(frame({ ...valid, teamLocks }).trimEnd());
  strict(frame({ ...valid, authorityCount: 0, authorityTotalMs: 0, authorityMaxMs: 0, teamLocks: 1 }).trimEnd());
  assert.deepEqual(rejected, []);
});

test('bounded management startup records distinguish process launch and poll settlement', () => {
  const lines: string[] = [], records: HostPreparationTiming[] = [];
  let now = 10;
  const timing = createPreparationTimingRecorder({
    enabled: true, now: () => now, write: (line) => { lines.push(line); },
  }).begin()!;
  timing.mark('management-start', 'enter');
  now = 30;
  timing.mark('management-start', 'return');
  timing.mark('management-poll', 'enter');
  const check = timing.beginAuthority();
  now = 50;
  check?.();
  now = 100;
  timing.mark('management-poll', 'return');
  const decode = createHostPreparationTimingDecoder((row) => { records.push(row); });
  for (const line of lines) {
    assert.ok(Buffer.byteLength(line) <= 256);
    decode(line.trimEnd());
  }
  assert.equal(records.length, 4);
  assert.deepEqual(records.at(-1), {
    ordinal: 1, stage: 'management-poll', edge: 'return', atMs: 100, elapsedMs: 90,
    authorityCount: 1, authorityTotalMs: 20, authorityMaxMs: 20,
  });
});

test('a clock failure during cleanup preserves the exact owner exception and stops only observation', () => {
  const lines: string[] = [],
    original = new Error('TEST-private-error');
  let failed = false;
  const timing = createPreparationTimingRecorder({
    enabled: true,
    now: () => {
      if (failed) throw new Error('TEST-private-clock');
      return 10;
    },
    write: (line) => {
      lines.push(line);
    },
  }).begin()!;
  assert.throws(
    () => {
      const finish = timing.beginAuthority();
      try {
        failed = true;
        throw original;
      } finally {
        finish?.();
      }
    },
    (error) => error === original
  );
  timing.mark('prepared', 'return');
  assert.deepEqual(lines, [frame({ stage: 'truncated', reason: 'clock' })]);
  assert.ok(!lines.join('').includes('TEST-private'));
});

test('sink failures cannot escape the recorder or repeat sink work', () => {
  let writes = 0;
  const timing = createPreparationTimingRecorder({
    enabled: true,
    now: () => 0,
    write: () => {
      writes++;
      throw new Error('TEST-private-sink');
    },
  }).begin()!;
  assert.doesNotThrow(() => timing.mark('entry', 'enter'));
  timing.mark('account', 'enter');
  assert.equal(timing.beginAuthority(), undefined);
  assert.equal(writes, 1);
});

test('record and preparation caps retain exactly one explicit truncation', () => {
  for (const mode of ['records', 'preparations']) {
    const lines: string[] = [];
    const recorder = createPreparationTimingRecorder({
      enabled: true,
      now: () => 0,
      write: (line) => {
        lines.push(line);
      },
    });
    const timing = recorder.begin()!;
    for (let i = 0; i < 1000; i++) {
      if (mode === 'records') timing.mark('account', 'enter');
      else recorder.begin()?.mark('entry', 'enter');
    }
    assert.equal(lines.filter((line) => line.includes('truncated')).length, 1);
    assert.equal(lines.at(-1), frame({ stage: 'truncated', reason: 'capacity' }));
    assert.ok(lines.length <= 256);
    assert.equal(recorder.begin(), undefined);
  }
});

test('malformed, private, unknown, over-limit and inconsistent timing fields are refused', () => {
  const variants: unknown[] = [
    null,
    [],
    { ...valid, secret: 'TEST-private-secret' },
    { ...valid, stage: 'TEST-private-path' },
    { ...valid, edge: 'unknown' },
    { ...valid, ordinal: 0 },
    { ...valid, ordinal: 33 },
    { ...valid, ordinal: '1' },
    { ...valid, atMs: -1 },
    { ...valid, atMs: 86_400_001 },
    { ...valid, elapsedMs: 101 },
    { ...valid, authorityCount: 0 },
    { ...valid, authorityCount: 1_000_001 },
    { ...valid, authorityMaxMs: 21 },
    { ...valid, authorityTotalMs: 81 },
    { ...valid, authorityTotalMs: 2.5 },
    { ...valid, partsMs: null },
    { ...valid, partsMs: [1, 2] },
    { ...valid, partsMs: [1, 2, 21] },
    { ...valid, partsMs: [1, -1, 2] },
    { ...valid, partsMs: [1, 2, 'TEST-private'] },
    { ...valid, partsMs: [1, 2, 3, 4] },
    { stage: 'truncated', reason: 'TEST-private' },
    { stage: 'truncated', reason: 'clock', secret: 'TEST-private-secret' },
  ];
  const records: HostPreparationTiming[] = [];
  const decode = decodeTo(records);
  for (const variant of variants) decode(Buffer.from(frame(variant)));
  decode(Buffer.from(prefix + ' '.repeat(256) + JSON.stringify(valid) + '\n'));
  decode(Buffer.from(frame()));
  assert.deepEqual(records, [valid]);
});

test('preparation record budget does not suppress existing runtime-open diagnostics', () => {
  const records: HostPreparationTiming[] = [];
  let opens = 0;
  const decode = decodeClaudeCloseDiagnostics(
    () => {},
    undefined,
    undefined,
    undefined,
    () => {
      opens++;
    },
    undefined,
    undefined,
    (value) => {
      records.push(value);
    }
  );
  decode(Buffer.from(frame().repeat(300)));
  decode(
    Buffer.from(
      'legacy-agent-host: runtime-open ' +
        JSON.stringify({
          profileHash: 'a'.repeat(64),
          configurationHash: 'b'.repeat(64),
          source: 'factory',
          phase: 'provider-prepare',
          category: 'held',
          observedAtMs: 10,
        }) +
        '\n'
    )
  );
  assert.equal(records.length, 256);
  assert.equal(opens, 1);
});

test('preparation logger receives only validated fields and Main-owned Host PID', () => {
  const entries: { namespace: string; args: readonly unknown[] }[] = [];
  let pid: number | undefined = 731;
  const remove = addLogSink((entry) => {
    entries.push(entry);
  });
  const decode = createCapturedHostDiagnostics(() => pid);
  try {
    decode(Buffer.from(frame({ ...valid, hostPid: 999 }) + frame()));
    assert.equal(entries.length, 1);
    assert.equal(entries[0]!.namespace, 'Host:Preparation');
    assert.deepEqual(entries[0]!.args, ['Host preparation timing', { ...valid, hostPid: 731 }]);
    pid = undefined;
    decode(Buffer.from(frame()));
    assert.equal(entries.length, 1);
  } finally {
    remove();
  }
});

test('asynchronous logger rejection is contained by the existing decoder boundary', async () => {
  const decode = createHostPreparationTimingDecoder(() => Promise.reject(new Error('TEST-sink')));
  assert.equal(decode(frame().trimEnd()), true);
  await new Promise<void>((resolve) => setImmediate(resolve));
});

test('Linux Host receives only explicit diagnostic opt-in; provider environment remains separate', () => {
  const facts: HostProfileFacts = {
    ownerId: 'TEST-owner',
    ownerRevision: '1',
    storageRoot: '/tmp/TEST-store',
    profileId: 'TEST-profile',
    buildId: 'TEST-build',
    principalId: 'TEST-human',
    cwd: '/tmp/TEST',
    contextIds: ['local'],
    node: { path: '/tmp/TEST-node', sha256: 'a'.repeat(64), version: 'v24.24.0' },
    hostEntry: { path: '/tmp/TEST-host', sha256: 'b'.repeat(64) },
    claude: {
      executable: { path: '/tmp/TEST-claude', sha256: 'c'.repeat(64) },
      sdkRevision: '0.3.305',
      model: 'TEST-model',
      accountBinding: 'TEST-account',
      environment: {
        HOME: '/tmp/TEST-home',
        LEGACY_DESKTOP_STARTUP_DIAGNOSTICS: '1',
        SECRET: 'TEST-secret',
      },
    },
  };
  const file = { path: '/tmp/TEST-profile.json', sha256: 'd'.repeat(64) };
  const ordinary = buildHostDescriptor(facts, file).owners[0]!.profile.env;
  assert.equal('LEGACY_DESKTOP_STARTUP_DIAGNOSTICS' in ordinary, false);
  const enabled = buildHostDescriptor({ ...facts, startupDiagnostics: true }, file).owners[0]!
    .profile.env;
  assert.equal(enabled.LEGACY_DESKTOP_STARTUP_DIAGNOSTICS, '1');
  assert.equal('SECRET' in enabled, false);
  assert.ok('HOME' in enabled);
  assert.equal(enabled.HOME, '/tmp/TEST-home');
});
