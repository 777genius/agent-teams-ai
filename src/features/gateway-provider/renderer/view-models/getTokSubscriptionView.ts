import type { GetTokAllowanceWindow, GetTokSnapshot } from '../../contracts';

export interface GetTokSubscriptionView {
  title: string;
  detail: string;
  tooltip: string;
  fraction: number | null;
  stale: boolean;
  visible: boolean;
  available: boolean;
  cancellationDetail: string | null;
}

function decimal(value: string | null): { value: bigint; scale: number } | null {
  if (value === null || value.length > 64 || !/^\d+(?:\.\d{1,18})?$/.test(value)) return null;
  const [whole, part = ''] = value.split('.');
  return { value: BigInt(whole + part), scale: part.length };
}

function fraction(window: GetTokAllowanceWindow): number | null {
  if (window.unlimited) return null;
  const limit = decimal(window.limit),
    used = decimal(window.used),
    left = decimal(window.remaining);
  if (!limit || !used || !left) return null;
  const scale = Math.max(limit.scale, used.scale, left.scale);
  const normalize = (v: { value: bigint; scale: number }) =>
    v.value * 10n ** BigInt(scale - v.scale);
  const total = normalize(limit),
    spent = normalize(used),
    remaining = normalize(left);
  if (total <= 0n || remaining > total || spent + remaining !== total) return null;
  return Number((remaining * 1_000_000n) / total) / 1_000_000;
}

function date(value: string | undefined, locale?: string): string {
  if (!value || !Number.isFinite(Date.parse(value))) return 'unknown date';
  return new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' }).format(
    new Date(value)
  );
}

/** The ring represents one named paid window. Daily restrictions never replace its denominator. */
export function getTokSubscriptionView(
  snapshot: GetTokSnapshot,
  locale?: string,
  formatAllowance?: (window: GetTokAllowanceWindow) => string
): GetTokSubscriptionView {
  const status = snapshot.status;
  const period = status?.windows.filter((window) => window.kind === 'paid_period');
  const window = period?.length === 1 ? period[0] : undefined;
  const plan = status?.subscription;
  const value = window ? fraction(window) : null;
  const valid = Boolean(
    plan &&
    window &&
    (window.unlimited || value !== null) &&
    window.unit &&
    Number.isFinite(Date.parse(window.startsAt)) &&
    Date.parse(window.endsAt) > Date.parse(window.startsAt) &&
    Date.parse(window.startsAt) === Date.parse(plan.startsAt) &&
    Date.parse(window.endsAt) === Date.parse(plan.endsAt)
  );
  let title = plan?.planName ?? 'Agent Teams AI subscription';
  let detail = 'Use your Agent Teams AI subscription';
  if (snapshot.phase === 'authorizing') detail = 'Finish signing in in your browser';
  else if (snapshot.phase === 'reauth_required')
    detail = 'Sign in again to continue using your Agent Teams AI subscription';
  else if (snapshot.phase === 'revocation_pending')
    detail = 'Disconnecting Agent Teams AI subscription; new launches are paused';
  else if (snapshot.phase === 'unavailable')
    detail = snapshot.message ?? 'Agent Teams AI subscription is unavailable in this build';
  else if (snapshot.phase === 'connected') {
    if (!plan) detail = 'No active subscription';
    else if (!valid) detail = 'Subscription status unavailable';
    else
      detail =
        formatAllowance?.(window!) ??
        (window!.unlimited
          ? `Unlimited ${window!.unit}`
          : `${window!.remaining} ${window!.unit} remaining`);
    if (plan) detail += ` · paid until ${date(plan.endsAt, locale)}`;
  }
  const current =
    snapshot.phase === 'connected' && !snapshot.stale && status?.freshness === 'current';
  const availability = status?.available
    ? 'Available'
    : (status?.reason?.replaceAll('_', ' ') ?? 'Unavailable');
  const cancellationDetail = plan?.cancellationEffectiveAt
    ? `Cancellation takes effect ${date(plan.cancellationEffectiveAt, locale)}`
    : null;
  const restrictions =
    status?.windows
      .filter((item) => item.kind !== 'paid_period')
      .map(
        (item) =>
          `${item.kind === 'daily' ? 'Daily' : 'Weekly'}: ${item.unlimited ? 'unlimited' : `${item.remaining ?? 'unknown'} ${item.unit}`} · until ${date(item.endsAt, locale)}`
      ) ?? [];
  const tooltip = [
    title,
    detail,
    plan ? `Status: ${plan.status}; ${availability}` : '',
    valid && window
      ? `Paid period: ${window.unlimited ? 'unlimited' : `${window.remaining} / ${window.limit} ${window.unit}`} · until ${date(window.endsAt, locale)}`
      : '',
    ...restrictions,
    plan?.renewalStatus ? `Renewal: ${plan.renewalStatus.replaceAll('_', ' ')}` : '',
    cancellationDetail,
    status
      ? `Updated ${date(status.observedAt, locale)}${current ? '' : ' · last known status'}`
      : '',
  ]
    .filter(Boolean)
    .join('\n');
  if (!current && snapshot.phase === 'connected') title += ' · last known';
  return {
    title,
    detail,
    tooltip,
    fraction: valid && snapshot.phase === 'connected' ? value : null,
    stale: !current,
    visible: snapshot.phase !== 'disconnected',
    available: Boolean(current && valid && status?.available),
    cancellationDetail,
  };
}
