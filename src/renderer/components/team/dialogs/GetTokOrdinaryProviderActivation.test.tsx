import React, { act } from 'react';
import { getI18n, I18nextProvider } from 'react-i18next';
import { createRoot } from 'react-dom/client';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { GetTokOrdinaryProviderActivation } from './GetTokOrdinaryProviderActivation';

afterEach(() => {
  vi.unstubAllGlobals();
});

beforeEach(async () => {
  await getI18n().changeLanguage('en');
});

describe('explicit ordinary provider activation after GetTok inspection', () => {
  it('updates the notice and explicit action when the app language changes', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const instance = getI18n();
    const container = document.createElement('div');
    const root = createRoot(container);
    const activate = vi.fn();
    try {
      await act(async () =>
        root.render(
          <I18nextProvider i18n={instance}>
            <GetTokOrdinaryProviderActivation
              provider="codex"
              disabled={false}
              onActivate={activate}
            />
          </I18nextProvider>
        )
      );
      expect(container.textContent).toContain(
        'Inspecting Codex does not remove Agent Teams AI subscription funding.'
      );
      await act(async () => instance.changeLanguage('ru'));
      expect(container.textContent).toContain(
        'Просмотр Codex не отключает оплату через подписку Agent Teams AI.'
      );
      expect(container.querySelector('button')?.textContent).toBe('Использовать Codex');
      expect(activate).not.toHaveBeenCalled();
    } finally {
      await act(async () => root.unmount());
    }
  });

  it.each([
    ['anthropic', 'Claude'],
    ['codex', 'Codex'],
    ['opencode', 'OpenCode'],
  ] as const)(
    'shows an explicit Use %s action rather than switching on tab focus',
    (provider, label) => {
      vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
      const container = document.createElement('div');
      const root = createRoot(container);
      const activate = vi.fn();
      try {
        act(() => {
          root.render(
            <GetTokOrdinaryProviderActivation
              provider={provider}
              disabled={false}
              onActivate={activate}
            />
          );
        });
        expect(activate).not.toHaveBeenCalled();
        const button = container.querySelector('button');
        expect(button?.textContent).toBe(`Use ${label}`);
        act(() => button?.click());
        expect(activate).toHaveBeenCalledOnce();
      } finally {
        act(() => root.unmount());
      }
    }
  );

  it('omits activation outside managed inspection and blocks disabled transitions', () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const container = document.createElement('div');
    const root = createRoot(container);
    const activate = vi.fn();
    try {
      act(() =>
        root.render(
          <GetTokOrdinaryProviderActivation
            provider={null}
            disabled={false}
            onActivate={activate}
          />
        )
      );
      expect(container.querySelector('button')).toBeNull();
      act(() =>
        root.render(
          <GetTokOrdinaryProviderActivation provider="codex" disabled onActivate={activate} />
        )
      );
      const button = container.querySelector('button');
      expect(button?.disabled).toBe(true);
      act(() => button?.click());
      expect(activate).not.toHaveBeenCalled();
    } finally {
      act(() => root.unmount());
    }
  });
});
