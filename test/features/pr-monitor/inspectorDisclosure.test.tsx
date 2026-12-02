import { createContext, runInContext } from 'node:vm';

import { act } from 'react';
import { createRoot } from 'react-dom/client';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ensureInspectorOpen } from '../../../scripts/e2e/pr-monitor/scenario';
import { PullRequestsPage } from '../../../src/features/pr-monitor/renderer/ui/PullRequestsPage';

import { accuracyBoard } from './observedAccuracyFixtures';

import type { FixtureCdp } from '../../../scripts/e2e/pr-monitor/cdp';
import type { PullRequestSnapshot } from '@pr-monitor/core';
import type { ComponentProps } from 'react';

// This host disclosure test keeps the real legacy list/timeline. Original board
// pixels, font/canvas support and interactions belong to the native E10 journey.
vi.mock('@pr-monitor/react/inflight', () => ({
  InflightBoard: () => <div className="inflight-board" data-testid="inflight-board-boundary" />,
}));

const host = document.createElement('div');
let root: ReturnType<typeof createRoot>;

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

function props(): ComponentProps<typeof PullRequestsPage> {
  const board = accuracyBoard();
  return {
    contextId: 'local',
    projectId: 'TEST-project',
    isActive: true,
    repository: { repository: board.repository, connected: true },
    items: board.pullRequests,
    board,
    snapshot: null,
    error: null,
    loading: false,
    loadingDetail: false,
    hasMore: false,
    native: true,
    login: null,
    loginError: null,
    loginBusy: false,
    onSignIn: vi.fn(),
    onSignOut: vi.fn(),
    onCancelLogin: vi.fn(),
    onSelect: vi.fn(),
    onConnect: vi.fn(),
    onDisconnect: vi.fn(),
    onRefresh: vi.fn(async () => undefined),
    onLoadMore: vi.fn(),
    onOpenUrl: vi.fn(),
  };
}

function disclosure() {
  const trigger = [...host.querySelectorAll<HTMLButtonElement>('button[aria-expanded]')].find(
    (button) => button.textContent?.includes('Detailed PR inspector')
  );
  expect(trigger).toBeDefined();
  return trigger!;
}

describe('host detailed PR inspector disclosure', () => {
  it('exposes the legacy list and retains the selected timeline after closing and reopening', async () => {
    const view = props();
    await act(async () => root.render(<PullRequestsPage {...view} />));
    const board = host.querySelector('[data-testid="inflight-board-boundary"]');
    expect(board).not.toBeNull();
    const trigger = disclosure();
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(host.querySelector('section[aria-label="Pull requests"]')).toBeNull();
    const contentId = trigger.getAttribute('aria-controls');
    expect(contentId).toBeTruthy();
    await act(async () => trigger.click());
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
    const pull = view.items[0]!;
    const select = document
      .getElementById(contentId!)
      ?.querySelector<HTMLButtonElement>('button[aria-label^="Open pull request #7:"]');
    expect(select).not.toBeNull();
    await act(async () => select!.click());
    expect(view.onSelect).toHaveBeenCalledExactlyOnceWith(pull);
    const snapshot: PullRequestSnapshot = {
      pullRequest: pull,
      checks: [],
      runs: [],
      reviews: [],
      merge: { mergeable: null, state: 'unknown' },
      coverage: {
        checks: 'complete',
        workflows: 'complete',
        jobs: 'complete',
        reviews: 'complete',
      },
      fetchedAt: view.board!.generatedAt,
      issues: [],
    };
    await act(async () =>
      root.render(<PullRequestsPage {...view} selectedNumber={pull.number} snapshot={snapshot} />)
    );
    expect(host.querySelector('section[aria-label="Timeline for pull request #7"]')).not.toBeNull();
    await act(async () => trigger.click());
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(host.querySelector('section[aria-label="Timeline for pull request #7"]')).toBeNull();
    expect(host.querySelector('[data-testid="inflight-board-boundary"]')).toBe(board);
    await act(async () => trigger.click());
    expect(host.querySelector('section[aria-label="Timeline for pull request #7"]')).not.toBeNull();
    expect(host.querySelector('[data-testid="inflight-board-boundary"]')).toBe(board);
    expect(view.onSelect).toHaveBeenCalledTimes(1);
  });

  it('native entry reopens the actual remounted disclosure after the replacement read completes', async () => {
    const view = props();
    const pull = view.items[0]!;
    const snapshot: PullRequestSnapshot = {
      pullRequest: pull,
      checks: [],
      runs: [],
      reviews: [],
      merge: { mergeable: null, state: 'unknown' },
      coverage: {
        checks: 'complete',
        workflows: 'complete',
        jobs: 'complete',
        reviews: 'complete',
      },
      fetchedAt: view.board!.generatedAt,
      issues: [],
    };
    const selected = { ...view, selectedNumber: pull.number, snapshot };
    const context = createContext({ document });
    const evaluate = (expression: string): Promise<unknown> =>
      Promise.resolve(runInContext(expression, context) as unknown);
    const unexpected = () => {
      throw new Error('Only renderer evaluation and real disclosure clicks are expected');
    };
    const cdp: FixtureCdp = {
      evaluate,
      async waitFor(expression) {
        await vi.waitUntil(async () => Boolean(await evaluate(expression)), { interval: 1 });
      },
      send: unexpected,
      screenshot: unexpected,
      close: unexpected,
      on: unexpected,
    };
    const click = vi.fn(async (expression: string) => {
      const target = await evaluate(expression);
      expect(target).toBeInstanceOf(HTMLButtonElement);
      await act(async () => (target as HTMLButtonElement).click());
    });
    const scenario = { client: () => cdp, click };
    // This DOM test has no layout engine; native visibility/occlusion remains an E2E gate.
    const geometry = vi
      .spyOn(HTMLElement.prototype, 'getBoundingClientRect')
      .mockReturnValue(new DOMRect(0, 0, 1000, 800));
    try {
      await act(async () => root.render(<PullRequestsPage {...selected} />));
      await ensureInspectorOpen(scenario, 'accuracy');
      const previous = disclosure();
      expect(previous.getAttribute('aria-expanded')).toBe('true');
      expect(click).toHaveBeenCalledTimes(1);

      await act(async () => root.render(<PullRequestsPage {...selected} board={null} loading />));
      expect(previous.isConnected).toBe(false);
      await act(async () => root.render(<PullRequestsPage {...selected} loading />));
      expect(disclosure()).not.toBe(previous);
      expect(disclosure().getAttribute('aria-expanded')).toBe('false');
      expect(host.querySelector('section[aria-label="Timeline for pull request #7"]')).toBeNull();

      const reopened = ensureInspectorOpen(scenario, 'accuracy');
      await act(async () => undefined);
      expect(click).toHaveBeenCalledTimes(1);
      await act(async () => root.render(<PullRequestsPage {...selected} />));
      await reopened;
      expect(disclosure().getAttribute('aria-expanded')).toBe('true');
      expect(
        host.querySelector('section[aria-label="Timeline for pull request #7"]')
      ).not.toBeNull();
      expect(click).toHaveBeenCalledTimes(2);
      await ensureInspectorOpen(scenario, 'accuracy');
      expect(click).toHaveBeenCalledTimes(2);
      expect(view.onSelect).not.toHaveBeenCalled();
    } finally {
      geometry.mockRestore();
    }
  });
});
