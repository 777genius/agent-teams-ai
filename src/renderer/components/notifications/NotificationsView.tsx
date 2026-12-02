/**
 * NotificationsView - Linear Inbox-style notifications page.
 * Single list showing all notifications with unread indicator.
 * Search and filter the notification history without changing its contents.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { useAppTranslation } from '@features/localization/renderer';
import { useRelativeTimeClock } from '@renderer/hooks/useRelativeTimeClock';
import { useStore } from '@renderer/store';
import { useVirtualizer } from '@tanstack/react-virtual';
import { CheckCheck, Inbox, Loader2, Trash2 } from 'lucide-react';
import { useShallow } from 'zustand/react/shallow';

import { NotificationFilterControls } from './NotificationFilterControls';
import {
  DEFAULT_NOTIFICATION_FILTERS,
  filterNotifications,
  notificationFilterCount,
  notificationFilterOptions,
} from './notificationFilters';
import { NotificationRow } from './NotificationRow';

import type { NotificationFilters } from './notificationFilters';
import type { DetectedError } from '@renderer/types/data';

// Virtual list constants
const ROW_HEIGHT = 56;
const OVERSCAN = 5;

export const NotificationsView = (): React.JSX.Element => {
  const { t } = useAppTranslation('common');
  const {
    notifications,
    unreadCount,
    fetchNotifications,
    markNotificationRead,
    markAllNotificationsRead,
    deleteNotification,
    clearNotifications,
    navigateToError,
  } = useStore(
    useShallow((s) => ({
      notifications: s.notifications,
      unreadCount: s.unreadCount,
      fetchNotifications: s.fetchNotifications,
      markNotificationRead: s.markNotificationRead,
      markAllNotificationsRead: s.markAllNotificationsRead,
      deleteNotification: s.deleteNotification,
      clearNotifications: s.clearNotifications,
      navigateToError: s.navigateToError,
    }))
  );

  const parentRef = useRef<HTMLDivElement>(null);
  const clearIdsRef = useRef<string[]>([]);
  const clearTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [showClearConfirm, setShowClearConfirm] = useState(false);
  const [filters, setFilters] = useState<NotificationFilters>({ ...DEFAULT_NOTIFICATION_FILTERS });
  const [search, setSearch] = useState('');
  const [bulkBusy, setBulkBusy] = useState(false);
  const now = useRelativeTimeClock(filters.period !== 'all');
  const hasFilter = notificationFilterCount(filters, search) > 0;

  useEffect(
    () => () => {
      if (clearTimerRef.current !== null) clearTimeout(clearTimerRef.current);
    },
    []
  );

  // Fetch notifications on mount
  useEffect(() => {
    const loadNotifications = async (): Promise<void> => {
      setIsLoading(true);
      try {
        await fetchNotifications();
      } finally {
        setIsLoading(false);
      }
    };
    void loadNotifications();
  }, [fetchNotifications]);

  // Sort notifications by timestamp (most recent first)
  const sortedNotifications = useMemo(() => {
    return [...notifications].sort((a, b) => b.timestamp - a.timestamp);
  }, [notifications]);

  const types = useMemo(
    () => notificationFilterOptions(sortedNotifications, 'type', t('notifications.filters.other')),
    [sortedNotifications, t]
  );
  const projects = useMemo(
    () =>
      notificationFilterOptions(sortedNotifications, 'project', t('notifications.filters.other')),
    [sortedNotifications, t]
  );
  const filteredNotifications = useMemo(
    () => filterNotifications(sortedNotifications, filters, search, now),
    [sortedNotifications, filters, search, now]
  );

  // Estimate item size
  const estimateSize = useCallback(() => ROW_HEIGHT, []);

  // Set up virtualizer
  const rowVirtualizer = useVirtualizer({
    count: filteredNotifications.length,
    getScrollElement: () => parentRef.current,
    estimateSize,
    overscan: OVERSCAN,
  });

  // Scroll to top when filter changes
  useEffect(() => {
    rowVirtualizer.scrollToIndex(0);
  }, [filters, search, rowVirtualizer]);

  // Derive filtered unread count for scoped button visibility
  const filteredUnreadCount = useMemo(() => {
    if (!hasFilter) return unreadCount;
    return filteredNotifications.filter((n) => !n.isRead).length;
  }, [hasFilter, filteredNotifications, unreadCount]);

  // Handle mark all read (scoped to active filter)
  const handleMarkAllRead = async (): Promise<void> => {
    if (bulkBusy) return;
    setBulkBusy(true);
    try {
      if (hasFilter)
        await Promise.all(
          filteredNotifications.filter((n) => !n.isRead).map((n) => markNotificationRead(n.id))
        );
      else await markAllNotificationsRead();
    } finally {
      setBulkBusy(false);
    }
  };

  // Handle clear all with confirmation (scoped to active filter)
  const handleClearAll = async (): Promise<void> => {
    if (bulkBusy) return;
    if (showClearConfirm) {
      setBulkBusy(true);
      try {
        if (hasFilter) await Promise.all(clearIdsRef.current.map((id) => deleteNotification(id)));
        else await clearNotifications();
      } finally {
        clearIdsRef.current = [];
        if (clearTimerRef.current !== null) clearTimeout(clearTimerRef.current);
        clearTimerRef.current = null;
        setShowClearConfirm(false);
        setBulkBusy(false);
      }
    } else {
      clearIdsRef.current = filteredNotifications.map((n) => n.id);
      setShowClearConfirm(true);
      // Auto-hide confirmation after 3 seconds
      clearTimerRef.current = setTimeout(() => {
        clearIdsRef.current = [];
        clearTimerRef.current = null;
        setShowClearConfirm(false);
      }, 3000);
    }
  };

  // Handle archive (mark as read)
  const handleArchive = async (id: string): Promise<void> => {
    await markNotificationRead(id);
  };

  // Handle delete
  const handleDelete = async (id: string): Promise<void> => {
    await deleteNotification(id);
  };

  // Handle row click - navigate to error
  const handleRowClick = (error: DetectedError): void => {
    // Mark as read when navigating
    if (!error.isRead) {
      void markNotificationRead(error.id);
    }
    navigateToError(error);
  };

  const resetConfirmation = (): void => {
    clearIdsRef.current = [];
    if (clearTimerRef.current !== null) clearTimeout(clearTimerRef.current);
    clearTimerRef.current = null;
    setShowClearConfirm(false);
  };

  // Loading state
  if (isLoading) {
    return (
      <div
        className="flex flex-1 flex-col overflow-hidden"
        style={{ backgroundColor: 'var(--color-surface)' }}
      >
        <div className="flex items-center justify-center py-16">
          <Loader2
            className="mr-2 size-5 animate-spin"
            style={{ color: 'var(--color-text-muted)' }}
          />
          <span className="text-sm" style={{ color: 'var(--color-text-muted)' }}>
            {t('notifications.loading')}
          </span>
        </div>
      </div>
    );
  }

  return (
    <div
      className="flex flex-1 flex-col overflow-hidden"
      style={{ backgroundColor: 'var(--color-surface)' }}
    >
      {/* Header */}
      <div className="shrink-0 border-b" style={{ borderColor: 'var(--color-border-subtle)' }}>
        <div className="flex items-center justify-between px-4 py-3">
          {/* Title */}
          <div className="flex items-center gap-2">
            <Inbox className="size-4" style={{ color: 'var(--color-text-secondary)' }} />
            <span className="text-sm font-medium" style={{ color: 'var(--color-text)' }}>
              {t('notifications.title')}
            </span>
            {notifications.length > 0 && (
              <span className="text-xs" style={{ color: 'var(--color-text-muted)' }}>
                {hasFilter
                  ? filteredUnreadCount > 0
                    ? t('notifications.counts.unreadInFilter', { count: filteredUnreadCount })
                    : t('notifications.counts.inFilter', { count: filteredNotifications.length })
                  : unreadCount > 0
                    ? t('notifications.counts.unread', { count: unreadCount })
                    : t('notifications.counts.total', { count: notifications.length })}
              </span>
            )}
          </div>

          {/* Action Buttons */}
          {notifications.length > 0 && (
            <div className="flex items-center gap-1">
              {/* Mark all/filtered read */}
              {filteredUnreadCount > 0 && (
                <button
                  onClick={handleMarkAllRead}
                  disabled={bulkBusy}
                  className="flex items-center gap-1.5 rounded-md px-2 py-1.5 text-xs transition-colors hover:opacity-80"
                  style={{ color: 'var(--color-text-muted)' }}
                  title={
                    hasFilter
                      ? t('notifications.actions.markFilteredAsRead')
                      : t('notifications.actions.markAllAsRead')
                  }
                >
                  <CheckCheck className="size-4" />
                  <span className="hidden sm:inline">
                    {hasFilter
                      ? t('notifications.actions.markFilteredRead')
                      : t('notifications.actions.markAllRead')}
                  </span>
                </button>
              )}
              {/* Clear all/filtered */}
              <button
                onClick={handleClearAll}
                disabled={bulkBusy || filteredNotifications.length === 0}
                className={`flex items-center gap-1.5 rounded-md px-2 py-1.5 text-xs transition-colors ${
                  showClearConfirm
                    ? 'bg-red-500/20 text-red-400 hover:bg-red-500/30'
                    : 'hover:opacity-80'
                }`}
                style={showClearConfirm ? undefined : { color: 'var(--color-text-muted)' }}
                title={
                  hasFilter
                    ? t('notifications.actions.clearFilteredNotifications')
                    : t('notifications.actions.clearAllNotifications')
                }
              >
                <Trash2 className="size-4" />
                <span className="hidden sm:inline">
                  {showClearConfirm
                    ? t('notifications.actions.clickToConfirm')
                    : hasFilter
                      ? t('notifications.actions.clearFiltered')
                      : t('notifications.actions.clearAll')}
                </span>
              </button>
            </div>
          )}
        </div>
      </div>

      <NotificationFilterControls
        filters={filters}
        search={search}
        types={types}
        projects={projects}
        onSearch={(value) => {
          resetConfirmation();
          setSearch(value);
        }}
        onChange={(value) => {
          resetConfirmation();
          setFilters(value);
        }}
        onReset={() => {
          resetConfirmation();
          setFilters({ ...DEFAULT_NOTIFICATION_FILTERS });
          setSearch('');
        }}
      />

      {/* Notifications List */}
      <div ref={parentRef} className="flex-1 overflow-y-auto">
        {filteredNotifications.length === 0 ? (
          <div
            className="flex flex-col items-center justify-center py-16"
            style={{ color: 'var(--color-text-muted)' }}
          >
            <Inbox className="mb-3 size-10 opacity-30" />
            <p className="mb-1 text-sm font-medium">
              {hasFilter
                ? t('notifications.empty.noMatching')
                : t('notifications.empty.noNotifications')}
            </p>
            <p className="text-xs opacity-70">
              {hasFilter
                ? t('notifications.empty.tryDifferentFilter')
                : t('notifications.empty.allCaughtUp')}
            </p>
          </div>
        ) : (
          <div
            style={{
              height: `${rowVirtualizer.getTotalSize()}px`,
              width: '100%',
              position: 'relative',
            }}
          >
            {rowVirtualizer.getVirtualItems().map((virtualRow) => {
              const notification = filteredNotifications[virtualRow.index];
              if (!notification) return null;

              return (
                <div
                  key={virtualRow.key}
                  style={{
                    position: 'absolute',
                    top: 0,
                    left: 0,
                    width: '100%',
                    height: `${virtualRow.size}px`,
                    transform: `translateY(${virtualRow.start}px)`,
                  }}
                >
                  <NotificationRow
                    error={notification}
                    onRowClick={() => handleRowClick(notification)}
                    onArchive={() => handleArchive(notification.id)}
                    onDelete={() => handleDelete(notification.id)}
                  />
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
