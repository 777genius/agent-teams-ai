import { createHash } from 'node:crypto';

import { describe, expect, it, vi } from 'vitest';

import { createSessionNavigation } from '../../../src/features/pr-monitor/renderer/adapters/sessionNavigation';

const projectId = 'TEST-registered-worktree';
const sessionId = 'f8d09e22-0c30-44d9-93c5-1aa017fe1a61';
const observedId = createHash('sha256')
  .update(JSON.stringify([projectId, sessionId]))
  .digest('hex');
const key = JSON.stringify([projectId, observedId]);
const at = '2026-12-01T12:00:00Z';
const board: Parameters<typeof createSessionNavigation>[0] = {
  localWorktrees: [
    {
      worktreeId: projectId,
      label: 'TEST worktree',
      branch: 'topic',
      headSha: 'a'.repeat(40),
      upstream: null,
      uncommitted: 0,
      observedAt: at,
    },
  ],
  localSessions: [
    {
      id: observedId,
      worktreeId: projectId,
      tool: 'claude-code',
      title: 'TEST session',
      folder: 'test',
      branch: 'topic',
      state: 'idle',
      model: null,
      start: at,
      end: at,
      activity: [],
      branchActivity: {},
      lastWords: null,
      recent: [],
      activityState: null,
      costUsd: null,
      tokens: null,
      contextPct: null,
      observedAt: at,
    },
  ],
};

function fixture() {
  let current = true;
  const authorize = vi.fn(async () => true);
  const list = vi.fn(async () => [{ id: sessionId }]);
  const open = vi.fn();
  const navigation = createSessionNavigation(board, {
    current: () => current,
    authorize,
    list,
    open,
  });
  return {
    navigation,
    authorize,
    list,
    open,
    revoke: () => {
      current = false;
    },
  };
}

describe('observed local session navigation', () => {
  it('resolves an opaque observed key through registered sessions and authorizes again before navigation', async () => {
    const f = fixture();
    expect(f.navigation.canOpen(key)).toBe(true);
    expect(await f.navigation.open(key)).toBe(true);
    expect(f.list).toHaveBeenCalledWith(projectId);
    expect(f.authorize).toHaveBeenCalledTimes(2);
    expect(f.open).toHaveBeenCalledWith(projectId, sessionId);
  });

  it('rejects unobserved, other-worktree and external URL identities before reading any session', async () => {
    const f = fixture();
    for (const value of [
      'https://example.test/session',
      sessionId,
      JSON.stringify(['other', observedId]),
    ]) {
      expect(f.navigation.canOpen(value)).toBe(false);
      expect(await f.navigation.open(value)).toBe(false);
    }
    expect(f.list).not.toHaveBeenCalled();
    expect(f.open).not.toHaveBeenCalled();
  });

  it('does not open a session after context or authority is revoked during lookup', async () => {
    const f = fixture();
    f.list.mockImplementation(async () => {
      f.revoke();
      return [{ id: sessionId }];
    });
    expect(await f.navigation.open(key)).toBe(false);
    expect(f.open).not.toHaveBeenCalled();
  });

  it('does not navigate when the second authorization fails or the registered session disappears', async () => {
    const f = fixture();
    f.authorize.mockResolvedValueOnce(true).mockResolvedValueOnce(false);
    expect(await f.navigation.open(key)).toBe(false);
    expect(f.open).not.toHaveBeenCalled();
    f.list.mockResolvedValue([]);
    expect(await f.navigation.open(key)).toBe(false);
    expect(f.open).not.toHaveBeenCalled();
  });

  it('does not turn an external-only session into a registered host navigation action', async () => {
    const f = fixture();
    const external = createSessionNavigation(
      {
        ...board,
        localSessions: (board.localSessions ?? []).map((s) => ({
          ...s,
          tool: 'opencode' as const,
        })),
      },
      {
        current: () => true,
        authorize: f.authorize,
        list: f.list,
        open: f.open,
      }
    );
    expect(external.canOpen(key)).toBe(false);
    expect(await external.open(key)).toBe(false);
    expect(f.list).not.toHaveBeenCalled();
  });
});
