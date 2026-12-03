import React, { act } from 'react';
import { createRoot } from 'react-dom/client';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { NotificationRow } from '../../../../src/renderer/components/notifications/NotificationRow';

import type { DetectedError } from '../../../../src/renderer/types/data';

vi.mock('@features/localization/renderer', () => ({
  useAppTranslation: () => ({ t: (key: string) => key }),
}));

vi.mock('@renderer/components/team/MemberBadge', () => ({
  MemberBadge: ({ name, teamName }: { name: string; teamName: string }) => (
    <span data-testid="notification-sender" data-team={teamName}>
      {name}
    </span>
  ),
}));

const notification: DetectedError = {
  id: 'notification-1',
  timestamp: Date.now(),
  createdAt: Date.now(),
  sessionId: 'team:alpha',
  projectId: 'alpha',
  filePath: '',
  source: 'user_inbox',
  category: 'team',
  message: '',
  isRead: false,
  context: { projectName: 'Alpha' },
};

afterEach(() => {
  document.body.innerHTML = '';
  vi.unstubAllGlobals();
});

describe('notification row', () => {
  it('shows the full available message and the associated teammate', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);
    const text = 'Please review ' + 'the change '.repeat(35);
    const onRowClick = vi.fn();
    await act(async () =>
      root.render(
        <NotificationRow
          error={{ ...notification, message: `[alice] ${text}` }}
          onRowClick={onRowClick}
          onArchive={vi.fn()}
          onDelete={vi.fn()}
        />
      )
    );
    expect(host.querySelector('[data-testid="notification-sender"]')?.textContent).toBe('alice');
    expect(
      host.querySelector('[data-testid="notification-sender"]')?.getAttribute('data-team')
    ).toBe('alpha');
    expect(host.querySelector('p')?.textContent).toBe(text);
    expect(host.querySelector('p')?.className).toContain('truncate');
    await act(async () => (host.querySelector('[role="button"]') as HTMLElement).click());
    expect(onRowClick).toHaveBeenCalledOnce();
    await act(async () => root.unmount());
  });

  it.each([
    { category: 'team' as const, message: '[system] Team launched' },
    { category: 'team' as const, message: '[user] Hello' },
    { category: undefined, sessionId: 'session-1', message: '[warning] Compiler failed' },
  ])('keeps system, user, and non-team prefixes as plain text', async (overrides) => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);
    await act(async () =>
      root.render(
        <NotificationRow
          error={{ ...notification, ...overrides }}
          onRowClick={vi.fn()}
          onArchive={vi.fn()}
          onDelete={vi.fn()}
        />
      )
    );
    expect(host.querySelector('[data-testid="notification-sender"]')).toBeNull();
    expect(host.querySelector('p')?.textContent).toBe(overrides.message);
    await act(async () => root.unmount());
  });
});
