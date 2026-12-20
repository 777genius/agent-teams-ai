// @vitest-environment node
import {
  linkSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { InternalStorageJsonReplica } from '../../../../src/features/internal-storage/main/infrastructure/InternalStorageJsonReplica';
import { isMemberWorkSyncStoreSnapshot } from '../../../../src/features/member-work-sync/main/infrastructure/JsonMemberWorkSyncStore';
import { recordsToSnapshot } from '../../../../src/features/member-work-sync/main/infrastructure/memberWorkSyncSqliteMappers';
import {
  captureLegacyNativeStop,
  isCurrentLegacyNativeStopRelease,
} from '../../../../src/main/services/team/provisioning/LegacyNativeStopRelease';
import { readLegacyNativeWorkSyncCensus } from '../../../../src/main/services/team/provisioning/LegacyNativeStopWorkSyncCensus';
import {
  recordOwnedUnixProcessGroup,
  recordVerifiedCliProcessRelease,
} from '../../../../src/main/utils/cliProcessCustody';

import type { LegacyNativeTarget } from '../../../../src/main/services/team/provisioning/LegacyNativeStopCensus';
import type { ChildProcess } from 'node:child_process';

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});
type Row = Record<string, unknown>;
const timestamp = '2026-11-19T03:00:00.000Z';
const rootPath = '.member-work-sync';
const journalPath = 'members/team-lead/.member-work-sync/journal.jsonl';
const capabilityPath = 'members/team-lead/.member-work-sync/runtime-admission/capability.json';

function fixture(present = true) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'TEST-native-work-sync-census-')));
  roots.push(root);
  const teamDir = join(root, 'TEST-team');
  mkdirSync(teamDir);
  const target: LegacyNativeTarget = {
    teamName: 'TEST-team',
    leadName: 'team-lead',
    runId: 'TEST-run',
    sessionId: 'TEST-session',
    rootPid: 42101,
  };
  const marker = { present: true, value: 'TEST-incarnation' } as const;
  const secret: Row = {
    schemaVersion: 2,
    secret: 'TEST-private-secret-'.padEnd(43, 'x'),
    teamName: 'test-team',
    incarnation: marker.value,
  };
  const agenda: Row = {
    teamName: target.teamName,
    memberName: target.leadName,
    generatedAt: timestamp,
    fingerprint: 'TEST-fingerprint',
    items: [],
    diagnostics: ['team_runtime_inactive'],
  };
  const revision: Row = {
    incarnation: marker.value,
    lineageId: 'TEST-lineage',
    sequence: 1,
    nonce: 'TEST-nonce',
  };
  const shadow: Row = {
    reconciledBy: 'queue',
    wouldNudge: false,
    fingerprintChanged: false,
    triggerReasons: ['runtime_activity'],
  };
  const status: Row = {
    teamName: target.teamName,
    memberName: target.leadName,
    state: 'inactive',
    agenda,
    statusRevision: revision,
    evaluatedAt: timestamp,
    diagnostics: ['member_or_team_inactive', 'report_token_issued'],
    providerId: 'anthropic',
    reportToken: 'TEST-private-report-token',
    reportTokenExpiresAt: timestamp,
    shadow,
  };
  const metric: Row = {
    id: 'TEST-metric',
    teamName: target.teamName,
    memberName: target.leadName,
    kind: 'status_evaluated',
    state: 'inactive',
    agendaFingerprint: 'TEST-fingerprint',
    recordedAt: timestamp,
    actionableCount: 0,
    providerId: 'anthropic',
    triggerReasons: ['runtime_activity'],
  };
  const snapshot: Row = {
    statuses: [status],
    reportIntents: [],
    outboxItems: [],
    metricEvents: [metric],
    filesToArchive: [],
  };
  const replica: Row = {
    schemaVersion: 1,
    state: 'clean',
    incarnation: marker.value,
    updatedAt: timestamp,
    snapshot,
  };
  const audit = [
    { event: 'queue_enqueued', source: 'event_queue', reason: 'runtime_activity' },
    { event: 'reconcile_started', source: 'reconciler', triggerReasons: ['runtime_activity'] },
    {
      event: 'agenda_loaded',
      source: 'reconciler',
      agendaFingerprint: 'TEST-fingerprint',
      actionableCount: 0,
      providerId: 'anthropic',
      diagnostics: [],
    },
    {
      event: 'team_inactive',
      source: 'reconciler',
      state: 'inactive',
      agendaFingerprint: 'TEST-fingerprint',
      actionableCount: 0,
      providerId: 'anthropic',
      diagnostics: [],
    },
    { event: 'queue_reconciled', source: 'event_queue', triggerReasons: ['runtime_activity'] },
  ].map(
    (row) =>
      ({
        schemaVersion: 1,
        timestamp,
        teamName: target.teamName,
        memberName: target.leadName,
        ...row,
      }) as Row
  );
  const write = (path: string, value: unknown) => {
    mkdirSync(dirname(join(teamDir, path)), { recursive: true });
    writeFileSync(join(teamDir, path), JSON.stringify(value));
  };
  const publish = () => {
    write(`${rootPath}/report-token-secret.json`, secret);
    write(`${rootPath}/sqlite-fallback-replica.json`, replica);
    mkdirSync(dirname(join(teamDir, journalPath)), { recursive: true });
    writeFileSync(
      join(teamDir, journalPath),
      audit.map((row) => JSON.stringify(row)).join('\n') + '\n'
    );
  };
  if (present) publish();
  return {
    root,
    teamDir,
    target,
    marker,
    secret,
    agenda,
    revision,
    shadow,
    status,
    metric,
    snapshot,
    replica,
    audit,
    write,
    publish,
    read: () => readLegacyNativeWorkSyncCensus(teamDir, target, marker),
  };
}

async function emptyReplicaFixture() {
  const f = fixture(false);
  const replicaPath = join(f.teamDir, rootPath, 'sqlite-fallback-replica.json');
  const writer = new InternalStorageJsonReplica(() => replicaPath, isMemberWorkSyncStoreSnapshot);
  // These are the actual mapper and writer used by the unprepared SQLite read path.
  await writer.writeClean(
    f.target.teamName,
    recordsToSnapshot(f.target.teamName, {
      statuses: [],
      reportIntents: [],
      outboxItems: [],
      metricEvents: [],
    })
  );
  const envelope = JSON.parse(readFileSync(replicaPath, 'utf8')) as Row;
  return {
    ...f,
    replicaPath,
    writer,
    envelope,
    read: (markerPresent = false) =>
      readLegacyNativeWorkSyncCensus(
        f.teamDir,
        f.target,
        markerPresent ? f.marker : { present: false }
      ),
  };
}

function caughtUpFixture() {
  const f = fixture(false);
  f.status.state = 'caught_up';
  f.status.diagnostics = ['agenda_empty', 'report_token_issued'];
  f.agenda.diagnostics = [];
  f.shadow.triggerReasons = ['startup_scan'];
  f.metric.state = 'caught_up';
  f.metric.triggerReasons = ['startup_scan'];
  const decision: Row = {
    ...f.audit[3],
    event: 'decision_made',
    state: 'caught_up',
    diagnostics: ['agenda_empty'],
  };
  f.audit.splice(
    0,
    f.audit.length,
    { ...f.audit[1], triggerReasons: ['startup_scan'] },
    f.audit[2]!,
    decision
  );
  f.publish();
  return { ...f, decision };
}

function writeHeadlessGroupCapability(f: ReturnType<typeof fixture>, patch: Row = {}) {
  const runKey = `${f.target.runId}:${f.target.rootPid}`;
  const capability = {
    schemaVersion: 1,
    teamName: f.target.teamName,
    memberName: f.target.leadName,
    processorReady: true,
    groupChatProtocolVersion: 1,
    groupReactionProtocolVersion: 1,
    bootstrapRunId: f.target.runId,
    runtimeRunId: f.target.runId,
    pid: f.target.rootPid,
    groupRunKey: runKey,
    runKey,
    publishedAt: timestamp,
    ...patch,
  };
  f.write(capabilityPath, capability);
  return capability;
}

describe('strict native Stop WorkSync product census', () => {
  it('classifies the exact original group-only capability, not a continuation mailbox', () => {
    const f = fixture();
    const without = f.read();
    const capability = writeHeadlessGroupCapability(f);
    const qualified = f.read();
    expect(qualified).toMatchObject({
      groupCapability: capability,
      files: expect.arrayContaining([capabilityPath]),
    });
    expect(qualified).not.toEqual(without);
    f.write(capabilityPath, { ...capability, publishedAt: '2026-11-19T03:00:01.000Z' });
    expect(f.read()).not.toEqual(qualified);
  });

  it.skipIf(process.platform === 'win32')(
    'requires both the original physical release and WorkSync drain for a retained group capability',
    () => {
      const f = fixture();
      const target = f.target;
      const capability = writeHeadlessGroupCapability(f);
      const child = { pid: target.rootPid } as ChildProcess;
      const birth = {
        pid: target.rootPid,
        parentPid: 1,
        processGroupId: target.rootPid,
        startIdentity: 'TEST-original-birth',
      };
      recordOwnedUnixProcessGroup(child, birth);
      f.write('config.json', {
        name: target.teamName,
        leadAgentId: `${target.leadName}@${target.teamName}`,
        leadSessionId: target.sessionId,
        _backupIdentityId: f.marker.value,
        members: [
          {
            name: target.leadName,
            agentType: 'team-lead',
            agentId: `${target.leadName}@${target.teamName}`,
            providerId: 'anthropic',
          },
        ],
      });
      f.write('members.meta.json', { version: 1, members: [] });
      f.write('team.meta.json', { version: 1, cwd: '/TEST/workspace', createdAt: 1 });
      f.write('launch-state.json', {
        version: 2,
        teamName: target.teamName,
        publicationRunId: target.runId,
        leadSessionId: target.sessionId,
        expectedMembers: [],
        members: {},
      });
      f.write('launch-freshness.json', {
        version: 1,
        teamName: target.teamName,
        kind: 'launch',
        runId: target.runId,
      });
      const attempt = captureLegacyNativeStop(
        f.root,
        {
          teamName: target.teamName,
          runId: target.runId,
          child,
          detectedSessionId: target.sessionId,
          expectedMembers: [],
          allEffectiveMembers: [],
          mixedSecondaryLanes: [],
          request: { providerId: 'anthropic', members: [] },
        },
        () => true,
        true
      );
      if (!attempt) throw new Error('TEST original capture must exist');
      expect(attempt.complete(() => undefined)).toBeNull();
      recordVerifiedCliProcessRelease(child, [birth]);
      expect(attempt.complete()).toBeNull();
      expect(
        attempt.complete(() => {
          throw new Error('TEST undrained');
        })
      ).toBeNull();
      const proof = attempt.complete(() => undefined);
      if (!proof) throw new Error('TEST original release must exist');
      expect(isCurrentLegacyNativeStopRelease(f.teamDir, proof, true)).toBe(true);
      f.write(capabilityPath, { ...capability, publishedAt: '2026-11-19T03:00:01.000Z' });
      expect(isCurrentLegacyNativeStopRelease(f.teamDir, proof, true)).toBe(false);
      f.write(capabilityPath, capability);
      expect(isCurrentLegacyNativeStopRelease(f.teamDir, proof, true)).toBe(true);
    }
  );

  it.each([
    { recoveryProtocolVersion: 2 },
    { runtimeInstanceId: 'TEST-foreign' },
    { teamName: 'TEST-foreign' },
    { memberName: 'TEST-foreign' },
    { processorReady: false },
    { groupChatProtocolVersion: 2 },
    { groupReactionProtocolVersion: 2 },
    { bootstrapRunId: 'TEST-foreign-run' },
    { runtimeRunId: 'TEST-foreign-run' },
    { pid: 42102 },
    { groupRunKey: 'TEST-foreign-run:42101' },
    { runKey: 'TEST-foreign-run:42101' },
    { publishedAt: 'invalid' },
  ])('refuses an unqualified group capability %j', (patch) => {
    const f = fixture();
    writeHeadlessGroupCapability(f, patch);
    expect(f.read).toThrow();
  });

  it.each(['control.json', 'TEST-instance/commands/request.json', 'TEST-instance/acks/reply.json'])(
    'refuses any additional runtime-admission inventory %s',
    (path) => {
      const f = fixture();
      writeHeadlessGroupCapability(f);
      f.write(`members/team-lead/.member-work-sync/runtime-admission/${path}`, {});
      expect(f.read).toThrow();
    }
  );

  it.skipIf(process.platform === 'win32')('refuses a linked original group capability', () => {
    const f = fixture();
    writeHeadlessGroupCapability(f);
    const path = join(f.teamDir, capabilityPath),
      external = join(f.root, 'external-capability');
    renameSync(path, external);
    symlinkSync(external, path);
    expect(f.read).toThrow();
    rmSync(path);
    linkSync(external, path);
    expect(f.read).toThrow();
  });

  it('classifies the current empty startup-scan history without requiring a second reconcile after Stop', () => {
    const f = caughtUpFixture();
    const proof = f.read();
    expect(proof).toMatchObject({ incarnation: f.marker.value, teamName: f.target.teamName });
    expect(JSON.stringify(proof)).not.toMatch(
      /TEST-private|agenda_empty|caught_up|TEST-fingerprint/
    );
    // Historical empty decision remains valid when a later product-only refresh is inactive.
    f.status.state = 'inactive';
    f.status.diagnostics = ['member_or_team_inactive'];
    f.publish();
    expect(f.read()).toEqual(proof);
  });

  it.each([
    [
      'nonempty agenda',
      (f: ReturnType<typeof caughtUpFixture>) => {
        f.agenda.items = [
          {
            taskId: 'TEST-task',
            subject: 'Product change',
            kind: 'work',
            assignee: f.target.leadName,
            priority: 'normal',
            reason: 'assigned',
            evidence: {
              status: 'pending',
              owner: f.target.leadName,
              historyEventIds: ['TEST-product-event'],
            },
          },
        ];
      },
    ],
    [
      'missing shadow',
      (f: ReturnType<typeof caughtUpFixture>) => {
        delete f.status.shadow;
      },
    ],
    [
      'planned nudge',
      (f: ReturnType<typeof caughtUpFixture>) => {
        f.shadow.wouldNudge = true;
      },
    ],
    [
      'missing empty-agenda status diagnostic',
      (f: ReturnType<typeof caughtUpFixture>) => {
        f.status.diagnostics = [];
      },
    ],
    [
      'actionable caught-up metric',
      (f: ReturnType<typeof caughtUpFixture>) => {
        f.metric.actionableCount = 1;
      },
    ],
    [
      'actionable historical metric',
      (f: ReturnType<typeof caughtUpFixture>) => {
        f.metric.state = 'inactive';
        f.metric.actionableCount = 1;
      },
    ],
    [
      'actionable agenda audit',
      (f: ReturnType<typeof caughtUpFixture>) => {
        f.audit[1]!.actionableCount = 1;
      },
    ],
    [
      'actionable decision',
      (f: ReturnType<typeof caughtUpFixture>) => {
        f.decision.actionableCount = 1;
      },
    ],
    [
      'missing decision count',
      (f: ReturnType<typeof caughtUpFixture>) => {
        delete f.decision.actionableCount;
      },
    ],
    [
      'missing decision fingerprint',
      (f: ReturnType<typeof caughtUpFixture>) => {
        delete f.decision.agendaFingerprint;
      },
    ],
    [
      'missing decision diagnostics',
      (f: ReturnType<typeof caughtUpFixture>) => {
        delete f.decision.diagnostics;
      },
    ],
    [
      'missing empty-agenda decision diagnostic',
      (f: ReturnType<typeof caughtUpFixture>) => {
        f.decision.diagnostics = [];
      },
    ],
    [
      'foreign decision source',
      (f: ReturnType<typeof caughtUpFixture>) => {
        f.decision.source = 'event_queue';
      },
    ],
    [
      'foreign decision provider',
      (f: ReturnType<typeof caughtUpFixture>) => {
        f.decision.providerId = 'opencode';
      },
    ],
    [
      'inactive decision',
      (f: ReturnType<typeof caughtUpFixture>) => {
        f.decision.state = 'inactive';
      },
    ],
    [
      'decision task references',
      (f: ReturnType<typeof caughtUpFixture>) => {
        f.decision.taskRefs = [{ taskId: 'TEST-task' }];
      },
    ],
    [
      'decision fields allowed only by the outer audit schema',
      (f: ReturnType<typeof caughtUpFixture>) => {
        f.decision.reason = 'runtime_activity';
      },
    ],
    [
      'unknown audit caught-up state',
      (f: ReturnType<typeof caughtUpFixture>) => {
        f.audit[0]!.state = 'caught_up';
      },
    ],
    [
      'missing envelope incarnation',
      (f: ReturnType<typeof caughtUpFixture>) => {
        delete f.replica.incarnation;
      },
    ],
    [
      'foreign envelope incarnation',
      (f: ReturnType<typeof caughtUpFixture>) => {
        f.replica.incarnation = 'foreign';
      },
    ],
    [
      'foreign status incarnation',
      (f: ReturnType<typeof caughtUpFixture>) => {
        f.revision.incarnation = 'foreign';
      },
    ],
    [
      'foreign secret incarnation',
      (f: ReturnType<typeof caughtUpFixture>) => {
        f.secret.incarnation = 'foreign';
      },
    ],
    [
      'pending report',
      (f: ReturnType<typeof caughtUpFixture>) => {
        f.snapshot.reportIntents = [{ status: 'pending' }];
      },
    ],
    [
      'pending delivery',
      (f: ReturnType<typeof caughtUpFixture>) => {
        f.snapshot.outboxItems = [{ status: 'pending' }];
      },
    ],
    [
      'report receipt',
      (f: ReturnType<typeof caughtUpFixture>) => {
        f.status.pendingReportReceipt = {};
      },
    ],
    [
      'recovery metadata',
      (f: ReturnType<typeof caughtUpFixture>) => {
        f.status.recoveryHealth = {};
      },
    ],
    [
      'runtime admission',
      (f: ReturnType<typeof caughtUpFixture>) => {
        f.status.runtimeAdmission = {};
      },
    ],
    [
      'accepted report',
      (f: ReturnType<typeof caughtUpFixture>) => {
        f.status.lastAcceptedReport = {};
      },
    ],
  ])('refuses empty caught-up history with %s', (_name, change) => {
    const f = caughtUpFixture();
    change(f);
    f.publish();
    expect(f.read).toThrow();
  });

  it('classifies the real clean-empty SQLite replica without inventing native history or a token owner', async () => {
    const f = await emptyReplicaFixture();
    expect(f.envelope).toEqual({
      schemaVersion: 1,
      state: 'clean',
      updatedAt: expect.any(String),
      snapshot: {
        statuses: [],
        reportIntents: [],
        outboxItems: [],
        metricEvents: [],
        filesToArchive: [],
      },
    });
    const proof = f.read() as Row;
    expect(proof).toMatchObject({
      version: 1,
      kind: 'empty-replica',
      teamName: f.target.teamName,
      leadName: f.target.leadName,
      files: [`${rootPath}/sqlite-fallback-replica.json`],
    });
    expect((proof.directories as Row[]).map((value) => value.path)).toEqual(['', rootPath]);
    expect(proof).not.toHaveProperty('incarnation');
    expect(proof).not.toHaveProperty('secretHash');
    expect(JSON.stringify(proof)).not.toContain('updatedAt');
    expect(f.read(true)).toEqual(proof);
  });

  it.each([
    ['statuses', [{}]],
    ['reportIntents', [{}]],
    ['outboxItems', [{}]],
    ['metricEvents', [{}]],
    ['filesToArchive', ['TEST-file']],
    ['unknown', []],
    ['statuses', null],
    ['metricEvents', {}],
  ])('refuses a clean-empty candidate with snapshot %s=%j', async (key, value) => {
    const f = await emptyReplicaFixture();
    (f.envelope.snapshot as Row)[key as string] = value;
    f.write(`${rootPath}/sqlite-fallback-replica.json`, f.envelope);
    expect(f.read).toThrow();
    expect(() => f.read(true)).toThrow();
  });

  it.each([
    ['state', 'dirty'],
    ['schemaVersion', 2],
    ['incarnation', 'TEST-incarnation'],
    ['runtimePid', 123],
    ['updatedAt', 'invalid'],
    ['snapshot', null],
  ])('refuses a clean-empty candidate with envelope %s=%j', async (key, value) => {
    const f = await emptyReplicaFixture();
    f.envelope[key as string] = value;
    f.write(`${rootPath}/sqlite-fallback-replica.json`, f.envelope);
    expect(f.read).toThrow();
    expect(() => f.read(true)).toThrow();
  });

  it('refuses a missing empty-array field and an incomplete native journal or secret', async () => {
    const f = await emptyReplicaFixture();
    delete (f.envelope.snapshot as Row).filesToArchive;
    f.write(`${rootPath}/sqlite-fallback-replica.json`, f.envelope);
    expect(f.read).toThrow();
    expect(() => f.read(true)).toThrow();
    for (const path of [
      `${rootPath}/report-token-secret.json`,
      journalPath,
      'members/foreign/.member-work-sync/journal.jsonl',
      `${rootPath}/unknown.json`,
    ]) {
      const incomplete = await emptyReplicaFixture();
      incomplete.write(path, {});
      expect(incomplete.read).toThrow();
      expect(() => incomplete.read(true)).toThrow();
    }
  });

  it.skipIf(process.platform === 'win32')(
    'keeps fresh file, link and directory fences for the empty replica',
    async () => {
      const f = await emptyReplicaFixture(),
        before = f.read();
      renameSync(join(f.teamDir, rootPath), join(f.root, 'previous-empty'));
      f.write(`${rootPath}/sqlite-fallback-replica.json`, f.envelope);
      expect(f.read()).not.toEqual(before);
      const external = join(f.root, 'external-empty.json');
      renameSync(f.replicaPath, external);
      symlinkSync(external, f.replicaPath);
      expect(f.read).toThrow();
      expect(() => f.read(true)).toThrow();
      rmSync(f.replicaPath);
      linkSync(external, f.replicaPath);
      expect(f.read).toThrow();
      expect(() => f.read(true)).toThrow();
    }
  );

  it('accepts the original inactive solo history but does not return tokens or product content', () => {
    const f = fixture();
    const proof = f.read() as Row;
    expect(proof).toMatchObject({
      version: 1,
      teamName: f.target.teamName,
      leadName: f.target.leadName,
      incarnation: f.marker.value,
    });
    expect(proof.files).toEqual([
      `${rootPath}/report-token-secret.json`,
      `${rootPath}/sqlite-fallback-replica.json`,
      journalPath,
    ]);
    expect(proof.secretHash).toMatch(/^[a-f0-9]{64}$/);
    expect(JSON.stringify(proof)).not.toMatch(
      /TEST-private|TEST-fingerprint|TEST-metric|runtime_activity/
    );
  });

  it('keeps the native projection stable across permitted product task, agenda, metric and audit changes', () => {
    const f = fixture(),
      before = f.read();
    f.write('tasks/TEST-task.json', { id: 'TEST-task', subject: 'New product task after Stop' });
    f.agenda.fingerprint = 'TEST-next-product-fingerprint';
    f.agenda.items = [
      {
        taskId: 'TEST-task',
        subject: 'Product change',
        kind: 'work',
        assignee: f.target.leadName,
        priority: 'normal',
        reason: 'assigned',
        evidence: {
          status: 'pending',
          owner: f.target.leadName,
          historyEventIds: ['TEST-product-event'],
        },
      },
    ];
    f.shadow.fingerprintChanged = true;
    f.shadow.previousFingerprint = 'TEST-fingerprint';
    f.revision.sequence = 2;
    f.revision.nonce = 'TEST-next-nonce';
    f.metric.actionableCount = 1;
    f.metric.kind = 'fingerprint_changed';
    f.audit.push({
      schemaVersion: 1,
      timestamp,
      teamName: f.target.teamName,
      memberName: f.target.leadName,
      event: 'queue_coalesced',
      source: 'event_queue',
      reason: 'task_changed',
      taskRefs: [{ taskId: 'TEST-task', teamName: f.target.teamName }],
    });
    f.publish();
    expect(f.read()).toEqual(before);
    f.status.runtimeAdmission = { state: 'pending', controlRevision: 1 };
    f.publish();
    expect(f.read).toThrow();
  });

  it.each([
    [
      'missing backup incarnation',
      (f: ReturnType<typeof fixture>) => {
        delete f.replica.incarnation;
      },
    ],
    [
      'foreign envelope incarnation',
      (f: ReturnType<typeof fixture>) => {
        f.replica.incarnation = 'foreign';
      },
    ],
    [
      'foreign secret incarnation',
      (f: ReturnType<typeof fixture>) => {
        f.secret.incarnation = 'foreign';
      },
    ],
    [
      'unbound old secret',
      (f: ReturnType<typeof fixture>) => {
        f.secret.schemaVersion = 1;
      },
    ],
    [
      'missing status revision',
      (f: ReturnType<typeof fixture>) => {
        delete f.status.statusRevision;
      },
    ],
    [
      'foreign status incarnation',
      (f: ReturnType<typeof fixture>) => {
        f.revision.incarnation = 'foreign';
      },
    ],
    [
      'foreign lead',
      (f: ReturnType<typeof fixture>) => {
        f.status.memberName = 'foreign';
      },
    ],
    [
      'dirty replica',
      (f: ReturnType<typeof fixture>) => {
        f.replica.state = 'dirty';
      },
    ],
    [
      'unknown live status',
      (f: ReturnType<typeof fixture>) => {
        f.status.state = 'unknown';
      },
    ],
    [
      'pending delivery',
      (f: ReturnType<typeof fixture>) => {
        f.snapshot.outboxItems = [{ status: 'pending' }];
      },
    ],
    [
      'pending report',
      (f: ReturnType<typeof fixture>) => {
        f.snapshot.reportIntents = [{ status: 'pending' }];
      },
    ],
    [
      'pending report receipt',
      (f: ReturnType<typeof fixture>) => {
        f.status.pendingReportReceipt = {};
      },
    ],
    [
      'recovery obligations',
      (f: ReturnType<typeof fixture>) => {
        f.status.recoveryHealth = { schemaVersion: 1, episodes: [] };
      },
    ],
    [
      'planned nudge',
      (f: ReturnType<typeof fixture>) => {
        f.shadow.wouldNudge = true;
      },
    ],
    [
      'unknown revision key',
      (f: ReturnType<typeof fixture>) => {
        f.revision.runtimePid = 12;
      },
    ],
    [
      'unknown agenda key',
      (f: ReturnType<typeof fixture>) => {
        f.agenda.nativeSessionId = 'foreign';
      },
    ],
    [
      'unknown replica key',
      (f: ReturnType<typeof fixture>) => {
        f.replica.runtime = {};
      },
    ],
    [
      'unknown secret key',
      (f: ReturnType<typeof fixture>) => {
        f.secret.runtimePid = 12;
      },
    ],
    [
      'new audit recovery',
      (f: ReturnType<typeof fixture>) => {
        f.audit[0]!.event = 'proof_missing_recovery_scheduled';
      },
    ],
    [
      'foreign audit lead',
      (f: ReturnType<typeof fixture>) => {
        f.audit[0]!.memberName = 'foreign';
      },
    ],
    [
      'unknown audit fields',
      (f: ReturnType<typeof fixture>) => {
        f.audit[0]!.runtimePid = 12;
      },
    ],
  ])('refuses %s without normalizing it into product history', (_name, change) => {
    const f = fixture();
    change(f);
    f.publish();
    expect(f.read).toThrow();
  });

  it('requires explicit original marker and keeps secret/directory replacement in the projection', () => {
    const f = fixture(),
      before = f.read();
    expect(() => readLegacyNativeWorkSyncCensus(f.teamDir, f.target, { present: false })).toThrow();
    expect(() =>
      readLegacyNativeWorkSyncCensus(f.teamDir, f.target, { present: true, value: 'foreign' })
    ).toThrow();
    f.secret.secret = 'TEST-private-replacement-secret'.padEnd(43, 'x');
    f.publish();
    const rotated = f.read();
    expect(rotated).not.toEqual(before);
    renameSync(join(f.teamDir, rootPath), join(f.root, 'old-work-sync'));
    f.publish();
    expect(f.read()).not.toEqual(rotated);
  });

  it('distinguishes absence, complete presence and orphan/partial inventory', () => {
    const f = fixture(false);
    f.write('members/team-lead/member.meta.json', { schemaVersion: 1 });
    expect(f.read()).toBeNull();
    f.publish();
    expect(f.read()).not.toBeNull();
    rmSync(join(f.teamDir, rootPath), { recursive: true });
    expect(f.read).toThrow();
    rmSync(join(f.teamDir, 'members'), { recursive: true });
    f.write(`${rootPath}/report-token-secret.json`, f.secret);
    expect(f.read).toThrow();
  });

  it.each([
    `${rootPath}/unknown.json`,
    `${rootPath}/sqlite-fallback-replica.json.invalid.1`,
    `${journalPath}.1`,
    'members/foreign/.member-work-sync/journal.jsonl',
    'members/TEAM-LEAD/.member-work-sync/journal.jsonl',
    'members/team-lead/nested/.member-work-sync/journal.jsonl',
    '.member-work-sync-alias/journal.jsonl',
    '.Member-Work-Sync/journal.jsonl',
  ])('refuses unqualified or aliased path %s', (path) => {
    const f = fixture();
    f.write(path, {});
    expect(f.read).toThrow();
  });

  it('does not report absence when only a foreign nested journal exists', () => {
    const f = fixture(false);
    f.write('members/foreign/nested/.member-work-sync/journal.jsonl', {});
    expect(f.read).toThrow();
  });

  it.skipIf(process.platform === 'win32')(
    'rejects symlinked and multiply linked canonical artifacts and member directories',
    () => {
      for (const path of [`${rootPath}/report-token-secret.json`, journalPath]) {
        const f = fixture(),
          target = join(f.root, 'external-file');
        renameSync(join(f.teamDir, path), target);
        symlinkSync(target, join(f.teamDir, path));
        expect(f.read).toThrow();
        rmSync(join(f.teamDir, path));
        linkSync(target, join(f.teamDir, path));
        expect(f.read).toThrow();
      }
      const f = fixture(false),
        external = join(f.root, 'external-members');
      mkdirSync(external);
      symlinkSync(external, join(f.teamDir, 'members'));
      expect(f.read).toThrow();
    }
  );

  it('preserves the existing one MiB reader and 1024-entry census bounds', () => {
    const f = fixture();
    writeFileSync(join(f.teamDir, journalPath), ' '.repeat(1024 * 1024 + 1));
    expect(f.read).toThrow();
    f.publish();
    for (let i = 0; i < 1024; i++) f.write(`members/team-lead/product-${i}.json`, {});
    expect(f.read).toThrow();
  });

  it('rejects malformed/partial UTF-8 and incomplete journal rows', () => {
    const f = fixture();
    const path = join(f.teamDir, journalPath),
      original = readFileSync(path);
    writeFileSync(path, Buffer.from([0xff]));
    expect(f.read).toThrow();
    writeFileSync(path, original.subarray(0, original.length - 1));
    expect(f.read).toThrow();
  });
});
