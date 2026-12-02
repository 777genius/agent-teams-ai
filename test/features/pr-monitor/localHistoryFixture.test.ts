import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { projectRepositoryBoardToInflight } from '@pr-monitor/core';
import { createRepositoryBoardReader } from '@pr-monitor/github';
import { expect, it, vi } from 'vitest';

import {
  createLocalEvidenceFixture,
  snapshotGitFixture,
} from '../../../scripts/e2e/pr-monitor/local-evidence-fixture';
import { ETA_PR, graphqlFixture } from '../../../scripts/e2e/pr-monitor/provider-board-fixture';
import { observeRegisteredSessions } from '../../../src/features/pr-monitor/main/adapters/output/sessionActivity';
import { observeRegisteredWorktree } from '../../../src/features/pr-monitor/main/adapters/output/worktreeObservation';

import type { FixtureState } from '../../../scripts/e2e/pr-monitor/fixture-state';

it('reopens owned raw session history through production collectors with stable session and commit/push/gate IDs', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'pr-monitor-history-source-TEST-'));
  // Optional external sources must stay inside this fixture on every platform.
  const home = vi.spyOn(os, 'homedir').mockReturnValue(root);
  vi.stubEnv('XDG_DATA_HOME', path.join(root, 'data'));
  try {
    const fixture = await createLocalEvidenceFixture({
      root,
      project: path.join(root, 'project'),
      claude: path.join(root, '.claude'),
      userData: path.join(root, 'profile'),
    });
    const beforeGit = await snapshotGitFixture(fixture);
    const beforeTranscript = await readFile(fixture.sessionPath, 'utf8');
    expect(beforeTranscript).toContain(fixture.localCommitSha);
    expect(beforeTranscript).toContain('remote push blocked; no remote was contacted');
    const now = Date.now();
    const state: FixtureState = {
      phase: 'eta-completed',
      cliAuthenticated: true,
      oauthApproved: false,
      headSha: fixture.headSha,
      baseSha: fixture.baseSha,
      productionAt: new Date(now - 5 * 60_000).toISOString(),
      etaStartedAt: new Date(now - 60_000).toISOString(),
      etaCompletedAt: new Date(now - 30_000).toISOString(),
    };
    const repository = { provider: 'github' as const, owner: 'TEST', repo: 'fixture' };
    const source = createRepositoryBoardReader({
      transport: async () => {
        throw new Error('Inventory-only fixture unexpectedly requested REST');
      },
      graphql: async (request) => ({
        status: 200,
        headers: {},
        body: graphqlFixture(state, {
          query:
            request.operation === 'repository-board-inventory'
              ? 'RepositoryBoardInventory'
              : 'RepositoryBoardPullRequestDetails',
          variables: { ...request.variables },
        }),
      }),
    });
    const current = await source.read({
      repository,
      windowStart: new Date(now - 30 * 60 * 60_000).toISOString(),
    });
    expect(current.ok).toBe(true);
    if (!current.ok) throw new Error('Raw provider inventory failed');
    const read = async () => {
      const signal = new AbortController().signal;
      const worktree = { id: 'TEST-owned-project', path: fixture.project };
      const local = await observeRegisteredWorktree(worktree, repository, signal, 'main', [
        { branch: 'TEST-topic', sha: fixture.baseSha },
      ]);
      expect(local?.upstream?.sha).toBe(fixture.headSha);
      if (!local) throw new Error('Owned worktree observation failed');
      const sessions = await observeRegisteredSessions({
        worktree: { ...worktree, sessions: [fixture.sessionId] },
        branch: 'TEST-topic',
        signal,
        resolveSessionPath: async () => fixture.sessionPath,
      });
      expect(sessions.sessions).toHaveLength(1);
      const session = sessions.sessions[0]!;
      expect(session.state).toBe('idle');
      expect(session.events?.map((event) => [event.kind, event.label, event.ok])).toEqual([
        ['commit', 'git commit', true],
        ['push', 'git push', false],
        ['gate', 'tests', true],
      ]);
      expect(session.commands).toEqual([]);
      expect(JSON.stringify(session)).not.toContain(fixture.localCommitSha);
      expect(JSON.stringify(session)).not.toContain('ghp_' + 'a'.repeat(32));
      const view = projectRepositoryBoardToInflight({
        ...current.value,
        generatedAt: new Date().toISOString(),
        localWorktrees: [local],
        localSessions: sessions.sessions,
      });
      const pull = view.prs.find((item) => item.number === ETA_PR)!;
      expect(view.sessions).toHaveLength(1);
      expect(pull.sessionIds).toEqual([view.sessions[0]!.id]);
      const markers = pull.markers
        .filter((marker) => ['commit', 'push', 'gate'].includes(marker.kind))
        .map((marker) => {
          if (!('id' in marker) || typeof marker.id !== 'string' || !marker.id)
            throw new Error('Production local marker has no durable ID');
          return { ...marker, id: marker.id };
        });
      expect(markers).toHaveLength(3);
      expect(new Set(markers.map((marker) => marker.id)).size).toBe(3);
      return {
        sessionId: session.id,
        projectedSessionId: view.sessions[0]!.id,
        events: session.events,
        activity: session.activity,
        branchActivity: session.branchActivity,
        start: session.start,
        end: session.end,
        markers,
      };
    };
    const first = await read();
    const reopened = await read();
    expect(reopened).toEqual(first);
    expect(await snapshotGitFixture(fixture)).toEqual(beforeGit);
    expect(await readFile(fixture.sessionPath, 'utf8')).toEqual(beforeTranscript);
  } finally {
    home.mockRestore();
    vi.unstubAllEnvs();
    await rm(root, { recursive: true, force: true });
  }
});
