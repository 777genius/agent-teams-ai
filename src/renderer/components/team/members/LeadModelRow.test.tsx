import React, { act } from 'react';
import { createRoot } from 'react-dom/client';

import { getTeamColorSet } from '@renderer/constants/teamColors';
import { resolveTeamLeadColorName } from '@shared/utils/teamMemberColors';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@renderer/api', () => ({ api: { gatewayProvider: {} } }));

vi.mock('@features/runtime-provider-management/renderer', () => ({
  OpenCodeLocalModelLimitsCard: () => React.createElement('div', null, 'local-model-limits-card'),
  ProviderBrandIcon: ({ provider }: { provider: { providerId: string } }) =>
    React.createElement('span', {
      'data-testid': 'model-source-logo',
      'data-provider-id': provider.providerId,
    }),
}));

vi.mock('@renderer/components/common/ProviderBrandLogo', () => ({
  ProviderBrandLogo: () => React.createElement('span', { 'data-testid': 'provider-logo' }),
}));

vi.mock('@renderer/components/team/dialogs/EffortLevelSelector', () => ({
  EffortLevelSelector: ({ id }: { id?: string }) =>
    React.createElement('div', { id }, 'effort-selector'),
}));

vi.mock('@renderer/components/team/dialogs/LimitContextCheckbox', () => ({
  LimitContextCheckbox: ({ disabled, scopeLabel }: { disabled?: boolean; scopeLabel?: string }) =>
    React.createElement(
      'div',
      null,
      ['limit-context', scopeLabel, disabled ? 'disabled' : 'enabled'].filter(Boolean).join(' ')
    ),
}));

vi.mock('@renderer/components/ui/button', () => ({
  Button: ({
    children,
    className,
    onClick,
    disabled,
    'aria-expanded': ariaExpanded,
    'aria-label': ariaLabel,
  }: {
    children: React.ReactNode;
    className?: string;
    onClick?: React.MouseEventHandler<HTMLButtonElement>;
    disabled?: boolean;
    'aria-expanded'?: boolean;
    'aria-label'?: string;
  }) =>
    React.createElement(
      'button',
      {
        className,
        disabled,
        onClick,
        type: 'button',
        'aria-expanded': ariaExpanded,
        'aria-label': ariaLabel,
      },
      children
    ),
}));

vi.mock('@renderer/components/team/dialogs/TeamModelSelector', () => ({
  formatTeamModelSummary: (providerId: string, model: string, effort?: string) =>
    [providerId, model || 'Default', effort].filter(Boolean).join(' · '),
  getProviderScopedTeamModelLabel: (_providerId: string, model: string) => model || 'Default',
  getTeamEffortLabel: (effort: string) => effort || 'Default',
  getTeamProviderLabel: (providerId: string) => providerId,
  TeamModelSelector: ({
    onProviderChange,
    onValueChange,
    onRuntimeSelectionChange,
  }: {
    onProviderChange: (providerId: string) => void;
    onValueChange: (model: string) => void;
    onRuntimeSelectionChange?: (providerId: string, model: string) => void;
  }) =>
    React.createElement(
      'div',
      { 'data-testid': 'team-model-selector' },
      React.createElement(
        'button',
        { type: 'button', onClick: () => onProviderChange('codex') },
        'choose-codex'
      ),
      React.createElement(
        'button',
        { type: 'button', onClick: () => onValueChange('gpt-5.6-sol') },
        'choose-model'
      ),
      React.createElement(
        'button',
        { type: 'button', onClick: () => onRuntimeSelectionChange?.('opencode', 'native-only') },
        'choose-gettok'
      )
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

vi.mock('@renderer/components/ui/label', () => ({
  Label: ({
    children,
    ...props
  }: React.LabelHTMLAttributes<HTMLLabelElement> & { children: React.ReactNode }) =>
    React.createElement('label', props, children),
}));

const openCodeDefaultRoute = vi.hoisted(() => ({
  route: null as { label: string; modelLabel: string } | null,
}));
const runtimeDefaultStatus = vi.hoisted(() => ({
  current: null as unknown,
  byProject: {} as Record<string, unknown>,
}));
vi.mock('@renderer/hooks/useEffectiveCliProviderStatus', () => ({
  useEffectiveCliProviderStatus: (
    providerId: string | undefined,
    options?: { projectPath?: string | null }
  ) => ({
    providerStatus: providerId
      ? options?.projectPath
        ? (runtimeDefaultStatus.byProject[options.projectPath] ?? null)
        : runtimeDefaultStatus.current
      : null,
  }),
}));
vi.mock('@renderer/components/team/dialogs/useOpenCodeDefaultRouteLabel', () => ({
  useOpenCodeDefaultRouteLabel: (_projectPath: unknown, enabled = true) =>
    enabled ? openCodeDefaultRoute.route : null,
}));

vi.mock('@renderer/store', () => ({
  useStore: (selector: (state: unknown) => unknown) =>
    selector({
      cliStatus: { providers: [{ providerId: 'anthropic', effectiveDefaultModel: null }] },
      cliProviderStatusLoading: {},
    }),
}));

vi.mock('@renderer/hooks/useTheme', () => ({
  useTheme: () => ({ isLight: false }),
}));

vi.mock('@renderer/utils/teamModelCatalog', () => ({
  getTeamModelSourceBadgeLabel: (_providerId: string, model: string) =>
    model.split('/')[0] || undefined,
  isAnthropicHaikuTeamModel: () => false,
  isAnthropicSonnetOneMillionContextTeamModel: (model: string | undefined) =>
    model === 'sonnet[1m]' || model === 'claude-sonnet-4-6' || model === 'claude-sonnet-4-6[1m]',
}));

vi.mock('../../ui/button', () => ({
  Button: ({
    children,
    className,
    onClick,
    disabled,
    'aria-label': ariaLabel,
  }: {
    children: React.ReactNode;
    className?: string;
    onClick?: React.MouseEventHandler<HTMLButtonElement>;
    disabled?: boolean;
    'aria-label'?: string;
  }) =>
    React.createElement(
      'button',
      { className, disabled, onClick, type: 'button', 'aria-label': ariaLabel },
      children
    ),
}));

import { FLAT_ROSTER_GRID_COLUMNS } from './flatRosterLayout';
import { ANTHROPIC_LONG_CONTEXT_PRICING_URL, LeadModelRow } from './LeadModelRow';

function renderLeadModelRow(overrides: Partial<React.ComponentProps<typeof LeadModelRow>> = {}): {
  host: HTMLDivElement;
  root: ReturnType<typeof createRoot>;
} {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);

  act(() => {
    root.render(
      React.createElement(LeadModelRow, {
        providerId: 'anthropic',
        model: 'opus',
        effort: 'medium',
        limitContext: false,
        onProviderChange: () => undefined,
        onModelChange: () => undefined,
        onEffortChange: () => undefined,
        onLimitContextChange: () => undefined,
        syncModelsWithTeammates: true,
        onSyncModelsWithTeammatesChange: () => undefined,
        ...overrides,
      })
    );
  });

  return { host, root };
}

describe('LeadModelRow', () => {
  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  });

  afterEach(() => {
    document.body.innerHTML = '';
    openCodeDefaultRoute.route = null;
    runtimeDefaultStatus.current = null;
    runtimeDefaultStatus.byProject = {};
  });

  it('forwards the complete GetTok selection as one lead operation', () => {
    const onProviderChange = vi.fn();
    const onModelChange = vi.fn();
    const onRuntimeSelectionChange = vi.fn();
    const onSyncModelsWithTeammatesChange = vi.fn();
    const { host, root } = renderLeadModelRow({
      onProviderChange,
      onModelChange,
      onRuntimeSelectionChange,
      onSyncModelsWithTeammatesChange,
    });
    act(() =>
      host.querySelector<HTMLButtonElement>('[aria-label="anthropic provider, opus"]')!.click()
    );
    const choice = Array.from(host.querySelectorAll('button')).find(
      (button) => button.textContent === 'choose-gettok'
    );
    expect(choice).toBeDefined();
    act(() => choice!.click());
    expect(onSyncModelsWithTeammatesChange).toHaveBeenCalledExactlyOnceWith(false);
    expect(onSyncModelsWithTeammatesChange).toHaveBeenCalledBefore(onRuntimeSelectionChange);
    expect(onRuntimeSelectionChange).toHaveBeenCalledExactlyOnceWith('opencode', 'native-only');
    expect(onProviderChange).not.toHaveBeenCalled();
    expect(onModelChange).not.toHaveBeenCalled();
    act(() => root.unmount());
  });

  it('clears inherited relaunch sync when the visible sync checkbox is already off', () => {
    const onSyncModelsWithTeammatesChange = vi.fn();
    const onRuntimeSelectionChange = vi.fn();
    const { host, root } = renderLeadModelRow({
      syncModelsWithTeammates: false,
      onSyncModelsWithTeammatesChange,
      onRuntimeSelectionChange,
    });
    act(() =>
      host.querySelector<HTMLButtonElement>('[aria-label="anthropic provider, opus"]')!.click()
    );
    const choice = Array.from(host.querySelectorAll('button')).find(
      (button) => button.textContent === 'choose-gettok'
    );
    expect(choice).toBeDefined();
    act(() => choice!.click());
    expect(onSyncModelsWithTeammatesChange).toHaveBeenCalledExactlyOnceWith(false);
    expect(onSyncModelsWithTeammatesChange).toHaveBeenCalledBefore(onRuntimeSelectionChange);
    expect(onRuntimeSelectionChange).toHaveBeenCalledExactlyOnceWith('opencode', 'native-only');
    act(() => root.unmount());
  });

  it.each([false, true])('normalizes a restored GetTok lead with sync=%s', (syncEnabled) => {
    const onSyncModelsWithTeammatesChange = vi.fn();
    const { host, root } = renderLeadModelRow({
      providerId: 'opencode',
      model: 'gateway-team-lead-0123456789ab/fixture-model',
      gatewayBindings: {
        teamName: 'alpha',
        bindings: [
          {
            teamName: 'alpha',
            memberName: 'team-lead',
            profileId: 'profile',
            profileDisplayName: 'GetTok',
            gatewayUsageRef: 'ref-lead',
            boundAt: '2026-12-06T00:00:00Z',
            credentialStatus: 'ready',
            managedModelRoute: 'gateway-team-lead-0123456789ab/fixture-model',
            managedSaved: true,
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
      syncModelsWithTeammates: syncEnabled,
      onSyncModelsWithTeammatesChange,
    });
    const sync = host.querySelector<HTMLInputElement>('#sync-models-with-lead');
    expect(sync?.checked).toBe(false);
    expect(sync?.disabled).toBe(true);
    const help = host.querySelector<HTMLButtonElement>(
      'button[aria-label="Agent Teams AI subscription requires a separate model and funding for each participant."]'
    );
    expect(help).not.toBeNull();
    expect(help?.closest('[title]')).toBeNull();
    act(() => help?.focus());
    expect(document.activeElement).toBe(help);
    expect(help?.getAttribute('data-state')).not.toBe('closed');
    expect(onSyncModelsWithTeammatesChange).toHaveBeenCalledTimes(syncEnabled ? 1 : 0);
    if (syncEnabled) expect(onSyncModelsWithTeammatesChange).toHaveBeenCalledWith(false);
    act(() => sync?.click());
    expect(onSyncModelsWithTeammatesChange).toHaveBeenCalledTimes(syncEnabled ? 1 : 0);
    act(() => root.unmount());
  });

  it('allows ordinary lead sync with the saved GetTok receipt staged for detach', () => {
    const onSyncModelsWithTeammatesChange = vi.fn();
    const { host, root } = renderLeadModelRow({
      providerId: 'anthropic',
      model: 'opus',
      gatewayBindings: {
        teamName: 'alpha',
        bindings: [
          {
            teamName: 'alpha',
            memberName: 'team-lead',
            profileId: 'profile',
            profileDisplayName: 'GetTok',
            gatewayUsageRef: 'ref-lead',
            boundAt: '2026-12-06T00:00:00Z',
            credentialStatus: 'ready',
            managedModelRoute: 'gateway-team-lead-0123456789ab/fixture-model',
            managedSaved: true,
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
        isDetachStaged: () => true,
      },
      syncModelsWithTeammates: true,
      onSyncModelsWithTeammatesChange,
    });
    const sync = host.querySelector<HTMLInputElement>('#sync-models-with-lead');
    expect(sync?.checked).toBe(true);
    expect(sync?.disabled).toBe(false);
    expect(onSyncModelsWithTeammatesChange).not.toHaveBeenCalled();
    act(() => root.unmount());
  });

  it('shows the runtime-confirmed Anthropic Default with its full accessible id', () => {
    runtimeDefaultStatus.current = {
      providerId: 'anthropic',
      supported: true,
      verificationState: 'verified',
      statusCheckOutcome: 'authoritative',
      effectiveDefaultModel: 'gateway/long-custom-model-id',
    };
    const { host, root } = renderLeadModelRow({ model: '' });
    const trigger = host.querySelector('button[aria-label*="Default"]');
    expect(trigger?.textContent).toContain('gateway/long-custom-model-id · Default');
    expect(trigger?.getAttribute('aria-label')).toContain('Default - gateway/long-custom-model-id');
    expect(trigger?.querySelector('span.truncate')).not.toBeNull();
    act(() => root.unmount());
  });

  it('uses the launch project default on the collapsed lead trigger', () => {
    const status = (model: string) => ({
      providerId: 'anthropic',
      supported: true,
      verificationState: 'verified',
      statusCheckOutcome: 'authoritative',
      effectiveDefaultModel: model,
    });
    runtimeDefaultStatus.current = status('global/wrong-default');
    runtimeDefaultStatus.byProject['/test-fixtures/project-a'] = status('project-a/model');
    runtimeDefaultStatus.byProject['/test-fixtures/project-b'] = status('project-b/model');
    const { host, root } = renderLeadModelRow({
      model: '',
      projectPath: '/test-fixtures/project-b',
    });
    expect(host.querySelector('button[aria-label*="Default"]')?.textContent).toContain(
      'project-b/model'
    );
    expect(host.textContent).not.toContain('global/wrong-default');
    expect(host.textContent).not.toContain('project-a/model');
    act(() => root.unmount());
  });

  it('hides the configured editor without unmounting it on collapse', () => {
    const { host, root } = renderLeadModelRow();
    const trigger = host.querySelector<HTMLButtonElement>(
      '[aria-label="anthropic provider, opus"]'
    )!;
    act(() => trigger.click());
    const effort = host.querySelector('#lead-effort');
    expect(effort).not.toBeNull();
    expect(effort?.closest('[hidden]')).toBeNull();

    act(() => trigger.click());

    expect(host.querySelector('#lead-effort')).toBe(effort);
    expect(effort?.closest('[hidden]')).not.toBeNull();
    act(() => root.unmount());
  });

  it('keeps an explicit lead selection when a runtime default is available', () => {
    runtimeDefaultStatus.current = {
      providerId: 'anthropic',
      supported: true,
      verificationState: 'verified',
      statusCheckOutcome: 'authoritative',
      effectiveDefaultModel: 'gateway/default',
    };
    const { host, root } = renderLeadModelRow({ model: 'sonnet' });
    expect(host.textContent).not.toContain('gateway/default');
    expect(host.querySelector('button[aria-label*="sonnet"]')).not.toBeNull();
    act(() => root.unmount());
  });

  it('shows the concrete OpenCode route on a Default lead trigger', () => {
    openCodeDefaultRoute.route = { label: 'big-pickle (OpenCode Zen)', modelLabel: 'big-pickle' };
    const { host, root } = renderLeadModelRow({ providerId: 'opencode', model: '' });

    const trigger = host.querySelector('button[aria-label*="Default"]');
    expect(trigger?.getAttribute('aria-label')).toContain('Default - big-pickle (OpenCode Zen)');
    // The narrow trigger leads with the model so truncation never hides it.
    expect(trigger?.textContent).toContain('big-pickle · Default');

    act(() => root.unmount());
  });

  it('does not show an OpenCode route on a non-OpenCode Default lead', () => {
    openCodeDefaultRoute.route = { label: 'big-pickle (OpenCode Zen)', modelLabel: 'big-pickle' };
    const { host, root } = renderLeadModelRow({ providerId: 'codex', model: '' });

    expect(host.textContent).not.toContain('big-pickle');

    act(() => root.unmount());
  });

  it('keeps a plain Default trigger until the OpenCode default is known', () => {
    const { host, root } = renderLeadModelRow({ providerId: 'opencode', model: '' });

    expect(host.textContent).not.toContain('Default - ');

    act(() => root.unmount());
  });

  it('keeps the model selector open while provider and model choices update', () => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    const Harness = (): React.JSX.Element => {
      const [providerId, setProviderId] = React.useState<'anthropic' | 'codex'>('anthropic');
      const [model, setModel] = React.useState('opus');
      return (
        <LeadModelRow
          providerId={providerId}
          model={model}
          effort="medium"
          limitContext={false}
          onProviderChange={(provider) => setProviderId(provider as 'anthropic' | 'codex')}
          onModelChange={setModel}
          onEffortChange={() => undefined}
          onLimitContextChange={() => undefined}
          syncModelsWithTeammates
          onSyncModelsWithTeammatesChange={() => undefined}
        />
      );
    };

    act(() => root.render(<Harness />));
    const opener = host.querySelector<HTMLButtonElement>('[aria-label="anthropic provider, opus"]');
    expect(opener).not.toBeNull();
    act(() => opener!.click());
    expect(host.querySelector('[data-testid="team-model-selector"]')).not.toBeNull();

    const providerControl = Array.from(host.querySelectorAll('button')).find(
      (button) => button.textContent === 'choose-codex'
    );
    expect(providerControl).toBeDefined();
    act(() => providerControl!.click());
    expect(host.querySelector('[aria-label="codex provider, opus"]')).not.toBeNull();
    expect(host.querySelector('[data-testid="team-model-selector"]')).not.toBeNull();
    const modelControl = Array.from(host.querySelectorAll('button')).find(
      (button) => button.textContent === 'choose-model'
    );
    expect(modelControl).toBeDefined();
    act(() => modelControl!.click());
    expect(host.querySelector('[aria-label="codex provider, gpt-5.6-sol"]')).not.toBeNull();
    expect(host.querySelector('[data-testid="team-model-selector"]')).not.toBeNull();

    act(() => root.unmount());
  });

  it('uses the canonical team-lead color for the preview stripe', () => {
    const { host, root } = renderLeadModelRow();

    const stripe = host.querySelector('[aria-hidden="true"]');
    const expectedBorder = getTeamColorSet(resolveTeamLeadColorName()).border;

    expect(host.textContent).toContain('lead');
    expect(host.textContent).toContain('Team Lead');
    expect(stripe?.getAttribute('style')).toContain(expectedBorder);

    act(() => {
      root.unmount();
    });
  });

  it('shows the concrete OpenCode source logo for a selected source model', () => {
    const { host, root } = renderLeadModelRow({
      providerId: 'opencode',
      model: 'cursor-acp/auto',
    });

    expect(
      host.querySelector('[data-testid="model-source-logo"]')?.getAttribute('data-provider-id')
    ).toBe('cursor-acp');

    act(() => {
      root.unmount();
    });
  });

  it('keeps the Team Lead role static in the flat roster layout', () => {
    const { host, root } = renderLeadModelRow({ layoutVariant: 'flat' });
    const row = host.querySelector<HTMLElement>('[data-role="lead-row"]')!;
    const columns = Array.from(row.children);

    expect(host.textContent).toContain('Team Lead');
    expect(host.querySelector('[role="combobox"]')).toBeNull();
    expect(row.className).toContain(FLAT_ROSTER_GRID_COLUMNS);
    expect(columns[2]?.textContent).toBe('Team Lead');
    expect(columns[3]?.textContent).toContain('Sync model with teammates');

    act(() => {
      root.unmount();
    });
  });

  it('warns that unchecked 200K limit can affect Sonnet 1M billing by plan/runtime', () => {
    const { host, root } = renderLeadModelRow({
      providerId: 'anthropic',
      model: 'sonnet[1m]',
      limitContext: false,
    });

    expect(host.textContent).toContain('Sonnet 1M context can affect billing');
    expect(host.textContent).toContain('standard API pricing');
    expect(host.textContent).toContain('Extra Usage for Sonnet 1M');
    const docsLink = host.querySelector(`a[href="${ANTHROPIC_LONG_CONTEXT_PRICING_URL}"]`);

    expect(docsLink?.textContent).toContain('Anthropic pricing docs');
    expect(docsLink?.getAttribute('target')).toBe('_blank');
    expect(docsLink?.getAttribute('rel')).toBe('noreferrer');

    act(() => {
      root.unmount();
    });
  });

  it('does not show the Sonnet Extra Usage warning when 200K limit is enabled', () => {
    const { host, root } = renderLeadModelRow({
      providerId: 'anthropic',
      model: 'sonnet[1m]',
      limitContext: true,
    });

    expect(host.textContent).not.toContain('Anthropic Extra Usage');

    act(() => {
      root.unmount();
    });
  });

  it('does not show the Sonnet Extra Usage warning for standard-context Sonnet', () => {
    const { host, root } = renderLeadModelRow({
      providerId: 'anthropic',
      model: 'sonnet',
      limitContext: false,
    });

    expect(host.textContent).not.toContain('Anthropic Extra Usage');

    act(() => {
      root.unmount();
    });
  });

  it('warns for native 1M Sonnet launch ids without an explicit suffix', () => {
    const { host, root } = renderLeadModelRow({
      providerId: 'anthropic',
      model: 'claude-sonnet-4-6',
      limitContext: false,
    });

    expect(host.textContent).toContain('Sonnet 1M context can affect billing');

    act(() => {
      root.unmount();
    });
  });

  it('shows the team-wide Anthropic context control when only teammates use Anthropic', () => {
    const { host, root } = renderLeadModelRow({
      providerId: 'codex',
      model: 'gpt-5.4',
      showAnthropicContextLimit: true,
    });

    const modelButton = host.querySelector<HTMLButtonElement>(
      'button[aria-label="codex provider, gpt-5.4"]'
    )!;
    act(() => {
      modelButton.click();
    });

    expect(host.textContent).toContain('limit-context Anthropic team-wide');
    expect(host.textContent).toContain(
      'The 200K context limit is team-wide for Anthropic runtimes'
    );

    act(() => {
      root.unmount();
    });
  });

  it('honors the explicit disabled state for the Anthropic context control', () => {
    const { host, root } = renderLeadModelRow({
      providerId: 'anthropic',
      model: 'haiku',
      disableAnthropicContextLimit: true,
    });

    const modelButton = host.querySelector<HTMLButtonElement>(
      'button[aria-label="anthropic provider, haiku"]'
    )!;
    act(() => {
      modelButton.click();
    });

    expect(host.textContent).toContain('limit-context disabled');

    act(() => {
      root.unmount();
    });
  });

  it('shows local OpenCode limit controls inside OpenCode provider settings after effort', () => {
    const { host, root } = renderLeadModelRow({
      providerId: 'opencode',
      model: 'local/model',
      showAnthropicContextLimit: false,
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
});
