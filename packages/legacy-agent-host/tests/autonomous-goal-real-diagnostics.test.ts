// Owned TEST inputs and controlled Host only; no native executable, account or model.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { GOAL_DIAGNOSTIC_LIMITS, goalProposalHoldDiagnostics, goalRuntimeDiagnostics, goalTeamCommandDiagnostics, goalTransportEnvironment } from './fixtures/real-vendor/goal-diagnostics.ts';
import { eventually, goalHost, success } from './fixtures/autonomous-goal-host.ts';
import type { RuntimeActivityEvent } from '../dist/runtime/activityContracts.js';
import type { TeamCommandEntry } from '../dist/team/commandEntries.js';
import type { MemberWorkSyncStatus } from '../dist/work-sync/policy/contracts/types.js';

const event = (sequence: number, data: RuntimeActivityEvent['data']): RuntimeActivityEvent => ({
  sequence, eventId: `TEST-event-${sequence}`, observedAt: '2026-11-27T23:42:05.000Z',
  inputId: 'TEST-original-input', operationRef: 'TEST-original-operation', data,
});

test('goal transport copies only explicit existing proxy and CA keys without changing empty values or bypass rules', () => {
  const source = Object.freeze({
    HTTPS_PROXY: 'http://TEST-proxy.invalid:8443', https_proxy: '', HTTP_PROXY: '',
    ALL_PROXY: 'socks5://TEST-proxy.invalid:1080', all_proxy: undefined,
    NO_PROXY: ' localhost,127.0.0.1,::1,.internal ', no_proxy: '',
    SSL_CERT_FILE: '/TEST-ca.pem', SSL_CERT_DIR: '', NODE_EXTRA_CA_CERTS: '/TEST-node-ca.pem',
    HOME: '/TEST-account', PATH: '/TEST-bin', CODEX_HOME: '/TEST-auth',
    OPENAI_API_KEY: 'TEST-must-not-copy', REAL_CODEX_MODEL: 'TEST-must-not-copy',
    OPENAI_BASE_URL: 'https://TEST-endpoint.invalid', ARBITRARY_SECRET: 'TEST-must-not-copy',
  });
  assert.deepEqual(goalTransportEnvironment(source), {
    HTTP_PROXY: '', HTTPS_PROXY: source.HTTPS_PROXY, ALL_PROXY: source.ALL_PROXY,
    NO_PROXY: source.NO_PROXY, https_proxy: '', no_proxy: '', SSL_CERT_FILE: source.SSL_CERT_FILE,
    SSL_CERT_DIR: '', NODE_EXTRA_CA_CERTS: source.NODE_EXTRA_CA_CERTS,
  });
  assert.equal(source.OPENAI_API_KEY, 'TEST-must-not-copy');
  assert.deepEqual(goalTransportEnvironment({}), {});
  assert.deepEqual(goalTransportEnvironment(Object.create({ HTTPS_PROXY: 'TEST-inherited' }) as Record<string, string>), {});
});

test('original diagnostics retain result identities while excluding model text, tool arguments, stdout and config fields', () => {
  const events = [
    event(1, { kind: 'text', text: 'TEST-MODEL-PRIVATE' }),
    event(2, { kind: 'tool', input: { password: 'TEST-TOOL-PRIVATE' } }),
    event(3, { kind: 'interaction', request: { secret: 'TEST-INTERACTION-PRIVATE' } }),
    event(4, { kind: 'process-output', stream: 'stdout', text: 'TEST-STDOUT-PRIVATE' }),
    event(5, { kind: 'diagnostic', code: 'dependency-unavailable', config: { arbitrary: 'TEST-CONFIG-PRIVATE' } }),
    event(6, { kind: 'gap', reason: 'retention', text: 'TEST-GAP-PRIVATE' }),
    event(7, { kind: 'result', outcome: 'unknown', code: 'unknown', text: 'TEST-RESULT-PRIVATE' }),
  ];
  const result = goalRuntimeDiagnostics({ sequence: 7, events });
  assert.equal(result.status, 'available');
  assert.equal(result.truncated, false);
  assert.deepEqual(result.events.map(row => row.sequence), [5, 6, 7]);
  assert.deepEqual(result.events.at(-1), { sequence: 7, observedAt: events[6]!.observedAt,
    inputId: 'TEST-original-input', operationRef: 'TEST-original-operation',
    data: { kind: 'result', code: 'unknown', outcome: 'unknown' } });
  assert.doesNotMatch(JSON.stringify(result), /PRIVATE/);
  assert.equal(goalRuntimeDiagnostics(undefined).status, 'absent');
});

test('tool diagnostics keep names, refs and closed Team outcomes without copying arguments or result text', () => {
  const failure = { isError: true, content: [{ type: 'text', text: '{"error":{"code":"hold","reason":"evidence-unavailable"}}' }],
    structuredContent: { error: { code: 'hold', reason: 'evidence-unavailable' } } };
  const held = { content: [{ type: 'text', text: JSON.stringify({ phase: 'held', command: { payload: { subject: 'TEST-RESULT-PRIVATE' } } }) }] };
  const events = [
    event(1, { kind: 'tool', messageRef: 'TEST-message', toolRef: 'TEST-call-1', name: 'mcp__team__task_create',
      input: { subject: 'TEST-TOOL-PRIVATE', owner: 'worker' } }),
    event(2, { kind: 'tool-result', toolRef: 'TEST-call-1', isError: true, content: failure }),
    event(3, { kind: 'tool-result', toolRef: 'TEST-call-2', isError: true, content: held }),
    event(4, { kind: 'tool-result', toolRef: 'TEST-call-3', isError: false, content: 'TEST-RESULT-PRIVATE output' }),
    event(5, { kind: 'tool-result', toolRef: 'TEST-call-4', isError: true,
      content: { structuredContent: { error: { code: 'TEST-PRIVATE-CODE' } } } }),
    event(6, { kind: 'tool', toolRef: 'TEST-call-5', name: 'TEST PRIVATE name with spaces', input: {} }),
    event(7, { kind: 'interaction', interactionRef: 'TEST-interaction',
      request: { kind: 'permission', tool: 'apply_patch', input: { patch: 'TEST-INTERACTION-PRIVATE' } } }),
    event(8, { kind: 'tool-result', toolRef: 'TEST-call-6', isError: true,
      content: { structuredContent: { error: { code: 'hold', reason: 'TEST-PRIVATE-REASON' } } } }),
    event(9, { kind: 'tool-result', toolRef: 'TEST-call-7', isError: true,
      content: { structuredContent: { error: { code: 'invalid', reason: 'tasks-incomplete' } } } }),
  ];
  const result = goalRuntimeDiagnostics({ sequence: 9, events });
  assert.deepEqual(result.events.map(row => row.data), [
    { kind: 'tool', toolRef: 'TEST-call-1', name: 'mcp__team__task_create' },
    { kind: 'tool-result', toolRef: 'TEST-call-1', isError: true, code: 'hold', reason: 'evidence-unavailable' },
    { kind: 'tool-result', toolRef: 'TEST-call-2', isError: true, phase: 'held' },
    { kind: 'tool-result', toolRef: 'TEST-call-3', isError: false },
    { kind: 'tool-result', toolRef: 'TEST-call-4', isError: true },
    { kind: 'interaction', requestKind: 'permission', tool: 'apply_patch' },
    // Only a closed reason on a hold leaves; anything else keeps just the closed code.
    { kind: 'tool-result', toolRef: 'TEST-call-6', isError: true, code: 'hold' },
    { kind: 'tool-result', toolRef: 'TEST-call-7', isError: true, code: 'invalid' },
  ]);
  assert.doesNotMatch(JSON.stringify(result), /PRIVATE/);
});

test('receipt keeps only closed Host goal-proposal hold reasons from the whole retained stderr', () => {
  const line = (value: unknown) => `legacy-agent-host: goal-proposal ${JSON.stringify(value)}\n`;
  const stderr = [
    'legacy-agent-host: runtime-open {"phase":"TEST-PRIVATE-runtime"}\n',
    line({ outcome: 'hold', reason: 'evidence-unavailable' }),
    'TEST-PRIVATE unrelated stderr legacy-agent-host: goal-proposal {"outcome":"hold"}\n',
    line({ outcome: 'hold' }),
    line({ outcome: 'hold', reason: 'TEST-PRIVATE-REASON', text: 'TEST-PRIVATE-TEXT' }),
    'legacy-agent-host: goal-proposal {TEST-PRIVATE-malformed\n',
    line({ outcome: 'accepted', reason: 'tasks-incomplete' }),
    line({ outcome: 'hold', reason: 'workspace-shared-writer' }),
  ].join('');
  assert.deepEqual(goalProposalHoldDiagnostics(stderr), { holds: 4, truncated: false,
    reasons: ['evidence-unavailable', 'unspecified', 'unknown', 'workspace-shared-writer'] });
  assert.doesNotMatch(JSON.stringify(goalProposalHoldDiagnostics(stderr)), /PRIVATE/);
  const many = goalProposalHoldDiagnostics(line({ outcome: 'hold', reason: 'inputs-unsettled' }).repeat(65));
  assert.equal(many.holds, 65);
  assert.equal(many.reasons.length, 64);
  assert.equal(many.truncated, true);
});

test('native diagnostic projection redacts held proxy values, credentials, escaped secret suffixes and configuration dumps', () => {
  const secret = 'TEST-held-proxy-private';
  const events = [
    event(1, { kind: 'process-output', stream: 'stderr', text: `TLS connection failed: ${secret}` }),
    event(2, { kind: 'process-output', stream: 'stderr',
      text: 'request https://TEST-user:TEST-password@service.invalid/path?token=TEST-query failed; Authorization: Bearer TEST-bearer' }),
    event(3, { kind: 'process-output', stream: 'stderr',
      text: String.raw`{"access_token":"TEST-prefix\"TEST-secret-suffix","message":"timeout"}` }),
    event(4, { kind: 'process-output', stream: 'stderr', text: 'configuration = { "arbitrary": "TEST-config-value" }' }),
    event(5, { kind: 'diagnostic', code: 'token=TEST-code-secret' }),
  ];
  const result = goalRuntimeDiagnostics({ sequence: 5, events }, [secret, '']);
  const serialized = JSON.stringify(result);
  assert.match(serialized, /TLS connection failed/);
  assert.match(serialized, /redacted/);
  assert.match(serialized, /configuration\/auth\/environment dump hidden/);
  for (const value of [secret, 'TEST-user', 'TEST-password', 'TEST-query', 'TEST-bearer',
    'TEST-prefix', 'TEST-secret-suffix', 'TEST-config-value', 'TEST-code-secret']) assert.ok(!serialized.includes(value), value);
});

test('diagnostic receipts keep the newest bounded events and disclose lost retention or oversized input', () => {
  const events = Array.from({ length: 300 }, (_, index) => event(index + 10,
    { kind: 'process-output', stream: 'stderr', text: 'TEST line ' + index }));
  const result = goalRuntimeDiagnostics({ sequence: 309, events });
  assert.equal(result.truncated, true);
  assert.equal(result.events.length, GOAL_DIAGNOSTIC_LIMITS.events);
  assert.equal(result.events[0]!.sequence, 278);
  assert.equal(result.events.at(-1)!.sequence, 309);
  assert.ok(Buffer.byteLength(JSON.stringify(result)) <= GOAL_DIAGNOSTIC_LIMITS.bytes);
  const oversized = goalRuntimeDiagnostics({ sequence: 1, events: [event(1,
    { kind: 'process-output', stream: 'stderr', text: 'TEST-never-copy'.repeat(4000) })] });
  assert.equal(oversized.truncated, true);
  assert.doesNotMatch(JSON.stringify(oversized), /TEST-never-copy/);
  assert.match(JSON.stringify(oversized), /oversized diagnostic omitted/);
  const unicode = goalRuntimeDiagnostics({ sequence: 40, events: Array.from({ length: 40 }, (_, index) => event(index + 1,
    { kind: 'process-output', stream: 'stderr', text: '界'.repeat(2000) })) });
  assert.equal(unicode.truncated, true);
  assert.ok(unicode.events.length > 0 && unicode.events.length < GOAL_DIAGNOSTIC_LIMITS.events);
  assert.ok(Buffer.byteLength(JSON.stringify(unicode)) <= GOAL_DIAGNOSTIC_LIMITS.bytes);
  assert.equal(unicode.events.at(-1)!.sequence, 40);
});

test('genuine failure diagnostics retain original product and Work Sync receipts without copying their payloads', async t => {
  const f = await goalHost(t, { solo: true });
  await f.open('lead');
  success(await f.rpc('team.execute', { operation: 'message.send', payload: { to: 'lead',
    text: 'TEST-PRIVATE-OBJECTIVE', actionMode: 'do',
    autonomousGoal: { durationHours: 1, maxAttempts: 8 } } }, 'TEST-diagnostic-intake'));
  await eventually(() => f.session().submits.length === 1, 'the original goal input is active');
  const status = await f.tool('lead', 'member_work_sync_status', {
    commandId: 'TEST-diagnostic-status',
  }) as MemberWorkSyncStatus;
  assert.ok(status.reportToken);
  const refused = await f.tool('lead', 'member_work_sync_report', {
    commandId: 'TEST-diagnostic-refused', state: 'blocked', taskIds: [],
    agendaFingerprint: status.agenda.fingerprint, reportToken: status.reportToken,
    note: 'TEST-PRIVATE-REFUSAL',
  }) as { accepted: boolean; code: string };
  assert.equal(refused.accepted, false);
  assert.equal(refused.code, 'blocked_without_evidence');
  const fresh = await f.tool('lead', 'member_work_sync_status', {
    commandId: 'TEST-diagnostic-fresh-status',
  }) as MemberWorkSyncStatus;
  assert.ok(fresh.reportToken);
  const report = await f.tool('lead', 'member_work_sync_report', {
    commandId: 'TEST-diagnostic-report', state: 'blocked', taskIds: [],
    agendaFingerprint: fresh.agenda.fingerprint, reportToken: fresh.reportToken,
    note: 'TEST-PRIVATE-REPORT',
    wait: { kind: 'ci', repository: 'TEST-owner/TEST-repository', runId: '1001',
      expectedCommit: 'a'.repeat(40), horizonAt: new Date(Date.now() + 120_000).toISOString(), status: 'pending' },
  }) as { accepted: boolean; code?: string; message?: string };
  assert.equal(report.accepted, true, JSON.stringify({ code: report.code, message: report.message }));
  const read = () => f.teamStore.fenced(() => f.teamStore.list<TeamCommandEntry>('commands'));
  const originals = read();
  assert.ok(originals.some(entry => 'family' in entry && entry.family === 'work-sync'));
  assert.throws(() => originals.map(entry => (entry as { command: { operation: string } }).command.operation),
    /Cannot read properties of undefined/, 'the frozen original diagnostic fails on real mixed receipts');
  const result = goalTeamCommandDiagnostics(originals);
  assert.equal(result.commandCount, originals.length);
  assert.equal(result.truncated, false);
  assert.deepEqual(result.commands.map(entry => entry.commandId).sort(), originals.map(entry => entry.commandId).sort());
  assert.equal(result.commands.find(entry => entry.commandId === 'TEST-diagnostic-intake')?.family, 'product');
  assert.equal(result.commands.find(entry => entry.commandId === 'TEST-diagnostic-status')?.operation, 'status');
  assert.equal(result.commands.find(entry => entry.commandId === 'TEST-diagnostic-report')?.operation, 'report');
  const acceptedRow = result.commands.find(entry => entry.commandId === 'TEST-diagnostic-report');
  const refusedRow = result.commands.find(entry => entry.commandId === 'TEST-diagnostic-refused');
  assert.ok(acceptedRow && acceptedRow.family === 'work-sync' && 'sourceInputId' in acceptedRow);
  assert.ok(refusedRow && refusedRow.family === 'work-sync' && 'sourceInputId' in refusedRow);
  assert.equal(acceptedRow.phase, 'completed');
  assert.equal(acceptedRow.accepted, true);
  assert.equal(acceptedRow.code, 'accepted');
  assert.equal(refusedRow.phase, 'completed');
  assert.equal(refusedRow.accepted, false);
  assert.equal(refusedRow.code, 'blocked_without_evidence');
  assert.equal(acceptedRow.sourceInputId, f.session().submits[0]!.inputId);
  assert.equal(acceptedRow.sourceOperationRef, f.session().submits[0]!.operationRef);
  assert.equal(acceptedRow.sourceMemberId, 'lead-id');
  assert.doesNotMatch(JSON.stringify(result), /TEST-PRIVATE|reportToken|principalId|inputAuthority/);
  const extra = originals.map(entry => 'family' in entry && entry.family === 'work-sync'
    ? { ...entry, method: 'TEST-PRIVATE-EXTRA-METHOD' } : entry);
  assert.doesNotMatch(JSON.stringify(goalTeamCommandDiagnostics(extra)), /TEST-PRIVATE|method/,
    'known families cannot expose unrelated unvalidated extension fields');
  const unknownCode = originals.map(entry => 'family' in entry && entry.family === 'work-sync' &&
    entry.operation === 'report' ? { ...entry, result: { accepted: false, code: 'TEST-PRIVATE-UNKNOWN-CODE',
      message: 'TEST-PRIVATE-MESSAGE' } } : entry);
  const unknown = goalTeamCommandDiagnostics(unknownCode);
  const unknownRow = unknown.commands.find(entry => entry.commandId === 'TEST-diagnostic-report');
  assert.ok(unknownRow && unknownRow.family === 'work-sync' && 'sourceInputId' in unknownRow);
  assert.equal(unknownRow.code, 'unknown');
  assert.doesNotMatch(JSON.stringify(unknown), /TEST-PRIVATE/);
  assert.deepEqual(read(), originals, 'diagnostic projection does not mutate persisted receipts');
  const bounded = goalTeamCommandDiagnostics(Array.from({ length: 129 }, () => originals[0]!));
  assert.equal(bounded.commandCount, 129);
  assert.equal(bounded.commands.length, 128);
  assert.equal(bounded.truncated, true);
  assert.throws(() => goalTeamCommandDiagnostics([...originals, { ...originals[0]!, family: 'TEST-unknown' } as never]),
    error => (error as { code?: string }).code === 'hold', 'unknown receipt families are not silently omitted');
});
