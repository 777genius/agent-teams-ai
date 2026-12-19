import React, { act } from 'react';
import { createRoot } from 'react-dom/client';

import {
  CodexRuntimeUpdateDialog,
  CodexRuntimeUpdateNotice,
  getCodexRuntimeProgressPercent,
} from '@features/codex-runtime-installer/renderer';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { CodexRuntimeStatus } from '@features/codex-runtime-installer/contracts';

const staleStatus: CodexRuntimeStatus = {
  installed: true,
  binaryPath: '/usr/local/bin/codex',
  version: 'codex-cli 0.139.0',
  latestVersion: '0.144.1',
  updateAvailable: true,
  source: 'path',
  state: 'ready',
};

describe('Codex runtime update UI', () => {
  afterEach(() => {
    document.body.innerHTML = '';
  });

  it('reuses the same update action in the notice and dialog', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    const onInstall = vi.fn();

    await act(async () => {
      root.render(
        <>
          <CodexRuntimeUpdateNotice status={staleStatus} onUpdate={onInstall} />
          <CodexRuntimeUpdateDialog
            open
            onOpenChange={() => undefined}
            status={staleStatus}
            loading={false}
            onInstall={onInstall}
          />
        </>
      );
      await Promise.resolve();
    });

    expect(host.querySelector('[data-testid="codex-runtime-update-notice"]')).not.toBeNull();
    const noticeButton = host.querySelector('[data-testid="codex-runtime-update-notice"] button');
    await act(async () => {
      noticeButton?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      await Promise.resolve();
    });
    const dialog = document.body.querySelector('[role="dialog"]');
    expect(dialog?.textContent).toContain('Update available');
    expect(dialog?.textContent).toContain('v0.139.0 → v0.144.1');

    const updateButton = Array.from(dialog?.querySelectorAll('button') ?? []).find((button) =>
      button.textContent?.includes('Update v0.139.0 → v0.144.1')
    );
    await act(async () => {
      updateButton?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      await Promise.resolve();
    });

    expect(onInstall).toHaveBeenCalledTimes(2);
    const pending: CodexRuntimeStatus = {
      ...staleStatus,
      binaryPath: undefined,
      source: 'captured-host',
      sourceRevision: 'a'.repeat(64),
      state: 'installing',
      progress: {
        phase: 'installing',
        percent: 100,
        detail: 'Codex package verified; confirming the runtime selection.',
      },
    };
    const render = async (status: CodexRuntimeStatus, loading = false) =>
      act(async () => {
        root.render(
          <CodexRuntimeUpdateDialog
            open
            onOpenChange={() => undefined}
            status={status}
            loading={loading}
            onInstall={onInstall}
          />
        );
      });
    await render(pending, true);
    expect(document.body.textContent).toContain('confirming the runtime selection');
    expect(document.body.textContent).not.toContain('Update Ready');
    const waitingButton = Array.from(
      document.body.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')
    ).find((button) => button.disabled && button.textContent?.includes('Updating'));
    expect(waitingButton).toBeDefined();
    await act(async () => {
      waitingButton?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(onInstall).toHaveBeenCalledTimes(2);
    await render({
      ...pending,
      state: 'failed',
      error: 'TEST original source publication held',
      progress: { phase: 'failed', detail: 'TEST original source publication held' },
    });
    expect(document.body.textContent).toContain('TEST original source publication held');
    expect(document.body.textContent).not.toContain('Update Ready');
    await render({
      ...pending,
      state: 'ready',
      version: '0.144.1',
      updateAvailable: false,
      sourceRevision: 'b'.repeat(64),
      progress: { phase: 'ready', percent: 100, detail: 'Codex is ready for new launches.' },
    });
    expect(document.body.textContent).toContain('Update Ready');
    expect(document.body.textContent).toContain('Codex is ready for new launches.');
    expect(onInstall).toHaveBeenCalledTimes(2);
    await act(async () => root.unmount());
  });

  it('offers restart instead of retry after package-only staging', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    const onInstall = vi.fn();
    const onRestart = vi.fn();
    try {
      await act(async () => {
        root.render(
          <CodexRuntimeUpdateDialog
            open
            onOpenChange={() => undefined}
            status={{
              ...staleStatus,
              state: 'failed',
              needsRestart: true,
              updateAvailable: false,
              error: 'Restart the app to make Codex available for teams.',
              progress: { phase: 'failed', detail: 'Restart the app to make Codex available for teams.' },
            }}
            loading={false}
            onInstall={onInstall}
            onRestart={onRestart}
          />
        );
      });
      const dialog = document.body.querySelector('[role="dialog"]');
      expect(dialog?.textContent).toContain('Restart app');
      expect(dialog?.textContent).toContain('Restart the app to make Codex available for teams.');
      const action = Array.from(dialog?.querySelectorAll('button') ?? []).find(button =>
        button.textContent?.includes('Restart app')
      );
      await act(async () => {
        action?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      });
      expect(onRestart).toHaveBeenCalledOnce();
      expect(onInstall).not.toHaveBeenCalled();
    } finally {
      await act(async () => root.unmount());
    }
  });

  it('shows determinate download progress', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    const downloadingStatus: CodexRuntimeStatus = {
      ...staleStatus,
      state: 'downloading',
      progress: {
        phase: 'downloading',
        percent: 42,
        downloadedBytes: 42,
        totalBytes: 100,
        detail: 'Downloading Codex 42%',
      },
    };

    await act(async () => {
      root.render(
        <CodexRuntimeUpdateDialog
          open
          onOpenChange={() => undefined}
          status={downloadingStatus}
          loading
          onInstall={() => undefined}
        />
      );
      await Promise.resolve();
    });

    const progress = document.body.querySelector('[role="progressbar"]');
    expect(progress?.getAttribute('aria-valuenow')).toBe('42');
    expect(document.body.textContent).toContain('Downloading Codex 42%');
    await act(async () => root.unmount());
  });

  it('shows a refresh error alongside completed installation without offering another install', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    const onInstall = vi.fn();
    try {
      await act(async () => {
        root.render(
          <CodexRuntimeUpdateDialog
            open
            onOpenChange={() => undefined}
            status={{
              ...staleStatus, updateAvailable: false, state: 'ready',
              progress: { phase: 'ready', percent: 100, detail: 'Codex is ready for new launches.' },
            }}
            loading={false}
            error="TEST original status refresh unavailable"
            onInstall={onInstall}
          />
        );
      });
      const dialog = document.body.querySelector('[role="dialog"]');
      expect(dialog?.textContent).toContain('Update Ready');
      expect(dialog?.textContent).toContain('Codex is ready for new launches.');
      expect(dialog?.textContent).toContain('TEST original status refresh unavailable');
      expect(Array.from(dialog?.querySelectorAll('button') ?? []).some(button =>
        /install|retry|update/i.test(button.textContent ?? '')
      )).toBe(false);
      expect(onInstall).not.toHaveBeenCalled();
    } finally {
      await act(async () => root.unmount());
    }
  });

  it('falls back safely for non-finite progress and missing completion detail', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    expect(
      getCodexRuntimeProgressPercent({
        ...staleStatus,
        state: 'downloading',
        progress: { phase: 'downloading', percent: Number.NaN },
      })
    ).toBe(35);
    expect(
      getCodexRuntimeProgressPercent({
        ...staleStatus,
        state: 'installing',
        progress: { phase: 'installing', percent: Number.POSITIVE_INFINITY },
      })
    ).toBe(90);

    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    await act(async () => {
      root.render(
        <CodexRuntimeUpdateDialog
          open
          onOpenChange={() => undefined}
          status={{
            ...staleStatus,
            updateAvailable: false,
            state: 'ready',
            progress: { phase: 'ready', percent: 100 },
          }}
          loading={false}
          onInstall={() => undefined}
        />
      );
      await Promise.resolve();
    });

    expect(document.body.textContent).toContain('Update ready');
    await act(async () => root.unmount());
  });
});
