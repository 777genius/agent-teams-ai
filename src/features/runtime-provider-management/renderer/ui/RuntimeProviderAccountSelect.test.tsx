import React, { act } from 'react';
import { createRoot } from 'react-dom/client';

import { expect, it, vi } from 'vitest';

import { RuntimeProviderAccountSelectionNotice } from './RuntimeProviderAccountSelect';

import type { RuntimeProviderAccountChoiceDto } from '../../contracts';

it.each([false, true])(
  'shows a single account notice even when unavailable=%s',
  async (unavailable) => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const choice: RuntimeProviderAccountChoiceDto = {
      label: 'Saved in Agent Teams',
      connectionContextToken: 'TEST-managed-token',
      connected: true,
      unavailable,
      notice: unavailable
        ? 'Restore the saved source, then try again.'
        : 'Existing routes remain available. A new connection is pending.',
    };
    const refresh = vi.fn();
    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);
    try {
      await act(async () =>
        root.render(
          <RuntimeProviderAccountSelectionNotice
            accounts={{
              choices: [choice],
              connectionContextToken: unavailable ? undefined : choice.connectionContextToken,
              requiresSelection: unavailable,
              select: vi.fn(),
              error: null,
              refresh,
            }}
          />
        )
      );
      expect(host.textContent).toContain(choice.notice);
      const retry = [...host.querySelectorAll('button')].find(
        (button) => button.textContent === 'Try again'
      );
      if (unavailable) {
        expect(retry).toBeDefined();
        await act(async () => retry!.click());
        expect(refresh).toHaveBeenCalledOnce();
      } else expect(retry).toBeUndefined();
    } finally {
      await act(async () => root.unmount());
      host.remove();
      vi.unstubAllGlobals();
    }
  }
);

it('does not show the account choice when Main has a default account', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const choices: RuntimeProviderAccountChoiceDto[] = [
    { label: 'OpenCode on this computer', connectionContextToken: 'TEST-native', connected: true },
    {
      label: 'Saved in Agent Teams',
      connectionContextToken: 'TEST-managed',
      connected: true,
      preferred: true,
    },
  ];
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () =>
      root.render(
        <RuntimeProviderAccountSelectionNotice
          accounts={{
            choices,
            connectionContextToken: 'TEST-managed',
            requiresSelection: false,
            select: vi.fn(),
            error: null,
            refresh: vi.fn(),
          }}
        />
      )
    );
    expect(host.querySelector('[data-testid="runtime-provider-account-select"]')).toBeNull();
    expect(host.textContent).not.toContain('OpenCode account');
  } finally {
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});
