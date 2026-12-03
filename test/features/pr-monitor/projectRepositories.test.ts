import { beforeEach, describe, expect, it, vi } from 'vitest';

import { projectRepositories } from '../../../src/features/pr-monitor/main/adapters/output/projectRepositories';

import type { ProjectContext } from '../../../src/features/pr-monitor/main/adapters/output/projectRepositories';
import type { RepositoryGroup } from '@main/types';

const identity = vi.hoisted(() => ({ resolve: vi.fn(), branch: vi.fn() }));
const localSources = vi.hoisted(() => ({
  membership: vi.fn(),
  observeWorktree: vi.fn(),
  observeSessions: vi.fn(),
}));
vi.mock('@main/services/parsing/GitIdentityResolver', () => ({
  gitIdentityResolver: { resolveIdentity: identity.resolve, getBranch: identity.branch },
}));
vi.mock('../../../src/features/pr-monitor/main/adapters/output/worktreeObservation', () => ({
  observeRegisteredWorktree: localSources.observeWorktree,
}));
vi.mock('../../../src/features/pr-monitor/main/adapters/output/registeredWorktrees', () => ({
  registeredRepositoryWorktrees: localSources.membership,
}));
vi.mock('../../../src/features/pr-monitor/main/adapters/output/sessionActivity', () => ({
  observeRegisteredSessions: localSources.observeSessions,
}));
const request = { contextId: 'local', projectId: 'TEST-project' };
const groups: RepositoryGroup[] = [
  {
    id: 'TEST-repository',
    name: 'TEST',
    identity: null,
    totalSessions: 0,
    worktrees: [
      {
        id: request.projectId,
        path: '/TEST/project',
        name: 'TEST',
        isMainWorktree: true,
        source: 'git',
        sessions: [],
        createdAt: 0,
      },
    ],
  },
];

beforeEach(() => {
  // These collector unit fixtures supply already verified members through the internal
  // Git membership boundary. Real singleton scanner groups are covered in the integration test.
  localSources.membership
    .mockReset()
    .mockImplementation(async (input: RepositoryGroup[], projectId: string) => {
      const members = input.find((group) =>
        group.worktrees.some((item) => item.id === projectId)
      )?.worktrees;
      return members
        ? {
            worktrees: members.slice(0, 20),
            coverage: members.length > 20 ? 'partial' : 'complete',
          }
        : null;
    });
});

describe('repository admission scope', () => {
  it.each(['abort', 'scope'] as const)(
    'discards membership that completes after %s retirement',
    async (retirement) => {
      let scope = {};
      const controller = new AbortController();
      const context: ProjectContext = {
        id: 'local',
        type: 'local',
        getDetailReadSource: () => scope,
        projectScanner: { scanWithWorktreeGrouping: async () => groups },
      };
      localSources.observeWorktree.mockClear();
      localSources.membership.mockImplementationOnce(async () => {
        if (retirement === 'abort') controller.abort();
        else scope = {};
        return { worktrees: groups[0]!.worktrees, coverage: 'complete' };
      });
      expect(
        await projectRepositories(() => context).observeWorktrees!(
          request,
          { provider: 'github', owner: 'TEST', repo: 'fixture' },
          controller.signal
        )
      ).toEqual({ worktrees: [], coverage: 'unavailable' });
      expect(localSources.observeWorktree).not.toHaveBeenCalled();
    }
  );

  it('preserves incomplete membership in session coverage even when the retained session source is complete', async () => {
    const scope = {};
    const context: ProjectContext = {
      id: 'local',
      type: 'local',
      getDetailReadSource: () => scope,
      projectScanner: {
        scanWithWorktreeGrouping: async () => groups,
        resolveSessionPath: async () => null,
        listSessionsPaginated: async () => ({ sessions: [], hasMore: false, nextCursor: null }),
      },
    };
    localSources.membership.mockResolvedValueOnce({
      worktrees: groups[0]!.worktrees,
      coverage: 'partial',
    });
    localSources.observeSessions
      .mockReset()
      .mockResolvedValue({ sessions: [], coverage: 'complete' });
    const result = await projectRepositories(() => context).observeSessions!(
      request,
      [
        {
          worktreeId: request.projectId,
          label: 'TEST',
          branch: 'feature',
          headSha: 'a'.repeat(40),
          upstream: null,
          uncommitted: 0,
          observedAt: new Date().toISOString(),
        },
      ],
      new AbortController().signal
    );
    expect(result.sessionCoverage).toBe('partial');
    expect(localSources.observeSessions).toHaveBeenCalledOnce();
  });

  it('observes native processes without requiring a transcript and fences a late scope change', async () => {
    const root = await realpath(await mkdtemp(path.join(tmpdir(), 'TEST-pr-monitor-repository-')));
    try {
      let scope = {};
      const context: ProjectContext = {
        id: 'local',
        type: 'local',
        getDetailReadSource: () => scope,
        projectScanner: {
          scanWithWorktreeGrouping: async () => [
            {
              ...groups[0]!,
              worktrees: [{ ...groups[0]!.worktrees[0]!, path: root }],
            },
          ],
        },
      };
      identity.branch.mockResolvedValue('feature');
      let retire = false;
      const read = vi.fn(async () => {
        if (retire) scope = {};
        return {
          coverage: 'complete' as const,
          processes: [
            {
              pid: 123,
              parentPid: 1,
              cwd: root,
              command: 'claude TEST',
              startedAt: Date.now() - 1_000,
              startIdentity: 'birth:123',
            },
          ],
        };
      });
      const repositories = projectRepositories(() => context, { processSource: { read } });
      const local = {
        worktreeId: request.projectId,
        label: 'TEST',
        branch: 'feature',
        headSha: 'a'.repeat(40),
        upstream: { ref: 'origin/feature', sha: 'a'.repeat(40), ahead: 0 },
        uncommitted: 0,
        observedAt: new Date().toISOString(),
      };
      expect(
        await repositories.observeSessions!(request, [local], new AbortController().signal)
      ).toMatchObject({
        sessions: [],
        sessionCoverage: 'unavailable',
        processCoverage: 'complete',
        processes: [{ pid: 123, worktreeId: request.projectId, tool: 'claude-code' }],
      });
      retire = true;
      expect(
        await repositories.observeSessions!(request, [local], new AbortController().signal)
      ).toEqual({
        sessions: [],
        processes: [],
        sessionCoverage: 'unavailable',
        processCoverage: 'unavailable',
      });
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it.each(['unchanged', 'scan', 'identity'] as const)(
    'keeps the initial scope when the change happens during %s',
    async (stage) => {
      let scope = {};
      const admitted = scope;
      const context: ProjectContext = {
        id: 'local',
        type: 'local',
        getDetailReadSource: () => scope,
        projectScanner: {
          scanWithWorktreeGrouping: async () => {
            if (stage === 'scan') scope = {};
            return groups;
          },
        },
      };
      identity.resolve.mockReset().mockImplementation(async () => {
        if (stage === 'identity') scope = {};
        return { remoteUrl: 'https://github.com/TEST/fixture.git' };
      });
      const result = await projectRepositories(() => context).resolve(request);
      if (stage === 'unchanged') {
        expect(result).toMatchObject({ ok: true, value: { repository: { repo: 'fixture' } } });
        if (!result.ok) throw new Error('Fixture failed');
        expect(result.value.scope).toBe(admitted);
      } else {
        expect(result).toMatchObject({ error: { kind: 'invalid_request' } });
      }
      expect(identity.resolve).toHaveBeenCalledTimes(stage === 'scan' ? 0 : 1);
      if (stage !== 'scan')
        expect(identity.resolve).toHaveBeenCalledWith('/TEST/project', { forceRefresh: true });
    }
  );

  it('observes each worktree admitted by the Git membership boundary', async () => {
    const second = {
      id: 'TEST-worktree-2',
      path: '/TEST/second',
      name: 'second',
      isMainWorktree: false,
      source: 'git' as const,
      sessions: [],
      createdAt: 0,
    };
    const unrelated: RepositoryGroup = {
      id: 'OTHER-repository',
      name: 'OTHER',
      identity: null,
      totalSessions: 0,
      worktrees: [
        {
          id: 'OTHER-project',
          path: '/OTHER/project',
          name: 'OTHER',
          isMainWorktree: true,
          source: 'git',
          sessions: [],
          createdAt: 0,
        },
      ],
    };
    const selectedGroups: RepositoryGroup[] = [
      { ...groups[0]!, worktrees: [...groups[0]!.worktrees, second] },
      unrelated,
    ];
    const scope = {};
    const context: ProjectContext = {
      id: 'local',
      type: 'local',
      getDetailReadSource: () => scope,
      projectScanner: { scanWithWorktreeGrouping: async () => selectedGroups },
    };
    localSources.observeWorktree.mockReset().mockImplementation(async (worktree) => ({
      worktreeId: worktree.id,
      label: worktree.name,
      branch: worktree.id === request.projectId ? 'feature' : 'second',
      headSha: worktree.id === request.projectId ? 'a'.repeat(40) : 'b'.repeat(40),
      upstream: {
        ref: worktree.id === request.projectId ? 'origin/feature' : 'origin/second',
        sha: worktree.id === request.projectId ? 'a'.repeat(40) : 'b'.repeat(40),
        ahead: 0,
      },
      uncommitted: 0,
      observedAt: '2026-11-30T12:00:00.000Z',
    }));
    const repositories = projectRepositories(() => context);
    const result = await repositories.observeWorktrees!(
      request,
      { provider: 'github', owner: 'TEST', repo: 'fixture' },
      new AbortController().signal,
      'main',
      [{ branch: 'feature', sha: 'c'.repeat(40) }]
    );
    expect(result.worktrees.map((item) => item.worktreeId)).toEqual([
      'TEST-project',
      'TEST-worktree-2',
    ]);
    expect(result.coverage).toBe('complete');
    expect(localSources.observeWorktree).toHaveBeenCalledTimes(2);
  });

  it('reports partial session coverage when a registered session page has a continuation', async () => {
    const scope = {};
    const listSessionsPaginated = vi.fn(async () => ({
      sessions: [
        {
          id: 'session-one',
          isOngoing: true,
          model: 'claude-sonnet',
          firstMessage: 'Implement the project',
          contextConsumption: 0.2,
        },
      ],
      nextCursor: 'next-page',
      hasMore: true,
      totalCount: 9,
    }));
    const context: ProjectContext = {
      id: 'local',
      type: 'local',
      getDetailReadSource: () => scope,
      projectScanner: {
        scanWithWorktreeGrouping: async () => groups,
        resolveSessionPath: async (projectId, sessionId) =>
          `/sessions/${projectId}/${sessionId}.jsonl`,
        listSessionsPaginated,
      },
    };
    localSources.observeSessions
      .mockReset()
      .mockResolvedValue({ sessions: [], coverage: 'unavailable' });
    const repositories = projectRepositories(() => context);
    const localWorktrees = [
      {
        worktreeId: 'TEST-project',
        label: 'TEST',
        branch: 'feature',
        headSha: 'a'.repeat(40),
        upstream: { ref: 'origin/feature', sha: 'a'.repeat(40), ahead: 0 },
        uncommitted: 0,
        observedAt: '2026-11-30T12:00:00.000Z',
      },
    ] as Parameters<NonNullable<typeof repositories.observeSessions>>[1];
    const result = await repositories.observeSessions!(
      request,
      localWorktrees,
      new AbortController().signal
    );
    expect(result.sessions).toEqual([]);
    expect(result.sessionCoverage).toBe('partial');
    expect(result.processCoverage).toBe('unavailable');
    expect(result.processes).toEqual([]);
  });

  it('does not claim complete session coverage when no registered session source is available', async () => {
    const scope = {};
    const listSessionsPaginated = vi.fn(async () => ({
      sessions: [],
      nextCursor: null,
      hasMore: false,
      totalCount: 0,
    }));
    const context: ProjectContext = {
      id: 'local',
      type: 'local',
      getDetailReadSource: () => scope,
      projectScanner: {
        scanWithWorktreeGrouping: async () => groups,
        resolveSessionPath: async (projectId, sessionId) =>
          `/sessions/${projectId}/${sessionId}.jsonl`,
        listSessionsPaginated,
      },
    };
    localSources.observeSessions.mockReset().mockResolvedValue({
      sessions: [],
      coverage: 'unavailable',
    });
    const repositories = projectRepositories(() => context);
    const localWorktrees = [
      {
        worktreeId: 'TEST-project',
        label: 'TEST',
        branch: 'feature',
        headSha: 'a'.repeat(40),
        upstream: { ref: 'origin/feature', sha: 'a'.repeat(40), ahead: 0 },
        uncommitted: 0,
        observedAt: '2026-11-30T12:00:00.000Z',
      },
    ] as Parameters<NonNullable<typeof repositories.observeSessions>>[1];
    const result = await repositories.observeSessions!(
      request,
      localWorktrees,
      new AbortController().signal
    );
    expect(result.sessions).toEqual([]);
    expect(result.sessionCoverage).toBe('unavailable');
    expect(result.processCoverage).toBe('unavailable');
    expect(result.processes).toEqual([]);
  });

  it('marks repository session coverage partial when the global twelve-session cap truncates a worktree', async () => {
    const second = {
      id: 'TEST-worktree-2',
      path: '/TEST/second',
      name: 'second',
      isMainWorktree: false,
      source: 'git' as const,
      sessions: [],
      createdAt: 0,
    };
    const selectedGroups: RepositoryGroup[] = [
      { ...groups[0]!, worktrees: [...groups[0]!.worktrees, second] },
    ];
    const scope = {};
    const listSessionsPaginated = vi.fn(async (projectId: string) => ({
      sessions: Array.from({ length: 4 }, (_, index) => ({
        id: `session-${projectId}-${index}`,
        isOngoing: true,
        model: 'claude-sonnet',
        firstMessage: 'Implement the project',
        contextConsumption: 0.2,
      })),
      nextCursor: null,
      hasMore: false,
      totalCount: 4,
    }));
    const context: ProjectContext = {
      id: 'local',
      type: 'local',
      getDetailReadSource: () => scope,
      projectScanner: {
        scanWithWorktreeGrouping: async () => selectedGroups,
        resolveSessionPath: async (projectId, sessionId) =>
          `/sessions/${projectId}/${sessionId}.jsonl`,
        listSessionsPaginated,
      },
    };
    localSources.observeSessions.mockReset().mockImplementation(async ({ worktree, branch }) => ({
      sessions: Array.from({ length: 7 }, (_, index) => ({
        id: `session-summary-${worktree.id}-${index}`,
        worktreeId: worktree.id,
        tool: index < 4 ? 'claude-code' : 'opencode',
        title: 'Local session',
        folder: worktree.name,
        branch,
        state: 'unknown',
        model: null,
        start: '2026-11-30T10:00:00.000Z',
        end: '2026-11-30T11:00:00.000Z',
        activity: [['2026-11-30T10:00:00.000Z', '2026-11-30T11:00:00.000Z']],
        branchActivity: { [branch]: [['2026-11-30T10:00:00.000Z', '2026-11-30T11:00:00.000Z']] },
        lastWords: null,
        recent: [],
        activityState: null,
        costUsd: null,
        tokens: null,
        contextPct: null,
        observedAt: '2026-11-30T12:00:00.000Z',
      })),
      coverage: 'partial',
    }));
    const repositories = projectRepositories(() => context);
    const localWorktrees = [
      {
        worktreeId: 'TEST-project',
        label: 'TEST',
        branch: 'feature',
        headSha: 'a'.repeat(40),
        upstream: { ref: 'origin/feature', sha: 'a'.repeat(40), ahead: 0 },
        uncommitted: 0,
        observedAt: '2026-11-30T12:00:00.000Z',
      },
      {
        worktreeId: 'TEST-worktree-2',
        label: 'second',
        branch: 'second',
        headSha: 'b'.repeat(40),
        upstream: { ref: 'origin/second', sha: 'b'.repeat(40), ahead: 0 },
        uncommitted: 0,
        observedAt: '2026-11-30T12:00:00.000Z',
      },
    ] as Parameters<NonNullable<typeof repositories.observeSessions>>[1];
    const result = await repositories.observeSessions!(
      request,
      localWorktrees,
      new AbortController().signal
    );
    expect(result.sessions).toHaveLength(12);
    expect(result.sessionCoverage).toBe('partial');
    expect(result.processCoverage).toBe('unavailable');
    expect(result.processes).toEqual([]);
  });

  it('marks local session coverage partial when a registered transcript cannot be read', async () => {
    const scope = {};
    const listSessionsPaginated = vi.fn(async () => ({
      sessions: [
        {
          id: 'session-one',
          isOngoing: true,
          model: 'claude-sonnet',
          firstMessage: 'Implement the project',
          contextConsumption: 0.2,
        },
      ],
      nextCursor: null,
      hasMore: false,
      totalCount: 1,
    }));
    const context: ProjectContext = {
      id: 'local',
      type: 'local',
      getDetailReadSource: () => scope,
      projectScanner: {
        scanWithWorktreeGrouping: async () => groups,
        resolveSessionPath: async (projectId, sessionId) =>
          `/sessions/${projectId}/${sessionId}.jsonl`,
        listSessionsPaginated,
      },
    };
    localSources.observeSessions
      .mockReset()
      .mockResolvedValue({ sessions: [], coverage: 'partial' });
    const repositories = projectRepositories(() => context);
    const localWorktrees = [
      {
        worktreeId: 'TEST-project',
        label: 'TEST',
        branch: 'feature',
        headSha: 'a'.repeat(40),
        upstream: { ref: 'origin/feature', sha: 'a'.repeat(40), ahead: 0 },
        uncommitted: 0,
        observedAt: '2026-11-30T12:00:00.000Z',
      },
    ] as Parameters<NonNullable<typeof repositories.observeSessions>>[1];
    const result = await repositories.observeSessions!(
      request,
      localWorktrees,
      new AbortController().signal
    );
    expect(result.sessions).toEqual([]);
    expect(result.sessionCoverage).toBe('partial');
    expect(result.processCoverage).toBe('unavailable');
    expect(result.processes).toEqual([]);
  });

  it('retains the bounded membership result and its partial coverage', async () => {
    const worktrees = Array.from({ length: 21 }, (_, index) => ({
      id: index === 0 ? request.projectId : `TEST-worktree-${index}`,
      path: `/TEST/worktree-${index}`,
      name: `worktree-${index}`,
      isMainWorktree: index === 0,
      source: 'git' as const,
      sessions: [],
      createdAt: 0,
    }));
    const selectedGroups: RepositoryGroup[] = [
      {
        ...groups[0]!,
        worktrees,
      },
    ];
    const scope = {};
    const context: ProjectContext = {
      id: 'local',
      type: 'local',
      getDetailReadSource: () => scope,
      projectScanner: { scanWithWorktreeGrouping: async () => selectedGroups },
    };
    localSources.observeWorktree.mockReset().mockImplementation(async (worktree) => ({
      worktreeId: worktree.id,
      label: worktree.name,
      branch: 'feature',
      headSha: 'a'.repeat(40),
      upstream: { ref: 'origin/feature', sha: 'a'.repeat(40), ahead: 0 },
      uncommitted: 0,
      observedAt: '2026-11-30T12:00:00.000Z',
    }));
    const repositories = projectRepositories(() => context);
    const result = await repositories.observeWorktrees!(
      request,
      { provider: 'github', owner: 'TEST', repo: 'fixture' },
      new AbortController().signal,
      'main',
      []
    );
    expect(result.worktrees).toHaveLength(20);
    expect(result.worktrees[0]?.worktreeId).toBe(request.projectId);
    expect(result.coverage).toBe('partial');
    expect(localSources.observeWorktree).toHaveBeenCalledTimes(20);
  });

  it('reads a bounded newest-first session page for every verified worktree', async () => {
    const second = {
      id: 'TEST-worktree-2',
      path: '/TEST/second',
      name: 'second',
      isMainWorktree: false,
      source: 'git' as const,
      sessions: [],
      createdAt: 0,
    };
    const selectedGroups: RepositoryGroup[] = [
      { ...groups[0]!, worktrees: [...groups[0]!.worktrees, second] },
    ];
    const scope = {};
    const listSessionsPaginated = vi.fn(
      async (
        projectId: string,
        _cursor: string | null,
        _limit?: number,
        _options?: {
          metadataLevel?: 'light' | 'deep';
          includeTotalCount?: boolean;
          prefilterAll?: boolean;
        }
      ) => ({
        sessions: [
          {
            id: `session-${projectId}`,
            isOngoing: true,
            model: 'claude-sonnet',
            firstMessage: 'Implement the project',
            contextConsumption: 0.2,
          },
        ],
        nextCursor: null,
        hasMore: false,
        totalCount: 1,
      })
    );
    const context: ProjectContext = {
      id: 'local',
      type: 'local',
      getDetailReadSource: () => scope,
      projectScanner: {
        scanWithWorktreeGrouping: async () => selectedGroups,
        resolveSessionPath: async (projectId, sessionId) =>
          `/sessions/${projectId}/${sessionId}.jsonl`,
        listSessionsPaginated,
      },
    };
    localSources.observeSessions
      .mockReset()
      .mockImplementation(async ({ worktree, branch, sessionMetadata }) => ({
        sessions: [
          {
            id: `session-summary-${worktree.id}`,
            worktreeId: worktree.id,
            tool: 'claude-code',
            title: 'Implement the project',
            folder: worktree.name,
            branch,
            state: 'running',
            model: sessionMetadata?.[0]?.model ?? null,
            start: '2026-11-30T10:00:00.000Z',
            end: '2026-11-30T11:00:00.000Z',
            activity: [['2026-11-30T10:00:00.000Z', '2026-11-30T11:00:00.000Z']],
            branchActivity: {
              [branch]: [['2026-11-30T10:00:00.000Z', '2026-11-30T11:00:00.000Z']],
            },
            lastWords: null,
            recent: [],
            activityState: 'talking',
            costUsd: null,
            tokens: null,
            contextPct: 20,
            observedAt: '2026-11-30T12:00:00.000Z',
          },
        ],
        coverage: 'complete',
      }));
    const repositories = projectRepositories(() => context);
    const localWorktrees = [
      {
        worktreeId: 'TEST-project',
        label: 'TEST',
        branch: 'feature',
        headSha: 'a'.repeat(40),
        upstream: { ref: 'origin/feature', sha: 'a'.repeat(40), ahead: 0 },
        uncommitted: 0,
        observedAt: '2026-11-30T12:00:00.000Z',
      },
      {
        worktreeId: 'TEST-worktree-2',
        label: 'second',
        branch: 'second',
        headSha: 'b'.repeat(40),
        upstream: { ref: 'origin/second', sha: 'b'.repeat(40), ahead: 0 },
        uncommitted: 0,
        observedAt: '2026-11-30T12:00:00.000Z',
      },
    ] as Parameters<NonNullable<typeof repositories.observeSessions>>[1];
    const result = await repositories.observeSessions!(
      request,
      localWorktrees,
      new AbortController().signal
    );
    expect(result.sessions.map((item) => item.worktreeId)).toEqual([
      'TEST-project',
      'TEST-worktree-2',
    ]);
    expect(result.sessionCoverage).toBe('complete');
    expect(result.processCoverage).toBe('unavailable');
    expect(result.processes).toEqual([]);
    expect(localSources.observeSessions).toHaveBeenCalledTimes(2);
    expect(listSessionsPaginated).toHaveBeenCalledTimes(2);
    expect(
      listSessionsPaginated.mock.calls.map(([projectId, , limit]) => [projectId, limit])
    ).toEqual([
      ['TEST-project', 4],
      ['TEST-worktree-2', 4],
    ]);
  });
});
import { mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
