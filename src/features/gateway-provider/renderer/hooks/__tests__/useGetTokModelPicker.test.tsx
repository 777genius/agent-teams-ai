import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { unbindGatewayMember } from '../../adapters/gatewayProviderApi';
import { type GetTokPickerTarget, useGetTokModelPicker } from '../useGetTokModelPicker';

import type { GatewayMemberBindingDto, GetTokModelOption } from '../../../contracts';

const mocks = vi.hoisted(() => ({
  ensureRecipient: vi.fn(),
  signIn: vi.fn<() => Promise<void>>(),
  cancel: vi.fn<() => Promise<void>>(),
}));
vi.mock('@renderer/api', () => ({ api: { gatewayProvider: { nativeGetTok: mocks } } }));
vi.mock('../../adapters/gatewayProviderApi', () => ({
  unbindGatewayMember: vi.fn(async () => undefined),
}));
vi.mock('../useGetTokConnection', () => ({
  useGetTokConnection: () => ({
    supported: true,
    snapshot: { phase: 'connected' },
    signIn: mocks.signIn,
    cancel: mocks.cancel,
  }),
}));
const receipt: GatewayMemberBindingDto = {
  teamName: 'alpha',
  memberName: 'team-lead',
  profileId: 'profile',
  profileDisplayName: 'GetTok',
  gatewayUsageRef: 'ref-lead',
  boundAt: '2026-12-06T00:00:00Z',
  credentialStatus: 'ready',
  managed: {
    kind: 'gettok',
    accountId: '1',
    grantId: 'grant-1',
    bindingId: 'binding-lead',
    keyId: '100',
    revision: 1,
    runtimeId: 'opencode',
    modelId: 'fixture-model',
  },
};
const model: GetTokModelOption = {
  id: 'fixture-model',
  displayName: 'Fixture model',
  groupId: '1',
  subscriptionId: '10',
  runtimeId: 'opencode',
  available: true,
  reason: null,
};
let root: Root;
let container: HTMLDivElement;
let latest: ReturnType<typeof useGetTokModelPicker>;
let target: GetTokPickerTarget;
const provider = vi.fn();
const selectModel = vi.fn();
function Harness({ target }: { target: GetTokPickerTarget }) {
  latest = useGetTokModelPicker({ target, onProviderChange: provider, onModelChange: selectModel });
  return null;
}
async function render() {
  await act(async () => {
    root.render(<Harness target={target} />);
  });
}
beforeEach(() => {
  vi.clearAllMocks();
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  container = document.createElement('div');
  root = createRoot(container);
  target = {
    memberName: 'team-lead',
    bindings: {
      teamName: 'alpha',
      bindings: [receipt],
      boundMemberNames: new Set(['team-lead']),
      pending: false,
      error: null,
      refresh: vi.fn(async () => undefined),
      onBindingPendingChange: vi.fn(),
      runBinding: vi.fn(async (work) => work()),
    },
  };
  mocks.ensureRecipient.mockResolvedValue(receipt);
  mocks.signIn.mockResolvedValue(undefined);
  mocks.cancel.mockResolvedValue(undefined);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});
describe('GetTok source selection within the existing picker', () => {
  it('cancels a pending sign-in without waiting for the picker operation lock', async () => {
    let finishSignIn!: () => void;
    mocks.signIn.mockReturnValueOnce(
      new Promise<void>((resolve) => {
        finishSignIn = resolve;
      })
    );
    await render();
    let signIn!: Promise<void>;
    await act(() => {
      signIn = latest.signIn();
    });
    expect(latest.busy).toBe(true);
    await act(() => latest.cancel());
    expect(mocks.cancel).toHaveBeenCalledTimes(1);
    await act(async () => {
      finishSignIn();
      await signIn;
    });
    expect(latest.busy).toBe(false);
  });
  it('recovers the saved managed source when reopened without altering runtime identity', async () => {
    await render();
    expect(latest.active).toBe(true);
    expect(latest.managed).toBe(true);
    expect(provider).not.toHaveBeenCalled();
    expect(mocks.ensureRecipient).not.toHaveBeenCalled();
  });
  it('inspection does not remove funding; selecting ordinary OpenCode removes it even when engine is unchanged', async () => {
    await render();
    const inspect = vi.fn();
    await act(() => latest.navigate('codex', inspect, false));
    expect(inspect).toHaveBeenCalledTimes(1);
    expect(unbindGatewayMember).not.toHaveBeenCalled();
    await act(() => latest.navigate('gettok', vi.fn()));
    expect(mocks.ensureRecipient).not.toHaveBeenCalled();
    const selectSameRuntime = vi.fn();
    await act(() => latest.navigate('opencode', selectSameRuntime));
    expect(unbindGatewayMember).toHaveBeenCalledWith({
      teamName: 'alpha',
      memberName: 'team-lead',
      expectedBinding: { gatewayUsageRef: 'ref-lead', boundAt: receipt.boundAt },
    });
    expect(selectSameRuntime).toHaveBeenCalledTimes(1);
    expect(latest.active).toBe(false);
  });
  it('uses the existing draft owner and only sends a model selection, never endpoint or key data', async () => {
    await render();
    await act(() => latest.choose(model));
    expect(target.bindings.runBinding).toHaveBeenCalledTimes(1);
    expect(mocks.ensureRecipient).toHaveBeenCalledWith({
      teamName: 'alpha',
      memberName: 'team-lead',
      modelId: 'fixture-model',
      groupId: '1',
      subscriptionId: '10',
      runtimeId: 'opencode',
    });
    expect(provider).toHaveBeenCalledWith('opencode');
    expect(selectModel).toHaveBeenCalledWith('fixture-model');
  });
  it('does not commit a rejected ordinary transition', async () => {
    vi.mocked(unbindGatewayMember).mockRejectedValueOnce(new Error('fixture conflict'));
    await render();
    const ordinary = vi.fn();
    await act(() => latest.navigate('opencode', ordinary));
    expect(ordinary).not.toHaveBeenCalled();
    expect(latest.managed).toBe(true);
    expect(latest.error).toContain('Retry');
  });
});
