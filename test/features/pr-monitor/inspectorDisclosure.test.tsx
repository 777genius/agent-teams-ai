import { act } from 'react';
import { createRoot } from 'react-dom/client';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { PullRequestsPage } from '../../../src/features/pr-monitor/renderer/ui/PullRequestsPage';

import { accuracyBoard } from './observedAccuracyFixtures';

import type { PullRequestSnapshot } from '@pr-monitor/core';
import type { ComponentProps } from 'react';

// This host disclosure test keeps the real legacy list/timeline. Original board
// pixels, font/canvas support and interactions belong to the native E10 journey.
vi.mock('@pr-monitor/react/inflight', () => ({
  InflightBoard: () => <div data-testid="inflight-board-boundary" />,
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
});
