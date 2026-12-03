import type { DetectedError } from '@renderer/types/data';

export type NotificationPeriod = 'all' | 'day' | 'week' | 'month';

export interface NotificationFilters {
  type: string | null;
  project: string | null;
  unreadOnly: boolean;
  period: NotificationPeriod;
}

export const DEFAULT_NOTIFICATION_FILTERS: Readonly<NotificationFilters> = {
  type: null,
  project: null,
  unreadOnly: false,
  period: 'all',
};

export interface NotificationFilterOption {
  value: string;
  label: string;
  count: number;
}

export const notificationTypeKey = (item: DetectedError): string =>
  item.triggerName == null ? 'other' : `named:${item.triggerName}`;

export const notificationProjectKey = (item: DetectedError): string =>
  item.sessionId?.startsWith('team:')
    ? `team:${item.sessionId.slice(5)}`
    : `project:${item.projectId || item.context?.cwd || item.context?.projectName || ''}`;

export function notificationFilterOptions(
  items: readonly DetectedError[],
  kind: 'type' | 'project',
  otherLabel: string
): NotificationFilterOption[] {
  const options = new Map<string, NotificationFilterOption>();
  for (const item of items) {
    const value = kind === 'type' ? notificationTypeKey(item) : notificationProjectKey(item);
    const label = kind === 'type' ? (item.triggerName ?? otherLabel) : item.context?.projectName;
    const existing = options.get(value);
    if (existing) existing.count++;
    else options.set(value, { value, label: label || otherLabel, count: 1 });
  }
  const labels = new Map<string, number>();
  for (const option of options.values()) {
    labels.set(option.label, (labels.get(option.label) ?? 0) + 1);
  }
  const resolved = [...options.values()].map((option) =>
    kind === 'project' && (labels.get(option.label) ?? 0) > 1
      ? {
          ...option,
          label: `${option.label} · ${option.value.slice(option.value.indexOf(':') + 1)}`,
        }
      : option
  );
  return resolved.sort((a, b) => a.label.localeCompare(b.label) || a.value.localeCompare(b.value));
}

export function notificationFilterCount(filters: NotificationFilters, search: string): number {
  return (
    Number(filters.type !== null) +
    Number(filters.project !== null) +
    Number(filters.unreadOnly) +
    Number(filters.period !== 'all') +
    Number(search.trim() !== '')
  );
}

export function filterNotifications(
  items: readonly DetectedError[],
  filters: NotificationFilters,
  search: string,
  now: number
): DetectedError[] {
  const query = search.trim().toLocaleLowerCase();
  const periodMs = { all: 0, day: 86_400_000, week: 7 * 86_400_000, month: 30 * 86_400_000 };
  return items.filter((item) => {
    if (filters.type !== null && notificationTypeKey(item) !== filters.type) return false;
    if (filters.project !== null && notificationProjectKey(item) !== filters.project) return false;
    if (filters.unreadOnly && item.isRead) return false;
    if (
      filters.period !== 'all' &&
      (!Number.isFinite(item.timestamp) || item.timestamp < now - periodMs[filters.period])
    )
      return false;
    return (
      !query ||
      [
        item.message,
        item.triggerName,
        item.source,
        item.context?.projectName,
        item.sessionId,
        item.projectId,
      ].some((value) => value?.toLocaleLowerCase().includes(query))
    );
  });
}
