import { describe, expect, it } from 'vitest';
import path from 'node:path';

import { collectBranchActivity } from '../../../src/features/pr-monitor/main/adapters/output/branchActivity';

describe('native session activity', () => {
  it('splits branch changes, unknown context, gaps and unrelated worktree events', () => {
    const root = path.resolve('registered-worktree');
    const now = Date.parse('2026-11-30T12:00:00Z');
    const event = (minute: number, branch?: string, cwd = root) => ({
      id: String(minute), at: now - minute * 60_000, ...(branch === undefined ? {} : { branch }), cwd,
    });
    expect(collectBranchActivity([
      event(50, 'topic'), event(49, 'topic'), event(48, 'other'), event(47, 'topic'),
      event(46, 'topic', path.resolve('other-worktree')), event(45, 'topic'),
      event(44), event(30, 'topic'),
    ], root, 'topic', now)).toEqual([
      ['2026-11-30T11:10:00.000Z','2026-11-30T11:11:00.000Z'],
      ['2026-11-30T11:13:00.000Z','2026-11-30T11:13:00.000Z'],
      ['2026-11-30T11:15:00.000Z','2026-11-30T11:15:00.000Z'],
      ['2026-11-30T11:30:00.000Z','2026-11-30T11:30:00.000Z'],
    ]);
  });
});
