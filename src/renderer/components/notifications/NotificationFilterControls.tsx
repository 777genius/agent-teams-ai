import { useState } from 'react';

import { useAppTranslation } from '@features/localization/renderer';
import { Button } from '@renderer/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@renderer/components/ui/dialog';
import { Input } from '@renderer/components/ui/input';
import { Label } from '@renderer/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@renderer/components/ui/select';
import { ListFilter, Search, X } from 'lucide-react';

import { DEFAULT_NOTIFICATION_FILTERS, notificationFilterCount } from './notificationFilters';

import type {
  NotificationFilterOption,
  NotificationFilters,
  NotificationPeriod,
} from './notificationFilters';

const ALL = '__all__';

interface Props {
  filters: NotificationFilters;
  search: string;
  types: readonly NotificationFilterOption[];
  projects: readonly NotificationFilterOption[];
  onSearch(value: string): void;
  onChange(value: NotificationFilters): void;
  onReset(): void;
}

export const NotificationFilterControls = ({
  filters,
  search,
  types,
  projects,
  onSearch,
  onChange,
  onReset,
}: Readonly<Props>): React.JSX.Element => {
  const { t } = useAppTranslation('common');
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<NotificationFilters>({ ...filters });
  const count = notificationFilterCount(filters, search);
  const activeDetails: Array<{ key: 'type' | 'project' | 'period'; label: string }> = [];
  if (filters.type !== null) {
    activeDetails.push({
      key: 'type',
      label:
        types.find((option) => option.value === filters.type)?.label ??
        (filters.type.startsWith('named:')
          ? filters.type.slice(6)
          : t('notifications.filters.other')),
    });
  }
  if (filters.project !== null) {
    activeDetails.push({
      key: 'project',
      label:
        projects.find((option) => option.value === filters.project)?.label ??
        filters.project.slice(filters.project.indexOf(':') + 1),
    });
  }
  if (filters.period !== 'all') {
    const labels = {
      day: t('notifications.filters.lastDay'),
      week: t('notifications.filters.lastWeek'),
      month: t('notifications.filters.lastMonth'),
    };
    activeDetails.push({ key: 'period', label: labels[filters.period] });
  }
  const setOpenState = (next: boolean): void => {
    if (next) setDraft({ ...filters });
    setOpen(next);
  };

  return (
    <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-border px-4 py-2">
      <div className="relative min-w-36 flex-1">
        <Search
          className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-text-muted"
          aria-hidden="true"
        />
        <Input
          type="search"
          aria-label={t('notifications.filters.search')}
          placeholder={t('notifications.filters.search')}
          value={search}
          onChange={(event) => onSearch(event.target.value)}
          className="pl-9"
        />
      </div>
      <Button
        type="button"
        variant={filters.unreadOnly ? 'secondary' : 'outline'}
        size="sm"
        className="h-9"
        aria-pressed={filters.unreadOnly}
        onClick={() => onChange({ ...filters, unreadOnly: !filters.unreadOnly })}
      >
        {t('notifications.filters.unreadOnly')}
      </Button>
      <Dialog open={open} onOpenChange={setOpenState}>
        <DialogTrigger asChild>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-9"
            data-testid="notification-filter-trigger"
          >
            <ListFilter className="size-4" aria-hidden="true" />
            {t('notifications.filters.title')}
            {count > 0 && (
              <span className="rounded-full bg-surface-raised px-1.5 text-xs tabular-nums">
                {count}
              </span>
            )}
          </Button>
        </DialogTrigger>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>{t('notifications.filters.title')}</DialogTitle>
            <DialogDescription>{t('notifications.filters.description')}</DialogDescription>
          </DialogHeader>
          <div className="grid gap-4">
            <div className="grid gap-2">
              <Label htmlFor="notification-filter-type">{t('notifications.filters.type')}</Label>
              <Select
                value={draft.type ?? ALL}
                onValueChange={(type) =>
                  setDraft((value) => ({ ...value, type: type === ALL ? null : type }))
                }
              >
                <SelectTrigger id="notification-filter-type">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={ALL}>{t('notifications.filters.allTypes')}</SelectItem>
                  {types.map((option) => (
                    <SelectItem key={option.value} value={option.value}>
                      {option.label} ({option.count})
                    </SelectItem>
                  ))}
                  {draft.type && !types.some((option) => option.value === draft.type) && (
                    <SelectItem value={draft.type}>
                      {draft.type.startsWith('named:')
                        ? draft.type.slice(6)
                        : t('notifications.filters.other')}
                    </SelectItem>
                  )}
                </SelectContent>
              </Select>
            </div>
            <div className="grid gap-2">
              <Label htmlFor="notification-filter-project">
                {t('notifications.filters.project')}
              </Label>
              <Select
                value={draft.project ?? ALL}
                onValueChange={(project) =>
                  setDraft((value) => ({ ...value, project: project === ALL ? null : project }))
                }
              >
                <SelectTrigger id="notification-filter-project">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={ALL}>{t('notifications.filters.allProjects')}</SelectItem>
                  {projects.map((option) => (
                    <SelectItem key={option.value} value={option.value}>
                      {option.label} ({option.count})
                    </SelectItem>
                  ))}
                  {draft.project && !projects.some((option) => option.value === draft.project) && (
                    <SelectItem value={draft.project}>{draft.project}</SelectItem>
                  )}
                </SelectContent>
              </Select>
            </div>
            <div className="grid gap-2">
              <Label htmlFor="notification-filter-period">
                {t('notifications.filters.period')}
              </Label>
              <Select
                value={draft.period}
                onValueChange={(period) =>
                  setDraft((value) => ({ ...value, period: period as NotificationPeriod }))
                }
              >
                <SelectTrigger id="notification-filter-period">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">{t('notifications.filters.anyTime')}</SelectItem>
                  <SelectItem value="day">{t('notifications.filters.lastDay')}</SelectItem>
                  <SelectItem value="week">{t('notifications.filters.lastWeek')}</SelectItem>
                  <SelectItem value="month">{t('notifications.filters.lastMonth')}</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>
          <DialogFooter className="gap-2 sm:space-x-0">
            <Button
              type="button"
              variant="ghost"
              onClick={() =>
                setDraft({ ...DEFAULT_NOTIFICATION_FILTERS, unreadOnly: filters.unreadOnly })
              }
            >
              {t('actions.reset')}
            </Button>
            <Button type="button" variant="outline" onClick={() => setOpen(false)}>
              {t('actions.cancel')}
            </Button>
            <Button
              type="button"
              onClick={() => {
                onChange({ ...draft, unreadOnly: filters.unreadOnly });
                setOpen(false);
              }}
            >
              {t('taskFilters.apply')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      {count > 0 && (
        <Button type="button" variant="ghost" size="sm" className="h-9" onClick={onReset}>
          {t('actions.reset')}
        </Button>
      )}
      {activeDetails.length > 0 && (
        <div className="flex basis-full flex-wrap gap-1.5">
          {activeDetails.map(({ key, label }) => (
            <button
              key={key}
              type="button"
              className="inline-flex max-w-60 items-center gap-1 rounded-full border border-border bg-surface-raised px-2 py-1 text-xs text-text-secondary hover:text-text"
              aria-label={t('notifications.filters.removeFilter', { name: label })}
              onClick={() => onChange({ ...filters, [key]: key === 'period' ? 'all' : null })}
            >
              <span className="truncate">{label}</span>
              <X className="size-3 shrink-0" aria-hidden="true" />
            </button>
          ))}
        </div>
      )}
    </div>
  );
};
