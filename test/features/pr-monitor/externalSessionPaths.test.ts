import { mkdir, mkdtemp, realpath, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import { describe, expect, it, vi } from 'vitest';

import { observeOpenCodeSessions } from '../../../src/features/pr-monitor/main/adapters/output/externalSessionSources';

const now = Date.parse('2026-11-30T12:00:00Z');
const platforms = ['linux', 'darwin', 'win32'] as const;

async function createSessionDatabase(dataHome: string, worktree: string): Promise<void> {
  const databasePath = path.join(dataHome, 'opencode', 'opencode.db');
  await mkdir(path.dirname(databasePath), { recursive: true });
  const database = new DatabaseSync(databasePath);
  try {
    database.exec(
      'CREATE TABLE session_v2 (' +
        'id TEXT PRIMARY KEY, title TEXT, directory TEXT, model TEXT, time_created INTEGER, ' +
        'time_updated INTEGER, time_busy INTEGER, cost REAL, tokens_input INTEGER, tokens_output INTEGER, ' +
        'parent_id TEXT, time_archived INTEGER);' +
        'CREATE TABLE message (id TEXT PRIMARY KEY, session_id TEXT, time_created INTEGER)'
    );
    database
      .prepare('INSERT INTO session_v2 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(
        'ses_expected',
        'Expected session',
        worktree,
        JSON.stringify({ id: 'test-model' }),
        now - 60_000,
        now - 30_000,
        0,
        0.25,
        100,
        50,
        null,
        null
      );
    database
      .prepare('INSERT INTO message VALUES (?, ?, ?)')
      .run('message-one', 'ses_expected', now - 30_000);
  } finally {
    database.close();
  }
}

describe('OpenCode data directory discovery', () => {
  it.each(platforms)('reads the default XDG data directory on %s', async (platform) => {
    const home = await realpath(await mkdtemp(path.join(os.tmpdir(), 'pr-monitor-opencode-home-')));
    const worktree = path.join(home, 'worktree');
    const platformDescriptor = Object.getOwnPropertyDescriptor(process, 'platform')!;
    try {
      await mkdir(worktree);
      await createSessionDatabase(path.join(home, '.local', 'share'), worktree);
      vi.spyOn(os, 'homedir').mockReturnValue(home);
      vi.stubEnv('XDG_DATA_HOME', undefined);
      vi.stubEnv('APPDATA', path.join(home, 'AppData', 'Roaming'));
      vi.stubEnv('LOCALAPPDATA', path.join(home, 'AppData', 'Local'));
      Object.defineProperty(process, 'platform', { value: platform });

      const result = await observeOpenCodeSessions({
        worktree: { id: 'project-one', path: worktree },
        branch: 'feature',
        signal: new AbortController().signal,
        now: () => now,
      });

      expect(result.coverage).toBe('complete');
      expect(result.sessions).toHaveLength(1);
      expect(result.sessions[0]).toMatchObject({ title: 'Expected session', tokens: 150 });
    } finally {
      Object.defineProperty(process, 'platform', platformDescriptor);
      vi.restoreAllMocks();
      vi.unstubAllEnvs();
      await rm(home, { recursive: true, force: true });
    }
  });

  it.each(platforms)('honors an absolute XDG_DATA_HOME override on %s', async (platform) => {
    const home = await realpath(await mkdtemp(path.join(os.tmpdir(), 'pr-monitor-opencode-xdg-')));
    const worktree = path.join(home, 'worktree');
    const dataHome = path.join(home, 'custom-data');
    const platformDescriptor = Object.getOwnPropertyDescriptor(process, 'platform')!;
    try {
      await mkdir(worktree);
      await createSessionDatabase(dataHome, worktree);
      vi.spyOn(os, 'homedir').mockReturnValue(home);
      vi.stubEnv('XDG_DATA_HOME', dataHome);
      vi.stubEnv('APPDATA', path.join(home, 'AppData', 'Roaming'));
      vi.stubEnv('LOCALAPPDATA', path.join(home, 'AppData', 'Local'));
      Object.defineProperty(process, 'platform', { value: platform });

      const result = await observeOpenCodeSessions({
        worktree: { id: 'project-one', path: worktree },
        branch: 'feature',
        signal: new AbortController().signal,
        now: () => now,
      });

      expect(result.coverage).toBe('complete');
      expect(result.sessions).toHaveLength(1);
      expect(result.sessions[0]).toMatchObject({ title: 'Expected session', tokens: 150 });
    } finally {
      Object.defineProperty(process, 'platform', platformDescriptor);
      vi.restoreAllMocks();
      vi.unstubAllEnvs();
      await rm(home, { recursive: true, force: true });
    }
  });
});
