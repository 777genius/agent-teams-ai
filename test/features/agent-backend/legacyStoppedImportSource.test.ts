// @vitest-environment node
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import fs, {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  exportStoppedTeam,
  FileStoppedSnapshotResolver,
  FileStoppedTeamImport,
  validateStoppedSnapshot,
} from '@agent-teams/legacy-agent-host/stopped-team-import';
import { createFilesystemTeamOwner } from '@agent-teams/legacy-agent-host/team/filesystem';
import Database from 'better-sqlite3-node';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { captureLegacyStoppedSource } from '../../../src/features/agent-backend/main/infrastructure/stopped-import/captureLegacyStoppedSource';
import {
  createLegacyStoppedTeamSource,
  LegacyStoppedImportHold,
} from '../../../src/features/agent-backend/main/infrastructure/stopped-import/createLegacyStoppedTeamSource';
import {
  readLegacyStoppedNativeCustody,
  readLegacyStoppedSourceBoundary,
} from '../../../src/features/agent-backend/main/infrastructure/stopped-import/legacyStoppedSourceDiagnostic';
import { prepareStoppedLegacyImport } from '../../../src/features/agent-backend/main/infrastructure/stopped-import/prepareStoppedLegacyImport';
import { ApplicationCommandRunner } from '../../../src/features/application-command-ledger';
import { InternalStorageBackendSelector } from '../../../src/features/internal-storage/main/composition/InternalStorageBackendSelector';
import { InternalStorageWorkerCore } from '../../../src/features/internal-storage/main/infrastructure/worker/InternalStorageWorkerCore';
import { MemberWorkSyncReconciler } from '../../../src/features/member-work-sync/core/application/MemberWorkSyncReconciler';
import { MemberWorkSyncTeamOperationGate } from '../../../src/features/member-work-sync/core/application/MemberWorkSyncTeamOperationGate';
import { createMemberWorkSyncFeature } from '../../../src/features/member-work-sync/main/composition/createMemberWorkSyncFeature';
import { captureLegacySourceReadFence } from '../../../src/features/member-work-sync/main/composition/legacySourceWorkSyncAdmission';
import { BackendSelectingMemberWorkSyncStore } from '../../../src/features/member-work-sync/main/infrastructure/BackendSelectingMemberWorkSyncStore';
import { HmacMemberWorkSyncReportTokenAdapter } from '../../../src/features/member-work-sync/main/infrastructure/HmacMemberWorkSyncReportTokenAdapter';
import {
  buildPendingReportIntentId,
  JsonMemberWorkSyncStore,
} from '../../../src/features/member-work-sync/main/infrastructure/JsonMemberWorkSyncStore';
import { MemberWorkSyncSqliteImporter } from '../../../src/features/member-work-sync/main/infrastructure/MemberWorkSyncSqliteImporter';
import { MemberWorkSyncStorePaths } from '../../../src/features/member-work-sync/main/infrastructure/MemberWorkSyncStorePaths';
import { SqliteMemberWorkSyncStore } from '../../../src/features/member-work-sync/main/infrastructure/SqliteMemberWorkSyncStore';
import { TaskBoardCommandFacade } from '../../../src/features/task-board-commands';
import { createDesktopAutomaticWorkSyncAdmission } from '../../../src/main/composition/createDesktopStoppedImportContext';
import { createLegacySourceWriteAdmissionPolicy } from '../../../src/main/composition/legacySourceWriteAdmission';
import { ServiceContextRegistry } from '../../../src/main/services/infrastructure/ServiceContextRegistry';
import { isLegacySavedTeamProductRecords } from '../../../src/main/services/team/LegacySavedTeamNativeIdentity';
import {
  captureLegacyNativeStop,
  readLegacyNativeStopRelease,
} from '../../../src/main/services/team/provisioning/LegacyNativeStopRelease';
import {
  type LegacyEmptyWorkSyncFailureStage,
  readLegacyEmptyWorkSyncCensus,
  readLegacyEmptyWorkSyncFailureStage,
} from '../../../src/main/services/team/provisioning/LegacyNativeStopWorkSyncCensus';
import { TeamBackupService } from '../../../src/main/services/team/TeamBackupService';
import { TeamConfigReader } from '../../../src/main/services/team/TeamConfigReader';
import { TeamDataService } from '../../../src/main/services/team/TeamDataService';
import { TeamKanbanManager } from '../../../src/main/services/team/TeamKanbanManager';
import { TeamLaunchStateStore } from '../../../src/main/services/team/TeamLaunchStateStore';
import { TeamMembersMetaStore } from '../../../src/main/services/team/TeamMembersMetaStore';
import { TeamMetaStore } from '../../../src/main/services/team/TeamMetaStore';
import { TeamProvisioningService } from '../../../src/main/services/team/TeamProvisioningService';
import { TeamTaskReader } from '../../../src/main/services/team/TeamTaskReader';
import {
  recordOwnedUnixProcessGroup,
  recordVerifiedCliProcessRelease,
} from '../../../src/main/utils/cliProcessCustody';
import { InProcessGateway } from '../internal-storage/helpers/InProcessGateway';

import type { StoppedImportPrepareObservation } from '../../../src/features/agent-backend/main/infrastructure/stopped-import/createStoppedImportDiagnostic';
import type {
  ApplicationCommandLedgerRecord,
  ApplicationCommandLedgerStore,
} from '../../../src/features/application-command-ledger';
import type { ServiceContext } from '../../../src/main/services/infrastructure/ServiceContext';
import type { ChildProcess } from 'node:child_process';

const paths = vi.hoisted(() => ({ root: '/TEST-unconfigured-stopped-import' }));
const workSyncCensus = vi.hoisted(() => ({ fail: undefined as (() => never) | undefined }));
vi.mock(
  '../../../src/main/services/team/provisioning/LegacyNativeStopWorkSyncCensus',
  async (importOriginal) => {
    const original =
      await importOriginal<
        typeof import('../../../src/main/services/team/provisioning/LegacyNativeStopWorkSyncCensus')
      >();
    return {
      ...original,
      readLegacyEmptyWorkSyncCensus: (
        ...args: Parameters<typeof original.readLegacyEmptyWorkSyncCensus>
      ) =>
        workSyncCensus.fail
          ? workSyncCensus.fail()
          : original.readLegacyEmptyWorkSyncCensus(...args),
    };
  }
);
vi.mock('@main/utils/pathDecoder', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../src/main/utils/pathDecoder')>()),
  getClaudeBasePath: () => join(paths.root, 'claude'),
  getTeamsBasePath: () => join(paths.root, 'claude/teams'),
  getTasksBasePath: () => join(paths.root, 'claude/tasks'),
  getAppDataPath: () => join(paths.root, 'app'),
  getBackupsBasePath: () => join(paths.root, 'app/backups'),
}));
// Constructor's automatic stale credential cleanup is outside this read-only fixture.
vi.mock(
  '../../../src/main/services/team/provisioning/TeamProvisioningAnthropicApiKeyHelperCleanup',
  () => ({
    createStaleAnthropicTeamApiKeyHelperCleanupRetryOwner: () => ({
      start() {},
      stop() {},
      getPendingTeamNames: () => [],
      hasPendingCleanup: () => false,
    }),
  })
);
class FixtureProvisioning extends TeamProvisioningService {
  markPending(team: string) {
    this.provisioningRunByTeam.set(team, 'TEST-pending');
  }
  releasePending(team: string) { this.provisioningRunByTeam.delete(team); }
  duringTeamOperation<T>(team: string, operation: () => Promise<T>): Promise<T> {
    return this.withTeamLock(team, operation);
  }
}
const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});
function fixture() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'TEST-legacy-stopped-source-')));
  roots.push(root);
  paths.root = root;
  const teamName = 'test-source';
  const selectedRoots = [
    { category: 'team' as const, path: join(root, 'claude/teams', teamName) },
    { category: 'tasks' as const, path: join(root, 'claude/tasks', teamName) },
    { category: 'attachments' as const, path: join(root, 'app/attachments', teamName) },
    { category: 'task-attachments' as const, path: join(root, 'app/task-attachments', teamName) },
    { category: 'history' as const, path: join(root, 'history') },
    { category: 'evidence' as const, path: join(root, 'evidence') },
  ];
  for (const item of selectedRoots) mkdirSync(item.path, { recursive: true });
  const team = selectedRoots[0]!.path;
  writeFileSync(
    join(team, 'config.json'),
    JSON.stringify({ name: teamName, members: [{ name: 'team-lead', agentType: 'team-lead' }] })
  );
  writeFileSync(
    join(team, 'team.meta.json'),
    JSON.stringify({
      version: 1,
      cwd: '/TEST/workspace',
      skipPermissions: false,
      providerId: 'codex',
      fastMode: 'off',
      createdAt: 1,
    })
  );
  writeFileSync(
    join(team, 'members.meta.json'),
    JSON.stringify({
      version: 1,
      members: [{ name: 'team-lead', agentType: 'team-lead', model: 'TEST-model' }],
    })
  );
  const provisioning = new FixtureProvisioning(),
    data = new TeamDataService(),
    backup = new TeamBackupService();
  const records: ApplicationCommandLedgerRecord[] = [];
  const never = async (): Promise<never> => {
    throw new Error('TEST-query-must-not-write');
  };
  const ledger: ApplicationCommandLedgerStore = {
    begin: never,
    markCompleted: never,
    markFailed: never,
    getByCommandId: async () => null,
    getByIdempotencyKey: async () => null,
    listByScope: async () => records as never,
  };
  data.setTaskBoardCommandFacade(
    new TaskBoardCommandFacade(
      new ApplicationCommandRunner({
        ledger,
        hasher: { hashJson: () => '', hashString: () => '' },
      }),
      { isDurableStorageAvailable: async () => true }
    )
  );
  let current = true;
  const source = createLegacyStoppedTeamSource(
    {
      sourceOwnerId: 'TEST-legacy-owner',
      sourceId: 'TEST-source-identity',
      contextId: 'TEST-context',
      teamName,
      roots: selectedRoots,
      isCurrent: () => current,
    },
    { backup, data, provisioning, launch: new TeamLaunchStateStore() }
  );
  return {
    root,
    teamName,
    team,
    source,
    provisioning,
    data,
    records,
    owners: { backup, data, provisioning, launch: new TeamLaunchStateStore() },
    revoke: () => {
      current = false;
    },
  };
}

function workSyncInputSnapshot(directory: string, prefix = ''): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap(entry =>
    entry.isDirectory()
      ? workSyncInputSnapshot(join(directory, entry.name), `${prefix}${entry.name}/`)
      : [`${prefix}${entry.name}:${createHash('sha256').update(readFileSync(join(directory, entry.name))).digest('hex')}`]
  ).sort();
}
async function automaticWorkSyncFixture(selectedHost = true) {
  const f = fixture();
  const member = { name: 'alice', agentType: 'teammate', providerId: 'codex', model: 'TEST-model' };
  for (const file of ['config.json', 'members.meta.json']) {
    const value = JSON.parse(readFileSync(join(f.team, file), 'utf8'));
    value.members.push(member);
    writeFileSync(join(f.team, file), JSON.stringify(value));
  }
  await f.owners.backup.initialize();
  const context = (id: string) => ({
    id, type: id === 'local' ? 'local' : 'ssh', startFileWatcher() {}, stopFileWatcher() {},
    retireDetailReads() {}, dispose() {},
  }) as unknown as ServiceContext;
  const registry = new ServiceContextRegistry(), local = context('local');
  registry.registerContext(local);
  registry.registerContext(context('ssh:TEST'));
  let backup: object | null = f.owners.backup, provisioning = f.provisioning, host = selectedHost;
  const allow = createDesktopAutomaticWorkSyncAdmission(local, () => [backup, provisioning, registry, host]);
  const feature = createMemberWorkSyncFeature({
    allowAutomaticEvent: allow,
    teamsBasePath: join(f.root, 'claude/teams'),
    lifecycleIdentity: f.owners.backup.workSyncIdentity,
    sourceWriteAdmission: createLegacySourceWriteAdmissionPolicy({
      teamsRoot: join(f.root, 'claude/teams'), selectedHost,
      isCurrentOwner: () => backup === f.owners.backup,
      withIdentityFence: (team, operation) => f.owners.backup.withTeamIdentityFence(team, operation),
    }),
    startBackground: false, queueQuietWindowMs: 0,
    configReader: new TeamConfigReader(), taskReader: new TeamTaskReader(),
    kanbanManager: new TeamKanbanManager(), membersMetaStore: new TeamMembersMetaStore(),
    isManagedByThisProfile: team => f.provisioning.isTeamManagedByThisProfile(team),
    isTeamActive: team => f.provisioning.isTeamAlive(team),
    isMemberActive: ({ teamName }) => f.provisioning.isTeamAlive(teamName),
  });
  f.data.setConfigurationIdentityFence((team, operation) => f.owners.backup.withTeamIdentityFence(team, operation));
  f.data.setConfigurationGate((team, operation) => f.provisioning.runLiveRosterMutation(team, operation));
  const notify = () => feature.noteTeamChange({ type: 'config', teamName: f.teamName, detail: 'config.json' });
  return {
    ...f, registry, local, allow, feature, notify,
    async drain() {
      const fence = feature.captureNativeStopFence(f.teamName);
      try { await fence.drain(); } finally { fence.release(); }
    },
    expectConfigEventDrained() {
      // A team-wide config event includes both team-lead and alice once each.
      expect(feature.getQueueDiagnostics()).toMatchObject({
        enqueued: 2, reconciled: 2, coalesced: 0, dropped: 0, failed: 0, queued: 0, running: 0,
      });
      const storePaths = new MemberWorkSyncStorePaths(join(f.root, 'claude/teams'));
      for (const memberName of ['alice', 'team-lead']) {
        const queueEvents = readFileSync(storePaths.getMemberJournalPath(f.teamName, memberName), 'utf8')
          .trim().split('\n')
          .map(line => JSON.parse(line) as Record<string, unknown>)
          .filter(event => event.source === 'event_queue');
        expect(queueEvents).toEqual([
          expect.objectContaining({
            teamName: f.teamName, memberName, event: 'queue_enqueued', reason: 'config_changed',
          }),
          expect.objectContaining({
            teamName: f.teamName, memberName, event: 'queue_reconciled', triggerReasons: ['config_changed'],
          }),
        ]);
      }
    },
    replace(kind: 'backup' | 'provisioning' | 'context' | 'root-path' | 'host-mode') {
      if (kind === 'backup') { backup = {}; return () => { backup = f.owners.backup; }; }
      if (kind === 'provisioning') { provisioning = new FixtureProvisioning(); return () => { provisioning = f.provisioning; }; }
      if (kind === 'context') { registry.replaceContext('local', context('local')); return () => registry.replaceContext('local', local); }
      if (kind === 'host-mode') { host = false; return () => { host = selectedHost; }; }
      paths.root = join(f.root, 'TEST-replaced-root');
      return () => { paths.root = f.root; };
    },
    async dispose() {
      paths.root = f.root;
      await feature.dispose();
      f.owners.backup.dispose();
      registry.dispose();
    },
  };
}

async function savedProjectFamilyFixture() {
  const f = fixture();
  rmSync(f.team, { recursive: true });
  rmSync(join(f.root, 'claude/tasks', f.teamName), { recursive: true });
  const projects = ['a', 'b'].map((suffix) => ({
    teamName: `${f.teamName}-${suffix}`,
    workContextId: `TEST-work-context-${suffix}`,
    projectPath: join(f.root, `project-${suffix}`),
    subject: `TEST-project-${suffix}-task`,
  }));
  for (const project of projects) mkdirSync(project.projectPath);
  for (const [teamName, projectPath, projectContextMode] of [
    [f.teamName, projects[0]!.projectPath, 'per_project'],
    ...projects.map((project) => [project.teamName, project.projectPath, 'shared'] as const),
  ] as const) {
    await f.data.createTeamConfig({
      teamName,
      cwd: projectPath,
      projectContextMode,
      providerId: 'anthropic',
      model: 'TEST-family-model',
      members: [{ name: 'alice', role: 'TEST saved member' }],
    });
  }
  const unchanged = new Map<string, string>();
  for (const project of projects) {
    const taskRoot = join(f.root, 'claude/tasks', project.teamName);
    mkdirSync(taskRoot, { recursive: true });
    const path = join(taskRoot, '1.json');
    const contents = JSON.stringify({
      id: '1',
      subject: project.subject,
      description: 'TEST original project task',
      status: 'pending',
      owner: 'alice',
      projectPath: project.projectPath,
      createdAt: '2026-12-10T00:00:00.000Z',
    });
    writeFileSync(path, contents);
    unchanged.set(path, contents);
  }
  writeFileSync(
    join(f.team, 'project-contexts.json'),
    JSON.stringify({
      version: 1,
      logicalTeamName: f.teamName,
      contexts: projects.map((project) => ({
        id: project.workContextId,
        projectKey: project.projectPath,
        projectPath: project.projectPath,
        executionTeamName: project.teamName,
        state: 'ready',
      })),
    })
  );
  for (const teamName of [f.teamName, ...projects.map((project) => project.teamName)]) {
    const team = join(f.root, 'claude/teams', teamName);
    expect(existsSync(join(team, 'config.json'))).toBe(false);
    for (const name of ['team.meta.json', 'members.meta.json']) {
      const path = join(team, name);
      unchanged.set(path, readFileSync(path, 'utf8'));
    }
  }
  const source = captureLegacyStoppedSource(f.teamName, 'TEST-context', () => true);
  const family = {
    entries: projects.map((project) => ({
      source: captureLegacyStoppedSource(project.teamName, 'TEST-context', () => true),
      workContextId: project.workContextId,
      projectPath: project.projectPath,
    })),
    isCurrent: () => true,
  };
  const target = {
    root: join(f.root, 'TEST-family-target'),
    ownerId: 'TEST-host',
    profileId: 'TEST-profile',
    principalId: 'TEST-human',
    contextIds: ['TEST-context'],
    assertCurrent() {},
  };
  mkdirSync(target.root);
  return {
    ...f,
    projects,
    unchanged,
    options: { source, owners: f.owners, target, destinationTeamName: f.teamName, family },
  };
}

function writeEmptyCaughtUpWorkSync(f: ReturnType<typeof fixture>) {
  const timestamp = '2026-11-22T23:43:35.240Z';
  const incarnation = 'TEST-original-work-sync';
  const member = { teamName: f.teamName, memberName: 'team-lead' };
  const fingerprint = 'TEST-empty-agenda';
  const status = {
    ...member,
    state: 'caught_up',
    providerId: 'anthropic',
    evaluatedAt: timestamp,
    diagnostics: ['agenda_empty'],
    agenda: { ...member, generatedAt: timestamp, fingerprint, items: [], diagnostics: [] },
    statusRevision: { incarnation, lineageId: 'TEST-lineage', sequence: 1, nonce: 'TEST-nonce' },
    shadow: {
      reconciledBy: 'queue',
      wouldNudge: false,
      fingerprintChanged: false,
      triggerReasons: ['startup_scan'],
    },
  };
  const root = join(f.team, '.member-work-sync');
  mkdirSync(root, { recursive: true });
  writeFileSync(
    join(root, 'report-token-secret.json'),
    JSON.stringify({
      schemaVersion: 2,
      teamName: f.teamName,
      incarnation,
      secret: 'TEST-source-secret'.padEnd(43, 'x'),
    })
  );
  writeFileSync(
    join(root, 'sqlite-fallback-replica.json'),
    JSON.stringify({
      schemaVersion: 1,
      state: 'clean',
      incarnation,
      updatedAt: timestamp,
      snapshot: {
        statuses: [status],
        reportIntents: [],
        outboxItems: [],
        filesToArchive: [],
        metricEvents: [
          {
            ...member,
            id: 'TEST-empty-metric',
            kind: 'status_evaluated',
            state: 'caught_up',
            agendaFingerprint: fingerprint,
            recordedAt: timestamp,
            actionableCount: 0,
          },
        ],
      },
    })
  );
  const journalPath = 'members/team-lead/.member-work-sync/journal.jsonl';
  const journal =
    [
      { event: 'reconcile_started', triggerReasons: ['startup_scan'] },
      {
        event: 'agenda_loaded',
        agendaFingerprint: fingerprint,
        actionableCount: 0,
        diagnostics: [],
      },
      {
        event: 'decision_made',
        agendaFingerprint: fingerprint,
        state: 'caught_up',
        actionableCount: 0,
        diagnostics: ['agenda_empty'],
      },
    ]
      .map((row) =>
        JSON.stringify({ ...member, schemaVersion: 1, timestamp, source: 'reconciler', ...row })
      )
      .join('\n') + '\n';
  mkdirSync(join(f.team, 'members/team-lead/.member-work-sync'), { recursive: true });
  writeFileSync(join(f.team, journalPath), journal);
  return { incarnation, journalPath, journal };
}

function seedEmptyWorkSyncReplica(f: ReturnType<typeof fixture>) {
  const directory = join(f.team, '.member-work-sync');
  const path = join(directory, 'sqlite-fallback-replica.json');
  const value = {
    schemaVersion: 1, state: 'clean', updatedAt: '2026-12-12T00:00:00.000Z',
    snapshot: { statuses: [], reportIntents: [], outboxItems: [], metricEvents: [], filesToArchive: [] },
  };
  mkdirSync(directory);
  writeFileSync(path, JSON.stringify(value));
  return { directory, path, value };
}

async function expectEmptyWorkSyncHold(
  f: ReturnType<typeof fixture>, emptyWorkSyncStage?: LegacyEmptyWorkSyncFailureStage
) {
  const error = await f.source.fenced(() => f.source.describe()).catch((caught: unknown) => caught);
  expect(error).toMatchObject({ reason: 'native-custody-unverified' });
  expect(readLegacyStoppedNativeCustody(error)).toEqual({
    launchAbsent: true, nativeIdentityEmpty: true, originalReleasePresent: false,
    firstBlockingArtifact: 'work-sync',
    ...(emptyWorkSyncStage === undefined ? {} : { emptyWorkSyncStage }),
  });
}

function inboxOnlyCrossTeamRow(fromTeam: string) {
  return { messageId: 'TEST-original-message', fromTeam, fromMember: 'team-lead',
    toTeam: 'test-recipient', toMember: 'team-lead', conversationId: 'TEST-original-conversation',
    text: 'TEST delivered ordinary message', chainDepth: 0,
    timestamp: '2026-12-13T00:00:00.000Z', runtimeDeliveryRequired: false };
}

describe('actual legacy source owners and existing fences', () => {
  it('archives explicit inbox-only CrossTeam history unchanged while retaining ambiguous and required delivery HOLD', async () => {
    const f = fixture(), file = join(f.team, 'sent-cross-team.json'), row = inboxOnlyCrossTeamRow(f.teamName);
    const contents = JSON.stringify([row], null, 2);
    writeFileSync(file, contents);
    const snapshot = await exportStoppedTeam(f.source);
    const archived = snapshot.files.find(entry => entry.category === 'team' && entry.path === 'sent-cross-team.json');
    expect(archived?.disposition).toBe('archive');
    expect(Buffer.from(archived!.base64!, 'base64').toString('utf8')).toBe(contents);
    expect(readFileSync(file, 'utf8')).toBe(contents);
    const legacy: Record<string, unknown> = { ...row };
    delete legacy.runtimeDeliveryRequired;
    for (const rows of [[legacy], [{ ...row, runtimeDeliveryRequired: true }],
      [{ ...row, runtimeDeliveryRequired: true, runtimeDeliveryAcceptedAt: row.timestamp }],
      [{ ...row, runtimeDeliveryAcceptedAt: row.timestamp }], [{ ...row, runtimeDeliveryRequired: 'false' }],
      [{ ...row, fromTeam: 'foreign-team' }], [{ ...row, authorityFingerprint: 'a'.repeat(64) }],
      [{ ...row, unknownDebt: true }], [{ runtimeDeliveryRequired: false }], [row, legacy]]) {
      const before = JSON.stringify(rows);
      writeFileSync(file, before);
      await expect(f.source.fenced(() => f.source.describe())).rejects.toMatchObject({ reason: 'delivery-unknown' });
      await expect(exportStoppedTeam(f.source)).rejects.toMatchObject({ code: 'hold' });
      expect(readFileSync(file, 'utf8')).toBe(before);
    }
  });

  it('retains source revalidation when inbox history becomes runtime-required during the original export', async () => {
    const f = fixture(), file = join(f.team, 'sent-cross-team.json'), row = inboxOnlyCrossTeamRow(f.teamName);
    writeFileSync(file, JSON.stringify([row]));
    const original = f.source.describe.bind(f.source);
    let changed = false;
    const describe = vi.spyOn(f.source, 'describe').mockImplementation(async () => {
      const header = await original();
      if (!changed) {
        changed = true;
        writeFileSync(file, JSON.stringify([{ ...row, runtimeDeliveryRequired: true }]));
      }
      return header;
    });
    try {
      await expect(exportStoppedTeam(f.source)).rejects.toMatchObject({ code: 'hold' });
      expect(describe).toHaveBeenCalledTimes(2);
      expect(changed).toBe(true);
      expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual([{ ...row, runtimeDeliveryRequired: true }]);
    } finally { describe.mockRestore(); }
  });

  it('preserves never-launched source admission after an ordinary empty WorkSync metrics read', async () => {
    const untouched = fixture();
    expect(existsSync(join(untouched.team, '.member-work-sync'))).toBe(false);
    const before = await untouched.source.fenced(() => untouched.source.describe());
    expect(before.obligations.custody).toBe('released');

    const observed = fixture();
    const originalConfig = readFileSync(join(observed.team, 'config.json'), 'utf8');
    const originalNames = readdirSync(observed.team).sort();
    const storePaths = new MemberWorkSyncStorePaths(join(observed.root, 'claude/teams'));
    const store = new JsonMemberWorkSyncStore(storePaths);
    expect(existsSync(storePaths.getTeamDir(observed.teamName))).toBe(false);
    const metrics = await store.readTeamMetrics(observed.teamName);
    expect(metrics).toMatchObject({
      teamName: observed.teamName, memberCount: 0, actionableItemCount: 0,
      wouldNudgeCount: 0, fingerprintChangeCount: 0, recentEvents: [],
    });
    expect(readdirSync(observed.team).sort()).toEqual(originalNames);
    expect(existsSync(storePaths.getTeamDir(observed.teamName))).toBe(false);
    expect(readFileSync(join(observed.team, 'config.json'), 'utf8')).toBe(originalConfig);

    const after = await observed.source.fenced(() => observed.source.describe());
    expect(after).toMatchObject({
      sourceTeamName: before.sourceTeamName,
      obligations: before.obligations,
    });
  });

  it('preserves never-launched source export after an ordinary SQLite WorkSync metrics read', async () => {
    const f = fixture();
    const original = await exportStoppedTeam(f.source);
    const runtime = f.provisioning.readStoppedTeamImportRuntimeFacts(f.teamName);
    const storePaths = new MemberWorkSyncStorePaths(join(f.root, 'claude/teams'));
    const core = new InternalStorageWorkerCore({
      databasePath: join(f.root, 'app/storage/app.db'),
      createDatabase: (file) => new Database(file),
    });
    try {
      const gateway = new InProcessGateway(core);
      const selector = new InternalStorageBackendSelector(() => gateway.ping());
      const jsonStore = new JsonMemberWorkSyncStore(storePaths);
      const sqliteStore = new SqliteMemberWorkSyncStore({
        gateway,
        importer: new MemberWorkSyncSqliteImporter({ gateway, jsonStore }),
        buildReportIntentId: buildPendingReportIntentId,
      });
      const store = new BackendSelectingMemberWorkSyncStore(selector, sqliteStore, jsonStore, {
        gateway,
        paths: storePaths,
        fallbackRequiresReplica: false,
      });
      expect(existsSync(storePaths.getTeamDir(f.teamName))).toBe(false);
      expect(await store.readTeamMetrics(f.teamName)).toMatchObject({
        teamName: f.teamName,
        memberCount: 0,
        actionableItemCount: 0,
        wouldNudgeCount: 0,
        fingerprintChangeCount: 0,
        recentEvents: [],
      });
      expect(selector.getBackendKind()).toBe('sqlite');
      expect(await gateway.readPrimaryIncarnation(f.teamName)).toBeNull();
      expect(await gateway.listTeamSnapshot(f.teamName)).toEqual({
        statuses: [],
        reportIntents: [],
        outboxItems: [],
        metricEvents: [],
      });
      expect(readdirSync(storePaths.getTeamDir(f.teamName))).toEqual([
        'sqlite-fallback-replica.json',
      ]);
      const replicaPath = storePaths.getSqliteFallbackReplicaPath(f.teamName);
      const replicaBytes = readFileSync(replicaPath);
      const replica: unknown = JSON.parse(replicaBytes.toString('utf8'));
      expect(replica).toEqual({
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
      await expect(f.source.fenced(() => f.source.describe())).resolves.toMatchObject({
        obligations: original.header.obligations,
      });
      const exported = await exportStoppedTeam(f.source);
      expect(exported.files.filter((file) => file.disposition !== 'excluded')).toEqual(
        original.files.filter((file) => file.disposition !== 'excluded')
      );
      expect(
        exported.files.find((file) => file.path === '.member-work-sync/sqlite-fallback-replica.json')
      ).toEqual({
        category: 'team',
        path: '.member-work-sync/sqlite-fallback-replica.json',
        size: replicaBytes.length,
        disposition: 'excluded',
      });
      expect(readFileSync(replicaPath)).toEqual(replicaBytes);
      expect(f.provisioning.readStoppedTeamImportRuntimeFacts(f.teamName)).toEqual(runtime);
      expect(f.provisioning.isTeamAlive(f.teamName)).toBe(false);
    } finally {
      core.close();
    }
  });

  it('keeps malformed, bound, dirty and nonempty WorkSync replicas held', async () => {
    const f = fixture(), replica = seedEmptyWorkSyncReplica(f);
    for (const value of [
      null, '{', ' '.repeat(1024 * 1024 + 1),
      { ...replica.value, schemaVersion: 2 },
      { ...replica.value, state: 'dirty' },
      { ...replica.value, updatedAt: 'invalid' },
      { ...replica.value, incarnation: 'TEST-owned-incarnation' },
      { ...replica.value, candidate: {} },
      { ...replica.value, reportToken: 'TEST-owned-token' },
      { ...replica.value, snapshot: { ...replica.value.snapshot, unknown: [] } },
      ...Object.keys(replica.value.snapshot).map((key) => ({
        ...replica.value, snapshot: { ...replica.value.snapshot, [key]: [{}] },
      })),
    ]) {
      writeFileSync(replica.path, typeof value === 'string' ? value : JSON.stringify(value));
      await expectEmptyWorkSyncHold(f,
        typeof value === 'string' && value.length > 1024 * 1024 ? 'replica-read' : 'replica-record');
    }
  });

  it('keeps foreign WorkSync entries, nested journals and physical aliases held', async () => {
    for (const kind of ['extra-file', 'empty-root', 'wrong-name', 'root-file', 'prefix', 'nested', 'hard-link', 'directory-link', 'member-link'] as const) {
      const f = fixture(), replica = seedEmptyWorkSyncReplica(f);
      if (kind === 'extra-file') writeFileSync(join(replica.directory, 'report-token-secret.json'), '{}');
      if (kind === 'empty-root') rmSync(replica.path);
      if (kind === 'wrong-name') renameSync(replica.path, join(replica.directory, 'TEST-other-replica'));
      if (kind === 'root-file') {
        rmSync(replica.directory, { recursive: true });
        writeFileSync(replica.directory, '{}');
      }
      if (kind === 'prefix') renameSync(replica.directory, `${replica.directory}-other`);
      if (kind === 'nested') mkdirSync(join(f.team, 'members/team-lead/.member-work-sync-extra'), { recursive: true });
      if (kind === 'hard-link') fs.linkSync(replica.path, join(f.root, 'TEST-other-link'));
      if (kind === 'directory-link') {
        const retained = join(f.root, 'TEST-retained-replica');
        renameSync(replica.directory, retained);
        fs.symlinkSync(retained, replica.directory, 'junction');
      }
      if (kind === 'member-link') {
        mkdirSync(join(f.team, 'members'));
        fs.symlinkSync(replica.directory, join(f.team, 'members/team-lead'), 'junction');
      }
      await expectEmptyWorkSyncHold(f, {
        'extra-file': 'work-sync-root-excess', 'empty-root': 'work-sync-root-empty',
        'wrong-name': 'work-sync-root-name', 'root-file': 'work-sync-root-directory',
        prefix: undefined, nested: 'member-tree', 'hard-link': 'replica-read',
        'directory-link': 'work-sync-root-directory', 'member-link': 'member-tree',
      }[kind] as LegacyEmptyWorkSyncFailureStage | undefined);
    }
    const f = fixture();
    seedEmptyWorkSyncReplica(f);
    expect(() => readLegacyEmptyWorkSyncCensus(`${f.team}/.`)).toThrow();
  });

  it.each(['team-path', 'work-sync-root-lstat', 'work-sync-root-canonical', 'work-sync-root-readdir'] as const)(
    'records a frozen original %s census error without replacing it and leaves reuse unclassified',
    (stage) => {
      const f = fixture();
      seedEmptyWorkSyncReplica(f);
      const original = Object.freeze(new Error('TEST-private-original'));
      const ownKeys = Reflect.ownKeys(original), originalRealpath = fs.realpathSync;
      const realpath = vi.spyOn(fs, 'realpathSync'), stat = vi.spyOn(fs, 'lstatSync'),
        entries = vi.spyOn(fs, 'readdirSync');
      const fail = () => { throw original; };
      const capture = () => {
        if (stage === 'team-path') realpath.mockImplementationOnce(fail);
        else if (stage === 'work-sync-root-lstat') stat.mockImplementationOnce(fail);
        else if (stage === 'work-sync-root-canonical')
          realpath.mockImplementationOnce(() => originalRealpath(f.team)).mockImplementationOnce(fail);
        else entries.mockImplementationOnce(fail);
        try { return readLegacyEmptyWorkSyncCensus(f.team); } catch (error) { return error; }
      };
      syncBuiltinESMExports();
      try {
        const first = capture();
        expect(first).toBe(original);
        expect(readLegacyEmptyWorkSyncFailureStage(first)).toBe(stage);
        expect(capture()).toBe(original);
        expect(readLegacyEmptyWorkSyncFailureStage(first)).toBeUndefined();
        expect(readLegacyEmptyWorkSyncFailureStage(new Error('TEST-private-original'))).toBeUndefined();
        expect(readLegacyEmptyWorkSyncFailureStage('TEST-private-original')).toBeUndefined();
        expect(Reflect.ownKeys(original)).toEqual(ownKeys);
        expect(original.message).toBe('TEST-private-original');
        expect(realpath).toHaveBeenCalledTimes(stage === 'team-path' || stage === 'work-sync-root-lstat' ? 2 : 4);
        expect(stat).toHaveBeenCalledTimes(stage === 'team-path' ? 0 : 2);
        expect(entries).toHaveBeenCalledTimes(stage === 'work-sync-root-readdir' ? 2 : 0);
      } finally {
        realpath.mockRestore(); stat.mockRestore(); entries.mockRestore();
        syncBuiltinESMExports();
      }
    }
  );

  it('refuses replacement of an empty WorkSync file during its original bounded read', async () => {
    const f = fixture(), replica = seedEmptyWorkSyncReplica(f), originalOpen = fs.openSync;
    const bytes = readFileSync(replica.path);
    let replaced = false;
    const open = vi.spyOn(fs, 'openSync').mockImplementation((...args: Parameters<typeof originalOpen>) => {
      const fd = originalOpen(...args);
      if (args[0] === replica.path && !replaced) {
        replaced = true;
        renameSync(replica.path, join(f.root, 'TEST-original-replica'));
        writeFileSync(replica.path, bytes);
      }
      return fd;
    });
    syncBuiltinESMExports();
    try {
      await expectEmptyWorkSyncHold(f, 'replica-read');
      expect(replaced).toBe(true);
      expect(readFileSync(replica.path)).toEqual(bytes);
    } finally {
      open.mockRestore();
      syncBuiltinESMExports();
    }
  });

  it('binds empty WorkSync content and physical ownership across the original export descriptions', async () => {
    for (const kind of ['content', 'file', 'directory'] as const) {
      const f = fixture(), replica = seedEmptyWorkSyncReplica(f);
      const original = f.source.describe.bind(f.source), revisions: string[] = [];
      const bytes = readFileSync(replica.path);
      const describe = vi.spyOn(f.source, 'describe').mockImplementation(async () => {
        const header = await original();
        revisions.push(header.sourceRevision);
        if (revisions.length === 1) {
          if (kind === 'content') {
            writeFileSync(replica.path, JSON.stringify({ ...replica.value, updatedAt: '2026-12-12T00:00:00.001Z' }));
          } else {
            renameSync(kind === 'file' ? replica.path : replica.directory, join(f.root, 'TEST-original-replica'));
            if (kind === 'directory') mkdirSync(replica.directory);
            writeFileSync(replica.path, bytes);
          }
        }
        return header;
      });
      try {
        await expect(exportStoppedTeam(f.source)).rejects.toMatchObject({ code: 'hold' });
        expect(describe).toHaveBeenCalledTimes(2);
        expect(revisions[1]).not.toBe(revisions[0]);
      } finally {
        describe.mockRestore();
      }
    }
  });

  it.each([false, true])('keeps real config-under-roster-lock automatic WorkSync scoped to Main ownership (Host=%s)', async (host) => {
    const f = await automaticWorkSyncFixture(host);
    let afterEdit: string[] = [];
    try {
      await f.data.runConfigurationOperation(f.teamName, async () => {
        expect(f.provisioning.readStoppedTeamImportStopFacts(f.teamName)).toEqual({ rosterMutation: 1 });
        expect(Object.values(f.provisioning.readStoppedTeamImportRuntimeFacts(f.teamName)).every(value => value === 0)).toBe(true);
        expect(Object.values(f.provisioning.readStoppedTeamImportLifecycleFacts(f.teamName)).every(value => value === 0)).toBe(true);
        expect(Object.values(f.provisioning.readStoppedTeamImportDeliveryFacts(f.teamName)).every(value => value === 0)).toBe(true);
        await f.data.updateConfig(f.teamName, { description: 'TEST ordinary saved history edit' });
        afterEdit = workSyncInputSnapshot(f.team);
        f.notify();
      });
      await f.drain();
      if (host) {
        expect(f.feature.getQueueDiagnostics()).toMatchObject({ enqueued: 0, reconciled: 0 });
        expect(workSyncInputSnapshot(f.team)).toEqual(afterEdit);
        await expect(f.source.fenced(() => f.source.describe())).resolves.toMatchObject({ sourceTeamName: f.teamName });
      } else {
        f.expectConfigEventDrained();
        expect(existsSync(join(f.team, '.member-work-sync/report-token-secret.json'))).toBe(true);
      }
    } finally { await f.dispose(); }
  });

  it('does not let a passive cross-team reply wait authorize config WorkSync without a native owner', async () => {
    const f = await automaticWorkSyncFixture();
    const originalRead = f.provisioning.readStoppedTeamImportRuntimeFacts.bind(f.provisioning);
    const read = vi.spyOn(f.provisioning, 'readStoppedTeamImportRuntimeFacts')
      .mockImplementation(teamName => ({ ...originalRead(teamName), crossTeamReplies: 1 }));
    const before = workSyncInputSnapshot(f.team);
    try {
      expect(f.allow(f.teamName)).toBe(false);
      f.notify();
      await f.drain();
      expect(f.feature.getQueueDiagnostics()).toMatchObject({ enqueued: 0, reconciled: 0 });
      expect(workSyncInputSnapshot(f.team)).toEqual(before);
      read.mockRestore();
      await expect(f.source.fenced(() => f.source.describe())).resolves.toMatchObject({ sourceTeamName: f.teamName });
    } finally {
      read.mockRestore();
      await f.dispose();
    }
  });

  it('retains the actual pending Main owner and drains its already captured router and queue after owner maps settle', async () => {
    const f = await automaticWorkSyncFixture();
    try {
      f.provisioning.markPending(f.teamName);
      expect(f.allow(f.teamName)).toBe(true);
      f.notify();
      f.provisioning.releasePending(f.teamName);
      expect(f.allow(f.teamName)).toBe(false);
      await f.drain();
      f.expectConfigEventDrained();
      expect(existsSync(join(f.team, '.member-work-sync/report-token-secret.json'))).toBe(true);
      const original = workSyncInputSnapshot(f.team);
      f.notify();
      await f.drain();
      expect(workSyncInputSnapshot(f.team)).toEqual(original);
    } finally { await f.dispose(); }
  });

  it('preserves the unclassified team-operation lock when ordinary runtime facts have settled', async () => {
    const f = await automaticWorkSyncFixture();
    try {
      await f.provisioning.duringTeamOperation(f.teamName, async () => {
        expect(f.provisioning.readStoppedTeamImportStopFacts(f.teamName)).toEqual({ rosterMutation: 0 });
        expect(f.provisioning.hasTeamOperationInProgress(f.teamName)).toBe(true);
        expect(f.allow(f.teamName)).toBe(true);
        f.notify();
      });
      await f.drain();
      f.expectConfigEventDrained();
    } finally { await f.dispose(); }
  });

  it('keeps the same registered local background owner across ordinary SSH navigation', async () => {
    const f = await automaticWorkSyncFixture();
    try {
      f.provisioning.markPending(f.teamName);
      expect(f.allow(f.teamName)).toBe(true);
      f.registry.switch('ssh:TEST');
      expect(f.allow(f.teamName)).toBe(true);
      f.notify();
      f.registry.switch('local');
      expect(f.allow(f.teamName)).toBe(true);
      f.provisioning.releasePending(f.teamName);
      await f.drain();
      f.expectConfigEventDrained();
    } finally { await f.dispose(); }
  });

  it.each(['backup', 'provisioning', 'context', 'root-path', 'host-mode'] as const)(
    'does not revive new automatic admission after observed %s replacement', async (kind) => {
      const f = await automaticWorkSyncFixture();
      let restore: (() => void) | undefined;
      try {
        f.provisioning.markPending(f.teamName);
        expect(f.allow(f.teamName)).toBe(true);
        restore = f.replace(kind);
        expect(f.allow(f.teamName)).toBe(false);
        restore(); restore = undefined;
        expect(f.allow(f.teamName)).toBe(false);
        const before = workSyncInputSnapshot(f.team);
        f.notify();
        await f.drain();
        expect(f.feature.getQueueDiagnostics()).toMatchObject({ enqueued: 0, reconciled: 0 });
        expect(workSyncInputSnapshot(f.team)).toEqual(before);
      } finally { restore?.(); await f.dispose(); }
    }
  );

  it('does not create automatic work when an actual owner fact read is unavailable or malformed', async () => {
    const f = await automaticWorkSyncFixture();
    const read = vi.spyOn(f.provisioning, 'readStoppedTeamImportRuntimeFacts');
    try {
      f.provisioning.markPending(f.teamName);
      read.mockReturnValueOnce({ provisioning: Number.NaN });
      f.notify();
      read.mockImplementationOnce(() => { throw new Error('TEST facts unavailable'); });
      f.notify();
      await f.drain();
      expect(f.feature.getQueueDiagnostics()).toMatchObject({ enqueued: 0, reconciled: 0 });
      expect(existsSync(join(f.team, '.member-work-sync'))).toBe(false);
    } finally { read.mockRestore(); await f.dispose(); }
  });

  it('keeps explicit refresh persistence and its existing import HOLD while ignoring later automatic events', async () => {
    const f = await automaticWorkSyncFixture();
    try {
      const stored = await f.feature.refreshStatus({ teamName: f.teamName, memberName: 'alice' });
      expect(stored.state).toBe('inactive');
      expect(stored.reportToken).toBeTruthy();
      const before = workSyncInputSnapshot(f.team);
      f.notify();
      await f.drain();
      expect(workSyncInputSnapshot(f.team)).toEqual(before);
      await expect(f.source.fenced(() => f.source.describe())).rejects.toMatchObject({
        reason: 'native-custody-unverified',
      });
      expect(workSyncInputSnapshot(f.team)).toEqual(before);
    } finally { await f.dispose(); }
  });

  it('keeps a fresh inactive diagnostic read importable and preserves stored WorkSync custody', async () => {
    const f = fixture();
    let feature: ReturnType<typeof createMemberWorkSyncFeature> | undefined;
    const issue = vi.spyOn(HmacMemberWorkSyncReportTokenAdapter.prototype, 'create');
    const reconcile = vi.spyOn(MemberWorkSyncReconciler.prototype, 'execute');
    const snapshot = (directory: string, prefix = ''): string[] =>
      readdirSync(directory, { withFileTypes: true }).flatMap(entry =>
        entry.isDirectory()
          ? snapshot(join(directory, entry.name), `${prefix}${entry.name}/`)
          : [`${prefix}${entry.name}:${createHash('sha256').update(readFileSync(join(directory, entry.name))).digest('hex')}`]
      ).sort();
    try {
      await f.owners.backup.initialize();
      feature = createMemberWorkSyncFeature({
        teamsBasePath: join(f.root, 'claude/teams'),
        lifecycleIdentity: f.owners.backup.workSyncIdentity,
        sourceWriteAdmission: createLegacySourceWriteAdmissionPolicy({
          teamsRoot: join(f.root, 'claude/teams'), selectedHost: true, isCurrentOwner: () => true,
          withIdentityFence: (team, operation) => f.owners.backup.withTeamIdentityFence(team, operation),
        }),
        startBackground: false,
        configReader: new TeamConfigReader(),
        taskReader: new TeamTaskReader(),
        kanbanManager: new TeamKanbanManager(),
        membersMetaStore: new TeamMembersMetaStore(),
        isManagedByThisProfile: team => f.provisioning.isTeamManagedByThisProfile(team),
        isTeamActive: team => f.provisioning.isTeamAlive(team),
        isMemberActive: ({ teamName }) => f.provisioning.isTeamAlive(teamName),
      });
      const request = { teamName: f.teamName, memberName: 'team-lead' };
      const before = snapshot(f.team);
      expect(before.some(file => file.includes('.member-work-sync'))).toBe(false);
      const original = await f.source.fenced(() => f.source.describe());
      expect(f.provisioning.isTeamAlive(f.teamName)).toBe(false);

      const observed = await feature.getStatus(request);
      expect(observed.state).toBe('inactive');
      expect(observed.reportToken).toBeUndefined();
      expect(issue).not.toHaveBeenCalled();
      expect(reconcile).not.toHaveBeenCalled();
      expect(feature.getQueueDiagnostics()).toMatchObject({ enqueued: 0, running: 0, reconciled: 0 });
      expect(snapshot(f.team)).toEqual(before);
      expect((await f.source.fenced(() => f.source.describe())).sourceRevision).toBe(original.sourceRevision);

      // Explicit reconciliation still owns persistence and token issuance, even while inactive.
      const stored = await feature.refreshStatus(request);
      expect(stored.state).toBe('inactive');
      expect(stored.reportToken).toBeTruthy();
      expect(issue).toHaveBeenCalledOnce();
      expect(reconcile).toHaveBeenCalledOnce();
      expect(existsSync(join(f.team, '.member-work-sync/report-token-secret.json'))).toBe(true);
      const persisted = snapshot(f.team);
      issue.mockClear(); reconcile.mockClear();
      expect(await feature.getStatus(request)).toEqual(stored);
      expect(issue).not.toHaveBeenCalled();
      expect(reconcile).not.toHaveBeenCalled();
      expect(snapshot(f.team)).toEqual(persisted);
      const held = await f.source.fenced(() => f.source.describe()).catch((error: unknown) => error);
      expect(held).toBeInstanceOf(LegacyStoppedImportHold);
      expect(readLegacyStoppedNativeCustody(held)).toEqual({
        launchAbsent: true, nativeIdentityEmpty: true, originalReleasePresent: false,
        firstBlockingArtifact: 'work-sync', emptyWorkSyncStage: 'work-sync-root-excess',
      });
      expect(f.provisioning.isTeamAlive(f.teamName)).toBe(false);
    } finally {
      issue.mockRestore(); reconcile.mockRestore();
      await feature?.dispose();
      f.owners.backup.dispose();
    }
  });

  it('retains stopped-import HOLD after a real inactive Main SQLite refresh', async () => {
    const f = fixture();
    const storePaths = new MemberWorkSyncStorePaths(join(f.root, 'claude/teams'));
    const core = new InternalStorageWorkerCore({
      databasePath: join(f.root, 'app/storage/app.db'),
      createDatabase: (file) => new Database(file),
    });
    let feature: ReturnType<typeof createMemberWorkSyncFeature> | undefined;
    const snapshot = (directory: string, prefix = ''): string[] =>
      readdirSync(directory, { withFileTypes: true }).flatMap(entry =>
        entry.isDirectory()
          ? snapshot(join(directory, entry.name), `${prefix}${entry.name}/`)
          : [`${prefix}${entry.name}:${createHash('sha256').update(readFileSync(join(directory, entry.name))).digest('hex')}`]
      ).sort();
    try {
      await f.owners.backup.initialize();
      const gateway = new InProcessGateway(core);
      const selector = new InternalStorageBackendSelector(() => gateway.ping());
      feature = createMemberWorkSyncFeature({
        teamsBasePath: join(f.root, 'claude/teams'),
        lifecycleIdentity: f.owners.backup.workSyncIdentity,
        internalStorageBackend: { gateway, selector },
        sourceWriteAdmission: createLegacySourceWriteAdmissionPolicy({
          teamsRoot: join(f.root, 'claude/teams'), selectedHost: true, isCurrentOwner: () => true,
          withIdentityFence: (team, operation) => f.owners.backup.withTeamIdentityFence(team, operation),
        }),
        startBackground: false,
        configReader: new TeamConfigReader(),
        taskReader: new TeamTaskReader(),
        kanbanManager: new TeamKanbanManager(),
        membersMetaStore: new TeamMembersMetaStore(),
        isManagedByThisProfile: team => f.provisioning.isTeamManagedByThisProfile(team),
        isTeamActive: team => f.provisioning.isTeamAlive(team),
        isMemberActive: ({ teamName }) => f.provisioning.isTeamAlive(teamName),
      });
      const request = { teamName: f.teamName, memberName: 'team-lead' };
      const runtime = f.provisioning.readStoppedTeamImportRuntimeFacts(f.teamName);
      expect(existsSync(storePaths.getTeamDir(f.teamName))).toBe(false);
      const stored = await feature.refreshStatus(request);
      expect(stored).toMatchObject({ state: 'inactive', agenda: { items: [] }, shadow: { wouldNudge: false } });
      expect(stored.reportToken).toMatch(/^wrs:v1\./);
      expect(stored.report).toBeUndefined();
      expect(stored.runtimeAdmission).toBeUndefined();
      expect(selector.getBackendKind()).toBe('sqlite');
      await feature.withStoppedImportFence(f.teamName, async () => {
        const primary = await gateway.listTeamSnapshot(f.teamName);
        const incarnation = await gateway.readPrimaryIncarnation(f.teamName);
        expect(incarnation).toEqual(expect.any(String));
        expect(await f.owners.backup.workSyncIdentity.readCurrent(f.teamName)).toMatchObject({
          status: 'identified', identityId: incarnation,
        });
        expect(stored.statusRevision?.incarnation).toBe(incarnation);
        expect(primary.statuses).toHaveLength(1);
        const primaryStatus: unknown = JSON.parse(primary.statuses[0]!.statusJson);
        expect(primaryStatus).toEqual(stored);
        expect(primary.reportIntents).toEqual([]);
        expect(primary.outboxItems).toEqual([]);
        expect(readdirSync(storePaths.getTeamDir(f.teamName)).sort()).toEqual([
          'report-token-secret.json', 'sqlite-fallback-replica.json',
        ]);
        const token: unknown = JSON.parse(readFileSync(storePaths.getReportTokenSecretPath(f.teamName), 'utf8'));
        expect(token).toEqual({
          schemaVersion: 2, teamName: f.teamName, incarnation,
          secret: expect.stringMatching(/^[A-Za-z0-9_-]{43}$/),
        });
        const replica: unknown = JSON.parse(readFileSync(storePaths.getSqliteFallbackReplicaPath(f.teamName), 'utf8'));
        expect(replica).toMatchObject({
          schemaVersion: 1, state: 'clean', incarnation,
          snapshot: { statuses: [primaryStatus], reportIntents: [], outboxItems: [], filesToArchive: [] },
        });
        expect(storePaths.hasReplayablePendingReports(f.teamName)).toBe(false);
        expect(existsSync(storePaths.getMemberOutboxPath(f.teamName, request.memberName))).toBe(false);
        const audit: unknown[] = readFileSync(storePaths.getMemberJournalPath(f.teamName, request.memberName), 'utf8')
          .trim().split('\n').map(line => JSON.parse(line) as unknown);
        expect(audit).toEqual(expect.arrayContaining([expect.objectContaining({ event: 'team_inactive' })]));
        // The real Main fence has drained its gate, queue and audit before these immutable read observations.
        const before = snapshot(f.team);
        const held = await f.source.fenced(() => f.source.describe()).catch((error: unknown) => error);
        expect(held).toBeInstanceOf(LegacyStoppedImportHold);
        expect(readLegacyStoppedNativeCustody(held)).toEqual({
          launchAbsent: true, nativeIdentityEmpty: true, originalReleasePresent: false,
          firstBlockingArtifact: 'work-sync', emptyWorkSyncStage: 'work-sync-root-excess',
        });
        expect(snapshot(f.team)).toEqual(before);
        expect(await gateway.listTeamSnapshot(f.teamName)).toEqual(primary);
        expect(await gateway.readPrimaryIncarnation(f.teamName)).toBe(incarnation);
        expect(f.provisioning.readStoppedTeamImportRuntimeFacts(f.teamName)).toEqual(runtime);
        expect(f.provisioning.isTeamAlive(f.teamName)).toBe(false);
      });
    } finally {
      try { await feature?.dispose(); }
      finally {
        try { core.close(); }
        finally { f.owners.backup.dispose(); }
      }
    }
  });

  it('retains the actual native-custody guard facts without another census or staging', async () => {
    for (const kind of ['launch', 'identity', 'work-sync', 'other-native'] as const) {
      const f = fixture(), targetRoot = join(f.root, 'TEST-diagnostic-target');
      mkdirSync(targetRoot);
      if (kind === 'launch') writeFileSync(join(f.team, 'launch-state.json'), '{');
      if (kind === 'identity') {
        const path = join(f.team, 'config.json');
        writeFileSync(path, JSON.stringify({ ...JSON.parse(readFileSync(path, 'utf8')),
          leadSessionId: 'TEST-private-original-native' }));
      }
      if (kind === 'work-sync') {
        mkdirSync(join(f.team, '.member-work-sync'));
        writeFileSync(join(f.team, '.member-work-sync', 'metrics.json'), '{"TEST-private":true}');
      }
      if (kind === 'other-native') writeFileSync(join(f.team, 'runtime-TEST-private.json'), '{}');
      const before = readFileSync(join(f.team, 'config.json'), 'utf8');
      const census = vi.spyOn(fs, 'readdirSync'), stage = vi.spyOn(FileStoppedSnapshotResolver.prototype, 'stage');
      let guardStart = 0;
      const originalLaunchRead = f.owners.launch.readResult.bind(f.owners.launch);
      const launchRead = vi.spyOn(f.owners.launch, 'readResult').mockImplementation(async teamName => {
        const result = await originalLaunchRead(teamName);
        guardStart = census.mock.calls.length;
        return result;
      });
      syncBuiltinESMExports();
      try {
        const error = await prepareStoppedLegacyImport({
          source: captureLegacyStoppedSource(f.teamName, 'TEST-context', () => true),
          owners: f.owners,
          target: { root: targetRoot, ownerId: 'TEST-host', profileId: 'TEST-profile',
            principalId: 'TEST-human', contextIds: ['TEST-context'], assertCurrent() {} },
          destinationTeamName: f.teamName,
        }).catch((error: unknown) => error);
        expect(error).toBeInstanceOf(LegacyStoppedImportHold);
        expect(error).toMatchObject({ reason: 'native-custody-unverified', message: 'native-custody-unverified' });
        const facts = readLegacyStoppedNativeCustody(error);
        expect(facts).toEqual({
          launchAbsent: kind !== 'launch', nativeIdentityEmpty: kind !== 'identity',
          originalReleasePresent: false,
          firstBlockingArtifact: kind === 'work-sync' || kind === 'other-native' ? kind : 'not-read',
          ...(kind === 'work-sync' ? { emptyWorkSyncStage: 'work-sync-root-name' } : {}),
        });
        expect(Object.isFrozen(facts)).toBe(true);
        expect(Object.hasOwn(error as object, 'nativeCustody')).toBe(false);
        expect(JSON.stringify(facts)).not.toMatch(/TEST-|private|test-source/);
        expect(launchRead).toHaveBeenCalledOnce();
        expect(census.mock.calls.slice(guardStart).filter(([path]) => path === f.team)).toHaveLength(
          kind === 'work-sync' || kind === 'other-native' ? 1 : 0
        );
        expect(census.mock.calls.slice(guardStart).filter(([path]) =>
          path === join(f.team, '.member-work-sync'))).toHaveLength(kind === 'work-sync' ? 1 : 0);
        expect(stage).not.toHaveBeenCalled();
        expect(readdirSync(targetRoot)).toEqual([]);
        expect(readFileSync(join(f.team, 'config.json'), 'utf8')).toBe(before);
      } finally {
        launchRead.mockRestore();
        stage.mockRestore();
        census.mockRestore();
        syncBuiltinESMExports();
      }
    }
  });

  it('distinguishes original unreadable source boundaries without changing refusal or saved bytes', async () => {
    const cases = [
      ['config.json', '{"TEST-private":', 'config-read'],
      ['team.meta.json', { version: 2, cwd: '/TEST/private' }, 'record-shape'],
      [
        'team.meta.json',
        { version: 1, cwd: '/TEST/private', credentials: 'TEST-private' },
        'private-configuration',
      ],
      [
        'team.meta.json',
        { version: 1, cwd: '/TEST/private', createdAt: 1, unexpected: 'TEST-private' },
        'product-records',
      ],
    ] as const;
    for (const [file, value, sourceBoundary] of cases) {
      const f = fixture();
      const contents = typeof value === 'string' ? value : JSON.stringify(value);
      writeFileSync(join(f.team, file), contents);
      const error = await f.source
        .fenced(() => f.source.describe())
        .catch((error: unknown) => error);
      expect(error).toBeInstanceOf(LegacyStoppedImportHold);
      expect(error).toMatchObject({ reason: 'source-unreadable', message: 'source-unreadable' });
      expect(Object.hasOwn(error as object, 'sourceBoundary')).toBe(false);
      expect(readLegacyStoppedSourceBoundary(error)).toBe(sourceBoundary);
      expect(readFileSync(join(f.team, file), 'utf8')).toBe(contents);
    }
  });

  it('preserves a frozen original Hold and omits boundary for a reused error identity', async () => {
    const f = fixture();
    const original = Object.freeze(new LegacyStoppedImportHold('source-unreadable'));
    const notifications = vi
      .spyOn(f.data, 'readStoppedTeamImportNotificationFacts')
      .mockRejectedValue(original);
    try {
      const first = await f.source
        .fenced(() => f.source.describe())
        .catch((error: unknown) => error);
      expect(first).toBe(original);
      expect(readLegacyStoppedSourceBoundary(first)).toBe('notification-facts');
      const second = await f.source
        .fenced(() => f.source.describe())
        .catch((error: unknown) => error);
      expect(second).toBe(original);
      expect(readLegacyStoppedSourceBoundary(second)).toBeUndefined();
      expect(notifications).toHaveBeenCalledTimes(2);
      expect(Object.hasOwn(original, 'sourceBoundary')).toBe(false);
    } finally {
      notifications.mockRestore();
    }
  });

  it.each([0, 1_761_000_000_000])(
    'preserves removed teammate identity/settings at %s through import, cold read and the existing roster restore',
    async (removedAt) => {
      const f = fixture();
      const retired = {
        name: 'retired-worker',
        role: 'TEST reviewer',
        workflow: 'Retain TEST workflow',
        model: 'TEST-retired-model',
        fastMode: 'off' as const,
        removedAt,
      };
      writeFileSync(
        join(f.team, 'members.meta.json'),
        JSON.stringify({
          version: 1,
          members: [{ name: 'team-lead', agentType: 'team-lead' }, retired],
        })
      );
      const snapshot = await exportStoppedTeam(f.source);
      expect(snapshot.header.removedMembers).toEqual([
        {
          memberId: retired.name,
          name: retired.name,
          role: 'member',
          settings: {
            role: retired.role,
            workflow: retired.workflow,
            model: retired.model,
            fastMode: 'off',
          },
          removedAt: new Date(retired.removedAt).toISOString(),
        },
      ]);
      const destination = join(f.root, 'TEST-destination');
      mkdirSync(destination);
      const importer = new FileStoppedTeamImport({
        root: destination,
        ownerId: 'TEST-host',
        profileId: 'TEST-profile',
        principalId: 'TEST-human',
        contextIds: ['TEST-context'],
        assertWriter() {},
        existingRecords: () => [],
        bindOrigin() {},
        validateConfiguration() {},
        attach() {},
      });
      const receipt = importer.import(
        'TEST-import-original',
        {
          contextId: 'TEST-context',
          sourceId: 'TEST-source-identity',
          snapshotDigest: snapshot.digest,
          teamName: 'TEST-imported',
        },
        snapshot
      );
      expect(receipt.phase).toBe('published');
      const connection = () =>
        createFilesystemTeamOwner({
          root: destination,
          binding: {
            backendId: 'TEST-host',
            teamId: receipt.record.teamId,
            teamName: receipt.record.teamName,
          },
          members: [],
          grants: [],
        }).connect('TEST-human');
      const before = connection().readRoster();
      expect(before.members.map((member) => member.name)).toEqual(['team-lead']);
      expect(before.removedMembers).toEqual(
        snapshot.header.removedMembers!.map(({ role: _role, ...member }) => member)
      );
      const statePath = join(destination, 'teams/TEST-imported/.host-owner/state.json');
      expect(JSON.parse(readFileSync(statePath, 'utf8')).grants).toHaveLength(1);
      connection().replaceRoster({
        commandId: 'TEST-restore-original',
        expectedRevision: before.revision,
        members: before.removedMembers.map((member) => ({ ...member.settings, name: member.name })),
      });
      const restored = connection().readRoster();
      expect(restored.removedMembers).toEqual([]);
      expect(restored.members.find((member) => member.name === retired.name)).toMatchObject({
        memberId: retired.name,
        role: 'member',
        settings: before.removedMembers[0]!.settings,
      });
      const state = JSON.parse(readFileSync(statePath, 'utf8'));
      expect(state.grants).toHaveLength(1);
      expect(
        state.members.every((member: { delivery?: unknown }) => member.delivery === undefined)
      ).toBe(true);
      expect(state.runtimeCaptures).toBeUndefined();
    }
  );
  it.each([false, true])(
    'exports retained native IDs only after original release, with empty caught-up WorkSync=%s',
    async (withWorkSync) => {
      const f = fixture();
      const workSync = withWorkSync ? writeEmptyCaughtUpWorkSync(f) : null;
      const write = (file: string, value: unknown) =>
        writeFileSync(join(f.team, file), JSON.stringify(value));
      const child = { pid: 44107 } as ChildProcess;
      const identity = {
        pid: child.pid!,
        parentPid: 1,
        processGroupId: child.pid!,
        startIdentity: 'TEST-original-birth',
      };
      recordOwnedUnixProcessGroup(child, identity);
      const config = {
        name: f.teamName,
        ...(workSync ? { _backupIdentityId: workSync.incarnation } : {}),
        leadAgentId: `team-lead@${f.teamName}`,
        leadSessionId: 'TEST-session',
        members: [{ name: 'team-lead', agentType: 'team-lead', providerId: 'anthropic' }],
      };
      write('config.json', config);
      write('members.meta.json', { version: 1, members: [] });
      write('team.meta.json', {
        version: 1,
        cwd: '/TEST/workspace',
        providerId: 'anthropic',
        createdAt: 1,
      });
      write('launch-state.json', {
        version: 2,
        teamName: f.teamName,
        publicationRunId: 'TEST-run',
        leadSessionId: 'TEST-session',
        expectedMembers: [],
        members: {},
      });
      write('launch-freshness.json', {
        version: 1,
        teamName: f.teamName,
        kind: 'launch',
        runId: 'TEST-run',
      });
      const run = {
        teamName: f.teamName,
        runId: 'TEST-run',
        child,
        detectedSessionId: 'TEST-session',
        expectedMembers: [],
        allEffectiveMembers: [],
        mixedSecondaryLanes: [],
        request: { providerId: 'anthropic', members: [] },
      };
      if (workSync)
        expect(captureLegacyNativeStop(join(f.root, 'claude/teams'), run, () => true)).toBeNull();
      const fence = workSync
        ? captureLegacySourceReadFence(f.teamName, {
            gate: new MemberWorkSyncTeamOperationGate(),
            router: { awaitTeamIdle: async () => {} },
            queue: {
              awaitTeamIdle: async () => {},
              getDiagnostics: () => ({ queuedItems: [], runningItems: [] }),
            },
            audit: { awaitTeamIdle: async () => {} },
          })
        : null;
      const captured = captureLegacyNativeStop(
        join(f.root, 'claude/teams'),
        run,
        () => true,
        fence !== null
      )!;
      expect(captured).not.toBeNull();
      await expect(f.source.describe()).rejects.toMatchObject({
        reason: 'native-custody-unverified',
      });
      recordVerifiedCliProcessRelease(child, [identity]);
      if (fence) expect(captured.complete(fence.assertDrained)).toBeNull();
      await fence?.drain();
      const proof = captured.complete(fence?.assertDrained)!;
      const store = new TeamLaunchStateStore();
      await store.markStopped(f.teamName, await store.beginStop(f.teamName), proof);
      fence?.release();
      expect(readLegacyNativeStopRelease(f.team, f.teamName)).toEqual(proof);
      const snapshot = await exportStoppedTeam(f.source);
      expect(validateStoppedSnapshot(snapshot)).toEqual(snapshot);
      expect(snapshot.header.obligations.custody).toBe('released');
      expect(snapshot.header.members).toMatchObject([{ name: 'team-lead', role: 'lead' }]);
      if (workSync) {
        for (const path of [
          '.member-work-sync/report-token-secret.json',
          '.member-work-sync/sqlite-fallback-replica.json',
        ]) {
          const file = snapshot.files.find(
            (entry) => entry.category === 'team' && entry.path === path
          )!;
          expect(file.disposition).toBe('excluded');
          expect(file).not.toHaveProperty('base64');
        }
        expect(
          snapshot.files.find((entry) => entry.path === workSync.journalPath)?.disposition
        ).toBe('archive');
        const destination = join(f.root, 'TEST-caught-up-import');
        mkdirSync(destination);
        const importer = new FileStoppedTeamImport({
          root: destination,
          ownerId: 'TEST-host',
          profileId: 'TEST-profile',
          principalId: 'TEST-human',
          contextIds: ['TEST-context'],
          assertWriter() {},
          existingRecords: () => [],
          bindOrigin() {},
          validateConfiguration() {},
          attach() {},
        });
        const receipt = importer.import(
          'TEST-caught-up-original',
          {
            contextId: 'TEST-context',
            sourceId: snapshot.header.sourceId,
            snapshotDigest: snapshot.digest,
            teamName: 'TEST-imported',
          },
          snapshot
        );
        expect(receipt.phase).toBe('published');
        const target = join(destination, 'teams/TEST-imported');
        expect(existsSync(join(target, '.member-work-sync'))).toBe(false);
        expect(existsSync(join(target, workSync.journalPath))).toBe(false);
        expect(
          readFileSync(
            join(target, '.host-owner/import/archive/team', workSync.journalPath),
            'utf8'
          )
        ).toBe(workSync.journal);
        expect(readFileSync(join(f.team, workSync.journalPath), 'utf8')).toBe(workSync.journal);
      }
      // The ordinary outer stopped tail may retain the exact receipt, never infer a new one.
      await store.markStopped(f.teamName);
      expect(readLegacyNativeStopRelease(f.team, f.teamName)).toEqual(proof);
      write('config.json', {
        ...config,
        leadSessionId: 'TEST-foreign-session',
      });
      await expect(f.source.describe()).rejects.toMatchObject({
        reason: 'native-custody-unverified',
      });
    }
  );

  it.each([undefined, 'shared', 'per_project'] as const)(
    'imports actual save-only %s service output without native config or lead session',
    async (projectContextMode) => {
      const f = fixture();
      rmSync(f.team, { recursive: true });
      rmSync(join(f.root, 'claude/tasks', f.teamName), { recursive: true });
      await f.data.createTeamConfig({
        teamName: f.teamName,
        displayName: 'TEST Saved draft',
        ...(projectContextMode ? { projectContextMode } : {}),
        cwd: '/TEST/workspace',
        providerId: 'anthropic',
        model: 'TEST-draft-model',
        members: [{ name: 'alice', role: 'TEST saved role' }],
      });
      expect(existsSync(join(f.team, 'config.json'))).toBe(false);
      const before = readFileSync(join(f.team, 'members.meta.json'));
      const snapshot = await exportStoppedTeam(f.source);
      expect(validateStoppedSnapshot(snapshot)).toEqual(snapshot);
      expect(snapshot.header.sourceKind).toBe('saved-draft');
      expect(snapshot.header.savedSettings.projectContextMode).toBe(
        projectContextMode ?? 'per_project'
      );
      expect(snapshot.header.savedSettings).toMatchObject({ displayName: 'TEST Saved draft' });
      expect(snapshot.header.members).toMatchObject([
        { name: 'team-lead', role: 'lead', settings: { model: 'TEST-draft-model' } },
        { name: 'alice', role: 'member', settings: { role: 'TEST saved role' } },
      ]);
      expect(readFileSync(join(f.team, 'members.meta.json'))).toEqual(before);
      expect(existsSync(join(f.team, 'config.json'))).toBe(false);
    }
  );
  it('prepares the original canonical saved project family without changing source tasks, inbox history or lead identity', async () => {
    const f = await savedProjectFamilyFixture();
    const historySource = f.options.family.entries.at(-1)!.source;
    const historyPath = join(historySource.roots.find(root => root.category === 'team')!.path, 'sent-cross-team.json');
    const history = JSON.stringify([inboxOnlyCrossTeamRow(historySource.teamName)], null, 2);
    writeFileSync(historyPath, history);
    const request = await prepareStoppedLegacyImport(f.options);
    expect(request.family).toEqual(
      f.options.family.entries.map((entry) => ({
        sourceId: entry.source.sourceId,
        snapshotDigest: expect.stringMatching(/^[a-f0-9]{64}$/),
        teamName: entry.source.teamName,
        workContextId: entry.workContextId,
        projectPath: entry.projectPath,
      }))
    );
    const resolver = new FileStoppedSnapshotResolver(f.options.target);
    const parent = resolver.read(request);
    expect(parent.header.sourceKind).toBe('saved-draft');
    expect(parent.header.savedSettings.projectContextMode).toBe('per_project');
    const children = request.family!.map((entry) =>
      resolver.read({
        contextId: request.contextId,
        sourceId: entry.sourceId,
        snapshotDigest: entry.snapshotDigest,
        teamName: entry.teamName,
      })
    );
    for (const snapshot of [parent, ...children]) {
      expect(snapshot.header.sourceOwnerId).toBe(f.options.source.sourceOwnerId);
      expect(snapshot.header.members.map(({ name, role }) => ({ name, role }))).toEqual([
        { name: 'team-lead', role: 'lead' },
        { name: 'alice', role: 'member' },
      ]);
    }
    for (const [index, child] of children.entries()) {
      expect(child.header.sourceTeamName).toBe(f.projects[index]!.teamName);
      if (child.header.sourceTeamName === historySource.teamName) {
        const archived = child.files.find(file => file.category === 'team' && file.path === 'sent-cross-team.json');
        expect(archived?.disposition).toBe('archive');
        expect(Buffer.from(archived!.base64!, 'base64').toString('utf8')).toBe(history);
      }
      expect(child.header.savedSettings.projectContextMode).toBe('shared');
      const task = child.files.find((file) => file.category === 'tasks' && file.path === '1.json');
      expect(task?.disposition).toBe('product');
      expect(task?.base64).toBeTypeOf('string');
      expect(JSON.parse(Buffer.from(task!.base64!, 'base64').toString('utf8'))).toMatchObject({
        subject: f.projects[index]!.subject,
        projectPath: f.projects[index]!.projectPath,
      });
    }
    const snapshotDirectory = join(f.options.target.root, '.host-team-registry/snapshots');
    const staged = readdirSync(snapshotDirectory).sort();
    expect(staged).toHaveLength(3);
    expect(existsSync(join(f.options.target.root, 'teams'))).toBe(false);
    expect(await prepareStoppedLegacyImport(f.options)).toEqual(request);
    expect(readdirSync(snapshotDirectory).sort()).toEqual(staged);
    expect(readFileSync(historyPath, 'utf8')).toBe(history);
    for (const [path, contents] of f.unchanged) expect(readFileSync(path, 'utf8')).toBe(contents);
  });

  it.each([null, { reviewFlow: 'human_approval' as const, reviewFlowPrompt: 'TEST saved review' }])(
    'prepares the actual edited project family with its retained product lead and review settings %j',
    async (reviewFlowSettings) => {
      const f = await savedProjectFamilyFixture();
      const members = new TeamMembersMetaStore(), meta = new TeamMetaStore();
      for (const teamName of [f.teamName, ...f.projects.map(project => project.teamName)]) {
        const team = join(f.root, 'claude/teams', teamName);
        const lead = { name: 'team-lead', agentType: 'team-lead', agentId: `team-lead@${teamName}` };
        await members.writeMembers(teamName, [lead, { name: 'alice', role: 'TEST original member' }]);
        if (teamName !== f.teamName) {
          writeFileSync(join(team, 'config.json'), JSON.stringify({
            name: teamName, leadAgentId: `team-lead@${teamName}`, members: [lead],
          }));
        }
        // The ordinary editor preserves the existing lead, directory identity and removed roster.
        await f.data.replaceMembers(teamName, { members: [{ name: 'alice' }, { name: 'carol' }] });
        await f.data.replaceMembers(teamName, { members: [{ name: 'alice' }] });
        expect(await members.getMembers(teamName)).toEqual(expect.arrayContaining([lead]));
        await f.data.updateConfig(teamName, { name: 'TEST edited display label' });
        await meta.updateMeta(teamName, current => ({ ...current!, reviewFlowSettings }));
      }
      expect(existsSync(join(f.team, 'config.json'))).toBe(false);
      const before = new Map<string, string>();
      for (const teamName of [f.teamName, ...f.projects.map(project => project.teamName)]) {
        for (const name of ['config.json', 'team.meta.json', 'members.meta.json']) {
          const path = join(f.root, 'claude/teams', teamName, name);
          if (existsSync(path)) before.set(path, readFileSync(path, 'utf8'));
        }
      }
      const request = await prepareStoppedLegacyImport(f.options);
      const resolver = new FileStoppedSnapshotResolver(f.options.target);
      const snapshots = [resolver.read(request), ...request.family!.map(child => resolver.read({
        contextId: request.contextId, sourceId: child.sourceId,
        snapshotDigest: child.snapshotDigest, teamName: child.teamName,
      }))];
      expect(snapshots.map(snapshot => snapshot.header.sourceTeamName)).toEqual([
        f.teamName, ...f.projects.map(project => project.teamName),
      ]);
      for (const snapshot of snapshots) {
        expect(snapshot.header.savedSettings.displayName).toBe('TEST edited display label');
        if (snapshot.header.sourceTeamName === f.teamName)
          expect(snapshot.header).toHaveProperty('reviewFlowSettings', reviewFlowSettings);
        else expect(snapshot.header).not.toHaveProperty('reviewFlowSettings');
        expect(snapshot.header.members.map(member => [member.name, member.role])).toEqual([
          ['team-lead', 'lead'], ['alice', 'member'],
        ]);
        expect(snapshot.header.removedMembers).toMatchObject([{ name: 'carol' }]);
        expect(snapshot.files.some(file => file.category === 'team' && file.path === 'team.meta.json' &&
          file.disposition === 'archive')).toBe(true);
      }
      for (const [path, contents] of before) expect(readFileSync(path, 'utf8')).toBe(contents);
      for (const [path, contents] of f.unchanged) {
        if (path.endsWith('1.json')) expect(readFileSync(path, 'utf8')).toBe(contents);
      }
    }
  );

  it('refuses malformed saved labels, review settings and noncanonical config-less leads before staging', async () => {
    const f = await savedProjectFamilyFixture();
    const metaPath = join(f.team, 'team.meta.json'), rosterPath = join(f.team, 'members.meta.json');
    const originalMeta = JSON.parse(readFileSync(metaPath, 'utf8'));
    const originalRoster = JSON.parse(readFileSync(rosterPath, 'utf8'));
    const lead = { name: 'team-lead', agentType: 'team-lead', agentId: `team-lead@${f.teamName}` };
    const stage = vi.spyOn(FileStoppedSnapshotResolver.prototype, 'stage');
    try {
      for (const changed of [
        { ...lead, agentId: 'team-lead@TEST-foreign' }, { ...lead, agentType: 'developer' },
        { ...lead, removedAt: 1 }, { ...lead, name: 'other-lead' },
      ]) {
        writeFileSync(rosterPath, JSON.stringify({ ...originalRoster,
          members: [changed, ...originalRoster.members] }));
        await expect(prepareStoppedLegacyImport(f.options)).rejects.toBeInstanceOf(LegacyStoppedImportHold);
      }
      writeFileSync(rosterPath, JSON.stringify({ ...originalRoster, members: [lead, lead] }));
      await expect(prepareStoppedLegacyImport(f.options)).rejects.toMatchObject({ reason: 'source-unreadable' });
      writeFileSync(rosterPath, JSON.stringify(originalRoster));
      for (const reviewFlowSettings of [
        { reviewFlow: 'unknown', reviewFlowPrompt: '' }, { unreadable: {} },
        { reviewFlow: 'human_approval', reviewFlowPrompt: '', extra: true },
        { reviewFlow: 'human_approval', reviewFlowPrompt: 'x'.repeat(1001) },
      ]) {
        writeFileSync(metaPath, JSON.stringify({ ...originalMeta, reviewFlowSettings }));
        await expect(prepareStoppedLegacyImport(f.options)).rejects.toMatchObject({ reason: 'source-unreadable' });
      }
      writeFileSync(metaPath, JSON.stringify(originalMeta));
      const child = f.projects[0]!, configPath = join(f.root, 'claude/teams', child.teamName, 'config.json');
      writeFileSync(configPath, JSON.stringify({ name: 'TEST unexplained label',
        members: [{ name: 'team-lead', agentType: 'team-lead' }] }));
      await expect(prepareStoppedLegacyImport(f.options)).rejects.toMatchObject({ reason: 'source-unreadable' });
      expect(stage).not.toHaveBeenCalled();
      expect(readdirSync(f.options.target.root)).toEqual([]);
    } finally { stage.mockRestore(); }
  });

  it('refuses one retained native child before staging any member of the saved project family', async () => {
    const f = await savedProjectFamilyFixture();
    const child = f.options.family.entries[1]!.source;
    const team = child.roots.find((root) => root.category === 'team')!.path;
    const path = join(team, 'config.json');
    const retained = JSON.stringify({
      name: child.teamName,
      leadAgentId: `team-lead@${child.teamName}`,
      leadSessionId: `TEST-original-session-${child.teamName}`,
      members: [{ name: 'team-lead', agentType: 'team-lead' }],
    });
    writeFileSync(path, retained);
    const stage = vi.spyOn(FileStoppedSnapshotResolver.prototype, 'stage');
    try {
      await expect(prepareStoppedLegacyImport(f.options)).rejects.toMatchObject({
        reason: 'native-custody-unverified',
      });
      expect(stage).not.toHaveBeenCalled();
      expect(readdirSync(f.options.target.root)).toEqual([]);
      expect(readFileSync(path, 'utf8')).toBe(retained);
      expect(readLegacyNativeStopRelease(team, child.teamName)).toBeNull();
      for (const [file, contents] of f.unchanged) expect(readFileSync(file, 'utf8')).toBe(contents);
    } finally {
      stage.mockRestore();
    }
  });

  it('refuses a saved project family revoked during the original asynchronous owner read before staging', async () => {
    const f = await savedProjectFamilyFixture();
    let current = true;
    const lastChild = f.options.family.entries[1]!.source.teamName;
    const originalRead = f.data.readStoppedTeamImportNotificationFacts.bind(f.data);
    const notifications = vi
      .spyOn(f.data, 'readStoppedTeamImportNotificationFacts')
      .mockImplementation(async (teamName) => {
        const result = await originalRead(teamName);
        if (teamName === lastChild) current = false;
        return result;
      });
    const stage = vi.spyOn(FileStoppedSnapshotResolver.prototype, 'stage');
    try {
      await expect(
        prepareStoppedLegacyImport({
          ...f.options,
          family: { ...f.options.family, isCurrent: () => current },
        })
      ).rejects.toMatchObject({ reason: 'source-changed' });
      expect(notifications).toHaveBeenCalledWith(lastChild);
      expect(stage).not.toHaveBeenCalled();
      expect(readdirSync(f.options.target.root)).toEqual([]);
      for (const [path, contents] of f.unchanged) expect(readFileSync(path, 'utf8')).toBe(contents);
    } finally {
      notifications.mockRestore();
      stage.mockRestore();
    }
  });

  it('accepts only exact roster-bound product agent keys and holds physical or foreign identities', async () => {
    const f = fixture();
    const config = {
      name: f.teamName,
      leadAgentId: `team-lead@${f.teamName}`,
      members: [{ name: 'team-lead', agentType: 'team-lead', agentId: `team-lead@${f.teamName}` }],
    };
    writeFileSync(join(f.team, 'config.json'), JSON.stringify(config));
    await expect(f.source.describe()).resolves.toMatchObject({ sourceTeamName: f.teamName });
    for (const fields of [
      { leadAgentId: 'team-lead@TEST-other-team' },
      { leadSessionId: 'TEST-real-native-session' },
      { extra: { agentId: `team-lead@${f.teamName}` } },
    ]) {
      writeFileSync(join(f.team, 'config.json'), JSON.stringify({ ...config, ...fields }));
      await expect(f.source.describe()).rejects.toMatchObject({
        reason: 'native-custody-unverified',
      });
    }
  });
  it('rejects duplicate product member names in either metadata or configured roster', () => {
    const f = fixture();
    const config = JSON.parse(readFileSync(join(f.team, 'config.json'), 'utf8'));
    const meta = JSON.parse(readFileSync(join(f.team, 'team.meta.json'), 'utf8'));
    const roster = { version: 1, members: [{ name: 'team-lead' }, { name: 'team-lead' }] };
    expect(isLegacySavedTeamProductRecords(f.teamName, { config, meta, roster })).toBe(false);
    expect(
      isLegacySavedTeamProductRecords(f.teamName, {
        config: { ...config, members: [...config.members, ...config.members] },
        meta,
        roster: { version: 1, members: [] },
      })
    ).toBe(false);
  });
  it('holds malformed or native-bearing no-config draft records', async () => {
    const f = fixture();
    rmSync(join(f.team, 'config.json'));
    for (const members of [
      [{ name: 'bad member' }],
      [{ name: 'alice', sessionId: 'TEST-native' }],
    ]) {
      writeFileSync(join(f.team, 'members.meta.json'), JSON.stringify({ version: 1, members }));
      await expect(f.source.describe()).rejects.toMatchObject({
        reason: members[0]!.name === 'alice' ? 'native-custody-unverified' : 'source-unreadable',
      });
    }
  });
  it('retained lead/history native identity and private raw configuration never qualify as empty custody', async () => {
    const f = fixture(),
      path = join(f.team, 'config.json'),
      original = JSON.parse(readFileSync(path, 'utf8'));
    for (const fields of [
      { leadSessionId: 'TEST-native-lead' },
      { sessionHistory: ['TEST-native-history'] },
      { nativeSessionId: 'TEST-native' },
      { credentials: { apiKey: 'TEST-DUMMY-NOT-A-REAL-KEY' } },
      { env: { TEST_API_KEY: 'TEST-DUMMY' } },
    ]) {
      writeFileSync(path, JSON.stringify({ ...original, ...fields }));
      await expect(f.source.describe()).rejects.toMatchObject({
        reason:
          'credentials' in fields || 'env' in fields
            ? 'source-unreadable'
            : 'native-custody-unverified',
      });
      const current = captureLegacyStoppedSource(f.teamName, 'TEST-context', () => true);
      await expect(
        prepareStoppedLegacyImport({
          source: current,
          owners: f.owners,
          target: {
            root: '/TEST-must-not-stage',
            ownerId: 'TEST-host',
            profileId: 'TEST-profile',
            principalId: 'TEST-human',
            contextIds: ['TEST-context'],
            assertCurrent: () => {},
          },
          destinationTeamName: f.teamName,
        })
      ).rejects.toMatchObject({
        reason:
          'credentials' in fields || 'env' in fields
            ? 'source-unreadable'
            : 'native-custody-unverified',
      });
    }
  });
  it.each([
    'initial-source-guard',
    'initial-target-guard',
    'source-construction',
    'source-fence-before-callback',
    'source-describe',
    'snapshot-export',
    'final-source-guard',
    'final-target-guard',
    'snapshot-staging',
  ] as const)(
    'records the last entered prepare boundary %s without changing its refusal',
    async (boundary) => {
      const f = fixture(),
        observation: StoppedImportPrepareObservation = {};
      const captured = captureLegacyStoppedSource(f.teamName, 'TEST-context', () => true);
      let current = true;
      const source = { ...captured, isCurrent: () => current && captured.isCurrent() };
      let owners: Parameters<typeof prepareStoppedLegacyImport>[0]['owners'] = f.owners;
      const original = new Error('PRIVATE-original-target-refusal');
      let targetChecks = 0;
      const target = {
        root: join(f.root, 'target'),
        ownerId: 'TEST-host',
        profileId: 'TEST-profile',
        principalId: 'TEST-human',
        contextIds: ['TEST-context'],
        assertCurrent: () => {
          targetChecks++;
          if (
            boundary === 'initial-target-guard' ||
            (boundary === 'final-target-guard' && targetChecks === 2)
          )
            throw original;
        },
      };
      if (boundary !== 'snapshot-staging') mkdirSync(target.root);
      if (boundary === 'initial-source-guard') current = false;
      if (boundary === 'source-construction') source.roots = [];
      if (boundary === 'snapshot-export')
        source.roots = source.roots.filter((root) => root.category !== 'tasks');
      if (boundary === 'source-describe') {
        const path = join(f.team, 'config.json');
        writeFileSync(
          path,
          JSON.stringify({
            ...JSON.parse(readFileSync(path, 'utf8')),
            leadSessionId: 'TEST-retained-native',
          })
        );
      }
      if (boundary === 'source-fence-before-callback' || boundary === 'final-source-guard') {
        owners = {
          ...owners,
          backup: {
            withTeamIdentityFence: async <T>(
              teamName: string,
              read: () => Promise<T>
            ): Promise<T> => {
              if (boundary === 'source-fence-before-callback') throw original;
              const value = await f.owners.backup.withTeamIdentityFence(teamName, read);
              current = false;
              return value;
            },
          },
        };
      }
      const error = await prepareStoppedLegacyImport({
        source,
        owners,
        target,
        destinationTeamName: f.teamName,
        observation,
      }).then(
        () => {
          throw new Error('Expected original prepare refusal');
        },
        (error: unknown) => error
      );
      expect(observation).toEqual({ boundary });
      if (boundary === 'initial-target-guard' || boundary === 'final-target-guard')
        expect(error).toBe(original);
      else if (boundary === 'source-describe')
        expect(error).toMatchObject({ reason: 'native-custody-unverified' });
      else if (boundary === 'source-construction')
        expect(error).toMatchObject({ reason: 'source-unreadable' });
      else if (boundary === 'initial-source-guard' || boundary === 'final-source-guard')
        expect(error).toMatchObject({ reason: 'source-changed' });
      else if (boundary === 'snapshot-staging') expect(error).toMatchObject({ code: 'ENOENT' });
      else expect(error).toMatchObject({ code: 'hold' });
      expect(existsSync(join(target.root, '.host-team-registry'))).toBe(false);
      expect(JSON.stringify(observation)).not.toMatch(/PRIVATE|TEST-/);
    }
  );

  it.each(['frozen', 'setter', 'absent'] as const)(
    'keeps an original authority error with a %s prepare observation slot',
    async (kind) => {
      const f = fixture(),
        original = new Error('PRIVATE-original-authority');
      const observation =
        kind === 'absent'
          ? undefined
          : kind === 'frozen'
            ? Object.freeze({})
            : Object.defineProperty({}, 'boundary', {
                set() {
                  throw new Error('PRIVATE-observer');
                },
              });
      await expect(
        prepareStoppedLegacyImport({
          source: captureLegacyStoppedSource(f.teamName, 'TEST-context', () => true),
          owners: f.owners,
          target: {
            root: '/TEST-must-not-stage',
            ownerId: 'TEST-host',
            profileId: 'TEST-profile',
            principalId: 'TEST-human',
            contextIds: ['TEST-context'],
            assertCurrent() {
              throw original;
            },
          },
          destinationTeamName: f.teamName,
          observation,
        })
      ).rejects.toBe(original);
    }
  );

  it('binds the original directory identity rather than mutable content and rejects same-name replacement', () => {
    const f = fixture();
    const original = captureLegacyStoppedSource(f.teamName, 'TEST-context', () => true);
    writeFileSync(join(f.team, 'TEST-new-content.json'), '{}');
    expect(captureLegacyStoppedSource(f.teamName, 'TEST-context', () => true).sourceId).toBe(
      original.sourceId
    );
    renameSync(f.team, `${f.team}-TEST-original`);
    mkdirSync(f.team);
    expect(original.isCurrent()).toBe(false);
    expect(captureLegacyStoppedSource(f.teamName, 'TEST-context', () => true).sourceId).not.toBe(
      original.sourceId
    );
  });
  it.each([
    ['config-only', 'TEST config description', undefined, 'TEST config description'],
    ['metadata precedence', 'TEST config description', 'TEST metadata', 'TEST metadata'],
    ['intentional empty metadata', 'TEST config description', '', ''],
    ['absent in both', undefined, undefined, undefined],
  ] as const)('captures a description: %s', async (_kind, configText, metaText, expected) => {
    const f = fixture();
    const configPath = join(f.team, 'config.json'), metaPath = join(f.team, 'team.meta.json');
    const config = JSON.parse(readFileSync(configPath, 'utf8'));
    const meta = JSON.parse(readFileSync(metaPath, 'utf8'));
    writeFileSync(configPath, JSON.stringify({ ...config, description: configText }));
    writeFileSync(metaPath, JSON.stringify({ ...meta, description: metaText }));
    const beforeConfig = readFileSync(configPath), beforeMeta = readFileSync(metaPath);
    const snapshot = await exportStoppedTeam(f.source);
    expect(snapshot.header.savedSettings.description).toBe(expected);
    expect(validateStoppedSnapshot(snapshot)).toEqual(snapshot);
    if (expected !== undefined) {
      const changed = {
        ...snapshot,
        header: {
          ...snapshot.header,
          savedSettings: { ...snapshot.header.savedSettings, description: `${expected}!` },
        },
      };
      expect(() => validateStoppedSnapshot(changed)).toThrow();
    }
    expect(readFileSync(configPath)).toEqual(beforeConfig);
    expect(readFileSync(metaPath)).toEqual(beforeMeta);
  });
  it('preserves a saved-draft description without inventing a native config', async () => {
    const f = fixture();
    rmSync(f.team, { recursive: true });
    rmSync(join(f.root, 'claude/tasks', f.teamName), { recursive: true });
    await f.data.createTeamConfig({
      teamName: f.teamName,
      description: 'TEST saved-only description',
      cwd: '/TEST/workspace',
      providerId: 'anthropic',
      model: 'TEST-draft-model',
      members: [{ name: 'alice', role: 'TEST saved role' }],
    });
    const metaPath = join(f.team, 'team.meta.json'), before = readFileSync(metaPath);
    const snapshot = await exportStoppedTeam(f.source);
    expect(snapshot.header.sourceKind).toBe('saved-draft');
    expect(snapshot.header.savedSettings.description).toBe('TEST saved-only description');
    expect(existsSync(join(f.team, 'config.json'))).toBe(false);
    expect(readFileSync(metaPath)).toEqual(before);
  });
  it.each([
    [42, undefined],
    ['TEST fallback', null],
    ['TEST\0invalid', undefined],
    ['x'.repeat(64 * 1024 + 1), undefined],
  ])('refuses an invalid description without source writes', async (configText, metaText) => {
    const f = fixture();
    const configPath = join(f.team, 'config.json'), metaPath = join(f.team, 'team.meta.json');
    const config = JSON.parse(readFileSync(configPath, 'utf8'));
    const meta = JSON.parse(readFileSync(metaPath, 'utf8'));
    writeFileSync(configPath, JSON.stringify({ ...config, description: configText }));
    writeFileSync(metaPath, JSON.stringify({ ...meta, description: metaText }));
    const beforeConfig = readFileSync(configPath), beforeMeta = readFileSync(metaPath);
    await expect(f.source.describe()).rejects.toMatchObject({ reason: 'source-unreadable' });
    expect(readFileSync(configPath)).toEqual(beforeConfig);
    expect(readFileSync(metaPath)).toEqual(beforeMeta);
  });
  it('derives closure from real owner maps/ledger scope and preserves exact saved policy without native effects', async () => {
    const f = fixture(),
      before = readFileSync(join(f.team, 'team.meta.json'));
    const configPath = join(f.team, 'config.json');
    const config = JSON.parse(readFileSync(configPath, 'utf8'));
    writeFileSync(configPath, JSON.stringify({ ...config, language: 'Русский' }));
    const snapshot = await exportStoppedTeam(f.source);
    expect(snapshot.header.removedMembers).toBeUndefined();
    expect(snapshot.header.savedSettings).toMatchObject({
      providerId: 'codex',
      skipPermissions: false,
      fastMode: 'off',
      language: 'Русский',
    });
    expect(snapshot.header.members[0]).toMatchObject({
      memberId: 'team-lead',
      settings: { model: 'TEST-model' },
    });
    expect(snapshot.files.find((file) => file.path === 'members.meta.json')!.disposition).toBe(
      'archive'
    );
    expect(readFileSync(join(f.team, 'team.meta.json'))).toEqual(before);
  });
  it('active owner state and missing durable command authority refuse instead of inventing closure', async () => {
    const active = fixture();
    active.provisioning.markPending(active.teamName);
    await expect(active.source.describe()).rejects.toMatchObject({ reason: 'owner-active' });
    const unknown = fixture();
    unknown.data.setTaskBoardCommandFacade(null);
    await expect(unknown.source.describe()).rejects.toMatchObject({ reason: 'command-unknown' });
  });
  it('cold native identity, stopped-display marker, unreadable launch and corrupt saved metadata remain HOLD', async () => {
    for (const state of ['identity', 'stopped', 'unreadable', 'corrupt']) {
      const f = fixture();
      if (state === 'identity')
        writeFileSync(
          join(f.team, 'config.json'),
          JSON.stringify({
            name: f.teamName,
            members: [{ name: 'team-lead', agentType: 'team-lead', sessionId: 'TEST-old-native' }],
          })
        );
      if (state === 'stopped')
        writeFileSync(
          join(f.team, 'launch-stopped.json'),
          JSON.stringify({ version: 1, teamName: f.teamName, stoppedAt: '2026-10-23' })
        );
      if (state === 'unreadable') writeFileSync(join(f.team, 'launch-state.json'), '{');
      if (state === 'corrupt') writeFileSync(join(f.team, 'members.meta.json'), '{');
      await expect(f.source.describe()).rejects.toBeInstanceOf(Error);
    }
  });
  it('source capture holds the actual operation fence against another request until completion', async () => {
    const f = fixture();
    let release!: () => void,
      entered!: () => void,
      otherStarted = false;
    const barrier = new Promise<void>((resolve) => {
        release = resolve;
      }),
      ready = new Promise<void>((resolve) => {
        entered = resolve;
      });
    const capture = f.source.fenced(async () => {
      entered();
      await barrier;
      return 1;
    });
    await ready;
    const other = f.provisioning.withStoppedTeamImportFence(f.teamName, async () => {
      otherStarted = true;
    });
    await Promise.resolve();
    expect(otherStarted).toBe(false);
    release();
    expect(await capture).toBe(1);
    await other;
    expect(otherStarted).toBe(true);
    f.revoke();
    await expect(f.source.describe()).rejects.toMatchObject({ reason: 'source-changed' });
  });
  it.runIf(process.platform !== 'win32')(
    'imports a team stopped by an earlier app version only once no process names it',
    async () => {
      const f = fixture();
      const stopId = 'TEST-earlier-app-stop';
      writeFileSync(
        join(f.team, 'launch-stopped.json'),
        JSON.stringify({
          version: 1,
          teamName: f.teamName,
          stopId,
          stoppedAt: '2026-10-23T23:24:07.351Z',
        })
      );
      writeFileSync(
        join(f.team, 'launch-freshness.json'),
        JSON.stringify({ version: 1, teamName: f.teamName, kind: 'stop', stopId })
      );
      const record = join(f.team, 'stop-cold-custody-release.json');
      const live = spawn(
        process.execPath,
        ['-e', 'setInterval(() => {}, 1000)', '--', '--team-name', f.teamName],
        { stdio: 'ignore' }
      );
      const exited = once(live, 'exit');
      try {
        await once(live, 'spawn');
        await expect(f.source.describe()).rejects.toMatchObject({
          reason: 'native-custody-unverified',
        });
        expect(existsSync(record)).toBe(false);
      } finally {
        live.kill('SIGKILL');
        await exited;
      }
      const header = await f.source.describe();
      expect(JSON.parse(readFileSync(record, 'utf8'))).toMatchObject({
        state: 'released',
        teamName: f.teamName,
        stopId,
      });
      expect(await f.source.describe()).toEqual(header);
      const snapshot = await exportStoppedTeam(f.source);
      expect(snapshot.header).toEqual(header);
      // Unverified retained WorkSync keeps the original hold despite process absence.
      rmSync(record);
      mkdirSync(join(f.team, '.member-work-sync'));
      writeFileSync(join(f.team, '.member-work-sync', 'TEST-unknown.json'), '{}');
      await expect(f.source.describe()).rejects.toMatchObject({
        reason: 'native-custody-unverified',
      });
      expect(existsSync(record)).toBe(false);
      // Release needs explicit census success, not an absent diagnostic stage.
      const rethrown = new Error('TEST-rethrown-census-failure');
      for (const fail of [
        () => {
          // eslint-disable-next-line @typescript-eslint/only-throw-error -- a non-object failure is the case under test
          throw 'TEST-non-object-census-failure';
        },
        () => {
          throw rethrown;
        },
      ]) {
        workSyncCensus.fail = fail as () => never;
        try {
          await expect(f.source.describe()).rejects.toMatchObject({
            reason: 'native-custody-unverified',
          });
        } finally {
          workSyncCensus.fail = undefined;
        }
        expect(existsSync(record)).toBe(false);
      }
      // A dangling WorkSync symlink is not an absent WorkSync.
      rmSync(join(f.team, '.member-work-sync'), { recursive: true });
      symlinkSync(join(f.team, 'TEST-missing-work-sync'), join(f.team, '.member-work-sync'));
      await expect(f.source.describe()).rejects.toMatchObject({
        reason: 'native-custody-unverified',
      });
      expect(existsSync(record)).toBe(false);
    }
  );
});
