import { useAppTranslation } from '@features/localization/renderer';
import { CopyButton } from '@renderer/components/common/CopyButton';
import { Button } from '@renderer/components/ui/button';
import { AlertTriangle, ExternalLink, Loader2, RefreshCcw, RefreshCw } from 'lucide-react';

import {
  canConnectCompletedProvider,
  canVerifyCompletedProvider,
  completedOriginalConnectionNotice,
} from '../hooks/runtimeProviderConnectionUi';

import type {
  RuntimeProviderManagementActions,
  RuntimeProviderManagementState,
} from '../hooks/runtimeProviderManagementTypes';
import type { RuntimeProviderModelDto } from '@features/runtime-provider-management/contracts';
import type { JSX } from 'react';

export const RuntimeProviderOAuthAuthorizationLink = ({
  url,
  onOpen,
}: {
  readonly url?: string | null;
  readonly onOpen: (url: string) => void;
}): JSX.Element | null => {
  const value = url?.trim();
  if (!value) return null;
  return (
    <div
      className="mt-2 flex min-w-0 items-center gap-2 text-[11px]"
      data-testid="runtime-provider-oauth-authorization-link"
    >
      <button
        type="button"
        className="min-w-0 truncate text-left text-sky-300 underline decoration-sky-300/40 underline-offset-2 hover:text-sky-200"
        onClick={() => onOpen(value)}
      >
        {value}
      </button>
      <CopyButton text={value} inline />
    </div>
  );
};

export const RuntimeProviderCopilotAccessSummary = ({
  providerId,
  models,
  totalCount,
}: {
  readonly providerId: string;
  readonly models: readonly RuntimeProviderModelDto[];
  readonly totalCount: number | null;
}): JSX.Element | null => {
  if (providerId !== 'github-copilot') return null;
  const verifiedCount = models.filter(
    (model) =>
      model.proofState === 'verified' ||
      model.availability === 'available' ||
      model.accessKind === 'verified'
  ).length;
  const blockedCount = models.filter(
    (model) =>
      model.proofState === 'failed' ||
      model.availability === 'unavailable' ||
      model.availability === 'not-authenticated' ||
      model.accessKind === 'execution_failed' ||
      model.accessKind === 'not_authenticated'
  ).length;
  return (
    <div
      data-testid="runtime-provider-copilot-access-summary"
      className="grid gap-2 rounded-md border border-sky-300/20 bg-sky-400/[0.045] px-3 py-2.5 text-xs sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]"
    >
      <div>
        <div className="font-medium text-[var(--color-text)]">Copilot account plan</div>
        <div className="mt-1 text-[var(--color-text-secondary)]">
          Not reported by GitHub/OpenCode
        </div>
      </div>
      <div>
        <div className="font-medium text-[var(--color-text)]">Explicit model access</div>
        <div className="mt-1 text-[var(--color-text-secondary)]">
          {totalCount ?? models.length} reported, {verifiedCount} verified
          {blockedCount > 0 ? `, ${blockedCount} blocked by the last test` : ''}
        </div>
      </div>
      <div className="text-[11px] leading-4 text-[var(--color-text-muted)] sm:col-span-2">
        Catalog presence is not treated as plan entitlement. A Copilot model must pass a real
        execution test before it can be selected for new teams.
      </div>
    </div>
  );
};

function credentialPageHost(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return url;
  }
}

/** One button per key page; with several, each names its domain so the user can pick. */
export const CredentialPageButtons = ({
  urls,
  onOpen,
}: {
  urls: readonly string[];
  onOpen: (url: string) => void;
}): JSX.Element | null => {
  if (urls.length === 0) return null;
  return (
    <div className="flex flex-wrap gap-2">
      {urls.map((url) => (
        <Button key={url} type="button" variant="outline" size="sm" onClick={() => onOpen(url)}>
          <ExternalLink className="mr-1.5 size-3.5" />
          {urls.length > 1
            ? `Open subscription key page (${credentialPageHost(url)})`
            : 'Open subscription key page'}
        </Button>
      ))}
    </div>
  );
};

export const CompletedProviderConnectionNotice = ({
  needsRefresh,
  refreshing,
  disabled,
  canVerify,
  canConnect,
  onRefresh,
  onConnect,
  onVerify,
}: {
  readonly needsRefresh: boolean;
  readonly refreshing: boolean;
  readonly disabled: boolean;
  readonly canVerify: boolean;
  readonly canConnect: boolean;
  readonly onRefresh: () => void;
  readonly onConnect: () => void;
  readonly onVerify: () => void;
}): JSX.Element => (
  <div role="status" className="rounded-lg border border-amber-300/25 bg-amber-400/[0.06] p-4">
    <div className="flex items-start gap-2.5 text-sm text-amber-200">
      <AlertTriangle className="mt-0.5 size-4 shrink-0" />
      <span>{completedOriginalConnectionNotice}</span>
    </div>
    <div className="mt-3 flex flex-wrap justify-end gap-2">
      <Button
        type="button"
        variant="outline"
        size="sm"
        disabled={disabled || refreshing}
        onClick={onRefresh}
      >
        <RefreshCw className="mr-1.5 size-3.5" />
        Refresh provider settings
      </Button>
      {!needsRefresh && canConnect ? (
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={disabled || refreshing}
          onClick={onConnect}
        >
          Connect provider
        </Button>
      ) : null}
      {!needsRefresh && canVerify ? (
        <Button type="button" size="sm" disabled={disabled || refreshing} onClick={onVerify}>
          Verify and choose model
        </Button>
      ) : null}
    </div>
  </div>
);

export const RuntimeProviderManagementWarning = ({
  state,
  actions,
  disabled,
  onShowProvider,
}: {
  readonly state: Pick<
    RuntimeProviderManagementState,
    | 'completedConnection'
    | 'warningMessage'
    | 'providers'
    | 'directoryEntries'
    | 'directoryLoading'
    | 'directoryRefreshing'
    | 'loading'
  >;
  readonly actions: Pick<
    RuntimeProviderManagementActions,
    'refreshDirectory' | 'startConnect' | 'openModelPicker'
  >;
  readonly disabled: boolean;
  readonly onShowProvider: () => void;
}): JSX.Element | null => {
  const { t } = useAppTranslation('settings');
  const completed = state.completedConnection;
  if (completed) {
    const providerId = completed.completion.providerId;
    const provider =
      state.directoryEntries.find((row) => row.providerId === providerId) ??
      state.providers.find((row) => row.providerId === providerId);
    return (
      <div data-testid="runtime-provider-warning">
        <CompletedProviderConnectionNotice
          needsRefresh={completed.needsRefresh}
          refreshing={state.directoryRefreshing || state.directoryLoading || state.loading}
          disabled={disabled}
          canVerify={canVerifyCompletedProvider(!disabled, completed, providerId, provider)}
          canConnect={canConnectCompletedProvider(!disabled, provider)}
          onRefresh={() => void actions.refreshDirectory()}
          onConnect={() => {
            onShowProvider();
            actions.startConnect(providerId);
          }}
          onVerify={() => {
            onShowProvider();
            actions.openModelPicker(providerId, 'use');
          }}
        />
      </div>
    );
  }
  if (!state.warningMessage) return null;
  return (
    <div
      data-testid="runtime-provider-warning"
      className="flex flex-col items-start gap-2 rounded-md border px-3 py-2 text-xs sm:flex-row sm:items-center sm:justify-between"
      style={{
        borderColor: 'rgba(251, 191, 36, 0.3)',
        backgroundColor: 'rgba(251, 191, 36, 0.08)',
        color: '#fcd34d',
      }}
    >
      <div className="flex min-w-0 items-start gap-2">
        <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
        <span>{state.warningMessage}</span>
      </div>
      <Button
        type="button"
        size="sm"
        variant="ghost"
        className="h-7 shrink-0"
        disabled={disabled || state.directoryLoading || state.directoryRefreshing}
        onClick={() => void actions.refreshDirectory()}
      >
        {state.directoryRefreshing ? (
          <Loader2 className="mr-1 size-3.5 animate-spin" />
        ) : (
          <RefreshCcw className="mr-1 size-3.5" />
        )}
        {t('providerRuntime.actions.refresh')}
      </Button>
    </div>
  );
};
