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
  const option = (label: string) =>
    Array.from(document.querySelectorAll<HTMLElement>('[role="option"]')).find(
      (item) => item.textContent === label
    );
  const open = async () => {
    await act(async () => {
      host
        .querySelector('[role="combobox"]')!
        .dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    });
    const control = host.querySelector('[role="combobox"]')!;
    expect(document.getElementById(control.getAttribute('aria-controls')!)).not.toBeNull();
  };
  const select = async (label: string) => {
    await open();
    const control = option(label);
    expect(control).toBeDefined();
    await act(async () => {
      control!.click();
    });
  };
  try {
    await act(async () => root.render(<Harness />));
    expect(host.querySelector('[role="combobox"]')?.getAttribute('aria-label')).toBe(
      'Usage source'
    );
    expect(host.querySelector('[role="tab"]')).toBeNull();
    expect(host.textContent).toContain(
      'Agent Teams AI subscription history can change after delayed settlement.'
    );
    await act(async () => instance.changeLanguage('ru'));
    expect(host.querySelector('[role="combobox"]')?.getAttribute('aria-label')).toBe(
      'Источник запросов'
    );
    expect(host.querySelector('[role="combobox"]')?.textContent).toBe('Agent Teams AI');
    expect(host.textContent).toContain(
      'История подписки Agent Teams AI может измениться после отложенного расчёта.'
    );
    expect(host.textContent).not.toContain('Agent Teams AI subscription history can change');
    await select('Другие');
    expect(onChange).toHaveBeenLastCalledWith('other');
    expect(host.textContent).not.toContain('История подписки Agent Teams AI');
    await select('Все');
    expect(onChange).toHaveBeenLastCalledWith('all');
    await select('Agent Teams AI');
    expect(onChange).toHaveBeenLastCalledWith('gettok');
    expect(onChange).toHaveBeenCalledTimes(3);
  } finally {
    await act(async () => root.unmount());
    host.remove();
  }
});
