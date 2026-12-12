import type { GetTokAllowanceWindow, GetTokSnapshot } from '../../contracts';
import type {
  MemberRuntimeAdvisory,
  RuntimePlanLimit,
  RuntimePlanLimitWindow,
} from '@shared/types';

export interface PlanLimitNoticeMember {
  name: string;
  removedAt?: number | null;
  runtimeAdvisory?: MemberRuntimeAdvisory;
}

/** One team-level notice: every blocked agent shares the same GetTok account allowance. */
export interface GetTokPlanLimitNotice {
  /** Changes when a different window or block end is reported, so a dismissal stays scoped. */
  key: string;
  window?: RuntimePlanLimitWindow;
  resetsAt?: string;
  /** Shown instead of a reset when the allowance only comes back with a renewal. */
  periodEndsAt?: string;
  planName?: string;
  upgradeUrl?: string;
  detail?: string;
  memberNames: string[];
}

const WINDOW_RANK: Record<RuntimePlanLimitWindow, number> = {
  daily: 1,
  weekly: 2,
  paid_period: 3,
};

interface PlanLimitHit {
  name: string;
  planLimit: RuntimePlanLimit;
  observedAt: string;
}

/** A refill inside the period, otherwise the period end: nothing comes back before it. */
function blockedUntilMs(planLimit: RuntimePlanLimit): number {
  const until = planLimit.resetsAt ?? planLimit.periodEndsAt;
  return until ? Date.parse(until) : Number.NaN;
}

/** A known later block end wins; otherwise the wider window, then the newer observation. */
function blocksLonger(hit: PlanLimitHit, best: PlanLimitHit): boolean {
  const hitUntil = blockedUntilMs(hit.planLimit);
  const bestUntil = blockedUntilMs(best.planLimit);
  if (Number.isFinite(hitUntil) !== Number.isFinite(bestUntil)) return Number.isFinite(hitUntil);
  if (Number.isFinite(hitUntil) && hitUntil !== bestUntil) return hitUntil > bestUntil;
  const hitRank = hit.planLimit.window ? WINDOW_RANK[hit.planLimit.window] : 0;
  const bestRank = best.planLimit.window ? WINDOW_RANK[best.planLimit.window] : 0;
  if (hitRank !== bestRank) return hitRank > bestRank;
  return hit.observedAt > best.observedAt;
}

/**
 * Deduplicates per-agent plan-limit advisories into a single notice. The window
 * that refills last is the one that keeps the team blocked; a block end that has
 * already passed retires the notice even before the advisories expire.
 */
export function buildGetTokPlanLimitNotice(
  members: readonly PlanLimitNoticeMember[],
  nowMs: number
): GetTokPlanLimitNotice | null {
  const hits = members.flatMap((member): PlanLimitHit[] => {
    const planLimit = member.runtimeAdvisory?.planLimit;
    return !member.removedAt && planLimit?.source === 'gettok'
      ? [{ name: member.name, planLimit, observedAt: member.runtimeAdvisory?.observedAt ?? '' }]
      : [];
  });
  if (hits.length === 0) return null;

  const primary = hits
    .slice(1)
    .reduce((best, hit) => (blocksLonger(hit, best) ? hit : best), hits[0]);
  const { planLimit } = primary;
  const primaryUntil = blockedUntilMs(planLimit);
  if (Number.isFinite(primaryUntil) && primaryUntil <= nowMs) return null;

  const blockEnd = planLimit.resetsAt ?? planLimit.periodEndsAt ?? 'unknown';
  const notice: GetTokPlanLimitNotice = {
    key: `gettok:${planLimit.window ?? 'unknown'}:${blockEnd}`,
    memberNames: [...new Set(hits.map((hit) => hit.name))].sort((left, right) =>
      left.localeCompare(right)
    ),
  };
  if (planLimit.window) notice.window = planLimit.window;
  if (planLimit.resetsAt) notice.resetsAt = planLimit.resetsAt;
  if (planLimit.periodEndsAt) notice.periodEndsAt = planLimit.periodEndsAt;
  // Older agents' advisories can still carry facts the newest one lost in transit.
  const planName =
    planLimit.planName ?? hits.find((hit) => hit.planLimit.planName)?.planLimit.planName;
  const upgradeUrl =
    planLimit.upgradeUrl ?? hits.find((hit) => hit.planLimit.upgradeUrl)?.planLimit.upgradeUrl;
  if (planName) notice.planName = planName;
  if (upgradeUrl) notice.upgradeUrl = upgradeUrl;
  if (planLimit.detail) notice.detail = planLimit.detail;
  return notice;
}

function hasAllowance(window: GetTokAllowanceWindow): boolean {
  if (window.unlimited) return true;
  const remaining = window.remaining === null ? Number.NaN : Number(window.remaining);
  return Number.isFinite(remaining) && remaining > 0;
}

/**
 * True once a GetTok status read after the upgrade click (a later snapshot
 * sequence, so no clock comparison) shows the exhausted window with a non-zero
 * remaining allowance. Without window data the notice stays until it expires.
 */
export function isGetTokAllowanceRestored(
  snapshot: GetTokSnapshot,
  window: RuntimePlanLimitWindow | undefined,
  sinceSequence: number
): boolean {
  const status = snapshot.status;
  if (
    snapshot.sequence <= sinceSequence ||
    snapshot.phase !== 'connected' ||
    snapshot.stale ||
    snapshot.refreshing ||
    !status?.available
  ) {
    return false;
  }
  const relevant = window ? status.windows.filter((item) => item.kind === window) : status.windows;
  return relevant.length > 0 && relevant.every(hasAllowance);
}
