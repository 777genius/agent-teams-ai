import React, { act } from 'react';
import { createRoot } from 'react-dom/client';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { GetTokOrdinaryProviderActivation } from './GetTokOrdinaryProviderActivation';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('explicit ordinary provider activation after GetTok inspection', () => {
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
          <GetTokOrdinaryProviderActivation
            provider="codex"
            disabled
            onActivate={activate}
          />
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
