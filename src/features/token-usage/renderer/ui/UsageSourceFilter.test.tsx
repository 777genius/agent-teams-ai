import { act, useState } from 'react';
import { I18nextProvider } from 'react-i18next';
import { createRoot } from 'react-dom/client';

import { createI18nextInstance } from '@features/localization/renderer/composition/createI18nextInstance';
import { expect, it, vi } from 'vitest';

import { UsageSourceFilter } from './UsageSourceFilter';

import type { TokenUsageSourceFilter } from '../../contracts';

vi.mock('@renderer/api', () => ({ api: {} }));

it('updates labels and history guidance with the selected locale while keeping filter values stable', async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const instance = createI18nextInstance('en');
  const onChange = vi.fn();
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  function Harness() {
    const [value, setValue] = useState<TokenUsageSourceFilter>('gettok');
    return (
      <I18nextProvider i18n={instance}>
        <UsageSourceFilter
          value={value}
          onChange={(next) => {
            onChange(next);
            setValue(next);
          }}
        />
      </I18nextProvider>
    );
  }
  const tab = (label: string) =>
    Array.from(host.querySelectorAll<HTMLElement>('[role="tab"]')).find(
      (item) => item.textContent === label
    );
  const select = async (label: string) => {
    const control = tab(label);
    expect(control).toBeDefined();
    await act(async () => {
      control!.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }));
    });
  };
  try {
    await act(async () => root.render(<Harness />));
    expect(host.querySelector('[role="tablist"]')?.getAttribute('aria-label')).toBe('Usage source');
    expect(tab('All')).toBeDefined();
    expect(tab('Other')).toBeDefined();
    expect(host.textContent).toContain('GetTok history can change after delayed settlement.');
    await act(async () => instance.changeLanguage('ru'));
    expect(host.querySelector('[role="tablist"]')?.getAttribute('aria-label')).toBe(
      'Источник запросов'
    );
    expect(tab('Все')).toBeDefined();
    expect(tab('Другие')).toBeDefined();
    expect(tab('GetTok')?.getAttribute('aria-selected')).toBe('true');
    expect(host.textContent).toContain(
      'История GetTok может измениться после отложенного расчёта.'
    );
    expect(host.textContent).not.toContain('GetTok history can change');
    await select('Другие');
    expect(onChange).toHaveBeenLastCalledWith('other');
    expect(host.textContent).not.toContain('История GetTok');
    await select('Все');
    expect(onChange).toHaveBeenLastCalledWith('all');
    await select('GetTok');
    expect(onChange).toHaveBeenLastCalledWith('gettok');
    expect(onChange).toHaveBeenCalledTimes(3);
  } finally {
    await act(async () => root.unmount());
    host.remove();
  }
});
