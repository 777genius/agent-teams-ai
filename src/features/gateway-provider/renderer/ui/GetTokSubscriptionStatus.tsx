import { useState } from 'react';

import { useAppTranslation } from '@features/localization/renderer';
import { AppLogo } from '@renderer/components/common/AppLogo';
import { Button } from '@renderer/components/ui/button';
import { Tooltip, TooltipContent, TooltipTrigger } from '@renderer/components/ui/tooltip';
import { LoaderCircle, RefreshCw } from 'lucide-react';

import { useGetTokConnection } from '../hooks/useGetTokConnection';
import { getTokSubscriptionView } from '../view-models/getTokSubscriptionView';

import type { GetTokAllowanceWindow, GetTokSnapshot } from '../../contracts';

type Props = Readonly<{
  snapshot: GetTokSnapshot;
  variant?: 'card' | 'compact';
  onSignIn: () => Promise<void> | void;
  onCancel: () => Promise<void> | void;
  onDisconnect: () => Promise<void> | void;
  onRefresh: () => Promise<void> | void;
  onPortal: () => Promise<void> | void;
  onSettings?: () => void;
}>;

export function GetTokSubscriptionStatus({ snapshot, variant = 'card', ...actions }: Props) {
  const { t, resolvedLanguage } = useAppTranslation('settings');
  const formatAllowance = (window: GetTokAllowanceWindow) =>
    window.unlimited
      ? t('getTok.unlimitedAllowance', { unit: window.unit })
      : t('getTok.remainingAllowance', {
          remaining: window.remaining ?? 'unknown',
          unit: window.unit,
        });
  const view = getTokSubscriptionView(snapshot, resolvedLanguage, formatAllowance);
  const [error, setError] = useState<string | null>(null);
  const perform = (action: () => Promise<void> | void) => {
    setError(null);
    void Promise.resolve()
      .then(action)
      .catch(() =>
        setError('Could not complete the Agent Teams AI subscription action. Please try again.')
      );
  };
  if (variant === 'compact') {
    if (!view.visible) return null;
    const circumference = 2 * Math.PI * 10;
    return (
      <Tooltip>
        <span className="sr-only" role="status" aria-live="polite" aria-atomic="true">
          {view.tooltip}
        </span>
        <TooltipTrigger asChild>
          <button
            type="button"
            onClick={actions.onSettings}
            aria-label={`Agent Teams AI subscription: ${view.tooltip}`}
            className="focus-visible:outline-ring relative rounded-md p-2 text-text-muted transition-colors hover:bg-surface-raised hover:text-text focus-visible:outline focus-visible:outline-2"
            data-testid="gettok-subscription-indicator"
          >
            <svg
              width="24"
              height="24"
              viewBox="0 0 24 24"
              aria-hidden="true"
              className={view.stale ? 'opacity-50' : ''}
            >
              <circle
                cx="12"
                cy="12"
                r="10"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                opacity=".2"
              />
              {view.fraction !== null && (
                <circle
                  cx="12"
                  cy="12"
                  r="10"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeDasharray={`${circumference * view.fraction} ${circumference}`}
                  transform="rotate(-90 12 12)"
                />
              )}
            </svg>
            <AppLogo
              size={12}
              className={`absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 ${view.stale ? 'opacity-50' : ''}`}
            />
          </button>
        </TooltipTrigger>
        <TooltipContent side="bottom" className="max-w-sm whitespace-pre-line">
          {view.tooltip}
        </TooltipContent>
      </Tooltip>
    );
  }
  const connected = snapshot.phase === 'connected';
  // One status line; the connected card adds the plan and its allowance below it.
  const headline = connected
    ? [
        t('getTok.connected'),
        snapshot.status?.subscription ? view.title : view.stale ? 'last known' : null,
      ]
        .filter(Boolean)
        .join(' · ')
    : snapshot.phase === 'disconnected'
      ? t('getTok.connect')
      : view.detail;
  return (
    <section
      aria-label="Agent Teams AI subscription"
      className="flex w-fit max-w-full items-center gap-3 rounded-lg border border-border bg-surface-raised px-4 py-3"
      data-testid="gettok-subscription-card"
    >
      <AppLogo size={36} className="shrink-0" />
      {/* Compact card: status text on the first row, actions on the second. */}
      <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2">
        <div className="min-w-0" aria-live="polite" aria-atomic="true">
          <p className="text-sm font-medium text-text" data-testid="gettok-subscription-headline">
            {headline}
          </p>
          {connected && (
            <p
              className="mt-1 text-sm text-text-secondary"
              data-testid="gettok-subscription-detail"
            >
              {view.detail}
            </p>
          )}
          {snapshot.accountId && (
            <p className="mt-1 text-xs text-text-muted">
              Agent Teams AI account {snapshot.accountId}
            </p>
          )}
          {connected && snapshot.status?.subscription?.renewalStatus && (
            <p className="mt-1 text-xs text-text-muted">
              Renewal: {snapshot.status.subscription.renewalStatus.replaceAll('_', ' ')}
            </p>
          )}
          {connected && view.cancellationDetail && (
            <p className="mt-1 text-xs text-text-muted">{view.cancellationDetail}</p>
          )}
          {connected && (
            <p className="mt-1 text-xs text-text-muted">
              {snapshot.status?.reason?.replaceAll('_', ' ') ??
                snapshot.status?.subscription?.status}
            </p>
          )}
          {connected &&
            snapshot.status?.windows
              .filter((window) => window.kind !== 'paid_period')
              .map((window) => (
                <p key={window.kind} className="mt-2 text-xs text-text-muted">
                  {window.kind === 'daily' ? 'Daily' : 'Weekly'}: {formatAllowance(window)}
                </p>
              ))}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {snapshot.phase === 'authorizing' ? (
            <Button variant="outline" size="sm" onClick={() => perform(actions.onCancel)}>
              <LoaderCircle className="mr-2 size-3 animate-spin" />
              Cancel sign-in
            </Button>
          ) : connected ? (
            <>
              <Button size="sm" onClick={() => perform(actions.onPortal)}>
                Manage subscription
              </Button>
              <Button size="sm" variant="outline" onClick={() => perform(actions.onSignIn)}>
                Switch account
              </Button>
              <Button size="sm" variant="outline" onClick={() => perform(actions.onDisconnect)}>
                Disconnect
              </Button>
            </>
          ) : (
            <Button
              size="sm"
              disabled={snapshot.phase === 'unavailable' || snapshot.phase === 'revocation_pending'}
              onClick={() => perform(actions.onSignIn)}
            >
              {t('getTok.signIn')}
            </Button>
          )}
          {snapshot.phase === 'revocation_pending' && (
            <>
              <Button size="sm" variant="outline" onClick={() => perform(actions.onSignIn)}>
                Sign in to finish disconnect
              </Button>
              <Button size="sm" variant="outline" onClick={() => perform(actions.onPortal)}>
                Manage in Agent Teams AI
              </Button>
            </>
          )}
          {(connected || snapshot.phase === 'unavailable') && (
            <Button
              size="icon"
              variant="ghost"
              aria-label="Refresh Agent Teams AI subscription"
              disabled={snapshot.refreshing}
              onClick={() => perform(actions.onRefresh)}
            >
              <RefreshCw className={`size-4 ${snapshot.refreshing ? 'animate-spin' : ''}`} />
            </Button>
          )}
        </div>
        {(snapshot.stale || snapshot.status?.freshness === 'partial') && snapshot.status && (
          <p className="text-xs text-text-muted">
            Last known status · updated {new Date(snapshot.status.observedAt).toLocaleString()}
          </p>
        )}
        {(error || snapshot.message) && (
          <p role="status" className="text-xs text-text-secondary">
            {error ?? snapshot.message}
          </p>
        )}
      </div>
    </section>
  );
}

function ConnectedGetTokStatus({
  variant,
  onSettings,
}: Readonly<{
  variant: 'card' | 'compact';
  onSettings?: () => void;
}>) {
  const connection = useGetTokConnection();
  if (!connection.supported) return null;
  return (
    <GetTokSubscriptionStatus
      snapshot={connection.snapshot}
      variant={variant}
      onSignIn={connection.signIn}
      onCancel={connection.cancel}
      onDisconnect={connection.disconnect}
      onRefresh={connection.refresh}
      onPortal={connection.openPortal}
      onSettings={onSettings}
    />
  );
}
export const GetTokSubscriptionCard = () => <ConnectedGetTokStatus variant="card" />;
export const GetTokSubscriptionIndicator = ({ onSettings }: { onSettings(): void }) => (
  <ConnectedGetTokStatus variant="compact" onSettings={onSettings} />
);
