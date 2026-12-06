import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useGetTokConnection } from '../useGetTokConnection';

import type { GetTokSnapshot } from '../../../contracts';

const mocks = vi.hoisted(() => ({ getSnapshot: vi.fn(), onChanged: vi.fn() }));
vi.mock('@renderer/api', () => ({ api: { gatewayProvider: { nativeGetTok: mocks } } }));
vi.mock('@renderer/store', () => ({
  useStore: (select: (state: { openSettingsTab: () => void }) => unknown) =>
    select({ openSettingsTab: () => undefined }),
}));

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
  current = useGetTokConnection().snapshot;
  return null;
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
  let reject!: (error: Error) => void;
  return {
    promise: new Promise<GetTokSnapshot>((_resolve, fail) => {
      reject = fail;
    }),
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
});
afterEach(async () => {
  await unmount();
  container.remove();
});

describe('shared native GetTok renderer snapshot freshness', () => {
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
      message: 'Could not read GetTok status',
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
    const read = pending();
    mocks.getSnapshot.mockReturnValueOnce(read.promise);
    await mount();
    await unmount();
    await mount();
    await act(async () => read.reject(new Error('unmounted synthetic IPC failure')));
    expect(current).toEqual(healthy());
  });
});
