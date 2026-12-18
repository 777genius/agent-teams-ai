import React, { act } from 'react';
import { createRoot } from 'react-dom/client';

import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { create } from 'zustand';

import { hostUnavailableError } from '../../../src/features/agent-backend/contracts/connections';
import { createHostTeamsApi } from '../../../src/features/agent-backend/renderer/createHostTeamsApi';
import {
  HostBackendRetryAction,
  isHostReadUnavailable,
  withoutStoppedHostRuntime,
} from '../../../src/features/agent-backend/renderer/HostBackendRetryAction';

import type { BackendConnectionSnapshot } from '../../../src/features/agent-backend/contracts/connections';
import type {
  AgentBackendApi,
  BackendOperationRequest,
} from '../../../src/features/agent-backend/contracts/operations';
import type { TeamsAPI } from '../../../src/shared/types/api';

vi.mock('@features/localization/renderer', () => ({
  useAppTranslation: () => ({ t: (key: string) => key }),
}));

const teamName = 'host-team:TEST-original';
const stoppedError = hostUnavailableError().message;
const capability = '11111111-1111-4111-8111-111111111111';
const cleanups: (() => void)[] = [];
const navigatorPlatform = Object.getOwnPropertyDescriptor(Navigator.prototype, 'platform');

beforeEach(() => {
  (
    globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
  ).IS_REACT_ACT_ENVIRONMENT = true;
  // The rule is the same on every platform: macOS is the case that used to have no Restart.
  Object.defineProperty(Navigator.prototype, 'platform', {
    configurable: true,
    get: () => 'MacIntel',
  });
});
afterEach(() => {
  for (const action of cleanups.splice(0)) action();
  if (navigatorPlatform) Object.defineProperty(Navigator.prototype, 'platform', navigatorPlatform);
});

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((settle) => {
    resolve = settle;
  });
  return { promise, resolve };
}

async function mount(
  invoke: (request: { operation: string }) => Promise<unknown>,
  onReady: (teamName: string) => Promise<void> = vi.fn(async () => {})
) {
  const useStore = create(() => ({
    activeContextId: 'TEST-context',
    isContextSwitching: false,
    selectedTeamName: teamName,
    selectedTeamData: { teamName },
    selectedTeamError: stoppedError as string | null,
  }));
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  cleanups.push(() => {
    act(() => root.unmount());
    host.remove();
  });
  await act(async () =>
    root.render(
      <HostBackendRetryAction
        teamName={teamName}
        dependencies={
          {
            useStore,
            api: { agentBackend: { invoke } },
            isElectronMode: () => true,
          } as unknown as React.ComponentProps<typeof HostBackendRetryAction>['dependencies']
        }
        onReady={onReady}
      >
        <p>TEST team view</p>
      </HostBackendRetryAction>
    )
  );
  const restart = () => host.querySelector<HTMLButtonElement>('[data-host-action="restart"]');
  return { host, useStore, onReady, restart };
}

it('explains a stopped Host in plain words and restarts it only on an explicit click', async () => {
  const invoke = vi.fn(async (request: { operation: string }) =>
    request.operation === 'host.recovery.capture'
      ? { ok: true, value: { phase: 'captured', capability } }
      : { ok: true, value: { phase: 'ready' } }
  );
  const view = await mount(invoke);
  const alert = view.host.querySelector('[role="alert"][data-host-state="host-unavailable"]');
  expect(alert?.textContent).toContain('detail.hostUnavailable.title');
  expect(alert?.textContent).toContain('detail.hostUnavailable.message');
  // The internal refusal marker is never shown to the user.
  expect(view.host.textContent).not.toContain(stoppedError);
  expect(view.restart()?.textContent).toBe('detail.hostUnavailable.restart');
  expect(invoke).not.toHaveBeenCalled();

  await act(async () => view.restart()?.click());
  expect(invoke.mock.calls.map(([request]) => request.operation)).toEqual([
    'host.recovery.capture',
    'host.recovery.start',
  ]);
  const [[captured], [started]] = invoke.mock.calls as unknown as [
    [{ commandId: string; handle: unknown }],
    [{ commandId: string; payload: unknown }],
  ];
  expect(captured.handle).toEqual({ handleId: 'TEST-original' });
  expect(started.commandId).toBe(captured.commandId);
  expect(started.payload).toEqual({ capability });
  expect(view.onReady).toHaveBeenCalledWith(teamName);
});

it('ignores repeated clicks while one restart is in flight', async () => {
  const capture = deferred<unknown>();
  const invoke = vi.fn((request: { operation: string }) =>
    request.operation === 'host.recovery.capture'
      ? capture.promise
      : Promise.resolve({ ok: true, value: { phase: 'ready' } })
  );
  const view = await mount(invoke);
  await act(async () => view.restart()?.click());
  expect(view.restart()?.disabled).toBe(true);
  await act(async () => view.restart()?.click());
  await act(async () => view.restart()?.dispatchEvent(new MouseEvent('click', { bubbles: true })));
  expect(invoke).toHaveBeenCalledTimes(1);
  await act(async () => capture.resolve({ ok: true, value: { phase: 'ready' } }));
  expect(invoke).toHaveBeenCalledTimes(1);
  expect(view.onReady).toHaveBeenCalledTimes(1);
});

it('shows a plain restart failure only while the Host is still stopped', async () => {
  const invoke = vi.fn(async () => ({ ok: false, code: 'hold', outcome: 'not-dispatched' }));
  const view = await mount(invoke);
  await act(async () => view.restart()?.click());
  // One read decides whether another view already restarted the same Host.
  expect(view.onReady).toHaveBeenCalledTimes(1);
  expect(view.host.textContent).toContain('detail.hostUnavailable.restartFailed');
  expect(view.restart()?.disabled).toBe(false);

  // eslint-disable-next-line prefer-const -- assigned after mount, read by its onReady
  let secondStore: Awaited<ReturnType<typeof mount>>['useStore'] | undefined;
  const recovered = vi.fn(async () => {
    secondStore?.setState({ selectedTeamError: null });
  });
  const second = await mount(invoke, recovered);
  secondStore = second.useStore;
  await act(async () => second.restart()?.click());
  expect(recovered).toHaveBeenCalledTimes(1);
  expect(second.host.textContent).not.toContain('detail.hostUnavailable.restartFailed');
});

it('classifies the stopped Host error on every platform and hides stale Running state', () => {
  expect(isHostReadUnavailable(teamName, stoppedError, true)).toBe(true);
  expect(isHostReadUnavailable(teamName, stoppedError, false)).toBe(false);
  expect(isHostReadUnavailable('legacy-team', stoppedError, true)).toBe(false);
  const data = { teamName, isAlive: true };
  expect(withoutStoppedHostRuntime(data, stoppedError)).toEqual({ teamName });
  expect(withoutStoppedHostRuntime(data, 'Host team read busy')).toBe(data);
});

it('refuses Delete forever before dispatch while the Host is stopped and runs it after a restart', async () => {
  const revision = 'a'.repeat(64);
  const binding: BackendConnectionSnapshot['bindings'][number] = {
    handle: { handleId: 'TEST-original' },
    label: 'TEST team',
    members: [],
    hostState: 'host-unavailable',
  };
  const backend = {
    getConnections: vi.fn(() =>
      Promise.resolve(structuredClone({ state: 'ready' as const, bindings: [binding] }))
    ),
    invoke: vi.fn((request: BackendOperationRequest) =>
      Promise.resolve(
        request.operation === 'team.lifecycle.read'
          ? {
              ok: true,
              value: {
                kind: 'team_lifecycle',
                revision,
                deletedAt: '2026-12-18T00:00:00.000Z',
                cleanupPending: false,
              },
            }
          : {
              ok: true,
              value: {
                kind: 'team_purge',
                commandId: request.commandId,
                transactionId: '70b7498f-f097-428c-ad20-b8d8d6a93510',
                phase: 'deleted',
              },
            }
      )
    ),
  };
  const api = createHostTeamsApi({} as TeamsAPI, backend as unknown as AgentBackendApi);
  await expect(api.permanentlyDeleteTeam(teamName)).rejects.toMatchObject({
    code: 'host-unavailable',
    outcome: 'not-dispatched',
  });
  expect(backend.invoke).not.toHaveBeenCalled();
  // After the explicit restart the owner is available again; the same action now proceeds.
  delete binding.hostState;
  await api.permanentlyDeleteTeam(teamName);
  expect(backend.invoke.mock.calls.map(([request]) => request.operation)).toEqual([
    'team.lifecycle.read',
    'team.lifecycle.purge',
  ]);
});
