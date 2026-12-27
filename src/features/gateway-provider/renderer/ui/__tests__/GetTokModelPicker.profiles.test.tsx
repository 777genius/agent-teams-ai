import React, { act } from 'react';
import { getI18n } from 'react-i18next';
import { createRoot } from 'react-dom/client';

import { LocalizationProvider } from '@features/localization/renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { GetTokModelPane } from '../GetTokModelPicker';

import type { GetTokModelOption, GetTokSnapshot } from '../../../contracts';
import type { GetTokModelPicker } from '../../hooks/useGetTokModelPicker';
import type { Root } from 'react-dom/client';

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
  models: readonly GetTokModelOption[],
  selection: {
    groupId?: string;
    subscriptionId?: string;
    modelId?: string;
    managed?: boolean;
    gatewayUsageRef?: string;
    boundAt?: string;
  } = {}
) {
  const snapshot: GetTokSnapshot = {
    sequence: 1,
    phase: 'connected',
    accountId: '1',
    status: null,
    models: [...models],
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
    managedGatewayUsageRef: selection.gatewayUsageRef,
    managedBoundAt: selection.boundAt,
  } as unknown as GetTokModelPicker;
}

const mountedRoots: Root[] = [];
let restoreLanguage: (() => void) | undefined;

function render(componentPicker: GetTokModelPicker) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  mountedRoots.push(root);
  const i18n = getI18n();
  const view = (value: GetTokModelPicker) => (
    <LocalizationProvider appConfig={null}>
      <GetTokModelPane picker={value} />
    </LocalizationProvider>
  );
  act(() => root.render(view(componentPicker)));
  return {
    container,
    root,
    i18n,
    rerender: (next: GetTokModelPicker) => act(() => root.render(view(next))),
  };
}

function buttons(container: HTMLElement, selector: string): HTMLButtonElement[] {
  return Array.from(container.querySelectorAll<HTMLButtonElement>(selector));
}

beforeEach(async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const languageSpy = vi.spyOn(navigator, 'language', 'get').mockReturnValue('en');
  restoreLanguage = () => languageSpy.mockRestore();
  await getI18n().changeLanguage('en');
});

afterEach(async () => {
  for (const root of mountedRoots.splice(0)) act(() => root.unmount());
  document.body.innerHTML = '';
  await getI18n().changeLanguage('en');
  restoreLanguage?.();
  restoreLanguage = undefined;
  vi.unstubAllGlobals();
});

describe('GetTok native profile selection', () => {
  it('uses a single profile as the hidden default, including for an older catalog without labels', () => {
    const selected = picker([model({ groupName: undefined })]);
    const { container } = render(selected);
    expect(container.querySelector('[data-testid="gettok-profile-selector"]')).toBeNull();
    expect(container.querySelector('[role="tabpanel"]')).toBeNull();
    expect(buttons(container, '[data-testid="gettok-model-option"]')).toHaveLength(1);
    expect(container.textContent).toContain('Same model');
  });

  it('associates each mode tab with its named model panel across keyboard selection', () => {
    const economy = model();
    const standard = model({ groupId: '20', groupName: 'Standard' });
    const selected = picker([economy, standard], { groupId: '20', subscriptionId: '100' });
    const { container } = render(selected);
    const tabs = buttons(container, '[data-testid="gettok-profile-option"]');
    const panels = tabs.map((tab) => {
      const panel = document.getElementById(tab.getAttribute('aria-controls') ?? '');
      expect(panel).not.toBeNull();
      expect(container.contains(panel)).toBe(true);
      expect(panel?.getAttribute('role')).toBe('tabpanel');
      expect(panel?.getAttribute('aria-labelledby')).toBe(tab.id);
      return panel!;
    });
    expect(panels[0].hidden).toBe(true);
    expect(panels[1].hidden).toBe(false);
    expect(buttons(panels[0], '[data-testid="gettok-model-option"]')).toHaveLength(0);
    expect(buttons(panels[1], '[data-testid="gettok-model-option"]')[0].dataset.groupId).toBe('20');
    act(() => tabs[0].dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
    expect(tabs[0].getAttribute('aria-selected')).toBe('true');
    expect(panels[0].hidden).toBe(false);
    expect(panels[1].hidden).toBe(true);
    expect(buttons(panels[0], '[data-testid="gettok-model-option"]')[0].dataset.groupId).toBe('10');
    expect(buttons(panels[1], '[data-testid="gettok-model-option"]')).toHaveLength(0);
    expect(selected.choose).not.toHaveBeenCalled();
  });

  it('keeps the empty catalog status visible without creating orphan tabs or panels', () => {
    const selected = picker([]);
    const { container } = render(selected);
    expect(container.querySelector('[role="tab"]')).toBeNull();
    expect(container.querySelector('[role="tabpanel"]')).toBeNull();
    expect(container.querySelector('[role="status"]')?.textContent).toBe(
      'No eligible models are available for this mode.'
    );
    expect(selected.choose).not.toHaveBeenCalled();
  });

  it.each(
    [
      { label: 'missing', groupName: undefined, unavailable: false },
      { label: 'blank', groupName: ' ', unavailable: true },
      { label: 'overlong', groupName: 'x'.repeat(121), unavailable: true },
      { label: 'conflicting', groupName: 'Budget', unavailable: true },
    ].flatMap((entry) => [
      { ...entry, order: 'before' },
      { ...entry, order: 'after' },
    ])
  )(
    'resolves a $label label $order the named row consistently',
    ({ groupName, unavailable, order }) => {
      const named = model();
      const other = model({ id: 'other-model', groupName });
      const rows = order === 'before' ? [other, named] : [named, other];
      const selected = picker([...rows, model({ groupId: '20', groupName: 'Standard' })]);
      const { container } = render(selected);
      const alert = container.querySelector('[data-testid="gettok-profile-unavailable"]');
      const options = buttons(container, '[data-testid="gettok-model-option"]');
      if (unavailable) {
        expect(alert).not.toBeNull();
        expect(options).toHaveLength(0);
      } else {
        expect(alert).toBeNull();
        expect(
          buttons(container, '[data-testid="gettok-profile-option"]').map((tab) => tab.textContent)
        ).toEqual(['Economy', 'Standard']);
        expect(options).toHaveLength(2);
      }
      expect(selected.choose).not.toHaveBeenCalled();
    }
  );

  it('restores a named profile and filters identical model IDs by exact group', async () => {
    const economy = model({ groupId: '10', groupName: 'Economy', subscriptionId: '100' });
    const standard = model({ groupId: '20', groupName: 'Standard', subscriptionId: '200' });
    const selected = picker([economy, standard], { groupId: '20', subscriptionId: '200' });
    const { container } = render(selected);
    expect(container.querySelector('[data-testid="gettok-profile-selector"]')).not.toBeNull();
    expect(container.textContent).toContain('Economy');
    expect(container.textContent).toContain('Standard');
    expect(buttons(container, '[data-testid="gettok-model-option"]')[0].dataset.groupId).toBe('20');
    const economyTab = buttons(container, '[data-testid="gettok-profile-option"]').find(
      (button) => button.textContent?.trim() === 'Economy'
    );
    expect(economyTab).toBeDefined();
    await act(async () =>
      economyTab!.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }))
    );
    const options = buttons(container, '[data-testid="gettok-model-option"]');
    expect(options).toHaveLength(1);
    expect(options[0].dataset.groupId).toBe('10');
    expect(options[0].dataset.subscriptionId).toBe('100');
    await act(async () => options[0].click());
    expect(selected.choose).toHaveBeenCalledWith(economy);
  });

  it('keeps an explicit browsing mode when the catalog refreshes', () => {
    const economy = model();
    const standard = model({ groupId: '20', groupName: 'Standard' });
    const saved = { managed: true, groupId: '20', subscriptionId: '100', modelId: 'same-model' };
    const selected = picker([economy, standard], saved);
    const { container, rerender } = render(selected);
    const tab = buttons(container, '[data-testid="gettok-profile-option"]')[0];
    act(() => tab.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 })));
    expect(buttons(container, '[data-testid="gettok-model-option"]')[0].dataset.groupId).toBe('10');
    const refreshed = picker([{ ...economy }, { ...standard }], saved);
    rerender(refreshed);
    expect(buttons(container, '[data-testid="gettok-model-option"]')[0].dataset.groupId).toBe('10');
    expect(selected.choose).not.toHaveBeenCalled();
    expect(refreshed.choose).not.toHaveBeenCalled();
  });

  it.each([
    { field: 'boundAt', replacement: { boundAt: '2026-12-13T00:00:01Z' } },
    { field: 'gatewayUsageRef', replacement: { gatewayUsageRef: 'replacement-source' } },
  ])('restores the saved mode when its $field receipt identity changes', ({ replacement }) => {
    const models = [model(), model({ groupId: '20', groupName: 'Standard' })];
    const saved = {
      managed: true,
      groupId: '20',
      subscriptionId: '100',
      modelId: 'same-model',
      gatewayUsageRef: 'original-source',
      boundAt: '2026-12-13T00:00:00Z',
    };
    const selected = picker(models, saved);
    const { container, rerender } = render(selected);
    const tab = buttons(container, '[data-testid="gettok-profile-option"]')[0];
    act(() => tab.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 })));
    const refreshed = picker(
      models.map((entry) => ({ ...entry })),
      { ...saved }
    );
    rerender(refreshed);
    expect(buttons(container, '[data-testid="gettok-model-option"]')[0].dataset.groupId).toBe('10');
    const replaced = picker(models, { ...saved, ...replacement });
    rerender(replaced);
    expect(buttons(container, '[data-testid="gettok-model-option"]')[0].dataset.groupId).toBe('20');
    for (const value of [selected, refreshed, replaced])
      expect(value.choose).not.toHaveBeenCalled();
  });

  it('restores a late legacy receipt when its model identifies one profile', () => {
    const economy = model({ id: 'economy-model' });
    const standard = model({ id: 'standard-model', groupId: '20', groupName: 'Standard' });
    const initial = picker([economy, standard]);
    const { container, rerender } = render(initial);
    expect(buttons(container, '[data-testid="gettok-model-option"]')[0].dataset.groupId).toBe('10');
    const restored = picker([economy, standard], { managed: true, modelId: 'standard-model' });
    rerender(restored);
    expect(buttons(container, '[data-testid="gettok-model-option"]')[0].dataset.groupId).toBe('20');
    expect(restored.choose).not.toHaveBeenCalled();
  });

  it('requires an explicit profile choice when a legacy receipt matches multiple groups', () => {
    const economy = model({ groupId: '10', groupName: 'Economy', subscriptionId: '100' });
    const standard = model({ groupId: '20', groupName: 'Standard', subscriptionId: '200' });
    const selected = picker([economy, standard], { managed: true, modelId: 'same-model' });
    const { container } = render(selected);

    expect(container.querySelector('[data-testid="gettok-profile-reselect"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="gettok-profile-selector"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="gettok-model-list"]')).toBeNull();
    const tabs = buttons(container, '[data-testid="gettok-profile-option"]');
    for (const tab of tabs) {
      expect(tab.getAttribute('aria-selected')).toBe('false');
      const panel = document.getElementById(tab.getAttribute('aria-controls') ?? '');
      expect(panel?.getAttribute('role')).toBe('tabpanel');
      expect(panel?.hidden).toBe(true);
    }
  });

  it('applies a deliberate choice after an ambiguous legacy receipt without changing funding on tab selection', () => {
    const economy = model();
    const standard = model({ groupId: '20', groupName: 'Standard' });
    const selected = picker([economy, standard], { managed: true, modelId: 'same-model' });
    const { container } = render(selected);
    const tab = buttons(container, '[data-testid="gettok-profile-option"]')[1];
    act(() => tab.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
    expect(selected.choose).not.toHaveBeenCalled();
    expect(container.querySelector('[data-testid="gettok-profile-reselect"]')).toBeNull();
    const choice = buttons(container, '[data-testid="gettok-model-option"]')[0];
    expect(choice.dataset.groupId).toBe('20');
    expect(choice.dataset.subscriptionId).toBe('100');
    act(() => choice.click());
    expect(selected.choose).toHaveBeenCalledWith(standard);
  });

  it('requires a new choice when the saved exact profile disappears from a multi-profile catalog', () => {
    const economy = model();
    const standard = model({ groupId: '20', groupName: 'Standard' });
    const saved = { managed: true, groupId: '20', subscriptionId: '100', modelId: 'same-model' };
    const { container, rerender } = render(picker([economy, standard], saved));
    const changed = picker([economy, model({ groupId: '30', groupName: 'Batch' })], saved);
    rerender(changed);
    expect(container.querySelector('[data-testid="gettok-profile-reselect"]')).not.toBeNull();
    expect(buttons(container, '[data-testid="gettok-model-option"]')).toHaveLength(0);
    expect(changed.choose).not.toHaveBeenCalled();
  });

  it('requires an explicit remaining profile before applying a replacement model', () => {
    const economy = model();
    const standard = model({ groupId: '20', groupName: 'Standard' });
    const saved = { managed: true, groupId: '20', subscriptionId: '100', modelId: 'same-model' };
    const { container, rerender } = render(picker([economy, standard], saved));
    const changed = picker([economy], saved);
    rerender(changed);
    expect(container.querySelector('[data-testid="gettok-profile-reselect"]')).not.toBeNull();
    expect(buttons(container, '[data-testid="gettok-model-option"]')).toHaveLength(0);
    const tabs = buttons(container, '[data-testid="gettok-profile-option"]');
    expect(tabs).toHaveLength(1);
    expect(tabs[0].textContent).toBe('Economy');
    expect(tabs[0].getAttribute('aria-selected')).toBe('false');
    const panel = document.getElementById(tabs[0].getAttribute('aria-controls') ?? '');
    expect(panel?.getAttribute('role')).toBe('tabpanel');
    expect(panel?.getAttribute('aria-labelledby')).toBe(tabs[0].id);
    expect(panel?.hidden).toBe(true);
    act(() => tabs[0].dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
    expect(changed.choose).not.toHaveBeenCalled();
    expect(changed.managedGroupId).toBe('20');
    expect(container.querySelector('[data-testid="gettok-profile-reselect"]')).toBeNull();
    const options = buttons(container, '[data-testid="gettok-model-option"]');
    expect(options).toHaveLength(1);
    expect(panel?.hidden).toBe(false);
    expect(panel?.contains(options[0])).toBe(true);
    expect(options[0].dataset.groupId).toBe('10');
    act(() => options[0].click());
    expect(changed.choose).toHaveBeenCalledWith(economy);
  });

  it('does not invent a label when a missing saved pair requires an unnamed remaining profile', () => {
    const selected = picker([model({ groupName: undefined })], {
      managed: true,
      groupId: '20',
      subscriptionId: '100',
      modelId: 'same-model',
    });
    const { container } = render(selected);
    expect(container.querySelector('[data-testid="gettok-profile-unavailable"]')).not.toBeNull();
    expect(buttons(container, '[data-testid="gettok-model-option"]')).toHaveLength(0);
    expect(selected.choose).not.toHaveBeenCalled();
  });

  it('keeps an exact saved single profile implicit on an older catalog without labels', () => {
    const selected = picker([model({ groupName: undefined })], {
      managed: true,
      groupId: '10',
      subscriptionId: '100',
      modelId: 'same-model',
    });
    const { container } = render(selected);
    expect(container.querySelector('[data-testid="gettok-profile-selector"]')).toBeNull();
    expect(container.querySelector('[data-testid="gettok-profile-unavailable"]')).toBeNull();
    expect(buttons(container, '[data-testid="gettok-model-option"]')).toHaveLength(1);
    expect(selected.choose).not.toHaveBeenCalled();
  });

  it('restores saved preferences across a participant round trip without changing funding', () => {
    const models = [model(), model({ groupId: '20', groupName: 'Standard' })];
    const saved = { managed: true, groupId: '20', subscriptionId: '100', modelId: 'same-model' };
    const first = { ...picker(models, saved), participantKey: 'team:first' };
    const { container, rerender } = render(first);
    const tab = buttons(container, '[data-testid="gettok-profile-option"]')[0];
    act(() => tab.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 })));
    const second = { ...picker(models, saved), participantKey: 'team:second' };
    rerender(second);
    expect(buttons(container, '[data-testid="gettok-model-option"]')[0].dataset.groupId).toBe('20');
    expect(second.choose).not.toHaveBeenCalled();
    rerender(first);
    expect(buttons(container, '[data-testid="gettok-model-option"]')[0].dataset.groupId).toBe('20');
    expect(first.choose).not.toHaveBeenCalled();
  });

  it('waits for participant funding before accepting a mode choice', () => {
    const models = [model(), model({ groupId: '20', groupName: 'Standard' })];
    const initial = { ...picker(models), bindingsReady: false, canChoose: false };
    const { container, rerender } = render(initial);
    expect(
      buttons(container, '[data-testid="gettok-profile-option"]').every((tab) => tab.disabled)
    ).toBe(true);
    const restored = picker(models, {
      managed: true,
      groupId: '20',
      subscriptionId: '100',
      modelId: 'same-model',
    });
    rerender(restored);
    expect(
      buttons(container, '[data-testid="gettok-profile-option"]').some((tab) => tab.disabled)
    ).toBe(false);
    expect(buttons(container, '[data-testid="gettok-model-option"]')[0].dataset.groupId).toBe('20');
    expect(initial.choose).not.toHaveBeenCalled();
    expect(restored.choose).not.toHaveBeenCalled();
  });

  it('localizes mode guidance while preserving backend profile names', async () => {
    const selected = picker([
      model({ groupName: 'Budget route' }),
      model({ groupId: '20', groupName: 'Premium route' }),
    ]);
    const { container, i18n } = render(selected);
    expect(container.querySelector('[role="tablist"]')?.getAttribute('aria-label')).toBe(
      'Usage mode'
    );
    await act(async () => i18n.changeLanguage('ru'));
    expect(container.querySelector('[role="tablist"]')?.getAttribute('aria-label')).toBe(
      'Режим использования'
    );
    expect(container.textContent).toContain('Budget route');
    expect(container.textContent).toContain('Premium route');
    expect(container.textContent).toContain('Выберите модель, чтобы применить этот режим.');
  });

  it('keeps unavailable models disabled in the chosen profile', () => {
    const selected = picker([model({ available: false, reason: 'Plan expired.' })]);
    const { container } = render(selected);
    const option = buttons(container, '[data-testid="gettok-model-option"]')[0];
    expect(option.disabled).toBe(true);
    expect(container.textContent).toContain('Plan expired.');
    act(() => option.click());
    expect(selected.choose).not.toHaveBeenCalled();
  });

  it.each([
    [
      'missing',
      [
        model({ groupName: undefined }),
        model({ groupId: '20', subscriptionId: '200', groupName: undefined }),
      ],
    ],
    [
      'duplicate',
      [
        model({ groupName: 'Same' }),
        model({ groupId: '20', subscriptionId: '200', groupName: ' same ' }),
      ],
    ],
  ] as const)('fails closed when multiple profile labels are %s or ambiguous', (_kind, models) => {
    const selected = picker(models);
    const { container } = render(selected);
    expect(container.querySelector('[data-testid="gettok-profile-unavailable"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="gettok-model-list"]')).toBeNull();
    expect(buttons(container, '[data-testid="gettok-model-option"]')).toHaveLength(0);
  });
});
