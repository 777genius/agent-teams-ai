import Fastify from 'fastify';
import { BrowserWindow } from 'electron';
import { describe, expect, it, vi } from 'vitest';

import {
  PR_MONITOR_CHANNEL,
  PR_MONITOR_CANCEL_BOARD_CHANNEL,
  PR_MONITOR_CONSENT_CHANNEL,
  PR_MONITOR_PRODUCTION_CHANNEL,
  PR_MONITOR_OBSERVE_PROJECTION_CHANNEL,
  PR_MONITOR_ROUTE,
} from '../../../src/features/pr-monitor/contracts';
import { registerPrMonitorHttp } from '../../../src/features/pr-monitor/main/adapters/input/http';
import { registerPrMonitorIpc } from '../../../src/features/pr-monitor/main/adapters/input/ipc';
import { createPrMonitorHttpClient } from '../../../src/features/pr-monitor/renderer/adapters/httpClient';

import type { PrMonitorFeature } from '../../../src/features/pr-monitor/main';
import type { IpcMain } from 'electron';

vi.mock('electron', () => ({ BrowserWindow: { fromWebContents: vi.fn() } }));

const feature = (): PrMonitorFeature => ({
  read: vi.fn<PrMonitorFeature['read']>(async () => ({
    ok: false,
    error: { kind: 'consent_required', message: 'Connect first.', retryAt: null },
  })),
  consent: vi.fn(),
  configureProduction: vi.fn(),
  observeProjection: vi.fn(),
  login: vi.fn(),
  reset: vi.fn(),
  dispose: vi.fn(),
});

describe('private repository transport boundary', () => {
  it('accepts display acknowledgements only from the visible owning native window', async () => {
    const handlers = new Map<string, (...args: unknown[]) => unknown>();
    const ipc = {
      handle: (name: string, handler: (...args: unknown[]) => unknown) =>
        handlers.set(name, handler),
      removeHandler: (name: string) => handlers.delete(name),
    };
    const instance = feature();
    const dispose = registerPrMonitorIpc(
      ipc as unknown as IpcMain,
      instance,
      () => 7,
      (url) => url === 'app://TEST/'
    );
    const frame = { url: 'app://TEST/' };
    const event = { sender: { id: 7, mainFrame: frame }, senderFrame: frame };
    const handler = handlers.get(PR_MONITOR_OBSERVE_PROJECTION_CHANNEL)!;
    const view = { isVisible: vi.fn(() => false), isMinimized: vi.fn(() => false) };
    vi.mocked(BrowserWindow.fromWebContents).mockReturnValue(view as unknown as BrowserWindow);
    try {
      expect(await handler({ ...event, senderFrame: {} }, {})).toMatchObject({
        error: { kind: 'forbidden' },
      });
      expect(await handler(event, {})).toEqual({ ok: true, value: null });
      view.isVisible.mockReturnValue(true);
      view.isMinimized.mockReturnValue(true);
      expect(await handler(event, {})).toEqual({ ok: true, value: null });
      expect(instance.observeProjection).not.toHaveBeenCalled();
      view.isMinimized.mockReturnValue(false);
      const witness = { contextId: 'local', projectId: 'TEST', generation: 'TEST-generation' };
      await handler(event, witness);
      expect(instance.observeProjection).toHaveBeenCalledExactlyOnceWith(witness);
    } finally {
      dispose();
    }
  });
  it('shares the read facade on HTTP while refusing foreign origins and remote clients', async () => {
    const app = Fastify();
    const instance = feature();
    registerPrMonitorHttp(app, instance);
    const body = { operation: 'describe', contextId: 'local', projectId: 'TEST' };
    const local = await app.inject({
      method: 'POST',
      url: PR_MONITOR_ROUTE,
      headers: { host: 'localhost:3456', origin: 'http://localhost:3456' },
      payload: body,
    });
    expect(local.json().error.kind).toBe('consent_required');
    expect(instance.read).toHaveBeenCalledWith(body);
    for (const headers of [
      { host: 'evil.test' },
      { host: 'localhost:3456', origin: 'https://evil.test' },
      { host: 'localhost:3456', 'sec-fetch-site': 'cross-site' },
    ]) {
      expect(
        (await app.inject({ method: 'POST', url: PR_MONITOR_ROUTE, headers, payload: body }))
          .statusCode
      ).toBe(403);
    }
    expect(
      (
        await app.inject({
          method: 'POST',
          url: PR_MONITOR_ROUTE,
          headers: { host: 'localhost:3456' },
          remoteAddress: '203.0.113.1',
          payload: body,
        })
      ).statusCode
    ).toBe(403);
    expect(instance.read).toHaveBeenCalledTimes(1);
    expect(
      (await app.inject({ method: 'POST', url: PR_MONITOR_ROUTE + '/consent', payload: body }))
        .statusCode
    ).toBe(404);
    await app.close();
  });
  it('rejects valid native board reads over HTTP but preserves malformed-request semantics', async () => {
    const app = Fastify();
    const instance = feature();
    registerPrMonitorHttp(app, instance);
    try {
      const scope = { contextId: 'local', projectId: 'TEST' };
      const headers = { host: 'localhost:3456', origin: 'http://localhost:3456' };
      const invalid = await app.inject({
        method: 'POST',
        url: PR_MONITOR_ROUTE,
        headers,
        payload: { ...scope, operation: 'list', page: 0 },
      });
      expect(invalid.json().error.kind).toBe('invalid_request');
      const board = await app.inject({
        method: 'POST',
        url: PR_MONITOR_ROUTE,
        headers,
        payload: { ...scope, operation: 'board', windowStart: '2026-11-28T00:00:00Z' },
      });
      expect(board.statusCode).toBe(403);
      expect(board.json().error.kind).toBe('forbidden');
      expect(instance.read).not.toHaveBeenCalled();
    } finally {
      await app.close();
    }
  });
  it('lets HTTP clients fall back to legacy list without issuing a native board request', async () => {
    const post = vi.fn(async (_url: string, _body: unknown): Promise<never> => {
      throw new Error('Unexpected HTTP request');
    });
    const api = createPrMonitorHttpClient(post);
    expect(
      await api.board({
        contextId: 'local',
        projectId: 'TEST',
        windowStart: '2026-11-28T00:00:00Z',
      })
    ).toMatchObject({ ok: false, error: { kind: 'unsupported' } });
    expect(
      await api.configureProduction({ contextId: 'local', projectId: 'TEST', configuration: null })
    ).toMatchObject({ ok: false, error: { kind: 'unsupported' } });
    expect(
      await api.cancelBoardRead({
        contextId: 'local',
        projectId: 'TEST',
        requestId: 'TEST-operation',
      })
    ).toMatchObject({ ok: false, error: { kind: 'unsupported' } });
    expect(post).not.toHaveBeenCalled();
  });
  it('accepts only the intended Electron top-level frame, and disposes all handlers', async () => {
    const handlers = new Map<string, (...args: unknown[]) => unknown>();
    const ipc = {
      handle: (name: string, handler: (...args: unknown[]) => unknown) =>
        handlers.set(name, handler),
      removeHandler: vi.fn((name: string) => handlers.delete(name)),
    };
    const instance = feature();
    const dispose = registerPrMonitorIpc(
      ipc as unknown as IpcMain,
      instance,
      () => 7,
      (url) => url === 'http://localhost:5173/'
    );
    const frame = { url: 'http://localhost:5173/' };
    const accepted = { sender: { id: 7, mainFrame: frame }, senderFrame: frame };
    await handlers.get(PR_MONITOR_CHANNEL)!(accepted, { operation: 'describe' });
    expect(instance.read).toHaveBeenCalledTimes(1);
    expect(
      await handlers.get(PR_MONITOR_CHANNEL)!({ ...accepted, senderFrame: {} }, {})
    ).toMatchObject({ error: { kind: 'forbidden' } });
    expect(
      await handlers.get(PR_MONITOR_CONSENT_CHANNEL)!(
        { ...accepted, sender: { id: 8, mainFrame: frame } },
        {},
        true
      )
    ).toMatchObject({ error: { kind: 'forbidden' } });
    const foreign = { url: 'https://evil.test/' };
    expect(
      await handlers.get(PR_MONITOR_CONSENT_CHANNEL)!(
        { sender: { id: 7, mainFrame: foreign }, senderFrame: foreign },
        {},
        true
      )
    ).toMatchObject({ error: { kind: 'forbidden' } });
    expect(instance.consent).not.toHaveBeenCalled();
    expect(
      await handlers.get(PR_MONITOR_PRODUCTION_CHANNEL)!({ ...accepted, senderFrame: {} }, {})
    ).toMatchObject({ error: { kind: 'forbidden' } });
    expect(instance.configureProduction).not.toHaveBeenCalled();
    await handlers.get(PR_MONITOR_PRODUCTION_CHANNEL)!(accepted, {
      contextId: 'local',
      projectId: 'TEST',
      configuration: null,
    });
    expect(instance.configureProduction).toHaveBeenCalledTimes(1);
    const operation = {
      operation: 'board',
      contextId: 'local',
      projectId: 'TEST',
      requestId: 'TEST-board',
      windowStart: '2026-11-28T00:00:00Z',
    };
    let sourceSignal: AbortSignal | undefined;
    vi.mocked(instance.read).mockImplementationOnce(async (_request, signal) => {
      sourceSignal = signal;
      return await new Promise<never>(() => undefined);
    });
    const pending = handlers.get(PR_MONITOR_CHANNEL)!(accepted, operation);
    await Promise.resolve();
    expect(sourceSignal?.aborted).toBe(false);
    const cancel = handlers.get(PR_MONITOR_CANCEL_BOARD_CHANNEL)!;
    expect(await cancel({ ...accepted, senderFrame: {} }, operation)).toMatchObject({
      error: { kind: 'forbidden' },
    });
    expect(await cancel(accepted, { ...operation, projectId: 'other' })).toMatchObject({
      ok: true,
    });
    expect(await cancel(accepted, { ...operation, requestId: 'old' })).toMatchObject({ ok: true });
    expect(sourceSignal?.aborted).toBe(false);
    expect(await cancel(accepted, operation)).toMatchObject({ ok: true });
    expect(sourceSignal?.aborted).toBe(true);
    expect(await pending).toMatchObject({ ok: false, error: { kind: 'aborted' } });
    dispose();
    expect(handlers.size).toBe(0);
  });
});
