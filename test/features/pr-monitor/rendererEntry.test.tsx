import { act, lazy, Suspense } from 'react';
import { createRoot } from 'react-dom/client';

import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const tabModuleLoaded = vi.hoisted(() => vi.fn());

vi.mock('../../../src/features/pr-monitor/renderer/PrMonitorAction', () => ({
  PrMonitorAction: ({ projectId }: { projectId: string | null }) => (
    <button data-project={projectId}>Pull Requests</button>
  ),
}));

vi.mock('../../../src/features/pr-monitor/renderer/PrMonitorTab', () => {
  tabModuleLoaded();
  return {
    PrMonitorTab: (props: { projectId: string; contextId?: string; isActive: boolean }) => (
      <div
        data-testid="pr-monitor-tab"
        data-project={props.projectId}
        data-context={props.contextId}
        data-active={String(props.isActive)}
      />
    ),
  };
});

const HostedPrMonitorTab = lazy(() =>
  import('../../../src/features/pr-monitor/renderer').then((module) => ({
    default: module.PrMonitorTab,
  }))
);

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

it('defers the board for team actions and supports the host lazy tab loader', async () => {
  const { PrMonitorAction } = await import('../../../src/features/pr-monitor/renderer');
  expect(tabModuleLoaded).not.toHaveBeenCalled();

  await act(async () => root.render(<PrMonitorAction projectId="TEST-project" />));
  expect(host.querySelector('button')?.dataset.project).toBe('TEST-project');
  expect(tabModuleLoaded).not.toHaveBeenCalled();

  await act(async () => {
    root.render(
      <Suspense fallback={<div>Loading</div>}>
        <HostedPrMonitorTab projectId="TEST-project" contextId="TEST-context" isActive={true} />
      </Suspense>
    );
  });
  const tab = host.querySelector<HTMLElement>('[data-testid="pr-monitor-tab"]');
  expect(tabModuleLoaded).toHaveBeenCalledTimes(1);
  expect(tab?.dataset).toMatchObject({
    project: 'TEST-project',
    context: 'TEST-context',
    active: 'true',
  });
});
