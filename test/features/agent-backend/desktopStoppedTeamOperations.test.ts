// @vitest-environment node
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { digest } from '../../../packages/legacy-agent-host/dist/team/identity.js';
import { legacyStoppedSourceOperationKey } from '../../../src/features/agent-backend/main';
import { TeamProjectContextRegistry } from '../../../src/features/team-project-context/main';
import { createDesktopStoppedTeamOperations } from '../../../src/main/composition/createDesktopStoppedTeamOperations';
import {
  configureLegacyLaunchAdmission,
  withLegacyLaunchAdmission,
} from '../../../src/main/services/runtime/LegacyLaunchAdmission';
import { claimTeamForThisProfile } from '../../../src/main/services/team/provisioning/TeamProvisioningProfileOwnership';
import { TeamProvisioningService } from '../../../src/main/services/team/TeamProvisioningService';
import { addLogSink } from '../../../src/shared/utils/logger';

import type { StoppedTeamImportResult } from '../../../src/features/agent-backend/contracts';
import type {
  CapturedLegacyStoppedSource,
  DesktopBackendFeature,
  importStoppedLegacyTeam,
} from '../../../src/features/agent-backend/main';

type ImportOptions = Parameters<typeof importStoppedLegacyTeam>[0];
/** Stands in for the Host writing its import record for `commandId` into its store. */
function writeHostImportRecord(storageRoot: string, commandId: string): void {
  const imports = join(storageRoot, '.host-team-registry', 'imports');
  mkdirSync(imports, { recursive: true });
  writeFileSync(join(imports, `${digest(commandId)}.json`), '{}');
}

const state = vi.hoisted(() => ({
  root: '/TEST-unconfigured',
  import: vi.fn<(options: ImportOptions) => Promise<StoppedTeamImportResult>>(),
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
  importStoppedLegacyTeam: (options: ImportOptions) => state.import(options),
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

  it('refuses legacy Launch of a Team published to Host without touching its files', async () => {
    const f = fixture(),
      launch = vi.fn(() => Promise.resolve('TEST'));
    const team = join(state.root, 'claude', 'teams', f.teamName);
    const store = join(state.root, 'host-store');
    state.import.mockResolvedValueOnce({ ok: false, reason: 'held', outcome: 'not-dispatched' });
    await f.importTeam();
    f.selectLegacy();
    // A refused import leaves the original legacy Team launchable.
    await expect(withLegacyLaunchAdmission(f.teamName, launch)).resolves.toBe('TEST');
    state.import.mockImplementationOnce(async (options) => {
      await options.noteHostImport!('TEST-command', store);
      writeHostImportRecord(store, 'TEST-command');
      return { ok: true, selection: 'host-team:TEST' };
    });
    await expect(f.importTeam()).resolves.toMatchObject({ ok: true });
    expect(readdirSync(team)).toEqual([]);
    expect(readdirSync(join(state.root, 'app', 'stopped-import-published'))).toHaveLength(1);
    f.selectLegacy();
    await expect(withLegacyLaunchAdmission(f.teamName, launch)).rejects.toMatchObject({
      reason: 'imported-to-host',
      message: expect.stringContaining('moved to Host'),
    });
    expect(launch).toHaveBeenCalledOnce();
    await f.owner.shutdown();
  });

  it('refuses legacy Launch while Host holds the record whatever the outcome, and drops a note Host never saw', async () => {
    const notes = () => readdirSync(join(state.root, 'app', 'stopped-import-published'));
    for (const outcome of ['unknown', 'throws', 'never-reached-host', 'no-host-store'] as const) {
      const f = fixture(),
        launch = vi.fn(() => Promise.resolve('TEST')),
        store = join(state.root, 'host-store');
      state.import.mockImplementationOnce(async (options) => {
        await options.noteHostImport!('TEST-command', store);
        // Without its imports directory the Host store cannot prove the record absent.
        if (outcome === 'no-host-store')
          return { ok: false, reason: 'unknown', outcome: 'unknown' };
        if (outcome === 'never-reached-host') {
          mkdirSync(join(store, '.host-team-registry', 'imports'), { recursive: true });
          return { ok: false, reason: 'unknown', outcome: 'unknown' };
        }
        writeHostImportRecord(store, 'TEST-command');
        if (outcome === 'throws') throw new Error('TEST-crash');
        return { ok: false, reason: 'unknown', outcome: 'unknown' };
      });
      await f.importTeam();
      expect(notes()).toHaveLength(1);
      f.selectLegacy();
      if (outcome === 'never-reached-host') {
        // No manual step: the stale note is removed and the original launches as before.
        await expect(withLegacyLaunchAdmission(f.teamName, launch)).resolves.toBe('TEST');
        expect(notes()).toEqual([]);
      } else {
        await expect(withLegacyLaunchAdmission(f.teamName, launch)).rejects.toMatchObject({
          reason: 'imported-to-host',
        });
        expect(launch).not.toHaveBeenCalled();
        expect(notes()).toHaveLength(1);
      }
      await f.owner.shutdown();
    }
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
