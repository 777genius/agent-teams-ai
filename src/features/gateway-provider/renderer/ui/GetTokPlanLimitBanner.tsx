import { useEffect, useMemo, useState } from 'react';

import { useAppTranslation, useLocaleFormatters } from '@features/localization/renderer';
import { Button } from '@renderer/components/ui/button';
import { AlertTriangle, ExternalLink, X } from 'lucide-react';

import { useGetTokConnection } from '../hooks/useGetTokConnection';
import {
  buildGetTokPlanLimitNotice,
  type PlanLimitNoticeMember,
} from '../view-models/getTokPlanLimitNotice';

import type { GetTokSnapshot } from '../../contracts';

type Props = Readonly<{
  members: readonly PlanLimitNoticeMember[];
}>;

interface UpgradeAttempt {
  key: string;
  openedAtMs: number;
}

/** A status read after the browser upgrade flow that shows allowance available again. */
function isAllowanceRestored(snapshot: GetTokSnapshot, attempt: UpgradeAttempt): boolean {
  const status = snapshot.status;
  const observedAtMs = status ? Date.parse(status.observedAt) : Number.NaN;
  return (
    snapshot.phase === 'connected' &&
    !snapshot.stale &&
    !snapshot.refreshing &&
    status?.available === true &&
    observedAtMs > attempt.openedAtMs
  );
}

/**
 * Team-level "plan limit reached" notice. It deduplicates every blocked agent into
 * one callout and links to the GetTok account page, which owns plans and upgrades.
 */
export const GetTokPlanLimitBanner = ({ members }: Props): React.JSX.Element | null => {
  const { t } = useAppTranslation('team');
  const formatters = useLocaleFormatters();
  const connection = useGetTokConnection();
  const { refresh, snapshot } = connection;
  const notice = useMemo(() => buildGetTokPlanLimitNotice(members, Date.now()), [members]);
  const [expanded, setExpanded] = useState(false);
  const [dismissedKey, setDismissedKey] = useState<string | null>(null);
  const [openFailed, setOpenFailed] = useState(false);
  const [upgradeAttempt, setUpgradeAttempt] = useState<UpgradeAttempt | null>(null);

  // Coming back from the browser re-reads the native status, the source of truth for plans.
  useEffect(() => {
    if (!upgradeAttempt) return undefined;
    const onFocus = (): void => {
      void Promise.resolve(refresh()).catch(() => undefined);
    };
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [refresh, upgradeAttempt]);

  if (!notice || notice.key === dismissedKey) return null;
  if (upgradeAttempt?.key === notice.key && isAllowanceRestored(snapshot, upgradeAttempt)) {
    return null;
  }

  const windowLabel = notice.window ? t(`planLimit.window.${notice.window}`) : null;
  const resetText = notice.resetsAt ? formatters.dateTime(notice.resetsAt) : null;
  const facts = [
    notice.planName ? t('planLimit.plan', { plan: notice.planName }) : null,
    resetText ? t('planLimit.resets', { date: resetText }) : t('planLimit.resetUnknown'),
    t('planLimit.agents', { total: notice.memberNames.length }),
  ].filter((fact): fact is string => Boolean(fact));

  const openUpgrade = (): void => {
    setOpenFailed(false);
    const attempt = { key: notice.key, openedAtMs: Date.now() };
    void Promise.resolve(connection.openUpgrade(notice.upgradeUrl))
      .then(() => setUpgradeAttempt(attempt))
      .catch(() => setOpenFailed(true));
  };

  return (
    <section
      aria-label={t('planLimit.title')}
      className="mb-3 rounded-md border border-[var(--step-warning-border)] bg-[var(--step-warning-bg)] px-3 py-2 text-xs text-[var(--step-warning-text)]"
      data-testid="gettok-plan-limit-banner"
    >
      <div className="flex flex-wrap items-start gap-2">
        <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
        <div className="min-w-0 flex-1" role="status" aria-live="polite">
          <p className="font-medium">
            {windowLabel
              ? t('planLimit.titleWithWindow', { window: windowLabel })
              : t('planLimit.title')}
          </p>
          <p className="mt-0.5">{facts.join(' · ')}</p>
          <p className="mt-0.5 opacity-80">{t('planLimit.hint')}</p>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          {connection.supported ? (
            <Button
              size="sm"
              className="h-6 px-2 text-xs"
              onClick={openUpgrade}
              data-testid="gettok-plan-limit-upgrade"
            >
              <ExternalLink className="mr-1 size-3" aria-hidden="true" />
              {t('planLimit.upgrade')}
            </Button>
          ) : null}
          <Button
            size="sm"
            variant="ghost"
            className="h-6 px-2 text-xs"
            aria-expanded={expanded}
            onClick={() => setExpanded((value) => !value)}
          >
            {expanded ? t('planLimit.hideDetails') : t('planLimit.details')}
          </Button>
          <Button
            size="icon"
            variant="ghost"
            className="size-6"
            aria-label={t('planLimit.dismiss')}
            onClick={() => setDismissedKey(notice.key)}
          >
            <X className="size-3.5" aria-hidden="true" />
          </Button>
        </div>
      </div>
      {expanded ? (
        <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 border-t border-[var(--step-warning-border)] pt-2">
          {notice.planName ? (
            <>
              <dt className="opacity-80">{t('planLimit.labels.plan')}</dt>
              <dd>{notice.planName}</dd>
            </>
          ) : null}
          {windowLabel ? (
            <>
              <dt className="opacity-80">{t('planLimit.labels.window')}</dt>
              <dd>{windowLabel}</dd>
            </>
          ) : null}
          <dt className="opacity-80">{t('planLimit.labels.resets')}</dt>
          <dd>{resetText ?? t('planLimit.resetUnknown')}</dd>
          <dt className="opacity-80">{t('planLimit.labels.agents')}</dt>
          <dd className="[overflow-wrap:anywhere]">{notice.memberNames.join(', ')}</dd>
          {notice.detail ? (
            <>
              <dt className="opacity-80">{t('planLimit.labels.message')}</dt>
              <dd className="[overflow-wrap:anywhere]">{notice.detail}</dd>
            </>
          ) : null}
        </dl>
      ) : null}
      {openFailed ? (
        <p role="alert" className="mt-1 text-[var(--step-error-text)]">
          {t('planLimit.openFailed')}
        </p>
      ) : null}
    </section>
  );
};
