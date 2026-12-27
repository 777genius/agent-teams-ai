import { isProjectCopyName } from '@features/team-project-context/core';
import { TeamProjectContextRegistry } from '@features/team-project-context/main';
import { namedTeamId } from '@features/token-usage/contracts';
import {
  assertTeamBudgetLaunchAllowed,
  evaluateTeamBudgetEnforcement,
} from '@features/token-usage/main';

import { stopTeamWithVerifiedEscalation } from '../lifecycle/stopTeamWithVerifiedEscalation';

import { TeamBudgetStopObserver } from './TeamBudgetStopObserver';

import type { TeamBudgetStopPorts } from './TeamBudgetStopObserver';
import type {
  TokenUsageBudgetSettingsDto,
  TokenUsageBudgetStatusDto,
} from '@features/token-usage/contracts';

interface TeamBudgetReader {
  getBudgetSettings(): Promise<TokenUsageBudgetSettingsDto>;
  getBudgetStatus(): Promise<TokenUsageBudgetStatusDto>;
  refreshSnapshot(): Promise<unknown>;
}

interface TeamBudgetRuntime {
  getAliveTeams(): string[];
  isTeamManagedByThisProfile(teamName: string): Promise<boolean>;
  stopTeam(teamName: string): Promise<void>;
  isTeamAlive(teamName: string): boolean | Promise<boolean>;
}

export interface TeamBudgetNotificationFlags {
  notifyOnUsageBudgetAlerts: boolean;
  notifyOnUsageBudgetWarning: boolean;
  notifyOnUsageBudgetCritical: boolean;
  notifyOnUsageBudgetNativeToast: boolean;
}

function createBudgetAccess(getReader: () => TeamBudgetReader | null) {
  const projectContexts = () => TeamProjectContextRegistry.fromCurrentApp();
  const resolveBudgetAliases = async (names: readonly string[]) => {
    const lookup = await projectContexts().resolveOwnedExecutionAliases(names);
    const aliases = new Map<string, string>();
    const unresolvedNames: string[] = [];
    for (const name of names) {
      const result = lookup.get(name);
      if (!result || 'error' in result) {
        // A foreign or corrupted entry must not hide unrelated teams' budgets.
        unresolvedNames.push(name);
      } else if (result.alias) {
        aliases.set(name, result.alias.logicalTeamName);
      } else if (isProjectCopyName(name)) {
        // Generated copy usage without a verified owner is incomplete evidence.
        unresolvedNames.push(name);
      }
    }
    return { aliases, unresolvedNames };
  };
  const read = (): TeamBudgetReader => {
    const reader = getReader();
    if (!reader) throw new Error('TEAM_BUDGET_BLOCKED: Budget service unavailable');
    return reader;
  };
  return { read, resolveBudgetAliases, projectContexts };
}

/** Created before provisioning. Required factory injection prevents an unguarded launch gap. */
export function createTeamBudgetAdmission(
  getReader: () => TeamBudgetReader | null
): (teamName: string) => Promise<void> {
  const { read, projectContexts } = createBudgetAccess(getReader);
  return async (teamName) => {
    const reader = read();
    // Admission is strict: never treat an unreadable runtime alias as a native team.
    const owner = await projectContexts().resolveOwnedExecutionAlias(teamName);
    if (!owner && isProjectCopyName(teamName)) {
      throw new Error(
        `TEAM_BUDGET_BLOCKED: Cannot verify project runtime ownership for "${teamName}"`
      );
    }
    const logicalTeam = owner?.logicalTeamName ?? teamName;
    const settings = await reader.getBudgetSettings();
    const configured = settings.teams?.[namedTeamId(logicalTeam)];
    const configuredAction = configured?.onExceeded ?? 'notify';
    if (configuredAction === 'notify') return;
    // The status must reflect this exact settings revision and limits, not
    // just the action: a lagging larger limit could silently permit a launch.
    const hasMatchingPolicy = (status: TokenUsageBudgetStatusDto): boolean => {
      if (status.settingsUpdatedAt !== settings.updatedAt) return false;
      const target = status.targets.find(
        (item) => item.scope === 'team' && item.id === namedTeamId(logicalTeam)
      );
      if (!target || target.onExceeded !== configuredAction) return false;
      const expectedLimits = [
        { metric: 'tokens', limit: configured?.monthlyTokenLimit },
        { metric: 'apiEquivalentCostUsd', limit: configured?.monthlyApiEquivalentCostLimitUsd },
      ].filter((item) => item.limit !== undefined);
      return (
        target.metrics.length === expectedLimits.length &&
        expectedLimits.every((item) =>
          target.metrics.some(
            (metric) => metric.metric === item.metric && metric.limit === item.limit
          )
        )
      );
    };
    let status = await reader.getBudgetStatus();
    // A known subtotal at the limit needs no expensive provider refresh.
    // The stop/launch decision is already conclusive even if other data is late.
    if (
      hasMatchingPolicy(status) &&
      evaluateTeamBudgetEnforcement(status, logicalTeam).state === 'exceeded'
    ) {
      assertTeamBudgetLaunchAllowed(status, logicalTeam);
    }
    // Refresh first-use and rolled-over budgets once. No stale/unknown zero-spend assumption.
    if (
      !hasMatchingPolicy(status) ||
      status.stale ||
      status.degraded ||
      status.targets.some(
        (target) =>
          target.scope === 'team' &&
          target.id === namedTeamId(logicalTeam) &&
          target.metrics.some((metric) => metric.incomplete || metric.value === null)
      )
    ) {
      await reader.refreshSnapshot();
      status = await reader.getBudgetStatus();
    }
    if (!hasMatchingPolicy(status)) {
      throw new Error(
        `TEAM_BUDGET_BLOCKED: Cannot verify active budget policy for "${logicalTeam}"`
      );
    }
    assertTeamBudgetLaunchAllowed(status, logicalTeam);
    // A concurrent budget Save can tighten the policy while this admission
    // awaits the status read or its single bounded refresh. Such a launch
    // must never be approved against the superseded policy snapshot.
    const latestSettings = await reader.getBudgetSettings();
    const latestPolicy = latestSettings.teams?.[namedTeamId(logicalTeam)];
    if (
      latestSettings.updatedAt !== settings.updatedAt ||
      latestPolicy?.onExceeded !== configured?.onExceeded ||
      latestPolicy?.monthlyTokenLimit !== configured?.monthlyTokenLimit ||
      latestPolicy?.monthlyApiEquivalentCostLimitUsd !==
        configured?.monthlyApiEquivalentCostLimitUsd
    ) {
      throw new Error(
        `TEAM_BUDGET_BLOCKED: Budget policy changed during launch admission for "${logicalTeam}"`
      );
    }
  };
}

/** Reuses the existing usage ledger and native process lifecycle. */
export function createTeamBudgetControls(
  getReader: () => TeamBudgetReader | null,
  runtime: TeamBudgetRuntime,
  getNotificationFlags: () => TeamBudgetNotificationFlags,
  warn: (message: string, error: unknown) => void,
  captureRuntime?: TeamBudgetStopPorts['captureRuntime']
) {
  const { read, resolveBudgetAliases, projectContexts } = createBudgetAccess(getReader);
  const observer = new TeamBudgetStopObserver({
    readCurrentStatus: async () => read().getBudgetStatus(),
    captureRuntime,
    aliveTeams: () => runtime.getAliveTeams(),
    resolveRuntimeNames: async (logicalTeam) => {
      const { candidates, refused } = await projectContexts().listOwnedStopCandidates(logicalTeam);
      for (const failure of refused) {
        warn(
          `Budget stop skipped unverified runtime "${failure.executionTeamName}" for "${logicalTeam}"`,
          failure.error
        );
      }
      return [logicalTeam, ...candidates];
    },
    ownsTeam: (teamName) => runtime.isTeamManagedByThisProfile(teamName),
    stopTeam: (teamName) =>
      stopTeamWithVerifiedEscalation(teamName, runtime, {
        warn: (message) => warn(message, undefined),
      }),
    isTeamAlive: (teamName) => runtime.isTeamAlive(teamName),
    warn,
  });
  return {
    observer,
    resolveBudgetAliases,
    notificationSettings: {
      getSettings: () => {
        const flags = getNotificationFlags();
        return {
          enabled: flags.notifyOnUsageBudgetAlerts,
          notifyAtWarning: flags.notifyOnUsageBudgetWarning,
          notifyAtCritical: flags.notifyOnUsageBudgetCritical,
          nativeToasts: flags.notifyOnUsageBudgetNativeToast,
        };
      },
    },
  };
}
