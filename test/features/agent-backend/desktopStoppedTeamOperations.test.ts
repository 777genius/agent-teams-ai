// @vitest-environment node
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { legacyStoppedSourceOperationKey } from '../../../src/features/agent-backend/main';
import { TeamProjectContextRegistry } from '../../../src/features/team-project-context/main';
import { createDesktopStoppedTeamOperations } from '../../../src/main/composition/createDesktopStoppedTeamOperations';
import {
  configureLegacyLaunchAdmission,
  withLegacyLaunchAdmission,
} from '../../../src/main/services/runtime/LegacyLaunchAdmission';
import { ensureLegacyColdCustodyRelease } from '../../../src/main/services/team/provisioning/LegacyColdCustodyRelease';
import { claimTeamForThisProfile } from '../../../src/main/services/team/provisioning/TeamProvisioningProfileOwnership';
import { TeamProvisioningService } from '../../../src/main/services/team/TeamProvisioningService';
import { addLogSink } from '../../../src/shared/utils/logger';

import type { StoppedTeamImportResult } from '../../../src/features/agent-backend/contracts';
import type {
  CapturedLegacyStoppedSource,
  DesktopBackendFeature,
} from '../../../src/features/agent-backend/main';

const state = vi.hoisted(() => ({
  root: '/TEST-unconfigured',
  import: vi.fn<() => Promise<StoppedTeamImportResult>>(),
}));
vi.mock('@main/utils/pathDecoder', async (original) => ({
  ...(await original<typeof import('../../../src/main/utils/pathDecoder')>()),
  getClaudeBasePath: () => join(state.root, 'claude'),
  getTeamsBasePath: () => join(state.root, 'claude', 'teams'),
  getTasksBasePath: () => join(state.root, 'claude', 'tasks'),
  getAppDataPath: () => join(state.root, 'app'),
}));
vi.mock('@features/agent-backend/main', async (original) => ({
  ...(await original<typeof import('../../../src/features/agent-backend/main')>()),
  importStoppedLegacyTeam: () => state.import(),
}));
const roots: string[] = [];
afterEach(() => {
  configureLegacyLaunchAdmission((_team, operation) => operation(() => undefined));
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
  vi.clearAllMocks();
});
function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { resolve, promise };
}
function fixture() {
  state.root = realpathSync(mkdtempSync(join(tmpdir(), 'TEST-stopped-operations-')));
  roots.push(state.root);
  const teamName = 'test-legacy';
  mkdirSync(join(state.root, 'claude', 'teams', teamName), { recursive: true });
  let shell: { feature: DesktopBackendFeature; selected: boolean } = {
    feature: {} as DesktopBackendFeature,
    selected: false,
  };
  const owner = createDesktopStoppedTeamOperations(() => shell);
  // The import result below is a finite controlled owner callback, not native release evidence.
  owner.configure(
    { backup: {} as never, data: {} as never, provisioning: {} as never },
    () => true
  );
  const selectedHost = {
    feature: {} as DesktopBackendFeature,
    selected: true,
  };
  return {
    owner,
    teamName,
    importTeam: (selectedTeamName = teamName) => {
      shell = selectedHost;
      return owner.import(
        selectedHost,
        'local',
        { action: 'prepare', teamName: selectedTeamName },
        () => true
      );
    },
    selectLegacy: () => {
      shell = { feature: {} as DesktopBackendFeature, selected: false };
    },
    selectHost: () => {
      shell = selectedHost;
    },
  };
}
function sourceFixture() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'TEST-stopped-source-key-')));
  roots.push(root);
  const team = join(root, 'teams', 'test-legacy');
  mkdirSync(team, { recursive: true });
  let current = true;
  const source: CapturedLegacyStoppedSource = {
    sourceId: 'TEST-context-one-source',
    sourceOwnerId: 'TEST-context-one-owner',
    contextId: 'TEST-context-one',
    teamName: 'test-legacy',
    roots: [{ category: 'team', path: team }],
    isCurrent: () => current,
  };
  return {
    root,
    team,
    source,
    retire: () => {
      current = false;
    },
  };
}

describe('legacy stopped source operation key', () => {
  it('uses one physical key across different context/profile receipt identities', () => {
    const f = sourceFixture();
    const alias = {
      ...f.source,
      sourceId: 'TEST-context-two-source',
      sourceOwnerId: 'TEST-context-two-owner',
      contextId: 'TEST-context-two',
    };
    expect(legacyStoppedSourceOperationKey(f.source)).toBe(legacyStoppedSourceOperationKey(alias));
  });

  it.skipIf(process.platform === 'win32')(
    'canonicalizes parent path aliases but refuses a symlink Team',
    () => {
      const f = sourceFixture(),
        aliasRoot = join(f.root, 'TEST-teams-alias');
      symlinkSync(join(f.root, 'teams'), aliasRoot);
      expect(
        legacyStoppedSourceOperationKey({
          ...f.source,
          roots: [{ category: 'team', path: join(aliasRoot, f.source.teamName) }],
        })
      ).toBe(legacyStoppedSourceOperationKey(f.source));
      const linkedTeam = join(f.root, 'TEST-linked-team');
      symlinkSync(f.team, linkedTeam);
      expect(() =>
        legacyStoppedSourceOperationKey({
          ...f.source,
          roots: [{ category: 'team', path: linkedTeam }],
        })
      ).toThrow();
    }
  );

  it('rejects a replaced physical source even if its Team name still exists', () => {
    const f = sourceFixture();
    f.retire();
    expect(() => legacyStoppedSourceOperationKey(f.source)).toThrow();
  });
});

describe('legacy Launch admission versus stopped import', () => {
  it('refuses a legacy Launch while Host is selected', async () => {
    const f = fixture(),
      launch = vi.fn(() => Promise.resolve('TEST'));
    f.selectHost();
    await expect(withLegacyLaunchAdmission(f.teamName, launch)).rejects.toMatchObject({
      reason: 'not-eligible',
    });
    expect(launch).not.toHaveBeenCalled();
    await f.owner.shutdown();
  });

  it('rechecks selected Host while a no-Host legacy Launch waits behind an import', async () => {
    const f = fixture(),
      entered = deferred(),
      gate = deferred(),
      launch = vi.fn(() => Promise.resolve('TEST'));
    state.import.mockImplementationOnce(async () => {
      entered.resolve();
      await gate.promise;
      return { ok: false, reason: 'held', outcome: 'not-dispatched' };
    });
    const importing = f.importTeam();
    await entered.promise;
    f.selectLegacy();
    const launching = withLegacyLaunchAdmission(f.teamName, launch);
    f.selectHost();
    gate.resolve();
    await importing;
    await expect(launching).rejects.toMatchObject({ reason: 'not-eligible' });
    expect(launch).not.toHaveBeenCalled();
    await f.owner.shutdown();
  });

  it('keeps the existing direct service API when Host is not selected', async () => {
    const f = fixture(),
      launch = vi.fn(() => Promise.resolve({ runId: 'TEST-legacy' }));
    expect(await withLegacyLaunchAdmission(f.teamName, launch)).toEqual({
      runId: 'TEST-legacy',
    });
    expect(launch).toHaveBeenCalledTimes(1);
    await f.owner.shutdown();
  });

  it('refuses a legacy Launch queued behind an import once shutdown seals the source queue', async () => {
    const f = fixture(),
      entered = deferred(),
      gate = deferred(),
      launch = vi.fn(() => Promise.resolve('TEST'));
    state.import.mockImplementationOnce(async () => {
      entered.resolve();
      await gate.promise;
      return { ok: false, reason: 'held', outcome: 'not-dispatched' };
    });
    const importing = f.importTeam();
    await entered.promise;
    f.selectLegacy();
    const launching = withLegacyLaunchAdmission(f.teamName, launch);
    const shutdown = f.owner.shutdown();
    gate.resolve();
    await importing;
    await shutdown;
    await expect(launching).rejects.toMatchObject({ reason: 'unavailable' });
    expect(launch).not.toHaveBeenCalled();
  });

  it('guards the actual legacy service after its awaited lifecycle barriers', async () => {
    const f = fixture(),
      entered = deferred(),
      gate = deferred(),
      launch = vi.fn(() => Promise.resolve({ runId: 'TEST-legacy' }));
    const receiver = {
      withLaunchAdmission: (operation: () => Promise<unknown>) => operation(),
      waitForOpenCodeAggregatePrimaryRestart: async () => {
        entered.resolve();
        await gate.promise;
      },
      waitForMemberLifecycleOperations: vi.fn(() => Promise.resolve()),
      requestAdmissionBoundary: { launchTeam: launch },
    };
    const launching = Reflect.apply(TeamProvisioningService.prototype.launchTeam, receiver, [
      { teamName: f.teamName, cwd: '/TEST/project' },
      vi.fn(),
    ]);
    await entered.promise;
    f.selectHost();
    gate.resolve();
    await expect(launching).rejects.toMatchObject({ reason: 'not-eligible' });
    expect(launch).not.toHaveBeenCalled();
    expect(receiver.waitForMemberLifecycleOperations).not.toHaveBeenCalled();
    await f.owner.shutdown();
  });
});

describe('actual Main stopped import refusal diagnostics', () => {
  it('keeps missing owner held and records only the closed boundary', async () => {
    const f = fixture();
    const observations: unknown[][] = [];
    const removeSink = addLogSink((entry) => {
      if (entry.namespace === 'StoppedTeamImport') observations.push([...entry.args]);
    });
    try {
      f.owner.clearOwners();
      expect(await f.importTeam()).toEqual({
        ok: false,
        reason: 'held',
        outcome: 'not-dispatched',
      });
      expect(state.import).not.toHaveBeenCalled();
      expect(observations).toEqual([
        [
          'Stopped Team import refusal',
          {
            source: 'desktop',
            phase: 'source-owner',
            category: 'unavailable',
            outcome: 'not-dispatched',
          },
        ],
      ]);
      expect(JSON.stringify(observations)).not.toContain(f.teamName);
      expect(JSON.stringify(observations)).not.toContain(state.root);
    } finally {
      removeSink();
      await f.owner.shutdown();
    }
  });

  it('preserves a queued application rejection without a second attempt', async () => {
    const f = fixture();
    const observations: unknown[][] = [];
    const removeSink = addLogSink((entry) => {
      if (entry.namespace === 'StoppedTeamImport') observations.push([...entry.args]);
    });
    state.import.mockRejectedValueOnce(
      Object.assign(new Error('PRIVATE-application-path-token'), { code: 'EACCES' })
    );
    try {
      expect(await f.importTeam()).toEqual({
        ok: false,
        reason: 'held',
        outcome: 'not-dispatched',
      });
      expect(state.import).toHaveBeenCalledTimes(1);
      expect(observations).toEqual([
        [
          'Stopped Team import refusal',
          {
            source: 'desktop',
            phase: 'application',
            category: 'denied',
            outcome: 'not-dispatched',
          },
        ],
      ]);
      expect(JSON.stringify(observations)).not.toContain('PRIVATE');
    } finally {
      removeSink();
      await f.owner.shutdown();
    }
  });

  it('refuses a stopped-import request naming an owned physical project alias', async () => {
    const f = fixture();
    const teamsBasePath = join(state.root, 'claude', 'teams');
    const projectPath = join(state.root, 'TEST-project');
    mkdirSync(projectPath);
    await claimTeamForThisProfile({ teamsBasePath, teamName: f.teamName, reason: 'create' });
    const context = await TeamProjectContextRegistry.fromCurrentApp().reserve(
      f.teamName,
      projectPath
    );
    mkdirSync(join(teamsBasePath, context.executionTeamName));
    await claimTeamForThisProfile({
      teamsBasePath,
      teamName: context.executionTeamName,
      reason: 'create',
    });
    try {
      expect(await f.importTeam(context.executionTeamName)).toEqual({
        ok: false,
        reason: 'held',
        outcome: 'not-dispatched',
      });
      expect(state.import).not.toHaveBeenCalled();
    } finally {
      await f.owner.shutdown();
    }
  });
});

describe('cold custody fence between stopped import and legacy Launch', () => {
  const record = (teamName: string) =>
    join(state.root, 'claude', 'teams', teamName, 'stop-cold-custody-release.json');
  const writeRecord = (teamName: string, nonce: string, ownerPid = process.pid) =>
    writeFileSync(
      record(teamName),
      JSON.stringify({
        version: 1,
        kind: 'cold-process-absence',
        state: 'released',
        teamName,
        nonce,
        ownerPid,
      })
    );

  it('refuses legacy Launch with an explained manual exit while a cold record exists', async () => {
    const f = fixture(),
      launch = vi.fn(() => Promise.resolve('TEST'));
    writeRecord(f.teamName, 'TEST-released');
    await expect(withLegacyLaunchAdmission(f.teamName, launch)).rejects.toMatchObject({
      code: 'LEGACY_COLD_CUSTODY_FENCE',
      state: 'released',
      message: expect.stringContaining(record(f.teamName)),
    });
    writeFileSync(record(f.teamName), '{TEST-torn');
    await expect(withLegacyLaunchAdmission(f.teamName, launch)).rejects.toMatchObject({
      state: 'unreadable',
    });
    expect(launch).not.toHaveBeenCalled();
    rmSync(record(f.teamName));
    expect(await withLegacyLaunchAdmission(f.teamName, launch)).toBe('TEST');
    await f.owner.shutdown();
  });

  // Publication goes through the real owner with a controlled process table.
  const publish = (teamName: string) => {
    const team = join(state.root, 'claude', 'teams', teamName);
    mkdirSync(team, { recursive: true });
    const stopId = `TEST-stop-${teamName}`;
    writeFileSync(
      join(team, 'launch-stopped.json'),
      JSON.stringify({ version: 1, teamName, stopId, stoppedAt: '2026-10-23T23:24:07.351Z' })
    );
    writeFileSync(
      join(team, 'launch-freshness.json'),
      JSON.stringify({ version: 1, teamName, kind: 'stop', stopId })
    );
    return ensureLegacyColdCustodyRelease(team, teamName, {
      probe: {
        platform: 'linux',
        selfPid: process.pid,
        appExecutable: null,
        readProcessTable: () => [
          { pid: 1, parentPid: 0, startedAtMs: 0, command: '/sbin/init', cwd: '/' },
        ],
      },
    });
  };
  const CHILD = 'test-legacy-child';

  it('withdraws every family record published by an import the Host did not receive', async () => {
    const f = fixture();
    const importing = (result: StoppedTeamImportResult) => () => {
      expect(publish(f.teamName)).not.toBeNull();
      expect(publish(CHILD)).not.toBeNull();
      return Promise.resolve(result);
    };
    state.import.mockImplementationOnce(
      importing({ ok: false, reason: 'native-custody-unverified', outcome: 'not-dispatched' })
    );
    await f.importTeam();
    expect(existsSync(record(f.teamName))).toBe(false);
    expect(existsSync(record(CHILD))).toBe(false);
    state.import.mockImplementationOnce(() => {
      publish(f.teamName);
      return Promise.reject(new Error('TEST-import-threw'));
    });
    await f.importTeam();
    expect(existsSync(record(f.teamName))).toBe(false);
    // An effect the Host may have received keeps the fences.
    state.import.mockImplementationOnce(
      importing({ ok: false, reason: 'unknown', outcome: 'unknown' })
    );
    await f.importTeam();
    expect(existsSync(record(f.teamName))).toBe(true);
    expect(existsSync(record(CHILD))).toBe(true);
    // A record that existed before this import stays even if the import is refused.
    state.import.mockImplementationOnce(() =>
      Promise.resolve({ ok: false, reason: 'held', outcome: 'not-dispatched' })
    );
    await f.importTeam();
    expect(existsSync(record(f.teamName))).toBe(true);
    await f.owner.shutdown();
  });

  it('a refused direct import of a family child never withdraws the family import record', async () => {
    const f = fixture();
    mkdirSync(join(state.root, 'claude', 'teams', CHILD), { recursive: true });
    const childEntered = deferred(),
      familyPublished = deferred();
    state.import.mockImplementation(async () => {
      if (state.import.mock.calls.length === 1) {
        // Direct child import under its own queue key starts first and is refused late.
        childEntered.resolve();
        await familyPublished.promise;
        return { ok: false, reason: 'held', outcome: 'not-dispatched' };
      }
      // Family import under the parent key publishes the parent and child records meanwhile.
      publish(f.teamName);
      publish(CHILD);
      familyPublished.resolve();
      return { ok: true, selection: 'TEST-family' };
    });
    const child = f.importTeam(CHILD);
    await childEntered.promise;
    await f.importTeam();
    await child;
    expect(existsSync(record(f.teamName))).toBe(true);
    expect(existsSync(record(CHILD))).toBe(true);
    state.import.mockReset();
    await f.owner.shutdown();
  });

  it('a family import that reused a child record keeps it after the creating child import is refused', async () => {
    const f = fixture();
    mkdirSync(join(state.root, 'claude', 'teams', CHILD), { recursive: true });
    const childPublished = deferred(),
      familyAccepted = deferred();
    state.import.mockImplementation(async () => {
      if (state.import.mock.calls.length === 1) {
        // Direct child import creates the child record, then is refused after the family is accepted.
        expect(publish(CHILD)).not.toBeNull();
        childPublished.resolve();
        await familyAccepted.promise;
        return { ok: false, reason: 'held', outcome: 'not-dispatched' };
      }
      // Family import under the parent key re-verifies and relies on the same child record.
      publish(f.teamName);
      expect(publish(CHILD)).not.toBeNull();
      return { ok: true, selection: 'TEST-family' };
    });
    const child = f.importTeam(CHILD);
    await childPublished.promise;
    await f.importTeam();
    familyAccepted.resolve();
    await child;
    expect(existsSync(record(f.teamName))).toBe(true);
    expect(existsSync(record(CHILD))).toBe(true);
    state.import.mockReset();
    await f.owner.shutdown();
  });

  it('withdraws a shared record only after every relying import was refused', async () => {
    const f = fixture();
    mkdirSync(join(state.root, 'claude', 'teams', CHILD), { recursive: true });
    const childPublished = deferred(),
      familyRefused = deferred();
    state.import.mockImplementation(async () => {
      if (state.import.mock.calls.length === 1) {
        publish(CHILD);
        childPublished.resolve();
        await familyRefused.promise;
        // The family import is done, but this operation still relies on the record.
        expect(existsSync(record(CHILD))).toBe(true);
        return { ok: false, reason: 'held', outcome: 'not-dispatched' };
      }
      publish(CHILD);
      return { ok: false, reason: 'held', outcome: 'not-dispatched' };
    });
    const child = f.importTeam(CHILD);
    await childPublished.promise;
    await f.importTeam();
    familyRefused.resolve();
    await child;
    expect(existsSync(record(CHILD))).toBe(false);
    state.import.mockReset();
    await f.owner.shutdown();
  });
});
