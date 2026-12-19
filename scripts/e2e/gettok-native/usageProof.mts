import assert from 'node:assert/strict';
import { open, readFile, stat } from 'node:fs/promises';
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
/** Return only UTC accounting days touched by the original native operation. */
export function accountingDays(startedAt: number, completedAt: number): string[] {
  assert(Number.isFinite(startedAt) && Number.isFinite(completedAt));
  assert(completedAt >= startedAt && completedAt - startedAt < 86_400_000);
  return [
    ...new Set([startedAt, completedAt].map((at) => new Date(at).toISOString().slice(0, 10))),
  ];
}
/** Find one exact daily charge without adding unrelated source, model or day totals. */
export function nextPaidCharge(
  events: readonly TokenUsageEventDto[],
  previous: readonly TokenUsageEventDto[],
  source: string,
  model: string,
  days: readonly string[],
  charge: number
): TokenUsageEventDto | false {
  const candidates = events.filter(
    (event) =>
      event.gatewayUsageRef === source &&
      event.model === model &&
      event.usageSourceKind === 'gateway_exact' &&
      days.includes(event.gatewayDay ?? '')
  );
  assert.equal(
    new Set(candidates.map((event) => event.gatewayDay)).size,
    candidates.length,
    'Each exact source/model/day has one authoritative bucket'
  );
  const changed = candidates.filter((event) => {
    const prior = previous.find((entry) => entry.gatewayDay === event.gatewayDay);
    return matchesPaidBucketCost(event.cost?.billableUsd, (prior?.cost.billableUsd ?? 0) + charge);
  });
  if (changed.length !== 1) return false;
  const current = changed[0];
  for (const prior of previous) {
    const observed = events.find((event) => event.id === prior.id);
    if (!observed) return false;
    for (const key of [
      'gatewayUsageRef',
      'model',
      'gatewayDay',
      'usageSourceKind',
      'teamName',
      'agentName',
      'fundingSource',
    ] as const) {
      assert.equal(observed[key], prior[key], 'A retained paid bucket keeps its original identity');
    }
    const expected =
      prior.cost.billableUsd + (prior.gatewayDay === current.gatewayDay ? charge : 0);
    if (!matchesPaidBucketCost(observed.cost?.billableUsd, expected)) return false;
    if (prior.gatewayDay === current.gatewayDay) assert.equal(current.id, prior.id);
  }
  return current;
}
/** Poll the original charge's accounting days while retaining every prior bucket. */
export async function expectPaidCharge(
  desktop: DesktopFixture,
  team: NativeHostTeam,
  source: string,
  model: string,
  previous: readonly TokenUsageEventDto[],
  charge: number,
  days: readonly string[],
  expectedMember: string
): Promise<TokenUsageEventDto[]> {
  return poll(`authoritative native charge reaches ${charge}`, async () => {
    await invoke(desktop.page, 'tokenUsage', 'refreshSnapshot', { teamName: team.selection });
    const ledger = await readLedger(desktop);
    const next = nextPaidCharge(
      Object.values(ledger.events),
      previous,
      source,
      model,
      days,
      charge
    );
    if (!next) return false;
    assert.equal(next.teamName, team.authoredName);
    assert.equal(next.agentName, expectedMember);
    assert.equal(next.fundingSource, 'gettok');
    assertPaidRunOwnership(Object.values(ledger.runs), source, team.authoredName, expectedMember);
    return [...previous.filter((event) => event.gatewayDay !== next.gatewayDay), next];
  });
}
/** Re-read every observed paid day separately, preserving its exact identity and cost. */
export async function expectPaidHistory(
  desktop: DesktopFixture,
  team: NativeHostTeam,
  paid: readonly TokenUsageEventDto[],
  expectedMember: string
): Promise<void> {
  for (const event of paid) {
    assert(event.gatewayUsageRef && event.gatewayDay && event.model);
    const retained = await expectBucket(
      desktop,
      team,
      event.gatewayUsageRef,
      event.model,
      event.cost.billableUsd,
      event.gatewayDay,
      expectedMember
    );
    assert.equal(retained.id, event.id);
  }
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
  paid: readonly TokenUsageEventDto[],
  ordinaryMember: string,
  evidenceSuffix = ''
): Promise<void> {
  const nativeBucket = paid[paid.length - 1];
  assert(nativeBucket);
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
  const snapshots = await readSourcePartitions(desktop, team, paid);
  assert(snapshots.gettok.summary.runCount > 0, 'Native funded runtime history exists');
  assert(snapshots.other.summary.runCount > 0, 'Ordinary runtime history exists independently');
  // Additive totals alone also pass when the two source responses are swapped.
  // Identify known launch records and the exact paid bucket in their own views.
  for (const source of ['all', 'gettok'])
    assert(snapshots[source].recentRuns.some((run) => nativeRunIds.has(run.appRunId)));
  assert.equal(
    snapshots.other.byAgent
      .filter(
        (item) => item.teamName === team.authoredName && item.agentName === nativeBucket.agentName
      )
      .reduce((sum, item) => sum + item.summary.billableCostUsd, 0),
    0,
    'The managed participant has no ordinary billable cost in the synthetic fixture'
  );
  for (const source of ['all', 'other'])
    assert(snapshots[source].recentRuns.some((run) => run.appRunId === ordinaryRun.appRunId));
  assert(!snapshots.gettok.recentRuns.some((run) => run.appRunId === ordinaryRun.appRunId));
  assert(!snapshots.other.recentRuns.some((run) => nativeRunIds.has(run.appRunId)));
  await desktop.evidence(`usage-source-partitions${evidenceSuffix}.json`, snapshots);
  const page = desktop.page;
  await withDeadline(
    'open team tab before Usage navigation',
    () =>
      page.evaluate(
        `window.__agentTeamsDevStore.getState().openTeamTab(${JSON.stringify(team.selection)},${JSON.stringify(desktop.dirs.sandbox)})`
      ),
    30_000
  );
  // The team header opens Usage with this owner's filter, including when reusing a tab.
  await page.getByRole('button', { name: 'Usage', exact: true }).click();
  const filter = page.getByRole('combobox', { name: 'Usage source', exact: true });
  for (const [name, source] of [
    ['All', 'all'],
    ['Agent Teams AI', 'gettok'],
    ['Other', 'other'],
  ] as const) {
    await filter.click();
    await page.getByRole('option', { name, exact: true }).click();
    const expected = snapshots[source].summary;
    await poll(`rendered ${name} source metrics`, async () => {
      if ((await filter.textContent())?.trim() !== name) return false;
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
      path: path.join(
        desktop.dirs.evidence,
        `usage-filter${evidenceSuffix}-${source}.png`
      ),
      fullPage: true,
    });
  }
}
/** Check additive totals and the same authoritative bucket in every retained source view. */
export async function readSourcePartitions(
  desktop: DesktopFixture,
  team: NativeHostTeam,
  paid: readonly TokenUsageEventDto[]
): Promise<Record<string, TokenUsageAnalyticsSnapshotDto>> {
  const nativeBucket = paid[paid.length - 1];
  assert(nativeBucket);
  const paidTotal = paid.reduce((sum, event) => sum + event.cost.billableUsd, 0);
  const filename = path.join(desktop.dirs['user-data'], 'data', 'token-usage', 'ledger.json');
  const snapshots = await poll('source views read one unchanged ledger publication', async () => {
    // The existing ledger writer atomically replaces this file. Retaining the
    // original read handle also prevents inode reuse from hiding a replacement.
    const original = await open(filename, 'r');
    try {
      const before = await original.stat({ bigint: true });
      const selected: Record<string, TokenUsageAnalyticsSnapshotDto> = {};
      for (const sourceFilter of ['all', 'gettok', 'other'])
        selected[sourceFilter] = await invokeBounded(desktop.page, 'tokenUsage', 'getSnapshot', {
          teamName: team.selection,
          sourceFilter,
        });
      const after = await stat(filename, { bigint: true });
      if (
        before.dev !== after.dev ||
        before.ino !== after.ino ||
        before.size !== after.size ||
        before.mtimeNs !== after.mtimeNs ||
        before.ctimeNs !== after.ctimeNs
      )
        return false;
      return selected;
    } finally {
      await original.close();
    }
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
      .filter(
        (item) => item.teamName === team.authoredName && item.agentName === nativeBucket.agentName
      )
      .reduce((sum, item) => sum + item.summary.billableCostUsd, 0);
  assert.equal(
    participantCost('gettok'),
    paidTotal,
    'The known funded participant contributes its exact retained paid bucket'
  );
  assert(
    Math.abs(participantCost('all') - participantCost('other') - paidTotal) < 1e-7,
    'The retained native bucket contributes only to All and GetTok'
  );
  return snapshots;
}

/** Stopped zero-usage launches can disappear from discovery. Retained financial history
 * and the unresolved canceled source must instead survive the refresh independently.
 */
export async function assertRetainedSourcePartitions(
  desktop: DesktopFixture,
  team: NativeHostTeam,
  paid: readonly TokenUsageEventDto[],
  uncertainSource: string,
  days: readonly string[]
): Promise<void> {
  const ledger = await readLedger(desktop);
  for (const nativeBucket of paid) {
    const retained = ledger.events[nativeBucket.id];
    assert(retained, 'Stopped team retains the settled native bucket');
    assert.equal(retained.fundingSource, 'gettok');
    assert.equal(retained.gatewayUsageRef, nativeBucket.gatewayUsageRef);
    assert.equal(retained.cost.billableUsd, nativeBucket.cost.billableUsd);
  }
  const incomplete = ledger.sourceStates[uncertainSource];
  assert(incomplete?.degraded, 'Canceled dispatched usage must remain incomplete');
  assert(
    days.some((day) => incomplete.getTokUnresolvedDays?.[day]),
    'The original canceled operation accounting day stays in custody'
  );
  const snapshots = await readSourcePartitions(desktop, team, paid);
  assert(snapshots.all.degraded, 'All must disclose incomplete gateway analytics');
  assert(snapshots.gettok.degraded, 'GetTok must disclose incomplete gateway analytics');
  await desktop.evidence('usage-source-partitions-retained.json', {
    retainedBuckets: paid,
    incompleteSource: incomplete,
    snapshots,
  });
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
