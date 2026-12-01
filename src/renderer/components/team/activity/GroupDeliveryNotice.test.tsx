// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';

import { hostTeamSelectionKey } from '@features/agent-backend/contracts';
import { expect, it, vi } from 'vitest';

import { GroupDeliveryNotice } from './GroupDeliveryNotice';
import { withHostDeliveryReadSlot } from './hostDeliveryReadSlot';

import type { InboxMessage } from '@shared/types';

const readStatus = vi.hoisted(() => vi.fn());
const readHostStatus = vi.hoisted(() => vi.fn());
vi.mock('@renderer/api', () => ({
  api: {
    teams: {
      getOpenCodeRuntimeDeliveryStatus: readStatus,
      getHostMessageDeliveryStatus: readHostStatus,
    },
  },
}));
vi.mock('@features/localization/renderer', () => ({
  useAppTranslation: () => ({ t: (_key: string, { names }: { names: string }) => names }),
}));

it('shows only the recipient whose delivery became unconfirmed and stops checking', async () => {
  vi.useFakeTimers();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const container = document.createElement('div');
  const root = createRoot(container);
  const message: InboxMessage = {
    from: 'user',
    to: 'user',
    text: 'TEST',
    read: true,
    timestamp: new Date().toISOString(),
    groupChatId: 'test-group',
    groupDeliverySummary: {
      recordedAt: new Date().toISOString(),
      recipients: [
        { memberName: 'lead', physicalMessageId: 'lead-copy', status: 'accepted' },
        { memberName: 'alice', physicalMessageId: 'alice-copy', status: 'queued' },
      ],
    },
  };
  readStatus.mockResolvedValueOnce({ responsePending: true }).mockResolvedValueOnce({
    ledgerStatus: 'failed_terminal',
    reason: 'group_delivery_unconfirmed',
    responsePending: false,
  });
  try {
    await act(async () =>
      root.render(<GroupDeliveryNotice teamName="test-team" message={message} />)
    );
    expect(container.querySelector('[role=status]')).toBeNull();
    await act(async () => vi.advanceTimersByTimeAsync(15_000));
    expect(container.querySelector('[role=status]')?.textContent).toBe('alice');
    await act(async () => vi.advanceTimersByTimeAsync(120_000));
    expect(readStatus.mock.calls).toEqual([
      ['test-team', 'alice-copy'],
      ['test-team', 'alice-copy'],
    ]);
  } finally {
    await act(async () => root.unmount());
    vi.useRealTimers();
    vi.unstubAllGlobals();
  }
});

it('bounds Host delivery reads across mounted notices and stops polling terminal recipients', async () => {
  vi.useFakeTimers();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  readHostStatus.mockReset();
  readStatus.mockReset();
  const containers = [document.createElement('div'), document.createElement('div')];
  const roots = containers.map((container) => createRoot(container));
  const teamName = hostTeamSelectionKey('bounded-owner');
  const makeMessage = (prefix: string): InboxMessage => ({
    from: 'user',
    to: 'user',
    text: 'TEST',
    read: true,
    timestamp: new Date().toISOString(),
    groupChatId: 'test-group',
    groupDeliverySummary: {
      recordedAt: new Date().toISOString(),
      recipients: Array.from({ length: 40 }, (_, index) => ({
        memberName: `member-${index}`,
        physicalMessageId: `${prefix}-copy-${index}`,
        status: 'queued' as const,
      })),
    },
  });
  let activeReads = 0;
  let maximumConcurrentReads = 0;
  readHostStatus.mockImplementation(async (_team: string, id: string) => {
    activeReads += 1;
    maximumConcurrentReads = Math.max(maximumConcurrentReads, activeReads);
    await Promise.resolve();
    activeReads -= 1;
    const responsePending = id.endsWith('copy-39');
    return {
      source: 'captured-host',
      messageId: id,
      confirmation: responsePending ? 'pending' : 'confirmed',
      responsePending,
      phase: responsePending ? 'pending' : 'confirmed',
    };
  });
  try {
    await act(async () => {
      roots[0].render(<GroupDeliveryNotice teamName={teamName} message={makeMessage('first')} />);
      roots[1].render(<GroupDeliveryNotice teamName={teamName} message={makeMessage('second')} />);
    });
    const initialIds = [
      ...Array.from({ length: 40 }, (_, index) => `first-copy-${index}`),
      ...Array.from({ length: 40 }, (_, index) => `second-copy-${index}`),
    ];
    expect(readHostStatus).toHaveBeenCalledTimes(80);
    expect(maximumConcurrentReads).toBeLessThanOrEqual(8);
    expect(maximumConcurrentReads).toBeGreaterThan(1);
    expect(readHostStatus.mock.calls.map(([, id]) => id)).toEqual(initialIds);
    await act(async () => vi.advanceTimersByTimeAsync(15_000));
    expect(readHostStatus).toHaveBeenCalledTimes(82);
    expect(new Set(readHostStatus.mock.calls.slice(80).map(([, id]) => id))).toEqual(
      new Set(['first-copy-39', 'second-copy-39'])
    );
  } finally {
    await act(async () => roots.forEach((root) => root.unmount()));
    vi.useRealTimers();
    vi.unstubAllGlobals();
  }
});

it.each(['confirmed', 'unconfirmed', 'pending', 'unavailable'] as const)(
  'uses the original Host observation for %s group delivery without the legacy ledger',
  async (outcome) => {
    vi.useFakeTimers();
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    readStatus.mockReset();
    readHostStatus.mockReset();
    const container = document.createElement('div');
    const root = createRoot(container);
    const teamName = hostTeamSelectionKey('original-owner');
    const message: InboxMessage = {
      from: 'user',
      to: 'user',
      text: 'TEST',
      read: true,
      timestamp: new Date().toISOString(),
      groupChatId: 'test-group',
      groupDeliverySummary: {
        recordedAt: new Date().toISOString(),
        recipients: [{ memberName: 'alice', physicalMessageId: 'original-copy', status: 'queued' }],
      },
    };
    if (outcome === 'unavailable')
      readHostStatus.mockRejectedValue(new Error('Original owner unavailable'));
    else
      readHostStatus.mockResolvedValue({
        source: 'captured-host',
        messageId: 'original-copy',
        confirmation: outcome,
        responsePending: outcome === 'pending',
        phase: outcome,
      });
    try {
      await act(async () =>
        root.render(<GroupDeliveryNotice teamName={teamName} message={message} />)
      );
      expect(container.querySelector('[role=status]')?.textContent ?? null).toBe(
        outcome === 'unconfirmed' ? 'alice' : null
      );
      await act(async () => vi.advanceTimersByTimeAsync(120_000));
      expect(container.querySelector('[role=status]')?.textContent ?? null).toBe(
        outcome === 'confirmed' ? null : 'alice'
      );
      const count = readHostStatus.mock.calls.length;
      await act(async () => vi.advanceTimersByTimeAsync(120_000));
      expect(readHostStatus).toHaveBeenCalledTimes(count);
      expect(
        readHostStatus.mock.calls.every(([team, id]) => team === teamName && id === 'original-copy')
      ).toBe(true);
      expect(readStatus).not.toHaveBeenCalled();
    } finally {
      await act(async () => root.unmount());
      vi.useRealTimers();
      vi.unstubAllGlobals();
    }
  }
);

it.each([false, true])(
  'reserves a released Host read slot for the oldest waiter (disposed=%s)',
  async (disposed) => {
    const order: number[] = [];
    const releases = new Map<number, () => void>();
    let activeReads = 0;
    let peakReads = 0;
    let observerActive = true;
    const read = (id: number) => () =>
      new Promise<number>((resolve) => {
        order.push(id);
        activeReads += 1;
        peakReads = Math.max(peakReads, activeReads);
        releases.set(id, () => {
          releases.delete(id);
          activeReads -= 1;
          resolve(id);
        });
      });
    const alwaysActive = () => true;
    const jobs: Promise<number | string>[] = Array.from({ length: 8 }, (_, id) =>
      withHostDeliveryReadSlot(read(id), alwaysActive)
    );
    jobs.push(
      withHostDeliveryReadSlot(read(8), () => observerActive).catch((error: unknown) =>
        error instanceof Error ? error.message : String(error)
      )
    );
    jobs.push(withHostDeliveryReadSlot(read(9), alwaysActive));
    observerActive = !disposed;
    releases.get(0)!();
    // The releasing read resumes before this microtask, but its waiting observer
    // resumes after it. A newcomer must not steal that already reserved slot.
    await Promise.resolve().then(() => {
      jobs.push(withHostDeliveryReadSlot(read(10), alwaysActive));
    });
    for (let turn = 0; turn < 11; turn += 1) {
      await Promise.resolve();
      for (const release of [...releases.values()]) release();
    }
    const results = await Promise.all(jobs);
    expect(peakReads).toBe(8);
    expect(activeReads).toBe(0);
    expect(order).toEqual(
      disposed ? [0, 1, 2, 3, 4, 5, 6, 7, 9, 10] : [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10]
    );
    expect(results[8]).toBe(disposed ? 'Host delivery observer disposed' : 8);
  }
);
