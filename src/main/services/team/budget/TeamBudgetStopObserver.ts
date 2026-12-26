import { rawTeamName } from '@features/token-usage/contracts';
import { evaluateTeamBudgetEnforcement } from '@features/token-usage/main';

import type { TokenUsageBudgetStatusDto } from '@features/token-usage/contracts';

interface TeamBudgetRuntimePorts {
  aliveTeams(): string[];
  ownsTeam(teamName: string): Promise<boolean>;
  stopTeam(teamName: string): Promise<void>;
  isTeamAlive(teamName: string): boolean | Promise<boolean>;
}

export interface CapturedTeamBudgetRuntime extends TeamBudgetRuntimePorts {
  readonly runtimeNames: readonly string[];
}

export interface TeamBudgetStopPorts extends TeamBudgetRuntimePorts {
  readCurrentStatus(): Promise<TokenUsageBudgetStatusDto>;
  resolveRuntimeNames?(logicalTeamName: string): Promise<readonly string[]>;
  captureRuntime?(logicalTeamName: string): Promise<CapturedTeamBudgetRuntime | undefined>;
  warn(message: string, error: unknown): void;
}

/**
 * Side-effect edge of budget projection. The status publisher must not await
 * this observer, because a fresh status read is serialized in the usage queue.
 * Retrying only on future real publications avoids a second watchdog.
 */
export class TeamBudgetStopObserver {
  private readonly inFlight = new Set<string>();
  private readonly unconfirmedStops = new Map<
    string,
    { names: Set<string>; capturedRuntime?: CapturedTeamBudgetRuntime }
  >();

  constructor(private readonly ports: TeamBudgetStopPorts) {}

  observe(status: TokenUsageBudgetStatusDto): void {
    for (const target of status.targets) {
      if (target.scope !== 'team' || target.onExceeded !== 'stop_team') continue;
      const teamName = rawTeamName(target.id);
      if (!teamName || this.inFlight.has(teamName)) continue;
      if (evaluateTeamBudgetEnforcement(status, teamName).state !== 'exceeded') continue;
      this.inFlight.add(teamName);
      void Promise.resolve()
        .then(async () => {
          // Settings may have changed after the queued status event.
          const current = await this.ports.readCurrentStatus();
          const decision = evaluateTeamBudgetEnforcement(current, teamName);
          if (decision.action !== 'stop_team' || decision.state !== 'exceeded') return;
          const pending = this.unconfirmedStops.get(teamName);
          // Unknown Host custody retains the original captured port and command
          // identities. A later publication cannot redirect that Stop by name.
          const capturedRuntime = pending
            ? pending.capturedRuntime
            : await this.ports.captureRuntime?.(teamName);
          const runtime = capturedRuntime ?? this.ports;
          let nativeNames: readonly string[] = capturedRuntime?.runtimeNames ?? [teamName];
          if (!capturedRuntime) {
            try {
              nativeNames = [
                teamName,
                ...((await this.ports.resolveRuntimeNames?.(teamName)) ?? []),
              ];
            } catch (error) {
              // Preserve the legacy independently owned native-team fallback;
              // a selected Host capture failure never reaches this path.
              this.ports.warn(
                `Budget stop could not enumerate project copies of "${teamName}"`,
                error
              );
            }
          }
          const retryNames = pending?.names ?? new Set<string>();
          // Retry only currently enumerated names: a retained failure is not
          // evidence of project ownership after a root or alias change.
          for (const name of new Set(nativeNames)) {
            // A slow stop can overlap a user raising the limit or disabling
            // enforcement. Recheck before stopping each remaining runtime.
            const latest = evaluateTeamBudgetEnforcement(
              await this.ports.readCurrentStatus(),
              teamName
            );
            if (latest.action !== 'stop_team' || latest.state !== 'exceeded') break;
            try {
              if (!retryNames.has(name) && !runtime.aliveTeams().includes(name)) continue;
              if (!(await runtime.ownsTeam(name))) {
                throw new Error('Cannot prove runtime ownership for budget stop');
              }
              const confirmed = evaluateTeamBudgetEnforcement(
                await this.ports.readCurrentStatus(),
                teamName
              );
              if (confirmed.action !== 'stop_team' || confirmed.state !== 'exceeded') break;
              // A failed stop may already mark the run cancelled and remove
              // it from the logical alive projection. Keep it eligible until
              // the shared stop path and its postcondition both succeed.
              retryNames.add(name);
              this.unconfirmedStops.set(teamName, { names: retryNames, capturedRuntime });
              await runtime.stopTeam(name);
              if (await runtime.isTeamAlive(name)) {
                throw new Error('Stop returned without a confirmed stopped runtime');
              }
              retryNames.delete(name);
              if (retryNames.size === 0) this.unconfirmedStops.delete(teamName);
            } catch (error) {
              // One broken project runtime must not prevent stopping its siblings.
              this.ports.warn(`Budget stop failed for "${teamName}" runtime "${name}"`, error);
            }
          }
        })
        .catch((error: unknown) => this.ports.warn(`Budget stop failed for "${teamName}"`, error))
        .finally(() => this.inFlight.delete(teamName));
    }
  }
}
