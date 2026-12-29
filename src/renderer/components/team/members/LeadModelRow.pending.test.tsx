import React, { act } from 'react';
import { createRoot } from 'react-dom/client';

import { afterEach, expect, it, vi } from 'vitest';

import type {
  GatewayMemberBindingDto,
  GetTokModelOption,
} from '@features/gateway-provider/contracts';
import type { TeamModelSelectorProps } from '@renderer/components/team/dialogs/TeamModelSelector';

const pending = vi.hoisted(() => ({
  ensureRecipient: vi.fn(),
  unbindGatewayMember: vi.fn(async () => undefined),
  choosing: undefined as Promise<void> | undefined,
}));
vi.mock('@renderer/api', () => ({
  api: {
    gatewayProvider: { nativeGetTok: pending, unbindGatewayMember: pending.unbindGatewayMember },
  },
}));
vi.mock('@features/gateway-provider/renderer/hooks/useGetTokConnection', () => ({
  useGetTokConnection: () => ({
    supported: true,
    snapshot: { phase: 'connected', accountId: '1' },
  }),
}));
vi.mock('@features/team-templates/renderer', () => ({
  UnselectedTeamProvider: ({
    onSelect,
    onInspectGetTok,
  }: {
    onSelect: (provider: string) => void;
    onInspectGetTok: () => void;
  }) => (
    <>
      <button onClick={onInspectGetTok}>Inspect GetTok</button>
      <button onClick={() => onSelect('anthropic')}>Choose Claude</button>
    </>
  ),
}));
vi.mock('@features/runtime-provider-management/renderer', () => ({
  OpenCodeLocalModelLimitsCard: () => null,
  ProviderBrandIcon: () => null,
}));
vi.mock('@renderer/components/team/dialogs/TeamModelSelector', async () => {
  const { useGetTokModelPicker } = await import('@features/gateway-provider/renderer');
  return {
    getProviderScopedTeamModelLabel: (_provider: string, model: string) => model,
    getTeamProviderLabel: (provider: string) => provider,
    TeamModelSelector: (props: TeamModelSelectorProps) => {
      const picker = useGetTokModelPicker({
        target: props.getTokRecipient,
        onSelectionChange: props.onRuntimeSelectionChange,
        isRuntimeSelectable: () => true,
      });
      const model: GetTokModelOption = {
        id: 'fixture-model',
        displayName: 'Fixture',
        groupId: '1',
        subscriptionId: '1',
        runtimeId: 'opencode',
        available: true,
        reason: null,
      };
      return (
        <div data-testid="pending-lead-picker">
          <button
            onClick={() => {
              pending.choosing = picker.choose(model);
            }}
          >
            Enroll GetTok model
          </button>
          <button
            onClick={() => {
              pending.choosing = picker.navigate(
                'anthropic',
                () => props.onProviderChange('anthropic'),
                true,
                'anthropic'
              );
            }}
          >
            Use Claude
          </button>
        </div>
      );
    },
  };
});
vi.mock('@renderer/components/team/dialogs/useOpenCodeDefaultRouteLabel', () => ({
  useOpenCodeDefaultRouteLabel: () => null,
}));
vi.mock('@renderer/components/team/dialogs/useRuntimeDefaultModelLabel', () => ({
  useRuntimeDefaultModelLabel: () => null,
}));
vi.mock('@renderer/hooks/useTheme', () => ({ useTheme: () => ({ isLight: false }) }));
vi.mock('@renderer/components/ui/checkbox', () => ({ Checkbox: () => null }));
vi.mock('@renderer/components/team/dialogs/EffortLevelSelector', () => ({
  EffortLevelSelector: () => null,
}));
vi.mock('@renderer/components/team/dialogs/LimitContextCheckbox', () => ({
  LimitContextCheckbox: () => null,
}));

import { LeadModelRow } from './LeadModelRow';

afterEach(() => vi.unstubAllGlobals());

it.each([false, true])(
  'retains a collapsed lead funding choice but rejects an unmounted editor (unmount=%s)',
  async (unmount) => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const receipt: GatewayMemberBindingDto = {
      teamName: 'test-only',
      memberName: 'team-lead',
      profileId: 'profile',
      profileDisplayName: 'GetTok',
      gatewayUsageRef: 'test-collapse-usage',
      boundAt: '2026-12-09T00:00:00Z',
      credentialStatus: 'ready',
      managedModelRoute: 'gateway-team-lead-0123456789ab/fixture-model',
      managed: {
        kind: 'gettok',
        accountId: '1',
        grantId: 'grant',
        bindingId: 'binding',
        keyId: '1',
        revision: 1,
        runtimeId: 'opencode',
        modelId: 'fixture-model',
      },
    };
    let finish!: (bindings: GatewayMemberBindingDto[]) => void;
    const read = new Promise<GatewayMemberBindingDto[]>((resolve) => {
      finish = resolve;
    });
    const refresh = vi.fn(() => read);
    const onProviderChange = vi.fn();
    const markDetached = vi.fn();
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    let mounted = true;
    try {
      await act(async () =>
        root.render(
          <LeadModelRow
            providerId="opencode"
            model={receipt.managedModelRoute!}
            limitContext={false}
            onProviderChange={onProviderChange}
            onModelChange={vi.fn()}
            onEffortChange={vi.fn()}
            onLimitContextChange={vi.fn()}
            syncModelsWithTeammates={false}
            onSyncModelsWithTeammatesChange={vi.fn()}
            gatewayBindings={{
              teamName: 'test-only',
              bindings: [receipt],
              boundMemberNames: new Set(['team-lead']),
              pending: false,
              error: null,
              refresh,
              markDetached,
            }}
          />
        )
      );
      const trigger = host.querySelector<HTMLButtonElement>('button[aria-label*="provider,"]')!;
      await act(async () => trigger.click());
      const editor = host.querySelector('[data-testid="pending-lead-picker"]')!;
      await act(async () => {
        [...host.querySelectorAll('button')]
          .find((button) => button.textContent === 'Use Claude')!
          .click();
      });
      expect(refresh).toHaveBeenCalledOnce();
      expect(markDetached).toHaveBeenCalledExactlyOnceWith(receipt);
      await act(async () => trigger.click());
      expect(editor.closest('[hidden]')).not.toBeNull();
      expect(host.querySelector('[data-testid="pending-lead-picker"]')).toBe(editor);
      if (unmount) {
        await act(async () => root.unmount());
        mounted = false;
      }
      await act(async () => {
        finish([]);
        await pending.choosing;
      });
      if (unmount) expect(onProviderChange).not.toHaveBeenCalled();
      else expect(onProviderChange).toHaveBeenCalledExactlyOnceWith('anthropic');
    } finally {
      finish([]);
      await pending.choosing;
      if (mounted) await act(async () => root.unmount());
      host.remove();
    }
  }
);

it('keeps a later ordinary lead choice when the earlier GetTok enrollment returns', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const receipt: GatewayMemberBindingDto = {
    teamName: 'test-only',
    memberName: 'team-lead',
    profileId: 'profile',
    profileDisplayName: 'GetTok',
    gatewayUsageRef: 'test-usage',
    boundAt: '2026-12-09T00:00:00Z',
    credentialStatus: 'ready',
    managedModelRoute: 'gateway-team-lead-0123456789ab/fixture-model',
    managed: {
      kind: 'gettok',
      accountId: '1',
      grantId: 'grant',
      bindingId: 'binding',
      keyId: '1',
      revision: 1,
      runtimeId: 'opencode',
      modelId: 'fixture-model',
    },
  };
  let release!: (receipt: GatewayMemberBindingDto) => void;
  pending.ensureRecipient.mockReturnValue(
    new Promise<GatewayMemberBindingDto>((resolve) => {
      release = resolve;
    })
  );
  const discard = vi.fn(async () => undefined);
  const onProviderChange = vi.fn();
  const onRuntimeSelectionChange = vi.fn();
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  const click = (text: string) =>
    [...host.querySelectorAll('button')].find((button) => button.textContent === text)!.click();
  try {
    await act(async () =>
      root.render(
        <LeadModelRow
          runtimeSelectionUnresolved
          providerId="anthropic"
          model=""
          limitContext={false}
          onProviderChange={onProviderChange}
          onRuntimeSelectionChange={onRuntimeSelectionChange}
          onModelChange={vi.fn()}
          onEffortChange={vi.fn()}
          onLimitContextChange={vi.fn()}
          syncModelsWithTeammates={false}
          onSyncModelsWithTeammatesChange={vi.fn()}
          gatewayBindings={{
            teamName: 'test-only',
            bindings: [],
            boundMemberNames: new Set(),
            pending: false,
            error: null,
            refresh: vi.fn(async () => [receipt]),
            discardBinding: discard,
          }}
        />
      )
    );
    await act(async () => click('Inspect GetTok'));
    await act(async () => click('Enroll GetTok model'));
    expect(pending.ensureRecipient).toHaveBeenCalledOnce();
    await act(async () => click('Choose Claude'));
    expect(onProviderChange).toHaveBeenCalledExactlyOnceWith('anthropic');
    expect(host.textContent).not.toContain('Enroll Agent Teams AI subscription model');
    await act(async () => {
      release(receipt);
      await pending.choosing;
    });
    expect(onRuntimeSelectionChange).not.toHaveBeenCalled();
    expect(discard).toHaveBeenCalledExactlyOnceWith(receipt);
  } finally {
    release(receipt);
    await pending.choosing;
    await act(async () => root.unmount());
    host.remove();
  }
});
