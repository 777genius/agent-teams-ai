import { describe, expect, it, vi } from 'vitest';

import { createProjectMonitor } from '../../../src/features/pr-monitor/core/application/projectMonitor';

import { accuracyBoard, accuracyRequest, accuracyTime } from './observedAccuracyFixtures';

import type { AccuracySession } from '../../../src/features/pr-monitor/core/application/observedAccuracy';
import type { ProjectRepositorySource } from '../../../src/features/pr-monitor/core/application/projectMonitor';
import type { PullRequestReaderWithBoard } from '@pr-monitor/core';

function fixture() {
  const scope = {};
  const snapshot = accuracyBoard();
  const projects: ProjectRepositorySource = {
    currentScope: () => scope,
    resolve: vi.fn(async () => ({
      ok: true as const,
      value: { repository: snapshot.repository, scope },
    })),
  };
  const reader: PullRequestReaderWithBoard = {
    list: vi.fn(),
    get: vi.fn(),
    repositoryBoard: vi.fn(async () => ({ ok: true as const, value: snapshot })),
  };
  const accuracy: AccuracySession = {
    publish: vi.fn(async (board) => board),
    observe: vi.fn(async () => null),
    invalidate: vi.fn(),
    forget: vi.fn(async () => undefined),
  };
  const isCurrent = vi.fn(async () => true);
  const createAccuracy = vi.fn(() => accuracy);
  const monitor = createProjectMonitor({
    projects,
    connectAccount: async () => ({
      ok: true,
      value: {
        kind: 'cli',
        accountId: 'TEST-account',
        isCurrent,
        createReader: () => reader,
        readRepositoryIdentity: async () => ({ ok: true, value: snapshot.repositoryId }),
      },
    }),
    createAccuracy,
  });
  const witness = {
    ...accuracyRequest,
    generation: 'TEST-generation',
    effectiveAt: accuracyTime,
    displayedAt: accuracyTime,
    algorithm: 'TEST-algorithm',
    prs: [7],
  };
  return { monitor, accuracy, isCurrent, projects, createAccuracy, witness };
}

describe('display acknowledgement grant fences', () => {
  it('publishes only after both account checks and final project revalidation', async () => {
    const f = fixture();
    await f.monitor.connect(accuracyRequest);
    expect(f.createAccuracy).toHaveBeenCalledWith(
      accuracyRequest,
      expect.objectContaining({ accountId: 'TEST-account' })
    );
    vi.mocked(f.projects.resolve).mockClear();
    vi.mocked(f.accuracy.publish).mockImplementationOnce(async (board, _target, access) => {
      expect(f.isCurrent).toHaveBeenCalledTimes(2);
      expect(f.projects.resolve).toHaveBeenCalledTimes(2);
      expect(access.current()).toBe(true);
      return board;
    });
    expect(
      await f.monitor.board({ ...accuracyRequest, windowStart: accuracyBoard().windowStart })
    ).toMatchObject({ ok: true });
    expect(f.accuracy.publish).toHaveBeenCalledOnce();
    f.monitor.dispose();
    expect(f.accuracy.invalidate).toHaveBeenCalledOnce();
    expect(f.accuracy.forget).not.toHaveBeenCalled();
  });

  it('denies both publication and acknowledgement when the final account fence fails', async () => {
    for (const operation of ['board', 'observe'] as const) {
      const f = fixture();
      await f.monitor.connect(accuracyRequest);
      f.isCurrent.mockResolvedValueOnce(true).mockResolvedValueOnce(false);
      const result =
        operation === 'board'
          ? await f.monitor.board({ ...accuracyRequest, windowStart: accuracyBoard().windowStart })
          : await f.monitor.observeProjection(f.witness);
      expect(result).toMatchObject({ ok: false, error: { kind: 'sign_in_required' } });
      expect(f.accuracy.publish).not.toHaveBeenCalled();
      expect(f.accuracy.observe).not.toHaveBeenCalled();
    }
  });

  it('retires source acknowledgements immediately and forgets only on explicit revocation', async () => {
    const f = fixture();
    await f.monitor.connect(accuracyRequest);
    let release!: () => void;
    vi.mocked(f.accuracy.observe).mockImplementationOnce(async (_witness, access) => {
      await new Promise<void>((resolve) => {
        release = resolve;
      });
      expect(access.signal.aborted).toBe(true);
      expect(access.current()).toBe(false);
      return null;
    });
    const pending = f.monitor.observeProjection(f.witness);
    await vi.waitFor(() => expect(f.accuracy.observe).toHaveBeenCalledOnce());
    await f.monitor.configureProduction(accuracyRequest, null);
    expect(f.accuracy.invalidate).toHaveBeenCalledOnce();
    release();
    expect(await pending).toMatchObject({ ok: false, error: { kind: 'aborted' } });
    expect(f.accuracy.forget).not.toHaveBeenCalled();
    await f.monitor.disconnect(accuracyRequest);
    expect(f.accuracy.forget).toHaveBeenCalledOnce();
    expect(await f.monitor.observeProjection(f.witness)).toMatchObject({
      ok: false,
      error: { kind: 'consent_required' },
    });
  });
});
