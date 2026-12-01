import assert from 'node:assert/strict';

import { isRecord } from './visual-driver.ts';

import type { FixtureCdp } from './cdp.ts';
import type { FixturePhase, FixtureState } from './fixture-state.ts';
import type { InflightAccuracy, RepositoryBoardSnapshot } from '@pr-monitor/core';

export interface NativeScenario {
  client(): FixtureCdp;
  click(expression: string): Promise<void>;
  phase(phase: FixturePhase, change?: Partial<FixtureState>): Promise<void>;
  audit(): Promise<unknown[]>;
  request: { contextId: string; projectId: string };
  output: string;
}

export function projectSection(repository = 'fixture'): string {
  return `Array.from(document.querySelectorAll('section[aria-label="Pull Requests"]')).find(e=>e.getBoundingClientRect().width>0&&e.querySelector('header p')?.textContent?.toLowerCase()===${JSON.stringify('test/' + repository)})`;
}

export function hostButton(label: string, repository = 'fixture'): string {
  return `Array.from((${projectSection(repository)})?.querySelectorAll('button')??[]).find(e=>e.textContent?.trim()===${JSON.stringify(label)})`;
}

export function boardRoot(repository = 'fixture'): string {
  return `(${projectSection(repository)})?.querySelector('.inflight-board')`;
}

export async function refresh(scenario: NativeScenario, visible?: string): Promise<void> {
  await scenario.click(hostButton('Refresh'));
  await scenario
    .client()
    .waitFor(
      `Boolean(${boardRoot()}) && (${hostButton('Refresh')})?.disabled===false${visible ? ` && (${visible})` : ''}`,
      'native refresh finished with current board',
      90_000
    );
}

export async function readBoard(scenario: NativeScenario, label: string) {
  const result = await scenario.client().evaluate(
    `window.electronAPI.prMonitor.board(${JSON.stringify({
      ...scenario.request,
      requestId: `TEST-${label}`,
      windowStart: new Date(Date.now() - 30 * 60 * 60_000).toISOString(),
    })})`
  );
  assert(
    isRecord(result) &&
      result.ok === true &&
      isRecord(result.value) &&
      Array.isArray(result.value.pullRequests),
    JSON.stringify(result)
  );
  return result.value as unknown as RepositoryBoardSnapshot & {
    projection?: {
      generation: string;
      effectiveAt: number;
      algorithm: string;
      accuracy: InflightAccuracy;
    };
  };
}
