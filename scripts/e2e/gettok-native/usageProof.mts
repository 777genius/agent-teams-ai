import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { invoke, poll, type DesktopFixture } from './support.mts';
import type {
  TokenUsageAnalyticsSnapshotDto,
  TokenUsageEventDto,
  TokenUsageGatewaySourceStateDto,
  TokenUsageRunDto,
} from '../../../src/features/token-usage/contracts/dto.ts';

interface Ledger {
  runs: Record<string, TokenUsageRunDto>;
  events: Record<string, TokenUsageEventDto>;
  sourceStates: Record<string, TokenUsageGatewaySourceStateDto>;
}
export async function readLedger(desktop: DesktopFixture): Promise<Ledger> {
  return JSON.parse(
    await readFile(
      path.join(desktop.dirs['user-data'], 'data', 'token-usage', 'ledger.json'),
      'utf8'
    )
  ) as Ledger;
}
export async function expectBucket(
  desktop: DesktopFixture,
  team: string,
  source: string,
  model: string,
  cost: number,
  day: string
): Promise<TokenUsageEventDto> {
  return poll(`authoritative retained bucket reaches ${cost}`, async () => {
    await invoke(desktop.page, 'tokenUsage', 'refreshSnapshot', { teamName: team });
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
    if (!event || Math.abs(event.cost.billableUsd - cost) > 1e-8) return false;
    assert.equal(event.teamName, team, 'The paid bucket retains its logical funding owner');
    assert.equal(event.fundingSource, 'gettok');
    assert(
      Object.values(ledger.runs).some(
        (run) =>
          run.gatewayUsageRef === source &&
          run.fundingSource === 'gettok' &&
          run.runtimeKind === 'opencode'
      ),
      'Cost must join an actual OpenCode run with recorded source provenance'
    );
    return event;
  });
}
export async function assertSourcePartitions(
  desktop: DesktopFixture,
  team: string,
  executionTeam: string,
  nativeBucket: TokenUsageEventDto,
  ordinaryMember: string,
  evidenceSuffix = ''
): Promise<void> {
  const ordinaryRun = await expectOrdinaryRun(desktop, executionTeam, ordinaryMember, 0);
  const ledger = await readLedger(desktop);
  const nativeRunIds = new Set(
    Object.values(ledger.runs)
      .filter(
        (run) =>
          run.teamName === executionTeam &&
          run.gatewayUsageRef === nativeBucket.gatewayUsageRef &&
          run.fundingSource === 'gettok'
      )
      .map((run) => run.appRunId)
  );
  assert(nativeBucket.gatewayUsageRef && nativeRunIds.size > 0);
  const snapshots = await readSourcePartitions(desktop, team, nativeBucket);
  assert(snapshots.gettok.summary.runCount > 0, 'Native funded runtime history exists');
  assert(snapshots.other.summary.runCount > 0, 'Ordinary runtime history exists independently');
  // Additive totals alone also pass when the two source responses are swapped.
  // Identify known launch records and the exact paid bucket in their own views.
  for (const source of ['all', 'gettok'])
    assert(snapshots[source].recentRuns.some((run) => nativeRunIds.has(run.appRunId)));
  for (const source of ['all', 'other'])
    assert(snapshots[source].recentRuns.some((run) => run.appRunId === ordinaryRun.appRunId));
  assert(!snapshots.gettok.recentRuns.some((run) => run.appRunId === ordinaryRun.appRunId));
  assert(!snapshots.other.recentRuns.some((run) => nativeRunIds.has(run.appRunId)));
  await desktop.evidence(`usage-source-partitions${evidenceSuffix}.json`, snapshots);
  const page = desktop.page;
  await page.evaluate(
    `window.__agentTeamsDevStore.getState().openTeamTab(${JSON.stringify(team)},${JSON.stringify(desktop.dirs.sandbox)})`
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
      path: path.join(desktop.dirs.evidence, `usage-filter${evidenceSuffix}-${name.toLowerCase()}.png`),
      fullPage: true,
    });
  }
}
/** Check additive totals and the same authoritative bucket in every retained source view. */
async function readSourcePartitions(
  desktop: DesktopFixture,
  team: string,
  nativeBucket: TokenUsageEventDto
): Promise<Record<string, TokenUsageAnalyticsSnapshotDto>> {
  const snapshots: Record<string, TokenUsageAnalyticsSnapshotDto> = {};
  for (const sourceFilter of ['all', 'gettok', 'other'])
    snapshots[sourceFilter] = await invoke(desktop.page, 'tokenUsage', 'getSnapshot', {
      teamName: team,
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
  const participantCost = (source: string) =>
    snapshots[source].byAgent
      .filter((item) => item.teamName === team && item.agentName === nativeBucket.agentName)
      .reduce((sum, item) => sum + item.summary.billableCostUsd, 0);
  assert.equal(
    participantCost('gettok'),
    nativeBucket.cost.billableUsd,
    'The known funded participant contributes its exact retained paid bucket'
  );
  assert(
    Math.abs(participantCost('all') - participantCost('other') - nativeBucket.cost.billableUsd) <
      1e-7,
    'The retained native bucket contributes only to All and GetTok'
  );
  return snapshots;
}

/** Stopped zero-usage launches can disappear from discovery. Retained financial history
 * and the unresolved canceled source must instead survive the refresh independently.
 */
export async function assertRetainedSourcePartitions(
  desktop: DesktopFixture,
  team: string,
  nativeBucket: TokenUsageEventDto,
  uncertainSource: string,
  day: string
): Promise<void> {
  const ledger = await readLedger(desktop);
  const retained = ledger.events[nativeBucket.id];
  assert(retained, 'Stopped team retains the settled native bucket');
  assert.equal(retained.fundingSource, 'gettok');
  assert.equal(retained.gatewayUsageRef, nativeBucket.gatewayUsageRef);
  assert.equal(retained.cost.billableUsd, nativeBucket.cost.billableUsd);
  const incomplete = ledger.sourceStates[uncertainSource];
  assert(incomplete?.degraded, 'Canceled dispatched usage must remain incomplete');
  assert(incomplete.getTokUnresolvedDays?.[day], 'The unresolved UTC day stays in custody');
  const snapshots = await readSourcePartitions(desktop, team, retained);
  assert(snapshots.all.degraded, 'All must disclose incomplete gateway analytics');
  assert(snapshots.gettok.degraded, 'GetTok must disclose incomplete gateway analytics');
  await desktop.evidence('usage-source-partitions-retained.json', {
    retainedBucket: retained,
    incompleteSource: incomplete,
    snapshots,
  });
}

export async function expectOrdinaryRun(
  desktop: DesktopFixture,
  team: string,
  member: string,
  after: number
): Promise<TokenUsageRunDto> {
  return poll('next same-runtime launch records ordinary source', async () => {
    await invoke(desktop.page, 'tokenUsage', 'refreshSnapshot', { teamName: team });
    const run = Object.values((await readLedger(desktop)).runs).find(
      (item) =>
        item.teamName === team &&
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
