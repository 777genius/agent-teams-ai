import {
  MemberWorkSyncTeamOperationGate,
  MemberWorkSyncTeamQuiescedError,
} from '@features/member-work-sync/core/application/MemberWorkSyncTeamOperationGate';
import { buildMemberWorkSyncOutboxEnsureInput } from '@features/member-work-sync/core/domain';
import {
  buildMemberWorkSyncRuntimeTurnSettledEnvironment,
  createMemberWorkSyncFeature,
} from '@features/member-work-sync/main';
import { MemberWorkSyncTeamChangeRouter } from '@features/member-work-sync/main/adapters/input/MemberWorkSyncTeamChangeRouter';
import { TeamInboxMemberWorkSyncNudgeSink } from '@features/member-work-sync/main/adapters/output/TeamInboxMemberWorkSyncNudgeSink';
import { BackendSelectingMemberWorkSyncStore } from '@features/member-work-sync/main/infrastructure/BackendSelectingMemberWorkSyncStore';
import { HmacMemberWorkSyncReportTokenAdapter } from '@features/member-work-sync/main/infrastructure/HmacMemberWorkSyncReportTokenAdapter';
import { JsonMemberWorkSyncStore } from '@features/member-work-sync/main/infrastructure/JsonMemberWorkSyncStore';
import { MemberWorkSyncEventQueue } from '@features/member-work-sync/main/infrastructure/MemberWorkSyncEventQueue';
import { MemberWorkSyncNudgeDispatchScheduler } from '@features/member-work-sync/main/infrastructure/MemberWorkSyncNudgeDispatchScheduler';
import { MemberWorkSyncStorePaths } from '@features/member-work-sync/main/infrastructure/MemberWorkSyncStorePaths';
import { NodeHashAdapter } from '@features/member-work-sync/main/infrastructure/NodeHashAdapter';
import { QuiescingMemberWorkSyncAuditJournal } from '@features/member-work-sync/main/infrastructure/QuiescingMemberWorkSyncAuditJournal';
import { RuntimeTurnSettledDrainScheduler } from '@features/member-work-sync/main/infrastructure/RuntimeTurnSettledDrainScheduler';
import { RUNTIME_TURN_SETTLED_SPOOL_ROOT_ENV } from '@features/member-work-sync/main/infrastructure/runtimeTurnSettledEnvironment';
import { RuntimeTurnSettledSpoolPaths } from '@features/member-work-sync/main/infrastructure/RuntimeTurnSettledSpoolPaths';
import { TeamMemberLogsFinder } from '@main/services/team/TeamMemberLogsFinder';
import { getTeamsBasePath, setClaudeBasePathOverride } from '@main/utils/pathDecoder';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { createTestWorkSyncIdentity } from '../helpers/createTestWorkSyncIdentity';

const tempRoots: string[] = [];

function createDeferred(): {
  promise: Promise<void>;
  resolve(): void;
  reject(error: unknown): void;
} {
  let resolve!: () => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<void>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}

function makeTempRoot(): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'member-work-sync-feature-'));
  tempRoots.push(root);
  return root;
}

afterEach(() => {
  setClaudeBasePathOverride(null);
  for (const root of tempRoots.splice(0)) {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

it('resumes a deleted same-name team only after config is materialized again', async () => {
  const teamsBasePath = path.join(makeTempRoot(), 'teams');
  const teamName = 'recreated-team';
  const resumeTeam = vi.spyOn(MemberWorkSyncEventQueue.prototype, 'resumeTeam');
  const feature = createMemberWorkSyncFeature({
    isManagedByThisProfile: async () => true,
    lifecycleIdentity: createTestWorkSyncIdentity(),
    teamsBasePath,
    configReader: { getConfig: vi.fn(async () => null) } as never,
    taskReader: { getTasks: vi.fn(async () => []) } as never,
    kanbanManager: { getState: vi.fn(async () => null) } as never,
    membersMetaStore: { getMembers: vi.fn(async () => []) } as never,
    listLifecycleActiveTeamNames: async () => [],
  });

  try {
    await feature.prepareTeamDeletion(teamName);
    feature.completeTeamDeletion(teamName);
    feature.noteTeamChange({ type: 'config', teamName, detail: 'config.json' });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(resumeTeam).not.toHaveBeenCalledWith(teamName);

    await fs.promises.mkdir(path.join(teamsBasePath, teamName), { recursive: true });
    await fs.promises.writeFile(path.join(teamsBasePath, teamName, 'config.json'), '{}');
    feature.noteTeamChange({ type: 'config', teamName, detail: 'config.json' });
    await vi.waitFor(() => expect(resumeTeam).toHaveBeenCalledWith(teamName));
  } finally {
    await feature.dispose();
    resumeTeam.mockRestore();
  }
});

it('retains admitted member-spawn fallback across an async roster read without a source policy', async () => {
  const rosterStarted = createDeferred();
  const releaseRoster = createDeferred();
  const teamName = 'team-spawn-fallback';
  const feature = createMemberWorkSyncFeature({
    isManagedByThisProfile: async () => true,
    lifecycleIdentity: createTestWorkSyncIdentity(),
    teamsBasePath: path.join(makeTempRoot(), 'teams'),
    startBackground: false,
    configReader: {
      getConfig: vi.fn(async () => {
        rosterStarted.resolve();
        await releaseRoster.promise;
        return { name: teamName, members: [{ name: 'bob' }] };
      }),
    } as never,
    taskReader: { getTasks: vi.fn(async () => []) } as never,
    kanbanManager: { getState: vi.fn(async () => null) } as never,
    membersMetaStore: { getMembers: vi.fn(async () => []) } as never,
  });
  let fence: ReturnType<typeof feature.captureNativeStopFence> | undefined;
  try {
    feature.noteTeamChange({ type: 'member-spawn', teamName });
    await rosterStarted.promise;
    fence = feature.captureNativeStopFence(teamName);
    releaseRoster.resolve();
    await vi.waitFor(() => expect(feature.getQueueDiagnostics().queued).toBe(1));
    const before = feature.getQueueDiagnostics();
    expect(before.queuedItems).toMatchObject([
      { teamName, memberName: 'bob', triggerReasons: ['member_spawned'] },
    ]);
    const item = before.queuedItems[0]!;
    expect(Date.parse(item.runAt) - Date.parse(item.firstQueuedAt)).toBe(30_000);
    expect(before.running).toBe(0);
    feature.noteTeamChange({ type: 'member-spawn', teamName, detail: 'late-member' });
    expect(feature.getQueueDiagnostics().queuedItems).toEqual(before.queuedItems);
    expect(feature.getQueueDiagnostics().dropped).toBe(0);
  } finally {
    releaseRoster.resolve();
    fence?.release();
    await feature.dispose();
  }
});

it('replays pending reports when a team process or teammate spawn becomes active', async () => {
  const listPendingReports = vi
    .spyOn(JsonMemberWorkSyncStore.prototype, 'listPendingReports')
    .mockResolvedValue([]);
  const feature = createMemberWorkSyncFeature({
    isManagedByThisProfile: async () => true,
    lifecycleIdentity: createTestWorkSyncIdentity(),
    teamsBasePath: path.join(makeTempRoot(), 'teams'),
    configReader: { getConfig: vi.fn(async () => null) } as never,
    taskReader: { getTasks: vi.fn(async () => []) } as never,
    kanbanManager: { getState: vi.fn(async () => null) } as never,
    membersMetaStore: { getMembers: vi.fn(async () => []) } as never,
    listLifecycleActiveTeamNames: async () => [],
  });

  try {
    feature.noteTeamChange({ type: 'process', teamName: 'team-a' });
    await vi.waitFor(() => expect(listPendingReports).toHaveBeenCalledWith('team-a'));
    listPendingReports.mockClear();
    feature.noteTeamChange({ type: 'member-spawn', teamName: 'team-b', detail: 'bob' });
    await vi.waitFor(() => expect(listPendingReports).toHaveBeenCalledWith('team-b'));
    listPendingReports.mockClear();
    feature.noteTeamChange({ type: 'task', teamName: 'team-a', taskId: 'task-1' } as never);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(listPendingReports).not.toHaveBeenCalled();
  } finally {
    await feature.dispose();
    listPendingReports.mockRestore();
  }
});

it('creates a deleted tombstone when durable recovery completes without local preparation', async () => {
  const teamsBasePath = path.join(makeTempRoot(), 'teams');
  const teamName = 'recovered-team';
  const configAccessDeferred = createDeferred();
  const configAccess = vi.fn(() => configAccessDeferred.promise);
  const operationResumeTeam = vi.spyOn(MemberWorkSyncTeamOperationGate.prototype, 'resumeTeam');
  const auditResumeTeam = vi.spyOn(QuiescingMemberWorkSyncAuditJournal.prototype, 'resumeTeam');
  const routerNoteTeamChange = vi.spyOn(MemberWorkSyncTeamChangeRouter.prototype, 'noteTeamChange');
  const routerResumeTeam = vi.spyOn(MemberWorkSyncTeamChangeRouter.prototype, 'resumeTeam');
  const enqueueStartupScan = vi.spyOn(
    MemberWorkSyncTeamChangeRouter.prototype,
    'enqueueStartupScan'
  );
  const feature = createMemberWorkSyncFeature({
    isManagedByThisProfile: async () => true,
    lifecycleIdentity: createTestWorkSyncIdentity(),
    teamsBasePath,
    configFileAccess: configAccess,
    configReader: { getConfig: vi.fn(async () => null) } as never,
    taskReader: { getTasks: vi.fn(async () => []) } as never,
    kanbanManager: { getState: vi.fn(async () => null) } as never,
    membersMetaStore: { getMembers: vi.fn(async () => []) } as never,
    listLifecycleActiveTeamNames: async () => [],
  });

  try {
    feature.completeTeamDeletion(teamName);
    feature.noteTeamChange({ type: 'config', teamName, detail: 'config.json' });
    feature.noteTeamChange({ type: 'config', teamName, detail: 'config.json' });
    await Promise.resolve();

    expect(configAccess).toHaveBeenCalledOnce();
    expect(configAccess).toHaveBeenCalledWith(path.join(teamsBasePath, teamName, 'config.json'));
    expect(routerNoteTeamChange).not.toHaveBeenCalled();
    expect(operationResumeTeam).not.toHaveBeenCalled();
    expect(auditResumeTeam).not.toHaveBeenCalled();
    expect(routerResumeTeam).not.toHaveBeenCalled();
    expect(enqueueStartupScan).not.toHaveBeenCalled();

    configAccessDeferred.resolve();
    await vi.waitFor(() => expect(enqueueStartupScan).toHaveBeenCalledOnce());

    expect(operationResumeTeam).toHaveBeenCalledOnce();
    expect(operationResumeTeam).toHaveBeenCalledWith(teamName);
    expect(auditResumeTeam).toHaveBeenCalledOnce();
    expect(auditResumeTeam).toHaveBeenCalledWith(teamName);
    expect(routerResumeTeam).toHaveBeenCalledOnce();
    expect(routerResumeTeam).toHaveBeenCalledWith(teamName);
    expect(enqueueStartupScan).toHaveBeenCalledWith([teamName]);

    feature.resumeTeam(teamName);
    expect(operationResumeTeam).toHaveBeenCalledOnce();
    expect(auditResumeTeam).toHaveBeenCalledOnce();
    expect(routerResumeTeam).toHaveBeenCalledOnce();
    expect(enqueueStartupScan).toHaveBeenCalledOnce();

    feature.noteTeamChange({ type: 'config', teamName, detail: 'config.json' });
    await Promise.resolve();
    expect(configAccess).toHaveBeenCalledOnce();
    expect(routerNoteTeamChange).toHaveBeenCalledOnce();
    expect(operationResumeTeam).toHaveBeenCalledOnce();
    expect(auditResumeTeam).toHaveBeenCalledOnce();
    expect(routerResumeTeam).toHaveBeenCalledOnce();
    expect(enqueueStartupScan).toHaveBeenCalledOnce();
  } finally {
    configAccessDeferred.resolve();
    await feature.dispose();
    enqueueStartupScan.mockRestore();
    routerResumeTeam.mockRestore();
    routerNoteTeamChange.mockRestore();
    auditResumeTeam.mockRestore();
    operationResumeTeam.mockRestore();
  }
});

it('ignores stale config access from an older deleted generation', async () => {
  const teamsBasePath = path.join(makeTempRoot(), 'teams');
  const staleConfigAccess = createDeferred();
  const configAccess = vi.fn(() => staleConfigAccess.promise);
  const resumeTeam = vi.spyOn(MemberWorkSyncEventQueue.prototype, 'resumeTeam');
  const feature = createMemberWorkSyncFeature({
    isManagedByThisProfile: async () => true,
    lifecycleIdentity: createTestWorkSyncIdentity(),
    teamsBasePath,
    configFileAccess: configAccess,
    configReader: { getConfig: vi.fn(async () => null) } as never,
    taskReader: { getTasks: vi.fn(async () => []) } as never,
    kanbanManager: { getState: vi.fn(async () => null) } as never,
    membersMetaStore: { getMembers: vi.fn(async () => []) } as never,
    listLifecycleActiveTeamNames: async () => [],
  });

  try {
    await feature.prepareTeamDeletion(' Team-A ');
    feature.completeTeamDeletion('team-a');
    feature.noteTeamChange({ type: 'config', teamName: 'TEAM-A', detail: 'config.json' });
    expect(configAccess).toHaveBeenCalledOnce();
    expect(configAccess).toHaveBeenCalledWith(path.join(teamsBasePath, 'TEAM-A', 'config.json'));

    await feature.prepareTeamDeletion(' TEAM-A ');
    feature.completeTeamDeletion('Team-A');

    staleConfigAccess.resolve();
    await staleConfigAccess.promise;
    await Promise.resolve();

    expect(resumeTeam).not.toHaveBeenCalled();
    await expect(
      feature.scheduleProofMissingRecovery({
        teamName: 'team-a',
        memberName: '',
        originalMessageId: '',
      })
    ).rejects.toBeInstanceOf(MemberWorkSyncTeamQuiescedError);

    feature.resumeTeam(' Team-A ');
    expect(resumeTeam).toHaveBeenCalledOnce();
    expect(resumeTeam).toHaveBeenCalledWith('Team-A');
    await expect(
      feature.scheduleProofMissingRecovery({
        teamName: 'TEAM-A',
        memberName: '',
        originalMessageId: '',
      })
    ).resolves.toEqual({ scheduled: false, reason: 'invalid' });
  } finally {
    staleConfigAccess.resolve();
    await feature.dispose();
    resumeTeam.mockRestore();
  }
});

async function seedShadowReadyMetrics(input: {
  teamsBasePath: string;
  teamName: string;
  memberName: string;
}): Promise<void> {
  const metricsPath = path.join(
    input.teamsBasePath,
    input.teamName,
    '.member-work-sync',
    'indexes',
    'metrics.json'
  );
  await fs.promises.mkdir(path.dirname(metricsPath), { recursive: true });
  await fs.promises.writeFile(
    metricsPath,
    `${JSON.stringify(
      {
        schemaVersion: 2,
        members: {
          [input.memberName]: {
            memberName: input.memberName,
            state: 'caught_up',
            agendaFingerprint: 'agenda:v1:seed',
            actionableCount: 0,
            evaluatedAt: '2026-01-01T00:00:00.000Z',
          },
        },
        recentEvents: Array.from({ length: 20 }, (_, index) => ({
          id: `seed-status-${index}`,
          teamName: input.teamName,
          memberName: input.memberName,
          kind: 'status_evaluated',
          state: 'caught_up',
          agendaFingerprint: `agenda:v1:seed-${index}`,
          recordedAt: new Date(Date.UTC(2026, 0, 1, index)).toISOString(),
          actionableCount: 0,
        })),
      },
      null,
      2
    )}\n`,
    'utf8'
  );
}

async function seedNonBlockingShadowCollectingMetrics(input: {
  teamsBasePath: string;
  teamName: string;
  memberName: string;
}): Promise<void> {
  const metricsPath = path.join(
    input.teamsBasePath,
    input.teamName,
    '.member-work-sync',
    'indexes',
    'metrics.json'
  );
  await fs.promises.mkdir(path.dirname(metricsPath), { recursive: true });
  await fs.promises.writeFile(
    metricsPath,
    `${JSON.stringify(
      {
        schemaVersion: 2,
        members: {
          [input.memberName]: {
            memberName: input.memberName,
            state: 'caught_up',
            agendaFingerprint: 'agenda:v1:seed',
            actionableCount: 0,
            evaluatedAt: '2026-01-01T00:00:00.000Z',
          },
        },
        recentEvents: Array.from({ length: 18 }, (_, index) => ({
          id: `seed-status-${index}`,
          teamName: input.teamName,
          memberName: input.memberName,
          kind: 'status_evaluated',
          state: 'caught_up',
          agendaFingerprint: `agenda:v1:seed-${index}`,
          recordedAt: new Date(Date.UTC(2026, 0, 1, index * 6)).toISOString(),
          actionableCount: 0,
        })),
      },
      null,
      2
    )}\n`,
    'utf8'
  );
}

async function seedBlockingShadowCollectingMetrics(input: {
  teamsBasePath: string;
  teamName: string;
  memberName: string;
  metricKind?: 'would_nudge' | 'fingerprint_changed' | 'report_rejected';
  metricKinds?: Array<'would_nudge' | 'fingerprint_changed' | 'report_rejected'>;
}): Promise<void> {
  const metricKinds = input.metricKinds ?? [input.metricKind ?? 'would_nudge'];
  const nowMs = Date.now();
  const firstObservedAt = new Date(nowMs - 1_000).toISOString();
  const secondObservedAt = new Date(nowMs).toISOString();
  const metricsPath = path.join(
    input.teamsBasePath,
    input.teamName,
    '.member-work-sync',
    'indexes',
    'metrics.json'
  );
  await fs.promises.mkdir(path.dirname(metricsPath), { recursive: true });
  await fs.promises.writeFile(
    metricsPath,
    `${JSON.stringify(
      {
        schemaVersion: 2,
        members: {
          [input.memberName]: {
            memberName: input.memberName,
            state: 'needs_sync',
            agendaFingerprint: 'agenda:v1:seed',
            actionableCount: 1,
            evaluatedAt: firstObservedAt,
          },
        },
        recentEvents: [
          {
            id: 'seed-status-0',
            teamName: input.teamName,
            memberName: input.memberName,
            kind: 'status_evaluated',
            state: 'needs_sync',
            agendaFingerprint: 'agenda:v1:seed',
            recordedAt: firstObservedAt,
            actionableCount: 1,
          },
          ...metricKinds.map((metricKind, index) => ({
            id: `seed-${metricKind}-${index}`,
            teamName: input.teamName,
            memberName: input.memberName,
            kind: metricKind,
            state: 'needs_sync',
            agendaFingerprint: 'agenda:v1:seed',
            recordedAt: secondObservedAt,
            actionableCount: 1,
          })),
        ],
      },
      null,
      2
    )}\n`,
    'utf8'
  );
}

async function seedMatureBlockingMetrics(input: {
  teamsBasePath: string;
  teamName: string;
  memberName: string;
  memberNames?: string[];
  metricKinds: Array<'would_nudge' | 'fingerprint_changed' | 'report_rejected'>;
}): Promise<void> {
  const memberNames = [...new Set(input.memberNames ?? [input.memberName])];
  const nowMs = Date.now();
  const observationWindowMs = 2 * 60 * 60_000;
  const startMs = nowMs - observationWindowMs;
  const metricEventCounts = {
    would_nudge: 12,
    fingerprint_changed: 6,
    report_rejected: 6,
  } as const;
  const metricsPath = path.join(
    input.teamsBasePath,
    input.teamName,
    '.member-work-sync',
    'indexes',
    'metrics.json'
  );
  const members = Object.fromEntries(
    memberNames.map((memberName) => [
      memberName,
      {
        memberName,
        state: 'caught_up',
        agendaFingerprint: `agenda:v1:seed:${memberName}`,
        actionableCount: 0,
        evaluatedAt: new Date(startMs).toISOString(),
        providerId: 'codex',
      },
    ])
  );
  const statusEvents = Array.from({ length: 24 }, (_, index) => {
    const memberName = memberNames[index % memberNames.length]!;
    return {
      id: `mature-status-${index}`,
      teamName: input.teamName,
      memberName,
      kind: 'status_evaluated',
      state: 'caught_up',
      agendaFingerprint: `agenda:v1:seed:${memberName}:${index}`,
      recordedAt: new Date(startMs + Math.round((observationWindowMs * index) / 23)).toISOString(),
      actionableCount: 0,
      providerId: 'codex',
    };
  });
  const metricEvents = input.metricKinds.flatMap((metricKind) =>
    Array.from({ length: metricEventCounts[metricKind] }, (_, index) => ({
      id: `mature-${metricKind}-${index}`,
      teamName: input.teamName,
      memberName: input.memberName,
      kind: metricKind,
      state: 'needs_sync',
      agendaFingerprint: 'agenda:v1:noisy-member',
      recordedAt: new Date(nowMs - index * 1_000).toISOString(),
      actionableCount: 1,
      providerId: 'codex',
    }))
  );

  await fs.promises.mkdir(path.dirname(metricsPath), { recursive: true });
  await fs.promises.writeFile(
    metricsPath,
    `${JSON.stringify(
      {
        schemaVersion: 2,
        members,
        recentEvents: [...statusEvents, ...metricEvents],
      },
      null,
      2
    )}\n`,
    'utf8'
  );
}

async function seedNativeStaleInProgressBlockingMetrics(input: {
  teamsBasePath: string;
  teamName: string;
  memberName: string;
  agendaFingerprint: string;
}): Promise<void> {
  const nowMs = Date.now();
  const staleObservedAt = new Date(nowMs - 6 * 60_000 - 1_000).toISOString();
  const metricsPath = path.join(
    input.teamsBasePath,
    input.teamName,
    '.member-work-sync',
    'indexes',
    'metrics.json'
  );
  await fs.promises.mkdir(path.dirname(metricsPath), { recursive: true });
  await fs.promises.writeFile(
    metricsPath,
    `${JSON.stringify(
      {
        schemaVersion: 2,
        members: {
          [input.memberName]: {
            memberName: input.memberName,
            state: 'needs_sync',
            agendaFingerprint: input.agendaFingerprint,
            actionableCount: 1,
            evaluatedAt: staleObservedAt,
            providerId: 'codex',
          },
        },
        recentEvents: [
          {
            id: 'native-stale-status',
            teamName: input.teamName,
            memberName: input.memberName,
            kind: 'status_evaluated',
            state: 'needs_sync',
            agendaFingerprint: input.agendaFingerprint,
            recordedAt: staleObservedAt,
            actionableCount: 1,
            providerId: 'codex',
          },
          ...Array.from({ length: 12 }, (_, index) => ({
            id: `native-stale-would-nudge-${index}`,
            teamName: input.teamName,
            memberName: input.memberName,
            kind: 'would_nudge',
            state: 'needs_sync',
            agendaFingerprint: input.agendaFingerprint,
            recordedAt: new Date(nowMs - 5 * 60_000 + index * 5_000).toISOString(),
            actionableCount: 1,
            providerId: 'codex',
          })),
        ],
      },
      null,
      2
    )}\n`,
    'utf8'
  );
}

async function waitForAssertion(assertion: () => Promise<void> | void): Promise<void> {
  const deadline = Date.now() + 5_000;
  let lastError: unknown;
  while (Date.now() < deadline) {
    try {
      await assertion();
      return;
    } catch (error) {
      lastError = error;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
  }
  if (lastError) {
    throw lastError;
  }
  await assertion();
}

async function waitForQueueIdle(
  feature: ReturnType<typeof createMemberWorkSyncFeature>
): Promise<void> {
  await waitForAssertion(() => {
    expect(feature.getQueueDiagnostics()).toMatchObject({
      queued: 0,
      running: 0,
    });
  });
}

async function readInboxMessages(input: {
  teamsBasePath: string;
  teamName: string;
  memberName: string;
}): Promise<Array<{ messageId?: string; messageKind?: string; text?: string }>> {
  const inboxPath = path.join(
    input.teamsBasePath,
    input.teamName,
    'inboxes',
    `${input.memberName}.json`
  );
  let raw: string;
  try {
    raw = await fs.promises.readFile(inboxPath, 'utf8');
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === 'ENOENT' || code === 'EISDIR') {
      return [];
    }
    throw error;
  }
  const parsed = JSON.parse(raw) as unknown;
  return Array.isArray(parsed)
    ? parsed.filter(
        (item): item is { messageId?: string; messageKind?: string; text?: string } =>
          Boolean(item) && typeof item === 'object'
      )
    : [];
}

async function readMemberOutboxItems(input: {
  teamsBasePath: string;
  teamName: string;
  memberName: string;
}): Promise<
  Record<
    string,
    {
      status?: string;
      lastError?: string;
      nextAttemptAt?: string;
      deliveredMessageId?: string;
      attemptGeneration?: number;
      claimedBy?: string;
      claimedAt?: string;
      payload?: { workSyncIntentKey?: string; text?: string };
    }
  >
> {
  const outboxPath = path.join(
    input.teamsBasePath,
    input.teamName,
    'members',
    input.memberName,
    '.member-work-sync',
    'outbox.json'
  );
  let raw: string;
  try {
    raw = await fs.promises.readFile(outboxPath, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return {};
    }
    throw error;
  }
  const parsed = JSON.parse(raw) as {
    items?: Record<string, { status?: string; lastError?: string }>;
  };
  return parsed.items ?? {};
}

async function forceRetryableOutboxDue(input: {
  teamsBasePath: string;
  teamName: string;
  memberName: string;
  nextAttemptAt: string;
}): Promise<void> {
  const outboxPath = path.join(
    input.teamsBasePath,
    input.teamName,
    'members',
    input.memberName,
    '.member-work-sync',
    'outbox.json'
  );
  const parsed = JSON.parse(await fs.promises.readFile(outboxPath, 'utf8')) as {
    items?: Record<string, { status?: string; nextAttemptAt?: string; updatedAt?: string }>;
  };
  let touched = 0;
  for (const item of Object.values(parsed.items ?? {})) {
    if (item.status === 'failed_retryable') {
      item.nextAttemptAt = input.nextAttemptAt;
      item.updatedAt = input.nextAttemptAt;
      touched += 1;
    }
  }
  expect(touched).toBeGreaterThan(0);
  await fs.promises.writeFile(outboxPath, `${JSON.stringify(parsed, null, 2)}\n`, 'utf8');
  await fs.promises.rm(
    path.join(
      input.teamsBasePath,
      input.teamName,
      '.member-work-sync',
      'indexes',
      'outbox-index.json'
    ),
    { force: true }
  );
}

async function backdateDeliveredOutboxItems(input: {
  teamsBasePath: string;
  teamName: string;
  memberName: string;
  updatedAt: string;
}): Promise<void> {
  const outboxPath = path.join(
    input.teamsBasePath,
    input.teamName,
    'members',
    input.memberName,
    '.member-work-sync',
    'outbox.json'
  );
  const parsed = JSON.parse(await fs.promises.readFile(outboxPath, 'utf8')) as {
    items?: Record<string, { status?: string; updatedAt?: string }>;
  };
  const touchedIds: string[] = [];
  for (const [id, item] of Object.entries(parsed.items ?? {})) {
    if (item.status === 'delivered') {
      item.updatedAt = input.updatedAt;
      touchedIds.push(id);
    }
  }
  expect(touchedIds.length).toBeGreaterThan(0);
  await fs.promises.writeFile(outboxPath, `${JSON.stringify(parsed, null, 2)}\n`, 'utf8');

  const indexPath = path.join(
    input.teamsBasePath,
    input.teamName,
    '.member-work-sync',
    'indexes',
    'outbox-index.json'
  );
  const index = JSON.parse(await fs.promises.readFile(indexPath, 'utf8')) as {
    items?: Record<string, { updatedAt?: string }>;
  };
  for (const id of touchedIds) {
    if (index.items?.[id]) {
      index.items[id].updatedAt = input.updatedAt;
    }
  }
  await fs.promises.writeFile(indexPath, `${JSON.stringify(index, null, 2)}\n`, 'utf8');
}

describe('createMemberWorkSyncFeature composition', () => {
  it('idempotently waits for every scheduler and queue disposal', async () => {
    const runtimeDrain = createDeferred();
    const nudgeDrain = createDeferred();
    const queueDrain = createDeferred();
    const queueStopStarted = createDeferred();
    const runtimeDisposeOriginal = RuntimeTurnSettledDrainScheduler.prototype.dispose;
    const nudgeDisposeOriginal = MemberWorkSyncNudgeDispatchScheduler.prototype.dispose;
    const queueStopOriginal = MemberWorkSyncEventQueue.prototype.stop;
    const runtimeDispose = vi
      .spyOn(RuntimeTurnSettledDrainScheduler.prototype, 'dispose')
      .mockImplementation(function (this: RuntimeTurnSettledDrainScheduler) {
        return Promise.all([runtimeDisposeOriginal.call(this), runtimeDrain.promise]).then(
          () => undefined
        );
      });
    const nudgeDispose = vi
      .spyOn(MemberWorkSyncNudgeDispatchScheduler.prototype, 'dispose')
      .mockImplementation(function (this: MemberWorkSyncNudgeDispatchScheduler) {
        return Promise.all([nudgeDisposeOriginal.call(this), nudgeDrain.promise]).then(
          () => undefined
        );
      });
    const queueStop = vi
      .spyOn(MemberWorkSyncEventQueue.prototype, 'stop')
      .mockImplementation(function (this: MemberWorkSyncEventQueue) {
        queueStopStarted.resolve();
        return Promise.all([queueStopOriginal.call(this), queueDrain.promise]).then(
          () => undefined
        );
      });
    const feature = createMemberWorkSyncFeature({
      isManagedByThisProfile: async () => true,
      lifecycleIdentity: createTestWorkSyncIdentity(),
      teamsBasePath: path.join(makeTempRoot(), 'teams'),
      configReader: { getConfig: vi.fn(async () => null) } as never,
      taskReader: { getTasks: vi.fn(async () => []) } as never,
      kanbanManager: { getState: vi.fn(async () => null) } as never,
      membersMetaStore: { getMembers: vi.fn(async () => []) } as never,
      listLifecycleActiveTeamNames: async () => [],
    });

    try {
      const firstDispose = feature.dispose();
      const secondDispose = feature.dispose();
      expect(secondDispose).toBe(firstDispose);
      expect(runtimeDispose).toHaveBeenCalledOnce();
      expect(nudgeDispose).toHaveBeenCalledOnce();
      expect(queueStop).not.toHaveBeenCalled();

      let disposed = false;
      void firstDispose.then(() => {
        disposed = true;
      });
      await Promise.resolve();
      expect(disposed).toBe(false);

      runtimeDrain.resolve();
      await Promise.resolve();
      expect(disposed).toBe(false);
      expect(queueStop).not.toHaveBeenCalled();

      nudgeDrain.resolve();
      await queueStopStarted.promise;
      expect(queueStop).toHaveBeenCalledOnce();
      expect(disposed).toBe(false);

      queueDrain.resolve();
      await firstDispose;
      expect(disposed).toBe(true);
      expect(feature.dispose()).toBe(firstDispose);
    } finally {
      runtimeDrain.resolve();
      nudgeDrain.resolve();
      queueDrain.resolve();
      await feature.dispose();
      runtimeDispose.mockRestore();
      nudgeDispose.mockRestore();
      queueStop.mockRestore();
    }
  });

  it('closes operation-gate admission before draining dispose', async () => {
    const gate = new MemberWorkSyncTeamOperationGate();
    const close = vi.spyOn(gate, 'close');
    const awaitIdle = vi.spyOn(gate, 'awaitIdle');
    const feature = createMemberWorkSyncFeature({
      isManagedByThisProfile: async () => true,
      lifecycleIdentity: createTestWorkSyncIdentity(),
      teamsBasePath: path.join(makeTempRoot(), 'teams'),
      configReader: { getConfig: vi.fn(async () => null) } as never,
      taskReader: { getTasks: vi.fn(async () => []) } as never,
      kanbanManager: { getState: vi.fn(async () => null) } as never,
      membersMetaStore: { getMembers: vi.fn(async () => []) } as never,
      listLifecycleActiveTeamNames: async () => [],
      operationGate: gate,
    });
    try {
      await feature.dispose();
      expect(close).toHaveBeenCalledOnce();
      expect(awaitIdle).toHaveBeenCalledOnce();
      expect(close.mock.invocationCallOrder[0]!).toBeLessThan(
        awaitIdle.mock.invocationCallOrder[0]!
      );
      await expect(gate.run('team-a', async () => 'late')).rejects.toBeInstanceOf(
        MemberWorkSyncTeamQuiescedError
      );
    } finally {
      await feature.dispose();
    }
  });

  it('retries turn-settled reconcile after backup quiescence instead of dropping it', async () => {
    const gate = new MemberWorkSyncTeamOperationGate();
    const feature = createMemberWorkSyncFeature({
      isManagedByThisProfile: async () => true,
      lifecycleIdentity: createTestWorkSyncIdentity(),
      teamsBasePath: path.join(makeTempRoot(), 'teams'),
      configReader: {
        getConfig: vi.fn(async () => ({
          teamName: 'team-a',
          members: [{ name: 'bob' }],
        })),
      } as never,
      taskReader: { getTasks: vi.fn(async () => []) } as never,
      kanbanManager: { getState: vi.fn(async () => null) } as never,
      membersMetaStore: { getMembers: vi.fn(async () => []) } as never,
      operationGate: gate,
      queueQuietWindowMs: 1,
    });
    try {
      const closure = gate.beginOwnedTeamQuiesce('team-a');
      feature.noteTeamChange({
        type: 'member-turn-settled',
        teamName: 'team-a',
        detail: JSON.stringify({ memberName: 'bob' }),
      });
      await waitForAssertion(() => {
        const diagnostics = feature.getQueueDiagnostics();
        expect(diagnostics.reconciled).toBe(0);
        // Quiescence parks work instead of failing it, and the parked work is retried
        // rather than dropped.
        expect(diagnostics.quiesced).toBeGreaterThanOrEqual(1);
        expect(diagnostics.failed).toBe(0);
        expect(diagnostics.dropped).toBe(0);
        expect(diagnostics.queued + diagnostics.running).toBeGreaterThan(0);
      });
      closure.release();
    } finally {
      await feature.dispose();
    }
  });

  it('rejects a late turn-settled enqueue after bounded scheduler disposal', async () => {
    const claudeRoot = makeTempRoot();
    setClaudeBasePathOverride(claudeRoot);
    const teamsBasePath = getTeamsBasePath();
    const resolverStarted = createDeferred();
    const resolverRelease = createDeferred();
    let resolveSchedulerStarted!: (scheduler: RuntimeTurnSettledDrainScheduler) => void;
    const schedulerStarted = new Promise<RuntimeTurnSettledDrainScheduler>((resolve) => {
      resolveSchedulerStarted = resolve;
    });
    const schedulerStart = vi
      .spyOn(RuntimeTurnSettledDrainScheduler.prototype, 'start')
      .mockImplementation(function (this: RuntimeTurnSettledDrainScheduler) {
        resolveSchedulerStarted(this);
      });
    const schedulerDispose = vi
      .spyOn(RuntimeTurnSettledDrainScheduler.prototype, 'dispose')
      .mockResolvedValue(undefined);
    const queueStop = vi.spyOn(MemberWorkSyncEventQueue.prototype, 'stop');
    const feature = createMemberWorkSyncFeature({
      isManagedByThisProfile: async () => true,
      lifecycleIdentity: createTestWorkSyncIdentity(),
      teamsBasePath,
      configReader: { getConfig: vi.fn(async () => null) } as never,
      taskReader: { getTasks: vi.fn(async () => []) } as never,
      kanbanManager: { getState: vi.fn(async () => null) } as never,
      membersMetaStore: { getMembers: vi.fn(async () => []) } as never,
      runtimeTurnSettledTargetResolver: {
        resolve: vi.fn(async () => {
          resolverStarted.resolve();
          await resolverRelease.promise;
          return { ok: true as const, teamName: 'team-a', memberName: 'bob' };
        }),
      },
    });

    try {
      const env = await feature.buildRuntimeTurnSettledEnvironment({ provider: 'opencode' });
      const spoolRoot = env?.[RUNTIME_TURN_SETTLED_SPOOL_ROOT_ENV];
      expect(spoolRoot).toBeTruthy();
      const eventFileName = '20260722T120000000Z-dispose-race.opencode.json';
      await fs.promises.writeFile(
        path.join(spoolRoot!, 'incoming', eventFileName),
        `${JSON.stringify({
          schemaVersion: 1,
          provider: 'opencode',
          source: 'agent-teams-orchestrator-opencode',
          eventName: 'runtime_turn_settled',
          hookEventName: 'Stop',
          sessionId: 'ses-opencode-dispose',
          runtimePromptMessageId: 'msg_dispose',
          laneId: 'secondary:opencode:bob',
          memberName: 'bob',
          teamName: 'team-a',
          cwd: claudeRoot,
          outcome: 'success',
          recordedAt: '2026-07-22T12:00:00.000Z',
        })}\n`,
        'utf8'
      );

      const activeScheduler = await schedulerStarted;
      const drain = activeScheduler.drainNow();
      await resolverStarted.promise;

      let disposed = false;
      const dispose = feature.dispose().then(() => {
        disposed = true;
      });
      await dispose;
      expect(queueStop).toHaveBeenCalledOnce();
      expect(disposed).toBe(true);

      resolverRelease.resolve();
      await expect(drain).resolves.toMatchObject({ enqueued: 0, failed: 1 });
      await expect(
        fs.promises.readFile(
          path.join(spoolRoot!, 'processed', `${eventFileName}.meta.json`),
          'utf8'
        )
      ).rejects.toMatchObject({ code: 'ENOENT' });
      await expect(
        fs.promises.stat(path.join(spoolRoot!, 'processing', eventFileName))
      ).resolves.toMatchObject({ isFile: expect.any(Function) });
    } finally {
      resolverRelease.resolve();
      await feature.dispose();
      schedulerStart.mockRestore();
      schedulerDispose.mockRestore();
      queueStop.mockRestore();
    }
  });

  it('schedules proof-missing recovery through the work-sync queue', async () => {
    const claudeRoot = makeTempRoot();
    setClaudeBasePathOverride(claudeRoot);
    const teamsBasePath = getTeamsBasePath();
    const teamName = 'team-a';
    const memberName = 'bob';
    const feature = createMemberWorkSyncFeature({
      isManagedByThisProfile: async () => true,
      lifecycleIdentity: createTestWorkSyncIdentity(),
      teamsBasePath,
      configReader: {
        getConfig: vi.fn(async () => ({
          name: teamName,
          members: [{ name: memberName }],
        })),
      } as never,
      taskReader: { getTasks: vi.fn(async () => []) } as never,
      kanbanManager: {
        getState: vi.fn(async () => ({ teamName, reviewers: [], tasks: {} })),
      } as never,
      membersMetaStore: { getMembers: vi.fn(async () => []) } as never,
    });

    try {
      await expect(
        feature.scheduleProofMissingRecovery({
          teamName,
          memberName,
          originalMessageId: 'message-1',
          taskRefs: [{ taskId: 'task-1', displayId: '11111111', teamName }],
          reason: 'OpenCode proof missing',
        })
      ).resolves.toMatchObject({
        scheduled: true,
        reason: 'scheduled',
        intentKey: 'proof-missing:message-1',
      });

      expect(feature.getQueueDiagnostics()).toMatchObject({
        queued: 1,
        queuedItems: [
          {
            teamName,
            memberName,
            triggerReasons: ['proof_missing_recovery'],
          },
        ],
      });
      await expect(readInboxMessages({ teamsBasePath, teamName, memberName })).resolves.toEqual([]);
    } finally {
      await feature.dispose();
    }
  });

  it('coalesces proof-missing recovery when a recent matching outbox item exists', async () => {
    const claudeRoot = makeTempRoot();
    setClaudeBasePathOverride(claudeRoot);
    const teamsBasePath = getTeamsBasePath();
    const teamName = 'team-a';
    const memberName = 'bob';
    const feature = createMemberWorkSyncFeature({
      isManagedByThisProfile: async () => true,
      lifecycleIdentity: createTestWorkSyncIdentity(),
      teamsBasePath,
      configReader: {
        getConfig: vi.fn(async () => ({
          name: teamName,
          members: [{ name: memberName }],
        })),
      } as never,
      taskReader: { getTasks: vi.fn(async () => []) } as never,
      kanbanManager: {
        getState: vi.fn(async () => ({ teamName, reviewers: [], tasks: {} })),
      } as never,
      membersMetaStore: { getMembers: vi.fn(async () => []) } as never,
    });

    try {
      const store = new JsonMemberWorkSyncStore(new MemberWorkSyncStorePaths(teamsBasePath));
      await store.ensurePending({
        id: 'member-work-sync:team-a:bob:proof-missing:message-1',
        teamName,
        memberName,
        agendaFingerprint: 'agenda:v1:test',
        payloadHash: 'payload-hash',
        payload: {
          from: 'system',
          to: memberName,
          messageKind: 'member_work_sync_nudge',
          source: 'member-work-sync',
          actionMode: 'do',
          workSyncIntent: 'agenda_sync',
          workSyncIntentKey: 'proof-missing:message-1',
          text: 'Recover proof',
          taskRefs: [{ taskId: 'task-1', displayId: '11111111', teamName }],
        },
        nowIso: new Date().toISOString(),
      });

      await expect(
        feature.scheduleProofMissingRecovery({
          teamName,
          memberName,
          originalMessageId: 'message-1',
          taskRefs: [{ taskId: 'task-1', displayId: '11111111', teamName }],
        })
      ).resolves.toMatchObject({
        scheduled: false,
        reason: 'coalesced_recent',
        existingOutboxId: 'member-work-sync:team-a:bob:proof-missing:message-1',
      });
      expect(feature.getQueueDiagnostics()).toMatchObject({ queued: 0 });
    } finally {
      await feature.dispose();
    }
  });

  it('does not schedule broad proof-missing recovery without task refs', async () => {
    const claudeRoot = makeTempRoot();
    setClaudeBasePathOverride(claudeRoot);
    const teamsBasePath = getTeamsBasePath();
    const teamName = 'team-a';
    const memberName = 'bob';
    const feature = createMemberWorkSyncFeature({
      isManagedByThisProfile: async () => true,
      lifecycleIdentity: createTestWorkSyncIdentity(),
      teamsBasePath,
      configReader: {
        getConfig: vi.fn(async () => ({
          name: teamName,
          members: [{ name: memberName }],
        })),
      } as never,
      taskReader: { getTasks: vi.fn(async () => []) } as never,
      kanbanManager: {
        getState: vi.fn(async () => ({ teamName, reviewers: [], tasks: {} })),
      } as never,
      membersMetaStore: { getMembers: vi.fn(async () => []) } as never,
    });

    try {
      await expect(
        feature.scheduleProofMissingRecovery({
          teamName,
          memberName,
          originalMessageId: 'message-1',
        })
      ).resolves.toMatchObject({
        scheduled: false,
        reason: 'invalid',
      });
      expect(feature.getQueueDiagnostics()).toMatchObject({ queued: 0 });
      await expect(readInboxMessages({ teamsBasePath, teamName, memberName })).resolves.toEqual([]);
    } finally {
      await feature.dispose();
    }
  });

  it('dispatches a due nudge through the real outbox and inbox by default', async () => {
    const claudeRoot = makeTempRoot();
    setClaudeBasePathOverride(claudeRoot);
    const teamsBasePath = getTeamsBasePath();
    const teamName = 'team-a';
    const memberName = 'bob';
    const feature = createMemberWorkSyncFeature({
      isManagedByThisProfile: async () => true,
      lifecycleIdentity: createTestWorkSyncIdentity(),
      teamsBasePath,
      configReader: {
        getConfig: vi.fn(async () => ({
          name: teamName,
          members: [{ name: memberName }],
        })),
      } as never,
      taskReader: {
        getTasks: vi.fn(async () => [
          {
            id: 'task-1',
            displayId: '11111111',
            subject: 'Ship sync',
            status: 'pending',
            owner: memberName,
          },
        ]),
      } as never,
      kanbanManager: {
        getState: vi.fn(async () => ({
          teamName,
          reviewers: [],
          tasks: {},
        })),
      } as never,
      membersMetaStore: {
        getMembers: vi.fn(async () => []),
      } as never,
    });

    try {
      await seedShadowReadyMetrics({ teamsBasePath, teamName, memberName });
      const status = await feature.refreshStatus({ teamName, memberName });
      expect(status).toMatchObject({
        state: 'needs_sync',
        shadow: { wouldNudge: true },
      });
      await expect(feature.getMetrics({ teamName })).resolves.toMatchObject({
        phase2Readiness: { state: 'shadow_ready' },
      });

      const outboxInput = buildMemberWorkSyncOutboxEnsureInput({
        status,
        hash: new NodeHashAdapter(),
        nowIso: status.evaluatedAt,
      });
      expect(outboxInput).not.toBeNull();
      const store = new JsonMemberWorkSyncStore(new MemberWorkSyncStorePaths(teamsBasePath));
      await expect(store.ensurePending(outboxInput!)).resolves.toMatchObject({
        ok: true,
        outcome: 'existing',
      });

      await expect(feature.dispatchDueNudges([teamName])).resolves.toEqual({
        claimed: 1,
        delivered: 1,
        superseded: 0,
        retryable: 0,
        terminal: 0,
      });
      await expect(
        fs.promises.readFile(path.join(teamsBasePath, teamName, 'inboxes', `${memberName}.json`), {
          encoding: 'utf8',
        })
      ).resolves.toContain(outboxInput!.id);
    } finally {
      await feature.dispose();
    }
  });

  it('dispatches a Continue nudge before returning success', async () => {
    const claudeRoot = makeTempRoot();
    setClaudeBasePathOverride(claudeRoot);
    const teamsBasePath = getTeamsBasePath();
    const teamName = 'team-continue-now';
    const memberName = 'bob';
    const feature = createMemberWorkSyncFeature({
      isManagedByThisProfile: async () => true,
      lifecycleIdentity: createTestWorkSyncIdentity(),
      teamsBasePath,
      configReader: {
        getConfig: vi.fn(async () => ({
          name: teamName,
          members: [{ name: memberName }],
        })),
      } as never,
      taskReader: {
        getTasks: vi.fn(async () => [
          {
            id: 'task-1',
            displayId: '11111111',
            subject: 'Ship sync',
            status: 'pending',
            owner: memberName,
          },
        ]),
      } as never,
      kanbanManager: {
        getState: vi.fn(async () => ({
          teamName,
          reviewers: [],
          tasks: {},
        })),
      } as never,
      membersMetaStore: {
        getMembers: vi.fn(async () => []),
      } as never,
    });

    try {
      await seedShadowReadyMetrics({ teamsBasePath, teamName, memberName });
      await expect(feature.refreshStatus({ teamName, memberName })).resolves.toMatchObject({
        state: 'needs_sync',
        shadow: { wouldNudge: true },
      });
      await expect(readInboxMessages({ teamsBasePath, teamName, memberName })).resolves.toEqual([]);

      const continued = await feature.continueManually({
        teamName,
        memberName,
        idempotencyKey: 'continue-now',
      });
      const intentId = continued.recoveryHealth?.unresolvedIntentId;
      expect(intentId).toBeTruthy();
      await expect(
        fs.promises.readFile(path.join(teamsBasePath, teamName, 'inboxes', `${memberName}.json`), {
          encoding: 'utf8',
        })
      ).resolves.toContain(intentId);
    } finally {
      await feature.dispose();
    }
  });

  it('keeps alias admission fenced until a destructive purge settles after resume', async () => {
    const teamsBasePath = path.join(makeTempRoot(), 'teams');
    const deletionIdentityId = '11111111-1111-4111-8111-111111111111';
    const purgeStarted = createDeferred();
    const releasePurge = createDeferred();
    const purgeTeam = vi
      .spyOn(BackendSelectingMemberWorkSyncStore.prototype, 'purgeTeam')
      .mockImplementation(async () => {
        purgeStarted.resolve();
        await releasePurge.promise;
      });
    const queueResumeTeam = vi.spyOn(MemberWorkSyncEventQueue.prototype, 'resumeTeam');
    const feature = createMemberWorkSyncFeature({
      isManagedByThisProfile: async () => true,
      lifecycleIdentity: createTestWorkSyncIdentity(),
      teamsBasePath,
      configReader: { getConfig: vi.fn(() => Promise.resolve(null)) } as never,
      taskReader: { getTasks: vi.fn(() => Promise.resolve([])) } as never,
      kanbanManager: { getState: vi.fn(() => Promise.resolve(null)) } as never,
      membersMetaStore: { getMembers: vi.fn(() => Promise.resolve([])) } as never,
      internalStorageBackend: {
        selector: {
          select: vi.fn((_sqlite: unknown, json: unknown) => Promise.resolve(json)),
          getBackendInfo: vi.fn(() => null),
        },
        gateway: {},
      } as never,
    });
    let deletion: Promise<void> | null = null;

    try {
      deletion = feature.prepareTeamDeletion(' Team-A ', deletionIdentityId);
      await purgeStarted.promise;
      const aliasDeletion = feature.prepareTeamDeletion('team-a');
      expect(aliasDeletion).toBe(deletion);

      feature.resumeTeam('TEAM-A');
      feature.completeTeamDeletion(' team-a ');

      await expect(
        feature.scheduleProofMissingRecovery({
          teamName: 'team-a',
          memberName: '',
          originalMessageId: '',
        })
      ).rejects.toBeInstanceOf(MemberWorkSyncTeamQuiescedError);
      await expect(
        feature.scheduleProofMissingRecovery({
          teamName: 'team-b',
          memberName: '',
          originalMessageId: '',
        })
      ).resolves.toEqual({ scheduled: false, reason: 'invalid' });
      expect(queueResumeTeam).not.toHaveBeenCalled();

      releasePurge.resolve();
      await Promise.all([deletion, aliasDeletion]);
      expect(purgeTeam).toHaveBeenCalledOnce();
      expect(purgeTeam).toHaveBeenCalledWith(' Team-A ', deletionIdentityId);
      expect(queueResumeTeam).toHaveBeenCalledOnce();
      expect(queueResumeTeam).toHaveBeenCalledWith('Team-A');

      await expect(
        feature.scheduleProofMissingRecovery({
          teamName: ' team-a ',
          memberName: '',
          originalMessageId: '',
        })
      ).resolves.toEqual({ scheduled: false, reason: 'invalid' });

      feature.completeTeamDeletion(' team-a ');
      await fs.promises.mkdir(path.join(teamsBasePath, 'team-a'), { recursive: true });
      await fs.promises.writeFile(path.join(teamsBasePath, 'team-a', 'config.json'), '{}');
      feature.noteTeamChange({ type: 'config', teamName: 'team-a', detail: 'config.json' });
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(queueResumeTeam).toHaveBeenCalledOnce();
    } finally {
      releasePurge.resolve();
      await deletion?.catch(() => undefined);
      await feature.dispose();
      queueResumeTeam.mockRestore();
      purgeTeam.mockRestore();
    }
  });

  it('deduplicates lifecycle resume after a pending alias is released by purge retry', async () => {
    const teamsBasePath = path.join(makeTempRoot(), 'teams');
    const purgeFailure = new Error('deterministic purge failure');
    const purgeStarted = createDeferred();
    const releaseFailedPurge = createDeferred();
    const retryPurgeStarted = createDeferred();
    const releaseRetryPurge = createDeferred();
    const purgeTeam = vi
      .spyOn(BackendSelectingMemberWorkSyncStore.prototype, 'purgeTeam')
      .mockImplementationOnce(async () => {
        purgeStarted.resolve();
        await releaseFailedPurge.promise;
      })
      .mockImplementationOnce(async () => {
        retryPurgeStarted.resolve();
        await releaseRetryPurge.promise;
      });
    const queueResumeTeam = vi.spyOn(MemberWorkSyncEventQueue.prototype, 'resumeTeam');
    const operationResumeTeam = vi.spyOn(MemberWorkSyncTeamOperationGate.prototype, 'resumeTeam');
    const auditResumeTeam = vi.spyOn(QuiescingMemberWorkSyncAuditJournal.prototype, 'resumeTeam');
    const routerResumeTeam = vi.spyOn(MemberWorkSyncTeamChangeRouter.prototype, 'resumeTeam');
    const enqueueStartupScan = vi.spyOn(
      MemberWorkSyncTeamChangeRouter.prototype,
      'enqueueStartupScan'
    );
    const feature = createMemberWorkSyncFeature({
      isManagedByThisProfile: async () => true,
      lifecycleIdentity: createTestWorkSyncIdentity(),
      teamsBasePath,
      configReader: { getConfig: vi.fn(() => Promise.resolve(null)) } as never,
      taskReader: { getTasks: vi.fn(() => Promise.resolve([])) } as never,
      kanbanManager: { getState: vi.fn(() => Promise.resolve(null)) } as never,
      membersMetaStore: { getMembers: vi.fn(() => Promise.resolve([])) } as never,
      internalStorageBackend: {
        selector: {
          select: vi.fn((_sqlite: unknown, json: unknown) => Promise.resolve(json)),
          getBackendInfo: vi.fn(() => null),
        },
        gateway: {},
      } as never,
    });
    let deletion: Promise<void> | null = null;
    let retry: Promise<void> | null = null;

    try {
      deletion = feature.prepareTeamDeletion(' Team-A ');
      await purgeStarted.promise;
      const aliasDeletion = feature.prepareTeamDeletion('team-a');
      expect(aliasDeletion).toBe(deletion);
      feature.resumeTeam('TEAM-A');

      releaseFailedPurge.reject(purgeFailure);
      await expect(deletion).rejects.toBe(purgeFailure);
      await expect(aliasDeletion).rejects.toBe(purgeFailure);
      expect(queueResumeTeam).not.toHaveBeenCalled();
      await expect(
        feature.scheduleProofMissingRecovery({
          teamName: 'TEAM-A',
          memberName: '',
          originalMessageId: '',
        })
      ).rejects.toBeInstanceOf(MemberWorkSyncTeamQuiescedError);
      await expect(
        feature.scheduleProofMissingRecovery({
          teamName: 'team-b',
          memberName: '',
          originalMessageId: '',
        })
      ).resolves.toEqual({ scheduled: false, reason: 'invalid' });

      retry = feature.prepareTeamDeletion(' team-a ');
      await retryPurgeStarted.promise;
      expect(queueResumeTeam).not.toHaveBeenCalled();

      releaseRetryPurge.resolve();
      await expect(retry).resolves.toBeUndefined();
      expect(purgeTeam).toHaveBeenCalledTimes(2);
      expect(purgeTeam).toHaveBeenNthCalledWith(1, ' Team-A ', undefined);
      expect(purgeTeam).toHaveBeenNthCalledWith(2, ' team-a ', undefined);
      expect(queueResumeTeam).toHaveBeenCalledOnce();
      expect(queueResumeTeam).toHaveBeenCalledWith('Team-A');
      expect(operationResumeTeam).toHaveBeenCalledOnce();
      expect(operationResumeTeam).toHaveBeenCalledWith(' Team-A ');
      expect(auditResumeTeam).toHaveBeenCalledOnce();
      expect(auditResumeTeam).toHaveBeenCalledWith(' Team-A ');
      expect(routerResumeTeam).toHaveBeenCalledOnce();
      expect(routerResumeTeam).toHaveBeenCalledWith(' Team-A ');
      expect(enqueueStartupScan).toHaveBeenCalledOnce();
      expect(enqueueStartupScan).toHaveBeenCalledWith(['TEAM-A']);
      await expect(
        feature.scheduleProofMissingRecovery({
          teamName: ' team-a ',
          memberName: '',
          originalMessageId: '',
        })
      ).resolves.toEqual({ scheduled: false, reason: 'invalid' });

      feature.completeTeamDeletion(' Team-A ');
      feature.resumeTeam('team-a');
      expect(queueResumeTeam).toHaveBeenCalledOnce();
      expect(operationResumeTeam).toHaveBeenCalledOnce();
      expect(auditResumeTeam).toHaveBeenCalledOnce();
      expect(routerResumeTeam).toHaveBeenCalledOnce();
      expect(enqueueStartupScan).toHaveBeenCalledOnce();

      feature.noteTeamChange({
        type: 'inbox',
        teamName: 'Team-A',
        detail: 'inboxes/alice.json',
      });
      expect(feature.getQueueDiagnostics()).toMatchObject({ queued: 1 });
    } finally {
      releaseFailedPurge.resolve();
      releaseRetryPurge.resolve();
      await deletion?.catch(() => undefined);
      await retry?.catch(() => undefined);
      await feature.dispose();
      enqueueStartupScan.mockRestore();
      routerResumeTeam.mockRestore();
      auditResumeTeam.mockRestore();
      operationResumeTeam.mockRestore();
      queueResumeTeam.mockRestore();
      purgeTeam.mockRestore();
    }
  });

  it('releases every quiescence source when an abandoned preparation is aborted', async () => {
    const teamsBasePath = path.join(makeTempRoot(), 'teams');
    const abandonedIdentityId = '11111111-1111-4111-8111-111111111111';
    const retryIdentityId = '33333333-3333-4333-8333-333333333333';
    // The gate wait is the part with no deadline of its own: one wedged team
    // operation parks it for good.
    const gateIdle = createDeferred();
    const awaitTeamIdle = vi
      .spyOn(MemberWorkSyncTeamOperationGate.prototype, 'awaitTeamIdle')
      .mockImplementation(() => gateIdle.promise);
    const purgeTeam = vi
      .spyOn(BackendSelectingMemberWorkSyncStore.prototype, 'purgeTeam')
      .mockResolvedValue(undefined);
    const operationResumeTeam = vi.spyOn(MemberWorkSyncTeamOperationGate.prototype, 'resumeTeam');
    const auditResumeTeam = vi.spyOn(QuiescingMemberWorkSyncAuditJournal.prototype, 'resumeTeam');
    const routerResumeTeam = vi.spyOn(MemberWorkSyncTeamChangeRouter.prototype, 'resumeTeam');
    const feature = createMemberWorkSyncFeature({
      isManagedByThisProfile: async () => true,
      teamsBasePath,
      lifecycleIdentity: createTestWorkSyncIdentity(),
      configReader: { getConfig: vi.fn(() => Promise.resolve(null)) } as never,
      taskReader: { getTasks: vi.fn(() => Promise.resolve([])) } as never,
      kanbanManager: { getState: vi.fn(() => Promise.resolve(null)) } as never,
      membersMetaStore: { getMembers: vi.fn(() => Promise.resolve([])) } as never,
      internalStorageBackend: {
        selector: {
          select: vi.fn((_sqlite: unknown, json: unknown) => Promise.resolve(json)),
          getBackendInfo: vi.fn(() => null),
        },
        gateway: {},
      } as never,
    });
    const abandon = new AbortController();
    let abandoned: Promise<void> | null = null;
    let retry: Promise<void> | null = null;

    try {
      abandoned = feature.prepareTeamDeletion(' Team-A ', abandonedIdentityId, {
        signal: abandon.signal,
      });
      await expect(
        feature.scheduleProofMissingRecovery({
          teamName: 'team-a',
          memberName: '',
          originalMessageId: '',
        })
      ).rejects.toBeInstanceOf(MemberWorkSyncTeamQuiescedError);

      abandon.abort();
      await expect(abandoned).rejects.toThrow('was abandoned before it completed');

      // Everything the preparation quiesced is back before the retry runs.
      expect(operationResumeTeam).toHaveBeenCalledWith(' Team-A ');
      expect(auditResumeTeam).toHaveBeenCalledWith(' Team-A ');
      expect(routerResumeTeam).toHaveBeenCalledWith(' Team-A ');
      await expect(
        feature.scheduleProofMissingRecovery({
          teamName: 'team-a',
          memberName: '',
          originalMessageId: '',
        })
      ).resolves.toEqual({ scheduled: false, reason: 'invalid' });

      // A retry gets a preparation of its own rather than the abandoned promise,
      // which may never settle.
      retry = feature.prepareTeamDeletion(' Team-A ', retryIdentityId);
      expect(retry).not.toBe(abandoned);

      // Letting the abandoned wait finish must not carry it into the purge: the
      // team is running again and only the retry owns the deletion now.
      gateIdle.resolve();
      await expect(retry).resolves.toBeUndefined();
      expect(purgeTeam).toHaveBeenCalledOnce();
      expect(purgeTeam).toHaveBeenCalledWith(' Team-A ', retryIdentityId);
    } finally {
      gateIdle.resolve();
      await abandoned?.catch(() => undefined);
      await retry?.catch(() => undefined);
      await feature.dispose();
      routerResumeTeam.mockRestore();
      auditResumeTeam.mockRestore();
      operationResumeTeam.mockRestore();
      purgeTeam.mockRestore();
      awaitTeamIdle.mockRestore();
    }
  });

  it('refuses a preparation whose signal is already aborted', async () => {
    const teamsBasePath = path.join(makeTempRoot(), 'teams');
    const beginTeamQuiesce = vi.spyOn(
      MemberWorkSyncTeamOperationGate.prototype,
      'beginTeamQuiesce'
    );
    const feature = createMemberWorkSyncFeature({
      isManagedByThisProfile: async () => true,
      teamsBasePath,
      lifecycleIdentity: createTestWorkSyncIdentity(),
      configReader: { getConfig: vi.fn(() => Promise.resolve(null)) } as never,
      taskReader: { getTasks: vi.fn(() => Promise.resolve([])) } as never,
      kanbanManager: { getState: vi.fn(() => Promise.resolve(null)) } as never,
      membersMetaStore: { getMembers: vi.fn(() => Promise.resolve([])) } as never,
      internalStorageBackend: {
        selector: {
          select: vi.fn((_sqlite: unknown, json: unknown) => Promise.resolve(json)),
          getBackendInfo: vi.fn(() => null),
        },
        gateway: {},
      } as never,
    });

    try {
      // An abort that arrives before the listener exists would be ignored, and
      // the team would be quiesced with nothing left to release it. Nothing is
      // quiesced at all instead.
      await expect(
        feature.prepareTeamDeletion(' Team-A ', undefined, { signal: AbortSignal.abort() })
      ).rejects.toThrow('was abandoned before it completed');
      expect(beginTeamQuiesce).not.toHaveBeenCalled();
      await expect(
        feature.scheduleProofMissingRecovery({
          teamName: 'team-a',
          memberName: '',
          originalMessageId: '',
        })
      ).resolves.toEqual({ scheduled: false, reason: 'invalid' });
    } finally {
      await feature.dispose();
      beginTeamQuiesce.mockRestore();
    }
  });

  it('ignores an abort once the preparation has already succeeded', async () => {
    const teamsBasePath = path.join(makeTempRoot(), 'teams');
    const deletionIdentityId = '11111111-1111-4111-8111-111111111111';
    const purgeTeam = vi
      .spyOn(BackendSelectingMemberWorkSyncStore.prototype, 'purgeTeam')
      .mockResolvedValue(undefined);
    const operationResumeTeam = vi.spyOn(MemberWorkSyncTeamOperationGate.prototype, 'resumeTeam');
    const feature = createMemberWorkSyncFeature({
      isManagedByThisProfile: async () => true,
      teamsBasePath,
      lifecycleIdentity: createTestWorkSyncIdentity(),
      configReader: { getConfig: vi.fn(() => Promise.resolve(null)) } as never,
      taskReader: { getTasks: vi.fn(() => Promise.resolve([])) } as never,
      kanbanManager: { getState: vi.fn(() => Promise.resolve(null)) } as never,
      membersMetaStore: { getMembers: vi.fn(() => Promise.resolve([])) } as never,
      internalStorageBackend: {
        selector: {
          select: vi.fn((_sqlite: unknown, json: unknown) => Promise.resolve(json)),
          getBackendInfo: vi.fn(() => null),
        },
        gateway: {},
      } as never,
    });
    const abandon = new AbortController();

    try {
      await expect(
        feature.prepareTeamDeletion(' Team-A ', deletionIdentityId, { signal: abandon.signal })
      ).resolves.toBeUndefined();

      // Negative control for the abort above: a late abort of a preparation that
      // already did its job must not hand the team back. Between prepare and
      // complete the team is quiesced on purpose, because the destructive half
      // of the deletion runs there.
      abandon.abort();
      expect(operationResumeTeam).not.toHaveBeenCalled();
      await expect(
        feature.scheduleProofMissingRecovery({
          teamName: 'team-a',
          memberName: '',
          originalMessageId: '',
        })
      ).rejects.toBeInstanceOf(MemberWorkSyncTeamQuiescedError);
      expect(purgeTeam).toHaveBeenCalledOnce();
    } finally {
      await feature.dispose();
      operationResumeTeam.mockRestore();
      purgeTeam.mockRestore();
    }
  });

  it('cancels and drains admitted scheduled delivery before purging the team', async () => {
    const claudeRoot = makeTempRoot();
    setClaudeBasePathOverride(claudeRoot);
    const teamsBasePath = getTeamsBasePath();
    const teamName = 'team-scheduled-deletion';
    const memberName = 'bob';
    const wakeStarted = createDeferred();
    const releaseWake = createDeferred();
    const wakeCompletedAfterPurge: boolean[] = [];
    let purged = false;
    const purgeOriginal = BackendSelectingMemberWorkSyncStore.prototype.purgeTeam;
    const purgeTeam = vi
      .spyOn(BackendSelectingMemberWorkSyncStore.prototype, 'purgeTeam')
      .mockImplementation(async function (this: BackendSelectingMemberWorkSyncStore, name) {
        await purgeOriginal.call(this, name);
        purged = true;
      });
    const scheduleWake = vi.fn(async () => {
      wakeStarted.resolve();
      await releaseWake.promise;
      wakeCompletedAfterPurge.push(purged);
    });
    const selector = {
      select: vi.fn((_sqlite: unknown, json: unknown) => Promise.resolve(json)),
      getBackendInfo: vi.fn(() => null),
    };
    vi.useFakeTimers();
    const feature = createMemberWorkSyncFeature({
      isManagedByThisProfile: async () => true,
      lifecycleIdentity: createTestWorkSyncIdentity(),
      teamsBasePath,
      configReader: {
        getConfig: vi.fn(() =>
          Promise.resolve({
            name: teamName,
            members: [{ name: memberName, providerId: 'codex' }],
          })
        ),
      } as never,
      taskReader: {
        getTasks: vi.fn(() =>
          Promise.resolve([
            {
              id: 'task-1',
              displayId: '11111111',
              subject: 'Do not wake after permanent deletion',
              status: 'pending',
              owner: memberName,
            },
          ])
        ),
      } as never,
      kanbanManager: {
        getState: vi.fn(() =>
          Promise.resolve({
            teamName,
            reviewers: [],
            tasks: {},
          })
        ),
      } as never,
      membersMetaStore: {
        getMembers: vi.fn(() => Promise.resolve([])),
      } as never,
      isTeamActive: vi.fn(() => Promise.resolve(true)),
      canDispatchNudges: vi.fn(() => Promise.resolve(true)),
      listLifecycleActiveTeamNames: vi.fn(() => Promise.resolve([teamName])),
      nudgeDeliveryWake: { schedule: scheduleWake },
      internalStorageBackend: {
        selector,
        gateway: {},
      } as never,
    });
    let scheduledTick: Promise<unknown> | null = null;

    try {
      await seedShadowReadyMetrics({ teamsBasePath, teamName, memberName });
      const status = await feature.refreshStatus({ teamName, memberName });
      const outboxInput = buildMemberWorkSyncOutboxEnsureInput({
        status,
        hash: new NodeHashAdapter(),
        nowIso: status.evaluatedAt,
      });
      expect(outboxInput).not.toBeNull();
      const jsonStore = new JsonMemberWorkSyncStore(new MemberWorkSyncStorePaths(teamsBasePath));
      await expect(jsonStore.ensurePending(outboxInput!)).resolves.toMatchObject({
        ok: true,
        outcome: 'existing',
      });

      scheduledTick = vi.advanceTimersByTimeAsync(60_000);
      await wakeStarted.promise;

      let deletionSettled = false;
      const deletion = feature.prepareTeamDeletion(teamName).then(() => {
        deletionSettled = true;
      });
      await Promise.resolve();
      expect(deletionSettled).toBe(false);
      expect(purged).toBe(false);

      releaseWake.resolve();
      await Promise.all([scheduledTick, deletion]);
      expect(deletionSettled).toBe(true);
      expect(purgeTeam).toHaveBeenCalledOnce();
      expect(purgeTeam).toHaveBeenCalledWith(teamName, undefined);
      expect(purged).toBe(true);
      expect(wakeCompletedAfterPurge).toEqual([false]);
      expect(scheduleWake).toHaveBeenCalledOnce();

      await vi.advanceTimersByTimeAsync(60_000);
      expect(scheduleWake).toHaveBeenCalledOnce();
    } finally {
      releaseWake.resolve();
      await scheduledTick?.catch(() => undefined);
      await feature.dispose();
      purgeTeam.mockRestore();
      vi.useRealTimers();
    }
  });

  it('dispatches existing due nudges before background stale refresh work', async () => {
    const claudeRoot = makeTempRoot();
    setClaudeBasePathOverride(claudeRoot);
    const teamsBasePath = getTeamsBasePath();
    const teamName = 'team-a';
    const memberName = 'bob';
    let postSeedGetConfigCalls = 0;
    let refreshBlocked = false;
    let releaseRefresh: () => void = () => undefined;
    const refreshBlocker = new Promise<void>((resolve) => {
      releaseRefresh = resolve;
    });
    const getConfig = vi.fn(async () => {
      postSeedGetConfigCalls += 1;
      if (postSeedGetConfigCalls === 2) {
        refreshBlocked = true;
        await refreshBlocker;
      }
      return {
        name: teamName,
        members: [{ name: memberName }],
      };
    });
    const feature = createMemberWorkSyncFeature({
      isManagedByThisProfile: async () => true,
      lifecycleIdentity: createTestWorkSyncIdentity(),
      teamsBasePath,
      configReader: {
        getConfig,
      } as never,
      taskReader: {
        getTasks: vi.fn(async () => [
          {
            id: 'task-1',
            displayId: '11111111',
            subject: 'Ship sync',
            status: 'pending',
            owner: memberName,
          },
        ]),
      } as never,
      kanbanManager: {
        getState: vi.fn(async () => ({
          teamName,
          reviewers: [],
          tasks: {},
        })),
      } as never,
      membersMetaStore: {
        getMembers: vi.fn(async () => []),
      } as never,
    });
    let dispatchPromise: Promise<unknown> | null = null;
    let deletionPromise: Promise<unknown> | null = null;

    try {
      await seedShadowReadyMetrics({ teamsBasePath, teamName, memberName });
      const status = await feature.refreshStatus({ teamName, memberName });
      const outboxInput = buildMemberWorkSyncOutboxEnsureInput({
        status,
        hash: new NodeHashAdapter(),
        nowIso: status.evaluatedAt,
      });
      expect(outboxInput).not.toBeNull();
      const store = new JsonMemberWorkSyncStore(new MemberWorkSyncStorePaths(teamsBasePath));
      await expect(store.ensurePending(outboxInput!)).resolves.toMatchObject({
        ok: true,
        outcome: 'existing',
      });
      await store.write({
        ...status,
        evaluatedAt: new Date(Date.now() - 3 * 60_000).toISOString(),
      });

      postSeedGetConfigCalls = 0;
      dispatchPromise = feature.dispatchDueNudges([teamName]);
      await waitForAssertion(() => {
        expect(refreshBlocked).toBe(true);
      });

      await expect(readInboxMessages({ teamsBasePath, teamName, memberName })).resolves.toEqual(
        expect.arrayContaining([expect.objectContaining({ messageId: outboxInput!.id })])
      );

      let deletionSettled = false;
      deletionPromise = feature.prepareTeamDeletion(teamName).then(async () => {
        await fs.promises.rm(path.join(teamsBasePath, teamName), {
          recursive: true,
          force: true,
        });
        deletionSettled = true;
      });
      await Promise.resolve();
      expect(deletionSettled).toBe(false);

      releaseRefresh();
      await expect(Promise.all([dispatchPromise, deletionPromise])).resolves.toEqual([
        expect.objectContaining({ claimed: 1, delivered: 1 }),
        undefined,
      ]);
      expect(deletionSettled).toBe(true);
      await Promise.resolve();
      expect(fs.existsSync(path.join(teamsBasePath, teamName))).toBe(false);
    } finally {
      releaseRefresh();
      await dispatchPromise?.catch(() => undefined);
      await deletionPromise?.catch(() => undefined);
      await feature.dispose();
    }
  });

  it('drains admitted pending-report replay persistence before deletion purge', async () => {
    const teamsBasePath = path.join(makeTempRoot(), 'teams');
    const teamName = 'team-replay-deletion';
    const replayStarted = createDeferred();
    const releaseReplay = createDeferred();
    const replayWritePath = path.join(
      teamsBasePath,
      teamName,
      'members',
      'bob',
      '.member-work-sync',
      'replay-write.json'
    );
    const listPendingReports = vi
      .spyOn(JsonMemberWorkSyncStore.prototype, 'listPendingReports')
      .mockImplementation(async (requestedTeamName) => {
        replayStarted.resolve();
        await releaseReplay.promise;
        await fs.promises.mkdir(path.dirname(replayWritePath), { recursive: true });
        await fs.promises.writeFile(replayWritePath, requestedTeamName, 'utf8');
        return [];
      });
    const feature = createMemberWorkSyncFeature({
      isManagedByThisProfile: async () => true,
      lifecycleIdentity: createTestWorkSyncIdentity(),
      teamsBasePath,
      configReader: { getConfig: vi.fn(() => Promise.resolve(null)) } as never,
      taskReader: { getTasks: vi.fn(() => Promise.resolve([])) } as never,
      kanbanManager: { getState: vi.fn(() => Promise.resolve(null)) } as never,
      membersMetaStore: { getMembers: vi.fn(() => Promise.resolve([])) } as never,
    });
    let replay: Promise<unknown> | null = null;
    let deletion: Promise<unknown> | null = null;

    try {
      replay = feature.replayPendingReports([teamName]);
      await replayStarted.promise;

      let deletionSettled = false;
      deletion = feature.prepareTeamDeletion(teamName).then(async () => {
        await fs.promises.rm(path.join(teamsBasePath, teamName), {
          recursive: true,
          force: true,
        });
        deletionSettled = true;
      });
      await Promise.resolve();
      expect(deletionSettled).toBe(false);

      releaseReplay.resolve();
      await expect(Promise.all([replay, deletion])).resolves.toEqual([
        { processed: 0, accepted: 0, rejected: 0, superseded: 0 },
        undefined,
      ]);
      expect(listPendingReports).toHaveBeenCalledWith(teamName);
      expect(deletionSettled).toBe(true);
      await Promise.resolve();
      expect(fs.existsSync(path.join(teamsBasePath, teamName))).toBe(false);
    } finally {
      releaseReplay.resolve();
      await replay?.catch(() => undefined);
      await deletion?.catch(() => undefined);
      await feature.dispose();
      listPendingReports.mockRestore();
    }
  });

  it('suppresses queued proof-missing recovery when the original delivery is no longer proof-missing', async () => {
    const claudeRoot = makeTempRoot();
    setClaudeBasePathOverride(claudeRoot);
    const teamsBasePath = getTeamsBasePath();
    const teamName = 'team-a';
    const memberName = 'bob';
    const proofMissingRecoveryGuard = {
      shouldDispatch: vi.fn(async () => ({
        ok: false as const,
        reason: 'proof_missing_recovery_suppressed',
        retryable: false,
      })),
    };
    const feature = createMemberWorkSyncFeature({
      isManagedByThisProfile: async () => true,
      lifecycleIdentity: createTestWorkSyncIdentity(),
      teamsBasePath,
      configReader: {
        getConfig: vi.fn(async () => ({
          name: teamName,
          members: [{ name: memberName }],
        })),
      } as never,
      taskReader: {
        getTasks: vi.fn(async () => [
          {
            id: 'task-1',
            displayId: '11111111',
            subject: 'Ship sync',
            status: 'pending',
            owner: memberName,
          },
        ]),
      } as never,
      kanbanManager: {
        getState: vi.fn(async () => ({
          teamName,
          reviewers: [],
          tasks: {},
        })),
      } as never,
      membersMetaStore: {
        getMembers: vi.fn(async () => []),
      } as never,
      proofMissingRecoveryGuard,
    });

    try {
      await seedShadowReadyMetrics({ teamsBasePath, teamName, memberName });
      const status = await feature.refreshStatus({ teamName, memberName });
      const store = new JsonMemberWorkSyncStore(new MemberWorkSyncStorePaths(teamsBasePath));
      await expect(
        store.ensurePending({
          id: 'member-work-sync:team-a:bob:proof-missing:message-1',
          teamName,
          memberName,
          agendaFingerprint: status.agenda.fingerprint,
          payloadHash: 'payload-hash',
          payload: {
            from: 'system',
            to: memberName,
            messageKind: 'member_work_sync_nudge',
            source: 'member-work-sync',
            actionMode: 'do',
            workSyncIntent: 'agenda_sync',
            workSyncIntentKey: 'proof-missing:message-1',
            text: 'Recover proof',
            taskRefs: [{ taskId: 'task-1', displayId: '11111111', teamName }],
          },
          nowIso: status.evaluatedAt,
        })
      ).resolves.toMatchObject({
        ok: true,
        outcome: 'created',
      });

      await expect(feature.dispatchDueNudges([teamName])).resolves.toEqual({
        claimed: 2,
        delivered: 1,
        superseded: 1,
        retryable: 0,
        terminal: 0,
      });
      expect(proofMissingRecoveryGuard.shouldDispatch).toHaveBeenCalledWith(
        expect.objectContaining({
          teamName,
          memberName,
          intentKey: 'proof-missing:message-1',
          originalMessageId: 'message-1',
          taskIds: ['task-1'],
        })
      );
      const nudges = (await readInboxMessages({ teamsBasePath, teamName, memberName })).filter(
        (message) => message.messageKind === 'member_work_sync_nudge'
      );
      expect(nudges).toHaveLength(1);
      expect(nudges[0]?.text).toContain('Required sync action');
      expect(nudges[0]?.text).not.toContain('Recover proof');
    } finally {
      await feature.dispose();
    }
  });

  it('does not deliver pending nudges until the team is ready for nudge dispatch', async () => {
    const claudeRoot = makeTempRoot();
    setClaudeBasePathOverride(claudeRoot);
    const teamsBasePath = getTeamsBasePath();
    const teamName = 'team-a';
    const memberName = 'bob';
    let canDispatchNudges = false;
    const feature = createMemberWorkSyncFeature({
      isManagedByThisProfile: async () => true,
      lifecycleIdentity: createTestWorkSyncIdentity(),
      teamsBasePath,
      configReader: {
        getConfig: vi.fn(async () => ({
          name: teamName,
          members: [{ name: memberName }],
        })),
      } as never,
      taskReader: {
        getTasks: vi.fn(async () => [
          {
            id: 'task-1',
            displayId: '11111111',
            subject: 'Ship sync',
            status: 'pending',
            owner: memberName,
          },
        ]),
      } as never,
      kanbanManager: {
        getState: vi.fn(async () => ({
          teamName,
          reviewers: [],
          tasks: {},
        })),
      } as never,
      membersMetaStore: {
        getMembers: vi.fn(async () => []),
      } as never,
      canDispatchNudges: vi.fn(async () => canDispatchNudges),
    });

    try {
      await seedShadowReadyMetrics({ teamsBasePath, teamName, memberName });
      const status = await feature.refreshStatus({ teamName, memberName });
      const outboxInput = buildMemberWorkSyncOutboxEnsureInput({
        status,
        hash: new NodeHashAdapter(),
        nowIso: status.evaluatedAt,
      });
      expect(outboxInput).not.toBeNull();
      const store = new JsonMemberWorkSyncStore(new MemberWorkSyncStorePaths(teamsBasePath));
      await expect(store.ensurePending(outboxInput!)).resolves.toMatchObject({
        ok: true,
        outcome: 'existing',
      });

      await expect(feature.dispatchDueNudges([teamName])).resolves.toEqual({
        claimed: 0,
        delivered: 0,
        superseded: 0,
        retryable: 0,
        terminal: 0,
      });
      await expect(readInboxMessages({ teamsBasePath, teamName, memberName })).resolves.toEqual([]);
      await expect(
        readMemberOutboxItems({ teamsBasePath, teamName, memberName })
      ).resolves.toMatchObject({
        [outboxInput!.id]: { status: 'pending' },
      });

      canDispatchNudges = true;
      await expect(feature.dispatchDueNudges([teamName])).resolves.toEqual({
        claimed: 1,
        delivered: 1,
        superseded: 0,
        retryable: 0,
        terminal: 0,
      });
      await expect(
        readInboxMessages({ teamsBasePath, teamName, memberName })
      ).resolves.toMatchObject([{ messageId: outboxInput!.id }]);
    } finally {
      await feature.dispose();
    }
  });

  it('keeps passive unowned history diagnostics free of report credentials and stale writes', async () => {
    const teamsBasePath = path.join(makeTempRoot(), 'teams');
    const teamName = 'unowned-history';
    const memberName = 'bob';
    const schedulers: MemberWorkSyncNudgeDispatchScheduler[] = [];
    const schedulerStart = vi.spyOn(MemberWorkSyncNudgeDispatchScheduler.prototype, 'start')
      .mockImplementation(function (this: MemberWorkSyncNudgeDispatchScheduler) { schedulers.push(this); });
    const feature = createMemberWorkSyncFeature({
      teamsBasePath,
      listLifecycleActiveTeamNames: async () => [teamName],
      isManagedByThisProfile: async () => true,
      lifecycleIdentity: createTestWorkSyncIdentity(),
      startBackground: false,
      allowAutomaticEvent: () => false,
      configReader: {
        getConfig: vi.fn(async () => ({ name: teamName, members: [{ name: memberName }] })),
      } as never,
      taskReader: {
        getTasks: vi.fn(async () => [{
          id: 'task-1', displayId: '11111111', subject: 'Saved history',
          status: 'pending', owner: memberName,
        }]),
      } as never,
      kanbanManager: {
        getState: vi.fn(async () => ({ teamName, reviewers: [], tasks: {} })),
      } as never,
      membersMetaStore: { getMembers: vi.fn(async () => []) } as never,
    });
    try {
      const paths = new MemberWorkSyncStorePaths(teamsBasePath);
      const request = { teamName, memberName };
      const startupScan = vi.spyOn(MemberWorkSyncTeamChangeRouter.prototype, 'enqueueStartupScan');
      try {
        await feature.enqueueStartupScan([teamName]);
        expect(startupScan).not.toHaveBeenCalled();
      } finally {
        startupScan.mockRestore();
      }
      const observed = await feature.getStatus(request);
      expect(observed.reportToken).toBeUndefined();
      expect(fs.existsSync(paths.getReportTokenSecretPath(teamName))).toBe(false);

      // An explicit refresh remains available, but a later passive read must not
      // replace its stale stored observation or reissue its original credential.
      const authored = await feature.refreshStatus(request);
      const store = new JsonMemberWorkSyncStore(paths);
      const stale = { ...authored, evaluatedAt: new Date(Date.now() - 6 * 60_000).toISOString() };
      await store.write(stale);
      const before = await fs.promises.readFile(paths.getReportTokenSecretPath(teamName), 'utf8');
      feature.startBackground();
      expect(schedulers).toHaveLength(1);
      await schedulers[0]!.runOnce();
      expect(await feature.getStatus(request)).toEqual(stale);
      expect(await store.read(request)).toEqual(stale);
      expect(await fs.promises.readFile(paths.getReportTokenSecretPath(teamName), 'utf8')).toBe(before);
    } finally {
      await feature.dispose();
      schedulerStart.mockRestore();
    }
  });

  it('observes stale member work before the team is ready for nudge dispatch', async () => {
    const claudeRoot = makeTempRoot();
    setClaudeBasePathOverride(claudeRoot);
    const teamsBasePath = getTeamsBasePath();
    const teamName = 'team-a';
    const memberName = 'bob';
    const getTasks = vi.fn(async () => [
      {
        id: 'task-1',
        displayId: '11111111',
        subject: 'Ship sync',
        status: 'pending',
        owner: memberName,
      },
    ]);
    const feature = createMemberWorkSyncFeature({
      isManagedByThisProfile: async () => true,
      lifecycleIdentity: createTestWorkSyncIdentity(),
      teamsBasePath,
      configReader: {
        getConfig: vi.fn(async () => ({
          name: teamName,
          members: [{ name: memberName }],
        })),
      } as never,
      taskReader: {
        getTasks,
      } as never,
      kanbanManager: {
        getState: vi.fn(async () => ({
          teamName,
          reviewers: [],
          tasks: {},
        })),
      } as never,
      membersMetaStore: {
        getMembers: vi.fn(async () => []),
      } as never,
      canDispatchNudges: vi.fn(async () => false),
    });

    try {
      await seedShadowReadyMetrics({ teamsBasePath, teamName, memberName });
      const status = await feature.refreshStatus({ teamName, memberName });
      expect(status.state).toBe('needs_sync');
      const taskReadsAfterRefresh = getTasks.mock.calls.length;
      const staleEvaluatedAt = new Date(Date.now() - 3 * 60_000).toISOString();
      const store = new JsonMemberWorkSyncStore(new MemberWorkSyncStorePaths(teamsBasePath));
      await store.write({
        ...status,
        evaluatedAt: staleEvaluatedAt,
      });

      await expect(feature.dispatchDueNudges([teamName])).resolves.toEqual({
        claimed: 0,
        delivered: 0,
        superseded: 0,
        retryable: 0,
        terminal: 0,
      });
      expect(getTasks.mock.calls.length).toBeGreaterThan(taskReadsAfterRefresh);
      await expect(readInboxMessages({ teamsBasePath, teamName, memberName })).resolves.toEqual([]);
      const observed = await store.read({ teamName, memberName });
      expect(Date.parse(observed?.evaluatedAt ?? '')).toBeGreaterThan(Date.parse(staleEvaluatedAt));
    } finally {
      await feature.dispose();
    }
  });

  it('checks nudge dispatch readiness sequentially', async () => {
    const claudeRoot = makeTempRoot();
    setClaudeBasePathOverride(claudeRoot);
    const teamsBasePath = getTeamsBasePath();
    let releaseFirst!: () => void;
    const startedTeams: string[] = [];
    const feature = createMemberWorkSyncFeature({
      isManagedByThisProfile: async () => true,
      lifecycleIdentity: createTestWorkSyncIdentity(),
      teamsBasePath,
      configReader: {
        getConfig: vi.fn(async (teamName: string) => ({
          name: teamName,
          members: [],
        })),
      } as never,
      taskReader: { getTasks: vi.fn(async () => []) } as never,
      kanbanManager: {
        getState: vi.fn(async (teamName: string) => ({ teamName, reviewers: [], tasks: {} })),
      } as never,
      membersMetaStore: { getMembers: vi.fn(async () => []) } as never,
      canDispatchNudges: vi.fn(async (teamName: string) => {
        startedTeams.push(teamName);
        if (teamName === 'team-a') {
          await new Promise<void>((resolve) => {
            releaseFirst = resolve;
          });
        }
        return false;
      }),
    });

    try {
      const dispatch = feature.dispatchDueNudges(['team-a', 'team-b']);
      await Promise.resolve();

      expect(startedTeams).toEqual(['team-a']);

      releaseFirst();
      await expect(dispatch).resolves.toEqual({
        claimed: 0,
        delivered: 0,
        superseded: 0,
        retryable: 0,
        terminal: 0,
      });
      expect(startedTeams).toEqual(['team-a', 'team-b']);
    } finally {
      await feature.dispose();
    }
  });

  it('plans and dispatches due nudges after queued reconcile by default', async () => {
    const claudeRoot = makeTempRoot();
    setClaudeBasePathOverride(claudeRoot);
    const teamsBasePath = getTeamsBasePath();
    const teamName = 'team-a';
    const memberName = 'bob';
    const feature = createMemberWorkSyncFeature({
      isManagedByThisProfile: async () => true,
      lifecycleIdentity: createTestWorkSyncIdentity(),
      teamsBasePath,
      configReader: {
        getConfig: vi.fn(async () => ({
          name: teamName,
          members: [{ name: memberName }],
        })),
      } as never,
      taskReader: {
        getTasks: vi.fn(async () => [
          {
            id: 'task-1',
            displayId: '11111111',
            subject: 'Ship sync',
            status: 'pending',
            owner: memberName,
          },
        ]),
      } as never,
      kanbanManager: {
        getState: vi.fn(async () => ({
          teamName,
          reviewers: [],
          tasks: {},
        })),
      } as never,
      membersMetaStore: {
        getMembers: vi.fn(async () => []),
      } as never,
      queueQuietWindowMs: 1,
    });

    try {
      await seedShadowReadyMetrics({ teamsBasePath, teamName, memberName });
      feature.noteTeamChange({
        type: 'task',
        teamName,
        taskId: 'task-1',
      } as never);

      await waitForAssertion(async () => {
        expect(feature.getQueueDiagnostics()).toMatchObject({ reconciled: 1 });
        const inbox = await fs.promises.readFile(
          path.join(teamsBasePath, teamName, 'inboxes', `${memberName}.json`),
          'utf8'
        );
        expect(inbox).toContain('member_work_sync_nudge');
        expect(inbox).toContain(`member-work-sync:${teamName}:${memberName}:agenda:v1:`);
      });
    } finally {
      await feature.dispose();
    }
  });

  it('drains runtime turn-settled files into queued reconcile and nudge delivery', async () => {
    const claudeRoot = makeTempRoot();
    setClaudeBasePathOverride(claudeRoot);
    const teamsBasePath = getTeamsBasePath();
    const teamName = 'team-a';
    const memberName = 'bob';
    const feature = createMemberWorkSyncFeature({
      isManagedByThisProfile: async () => true,
      lifecycleIdentity: createTestWorkSyncIdentity(),
      teamsBasePath,
      configReader: {
        getConfig: vi.fn(async () => ({
          name: teamName,
          members: [{ name: memberName, providerId: 'opencode' }],
        })),
      } as never,
      taskReader: {
        getTasks: vi.fn(async () => [
          {
            id: 'task-1',
            displayId: '11111111',
            subject: 'Ship sync after settled turn',
            status: 'pending',
            owner: memberName,
          },
        ]),
      } as never,
      kanbanManager: {
        getState: vi.fn(async () => ({
          teamName,
          reviewers: [],
          tasks: {},
        })),
      } as never,
      membersMetaStore: {
        getMembers: vi.fn(async () => []),
      } as never,
      isTeamActive: vi.fn(async () => true),
      queueQuietWindowMs: 1,
      resolveControlUrl: vi.fn(async () => 'http://127.0.0.1:43123'),
    });

    try {
      await seedShadowReadyMetrics({ teamsBasePath, teamName, memberName });
      const env = await feature.buildRuntimeTurnSettledEnvironment({ provider: 'opencode' });
      const spoolRoot = env?.[RUNTIME_TURN_SETTLED_SPOOL_ROOT_ENV];
      expect(spoolRoot).toBeTruthy();
      const eventFileName = '20260505T120000000Z-test.opencode.json';
      await fs.promises.writeFile(
        path.join(spoolRoot!, 'incoming', eventFileName),
        `${JSON.stringify({
          schemaVersion: 1,
          provider: 'opencode',
          source: 'agent-teams-orchestrator-opencode',
          eventName: 'runtime_turn_settled',
          hookEventName: 'Stop',
          sessionId: 'ses-opencode-1',
          runtimePromptMessageId: 'msg_123',
          laneId: 'secondary:opencode:bob',
          memberName,
          teamName,
          cwd: claudeRoot,
          outcome: 'success',
          recordedAt: '2026-05-05T12:00:00.000Z',
        })}\n`,
        'utf8'
      );

      const drain = await feature.drainRuntimeTurnSettledEvents();
      expect(drain).toMatchObject({
        invalid: 0,
        unresolved: 0,
      });

      await waitForAssertion(async () => {
        expect(feature.getQueueDiagnostics()).toMatchObject({ reconciled: 1 });
        const nudges = (await readInboxMessages({ teamsBasePath, teamName, memberName })).filter(
          (message) => message.messageKind === 'member_work_sync_nudge'
        );
        expect(nudges).toHaveLength(1);
        expect(nudges[0]?.text).toContain('11111111');
        const status = await feature.getStatus({ teamName, memberName });
        expect(status).toMatchObject({
          state: 'needs_sync',
          providerId: 'opencode',
          shadow: {
            wouldNudge: true,
            triggerReasons: ['turn_settled'],
          },
        });
      });

      const processedMeta = JSON.parse(
        await fs.promises.readFile(
          path.join(spoolRoot!, 'processed', `${eventFileName}.meta.json`),
          'utf8'
        )
      ) as { outcome?: string; teamName?: string; memberName?: string };
      expect(processedMeta).toMatchObject({
        outcome: 'enqueued',
        teamName,
        memberName,
      });
    } finally {
      await feature.dispose();
    }
  });

  it('delivers a status-only recovery nudge when a delivered Codex nudge settles without report proof', async () => {
    const claudeRoot = makeTempRoot();
    setClaudeBasePathOverride(claudeRoot);
    const teamsBasePath = getTeamsBasePath();
    const teamName = 'team-codex-status-only-recovery';
    const memberName = 'bob';
    const feature = createMemberWorkSyncFeature({
      isManagedByThisProfile: async () => true,
      lifecycleIdentity: createTestWorkSyncIdentity(),
      teamsBasePath,
      recoveryAllocation: { enabled: true },
      configReader: {
        getConfig: vi.fn(async () => ({
          name: teamName,
          members: [{ name: memberName, providerId: 'codex' }],
        })),
      } as never,
      taskReader: {
        getTasks: vi.fn(async () => [
          {
            id: 'task-1',
            displayId: '11111111',
            subject: 'Ship sync after status-only turn',
            status: 'pending',
            owner: memberName,
          },
        ]),
      } as never,
      kanbanManager: {
        getState: vi.fn(async () => ({
          teamName,
          reviewers: [],
          tasks: {},
        })),
      } as never,
      membersMetaStore: {
        getMembers: vi.fn(async () => []),
      } as never,
      isTeamActive: vi.fn(async () => true),
      queueQuietWindowMs: 1,
      resolveControlUrl: vi.fn(async () => 'http://127.0.0.1:43123'),
    });

    try {
      await seedShadowReadyMetrics({ teamsBasePath, teamName, memberName });
      feature.noteTeamChange({ type: 'task', teamName, taskId: 'task-1' } as never);

      await waitForAssertion(async () => {
        const nudges = (await readInboxMessages({ teamsBasePath, teamName, memberName })).filter(
          (message) => message.messageKind === 'member_work_sync_nudge'
        );
        expect(nudges).toHaveLength(1);
        expect(nudges[0]?.text).toContain('11111111');
        expect(nudges[0]?.text).toContain('controlUrl "http://127.0.0.1:43123"');
        const outboxItems = Object.values(
          await readMemberOutboxItems({ teamsBasePath, teamName, memberName })
        );
        expect(outboxItems).toEqual([
          expect.objectContaining({
            status: 'delivered',
          }),
        ]);
        const deliveredOutboxItem = outboxItems[0] as {
          payload?: { workSyncIntentKey?: string };
        };
        expect(deliveredOutboxItem.payload?.workSyncIntentKey).toBeUndefined();
      });

      feature.noteTeamChange({
        type: 'tool-activity',
        teamName,
        detail: JSON.stringify({
          action: 'start',
          activity: {
            memberName,
            toolUseId: 'status-tool-1',
            toolName: 'member_work_sync_status',
            startedAt: '2026-05-05T12:00:00.000Z',
            source: 'runtime',
          },
        }),
      } as never);
      feature.noteTeamChange({
        type: 'tool-activity',
        teamName,
        detail: JSON.stringify({
          action: 'finish',
          memberName,
          toolUseId: 'status-tool-1',
          finishedAt: new Date().toISOString(),
        }),
      } as never);

      const env = await feature.buildRuntimeTurnSettledEnvironment({ provider: 'codex' });
      const spoolRoot = env?.[RUNTIME_TURN_SETTLED_SPOOL_ROOT_ENV];
      expect(spoolRoot).toBeTruthy();
      const eventFileName = '20260505T120001000Z-status-only.codex.json';
      await fs.promises.writeFile(
        path.join(spoolRoot!, 'incoming', eventFileName),
        `${JSON.stringify({
          schemaVersion: 1,
          provider: 'codex',
          source: 'agent-teams-orchestrator-codex-native',
          eventName: 'runtime_turn_settled',
          hookEventName: 'Stop',
          sessionId: 'ses-codex-1',
          memberName,
          teamName,
          cwd: claudeRoot,
          outcome: 'success',
          recordedAt: '2026-05-05T12:00:01.000Z',
        })}\n`,
        'utf8'
      );

      await expect(feature.drainRuntimeTurnSettledEvents()).resolves.toMatchObject({
        invalid: 0,
        unresolved: 0,
      });

      await waitForAssertion(async () => {
        const nudges = (await readInboxMessages({ teamsBasePath, teamName, memberName })).filter(
          (message) => message.messageKind === 'member_work_sync_nudge'
        );
        expect(nudges).toHaveLength(2);
        expect(nudges[1]?.messageId).toContain('status-only');
        expect(nudges[1]?.text).toContain('previous work-sync turn appears to have stopped');
        expect(
          Object.values(await readMemberOutboxItems({ teamsBasePath, teamName, memberName }))
        ).toEqual(
          expect.arrayContaining([
            expect.objectContaining({
              status: 'delivered',
              payload: expect.objectContaining({
                workSyncIntentKey: expect.stringContaining('status-only:'),
              }),
            }),
          ])
        );
      });
    } finally {
      await feature.dispose();
    }
  });

  it.each(['idle_without_assistant_activity', 'timeout'])(
    'does not enqueue remaining-work when a delivered OpenCode nudge settles with %s',
    async (outcome) => {
      const claudeRoot = makeTempRoot();
      setClaudeBasePathOverride(claudeRoot);
      const teamsBasePath = getTeamsBasePath();
      const teamName = `team-opencode-${outcome.replace(/_/g, '-')}-recovery`;
      const memberName = 'bob';
      const feature = createMemberWorkSyncFeature({
        isManagedByThisProfile: async () => true,
        lifecycleIdentity: createTestWorkSyncIdentity(),
        teamsBasePath,
        // The explicit drain below owns event consumption.
        startBackground: false,
        recoveryAllocation: { enabled: true },
        configReader: {
          getConfig: vi.fn(async () => ({
            name: teamName,
            members: [{ name: memberName, providerId: 'opencode' }],
          })),
        } as never,
        taskReader: {
          getTasks: vi.fn(async () => [
            {
              id: 'task-1',
              displayId: '11111111',
              subject: `Ship sync after OpenCode ${outcome}`,
              status: 'pending',
              owner: memberName,
            },
          ]),
        } as never,
        kanbanManager: {
          getState: vi.fn(async () => ({
            teamName,
            reviewers: [],
            tasks: {},
          })),
        } as never,
        membersMetaStore: {
          getMembers: vi.fn(async () => []),
        } as never,
        isTeamActive: vi.fn(async () => true),
        queueQuietWindowMs: 1,
        resolveControlUrl: vi.fn(async () => 'http://127.0.0.1:43123'),
      });

      try {
        await seedShadowReadyMetrics({ teamsBasePath, teamName, memberName });
        feature.noteTeamChange({ type: 'task', teamName, taskId: 'task-1' } as never);

        await waitForAssertion(async () => {
          const nudges = (await readInboxMessages({ teamsBasePath, teamName, memberName })).filter(
            (message) => message.messageKind === 'member_work_sync_nudge'
          );
          expect(nudges).toHaveLength(1);
          expect(nudges[0]?.text).toContain('11111111');
          expect(
            Object.values(await readMemberOutboxItems({ teamsBasePath, teamName, memberName }))
          ).toEqual(
            expect.arrayContaining([
              expect.objectContaining({
                status: 'delivered',
                payload: expect.objectContaining({
                  workSyncIntent: 'agenda_sync',
                }),
              }),
            ])
          );
        });

        const env = await feature.buildRuntimeTurnSettledEnvironment({ provider: 'opencode' });
        const spoolRoot = env?.[RUNTIME_TURN_SETTLED_SPOOL_ROOT_ENV];
        expect(spoolRoot).toBeTruthy();
        const eventFileName = `20260505T120001000Z-${outcome}.opencode.json`;
        await fs.promises.writeFile(
          path.join(spoolRoot!, 'incoming', eventFileName),
          `${JSON.stringify({
            schemaVersion: 1,
            provider: 'opencode',
            source: 'agent-teams-orchestrator-opencode',
            eventName: 'runtime_turn_settled',
            hookEventName: 'Stop',
            sessionId: 'ses-opencode-1',
            runtimePromptMessageId: 'msg_123',
            laneId: 'secondary:opencode:bob',
            memberName,
            teamName,
            cwd: claudeRoot,
            outcome,
            recordedAt: '2026-05-05T12:00:01.000Z',
          })}\n`,
          'utf8'
        );

        await expect(feature.drainRuntimeTurnSettledEvents()).resolves.toMatchObject({
          invalid: 0,
          unresolved: 0,
          ignored: 1,
        });

        const nudges = (await readInboxMessages({ teamsBasePath, teamName, memberName })).filter(
          (message) => message.messageKind === 'member_work_sync_nudge'
        );
        expect(nudges).toHaveLength(1);

        const processedMeta = JSON.parse(
          await fs.promises.readFile(
            path.join(spoolRoot!, 'processed', `${eventFileName}.meta.json`),
            'utf8'
          )
        ) as { outcome?: string; reason?: string };
        expect(processedMeta).toMatchObject({
          outcome: 'ignored',
          reason: `opencode_non_terminal_outcome:${outcome}`,
        });
      } finally {
        await feature.dispose();
      }
    }
  );

  it.each([
    {
      outcome: 'idle_without_assistant_activity',
      expectedReason: 'opencode_non_terminal_outcome:idle_without_assistant_activity',
      processedOutcome: 'ignored',
    },
    {
      outcome: 'success',
      expectedReason: undefined,
      processedOutcome: 'enqueued',
    },
  ])(
    'does not invent extra recovery for OpenCode $outcome events with turnId only',
    async (scenario) => {
      const claudeRoot = makeTempRoot();
      setClaudeBasePathOverride(claudeRoot);
      const teamsBasePath = getTeamsBasePath();
      const teamName = 'team-opencode-turnid-only-ignored';
      const memberName = 'bob';
      const feature = createMemberWorkSyncFeature({
        isManagedByThisProfile: async () => true,
        lifecycleIdentity: createTestWorkSyncIdentity(),
        teamsBasePath,
        configReader: {
          getConfig: vi.fn(async () => ({
            name: teamName,
            members: [{ name: memberName, providerId: 'opencode' }],
          })),
        } as never,
        taskReader: {
          getTasks: vi.fn(async () => [
            {
              id: 'task-1',
              displayId: '11111111',
              subject: 'Ignore launch-like OpenCode idle events',
              status: 'pending',
              owner: memberName,
            },
          ]),
        } as never,
        kanbanManager: {
          getState: vi.fn(async () => ({
            teamName,
            reviewers: [],
            tasks: {},
          })),
        } as never,
        membersMetaStore: {
          getMembers: vi.fn(async () => []),
        } as never,
        isTeamActive: vi.fn(async () => true),
        queueQuietWindowMs: 1,
        resolveControlUrl: vi.fn(async () => 'http://127.0.0.1:43123'),
      });

      try {
        await seedShadowReadyMetrics({ teamsBasePath, teamName, memberName });
        feature.noteTeamChange({ type: 'task', teamName, taskId: 'task-1' } as never);

        await waitForAssertion(async () => {
          const nudges = (await readInboxMessages({ teamsBasePath, teamName, memberName })).filter(
            (message) => message.messageKind === 'member_work_sync_nudge'
          );
          expect(nudges).toHaveLength(1);
          expect(nudges[0]?.text).toContain('11111111');
        });

        const env = await feature.buildRuntimeTurnSettledEnvironment({ provider: 'opencode' });
        const spoolRoot = env?.[RUNTIME_TURN_SETTLED_SPOOL_ROOT_ENV];
        expect(spoolRoot).toBeTruthy();
        const eventFileName = '20260505T120002000Z-turnid-only.opencode.json';
        await fs.promises.writeFile(
          path.join(spoolRoot!, 'incoming', eventFileName),
          `${JSON.stringify({
            schemaVersion: 1,
            provider: 'opencode',
            source: 'agent-teams-orchestrator-opencode',
            eventName: 'runtime_turn_settled',
            hookEventName: 'Stop',
            sessionId: 'ses-opencode-1',
            turnId: 'msg_launch_or_bootstrap',
            laneId: 'secondary:opencode:bob',
            memberName,
            teamName,
            cwd: claudeRoot,
            outcome: scenario.outcome,
            recordedAt: '2026-05-05T12:00:02.000Z',
          })}\n`,
          'utf8'
        );

        await expect(feature.drainRuntimeTurnSettledEvents()).resolves.toMatchObject({
          invalid: 0,
          unresolved: 0,
        });

        const nudges = (await readInboxMessages({ teamsBasePath, teamName, memberName })).filter(
          (message) => message.messageKind === 'member_work_sync_nudge'
        );
        expect(nudges).toHaveLength(1);
        const outboxItems = Object.values(
          (await readMemberOutboxItems({ teamsBasePath, teamName, memberName })) as Record<
            string,
            { payload?: { workSyncIntentKey?: string } }
          >
        );
        expect(
          outboxItems.some((item) => item.payload?.workSyncIntentKey?.startsWith('status-only:'))
        ).toBe(false);

        await waitForAssertion(async () => {
          const processedMeta = JSON.parse(
            await fs.promises.readFile(
              path.join(spoolRoot!, 'processed', `${eventFileName}.meta.json`),
              'utf8'
            )
          ) as {
            outcome?: string;
            reason?: string;
            event?: { turnId?: string; threadId?: string };
          };
          expect(processedMeta).toMatchObject({
            outcome: scenario.processedOutcome,
            event: { turnId: 'msg_launch_or_bootstrap' },
          });
          if (scenario.expectedReason) {
            expect(processedMeta.reason).toBe(scenario.expectedReason);
          } else {
            expect(processedMeta).not.toHaveProperty('reason');
          }
          expect(processedMeta.event).not.toHaveProperty('threadId');
        });
      } finally {
        await feature.dispose();
      }
    }
  );

  it('delivers targeted OpenCode nudges during shadow collection and schedules a delivery wake', async () => {
    const claudeRoot = makeTempRoot();
    setClaudeBasePathOverride(claudeRoot);
    const teamsBasePath = getTeamsBasePath();
    const teamName = 'team-opencode-targeted';
    const memberName = 'alice';
    const nudgeDeliveryWake = {
      schedule: vi.fn(async () => undefined),
    };
    const feature = createMemberWorkSyncFeature({
      isManagedByThisProfile: async () => true,
      lifecycleIdentity: createTestWorkSyncIdentity(),
      teamsBasePath,
      configReader: {
        getConfig: vi.fn(async () => ({
          name: teamName,
          members: [{ name: memberName, providerId: 'opencode' }],
        })),
      } as never,
      taskReader: {
        getTasks: vi.fn(async () => [
          {
            id: 'task-1',
            displayId: '11111111',
            subject: 'Ship OpenCode targeted nudge',
            status: 'pending',
            owner: memberName,
          },
        ]),
      } as never,
      kanbanManager: {
        getState: vi.fn(async () => ({
          teamName,
          reviewers: [],
          tasks: {},
        })),
      } as never,
      membersMetaStore: {
        getMembers: vi.fn(async () => []),
      } as never,
      isTeamActive: vi.fn(async () => true),
      nudgeDeliveryWake,
      queueQuietWindowMs: 1,
    });

    try {
      await seedNonBlockingShadowCollectingMetrics({ teamsBasePath, teamName, memberName });
      feature.noteTeamChange({ type: 'task', teamName, taskId: 'task-1' } as never);

      await waitForAssertion(async () => {
        expect(feature.getQueueDiagnostics()).toMatchObject({ reconciled: 1 });
        const nudges = (await readInboxMessages({ teamsBasePath, teamName, memberName })).filter(
          (message) => message.messageKind === 'member_work_sync_nudge'
        );
        expect(nudges).toHaveLength(1);
        expect(nudges[0]?.text).toContain('11111111');
        expect(nudgeDeliveryWake.schedule).toHaveBeenCalledTimes(1);
        expect(nudgeDeliveryWake.schedule).toHaveBeenCalledWith({
          teamName,
          memberName,
          messageId: nudges[0]?.messageId,
          providerId: 'opencode',
          reason: 'member_work_sync_nudge_inserted',
          delayMs: 500,
        });
        await expect(feature.getMetrics({ teamName })).resolves.toMatchObject({
          phase2Readiness: { state: 'collecting_shadow_data' },
        });
        await expect(feature.getStatus({ teamName, memberName })).resolves.toMatchObject({
          state: 'needs_sync',
          providerId: 'opencode',
          shadow: { wouldNudge: true },
        });
        expect(
          Object.values(await readMemberOutboxItems({ teamsBasePath, teamName, memberName }))
        ).toEqual([
          expect.objectContaining({
            status: 'delivered',
            deliveredMessageId: nudges[0]?.messageId,
          }),
        ]);
      });

      const journal = await fs.promises.readFile(
        path.join(
          teamsBasePath,
          teamName,
          'members',
          memberName,
          '.member-work-sync',
          'journal.jsonl'
        ),
        'utf8'
      );
      expect(journal).toContain('"event":"nudge_delivered"');
      expect(journal).not.toContain('"reason":"phase2_not_ready"');
    } finally {
      await feature.dispose();
    }
  });

  it('delivers Codex inbox-watch nudges while shadow data is still collecting', async () => {
    const claudeRoot = makeTempRoot();
    setClaudeBasePathOverride(claudeRoot);
    const teamsBasePath = getTeamsBasePath();
    const teamName = 'team-codex-shadow-gated';
    const memberName = 'bob';
    const nudgeDeliveryWake = {
      schedule: vi.fn(async () => undefined),
    };
    const feature = createMemberWorkSyncFeature({
      isManagedByThisProfile: async () => true,
      lifecycleIdentity: createTestWorkSyncIdentity(),
      teamsBasePath,
      configReader: {
        getConfig: vi.fn(async () => ({
          name: teamName,
          members: [{ name: memberName, providerId: 'codex' }],
        })),
      } as never,
      taskReader: {
        getTasks: vi.fn(async () => [
          {
            id: 'task-1',
            displayId: '11111111',
            subject: 'Keep Codex gated during shadow collection',
            status: 'pending',
            owner: memberName,
          },
        ]),
      } as never,
      kanbanManager: {
        getState: vi.fn(async () => ({
          teamName,
          reviewers: [],
          tasks: {},
        })),
      } as never,
      membersMetaStore: {
        getMembers: vi.fn(async () => []),
      } as never,
      isTeamActive: vi.fn(async () => true),
      nudgeDeliveryWake,
      queueQuietWindowMs: 1,
    });

    try {
      await seedNonBlockingShadowCollectingMetrics({ teamsBasePath, teamName, memberName });
      feature.noteTeamChange({ type: 'task', teamName, taskId: 'task-1' } as never);

      await waitForAssertion(async () => {
        expect(feature.getQueueDiagnostics()).toMatchObject({ reconciled: 1 });
        const nudges = (await readInboxMessages({ teamsBasePath, teamName, memberName })).filter(
          (message) => message.messageKind === 'member_work_sync_nudge'
        );
        expect(nudges).toHaveLength(1);
        expect(nudges[0]?.text).toContain('11111111');
        expect(nudges[0]?.text).toContain(
          'Required sync action: call member_work_sync_status using only the arguments declared in its schema, then call member_work_sync_report with the returned agendaFingerprint and reportToken.'
        );
        expect(nudges[0]?.text).toContain(
          `For each tool, include teamName "${teamName}" and memberName "${memberName}" only when that field is declared in its schema; otherwise omit it.`
        );
        expect(nudges[0]?.text).toContain(
          'Use the exact tool names and argument schemas exposed by this session, preserving any server prefix and including commandId when required.'
        );
        expect(nudges[0]?.text).not.toMatch(/mcp__(?:agent-teams|team)__/);
        expect(nudgeDeliveryWake.schedule).toHaveBeenCalledWith({
          teamName,
          memberName,
          messageId: nudges[0]?.messageId,
          providerId: 'codex',
          reason: 'member_work_sync_nudge_inserted',
          delayMs: 500,
        });
        expect(
          Object.values(await readMemberOutboxItems({ teamsBasePath, teamName, memberName }))
        ).toEqual([
          expect.objectContaining({
            status: 'delivered',
            deliveredMessageId: nudges[0]?.messageId,
          }),
        ]);
        await expect(feature.getMetrics({ teamName })).resolves.toMatchObject({
          phase2Readiness: { state: 'collecting_shadow_data' },
        });
        await expect(feature.getStatus({ teamName, memberName })).resolves.toMatchObject({
          state: 'needs_sync',
          providerId: 'codex',
          shadow: { wouldNudge: true },
        });
      });

      const journal = await fs.promises.readFile(
        path.join(
          teamsBasePath,
          teamName,
          'members',
          memberName,
          '.member-work-sync',
          'journal.jsonl'
        ),
        'utf8'
      );
      expect(journal).toContain('"event":"nudge_delivered"');
      expect(journal).not.toContain('"reason":"phase2_not_ready"');
    } finally {
      await feature.dispose();
    }
  });

  it('delivers Codex task protocol repair after a settled worker turn despite noisy metrics', async () => {
    const claudeRoot = makeTempRoot();
    setClaudeBasePathOverride(claudeRoot);
    const teamsBasePath = getTeamsBasePath();
    const teamName = 'team-codex-task-protocol-repair';
    const memberName = 'bob';
    const nudgeDeliveryWake = {
      schedule: vi.fn(async () => undefined),
    };
    const feature = createMemberWorkSyncFeature({
      isManagedByThisProfile: async () => true,
      lifecycleIdentity: createTestWorkSyncIdentity(),
      teamsBasePath,
      recoveryAllocation: { enabled: true },
      configReader: {
        getConfig: vi.fn(async () => ({
          name: teamName,
          members: [{ name: memberName, providerId: 'codex' }],
        })),
      } as never,
      taskReader: {
        getTasks: vi.fn(async () => [
          {
            id: 'task-1',
            displayId: '11111111',
            subject: 'Close Codex task protocol',
            status: 'in_progress',
            owner: memberName,
          },
        ]),
      } as never,
      kanbanManager: {
        getState: vi.fn(async () => ({
          teamName,
          reviewers: [],
          tasks: {},
        })),
      } as never,
      membersMetaStore: {
        getMembers: vi.fn(async () => []),
      } as never,
      isTeamActive: vi.fn(async () => true),
      nudgeDeliveryWake,
      queueQuietWindowMs: 1,
    });

    try {
      await seedBlockingShadowCollectingMetrics({
        teamsBasePath,
        teamName,
        memberName,
        metricKind: 'report_rejected',
      });
      feature.noteTeamChange({ type: 'task', teamName, taskId: 'task-1' } as never);

      await waitForAssertion(async () => {
        await expect(feature.getStatus({ teamName, memberName })).resolves.toMatchObject({
          state: 'needs_sync',
          providerId: 'codex',
          diagnostics: expect.arrayContaining(['no_current_report']),
          shadow: { wouldNudge: true },
        });
        await expect(readInboxMessages({ teamsBasePath, teamName, memberName })).resolves.toEqual(
          []
        );
      });

      feature.noteTeamChange({
        type: 'member-turn-settled',
        teamName,
        detail: JSON.stringify({ memberName, provider: 'codex', sourceId: 'test-turn' }),
      } as never);

      await waitForAssertion(async () => {
        const nudges = (await readInboxMessages({ teamsBasePath, teamName, memberName })).filter(
          (message) => message.messageKind === 'member_work_sync_nudge'
        );
        expect(nudges).toHaveLength(1);
        expect(nudges[0]?.text).toContain('Task protocol repair');
        expect(nudges[0]?.text).toContain('task_add_comment');
        expect(nudges[0]?.text).toContain('task_complete');
        expect(nudges[0]?.text).toContain(
          'Required sync action: call member_work_sync_status using only the arguments declared in its schema, then call member_work_sync_report with the returned agendaFingerprint and reportToken.'
        );
        expect(nudges[0]?.text).toContain(
          `For each tool, include teamName "${teamName}" and memberName "${memberName}" only when that field is declared in its schema; otherwise omit it.`
        );
        expect(nudges[0]?.text).toContain(
          'Use the exact tool names and argument schemas exposed by this session, preserving any server prefix and including commandId when required.'
        );
        expect(nudges[0]?.text).not.toMatch(/mcp__(?:agent-teams|team)__/);
        expect(nudgeDeliveryWake.schedule).toHaveBeenCalledWith({
          teamName,
          memberName,
          messageId: nudges[0]?.messageId,
          providerId: 'codex',
          reason: 'member_work_sync_nudge_inserted',
          delayMs: 500,
        });
        const outboxItems = Object.values(
          await readMemberOutboxItems({ teamsBasePath, teamName, memberName })
        );
        expect(outboxItems).toEqual([
          expect.objectContaining({
            status: 'delivered',
            deliveredMessageId: nudges[0]?.messageId,
            payload: expect.objectContaining({
              workSyncIntentKey: expect.stringContaining('task-protocol-repair:'),
            }),
          }),
        ]);
      });

      const journal = await fs.promises.readFile(
        path.join(
          teamsBasePath,
          teamName,
          'members',
          memberName,
          '.member-work-sync',
          'journal.jsonl'
        ),
        'utf8'
      );
      expect(journal).toContain('"event":"runtime_stall_observed"');
      expect(journal).toContain('"event":"nudge_planned"');
      expect(journal).toContain('"reason":"created"');
      expect(journal).toContain('"event":"nudge_delivered"');
    } finally {
      await feature.dispose();
    }
  });

  it('delivers native stale in-progress recovery nudges despite noisy global metrics', async () => {
    const claudeRoot = makeTempRoot();
    setClaudeBasePathOverride(claudeRoot);
    const teamsBasePath = getTeamsBasePath();
    const teamName = 'team-native-stale-in-progress';
    const memberName = 'alice';
    const nudgeDeliveryWake = {
      schedule: vi.fn(async () => undefined),
    };
    const feature = createMemberWorkSyncFeature({
      isManagedByThisProfile: async () => true,
      lifecycleIdentity: createTestWorkSyncIdentity(),
      teamsBasePath,
      configReader: {
        getConfig: vi.fn(async () => ({
          name: teamName,
          members: [{ name: memberName, providerId: 'codex' }],
        })),
      } as never,
      taskReader: {
        getTasks: vi.fn(async () => [
          {
            id: 'task-1',
            displayId: '11111111',
            subject: 'Review landing',
            status: 'in_progress',
            owner: memberName,
          },
        ]),
      } as never,
      kanbanManager: {
        getState: vi.fn(async () => ({
          teamName,
          reviewers: [],
          tasks: {},
        })),
      } as never,
      membersMetaStore: {
        getMembers: vi.fn(async () => []),
      } as never,
      isTeamActive: vi.fn(async () => true),
      nudgeDeliveryWake,
      queueQuietWindowMs: 1,
    });

    try {
      feature.noteTeamChange({ type: 'task', teamName, taskId: 'task-1' } as never);

      let agendaFingerprint = '';
      await waitForAssertion(async () => {
        const status = await feature.getStatus({ teamName, memberName });
        expect(status).toMatchObject({
          state: 'needs_sync',
          providerId: 'codex',
          diagnostics: expect.arrayContaining(['no_current_report']),
          agenda: {
            items: [
              expect.objectContaining({
                reason: 'owned_in_progress_task',
                evidence: expect.objectContaining({ status: 'in_progress' }),
              }),
            ],
          },
        });
        agendaFingerprint = status.agenda.fingerprint;
      });
      expect(await readInboxMessages({ teamsBasePath, teamName, memberName })).toEqual([]);
      expect(nudgeDeliveryWake.schedule).not.toHaveBeenCalled();

      await seedNativeStaleInProgressBlockingMetrics({
        teamsBasePath,
        teamName,
        memberName,
        agendaFingerprint,
      });
      feature.noteTeamChange({ type: 'task', teamName, taskId: 'task-1' } as never);

      await waitForAssertion(async () => {
        const nudges = (await readInboxMessages({ teamsBasePath, teamName, memberName })).filter(
          (message) => message.messageKind === 'member_work_sync_nudge'
        );
        expect(nudges).toHaveLength(1);
        expect(nudges[0]?.text).toContain('Work sync check');
        expect(nudges[0]?.text).toContain('11111111');
        expect(nudgeDeliveryWake.schedule).toHaveBeenCalledTimes(1);
        expect(nudgeDeliveryWake.schedule).toHaveBeenCalledWith({
          teamName,
          memberName,
          messageId: nudges[0]?.messageId,
          providerId: 'codex',
          reason: 'member_work_sync_nudge_inserted',
          delayMs: 500,
        });
        await expect(feature.getMetrics({ teamName })).resolves.toMatchObject({
          phase2Readiness: {
            reasons: expect.arrayContaining(['would_nudge_rate_high']),
          },
        });
        expect(
          Object.values(await readMemberOutboxItems({ teamsBasePath, teamName, memberName }))
        ).toEqual([
          expect.objectContaining({
            status: 'delivered',
            deliveredMessageId: nudges[0]?.messageId,
          }),
        ]);
      });

      const journal = await fs.promises.readFile(
        path.join(
          teamsBasePath,
          teamName,
          'members',
          memberName,
          '.member-work-sync',
          'journal.jsonl'
        ),
        'utf8'
      );
      expect(journal).toContain('"event":"nudge_delivered"');
      expect(journal).toContain('"reason":"created"');
    } finally {
      await feature.dispose();
    }
  });

  it('keeps config provider when runtime member meta omits it before native stale recovery', async () => {
    const claudeRoot = makeTempRoot();
    setClaudeBasePathOverride(claudeRoot);
    const teamsBasePath = getTeamsBasePath();
    const teamName = 'team-native-stale-meta-provider';
    const memberName = 'nickname';
    const nudgeDeliveryWake = {
      schedule: vi.fn(async () => undefined),
    };
    const feature = createMemberWorkSyncFeature({
      isManagedByThisProfile: async () => true,
      lifecycleIdentity: createTestWorkSyncIdentity(),
      teamsBasePath,
      configReader: {
        getConfig: vi.fn(async () => ({
          name: teamName,
          members: [{ name: 'NickName', providerId: 'codex', model: 'gpt-5.5' }],
        })),
      } as never,
      taskReader: {
        getTasks: vi.fn(async () => [
          {
            id: 'task-1',
            displayId: '11111111',
            subject: 'Review landing',
            status: 'in_progress',
            owner: 'NickName',
          },
        ]),
      } as never,
      kanbanManager: {
        getState: vi.fn(async () => ({
          teamName,
          reviewers: [],
          tasks: {},
        })),
      } as never,
      membersMetaStore: {
        getMembers: vi.fn(async () => [
          {
            name: 'NickName',
            role: 'developer',
            agentType: 'general-purpose',
            color: 'blue',
          },
        ]),
      } as never,
      isTeamActive: vi.fn(async () => true),
      nudgeDeliveryWake,
      queueQuietWindowMs: 1,
    });

    try {
      feature.noteTeamChange({ type: 'task', teamName, taskId: 'task-1' } as never);

      let agendaFingerprint = '';
      await waitForAssertion(async () => {
        const status = await feature.getStatus({ teamName, memberName });
        expect(status).toMatchObject({
          state: 'needs_sync',
          providerId: 'codex',
          diagnostics: expect.arrayContaining(['no_current_report']),
          agenda: {
            items: [
              expect.objectContaining({
                reason: 'owned_in_progress_task',
                evidence: expect.objectContaining({ status: 'in_progress' }),
              }),
            ],
          },
        });
        agendaFingerprint = status.agenda.fingerprint;
      });
      expect(await readInboxMessages({ teamsBasePath, teamName, memberName })).toEqual([]);

      await seedNativeStaleInProgressBlockingMetrics({
        teamsBasePath,
        teamName,
        memberName,
        agendaFingerprint,
      });
      feature.noteTeamChange({ type: 'task', teamName, taskId: 'task-1' } as never);

      await waitForAssertion(async () => {
        const nudges = (await readInboxMessages({ teamsBasePath, teamName, memberName })).filter(
          (message) => message.messageKind === 'member_work_sync_nudge'
        );
        expect(nudges).toHaveLength(1);
        expect(nudges[0]?.text).toContain('Work sync check');
        expect(nudges[0]?.text).toContain('11111111');
        expect(nudgeDeliveryWake.schedule).toHaveBeenCalledWith({
          teamName,
          memberName,
          messageId: nudges[0]?.messageId,
          providerId: 'codex',
          reason: 'member_work_sync_nudge_inserted',
          delayMs: 500,
        });
        expect(
          Object.values(await readMemberOutboxItems({ teamsBasePath, teamName, memberName }))
        ).toEqual([
          expect.objectContaining({
            status: 'delivered',
            deliveredMessageId: nudges[0]?.messageId,
          }),
        ]);
      });

      const journal = await fs.promises.readFile(
        path.join(
          teamsBasePath,
          teamName,
          'members',
          memberName,
          '.member-work-sync',
          'journal.jsonl'
        ),
        'utf8'
      );
      expect(journal).toContain('"event":"nudge_delivered"');
      expect(journal).not.toContain('"reason":"blocking_metrics"');
    } finally {
      await feature.dispose();
    }
  });

  it('delivers native stale pending-work recovery nudges despite noisy global metrics', async () => {
    const claudeRoot = makeTempRoot();
    setClaudeBasePathOverride(claudeRoot);
    const teamsBasePath = getTeamsBasePath();
    const teamName = 'team-native-stale-pending';
    const memberName = 'alice';
    const nudgeDeliveryWake = {
      schedule: vi.fn(async () => undefined),
    };
    const feature = createMemberWorkSyncFeature({
      isManagedByThisProfile: async () => true,
      lifecycleIdentity: createTestWorkSyncIdentity(),
      teamsBasePath,
      configReader: {
        getConfig: vi.fn(async () => ({
          name: teamName,
          members: [{ name: memberName, providerId: 'codex' }],
        })),
      } as never,
      taskReader: {
        getTasks: vi.fn(async () => [
          {
            id: 'task-1',
            displayId: '11111111',
            subject: 'Start assigned pending work',
            status: 'pending',
            owner: memberName,
          },
        ]),
      } as never,
      kanbanManager: {
        getState: vi.fn(async () => ({
          teamName,
          reviewers: [],
          tasks: {},
        })),
      } as never,
      membersMetaStore: {
        getMembers: vi.fn(async () => []),
      } as never,
      isTeamActive: vi.fn(async () => true),
      nudgeDeliveryWake,
      queueQuietWindowMs: 1,
    });

    try {
      feature.noteTeamChange({ type: 'task', teamName, taskId: 'task-1' } as never);

      let agendaFingerprint = '';
      await waitForAssertion(async () => {
        const status = await feature.getStatus({ teamName, memberName });
        expect(status).toMatchObject({
          state: 'needs_sync',
          providerId: 'codex',
          diagnostics: expect.arrayContaining(['no_current_report']),
          agenda: {
            items: [
              expect.objectContaining({
                reason: 'owned_pending_task',
                evidence: expect.objectContaining({ status: 'pending' }),
              }),
            ],
          },
        });
        agendaFingerprint = status.agenda.fingerprint;
      });
      expect(await readInboxMessages({ teamsBasePath, teamName, memberName })).toEqual([]);
      expect(nudgeDeliveryWake.schedule).not.toHaveBeenCalled();

      await seedNativeStaleInProgressBlockingMetrics({
        teamsBasePath,
        teamName,
        memberName,
        agendaFingerprint,
      });
      feature.noteTeamChange({ type: 'task', teamName, taskId: 'task-1' } as never);

      await waitForAssertion(async () => {
        const nudges = (await readInboxMessages({ teamsBasePath, teamName, memberName })).filter(
          (message) => message.messageKind === 'member_work_sync_nudge'
        );
        expect(nudges).toHaveLength(1);
        expect(nudges[0]?.text).toContain('Work sync check');
        expect(nudges[0]?.text).toContain('11111111');
        expect(nudgeDeliveryWake.schedule).toHaveBeenCalledTimes(1);
        await expect(feature.getMetrics({ teamName })).resolves.toMatchObject({
          phase2Readiness: {
            reasons: expect.arrayContaining(['would_nudge_rate_high']),
          },
        });
      });

      const journal = await fs.promises.readFile(
        path.join(
          teamsBasePath,
          teamName,
          'members',
          memberName,
          '.member-work-sync',
          'journal.jsonl'
        ),
        'utf8'
      );
      expect(journal).toContain('"event":"nudge_delivered"');
      expect(journal).not.toContain('"reason":"blocking_metrics"');
    } finally {
      await feature.dispose();
    }
  });

  it('delivers still-stuck recovery from json outbox when a delivered agenda nudge gets no report', async () => {
    const claudeRoot = makeTempRoot();
    setClaudeBasePathOverride(claudeRoot);
    const teamsBasePath = getTeamsBasePath();
    const teamName = 'team-json-still-stuck-recovery';
    const memberName = 'alice';
    const nudgeDeliveryWake = {
      schedule: vi.fn(async () => undefined),
    };
    const feature = createMemberWorkSyncFeature({
      isManagedByThisProfile: async () => true,
      lifecycleIdentity: createTestWorkSyncIdentity(),
      teamsBasePath,
      recoveryAllocation: { enabled: true },
      configReader: {
        getConfig: vi.fn(async () => ({
          name: teamName,
          members: [{ name: memberName, providerId: 'codex' }],
        })),
      } as never,
      taskReader: {
        getTasks: vi.fn(async () => [
          {
            id: 'task-1',
            displayId: '11111111',
            subject: 'Recover ignored delivered sync',
            status: 'pending',
            owner: memberName,
          },
        ]),
      } as never,
      kanbanManager: {
        getState: vi.fn(async () => ({
          teamName,
          reviewers: [],
          tasks: {},
        })),
      } as never,
      membersMetaStore: {
        getMembers: vi.fn(async () => []),
      } as never,
      isTeamActive: vi.fn(async () => true),
      nudgeDeliveryWake,
      queueQuietWindowMs: 1,
    });

    try {
      await seedShadowReadyMetrics({ teamsBasePath, teamName, memberName });
      feature.noteTeamChange({ type: 'task', teamName, taskId: 'task-1' } as never);

      let agendaFingerprint = '';
      await waitForAssertion(async () => {
        const status = await feature.getStatus({ teamName, memberName });
        agendaFingerprint = status.agenda.fingerprint;
        const nudges = (await readInboxMessages({ teamsBasePath, teamName, memberName })).filter(
          (message) => message.messageKind === 'member_work_sync_nudge'
        );
        expect(nudges).toHaveLength(1);
        expect(
          Object.values(await readMemberOutboxItems({ teamsBasePath, teamName, memberName }))
        ).toEqual([
          expect.objectContaining({
            status: 'delivered',
            deliveredMessageId: nudges[0]?.messageId,
          }),
        ]);
      });

      await backdateDeliveredOutboxItems({
        teamsBasePath,
        teamName,
        memberName,
        updatedAt: new Date(Date.now() - 10 * 60_000).toISOString(),
      });
      await seedNativeStaleInProgressBlockingMetrics({
        teamsBasePath,
        teamName,
        memberName,
        agendaFingerprint,
      });
      feature.noteTeamChange({ type: 'task', teamName, taskId: 'task-1' } as never);

      await waitForAssertion(async () => {
        const nudges = (await readInboxMessages({ teamsBasePath, teamName, memberName })).filter(
          (message) => message.messageKind === 'member_work_sync_nudge'
        );
        expect(nudges).toHaveLength(2);
        expect(nudges[1]?.messageId).toContain('agenda-sync-still-stuck');
        expect(nudges[1]?.text).toContain('still no accepted member_work_sync_report');
        expect(
          Object.values(await readMemberOutboxItems({ teamsBasePath, teamName, memberName }))
        ).toEqual(
          expect.arrayContaining([
            expect.objectContaining({
              status: 'delivered',
              deliveredMessageId: nudges[1]?.messageId,
            }),
          ])
        );
      });
    } finally {
      await feature.dispose();
    }
  });

  it('delivers targeted OpenCode nudges even when global phase2 metrics are noisy', async () => {
    const claudeRoot = makeTempRoot();
    setClaudeBasePathOverride(claudeRoot);
    const teamsBasePath = getTeamsBasePath();
    const teamName = 'team-opencode-blocking-metrics';
    const memberName = 'alice';
    const nudgeDeliveryWake = {
      schedule: vi.fn(async () => undefined),
    };
    const feature = createMemberWorkSyncFeature({
      isManagedByThisProfile: async () => true,
      lifecycleIdentity: createTestWorkSyncIdentity(),
      teamsBasePath,
      configReader: {
        getConfig: vi.fn(async () => ({
          name: teamName,
          members: [{ name: memberName, providerId: 'opencode' }],
        })),
      } as never,
      taskReader: {
        getTasks: vi.fn(async () => [
          {
            id: 'task-1',
            displayId: '11111111',
            subject: 'Nudge OpenCode despite noisy global metrics',
            status: 'pending',
            owner: memberName,
          },
        ]),
      } as never,
      kanbanManager: {
        getState: vi.fn(async () => ({
          teamName,
          reviewers: [],
          tasks: {},
        })),
      } as never,
      membersMetaStore: {
        getMembers: vi.fn(async () => []),
      } as never,
      isTeamActive: vi.fn(async () => true),
      nudgeDeliveryWake,
      queueQuietWindowMs: 1,
    });

    try {
      await seedMatureBlockingMetrics({
        teamsBasePath,
        teamName,
        memberName,
        metricKinds: ['would_nudge', 'fingerprint_changed'],
      });
      feature.noteTeamChange({ type: 'task', teamName, taskId: 'task-1' } as never);

      await waitForAssertion(async () => {
        expect(feature.getQueueDiagnostics()).toMatchObject({ reconciled: 1 });
        const nudges = (await readInboxMessages({ teamsBasePath, teamName, memberName })).filter(
          (message) => message.messageKind === 'member_work_sync_nudge'
        );
        expect(nudges).toHaveLength(1);
        expect(nudges[0]?.text).toContain('11111111');
        expect(nudgeDeliveryWake.schedule).toHaveBeenCalledTimes(1);
        expect(nudgeDeliveryWake.schedule).toHaveBeenCalledWith({
          teamName,
          memberName,
          messageId: nudges[0]?.messageId,
          providerId: 'opencode',
          reason: 'member_work_sync_nudge_inserted',
          delayMs: 500,
        });
        await expect(feature.getMetrics({ teamName })).resolves.toMatchObject({
          phase2Readiness: {
            state: 'blocked',
            reasons: expect.arrayContaining(['would_nudge_rate_high', 'fingerprint_churn_high']),
          },
        });
      });

      const journal = await fs.promises.readFile(
        path.join(
          teamsBasePath,
          teamName,
          'members',
          memberName,
          '.member-work-sync',
          'journal.jsonl'
        ),
        'utf8'
      );
      expect(journal).toContain('"event":"nudge_delivered"');
      expect(journal).not.toContain('"reason":"blocking_metrics"');
    } finally {
      await feature.dispose();
    }
  });

  it('delivers targeted lead nudges even when global phase2 metrics are noisy', async () => {
    const claudeRoot = makeTempRoot();
    setClaudeBasePathOverride(claudeRoot);
    const teamsBasePath = getTeamsBasePath();
    const teamName = 'team-lead-blocking-metrics';
    const memberName = 'team-lead';
    const nudgeDeliveryWake = {
      schedule: vi.fn(async () => undefined),
    };
    const feature = createMemberWorkSyncFeature({
      isManagedByThisProfile: async () => true,
      lifecycleIdentity: createTestWorkSyncIdentity(),
      teamsBasePath,
      configReader: {
        getConfig: vi.fn(async () => ({
          name: teamName,
          members: [{ name: memberName, providerId: 'codex', agentType: 'team-lead' }],
        })),
      } as never,
      taskReader: {
        getTasks: vi.fn(async () => [
          {
            id: 'task-1',
            displayId: '11111111',
            subject: 'Resolve lead clarification',
            status: 'pending',
            owner: memberName,
          },
        ]),
      } as never,
      kanbanManager: {
        getState: vi.fn(async () => ({
          teamName,
          reviewers: [],
          tasks: {},
        })),
      } as never,
      membersMetaStore: {
        getMembers: vi.fn(async () => []),
      } as never,
      isTeamActive: vi.fn(async () => true),
      nudgeDeliveryWake,
      queueQuietWindowMs: 1,
    });

    try {
      await seedMatureBlockingMetrics({
        teamsBasePath,
        teamName,
        memberName,
        metricKinds: ['would_nudge', 'fingerprint_changed'],
      });
      feature.noteTeamChange({ type: 'task', teamName, taskId: 'task-1' } as never);

      await waitForAssertion(async () => {
        expect(feature.getQueueDiagnostics()).toMatchObject({ reconciled: 1 });
        const nudges = (await readInboxMessages({ teamsBasePath, teamName, memberName })).filter(
          (message) => message.messageKind === 'member_work_sync_nudge'
        );
        expect(nudges).toHaveLength(1);
        expect(nudges[0]?.text).toContain('11111111');
        expect(nudgeDeliveryWake.schedule).toHaveBeenCalledTimes(1);
        expect(nudgeDeliveryWake.schedule).toHaveBeenCalledWith({
          teamName,
          memberName,
          messageId: nudges[0]?.messageId,
          providerId: 'codex',
          reason: 'member_work_sync_nudge_inserted',
          delayMs: 500,
        });
        await expect(feature.getMetrics({ teamName })).resolves.toMatchObject({
          phase2Readiness: {
            state: 'blocked',
            reasons: expect.arrayContaining(['would_nudge_rate_high', 'fingerprint_churn_high']),
          },
        });
      });

      const journal = await fs.promises.readFile(
        path.join(
          teamsBasePath,
          teamName,
          'members',
          memberName,
          '.member-work-sync',
          'journal.jsonl'
        ),
        'utf8'
      );
      expect(journal).toContain('"event":"nudge_delivered"');
      expect(journal).not.toContain('"reason":"blocking_metrics"');
    } finally {
      await feature.dispose();
    }
  });

  it('keeps targeted OpenCode nudge idempotent after noisy metrics become ready', async () => {
    const claudeRoot = makeTempRoot();
    setClaudeBasePathOverride(claudeRoot);
    const teamsBasePath = getTeamsBasePath();
    const teamName = 'team-opencode-metrics-recovery';
    const memberName = 'alice';
    const nudgeDeliveryWake = {
      schedule: vi.fn(async () => undefined),
    };
    const feature = createMemberWorkSyncFeature({
      isManagedByThisProfile: async () => true,
      lifecycleIdentity: createTestWorkSyncIdentity(),
      teamsBasePath,
      configReader: {
        getConfig: vi.fn(async () => ({
          name: teamName,
          members: [{ name: memberName, providerId: 'opencode' }],
        })),
      } as never,
      taskReader: {
        getTasks: vi.fn(async () => [
          {
            id: 'task-1',
            displayId: '11111111',
            subject: 'Keep OpenCode nudge idempotent after metrics ready',
            status: 'pending',
            owner: memberName,
          },
        ]),
      } as never,
      kanbanManager: {
        getState: vi.fn(async () => ({
          teamName,
          reviewers: [],
          tasks: {},
        })),
      } as never,
      membersMetaStore: {
        getMembers: vi.fn(async () => []),
      } as never,
      isTeamActive: vi.fn(async () => true),
      nudgeDeliveryWake,
      queueQuietWindowMs: 1,
    });

    try {
      await seedMatureBlockingMetrics({
        teamsBasePath,
        teamName,
        memberName,
        metricKinds: ['would_nudge', 'fingerprint_changed'],
      });
      feature.noteTeamChange({ type: 'task', teamName, taskId: 'task-1' } as never);

      await waitForAssertion(async () => {
        expect(feature.getQueueDiagnostics()).toMatchObject({ reconciled: 1 });
        const nudges = (await readInboxMessages({ teamsBasePath, teamName, memberName })).filter(
          (message) => message.messageKind === 'member_work_sync_nudge'
        );
        expect(nudges).toHaveLength(1);
        expect(nudgeDeliveryWake.schedule).toHaveBeenCalledTimes(1);
        await expect(feature.getMetrics({ teamName })).resolves.toMatchObject({
          phase2Readiness: {
            state: 'blocked',
            reasons: expect.arrayContaining(['would_nudge_rate_high', 'fingerprint_churn_high']),
          },
        });
      });

      await seedShadowReadyMetrics({ teamsBasePath, teamName, memberName });
      feature.noteTeamChange({ type: 'task', teamName, taskId: 'task-1' } as never);

      await waitForAssertion(async () => {
        const nudges = (await readInboxMessages({ teamsBasePath, teamName, memberName })).filter(
          (message) => message.messageKind === 'member_work_sync_nudge'
        );
        expect(nudges).toHaveLength(1);
        expect(nudges[0]?.text).toContain('11111111');
        expect(nudgeDeliveryWake.schedule).toHaveBeenCalledTimes(1);
        expect(nudgeDeliveryWake.schedule).toHaveBeenLastCalledWith({
          teamName,
          memberName,
          messageId: nudges[0]?.messageId,
          providerId: 'opencode',
          reason: 'member_work_sync_nudge_inserted',
          delayMs: 500,
        });
        expect(
          Object.values(await readMemberOutboxItems({ teamsBasePath, teamName, memberName }))
        ).toEqual([
          expect.objectContaining({
            status: 'delivered',
            deliveredMessageId: nudges[0]?.messageId,
          }),
        ]);
      });
    } finally {
      await feature.dispose();
    }
  });

  it('keeps targeted OpenCode nudges retryable when prompt delivery is busy', async () => {
    const claudeRoot = makeTempRoot();
    setClaudeBasePathOverride(claudeRoot);
    const teamsBasePath = getTeamsBasePath();
    const teamName = 'team-opencode-busy';
    const memberName = 'alice';
    const nudgeDeliveryWake = {
      schedule: vi.fn(async () => undefined),
    };
    let promptDeliveryBusy = true;
    const promptDeliveryBusySignal = {
      isBusy: vi.fn(async () =>
        promptDeliveryBusy
          ? {
              busy: true,
              reason: 'opencode_prompt_delivery_active',
              retryAfterIso: '2026-05-05T12:05:00.000Z',
            }
          : { busy: false }
      ),
    };
    const feature = createMemberWorkSyncFeature({
      isManagedByThisProfile: async () => true,
      lifecycleIdentity: createTestWorkSyncIdentity(),
      teamsBasePath,
      configReader: {
        getConfig: vi.fn(async () => ({
          name: teamName,
          members: [{ name: memberName, providerId: 'opencode' }],
        })),
      } as never,
      taskReader: {
        getTasks: vi.fn(async () => [
          {
            id: 'task-1',
            displayId: '11111111',
            subject: 'Ship OpenCode busy nudge',
            status: 'pending',
            owner: memberName,
          },
        ]),
      } as never,
      kanbanManager: {
        getState: vi.fn(async () => ({
          teamName,
          reviewers: [],
          tasks: {},
        })),
      } as never,
      membersMetaStore: {
        getMembers: vi.fn(async () => []),
      } as never,
      isTeamActive: vi.fn(async () => true),
      extraBusySignals: [promptDeliveryBusySignal],
      nudgeDeliveryWake,
      queueQuietWindowMs: 1,
    });

    try {
      await seedNonBlockingShadowCollectingMetrics({ teamsBasePath, teamName, memberName });
      feature.noteTeamChange({ type: 'task', teamName, taskId: 'task-1' } as never);

      await waitForAssertion(async () => {
        expect(feature.getQueueDiagnostics()).toMatchObject({ reconciled: 1 });
        expect(await readInboxMessages({ teamsBasePath, teamName, memberName })).toEqual([]);
        expect(nudgeDeliveryWake.schedule).not.toHaveBeenCalled();
        expect(
          Object.values(await readMemberOutboxItems({ teamsBasePath, teamName, memberName }))
        ).toEqual([
          expect.objectContaining({
            status: 'failed_retryable',
            lastError: 'member_busy:opencode_prompt_delivery_active',
            nextAttemptAt: '2026-05-05T12:05:00.000Z',
          }),
        ]);
      });

      const journal = await fs.promises.readFile(
        path.join(
          teamsBasePath,
          teamName,
          'members',
          memberName,
          '.member-work-sync',
          'journal.jsonl'
        ),
        'utf8'
      );
      expect(journal).toContain('"event":"member_busy"');
      expect(journal).toContain('"reason":"member_busy:opencode_prompt_delivery_active"');
      expect(journal).not.toContain('"event":"nudge_delivered"');

      promptDeliveryBusy = false;
      await forceRetryableOutboxDue({
        teamsBasePath,
        teamName,
        memberName,
        nextAttemptAt: new Date(Date.now() - 1_000).toISOString(),
      });

      await expect(feature.dispatchDueNudges([teamName])).resolves.toEqual({
        claimed: 1,
        delivered: 1,
        superseded: 0,
        retryable: 0,
        terminal: 0,
      });
      await waitForAssertion(async () => {
        const nudges = (await readInboxMessages({ teamsBasePath, teamName, memberName })).filter(
          (message) => message.messageKind === 'member_work_sync_nudge'
        );
        expect(nudges).toHaveLength(1);
        expect(nudges[0]?.text).toContain('11111111');
        expect(nudgeDeliveryWake.schedule).toHaveBeenCalledTimes(1);
        expect(nudgeDeliveryWake.schedule).toHaveBeenCalledWith({
          teamName,
          memberName,
          messageId: nudges[0]?.messageId,
          providerId: 'opencode',
          reason: 'member_work_sync_nudge_inserted',
          delayMs: 500,
        });
        expect(
          Object.values(await readMemberOutboxItems({ teamsBasePath, teamName, memberName }))
        ).toEqual([
          expect.objectContaining({
            status: 'delivered',
            deliveredMessageId: nudges[0]?.messageId,
          }),
        ]);
      });

      const recoveredJournal = await fs.promises.readFile(
        path.join(
          teamsBasePath,
          teamName,
          'members',
          memberName,
          '.member-work-sync',
          'journal.jsonl'
        ),
        'utf8'
      );
      expect(recoveredJournal).toContain('"event":"nudge_delivered"');
    } finally {
      await feature.dispose();
    }
  });

  it('delivers native targeted recovery when agenda telemetry makes readiness noisy', async () => {
    const claudeRoot = makeTempRoot();
    setClaudeBasePathOverride(claudeRoot);
    const teamsBasePath = getTeamsBasePath();
    const teamName = 'team-a';
    const memberName = 'bob';
    const feature = createMemberWorkSyncFeature({
      isManagedByThisProfile: async () => true,
      lifecycleIdentity: createTestWorkSyncIdentity(),
      teamsBasePath,
      configReader: {
        getConfig: vi.fn(async () => ({
          name: teamName,
          members: [{ name: memberName, providerId: 'codex' }],
        })),
      } as never,
      taskReader: {
        getTasks: vi.fn(async () => [
          {
            id: 'task-1',
            displayId: '11111111',
            subject: 'Ship sync despite self-noisy readiness',
            status: 'pending',
            owner: memberName,
          },
        ]),
      } as never,
      kanbanManager: {
        getState: vi.fn(async () => ({
          teamName,
          reviewers: [],
          tasks: {},
        })),
      } as never,
      membersMetaStore: {
        getMembers: vi.fn(async () => []),
      } as never,
      isTeamActive: vi.fn(async () => true),
      queueQuietWindowMs: 1,
    });

    try {
      await seedMatureBlockingMetrics({
        teamsBasePath,
        teamName,
        memberName,
        metricKinds: ['would_nudge', 'fingerprint_changed'],
      });
      await expect(feature.getMetrics({ teamName })).resolves.toMatchObject({
        phase2Readiness: {
          state: 'blocked',
          reasons: expect.arrayContaining(['would_nudge_rate_high', 'fingerprint_churn_high']),
        },
      });
      feature.noteTeamChange({ type: 'task', teamName, taskId: 'task-1' } as never);

      await waitForAssertion(async () => {
        expect(feature.getQueueDiagnostics()).toMatchObject({ reconciled: 1 });
        const metrics = await feature.getMetrics({ teamName });
        expect(metrics.phase2Readiness).toMatchObject({
          state: 'blocked',
          reasons: expect.arrayContaining(['would_nudge_rate_high', 'fingerprint_churn_high']),
        });
        const nudges = (await readInboxMessages({ teamsBasePath, teamName, memberName })).filter(
          (message) => message.messageKind === 'member_work_sync_nudge'
        );
        expect(nudges).toHaveLength(1);
        expect(nudges[0]?.text).toContain('11111111');
        const outboxItems = Object.values(
          await readMemberOutboxItems({ teamsBasePath, teamName, memberName })
        );
        expect(outboxItems).toEqual([
          expect.objectContaining({
            status: 'delivered',
          }),
        ]);
      });

      const wouldNudgeCountBeforeStorm = (await feature.getMetrics({ teamName })).wouldNudgeCount;
      for (let index = 0; index < 12; index += 1) {
        const reconciledBefore = feature.getQueueDiagnostics().reconciled;
        feature.noteTeamChange({ type: 'task', teamName, taskId: 'task-1' } as never);
        await waitForAssertion(() => {
          expect(feature.getQueueDiagnostics()).toMatchObject({
            queued: 0,
            running: 0,
          });
          expect(feature.getQueueDiagnostics().reconciled).toBeGreaterThanOrEqual(
            reconciledBefore + 1
          );
        });
      }
      const stormMetrics = await feature.getMetrics({ teamName });
      expect(stormMetrics.wouldNudgeCount).toBeGreaterThan(wouldNudgeCountBeforeStorm);
      expect(stormMetrics.phase2Readiness).toMatchObject({
        state: 'blocked',
        reasons: expect.arrayContaining(['would_nudge_rate_high', 'fingerprint_churn_high']),
      });
      expect(
        (await readInboxMessages({ teamsBasePath, teamName, memberName })).filter(
          (message) => message.messageKind === 'member_work_sync_nudge'
        )
      ).toHaveLength(1);
      expect(
        Object.values(await readMemberOutboxItems({ teamsBasePath, teamName, memberName }))
      ).toEqual([expect.objectContaining({ status: 'delivered' })]);

      const journal = await fs.promises.readFile(
        path.join(
          teamsBasePath,
          teamName,
          'members',
          memberName,
          '.member-work-sync',
          'journal.jsonl'
        ),
        'utf8'
      );
      expect(journal).toContain('"event":"nudge_delivered"');
      expect(journal).not.toContain('"reason":"blocking_metrics"');
    } finally {
      await feature.dispose();
    }
  });

  it('keeps the planner silent for a peer safety blocker and recovers after metrics clear', async () => {
    const claudeRoot = makeTempRoot();
    setClaudeBasePathOverride(claudeRoot);
    const teamsBasePath = getTeamsBasePath();
    const teamName = 'team-report-rejection-planner';
    const safetyMemberName = 'alice';
    const memberName = 'bob';
    const feature = createMemberWorkSyncFeature({
      isManagedByThisProfile: async () => true,
      lifecycleIdentity: createTestWorkSyncIdentity(),
      teamsBasePath,
      configReader: {
        getConfig: vi.fn(async () => ({
          name: teamName,
          members: [
            { name: safetyMemberName, providerId: 'codex' },
            { name: memberName, providerId: 'codex' },
          ],
        })),
      } as never,
      taskReader: {
        getTasks: vi.fn(async () => [
          {
            id: 'task-1',
            displayId: '11111111',
            subject: 'Wait until safety metrics recover',
            status: 'pending',
            owner: memberName,
          },
        ]),
      } as never,
      kanbanManager: {
        getState: vi.fn(async () => ({
          teamName,
          reviewers: [],
          tasks: {},
        })),
      } as never,
      membersMetaStore: {
        getMembers: vi.fn(async () => []),
      } as never,
      isTeamActive: vi.fn(async () => true),
      queueQuietWindowMs: 1,
    });

    try {
      await seedMatureBlockingMetrics({
        teamsBasePath,
        teamName,
        memberName: safetyMemberName,
        memberNames: [safetyMemberName, memberName],
        metricKinds: ['would_nudge', 'fingerprint_changed', 'report_rejected'],
      });
      feature.noteTeamChange({ type: 'task', teamName, taskId: 'task-1' } as never);

      await waitForAssertion(async () => {
        expect(feature.getQueueDiagnostics()).toMatchObject({ reconciled: 1 });
        await expect(feature.getMetrics({ teamName })).resolves.toMatchObject({
          phase2Readiness: {
            state: 'blocked',
            reasons: expect.arrayContaining([
              'would_nudge_rate_high',
              'fingerprint_churn_high',
              'report_rejection_rate_high',
            ]),
          },
          recentEvents: expect.arrayContaining([
            expect.objectContaining({
              memberName: safetyMemberName,
              kind: 'report_rejected',
            }),
          ]),
        });
        await expect(readInboxMessages({ teamsBasePath, teamName, memberName })).resolves.toEqual(
          []
        );
        await expect(
          readMemberOutboxItems({ teamsBasePath, teamName, memberName })
        ).resolves.toEqual({});
      });

      const blockedJournal = await fs.promises.readFile(
        path.join(
          teamsBasePath,
          teamName,
          'members',
          memberName,
          '.member-work-sync',
          'journal.jsonl'
        ),
        'utf8'
      );
      const plannerBlock = blockedJournal
        .trim()
        .split('\n')
        .map((line) => JSON.parse(line) as Record<string, unknown>)
        .find((event) => event.source === 'nudge_planner' && event.reason === 'blocking_metrics');
      expect(plannerBlock).toMatchObject({
        event: 'nudge_skipped',
        diagnostics: expect.arrayContaining([
          'phase2_readiness:would_nudge_rate_high',
          'phase2_readiness:fingerprint_churn_high',
          'phase2_readiness:report_rejection_rate_high',
        ]),
        metadata: expect.objectContaining({
          phase2ReadinessState: 'blocked',
          phase2ReadinessReasons: expect.stringContaining('report_rejection_rate_high'),
          reportRejectionRate: 1,
          maxReportRejectionRate: 0.2,
        }),
      });

      await seedShadowReadyMetrics({ teamsBasePath, teamName, memberName });
      feature.noteTeamChange({ type: 'task', teamName, taskId: 'task-1' } as never);
      await waitForAssertion(async () => {
        expect(feature.getQueueDiagnostics().reconciled).toBeGreaterThanOrEqual(2);
        const nudges = (await readInboxMessages({ teamsBasePath, teamName, memberName })).filter(
          (message) => message.messageKind === 'member_work_sync_nudge'
        );
        expect(nudges).toHaveLength(1);
        expect(nudges[0]?.text).toContain('11111111');
        expect(
          Object.values(await readMemberOutboxItems({ teamsBasePath, teamName, memberName }))
        ).toEqual([expect.objectContaining({ status: 'delivered' })]);
      });
    } finally {
      await feature.dispose();
    }
  });

  it('recovers a safety-blocked queued nudge after metrics clear and the feature restarts', async () => {
    const claudeRoot = makeTempRoot();
    setClaudeBasePathOverride(claudeRoot);
    const teamsBasePath = getTeamsBasePath();
    const teamName = 'team-report-rejection-dispatch';
    const memberName = 'bob';
    let canDispatchNudges = false;
    const createFeature = () =>
      createMemberWorkSyncFeature({
        isManagedByThisProfile: async () => true,
        lifecycleIdentity: createTestWorkSyncIdentity(),
        teamsBasePath,
        configReader: {
          getConfig: vi.fn(async () => ({
            name: teamName,
            members: [{ name: memberName, providerId: 'codex' }],
          })),
        } as never,
        taskReader: {
          getTasks: vi.fn(async () => [
            {
              id: 'task-1',
              displayId: '11111111',
              subject: 'Keep unsafe report recovery queued',
              status: 'pending',
              owner: memberName,
            },
          ]),
        } as never,
        kanbanManager: {
          getState: vi.fn(async () => ({
            teamName,
            reviewers: [],
            tasks: {},
          })),
        } as never,
        membersMetaStore: {
          getMembers: vi.fn(async () => []),
        } as never,
        isTeamActive: vi.fn(async () => true),
        canDispatchNudges: vi.fn(async () => canDispatchNudges),
        queueQuietWindowMs: 1,
      });
    let feature = createFeature();

    try {
      feature.noteTeamChange({ type: 'task', teamName, taskId: 'task-1' } as never);

      await waitForAssertion(async () => {
        expect(feature.getQueueDiagnostics()).toMatchObject({ reconciled: 1 });
        expect(
          Object.values(await readMemberOutboxItems({ teamsBasePath, teamName, memberName }))
        ).toEqual([expect.objectContaining({ status: 'pending' })]);
      });

      await seedMatureBlockingMetrics({
        teamsBasePath,
        teamName,
        memberName,
        metricKinds: ['would_nudge', 'fingerprint_changed', 'report_rejected'],
      });
      canDispatchNudges = true;

      await expect(feature.dispatchDueNudges([teamName])).resolves.toEqual({
        claimed: 1,
        delivered: 0,
        superseded: 0,
        retryable: 1,
        terminal: 0,
      });
      await expect(feature.getMetrics({ teamName })).resolves.toMatchObject({
        phase2Readiness: {
          state: 'blocked',
          reasons: expect.arrayContaining([
            'would_nudge_rate_high',
            'fingerprint_churn_high',
            'report_rejection_rate_high',
          ]),
        },
      });
      await expect(readInboxMessages({ teamsBasePath, teamName, memberName })).resolves.toEqual([]);
      expect(
        Object.values(await readMemberOutboxItems({ teamsBasePath, teamName, memberName }))
      ).toEqual([
        expect.objectContaining({
          status: 'failed_retryable',
          lastError: 'blocking_metrics',
        }),
      ]);

      const journal = await fs.promises.readFile(
        path.join(
          teamsBasePath,
          teamName,
          'members',
          memberName,
          '.member-work-sync',
          'journal.jsonl'
        ),
        'utf8'
      );
      const dispatcherBlock = journal
        .trim()
        .split('\n')
        .map((line) => JSON.parse(line) as Record<string, unknown>)
        .find(
          (event) => event.source === 'nudge_dispatcher' && event.reason === 'blocking_metrics'
        );
      expect(dispatcherBlock).toMatchObject({
        event: 'nudge_skipped',
        diagnostics: expect.arrayContaining([
          'phase2_readiness:would_nudge_rate_high',
          'phase2_readiness:fingerprint_churn_high',
          'phase2_readiness:report_rejection_rate_high',
        ]),
        metadata: expect.objectContaining({
          phase2ReadinessReasons: expect.stringContaining('report_rejection_rate_high'),
          reportRejectionRate: 1,
          maxReportRejectionRate: 0.2,
        }),
      });
      expect(journal).not.toContain('"event":"nudge_delivered"');

      await feature.dispose();
      await seedShadowReadyMetrics({ teamsBasePath, teamName, memberName });
      await forceRetryableOutboxDue({
        teamsBasePath,
        teamName,
        memberName,
        nextAttemptAt: new Date(Date.now() - 1_000).toISOString(),
      });
      feature = createFeature();
      await expect(feature.dispatchDueNudges([teamName])).resolves.toEqual({
        claimed: 1,
        delivered: 1,
        superseded: 0,
        retryable: 0,
        terminal: 0,
      });
      await expect(feature.getMetrics({ teamName })).resolves.toMatchObject({
        phase2Readiness: {
          state: 'shadow_ready',
          reasons: [],
        },
      });
      expect(
        (await readInboxMessages({ teamsBasePath, teamName, memberName })).filter(
          (message) => message.messageKind === 'member_work_sync_nudge'
        )
      ).toHaveLength(1);
      expect(
        Object.values(await readMemberOutboxItems({ teamsBasePath, teamName, memberName }))
      ).toEqual([expect.objectContaining({ status: 'delivered' })]);
      const recoveredJournal = await fs.promises.readFile(
        path.join(
          teamsBasePath,
          teamName,
          'members',
          memberName,
          '.member-work-sync',
          'journal.jsonl'
        ),
        'utf8'
      );
      expect(recoveredJournal).toContain('"event":"nudge_delivered"');
    } finally {
      await feature.dispose();
    }
  });

  it('repairs a missing outbox index and recovers persisted noisy delivery after restart', async () => {
    const claudeRoot = makeTempRoot();
    setClaudeBasePathOverride(claudeRoot);
    const teamsBasePath = getTeamsBasePath();
    const teamName = 'team-scheduled-noisy-recovery';
    const memberName = 'bob';
    let canDispatchNudges = false;
    const listLifecycleActiveTeamNames = vi.fn(async () => [' ', teamName, teamName]);
    const createFeature = (withScheduler = false) =>
      createMemberWorkSyncFeature({
        isManagedByThisProfile: async () => true,
        lifecycleIdentity: createTestWorkSyncIdentity(),
        teamsBasePath,
        configReader: {
          getConfig: vi.fn(async () => ({
            name: teamName,
            members: [{ name: memberName, providerId: 'codex' }],
          })),
        } as never,
        taskReader: {
          getTasks: vi.fn(async () => [
            {
              id: 'task-1',
              displayId: '11111111',
              subject: 'Recover through the persisted scheduled path',
              status: 'pending',
              owner: memberName,
            },
          ]),
        } as never,
        kanbanManager: {
          getState: vi.fn(async () => ({
            teamName,
            reviewers: [],
            tasks: {},
          })),
        } as never,
        membersMetaStore: {
          getMembers: vi.fn(async () => []),
        } as never,
        isTeamActive: vi.fn(async () => true),
        canDispatchNudges: vi.fn(async () => canDispatchNudges),
        ...(withScheduler ? { listLifecycleActiveTeamNames } : {}),
        queueQuietWindowMs: 1,
      });
    let feature = createFeature();
    let usesFakeTimers = false;

    try {
      await seedMatureBlockingMetrics({
        teamsBasePath,
        teamName,
        memberName,
        metricKinds: ['would_nudge', 'fingerprint_changed'],
      });
      feature.noteTeamChange({ type: 'task', teamName, taskId: 'task-1' } as never);

      await waitForAssertion(async () => {
        expect(feature.getQueueDiagnostics()).toMatchObject({ reconciled: 1 });
        expect(
          Object.values(await readMemberOutboxItems({ teamsBasePath, teamName, memberName }))
        ).toEqual([expect.objectContaining({ status: 'pending' })]);
      });
      await expect(readInboxMessages({ teamsBasePath, teamName, memberName })).resolves.toEqual([]);

      await seedMatureBlockingMetrics({
        teamsBasePath,
        teamName,
        memberName,
        metricKinds: ['would_nudge', 'fingerprint_changed', 'report_rejected'],
      });
      await feature.dispose();

      const outboxIndexPath = path.join(
        teamsBasePath,
        teamName,
        '.member-work-sync',
        'indexes',
        'outbox-index.json'
      );
      await fs.promises.rm(outboxIndexPath, { force: true });
      await expect(fs.promises.readFile(outboxIndexPath, 'utf8')).rejects.toMatchObject({
        code: 'ENOENT',
      });

      canDispatchNudges = true;
      vi.useFakeTimers();
      usesFakeTimers = true;
      feature = createFeature(true);
      await vi.advanceTimersByTimeAsync(60_000);
      await feature.dispose();
      feature = createFeature();

      await expect(feature.getMetrics({ teamName })).resolves.toMatchObject({
        phase2Readiness: {
          state: 'blocked',
          reasons: expect.arrayContaining([
            'would_nudge_rate_high',
            'fingerprint_churn_high',
            'report_rejection_rate_high',
          ]),
        },
      });
      await expect(readInboxMessages({ teamsBasePath, teamName, memberName })).resolves.toEqual([]);
      const [blockedOutboxItem] = Object.values(
        await readMemberOutboxItems({ teamsBasePath, teamName, memberName })
      );
      expect(blockedOutboxItem).toMatchObject({
        status: 'failed_retryable',
        lastError: 'blocking_metrics',
        nextAttemptAt: expect.any(String),
      });
      const repairedBlockedIndex = JSON.parse(
        await fs.promises.readFile(outboxIndexPath, 'utf8')
      ) as {
        items?: Record<string, { memberName?: string; status?: string; nextAttemptAt?: string }>;
      };
      expect(Object.values(repairedBlockedIndex.items ?? {})).toEqual([
        expect.objectContaining({
          memberName,
          status: 'failed_retryable',
          nextAttemptAt: blockedOutboxItem!.nextAttemptAt,
        }),
      ]);

      vi.setSystemTime(new Date(Date.parse(blockedOutboxItem!.nextAttemptAt!) + 1_000));
      await seedMatureBlockingMetrics({
        teamsBasePath,
        teamName,
        memberName,
        metricKinds: ['would_nudge', 'fingerprint_changed'],
      });
      await feature.dispose();
      feature = createFeature(true);
      await vi.advanceTimersByTimeAsync(60_000);
      await feature.dispose();
      feature = createFeature();

      await expect(feature.getMetrics({ teamName })).resolves.toMatchObject({
        phase2Readiness: {
          state: 'blocked',
          reasons: expect.arrayContaining(['would_nudge_rate_high', 'fingerprint_churn_high']),
        },
      });
      expect(
        (await readInboxMessages({ teamsBasePath, teamName, memberName })).filter(
          (message) => message.messageKind === 'member_work_sync_nudge'
        )
      ).toHaveLength(1);
      expect(
        Object.values(await readMemberOutboxItems({ teamsBasePath, teamName, memberName }))
      ).toEqual([
        expect.objectContaining({
          status: 'delivered',
          deliveredMessageId: expect.any(String),
        }),
      ]);
      const repairedDeliveredIndex = JSON.parse(
        await fs.promises.readFile(outboxIndexPath, 'utf8')
      ) as {
        items?: Record<string, { memberName?: string; status?: string }>;
      };
      expect(Object.values(repairedDeliveredIndex.items ?? {})).toEqual([
        expect.objectContaining({
          memberName,
          status: 'delivered',
        }),
      ]);
      expect(listLifecycleActiveTeamNames).toHaveBeenCalledTimes(2);

      const journal = await fs.promises.readFile(
        path.join(
          teamsBasePath,
          teamName,
          'members',
          memberName,
          '.member-work-sync',
          'journal.jsonl'
        ),
        'utf8'
      );
      expect(journal).toContain('"reason":"blocking_metrics"');
      expect(
        journal
          .trim()
          .split('\n')
          .map((line) => JSON.parse(line) as { event?: string })
          .filter((event) => event.event === 'nudge_delivered')
      ).toHaveLength(1);
    } finally {
      await feature.dispose();
      if (usesFakeTimers) {
        vi.useRealTimers();
      }
    }
  });

  it('quarantines corrupt metrics and still delivers a persisted OpenCode nudge after restart', async () => {
    const claudeRoot = makeTempRoot();
    setClaudeBasePathOverride(claudeRoot);
    const teamsBasePath = getTeamsBasePath();
    const teamName = 'team-corrupt-metrics-recovery';
    const memberName = 'bob';
    let canDispatchNudges = false;
    const listLifecycleActiveTeamNames = vi.fn(async () => [teamName]);
    const nudgeDeliveryWake = {
      schedule: vi.fn(async () => undefined),
    };
    const createFeature = (withScheduler = false) =>
      createMemberWorkSyncFeature({
        isManagedByThisProfile: async () => true,
        lifecycleIdentity: createTestWorkSyncIdentity(),
        teamsBasePath,
        configReader: {
          getConfig: vi.fn(async () => ({
            name: teamName,
            members: [{ name: memberName, providerId: 'opencode' }],
          })),
        } as never,
        taskReader: {
          getTasks: vi.fn(async () => [
            {
              id: 'task-1',
              displayId: '11111111',
              subject: 'Recover after telemetry corruption',
              status: 'pending',
              owner: memberName,
            },
          ]),
        } as never,
        kanbanManager: {
          getState: vi.fn(async () => ({
            teamName,
            reviewers: [],
            tasks: {},
          })),
        } as never,
        membersMetaStore: {
          getMembers: vi.fn(async () => []),
        } as never,
        isTeamActive: vi.fn(async () => true),
        canDispatchNudges: vi.fn(async () => canDispatchNudges),
        nudgeDeliveryWake,
        ...(withScheduler ? { listLifecycleActiveTeamNames } : {}),
        queueQuietWindowMs: 1,
      });
    let feature = createFeature();
    let usesFakeTimers = false;

    try {
      await seedMatureBlockingMetrics({
        teamsBasePath,
        teamName,
        memberName,
        metricKinds: ['would_nudge', 'fingerprint_changed'],
      });
      feature.noteTeamChange({ type: 'task', teamName, taskId: 'task-1' } as never);
      await waitForAssertion(async () => {
        expect(feature.getQueueDiagnostics()).toMatchObject({ reconciled: 1 });
        expect(
          Object.values(await readMemberOutboxItems({ teamsBasePath, teamName, memberName }))
        ).toEqual([expect.objectContaining({ status: 'pending' })]);
      });
      await feature.dispose();

      const metricsPath = path.join(
        teamsBasePath,
        teamName,
        '.member-work-sync',
        'indexes',
        'metrics.json'
      );
      await fs.promises.writeFile(metricsPath, '{corrupt telemetry', 'utf8');

      canDispatchNudges = true;
      vi.useFakeTimers();
      usesFakeTimers = true;
      feature = createFeature(true);
      await vi.advanceTimersByTimeAsync(60_000);
      await feature.dispose();

      const metricsDirectoryEntries = await fs.promises.readdir(path.dirname(metricsPath));
      expect(
        metricsDirectoryEntries.some((entry) => entry.startsWith('metrics.json.invalid.'))
      ).toBe(true);
      const repairedMetricsFile = JSON.parse(await fs.promises.readFile(metricsPath, 'utf8')) as {
        schemaVersion?: number;
        members?: Record<string, { memberName?: string; providerId?: string }>;
        recentEvents?: unknown[];
      };
      expect(repairedMetricsFile).toMatchObject({
        schemaVersion: 2,
        members: {
          [memberName]: {
            memberName,
            providerId: 'opencode',
          },
        },
      });
      expect(repairedMetricsFile.recentEvents?.length).toBeGreaterThan(0);
      feature = createFeature();
      await expect(feature.getMetrics({ teamName })).resolves.toMatchObject({
        phase2Readiness: {
          state: 'collecting_shadow_data',
          reasons: expect.arrayContaining([
            'insufficient_status_events',
            'insufficient_observation_window',
          ]),
        },
      });
      expect(
        (await readInboxMessages({ teamsBasePath, teamName, memberName })).filter(
          (message) => message.messageKind === 'member_work_sync_nudge'
        )
      ).toHaveLength(1);
      expect(
        Object.values(await readMemberOutboxItems({ teamsBasePath, teamName, memberName }))
      ).toEqual([
        expect.objectContaining({
          status: 'delivered',
          deliveredMessageId: expect.any(String),
        }),
      ]);
      expect(nudgeDeliveryWake.schedule).toHaveBeenCalledTimes(1);
      expect(nudgeDeliveryWake.schedule).toHaveBeenCalledWith(
        expect.objectContaining({
          teamName,
          memberName,
          providerId: 'opencode',
          reason: 'member_work_sync_nudge_inserted',
        })
      );
      expect(listLifecycleActiveTeamNames).toHaveBeenCalledTimes(1);

      const journal = await fs.promises.readFile(
        path.join(
          teamsBasePath,
          teamName,
          'members',
          memberName,
          '.member-work-sync',
          'journal.jsonl'
        ),
        'utf8'
      );
      expect(journal).toContain('"event":"nudge_delivered"');
      expect(journal).not.toContain('"reason":"blocking_metrics"');
    } finally {
      await feature.dispose();
      if (usesFakeTimers) {
        vi.useRealTimers();
      }
    }
  });

  it('isolates a scheduled readiness failure to one team and recovers it on restart', async () => {
    const claudeRoot = makeTempRoot();
    setClaudeBasePathOverride(claudeRoot);
    const teamsBasePath = getTeamsBasePath();
    const failingTeamName = 'team-readiness-failure';
    const healthyTeamName = 'team-readiness-healthy';
    const memberName = 'bob';
    const tasksByTeam = {
      [failingTeamName]: {
        id: 'task-failing',
        displayId: '11111111',
        subject: 'Recover after readiness failure',
        status: 'pending',
        owner: memberName,
      },
      [healthyTeamName]: {
        id: 'task-healthy',
        displayId: '22222222',
        subject: 'Deliver despite peer readiness failure',
        status: 'pending',
        owner: memberName,
      },
    };
    let readinessMode: 'hold' | 'fail-first' | 'ready' = 'hold';
    const canDispatchNudges = vi.fn(async (teamName: string) => {
      if (readinessMode === 'hold') {
        return false;
      }
      if (readinessMode === 'fail-first' && teamName === failingTeamName) {
        throw new Error('readiness unavailable');
      }
      return true;
    });
    const listLifecycleActiveTeamNames = vi.fn(async () => [failingTeamName, healthyTeamName]);
    const logger = {
      debug: vi.fn(),
      warn: vi.fn(),
      error: vi.fn(),
    };
    const createFeature = (withScheduler = false) =>
      createMemberWorkSyncFeature({
        isManagedByThisProfile: async () => true,
        lifecycleIdentity: createTestWorkSyncIdentity(),
        teamsBasePath,
        configReader: {
          getConfig: vi.fn(async (teamName: string) => ({
            name: teamName,
            members: [{ name: memberName, providerId: 'codex' }],
          })),
        } as never,
        taskReader: {
          getTasks: vi.fn(async (teamName: string) => {
            const task = tasksByTeam[teamName as keyof typeof tasksByTeam];
            return task ? [task] : [];
          }),
        } as never,
        kanbanManager: {
          getState: vi.fn(async (teamName: string) => ({
            teamName,
            reviewers: [],
            tasks: {},
          })),
        } as never,
        membersMetaStore: {
          getMembers: vi.fn(async () => []),
        } as never,
        isTeamActive: vi.fn(async () => true),
        canDispatchNudges,
        logger,
        ...(withScheduler ? { listLifecycleActiveTeamNames } : {}),
        queueQuietWindowMs: 1,
      });
    let feature = createFeature();
    let usesFakeTimers = false;

    try {
      await seedMatureBlockingMetrics({
        teamsBasePath,
        teamName: failingTeamName,
        memberName,
        metricKinds: ['would_nudge', 'fingerprint_changed'],
      });
      await seedMatureBlockingMetrics({
        teamsBasePath,
        teamName: healthyTeamName,
        memberName,
        metricKinds: ['would_nudge', 'fingerprint_changed'],
      });
      feature.noteTeamChange({
        type: 'task',
        teamName: failingTeamName,
        taskId: tasksByTeam[failingTeamName].id,
      } as never);
      feature.noteTeamChange({
        type: 'task',
        teamName: healthyTeamName,
        taskId: tasksByTeam[healthyTeamName].id,
      } as never);
      await waitForAssertion(async () => {
        expect(feature.getQueueDiagnostics().reconciled).toBeGreaterThanOrEqual(2);
        for (const teamName of [failingTeamName, healthyTeamName]) {
          expect(
            Object.values(await readMemberOutboxItems({ teamsBasePath, teamName, memberName }))
          ).toEqual([expect.objectContaining({ status: 'pending' })]);
        }
      });
      await feature.dispose();

      canDispatchNudges.mockClear();
      readinessMode = 'fail-first';
      vi.useFakeTimers();
      usesFakeTimers = true;
      feature = createFeature(true);
      await vi.advanceTimersByTimeAsync(60_000);
      await feature.dispose();

      await expect(
        readInboxMessages({ teamsBasePath, teamName: failingTeamName, memberName })
      ).resolves.toEqual([]);
      expect(
        Object.values(
          await readMemberOutboxItems({
            teamsBasePath,
            teamName: failingTeamName,
            memberName,
          })
        )
      ).toEqual([expect.objectContaining({ status: 'pending' })]);
      expect(
        (
          await readInboxMessages({
            teamsBasePath,
            teamName: healthyTeamName,
            memberName,
          })
        ).filter((message) => message.messageKind === 'member_work_sync_nudge')
      ).toHaveLength(1);
      expect(
        Object.values(
          await readMemberOutboxItems({
            teamsBasePath,
            teamName: healthyTeamName,
            memberName,
          })
        )
      ).toEqual([expect.objectContaining({ status: 'delivered' })]);
      expect(logger.warn).toHaveBeenCalledWith(
        'member work sync nudge dispatch readiness check failed',
        {
          teamName: failingTeamName,
          error: 'Error: readiness unavailable',
        }
      );

      readinessMode = 'ready';
      feature = createFeature(true);
      await vi.advanceTimersByTimeAsync(60_000);
      await feature.dispose();

      for (const teamName of [failingTeamName, healthyTeamName]) {
        expect(
          (
            await readInboxMessages({
              teamsBasePath,
              teamName,
              memberName,
            })
          ).filter((message) => message.messageKind === 'member_work_sync_nudge')
        ).toHaveLength(1);
        expect(
          Object.values(await readMemberOutboxItems({ teamsBasePath, teamName, memberName }))
        ).toEqual([expect.objectContaining({ status: 'delivered' })]);
        const journal = await fs.promises.readFile(
          path.join(
            teamsBasePath,
            teamName,
            'members',
            memberName,
            '.member-work-sync',
            'journal.jsonl'
          ),
          'utf8'
        );
        expect(journal).not.toContain('"reason":"blocking_metrics"');
        expect(
          journal
            .trim()
            .split('\n')
            .map((line) => JSON.parse(line) as { event?: string })
            .filter((event) => event.event === 'nudge_delivered')
        ).toHaveLength(1);
      }
      expect(canDispatchNudges.mock.calls).toEqual([
        [failingTeamName],
        [healthyTeamName],
        [failingTeamName],
        [healthyTeamName],
      ]);
      expect(listLifecycleActiveTeamNames).toHaveBeenCalledTimes(2);
    } finally {
      await feature.dispose();
      if (usesFakeTimers) {
        vi.useRealTimers();
      }
    }
  });

  it('drains an in-flight scheduled dispatch during dispose without orphaning the claim', async () => {
    const claudeRoot = makeTempRoot();
    setClaudeBasePathOverride(claudeRoot);
    const teamsBasePath = getTeamsBasePath();
    const teamName = 'team-dispose-in-flight';
    const memberName = 'bob';
    let canDispatchNudges = false;
    let activeBusyGate: Promise<void> | null = null;
    const busyGateControl: { release: (() => void) | null } = { release: null };
    let notifyBusySignalStarted: (() => void) | null = null;
    const slowBusySignal = {
      isBusy: vi.fn(async () => {
        const gate = activeBusyGate;
        if (gate) {
          notifyBusySignalStarted?.();
          await gate;
          if (activeBusyGate === gate) {
            activeBusyGate = null;
          }
        }
        return { busy: false };
      }),
    };
    const listLifecycleActiveTeamNames = vi.fn(async () => [teamName]);
    const createFeature = (withScheduler = false) =>
      createMemberWorkSyncFeature({
        isManagedByThisProfile: async () => true,
        lifecycleIdentity: createTestWorkSyncIdentity(),
        teamsBasePath,
        configReader: {
          getConfig: vi.fn(async () => ({
            name: teamName,
            members: [{ name: memberName, providerId: 'codex' }],
          })),
        } as never,
        taskReader: {
          getTasks: vi.fn(async () => [
            {
              id: 'task-1',
              displayId: '11111111',
              subject: 'Finish delivery during graceful shutdown',
              status: 'pending',
              owner: memberName,
            },
          ]),
        } as never,
        kanbanManager: {
          getState: vi.fn(async () => ({
            teamName,
            reviewers: [],
            tasks: {},
          })),
        } as never,
        membersMetaStore: {
          getMembers: vi.fn(async () => []),
        } as never,
        isTeamActive: vi.fn(async () => true),
        canDispatchNudges: vi.fn(async () => canDispatchNudges),
        extraBusySignals: [slowBusySignal],
        ...(withScheduler ? { listLifecycleActiveTeamNames } : {}),
        queueQuietWindowMs: 1,
      });
    let feature = createFeature();
    let usesFakeTimers = false;

    try {
      await seedMatureBlockingMetrics({
        teamsBasePath,
        teamName,
        memberName,
        metricKinds: ['would_nudge', 'fingerprint_changed'],
      });
      feature.noteTeamChange({ type: 'task', teamName, taskId: 'task-1' } as never);
      await waitForAssertion(async () => {
        expect(feature.getQueueDiagnostics()).toMatchObject({ reconciled: 1 });
        expect(
          Object.values(await readMemberOutboxItems({ teamsBasePath, teamName, memberName }))
        ).toEqual([expect.objectContaining({ status: 'pending', attemptGeneration: 0 })]);
      });
      await feature.dispose();

      activeBusyGate = new Promise<void>((resolve) => {
        busyGateControl.release = resolve;
      });
      let signalBusyCheckStarted!: () => void;
      const busyCheckStarted = new Promise<void>((resolve) => {
        signalBusyCheckStarted = resolve;
      });
      notifyBusySignalStarted = signalBusyCheckStarted;
      canDispatchNudges = true;
      vi.useFakeTimers();
      usesFakeTimers = true;
      feature = createFeature(true);

      const scheduledTick = vi.advanceTimersByTimeAsync(60_000);
      await busyCheckStarted;

      expect(
        Object.values(await readMemberOutboxItems({ teamsBasePath, teamName, memberName }))
      ).toEqual([
        expect.objectContaining({
          status: 'claimed',
          attemptGeneration: 1,
          claimedBy: expect.stringContaining(':scheduled'),
        }),
      ]);
      await expect(readInboxMessages({ teamsBasePath, teamName, memberName })).resolves.toEqual([]);

      let disposeSettled = false;
      const dispose = feature.dispose().then(() => {
        disposeSettled = true;
      });
      await Promise.resolve();
      expect(disposeSettled).toBe(false);

      busyGateControl.release?.();
      busyGateControl.release = null;
      await Promise.all([scheduledTick, dispose]);
      expect(disposeSettled).toBe(true);

      expect(
        (
          await readInboxMessages({
            teamsBasePath,
            teamName,
            memberName,
          })
        ).filter((message) => message.messageKind === 'member_work_sync_nudge')
      ).toHaveLength(1);
      expect(
        Object.values(await readMemberOutboxItems({ teamsBasePath, teamName, memberName }))
      ).toEqual([
        expect.objectContaining({
          status: 'delivered',
          attemptGeneration: 1,
          deliveredMessageId: expect.any(String),
        }),
      ]);

      notifyBusySignalStarted = null;
      feature = createFeature(true);
      await vi.advanceTimersByTimeAsync(60_000);
      await feature.dispose();

      expect(
        (
          await readInboxMessages({
            teamsBasePath,
            teamName,
            memberName,
          })
        ).filter((message) => message.messageKind === 'member_work_sync_nudge')
      ).toHaveLength(1);
      expect(
        Object.values(await readMemberOutboxItems({ teamsBasePath, teamName, memberName }))
      ).toEqual([
        expect.objectContaining({
          status: 'delivered',
          attemptGeneration: 1,
        }),
      ]);
      const journal = await fs.promises.readFile(
        path.join(
          teamsBasePath,
          teamName,
          'members',
          memberName,
          '.member-work-sync',
          'journal.jsonl'
        ),
        'utf8'
      );
      expect(
        journal
          .trim()
          .split('\n')
          .map((line) => JSON.parse(line) as { event?: string })
          .filter((event) => event.event === 'nudge_delivered')
      ).toHaveLength(1);
      expect(journal).not.toContain('"reason":"blocking_metrics"');
      expect(listLifecycleActiveTeamNames).toHaveBeenCalledTimes(2);
    } finally {
      busyGateControl.release?.();
      await feature.dispose();
      if (usesFakeTimers) {
        vi.useRealTimers();
      }
    }
  });

  it('cancels timed-out scheduled readiness before it can late-dispatch after dispose', async () => {
    const claudeRoot = makeTempRoot();
    setClaudeBasePathOverride(claudeRoot);
    const teamsBasePath = getTeamsBasePath();
    const teamName = 'team-readiness-timeout-cancel';
    const memberName = 'bob';
    let readinessMode: 'blocked' | 'hold' | 'ready' = 'blocked';
    const readinessGateControl: { release: (() => void) | null } = { release: null };
    let notifyReadinessStarted: (() => void) | null = null;
    let notifyReadinessFinished: (() => void) | null = null;
    const canDispatchNudges = vi.fn(async () => {
      if (readinessMode === 'blocked') {
        return false;
      }
      if (readinessMode === 'ready') {
        return true;
      }

      notifyReadinessStarted?.();
      try {
        return await new Promise<boolean>((resolve) => {
          readinessGateControl.release = () => resolve(true);
        });
      } finally {
        notifyReadinessFinished?.();
      }
    });
    const listLifecycleActiveTeamNames = vi.fn(async () => [teamName]);
    const logger = {
      debug: vi.fn(),
      warn: vi.fn(),
      error: vi.fn(),
    };
    const createFeature = (withScheduler = false) =>
      createMemberWorkSyncFeature({
        isManagedByThisProfile: async () => true,
        lifecycleIdentity: createTestWorkSyncIdentity(),
        teamsBasePath,
        configReader: {
          getConfig: vi.fn(async () => ({
            name: teamName,
            members: [{ name: memberName, providerId: 'codex' }],
          })),
        } as never,
        taskReader: {
          getTasks: vi.fn(async () => [
            {
              id: 'task-1',
              displayId: '11111111',
              subject: 'Do not dispatch after a timed-out readiness check',
              status: 'pending',
              owner: memberName,
            },
          ]),
        } as never,
        kanbanManager: {
          getState: vi.fn(async () => ({
            teamName,
            reviewers: [],
            tasks: {},
          })),
        } as never,
        membersMetaStore: {
          getMembers: vi.fn(async () => []),
        } as never,
        isTeamActive: vi.fn(async () => true),
        canDispatchNudges,
        logger,
        ...(withScheduler ? { listLifecycleActiveTeamNames } : {}),
        queueQuietWindowMs: 1,
      });
    let feature = createFeature();
    let usesFakeTimers = false;

    try {
      await seedMatureBlockingMetrics({
        teamsBasePath,
        teamName,
        memberName,
        metricKinds: ['would_nudge', 'fingerprint_changed'],
      });
      feature.noteTeamChange({ type: 'task', teamName, taskId: 'task-1' } as never);
      await waitForAssertion(async () => {
        expect(feature.getQueueDiagnostics()).toMatchObject({ reconciled: 1 });
        expect(
          Object.values(await readMemberOutboxItems({ teamsBasePath, teamName, memberName }))
        ).toEqual([expect.objectContaining({ status: 'pending', attemptGeneration: 0 })]);
      });
      await feature.dispose();

      let signalReadinessStarted!: () => void;
      const readinessStarted = new Promise<void>((resolve) => {
        signalReadinessStarted = resolve;
      });
      let signalReadinessFinished!: () => void;
      const readinessFinished = new Promise<void>((resolve) => {
        signalReadinessFinished = resolve;
      });
      notifyReadinessStarted = signalReadinessStarted;
      notifyReadinessFinished = signalReadinessFinished;
      readinessMode = 'hold';
      canDispatchNudges.mockClear();
      vi.useFakeTimers();
      usesFakeTimers = true;
      feature = createFeature(true);

      await vi.advanceTimersByTimeAsync(60_000);
      await readinessStarted;
      await vi.advanceTimersByTimeAsync(120_000);

      let disposeSettled = false;
      const dispose = feature.dispose().then(() => {
        disposeSettled = true;
      });
      await vi.advanceTimersByTimeAsync(0);
      expect(disposeSettled).toBe(false);

      expect(logger.warn).toHaveBeenCalledWith(
        'member work sync scheduled nudge dispatch failed',
        expect.objectContaining({
          teamName,
          error: 'Error: member work sync scheduled nudge dispatch timed out after 120000ms',
        })
      );
      expect(
        Object.values(await readMemberOutboxItems({ teamsBasePath, teamName, memberName }))
      ).toEqual([expect.objectContaining({ status: 'pending', attemptGeneration: 0 })]);
      await expect(readInboxMessages({ teamsBasePath, teamName, memberName })).resolves.toEqual([]);

      readinessGateControl.release?.();
      readinessGateControl.release = null;
      await readinessFinished;
      await dispose;
      expect(disposeSettled).toBe(true);
      await vi.advanceTimersByTimeAsync(0);

      expect(
        Object.values(await readMemberOutboxItems({ teamsBasePath, teamName, memberName }))
      ).toEqual([expect.objectContaining({ status: 'pending', attemptGeneration: 0 })]);
      await expect(readInboxMessages({ teamsBasePath, teamName, memberName })).resolves.toEqual([]);

      readinessMode = 'ready';
      notifyReadinessStarted = null;
      notifyReadinessFinished = null;
      feature = createFeature();
      await expect(feature.dispatchDueNudges([teamName])).resolves.toMatchObject({
        claimed: 1,
        delivered: 1,
        retryable: 0,
      });

      expect(
        (
          await readInboxMessages({
            teamsBasePath,
            teamName,
            memberName,
          })
        ).filter((message) => message.messageKind === 'member_work_sync_nudge')
      ).toHaveLength(1);
      expect(
        Object.values(await readMemberOutboxItems({ teamsBasePath, teamName, memberName }))
      ).toEqual([
        expect.objectContaining({
          status: 'delivered',
          attemptGeneration: 1,
          deliveredMessageId: expect.any(String),
        }),
      ]);
      const journal = await fs.promises.readFile(
        path.join(
          teamsBasePath,
          teamName,
          'members',
          memberName,
          '.member-work-sync',
          'journal.jsonl'
        ),
        'utf8'
      );
      expect(
        journal
          .trim()
          .split('\n')
          .map((line) => JSON.parse(line) as { event?: string })
          .filter((event) => event.event === 'nudge_delivered')
      ).toHaveLength(1);
      expect(listLifecycleActiveTeamNames).toHaveBeenCalledTimes(1);
    } finally {
      readinessGateControl.release?.();
      await feature.dispose();
      if (usesFakeTimers) {
        vi.useRealTimers();
      }
    }
  });

  it('cancels a timed-out claimed dispatch and recovers it once after lease expiry', async () => {
    const claudeRoot = makeTempRoot();
    setClaudeBasePathOverride(claudeRoot);
    const teamsBasePath = getTeamsBasePath();
    const teamName = 'team-claimed-timeout-cancel';
    const memberName = 'bob';
    let canDispatchNudges = false;
    let activeBusyGate: Promise<void> | null = null;
    const busyGateControl: { release: (() => void) | null } = { release: null };
    let notifyBusySignalStarted: (() => void) | null = null;
    let notifyBusySignalFinished: (() => void) | null = null;
    const slowBusySignal = {
      isBusy: vi.fn(async () => {
        const gate = activeBusyGate;
        if (gate) {
          notifyBusySignalStarted?.();
          try {
            await gate;
          } finally {
            notifyBusySignalFinished?.();
          }
          if (activeBusyGate === gate) {
            activeBusyGate = null;
          }
        }
        return { busy: false };
      }),
    };
    const listLifecycleActiveTeamNames = vi.fn(async () => [teamName]);
    const logger = {
      debug: vi.fn(),
      warn: vi.fn(),
      error: vi.fn(),
    };
    const createFeature = (withScheduler = false) =>
      createMemberWorkSyncFeature({
        isManagedByThisProfile: async () => true,
        lifecycleIdentity: createTestWorkSyncIdentity(),
        teamsBasePath,
        configReader: {
          getConfig: vi.fn(async () => ({
            name: teamName,
            members: [{ name: memberName, providerId: 'codex' }],
          })),
        } as never,
        taskReader: {
          getTasks: vi.fn(async () => [
            {
              id: 'task-1',
              displayId: '11111111',
              subject: 'Recover a claimed item after scheduled timeout',
              status: 'pending',
              owner: memberName,
            },
          ]),
        } as never,
        kanbanManager: {
          getState: vi.fn(async () => ({
            teamName,
            reviewers: [],
            tasks: {},
          })),
        } as never,
        membersMetaStore: {
          getMembers: vi.fn(async () => []),
        } as never,
        isTeamActive: vi.fn(async () => true),
        canDispatchNudges: vi.fn(async () => canDispatchNudges),
        extraBusySignals: [slowBusySignal],
        logger,
        ...(withScheduler ? { listLifecycleActiveTeamNames } : {}),
        queueQuietWindowMs: 1,
      });
    let feature = createFeature();
    let usesFakeTimers = false;

    try {
      await seedMatureBlockingMetrics({
        teamsBasePath,
        teamName,
        memberName,
        metricKinds: ['would_nudge', 'fingerprint_changed'],
      });
      feature.noteTeamChange({ type: 'task', teamName, taskId: 'task-1' } as never);
      await waitForAssertion(async () => {
        expect(feature.getQueueDiagnostics()).toMatchObject({ reconciled: 1 });
        expect(
          Object.values(await readMemberOutboxItems({ teamsBasePath, teamName, memberName }))
        ).toEqual([expect.objectContaining({ status: 'pending', attemptGeneration: 0 })]);
      });
      await feature.dispose();

      activeBusyGate = new Promise<void>((resolve) => {
        busyGateControl.release = resolve;
      });
      let signalBusyCheckStarted!: () => void;
      const busyCheckStarted = new Promise<void>((resolve) => {
        signalBusyCheckStarted = resolve;
      });
      let signalBusyCheckFinished!: () => void;
      const busyCheckFinished = new Promise<void>((resolve) => {
        signalBusyCheckFinished = resolve;
      });
      notifyBusySignalStarted = signalBusyCheckStarted;
      notifyBusySignalFinished = signalBusyCheckFinished;
      canDispatchNudges = true;
      vi.useFakeTimers();
      usesFakeTimers = true;
      feature = createFeature(true);

      await vi.advanceTimersByTimeAsync(60_000);
      await busyCheckStarted;
      expect(
        Object.values(await readMemberOutboxItems({ teamsBasePath, teamName, memberName }))
      ).toEqual([
        expect.objectContaining({
          status: 'claimed',
          attemptGeneration: 1,
          claimedBy: expect.stringContaining(':scheduled'),
          claimedAt: expect.any(String),
        }),
      ]);

      await vi.advanceTimersByTimeAsync(120_000);

      const dispose = feature.dispose();
      expect(logger.warn).toHaveBeenCalledWith(
        'member work sync scheduled nudge dispatch failed',
        expect.objectContaining({
          teamName,
          error: 'Error: member work sync scheduled nudge dispatch timed out after 120000ms',
        })
      );

      busyGateControl.release?.();
      busyGateControl.release = null;
      await busyCheckFinished;
      await dispose;
      await vi.advanceTimersByTimeAsync(0);

      expect(
        Object.values(await readMemberOutboxItems({ teamsBasePath, teamName, memberName }))
      ).toEqual([
        expect.objectContaining({
          status: 'claimed',
          attemptGeneration: 1,
          claimedBy: expect.stringContaining(':scheduled'),
        }),
      ]);
      await expect(readInboxMessages({ teamsBasePath, teamName, memberName })).resolves.toEqual([]);

      notifyBusySignalStarted = null;
      notifyBusySignalFinished = null;
      vi.setSystemTime(new Date(Date.now() + 5 * 60_000));
      feature = createFeature();
      await expect(feature.dispatchDueNudges([teamName])).resolves.toMatchObject({
        claimed: 1,
        delivered: 1,
        retryable: 0,
      });

      expect(
        (
          await readInboxMessages({
            teamsBasePath,
            teamName,
            memberName,
          })
        ).filter((message) => message.messageKind === 'member_work_sync_nudge')
      ).toHaveLength(1);
      expect(
        Object.values(await readMemberOutboxItems({ teamsBasePath, teamName, memberName }))
      ).toEqual([
        expect.objectContaining({
          status: 'delivered',
          attemptGeneration: 2,
          deliveredMessageId: expect.any(String),
        }),
      ]);
      const journal = await fs.promises.readFile(
        path.join(
          teamsBasePath,
          teamName,
          'members',
          memberName,
          '.member-work-sync',
          'journal.jsonl'
        ),
        'utf8'
      );
      expect(
        journal
          .trim()
          .split('\n')
          .map((line) => JSON.parse(line) as { event?: string })
          .filter((event) => event.event === 'nudge_delivered')
      ).toHaveLength(1);
      expect(listLifecycleActiveTeamNames).toHaveBeenCalledTimes(1);
    } finally {
      busyGateControl.release?.();
      await feature.dispose();
      if (usesFakeTimers) {
        vi.useRealTimers();
      }
    }
  });

  it('recovers a stale crash claim without stealing its active lease or duplicating delivery', async () => {
    const claudeRoot = makeTempRoot();
    setClaudeBasePathOverride(claudeRoot);
    const teamsBasePath = getTeamsBasePath();
    const teamName = 'team-stale-crash-claim';
    const memberName = 'bob';
    let canDispatchNudges = false;
    const listLifecycleActiveTeamNames = vi.fn(async () => [teamName]);
    const createFeature = (withScheduler = false) =>
      createMemberWorkSyncFeature({
        isManagedByThisProfile: async () => true,
        lifecycleIdentity: createTestWorkSyncIdentity(),
        teamsBasePath,
        configReader: {
          getConfig: vi.fn(async () => ({
            name: teamName,
            members: [{ name: memberName, providerId: 'codex' }],
          })),
        } as never,
        taskReader: {
          getTasks: vi.fn(async () => [
            {
              id: 'task-1',
              displayId: '11111111',
              subject: 'Recover a nudge claimed by a crashed process',
              status: 'pending',
              owner: memberName,
            },
          ]),
        } as never,
        kanbanManager: {
          getState: vi.fn(async () => ({
            teamName,
            reviewers: [],
            tasks: {},
          })),
        } as never,
        membersMetaStore: {
          getMembers: vi.fn(async () => []),
        } as never,
        isTeamActive: vi.fn(async () => true),
        canDispatchNudges: vi.fn(async () => canDispatchNudges),
        ...(withScheduler ? { listLifecycleActiveTeamNames } : {}),
        queueQuietWindowMs: 1,
      });
    let feature = createFeature();
    let usesFakeTimers = false;

    try {
      await seedMatureBlockingMetrics({
        teamsBasePath,
        teamName,
        memberName,
        metricKinds: ['would_nudge', 'fingerprint_changed'],
      });
      feature.noteTeamChange({ type: 'task', teamName, taskId: 'task-1' } as never);
      await waitForAssertion(async () => {
        expect(feature.getQueueDiagnostics()).toMatchObject({ reconciled: 1 });
        expect(
          Object.values(await readMemberOutboxItems({ teamsBasePath, teamName, memberName }))
        ).toEqual([expect.objectContaining({ status: 'pending', attemptGeneration: 0 })]);
      });

      const crashedClaimedAt = new Date().toISOString();
      const crashStore = new JsonMemberWorkSyncStore(new MemberWorkSyncStorePaths(teamsBasePath));
      const [crashClaim] = await crashStore.claimDue({
        teamName,
        claimedBy: 'crashed-process',
        nowIso: crashedClaimedAt,
        limit: 1,
      });
      expect(crashClaim).toMatchObject({
        status: 'claimed',
        attemptGeneration: 1,
        claimedBy: 'crashed-process',
        claimedAt: crashedClaimedAt,
      });
      await feature.dispose();

      canDispatchNudges = true;
      vi.useFakeTimers();
      usesFakeTimers = true;
      vi.setSystemTime(new Date(crashedClaimedAt));
      feature = createFeature(true);
      await vi.advanceTimersByTimeAsync(60_000);
      await feature.dispose();

      await expect(readInboxMessages({ teamsBasePath, teamName, memberName })).resolves.toEqual([]);
      expect(
        Object.values(await readMemberOutboxItems({ teamsBasePath, teamName, memberName }))
      ).toEqual([
        expect.objectContaining({
          status: 'claimed',
          attemptGeneration: 1,
          claimedBy: 'crashed-process',
          claimedAt: crashedClaimedAt,
        }),
      ]);

      vi.setSystemTime(new Date(Date.parse(crashedClaimedAt) + 5 * 60_000));
      feature = createFeature(true);
      await vi.advanceTimersByTimeAsync(60_000);
      await feature.dispose();
      feature = createFeature();

      await expect(feature.getMetrics({ teamName })).resolves.toMatchObject({
        phase2Readiness: {
          state: 'blocked',
          reasons: expect.arrayContaining(['would_nudge_rate_high', 'fingerprint_churn_high']),
        },
      });
      expect(
        (await readInboxMessages({ teamsBasePath, teamName, memberName })).filter(
          (message) => message.messageKind === 'member_work_sync_nudge'
        )
      ).toHaveLength(1);
      const [recoveredOutboxItem] = Object.values(
        await readMemberOutboxItems({ teamsBasePath, teamName, memberName })
      );
      expect(recoveredOutboxItem).toEqual(
        expect.objectContaining({
          status: 'delivered',
          attemptGeneration: 2,
          claimedBy: expect.stringContaining(':scheduled'),
          deliveredMessageId: expect.any(String),
        })
      );
      expect(listLifecycleActiveTeamNames).toHaveBeenCalledTimes(2);

      const lateWriteAt = new Date(Date.now() + 1_000).toISOString();
      await crashStore.markFailed({
        teamName,
        id: crashClaim!.id,
        attemptGeneration: crashClaim!.attemptGeneration,
        retryable: true,
        error: 'late_crashed_attempt_failure',
        nextAttemptAt: new Date(Date.now() + 10 * 60_000).toISOString(),
        nowIso: lateWriteAt,
      });
      await crashStore.markDelivered({
        teamName,
        id: crashClaim!.id,
        attemptGeneration: crashClaim!.attemptGeneration,
        deliveredMessageId: 'late-stale-delivery',
        nowIso: lateWriteAt,
      });
      await crashStore.markSuperseded({
        teamName,
        id: crashClaim!.id,
        reason: 'late_crashed_attempt_superseded',
        nowIso: lateWriteAt,
      });

      const [outboxAfterLateWrites] = Object.values(
        await readMemberOutboxItems({ teamsBasePath, teamName, memberName })
      );
      expect(outboxAfterLateWrites).toMatchObject({
        status: 'delivered',
        attemptGeneration: 2,
        claimedBy: recoveredOutboxItem!.claimedBy,
        deliveredMessageId: recoveredOutboxItem!.deliveredMessageId,
      });
      expect(outboxAfterLateWrites).not.toHaveProperty('lastError');
      expect(outboxAfterLateWrites).not.toHaveProperty('nextAttemptAt');
      expect(
        (await readInboxMessages({ teamsBasePath, teamName, memberName })).filter(
          (message) => message.messageKind === 'member_work_sync_nudge'
        )
      ).toHaveLength(1);

      const journal = await fs.promises.readFile(
        path.join(
          teamsBasePath,
          teamName,
          'members',
          memberName,
          '.member-work-sync',
          'journal.jsonl'
        ),
        'utf8'
      );
      expect(journal).not.toContain('"reason":"blocking_metrics"');
      expect(
        journal
          .trim()
          .split('\n')
          .map((line) => JSON.parse(line) as { event?: string })
          .filter((event) => event.event === 'nudge_delivered')
      ).toHaveLength(1);
    } finally {
      await feature.dispose();
      if (usesFakeTimers) {
        vi.useRealTimers();
      }
    }
  });

  it('finalizes a preinserted OpenCode inbox nudge exactly once after a crash', async () => {
    const claudeRoot = makeTempRoot();
    setClaudeBasePathOverride(claudeRoot);
    const teamsBasePath = getTeamsBasePath();
    const teamName = 'team-preinserted-crash-recovery';
    const memberName = 'bob';
    let canDispatchNudges = false;
    const listLifecycleActiveTeamNames = vi.fn(async () => [teamName]);
    const nudgeDeliveryWake = {
      schedule: vi.fn(async () => undefined),
    };
    const createFeature = (withScheduler = false) =>
      createMemberWorkSyncFeature({
        isManagedByThisProfile: async () => true,
        lifecycleIdentity: createTestWorkSyncIdentity(),
        teamsBasePath,
        configReader: {
          getConfig: vi.fn(async () => ({
            name: teamName,
            members: [{ name: memberName, providerId: 'opencode' }],
          })),
        } as never,
        taskReader: {
          getTasks: vi.fn(async () => [
            {
              id: 'task-1',
              displayId: '11111111',
              subject: 'Finalize delivery after inbox persistence',
              status: 'pending',
              owner: memberName,
            },
          ]),
        } as never,
        kanbanManager: {
          getState: vi.fn(async () => ({
            teamName,
            reviewers: [],
            tasks: {},
          })),
        } as never,
        membersMetaStore: {
          getMembers: vi.fn(async () => []),
        } as never,
        isTeamActive: vi.fn(async () => true),
        canDispatchNudges: vi.fn(async () => canDispatchNudges),
        nudgeDeliveryWake,
        ...(withScheduler ? { listLifecycleActiveTeamNames } : {}),
        queueQuietWindowMs: 1,
      });
    let feature = createFeature();
    let usesFakeTimers = false;

    try {
      await seedMatureBlockingMetrics({
        teamsBasePath,
        teamName,
        memberName,
        metricKinds: ['would_nudge', 'fingerprint_changed'],
      });
      feature.noteTeamChange({ type: 'task', teamName, taskId: 'task-1' } as never);
      await waitForAssertion(async () => {
        expect(feature.getQueueDiagnostics()).toMatchObject({ reconciled: 1 });
        expect(
          Object.values(await readMemberOutboxItems({ teamsBasePath, teamName, memberName }))
        ).toEqual([expect.objectContaining({ status: 'pending', attemptGeneration: 0 })]);
      });

      const crashedClaimedAt = new Date().toISOString();
      const crashStore = new JsonMemberWorkSyncStore(new MemberWorkSyncStorePaths(teamsBasePath));
      const [crashClaim] = await crashStore.claimDue({
        teamName,
        claimedBy: 'crashed-after-inbox-insert',
        nowIso: crashedClaimedAt,
        limit: 1,
      });
      expect(crashClaim).toMatchObject({
        status: 'claimed',
        attemptGeneration: 1,
        claimedBy: 'crashed-after-inbox-insert',
      });
      await expect(
        new TeamInboxMemberWorkSyncNudgeSink().insertIfAbsent({
          teamName,
          memberName,
          messageId: crashClaim!.id,
          payloadHash: crashClaim!.payloadHash,
          payload: crashClaim!.payload,
          timestamp: crashedClaimedAt,
        })
      ).resolves.toEqual({
        inserted: true,
        messageId: crashClaim!.id,
      });
      await expect(
        readInboxMessages({ teamsBasePath, teamName, memberName })
      ).resolves.toHaveLength(1);
      expect(nudgeDeliveryWake.schedule).not.toHaveBeenCalled();
      await feature.dispose();

      canDispatchNudges = true;
      vi.useFakeTimers();
      usesFakeTimers = true;
      vi.setSystemTime(new Date(Date.parse(crashedClaimedAt) + 5 * 60_000));
      feature = createFeature(true);
      await vi.advanceTimersByTimeAsync(60_000);
      await feature.dispose();
      feature = createFeature();

      await expect(feature.getMetrics({ teamName })).resolves.toMatchObject({
        phase2Readiness: {
          state: 'blocked',
          reasons: expect.arrayContaining(['would_nudge_rate_high', 'fingerprint_churn_high']),
        },
      });
      expect(
        (await readInboxMessages({ teamsBasePath, teamName, memberName })).filter(
          (message) => message.messageKind === 'member_work_sync_nudge'
        )
      ).toHaveLength(1);
      expect(
        Object.values(await readMemberOutboxItems({ teamsBasePath, teamName, memberName }))
      ).toEqual([
        expect.objectContaining({
          status: 'delivered',
          attemptGeneration: 2,
          deliveredMessageId: crashClaim!.id,
        }),
      ]);
      expect(nudgeDeliveryWake.schedule).toHaveBeenCalledTimes(1);
      expect(nudgeDeliveryWake.schedule).toHaveBeenCalledWith({
        teamName,
        memberName,
        messageId: crashClaim!.id,
        providerId: 'opencode',
        reason: 'member_work_sync_nudge_existing',
        delayMs: 500,
      });
      expect(listLifecycleActiveTeamNames).toHaveBeenCalledTimes(1);

      const journal = await fs.promises.readFile(
        path.join(
          teamsBasePath,
          teamName,
          'members',
          memberName,
          '.member-work-sync',
          'journal.jsonl'
        ),
        'utf8'
      );
      expect(journal).not.toContain('"reason":"blocking_metrics"');
      expect(
        journal
          .trim()
          .split('\n')
          .map((line) => JSON.parse(line) as { event?: string })
          .filter((event) => event.event === 'nudge_delivered')
      ).toHaveLength(1);
    } finally {
      await feature.dispose();
      if (usesFakeTimers) {
        vi.useRealTimers();
      }
    }
  });

  it('delivers a queued native nudge when another member makes team metrics self-noisy before dispatch', async () => {
    const claudeRoot = makeTempRoot();
    setClaudeBasePathOverride(claudeRoot);
    const teamsBasePath = getTeamsBasePath();
    const teamName = 'team-cross-member-noise';
    const noisyMemberName = 'alice';
    const targetMemberName = 'bob';
    let canDispatchNudges = false;
    const feature = createMemberWorkSyncFeature({
      isManagedByThisProfile: async () => true,
      lifecycleIdentity: createTestWorkSyncIdentity(),
      teamsBasePath,
      configReader: {
        getConfig: vi.fn(async () => ({
          name: teamName,
          members: [
            { name: noisyMemberName, providerId: 'codex' },
            { name: targetMemberName, providerId: 'codex' },
          ],
        })),
      } as never,
      taskReader: {
        getTasks: vi.fn(async () => [
          {
            id: 'task-1',
            displayId: '11111111',
            subject: 'Recover despite noisy peer telemetry',
            status: 'pending',
            owner: targetMemberName,
          },
        ]),
      } as never,
      kanbanManager: {
        getState: vi.fn(async () => ({
          teamName,
          reviewers: [],
          tasks: {},
        })),
      } as never,
      membersMetaStore: {
        getMembers: vi.fn(async () => []),
      } as never,
      isTeamActive: vi.fn(async () => true),
      canDispatchNudges: vi.fn(async () => canDispatchNudges),
      queueQuietWindowMs: 1,
    });

    try {
      feature.noteTeamChange({ type: 'task', teamName, taskId: 'task-1' } as never);
      await waitForAssertion(async () => {
        expect(feature.getQueueDiagnostics()).toMatchObject({ reconciled: 1 });
        expect(
          Object.values(
            await readMemberOutboxItems({
              teamsBasePath,
              teamName,
              memberName: targetMemberName,
            })
          )
        ).toEqual([expect.objectContaining({ status: 'pending' })]);
      });

      await seedMatureBlockingMetrics({
        teamsBasePath,
        teamName,
        memberName: noisyMemberName,
        memberNames: [noisyMemberName, targetMemberName],
        metricKinds: ['would_nudge', 'fingerprint_changed'],
      });
      await expect(feature.getMetrics({ teamName })).resolves.toMatchObject({
        phase2Readiness: {
          state: 'blocked',
          reasons: expect.arrayContaining(['would_nudge_rate_high', 'fingerprint_churn_high']),
        },
        recentEvents: expect.arrayContaining([
          expect.objectContaining({
            memberName: noisyMemberName,
            kind: 'would_nudge',
          }),
          expect.objectContaining({
            memberName: noisyMemberName,
            kind: 'fingerprint_changed',
          }),
        ]),
      });

      const reconciledBeforeTeamWideRefresh = feature.getQueueDiagnostics().reconciled;
      feature.noteTeamChange({ type: 'config', teamName } as never);
      await waitForAssertion(async () => {
        expect(feature.getQueueDiagnostics()).toMatchObject({
          queued: 0,
          running: 0,
        });
        expect(feature.getQueueDiagnostics().reconciled).toBeGreaterThanOrEqual(
          reconciledBeforeTeamWideRefresh + 2
        );
        await expect(
          readMemberOutboxItems({
            teamsBasePath,
            teamName,
            memberName: noisyMemberName,
          })
        ).resolves.toEqual({});
        await expect(
          readInboxMessages({
            teamsBasePath,
            teamName,
            memberName: noisyMemberName,
          })
        ).resolves.toEqual([]);
      });

      canDispatchNudges = true;
      await expect(feature.dispatchDueNudges([teamName])).resolves.toEqual({
        claimed: 1,
        delivered: 1,
        superseded: 0,
        retryable: 0,
        terminal: 0,
      });
      const targetNudges = (
        await readInboxMessages({
          teamsBasePath,
          teamName,
          memberName: targetMemberName,
        })
      ).filter((message) => message.messageKind === 'member_work_sync_nudge');
      expect(targetNudges).toHaveLength(1);
      expect(targetNudges[0]?.text).toContain('11111111');
      await expect(
        readInboxMessages({
          teamsBasePath,
          teamName,
          memberName: noisyMemberName,
        })
      ).resolves.toEqual([]);

      const journal = await fs.promises.readFile(
        path.join(
          teamsBasePath,
          teamName,
          'members',
          targetMemberName,
          '.member-work-sync',
          'journal.jsonl'
        ),
        'utf8'
      );
      expect(journal).toContain('"event":"nudge_delivered"');
      expect(journal).not.toContain('"reason":"blocking_metrics"');
    } finally {
      await feature.dispose();
    }
  });

  it('keeps readiness blockers isolated between teams with the same member name', async () => {
    const claudeRoot = makeTempRoot();
    setClaudeBasePathOverride(claudeRoot);
    const teamsBasePath = getTeamsBasePath();
    const safetyTeamName = 'team-safety-blocked';
    const diagnosticTeamName = 'team-diagnostic-noisy';
    const memberName = 'bob';
    const tasksByTeam = {
      [safetyTeamName]: {
        id: 'task-safety',
        displayId: '11111111',
        subject: 'Wait for safety metrics',
        status: 'pending',
        owner: memberName,
      },
      [diagnosticTeamName]: {
        id: 'task-diagnostic',
        displayId: '22222222',
        subject: 'Recover through diagnostic noise',
        status: 'pending',
        owner: memberName,
      },
    };
    const feature = createMemberWorkSyncFeature({
      isManagedByThisProfile: async () => true,
      lifecycleIdentity: createTestWorkSyncIdentity(),
      teamsBasePath,
      configReader: {
        getConfig: vi.fn(async (requestedTeamName: string) => ({
          name: requestedTeamName,
          members: [{ name: memberName, providerId: 'codex' }],
        })),
      } as never,
      taskReader: {
        getTasks: vi.fn(async (requestedTeamName: string) => {
          const task = tasksByTeam[requestedTeamName as keyof typeof tasksByTeam];
          return task ? [task] : [];
        }),
      } as never,
      kanbanManager: {
        getState: vi.fn(async (requestedTeamName: string) => ({
          teamName: requestedTeamName,
          reviewers: [],
          tasks: {},
        })),
      } as never,
      membersMetaStore: {
        getMembers: vi.fn(async () => []),
      } as never,
      isTeamActive: vi.fn(async () => true),
      queueQuietWindowMs: 1,
    });

    try {
      await seedMatureBlockingMetrics({
        teamsBasePath,
        teamName: safetyTeamName,
        memberName,
        metricKinds: ['would_nudge', 'fingerprint_changed', 'report_rejected'],
      });
      await seedMatureBlockingMetrics({
        teamsBasePath,
        teamName: diagnosticTeamName,
        memberName,
        metricKinds: ['would_nudge', 'fingerprint_changed'],
      });

      feature.noteTeamChange({
        type: 'task',
        teamName: safetyTeamName,
        taskId: tasksByTeam[safetyTeamName].id,
      } as never);
      feature.noteTeamChange({
        type: 'task',
        teamName: diagnosticTeamName,
        taskId: tasksByTeam[diagnosticTeamName].id,
      } as never);

      await waitForAssertion(async () => {
        expect(feature.getQueueDiagnostics().reconciled).toBeGreaterThanOrEqual(2);
        await expect(feature.getMetrics({ teamName: safetyTeamName })).resolves.toMatchObject({
          phase2Readiness: {
            state: 'blocked',
            reasons: expect.arrayContaining([
              'would_nudge_rate_high',
              'fingerprint_churn_high',
              'report_rejection_rate_high',
            ]),
          },
        });
        await expect(feature.getMetrics({ teamName: diagnosticTeamName })).resolves.toMatchObject({
          phase2Readiness: {
            state: 'blocked',
            reasons: expect.arrayContaining(['would_nudge_rate_high', 'fingerprint_churn_high']),
          },
        });
        await expect(
          readInboxMessages({
            teamsBasePath,
            teamName: safetyTeamName,
            memberName,
          })
        ).resolves.toEqual([]);
        await expect(
          readMemberOutboxItems({
            teamsBasePath,
            teamName: safetyTeamName,
            memberName,
          })
        ).resolves.toEqual({});

        const diagnosticNudges = (
          await readInboxMessages({
            teamsBasePath,
            teamName: diagnosticTeamName,
            memberName,
          })
        ).filter((message) => message.messageKind === 'member_work_sync_nudge');
        expect(diagnosticNudges).toHaveLength(1);
        expect(diagnosticNudges[0]?.text).toContain('22222222');
        expect(
          Object.values(
            await readMemberOutboxItems({
              teamsBasePath,
              teamName: diagnosticTeamName,
              memberName,
            })
          )
        ).toEqual([expect.objectContaining({ status: 'delivered' })]);
      });
    } finally {
      await feature.dispose();
    }
  });

  it('keeps noisy native recovery idempotent after the feature restarts', async () => {
    const claudeRoot = makeTempRoot();
    setClaudeBasePathOverride(claudeRoot);
    const teamsBasePath = getTeamsBasePath();
    const teamName = 'team-noisy-restart-idempotency';
    const memberName = 'bob';
    const createFeature = () =>
      createMemberWorkSyncFeature({
        isManagedByThisProfile: async () => true,
        lifecycleIdentity: createTestWorkSyncIdentity(),
        teamsBasePath,
        configReader: {
          getConfig: vi.fn(async () => ({
            name: teamName,
            members: [{ name: memberName, providerId: 'codex' }],
          })),
        } as never,
        taskReader: {
          getTasks: vi.fn(async () => [
            {
              id: 'task-1',
              displayId: '11111111',
              subject: 'Do not redeliver after restart',
              status: 'pending',
              owner: memberName,
            },
          ]),
        } as never,
        kanbanManager: {
          getState: vi.fn(async () => ({
            teamName,
            reviewers: [],
            tasks: {},
          })),
        } as never,
        membersMetaStore: {
          getMembers: vi.fn(async () => []),
        } as never,
        isTeamActive: vi.fn(async () => true),
        queueQuietWindowMs: 1,
      });
    let feature = createFeature();

    try {
      await seedMatureBlockingMetrics({
        teamsBasePath,
        teamName,
        memberName,
        metricKinds: ['would_nudge', 'fingerprint_changed'],
      });
      await expect(feature.getMetrics({ teamName })).resolves.toMatchObject({
        phase2Readiness: {
          state: 'blocked',
          reasons: expect.arrayContaining(['would_nudge_rate_high', 'fingerprint_churn_high']),
        },
      });
      feature.noteTeamChange({ type: 'task', teamName, taskId: 'task-1' } as never);
      await waitForAssertion(async () => {
        const nudges = (await readInboxMessages({ teamsBasePath, teamName, memberName })).filter(
          (message) => message.messageKind === 'member_work_sync_nudge'
        );
        expect(nudges).toHaveLength(1);
        expect(
          Object.values(await readMemberOutboxItems({ teamsBasePath, teamName, memberName }))
        ).toEqual([expect.objectContaining({ status: 'delivered' })]);
      });

      await feature.dispose();
      feature = createFeature();
      feature.noteTeamChange({ type: 'task', teamName, taskId: 'task-1' } as never);
      await waitForAssertion(async () => {
        expect(feature.getQueueDiagnostics().reconciled).toBeGreaterThanOrEqual(1);
      });
      await expect(feature.dispatchDueNudges([teamName])).resolves.toMatchObject({
        delivered: 0,
      });

      const nudges = (await readInboxMessages({ teamsBasePath, teamName, memberName })).filter(
        (message) => message.messageKind === 'member_work_sync_nudge'
      );
      expect(nudges).toHaveLength(1);
      expect(
        Object.values(await readMemberOutboxItems({ teamsBasePath, teamName, memberName }))
      ).toEqual([expect.objectContaining({ status: 'delivered' })]);
      const journal = await fs.promises.readFile(
        path.join(
          teamsBasePath,
          teamName,
          'members',
          memberName,
          '.member-work-sync',
          'journal.jsonl'
        ),
        'utf8'
      );
      expect(
        journal
          .trim()
          .split('\n')
          .map((line) => JSON.parse(line) as { event?: string })
          .filter((event) => event.event === 'nudge_delivered')
      ).toHaveLength(1);
    } finally {
      await feature.dispose();
    }
  });

  it('runs the active bounded loop without duplicate nudges across report and fingerprint changes', async () => {
    const claudeRoot = makeTempRoot();
    setClaudeBasePathOverride(claudeRoot);
    const teamsBasePath = getTeamsBasePath();
    const teamName = 'team-a';
    const memberName = 'bob';
    let tasks = [
      {
        id: 'task-1',
        displayId: '11111111',
        subject: 'Ship sync',
        status: 'pending',
        owner: memberName,
      },
    ];
    const feature = createMemberWorkSyncFeature({
      isManagedByThisProfile: async () => true,
      lifecycleIdentity: createTestWorkSyncIdentity(),
      teamsBasePath,
      configReader: {
        getConfig: vi.fn(async () => ({
          name: teamName,
          members: [{ name: memberName, providerId: 'codex' }],
        })),
      } as never,
      taskReader: {
        getTasks: vi.fn(async () => tasks),
      } as never,
      kanbanManager: {
        getState: vi.fn(async () => ({
          teamName,
          reviewers: [],
          tasks: {},
        })),
      } as never,
      membersMetaStore: {
        getMembers: vi.fn(async () => []),
      } as never,
      isTeamActive: vi.fn(async () => true),
      queueQuietWindowMs: 1,
    });

    try {
      await seedShadowReadyMetrics({ teamsBasePath, teamName, memberName });
      feature.noteTeamChange({ type: 'task', teamName, taskId: 'task-1' } as never);

      let firstStatus = await feature.getStatus({ teamName, memberName });
      await waitForAssertion(async () => {
        const nudges = (await readInboxMessages({ teamsBasePath, teamName, memberName })).filter(
          (message) => message.messageKind === 'member_work_sync_nudge'
        );
        expect(nudges).toHaveLength(1);
        firstStatus = await feature.getStatus({ teamName, memberName });
        expect(firstStatus).toMatchObject({
          state: 'needs_sync',
          providerId: 'codex',
          shadow: { wouldNudge: true },
        });
        expect(firstStatus.reportToken).toBeTruthy();
      });

      const firstFingerprint = firstStatus.agenda.fingerprint;
      await expect(
        feature.report({
          teamName,
          memberName,
          state: 'still_working',
          agendaFingerprint: firstFingerprint,
          reportToken: firstStatus.reportToken,
          taskIds: ['task-1'],
          source: 'test',
        })
      ).resolves.toMatchObject({
        accepted: true,
        status: {
          state: 'still_working',
          report: { accepted: true, state: 'still_working' },
        },
      });

      await seedMatureBlockingMetrics({
        teamsBasePath,
        teamName,
        memberName,
        metricKinds: ['would_nudge', 'fingerprint_changed'],
      });
      await expect(feature.getMetrics({ teamName })).resolves.toMatchObject({
        phase2Readiness: {
          state: 'blocked',
          reasons: expect.arrayContaining(['would_nudge_rate_high', 'fingerprint_churn_high']),
        },
      });
      const reconciledBeforeLeaseRefresh = feature.getQueueDiagnostics().reconciled;
      feature.noteTeamChange({ type: 'config', teamName } as never);
      await waitForAssertion(async () => {
        expect(feature.getQueueDiagnostics()).toMatchObject({
          queued: 0,
          running: 0,
        });
        expect(feature.getQueueDiagnostics().reconciled).toBeGreaterThanOrEqual(
          reconciledBeforeLeaseRefresh + 1
        );
        await expect(feature.getStatus({ teamName, memberName })).resolves.toMatchObject({
          state: 'still_working',
          report: { accepted: true, state: 'still_working' },
        });
        const nudges = (await readInboxMessages({ teamsBasePath, teamName, memberName })).filter(
          (message) => message.messageKind === 'member_work_sync_nudge'
        );
        expect(nudges).toHaveLength(1);
        expect(
          Object.values(await readMemberOutboxItems({ teamsBasePath, teamName, memberName }))
        ).toEqual([expect.objectContaining({ status: 'delivered' })]);
      });
      await expect(feature.dispatchDueNudges([teamName])).resolves.toEqual({
        claimed: 0,
        delivered: 0,
        superseded: 0,
        retryable: 0,
        terminal: 0,
      });
      expect(
        (await readInboxMessages({ teamsBasePath, teamName, memberName })).filter(
          (message) => message.messageKind === 'member_work_sync_nudge'
        )
      ).toHaveLength(1);

      tasks = [
        ...tasks,
        {
          id: 'task-2',
          displayId: '22222222',
          subject: 'Ship follow-up sync',
          status: 'pending',
          owner: memberName,
        },
      ];
      feature.noteTeamChange({ type: 'task', teamName, taskId: 'task-2' } as never);

      let secondStatus = firstStatus;
      await waitForAssertion(async () => {
        const nudges = (await readInboxMessages({ teamsBasePath, teamName, memberName })).filter(
          (message) => message.messageKind === 'member_work_sync_nudge'
        );
        expect(nudges).toHaveLength(2);
        expect(new Set(nudges.map((message) => message.messageId)).size).toBe(2);
        expect(nudges.at(-1)?.text).toContain('22222222');
        secondStatus = await feature.getStatus({ teamName, memberName });
        expect(secondStatus.state).toBe('needs_sync');
        expect(secondStatus.agenda.fingerprint).not.toBe(firstFingerprint);
        expect(secondStatus.shadow).toMatchObject({
          wouldNudge: true,
          fingerprintChanged: true,
          previousFingerprint: firstFingerprint,
        });
        await expect(feature.getMetrics({ teamName })).resolves.toMatchObject({
          phase2Readiness: {
            state: 'blocked',
            reasons: expect.arrayContaining(['would_nudge_rate_high', 'fingerprint_churn_high']),
          },
        });
      });

      const secondTaskIds = secondStatus.agenda.items.map((item) => item.taskId);
      await expect(
        feature.report({
          teamName,
          memberName,
          state: 'still_working',
          agendaFingerprint: secondStatus.agenda.fingerprint,
          reportToken: secondStatus.reportToken,
          taskIds: secondTaskIds,
          source: 'test',
        })
      ).resolves.toMatchObject({
        accepted: true,
        status: {
          state: 'still_working',
          report: { accepted: true, taskIds: secondTaskIds },
        },
      });
      await expect(feature.dispatchDueNudges([teamName])).resolves.toMatchObject({
        claimed: 0,
        delivered: 0,
      });

      tasks = tasks.map((task) => ({ ...task, status: 'completed' }));
      const clearedStatus = await feature.refreshStatus({ teamName, memberName });
      expect(clearedStatus).toMatchObject({
        state: 'caught_up',
        agenda: { items: [] },
        shadow: { wouldNudge: false },
      });
      await expect(
        feature.report({
          teamName,
          memberName,
          state: 'caught_up',
          agendaFingerprint: clearedStatus.agenda.fingerprint,
          reportToken: clearedStatus.reportToken,
          source: 'test',
        })
      ).resolves.toMatchObject({
        accepted: true,
        status: {
          state: 'caught_up',
          report: { accepted: true, state: 'caught_up' },
        },
      });
      await expect(feature.dispatchDueNudges([teamName])).resolves.toMatchObject({
        claimed: 0,
        delivered: 0,
      });
      expect(
        (await readInboxMessages({ teamsBasePath, teamName, memberName })).filter(
          (message) => message.messageKind === 'member_work_sync_nudge'
        )
      ).toHaveLength(2);

      const journal = await fs.promises.readFile(
        path.join(
          teamsBasePath,
          teamName,
          'members',
          memberName,
          '.member-work-sync',
          'journal.jsonl'
        ),
        'utf8'
      );
      const events = journal
        .trim()
        .split('\n')
        .map((line) => (JSON.parse(line) as { event: string }).event);
      expect(events.filter((event) => event === 'nudge_delivered')).toHaveLength(2);
      expect(events.filter((event) => event === 'report_accepted')).toHaveLength(3);
    } finally {
      await feature.dispose();
    }
  });

  it('supersedes stale file-backed nudges and rejects stale reports before accepting the current fingerprint', async () => {
    const claudeRoot = makeTempRoot();
    setClaudeBasePathOverride(claudeRoot);
    const teamsBasePath = getTeamsBasePath();
    const teamName = 'team-a';
    const memberName = 'bob';
    let tasks = [
      {
        id: 'task-1',
        displayId: '11111111',
        subject: 'Ship sync',
        status: 'pending',
        owner: memberName,
      },
    ];
    const feature = createMemberWorkSyncFeature({
      isManagedByThisProfile: async () => true,
      lifecycleIdentity: createTestWorkSyncIdentity(),
      teamsBasePath,
      configReader: {
        getConfig: vi.fn(async () => ({
          name: teamName,
          members: [{ name: memberName, providerId: 'codex' }],
        })),
      } as never,
      taskReader: {
        getTasks: vi.fn(async () => tasks),
      } as never,
      kanbanManager: {
        getState: vi.fn(async () => ({
          teamName,
          reviewers: [],
          tasks: {},
        })),
      } as never,
      membersMetaStore: {
        getMembers: vi.fn(async () => []),
      } as never,
      isTeamActive: vi.fn(async () => true),
    });

    try {
      await seedShadowReadyMetrics({ teamsBasePath, teamName, memberName });
      const staleStatus = await feature.refreshStatus({ teamName, memberName });
      expect(staleStatus).toMatchObject({
        state: 'needs_sync',
        shadow: { wouldNudge: true },
      });
      const outboxInput = buildMemberWorkSyncOutboxEnsureInput({
        status: staleStatus,
        hash: new NodeHashAdapter(),
        nowIso: staleStatus.evaluatedAt,
      });
      expect(outboxInput).not.toBeNull();
      const store = new JsonMemberWorkSyncStore(new MemberWorkSyncStorePaths(teamsBasePath));
      await expect(store.ensurePending(outboxInput!)).resolves.toMatchObject({
        ok: true,
        outcome: 'existing',
      });
      const staleOutboxId = `member-work-sync:${teamName}:${memberName}:${staleStatus.agenda.fingerprint}`;
      await expect(
        readMemberOutboxItems({ teamsBasePath, teamName, memberName })
      ).resolves.toMatchObject({
        [staleOutboxId]: { status: 'pending' },
      });

      tasks = tasks.map((task) => ({ ...task, status: 'completed' }));
      await expect(feature.dispatchDueNudges([teamName])).resolves.toEqual({
        claimed: 1,
        delivered: 0,
        superseded: 1,
        retryable: 0,
        terminal: 0,
      });
      await expect(readInboxMessages({ teamsBasePath, teamName, memberName })).resolves.toEqual([]);
      await expect(
        readMemberOutboxItems({ teamsBasePath, teamName, memberName })
      ).resolves.toMatchObject({
        [staleOutboxId]: {
          status: 'superseded',
          lastError: 'status_no_longer_matches_outbox',
        },
      });

      await expect(
        feature.report({
          teamName,
          memberName,
          state: 'still_working',
          agendaFingerprint: staleStatus.agenda.fingerprint,
          reportToken: staleStatus.reportToken,
          taskIds: ['task-1'],
          source: 'test',
        })
      ).resolves.toMatchObject({
        accepted: false,
        code: 'stale_fingerprint',
        status: {
          state: 'caught_up',
          report: {
            accepted: false,
            rejectionCode: 'stale_fingerprint',
          },
        },
      });

      const currentStatus = await feature.getStatus({ teamName, memberName });
      await expect(
        feature.report({
          teamName,
          memberName,
          state: 'caught_up',
          agendaFingerprint: currentStatus.agenda.fingerprint,
          reportToken: currentStatus.reportToken,
          source: 'test',
        })
      ).resolves.toMatchObject({
        accepted: true,
        status: {
          state: 'caught_up',
          report: { accepted: true, state: 'caught_up' },
        },
      });
      await expect(feature.dispatchDueNudges([teamName])).resolves.toEqual({
        claimed: 0,
        delivered: 0,
        superseded: 0,
        retryable: 0,
        terminal: 0,
      });

      const journal = await fs.promises.readFile(
        path.join(
          teamsBasePath,
          teamName,
          'members',
          memberName,
          '.member-work-sync',
          'journal.jsonl'
        ),
        'utf8'
      );
      const events = journal
        .trim()
        .split('\n')
        .map((line) => (JSON.parse(line) as { event: string }).event);
      expect(events).toContain('nudge_superseded');
      expect(events).toContain('report_rejected');
      expect(events).toContain('report_accepted');
    } finally {
      await feature.dispose();
    }
  });

  it('supersedes pending nudges without delivery when the team becomes inactive', async () => {
    const claudeRoot = makeTempRoot();
    setClaudeBasePathOverride(claudeRoot);
    const teamsBasePath = getTeamsBasePath();
    const teamName = 'team-a';
    const memberName = 'bob';
    let teamActive = true;
    const feature = createMemberWorkSyncFeature({
      isManagedByThisProfile: async () => true,
      lifecycleIdentity: createTestWorkSyncIdentity(),
      teamsBasePath,
      configReader: {
        getConfig: vi.fn(async () => ({
          name: teamName,
          members: [{ name: memberName, providerId: 'codex' }],
        })),
      } as never,
      taskReader: {
        getTasks: vi.fn(async () => [
          {
            id: 'task-1',
            displayId: '11111111',
            subject: 'Ship sync before shutdown',
            status: 'pending',
            owner: memberName,
          },
        ]),
      } as never,
      kanbanManager: {
        getState: vi.fn(async () => ({
          teamName,
          reviewers: [],
          tasks: {},
        })),
      } as never,
      membersMetaStore: {
        getMembers: vi.fn(async () => []),
      } as never,
      isTeamActive: vi.fn(async () => teamActive),
    });

    try {
      await seedShadowReadyMetrics({ teamsBasePath, teamName, memberName });
      const status = await feature.refreshStatus({ teamName, memberName });
      expect(status).toMatchObject({
        state: 'needs_sync',
        shadow: { wouldNudge: true },
      });
      const outboxInput = buildMemberWorkSyncOutboxEnsureInput({
        status,
        hash: new NodeHashAdapter(),
        nowIso: status.evaluatedAt,
      });
      expect(outboxInput).not.toBeNull();
      const store = new JsonMemberWorkSyncStore(new MemberWorkSyncStorePaths(teamsBasePath));
      await expect(store.ensurePending(outboxInput!)).resolves.toMatchObject({
        ok: true,
        outcome: 'existing',
      });

      await seedMatureBlockingMetrics({
        teamsBasePath,
        teamName,
        memberName,
        metricKinds: ['would_nudge', 'fingerprint_changed'],
      });
      await expect(feature.getMetrics({ teamName })).resolves.toMatchObject({
        phase2Readiness: {
          state: 'blocked',
          reasons: expect.arrayContaining(['would_nudge_rate_high', 'fingerprint_churn_high']),
        },
      });
      teamActive = false;
      await expect(feature.dispatchDueNudges([teamName])).resolves.toEqual({
        claimed: 1,
        delivered: 0,
        superseded: 1,
        retryable: 0,
        terminal: 0,
      });
      await expect(readInboxMessages({ teamsBasePath, teamName, memberName })).resolves.toEqual([]);
      await expect(
        readMemberOutboxItems({ teamsBasePath, teamName, memberName })
      ).resolves.toMatchObject({
        [outboxInput!.id]: {
          status: 'superseded',
          lastError: 'team_inactive',
        },
      });

      const journal = await fs.promises.readFile(
        path.join(
          teamsBasePath,
          teamName,
          'members',
          memberName,
          '.member-work-sync',
          'journal.jsonl'
        ),
        'utf8'
      );
      expect(journal).toContain('"event":"nudge_superseded"');
      expect(journal).toContain('"reason":"team_inactive"');
      expect(journal).not.toContain('"event":"nudge_delivered"');
    } finally {
      await feature.dispose();
    }
  });

  it('replays legacy controller pending report intents through the real app validator', async () => {
    const claudeRoot = makeTempRoot();
    setClaudeBasePathOverride(claudeRoot);
    const teamsBasePath = getTeamsBasePath();
    const teamName = 'team-a';
    const memberName = 'bob';
    const feature = createMemberWorkSyncFeature({
      isManagedByThisProfile: async () => true,
      lifecycleIdentity: createTestWorkSyncIdentity(),
      teamsBasePath,
      configReader: {
        getConfig: vi.fn(async () => ({
          name: teamName,
          members: [{ name: memberName, providerId: 'codex' }],
        })),
      } as never,
      taskReader: {
        getTasks: vi.fn(async () => [
          {
            id: 'task-1',
            displayId: '11111111',
            subject: 'Ship sync after offline report',
            status: 'pending',
            owner: memberName,
          },
        ]),
      } as never,
      kanbanManager: {
        getState: vi.fn(async () => ({
          teamName,
          reviewers: [],
          tasks: {},
        })),
      } as never,
      membersMetaStore: {
        getMembers: vi.fn(async () => []),
      } as never,
      isTeamActive: vi.fn(async () => true),
    });

    try {
      const status = await feature.refreshStatus({ teamName, memberName });
      expect(status).toMatchObject({
        state: 'needs_sync',
        agenda: { items: [expect.objectContaining({ taskId: 'task-1' })] },
      });
      expect(status.reportToken).toBeTruthy();

      const legacyIntentPath = path.join(
        teamsBasePath,
        teamName,
        '.member-work-sync',
        'pending-reports.json'
      );
      const intentId = 'legacy-intent-1';
      await fs.promises.mkdir(path.dirname(legacyIntentPath), { recursive: true });
      await fs.promises.writeFile(
        legacyIntentPath,
        `${JSON.stringify(
          {
            schemaVersion: 1,
            intents: {
              [intentId]: {
                id: intentId,
                teamName,
                memberName,
                status: 'pending',
                reason: 'control_api_unavailable',
                recordedAt: new Date().toISOString(),
                request: {
                  teamName,
                  memberName,
                  state: 'still_working',
                  agendaFingerprint: status.agenda.fingerprint,
                  reportToken: status.reportToken,
                  taskIds: ['task-1'],
                  source: 'mcp',
                },
              },
            },
          },
          null,
          2
        )}\n`,
        'utf8'
      );

      await expect(feature.replayPendingReports([teamName])).resolves.toEqual({
        processed: 1,
        accepted: 1,
        rejected: 0,
        superseded: 0,
      });

      const finalStatus = await feature.getStatus({ teamName, memberName });
      expect(finalStatus).toMatchObject({
        state: 'still_working',
        report: {
          accepted: true,
          state: 'still_working',
          taskIds: ['task-1'],
          source: 'mcp',
        },
      });
      const memberReports = JSON.parse(
        await fs.promises.readFile(
          path.join(
            teamsBasePath,
            teamName,
            'members',
            memberName,
            '.member-work-sync',
            'reports.json'
          ),
          'utf8'
        )
      ) as { intents?: Record<string, { status?: string; resultCode?: string }> };
      expect(memberReports.intents?.[intentId]).toMatchObject({
        status: 'accepted',
        resultCode: 'accepted',
      });
      const journal = await fs.promises.readFile(
        path.join(
          teamsBasePath,
          teamName,
          'members',
          memberName,
          '.member-work-sync',
          'journal.jsonl'
        ),
        'utf8'
      );
      expect(journal).toContain('"event":"legacy_fallback_used"');
      expect(journal).toContain('"event":"report_accepted"');
    } finally {
      await feature.dispose();
    }
  });

  it('defers noisy fail-open nudges while a member is busy and recovers on the next agenda change', async () => {
    const claudeRoot = makeTempRoot();
    setClaudeBasePathOverride(claudeRoot);
    const teamsBasePath = getTeamsBasePath();
    const teamName = 'team-a';
    const memberName = 'bob';
    let tasks = [
      {
        id: 'task-1',
        displayId: '11111111',
        subject: 'Ship sync while busy',
        status: 'pending',
        owner: memberName,
      },
    ];
    const feature = createMemberWorkSyncFeature({
      isManagedByThisProfile: async () => true,
      lifecycleIdentity: createTestWorkSyncIdentity(),
      teamsBasePath,
      configReader: {
        getConfig: vi.fn(async () => ({
          name: teamName,
          members: [{ name: memberName, providerId: 'codex' }],
        })),
      } as never,
      taskReader: {
        getTasks: vi.fn(async () => tasks),
      } as never,
      kanbanManager: {
        getState: vi.fn(async () => ({
          teamName,
          reviewers: [],
          tasks: {},
        })),
      } as never,
      membersMetaStore: {
        getMembers: vi.fn(async () => []),
      } as never,
      isTeamActive: vi.fn(async () => true),
      queueQuietWindowMs: 1,
    });

    try {
      await seedMatureBlockingMetrics({
        teamsBasePath,
        teamName,
        memberName,
        metricKinds: ['would_nudge', 'fingerprint_changed'],
      });
      await expect(feature.getMetrics({ teamName })).resolves.toMatchObject({
        phase2Readiness: {
          state: 'blocked',
          reasons: expect.arrayContaining(['would_nudge_rate_high', 'fingerprint_churn_high']),
        },
      });
      feature.noteTeamChange({
        type: 'tool-activity',
        teamName,
        detail: JSON.stringify({
          action: 'start',
          activity: {
            memberName,
            toolUseId: 'tool-1',
            toolName: 'bash',
            startedAt: new Date(Date.now()).toISOString(),
            source: 'runtime',
          },
        }),
      } as never);
      feature.noteTeamChange({ type: 'task', teamName, taskId: 'task-1' } as never);

      await waitForAssertion(async () => {
        expect(feature.getQueueDiagnostics()).toMatchObject({ reconciled: 1 });
        expect(await readInboxMessages({ teamsBasePath, teamName, memberName })).toEqual([]);
        const outboxItems = Object.values(
          await readMemberOutboxItems({ teamsBasePath, teamName, memberName })
        );
        expect(outboxItems).toEqual([
          expect.objectContaining({
            status: 'failed_retryable',
            lastError: 'member_busy:active_tool_activity',
          }),
        ]);
      });

      feature.noteTeamChange({
        type: 'tool-activity',
        teamName,
        detail: JSON.stringify({
          action: 'reset',
          memberName,
          toolUseIds: ['tool-1'],
        }),
      } as never);
      tasks = [
        ...tasks,
        {
          id: 'task-2',
          displayId: '22222222',
          subject: 'Ship sync after busy clears',
          status: 'pending',
          owner: memberName,
        },
      ];
      feature.noteTeamChange({ type: 'task', teamName, taskId: 'task-2' } as never);

      await waitForAssertion(async () => {
        const nudges = (await readInboxMessages({ teamsBasePath, teamName, memberName })).filter(
          (message) => message.messageKind === 'member_work_sync_nudge'
        );
        expect(nudges).toHaveLength(1);
        expect(nudges[0]?.text).toContain('22222222');
        const outboxItems = Object.values(
          await readMemberOutboxItems({ teamsBasePath, teamName, memberName })
        );
        expect(outboxItems).toEqual(
          expect.arrayContaining([
            expect.objectContaining({
              status: 'failed_retryable',
              lastError: 'member_busy:active_tool_activity',
            }),
            expect.objectContaining({
              status: 'delivered',
            }),
          ])
        );
      });

      await waitForAssertion(async () => {
        const journal = await fs.promises.readFile(
          path.join(
            teamsBasePath,
            teamName,
            'members',
            memberName,
            '.member-work-sync',
            'journal.jsonl'
          ),
          'utf8'
        );
        expect(journal).toContain('"event":"member_busy"');
        expect(journal).toContain('"event":"nudge_delivered"');
      });
    } finally {
      await feature.dispose();
    }
  });

  it('clears stale retry delay and recovers when tool activity finishes without agenda changes', async () => {
    const claudeRoot = makeTempRoot();
    setClaudeBasePathOverride(claudeRoot);
    const teamsBasePath = getTeamsBasePath();
    const teamName = 'team-a';
    const memberName = 'bob';
    const tasks = [
      {
        id: 'task-1',
        displayId: '11111111',
        subject: 'Ship sync after tool finish',
        status: 'pending',
        owner: memberName,
      },
    ];
    const feature = createMemberWorkSyncFeature({
      isManagedByThisProfile: async () => true,
      lifecycleIdentity: createTestWorkSyncIdentity(),
      teamsBasePath,
      configReader: {
        getConfig: vi.fn(async () => ({
          name: teamName,
          members: [{ name: memberName, providerId: 'codex' }],
        })),
      } as never,
      taskReader: {
        getTasks: vi.fn(async () => tasks),
      } as never,
      kanbanManager: {
        getState: vi.fn(async () => ({
          teamName,
          reviewers: [],
          tasks: {},
        })),
      } as never,
      membersMetaStore: {
        getMembers: vi.fn(async () => []),
      } as never,
      isTeamActive: vi.fn(async () => true),
      queueQuietWindowMs: 1,
    });

    try {
      await seedShadowReadyMetrics({ teamsBasePath, teamName, memberName });
      feature.noteTeamChange({
        type: 'tool-activity',
        teamName,
        detail: JSON.stringify({
          action: 'start',
          activity: {
            memberName,
            toolUseId: 'tool-1',
            toolName: 'bash',
            startedAt: new Date(Date.now()).toISOString(),
            source: 'runtime',
          },
        }),
      } as never);
      feature.noteTeamChange({ type: 'task', teamName, taskId: 'task-1' } as never);

      await waitForAssertion(async () => {
        expect(await readInboxMessages({ teamsBasePath, teamName, memberName })).toEqual([]);
        const outboxItems = Object.values(
          await readMemberOutboxItems({ teamsBasePath, teamName, memberName })
        );
        expect(outboxItems).toEqual([
          expect.objectContaining({
            status: 'failed_retryable',
            lastError: 'member_busy:active_tool_activity',
            nextAttemptAt: expect.any(String),
          }),
        ]);
      });

      feature.noteTeamChange({
        type: 'tool-activity',
        teamName,
        detail: JSON.stringify({
          action: 'finish',
          memberName,
          toolUseId: 'tool-1',
          finishedAt: new Date(Date.now() - 120_000).toISOString(),
        }),
      } as never);

      await waitForAssertion(async () => {
        const nudges = (await readInboxMessages({ teamsBasePath, teamName, memberName })).filter(
          (message) => message.messageKind === 'member_work_sync_nudge'
        );
        expect(nudges).toHaveLength(1);
        expect(nudges[0]?.text).toContain('11111111');
        const outboxItems = Object.values(
          await readMemberOutboxItems({ teamsBasePath, teamName, memberName })
        );
        expect(outboxItems).toEqual([
          expect.objectContaining({
            status: 'delivered',
          }),
        ]);
      });
    } finally {
      await feature.dispose();
    }
  });

  it('rate-limits the noisy fail-open loop after two delivered nudges per member per hour', async () => {
    const claudeRoot = makeTempRoot();
    setClaudeBasePathOverride(claudeRoot);
    const teamsBasePath = getTeamsBasePath();
    const teamName = 'team-a';
    const memberName = 'bob';
    let tasks = [
      {
        id: 'task-1',
        displayId: '11111111',
        subject: 'Ship sync first',
        status: 'pending',
        owner: memberName,
      },
    ];
    const feature = createMemberWorkSyncFeature({
      isManagedByThisProfile: async () => true,
      lifecycleIdentity: createTestWorkSyncIdentity(),
      teamsBasePath,
      configReader: {
        getConfig: vi.fn(async () => ({
          name: teamName,
          members: [{ name: memberName, providerId: 'codex' }],
        })),
      } as never,
      taskReader: {
        getTasks: vi.fn(async () => tasks),
      } as never,
      kanbanManager: {
        getState: vi.fn(async () => ({
          teamName,
          reviewers: [],
          tasks: {},
        })),
      } as never,
      membersMetaStore: {
        getMembers: vi.fn(async () => []),
      } as never,
      isTeamActive: vi.fn(async () => true),
      queueQuietWindowMs: 1,
    });

    try {
      await seedMatureBlockingMetrics({
        teamsBasePath,
        teamName,
        memberName,
        metricKinds: ['would_nudge', 'fingerprint_changed'],
      });
      await expect(feature.getMetrics({ teamName })).resolves.toMatchObject({
        phase2Readiness: {
          state: 'blocked',
          reasons: expect.arrayContaining(['would_nudge_rate_high', 'fingerprint_churn_high']),
        },
      });
      feature.noteTeamChange({ type: 'task', teamName, taskId: 'task-1' } as never);

      await waitForAssertion(async () => {
        const nudges = (await readInboxMessages({ teamsBasePath, teamName, memberName })).filter(
          (message) => message.messageKind === 'member_work_sync_nudge'
        );
        expect(nudges).toHaveLength(1);
        expect(nudges[0]?.text).toContain('11111111');
      });

      tasks = [
        ...tasks,
        {
          id: 'task-2',
          displayId: '22222222',
          subject: 'Ship sync second',
          status: 'pending',
          owner: memberName,
        },
      ];
      feature.noteTeamChange({ type: 'task', teamName, taskId: 'task-2' } as never);

      await waitForAssertion(async () => {
        const nudges = (await readInboxMessages({ teamsBasePath, teamName, memberName })).filter(
          (message) => message.messageKind === 'member_work_sync_nudge'
        );
        expect(nudges).toHaveLength(2);
        expect(nudges.at(-1)?.text).toContain('22222222');
        const outboxItems = Object.values(
          await readMemberOutboxItems({ teamsBasePath, teamName, memberName })
        );
        expect(outboxItems.filter((item) => item.status === 'delivered')).toHaveLength(2);
      });

      tasks = [
        ...tasks,
        {
          id: 'task-3',
          displayId: '33333333',
          subject: 'Ship sync third',
          status: 'pending',
          owner: memberName,
        },
      ];
      feature.noteTeamChange({ type: 'task', teamName, taskId: 'task-3' } as never);

      await waitForAssertion(async () => {
        const nudges = (await readInboxMessages({ teamsBasePath, teamName, memberName })).filter(
          (message) => message.messageKind === 'member_work_sync_nudge'
        );
        expect(nudges).toHaveLength(2);
        expect(nudges.some((message) => message.text?.includes('33333333'))).toBe(false);
        const outboxItems = Object.values(
          await readMemberOutboxItems({ teamsBasePath, teamName, memberName })
        );
        expect(outboxItems.filter((item) => item.status === 'delivered')).toHaveLength(2);
        expect(outboxItems).toEqual(
          expect.arrayContaining([
            expect.objectContaining({
              status: 'failed_retryable',
              lastError: 'member_nudge_rate_limited',
            }),
          ])
        );
      });

      await waitForAssertion(async () => {
        const journal = await fs.promises.readFile(
          path.join(
            teamsBasePath,
            teamName,
            'members',
            memberName,
            '.member-work-sync',
            'journal.jsonl'
          ),
          'utf8'
        );
        const events = journal
          .trim()
          .split('\n')
          .map((line) => JSON.parse(line) as { event: string; reason?: string });
        expect(events.filter((event) => event.event === 'nudge_delivered')).toHaveLength(2);
        expect(events).toEqual(
          expect.arrayContaining([
            expect.objectContaining({
              event: 'nudge_skipped',
              reason: 'member_nudge_rate_limited',
            }),
          ])
        );
      });
    } finally {
      await feature.dispose();
    }
  });

  it('recovers retryable inbox delivery failures without duplicate nudges', async () => {
    const claudeRoot = makeTempRoot();
    setClaudeBasePathOverride(claudeRoot);
    const teamsBasePath = getTeamsBasePath();
    const teamName = 'team-a';
    const memberName = 'bob';
    const feature = createMemberWorkSyncFeature({
      isManagedByThisProfile: async () => true,
      lifecycleIdentity: createTestWorkSyncIdentity(),
      teamsBasePath,
      configReader: {
        getConfig: vi.fn(async () => ({
          name: teamName,
          members: [{ name: memberName, providerId: 'codex' }],
        })),
      } as never,
      taskReader: {
        getTasks: vi.fn(async () => [
          {
            id: 'task-1',
            displayId: '11111111',
            subject: 'Ship sync after inbox retry',
            status: 'pending',
            owner: memberName,
          },
        ]),
      } as never,
      kanbanManager: {
        getState: vi.fn(async () => ({
          teamName,
          reviewers: [],
          tasks: {},
        })),
      } as never,
      membersMetaStore: {
        getMembers: vi.fn(async () => []),
      } as never,
      isTeamActive: vi.fn(async () => true),
      queueQuietWindowMs: 1,
    });

    try {
      await seedShadowReadyMetrics({ teamsBasePath, teamName, memberName });
      const inboxPath = path.join(teamsBasePath, teamName, 'inboxes', `${memberName}.json`);
      await fs.promises.mkdir(inboxPath, { recursive: true });

      feature.noteTeamChange({ type: 'task', teamName, taskId: 'task-1' } as never);

      await waitForAssertion(async () => {
        expect(await readInboxMessages({ teamsBasePath, teamName, memberName })).toHaveLength(0);
        const outboxItems = Object.values(
          await readMemberOutboxItems({ teamsBasePath, teamName, memberName })
        );
        expect(outboxItems).toEqual(
          expect.arrayContaining([
            expect.objectContaining({
              status: 'failed_retryable',
              lastError: expect.stringMatching(/EISDIR|ENOTDIR|EEXIST/),
            }),
          ])
        );
      });
      await waitForQueueIdle(feature);

      await fs.promises.rm(inboxPath, { recursive: true, force: true });
      await forceRetryableOutboxDue({
        teamsBasePath,
        teamName,
        memberName,
        nextAttemptAt: new Date(Date.now() - 1_000).toISOString(),
      });

      await expect(feature.dispatchDueNudges([teamName])).resolves.toEqual({
        claimed: 1,
        delivered: 1,
        superseded: 0,
        retryable: 0,
        terminal: 0,
      });
      const nudges = (await readInboxMessages({ teamsBasePath, teamName, memberName })).filter(
        (message) => message.messageKind === 'member_work_sync_nudge'
      );
      expect(nudges).toHaveLength(1);
      expect(nudges[0]?.text).toContain('11111111');
      expect(
        Object.values(await readMemberOutboxItems({ teamsBasePath, teamName, memberName }))
      ).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            status: 'delivered',
            deliveredMessageId: expect.any(String),
          }),
        ])
      );
      const journal = await fs.promises.readFile(
        path.join(
          teamsBasePath,
          teamName,
          'members',
          memberName,
          '.member-work-sync',
          'journal.jsonl'
        ),
        'utf8'
      );
      expect(journal).toContain('"event":"nudge_retryable"');
      expect(journal).toContain('"event":"nudge_delivered"');
    } finally {
      await feature.dispose();
    }
  });

  it('keeps nudges retryable while configured controlUrl is unavailable and delivers after recovery', async () => {
    const claudeRoot = makeTempRoot();
    setClaudeBasePathOverride(claudeRoot);
    const teamsBasePath = getTeamsBasePath();
    const teamName = 'team-control-url-retry';
    const memberName = 'bob';
    let controlUrl: string | null = null;
    const feature = createMemberWorkSyncFeature({
      isManagedByThisProfile: async () => true,
      lifecycleIdentity: createTestWorkSyncIdentity(),
      teamsBasePath,
      configReader: {
        getConfig: vi.fn(async () => ({
          name: teamName,
          members: [{ name: memberName, providerId: 'codex' }],
        })),
      } as never,
      taskReader: {
        getTasks: vi.fn(async () => [
          {
            id: 'task-1',
            displayId: '11111111',
            subject: 'Ship sync after control URL recovery',
            status: 'pending',
            owner: memberName,
          },
        ]),
      } as never,
      kanbanManager: {
        getState: vi.fn(async () => ({
          teamName,
          reviewers: [],
          tasks: {},
        })),
      } as never,
      membersMetaStore: {
        getMembers: vi.fn(async () => []),
      } as never,
      isTeamActive: vi.fn(async () => true),
      queueQuietWindowMs: 1,
      resolveControlUrl: vi.fn(async () => controlUrl),
    });

    try {
      await seedShadowReadyMetrics({ teamsBasePath, teamName, memberName });
      feature.noteTeamChange({ type: 'task', teamName, taskId: 'task-1' } as never);

      await waitForAssertion(async () => {
        expect(await readInboxMessages({ teamsBasePath, teamName, memberName })).toHaveLength(0);
        expect(
          Object.values(await readMemberOutboxItems({ teamsBasePath, teamName, memberName }))
        ).toEqual(
          expect.arrayContaining([
            expect.objectContaining({
              status: 'failed_retryable',
              lastError: expect.stringContaining('member work sync control URL unavailable'),
            }),
          ])
        );
      });
      await waitForQueueIdle(feature);

      controlUrl = 'http://127.0.0.1:43123';
      await forceRetryableOutboxDue({
        teamsBasePath,
        teamName,
        memberName,
        nextAttemptAt: new Date(Date.now() - 1_000).toISOString(),
      });

      await expect(feature.dispatchDueNudges([teamName])).resolves.toEqual({
        claimed: 1,
        delivered: 1,
        superseded: 0,
        retryable: 0,
        terminal: 0,
      });

      const nudges = (await readInboxMessages({ teamsBasePath, teamName, memberName })).filter(
        (message) => message.messageKind === 'member_work_sync_nudge'
      );
      expect(nudges).toHaveLength(1);
      expect(nudges[0]?.text).toContain('11111111');
      expect(nudges[0]?.text).toContain('controlUrl "http://127.0.0.1:43123"');
      expect(
        Object.values(await readMemberOutboxItems({ teamsBasePath, teamName, memberName }))
      ).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            status: 'delivered',
            deliveredMessageId: expect.any(String),
          }),
        ])
      );
    } finally {
      await feature.dispose();
    }
  });

  it('respects watchdog cooldown and delivers after the retry window is due', async () => {
    const claudeRoot = makeTempRoot();
    setClaudeBasePathOverride(claudeRoot);
    const teamsBasePath = getTeamsBasePath();
    const teamName = 'team-a';
    const memberName = 'bob';
    const feature = createMemberWorkSyncFeature({
      isManagedByThisProfile: async () => true,
      lifecycleIdentity: createTestWorkSyncIdentity(),
      teamsBasePath,
      configReader: {
        getConfig: vi.fn(async () => ({
          name: teamName,
          members: [{ name: memberName, providerId: 'codex' }],
        })),
      } as never,
      taskReader: {
        getTasks: vi.fn(async () => [
          {
            id: 'task-1',
            displayId: '11111111',
            subject: 'Ship sync after watchdog cooldown',
            status: 'pending',
            owner: memberName,
          },
        ]),
      } as never,
      kanbanManager: {
        getState: vi.fn(async () => ({
          teamName,
          reviewers: [],
          tasks: {},
        })),
      } as never,
      membersMetaStore: {
        getMembers: vi.fn(async () => []),
      } as never,
      isTeamActive: vi.fn(async () => true),
      queueQuietWindowMs: 1,
    });

    try {
      await seedShadowReadyMetrics({ teamsBasePath, teamName, memberName });
      const stallJournalPath = path.join(teamsBasePath, teamName, 'stall-monitor-journal.json');
      await fs.promises.mkdir(path.dirname(stallJournalPath), { recursive: true });
      await fs.promises.writeFile(
        stallJournalPath,
        `${JSON.stringify([
          {
            taskId: 'task-1',
            state: 'alerted',
            alertedAt: new Date().toISOString(),
          },
        ])}\n`,
        'utf8'
      );

      feature.noteTeamChange({ type: 'task', teamName, taskId: 'task-1' } as never);

      await waitForAssertion(async () => {
        const nudges = (await readInboxMessages({ teamsBasePath, teamName, memberName })).filter(
          (message) => message.messageKind === 'member_work_sync_nudge'
        );
        expect(nudges).toHaveLength(0);
        const outboxItems = Object.values(
          await readMemberOutboxItems({ teamsBasePath, teamName, memberName })
        );
        expect(outboxItems).toEqual(
          expect.arrayContaining([
            expect.objectContaining({
              status: 'failed_retryable',
              lastError: 'watchdog_cooldown_active',
            }),
          ])
        );
      });
      await waitForQueueIdle(feature);

      await fs.promises.writeFile(
        stallJournalPath,
        `${JSON.stringify([
          {
            taskId: 'task-1',
            state: 'alerted',
            alertedAt: new Date(Date.now() - 11 * 60_000).toISOString(),
          },
        ])}\n`,
        'utf8'
      );
      await forceRetryableOutboxDue({
        teamsBasePath,
        teamName,
        memberName,
        nextAttemptAt: new Date(Date.now() - 1_000).toISOString(),
      });

      await expect(feature.dispatchDueNudges([teamName])).resolves.toEqual({
        claimed: 1,
        delivered: 1,
        superseded: 0,
        retryable: 0,
        terminal: 0,
      });
      const nudges = (await readInboxMessages({ teamsBasePath, teamName, memberName })).filter(
        (message) => message.messageKind === 'member_work_sync_nudge'
      );
      expect(nudges).toHaveLength(1);
      expect(nudges[0]?.text).toContain('11111111');
      const journal = await fs.promises.readFile(
        path.join(
          teamsBasePath,
          teamName,
          'members',
          memberName,
          '.member-work-sync',
          'journal.jsonl'
        ),
        'utf8'
      );
      expect(journal).toContain('"event":"watchdog_cooldown_active"');
      expect(journal).toContain('"reason":"watchdog_cooldown_active"');
      expect(journal).toContain('"event":"nudge_delivered"');
    } finally {
      await feature.dispose();
    }
  });

  it('supersedes retryable nudges when the member reports before retry delivery', async () => {
    const claudeRoot = makeTempRoot();
    setClaudeBasePathOverride(claudeRoot);
    const teamsBasePath = getTeamsBasePath();
    const teamName = 'team-a';
    const memberName = 'bob';
    const feature = createMemberWorkSyncFeature({
      isManagedByThisProfile: async () => true,
      lifecycleIdentity: createTestWorkSyncIdentity(),
      teamsBasePath,
      configReader: {
        getConfig: vi.fn(async () => ({
          name: teamName,
          members: [{ name: memberName, providerId: 'codex' }],
        })),
      } as never,
      taskReader: {
        getTasks: vi.fn(async () => [
          {
            id: 'task-1',
            displayId: '11111111',
            subject: 'Ship sync without stale retry',
            status: 'pending',
            owner: memberName,
          },
        ]),
      } as never,
      kanbanManager: {
        getState: vi.fn(async () => ({
          teamName,
          reviewers: [],
          tasks: {},
        })),
      } as never,
      membersMetaStore: {
        getMembers: vi.fn(async () => []),
      } as never,
      isTeamActive: vi.fn(async () => true),
      queueQuietWindowMs: 1,
    });

    try {
      await seedShadowReadyMetrics({ teamsBasePath, teamName, memberName });
      const stallJournalPath = path.join(teamsBasePath, teamName, 'stall-monitor-journal.json');
      await fs.promises.mkdir(path.dirname(stallJournalPath), { recursive: true });
      await fs.promises.writeFile(
        stallJournalPath,
        `${JSON.stringify([
          {
            taskId: 'task-1',
            state: 'alerted',
            alertedAt: new Date().toISOString(),
          },
        ])}\n`,
        'utf8'
      );

      feature.noteTeamChange({ type: 'task', teamName, taskId: 'task-1' } as never);

      let status = await feature.getStatus({ teamName, memberName });
      await waitForAssertion(async () => {
        status = await feature.getStatus({ teamName, memberName });
        expect(status).toMatchObject({
          state: 'needs_sync',
          shadow: { wouldNudge: true },
        });
        expect(status.reportToken).toBeTruthy();
        expect(await readInboxMessages({ teamsBasePath, teamName, memberName })).toHaveLength(0);
        expect(
          Object.values(await readMemberOutboxItems({ teamsBasePath, teamName, memberName }))
        ).toEqual(
          expect.arrayContaining([
            expect.objectContaining({
              status: 'failed_retryable',
              lastError: 'watchdog_cooldown_active',
            }),
          ])
        );
      });
      await waitForQueueIdle(feature);

      await expect(
        feature.report({
          teamName,
          memberName,
          state: 'still_working',
          agendaFingerprint: status.agenda.fingerprint,
          reportToken: status.reportToken,
          taskIds: ['task-1'],
          source: 'test',
        })
      ).resolves.toMatchObject({
        accepted: true,
        status: { state: 'still_working', report: { accepted: true } },
      });
      await forceRetryableOutboxDue({
        teamsBasePath,
        teamName,
        memberName,
        nextAttemptAt: new Date(Date.now() - 1_000).toISOString(),
      });

      await expect(feature.dispatchDueNudges([teamName])).resolves.toEqual({
        claimed: 1,
        delivered: 0,
        superseded: 1,
        retryable: 0,
        terminal: 0,
      });
      expect(await readInboxMessages({ teamsBasePath, teamName, memberName })).toHaveLength(0);
      expect(
        Object.values(await readMemberOutboxItems({ teamsBasePath, teamName, memberName }))
      ).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            status: 'superseded',
            lastError: 'status_no_longer_matches_outbox',
          }),
        ])
      );
      const journal = await fs.promises.readFile(
        path.join(
          teamsBasePath,
          teamName,
          'members',
          memberName,
          '.member-work-sync',
          'journal.jsonl'
        ),
        'utf8'
      );
      expect(journal).toContain('"event":"watchdog_cooldown_active"');
      expect(journal).toContain('"event":"report_accepted"');
      expect(journal).toContain('"event":"nudge_superseded"');
      expect(journal).not.toContain('"event":"nudge_delivered"');
    } finally {
      await feature.dispose();
    }
  });

  it('refreshes an expired still_working lease during nudge dispatch without a status read', async () => {
    const claudeRoot = makeTempRoot();
    setClaudeBasePathOverride(claudeRoot);
    const teamsBasePath = getTeamsBasePath();
    const teamName = 'team-a';
    const memberName = 'bob';
    const feature = createMemberWorkSyncFeature({
      isManagedByThisProfile: async () => true,
      lifecycleIdentity: createTestWorkSyncIdentity(),
      teamsBasePath,
      configReader: {
        getConfig: vi.fn(async () => ({
          name: teamName,
          members: [{ name: memberName, providerId: 'codex' }],
        })),
      } as never,
      taskReader: {
        getTasks: vi.fn(async () => [
          {
            id: 'task-1',
            displayId: '11111111',
            subject: 'Wake after lease expiry',
            status: 'in_progress',
            owner: memberName,
          },
        ]),
      } as never,
      kanbanManager: {
        getState: vi.fn(async () => ({
          teamName,
          reviewers: [],
          tasks: {},
        })),
      } as never,
      membersMetaStore: {
        getMembers: vi.fn(async () => []),
      } as never,
      isTeamActive: vi.fn(async () => true),
      canDispatchNudges: vi.fn(async () => true),
    });

    try {
      await seedBlockingShadowCollectingMetrics({ teamsBasePath, teamName, memberName });
      const current = await feature.refreshStatus({ teamName, memberName });
      expect(
        Object.values(await readMemberOutboxItems({ teamsBasePath, teamName, memberName }))
      ).toEqual([expect.objectContaining({ status: 'pending' })]);

      await expect(
        feature.report({
          teamName,
          memberName,
          state: 'still_working',
          agendaFingerprint: current.agenda.fingerprint,
          reportToken: current.reportToken,
          taskIds: ['task-1'],
          source: 'test',
        })
      ).resolves.toMatchObject({
        accepted: true,
        status: { state: 'still_working', report: { accepted: true } },
      });

      const store = new JsonMemberWorkSyncStore(new MemberWorkSyncStorePaths(teamsBasePath));
      const acceptedStatus = await store.read({ teamName, memberName });
      expect(acceptedStatus?.report?.accepted).toBe(true);
      const expiredReportedAt = new Date(Date.now() - 7 * 60_000).toISOString();
      const expiredAt = new Date(Date.now() - 6 * 60_000).toISOString();
      await store.write({
        ...acceptedStatus!,
        evaluatedAt: expiredReportedAt,
        report: {
          ...acceptedStatus!.report!,
          reportedAt: expiredReportedAt,
          expiresAt: expiredAt,
        },
        lastAcceptedReport: {
          ...acceptedStatus!.lastAcceptedReport!,
          reportedAt: expiredReportedAt,
          expiresAt: expiredAt,
        },
        ...(acceptedStatus!.pendingReportReceipt
          ? {
              pendingReportReceipt: {
                ...acceptedStatus!.pendingReportReceipt,
                acceptedAt: expiredReportedAt,
                originalExpiresAt: expiredAt,
              },
            }
          : {}),
      });
      await seedShadowReadyMetrics({ teamsBasePath, teamName, memberName });

      await expect(feature.dispatchDueNudges([teamName])).resolves.toEqual({
        claimed: 1,
        delivered: 1,
        superseded: 0,
        retryable: 0,
        terminal: 0,
      });
      expect(await readInboxMessages({ teamsBasePath, teamName, memberName })).toHaveLength(1);
    } finally {
      await feature.dispose();
    }
  });

  it('refreshes a legacy still_working report without a lease during nudge dispatch', async () => {
    const claudeRoot = makeTempRoot();
    setClaudeBasePathOverride(claudeRoot);
    const teamsBasePath = getTeamsBasePath();
    const teamName = 'team-a';
    const memberName = 'bob';
    const feature = createMemberWorkSyncFeature({
      isManagedByThisProfile: async () => true,
      lifecycleIdentity: createTestWorkSyncIdentity(),
      teamsBasePath,
      configReader: {
        getConfig: vi.fn(async () => ({
          name: teamName,
          members: [{ name: memberName, providerId: 'codex' }],
        })),
      } as never,
      taskReader: {
        getTasks: vi.fn(async () => [
          {
            id: 'task-1',
            displayId: '11111111',
            subject: 'Wake after missing lease',
            status: 'in_progress',
            owner: memberName,
          },
        ]),
      } as never,
      kanbanManager: {
        getState: vi.fn(async () => ({
          teamName,
          reviewers: [],
          tasks: {},
        })),
      } as never,
      membersMetaStore: {
        getMembers: vi.fn(async () => []),
      } as never,
      isTeamActive: vi.fn(async () => true),
      canDispatchNudges: vi.fn(async () => true),
    });

    try {
      await seedBlockingShadowCollectingMetrics({ teamsBasePath, teamName, memberName });
      const current = await feature.refreshStatus({ teamName, memberName });
      await expect(
        feature.report({
          teamName,
          memberName,
          state: 'still_working',
          agendaFingerprint: current.agenda.fingerprint,
          reportToken: current.reportToken,
          taskIds: ['task-1'],
          source: 'test',
        })
      ).resolves.toMatchObject({
        accepted: true,
        status: { state: 'still_working', report: { accepted: true } },
      });

      const store = new JsonMemberWorkSyncStore(new MemberWorkSyncStorePaths(teamsBasePath));
      const acceptedStatus = await store.read({ teamName, memberName });
      const legacyReport = { ...acceptedStatus!.report! };
      delete legacyReport.expiresAt;
      await store.write({
        ...acceptedStatus!,
        evaluatedAt: new Date(Date.now() - 7 * 60_000).toISOString(),
        report: legacyReport,
        lastAcceptedReport: undefined,
      });
      await seedShadowReadyMetrics({ teamsBasePath, teamName, memberName });

      await expect(feature.dispatchDueNudges([teamName])).resolves.toEqual({
        claimed: 1,
        delivered: 1,
        superseded: 0,
        retryable: 0,
        terminal: 0,
      });
      expect(await readInboxMessages({ teamsBasePath, teamName, memberName })).toHaveLength(1);
    } finally {
      await feature.dispose();
    }
  });

  it('repairs a legacy working status when the stored agenda is empty', async () => {
    const claudeRoot = makeTempRoot();
    setClaudeBasePathOverride(claudeRoot);
    const teamsBasePath = getTeamsBasePath();
    const teamName = 'team-a';
    const memberName = 'bob';
    const feature = createMemberWorkSyncFeature({
      isManagedByThisProfile: async () => true,
      lifecycleIdentity: createTestWorkSyncIdentity(),
      teamsBasePath,
      configReader: {
        getConfig: vi.fn(async () => ({
          name: teamName,
          members: [{ name: memberName, providerId: 'codex' }],
        })),
      } as never,
      taskReader: {
        getTasks: vi.fn(async () => []),
      } as never,
      kanbanManager: {
        getState: vi.fn(async () => ({
          teamName,
          reviewers: [],
          tasks: {},
        })),
      } as never,
      membersMetaStore: {
        getMembers: vi.fn(async () => []),
      } as never,
      isTeamActive: vi.fn(async () => true),
      canDispatchNudges: vi.fn(async () => true),
    });

    try {
      const current = await feature.refreshStatus({ teamName, memberName });
      expect(current.state).toBe('caught_up');
      const store = new JsonMemberWorkSyncStore(new MemberWorkSyncStorePaths(teamsBasePath));
      await store.write({
        ...current,
        state: 'still_working',
        report: {
          teamName,
          memberName,
          state: 'still_working',
          agendaFingerprint: current.agenda.fingerprint,
          reportedAt: current.evaluatedAt,
          expiresAt: new Date(Date.now() + 60 * 60_000).toISOString(),
          accepted: true,
        },
      });

      await expect(feature.dispatchDueNudges([teamName])).resolves.toEqual({
        claimed: 0,
        delivered: 0,
        superseded: 0,
        retryable: 0,
        terminal: 0,
      });
      const repaired = await store.read({ teamName, memberName });
      expect(repaired).toMatchObject({
        state: 'caught_up',
        diagnostics: expect.arrayContaining(['agenda_empty']),
      });
      expect(repaired?.report).toMatchObject({ accepted: true, state: 'still_working' });
      expect(repaired?.lastAcceptedReport).toEqual(repaired?.report);
      expect(await readInboxMessages({ teamsBasePath, teamName, memberName })).toHaveLength(0);
    } finally {
      await feature.dispose();
    }
  });

  it('refreshes stale caught_up status during nudge dispatch when new work appears', async () => {
    const claudeRoot = makeTempRoot();
    setClaudeBasePathOverride(claudeRoot);
    const teamsBasePath = getTeamsBasePath();
    const teamName = 'team-a';
    const memberName = 'bob';
    let tasks: Array<{
      id: string;
      displayId: string;
      subject: string;
      status: 'pending';
      owner: string;
    }> = [];
    const feature = createMemberWorkSyncFeature({
      isManagedByThisProfile: async () => true,
      lifecycleIdentity: createTestWorkSyncIdentity(),
      teamsBasePath,
      configReader: {
        getConfig: vi.fn(async () => ({
          name: teamName,
          members: [{ name: memberName, providerId: 'codex' }],
        })),
      } as never,
      taskReader: {
        getTasks: vi.fn(async () => tasks),
      } as never,
      kanbanManager: {
        getState: vi.fn(async () => ({
          teamName,
          reviewers: [],
          tasks: {},
        })),
      } as never,
      membersMetaStore: {
        getMembers: vi.fn(async () => []),
      } as never,
      isTeamActive: vi.fn(async () => true),
      canDispatchNudges: vi.fn(async () => true),
    });

    try {
      await seedShadowReadyMetrics({ teamsBasePath, teamName, memberName });
      const current = await feature.refreshStatus({ teamName, memberName });
      expect(current.state).toBe('caught_up');
      const store = new JsonMemberWorkSyncStore(new MemberWorkSyncStorePaths(teamsBasePath));
      await store.write({
        ...current,
        evaluatedAt: new Date(Date.now() - 7 * 60_000).toISOString(),
      });
      tasks = [
        {
          id: 'task-1',
          displayId: '11111111',
          subject: 'Wake after missed task event',
          status: 'pending',
          owner: memberName,
        },
      ];

      await expect(feature.dispatchDueNudges([teamName])).resolves.toEqual({
        claimed: 1,
        delivered: 1,
        superseded: 0,
        retryable: 0,
        terminal: 0,
      });
      const nudges = (await readInboxMessages({ teamsBasePath, teamName, memberName })).filter(
        (message) => message.messageKind === 'member_work_sync_nudge'
      );
      expect(nudges).toHaveLength(1);
      expect(nudges[0]?.text).toContain('11111111');
      await expect(store.read({ teamName, memberName })).resolves.toMatchObject({
        state: 'needs_sync',
        agenda: {
          items: [expect.objectContaining({ taskId: 'task-1' })],
        },
      });
    } finally {
      await feature.dispose();
    }
  });

  it('materializes a missing active-member status during nudge dispatch', async () => {
    const claudeRoot = makeTempRoot();
    setClaudeBasePathOverride(claudeRoot);
    const teamsBasePath = getTeamsBasePath();
    const teamName = 'team-a';
    const memberName = 'bob';
    const feature = createMemberWorkSyncFeature({
      isManagedByThisProfile: async () => true,
      lifecycleIdentity: createTestWorkSyncIdentity(),
      teamsBasePath,
      configReader: {
        getConfig: vi.fn(async () => ({
          name: teamName,
          members: [{ name: memberName, providerId: 'codex' }],
        })),
      } as never,
      taskReader: {
        getTasks: vi.fn(async () => [
          {
            id: 'task-1',
            displayId: '11111111',
            subject: 'Wake after app restart',
            status: 'pending',
            owner: memberName,
          },
        ]),
      } as never,
      kanbanManager: {
        getState: vi.fn(async () => ({
          teamName,
          reviewers: [],
          tasks: {},
        })),
      } as never,
      membersMetaStore: {
        getMembers: vi.fn(async () => []),
      } as never,
      isTeamActive: vi.fn(async () => true),
      canDispatchNudges: vi.fn(async () => true),
    });

    try {
      await seedNonBlockingShadowCollectingMetrics({ teamsBasePath, teamName, memberName });
      await expect(feature.dispatchDueNudges([teamName])).resolves.toEqual({
        claimed: 1,
        delivered: 1,
        superseded: 0,
        retryable: 0,
        terminal: 0,
      });
      expect(await readInboxMessages({ teamsBasePath, teamName, memberName })).toHaveLength(1);
      await expect(
        new JsonMemberWorkSyncStore(new MemberWorkSyncStorePaths(teamsBasePath)).read({
          teamName,
          memberName,
        })
      ).resolves.toMatchObject({
        state: 'needs_sync',
        shadow: { triggerReasons: ['startup_scan'] },
      });
    } finally {
      await feature.dispose();
    }
  });

  it('rejects expired fallback proof through the real HMAC validator without renewing lease', async () => {
    const claudeRoot = makeTempRoot();
    setClaudeBasePathOverride(claudeRoot);
    const teamsBasePath = getTeamsBasePath();
    const teamName = 'team-expired-pending-report';
    const memberName = 'bob';
    const storePaths = new MemberWorkSyncStorePaths(teamsBasePath);
    const feature = createMemberWorkSyncFeature({
      isManagedByThisProfile: async () => true,
      lifecycleIdentity: createTestWorkSyncIdentity(),
      teamsBasePath,
      configReader: {
        getConfig: vi.fn(async () => ({
          name: teamName,
          members: [{ name: memberName, providerId: 'codex' }],
        })),
      } as never,
      taskReader: {
        getTasks: vi.fn(async () => [
          {
            id: 'task-1',
            displayId: '11111111',
            subject: 'Ship sync after expired fallback report',
            status: 'pending',
            owner: memberName,
          },
        ]),
      } as never,
      kanbanManager: {
        getState: vi.fn(async () => ({
          teamName,
          reviewers: [],
          tasks: {},
        })),
      } as never,
      membersMetaStore: {
        getMembers: vi.fn(async () => []),
      } as never,
      isTeamActive: vi.fn(async () => true),
    });

    try {
      const status = await feature.refreshStatus({ teamName, memberName });
      expect(status.reportToken).toBeTruthy();
      const expiredToken = await new HmacMemberWorkSyncReportTokenAdapter(
        storePaths,
        createTestWorkSyncIdentity()
      ).create({
        teamName,
        memberName,
        agendaFingerprint: status.agenda.fingerprint,
        issuedAt: new Date(Date.now() - 60 * 60_000).toISOString(),
      });
      const store = new JsonMemberWorkSyncStore(storePaths);
      await store.appendPendingReport(
        {
          teamName,
          memberName,
          state: 'still_working',
          agendaFingerprint: status.agenda.fingerprint,
          reportToken: expiredToken.token,
          taskIds: ['task-1'],
          source: 'mcp',
        },
        'control_api_unavailable'
      );

      await expect(feature.replayPendingReports([teamName])).resolves.toEqual({
        processed: 1,
        accepted: 0,
        rejected: 1,
        superseded: 0,
      });

      const finalStatus = await feature.getStatus({ teamName, memberName });
      expect(finalStatus).toMatchObject({
        report: { accepted: false, rejectionCode: 'invalid_report_token' },
      });
      expect(finalStatus.lastAcceptedReport).toBeUndefined();
      const memberReports = JSON.parse(
        await fs.promises.readFile(
          path.join(
            teamsBasePath,
            teamName,
            'members',
            memberName,
            '.member-work-sync',
            'reports.json'
          ),
          'utf8'
        )
      ) as {
        intents?: Record<
          string,
          { status?: string; resultCode?: string; request?: { reportToken?: string } }
        >;
      };
      expect(Object.values(memberReports.intents ?? {})).toContainEqual(
        expect.objectContaining({
          status: 'rejected',
          resultCode: 'invalid_report_token',
          request: expect.objectContaining({ reportToken: expiredToken.token }),
        })
      );
    } finally {
      await feature.dispose();
    }
  });

  it('returns a reportable status with a token when no stored status exists', async () => {
    const claudeRoot = makeTempRoot();
    setClaudeBasePathOverride(claudeRoot);
    const teamsBasePath = getTeamsBasePath();
    const teamName = 'team-a';
    const memberName = 'bob';
    const feature = createMemberWorkSyncFeature({
      isManagedByThisProfile: async () => true,
      lifecycleIdentity: createTestWorkSyncIdentity(),
      teamsBasePath,
      configReader: {
        getConfig: vi.fn(async () => ({
          name: teamName,
          members: [{ name: memberName, providerId: 'codex' }],
        })),
      } as never,
      taskReader: {
        getTasks: vi.fn(async () => [
          {
            id: 'task-1',
            displayId: '11111111',
            subject: 'Wake from first status call',
            status: 'pending',
            owner: memberName,
          },
        ]),
      } as never,
      kanbanManager: {
        getState: vi.fn(async () => ({
          teamName,
          reviewers: [],
          tasks: {},
        })),
      } as never,
      membersMetaStore: {
        getMembers: vi.fn(async () => []),
      } as never,
      isTeamActive: vi.fn(async () => true),
    });

    try {
      const status = await feature.getStatus({ teamName, memberName });
      expect(status).toMatchObject({
        state: 'needs_sync',
        shadow: { reconciledBy: 'request' },
      });
      expect(status.reportToken).toBeTruthy();

      await expect(
        feature.report({
          teamName,
          memberName,
          state: 'still_working',
          agendaFingerprint: status.agenda.fingerprint,
          reportToken: status.reportToken,
          taskIds: ['task-1'],
          source: 'test',
        })
      ).resolves.toMatchObject({
        accepted: true,
        status: { state: 'still_working', report: { accepted: true } },
      });
    } finally {
      await feature.dispose();
    }
  });

  it.each(['needs_sync', 'inactive'] as const)('refreshes an expired stored %s report token before returning status to a teammate', async (storedState) => {
    const claudeRoot = makeTempRoot();
    setClaudeBasePathOverride(claudeRoot);
    const teamsBasePath = getTeamsBasePath();
    const teamName = 'team-a';
    const memberName = 'bob';
    const feature = createMemberWorkSyncFeature({
      isManagedByThisProfile: async () => true,
      lifecycleIdentity: createTestWorkSyncIdentity(),
      teamsBasePath,
      configReader: {
        getConfig: vi.fn(async () => ({
          name: teamName,
          members: [{ name: memberName, providerId: 'codex' }],
        })),
      } as never,
      taskReader: {
        getTasks: vi.fn(async () => [
          {
            id: 'task-1',
            displayId: '11111111',
            subject: 'Wake with expired token',
            status: 'pending',
            owner: memberName,
          },
        ]),
      } as never,
      kanbanManager: {
        getState: vi.fn(async () => ({
          teamName,
          reviewers: [],
          tasks: {},
        })),
      } as never,
      membersMetaStore: {
        getMembers: vi.fn(async () => []),
      } as never,
      isTeamActive: vi.fn(async () => true),
    });

    try {
      const current = await feature.refreshStatus({ teamName, memberName });
      const store = new JsonMemberWorkSyncStore(new MemberWorkSyncStorePaths(teamsBasePath));
      const expiredToken = 'wrs:v1.expired-token-for-regression';
      await store.write({
        ...current,
        state: storedState,
        ...(storedState === 'inactive' ? { diagnostics: [...current.diagnostics, 'status_snapshot_not_persisted'] } : {}),
        reportToken: expiredToken,
        reportTokenExpiresAt: new Date(Date.now() - 60_000).toISOString(),
      });

      const refreshed = await feature.getStatus({ teamName, memberName });
      expect(refreshed.reportToken).toBeTruthy();
      expect(refreshed.reportToken).not.toBe(expiredToken);
      expect(Date.parse(refreshed.reportTokenExpiresAt ?? '')).toBeGreaterThan(Date.now());

      await expect(
        feature.report({
          teamName,
          memberName,
          state: 'still_working',
          agendaFingerprint: refreshed.agenda.fingerprint,
          reportToken: refreshed.reportToken,
          taskIds: ['task-1'],
          source: 'test',
        })
      ).resolves.toMatchObject({
        accepted: true,
        status: { state: 'still_working', report: { accepted: true } },
      });
    } finally {
      await feature.dispose();
    }
  });

  it('refreshes stale needs_sync into inactive after the whole team stops', async () => {
    const claudeRoot = makeTempRoot();
    setClaudeBasePathOverride(claudeRoot);
    const teamsBasePath = getTeamsBasePath();
    const teamName = 'team-stopped';
    const memberName = 'bob';
    let teamActive = true;
    const feature = createMemberWorkSyncFeature({
      isManagedByThisProfile: async () => true,
      lifecycleIdentity: createTestWorkSyncIdentity(),
      teamsBasePath,
      configReader: {
        getConfig: vi.fn(async () => ({
          name: teamName,
          members: [{ name: memberName, providerId: 'codex' }],
        })),
      } as never,
      taskReader: {
        getTasks: vi.fn(async () => [
          {
            id: 'task-1',
            displayId: '11111111',
            subject: 'Finish work after sleep',
            status: 'pending',
            owner: memberName,
          },
        ]),
      } as never,
      kanbanManager: {
        getState: vi.fn(async () => ({
          teamName,
          reviewers: [],
          tasks: {},
        })),
      } as never,
      membersMetaStore: {
        getMembers: vi.fn(async () => []),
      } as never,
      isTeamActive: vi.fn(async () => teamActive),
      canDispatchNudges: vi.fn(async () => teamActive),
    });

    try {
      const current = await feature.refreshStatus({ teamName, memberName });
      expect(current.state).toBe('needs_sync');

      const store = new JsonMemberWorkSyncStore(new MemberWorkSyncStorePaths(teamsBasePath));
      await store.write({
        ...current,
        evaluatedAt: new Date(Date.now() - 3 * 60_000).toISOString(),
      });
      teamActive = false;

      await expect(feature.getStatus({ teamName, memberName })).resolves.toMatchObject({
        state: 'inactive',
        diagnostics: expect.arrayContaining(['team_runtime_inactive']),
        shadow: { reconciledBy: 'request', triggerReasons: ['manual_refresh'] },
      });
    } finally {
      await feature.dispose();
    }
  });

  it('uses snapshot config reads for startup roster materialization', async () => {
    const getConfig = vi.fn(async () => ({ members: [] }));
    const getConfigSnapshot = vi.fn(async () => ({
      members: [{ name: 'alice' }],
    }));
    const feature = createMemberWorkSyncFeature({
      isManagedByThisProfile: async () => true,
      lifecycleIdentity: createTestWorkSyncIdentity(),
      teamsBasePath: makeTempRoot(),
      configReader: {
        getConfig,
        getConfigSnapshot,
      } as never,
      taskReader: {} as never,
      kanbanManager: {} as never,
      membersMetaStore: {
        getMembers: vi.fn(async () => []),
      } as never,
    });

    try {
      await feature.enqueueStartupScan(['my-team']);
      expect(getConfigSnapshot).toHaveBeenCalledWith('my-team');
      expect(getConfig).not.toHaveBeenCalled();
    } finally {
      await feature.dispose();
    }
  });

  it('builds Claude Stop hook settings with nudges active by default', async () => {
    const root = makeTempRoot();
    const feature = createMemberWorkSyncFeature({
      isManagedByThisProfile: async () => true,
      lifecycleIdentity: createTestWorkSyncIdentity(),
      teamsBasePath: root,
      configReader: {} as never,
      taskReader: {} as never,
      kanbanManager: {} as never,
      membersMetaStore: {} as never,
    });

    try {
      const settings = await feature.buildRuntimeTurnSettledHookSettings({ provider: 'claude' });
      expect(settings).toMatchObject({
        hooks: {
          Stop: [
            {
              hooks: [
                {
                  type: 'command',
                  command: expect.stringContaining('agent-teams:member-work-sync-turn-settled:v1'),
                },
              ],
            },
          ],
        },
      });
      await expect(
        fs.promises.stat(
          path.join(root, '.member-work-sync/runtime-hooks/bin/turn-settled-hook-v1.sh')
        )
      ).resolves.toMatchObject({ mode: expect.any(Number) });
    } finally {
      await feature.dispose();
    }
  });

  it('builds Codex turn-settled environment with nudges active by default', async () => {
    const root = makeTempRoot();
    const feature = createMemberWorkSyncFeature({
      isManagedByThisProfile: async () => true,
      lifecycleIdentity: createTestWorkSyncIdentity(),
      teamsBasePath: root,
      configReader: {} as never,
      taskReader: {} as never,
      kanbanManager: {} as never,
      membersMetaStore: {} as never,
    });

    try {
      const env = await feature.buildRuntimeTurnSettledEnvironment({ provider: 'codex' });
      expect(env).toEqual({
        [RUNTIME_TURN_SETTLED_SPOOL_ROOT_ENV]: path.join(root, '.member-work-sync/runtime-hooks'),
      });
      await expect(
        fs.promises.stat(path.join(root, '.member-work-sync/runtime-hooks/incoming'))
      ).resolves.toMatchObject({ mode: expect.any(Number) });
    } finally {
      await feature.dispose();
    }
  });

  it('builds OpenCode turn-settled environment with nudges active by default', async () => {
    const root = makeTempRoot();
    const feature = createMemberWorkSyncFeature({
      isManagedByThisProfile: async () => true,
      lifecycleIdentity: createTestWorkSyncIdentity(),
      teamsBasePath: root,
      configReader: {} as never,
      taskReader: {} as never,
      kanbanManager: {} as never,
      membersMetaStore: {} as never,
    });

    try {
      const env = await feature.buildRuntimeTurnSettledEnvironment({ provider: 'opencode' });
      expect(env).toEqual({
        [RUNTIME_TURN_SETTLED_SPOOL_ROOT_ENV]: path.join(root, '.member-work-sync/runtime-hooks'),
      });
      await expect(
        fs.promises.stat(path.join(root, '.member-work-sync/runtime-hooks/incoming'))
      ).resolves.toMatchObject({ mode: expect.any(Number) });
    } finally {
      await feature.dispose();
    }
  });

  it('builds OpenCode bridge environment before feature facade initialization', async () => {
    const root = makeTempRoot();

    const env = await buildMemberWorkSyncRuntimeTurnSettledEnvironment({
      teamsBasePath: root,
      provider: 'opencode',
    });

    expect(env).toEqual({
      [RUNTIME_TURN_SETTLED_SPOOL_ROOT_ENV]: path.join(root, '.member-work-sync/runtime-hooks'),
    });
    await expect(
      fs.promises.stat(path.join(root, '.member-work-sync/runtime-hooks/incoming'))
    ).resolves.toMatchObject({ mode: expect.any(Number) });
  });
});

it('uses the preexisting restore admission before its first normal status read', async () => {
  const claudeRoot = makeTempRoot();
  setClaudeBasePathOverride(claudeRoot);
  const gate = new MemberWorkSyncTeamOperationGate();
  const restore = gate.beginOwnedTeamQuiesce('team-a');
  const getTasks = vi.fn(async () => []);
  const feature = createMemberWorkSyncFeature({
    isManagedByThisProfile: async () => true,
    lifecycleIdentity: createTestWorkSyncIdentity(),
    teamsBasePath: getTeamsBasePath(),
    operationGate: gate,
    configReader: {
      getConfig: vi.fn(async () => ({ name: 'team-a', members: [{ name: 'bob' }] })),
    } as never,
    taskReader: { getTasks } as never,
    kanbanManager: {
      getState: vi.fn(async () => ({ teamName: 'team-a', reviewers: [], tasks: {} })),
    } as never,
    membersMetaStore: { getMembers: vi.fn(async () => []) } as never,
    isTeamActive: () => true,
  });
  try {
    await expect(
      feature.getStatus({ teamName: 'team-a', memberName: 'bob' })
    ).rejects.toBeInstanceOf(MemberWorkSyncTeamQuiescedError);
    expect(getTasks).not.toHaveBeenCalled();
    restore.release();
    await expect(
      feature.getStatus({ teamName: 'team-a', memberName: 'bob' })
    ).resolves.toMatchObject({ state: 'caught_up' });
    expect(getTasks).toHaveBeenCalled();
  } finally {
    restore.release();
    await feature.dispose();
  }
});

it.each([false, true])('defers scheduler starts and respects disposed=%s', async (disposeFirst) => {
  const drainStart = vi.spyOn(RuntimeTurnSettledDrainScheduler.prototype, 'start');
  const dispatchStart = vi.spyOn(MemberWorkSyncNudgeDispatchScheduler.prototype, 'start');
  const feature = createMemberWorkSyncFeature({
    isManagedByThisProfile: async () => true,
    lifecycleIdentity: createTestWorkSyncIdentity(),
    teamsBasePath: makeTempRoot(),
    startBackground: false,
    configReader: {} as never,
    taskReader: {} as never,
    kanbanManager: {} as never,
    membersMetaStore: {} as never,
    isTeamActive: () => false,
    listLifecycleActiveTeamNames: async () => [],
  });
  try {
    expect(drainStart).not.toHaveBeenCalled();
    expect(dispatchStart).not.toHaveBeenCalled();
    if (disposeFirst) await feature.dispose();
    feature.startBackground();
    feature.startBackground();
    expect(drainStart).toHaveBeenCalledTimes(disposeFirst ? 0 : 1);
    expect(dispatchStart).toHaveBeenCalledTimes(disposeFirst ? 0 : 1);
  } finally {
    await feature.dispose();
  }
});

// A Claude Stop hook names only its session, so the feature searches teams for it. The
// ownership check it is given decides which teams are searched at all.
it.each([
  { managed: false, outcome: 'unresolved', scannedTeams: [] },
  { managed: true, outcome: 'enqueued', scannedTeams: [['team-a']] },
])(
  'searches team logs for a Claude Stop hook only when the team is managed=$managed',
  async ({ managed, outcome, scannedTeams }) => {
    const teamsBasePath = path.join(makeTempRoot(), 'teams');
    const teamName = 'team-a';
    const sessionId = 'claude-bob-session';
    const listAttributedMemberFiles = vi
      .spyOn(TeamMemberLogsFinder.prototype, 'listAttributedMemberFiles')
      .mockResolvedValue([
        { memberName: 'bob', sessionId, filePath: `/projects/${sessionId}.jsonl`, mtimeMs: 1 },
      ]);
    const isManagedByThisProfile = vi.fn(async () => managed);
    const feature = createMemberWorkSyncFeature({
      isManagedByThisProfile,
      lifecycleIdentity: createTestWorkSyncIdentity(),
      teamsBasePath,
      startBackground: false,
      configReader: {
        listTeams: vi.fn(async () => [{ teamName, displayName: teamName }]),
        getConfig: vi.fn(async () => ({ name: teamName, members: [{ name: 'bob' }] })),
      } as never,
      taskReader: { getTasks: vi.fn(async () => []) } as never,
      kanbanManager: {
        getState: vi.fn(async () => ({ teamName, reviewers: [], tasks: {} })),
      } as never,
      membersMetaStore: { getMembers: vi.fn(async () => []) } as never,
    });
    try {
      await feature.buildRuntimeTurnSettledHookSettings({ provider: 'claude' });
      const spoolPaths = new RuntimeTurnSettledSpoolPaths(teamsBasePath);
      const eventFileName = '20260505T120000000Z-test.claude.json';
      await fs.promises.writeFile(
        path.join(spoolPaths.getIncomingDir(), eventFileName),
        JSON.stringify({ hook_event_name: 'Stop', session_id: sessionId }),
        'utf8'
      );

      await feature.drainRuntimeTurnSettledEvents();

      expect(isManagedByThisProfile).toHaveBeenCalledWith(teamName);
      expect(listAttributedMemberFiles.mock.calls).toEqual(scannedTeams);
      const processedMeta = JSON.parse(
        await fs.promises.readFile(
          path.join(spoolPaths.getProcessedDir(), `${eventFileName}.meta.json`),
          'utf8'
        )
      ) as { outcome?: string };
      expect(processedMeta.outcome).toBe(outcome);
    } finally {
      listAttributedMemberFiles.mockRestore();
      await feature.dispose();
    }
  }
);
