import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { GetTokSubscriptionStatus } from '../../ui/GetTokSubscriptionStatus';
import { useGetTokConnection } from '../useGetTokConnection';

import type { GetTokSnapshot } from '../../../contracts';

const mocks = vi.hoisted(() => ({
  getSnapshot: vi.fn(),
  onChanged: vi.fn(),
  refresh: vi.fn(),
  disconnect: vi.fn(),
}));
vi.mock('@renderer/api', () => ({ api: { gatewayProvider: { nativeGetTok: mocks } } }));

let root: Root | undefined;
let container: HTMLDivElement;
let current: GetTokSnapshot;
let sequence = 10;
const healthy = (value = sequence): GetTokSnapshot => ({
  sequence: value,
  phase: 'connected',
  accountId: '1',
  status: null,
  models: [],
  stale: false,
  refreshing: false,
  message: null,
});
function Harness() {
  const connection = useGetTokConnection();
  current = connection.snapshot;
  return (
    <GetTokSubscriptionStatus
      snapshot={current}
      onSignIn={connection.signIn}
      onCancel={connection.cancel}
      onDisconnect={connection.disconnect}
      onRefresh={connection.refresh}
      onPortal={connection.openPortal}
    />
  );
}
async function mount() {
  root = createRoot(container);
  await act(async () => root!.render(<Harness />));
}
async function unmount() {
  await act(async () => root?.unmount());
  root = undefined;
}
async function emit(value: GetTokSnapshot) {
  const changed = mocks.onChanged.mock.calls.at(-1)?.[0] as (next: GetTokSnapshot) => void;
  await act(async () => changed(value));
}
function pending() {
  let resolve!: (value: GetTokSnapshot) => void;
  let reject!: (error: Error) => void;
  return {
    promise: new Promise<GetTokSnapshot>((success, fail) => {
      resolve = success;
      reject = fail;
    }),
    resolve: (value: GetTokSnapshot) => resolve(value),
    reject: (error: Error) => reject(error),
  };
}
beforeEach(() => {
  vi.clearAllMocks();
  sequence += 10;
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  container = document.createElement('div');
  mocks.onChanged.mockReturnValue(() => undefined);
  mocks.getSnapshot.mockResolvedValue(healthy());
  mocks.refresh.mockResolvedValue(undefined);
});
afterEach(async () => {
  await unmount();
  container.remove();
});

describe('shared native GetTok renderer snapshot freshness', () => {
  it('offers a manual snapshot retry after the first IPC read fails while still mounted', async () => {
    mocks.getSnapshot.mockRejectedValueOnce(new Error('synthetic first IPC read failure'));
    await mount();
    expect(current).toMatchObject({ phase: 'unavailable', stale: true });
    const refresh = container.querySelector<HTMLButtonElement>(
      '[aria-label="Refresh Agent Teams AI subscription"]'
    );
    expect(refresh).not.toBeNull();
    await act(async () => refresh!.click());
    expect(mocks.refresh).toHaveBeenCalledTimes(1);
    expect(mocks.getSnapshot).toHaveBeenCalledTimes(2);
    expect(current).toEqual(healthy());
  });

  it('marks retained positive-sequence data stale after a current remount read fails, then recovers on a healthy event', async () => {
    await mount();
    expect(current).toEqual(healthy());
    await unmount();
    mocks.getSnapshot.mockRejectedValueOnce(new Error('synthetic IPC failure'));
    await mount();
    expect(current).toMatchObject({
      sequence,
      accountId: '1',
      stale: true,
      message: 'Could not read Agent Teams AI subscription status',
    });
    await emit(healthy(sequence + 1));
    expect(current).toEqual(healthy(sequence + 1));
  });

  it('does not let a failed initial read overwrite a newer healthy event', async () => {
    await mount();
    await unmount();
    const read = pending();
    mocks.getSnapshot.mockReturnValueOnce(read.promise);
    await mount();
    await emit(healthy(sequence + 1));
    await act(async () => read.reject(new Error('late synthetic IPC failure')));
    expect(current).toEqual(healthy(sequence + 1));
  });

  it('ignores failures belonging to a previous subscription lifetime', async () => {
    await mount();
    await unmount();
    const read = pending();
    const successor = pending();
    mocks.getSnapshot.mockReturnValueOnce(read.promise);
    await mount();
    await unmount();
    mocks.getSnapshot.mockReturnValueOnce(successor.promise);
    await mount();
    // Reject the old read while the new subscription is still waiting. A newer
    // publication must not mask a missing subscription-lifetime guard.
    await act(async () => read.reject(new Error('unmounted synthetic IPC failure')));
    expect(current).toEqual(healthy());
    await act(async () => successor.resolve(healthy(sequence + 1)));
    expect(current).toEqual(healthy(sequence + 1));
  });
  it('disconnects the account captured by the current renderer snapshot', async () => {
    await mount();
    const disconnect = Array.from(container.querySelectorAll('button')).find((button) =>
      button.textContent?.includes('Disconnect')
    );
    expect(disconnect).toBeDefined();
    await act(async () => disconnect!.click());
    expect(mocks.disconnect).toHaveBeenCalledExactlyOnceWith('1');
  });
});
