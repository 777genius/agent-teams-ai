import {
  rawTeamName,
  teamIdForName,
  validateTeamIds,
  validateTokenUsageSourceFilter,
} from '../../contracts';
import { budgetPeriod, buildBudgetStatus, buildTokenUsageSnapshot } from '../domain';
import { buildTeamFilter } from '../domain/snapshotTeamFilter';

import { SerialQueue } from './SerialQueue';

import type {
  TokenUsageAnalyticsSnapshotDto,
  TokenUsageBudgetSettingsDto,
  TokenUsageBudgetSettingsUpdateRequestDto,
  TokenUsageBudgetStatusDto,
  TokenUsageEventDto,
  TokenUsageGatewaySourceStateDto,
  TokenUsageRunDto,
  TokenUsageSnapshotRequest,
  TokenUsageTaskAttributionDto,
} from '../../contracts';
import type {
  TokenUsageAnalyticsServicePort,
  TokenUsageBudgetNotificationEvaluatorPort,
  TokenUsageBudgetNotificationSettingsPort,
  TokenUsageBudgetSettingsRepositoryPort,
  TokenUsageBudgetTeamAliasResolution,
  TokenUsageClockPort,
  TokenUsageGatewayUsagePort,
  TokenUsageImporterPort,
  TokenUsageLedgerRepositoryPort,
  TokenUsageLedgerSnapshot,
  TokenUsageLoggerPort,
  TokenUsageRealtimePublisherPort,
  TokenUsageRunSourceDiscoveryPort,
  TokenUsageTaskAttributionSourcePort,
} from './ports';

export interface TokenUsageAnalyticsServiceDeps {
  ledger: TokenUsageLedgerRepositoryPort;
  discovery: TokenUsageRunSourceDiscoveryPort;
  importers: readonly TokenUsageImporterPort[];
  clock: TokenUsageClockPort;
  readonly statusEpoch?: string;
  budgets?: TokenUsageBudgetSettingsRepositoryPort;
  budgetNotifications?: TokenUsageBudgetNotificationEvaluatorPort;
  budgetNotificationSettings?: TokenUsageBudgetNotificationSettingsPort;
  publisher?: TokenUsageRealtimePublisherPort;
  taskAttributionSource?: TokenUsageTaskAttributionSourcePort;
  gatewayUsage?: TokenUsageGatewayUsagePort;
  /** Proven project ownership also expands logical analytics scopes without rewriting history. */
  budgetTeamNameAliases?: (
    names: readonly string[]
  ) => Promise<TokenUsageBudgetTeamAliasResolution>;
  logger?: TokenUsageLoggerPort;
}

type Ledger = TokenUsageLedgerSnapshot;

interface GatewayHealth {
  degraded: boolean;
  sourceCount?: number;
  lastSuccessfulAt?: string;
  degradedTeamIds: string[];
  inventoryUnavailable: boolean;
}
export class TokenUsageAnalyticsService implements TokenUsageAnalyticsServicePort {
  private readonly queue = new SerialQueue();
  private refreshInFlight: Promise<TokenUsageAnalyticsSnapshotDto> | null = null;
  private lastLedger: Ledger | null = null;
  private lastLedgerPeriod?: string;
  private usageUpdatedAt?: string;
  private refreshDegraded = false;
  private lastRefreshAttempt = -Infinity;
  private statusSequence = 0;
  private periodKey: string;
  constructor(private readonly deps: TokenUsageAnalyticsServiceDeps) {
    this.periodKey = budgetPeriod(deps.clock.now()).key;
  }

  getSnapshot(request?: TokenUsageSnapshotRequest): Promise<TokenUsageAnalyticsSnapshotDto> {
    validateTokenUsageSourceFilter(request?.sourceFilter);
    validateTeamIds(request?.teamIds);
    return this.queue.run(async () => {
      const ledger = await this.deps.ledger.readSnapshot();
      const health = await this.gatewayHealth(ledger.sourceStates);
      const scope = await this.snapshotScope(ledger, request);
      const snapshot = this.analytics(
        ledger,
        await this.listTaskAttributions(),
        scope.request,
        health
      );
      snapshot.degraded ||= scope.degraded;
      return snapshot;
    });
  }

  async refreshSnapshot(
    request?: TokenUsageSnapshotRequest
  ): Promise<TokenUsageAnalyticsSnapshotDto> {
    validateTokenUsageSourceFilter(request?.sourceFilter);
    validateTeamIds(request?.teamIds);
    if (!this.refreshInFlight) {
      this.refreshInFlight = this.queue.run(() => this.refresh());
      const inFlight = this.refreshInFlight;
      void inFlight
        .finally(() => {
          if (this.refreshInFlight === inFlight) this.refreshInFlight = null;
        })
        .catch(() => undefined);
    }
    const canonical = await this.refreshInFlight;
    return request ? this.getSnapshot(request) : canonical;
  }

  private async refresh(): Promise<TokenUsageAnalyticsSnapshotDto> {
    this.lastRefreshAttempt = this.deps.clock.now().getTime();
    let degraded = false;
    try {
      try {
        const discovered = await this.deps.discovery.discoverAppRuns();
        await this.deps.ledger.replaceRunsForSource('team_launch_state', discovered);
      } catch (error) {
        degraded = true;
        this.deps.logger?.warn('Failed to discover token usage app runs', error);
      }
      const { runs } = await this.deps.ledger.readSnapshot();
      const importedEvents: TokenUsageEventDto[] = [];
      const sourceStates: TokenUsageGatewaySourceStateDto[] = [];
      const cliRuns = runs.filter((run) => !run.gatewayUsageRef);
      for (const importer of this.deps.importers) {
        try {
          const result = await importer.importUsage(importer.includesGatewayRuns ? runs : cliRuns);
          if (Array.isArray(result)) {
            importedEvents.push(...result);
          } else {
            importedEvents.push(...result.events);
            sourceStates.push(...(result.sourceStates ?? []));
          }
        } catch (error) {
          degraded = true;
          this.deps.logger?.warn('Failed to import token usage events', error);
        }
      }
      try {
        await this.deps.ledger.commitImportBatch({ events: importedEvents, sourceStates });
      } catch (error) {
        degraded = true;
        this.deps.logger?.warn('Failed to commit token usage import batch', error);
      }
      const ledger = await this.deps.ledger.readSnapshot();
      let tasks: TokenUsageTaskAttributionDto[] = [];
      try {
        tasks = await this.listTaskAttributions(true);
      } catch (error) {
        degraded = true;
        this.deps.logger?.warn('Failed to list token usage tasks', error);
      }
      this.refreshDegraded = degraded;
      if (!degraded) this.usageUpdatedAt = this.deps.clock.now().toISOString();
      this.remember(ledger);
      const snapshot = this.analytics(
        ledger,
        tasks,
        undefined,
        await this.gatewayHealth(ledger.sourceStates)
      );
      this.deps.publisher?.publishSnapshot(snapshot);
      await this.publishBudgetSafely();
      return snapshot;
    } catch (error) {
      this.refreshDegraded = true;
      await this.publishBudgetSafely();
      throw error;
    }
  }

  recordRuns(runs: readonly TokenUsageRunDto[]): Promise<void> {
    return this.queue.run(async () => {
      await this.deps.ledger.upsertRuns(runs);
      await this.publishCurrentSnapshot();
    });
  }
  ingestEvents(events: readonly TokenUsageEventDto[]): Promise<void> {
    return this.queue.run(async () => {
      await this.deps.ledger.upsertEvents(events);
      await this.publishCurrentSnapshot();
    });
  }
  getBudgetSettings(): Promise<TokenUsageBudgetSettingsDto> {
    return this.queue.run(() => this.deps.budgets?.getSettings() ?? Promise.resolve({}));
  }
  getBudgetStatus(): Promise<TokenUsageBudgetStatusDto> {
    return this.queue.run(() => this.budgetStatus());
  }

  updateBudgetSettings(
    request: TokenUsageBudgetSettingsUpdateRequestDto
  ): Promise<TokenUsageBudgetSettingsDto> {
    return this.queue.run(async () => {
      if (!this.deps.budgets) throw new Error('Budget storage unavailable');
      const saved = await this.deps.budgets.updateSettings(request);
      // Delivery/read failure never changes an already durable successful Save.
      try {
        await this.publishBudget('settings');
      } catch (error) {
        this.deps.logger?.warn('Failed to update budget status after Save', error);
      }
      return saved;
    });
  }

  async tick(): Promise<void> {
    const refreshNeeded = await this.queue.run(async () => {
      const now = this.deps.clock.now();
      const currentMonth = budgetPeriod(now).key;
      const rollover = currentMonth !== this.periodKey;
      if (rollover) {
        this.periodKey = currentMonth;
        this.usageUpdatedAt = undefined;
      }
      // Publish the new month before discovery starts; old totals cannot be renamed.
      let status: TokenUsageBudgetStatusDto;
      try {
        status = await this.publishBudget(rollover ? 'month' : 'tick', rollover);
      } catch (error) {
        await this.deps.budgetNotifications?.retryPending?.();
        throw error;
      }
      const active =
        status.targets.some((target) => target.onExceeded && target.onExceeded !== 'notify') ||
        (status.notificationPolicy.enabled &&
          status.targets.some(
            (target) =>
              target.notificationsEnabled &&
              target.thresholds.length > 0 &&
              target.metrics.length > 0
          ));
      const refreshAge = now.getTime() - Date.parse(this.usageUpdatedAt ?? '');
      const recentlyRefreshed = refreshAge >= 0 && refreshAge < 120_000;
      const attemptAge = now.getTime() - this.lastRefreshAttempt;
      return (
        rollover || (active && !recentlyRefreshed && (attemptAge < 0 || attemptAge >= 120_000))
      );
    });
    if (refreshNeeded) await this.refreshSnapshot();
  }

  private remember(ledger: Ledger): void {
    this.lastLedger = ledger;
    this.lastLedgerPeriod = budgetPeriod(this.deps.clock.now()).key;
  }
  private async budgetStatus(rollover = false): Promise<TokenUsageBudgetStatusDto> {
    const now = this.deps.clock.now();
    const settings = (await this.deps.budgets?.getSettings()) ?? {};
    let ledger: Ledger | null = null;
    let readFailed = false;
    if (!rollover) {
      try {
        ledger = await this.deps.ledger.readSnapshot();
        this.remember(ledger);
      } catch (error) {
        readFailed = true;
        this.refreshDegraded = true;
        this.deps.logger?.warn('Failed to read token usage budget ledger', error);
        if (this.lastLedgerPeriod === budgetPeriod(now).key) ledger = this.lastLedger;
      }
    }
    const policy = this.deps.budgetNotificationSettings?.getSettings();
    const health = await this.gatewayHealth(ledger?.sourceStates ?? []);
    const period = budgetPeriod(now);
    const currentEvents = (ledger?.events ?? []).filter((event) => {
      const occurredAt = Date.parse(event.occurredAt);
      return occurredAt >= Date.parse(period.from) && occurredAt < Date.parse(period.to);
    });
    const currentRunIds = new Set(currentEvents.map((event) => event.appRunId));
    const currentNames = [
      ...(ledger?.runs ?? [])
        .filter((run) => currentRunIds.has(run.appRunId))
        .map((run) => run.teamName),
      ...currentEvents.map((event) => event.teamName),
      ...health.degradedTeamIds.map(rawTeamName),
    ].filter((name): name is string => typeof name === 'string');
    // Resolve all retained run names so historical project copies do not reappear
    // as selectable physical-team targets after the monthly usage window rolls over.
    const historicalRunNames = (ledger?.runs ?? [])
      .map((run) => run.teamName)
      .filter((name): name is string => typeof name === 'string');
    const uniqueNames = [...new Set([...historicalRunNames, ...currentNames])];
    let aliasResolution: TokenUsageBudgetTeamAliasResolution | undefined;
    if (this.deps.budgetTeamNameAliases && uniqueNames.length) {
      try {
        aliasResolution = await this.deps.budgetTeamNameAliases(uniqueNames);
      } catch (error) {
        this.deps.logger?.warn('Failed to resolve team budget runtime ownership', error);
        aliasResolution = { aliases: new Map(), unresolvedNames: uniqueNames };
      }
    }
    const status = buildBudgetStatus({
      now,
      settings,
      ledger,
      teamNameAliases: aliasResolution?.aliases,
      usageUpdatedAt: this.usageUpdatedAt,
      degraded:
        this.refreshDegraded ||
        readFailed ||
        health.degraded ||
        Boolean(aliasResolution?.unresolvedNames.some((name) => currentNames.includes(name))),
      policy: { enabled: policy?.enabled ?? false, nativeToasts: policy?.nativeToasts ?? false },
      gateway: {
        degradedTeamIds: health.degradedTeamIds,
        inventoryUnavailable: health.inventoryUnavailable,
      },
    });
    if (readFailed || rollover) status.stale = true;
    if (this.deps.statusEpoch !== undefined) {
      status.statusOrder = { epoch: this.deps.statusEpoch, sequence: ++this.statusSequence };
    }
    return status;
  }

  private async publishBudgetSafely(): Promise<void> {
    try {
      await this.publishBudget('snapshot');
    } catch (error) {
      this.deps.logger?.warn('Failed to publish budget status', error);
    }
  }
  private async publishBudget(
    reason: 'snapshot' | 'settings' | 'month' | 'tick',
    rollover = false
  ): Promise<TokenUsageBudgetStatusDto> {
    const status = await this.budgetStatus(rollover);
    this.deps.publisher?.publishBudgetStatus?.(status);
    try {
      await this.deps.budgetNotifications?.evaluate(status, reason);
    } catch (error) {
      this.deps.logger?.warn('Failed to evaluate budget notifications', error);
    }
    return status;
  }
  private async snapshotScope(
    ledger: Ledger,
    request: TokenUsageSnapshotRequest | undefined
  ): Promise<{ request: TokenUsageSnapshotRequest | undefined; degraded: boolean }> {
    const selected = buildTeamFilter(request);
    const resolveAliases = this.deps.budgetTeamNameAliases;
    if (!selected || !resolveAliases) return { request, degraded: false };
    const selectedNames = [...selected].map(rawTeamName).filter((name) => name !== undefined);
    if (selectedNames.length === 0) return { request, degraded: false };
    const names = [
      ...new Set(
        [
          ...selectedNames,
          ...ledger.runs.map((run) => run.teamName),
          ...ledger.events.map((event) => event.teamName),
        ].filter((name) => name !== undefined)
      ),
    ];
    try {
      const resolution = await resolveAliases(names);
      const expanded = new Set(selected);
      const edges = [...resolution.aliases, ...(resolution.selectionAliases ?? [])];
      let changed: boolean;
      do {
        changed = false;
        for (const [physical, logical] of edges) {
          const physicalId = teamIdForName(physical);
          if (expanded.has(teamIdForName(logical)) && !expanded.has(physicalId)) {
            expanded.add(physicalId);
            changed = true;
          }
        }
      } while (changed);
      // One daily gateway bucket can span several copies. Expand the read
      // scope only; keep physical sessions and the immutable logical source.
      return {
        request: { ...request, teamIds: [...expanded] },
        // An unproven copy may belong to this scope; never claim completeness.
        degraded: resolution.unresolvedNames.length > 0,
      };
    } catch (error) {
      this.deps.logger?.warn('Failed to resolve token usage project ownership', error);
      return { request, degraded: true };
    }
  }
  private analytics(
    ledger: Ledger,
    tasks: TokenUsageTaskAttributionDto[],
    request?: TokenUsageSnapshotRequest,
    health?: GatewayHealth
  ): TokenUsageAnalyticsSnapshotDto {
    return buildTokenUsageSnapshot({
      runs: ledger.runs,
      events: ledger.events,
      tasks,
      request,
      nowIso: this.deps.clock.now().toISOString(),
      degraded: this.refreshDegraded || (health?.degraded ?? false),
      gatewayLastSuccessfulAt: health?.lastSuccessfulAt,
      gatewaySourceCount: health?.sourceCount,
    });
  }
  private async gatewayHealth(
    states: readonly TokenUsageGatewaySourceStateDto[]
  ): Promise<GatewayHealth> {
    if (!this.deps.gatewayUsage) {
      return { degraded: false, degradedTeamIds: [], inventoryUnavailable: false };
    }
    let sources: Awaited<ReturnType<TokenUsageGatewayUsagePort['listSources']>>;
    try {
      sources = await this.deps.gatewayUsage.listSources();
    } catch (error) {
      this.deps.logger?.warn('Failed to list gateway usage sources for status', error);
      return { degraded: true, degradedTeamIds: [], inventoryUnavailable: true };
    }
    const statesByRef = new Map(states.map((state) => [state.gatewayUsageRef, state]));
    const degradedTeamIds = new Set<string>();
    const successfulAt: string[] = [];
    let complete = true;
    for (const source of sources) {
      const state = statesByRef.get(source.gatewayUsageRef);
      const pendingBind =
        state === undefined ||
        state.lastSuccessfulAt === undefined ||
        (source.lastIssuedBoundAt !== undefined
          ? state.lastSuccessfulBindingReceipt !== source.lastIssuedBoundAt
          : state.lastSuccessfulAt < source.lastBoundAt);
      if (state === undefined || pendingBind || state.degraded) {
        complete = false;
        degradedTeamIds.add(teamIdForName(source.teamName));
      }
      if (state?.lastSuccessfulAt) successfulAt.push(state.lastSuccessfulAt);
    }
    return {
      degraded: !complete,
      sourceCount: sources.length,
      lastSuccessfulAt:
        complete && sources.length > 0 && successfulAt.length === sources.length
          ? successfulAt.sort()[0]
          : undefined,
      degradedTeamIds: [...degradedTeamIds],
      inventoryUnavailable: false,
    };
  }
  private async publishCurrentSnapshot(): Promise<void> {
    const ledger = await this.deps.ledger.readSnapshot();
    this.remember(ledger);
    this.deps.publisher?.publishSnapshot(
      this.analytics(
        ledger,
        await this.listTaskAttributions(),
        undefined,
        await this.gatewayHealth(ledger.sourceStates)
      )
    );
    await this.publishBudgetSafely();
  }
  private async listTaskAttributions(strict = false): Promise<TokenUsageTaskAttributionDto[]> {
    try {
      return (await this.deps.taskAttributionSource?.listTaskAttributions()) ?? [];
    } catch (error) {
      if (strict) throw error;
      this.deps.logger?.warn('Failed to list token usage tasks', error);
      return [];
    }
  }
}
