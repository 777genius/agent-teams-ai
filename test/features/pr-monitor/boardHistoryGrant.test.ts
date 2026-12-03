import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { monitorFailure } from '../../../src/features/pr-monitor/contracts';
import { createProjectMonitor } from '../../../src/features/pr-monitor/core/application/projectMonitor';
import { createBoardHistoryFactory } from '../../../src/features/pr-monitor/main/infrastructure/boardHistoryStore';

import {
  historyAccount,
  historyCheckpoint,
  historyRequest,
  historyScope,
  historyTime,
} from './boardHistoryFixtures';
import { accuracyBoard } from './observedAccuracyFixtures';

import type { ProjectMonitorDependencies } from '../../../src/features/pr-monitor/core/application/projectMonitor';
import type { GitHubHistoryCheckpoint } from '@pr-monitor/github';

let directory: string;
beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), 'TEST-history-grant-'));
});
afterEach(async () => {
  await rm(directory, { recursive: true, force: true });
});

const request = { ...historyRequest, windowStart: accuracyBoard().windowStart };
function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

function fixture(
  factory: NonNullable<ProjectMonitorDependencies['createHistory']> = createBoardHistoryFactory(
    directory,
    () => historyTime
  )
) {
  let scope: object = {};
  let accountCurrent = true;
  let deniedIdentity = false;
  let deniedProvider = false;
  let durableIdentity: string | undefined = historyAccount.accountId;
  let checkpoint: GitHubHistoryCheckpoint | null = historyCheckpoint();
  let held: { started: ReturnType<typeof deferred>; released: ReturnType<typeof deferred> } | null =
    null;
  let afterSource: (() => void) | null = null;
  const loaded: unknown[] = [];
  let sourceReads = 0;
  let identities = 0;
  let historySessions = 0;
  const monitor = createProjectMonitor({
    projects: {
      currentScope: () => scope,
      resolve: async () => ({
        ok: true,
        value: { repository: accuracyBoard().repository, scope },
      }),
    },
    createHistory: (...args) => {
      historySessions++;
      return factory(...args);
    },
    connectAccount: async () => ({
      ok: true,
      value: {
        ...historyAccount,
        accountId: durableIdentity,
        isCurrent: async () => accountCurrent,
        readRepositoryIdentity: async () => {
          identities++;
          if (deniedIdentity) return monitorFailure('forbidden', 'TEST access revoked');
          return { ok: true, value: historyScope.repositoryId };
        },
        createReader: (_repository, expectedRepositoryId, history) => ({
          list: async () => {
            throw new Error('The history fixture does not use the legacy list.');
          },
          get: async () => {
            throw new Error('The history fixture does not use the legacy detail.');
          },
          repositoryBoard: async (read) => {
            sourceReads++;
            if (deniedProvider)
              return {
                ok: false as const,
                error: {
                  kind: 'forbidden' as const,
                  message: 'TEST access revoked',
                  retryAt: null,
                },
              };
            // This application-port fixture supplies freshly bound inventory before history I/O.
            expect(expectedRepositoryId).toBe(historyScope.repositoryId);
            const gate = held;
            held = null;
            if (history) {
              loaded.push(await history.load(historyScope, read.signal).catch(() => null));
              if (checkpoint) await history.stage(historyScope, checkpoint, read.signal);
            }
            if (gate) {
              gate.started.resolve();
              await gate.released.promise;
            }
            afterSource?.();
            return { ok: true, value: accuracyBoard(0, true) };
          },
        }),
      },
    }),
  });
  return {
    monitor,
    loaded,
    counts: () => ({ sourceReads, identities, historySessions }),
    checkpoint: (value: GitHubHistoryCheckpoint | null) => {
      checkpoint = value;
    },
    loseAccountAfterSource: () => {
      afterSource = () => {
        accountCurrent = false;
      };
    },
    denyAuthority: (
      mode: 'initial-account' | 'final-account' | 'identity-access' | 'provider-access'
    ) => {
      accountCurrent = mode !== 'initial-account';
      afterSource =
        mode === 'final-account'
          ? () => {
              accountCurrent = false;
            }
          : null;
      deniedIdentity = mode === 'identity-access';
      deniedProvider = mode === 'provider-access';
    },
    restoreAuthority: () => {
      accountCurrent = true;
      afterSource = null;
      deniedIdentity = false;
      deniedProvider = false;
    },
    changeContext: () => {
      scope = {};
    },
    omitDurableAccount: () => {
      durableIdentity = undefined;
    },
    hold: () => {
      const gate = { started: deferred(), released: deferred() };
      held = gate;
      return gate;
    },
  };
}

describe('board history under the existing project grant', () => {
  it('requires fresh consent before a second feature instance restores the same terminal timing', async () => {
    const first = fixture();
    expect(await first.monitor.board(request)).toMatchObject({
      ok: false,
      error: { kind: 'consent_required' },
    });
    expect(first.counts()).toEqual({ sourceReads: 0, identities: 0, historySessions: 0 });
    expect(await first.monitor.connect(historyRequest)).toMatchObject({ ok: true });
    expect(await first.monitor.board(request)).toMatchObject({ ok: true });
    expect(first.loaded).toEqual([null]);
    first.monitor.dispose();

    const restarted = fixture();
    restarted.checkpoint(null);
    expect(await restarted.monitor.describe(historyRequest)).toMatchObject({
      ok: true,
      value: { connected: false },
    });
    expect(await restarted.monitor.board(request)).toMatchObject({
      ok: false,
      error: { kind: 'consent_required' },
    });
    expect(restarted.loaded).toEqual([]);
    expect(restarted.counts()).toEqual({ sourceReads: 0, identities: 0, historySessions: 0 });
    await restarted.monitor.connect(historyRequest);
    expect(await restarted.monitor.board(request)).toMatchObject({ ok: true });
    expect(restarted.loaded).toEqual([historyCheckpoint()]);
    expect(restarted.counts().identities).toBeGreaterThanOrEqual(2);
    restarted.monitor.dispose();
  });

  it('never commits a candidate rejected by the final account fence', async () => {
    const f = fixture();
    await f.monitor.connect(historyRequest);
    f.loseAccountAfterSource();
    expect(await f.monitor.board(request)).toMatchObject({
      ok: false,
      error: { kind: 'sign_in_required' },
    });
    expect(f.counts().sourceReads).toBe(1);
    expect(await readdir(directory)).toEqual([]);
    f.monitor.dispose();
  });

  it.each(['initial-account', 'final-account', 'identity-access', 'provider-access'] as const)(
    'purges historical state after confirmed %s revocation before fresh consent',
    async (failure) => {
      const f = fixture();
      await f.monitor.connect(historyRequest);
      expect(await f.monitor.board(request)).toMatchObject({ ok: true });
      expect(await readdir(directory)).toHaveLength(1);
      f.denyAuthority(failure);
      expect(await f.monitor.board(request)).toMatchObject({
        ok: false,
        error: { kind: 'sign_in_required' },
      });
      f.restoreAuthority();
      f.checkpoint(null);
      await f.monitor.connect(historyRequest);
      expect(await f.monitor.board(request)).toMatchObject({ ok: true });
      expect(f.loaded.at(-1)).toBeNull();
      expect(await readdir(directory)).toEqual([]);
      f.monitor.dispose();
    }
  );

  it('revokes an in-flight candidate and prevents its late completion from overwriting a successor', async () => {
    const f = fixture();
    await f.monitor.connect(historyRequest);
    const gate = f.hold();
    const old = f.monitor.board(request);
    await gate.started.promise;
    expect(await readdir(directory)).toEqual([]);
    await f.monitor.disconnect(historyRequest);
    await f.monitor.connect(historyRequest);
    f.checkpoint(historyCheckpoint(91));
    expect(await f.monitor.board(request)).toMatchObject({ ok: true });
    gate.released.resolve();
    expect(await old).toMatchObject({ ok: false });
    f.checkpoint(null);
    expect(await f.monitor.board(request)).toMatchObject({ ok: true });
    expect(f.loaded.at(-1)).toHaveProperty('terminal.0.run.id', 91);
    f.monitor.dispose();
  });

  it('retires candidates on context or source changes without promoting them to current history', async () => {
    for (const change of ['context', 'source'] as const) {
      const f = fixture();
      await f.monitor.connect(historyRequest);
      const gate = f.hold();
      const reading = f.monitor.board(request);
      await gate.started.promise;
      if (change === 'context') f.changeContext();
      else await f.monitor.configureProduction(historyRequest, null);
      gate.released.resolve();
      expect(await reading).toMatchObject({ ok: false });
      expect(await readdir(directory)).toEqual([]);
      f.monitor.dispose();
    }
  });

  it('requires a durable account identity and reports a real storage failure without losing authorized data', async () => {
    const anonymous = fixture();
    anonymous.omitDurableAccount();
    await anonymous.monitor.connect(historyRequest);
    expect(await anonymous.monitor.board(request)).toMatchObject({ ok: true });
    expect(anonymous.counts().historySessions).toBe(0);
    expect(await readdir(directory)).toEqual([]);
    anonymous.monitor.dispose();

    const blocked = join(directory, 'not-a-directory');
    await writeFile(blocked, 'TEST-owned-file');
    const f = fixture(createBoardHistoryFactory(blocked, () => historyTime));
    await f.monitor.connect(historyRequest);
    expect(await f.monitor.board(request)).toMatchObject({
      ok: true,
      value: {
        pullRequests: [{ number: 7 }],
        issues: [
          {
            section: 'workflows',
            code: 'unknown',
            message: 'Historical continuity could not be saved.',
          },
        ],
      },
    });
    f.monitor.dispose();
  });
});
