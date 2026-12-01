import React, { act } from 'react';
import { createRoot } from 'react-dom/client';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { desktopTaskNotificationRowExpression } from '../../../../scripts/legacy-agent-host/desktop-task-notification-ui-smoke';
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

function taskNotificationRows(message: string): HTMLElement[] {
  return Function('document', `return ${desktopTaskNotificationRowExpression(message)}`)(document);
}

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
    expect(taskNotificationRows(overrides.message)).toEqual([host.querySelector('[role="button"]')]);
    await act(async () => root.unmount());
  });

  it('finds the original long task notification using the complete rendered message', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);
    const message =
      '[system] New task #abcaaa96: TEST unread notification ' +
      'TEST-notification-mark-read-325e6008-a6f2-4b88-8637-883fe13a6272: ' +
      'TEST unread notification TEST-notification-mark-read-325e6008-a6f2-4b88-8637-883fe13a6272';
    const neighbor = message.slice(0, 100) + 'another original Task notification';
    const onRowClick = vi.fn();
    const onArchive = vi.fn();
    const onDelete = vi.fn();
    await act(async () =>
      root.render(
        <>
          {[neighbor, message].map((text, index) => (
            <NotificationRow
              key={index}
              error={{ ...notification, id: `notification-${index}`, message: text }}
              onRowClick={onRowClick}
              onArchive={onArchive}
              onDelete={onDelete}
            />
          ))}
        </>
      )
    );
    const original = host.querySelectorAll('[role="button"]')[1];
    expect(original.querySelector('p')?.textContent).toBe(message);
    expect(original.querySelector('p')?.className).toContain('truncate');
    expect(taskNotificationRows(message)).toEqual([original]);
    expect(taskNotificationRows(neighbor)).toEqual([host.querySelector('[role="button"]')]);
    expect(taskNotificationRows(message.slice(0, 100) + '...')).toEqual([]);
    expect(taskNotificationRows(message + ' stale')).toEqual([]);
    expect(taskNotificationRows('[system] New task #foreign: another notification')).toEqual([]);
    expect(onRowClick).not.toHaveBeenCalled();
    expect(onArchive).not.toHaveBeenCalled();
    expect(onDelete).not.toHaveBeenCalled();
    await act(async () => root.unmount());
  });

  it('retains duplicate exact task messages so the smoke cannot select an ambiguous row', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);
    const message = '[system] ' + 'TEST duplicate Task notification '.repeat(5);
    const onRowClick = vi.fn();
    const onArchive = vi.fn();
    const onDelete = vi.fn();
    await act(async () =>
      root.render(
        <>
          {[1, 2].map((id) => (
            <NotificationRow
              key={id}
              error={{ ...notification, id: `notification-${id}`, message }}
              onRowClick={onRowClick}
              onArchive={onArchive}
              onDelete={onDelete}
            />
          ))}
        </>
      )
    );
    expect(taskNotificationRows(message)).toEqual([...host.querySelectorAll('[role="button"]')]);
    expect(taskNotificationRows(message)).toHaveLength(2);
    expect(onRowClick).not.toHaveBeenCalled();
    expect(onArchive).not.toHaveBeenCalled();
    expect(onDelete).not.toHaveBeenCalled();
    await act(async () => root.unmount());
  });
});
