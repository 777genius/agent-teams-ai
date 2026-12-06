import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { unbindGatewayMember } from '../../adapters/gatewayProviderApi';
import { createGatewayBindingDraft } from '../GatewayBindingDraft';
import { type GetTokPickerTarget, useGetTokModelPicker } from '../useGetTokModelPicker';

import type { GatewayMemberBindingDto, GetTokModelOption } from '../../../contracts';

const mocks = vi.hoisted(() => ({
  ensureRecipient: vi.fn(),
  signIn: vi.fn<() => Promise<void>>(),
  cancel: vi.fn<() => Promise<void>>(),
  refresh: vi.fn<() => Promise<void>>(),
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
    refresh: mocks.refresh,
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
let draft: ReturnType<typeof createGatewayBindingDraft>;
const selectRuntime = vi.fn();
let runtimeSelectable: boolean;
let selectionDisabledReason: string | null;
function Harness({ target, selectable }: { target: GetTokPickerTarget; selectable: boolean }) {
  latest = useGetTokModelPicker({
    target,
    onSelectionChange: selectRuntime,
    isRuntimeSelectable: () => selectable,
    selectionDisabledReason,
  });
  return null;
}
async function render() {
  await act(async () => {
    root.render(<Harness target={target} selectable={runtimeSelectable} />);
  });
}
function createTarget(bindings: GatewayMemberBindingDto[]): GetTokPickerTarget {
  draft = createGatewayBindingDraft(unbindGatewayMember, vi.fn());
  draft.observe('alpha', bindings);
  draft.update({ teamName: 'alpha', memberNames: ['team-lead'], mode: 'roster' });
  return {
    memberName: 'team-lead',
    bindings: {
      teamName: 'alpha',
      bindings,
      boundMemberNames: new Set(bindings.map((binding) => binding.memberName)),
      pending: false,
      error: null,
      refresh: vi.fn(async () => undefined),
      onBindingPendingChange: vi.fn(),
      runBinding: vi.fn(draft.runBinding),
      discardBinding: draft.discardBinding,
    },
  };
}
beforeEach(() => {
  vi.clearAllMocks();
  runtimeSelectable = true;
  selectionDisabledReason = null;
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  container = document.createElement('div');
  root = createRoot(container);
  target = createTarget([receipt]);
  mocks.ensureRecipient.mockResolvedValue(receipt);
  mocks.signIn.mockResolvedValue(undefined);
  mocks.cancel.mockResolvedValue(undefined);
  mocks.refresh.mockResolvedValue(undefined);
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
    expect(selectRuntime).not.toHaveBeenCalled();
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
    expect(selectRuntime).toHaveBeenCalledExactlyOnceWith('opencode', 'fixture-model');
  });
  it('does not enroll a managed recipient when the real runtime selection is unavailable', async () => {
    runtimeSelectable = false;
    await render();
    await act(() => latest.choose(model));
    expect(mocks.ensureRecipient).not.toHaveBeenCalled();
    expect(selectRuntime).not.toHaveBeenCalled();
    expect(latest.error).toContain('OpenCode');
  });
  it.each([
    ['ensure', false],
    ['ensure', true],
    ['refresh', false],
    ['refresh', true],
  ] as const)(
    'retires only provisional funding when eligibility changes during %s (saved: %s)',
    async (phase, saved) => {
      target = createTarget(saved ? [receipt] : []);
      let finish!: () => void;
      const pending = new Promise<void>((resolve) => {
        finish = resolve;
      });
      if (phase === 'ensure')
        mocks.ensureRecipient.mockImplementationOnce(async () => {
          await pending;
          return receipt;
        });
      else vi.mocked(target.bindings.refresh).mockImplementationOnce(async () => pending);
      await render();
      let choosing!: Promise<void>;
      await act(() => {
        choosing = latest.choose(model);
      });
      await vi.waitFor(() =>
        expect(
          phase === 'ensure' ? mocks.ensureRecipient : target.bindings.refresh
        ).toHaveBeenCalledOnce()
      );
      runtimeSelectable = false;
      await render();
      await act(async () => {
        finish();
        await choosing;
      });
      expect(selectRuntime).not.toHaveBeenCalled();
      if (saved) expect(unbindGatewayMember).not.toHaveBeenCalled();
      else
        expect(unbindGatewayMember).toHaveBeenCalledExactlyOnceWith({
          teamName: receipt.teamName,
          memberName: receipt.memberName,
          expectedBinding: { gatewayUsageRef: receipt.gatewayUsageRef, boundAt: receipt.boundAt },
        });
      expect(latest.error).toContain('no longer available');
      expect(latest.busy).toBe(false);
    }
  );
  it('preserves a provisional receipt saved before late eligibility loss', async () => {
    target = createTarget([]);
    let finish!: () => void;
    vi.mocked(target.bindings.refresh).mockReturnValueOnce(
      new Promise<void>((resolve) => {
        finish = resolve;
      })
    );
    await render();
    let choosing!: Promise<void>;
    await act(() => {
      choosing = latest.choose(model);
    });
    await vi.waitFor(() => expect(target.bindings.refresh).toHaveBeenCalledOnce());
    draft.markSaved('alpha', ['team-lead']);
    runtimeSelectable = false;
    await render();
    await act(async () => {
      finish();
      await choosing;
    });
    expect(selectRuntime).not.toHaveBeenCalled();
    expect(unbindGatewayMember).not.toHaveBeenCalled();
  });
  it('blocks both funding enrollment and ordinary detach while the participant is locked', async () => {
    selectionDisabledReason = 'The teammate is synced with the lead model.';
    await render();
    const ordinary = vi.fn();
    await act(() => latest.navigate('opencode', ordinary));
    await act(() => latest.choose(model));
    expect(ordinary).not.toHaveBeenCalled();
    expect(selectRuntime).not.toHaveBeenCalled();
    expect(unbindGatewayMember).not.toHaveBeenCalled();
    expect(mocks.ensureRecipient).not.toHaveBeenCalled();
    expect(latest.canChoose).toBe(false);
    expect(latest.error).toBe(selectionDisabledReason);
  });
  it.each(['pending', 'failed'] as const)(
    'blocks committed changes until %s funding authority is refreshed, while allowing inspection',
    async (state) => {
      target.bindings = {
        ...target.bindings,
        bindings: [],
        boundMemberNames: new Set(),
        pending: state === 'pending',
        error: state === 'failed' ? 'Fixture binding read failed' : null,
      };
      await render();
      const inspect = vi.fn();
      await act(() => latest.navigate('codex', inspect, false));
      expect(inspect).toHaveBeenCalledOnce();
      const ordinary = vi.fn();
      await act(() => latest.navigate('opencode', ordinary));
      await act(() => latest.choose(model));
      expect(ordinary).not.toHaveBeenCalled();
      expect(selectRuntime).not.toHaveBeenCalled();
      expect(unbindGatewayMember).not.toHaveBeenCalled();
      expect(mocks.ensureRecipient).not.toHaveBeenCalled();
      await act(() => latest.refresh());
      expect(mocks.refresh).toHaveBeenCalledOnce();
      expect(target.bindings.refresh).toHaveBeenCalledOnce();
      target.bindings = {
        ...target.bindings,
        bindings: [receipt],
        boundMemberNames: new Set(['team-lead']),
        pending: false,
        error: null,
      };
      await render();
      await act(() => latest.navigate('opencode', ordinary));
      expect(unbindGatewayMember).toHaveBeenCalledExactlyOnceWith({
        teamName: 'alpha',
        memberName: 'team-lead',
        expectedBinding: { gatewayUsageRef: receipt.gatewayUsageRef, boundAt: receipt.boundAt },
      });
      expect(target.bindings.refresh).toHaveBeenCalledTimes(2);
      expect(ordinary).toHaveBeenCalledOnce();
    }
  );
  it('does not commit a rejected ordinary transition', async () => {
    vi.mocked(unbindGatewayMember).mockRejectedValueOnce(new Error('fixture conflict'));
    await render();
    const ordinary = vi.fn();
    await act(() => latest.navigate('opencode', ordinary));
    expect(ordinary).not.toHaveBeenCalled();
    expect(latest.managed).toBe(true);
    expect(latest.error).toContain('Retry');
  });
  it.each([false, true])(
    'keeps a rejected participant operation scoped to its original target (changed=%s)',
    async (changed) => {
      let reject!: (error: Error) => void;
      mocks.ensureRecipient.mockReturnValueOnce(
        new Promise<GatewayMemberBindingDto>((_resolve, fail) => {
          reject = fail;
        })
      );
      await render();
      let choosing!: Promise<void>;
      await act(() => {
        choosing = latest.choose(model);
      });
      expect(mocks.ensureRecipient).toHaveBeenCalledWith(
        expect.objectContaining({ teamName: 'alpha', memberName: 'team-lead' })
      );
      if (changed) {
        target = { ...target, memberName: 'bob' };
        await render();
      }
      await act(async () => {
        reject(new Error('Fixture participant setup failed'));
        await choosing;
      });
      expect(selectRuntime).not.toHaveBeenCalled();
      expect(latest.busy).toBe(false);
      if (changed) expect(latest.error).toBeNull();
      else expect(latest.error).toContain('Retry');
    }
  );
});
