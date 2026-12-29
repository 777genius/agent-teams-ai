import React, { act } from 'react';
import { createRoot } from 'react-dom/client';

import {
  useGatewayMemberBindings,
  useGetTokModelPicker,
} from '@features/gateway-provider/renderer';
import { ANTHROPIC_LONG_CONTEXT_PRICING_URL } from '@renderer/components/team/dialogs/AnthropicExtraUsageWarning';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type {
  GatewayMemberBindingDto,
  GetTokModelOption,
  GetTokSnapshot,
} from '@features/gateway-provider/contracts';
import type { TeamModelSelectorProps } from '@renderer/components/team/dialogs/TeamModelSelector';

const selectorOverride = vi.hoisted(() => ({
  render: undefined as ((props: TeamModelSelectorProps) => React.ReactNode) | undefined,
}));
vi.mock('@features/runtime-provider-management/renderer', () => ({
  OpenCodeLocalModelLimitsCard: () => React.createElement('div', null, 'local-model-limits-card'),
  ProviderBrandIcon: ({ provider }: { provider: { providerId: string } }) =>
    React.createElement('span', {
      'data-testid': 'model-source-logo',
      'data-provider-id': provider.providerId,
    }),
}));

vi.mock('@features/gateway-provider/renderer', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@features/gateway-provider/renderer')>();
  return {
    ...actual,
    GatewayProvidersSettingsSection: () =>
      React.createElement('div', null, 'gateway-providers-settings'),
    MemberGatewaySelector: () =>
      React.createElement(
        'div',
        { 'data-testid': 'member-gateway-selector' },
        'member-gateway-selector'
      ),
  };
});

vi.mock('@renderer/components/common/ProviderBrandLogo', () => ({
  ProviderBrandLogo: () => React.createElement('span', { 'data-testid': 'provider-logo' }),
}));

vi.mock('@renderer/components/team/dialogs/EffortLevelSelector', () => ({
  EffortLevelSelector: ({ value }: { value: string }) =>
    React.createElement('div', null, `effort-selector:${value}`),
}));

vi.mock('@renderer/components/team/dialogs/TeamModelSelector', () => ({
  formatTeamModelSummary: (providerId: string, model: string, effort?: string) =>
    [providerId, model || 'Default', effort].filter(Boolean).join(' · '),
  getProviderScopedTeamModelLabel: (_providerId: string, model: string) => model || 'Default',
  getTeamEffortLabel: (effort: string) => effort || 'Default',
  getTeamProviderLabel: (providerId: string) => providerId,
  TeamModelSelector: (props: TeamModelSelectorProps) =>
    selectorOverride.render?.(props) ?? React.createElement('div', null, 'team-model-selector'),
}));

vi.mock('@renderer/components/team/RoleSelect', () => ({
  RoleSelect: ({ value }: { value: string }) => React.createElement('div', null, value),
}));

vi.mock('@renderer/components/ui/button', () => ({
  Button: ({
    children,
    className,
    onClick,
    disabled,
    title,
    'aria-describedby': ariaDescribedBy,
    'aria-expanded': ariaExpanded,
    'aria-label': ariaLabel,
  }: {
    children: React.ReactNode;
    className?: string;
    onClick?: React.MouseEventHandler<HTMLButtonElement>;
    disabled?: boolean;
    title?: string;
    'aria-describedby'?: string;
    'aria-expanded'?: boolean;
    'aria-label'?: string;
  }) =>
    React.createElement(
      'button',
      {
        type: 'button',
        className,
        onClick,
        disabled,
        title,
        'aria-describedby': ariaDescribedBy,
        'aria-expanded': ariaExpanded,
        'aria-label': ariaLabel,
      },
      children
    ),
}));

vi.mock('@renderer/components/ui/checkbox', () => ({
  Checkbox: ({
    checked,
    onCheckedChange,
    ...props
  }: {
    checked?: boolean;
    onCheckedChange?: (value: boolean) => void;
  }) =>
    React.createElement('input', {
      ...props,
      checked,
      type: 'checkbox',
      onChange: (event: React.ChangeEvent<HTMLInputElement>) =>
        onCheckedChange?.(event.target.checked),
    }),
}));

vi.mock('@renderer/components/ui/input', () => ({
  Input: ({
    value,
    onChange,
    ...props
  }: React.InputHTMLAttributes<HTMLInputElement> & { value?: string }) =>
    React.createElement('input', { ...props, value, onChange, type: 'text' }),
}));

vi.mock('@renderer/components/ui/label', () => ({
  Label: ({
    children,
    ...props
  }: React.LabelHTMLAttributes<HTMLLabelElement> & { children: React.ReactNode }) =>
    React.createElement('label', props, children),
}));

vi.mock('@renderer/components/ui/MentionableTextarea', () => ({
  MentionableTextarea: () => React.createElement('textarea'),
}));

vi.mock('@renderer/hooks/useDraftPersistence', () => ({
  useDraftPersistence: ({ initialValue }: { initialValue?: string }) => ({
    value: initialValue ?? '',
    setValue: () => undefined,
    isSaved: true,
  }),
}));

vi.mock('@renderer/hooks/useFileListCacheWarmer', () => ({
  useFileListCacheWarmer: () => undefined,
}));

vi.mock('@renderer/hooks/useTheme', () => ({
  useTheme: () => ({ isLight: false }),
}));

const openCodeStatus = vi.hoisted(() => ({ current: null as unknown }));
const runtimeDefaultStatus = vi.hoisted(() => ({ current: null as unknown }));
vi.mock('@renderer/hooks/useEffectiveCliProviderStatus', () => ({
  useEffectiveCliProviderStatus: (providerId: string | undefined) => ({
    providerStatus:
      providerId === 'opencode'
        ? openCodeStatus.current
        : providerId
          ? runtimeDefaultStatus.current
          : null,
  }),
}));

import { OpenCodeDefaultMaterializationContext } from '@renderer/components/team/dialogs/openCodeDefaultMaterialization';

import { FLAT_ROSTER_GRID_COLUMNS } from './flatRosterLayout';
import { MemberDraftRow } from './MemberDraftRow';
import { createMemberDraft } from './membersEditorUtils';

const nativeMemberModel: GetTokModelOption = {
  id: 'native-only',
  displayName: 'Native fixture',
  groupId: '1',
  subscriptionId: '10',
  runtimeId: 'opencode',
  available: true,
  reason: null,
};
let pendingNativeSelection: Promise<void> | undefined;

const NativeMemberDraftRow = (
  props: Readonly<React.ComponentProps<typeof MemberDraftRow>>
): React.JSX.Element => {
  const gatewayBindings = useGatewayMemberBindings('alpha', {
    memberNames: [props.member.name],
    mode: 'roster',
  });
  return <MemberDraftRow {...props} gatewayBindings={gatewayBindings} />;
};

/** This row fixture keeps the real funding hook and draft owner, with provider readiness fixed. */
const NativeMemberPicker = (props: Readonly<TeamModelSelectorProps>): React.JSX.Element => {
  const picker = useGetTokModelPicker({
    target: props.getTokRecipient,
    onSelectionChange: props.onRuntimeSelectionChange,
    selectionDisabledReason: props.selectionDisabledReason,
    isRuntimeSelectable: () => true,
  });
  return (
    <button
      type="button"
      data-testid="native-row-enroll"
      disabled={!picker.canChoose || picker.busy}
      onClick={() => {
        pendingNativeSelection = picker.choose(nativeMemberModel);
      }}
    >
      Select native fixture
    </button>
  );
};

function renderMemberDraftRow(
  props: Partial<React.ComponentProps<typeof MemberDraftRow>> = {},
  withNativeBindings = false
): {
  host: HTMLDivElement;
  root: ReturnType<typeof createRoot>;
  rerender: (next: Partial<React.ComponentProps<typeof MemberDraftRow>>) => void;
} {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);

  const render = (next: Partial<React.ComponentProps<typeof MemberDraftRow>> = {}): void => {
    root.render(
      React.createElement(withNativeBindings ? NativeMemberDraftRow : MemberDraftRow, {
        member: createMemberDraft({
          id: 'member-1',
          name: 'alice',
          roleSelection: 'developer',
          providerId: 'anthropic',
          model: 'opus',
        }),
        index: 0,
        nameError: null,
        onNameChange: () => undefined,
        onRoleChange: () => undefined,
        onCustomRoleChange: () => undefined,
        onRemove: () => undefined,
        onProviderChange: () => undefined,
        onModelChange: () => undefined,
        onEffortChange: () => undefined,
        ...props,
        ...next,
      })
    );
  };
  act(() => render());

  return { host, root, rerender: (next) => act(() => render(next)) };
}

describe('MemberDraftRow', () => {
  it.each([
    ['anthropic', 'gateway/member-default'],
    ['codex', 'gpt-member-default'],
  ] as const)(
    'shows the confirmed %s model on an unset member without changing its draft',
    (providerId, model) => {
      runtimeDefaultStatus.current = {
        providerId,
        supported: true,
        verificationState: 'verified',
        statusCheckOutcome: 'authoritative',
        effectiveDefaultModel: model,
      };
      const member = createMemberDraft({ id: 'member-1', name: 'alice', providerId, model: '' });
      const { host, root } = renderMemberDraftRow({ member });
      const trigger = host.querySelector('button[aria-label*="Default"]');
      expect(trigger?.textContent).toContain(`${model} · Default`);
      expect(trigger?.getAttribute('aria-label')).toContain(`Default - ${model}`);
      expect(member.model).toBe('');
      act(() => root.unmount());
      runtimeDefaultStatus.current = null;
    }
  );

  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  });

  it('shows a different-provider member default instead of borrowing the lead model', () => {
    runtimeDefaultStatus.current = {
      providerId: 'codex',
      supported: true,
      verificationState: 'verified',
      statusCheckOutcome: 'authoritative',
      effectiveDefaultModel: 'gpt-member-default',
    };
    const member = {
      ...createMemberDraft({ id: 'member-1', name: 'alice', providerId: 'codex' }),
      model: undefined,
    };
    const { host, root } = renderMemberDraftRow({
      member,
      inheritedProviderId: 'anthropic',
      inheritedModel: 'sonnet',
    });
    const trigger = host.querySelector('button[aria-label*="Default"]');
    expect(trigger?.textContent).toContain('gpt-member-default · Default');
    expect(trigger?.getAttribute('aria-label')).not.toContain('sonnet');
    act(() => root.unmount());
  });

  afterEach(() => {
    runtimeDefaultStatus.current = null;
    selectorOverride.render = undefined;
    pendingNativeSelection = undefined;
    Reflect.deleteProperty(window, 'electronAPI');
    document.body.innerHTML = '';
  });

  it.each(['sync', 'runtime-resolving'] as const)(
    'retires only provisional enrollment if the open row becomes %s before its receipt arrives',
    async (lock) => {
      const receipt: GatewayMemberBindingDto = {
        teamName: 'alpha',
        memberName: 'alice',
        profileId: 'gettok',
        profileDisplayName: 'GetTok',
        gatewayUsageRef: 'alice-ref',
        boundAt: '2026-12-06T00:00:00Z',
        credentialStatus: 'ready',
        managedModelRoute: `gateway-alpha-alice-0123456789ab/${nativeMemberModel.id}`,
        managed: {
          kind: 'gettok',
          accountId: '1',
          grantId: 'grant',
          bindingId: 'binding-alice',
          keyId: '100',
          revision: 1,
          runtimeId: 'opencode',
          modelId: nativeMemberModel.id,
        },
      };
      let bindings: GatewayMemberBindingDto[] = [];
      const listGatewayBindings = vi.fn(async () => bindings);
      const unbind = vi.fn(async () => {
        bindings = [];
      });
      let finish!: (value: GatewayMemberBindingDto) => void;
      const ensureRecipient = vi.fn(() =>
        new Promise<GatewayMemberBindingDto>((resolve) => {
          finish = resolve;
        }).then((binding) => {
          bindings = [binding];
          return binding;
        })
      );
      Object.defineProperty(window, 'electronAPI', {
        configurable: true,
        value: {
          gatewayProvider: {
            listGatewayBindings,
            unbindGatewayMember: unbind,
            nativeGetTok: {
              ensureRecipient,
              getSnapshot: async (): Promise<GetTokSnapshot> => ({
                sequence: 1,
                phase: 'connected',
                accountId: '1',
                status: null,
                models: [nativeMemberModel],
                refreshing: false,
                stale: false,
                message: null,
              }),
              onChanged: () => () => undefined,
            },
          },
        },
      });
      const onRuntimeSelectionChange = vi.fn();
      selectorOverride.render = (props) => React.createElement(NativeMemberPicker, props);
      const { host, root, rerender } = renderMemberDraftRow({ onRuntimeSelectionChange }, true);
      await act(async () => {
        await Promise.resolve();
      });
      expect(listGatewayBindings).toHaveBeenCalledWith('alpha');
      const modelButton = host.querySelector<HTMLButtonElement>('button[aria-label*="provider,"]');
      expect(modelButton).not.toBeNull();
      await act(async () => modelButton?.click());
      const option = host.querySelector<HTMLButtonElement>('[data-testid="native-row-enroll"]');
      expect(option?.disabled).toBe(false);
      await act(async () => option?.click());
      expect(ensureRecipient).toHaveBeenCalledOnce();
      expect(pendingNativeSelection).toBeDefined();
      rerender({
        lockProviderModel: lock === 'sync',
        runtimeSelectionUnresolved: lock === 'runtime-resolving',
        modelLockReason: 'The participant model selection is locked.',
      });
      await act(async () => {
        finish(receipt);
        await pendingNativeSelection;
      });
      expect(onRuntimeSelectionChange).not.toHaveBeenCalled();
      expect(unbind).toHaveBeenCalledExactlyOnceWith({
        teamName: 'alpha',
        memberName: 'alice',
        discardDraft: true,
        expectedBinding: { gatewayUsageRef: receipt.gatewayUsageRef, boundAt: receipt.boundAt },
      });
      expect(bindings).toEqual([]);
      expect(option?.disabled).toBe(true);
      await act(async () => root.unmount());
    }
  );

  it('uses the compact shared grid while keeping the editable name visibly field-like', () => {
    const { host, root } = renderMemberDraftRow({ layoutVariant: 'flat' });
    const row = host.querySelector<HTMLElement>('[data-role="member-row"]')!;
    const nameInput = host.querySelector<HTMLInputElement>('input[type="text"]')!;

    expect(row.className).toContain(FLAT_ROSTER_GRID_COLUMNS);
    expect(nameInput.value).toBe('alice');
    expect(nameInput.className).not.toContain('border-transparent');
    expect(nameInput.className).not.toContain('shadow-none');
    expect(nameInput.className).not.toContain('font-semibold');

    const removeButton = host.querySelector<HTMLButtonElement>(
      'button[aria-label="Remove alice"]'
    )!;
    const actionRow = removeButton.parentElement!;
    expect(actionRow.className).toContain('sm:flex-nowrap');
    expect(actionRow.className).not.toContain('sm:flex-wrap');
    expect(actionRow.firstElementChild?.className).toContain('sm:min-w-[140px]');

    act(() => {
      root.unmount();
    });
  });

  it('shows the concrete OpenCode source logo for a selected source model', () => {
    const { host, root } = renderMemberDraftRow({
      member: createMemberDraft({
        id: 'member-1',
        name: 'alice',
        roleSelection: 'developer',
        providerId: 'opencode',
        model: 'lmstudio/qwen-test:0.5b',
      }),
    });

    expect(
      host.querySelector('[data-testid="model-source-logo"]')?.getAttribute('data-provider-id')
    ).toBe('lmstudio');

    act(() => {
      root.unmount();
    });
  });

  it('labels a managed lead by canonical identity while preserving its display name', () => {
    const { host, root } = renderMemberDraftRow({
      member: createMemberDraft({
        id: 'lead:team-lead',
        name: 'lead',
        originalName: 'team-lead',
        providerId: 'opencode',
        model: 'fixture-model',
      }),
      lockIdentity: true,
      lockProviderModel: true,
      gatewayBindings: {
        teamName: 'alpha',
        bindings: [
          {
            teamName: 'alpha',
            memberName: 'team-lead',
            profileId: 'gettok',
            profileDisplayName: 'GetTok',
            gatewayUsageRef: 'usage-lead',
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
          },
        ],
        boundMemberNames: new Set(['team-lead']),
        pending: false,
        error: null,
        refresh: async () => undefined,
      },
    });
    const trigger = host.querySelector('button[aria-label^="Agent Teams AI · "]');
    expect(trigger?.textContent).toContain('Agent Teams AI · fixture-model');
    expect(trigger?.getAttribute('aria-label')).toContain('fixture-model');
    expect(host.querySelector<HTMLInputElement>('input[type="text"]')?.value).toBe('lead');
    expect(host.textContent).not.toContain('team-lead');
    act(() => root.unmount());
  });

  it.each([
    ['anthropic', 'sonnet', undefined, false],
    ['opencode', 'other/fixture-model', undefined, false],
    ['opencode', 'gettok/fixture-model', undefined, true],
    ['opencode', 'gettok/fixture-model', 'detach', false],
  ] as const)(
    'labels a renamed member only for its active GetTok route (%s, %s, %s)',
    (providerId, model, managedDraftChange, expected) => {
      const { host, root } = renderMemberDraftRow({
        member: createMemberDraft({
          id: 'member-1',
          name: 'bob',
          originalName: 'alice',
          providerId,
          model,
        }),
        gatewayBindings: {
          teamName: 'alpha',
          bindings: [
            {
              teamName: 'alpha',
              memberName: 'alice',
              profileId: 'gettok',
              profileDisplayName: 'GetTok',
              gatewayUsageRef: 'usage-alice',
              boundAt: '2026-12-06T00:00:00Z',
              credentialStatus: 'ready',
              managedModelRoute: 'gettok/fixture-model',
              managedDraftChange,
              managed: {
                kind: 'gettok',
                accountId: '1',
                grantId: 'grant-1',
                bindingId: 'binding-alice',
                keyId: '100',
                revision: 1,
                runtimeId: 'opencode',
                modelId: 'fixture-model',
              },
            },
          ],
          boundMemberNames: new Set(['alice']),
          pending: false,
          error: null,
          refresh: async () => undefined,
        },
      });
      expect(Boolean(host.querySelector('button[aria-label^="Agent Teams AI · "]'))).toBe(expected);
      act(() => root.unmount());
    }
  );

  it('does not show the sync tooltip copy when model controls are unlocked', () => {
    const { host, root } = renderMemberDraftRow({
      lockProviderModel: false,
      forceInheritedModelSettings: false,
      modelLockReason:
        'This teammate is synced with the lead model. Turn off sync to set a custom provider, model, or effort.',
    });

    expect(host.textContent).not.toContain('This teammate is synced with the lead model');

    act(() => {
      root.unmount();
    });
  });

  it('renders workflow and MCP row controls as icon-only buttons with tooltip text', () => {
    const { host, root } = renderMemberDraftRow({
      showWorkflow: true,
      onWorkflowChange: () => undefined,
      onMcpPolicyChange: () => undefined,
    });

    const workflowButton = host.querySelector<HTMLButtonElement>(
      'button[aria-label="Add teammate workflow"]'
    )!;
    const mcpButton = Array.from(host.querySelectorAll<HTMLButtonElement>('button')).find(
      (button) =>
        button.getAttribute('aria-label') ===
        "MCP inherit: Control this member's MCP inheritance policy"
    )!;
    const removeButton = host.querySelector<HTMLButtonElement>(
      'button[aria-label="Remove alice"]'
    )!;

    expect(workflowButton).toBeTruthy();
    expect(workflowButton.textContent).not.toContain('Workflow');
    expect(workflowButton.closest('[title]')?.getAttribute('title')).toBe('Add teammate workflow');
    expect(workflowButton.getAttribute('aria-expanded')).toBe('false');

    expect(mcpButton).toBeTruthy();
    expect(mcpButton.textContent).not.toContain('MCP');
    expect(mcpButton.textContent).not.toContain('inherit');
    const mcpTooltipWrapper = mcpButton.closest('[title]');
    const mcpTooltipContent = Array.from(mcpTooltipWrapper?.children ?? []).find(
      (element) => element.getAttribute('aria-hidden') === 'true'
    );
    expect(mcpTooltipWrapper?.getAttribute('title')).toBe(
      "MCP inherit: Control this member's MCP inheritance policy"
    );
    expect(mcpTooltipContent?.getAttribute('class')).toContain(
      'group-hover/hover-tooltip:opacity-100'
    );
    expect(mcpButton.getAttribute('aria-expanded')).toBe('false');
    expect(
      workflowButton.compareDocumentPosition(mcpButton) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy();
    expect(
      mcpButton.compareDocumentPosition(removeButton) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy();

    act(() => {
      workflowButton.click();
      mcpButton.click();
    });

    expect(workflowButton.getAttribute('aria-expanded')).toBe('true');
    expect(mcpButton.getAttribute('aria-expanded')).toBe('true');
    expect(mcpButton.className).toContain('border-sky-400/45');
    expect(mcpTooltipWrapper?.getAttribute('title')).toBeNull();
    expect(mcpTooltipContent?.getAttribute('class')).not.toContain(
      'group-hover/hover-tooltip:opacity-100'
    );
    expect(host.textContent).toContain('Workflow (optional)');
    expect(host.textContent).toContain('MCP mode');

    act(() => {
      root.unmount();
    });
  });

  it.each([
    {
      label: 'inherit lead',
      mcpPolicy: undefined,
      ariaLabel: "MCP inherit: Control this member's MCP inheritance policy",
      highlightedBeforeClick: false,
    },
    {
      label: 'agent teams mcp',
      mcpPolicy: { mode: 'appOnly' as const },
      ariaLabel: "Agent Teams MCP: Control this member's MCP inheritance policy",
      highlightedBeforeClick: true,
    },
    {
      label: 'scope inheritance',
      mcpPolicy: {
        mode: 'inheritScopes' as const,
        scopes: { user: true, project: false, local: true },
      },
      ariaLabel: "MCP scopes: Control this member's MCP inheritance policy",
      highlightedBeforeClick: true,
    },
    {
      label: 'strict allowlist',
      mcpPolicy: {
        mode: 'strictAllowlist' as const,
        scopes: { user: true, project: true, local: false },
        serverNames: ['github', 'linear'],
      },
      ariaLabel: "MCP 2: Control this member's MCP inheritance policy",
      highlightedBeforeClick: true,
    },
  ])(
    'keeps MCP control state correct across $label settings in the row fixture e2e',
    ({ mcpPolicy, ariaLabel, highlightedBeforeClick }) => {
      const { host, root } = renderMemberDraftRow({
        member: createMemberDraft({
          id: 'member-1',
          name: 'alice',
          roleSelection: 'developer',
          providerId: 'anthropic',
          model: 'opus',
          mcpPolicy,
        }),
        onMcpPolicyChange: () => undefined,
      });

      const mcpButton = Array.from(host.querySelectorAll<HTMLButtonElement>('button')).find(
        (button) => button.getAttribute('aria-label') === ariaLabel
      )!;
      const tooltipWrapper = mcpButton.closest('[title]');
      const tooltipContent = Array.from(tooltipWrapper?.children ?? []).find(
        (element) => element.getAttribute('aria-hidden') === 'true'
      );

      expect(mcpButton).toBeTruthy();
      expect(mcpButton.textContent).not.toContain('MCP');
      expect(mcpButton.className.includes('border-sky-400/45')).toBe(highlightedBeforeClick);
      expect(tooltipWrapper?.getAttribute('title')).toBe(ariaLabel);
      expect(tooltipContent?.getAttribute('class')).toContain(
        'group-hover/hover-tooltip:opacity-100'
      );

      act(() => {
        mcpButton.click();
      });

      expect(mcpButton.getAttribute('aria-expanded')).toBe('true');
      expect(mcpButton.className).toContain('border-sky-400/45');
      expect(tooltipWrapper?.getAttribute('title')).toBeNull();
      expect(tooltipContent?.getAttribute('class')).not.toContain(
        'group-hover/hover-tooltip:opacity-100'
      );
      expect(host.textContent).toContain('MCP mode');

      act(() => {
        root.unmount();
      });
    }
  );

  it('locks MCP controls when Agent Teams MCP master mode is enabled', () => {
    const onMcpPolicyChange = vi.fn();
    const { host, root } = renderMemberDraftRow({
      member: createMemberDraft({
        id: 'member-1',
        name: 'alice',
        roleSelection: 'developer',
        providerId: 'anthropic',
        model: 'opus',
        mcpPolicy: {
          mode: 'strictAllowlist',
          scopes: { user: true, project: true, local: true },
          serverNames: ['github'],
        },
      }),
      onMcpPolicyChange,
      agentTeamsMcpLocked: true,
    });

    const mcpButton = Array.from(host.querySelectorAll<HTMLButtonElement>('button')).find(
      (button) =>
        button.getAttribute('aria-label') ===
        "Agent Teams MCP: Control this member's MCP inheritance policy"
    )!;

    expect(mcpButton).toBeTruthy();
    expect(mcpButton.className).toContain('border-amber-300/50');
    expect(mcpButton.querySelector('.bg-amber-500')?.getAttribute('class')).toContain(
      'dark:bg-amber-300'
    );

    act(() => {
      mcpButton.click();
    });

    expect(host.textContent).toContain('MCP mode');
    expect(host.textContent).toContain('Agent Teams MCP');
    expect(host.textContent).toContain(
      'Agent Teams MCP only is enabled for all teammates. This teammate will launch with only the Agent Teams server.'
    );

    const mcpModeTrigger = host.querySelector<HTMLButtonElement>('#member-member-1-mcp-mode')!;
    const scopeCheckboxes = Array.from(
      host.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')
    );

    expect(mcpModeTrigger.disabled).toBe(true);
    expect(scopeCheckboxes).toHaveLength(3);
    expect(scopeCheckboxes.every((checkbox) => checkbox.disabled)).toBe(true);

    act(() => {
      scopeCheckboxes[0]?.click();
    });

    expect(onMcpPolicyChange).not.toHaveBeenCalled();

    act(() => {
      root.unmount();
    });
  });

  it.each([
    ['inside Create/Launch', true, 'big-pickle · Default'],
    ['in a dialog that saves Default', false, 'Default'],
  ])('labels an OpenCode teammate on Default %s', (_label, materializes, expectedText) => {
    openCodeStatus.current = {
      providerId: 'opencode',
      models: ['opencode/big-pickle'],
      modelCatalog: {
        providerId: 'opencode',
        status: 'ready',
        defaultModelId: 'opencode/big-pickle',
        defaultLaunchModel: 'opencode/big-pickle',
        models: [
          {
            id: 'opencode/big-pickle',
            launchModel: 'opencode/big-pickle',
            displayName: 'big-pickle',
          },
        ],
      },
    };
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    const row = React.createElement(MemberDraftRow, {
      member: createMemberDraft({ id: 'member-1', name: 'bob', providerId: 'opencode', model: '' }),
      index: 0,
      nameError: null,
      projectPath: '/workspace/project',
      onNameChange: () => undefined,
      onRoleChange: () => undefined,
      onCustomRoleChange: () => undefined,
      onRemove: () => undefined,
      onProviderChange: () => undefined,
      onModelChange: () => undefined,
      onEffortChange: () => undefined,
    });
    act(() => {
      root.render(
        materializes
          ? React.createElement(
              OpenCodeDefaultMaterializationContext.Provider,
              { value: { inheritsLeadModel: false } },
              row
            )
          : row
      );
    });

    const trigger = host.querySelector<HTMLButtonElement>('button[aria-label*="Default"]');
    expect(trigger?.textContent?.trim()).toBe(expectedText);
    if (materializes) {
      expect(trigger?.getAttribute('aria-label')).toContain('Default - big-pickle (OpenCode Zen)');
    }

    act(() => root.unmount());
    openCodeStatus.current = null;
  });

  it.each([
    ['inherits the lead model at launch', true, 'kimi-k2', 'big-pickle'],
    ['keeps its own Default when main does not inherit', false, 'big-pickle · Default', 'kimi-k2'],
  ])(
    'labels an unset teammate that %s',
    (_label, inheritsLeadModel, expectedText, unexpectedText) => {
      openCodeStatus.current = {
        providerId: 'opencode',
        models: ['opencode/big-pickle'],
        modelCatalog: {
          providerId: 'opencode',
          status: 'ready',
          defaultModelId: 'opencode/big-pickle',
          defaultLaunchModel: 'opencode/big-pickle',
          models: [
            {
              id: 'opencode/big-pickle',
              launchModel: 'opencode/big-pickle',
              displayName: 'big-pickle',
            },
          ],
        },
      };
      const host = document.createElement('div');
      document.body.appendChild(host);
      const root = createRoot(host);
      act(() => {
        root.render(
          React.createElement(
            OpenCodeDefaultMaterializationContext.Provider,
            { value: { inheritsLeadModel } },
            React.createElement(MemberDraftRow, {
              member: createMemberDraft({ id: 'member-1', name: 'bob', model: '' }),
              index: 0,
              nameError: null,
              projectPath: '/workspace/project',
              inheritedProviderId: 'opencode',
              inheritedModel: 'openrouter/moonshotai/kimi-k2',
              onNameChange: () => undefined,
              onRoleChange: () => undefined,
              onCustomRoleChange: () => undefined,
              onRemove: () => undefined,
              onProviderChange: () => undefined,
              onModelChange: () => undefined,
              onEffortChange: () => undefined,
            })
          )
        );
      });

      const trigger = host.querySelector<HTMLButtonElement>('button[aria-label*="provider,"]');
      expect(trigger?.textContent).toContain(expectedText);
      expect(trigger?.textContent).not.toContain(unexpectedText);
      if (inheritsLeadModel) {
        expect(trigger?.getAttribute('aria-label')).toContain('(lead)');
      }

      act(() => root.unmount());
      openCodeStatus.current = null;
    }
  );

  it('shows inherited model copy when sync is enabled', () => {
    const { host, root } = renderMemberDraftRow({
      lockProviderModel: true,
      forceInheritedModelSettings: true,
    });

    expect(host.textContent).toContain(
      'Provider, model, and effort are inherited from the lead while sync is enabled.'
    );

    act(() => {
      root.unmount();
    });
  });

  it('does not inherit lead effort for an explicit teammate model override', () => {
    const { host, root } = renderMemberDraftRow({
      member: createMemberDraft({
        id: 'member-1',
        name: 'alice',
        roleSelection: 'developer',
        providerId: 'anthropic',
        model: 'claude-haiku-4-5-20251001',
      }),
      inheritedProviderId: 'anthropic',
      inheritedModel: 'claude-sonnet-5',
      inheritedEffort: 'medium',
    });

    const modelButton = host.querySelector<HTMLButtonElement>(
      'button[aria-label="anthropic provider, claude-haiku-4-5-20251001"]'
    )!;
    act(() => {
      modelButton.click();
    });

    expect(host.textContent).toContain('effort-selector:');
    expect(host.textContent).not.toContain('effort-selector:medium');

    act(() => {
      root.unmount();
    });
  });

  it('explains that Anthropic context limit is team-wide for teammate overrides', () => {
    const { host, root } = renderMemberDraftRow({
      limitContext: true,
    });

    const modelButton = host.querySelector<HTMLButtonElement>(
      'button[aria-label="anthropic provider, opus"]'
    )!;
    act(() => {
      modelButton.click();
    });

    expect(host.textContent).toContain('Anthropic context is team-wide for this launch');
    expect(host.textContent).toContain('200K limit enabled');

    act(() => {
      root.unmount();
    });
  });

  it('lets an Anthropic teammate toggle the team-wide 200K context limit inline', () => {
    const onLimitContextChange = vi.fn();
    const { host, root } = renderMemberDraftRow({
      member: createMemberDraft({
        id: 'member-1',
        name: 'alice',
        roleSelection: 'developer',
        providerId: 'anthropic',
        model: 'claude-sonnet-5',
      }),
      limitContext: false,
      onLimitContextChange,
    });

    const modelButton = host.querySelector<HTMLButtonElement>(
      'button[aria-label="anthropic provider, claude-sonnet-5"]'
    )!;
    act(() => {
      modelButton.click();
    });

    expect(host.textContent).toContain('Limit context to 200K tokens');
    expect(host.textContent).toContain('Anthropic team-wide');

    const limitContextCheckbox = host.querySelector<HTMLInputElement>(
      '#member-member-1-limit-context'
    )!;
    act(() => {
      limitContextCheckbox.click();
    });

    expect(onLimitContextChange).toHaveBeenCalledWith(true);

    act(() => {
      root.unmount();
    });
  });

  it('shows local OpenCode limit controls inside OpenCode teammate settings after effort', () => {
    const { host, root } = renderMemberDraftRow({
      member: createMemberDraft({
        id: 'member-1',
        name: 'alice',
        roleSelection: 'developer',
        providerId: 'opencode',
        model: 'local/model',
      }),
    });

    const modelButton = host.querySelector<HTMLButtonElement>(
      'button[aria-label="opencode provider, local/model"]'
    )!;
    act(() => {
      modelButton.click();
    });

    const text = host.textContent ?? '';
    const effortIndex = text.indexOf('effort-selector');
    const hintIndex = text.indexOf('local-model-limits-card');

    expect(hintIndex).toBeGreaterThan(-1);
    expect(effortIndex).toBeGreaterThan(-1);
    expect(hintIndex).toBeGreaterThan(effortIndex);

    act(() => {
      root.unmount();
    });
  });

  it('shows model launch issues inline and keeps model controls expandable', () => {
    const issueText =
      'Member alice uses Anthropic effort "medium", but Haiku 4.5 does not support it in the current runtime.';
    const { host, root } = renderMemberDraftRow({
      member: createMemberDraft({
        id: 'member-1',
        name: 'alice',
        roleSelection: 'developer',
        providerId: 'anthropic',
        model: 'claude-haiku-4-5-20251001',
        effort: 'medium',
      }),
      modelIssueText: issueText,
    });

    const modelButton = host.querySelector<HTMLButtonElement>(
      'button[aria-label="anthropic provider, claude-haiku-4-5-20251001"]'
    )!;

    expect(host.textContent).toContain(issueText);
    expect(modelButton.getAttribute('aria-describedby')).toContain('member-member-1-model-issue');
    expect(modelButton.parentElement?.getAttribute('title')).toBeNull();
    expect(modelButton.parentElement?.hasAttribute('data-state')).toBe(true);

    act(() => {
      modelButton.click();
    });

    expect(host.textContent).toContain('team-model-selector');
    expect(host.textContent).toContain('effort-selector');

    act(() => {
      root.unmount();
    });
  });

  it('renders worktree isolation help without a Radix tooltip trigger', () => {
    const { host, root } = renderMemberDraftRow({
      showWorktreeIsolationControls: true,
      worktreeIsolationDisabledReason: 'Worktree isolation is disabled for this project.',
    });

    const worktreeControl = host.querySelector<HTMLInputElement>(
      '#member-member-1-worktree-isolation'
    )!;
    const descriptionId = 'member-member-1-worktree-isolation-description';
    const wrapper = worktreeControl.closest('[title]');

    expect(worktreeControl.getAttribute('aria-describedby')).toBe(descriptionId);
    expect(wrapper?.getAttribute('title')).toBe('Worktree isolation is disabled for this project.');
    expect(host.querySelector(`#${descriptionId}`)?.textContent).toBe(
      'Worktree isolation is disabled for this project.'
    );

    act(() => {
      root.unmount();
    });
  });

  it('warns custom Anthropic Sonnet teammates about plan/runtime billing when 200K limit is off', () => {
    const { host, root } = renderMemberDraftRow({
      member: {
        id: 'member-1',
        name: 'alice',
        roleSelection: 'developer',
        customRole: '',
        providerId: 'anthropic',
        model: 'sonnet[1m]',
      },
      limitContext: false,
    });

    expect(host.textContent).toContain('Sonnet 1M context can affect billing');
    expect(host.textContent).toContain('Extra Usage for Sonnet 1M');
    const docsLink = host.querySelector(`a[href="${ANTHROPIC_LONG_CONTEXT_PRICING_URL}"]`);

    expect(docsLink?.textContent).toContain('Anthropic pricing docs');

    act(() => {
      root.unmount();
    });
  });

  it('does not warn standard-context Anthropic Sonnet teammates about Extra Usage', () => {
    const { host, root } = renderMemberDraftRow({
      member: createMemberDraft({
        id: 'member-1',
        name: 'alice',
        roleSelection: 'developer',
        providerId: 'anthropic',
        model: 'sonnet',
      }),
      limitContext: false,
    });

    expect(host.textContent).not.toContain('Anthropic Extra Usage');

    act(() => {
      root.unmount();
    });
  });

  it('temporarily hides gateway settings even when a team name is provided', () => {
    const { host, root } = renderMemberDraftRow({ teamName: 'alpha' });
    const modelButton = host.querySelector<HTMLButtonElement>(
      'button[aria-label="anthropic provider, opus"]'
    )!;
    act(() => {
      modelButton.click();
    });

    expect(host.querySelector('[data-testid="member-gateway-selector"]')).toBeNull();

    act(() => {
      root.unmount();
    });
  });

  it('keeps the plain provider/model selection when no team name is known', () => {
    const { host, root } = renderMemberDraftRow();
    const modelButton = host.querySelector<HTMLButtonElement>(
      'button[aria-label="anthropic provider, opus"]'
    )!;
    act(() => {
      modelButton.click();
    });

    expect(host.textContent).toContain('team-model-selector');
    expect(host.querySelector('[data-testid="member-gateway-selector"]')).toBeNull();

    act(() => {
      root.unmount();
    });
  });

  it('does not duplicate the Sonnet Extra Usage warning for effort-only inherited teammates', () => {
    const { host, root } = renderMemberDraftRow({
      member: createMemberDraft({
        id: 'member-1',
        name: 'alice',
        roleSelection: 'developer',
        providerId: undefined,
        model: '',
        effort: 'max',
      }),
      inheritedProviderId: 'anthropic',
      inheritedModel: 'sonnet[1m]',
      limitContext: false,
    });

    expect(host.textContent).not.toContain('Anthropic Extra Usage');

    act(() => {
      root.unmount();
    });
  });
});

it('does not offer gateway binding for an unsupported Gemini teammate', () => {
  const { host, root } = renderMemberDraftRow({
    teamName: 'alpha',
    member: createMemberDraft({
      id: 'member-1',
      name: 'alice',
      providerId: 'gemini',
      model: 'gemini-test',
    }),
  });
  act(() =>
    host
      .querySelector<HTMLButtonElement>('button[aria-label="gemini provider, gemini-test"]')!
      .click()
  );
  expect(host.textContent).toContain('team-model-selector');
  expect(host.querySelector('[data-testid="member-gateway-selector"]')).toBeNull();
  act(() => root.unmount());
});
