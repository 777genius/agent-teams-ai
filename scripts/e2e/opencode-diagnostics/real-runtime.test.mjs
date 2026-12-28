import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import test from 'node:test';

import {
  readAppLogCensus,
  readCreateCheckDiagnostics,
  retainRealRuntimeManagementDiagnostics,
} from './real-runtime-diagnostics.mjs';

import {
  prepareRealRuntimeFixture,
  closeProviderManageDialog,
  hasOneVisibleOpenCodeConnection,
  hasExactVisibleOpenCodeCount,
  readColdDashboardManagementOutcomes,
  verifyColdDashboardConnectedCount,
  verifyCompleteConnectedSourceSummary,
  verifyRealProviderCountResponse,
} from './real-runtime.mjs';

function connected(overrides = {}) {
  return {
    runtimeId: 'opencode',
    filter: 'connected',
    query: null,
    cursor: null,
    nextCursor: null,
    totalCount: 1,
    returnedCount: 1,
    diagnostics: [],
    entries: [{ providerId: 'deepinfra', state: 'connected' }],
    ...overrides,
  };
}

test('one genuine connected provider qualifies the display-only IPC evidence', () => {
  assert.equal(verifyRealProviderCountResponse(connected()), 1);
});

test('native built-in OpenCode is not a second external connection', () => {
  const deepinfra = { providerId: 'deepinfra', state: 'connected' };
  const builtin = { providerId: 'opencode', state: 'connected' };
  const unrelated = { providerId: 'openai', state: 'connected' };
  const directory = (entries) =>
    connected({
      entries,
      totalCount: entries.length,
      returnedCount: entries.length,
    });
  for (const entries of [
    [builtin, deepinfra],
    [deepinfra, builtin],
  ]) {
    assert.equal(verifyRealProviderCountResponse(directory(entries)), 1);
  }
  for (const entries of [
    [builtin],
    [deepinfra, unrelated],
    [builtin, deepinfra, unrelated],
    [builtin, { ...builtin, providerId: 'OpenCode' }, deepinfra],
    [deepinfra, { ...builtin, state: 'available' }],
  ]) {
    assert.throws(() => verifyRealProviderCountResponse(directory(entries)));
  }
  assert.throws(() =>
    verifyRealProviderCountResponse({
      ...directory([builtin, deepinfra]),
      totalCount: 1,
    })
  );
});

test('misreported metadata, missing provider and partial responses fail closed', () => {
  for (const response of [
    connected({ filter: 'all' }),
    connected({ query: 'deepinfra' }),
    connected({ cursor: '100' }),
    connected({ nextCursor: '100' }),
    connected({ totalCount: 0 }),
    connected({ returnedCount: 0 }),
    connected({ diagnostics: ['Incomplete probe'] }),
    connected({ entries: [{ providerId: 'deepinfra', state: 'available' }] }),
    connected({ entries: [{ providerId: 'opencode', state: 'connected' }] }),
    connected({
      entries: [
        { providerId: 'deepinfra', state: 'connected' },
        { providerId: 'Deepinfra', state: 'connected' },
      ],
      totalCount: 2,
      returnedCount: 2,
    }),
  ]) {
    assert.throws(() => verifyRealProviderCountResponse(response));
  }
});

async function logFixture(t) {
  const root = await mkdtemp(path.join(tmpdir(), 'opencode-diagnostics-e2e-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const logs = path.join(root, 'user-data/logs');
  await mkdir(logs, { recursive: true });
  return { root, logs };
}

function outcomeLog(value, overrides = {}) {
  return (
    JSON.stringify({
      v: 1,
      process: 'main',
      level: 'diagnostic',
      namespace: 'RuntimeProvider:Management',
      t: 'TEST-private-timestamp',
      message: `Management outcome ${JSON.stringify(value)}`,
      ...overrides,
    }) + '\n'
  );
}

const finiteOutcome = {
  operation: 'management',
  stage: 'outcome',
  code: 'held',
  reason: 'native-outcome-unknown',
};

test('cold failure evidence retains only exact finite Main outcomes from the existing logs', async (t) => {
  const { root, logs } = await logFixture(t);
  await writeFile(path.join(logs, 'app-errors.1.ndjson'), outcomeLog(finiteOutcome));
  const catalog = { ...finiteOutcome, operation: 'catalog', code: 'busy', reason: 'unavailable' };
  await writeFile(
    path.join(logs, 'app-errors.ndjson'),
    outcomeLog(catalog) +
      outcomeLog(finiteOutcome, { namespace: 'TEST-private-secret' }) +
      outcomeLog(finiteOutcome, { process: 'renderer' }) +
      outcomeLog(finiteOutcome, { level: 'error', message: 'TEST-private-secret' })
  );
  const evidence = await readColdDashboardManagementOutcomes(root);
  assert.deepEqual(evidence, { status: 'observed', records: [finiteOutcome, catalog] });
  assert(!JSON.stringify(evidence).includes('TEST-private'));
});

test('missing and malformed log evidence cannot fabricate a management outcome', async (t) => {
  const { root, logs } = await logFixture(t);
  assert.deepEqual(await readColdDashboardManagementOutcomes(root), {
    status: 'unavailable',
    records: [],
  });
  await writeFile(
    path.join(logs, 'app-errors.ndjson'),
    outcomeLog({ ...finiteOutcome, reason: 'TEST-private-secret' }) +
      outcomeLog({ ...finiteOutcome, token: 'TEST-private-secret' }) +
      outcomeLog({ ...finiteOutcome, code: 'unknown-code' }) +
      '{malformed'
  );
  assert.deepEqual(await readColdDashboardManagementOutcomes(root), {
    status: 'incomplete',
    records: [],
  });
});

test('cold failure log evidence is bounded by file bytes and sixteen records', async (t) => {
  const { root, logs } = await logFixture(t);
  await writeFile(path.join(logs, 'app-errors.1.ndjson'), outcomeLog(finiteOutcome).repeat(17));
  await writeFile(path.join(logs, 'app-errors.ndjson'), Buffer.alloc(2 * 1024 * 1024 + 1));
  assert.deepEqual(await readColdDashboardManagementOutcomes(root), {
    status: 'incomplete',
    records: Array(16).fill(finiteOutcome),
  });
});

test('cold failure preserves its assertion and writes finite evidence without new UI probes', async (t) => {
  const { root, logs } = await logFixture(t);
  await writeFile(path.join(logs, 'app-errors.ndjson'), outcomeLog(finiteOutcome));
  let evaluations = 0;
  await assert.rejects(
    verifyColdDashboardConnectedCount({
      root,
      evaluate: async () => {
        evaluations++;
        return { settings: true };
      },
      send: async () => assert.fail('Failure evidence must not add a browser call'),
    }),
    /Cold Dashboard did not show verified OpenCode connection count/
  );
  assert.equal(evaluations, 1);
  const receipt = JSON.parse(await readFile(path.join(root, 'cold-dashboard.json'), 'utf8'));
  assert.equal(receipt.result, 'settings_opened_before_dashboard_proof');
  assert.equal(receipt.connected, null);
  assert.deepEqual(receipt.managementOutcomes, { status: 'observed', records: [finiteOutcome] });
  assert(!JSON.stringify(receipt).includes('TEST-private'));
});

function hostStageLog(value, metadata = false, overrides = {}) {
  return outcomeLog(value, {
    namespace: `Host:OpenCode${metadata ? 'Metadata' : 'Catalog'}`,
    message: `OpenCode ${metadata ? 'metadata stage' : 'catalog request stage'} ${JSON.stringify(value)}`,
    ...overrides,
  });
}
const catalogStage = (phase = 'main-admitted', extra = {}) => ({
  requestIdHash: 'a'.repeat(64),
  inputKind: 'directory',
  phase,
  ...(phase === 'main-admitted' ? {} : { hostPid: 23 }),
  ...extra,
});
const nativeStage = {
  profileHash: 'b'.repeat(64),
  mode: 'directory',
  providerHash: null,
  stage: 'native-failed',
  phase: 'config-witness',
  code: 'held',
  status: null,
  source: 'OpenCodeManagementHost',
  line: 270,
  column: 10,
  hostPid: 23,
};

// A Windows catalog refused by Main keeps the guard that was running and, for a selected source
// without one original profile, only counts, relations and schema field names.
test('retained management evidence projects closed Windows qualification and selection misses', async (t) => {
  const { root, logs } = await logFixture(t);
  const qualification = {
    stage: 'settled:fulfilled,rejected',
    elapsedMs: 9123,
    deadlineExpired: false,
    frames: ['materialCurrent', 'preparing'],
  };
  const miss = {
    stage: 'selection',
    provider: 'opencode',
    selectionKind: 'management-source',
    providerProfiles: 1,
    executableProfiles: 1,
    matches: 0,
    sourceMatches: true,
    indexMatches: true,
    contextMatches: true,
    seedMatches: false,
    seedFields: ['executable'],
  };
  const row = (namespace, message, value) =>
    outcomeLog(value, { namespace, message: message + ' ' + JSON.stringify(value) });
  const qualify = (value) =>
    row('Host:WindowsAllocation', 'Windows launcher qualification refusal', value);
  const select = (value) =>
    row('Host:WindowsSourceSelection', 'Windows source selection refusal', value);
  await writeFile(
    path.join(logs, 'app-errors.ndjson'),
    qualify(qualification) +
      qualify({ ...qualification, stage: 'TEST-private' }) +
      qualify({ ...qualification, path: 'TEST-private' }) +
      qualify({ ...qualification, frames: ['TEST-private-frame'] }) +
      select(miss) +
      select({ ...miss, seedFields: ['TEST-private value'] }) +
      select({ ...miss, matches: -1 })
  );
  const receipt = await retainRealRuntimeManagementDiagnostics(root);
  assert.deepEqual(receipt.windowsQualificationRefusals, [qualification]);
  assert.deepEqual(receipt.windowsSelectionMisses, [miss]);
  assert.equal(receipt.windowsTruncated, false);
  assert(!JSON.stringify(receipt).includes('TEST-private'));
});

test('retained Host stages preserve finite producer facts and original outcomes without identities', async (t) => {
  const { root, logs } = await logFixture(t);
  const catalog = { ...finiteOutcome, operation: 'catalog' };
  const empty = {
    ...nativeStage,
    phase: 'admission',
    code: null,
    source: null,
    line: null,
    column: null,
  };
  const http = {
    ...nativeStage,
    mode: 'provider',
    providerHash: 'c'.repeat(64),
    phase: 'catalog-action',
    code: 'http_failure',
    source: 'readOpenCodeCatalog',
    line: 0,
    column: 9_999_999,
  };
  await writeFile(
    path.join(logs, 'app-errors.1.ndjson'),
    outcomeLog(finiteOutcome) +
      hostStageLog(catalogStage()) +
      hostStageLog(catalogStage('queued', { inputKind: 'include-models' }))
  );
  await writeFile(
    path.join(logs, 'app-errors.ndjson'),
    outcomeLog(catalog) +
      hostStageLog(catalogStage('started', { inputKind: 'explicit-provider' })) +
      hostStageLog(catalogStage('returned')) +
      [nativeStage, empty, { ...http, status: 100 }, { ...http, status: 599 }]
        .map((v) => hostStageLog(v, true))
        .join('')
  );
  const receipt = await retainRealRuntimeManagementDiagnostics(root);
  assert.deepEqual(receipt.outcomes, [finiteOutcome, catalog]);
  assert.deepEqual(receipt.hostStages, [
    { kind: 'catalog', phase: 'main-admitted', inputKind: 'directory' },
    { kind: 'catalog', phase: 'queued', inputKind: 'include-models' },
    { kind: 'catalog', phase: 'started', inputKind: 'explicit-provider' },
    { kind: 'catalog', phase: 'returned', inputKind: 'directory' },
    {
      kind: 'metadata',
      stage: 'native-failed',
      mode: 'directory',
      phase: 'config-witness',
      code: 'held',
      status: null,
      source: 'OpenCodeManagementHost',
      line: 270,
      column: 10,
    },
    {
      kind: 'metadata',
      stage: 'native-failed',
      mode: 'directory',
      phase: 'admission',
      code: null,
      status: null,
      source: null,
      line: null,
      column: null,
    },
    ...[100, 599].map((status) => ({
      kind: 'metadata',
      stage: 'native-failed',
      mode: 'provider',
      phase: 'catalog-action',
      code: 'http_failure',
      status,
      source: 'readOpenCodeCatalog',
      line: 0,
      column: 9_999_999,
    })),
  ]);
  assert.equal(receipt.truncated, false);
  assert.equal(receipt.hostStagesTruncated, false);
  const stored = await readFile(path.join(root, 'real-runtime-management.json'), 'utf8');
  assert.deepEqual(JSON.parse(stored), receipt);
  for (const privateField of [
    'Hash',
    'hostPid',
    'TEST-private',
    'a'.repeat(64),
    'b'.repeat(64),
    'c'.repeat(64),
  ])
    assert(!stored.includes(privateField));
});

test('retained V1 catalog failures preserve every closed boundary and reject private or unknown variants', async (t) => {
  const { root, logs } = await logFixture(t);
  const phases = [
    'capture-failed',
    'initialize-failed',
    'prepare-failed',
    'admission-failed',
    'prepare-source-failed',
    'prepare-target-profile-failed',
    'prepare-win-launcher-failed',
    'prepare-final-current-failed',
    'prepare-win-local-failed',
    'prepare-win-bridge-failed',
    'prepare-win-request-failed',
    'prepare-win-reply-refused',
    'prepare-win-reply-unknown',
    'prepare-win-reply-invalid',
    'prepare-win-reply-unavailable',
    'prepare-win-settlement-failed',
    'prepare-win-post-failed',
    'v1-read-failed',
    'v1-result-failed',
    'failure-truncated',
  ];
  const inputKinds = ['directory', 'include-models', 'explicit-provider'];
  const valid = phases.map((phase, index) =>
    catalogStage(phase, {
      inputKind: inputKinds[index % inputKinds.length],
    })
  );
  const invalid = [
    ...phases.map((phase) => catalogStage(phase, { token: 'TEST-private-token' })),
    catalogStage('v1-read-failed:TEST-private'),
    catalogStage('prepare-win-launcher-failed:TEST-private'),
    catalogStage('prepare-win-reply-unavailable:TEST-private'),
    catalogStage('v1-read-failed', { requestIdHash: 'TEST-private-request' }),
    catalogStage('v1-read-failed', { hostPid: undefined }),
    catalogStage('v1-read-failed', { hostPid: 1 }),
    catalogStage('v1-read-failed', { inputKind: 'TEST-private-provider' }),
  ];
  await writeFile(
    path.join(logs, 'app-errors.1.ndjson'),
    valid
      .slice(0, 3)
      .map((value) => hostStageLog(value))
      .join('')
  );
  await writeFile(
    path.join(logs, 'app-errors.ndjson'),
    valid
      .slice(3)
      .map((value) => hostStageLog(value))
      .join('') +
      invalid.map((value) => hostStageLog(value)).join('') +
      outcomeLog(finiteOutcome)
  );
  const receipt = await retainRealRuntimeManagementDiagnostics(root);
  assert.deepEqual(
    receipt.hostStages,
    valid.map(({ phase, inputKind }) => ({ kind: 'catalog', phase, inputKind }))
  );
  assert.deepEqual(receipt.outcomes, [finiteOutcome]);
  assert.equal(receipt.hostStagesTruncated, false);
  assert.equal(receipt.truncated, false);
  const stored = await readFile(path.join(root, 'real-runtime-management.json'), 'utf8');
  assert.deepEqual(JSON.parse(stored), receipt);
  const appended = await readFile(path.join(root, 'verify-real-connected.txt'), 'utf8');
  assert.equal(appended, '\nE2E_RUNTIME_MANAGEMENT=' + JSON.stringify(receipt) + '\n');
  for (const privateField of ['requestIdHash', 'hostPid', 'TEST-private', 'a'.repeat(64)]) {
    assert(!stored.includes(privateField));
    assert(!appended.includes(privateField));
  }
});

test('retained Host stages reject wrong provenance, private fields and malformed producer boundaries', async (t) => {
  const { root, logs } = await logFixture(t);
  const invalidMetadata = [
    { phase: 'TEST-private' },
    { code: 'TEST-private' },
    { stage: 'ready' },
    { status: 99 },
    { status: 600 },
    { status: 100.5 },
    { line: -1 },
    { line: 10_000_000 },
    { line: 1.5 },
    { column: null },
    { source: null },
    { source: 'TEST-private-path' },
    { mode: 'provider' },
    { providerHash: 'c'.repeat(64) },
    { profileHash: 'bad' },
    { hostPid: 1 },
    { hostPid: 2 ** 53 },
    { token: 'TEST-private' },
  ].map((extra) => hostStageLog({ ...nativeStage, ...extra }, true));
  const invalidCatalog = [
    { inputKind: 'TEST-private' },
    { requestIdHash: 'bad' },
    { hostPid: 23 },
    { token: 'TEST-private' },
  ].map((extra) => hostStageLog(catalogStage('main-admitted', extra)));
  await writeFile(
    path.join(logs, 'app-errors.ndjson'),
    '{malformed\n' +
      [
        ...invalidMetadata,
        ...invalidCatalog,
        hostStageLog(catalogStage('unknown')),
        hostStageLog(catalogStage('queued', { hostPid: undefined })),
        ...[
          { v: 2 },
          { process: 'renderer' },
          { level: 'error' },
          { namespace: 'TEST-private' },
          { message: 'TEST-private' },
        ].map((extra) => hostStageLog(nativeStage, true, extra)),
        outcomeLog({ ...finiteOutcome, token: 'TEST-private' }),
        outcomeLog(finiteOutcome),
      ].join('')
  );
  const receipt = await retainRealRuntimeManagementDiagnostics(root);
  assert.deepEqual(receipt.hostStages, []);
  assert.equal(receipt.hostStagesTruncated, false);
  assert.deepEqual(receipt.outcomes, [finiteOutcome]);
  assert.equal(receipt.truncated, false);
  assert(!JSON.stringify(receipt).includes('TEST-private'));
});

test('retained Host stages keep independent rotation caps and the original file and line bounds', async (t) => {
  const { root, logs } = await logFixture(t);
  const row = hostStageLog(catalogStage());
  await writeFile(path.join(logs, 'app-errors.2.ndjson'), row);
  const missing = await retainRealRuntimeManagementDiagnostics(root);
  assert.deepEqual(missing.files, [
    { kind: 'rotated', state: 'missing' },
    { kind: 'current', state: 'missing' },
  ]);
  assert.deepEqual(missing.hostStages, []);
  assert.deepEqual(missing.outcomes, []);
  await writeFile(
    path.join(logs, 'app-errors.1.ndjson'),
    row.repeat(64) + outcomeLog(finiteOutcome)
  );
  await writeFile(path.join(logs, 'app-errors.ndjson'), hostStageLog(catalogStage('returned')));
  const overflow = await retainRealRuntimeManagementDiagnostics(root);
  assert.deepEqual(overflow.hostStages, [
    ...Array(63).fill({ kind: 'catalog', phase: 'main-admitted', inputKind: 'directory' }),
    { kind: 'catalog', phase: 'returned', inputKind: 'directory' },
  ]);
  assert.equal(overflow.hostStagesTruncated, true);
  assert.equal(overflow.truncated, false);
  assert.deepEqual(overflow.outcomes, [finiteOutcome]);
  await writeFile(
    path.join(logs, 'app-errors.1.ndjson'),
    row + outcomeLog(finiteOutcome).repeat(65)
  );
  await writeFile(
    path.join(logs, 'app-errors.ndjson'),
    row.trimEnd().padEnd(16_384) + '\n' + row.trimEnd().padEnd(16_385) + '\n'
  );
  const lines = await retainRealRuntimeManagementDiagnostics(root);
  assert.equal(lines.hostStages.length, 2);
  assert.equal(lines.hostStagesTruncated, false);
  assert.deepEqual(lines.outcomes, Array(64).fill(finiteOutcome));
  assert.equal(lines.truncated, true);
  await writeFile(path.join(logs, 'app-errors.1.ndjson'), Buffer.alloc(2 * 1024 * 1024 + 1));
  const exact = Buffer.alloc(2 * 1024 * 1024, 32);
  exact.write(row);
  await writeFile(path.join(logs, 'app-errors.ndjson'), exact);
  const bounded = await retainRealRuntimeManagementDiagnostics(root);
  assert.deepEqual(bounded.files, [
    { kind: 'rotated', state: 'refused' },
    { kind: 'current', state: 'read' },
  ]);
  assert.deepEqual(bounded.hostStages, [
    { kind: 'catalog', phase: 'main-admitted', inputKind: 'directory' },
  ]);
  assert.deepEqual(bounded.outcomes, []);
  assert.equal(bounded.hostStagesTruncated, false);
});

test('real V2 zero count rejects unknown, pending, malformed and stale identities', () => {
  const complete = {
    schemaVersion: 1,
    runtimeId: 'opencode',
    directory: {
      runtimeId: 'opencode',
      filter: 'connected',
      query: null,
      cursor: null,
      nextCursor: null,
      totalCount: 0,
      returnedCount: 0,
      fetchedAt: new Date().toISOString(),
      diagnostics: ['capabilities_pending'],
      entries: [],
    },
  };
  assert.equal(verifyCompleteConnectedSourceSummary(complete, 0), 0);
  for (const label of [
    'OpenCode · 0 connected',
    'OpenCode · Провайдеры: 0 подключено',
    'OpenCode · Fournisseurs: 0 connecté',
  ]) {
    assert.equal(hasExactVisibleOpenCodeCount(label, 0), true);
  }
  for (const label of [
    'OpenCode · Unknown',
    'OpenCode · Checking...',
    'OpenCode · 1 connected',
    'OpenCode · 00 connected',
    'OpenCode · 0 / 1',
    'Other · 0 connected',
    '',
    null,
  ]) {
    assert.equal(hasExactVisibleOpenCodeCount(label, 0), false);
  }
  for (const changed of [
    { error: { code: 'failed' } },
    { directory: { ...complete.directory, filter: 'all' } },
    { directory: { ...complete.directory, nextCursor: '100' } },
    { directory: { ...complete.directory, totalCount: 1 } },
    { directory: { ...complete.directory, diagnostics: ['incomplete'] } },
    {
      directory: {
        ...complete.directory,
        entries: [{ providerId: 'example', state: 'available' }],
        returnedCount: 1,
        totalCount: 1,
      },
    },
    {
      directory: {
        ...complete.directory,
        entries: [{ providerId: 'example', state: 'connected' }],
        returnedCount: 1,
        totalCount: 1,
      },
    },
    {
      directory: {
        ...complete.directory,
        entries: [{ providerId: 'opencode', state: 'connected' }],
        returnedCount: 1,
        totalCount: 1,
      },
    },
  ]) {
    assert.throws(() => verifyCompleteConnectedSourceSummary({ ...complete, ...changed }, 0));
  }
  // Fixture-only contract: positive native V2 auth is not claimed by this test.
  const one = {
    ...complete,
    directory: {
      ...complete.directory,
      entries: [{ providerId: 'example', state: 'connected' }],
      returnedCount: 1,
      totalCount: 1,
    },
  };
  assert.equal(verifyCompleteConnectedSourceSummary(one, 1), 1);
  assert.equal(hasExactVisibleOpenCodeCount('OpenCode · Providers: 1 connected', 1), true);
  const duplicated = {
    ...complete,
    directory: {
      ...complete.directory,
      entries: [
        { providerId: 'example', state: 'connected' },
        { providerId: ' Example ', state: 'connected' },
      ],
      returnedCount: 2,
      totalCount: 2,
    },
  };
  assert.throws(
    () => verifyCompleteConnectedSourceSummary(duplicated, 2),
    /Duplicate provider identity/
  );
});

test('real Settings header proof is independent of localized labels', () => {
  for (const label of [
    'OpenCode · Providers: 1 connected',
    'OpenCode · Провайдеры: 1 подключён',
    'OpenCode · Fournisseurs : 1 connecté',
  ]) {
    assert.equal(hasOneVisibleOpenCodeConnection(label), true);
  }
  for (const label of [
    'OpenCode · unknown',
    'OpenCode · Providers: 0 connected',
    'OpenCode · Providers: 11 connected',
    'Other runtime · Providers: 1 connected',
  ]) {
    assert.equal(hasOneVisibleOpenCodeConnection(label), false);
  }
});

test('provider Manage close retries a swallowed click only after renewed hit testing', async () => {
  let clicks = 0;
  let polls = 0;
  const evaluate = async (expression) => {
    assert.match(expression, /button\.absolute\.right-3\.top-3/);
    polls++;
    if (clicks === 2) return 'closed';
    if (polls === 2) return 'blocked';
    return 'ready';
  };
  const click = async (selector) => {
    assert.match(selector, /button\.absolute\.right-3\.top-3/);
    clicks++;
  };
  await closeProviderManageDialog(evaluate, click, 'opencode', {
    pollMs: 0,
    maxPolls: 8,
    retryAfterPolls: 2,
    maxClicks: 3,
  });
  assert.equal(clicks, 2, 'A transiently swallowed click should get exactly one safe retry');
});

test('provider Manage close never clicks a blocked or foreign dialog', async () => {
  for (const [state, message] of [
    ['blocked', /dialog close control obstructed/],
    ['wrong-provider', /changed dialog during close/],
  ]) {
    let clicks = 0;
    await assert.rejects(
      closeProviderManageDialog(
        async () => state,
        async () => {
          clicks++;
        },
        'opencode',
        { pollMs: 0, maxPolls: 3, retryAfterPolls: 1, maxClicks: 2 }
      ),
      message
    );
    assert.equal(clicks, 0);
  }
});

test('provider Manage close fails after bounded retries if the dialog stays open', async () => {
  let clicks = 0;
  await assert.rejects(
    closeProviderManageDialog(
      async () => 'ready',
      async () => {
        clicks++;
      },
      'opencode',
      { pollMs: 0, maxPolls: 6, retryAfterPolls: 2, maxClicks: 2 }
    ),
    /dialog did not close/
  );
  assert.equal(clicks, 2);
});

test('existing Host stages and finite outcomes remain available before the Host build', async (t) => {
  const { root, logs } = await logFixture(t);
  const copy = path.join(root, 'unbuilt/scripts/e2e/opencode-diagnostics/collector.mjs');
  await mkdir(path.dirname(copy), { recursive: true });
  await writeFile(copy, await readFile(new URL('./real-runtime-diagnostics.mjs', import.meta.url)));
  const standalone = await import(pathToFileURL(copy).href);
  const fallback = { ...finiteOutcome, reason: 'unavailable' };
  await writeFile(
    path.join(logs, 'app-errors.ndjson'),
    hostStageLog(nativeStage, true) +
      outcomeLog(finiteOutcome) +
      outcomeLog(fallback) +
      outcomeLog({ ...finiteOutcome, reason: 'TEST-private-secret' }) +
      outcomeLog({ ...finiteOutcome, token: 'TEST-private-secret' })
  );
  const receipt = await standalone.retainRealRuntimeManagementDiagnostics(root);
  assert.deepEqual(receipt.outcomes, [finiteOutcome, fallback]);
  assert.deepEqual(receipt.hostStages, [
    {
      kind: 'metadata',
      stage: 'native-failed',
      mode: 'directory',
      phase: 'config-witness',
      code: 'held',
      status: null,
      source: 'OpenCodeManagementHost',
      line: 270,
      column: 10,
    },
  ]);
  assert.equal(receipt.hostStagesTruncated, false);
});

async function createCheckFixture(t, prefix = 'TEST-oc-') {
  const root = await mkdtemp(path.join(tmpdir(), prefix));
  t.after(() => rm(root, { recursive: true, force: true }));
  const userData = path.join(root, 'user-data'),
    logs = path.join(userData, 'logs');
  await mkdir(logs, { recursive: true });
  return { userData, logs };
}
function createCheckLog(value, overrides = {}) {
  return (
    JSON.stringify({
      v: 1,
      process: 'main',
      level: 'diagnostic',
      namespace: 'IPC:AgentBackend',
      t: 'TEST-private-timestamp',
      message: `Create check ${JSON.stringify(value)}`,
      ...overrides,
    }) + '\n'
  );
}

test('Create failure evidence keeps only closed stage/reason from both original log files', async (t) => {
  const { userData, logs } = await createCheckFixture(t);
  const values = ['capture', 'draft', 'prepare'].flatMap((stage) =>
    ['invalid', 'conflict', 'busy', 'held', 'hold', 'unavailable'].map((reason) => ({
      stage,
      reason,
    }))
  );
  const rotated = values
    .slice(0, 9)
    .map((value) => createCheckLog(value))
    .join('');
  const current = values
    .slice(9)
    .map((value) => createCheckLog(value, { extra: 'TEST-private-secret' }))
    .join('');
  await writeFile(path.join(logs, 'app-errors.1.ndjson'), rotated);
  await writeFile(path.join(logs, 'app-errors.ndjson'), current);
  const receipt = await readCreateCheckDiagnostics(userData);
  assert.deepEqual(receipt, {
    schemaVersion: 1,
    observationOnly: true,
    files: [
      { kind: 'rotated', state: 'read' },
      { kind: 'current', state: 'read' },
    ],
    checks: values,
    truncated: false,
    createCheckDetails: [],
    createCheckDetailsTruncated: false,
    windowsLaunchRefusals: [],
    windowsLaunchRefusalsTruncated: false,
    runtimeOpenRefusals: [],
    runtimeOpenRefusalsTruncated: false,
  });
  assert(!JSON.stringify(receipt).includes('TEST-private'));
  assert.equal(await readFile(path.join(logs, 'app-errors.1.ndjson'), 'utf8'), rotated);
  assert.equal(await readFile(path.join(logs, 'app-errors.ndjson'), 'utf8'), current);
});

test('Create projection rejects malformed, foreign and free-form records without exporting them', async (t) => {
  const { userData, logs } = await createCheckFixture(t);
  const valid = { stage: 'prepare', reason: 'held' },
    privateValue = 'TEST-private-key-prompt-and-path';
  const invalid = [
    null,
    [],
    privateValue,
    { ...valid, stage: privateValue },
    { ...valid, reason: privateValue },
    { ...valid, error: privateValue },
    { stage: 'prepare' },
  ];
  const foreign = [
    { v: 2 },
    { process: 'renderer' },
    { level: 'warn' },
    { namespace: privateValue },
    { message: privateValue },
    { message: { privateValue } },
  ];
  await writeFile(
    path.join(logs, 'app-errors.ndjson'),
    '{broken\n' +
      invalid.map((value) => createCheckLog(value)).join('') +
      foreign.map((value) => createCheckLog(valid, value)).join('') +
      createCheckLog(valid)
  );
  const receipt = await readCreateCheckDiagnostics(userData);
  assert.deepEqual(receipt.checks, [valid]);
  assert.equal(receipt.truncated, false);
  assert(!JSON.stringify(receipt).includes(privateValue));
});

test('Create evidence reports missing/refused inputs and read failures without an admission claim', async (t) => {
  const { userData, logs } = await createCheckFixture(t);
  await writeFile(
    path.join(logs, 'app-errors.2.ndjson'),
    createCheckLog({ stage: 'draft', reason: 'invalid' })
  );
  const missing = await readCreateCheckDiagnostics(userData);
  assert.deepEqual(missing.files, [
    { kind: 'rotated', state: 'missing' },
    { kind: 'current', state: 'missing' },
  ]);
  assert.deepEqual(missing.checks, []);
  assert.equal(missing.observationOnly, true);
  for (const value of [undefined, 'relative/user-data', path.dirname(userData)]) {
    const refused = await readCreateCheckDiagnostics(value);
    assert.deepEqual(refused.files, [
      { kind: 'rotated', state: 'refused' },
      { kind: 'current', state: 'refused' },
    ]);
    assert.deepEqual(refused.checks, []);
  }
  await mkdir(path.join(logs, 'app-errors.ndjson'));
  const failed = await readCreateCheckDiagnostics(userData);
  assert(['refused', 'unavailable'].includes(failed.files[1].state));
  assert.deepEqual(failed.checks, []);
  assert.equal(failed.observationOnly, true);
});

test('Create evidence preserves the existing byte/line bounds and marks row overflow across rotation', async (t) => {
  const { userData, logs } = await createCheckFixture(t);
  const first = { stage: 'capture', reason: 'unavailable' },
    last = { stage: 'prepare', reason: 'hold' };
  await writeFile(path.join(logs, 'app-errors.1.ndjson'), createCheckLog(first).repeat(64));
  await writeFile(path.join(logs, 'app-errors.ndjson'), createCheckLog(last));
  const overflow = await readCreateCheckDiagnostics(userData);
  assert.deepEqual(overflow.checks, [...Array(63).fill(first), last]);
  assert.equal(overflow.truncated, true);
  await writeFile(path.join(logs, 'app-errors.1.ndjson'), Buffer.alloc(2 * 1024 * 1024 + 1));
  const row = createCheckLog(last).trimEnd(),
    exact = Buffer.alloc(2 * 1024 * 1024, 32);
  exact.write(row.padEnd(16_384) + '\n' + row.padEnd(16_385) + '\n');
  await writeFile(path.join(logs, 'app-errors.ndjson'), exact);
  const bounded = await readCreateCheckDiagnostics(userData);
  assert.deepEqual(bounded.files, [
    { kind: 'rotated', state: 'refused' },
    { kind: 'current', state: 'read' },
  ]);
  assert.deepEqual(bounded.checks, [last]);
  assert.equal(bounded.truncated, false);
});

function claudeStageLog(value, overrides = {}) {
  return createCheckLog(value, {
    namespace: 'Host:ClaudeManagement',
    message: `Claude management stage ${JSON.stringify(value)}`,
    ...overrides,
  });
}
const claudeStage = {
  profileHash: 'a'.repeat(64),
  namespaceHash: 'b'.repeat(64),
  commandHash: null,
  stage: 'host-probe-entry',
  code: 'claude.probe.started',
};

test('packaged Create evidence admits only the exact Anthropic TEST profile namespace', async (t) => {
  for (const prefix of [
    'anthropic-compatible-status-state-',
    'other-anthropic-compatible-status-state-',
    'anthropic-compatible-status-state-extra-',
    'anthropic-compatible-status-state-TEST',
  ]) {
    const { userData, logs } = await createCheckFixture(t, prefix);
    const check = { stage: 'prepare', reason: 'held' },
      bytes = createCheckLog(check);
    await writeFile(path.join(logs, 'app-errors.ndjson'), bytes);
    const receipt = await readCreateCheckDiagnostics(userData);
    const valid = prefix === 'anthropic-compatible-status-state-';
    assert.deepEqual(receipt.checks, valid ? [check] : []);
    assert.deepEqual(
      receipt.files,
      valid
        ? [
            { kind: 'rotated', state: 'missing' },
            { kind: 'current', state: 'read' },
          ]
        : [
            { kind: 'rotated', state: 'refused' },
            { kind: 'current', state: 'refused' },
          ]
    );
    assert.deepEqual(receipt.claudeStages, valid ? [] : undefined);
    assert.equal(receipt.claudeStagesTruncated, valid ? false : undefined);
    assert.equal(receipt.observationOnly, true);
    assert.equal(await readFile(path.join(logs, 'app-errors.ndjson'), 'utf8'), bytes);
  }
});

test('packaged Create retains existing finite Claude stages while omitting all private joins', async (t) => {
  const { userData, logs } = await createCheckFixture(t, 'anthropic-compatible-status-state-');
  const held = {
    ...claudeStage,
    commandHash: 'c'.repeat(64),
    stage: 'probe-target',
    code: 'management.held',
  };
  const cleanup = { ...claudeStage, stage: 'host-cleanup', code: 'cleanup-unconfirmed' };
  const check = { stage: 'prepare', reason: 'unavailable' },
    privateValue = 'TEST-private-key-path-and-error';
  const invalid = [
    null,
    [],
    privateValue,
    { ...claudeStage, stage: privateValue },
    { ...claudeStage, code: privateValue },
    { ...claudeStage, profileHash: privateValue },
    { ...claudeStage, namespaceHash: null },
    { ...claudeStage, commandHash: privateValue },
    { ...claudeStage, error: privateValue },
    { ...claudeStage, code: undefined },
  ];
  const foreign = [
    { v: 2 },
    { process: 'renderer' },
    { level: 'warn' },
    { namespace: 'Host:OpenCodeMetadata' },
    { message: privateValue },
  ];
  const rotated = claudeStageLog(claudeStage) + createCheckLog(check);
  const current =
    '{broken\n' +
    invalid.map((value) => claudeStageLog(value)).join('') +
    foreign.map((value) => claudeStageLog(claudeStage, value)).join('') +
    claudeStageLog(held, { extra: privateValue }) +
    claudeStageLog(cleanup);
  await writeFile(path.join(logs, 'app-errors.1.ndjson'), rotated);
  await writeFile(path.join(logs, 'app-errors.ndjson'), current);
  const receipt = await readCreateCheckDiagnostics(userData);
  assert.deepEqual(receipt.checks, [check]);
  assert.deepEqual(
    receipt.claudeStages,
    [claudeStage, held, cleanup].map(({ stage, code }) => ({ stage, code }))
  );
  assert.equal(receipt.claudeStagesTruncated, false);
  for (const value of [
    privateValue,
    claudeStage.profileHash,
    claudeStage.namespaceHash,
    held.commandHash,
  ])
    assert(!JSON.stringify(receipt).includes(value));
  assert.equal(await readFile(path.join(logs, 'app-errors.1.ndjson'), 'utf8'), rotated);
  assert.equal(await readFile(path.join(logs, 'app-errors.ndjson'), 'utf8'), current);
});

test('Claude evidence keeps the original file and line budgets plus a bounded stage tail', async (t) => {
  const { userData, logs } = await createCheckFixture(t, 'anthropic-compatible-status-state-');
  const last = {
    ...claudeStage,
    stage: 'host-probe-result',
    code: 'claude.probe.refused.result-invalid',
  };
  await writeFile(path.join(logs, 'app-errors.1.ndjson'), claudeStageLog(claudeStage).repeat(64));
  await writeFile(path.join(logs, 'app-errors.ndjson'), claudeStageLog(last));
  const overflow = await readCreateCheckDiagnostics(userData);
  assert.deepEqual(overflow.claudeStages, [
    ...Array(63).fill({ stage: claudeStage.stage, code: claudeStage.code }),
    { stage: last.stage, code: last.code },
  ]);
  assert.equal(overflow.claudeStagesTruncated, true);
  await writeFile(path.join(logs, 'app-errors.1.ndjson'), Buffer.alloc(2 * 1024 * 1024 + 1));
  const row = claudeStageLog(last).trimEnd(),
    exact = Buffer.alloc(2 * 1024 * 1024, 32);
  exact.write(row.padEnd(16_384) + '\n' + row.padEnd(16_385) + '\n');
  await writeFile(path.join(logs, 'app-errors.ndjson'), exact);
  const bounded = await readCreateCheckDiagnostics(userData);
  assert.deepEqual(bounded.files, [
    { kind: 'rotated', state: 'refused' },
    { kind: 'current', state: 'read' },
  ]);
  assert.deepEqual(bounded.claudeStages, [{ stage: last.stage, code: last.code }]);
  assert.equal(bounded.claudeStagesTruncated, false);
  const original = await createCheckFixture(t);
  await writeFile(path.join(original.logs, 'app-errors.ndjson'), claudeStageLog(claudeStage));
  assert.deepEqual(await readCreateCheckDiagnostics(original.userData), {
    schemaVersion: 1,
    observationOnly: true,
    files: [
      { kind: 'rotated', state: 'missing' },
      { kind: 'current', state: 'read' },
    ],
    checks: [],
    truncated: false,
    createCheckDetails: [],
    createCheckDetailsTruncated: false,
    windowsLaunchRefusals: [],
    windowsLaunchRefusalsTruncated: false,
    runtimeOpenRefusals: [],
    runtimeOpenRefusalsTruncated: false,
  });
});

// The packaged TEST profile retains closed native launch refusals independently
// of Claude cleanup status. Unknown fields are discarded before artifact output.
test('compatible profile projects bounded native Windows launch refusal evidence', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'anthropic-compatible-status-state-'));
  const userData = path.join(root, 'user-data');
  try {
    await mkdir(path.join(userData, 'logs'), { recursive: true });
    const value = {
      phase: 'prepare',
      reason: 'preparation-failed',
      dispatched: true,
      staged: true,
      rootCaptured: false,
      deadlineExpired: null,
      checkSite: 'after-reply',
    };
    const record = (v) =>
      JSON.stringify({
        v: 1,
        process: 'main',
        level: 'diagnostic',
        namespace: 'Host:WindowsLaunch',
        message: 'Windows launch refusal ' + JSON.stringify(v),
      });
    await writeFile(
      path.join(userData, 'logs', 'app-errors.ndjson'),
      [
        record(value),
        record({ ...value, secret: 'excluded' }),
        ...Array(65).fill(record(value)),
      ].join('\n')
    );
    const receipt = await readCreateCheckDiagnostics(userData);
    assert.equal(receipt.windowsLaunchRefusals.length, 64);
    assert.equal(receipt.windowsLaunchRefusalsTruncated, true);
    assert.ok(
      receipt.windowsLaunchRefusals.every((row) => JSON.stringify(row) === JSON.stringify(value))
    );
    assert.equal(JSON.stringify(receipt).includes('excluded'), false);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

// Synchronous launch verification can stall before native allocation begins.
// The original TEST log exposes finite phase timing without executable identity.
test('compatible profile projects only closed Windows preallocation timings', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'anthropic-compatible-status-state-'));
  const userData = path.join(root, 'user-data');
  try {
    await mkdir(path.join(userData, 'logs'), { recursive: true });
    const value = { phase: 'target-verified', elapsedMs: 123 };
    const record = (v) =>
      JSON.stringify({
        v: 1,
        process: 'main',
        level: 'diagnostic',
        namespace: 'Host:WindowsLaunch',
        message: 'Windows preallocation timing ' + JSON.stringify(v),
      });
    await writeFile(
      path.join(userData, 'logs', 'app-errors.ndjson'),
      [record({ ...value, path: 'excluded' }), ...Array(65).fill(record(value))].join('\n')
    );
    const result = await readCreateCheckDiagnostics(userData);
    assert.equal(result.windowsPreallocationTimings.length, 64);
    assert.equal(result.windowsPreallocationTimingsTruncated, true);
    assert.ok(
      result.windowsPreallocationTimings.every(
        (row) => JSON.stringify(row) === JSON.stringify(value)
      )
    );
    assert.equal(JSON.stringify(result).includes('excluded'), false);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

// Main allocation observations precede any staged native root or process input.
// The collector keeps closed phase timings and excludes unrelated private fields.
test('compatible profile retains bounded Main allocation phase observations', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'anthropic-compatible-status-state-'));
  const userData = path.join(root, 'user-data');
  try {
    await mkdir(path.join(userData, 'logs'), { recursive: true });
    const value = { phase: 'launcher-selection-returned', elapsedMs: 12 };
    const record = (v) =>
      JSON.stringify({
        v: 1,
        process: 'main',
        level: 'diagnostic',
        namespace: 'Host:WindowsAllocation',
        message: 'Windows Main allocation timing ' + JSON.stringify(v),
      });
    await writeFile(
      path.join(userData, 'logs', 'app-errors.ndjson'),
      [record({ ...value, source: 'private' }), ...Array(65).fill(record(value))].join('\n')
    );
    const receipt = await readCreateCheckDiagnostics(userData);
    assert.equal(receipt.windowsMainAllocationTimings.length, 64);
    assert.equal(receipt.windowsMainAllocationTimingsTruncated, true);
    assert.ok(
      receipt.windowsMainAllocationTimings.every((v) => JSON.stringify(v) === JSON.stringify(value))
    );
    assert.equal(JSON.stringify(receipt).includes('private'), false);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

// Windows source refusal records contain only closed relations and guard categories.
// The collector rejects private additions and unknown categories, retaining at most sixteen original observations.
test('compatible profile projects bounded source refusal relations without private fields', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'anthropic-compatible-status-state-'));
  const userData = path.join(root, 'user-data');
  try {
    await mkdir(path.join(userData, 'logs'), { recursive: true });
    const guard = {
      stage: 'guard',
      checkSite: 'prepared-references',
      code: 'unknown',
      recipeCount: 1,
      filterCounts: [6, 6, 6, 1, 0],
    };
    const relation = {
      stage: 'association',
      provider: 'claude',
      originKind: 'management',
      associationPresent: true,
      connectionMatches: false,
      transportMatches: true,
      inheritedTransportMatches: true,
      mismatch: 'transport',
    };
    const record = (value) =>
      JSON.stringify({
        v: 1,
        process: 'main',
        level: 'diagnostic',
        namespace: 'Host:WindowsSourceSelection',
        message: 'Windows source selection refusal ' + JSON.stringify(value),
      });
    await writeFile(
      path.join(userData, 'logs', 'app-errors.ndjson'),
      [
        record({ ...guard, source: 'TEST-private-excluded' }),
        record({ ...guard, checkSite: 'TEST-private-excluded' }),
        record({ ...relation, raw: 'TEST-private-excluded' }),
        ...Array(17).fill(record(guard)),
        record(relation),
      ].join('\n')
    );
    const receipt = await readCreateCheckDiagnostics(userData);
    assert.equal(receipt.windowsSourceSelectionRefusals.length, 16);
    assert.equal(receipt.windowsSourceSelectionRefusalsTruncated, true);
    assert.deepEqual(receipt.windowsSourceSelectionRefusals.at(-1), relation);
    assert.ok(
      receipt.windowsSourceSelectionRefusals
        .slice(0, -1)
        .every((row) => JSON.stringify(row) === JSON.stringify(guard))
    );
    assert.equal(JSON.stringify(receipt).includes('TEST-private-excluded'), false);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

// Create refusal detail retains only its original closed phase, code and function category.
for (const prefix of ['anthropic-compatible-status-state-', 'TEST-oc-']) {
  test(`Create details preserve authorization category and bound both log files: ${prefix}`, async (t) => {
    const { userData, logs } = await createCheckFixture(t, prefix);
    const first = { stage: 'prepare', reason: 'forbidden', site: 'registry', elapsedMs: null };
    const last = { ...first, site: 'source-refresh', elapsedMs: 123_457 };
    const line = (value) =>
      createCheckLog(value, { message: 'Create check detail ' + JSON.stringify(value) });
    await writeFile(path.join(logs, 'app-errors.1.ndjson'), line(first).repeat(8));
    await writeFile(path.join(logs, 'app-errors.ndjson'), line(last).repeat(16));
    const receipt = await readCreateCheckDiagnostics(userData);
    assert.deepEqual(receipt.createCheckDetails, Array.from({ length: 16 }, () => last));
    assert.equal(receipt.createCheckDetailsTruncated, true);
    assert.deepEqual(receipt.checks, []);
  });

  test(`Create detail rejects private fields and foreign rows: ${prefix}`, async (t) => {
    const { userData, logs } = await createCheckFixture(t, prefix);
    const valid = { stage: 'prepare', reason: 'forbidden', site: 'registry', elapsedMs: 0 };
    const row = (value, overrides = {}) =>
      createCheckLog(value, {
        message: 'Create check detail ' + JSON.stringify(value),
        ...overrides,
      });
    const values = [
      row({ ...valid, stage: 'TEST-private' }),
      row({ ...valid, reason: 'TEST-private' }),
      row({ ...valid, site: 'TEST-private-path' }),
      row({ ...valid, elapsedMs: 'TEST-private' }),
      row({ ...valid, elapsedMs: -1 }),
      row({ ...valid, source: 'TEST-private' }),
      row(valid, { namespace: 'TEST-private' }),
      row(valid, { process: 'renderer' }),
      row(valid, { level: 'warn' }),
      row(valid, { v: 2 }),
    ].join('');
    await writeFile(path.join(logs, 'app-errors.ndjson'), values);
    const receipt = await readCreateCheckDiagnostics(userData);
    assert.deepEqual(receipt.createCheckDetails, []);
    assert.equal(receipt.createCheckDetailsTruncated, false);
    assert(!JSON.stringify(receipt).includes('TEST-private'));
  });
}

test('Create action refusals before and after submit keep only closed codes', async (t) => {
  const { userData, logs } = await createCheckFixture(t);
  const detail = (value) =>
    createCheckLog(value, { message: 'Create check detail ' + JSON.stringify(value) });
  const create = { stage: 'create', reason: 'invalid-binding', site: 'create-request', elapsedMs: null };
  const submit = { stage: 'submit', reason: 'request-timeout', site: 'unknown', elapsedMs: null };
  await writeFile(
    path.join(logs, 'app-errors.ndjson'),
    createCheckLog({ stage: 'create', reason: 'unavailable' }) +
      detail(create) +
      createCheckLog({ stage: 'submit', reason: 'unavailable' }) +
      detail(submit) +
      detail({ ...create, site: 'TEST-private-site' }) +
      detail({ ...submit, reason: 'TEST-private-reason' }) +
      createCheckLog({ stage: 'TEST-private-stage', reason: 'unavailable' })
  );
  const receipt = await readCreateCheckDiagnostics(userData);
  assert.deepEqual(receipt.checks, [
    { stage: 'create', reason: 'unavailable' },
    { stage: 'submit', reason: 'unavailable' },
  ]);
  assert.deepEqual(receipt.createCheckDetails, [create, submit]);
  assert(!JSON.stringify(receipt).includes('TEST-private'));
});

test('app log census keeps only counts, names and leading plain words', async (t) => {
  const { userData, logs } = await createCheckFixture(t);
  const row = (message, overrides = {}) =>
    JSON.stringify({ v: 1, process: 'main', level: 'error', namespace: 'IPC:teams', message,
      t: '2026-12-17T10:00:00.000Z', ...overrides }) + '\n';
  await writeFile(
    path.join(logs, 'app-errors.ndjson'),
    row('Failed to create team C:\\Users\\TEST-private\\x TOKEN=TEST-private') +
      row('Failed to create team /home/TEST-private', { t: '2026-12-17T10:00:07.400Z' }) +
      row('TEST-private-0123 secret', { namespace: 'TEST private/path', level: 'diagnostic' }) +
      row('ignored', { process: 'TEST-private' }) +
      '{broken TEST-private\n'
  );
  const receipt = await readAppLogCensus(userData);
  assert.deepEqual(receipt.rows, [
    { process: 'main', level: 'error', namespace: 'IPC:teams', label: 'Failed to create team',
      count: 2, firstS: 0, lastS: 7 },
    { process: 'main', level: 'diagnostic', namespace: '<other>', label: '<other>',
      count: 1, firstS: 0, lastS: 0 },
  ]);
  assert(!JSON.stringify(receipt).includes('TEST-private'));
  const other = await createCheckFixture(t, 'other-TEST-oc-');
  await writeFile(path.join(other.logs, 'app-errors.ndjson'), row('Failed'));
  assert.deepEqual((await readAppLogCensus(other.userData)).rows, []);
});

test('Create detail refuses unrelated profiles', async (t) => {
  const { userData, logs } = await createCheckFixture(t, 'other-TEST-oc-');
  const value = { stage: 'prepare', reason: 'forbidden', site: 'registry', elapsedMs: 0 };
  await writeFile(
    path.join(logs, 'app-errors.ndjson'),
    createCheckLog(value, { message: 'Create check detail ' + JSON.stringify(value) })
  );
  const receipt = await readCreateCheckDiagnostics(userData);
  assert.equal(Object.hasOwn(receipt, 'createCheckDetails'), false);
  assert.deepEqual(receipt.files, [
    { kind: 'rotated', state: 'refused' },
    { kind: 'current', state: 'refused' },
  ]);
});

test('history failure keeps closed Host request and preparation timing rows', async (t) => {
  const { userData, logs } = await createCheckFixture(t, 'project-team-desktop-');
  const host = (value) => createCheckLog(value, { namespace: 'TEST:HostStartup',
    message: 'Host startup observation ' + JSON.stringify(value) });
  const startup = { phase: 'ready', kind: 'handshake', observation: 3, elapsedMs: 900 };
  const admitted = { phase: 'request-admitted', kind: 'rpc', method: 'team.launch.probe.start',
    observation: 1, elapsedMs: 300000 };
  const prepared = { ordinal: 1, stage: 'prepared', edge: 'return', atMs: 40, elapsedMs: 30 };
  await writeFile(path.join(logs, 'app-errors.ndjson'),
    host(startup) + host(admitted) +
      host({ ...admitted, method: 'TEST-private.method' }) +
      host({ ...startup, path: 'TEST-private' }) +
      createCheckLog({}, { namespace: 'Host:Preparation', message: 'Host preparation timing ' +
        JSON.stringify({ ...prepared, authorityCount: 0, hostPid: 7 }) }));
  const receipt = await readCreateCheckDiagnostics(userData);
  assert.deepEqual(receipt.hostRequests, [startup, admitted]);
  assert.deepEqual(receipt.hostPreparation, [prepared]);
  assert(!JSON.stringify(receipt).includes('TEST-private'));
});

// The history budget failure can stall before its original model checks return.
// Only its exact disposable profile retains the existing closed stages and omits private join hashes.
test('history budget failure admits only its exact TEST profile and projects private preflight logs', async (t) => {
  for (const prefix of ['project-team-desktop-', 'other-project-team-desktop-',
    'project-team-desktop-extra-', 'project-team-desktop-TEST']) {
    const { userData, logs } = await createCheckFixture(t, prefix);
    const bytes = claudeStageLog(claudeStage) +
      createCheckLog({ stage: 'prepare', reason: 'held' }) +
      createCheckLog({ stage: 'prepare', reason: 'budget-blocked', site: 'model-preparation' },
        { message: 'Create check detail ' + JSON.stringify({
          stage: 'prepare', reason: 'budget-blocked', site: 'model-preparation', elapsedMs: 9,
        }) });
    await writeFile(path.join(logs, 'app-errors.ndjson'), bytes);
    const receipt = await readCreateCheckDiagnostics(userData);
    const valid = prefix === 'project-team-desktop-';
    assert.deepEqual(receipt.claudeStages, valid
      ? [{ stage: 'host-probe-entry', code: 'claude.probe.started' }] : undefined);
    assert.deepEqual(receipt.checks, valid ? [{ stage: 'prepare', reason: 'held' }] : []);
    assert.deepEqual(receipt.createCheckDetails, valid
      ? [{ stage: 'prepare', reason: 'budget-blocked', site: 'model-preparation', elapsedMs: 9 }]
      : undefined);
    assert.equal(receipt.observationOnly, true);
    assert(!JSON.stringify(receipt).includes(claudeStage.profileHash));
    assert(!JSON.stringify(receipt).includes(claudeStage.namespaceHash));
    assert(!JSON.stringify(receipt).includes(userData));
    assert.equal(await readFile(path.join(logs, 'app-errors.ndjson'), 'utf8'), bytes);
  }
});


// The real metadata workflow installs native V1 1.19.5.
// Its generated manifest must advertise that version so Host discovery can compare the same executable.
test('real native workflow fixture advertises the currently installed qualified V1 version', async (t) => {
  // Windows TEMP may use an 8.3 alias; establish the same canonical root required by the unchanged private ACL fixture.
  const root = await realpath(await mkdtemp(path.join(tmpdir(), 'opencode-diagnostics-e2e-')));
  t.after(() => rm(root, { recursive: true, force: true }));
  const repository = path.join(root, 'repository');
  const runtime = path.join(repository, 'resources', 'runtime');
  await mkdir(runtime, { recursive: true });
  const binaryName = process.platform === 'win32' ? 'runtime.exe' : 'runtime';
  await writeFile(path.join(repository, 'runtime.lock.json'), JSON.stringify({
    version: 'TEST-runtime-pin', assets: { [process.platform + '-' + process.arch]: { binaryName } },
  }));
  await writeFile(path.join(runtime, 'VERSION'), 'TEST-runtime-pin');
  await writeFile(path.join(runtime, binaryName), 'TEST-runtime-file');
  const opencode = path.join(root, process.platform === 'win32' ? 'opencode.exe' : 'opencode');
  await writeFile(opencode, 'TEST-native-file');
  const before = process.env.REAL_OPENCODE_TEST_BINARY;
  process.env.REAL_OPENCODE_TEST_BINARY = opencode;
  try {
    const data = { root, userData: path.join(root, 'user-data'), bin: path.join(root, 'bin'),
      temp: path.join(root, 'tmp') };
    await prepareRealRuntimeFixture(data, repository);
    const installed = JSON.parse(await readFile(data.openCodeManifest, 'utf8'));
    assert.equal(installed.version, '1.19.5');
    assert.equal(installed.binaryPath, opencode);
    assert.equal(data.realRuntime, true);
  } finally {
    if (before === undefined) delete process.env.REAL_OPENCODE_TEST_BINARY;
    else process.env.REAL_OPENCODE_TEST_BINARY = before;
  }
});

// TEST profile projection exports only closed refusal facts and bounds their history.
test('synthetic TEST profile projects bounded launch and runtime open refusals', async (t) => {
  const { userData, logs } = await createCheckFixture(t);
  const record = (namespace, prefix, value) => JSON.stringify({
    v: 1, process: 'main', level: 'diagnostic', namespace, message: prefix + ' ' + JSON.stringify(value),
  });
  const launch = { phase: 'launch-chunk', reason: 'unknown', dispatched: true, staged: false,
    rootCaptured: false, deadlineExpired: null, checkSite: null };
  const open = { source: 'runtime', phase: 'driver-open', category: 'unknown', profileHash: 'a'.repeat(64),
    configurationHash: 'b'.repeat(64), observedAtMs: 1, hostPid: 1 };
  await writeFile(path.join(logs, 'app-errors.ndjson'), [
    ...Array(65).fill(record('Host:WindowsLaunch', 'Windows launch refusal', launch)),
    ...Array(65).fill(record('Host:RuntimeOpen', 'Runtime open refusal', open)),
    record('Host:RuntimeOpen', 'Runtime open refusal', { ...open, phase: 'invalid-phase' }),
    record('Host:RuntimeOpen', 'Runtime open refusal', { ...open, secret: 'TEST-private' }),
  ].join('\n'));
  const result = await readCreateCheckDiagnostics(userData);
  assert.equal(result.windowsLaunchRefusals.length, 64);
  assert.equal(result.windowsLaunchRefusalsTruncated, true);
  assert.equal(result.runtimeOpenRefusals.length, 64);
  assert.equal(result.runtimeOpenRefusalsTruncated, true);
  assert.deepEqual(result.runtimeOpenRefusals[0], { source: 'runtime', phase: 'driver-open', category: 'unknown' });
  assert(!JSON.stringify(result).includes('TEST-private'));
});

test('synthetic TEST profile rejects malformed runtime open metadata', async (t) => {
  const { userData, logs } = await createCheckFixture(t);
  const value = { source: 'runtime', phase: 'driver-open', category: 'unknown',
    profileHash: 'a'.repeat(64), configurationHash: 'b'.repeat(64), observedAtMs: 1, hostPid: 1 };
  const invalid = [
    { hostPid: 0 }, { hostPid: -1 }, { hostPid: 1.5 }, { hostPid: '1' },
    { observedAtMs: -1 }, { observedAtMs: 1.5 }, { observedAtMs: '1' },
    { profileHash: 'bad' }, { profileHash: 'A'.repeat(64) },
    { configurationHash: 'bad' }, { configurationHash: 'B'.repeat(64) },
    { source: 'runtime', phase: 'selection' }, { category: 'secret' }, { secret: 'private' },
  ];
  await writeFile(path.join(logs, 'app-errors.ndjson'), invalid.map((fields) => JSON.stringify({
    v: 1, process: 'main', level: 'diagnostic', namespace: 'Host:RuntimeOpen',
    message: 'Runtime open refusal ' + JSON.stringify({ ...value, ...fields }),
  })).join('\n'));
  const result = await readCreateCheckDiagnostics(userData);
  assert.deepEqual(result.runtimeOpenRefusals, []);
  assert.equal(result.runtimeOpenRefusalsTruncated, false);
  assert(!JSON.stringify(result).includes('private'));
});

test('Windows synthetic custody projection retains only opted-in closed launch timings', async (t) => {
  const { userData, logs } = await createCheckFixture(t);
  const at = '2026-12-27T10:11:12.345Z';
  const resume = { operation: 'resume', budgetMs: 3618, executedMs: 2608,
    lateForDeadline: false, status: 'completed', outcome: 'running' };
  const overdue = { operation: 'prepare', executedMs: 4250, pendingPhases: [] };
  const record = (label, value, time = at) => JSON.stringify({
    v: 1, process: 'main', level: 'diagnostic', namespace: 'Host:MainTiming', t: time,
    message: `Main custody operation ${label} ${JSON.stringify(value)}`,
  });
  await writeFile(path.join(logs, 'app-errors.ndjson'), [
    record('timing', resume),
    record('overdue', overdue),
    record('timing', { ...resume, operation: 'stop' }),
    record('timing', { ...resume, secret: 'TEST-private' }),
    record('timing', resume, 'TEST-private'),
  ].join('\n'));
  assert.equal((await readCreateCheckDiagnostics(userData)).mainTiming, undefined);
  const receipt = await readCreateCheckDiagnostics(userData, { includeWindowsCustody: true });
  assert.deepEqual(receipt.mainTiming, [
    { kind: 'custody', at, ...resume },
    { kind: 'overdue', at, ...overdue },
  ]);
  assert.equal(receipt.mainTimingTruncated, false);
});


test('Windows custody evidence keeps closed staging timings between allocation and prepare', async (t) => {
  const { userData, logs } = await createCheckFixture(t);
  const row = (namespace, message, value) => JSON.stringify({
    v: 1, process: 'main', level: 'diagnostic', namespace, t: '2026-12-27T10:11:12.345Z',
    message: message + JSON.stringify(value),
  });
  await writeFile(path.join(logs, 'app-errors.ndjson'), [
    row('Host:WindowsLaunch', 'Windows preallocation timing ', { phase: 'remote-launch-chunk', elapsedMs: 612 }),
    row('Host:WindowsLaunch', 'Windows preallocation timing ', { phase: 'remote-prepare', elapsedMs: 18_950 }),
    row('Host:WindowsLaunch', 'Windows preallocation timing ', { phase: 'remote-prepare', elapsedMs: 7, secret: 'TEST-private' }),
    row('Host:WindowsAllocation', 'Windows Main allocation timing ', { phase: 'retained', elapsedMs: 140 }),
  ].join('\n'));
  const plain = await readCreateCheckDiagnostics(userData);
  assert.equal(plain.windowsPreallocationTimings, undefined);
  const receipt = await readCreateCheckDiagnostics(userData, { includeWindowsCustody: true });
  assert.deepEqual(receipt.windowsPreallocationTimings, [
    { phase: 'remote-launch-chunk', elapsedMs: 612 },
    { phase: 'remote-prepare', elapsedMs: 18_950 },
  ]);
  assert.deepEqual(receipt.windowsMainAllocationTimings, [{ phase: 'retained', elapsedMs: 140 }]);
  assert.deepEqual(receipt.hostRequests, []);
  assert(!JSON.stringify(receipt).includes('private'));
});

test('synthetic Windows evidence retains only ordered resume request-builder budgets', async (t) => {
  const { userData, logs } = await createCheckFixture(t);
  const value = { phase: 'resume', reason: 'launch-deadline', dispatched: true, staged: true,
    rootCaptured: true, deadlineExpired: true, checkSite: 'request-builder', resumeBudgetMs: [20, 8, -3] };
  await writeFile(path.join(logs, 'app-errors.ndjson'), [
    value,
    { ...value, resumeBudgetMs: [8, 20, -3] },
    { ...value, resumeBudgetMs: [20, 8, -3, 'private'] },
    { ...value, checkSite: 'after-owner' },
  ].map((row) => JSON.stringify({
    v: 1, process: 'main', level: 'diagnostic', namespace: 'Host:WindowsLaunch',
    message: 'Windows launch refusal ' + JSON.stringify(row),
  })).join('\n'));
  assert.deepEqual((await readCreateCheckDiagnostics(userData)).windowsLaunchRefusals, [value]);
});

test('Windows custody evidence retains only closed launch hold rows', async () => {
  const { mkdir, mkdtemp, realpath, rm, writeFile } = await import('node:fs/promises');
  const os = await import('node:os'), path = await import('node:path');
  const { readCreateCheckDiagnostics } = await import('./real-runtime-diagnostics.mjs');
  const base = await mkdtemp(path.join(await realpath(os.tmpdir()), 'TEST-holds-'));
  const userData = path.join(base, 'TEST-oc-AbC123', 'user-data');
  await mkdir(path.join(userData, 'logs'), { recursive: true });
  const row = (message) => JSON.stringify({ v: 1, process: 'main', level: 'diagnostic',
    namespace: 'Feature:AgentBackendLaunchHold', message, t: new Date().toISOString() });
  const held = { operation: 'team.roster.read', source: 'main', name: 'Error', code: null, outcome: null,
    message: 'Host saved configuration unavailable', frames: ['readConfiguration'] };
  try {
    await writeFile(path.join(userData, 'logs', 'app-errors.ndjson'), [
      row('Launch operation held ' + JSON.stringify(held)),
      row('Launch operation held ' + JSON.stringify({ ...held, message: 'TEST-private-secret' })),
      row('Launch operation held {"operation":"team.roster.read","secret":1}'),
    ].join('\n') + '\n');
    const retained = await readCreateCheckDiagnostics(userData, { includeWindowsCustody: true });
    assert.deepEqual(retained.launchHolds, [held]);
    assert.equal(retained.launchHoldsTruncated, false);
    assert.equal((await readCreateCheckDiagnostics(userData)).launchHolds, undefined);
  } finally {
    await rm(base, { recursive: true, force: true });
  }
});
