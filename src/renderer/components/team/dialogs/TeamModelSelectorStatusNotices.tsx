import React from 'react';

import { useAppTranslation } from '@features/localization/renderer';
import { Button } from '@renderer/components/ui/button';
import { cn } from '@renderer/lib/utils';
import { AlertTriangle, CheckCircle2, Info, RefreshCw } from 'lucide-react';

import { ResponsiveModelGrid } from './ResponsiveModelGrid';

export interface ProviderStatusPanelPresentation {
  tone: 'ready' | 'info' | 'warning';
  title: string;
  summary: string | null;
  message: string;
  reason: string | null;
  actionLabel: string | null;
}

// Light-first tones with dark variants: the dark values match the original
// palette, the light values keep the same hue at a readable contrast.
const PANEL_TONE_CLASSES: Record<ProviderStatusPanelPresentation['tone'], string> = {
  ready:
    'border-emerald-600/30 bg-emerald-500/10 text-emerald-900 dark:border-emerald-300/30 dark:bg-emerald-300/10 dark:text-emerald-100',
  info: 'border-sky-600/30 bg-sky-500/10 text-sky-900 dark:border-sky-300/25 dark:bg-sky-300/[0.07] dark:text-sky-100',
  warning:
    'border-amber-600/30 bg-amber-500/10 text-amber-900 dark:border-amber-300/30 dark:bg-amber-300/10 dark:text-amber-100',
};

export const ProviderStatusPanel = ({
  panel,
  retryAction,
  onAction,
}: {
  panel: ProviderStatusPanelPresentation;
  retryAction: boolean;
  onAction: () => void;
}): React.JSX.Element => {
  const { t } = useAppTranslation('team');
  return (
    <div
      data-testid="team-model-selector-provider-status"
      data-tone={panel.tone}
      className={cn(
        'mb-3 rounded-md border px-3 py-2 text-[11px] leading-relaxed',
        PANEL_TONE_CLASSES[panel.tone]
      )}
    >
      <div className="flex items-start gap-2">
        {panel.tone === 'ready' ? (
          <CheckCircle2 className="mt-0.5 size-3.5 shrink-0 text-emerald-700 dark:text-emerald-200" />
        ) : panel.tone === 'info' ? (
          <Info className="mt-0.5 size-3.5 shrink-0 text-sky-700 dark:text-sky-200" />
        ) : (
          <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-amber-700 dark:text-amber-200" />
        )}
        <div className="min-w-0 space-y-1">
          <p className="font-medium">{panel.title}</p>
          {panel.summary ? <p className="opacity-90">{panel.summary}</p> : null}
          <p>{panel.message}</p>
          {panel.reason ? (
            <p className="opacity-90">{t('modelSelector.reason', { reason: panel.reason })}</p>
          ) : null}
          {panel.actionLabel ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              data-testid={retryAction ? 'team-model-selector-opencode-runtime-retry' : undefined}
              className="mt-1 h-7 border-emerald-600/40 bg-emerald-500/10 px-2.5 text-[11px] font-medium text-emerald-800 hover:border-emerald-600/60 hover:bg-emerald-500/15 hover:text-emerald-950 dark:border-emerald-300/35 dark:bg-emerald-300/10 dark:text-emerald-100 dark:hover:border-emerald-200/50 dark:hover:bg-emerald-300/15 dark:hover:text-emerald-50"
              onClick={onAction}
            >
              {panel.actionLabel}
            </Button>
          ) : null}
        </div>
      </div>
    </div>
  );
};

export const OpenCodeCatalogRefreshErrorCard = ({
  hasProviderDirectoryCache,
  hasProviderTabs,
  onRetry,
}: {
  hasProviderDirectoryCache: boolean;
  hasProviderTabs: boolean;
  onRetry: () => void;
}): React.JSX.Element => (
  <div
    data-testid="team-model-selector-opencode-catalog-refresh-error"
    className="mb-3 flex items-start gap-2 rounded-md border border-amber-600/30 bg-amber-500/10 px-3 py-2 text-[11px] leading-relaxed text-amber-900 dark:border-amber-300/25 dark:bg-amber-300/[0.07] dark:text-amber-100"
  >
    <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-amber-700 dark:text-amber-200" />
    <div className="min-w-0 flex-1">
      <p className="font-medium">OpenCode models could not be refreshed</p>
      <p className="mt-0.5 text-amber-900/80 dark:text-amber-100/80">
        {hasProviderDirectoryCache ? 'Provider connections are known from the dashboard. ' : ''}
        {hasProviderTabs
          ? 'The last loaded model catalog remains visible.'
          : 'Local models remain available while you retry.'}
      </p>
    </div>
    <Button
      type="button"
      variant="outline"
      size="sm"
      className="h-7 shrink-0 gap-1.5 border-amber-600/35 bg-transparent px-2 text-[11px] text-amber-900 hover:bg-amber-500/10 hover:text-amber-950 dark:border-amber-200/25 dark:text-amber-100 dark:hover:bg-amber-200/10 dark:hover:text-amber-50"
      onClick={onRetry}
    >
      <RefreshCw className="size-3" />
      Retry
    </Button>
  </div>
);

export const OpenCodeProviderTabsLoadingSkeleton = (): React.JSX.Element => (
  <div
    data-testid="team-model-selector-opencode-source-loading-skeleton"
    role="status"
    aria-label="Checking connected OpenCode providers and loading their models"
    className="px-2 py-2"
  >
    <div className="flex items-start gap-2 rounded-md bg-black/[0.025] px-2.5 py-2.5 dark:bg-white/[0.025]">
      <RefreshCw
        className="mt-0.5 size-3.5 shrink-0 animate-spin text-sky-700/80 dark:text-sky-300/80"
        aria-hidden="true"
      />
      <div className="min-w-0">
        <p className="text-[11px] font-medium text-[var(--color-text-secondary)]">
          Checking connected providers
        </p>
        <p className="mt-0.5 text-[10px] leading-4 text-[var(--color-text-muted)]">
          Models will appear automatically.
        </p>
      </div>
    </div>
    <div className="mt-2 space-y-1" aria-hidden="true">
      {[78, 64].map((labelWidth) => (
        <div key={labelWidth} className="flex h-8 items-center gap-2 px-2">
          <div
            className="skeleton-shimmer size-4 shrink-0 rounded"
            style={{ backgroundColor: 'var(--skeleton-base)' }}
          />
          <div
            className="skeleton-shimmer h-2.5 rounded-sm"
            style={{
              width: `${labelWidth}%`,
              backgroundColor: 'var(--skeleton-base)',
            }}
          />
        </div>
      ))}
    </div>
  </div>
);

export const OpenCodeFilterLoadingSkeleton = (): React.JSX.Element => (
  <div
    data-testid="team-model-selector-opencode-filter-loading-skeleton"
    aria-hidden="true"
    className="flex items-center gap-2"
  >
    {[92, 116, 78].map((width) => (
      <div
        key={width}
        className="skeleton-shimmer h-7 shrink-0 rounded-full border border-[var(--color-border-subtle)]"
        style={{
          width,
          backgroundColor: 'var(--skeleton-base-dim)',
        }}
      />
    ))}
  </div>
);

export const OpenCodeModelCatalogLoadingSkeleton = (): React.JSX.Element => {
  const { t } = useAppTranslation('team');
  return (
    <div
      data-testid="team-model-selector-opencode-loading-skeleton"
      role="status"
      aria-live="polite"
      className="rounded-md border border-[var(--color-border-subtle)] bg-[var(--color-surface)] p-3"
    >
      <div className="mb-3 flex items-center gap-2">
        <span className="size-1.5 shrink-0 animate-pulse rounded-full bg-blue-500 dark:bg-blue-400" />
        <span className="text-[11px] font-medium text-[var(--color-text-secondary)]">
          {t('modelSelector.openCode.loadingModels')}
        </span>
      </div>
      <ResponsiveModelGrid className="grid gap-1.5">
        {[0, 1, 2].map((index) => (
          <div
            key={index}
            className="min-h-[44px] rounded-md border border-[var(--color-border-subtle)] bg-[var(--color-surface)] px-3 py-2"
          >
            <div
              className="skeleton-shimmer mx-auto mb-1.5 h-3 rounded-sm"
              style={{
                width: index === 1 ? '64%' : '76%',
                backgroundColor: 'var(--skeleton-base)',
              }}
            />
            <div
              className="skeleton-shimmer mx-auto h-2 rounded-sm"
              style={{
                width: index === 2 ? '44%' : '52%',
                backgroundColor: 'var(--skeleton-base-dim)',
              }}
            />
          </div>
        ))}
      </ResponsiveModelGrid>
    </div>
  );
};
