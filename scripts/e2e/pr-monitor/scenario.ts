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

/** Source changes can remount the uncontrolled host disclosure in its closed state. */
export async function ensureInspectorOpen(
  scenario: Pick<NativeScenario, 'client' | 'click'>,
  repository = 'fixture'
): Promise<void> {
  const section = projectSection(repository);
  const trigger = `Array.from((${section})?.querySelectorAll('button[aria-expanded]')??[]).find(e=>e.textContent?.includes('Detailed PR inspector'))`;
  await scenario
    .client()
    .waitFor(
      `Boolean(${boardRoot(repository)}) && (${hostButton('Refresh', repository)})?.disabled===false && Boolean(${trigger})`,
      'current native board and detailed PR inspector disclosure'
    );
  if ((await scenario.client().evaluate(`(${trigger})?.getAttribute('aria-expanded')`)) !== 'true')
    await scenario.click(trigger);
  await scenario
    .client()
    .waitFor(
      `(${trigger})?.getAttribute('aria-expanded')==='true' && Boolean((${section})?.querySelector('section[aria-label="Pull requests"]'))`,
      'detailed PR inspector remains reachable beside the board'
    );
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
