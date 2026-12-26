import { act, startTransition, Suspense, use, useLayoutEffect } from 'react';
import { createRoot, type Root } from 'react-dom/client';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { listGatewayBindings, unbindGatewayMember } from '../../adapters/gatewayProviderApi';
import { createGatewayBindingDraft } from '../GatewayBindingDraft';
import { useGatewayMemberBindings } from '../useGatewayMemberBindings';
import { type GetTokPickerTarget, useGetTokModelPicker } from '../useGetTokModelPicker';

import type {
  GatewayMemberBindingDto,
  GetTokModelOption,
  GetTokSnapshot,
} from '../../../contracts';

const mocks = vi.hoisted(() => ({
  ensureRecipient: vi.fn(),
  signIn: vi.fn<() => Promise<void>>(),
  cancel: vi.fn<() => Promise<void>>(),
  refresh: vi.fn<() => Promise<void>>(),
}));
vi.mock('@renderer/api', () => ({ api: { gatewayProvider: { nativeGetTok: mocks } } }));
vi.mock('../../adapters/gatewayProviderApi', () => ({
  listGatewayBindings: vi.fn(),
  unbindGatewayMember: vi.fn(async () => undefined),
  reconcileGatewayDraftBindings: vi.fn(async () => undefined),
}));
vi.mock('../useGetTokConnection', () => ({
  useGetTokConnection: () => ({
    supported: true,
    snapshot: connectionSnapshot,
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
  managedModelRoute: 'gateway-team-lead-0123456789ab/fixture-model',
  managed: {
    kind: 'gettok',
    accountId: '1',
    grantId: 'grant-1',
    bindingId: 'binding-lead',
    keyId: '100',
    revision: 1,
    runtimeId: 'opencode',
    modelId: 'fixture-model',
    groupId: '1',
    subscriptionId: '10',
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
let providerSelectable: boolean;
let selectionDisabledReason: string | null;
let savedModel: string | undefined;
let connectionSnapshot: GetTokSnapshot;
let ownedBindings: ReturnType<typeof useGatewayMemberBindings>;
function Harness({ target, selectable }: { target: GetTokPickerTarget; selectable: boolean }) {
  latest = useGetTokModelPicker({
    target,
    onSelectionChange: selectRuntime,
    isRuntimeSelectable: () => selectable,
    isProviderSelectable: () => providerSelectable,
    selectionDisabledReason,
    selectedModel: savedModel,
  });
  return null;
}
async function render() {
  await act(async () => {
    root.render(<Harness target={target} selectable={runtimeSelectable} />);
  });
}
function OwnedHarness() {
  ownedBindings = useGatewayMemberBindings('alpha', {
    memberNames: ['team-lead'],
    mode: 'roster',
  });
  latest = useGetTokModelPicker({
    target: { memberName: 'team-lead', bindings: ownedBindings },
    onSelectionChange: selectRuntime,
    isRuntimeSelectable: () => runtimeSelectable,
    selectedModel: savedModel,
  });
  return null;
}
async function renderOwned() {
  await act(async () => root.render(<OwnedHarness />));
}
function createTarget(
  bindings: GatewayMemberBindingDto[],
  teamName = 'alpha',
  memberName = 'team-lead'
): GetTokPickerTarget {
  draft = createGatewayBindingDraft(unbindGatewayMember, vi.fn());
  draft.observe(teamName, bindings);
  draft.update({ teamName, memberNames: [memberName], mode: 'roster' });
  return {
    memberName,
    bindings: {
      teamName,
      bindings,
      boundMemberNames: new Set(bindings.map((binding) => binding.memberName)),
      pending: false,
      error: null,
      refresh: vi.fn<() => Promise<readonly GatewayMemberBindingDto[] | void>>(async () => []),
      onBindingPendingChange: vi.fn(),
      runBinding: vi.fn(draft.runBinding),
      discardBinding: draft.discardBinding,
      markDetached: draft.markDetached,
      unmarkDetached: draft.unmarkDetached,
    },
  };
}
beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(listGatewayBindings).mockReset().mockResolvedValue([]);
  vi.mocked(unbindGatewayMember).mockReset().mockResolvedValue(undefined);
  runtimeSelectable = true;
  providerSelectable = true;
  selectionDisabledReason = null;
  savedModel = undefined;
  connectionSnapshot = {
    sequence: 1,
    phase: 'connected',
    accountId: '1',
    status: null,
    models: [model],
    refreshing: false,
    stale: false,
    message: null,
  };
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
    await act(async () => {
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
    expect(latest.managedGroupId).toBe('1');
    expect(latest.managedSubscriptionId).toBe('10');
    expect(latest.managedModelId).toBe('fixture-model');
    expect(latest.managedGatewayUsageRef).toBe(receipt.gatewayUsageRef);
    expect(latest.managedBoundAt).toBe(receipt.boundAt);
    expect(selectRuntime).not.toHaveBeenCalled();
    expect(mocks.ensureRecipient).not.toHaveBeenCalled();
  });
  it('preserves receipt identity on catalog refresh and exposes a same-pair replacement', async () => {
    await render();
    connectionSnapshot = { ...connectionSnapshot, sequence: 2, models: [{ ...model }] };
    await render();
    expect(latest.managedGatewayUsageRef).toBe(receipt.gatewayUsageRef);
    expect(latest.managedBoundAt).toBe(receipt.boundAt);
    const replaced = {
      ...receipt,
      gatewayUsageRef: 'replacement-source',
      boundAt: '2026-12-06T00:00:01Z',
    };
    target = createTarget([replaced]);
    await render();
    expect(latest.managedGroupId).toBe(receipt.managed?.groupId);
    expect(latest.managedSubscriptionId).toBe(receipt.managed?.subscriptionId);
    expect(latest.managedGatewayUsageRef).toBe(replaced.gatewayUsageRef);
    expect(latest.managedBoundAt).toBe(replaced.boundAt);
    expect(mocks.ensureRecipient).not.toHaveBeenCalled();
    expect(unbindGatewayMember).not.toHaveBeenCalled();
    expect(selectRuntime).not.toHaveBeenCalled();
  });
  it.each([
    ['disconnected', undefined],
    ['connected', 'other-account'],
    ['reauth_required', '1'],
    ['revocation_pending', '1'],
  ] as const)(
    'does not restore a saved route on cold reopen with %s authority (%s)',
    async (phase, accountId) => {
      target = createTarget([{ ...receipt, managedSaved: true }]);
      savedModel = 'ordinary/model';
      connectionSnapshot = { ...connectionSnapshot, phase, accountId };
      await render();
      expect(selectRuntime).not.toHaveBeenCalled();
      expect(unbindGatewayMember).not.toHaveBeenCalled();
      expect(latest.error).toContain('Reconnect');

      connectionSnapshot = { ...connectionSnapshot, phase: 'connected', accountId: '1' };
      await render();
      expect(selectRuntime).toHaveBeenCalledExactlyOnceWith('opencode', receipt.managedModelRoute);
      expect(mocks.ensureRecipient).not.toHaveBeenCalled();
      expect(latest.error).toBeNull();
    }
  );
  it.each([
    ['ensure', 'disconnected', undefined, false, false],
    ['ensure', 'disconnected', undefined, true, false],
    ['ensure', 'connected', 'other-account', false, false],
    ['ensure', 'connected', 'other-account', true, false],
    ['funding', 'disconnected', undefined, false, false],
    ['funding', 'disconnected', undefined, true, false],
    ['funding', 'connected', 'other-account', false, false],
    ['funding', 'connected', 'other-account', true, false],
    ['ensure', 'disconnected', undefined, false, true],
    ['ensure', 'disconnected', undefined, true, true],
    ['ensure', 'connected', 'other-account', false, true],
    ['ensure', 'connected', 'other-account', true, true],
    ['funding', 'disconnected', undefined, false, true],
    ['funding', 'disconnected', undefined, true, true],
    ['funding', 'connected', 'other-account', false, true],
    ['funding', 'connected', 'other-account', true, true],
  ] as const)(
    'refuses a late %s result after authority becomes %s/%s (saved=%s, returns=%s)',
    async (boundary, phase, accountId, saved, returnToOriginal) => {
      target = createTarget([]);
      const accepted = saved ? { ...receipt, managedSaved: true as const } : receipt;
      let finish!: () => void;
      const held = new Promise<void>((resolve) => {
        finish = resolve;
      });
      mocks.ensureRecipient.mockImplementationOnce(async () => {
        if (boundary === 'ensure') await held;
        return accepted;
      });
      vi.mocked(target.bindings.refresh).mockImplementationOnce(async () => {
        if (boundary === 'funding') await held;
        return [accepted];
      });
      await render();
      let choosing!: Promise<void>;
      await act(async () => {
        choosing = latest.choose(model);
      });
      await vi.waitFor(() =>
        expect(
          boundary === 'ensure' ? mocks.ensureRecipient : target.bindings.refresh
        ).toHaveBeenCalledOnce()
      );
      connectionSnapshot = { ...connectionSnapshot, phase, accountId };
      await render();
      if (returnToOriginal) {
        connectionSnapshot = { ...connectionSnapshot, phase: 'connected', accountId: '1' };
        await render();
      }
      await act(async () => {
        finish();
        await choosing;
      });
      expect(selectRuntime).not.toHaveBeenCalled();
      expect(latest.error).toContain('Reconnect');
      if (saved) {
        expect(unbindGatewayMember).not.toHaveBeenCalled();
        target = { ...target, bindings: { ...target.bindings, bindings: [accepted] } };
        savedModel = 'ordinary/model';
        await render();
        connectionSnapshot = { ...connectionSnapshot, phase: 'connected', accountId: '1' };
        await render();
        expect(selectRuntime).not.toHaveBeenCalled();
        selectRuntime.mockImplementationOnce((_provider, selected) => {
          savedModel = selected;
        });
        vi.mocked(target.bindings.refresh).mockResolvedValueOnce([accepted]);
        await act(() => latest.refresh());
        expect(selectRuntime).toHaveBeenCalledExactlyOnceWith(
          'opencode',
          accepted.managedModelRoute
        );
      } else {
        expect(unbindGatewayMember).toHaveBeenCalledExactlyOnceWith({
          teamName: receipt.teamName,
          memberName: receipt.memberName,
          expectedBinding: { gatewayUsageRef: receipt.gatewayUsageRef, boundAt: receipt.boundAt },
          discardDraft: true,
        });
      }
      expect(mocks.ensureRecipient).toHaveBeenCalledOnce();
    }
  );
  it.each([
    ['disconnected', undefined, false, false],
    ['disconnected', undefined, true, false],
    ['connected', 'other-account', false, false],
    ['connected', 'other-account', true, false],
    ['disconnected', undefined, false, true],
    ['disconnected', undefined, true, true],
    ['connected', 'other-account', false, true],
    ['connected', 'other-account', true, true],
  ] as const)(
    'does not replay a pending choice when recovery authority becomes %s/%s (saved=%s, returns=%s)',
    async (phase, accountId, saved, returnToOriginal) => {
      target = createTarget([]);
      const accepted = saved ? { ...receipt, managedSaved: true as const } : receipt;
      mocks.ensureRecipient.mockResolvedValueOnce(accepted);
      vi.mocked(target.bindings.refresh).mockResolvedValueOnce(undefined);
      await render();
      await act(() => latest.choose(model));
      expect(selectRuntime).not.toHaveBeenCalled();
      let finish!: (bindings: readonly GatewayMemberBindingDto[]) => void;
      vi.mocked(target.bindings.refresh).mockReturnValueOnce(
        new Promise((resolve) => {
          finish = resolve;
        })
      );
      let recovering!: Promise<void>;
      await act(async () => {
        recovering = latest.refresh();
      });
      connectionSnapshot = { ...connectionSnapshot, phase, accountId };
      await render();
      if (returnToOriginal) {
        connectionSnapshot = { ...connectionSnapshot, phase: 'connected', accountId: '1' };
        await render();
      }
      await act(async () => {
        finish([accepted]);
        await recovering;
      });
      expect(selectRuntime).not.toHaveBeenCalled();
      expect(latest.error).toContain('Reconnect');
      if (saved) {
        expect(unbindGatewayMember).not.toHaveBeenCalled();
        target = { ...target, bindings: { ...target.bindings, bindings: [accepted] } };
        savedModel = 'ordinary/model';
        await render();
        connectionSnapshot = { ...connectionSnapshot, phase: 'connected', accountId: '1' };
        await render();
        expect(selectRuntime).not.toHaveBeenCalled();
        selectRuntime.mockImplementationOnce((_provider, selected) => {
          savedModel = selected;
        });
        vi.mocked(target.bindings.refresh).mockResolvedValueOnce([accepted]);
        await act(() => latest.refresh());
        expect(selectRuntime).toHaveBeenCalledExactlyOnceWith(
          'opencode',
          accepted.managedModelRoute
        );
      } else {
        expect(unbindGatewayMember).toHaveBeenCalledExactlyOnceWith({
          teamName: receipt.teamName,
          memberName: receipt.memberName,
          expectedBinding: { gatewayUsageRef: receipt.gatewayUsageRef, boundAt: receipt.boundAt },
          discardDraft: true,
        });
      }
      expect(mocks.ensureRecipient).toHaveBeenCalledOnce();
    }
  );
  it('keeps a pending choice eligible through status-only snapshot publications', async () => {
    target = createTarget([]);
    let finish!: (binding: GatewayMemberBindingDto) => void;
    mocks.ensureRecipient.mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      })
    );
    vi.mocked(target.bindings.refresh).mockResolvedValueOnce([receipt]);
    await render();
    let choosing!: Promise<void>;
    await act(async () => {
      choosing = latest.choose(model);
    });
    connectionSnapshot = {
      ...connectionSnapshot,
      sequence: connectionSnapshot.sequence + 1,
      refreshing: true,
      stale: true,
    };
    await render();
    await act(async () => {
      finish(receipt);
      await choosing;
    });
    expect(selectRuntime).toHaveBeenCalledExactlyOnceWith('opencode', receipt.managedModelRoute);
    expect(unbindGatewayMember).not.toHaveBeenCalled();
  });
  it('lets an explicit ordinary choice detach the confirmed saved receipt after GetTok disconnects', async () => {
    target = createTarget([]);
    const accepted = { ...receipt, managedSaved: true as const };
    mocks.ensureRecipient.mockResolvedValueOnce(accepted);
    vi.mocked(target.bindings.refresh).mockResolvedValueOnce(undefined);
    await render();
    await act(() => latest.choose(model));
    connectionSnapshot = { ...connectionSnapshot, phase: 'disconnected', accountId: undefined };
    target = { ...target, bindings: { ...target.bindings, bindings: [accepted] } };
    await render();
    expect(unbindGatewayMember).not.toHaveBeenCalled();
    expect(selectRuntime).not.toHaveBeenCalled();

    const ordinary = vi.fn();
    await act(() => latest.navigate('codex', ordinary, true, 'codex'));
    expect(ordinary).toHaveBeenCalledOnce();
    expect(unbindGatewayMember).toHaveBeenCalledExactlyOnceWith({
      teamName: receipt.teamName,
      memberName: receipt.memberName,
      expectedBinding: { gatewayUsageRef: receipt.gatewayUsageRef, boundAt: receipt.boundAt },
    });
    expect(mocks.ensureRecipient).toHaveBeenCalledOnce();
  });
  it('does not restore a GetTok route that another editor has staged for detach', async () => {
    target = createTarget([{ ...receipt, managedSaved: true, managedDraftChange: 'detach' }]);
    savedModel = 'ordinary-model';
    await render();
    expect(latest.managed).toBe(false);
    expect(selectRuntime).not.toHaveBeenCalled();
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
  it('disarms provisional replacement rollback before refreshing an explicit detach', async () => {
    const order: string[] = [];
    const originalMarkDetached = target.bindings.markDetached!;
    const markDetached = vi.fn((binding: GatewayMemberBindingDto) => {
      order.push('detached');
      originalMarkDetached(binding);
    });
    const refresh = vi.fn(async () => {
      order.push('refresh');
      return [];
    });
    target.bindings.markDetached = markDetached;
    target.bindings.refresh = refresh;
    await render();
    const ordinary = vi.fn();
    await act(() => latest.navigate('opencode', ordinary));
    expect(unbindGatewayMember).toHaveBeenCalledOnce();
    expect(order).toEqual(['detached', 'refresh']);
    expect(markDetached).toHaveBeenCalledExactlyOnceWith(receipt);
    expect(ordinary).toHaveBeenCalledOnce();
  });
  it('does not commit an ordinary model when a newer managed receipt survives the exact unbind', async () => {
    const newer = {
      ...receipt,
      gatewayUsageRef: 'newer-ref',
      boundAt: '2026-12-06T00:00:01Z',
    };
    vi.mocked(target.bindings.refresh).mockResolvedValueOnce([newer]);
    const markDetached = vi.fn(target.bindings.markDetached);
    const unmarkDetached = vi.fn(target.bindings.unmarkDetached);
    target.bindings.markDetached = markDetached;
    target.bindings.unmarkDetached = unmarkDetached;
    await render();
    const selectOrdinary = vi.fn();
    await act(() => latest.navigate('opencode', selectOrdinary));
    expect(unbindGatewayMember).toHaveBeenCalledOnce();
    expect(markDetached).toHaveBeenCalledExactlyOnceWith(receipt);
    expect(unmarkDetached).toHaveBeenCalledExactlyOnceWith(receipt);
    expect(selectOrdinary).not.toHaveBeenCalled();
    expect(latest.error).toContain('Retry');
  });
  it('disarms provisional rollback before reading the explicit detach result', async () => {
    const selected = vi.fn();
    const markDetached = vi.fn(target.bindings.markDetached);
    target.bindings.markDetached = markDetached;
    vi.mocked(target.bindings.refresh).mockImplementationOnce(async () => {
      expect(markDetached).toHaveBeenCalledExactlyOnceWith(receipt);
      return [];
    });
    await render();
    await act(() => latest.navigate('opencode', selected));
    expect(unbindGatewayMember).toHaveBeenCalledOnce();
    expect(markDetached).toHaveBeenCalledExactlyOnceWith(receipt);
    expect(selected).toHaveBeenCalledOnce();
  });
  it('recovers the ordinary choice after detach succeeds but its binding read fails', async () => {
    const selected = vi.fn();
    vi.mocked(target.bindings.refresh)
      .mockRejectedValueOnce(new Error('synthetic post-unbind read error'))
      .mockResolvedValueOnce([]);
    await render();
    await act(() => latest.navigate('opencode', selected));
    expect(unbindGatewayMember).toHaveBeenCalledTimes(1);
    expect(selected).not.toHaveBeenCalled();
    await act(() => latest.refresh());
    expect(target.bindings.refresh).toHaveBeenCalledTimes(2);
    expect(unbindGatewayMember).toHaveBeenCalledTimes(1);
    expect(selected).toHaveBeenCalledOnce();
  });
  it('recovers an ordinary choice when a subsequent GetTok enrollment fails', async () => {
    const selected = vi.fn();
    vi.mocked(target.bindings.refresh)
      .mockRejectedValueOnce(new Error('synthetic post-unbind read error'))
      .mockResolvedValue([]);
    await render();
    await act(() => latest.navigate('opencode', selected));
    expect(selected).not.toHaveBeenCalled();

    target.bindings = { ...target.bindings, bindings: [], boundMemberNames: new Set() };
    await render();
    mocks.ensureRecipient.mockRejectedValueOnce(new Error('synthetic enrollment failure'));
    await act(() => latest.choose(model));
    expect(mocks.ensureRecipient).toHaveBeenCalledOnce();
    expect(selectRuntime).not.toHaveBeenCalled();
    expect(selected).not.toHaveBeenCalled();

    await act(() => latest.refresh());
    expect(selected).toHaveBeenCalledOnce();
    expect(unbindGatewayMember).toHaveBeenCalledOnce();
    expect(selectRuntime).not.toHaveBeenCalled();
  });
  it('keeps a visible retry when the funding recovery read is superseded', async () => {
    const selected = vi.fn();
    vi.mocked(target.bindings.refresh)
      .mockRejectedValueOnce(new Error('synthetic post-unbind read error'))
      .mockResolvedValueOnce(undefined)
      .mockResolvedValueOnce([]);
    await render();
    await act(() => latest.navigate('opencode', selected));
    target.bindings.bindings = [];
    await render();
    await act(() => latest.refresh());
    expect(latest.active).toBe(true);
    expect(latest.error).not.toBeNull();
    expect(selected).not.toHaveBeenCalled();
    await act(() => latest.refresh());
    expect(selected).toHaveBeenCalledOnce();
    expect(unbindGatewayMember).toHaveBeenCalledOnce();
  });
  it('recovers a committed detach when the IPC acknowledgement is lost', async () => {
    const selected = vi.fn();
    vi.mocked(unbindGatewayMember).mockRejectedValueOnce(
      new Error('synthetic lost acknowledgement')
    );
    await render();
    await act(() => latest.navigate('opencode', selected));
    expect(selected).not.toHaveBeenCalled();
    await act(() => latest.refresh());
    expect(unbindGatewayMember).toHaveBeenCalledOnce();
    expect(selected).toHaveBeenCalledOnce();
  });
  it.each([false, true])(
    'keeps an ordinary choice pending across a participant lock (overlapping choice=%s)',
    async (overlappingChoice) => {
      let release!: (bindings: GatewayMemberBindingDto[]) => void;
      vi.mocked(target.bindings.refresh).mockReturnValueOnce(
        new Promise((resolve) => {
          release = resolve;
        })
      );
      const selected = vi.fn();
      const markDetached = vi.fn(target.bindings.markDetached);
      target.bindings.markDetached = markDetached;
      await render();
      let switching!: Promise<void>;
      await act(async () => {
        switching = latest.navigate('opencode', selected);
      });
      await vi.waitFor(() => expect(target.bindings.refresh).toHaveBeenCalledOnce());
      if (overlappingChoice) {
        await act(() => latest.choose(model));
        expect(mocks.ensureRecipient).not.toHaveBeenCalled();
      }
      selectionDisabledReason = 'The teammate is synced with the lead model.';
      await render();
      await act(async () => {
        release([]);
        await switching;
      });
      expect(markDetached).toHaveBeenCalledExactlyOnceWith(receipt);
      expect(selected).not.toHaveBeenCalled();
      expect(latest.error).toBe(selectionDisabledReason);
      selectionDisabledReason = null;
      await render();
      await act(() => latest.refresh());
      expect(selected).toHaveBeenCalledOnce();
      expect(markDetached).toHaveBeenCalledTimes(1);
      expect(unbindGatewayMember).toHaveBeenCalledOnce();
    }
  );
  it('reconciles an ordinary choice before a delayed subscription refresh finishes', async () => {
    const selected = vi.fn();
    vi.mocked(target.bindings.refresh).mockRejectedValueOnce(new Error('synthetic read failure'));
    await render();
    await act(() => latest.navigate('opencode', selected));
    let release!: () => void;
    mocks.refresh.mockReturnValueOnce(
      new Promise<void>((resolve) => {
        release = resolve;
      })
    );
    let refreshing!: Promise<void>;
    await act(async () => {
      refreshing = latest.refresh();
    });
    expect(selected).toHaveBeenCalledOnce();
    expect(latest.busy).toBe(true);
    await act(async () => {
      release();
      await refreshing;
    });
    expect(selected).toHaveBeenCalledOnce();
    expect(latest.busy).toBe(false);
  });
  it.each(['gettok', 'codex'] as const)(
    'preserves a committed detach across read-only %s inspection and reconciles its draft receipt',
    async (provider) => {
      const selected = vi.fn();
      const markDetached = vi.fn(target.bindings.markDetached);
      target.bindings.markDetached = markDetached;
      vi.mocked(target.bindings.refresh)
        .mockRejectedValueOnce(new Error('synthetic post-detach read failure'))
        .mockResolvedValueOnce([]);
      await render();
      await act(() => latest.navigate('opencode', selected));
      expect(selected).not.toHaveBeenCalled();
      expect(markDetached).toHaveBeenCalledExactlyOnceWith(receipt);
      await act(() => latest.navigate(provider, vi.fn(), false));
      expect(unbindGatewayMember).toHaveBeenCalledOnce();
      expect(selected).not.toHaveBeenCalled();
      await act(() => latest.refresh());
      expect(unbindGatewayMember).toHaveBeenCalledOnce();
      expect(markDetached).toHaveBeenCalledOnce();
      expect(selected).toHaveBeenCalledOnce();
    }
  );
  it('does not replay an old recovered choice after a newer ordinary model wins', async () => {
    const oldModel = vi.fn();
    const markDetached = vi.fn();
    target.bindings.markDetached = markDetached;
    vi.mocked(target.bindings.refresh)
      .mockRejectedValueOnce(new Error('synthetic post-detach read failure'))
      .mockResolvedValue([]);
    await render();
    await act(() => latest.navigate('opencode', oldModel));
    expect(oldModel).not.toHaveBeenCalled();
    target.bindings = { ...target.bindings, bindings: [], boundMemberNames: new Set() };
    await render();
    const newModel = vi.fn();
    await act(() => latest.navigate('codex', newModel));
    expect(markDetached).toHaveBeenCalledExactlyOnceWith(receipt);
    expect(newModel).toHaveBeenCalledOnce();
    await act(() => latest.refresh());
    expect(oldModel).not.toHaveBeenCalled();
    expect(newModel).toHaveBeenCalledOnce();
  });
  it.each(['anthropic', 'codex'] as const)(
    'inspects %s without funding side effects and detaches only on explicit activation',
    async (provider) => {
      await render();
      const inspect = vi.fn();
      await act(() => latest.navigate(provider, inspect, false));
      expect(inspect).toHaveBeenCalledOnce();
      expect(unbindGatewayMember).not.toHaveBeenCalled();
      const activate = vi.fn();
      await act(() => latest.navigate(provider, activate));
      expect(unbindGatewayMember).toHaveBeenCalledExactlyOnceWith({
        teamName: receipt.teamName,
        memberName: receipt.memberName,
        expectedBinding: { gatewayUsageRef: receipt.gatewayUsageRef, boundAt: receipt.boundAt },
      });
      expect(target.bindings.refresh).toHaveBeenCalledOnce();
      expect(activate).toHaveBeenCalledOnce();
      expect(mocks.ensureRecipient).not.toHaveBeenCalled();
    }
  );

  it('uses the existing draft owner and only sends a model selection, never endpoint or key data', async () => {
    vi.mocked(target.bindings.refresh).mockResolvedValueOnce([receipt]);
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
    expect(selectRuntime).toHaveBeenCalledExactlyOnceWith('opencode', receipt.managedModelRoute);
  });
  it('does not apply a managed selection when an authoritative read reports a superseding receipt', async () => {
    const newer = {
      ...receipt,
      gatewayUsageRef: 'newer-ref',
      boundAt: '2026-12-06T00:00:01Z',
    };
    vi.mocked(target.bindings.refresh).mockResolvedValueOnce([newer]);
    await render();
    await act(() => latest.choose(model));
    expect(selectRuntime).not.toHaveBeenCalled();
    expect(unbindGatewayMember).not.toHaveBeenCalled();
    expect(latest.error).toContain('Retry');
  });
  it('recovers the managed selection when subscription refresh fails independently', async () => {
    vi.mocked(target.bindings.refresh)
      .mockResolvedValueOnce(undefined)
      .mockResolvedValueOnce([receipt]);
    mocks.refresh.mockRejectedValueOnce(new Error('synthetic subscription refresh failure'));
    await render();
    await act(() => latest.choose(model));
    expect(selectRuntime).not.toHaveBeenCalled();
    await act(() => latest.refresh());
    expect(mocks.ensureRecipient).toHaveBeenCalledOnce();
    expect(selectRuntime).toHaveBeenCalledExactlyOnceWith('opencode', receipt.managedModelRoute);
    expect(latest.error).toContain('subscription status');
  });
  it('recovers the ordinary choice when subscription refresh fails independently', async () => {
    const selected = vi.fn();
    vi.mocked(target.bindings.refresh)
      .mockRejectedValueOnce(new Error('synthetic post-detach read failure'))
      .mockResolvedValueOnce([]);
    mocks.refresh.mockRejectedValueOnce(new Error('synthetic subscription refresh failure'));
    await render();
    await act(() => latest.navigate('opencode', selected));
    expect(selected).not.toHaveBeenCalled();
    await act(() => latest.refresh());
    expect(unbindGatewayMember).toHaveBeenCalledOnce();
    expect(selected).toHaveBeenCalledOnce();
    expect(latest.error).toContain('subscription status');
  });
  it('recovers after a superseded binding read without repeating enrollment', async () => {
    vi.mocked(target.bindings.refresh)
      .mockResolvedValueOnce(undefined)
      .mockResolvedValueOnce([receipt]);
    await render();
    await act(() => latest.choose(model));
    expect(selectRuntime).not.toHaveBeenCalled();
    await act(() => latest.refresh());
    expect(mocks.ensureRecipient).toHaveBeenCalledOnce();
    expect(selectRuntime).toHaveBeenCalledExactlyOnceWith('opencode', receipt.managedModelRoute);
  });
  it('retains Main-confirmed saved funding even without a prior binding and preserves the lock reason', async () => {
    target = createTarget([]);
    const committed = { ...receipt, managedSaved: true as const };
    mocks.ensureRecipient.mockResolvedValueOnce(committed);
    let release!: () => void;
    vi.mocked(target.bindings.refresh).mockReturnValueOnce(
      new Promise<void>((resolve) => {
        release = resolve;
      })
    );
    await render();
    let pending!: Promise<void>;
    await act(async () => {
      pending = latest.choose(model);
    });
    await vi.waitFor(() => expect(target.bindings.refresh).toHaveBeenCalledOnce());
    selectionDisabledReason = 'The teammate is synced with the lead model.';
    await render();
    await act(async () => {
      release();
      await pending;
    });
    expect(latest.error).toBe(selectionDisabledReason);
    expect(selectRuntime).not.toHaveBeenCalled();
    expect(unbindGatewayMember).not.toHaveBeenCalled();
    selectionDisabledReason = null;
    await render();
    vi.mocked(target.bindings.refresh).mockResolvedValueOnce([committed]);
    await act(() => latest.refresh());
    expect(selectRuntime).toHaveBeenCalledExactlyOnceWith('opencode', receipt.managedModelRoute);
  });
  it('recovers the exact GetTok model after its accepted binding read fails', async () => {
    target = createTarget([]);
    vi.mocked(target.bindings.refresh)
      .mockRejectedValueOnce(new Error('synthetic post-bind read failure'))
      .mockResolvedValueOnce([receipt]);
    await render();
    await act(() => latest.choose(model));
    expect(mocks.ensureRecipient).toHaveBeenCalledTimes(1);
    expect(selectRuntime).not.toHaveBeenCalled();
    await act(() => latest.refresh());
    expect(mocks.ensureRecipient).toHaveBeenCalledTimes(1);
    expect(selectRuntime).toHaveBeenCalledExactlyOnceWith('opencode', receipt.managedModelRoute);
  });
  it.each([false, true])(
    'retires only an unapplied provisional receipt after failed read and picker close (saved=%s)',
    async (saved) => {
      target = createTarget([]);
      const accepted = saved ? { ...receipt, managedSaved: true as const } : receipt;
      mocks.ensureRecipient.mockResolvedValueOnce(accepted);
      vi.mocked(target.bindings.refresh).mockRejectedValueOnce(new Error('synthetic read failure'));
      await render();
      await act(() => latest.choose(model));
      expect(selectRuntime).not.toHaveBeenCalled();
      await act(() => latest.choose(model));
      expect(mocks.ensureRecipient).toHaveBeenCalledOnce();
      await act(async () => root.render(null));
      if (saved) expect(unbindGatewayMember).not.toHaveBeenCalled();
      else
        expect(unbindGatewayMember).toHaveBeenCalledExactlyOnceWith({
          teamName: receipt.teamName,
          memberName: receipt.memberName,
          expectedBinding: { gatewayUsageRef: receipt.gatewayUsageRef, boundAt: receipt.boundAt },
          discardDraft: true,
        });
    }
  );
  it.each([false, true])(
    'disarms the exact pending receipt after shared binding recovery (route already selected=%s)',
    async (alreadySelected) => {
      target = createTarget([]);
      savedModel = alreadySelected ? receipt.managedModelRoute : 'ordinary/model';
      vi.mocked(target.bindings.refresh).mockRejectedValueOnce(new Error('synthetic read failure'));
      await render();
      await act(() => latest.choose(model));
      expect(selectRuntime).not.toHaveBeenCalled();

      target = {
        ...target,
        bindings: {
          ...target.bindings,
          bindings: [receipt],
          boundMemberNames: new Set([receipt.memberName]),
        },
      };
      await render();
      if (alreadySelected) expect(selectRuntime).not.toHaveBeenCalled();
      else
        expect(selectRuntime).toHaveBeenCalledExactlyOnceWith(
          'opencode',
          receipt.managedModelRoute
        );
      await act(async () => root.render(null));
      expect(unbindGatewayMember).not.toHaveBeenCalled();
      expect(mocks.ensureRecipient).toHaveBeenCalledOnce();
    }
  );

  it('holds ordinary selection while an accepted managed model awaits recovery', async () => {
    target = createTarget([]);
    vi.mocked(target.bindings.refresh)
      .mockRejectedValueOnce(new Error('synthetic failed post-bind read'))
      .mockResolvedValueOnce([receipt]);
    await render();
    await act(() => latest.choose(model));
    expect(selectRuntime).not.toHaveBeenCalled();
    const ordinary = vi.fn();
    await act(() => latest.navigate('codex', ordinary));
    expect(ordinary).not.toHaveBeenCalled();
    expect(unbindGatewayMember).not.toHaveBeenCalled();
    expect(latest.error).toContain('Refresh');
    await act(() => latest.refresh());
    expect(selectRuntime).toHaveBeenCalledExactlyOnceWith('opencode', receipt.managedModelRoute);
  });
  it('keeps an ordinary draft selection until Main rolls back its exact staged detach', async () => {
    const saved = { ...receipt, managedSaved: true as const };
    let currentBindings: GatewayMemberBindingDto[] = [saved];
    vi.mocked(listGatewayBindings).mockImplementation(async () => currentBindings);
    vi.mocked(unbindGatewayMember).mockImplementation(async (request) => {
      currentBindings = request.discardDraft ? [saved] : [];
    });
    savedModel = saved.managedModelRoute;
    await renderOwned();
    await act(() =>
      latest.navigate('opencode', () => {
        savedModel = 'ordinary/model';
      })
    );
    await renderOwned();
    expect(selectRuntime).not.toHaveBeenCalled();
    expect(unbindGatewayMember).toHaveBeenCalledExactlyOnceWith({
      teamName: saved.teamName,
      memberName: saved.memberName,
      expectedBinding: { gatewayUsageRef: saved.gatewayUsageRef, boundAt: saved.boundAt },
    });
    expect(ownedBindings.isDetachStaged?.(saved)).toBe(true);

    await act(async () => {
      await ownedBindings.discardBinding?.(saved);
      await ownedBindings.refresh();
    });
    expect(selectRuntime).toHaveBeenCalledExactlyOnceWith('opencode', saved.managedModelRoute);
    expect(unbindGatewayMember).toHaveBeenLastCalledWith({
      teamName: saved.teamName,
      memberName: saved.memberName,
      expectedBinding: { gatewayUsageRef: saved.gatewayUsageRef, boundAt: saved.boundAt },
      discardDraft: true,
    });
  });
  it('retains a staged detach when reselecting the same GetTok model fails', async () => {
    const saved = { ...receipt, managedSaved: true as const };
    let currentBindings: GatewayMemberBindingDto[] = [saved];
    vi.mocked(listGatewayBindings).mockImplementation(async () => currentBindings);
    vi.mocked(unbindGatewayMember).mockImplementation(async () => {
      currentBindings = [];
    });
    savedModel = saved.managedModelRoute;
    await renderOwned();
    await act(() =>
      latest.navigate('opencode', () => {
        savedModel = 'ordinary/model';
      })
    );
    await renderOwned();
    expect(ownedBindings.isDetachStaged?.(saved)).toBe(true);

    mocks.ensureRecipient.mockRejectedValueOnce(new Error('TEST enrollment failed'));
    await act(() => latest.choose(model));
    expect(ownedBindings.isDetachStaged?.(saved)).toBe(true);
    expect(selectRuntime).not.toHaveBeenCalled();
    expect(unbindGatewayMember).toHaveBeenCalledOnce();

    mocks.ensureRecipient.mockImplementationOnce(async () => {
      currentBindings = [saved];
      return saved;
    });
    await act(() => latest.choose(model));
    expect(ownedBindings.isDetachStaged?.(saved)).toBe(false);
    expect(selectRuntime).toHaveBeenCalledWith('opencode', saved.managedModelRoute);
    expect(unbindGatewayMember).toHaveBeenCalledOnce();
  });

  it('reconciles the authored model from Main after a cold managed replacement reopen', async () => {
    savedModel = 'gateway-old/first-model';
    const replaced: GatewayMemberBindingDto = {
      ...receipt,
      gatewayUsageRef: 'replaced-usage-ref',
      managedModelRoute: 'gateway-new/second-model',
      boundAt: '2026-12-06T00:00:01Z',
      managed: { ...receipt.managed!, bindingId: 'second-binding', modelId: 'second-model' },
    };
    target = createTarget([replaced]);
    await render();
    expect(selectRuntime).toHaveBeenCalledExactlyOnceWith('opencode', replaced.managedModelRoute);
    expect(mocks.ensureRecipient).not.toHaveBeenCalled();
    expect(unbindGatewayMember).not.toHaveBeenCalled();
  });

  it('ignores eligibility changes from an abandoned concurrent render', async () => {
    target = createTarget([]);
    const blocked = new Promise<never>(() => undefined);
    const attempted = vi.fn();
    function ConcurrentHarness({ disabled }: { disabled: boolean }) {
      const picker = useGetTokModelPicker({
        target,
        onSelectionChange: selectRuntime,
        isRuntimeSelectable: () => !disabled,
        selectionDisabledReason: disabled ? 'Uncommitted disabled state' : null,
      });
      useLayoutEffect(() => {
        latest = picker;
      }, [picker]);
      if (disabled) {
        attempted();
        use(blocked);
      }
      return null;
    }
    const tree = (disabled: boolean) => (
      <Suspense fallback={null}>
        <ConcurrentHarness disabled={disabled} />
      </Suspense>
    );
    let finish!: (value: GatewayMemberBindingDto) => void;
    mocks.ensureRecipient.mockReturnValueOnce(
      new Promise<GatewayMemberBindingDto>((resolve) => {
        finish = resolve;
      })
    );
    vi.mocked(target.bindings.refresh).mockResolvedValue([receipt]);
    await act(async () => root.render(tree(false)));
    let choosing!: Promise<void>;
    await act(async () => {
      choosing = latest.choose(model);
    });
    await vi.waitFor(() => expect(mocks.ensureRecipient).toHaveBeenCalledOnce());
    await act(async () => {
      startTransition(() => root.render(tree(true)));
    });
    expect(attempted).toHaveBeenCalled();
    await act(async () => {
      finish(receipt);
      await choosing;
    });
    expect(selectRuntime).toHaveBeenCalledExactlyOnceWith('opencode', receipt.managedModelRoute);
    expect(unbindGatewayMember).not.toHaveBeenCalled();
  });

  it('does not apply a managed choice after the same participant leaves and re-enters its editing epoch', async () => {
    target = createTarget([]);
    let finish!: () => void;
    mocks.ensureRecipient.mockImplementationOnce(
      async () =>
        await new Promise<GatewayMemberBindingDto>((resolve) => {
          finish = () => resolve(receipt);
        })
    );
    await render();
    let choosing!: Promise<void>;
    await act(async () => {
      choosing = latest.choose(model);
    });
    await vi.waitFor(() => expect(mocks.ensureRecipient).toHaveBeenCalledOnce());

    target = createTarget([], 'beta');
    await render();
    target = createTarget([]);
    await render();

    await act(async () => {
      finish();
      await choosing;
    });
    expect(selectRuntime).not.toHaveBeenCalled();
    expect(unbindGatewayMember).toHaveBeenCalledExactlyOnceWith({
      teamName: receipt.teamName,
      memberName: receipt.memberName,
      expectedBinding: { gatewayUsageRef: receipt.gatewayUsageRef, boundAt: receipt.boundAt },
      discardDraft: true,
    });
  });

  it('preserves Main-confirmed saved funding when a managed choice crosses participant epochs', async () => {
    target = createTarget([]);
    const committed = { ...receipt, managedSaved: true as const };
    mocks.ensureRecipient.mockResolvedValueOnce(committed);
    let finish!: (bindings: readonly GatewayMemberBindingDto[]) => void;
    vi.mocked(target.bindings.refresh).mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      })
    );
    await render();
    let choosing!: Promise<void>;
    await act(async () => {
      choosing = latest.choose(model);
    });
    await vi.waitFor(() => expect(target.bindings.refresh).toHaveBeenCalledOnce());
    target = createTarget([], 'beta');
    await render();
    target = createTarget([]);
    await render();
    await act(async () => {
      finish([committed]);
      await choosing;
    });
    expect(selectRuntime).not.toHaveBeenCalled();
    expect(unbindGatewayMember).not.toHaveBeenCalled();
  });

  it('does not detach managed funding when the destination provider is already unavailable', async () => {
    const selected = vi.fn();
    providerSelectable = false;
    await render();
    await act(() => latest.navigate('codex', selected, true, 'codex'));
    expect(unbindGatewayMember).not.toHaveBeenCalled();
    expect(selected).not.toHaveBeenCalled();
    expect(latest.error).toContain('provider is no longer available');
    // Inspecting a destination is not consent to detach.
    await act(() => latest.navigate('codex', selected, false, 'codex'));
    expect(selected).toHaveBeenCalledOnce();
    expect(unbindGatewayMember).not.toHaveBeenCalled();
  });

  it('keeps an ordinary choice pending when its destination provider becomes unavailable after detach', async () => {
    const selected = vi.fn();
    let finish!: (bindings: readonly GatewayMemberBindingDto[]) => void;
    vi.mocked(target.bindings.refresh).mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      })
    );
    await render();
    let switching!: Promise<void>;
    await act(async () => {
      switching = latest.navigate('codex', selected, true, 'codex');
    });
    await vi.waitFor(() => expect(target.bindings.refresh).toHaveBeenCalledOnce());
    providerSelectable = false;
    await render();
    await act(async () => {
      finish([]);
      await switching;
    });
    expect(selected).not.toHaveBeenCalled();
    expect(unbindGatewayMember).toHaveBeenCalledOnce();
    await act(() => latest.refresh());
    expect(selected).not.toHaveBeenCalled();
    providerSelectable = true;
    await render();
    await act(() => latest.refresh());
    expect(selected).toHaveBeenCalledOnce();
    expect(unbindGatewayMember).toHaveBeenCalledOnce();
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
      const selectedReceipt = saved ? { ...receipt, managedSaved: true as const } : receipt;
      target = createTarget(saved ? [selectedReceipt] : []);
      mocks.ensureRecipient.mockResolvedValue(selectedReceipt);
      let finish!: () => void;
      const pending = new Promise<void>((resolve) => {
        finish = resolve;
      });
      if (phase === 'ensure')
        mocks.ensureRecipient.mockImplementationOnce(async () => {
          await pending;
          return selectedReceipt;
        });
      else vi.mocked(target.bindings.refresh).mockImplementationOnce(async () => pending);
      await render();
      let choosing!: Promise<void>;
      await act(async () => {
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
          discardDraft: true,
        });
      expect(latest.error).toContain(saved ? 'Restore OpenCode readiness' : 'no longer available');
      expect(latest.busy).toBe(false);
    }
  );
  it('discards a provisional recipient after the picker unmounts before committing its model', async () => {
    target = createTarget([]);
    let release!: () => void;
    mocks.ensureRecipient.mockImplementationOnce(async () => {
      await new Promise<void>((resolve) => {
        release = resolve;
      });
      return receipt;
    });
    await render();
    let choosing!: Promise<void>;
    await act(async () => {
      choosing = latest.choose(model);
    });
    await vi.waitFor(() => expect(mocks.ensureRecipient).toHaveBeenCalledOnce());
    await act(async () => root.render(null));
    await act(async () => {
      release();
      await choosing;
    });
    expect(selectRuntime).not.toHaveBeenCalled();
    expect(unbindGatewayMember).toHaveBeenCalledExactlyOnceWith({
      teamName: receipt.teamName,
      memberName: receipt.memberName,
      expectedBinding: { gatewayUsageRef: receipt.gatewayUsageRef, boundAt: receipt.boundAt },
      discardDraft: true,
    });
  });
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
    await act(async () => {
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
  it.each(['replacement', 'ordinary-detach'] as const)(
    'retires the new source of a saved participant after %s loses eligibility',
    async (transition) => {
      await render();
      if (transition === 'ordinary-detach') {
        const ordinary = vi.fn();
        await act(() => latest.navigate('opencode', ordinary));
        expect(ordinary).toHaveBeenCalledOnce();
        target.bindings = { ...target.bindings, bindings: [], boundMemberNames: new Set() };
        draft.observe('alpha', []);
        await render();
      }
      const nextModel = transition === 'replacement' ? 'replacement-model' : model.id;
      const nextReceipt: GatewayMemberBindingDto = {
        ...receipt,
        gatewayUsageRef: 'new-source-after-' + transition,
        boundAt: '2026-12-06T00:00:01Z',
        ...(transition === 'replacement' ? { managedSaved: true as const } : {}),
        managed: {
          ...receipt.managed!,
          bindingId: 'new-binding-after-' + transition,
          keyId: '101',
          modelId: nextModel,
        },
      };
      let finish!: () => void;
      mocks.ensureRecipient.mockImplementationOnce(async () => {
        await new Promise<void>((resolve) => {
          finish = resolve;
        });
        return nextReceipt;
      });
      let choosing!: Promise<void>;
      await act(async () => {
        choosing = latest.choose({ ...model, id: nextModel });
      });
      await vi.waitFor(() => expect(mocks.ensureRecipient).toHaveBeenCalledOnce());
      runtimeSelectable = false;
      await render();
      await act(async () => {
        finish();
        await choosing;
      });
      expect(selectRuntime).not.toHaveBeenCalled();
      if (transition === 'replacement') {
        expect(unbindGatewayMember).not.toHaveBeenCalled();
        expect(latest.error).toContain('funding changed');
        return;
      }
      expect(unbindGatewayMember).toHaveBeenLastCalledWith({
        teamName: nextReceipt.teamName,
        memberName: nextReceipt.memberName,
        expectedBinding: {
          gatewayUsageRef: nextReceipt.gatewayUsageRef,
          boundAt: nextReceipt.boundAt,
        },
        discardDraft: true,
      });
      expect(unbindGatewayMember).toHaveBeenCalledTimes(2);
      expect(latest.error).toContain('no longer available');
    }
  );
  it('keeps a committed GetTok switch after replacing a saved ordinary gateway source', async () => {
    const ordinary = { ...receipt, managed: undefined, managedModelRoute: undefined };
    target = createTarget([ordinary]);
    await render();
    const next = {
      ...receipt,
      gatewayUsageRef: 'new-gettok-from-ordinary',
      boundAt: '2026-12-06T00:00:01Z',
      managedSaved: true as const,
    };
    mocks.ensureRecipient.mockResolvedValueOnce(next);
    let release!: () => void;
    vi.mocked(target.bindings.refresh).mockImplementationOnce(
      async () =>
        new Promise<void>((resolve) => {
          release = resolve;
        })
    );
    let pending!: Promise<void>;
    await act(async () => {
      pending = latest.choose(model);
    });
    await vi.waitFor(() => expect(target.bindings.refresh).toHaveBeenCalledOnce());
    runtimeSelectable = false;
    await render();
    await act(async () => {
      release();
      await pending;
    });
    expect(unbindGatewayMember).not.toHaveBeenCalled();
    expect(selectRuntime).not.toHaveBeenCalled();
    expect(latest.error).toContain('funding changed');
  });
  it('preserves a committed managed replacement when the previous saved model loses eligibility', async () => {
    await render();
    const nextReceipt: GatewayMemberBindingDto = {
      ...receipt,
      gatewayUsageRef: 'next-managed-source',
      boundAt: '2026-12-06T00:00:01Z',
      managedModelRoute: 'gateway-next/second-model',
      managedSaved: true,
      managed: { ...receipt.managed!, bindingId: 'next-binding', modelId: 'second-model' },
    };
    mocks.ensureRecipient.mockResolvedValueOnce(nextReceipt);
    let release!: () => void;
    const heldRead = new Promise<void>((resolve) => {
      release = resolve;
    });
    vi.mocked(target.bindings.refresh).mockImplementationOnce(async () => heldRead);
    let switching!: Promise<void>;
    await act(async () => {
      switching = latest.choose({ ...model, id: 'second-model' });
    });
    await vi.waitFor(() => expect(target.bindings.refresh).toHaveBeenCalledOnce());
    runtimeSelectable = false;
    await render();
    await act(async () => {
      release();
      await switching;
    });
    expect(unbindGatewayMember).not.toHaveBeenCalled();
    expect(selectRuntime).not.toHaveBeenCalled();
    expect(latest.error).toContain('funding changed');
    runtimeSelectable = true;
    await render();
    vi.mocked(target.bindings.refresh).mockResolvedValueOnce([nextReceipt]);
    await act(() => latest.refresh());
    expect(selectRuntime).toHaveBeenCalledExactlyOnceWith(
      'opencode',
      nextReceipt.managedModelRoute
    );
  });
  it('retries failed cancellation cleanup from Refresh before allowing either funding choice', async () => {
    let currentBindings: GatewayMemberBindingDto[] = [];
    vi.mocked(listGatewayBindings).mockImplementation(async () => currentBindings);
    let finish!: () => void;
    mocks.ensureRecipient.mockImplementationOnce(async () => {
      await new Promise<void>((resolve) => {
        finish = resolve;
      });
      currentBindings = [receipt];
      return receipt;
    });
    vi.mocked(unbindGatewayMember)
      .mockRejectedValueOnce(new Error('Fixture cleanup unavailable'))
      .mockRejectedValueOnce(new Error('Fixture cleanup still unavailable'))
      .mockImplementation(async () => {
        currentBindings = [];
      });
    await renderOwned();
    expect(latest.bindingsReady).toBe(true);
    let choosing!: Promise<void>;
    await act(async () => {
      choosing = latest.choose(model);
    });
    await vi.waitFor(() => expect(mocks.ensureRecipient).toHaveBeenCalledOnce());
    runtimeSelectable = false;
    await renderOwned();
    await act(async () => {
      finish();
      await choosing;
    });
    expect(unbindGatewayMember).toHaveBeenCalledOnce();
    expect(console.warn).toHaveBeenCalledExactlyOnceWith(
      '[GatewayBindingDraft]',
      'Could not discard a draft gateway binding: Error: Fixture cleanup unavailable'
    );
    vi.mocked(console.warn).mockClear();
    expect(ownedBindings.error).toBe('Fixture cleanup unavailable');
    expect(latest.bindingsReady).toBe(false);
    runtimeSelectable = true;
    await renderOwned();
    const ordinary = vi.fn();
    await act(() => latest.navigate('opencode', ordinary));
    await act(() => latest.choose(model));
    expect(ordinary).not.toHaveBeenCalled();
    expect(mocks.ensureRecipient).toHaveBeenCalledOnce();

    await act(() => latest.refresh());
    expect(unbindGatewayMember).toHaveBeenCalledTimes(2);
    expect(console.warn).toHaveBeenCalledExactlyOnceWith(
      '[GatewayBindingDraft]',
      'Could not discard a draft gateway binding: Error: Fixture cleanup still unavailable'
    );
    vi.mocked(console.warn).mockClear();
    expect(ownedBindings.error).not.toBeNull();
    expect(latest.bindingsReady).toBe(false);
    expect(currentBindings).toEqual([receipt]);

    await act(() => latest.refresh());
    expect(unbindGatewayMember).toHaveBeenCalledTimes(3);
    expect(currentBindings).toEqual([]);
    expect(ownedBindings.error).toBeNull();
    expect(latest.bindingsReady).toBe(true);
    expect(latest.canChoose).toBe(true);
    await act(() => latest.navigate('opencode', ordinary));
    expect(ordinary).toHaveBeenCalledOnce();
    mocks.ensureRecipient.mockImplementationOnce(async () => {
      currentBindings = [receipt];
      return receipt;
    });
    await act(() => latest.choose(model));
    expect(selectRuntime).toHaveBeenCalledExactlyOnceWith('opencode', receipt.managedModelRoute);
  });
  it('does not apply a superseding receipt while reconciling a different selected receipt', async () => {
    const selected = {
      ...receipt,
      gatewayUsageRef: 'selected-source',
      managedModelRoute: 'gateway-team-lead-selected123456/fixture-model',
    };
    const superseding = {
      ...receipt,
      gatewayUsageRef: 'superseding-source',
      managedModelRoute: 'gateway-team-lead-super123456/fixture-model',
    };
    mocks.ensureRecipient.mockResolvedValueOnce(selected);
    target.bindings.refresh = vi.fn(async () => {
      target.bindings.bindings = [superseding];
      target.bindings.boundMemberNames = new Set(['team-lead']);
      return [superseding];
    });
    await render();
    await act(() => latest.choose(model));
    expect(selectRuntime).not.toHaveBeenCalled();
    expect(latest.error).toBe(
      'Agent Teams AI subscription could not update this participant. Retry to recover the same operation.'
    );
  });

  it('keeps the exact recipient route and refuses a missing route without a canonical-model fallback', async () => {
    vi.mocked(target.bindings.refresh).mockResolvedValueOnce([receipt]);
    await render();
    await act(() => latest.choose(model));
    expect(selectRuntime).toHaveBeenLastCalledWith('opencode', receipt.managedModelRoute);
    selectRuntime.mockClear();
    const { managedModelRoute: _route, ...missingRoute } = receipt;
    mocks.ensureRecipient.mockResolvedValueOnce(missingRoute);
    await act(() => latest.choose(model));
    expect(selectRuntime).not.toHaveBeenCalled();
    expect(latest.error).toBe(
      'Agent Teams AI subscription could not update this participant. Retry to recover the same operation.'
    );
  });
  it.each([false, true])(
    'cleans only a provisional missing-route receipt (saved=%s)',
    async (saved) => {
      target = createTarget([]);
      const { managedModelRoute: _route, ...incomplete } = receipt;
      mocks.ensureRecipient.mockResolvedValueOnce({
        ...incomplete,
        ...(saved ? { managedSaved: true as const } : {}),
      });
      await render();
      await act(() => latest.choose(model));
      expect(selectRuntime).not.toHaveBeenCalled();
      if (saved) expect(unbindGatewayMember).not.toHaveBeenCalled();
      else
        expect(unbindGatewayMember).toHaveBeenCalledExactlyOnceWith({
          teamName: receipt.teamName,
          memberName: receipt.memberName,
          expectedBinding: { gatewayUsageRef: receipt.gatewayUsageRef, boundAt: receipt.boundAt },
          discardDraft: true,
        });
    }
  );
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
      await act(async () => {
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
