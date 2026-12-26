import React, { act } from 'react';
import { createRoot } from 'react-dom/client';

import { expect, it, vi } from 'vitest';

import { hostTeamSelectionKey } from '../../../src/features/agent-backend/contracts/teamSelection';
import { LOCAL_GROUP_CATALOG_POLL_MS } from '../../../src/features/team-group-chats/renderer/hooks/teamGroupCatalogStore';
import { useTeamGroupChats } from '../../../src/features/team-group-chats/renderer/hooks/useTeamGroupChats';

type ChangeListener = (event: unknown, change: { teamName: string; type: string }) => void;
const ports = vi.hoisted(() => {
  const listeners = new Set<ChangeListener>();
  return {
    list: vi.fn(),
    listeners,
    change: (event: unknown, change: { teamName: string; type: string }) => {
      for (const listener of [...listeners]) listener(event, change);
    },
  };
});
vi.mock('@renderer/api', () => ({
  api: {
    teamGroupChats: { list: ports.list },
    teams: {
      onTeamChange: (callback: ChangeListener) => {
        ports.listeners.add(callback);
        return () => {
          ports.listeners.delete(callback);
        };
      },
    },
  },
}));

it('coalesces catalog event bursts and keeps a new context independent of pending work', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const releases: (() => void)[] = [];
  ports.list.mockImplementation(
    () =>
      new Promise<[]>((resolve) => {
        releases.push(() => resolve([]));
      })
  );
  let state: ReturnType<typeof useTeamGroupChats>;
  function Probe({ context = 'a' }: { context?: string }) {
    state = useTeamGroupChats('sandbox', context, 'roster');
    return null;
  }
  const view = createRoot(document.createElement('div'));
  try {
    await act(async () => {
      view.render(<Probe />);
    });
    expect(ports.list).toHaveBeenCalledTimes(1);
    await act(async () => {
      for (let i = 0; i < 30; i++) {
        void state!.refresh();
        ports.change(null, { teamName: 'sandbox', type: 'inbox' });
      }
    });
    expect(ports.list).toHaveBeenCalledTimes(1);
    await act(async () => {
      releases.shift()!();
    });
    expect(ports.list).toHaveBeenCalledTimes(2); // One trailing refresh for all events.
    await act(async () => {
      view.render(<Probe context="b" />);
    });
    expect(ports.list).toHaveBeenCalledTimes(3);
    await act(async () => {
      releases.shift()!();
    });
    expect(state!.loading).toBe(true); // Old context cannot publish its result.
    await act(async () => {
      releases.shift()!();
    });
    expect(state!.loading).toBe(false);
    await act(async () => {
      void state!.refresh();
    });
    expect(ports.list).toHaveBeenCalledTimes(4); // No settled-result cache.
    await act(async () => {
      releases.shift()!();
    });
  } finally {
    await act(async () => {
      view.unmount();
    });
    vi.unstubAllGlobals();
  }
});

it('shares one catalog and one read per change across views, polling only local Teams', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.useFakeTimers();
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' });
  ports.list.mockReset();
  ports.list.mockResolvedValue([]);
  const host = hostTeamSelectionKey('TEST-handle');
  function Views({ teamName }: { teamName: string }) {
    useTeamGroupChats(teamName, 'TEST-context', '');
    useTeamGroupChats(teamName, 'TEST-context', 'alice\0bob');
    return null;
  }
  const view = createRoot(document.createElement('div'));
  try {
    await act(async () => {
      view.render(<Views teamName={host} />);
    });
    expect(ports.list).toHaveBeenCalledTimes(1);
    expect(ports.listeners.size).toBe(1);
    await act(async () => {
      ports.change(null, { teamName: host, type: 'config' });
    });
    expect(ports.list).toHaveBeenCalledTimes(2);
    // A Host Team catalog follows its change feed, without a timer.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(LOCAL_GROUP_CATALOG_POLL_MS * 3);
    });
    expect(ports.list).toHaveBeenCalledTimes(2);
    await act(async () => {
      view.render(<Views teamName="local-team" />);
    });
    expect(ports.list).toHaveBeenCalledTimes(3);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(LOCAL_GROUP_CATALOG_POLL_MS);
    });
    expect(ports.list).toHaveBeenCalledTimes(4);
  } finally {
    await act(async () => {
      view.unmount();
    });
    Reflect.deleteProperty(document, 'visibilityState');
    vi.useRealTimers();
    vi.unstubAllGlobals();
  }
  expect(ports.listeners.size).toBe(0);
});

it('reads again after a roster change even while a read is in flight', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const releases: (() => void)[] = [];
  ports.list.mockReset();
  ports.list.mockImplementation(
    () =>
      new Promise<[]>((resolve) => {
        releases.push(() => resolve([]));
      })
  );
  function Probe({ roster }: { roster: string }) {
    useTeamGroupChats('roster-team', 'TEST-context', roster);
    return null;
  }
  const view = createRoot(document.createElement('div'));
  try {
    await act(async () => {
      view.render(<Probe roster="alice" />);
    });
    await act(async () => {
      view.render(<Probe roster={'alice\0bob'} />);
    });
    expect(ports.list).toHaveBeenCalledTimes(1);
    await act(async () => {
      releases.shift()!();
    });
    expect(ports.list).toHaveBeenCalledTimes(2);
    await act(async () => {
      releases.shift()!();
    });
  } finally {
    await act(async () => {
      view.unmount();
    });
    vi.unstubAllGlobals();
  }
});
