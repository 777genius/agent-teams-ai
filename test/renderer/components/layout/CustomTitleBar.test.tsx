// @vitest-environment happy-dom
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';

import { afterEach, expect, it, vi } from 'vitest';

import { CustomTitleBar } from '@renderer/components/layout/CustomTitleBar';

vi.mock('@features/localization/renderer', () => ({
  useAppTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock('@renderer/api', () => ({ isElectronMode: () => true }));
vi.mock('@renderer/store', () => ({ useStore: () => false }));
vi.mock('@renderer/components/ui/tooltip', () => ({
  Tooltip: ({ children }: React.PropsWithChildren) => <>{children}</>,
  TooltipContent: ({ children }: React.PropsWithChildren) => <>{children}</>,
  TooltipTrigger: ({ children }: React.PropsWithChildren) => <>{children}</>,
}));

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('handles a window manager timeout, refreshes the state, and allows retry', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.spyOn(window.navigator, 'userAgent', 'get').mockReturnValue('Linux');
  const maximize = vi
    .fn()
    .mockRejectedValueOnce(new Error('Window manager timeout'))
    .mockResolvedValueOnce(undefined);
  const isMaximized = vi
    .fn()
    .mockResolvedValueOnce(false)
    .mockResolvedValueOnce(false)
    .mockResolvedValue(true);
  vi.stubGlobal('electronAPI', {
    windowControls: { maximize, isMaximized, minimize: vi.fn(), close: vi.fn() },
  });
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  try {
    await act(async () => root.render(<CustomTitleBar />));
    await act(async () =>
      container.querySelector<HTMLButtonElement>('[aria-label="window.maximize"]')!.click()
    );
    expect(container.querySelector('[role="alert"]')?.textContent).toContain('actions.retry');
    expect(container.querySelector('[aria-label="window.restore"]')).not.toBeNull();
    const retry = Array.from(container.querySelectorAll('button')).find(
      (button) => button.textContent === 'actions.retry'
    );
    expect(retry).toBeDefined();
    await act(async () => retry!.click());
    expect(maximize).toHaveBeenCalledTimes(1);
    expect(container.querySelector('[role="alert"]')).toBeNull();
    expect(container.querySelector('[aria-label="window.restore"]')).not.toBeNull();
  } finally {
    await act(async () => root.unmount());
    container.remove();
  }
});

it('prevents another maximize request while the first is pending', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.spyOn(window.navigator, 'userAgent', 'get').mockReturnValue('Linux');
  let finish!: () => void;
  const maximize = vi.fn(
    () =>
      new Promise<void>((resolve) => {
        finish = resolve;
      })
  );
  vi.stubGlobal('electronAPI', {
    windowControls: {
      maximize,
      isMaximized: vi.fn().mockResolvedValue(false),
      minimize: vi.fn(),
      close: vi.fn(),
    },
  });
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  try {
    await act(async () => root.render(<CustomTitleBar />));
    const button = container.querySelector<HTMLButtonElement>('[aria-label="window.maximize"]')!;
    await act(async () => {
      button.click();
      button.click();
    });
    expect(maximize).toHaveBeenCalledTimes(1);
    expect(button.disabled).toBe(true);
    await act(async () => finish());
    expect(button.disabled).toBe(false);
  } finally {
    await act(async () => root.unmount());
    container.remove();
  }
});

it('shows a neutral window control error when the initial state is unavailable', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.spyOn(window.navigator, 'userAgent', 'get').mockReturnValue('Linux');
  const maximize = vi.fn().mockRejectedValue(new Error('Window manager timeout'));
  const isMaximized = vi.fn().mockRejectedValueOnce(new Error('State unavailable')).mockResolvedValue(true);
  vi.stubGlobal('electronAPI', {
    windowControls: { maximize, isMaximized, minimize: vi.fn(), close: vi.fn() },
  });
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  try {
    await act(async () => root.render(<CustomTitleBar />));
    const retry = Array.from(container.querySelectorAll('button')).find(
      (button) => button.textContent === 'actions.retry'
    );
    await act(async () => retry!.click());
    expect(maximize).not.toHaveBeenCalled();
    expect(container.querySelector('[role="alert"]')).toBeNull();
    await act(async () =>
      container.querySelector<HTMLButtonElement>('[aria-label="window.restore"]')!.click()
    );
    expect(container.querySelector('[role="alert"]')?.textContent).toContain('window.restore');
    expect(container.querySelector('[role="alert"]')?.textContent).toContain('window.maximize');
    expect(container.querySelector('[aria-label="window.restore"]')).not.toBeNull();
  } finally {
    await act(async () => root.unmount());
    container.remove();
  }
});


it('retries only the state lookup when the window operation succeeded', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.spyOn(window.navigator, 'userAgent', 'get').mockReturnValue('Linux');
  const maximize = vi.fn().mockResolvedValue(undefined);
  const isMaximized = vi.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(false)
    .mockRejectedValueOnce(new Error('State unavailable')).mockResolvedValueOnce(true);
  vi.stubGlobal('electronAPI', {
    windowControls: { maximize, isMaximized, minimize: vi.fn(), close: vi.fn() },
  });
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  try {
    await act(async () => root.render(<CustomTitleBar />));
    await act(async () =>
      container.querySelector<HTMLButtonElement>('[aria-label="window.maximize"]')!.click()
    );
    const retry = Array.from(container.querySelectorAll('button')).find(
      (button) => button.textContent === 'actions.retry'
    );
    expect(retry).toBeDefined();
    await act(async () => retry!.click());
    expect(maximize).toHaveBeenCalledTimes(1);
    expect(container.querySelector('[aria-label="window.restore"]')).not.toBeNull();
    expect(container.querySelector('[role="alert"]')).toBeNull();
  } finally {
    await act(async () => root.unmount());
    container.remove();
  }
});


it('retries the operation when the requested window state was not reached', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.spyOn(window.navigator, 'userAgent', 'get').mockReturnValue('Linux');
  const maximize = vi.fn().mockRejectedValueOnce(new Error('Window manager timeout')).mockResolvedValueOnce(undefined);
  const isMaximized = vi.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(false)
    .mockResolvedValueOnce(false).mockResolvedValueOnce(false).mockResolvedValueOnce(true);
  vi.stubGlobal('electronAPI', {
    windowControls: { maximize, isMaximized, minimize: vi.fn(), close: vi.fn() },
  });
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  try {
    await act(async () => root.render(<CustomTitleBar />));
    await act(async () => container.querySelector<HTMLButtonElement>('[aria-label="window.maximize"]')!.click());
    const retry = Array.from(container.querySelectorAll('button')).find(
      (button) => button.textContent === 'actions.retry'
    );
    expect(retry).toBeDefined();
    await act(async () => retry!.click());
    expect(maximize).toHaveBeenCalledTimes(2);
    expect(container.querySelector('[aria-label="window.restore"]')).not.toBeNull();
    expect(container.querySelector('[role="alert"]')).toBeNull();
  } finally {
    await act(async () => root.unmount());
    container.remove();
  }
});


it('retries the user request when the pre-toggle state lookup fails', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.spyOn(window.navigator, 'userAgent', 'get').mockReturnValue('Linux');
  const maximize = vi.fn().mockResolvedValue(undefined);
  const isMaximized = vi.fn().mockResolvedValueOnce(false)
    .mockRejectedValueOnce(new Error('State unavailable')).mockResolvedValueOnce(false)
    .mockResolvedValueOnce(false).mockResolvedValueOnce(true);
  vi.stubGlobal('electronAPI', {
    windowControls: { maximize, isMaximized, minimize: vi.fn(), close: vi.fn() },
  });
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  try {
    await act(async () => root.render(<CustomTitleBar />));
    await act(async () => container.querySelector<HTMLButtonElement>('[aria-label="window.maximize"]')!.click());
    expect(maximize).not.toHaveBeenCalled();
    const retry = Array.from(container.querySelectorAll('button')).find(
      (button) => button.textContent === 'actions.retry'
    );
    expect(retry).toBeDefined();
    await act(async () => retry!.click());
    expect(maximize).toHaveBeenCalledTimes(1);
    expect(container.querySelector('[aria-label="window.restore"]')).not.toBeNull();
    expect(container.querySelector('[role="alert"]')).toBeNull();
  } finally {
    await act(async () => root.unmount());
    container.remove();
  }
});
