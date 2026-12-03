import React, { act } from 'react';
import { createRoot } from 'react-dom/client';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { DetectedError } from '../../../../src/renderer/types/data';

const mocks = vi.hoisted(() => ({
  fetch: vi.fn(async () => {}),
  mark: vi.fn(async (_id: string) => {}),
  markAll: vi.fn(async () => {}),
  remove: vi.fn(async (_id: string) => {}),
  clear: vi.fn(async () => {}),
  navigate: vi.fn(),
  count: 0,
  scroll: vi.fn(),
}));

const notifications: DetectedError[] = [
  {
    id: 'a',
    timestamp: 20,
    createdAt: 20,
    sessionId: 'team:alpha',
    projectId: 'alpha',
    filePath: '',
    source: 'user_inbox',
    message: '[alice] Review the design',
    isRead: false,
    triggerName: 'User Inbox',
    context: { projectName: 'Alpha' },
  },
  {
    id: 'b',
    timestamp: 10,
    createdAt: 10,
    sessionId: 'team:beta',
    projectId: 'beta',
    filePath: '',
    source: 'user_inbox',
    message: '[bob] Other message',
    isRead: false,
    triggerName: 'User Inbox',
    context: { projectName: 'Beta' },
  },
  {
    id: 'c',
    timestamp: 5,
    createdAt: 5,
    sessionId: 'team:alpha',
    projectId: 'alpha',
    filePath: '',
    source: 'user_inbox',
    message: '[alice] Read message',
    isRead: true,
    triggerName: 'User Inbox',
    context: { projectName: 'Alpha' },
  },
];

vi.mock('@features/localization/renderer', () => ({
  useAppTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock('@renderer/hooks/useRelativeTimeClock', () => ({ useRelativeTimeClock: () => Date.now() }));
vi.mock('@renderer/store', () => ({
  useStore: (selector: (state: unknown) => unknown) =>
    selector({
      notifications,
      unreadCount: 2,
      fetchNotifications: mocks.fetch,
      markNotificationRead: mocks.mark,
      markAllNotificationsRead: mocks.markAll,
      deleteNotification: mocks.remove,
      clearNotifications: mocks.clear,
      navigateToError: mocks.navigate,
    }),
}));
vi.mock('zustand/react/shallow', () => ({ useShallow: <T,>(selector: T) => selector }));
vi.mock('@tanstack/react-virtual', () => ({
  useVirtualizer: ({ count }: { count: number }) => {
    mocks.count = count;
    return virtualizer;
  },
}));
const virtualizer = {
  scrollToIndex: mocks.scroll,
  getTotalSize: () => mocks.count * 56,
  getVirtualItems: () =>
    Array.from({ length: mocks.count }, (_, index) => ({
      key: index,
      index,
      size: 56,
      start: index * 56,
    })),
};
vi.mock('../../../../src/renderer/components/notifications/NotificationRow', () => ({
  NotificationRow: ({ error }: { error: DetectedError }) => (
    <div data-testid="notification-row">{error.message}</div>
  ),
}));

import { NotificationsView } from '../../../../src/renderer/components/notifications/NotificationsView';
import { NotificationFilterControls } from '../../../../src/renderer/components/notifications/NotificationFilterControls';

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.clearAllMocks();
});
afterEach(() => {
  document.body.innerHTML = '';
  vi.unstubAllGlobals();
});

describe('notification filter actions', () => {
  it('shows active filter labels and removes a single criterion', async () => {
    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);
    const onChange = vi.fn();
    const filters = {
      type: 'named:User Inbox',
      project: 'team:alpha',
      unreadOnly: false,
      period: 'week' as const,
    };
    await act(async () =>
      root.render(
        <NotificationFilterControls
          filters={filters}
          search=""
          types={[{ value: 'named:User Inbox', label: 'User Inbox', count: 2 }]}
          projects={[{ value: 'team:alpha', label: 'Alpha', count: 2 }]}
          onChange={onChange}
          onSearch={vi.fn()}
          onReset={vi.fn()}
        />
      )
    );
    const chip = [...host.querySelectorAll('button')].find(
      (node) => node.textContent === 'User Inbox'
    );
    expect(chip).toBeDefined();
    expect(host.textContent).toContain('Alpha');
    await act(async () => chip!.click());
    expect(onChange).toHaveBeenCalledExactlyOnceWith({ ...filters, type: null });
    await act(async () => root.unmount());
  });

  it('limits mark-read and clear to search matches, never the entire trigger or history', async () => {
    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);
    await act(async () => {
      root.render(<NotificationsView />);
      await Promise.resolve();
    });
    const input = host.querySelector('input[type="search"]') as HTMLInputElement;
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    await act(async () => {
      setter.call(input, 'review');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(host.querySelectorAll('[data-testid="notification-row"]')).toHaveLength(1);
    const button = (text: string) =>
      [...host.querySelectorAll('button')].find((node) => node.textContent?.includes(text))!;
    await act(async () => {
      button('notifications.actions.markFilteredRead').click();
      await Promise.resolve();
    });
    expect(mocks.mark).toHaveBeenCalledExactlyOnceWith('a');
    expect(mocks.markAll).not.toHaveBeenCalled();
    await act(async () => button('notifications.actions.clearFiltered').click());
    await act(async () => {
      button('notifications.actions.clickToConfirm').click();
      await Promise.resolve();
    });
    expect(mocks.remove).toHaveBeenCalledExactlyOnceWith('a');
    expect(mocks.clear).not.toHaveBeenCalled();
    await act(async () => root.unmount());
  });

  it('cancels a pending clear when filters change', async () => {
    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);
    await act(async () => {
      root.render(<NotificationsView />);
      await Promise.resolve();
    });
    const find = (key: string) =>
      [...host.querySelectorAll('button')].find((node) => node.textContent?.includes(key))!;
    await act(async () => find('notifications.actions.clearAll').click());
    expect(find('notifications.actions.clickToConfirm')).toBeTruthy();
    await act(async () => find('notifications.filters.unreadOnly').click());
    expect(
      [...host.querySelectorAll('button')].some((node) =>
        node.textContent?.includes('notifications.actions.clickToConfirm')
      )
    ).toBe(false);
    expect(host.querySelectorAll('[data-testid="notification-row"]')).toHaveLength(2);
    expect(mocks.clear).not.toHaveBeenCalled();
    await act(async () => root.unmount());
  });
});
