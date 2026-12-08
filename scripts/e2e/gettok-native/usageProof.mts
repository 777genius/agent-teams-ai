import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import {
  invoke,
  invokeBounded,
  poll,
  withDeadline,
  type DesktopFixture,
  type NativeHostTeam,
} from './support.mts';
import type {
  TokenUsageAnalyticsSnapshotDto,
  TokenUsageEventDto,
  TokenUsageRunDto,
} from '../../../src/features/token-usage/contracts/dto.ts';

interface Ledger {
  runs: Record<string, TokenUsageRunDto>;
  events: Record<string, TokenUsageEventDto>;
}
export async function readLedger(desktop: DesktopFixture): Promise<Ledger> {
  return JSON.parse(
    await readFile(
      path.join(desktop.dirs['user-data'], 'data', 'token-usage', 'ledger.json'),
      'utf8'
    )
  ) as Ledger;
}
/** A retained paid source must not be attributed to two different owners. */
export function assertPaidRunOwnership(
  runs: readonly TokenUsageRunDto[],
  source: string,
  teamName: string,
  expectedMember: string
): void {
  const sourceRuns = runs.filter((run) => run.gatewayUsageRef === source);
  assert(
    sourceRuns.some((run) => run.runtimeKind === 'opencode' && run.sources.length > 0),
    'Cost must join an actual OpenCode run with the original team, participant and source provenance'
  );
  assert(
    sourceRuns.every(
      (run) =>
        run.teamName === teamName &&
        run.agentName === expectedMember &&
        run.fundingSource === 'gettok'
    ),
    'Every run for the paid source must retain its original team, participant and funding owner'
  );
}
/** Persisted ledger JSON is untrusted even when its TypeScript DTO requires a cost. */
export function matchesPaidBucketCost(actual: unknown, expected: number): boolean {
  return (
    typeof actual === 'number' &&
    Number.isFinite(actual) &&
    Number.isFinite(expected) &&
    Math.abs(actual - expected) <= 1e-8
  );
}
export async function expectBucket(
  desktop: DesktopFixture,
  team: NativeHostTeam,
  source: string,
  model: string,
  cost: number,
  day: string,
  expectedMember: string
): Promise<TokenUsageEventDto> {
  return poll(`authoritative retained bucket reaches ${cost}`, async () => {
    await invoke(desktop.page, 'tokenUsage', 'refreshSnapshot', { teamName: team.selection });
    const ledger = await readLedger(desktop);
    const events = Object.values(ledger.events).filter(
      (event) =>
        event.gatewayUsageRef === source &&
        event.model === model &&
        event.gatewayDay === day &&
        event.usageSourceKind === 'gateway_exact'
    );
    assert(
      events.length <= 1,
      'A repeated cumulative source/model/day read replaces its exact bucket'
    );
    const event = events[0];
    if (!event || !matchesPaidBucketCost(event.cost?.billableUsd, cost)) return false;
    assert.equal(
      event.teamName,
      team.authoredName,
      'The paid bucket retains its logical funding owner'
    );
    assert.equal(
      event.agentName,
      expectedMember,
      'The paid bucket retains the original participant'
    );
    assert.equal(event.fundingSource, 'gettok');
    assertPaidRunOwnership(Object.values(ledger.runs), source, team.authoredName, expectedMember);
    return event;
  });
}
export async function assertSourcePartitions(
  desktop: DesktopFixture,
  team: NativeHostTeam,
  nativeBucket: TokenUsageEventDto,
  ordinaryMember: string
): Promise<void> {
  const ordinaryRun = await expectOrdinaryRun(desktop, team, ordinaryMember, 0);
  const ledger = await readLedger(desktop);
  const nativeRunIds = new Set(
    Object.values(ledger.runs)
      .filter(
        (run) =>
          run.teamName === team.authoredName &&
          run.gatewayUsageRef === nativeBucket.gatewayUsageRef &&
          run.fundingSource === 'gettok'
      )
      .map((run) => run.appRunId)
  );
  assert(nativeBucket.gatewayUsageRef && nativeRunIds.size > 0);
  const snapshots: Record<string, TokenUsageAnalyticsSnapshotDto> = {};
  for (const sourceFilter of ['all', 'gettok', 'other'])
    snapshots[sourceFilter] = await invokeBounded(desktop.page, 'tokenUsage', 'getSnapshot', {
      teamName: team.selection,
      sourceFilter,
    });
  for (const metric of [
    'requestCount',
    'totalTokens',
    'billableCostUsd',
    'apiEquivalentCostUsd',
  ] as const)
    assert(
      Math.abs(
        snapshots.all.summary[metric] -
          snapshots.gettok.summary[metric] -
          snapshots.other.summary[metric]
      ) < 1e-7,
      `Source views partition ${metric}`
    );
  assert(snapshots.gettok.summary.runCount > 0, 'Native funded runtime history exists');
  assert(snapshots.other.summary.runCount > 0, 'Ordinary runtime history exists independently');
  // Additive totals alone also pass when the two source responses are swapped.
  // Identify known launch records and the exact paid bucket in their own views.
  for (const source of ['all', 'gettok'])
    assert(snapshots[source].recentRuns.some((run) => nativeRunIds.has(run.appRunId)));
  const participantCost = (source: string) =>
    snapshots[source].byAgent
      .filter(
        (item) => item.teamName === team.authoredName && item.agentName === nativeBucket.agentName
      )
      .reduce((sum, item) => sum + item.summary.billableCostUsd, 0);
  assert.equal(
    participantCost('gettok'),
    nativeBucket.cost.billableUsd,
    'The known funded participant contributes its exact retained paid bucket'
  );
  assert.equal(
    participantCost('other'),
    0,
    'Before detachment, the managed participant has no ordinary billable cost'
  );
  assert(
    Math.abs(participantCost('all') - participantCost('other') - nativeBucket.cost.billableUsd) <
      1e-7,
    'The retained native bucket contributes only to All and GetTok'
  );
  for (const source of ['all', 'other'])
    assert(snapshots[source].recentRuns.some((run) => run.appRunId === ordinaryRun.appRunId));
  assert(!snapshots.gettok.recentRuns.some((run) => run.appRunId === ordinaryRun.appRunId));
  assert(!snapshots.other.recentRuns.some((run) => nativeRunIds.has(run.appRunId)));
  await desktop.evidence('usage-source-partitions.json', snapshots);
  const page = desktop.page;
  await withDeadline(
    'open team tab before Usage navigation',
    () =>
      page.evaluate(
        `window.__agentTeamsDevStore.getState().openTeamTab(${JSON.stringify(team.selection)},${JSON.stringify(desktop.dirs.sandbox)})`
      ),
    30_000
  );
  await page.getByRole('button', { name: 'More actions', exact: true }).click();
  await page.getByRole('button', { name: 'Usage', exact: true }).click();
  const filters = page.getByRole('tablist', { name: 'Usage source', exact: true });
  for (const name of ['All', 'GetTok', 'Other']) {
    const tab = filters.getByRole('tab', { name, exact: true });
    await tab.click();
    const expected = snapshots[name.toLowerCase()].summary;
    await poll(`rendered ${name} source metrics`, async () => {
      if ((await tab.getAttribute('aria-selected')) !== 'true') return false;
      const billed = await page
        .locator('[data-metric="billing"] .usage-metric-value')
        .textContent();
      const runs = await page.locator('[data-metric="runs"] .usage-metric-value').textContent();
      if (!billed || !runs || !/\d/.test(billed) || !/\d/.test(runs)) return false;
      return (
        Math.abs(Number(billed.replace(/[^\d.-]/g, '')) - expected.billableCostUsd) < 0.005 &&
        Number(runs.replace(/[^\d.-]/g, '')) === expected.runCount
      );
    });
    await page.screenshot({
      path: path.join(desktop.dirs.evidence, `usage-filter-${name.toLowerCase()}.png`),
      fullPage: true,
    });
  }
}
export async function expectOrdinaryRun(
  desktop: DesktopFixture,
  team: NativeHostTeam,
  member: string,
  after: number
): Promise<TokenUsageRunDto> {
  return poll('next same-runtime launch records ordinary source', async () => {
    await invoke(desktop.page, 'tokenUsage', 'refreshSnapshot', { teamName: team.selection });
    const run = Object.values((await readLedger(desktop)).runs).find(
      (item) =>
        item.teamName === team.authoredName &&
        item.agentName === member &&
        Date.parse(item.startedAt) >= after &&
        item.sources.length > 0
    );
    if (!run) return false;
    assert.equal(run.runtimeKind, 'opencode');
    assert.equal(
      run.gatewayUsageRef,
      undefined,
      'Detached runtime must not reuse historical gateway key ownership'
    );
    assert.notEqual(run.fundingSource, 'gettok');
    return run;
  });
}
