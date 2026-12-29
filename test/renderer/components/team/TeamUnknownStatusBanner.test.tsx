import React, { act } from 'react';
import { createRoot } from 'react-dom/client';

import { TeamUnknownStatusBanner } from '@renderer/components/team/TeamUnknownStatusBanner';
import { expect, it, vi } from 'vitest';

it('offers only a re-check, which stays busy until the read settles', async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  let settle!: () => void;
  const onRecheck = vi.fn(() => new Promise<void>((resolve) => (settle = resolve)));
  const host = document.createElement('div');
  const root = createRoot(host);
  await act(async () => root.render(<TeamUnknownStatusBanner onRecheck={onRecheck} />));
  const buttons = host.querySelectorAll('button');
  expect(buttons).toHaveLength(1);
  await act(async () => buttons[0].click());
  expect(onRecheck).toHaveBeenCalledTimes(1);
  expect(buttons[0].disabled).toBe(true);
  await act(async () => settle());
  expect(buttons[0].disabled).toBe(false);
  await act(async () => root.unmount());
});
