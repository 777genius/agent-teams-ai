import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { createTeamProvisioningBootstrapTranscriptFacadeFromService } from '../../../../src/main/services/team/provisioning/TeamProvisioningBootstrapTranscriptFacade';
import { TeamTranscriptSourceLocator } from '../../../../src/main/services/team/taskLogs/discovery/TeamTranscriptSourceLocator';
import { TeamConfigReader } from '../../../../src/main/services/team/TeamConfigReader';
import { TeamInboxReader } from '../../../../src/main/services/team/TeamInboxReader';
import { TeamMemberLogsFinder } from '../../../../src/main/services/team/TeamMemberLogsFinder';
import { TeamMembersMetaStore } from '../../../../src/main/services/team/TeamMembersMetaStore';
import { TeamTranscriptProjectResolver } from '../../../../src/main/services/team/TeamTranscriptProjectResolver';
import { encodePath, setClaudeBasePathOverride } from '../../../../src/main/utils/pathDecoder';
import { snapshotDirectoryTree } from '../../../helpers/directorySnapshot';

import { restrictTeamFileWritePolicy } from '../../../../src/main/services/team/teamFileWritePolicy';

import type { TeamFileWritePolicy } from '../../../../src/main/services/team/teamFileWritePolicy';
import type { LegacySourceWriteAdmissionPolicy } from '@agent-teams/legacy-agent-host/lifecycle';
import type { TeamConfig } from '../../../../src/shared/types/team';

// The teams directory is shared with other app profiles and native sessions. A resolver
// that may not write a team's files still resolves it fully, but leaves every byte of the
// shared tree as it was.
describe('TeamTranscriptProjectResolver for teams it may not write', () => {
  let tmpDir: string | null = null;
  const originalAffinityIndexEnv = process.env.CLAUDE_TEAM_TRANSCRIPT_AFFINITY_INDEX;
  const readOnly: TeamFileWritePolicy = () => Promise.resolve(false);
  const writeOwnTeamFiles: TeamFileWritePolicy = () => Promise.resolve(true);

  afterEach(async () => {
    setClaudeBasePathOverride(null);
    if (originalAffinityIndexEnv == null) {
      delete process.env.CLAUDE_TEAM_TRANSCRIPT_AFFINITY_INDEX;
    } else {
      process.env.CLAUDE_TEAM_TRANSCRIPT_AFFINITY_INDEX = originalAffinityIndexEnv;
    }
    if (tmpDir) {
      await fs.rm(tmpDir, { recursive: true, force: true });
      tmpDir = null;
    }
  });

  async function setupClaudeRoot(): Promise<string> {
    delete process.env.CLAUDE_TEAM_TRANSCRIPT_AFFINITY_INDEX;
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'team-transcript-foreign-teams-'));
    setClaudeBasePathOverride(tmpDir);
    await fs.mkdir(path.join(tmpDir, 'teams'), { recursive: true });
    await fs.mkdir(path.join(tmpDir, 'projects'), { recursive: true });
    return tmpDir;
  }

  function configPath(teamName: string): string {
    return path.join(tmpDir!, 'teams', teamName, 'config.json');
  }

  async function writeTeamConfig(teamName: string, config: TeamConfig): Promise<void> {
    await fs.mkdir(path.dirname(configPath(teamName)), { recursive: true });
    await fs.writeFile(configPath(teamName), JSON.stringify(config, null, 2), 'utf8');
  }

  function affinityIndexPath(teamName: string, projectPath: string): string {
    return path.join(
      tmpDir!,
      'teams',
      teamName,
      'cache',
      'transcript-affinity',
      `${encodeURIComponent(encodePath(projectPath))}.json`
    );
  }

  async function readIndexedFileNames(teamName: string, projectPath: string): Promise<string[]> {
    const raw = await fs.readFile(affinityIndexPath(teamName, projectPath), 'utf8');
    return Object.keys((JSON.parse(raw) as { entries: Record<string, unknown> }).entries).sort();
  }

  async function writeTeamTranscript(
    projectPath: string,
    sessionId: string,
    teamName: string
  ): Promise<void> {
    const projectDir = path.join(tmpDir!, 'projects', encodePath(projectPath));
    await fs.mkdir(projectDir, { recursive: true });
    await fs.writeFile(
      path.join(projectDir, `${sessionId}.jsonl`),
      `${JSON.stringify({
        type: 'user',
        timestamp: '2026-04-18T10:00:00.000Z',
        cwd: projectPath,
        message: {
          role: 'user',
          content: [
            { type: 'text', text: `Current durable team context:\n- Team name: ${teamName}` },
          ],
        },
      })}\n`,
      'utf8'
    );
  }

  async function setupTeamWithTranscript(teamName: string, projectPath: string): Promise<void> {
    await writeTeamTranscript(projectPath, 'indexed-session', teamName);
    await writeTeamConfig(teamName, {
      name: teamName,
      projectPath,
      members: [{ name: 'team-lead', agentType: 'team-lead', cwd: projectPath }],
    });
  }

  /** The owning profile indexed the team earlier; a transcript written since makes it stale. */
  async function setupTeamWithStaleIndex(teamName: string, projectPath: string): Promise<void> {
    await setupTeamWithTranscript(teamName, projectPath);
    await new TeamTranscriptProjectResolver(writeOwnTeamFiles).getContext(teamName, {
      forceRefresh: true,
    });
    await expect(readIndexedFileNames(teamName, projectPath)).resolves.toEqual([
      'indexed-session.jsonl',
    ]);
    await writeTeamTranscript(projectPath, 'new-session', teamName);
  }

  it('finds a new transcript of another team through its stale index without rewriting it', async () => {
    const root = await setupClaudeRoot();
    const teamName = 'other-profile-team';
    const projectPath = '/Users/test/other-profile';
    await setupTeamWithStaleIndex(teamName, projectPath);
    const before = await snapshotDirectoryTree(root);
    const canWriteTeamFiles = vi.fn(readOnly);

    const context = await new TeamTranscriptProjectResolver(canWriteTeamFiles).getContext(
      teamName,
      { forceRefresh: true }
    );

    expect(context?.sessionIds).toEqual(expect.arrayContaining(['indexed-session', 'new-session']));
    expect(canWriteTeamFiles).toHaveBeenCalledWith(teamName);
    expect(await snapshotDirectoryTree(root)).toEqual(before);
  });

  function readOnlySource(teamName: string): LegacySourceWriteAdmissionPolicy {
    return {
      capture: () => ({
        kind: 'read-only',
        sourceKey: teamName,
        assertOwnerCurrent: () => undefined,
      }),
      current: () => {
        throw new Error('read only');
      },
      bindExecution: () => {
        throw new Error('read only');
      },
    };
  }

  it('reads an owned stopped source without writing its stale index', async () => {
    const root = await setupClaudeRoot();
    const teamName = 'owned-stopped-source';
    const projectPath = '/Users/test/stopped-source';
    await setupTeamWithStaleIndex(teamName, projectPath);
    const before = await snapshotDirectoryTree(root);
    const source = readOnlySource(teamName);
    const policy = restrictTeamFileWritePolicy(() => Promise.resolve(true), () => source);
    const context = await new TeamTranscriptProjectResolver(policy).getContext(teamName);
    expect(context?.sessionIds).toEqual(expect.arrayContaining(['indexed-session', 'new-session']));
    expect(await snapshotDirectoryTree(root)).toEqual(before);
  });

  it('keeps the source read only when its admission changes during profile verification', async () => {
    const root = await setupClaudeRoot();
    const teamName = 'source-owner-changed';
    await setupTeamWithStaleIndex(teamName, '/Users/test/owner-change');
    const before = await snapshotDirectoryTree(root);
    let source: LegacySourceWriteAdmissionPolicy | undefined;
    const policy = restrictTeamFileWritePolicy(async () => {
      source = readOnlySource(teamName);
      return true;
    }, () => source);
    const context = await new TeamTranscriptProjectResolver(policy).getContext(teamName);
    expect(context?.sessionIds).toEqual(expect.arrayContaining(['indexed-session', 'new-session']));
    expect(await snapshotDirectoryTree(root)).toEqual(before);
  });

  it('still updates the stale index of a team this profile manages', async () => {
    await setupClaudeRoot();
    const teamName = 'own-profile-team';
    const projectPath = '/Users/test/own-profile';
    await setupTeamWithStaleIndex(teamName, projectPath);

    const context = await new TeamTranscriptProjectResolver(writeOwnTeamFiles).getContext(
      teamName,
      { forceRefresh: true }
    );

    expect(context?.sessionIds).toEqual(expect.arrayContaining(['indexed-session', 'new-session']));
    await expect(readIndexedFileNames(teamName, projectPath)).resolves.toEqual([
      'indexed-session.jsonl',
      'new-session.jsonl',
    ]);
  });

  it('does not create a cache directory for another team that has no index', async () => {
    const root = await setupClaudeRoot();
    const teamName = 'unindexed-other-team';
    await setupTeamWithTranscript(teamName, '/Users/test/unindexed-other');
    const before = await snapshotDirectoryTree(root);

    const context = await new TeamTranscriptProjectResolver(readOnly).getContext(teamName, {
      forceRefresh: true,
    });

    expect(context?.sessionIds).toContain('indexed-session');
    await expect(fs.access(path.join(root, 'teams', teamName, 'cache'))).rejects.toMatchObject({
      code: 'ENOENT',
    });
    expect(await snapshotDirectoryTree(root)).toEqual(before);
  });

  it('leaves a corrupt index of another team in place', async () => {
    const root = await setupClaudeRoot();
    const teamName = 'corrupt-index-other-team';
    const projectPath = '/Users/test/corrupt-index-other';
    await setupTeamWithTranscript(teamName, projectPath);
    const indexPath = affinityIndexPath(teamName, projectPath);
    await fs.mkdir(path.dirname(indexPath), { recursive: true });
    await fs.writeFile(indexPath, '{not-json', 'utf8');
    const before = await snapshotDirectoryTree(root);

    const context = await new TeamTranscriptProjectResolver(readOnly).getContext(teamName, {
      forceRefresh: true,
    });

    expect(context?.sessionIds).toContain('indexed-session');
    await expect(fs.readFile(indexPath, 'utf8')).resolves.toBe('{not-json');
    expect(await snapshotDirectoryTree(root)).toEqual(before);
  });

  it('replaces a corrupt index of a team this profile manages', async () => {
    await setupClaudeRoot();
    const teamName = 'corrupt-index-own-team';
    const projectPath = '/Users/test/corrupt-index-own';
    await setupTeamWithTranscript(teamName, projectPath);
    const indexPath = affinityIndexPath(teamName, projectPath);
    await fs.mkdir(path.dirname(indexPath), { recursive: true });
    await fs.writeFile(indexPath, '{not-json', 'utf8');

    await new TeamTranscriptProjectResolver(writeOwnTeamFiles).getContext(teamName, {
      forceRefresh: true,
    });

    await expect(readIndexedFileNames(teamName, projectPath)).resolves.toEqual([
      'indexed-session.jsonl',
    ]);
  });

  it.each<[string, TeamFileWritePolicy]>([
    ['rejects', () => Promise.reject(new Error('ownership is unavailable'))],
    [
      'throws',
      () => {
        throw new Error('ownership is unavailable');
      },
    ],
    ['answers anything but true', () => Promise.resolve('yes' as unknown as boolean)],
  ])('treats a write policy that %s as read only', async (_label, canWriteTeamFiles) => {
    const root = await setupClaudeRoot();
    const teamName = 'unknown-owner-team';
    await setupTeamWithTranscript(teamName, '/Users/test/unknown-owner');
    const before = await snapshotDirectoryTree(root);

    const context = await new TeamTranscriptProjectResolver(canWriteTeamFiles).getContext(
      teamName,
      { forceRefresh: true }
    );

    expect(context?.sessionIds).toContain('indexed-session');
    expect(await snapshotDirectoryTree(root)).toEqual(before);
  });

  describe('when the exact lead session exists only in a renamed project', () => {
    const teamName = 'renamed-project-team';
    const staleProjectPath = '/Users/test/hookplex';
    const repairedProjectPath = '/Users/test/plugin-kit-ai';
    const leadSessionId = 'lead-1';

    async function setupRenamedProject(): Promise<{ root: string; repairedProjectDir: string }> {
      const root = await setupClaudeRoot();
      await fs.mkdir(path.join(root, 'projects', encodePath(staleProjectPath)), {
        recursive: true,
      });
      const repairedProjectDir = path.join(root, 'projects', encodePath(repairedProjectPath));
      await fs.mkdir(repairedProjectDir, { recursive: true });
      await fs.writeFile(
        path.join(repairedProjectDir, `${leadSessionId}.jsonl`),
        `${JSON.stringify({
          type: 'assistant',
          timestamp: '2026-04-18T10:00:00.000Z',
          cwd: repairedProjectPath,
          message: { role: 'assistant', content: [{ type: 'text', text: 'probe' }] },
        })}\n`,
        'utf8'
      );
      await writeTeamConfig(teamName, {
        name: 'My Team',
        projectPath: staleProjectPath,
        leadSessionId,
        members: [{ name: 'team-lead', agentType: 'team-lead', cwd: repairedProjectPath }],
      });
      return { root, repairedProjectDir };
    }

    it('resolves another team to the renamed project without repairing its config.json', async () => {
      const { root, repairedProjectDir } = await setupRenamedProject();
      const configBefore = await fs.readFile(configPath(teamName));
      const before = await snapshotDirectoryTree(root);

      const context = await new TeamTranscriptProjectResolver(readOnly).getContext(teamName);

      expect(context?.projectDir).toBe(repairedProjectDir);
      expect(context?.config.projectPath).toBe(repairedProjectPath);
      expect(context?.sessionIds).toContain(leadSessionId);
      expect((await fs.readFile(configPath(teamName))).equals(configBefore)).toBe(true);
      expect(await snapshotDirectoryTree(root)).toEqual(before);
    });

    it('resolves an owned stopped source without repairing its config.json', async () => {
      const { root, repairedProjectDir } = await setupRenamedProject();
      const before = await snapshotDirectoryTree(root);
      const source = readOnlySource(teamName);
      const policy = restrictTeamFileWritePolicy(() => Promise.resolve(true), () => source);
      const context = await new TeamTranscriptProjectResolver(policy).getContext(teamName);
      expect(context?.projectDir).toBe(repairedProjectDir);
      expect(context?.config.projectPath).toBe(repairedProjectPath);
      expect(context?.sessionIds).toContain(leadSessionId);
      expect(await snapshotDirectoryTree(root)).toEqual(before);
    });

    it('repairs config.json of a team this profile manages', async () => {
      const { repairedProjectDir } = await setupRenamedProject();

      const context = await new TeamTranscriptProjectResolver(writeOwnTeamFiles).getContext(
        teamName
      );
      const persisted = JSON.parse(await fs.readFile(configPath(teamName), 'utf8')) as TeamConfig;

      expect(context?.projectDir).toBe(repairedProjectDir);
      expect(persisted.projectPath).toBe(repairedProjectPath);
      expect(persisted.projectPathHistory).toEqual([staleProjectPath]);
    });
  });

  // Worker threads build these lookups with their defaults: they cannot tell which teams
  // this profile manages, so the defaults must never write.
  describe('lookups built without a write policy', () => {
    it('TeamMemberLogsFinder reads a team with a stale index without writing it', async () => {
      const root = await setupClaudeRoot();
      const teamName = 'default-finder-team';
      await setupTeamWithStaleIndex(teamName, '/Users/test/default-finder');
      const before = await snapshotDirectoryTree(root);
      const getContext = vi.spyOn(TeamTranscriptProjectResolver.prototype, 'getContext');

      try {
        await new TeamMemberLogsFinder().listAttributedMemberFiles(teamName);

        expect(getContext.mock.calls.map(([name]) => name)).toContain(teamName);
        expect(await snapshotDirectoryTree(root)).toEqual(before);
      } finally {
        getContext.mockRestore();
      }
    });

    it('TeamTranscriptSourceLocator reads a team with a stale index without writing it', async () => {
      const root = await setupClaudeRoot();
      const teamName = 'default-locator-team';
      await setupTeamWithStaleIndex(teamName, '/Users/test/default-locator');
      const before = await snapshotDirectoryTree(root);

      const context = await new TeamTranscriptSourceLocator().getContext(teamName);

      expect(context?.transcriptFiles.map((filePath) => path.basename(filePath)).sort()).toEqual([
        'indexed-session.jsonl',
        'new-session.jsonl',
      ]);
      expect(await snapshotDirectoryTree(root)).toEqual(before);
    });
  });

  describe('bootstrap transcript facade', () => {
    function createFacade(isTeamManagedByThisProfile: (teamName: string) => Promise<boolean>) {
      const configReader = new TeamConfigReader();
      return createTeamProvisioningBootstrapTranscriptFacadeFromService(
        {
          runTracking: { getTrackedRunId: () => null },
          runtimeAdapterRunByTeam: new Map<string, unknown>(),
          configReader,
          inboxReader: new TeamInboxReader(),
          membersMetaStore: new TeamMembersMetaStore(),
          configFacade: { readConfigSnapshot: (name) => configReader.getConfigSnapshot(name) },
          isTeamManagedByThisProfile,
        },
        { nowIso: () => '2026-04-18T10:05:00.000Z' }
      );
    }

    // Each lookup the facade owns gets its own pair of teams, so a lookup that loses the
    // policy fails here even when the other one still has it.
    it.each([
      [
        'member logs',
        (facade: ReturnType<typeof createFacade>, teamName: string) =>
          facade.findBootstrapTranscriptOutcome(teamName, 'team-lead', null),
      ],
      [
        'retained Claude logs',
        (facade: ReturnType<typeof createFacade>, teamName: string) =>
          facade.getPersistedTranscriptClaudeLogs(teamName),
      ],
    ])('lets its %s lookup write only teams this profile manages', async (_label, lookUp) => {
      const root = await setupClaudeRoot();
      const ownTeam = 'bootstrap-own-team';
      const ownProjectPath = '/Users/test/bootstrap-own';
      const foreignTeam = 'bootstrap-foreign-team';
      await setupTeamWithStaleIndex(ownTeam, ownProjectPath);
      await setupTeamWithStaleIndex(foreignTeam, '/Users/test/bootstrap-foreign');
      const foreignTeamDir = path.join(root, 'teams', foreignTeam);
      const foreignBefore = await snapshotDirectoryTree(foreignTeamDir);
      const isTeamManagedByThisProfile = vi.fn(async (teamName: string) => teamName === ownTeam);
      const facade = createFacade(isTeamManagedByThisProfile);

      await lookUp(facade, foreignTeam);
      await lookUp(facade, ownTeam);

      expect(isTeamManagedByThisProfile).toHaveBeenCalledWith(foreignTeam);
      expect(await snapshotDirectoryTree(foreignTeamDir)).toEqual(foreignBefore);
      await expect(readIndexedFileNames(ownTeam, ownProjectPath)).resolves.toEqual([
        'indexed-session.jsonl',
        'new-session.jsonl',
      ]);
    });
  });
});
