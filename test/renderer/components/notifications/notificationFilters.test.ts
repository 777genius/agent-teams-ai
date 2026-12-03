import { describe, expect, it } from 'vitest';

import {
  DEFAULT_NOTIFICATION_FILTERS,
  filterNotifications,
  notificationFilterCount,
  notificationFilterOptions,
  notificationProjectKey,
  notificationTypeKey,
} from '../../../../src/renderer/components/notifications/notificationFilters';

import type { DetectedError } from '../../../../src/renderer/types/data';

const now = Date.parse('2026-11-30T12:00:00Z');
const make = (overrides: Partial<DetectedError> = {}): DetectedError => ({
  id: 'id',
  timestamp: now,
  createdAt: now,
  sessionId: 'team:alpha',
  projectId: 'alpha',
  filePath: '',
  source: 'user_inbox',
  message: '[alice] Need a review',
  isRead: false,
  triggerName: 'User Inbox',
  context: { projectName: 'Alpha' },
  ...overrides,
});

describe('notification filtering', () => {
  const first = make();
  const old = make({ id: 'old', timestamp: now - 8 * 86_400_000, isRead: true });
  const other = make({
    id: 'other',
    sessionId: 'team:beta',
    projectId: 'beta',
    triggerName: undefined,
    message: 'Deployment failed',
    context: { projectName: 'Beta' },
  });

  it('combines type, team, unread, age, and case-insensitive search', () => {
    const filters = {
      type: notificationTypeKey(first),
      project: notificationProjectKey(first),
      unreadOnly: true,
      period: 'week' as const,
    };
    expect(
      filterNotifications([first, old, other], filters, ' ALICE ', now).map((item) => item.id)
    ).toEqual(['id']);
    expect(notificationFilterCount(filters, ' ALICE ')).toBe(5);
    expect(filterNotifications([first, old, other], filters, 'missing', now)).toEqual([]);
  });

  it('applies rolling age ranges and excludes invalid timestamps', () => {
    const invalid = make({ id: 'invalid', timestamp: NaN });
    expect(
      filterNotifications(
        [first, old, invalid],
        { ...DEFAULT_NOTIFICATION_FILTERS, period: 'day' },
        '',
        now
      )
    ).toEqual([first]);
    expect(
      filterNotifications(
        [first, old],
        { ...DEFAULT_NOTIFICATION_FILTERS, period: 'month' },
        '',
        now
      )
    ).toEqual([first, old]);
    expect(
      filterNotifications([first, old, invalid], { ...DEFAULT_NOTIFICATION_FILTERS }, '', now)
    ).toHaveLength(3);
  });

  it('keeps unnamed types and same-named teams distinct', () => {
    const namedOther = make({ id: 'named', triggerName: 'other' });
    expect(notificationTypeKey(other)).not.toBe(notificationTypeKey(namedOther));
    const sameName = make({
      id: 'same',
      sessionId: 'team:other-alpha',
      context: { projectName: 'Alpha' },
    });
    expect(notificationFilterOptions([first, sameName, other], 'project', 'Other')).toHaveLength(3);
    expect(notificationFilterOptions([other, namedOther], 'type', 'Other')).toHaveLength(2);
    expect(
      filterNotifications(
        [other, namedOther],
        { ...DEFAULT_NOTIFICATION_FILTERS, type: 'other' },
        '',
        now
      )
    ).toEqual([other]);
  });
});
