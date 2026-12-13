import { useEffect, useMemo, useState } from 'react';

import { useAppTranslation, useLocaleFormatters } from '@features/localization/renderer';
import { Button } from '@renderer/components/ui/button';
import { AlertTriangle, ExternalLink, X } from 'lucide-react';

import { useGetTokConnection } from '../hooks/useGetTokConnection';
import { useGetTokPlanLimitNoticeState } from '../hooks/useGetTokPlanLimitNoticeState';
import {
  buildGetTokPlanLimitNotice,
  isGetTokAllowanceRestored,
  type PlanLimitNoticeMember,
} from '../view-models/getTokPlanLimitNotice';

type Props = Readonly<{
  members: readonly PlanLimitNoticeMember[];
}>;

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
  const [noticeState, updateNoticeState] = useGetTokPlanLimitNoticeState(notice?.key ?? null);
  const [expanded, setExpanded] = useState(false);
  const [openFailed, setOpenFailed] = useState(false);
  const { upgradeSequence } = noticeState;
  const restored =
    upgradeSequence !== null &&
    isGetTokAllowanceRestored(snapshot, notice?.window, upgradeSequence);
  const awaitingReturn = upgradeSequence !== null && !restored;

  // Coming back from the browser re-reads the native status, the source of truth for plans.
  useEffect(() => {
    if (!awaitingReturn) return undefined;
    const onFocus = (): void => {
      void refresh().catch(() => undefined);
    };
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [awaitingReturn, refresh]);

  if (!notice || noticeState.dismissed || restored) return null;

  const windowLabel = notice.window ? t(`planLimit.window.${notice.window}`) : null;
  // Without a refill inside the period, the allowance comes back only with a renewal.
  const periodEndOnly = !notice.resetsAt && Boolean(notice.periodEndsAt);
  const blockEndDate = notice.resetsAt ?? notice.periodEndsAt;
  const blockEndText = blockEndDate
    ? formatters.dateTime(blockEndDate)
    : t('planLimit.resetUnknown');
  let blockEndFact = t('planLimit.resetUnknown');
  if (notice.resetsAt) blockEndFact = t('planLimit.resets', { date: blockEndText });
  else if (periodEndOnly) blockEndFact = t('planLimit.periodEnds', { date: blockEndText });
  const facts = [
    notice.planName ? t('planLimit.plan', { plan: notice.planName }) : null,
    blockEndFact,
    t('planLimit.agents', { total: notice.memberNames.length }),
  ].filter((fact): fact is string => Boolean(fact));

  const openUpgrade = (): void => {
    setOpenFailed(false);
    const sequence = snapshot.sequence;
    void Promise.resolve(connection.openUpgrade(notice.upgradeUrl))
      .then(() => updateNoticeState({ upgradeSequence: sequence }))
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
          <p className="mt-0.5 opacity-80">
            {periodEndOnly ? t('planLimit.hintPeriodEnd') : t('planLimit.hint')}
          </p>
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
            onClick={() => updateNoticeState({ dismissed: true })}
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
          <dt className="opacity-80">
            {periodEndOnly ? t('planLimit.labels.periodEnds') : t('planLimit.labels.resets')}
          </dt>
          <dd>{blockEndText}</dd>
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
