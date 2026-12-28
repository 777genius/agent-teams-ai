import React, { act } from 'react';
import { createRoot } from 'react-dom/client';

import { RecentProjectCard } from '@features/recent-projects/renderer/ui/RecentProjectCard';
import { TooltipProvider } from '@renderer/components/ui/tooltip';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { RecentProjectCardModel } from '@features/recent-projects/renderer/view-models/recentProjectsSectionViewModel';

const card: RecentProjectCardModel = {
  id: 'repo:alpha',
  project: {
    id: 'repo:alpha',
    name: 'alpha',
    primaryPath: '/Users/test/alpha',
    associatedPaths: ['/Users/test/alpha'],
    mostRecentActivity: Date.parse('2026-09-01T12:00:00Z'),
    providerIds: [],
    source: 'codex',
    openTarget: { type: 'synthetic-path', path: '/Users/test/alpha' },
  },
  name: 'alpha',
  formattedPath: '~/alpha',
  lastActivityLabel: 'a minute ago',
  providerIds: [],
  tasksLoading: false,
  additionalPathCount: 0,
};

describe('RecentProjectCard', () => {
  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  });

  afterEach(() => {
    document.body.innerHTML = '';
  });

  it('does not render a decorative project icon beside the project title', () => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);

    act(() => {
      root.render(
        <TooltipProvider>
          <RecentProjectCard card={card} onClick={vi.fn()} onOpenPath={vi.fn()} />
        </TooltipProvider>
      );
    });

    const heading = host.querySelector('h3');
    const headerRow = heading?.parentElement?.parentElement?.parentElement;

    expect(heading?.textContent).toBe('alpha');
    expect(headerRow?.querySelector('svg')).toBeNull();
  });

  it('renders as a flat grid cell without its own border or rounded corners', () => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);

    act(() => {
      root.render(
        <TooltipProvider>
          <RecentProjectCard card={card} onClick={vi.fn()} onOpenPath={vi.fn()} />
        </TooltipProvider>
      );
    });

    const projectCell = host.querySelector<HTMLButtonElement>(
      '[data-recent-project-cell="project"]'
    );

    expect(projectCell).not.toBeNull();
    expect(projectCell?.classList.contains('project-row-zebra-card')).toBe(true);
    expect(projectCell?.classList.contains('border')).toBe(false);
    expect([...(projectCell?.classList ?? [])].some((name) => name.startsWith('rounded'))).toBe(
      false
    );
  });

  it('opens the project from path and badge while keeping the folder action separate', async () => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    const onClick = vi.fn();
    const onOpenPath = vi.fn();
    const decorated = {
      ...card,
      pathSummary: { badgeLabel: '2 folders', description: 'Related folders', paths: [] },
    };
    await act(async () =>
      root.render(
        <TooltipProvider>
          <RecentProjectCard card={decorated} onClick={onClick} onOpenPath={onOpenPath} />
        </TooltipProvider>
      )
    );
    const button = (text: string) =>
      [...host.querySelectorAll('button')].find((candidate) => candidate.textContent === text)!;
    await act(async () => button('~/alpha').click());
    await act(async () => button('2 folders').click());
    expect(onClick).toHaveBeenCalledTimes(2);
    expect(onOpenPath).not.toHaveBeenCalled();
    await act(async () => host.querySelector<HTMLButtonElement>('button[aria-label]')!.click());
    expect(onOpenPath).toHaveBeenCalledOnce();
    expect(onClick).toHaveBeenCalledTimes(2);
    await act(async () =>
      root.render(
        <TooltipProvider>
          <RecentProjectCard
            card={{ ...decorated, filesystemState: 'deleted' }}
            onClick={onClick}
            onOpenPath={onOpenPath}
          />
        </TooltipProvider>
      )
    );
    expect([...host.querySelectorAll('button')].every((candidate) => candidate.disabled)).toBe(
      true
    );
    await act(async () => root.unmount());
  });
});
