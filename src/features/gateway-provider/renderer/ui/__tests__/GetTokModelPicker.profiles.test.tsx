import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { GetTokModelPane } from '../GetTokModelPicker';

import type { GetTokModelPicker } from '../../hooks/useGetTokModelPicker';
import type { GetTokModelOption, GetTokSnapshot } from '../../../contracts';

vi.mock('../GetTokSubscriptionStatus', () => ({
  GetTokSubscriptionStatus: () => <div data-testid="gettok-subscription-status" />,
}));

function model(overrides: Partial<GetTokModelOption> = {}): GetTokModelOption {
  return {
    id: 'same-model',
    displayName: 'Same model',
    groupId: '10',
    groupName: 'Economy',
    subscriptionId: '100',
    runtimeId: 'opencode',
    available: true,
    reason: null,
    ...overrides,
  };
}

function picker(
  models: GetTokModelOption[],
  selection: { groupId?: string; subscriptionId?: string; modelId?: string; managed?: boolean } = {}
) {
  const snapshot: GetTokSnapshot = {
    sequence: 1,
    phase: 'connected',
    accountId: '1',
    status: null,
    models,
    refreshing: false,
    stale: false,
    message: null,
  };
  return {
    snapshot,
    signIn: vi.fn(),
    cancel: vi.fn(),
    disconnect: vi.fn(),
    refresh: vi.fn(),
    openPortal: vi.fn(),
    choose: vi.fn(async () => undefined),
    busy: false,
    error: null,
    bindingsReady: true,
    canChoose: true,
    managed: selection.managed ?? false,
    managedGroupId: selection.groupId,
    managedSubscriptionId: selection.subscriptionId,
    managedModelId: selection.modelId,
  } as unknown as GetTokModelPicker;
}

function render(componentPicker: GetTokModelPicker) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => root.render(<GetTokModelPane picker={componentPicker} />));
  return { container, root };
}

function buttons(container: HTMLElement, selector: string): HTMLButtonElement[] {
  return Array.from(container.querySelectorAll<HTMLButtonElement>(selector));
}

afterEach(() => {
  document.body.innerHTML = '';
});

describe('GetTok native profile selection', () => {
  it('uses a single profile as the hidden default, including for an older catalog without labels', () => {
    const selected = picker([model({ groupName: undefined })]);
    const { container, root } = render(selected);
    expect(container.querySelector('[data-testid="gettok-profile-selector"]')).toBeNull();
    expect(buttons(container, '[data-testid="gettok-model-option"]')).toHaveLength(1);
    expect(container.textContent).toContain('Same model');
    act(() => root.unmount());
  });

  it('restores a named profile and filters identical model IDs by exact group', async () => {
    const economy = model({ groupId: '10', groupName: 'Economy', subscriptionId: '100' });
    const standard = model({ groupId: '20', groupName: 'Standard', subscriptionId: '200' });
    const selected = picker([economy, standard], { groupId: '20', subscriptionId: '200' });
    const { container, root } = render(selected);
    expect(container.querySelector('[data-testid="gettok-profile-selector"]')).not.toBeNull();
    expect(container.textContent).toContain('Economy');
    expect(container.textContent).toContain('Standard');
    expect(buttons(container, '[data-testid="gettok-model-option"]')[0].dataset.groupId).toBe('20');
    const economyTab = buttons(container, '[data-testid="gettok-profile-option"]').find(
      (button) => button.textContent?.trim() === 'Economy'
    );
    expect(economyTab).toBeDefined();
    await act(async () => economyTab!.click());
    const options = buttons(container, '[data-testid="gettok-model-option"]');
    expect(options).toHaveLength(1);
    expect(options[0].dataset.groupId).toBe('10');
    expect(options[0].dataset.subscriptionId).toBe('100');
    await act(async () => options[0].click());
    expect(selected.choose).toHaveBeenCalledWith(economy);
    act(() => root.unmount());
  });

  it('requires an explicit profile choice when a legacy receipt matches multiple groups', () => {
    const economy = model({ groupId: '10', groupName: 'Economy', subscriptionId: '100' });
    const standard = model({ groupId: '20', groupName: 'Standard', subscriptionId: '200' });
    const selected = picker([economy, standard], { managed: true, modelId: 'same-model' });
    const { container, root } = render(selected);

    expect(container.querySelector('[data-testid="gettok-profile-reselect"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="gettok-profile-selector"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="gettok-model-list"]')).toBeNull();

    act(() => root.unmount());
  });

  it.each([
    ['missing', [model({ groupName: undefined }), model({ groupId: '20', subscriptionId: '200', groupName: undefined })]],
    ['duplicate', [model({ groupName: 'Same' }), model({ groupId: '20', subscriptionId: '200', groupName: ' same ' })]],
  ] as const)('fails closed when multiple profile labels are %s or ambiguous', (_kind, models) => {
    const selected = picker(models);
    const { container, root } = render(selected);
    expect(container.querySelector('[data-testid="gettok-profile-unavailable"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="gettok-model-list"]')).toBeNull();
    expect(buttons(container, '[data-testid="gettok-model-option"]')).toHaveLength(0);
    act(() => root.unmount());
  });
});
