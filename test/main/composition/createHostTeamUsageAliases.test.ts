import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { hostTeamSelectionKey } from '@features/agent-backend/contracts';
import {
  buildBudgetStatus,
  evaluateTeamBudgetEnforcement,
} from '@features/token-usage/core/domain';
import { createTokenUsageFeature } from '@features/token-usage/main';
import { createHostTeamUsageAliases } from '@main/composition/createHostTeamUsageAliases';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { TokenUsageEventDto, TokenUsageRunDto } from '@features/token-usage/contracts';

const selection = hostTeamSelectionKey('logical-alpha');
const at = '2026-12-01T12:00:00.000Z';
const fixtures: { root: string; feature: ReturnType<typeof createTokenUsageFeature> }[] = [];

afterEach(async () => {
  for (const { root, feature } of fixtures.splice(0)) {
    feature.dispose();
    await rm(root, { recursive: true, force: true });
  }
});

function run(id: string, managed: boolean): TokenUsageRunDto {
  return {
    appRunId: id,
    teamName: 'alpha',
    agentId: id,
    agentName: id,
    runtimeKind: 'opencode',
    fundingSource: managed ? 'gettok' : 'other',
    ...(managed ? { gatewayUsageRef: 'recipient-lead' } : {}),
    model: 'fixture-model',
    startedAt: at,
    status: 'running',
    source: 'team_launch_state',
    sources: [{ id: id + ':host', appRunId: id, sourceType: 'runtime_trace', discoveredAt: at }],
  };
}

function event(id: string, managed: boolean, cost: number): TokenUsageEventDto {
  return {
    id: id + ':usage',
    appRunId: id,
    teamName: 'alpha',
    agentId: id,
    agentName: id,
    runtimeKind: 'opencode',
    fundingSource: managed ? 'gettok' : 'other',
    ...(managed ? { gatewayUsageRef: 'recipient-lead', gatewayDay: '2026-12-01' } : {}),
    model: 'fixture-model',
    tokens: {
      inputTokens: 10,
      outputTokens: 2,
      cacheCreationTokens: 0,
      cacheReadTokens: 0,
      reasoningTokens: 0,
      audioTokens: 0,
      imageTokens: 0,
      totalTokens: 12,
    },
    cost: {
      estimatedUsd: cost,
      billableUsd: cost,
      apiEquivalentUsd: cost,
      source: managed ? 'gateway' : 'provider',
      billingMode: 'api',
    },
    usageSourceKind: managed ? 'gateway_exact' : 'sdk_exact',
    requestCount: 1,
    occurredAt: at,
    createdAt: at,
  };
}

describe('Host Usage ownership aliases', () => {
  it('joins the retained funded bucket and ordinary Host run through existing Usage', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'host-gettok-usage-'));
    const ledgerPath = path.join(root, 'ledger.json');
    const feature = createTokenUsageFeature({
      ledgerPath,
      teamsBasePath: path.join(root, 'teams'),
      importers: [],
      budgetTeamNameAliases: createHostTeamUsageAliases(
        async () => new Map([['alpha', selection]]),
        async () => ({ aliases: new Map(), unresolvedNames: [] })
      ),
    });
    fixtures.push({ root, feature });
    await feature.recordRuns([run('lead', true), run('ordinary', false)]);
    await feature.ingestEvents([event('lead', true, 3), event('ordinary', false, 2)]);
    await feature.ingestEvents([event('lead', true, 5)]);

    const all = await feature.getSnapshot({ teamName: selection, sourceFilter: 'all' });
    const gettok = await feature.getSnapshot({ teamName: selection, sourceFilter: 'gettok' });
    const other = await feature.getSnapshot({ teamName: selection, sourceFilter: 'other' });
    expect(all.degraded).toBe(false);
    expect(all.summary.billableCostUsd).toBe(7);
    expect(gettok.summary.billableCostUsd).toBe(5);
    expect(other.summary.billableCostUsd).toBe(2);
    expect(all.summary.runCount).toBe(2);
    expect(gettok.recentRuns.map((item) => item.appRunId)).toEqual(['lead']);
    expect(other.recentRuns.map((item) => item.appRunId)).toEqual(['ordinary']);
    expect(all.summary.requestCount).toBe(gettok.summary.requestCount + other.summary.requestCount);
    const retained = JSON.parse(await readFile(ledgerPath, 'utf8')) as {
      events: Record<string, TokenUsageEventDto>;
    };
    expect(retained.events['lead:usage'].teamName).toBe('alpha');
    expect(retained.events['lead:usage'].cost.billableUsd).toBe(5);
    expect(Object.keys(retained.events)).toHaveLength(2);
  });

  it('composes project aliases and keeps unknown Host selections unresolved', async () => {
    const unknown = hostTeamSelectionKey('missing');
    const legacy = vi.fn(async () => ({
      aliases: new Map([
        ['project-alpha', 'alpha'],
        ['ordinary-copy', 'ordinary'],
      ]),
      unresolvedNames: ['unresolved-copy'],
    }));
    const resolve = createHostTeamUsageAliases(async () => new Map([['alpha', selection]]), legacy);
    const result = await resolve([
      selection,
      'alpha',
      'project-alpha',
      'ordinary-copy',
      'unresolved-copy',
      unknown,
    ]);
    expect(legacy).toHaveBeenCalledWith([
      'alpha',
      'project-alpha',
      'ordinary-copy',
      'unresolved-copy',
    ]);
    expect(result.aliases.has('alpha')).toBe(false);
    expect(result.aliases.get('project-alpha')).toBe('alpha');
    expect(result.selectionAliases?.get('alpha')).toBe(selection);
    expect(result.aliases.get('ordinary-copy')).toBe('ordinary');
    expect(result.unresolvedNames).toEqual(['unresolved-copy', unknown]);
  });

  it('keeps legacy Usage aliases when Host ownership is unavailable and marks Host selections unresolved', async () => {
    const legacy = vi.fn(async () => ({
      aliases: new Map([['project-alpha', 'alpha']]),
      unresolvedNames: [],
    }));
    const resolve = createHostTeamUsageAliases(async () => {
      throw new Error('original Host ownership unavailable');
    }, legacy);
    const result = await resolve(['alpha', 'project-alpha', selection]);
    expect(legacy).toHaveBeenCalledWith(['alpha', 'project-alpha']);
    expect(result.aliases.get('project-alpha')).toBe('alpha');
    expect(result.unresolvedNames).toEqual([selection]);
  });

  it('preserves logical budget enforcement and expands either Usage selection through project copies once', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'host-logical-budget-'));
    const resolve = createHostTeamUsageAliases(
      async () => new Map([['alpha', selection]]),
      async () => ({ aliases: new Map([['ptc-alpha', 'alpha']]), unresolvedNames: [] })
    );
    const feature = createTokenUsageFeature({
      ledgerPath: path.join(root, 'ledger.json'),
      teamsBasePath: path.join(root, 'teams'),
      importers: [],
      budgetTeamNameAliases: resolve,
    });
    fixtures.push({ root, feature });
    const runs = [
      run('lead', true),
      { ...run('copy-lead', true), teamName: 'ptc-alpha' },
      { ...run('copy-ordinary', false), teamName: 'ptc-alpha' },
    ];
    const events = [
      event('lead', true, 5),
      { ...event('copy-ordinary', false, 2), teamName: 'ptc-alpha' },
    ];
    await feature.recordRuns(runs);
    await feature.ingestEvents(events);
    for (const teamNames of [['alpha'], [selection], ['alpha', selection]]) {
      const snapshot = await feature.getSnapshot({ teamNames, sourceFilter: 'all' });
      expect(snapshot.degraded).toBe(false);
      expect(snapshot.summary.billableCostUsd).toBe(7);
      expect(snapshot.summary.runCount).toBe(3);
      expect(
        (await feature.getSnapshot({ teamNames, sourceFilter: 'gettok' })).summary.billableCostUsd
      ).toBe(5);
      expect(
        (await feature.getSnapshot({ teamNames, sourceFilter: 'other' })).summary.billableCostUsd
      ).toBe(2);
    }
    const aliases = await resolve(['alpha', 'ptc-alpha']);
    const budget = buildBudgetStatus({
      now: new Date(at),
      usageUpdatedAt: at,
      ledger: { runs, events },
      degraded: false,
      settings: {
        teams: {
          'team:alpha': {
            monthlyApiEquivalentCostLimitUsd: 6,
            thresholds: [100],
            notificationsEnabled: true,
            onExceeded: 'block_launch',
          },
        },
      },
      policy: { enabled: true, nativeToasts: false },
      teamNameAliases: aliases.aliases,
    });
    expect(budget.targets).toEqual([
      expect.objectContaining({
        scope: 'team',
        id: 'team:alpha',
        metrics: [expect.objectContaining({ value: 7, limit: 6 })],
      }),
    ]);
    expect(evaluateTeamBudgetEnforcement(budget, 'alpha')).toEqual({
      action: 'block_launch',
      state: 'exceeded',
    });
    expect(
      budget.options.some((option) => option.scope === 'team' && option.id.includes(selection))
    ).toBe(false);
  });
});
