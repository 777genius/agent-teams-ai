import { act } from 'react';
import { createRoot } from 'react-dom/client';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { PullRequestsPage } from '../../../src/features/pr-monitor/renderer/ui/PullRequestsPage';

import type { ComponentProps } from 'react';

const installationUrl = 'https://github.com/apps/review-router-ai/installations/new';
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
  return {
    contextId: 'local',
    projectId: 'TEST-project',
    isActive: true,
    repository: {
      repository: { provider: 'github', owner: 'test', repo: 'fixture' },
      connected: false,
      login: { available: true, permissionNotice: 'TEST install then sign in', installationUrl },
    },
    items: [],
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

function installationButton() {
  return [...host.querySelectorAll('button')].find(
    (button) => button.textContent === 'Choose repositories on GitHub'
  );
}

describe('native App repository access action', () => {
  it('opens the installation page only on the user action without starting sign-in or consent', async () => {
    const view = props();
    await act(async () => root.render(<PullRequestsPage {...view} />));
    expect(view.onOpenUrl).not.toHaveBeenCalled();
    const button = installationButton();
    expect(button).toBeDefined();
    await act(async () => button!.click());
    expect(view.onOpenUrl).toHaveBeenCalledExactlyOnceWith(installationUrl);
    expect(view.onSignIn).not.toHaveBeenCalled();
    expect(view.onConnect).not.toHaveBeenCalled();
  });

  it('does not offer the built-in installation for a custom registration without a URL', async () => {
    const initial = props();
    const view: ComponentProps<typeof PullRequestsPage> = {
      ...initial,
      repository: {
        ...initial.repository!,
        login: { available: true, permissionNotice: 'TEST custom registration' },
      },
    };
    await act(async () => root.render(<PullRequestsPage {...view} />));
    expect(installationButton()).toBeUndefined();
  });

  it.each([
    { name: 'HTTP mode', native: false, connected: false },
    { name: 'an already connected repository', native: true, connected: true },
  ])('keeps installation out of $name', async ({ native, connected }) => {
    const initial = props();
    const view: ComponentProps<typeof PullRequestsPage> = {
      ...initial,
      native,
      repository: { ...initial.repository!, connected },
    };
    await act(async () => root.render(<PullRequestsPage {...view} />));
    expect(installationButton()).toBeUndefined();
    expect(view.onOpenUrl).not.toHaveBeenCalled();
  });
});
