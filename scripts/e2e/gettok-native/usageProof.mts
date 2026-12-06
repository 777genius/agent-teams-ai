import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { invoke, poll, type DesktopFixture } from './support.mts';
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
export async function assertSourcePartitions(desktop: DesktopFixture, team: string): Promise<void> {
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
  assert(snapshots.gettok.summary.runCount > 0, 'Native funded runtime history exists');
  assert(snapshots.other.summary.runCount > 0, 'Ordinary runtime history exists independently');
  await desktop.evidence('usage-source-partitions.json', snapshots);
  const page = desktop.page;
  await page.getByRole('button', { name: 'More actions', exact: true }).click();
  await page.getByRole('button', { name: 'Usage', exact: true }).click();
  const filters = page.getByRole('tablist', { name: 'Usage source', exact: true });
  for (const name of ['All', 'GetTok', 'Other']) {
    const tab = filters.getByRole('tab', { name, exact: true });
    await tab.click();
    assert.equal(await tab.getAttribute('aria-selected'), 'true');
    await page.screenshot({
      path: path.join(desktop.dirs.evidence, `usage-filter-${name.toLowerCase()}.png`),
      fullPage: true,
    });
  }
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
