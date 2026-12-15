import { useState } from 'react';

import { useAppTranslation } from '@features/localization/renderer';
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
      .catch(() => setError('Could not complete the GetTok action. Please try again.'));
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
            aria-label={`GetTok subscription: ${view.tooltip}`}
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
              <text x="12" y="16" textAnchor="middle" fontSize="11" fill="currentColor">
                G
              </text>
            </svg>
          </button>
        </TooltipTrigger>
        <TooltipContent side="bottom" className="max-w-sm whitespace-pre-line">
          {view.tooltip}
        </TooltipContent>
      </Tooltip>
    );
  }
  const connected = snapshot.phase === 'connected';
  return (
    <section
      aria-label="GetTok subscription"
      className="rounded-lg border border-border bg-surface-raised p-4"
      data-testid="gettok-subscription-card"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0" aria-live="polite" aria-atomic="true">
          <h3 className="truncate text-sm font-semibold">{view.title}</h3>
          <p className="mt-1 text-sm text-text-secondary">{view.detail}</p>
          {snapshot.accountId && (
            <p className="mt-1 text-xs text-text-muted">GetTok account {snapshot.accountId}</p>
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
              Sign in to GetTok
            </Button>
          )}
          {snapshot.phase === 'revocation_pending' && (
            <>
              <Button size="sm" variant="outline" onClick={() => perform(actions.onSignIn)}>
                Sign in to finish disconnect
              </Button>
              <Button size="sm" variant="outline" onClick={() => perform(actions.onPortal)}>
                Manage in GetTok
              </Button>
            </>
          )}
          {(connected || snapshot.phase === 'unavailable') && (
            <Button
              size="icon"
              variant="ghost"
              aria-label="Refresh GetTok subscription"
              disabled={snapshot.refreshing}
              onClick={() => perform(actions.onRefresh)}
            >
              <RefreshCw className={`size-4 ${snapshot.refreshing ? 'animate-spin' : ''}`} />
            </Button>
          )}
        </div>
      </div>
      {(snapshot.stale || snapshot.status?.freshness === 'partial') && snapshot.status && (
        <p className="mt-2 text-xs text-text-muted">
          Last known status · updated {new Date(snapshot.status.observedAt).toLocaleString()}
        </p>
      )}
      {(error || snapshot.message) && (
        <p role="status" className="mt-2 text-xs text-text-secondary">
          {error ?? snapshot.message}
        </p>
      )}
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
