import { act } from 'react';
import { createRoot } from 'react-dom/client';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { summarizeProductionTarget } from '../../../src/features/pr-monitor/contracts';
import { ProductionTargetSettings } from '../../../src/features/pr-monitor/renderer/ui/ProductionTargetSettings';

import type { ProductionTargetConfig } from '../../../src/features/pr-monitor/contracts';

const configuration: ProductionTargetConfig = {
  version: 1,
  environment: 'production',
  registry: { image: 'test/application', tagMode: 'release-date-short-sha' },
  health: {
    url: 'https://health.example.org/status',
    commitField: 'revision',
    healthyField: 'ready',
  },
  deployment: { workflowId: 7, jobNames: ['Publish'] },
};

let host: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
const apply = vi.fn<(value: ProductionTargetConfig | null) => Promise<void>>();

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  apply.mockReset().mockResolvedValue(undefined);
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

function disclosure() {
  const trigger = [...host.querySelectorAll<HTMLButtonElement>('button[aria-expanded]')].find(
    (button) => button.textContent?.startsWith('Production target')
  );
  expect(trigger).toBeDefined();
  return trigger!;
}

async function mount(config: ProductionTargetConfig, open = true) {
  const target = summarizeProductionTarget(config);
  await act(async () => {
    root.render(
      <ProductionTargetSettings
        key={JSON.stringify(target)}
        target={target}
        busy={false}
        onApply={apply}
      />
    );
  });
  if (open && disclosure().getAttribute('aria-expanded') !== 'true')
    await act(async () => disclosure().click());
}

async function edit(name: string, value: string) {
  const field = host.querySelector<HTMLInputElement | HTMLTextAreaElement>(`[name="${name}"]`);
  expect(field).not.toBeNull();
  const prototype =
    field instanceof HTMLTextAreaElement
      ? HTMLTextAreaElement.prototype
      : HTMLInputElement.prototype;
  await act(async () => {
    Object.getOwnPropertyDescriptor(prototype, 'value')!.set!.call(field, value);
    field!.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

async function submit() {
  await act(async () => {
    host
      .querySelector('form')!
      .dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  });
}

describe('editing an active production target', () => {
  it('starts collapsed and retains unapplied edits across the accessible disclosure', async () => {
    await mount(configuration, false);
    const trigger = disclosure();
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(host.querySelector('form')).toBeNull();
    const contentId = trigger.getAttribute('aria-controls');
    expect(contentId).toBeTruthy();
    trigger.focus();
    await act(async () => trigger.click());
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
    expect(document.getElementById(contentId!)?.querySelector('form')).not.toBeNull();
    await edit('production-environment', 'staging');
    await act(async () => trigger.click());
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(apply).not.toHaveBeenCalled();
    await act(async () => trigger.click());
    expect(host.querySelector<HTMLInputElement>('[name="production-environment"]')?.value).toBe(
      'staging'
    );
    await submit();
    expect(apply).toHaveBeenCalledExactlyOnceWith({ ...configuration, environment: 'staging' });
  });

  it('preserves health and tag mapping when changing only deployment timing, including after remount', async () => {
    await mount(configuration);
    expect(host.querySelector<HTMLInputElement>('[name="production-health"]')?.value).toBe(
      configuration.health?.url
    );
    await edit('production-workflow', '42');
    await edit('production-jobs', 'Deploy API\nDeploy web');
    await submit();
    const edited = {
      ...configuration,
      deployment: { workflowId: 42, jobNames: ['Deploy API', 'Deploy web'] },
    };
    expect(apply).toHaveBeenLastCalledWith(edited);
    await mount(edited);
    await submit();
    expect(apply).toHaveBeenLastCalledWith(edited);
    expect(apply).toHaveBeenCalledTimes(2);
  });

  it('still permits an explicit health-source removal without changing the other source settings', async () => {
    await mount(configuration);
    await edit('production-health', '');
    await submit();
    expect(apply).toHaveBeenCalledExactlyOnceWith({ ...configuration, health: null });
  });

  it('adds distinct images without changing health or deployment settings and retains them after remount', async () => {
    await mount(configuration);
    await edit('production-additional-images', 'test/worker\ntest/web');
    await submit();
    const edited: ProductionTargetConfig = {
      ...configuration,
      registry: { ...configuration.registry!, additionalImages: ['test/worker', 'test/web'] },
    };
    expect(apply).toHaveBeenLastCalledWith(edited);
    await mount(edited);
    expect(
      host.querySelector<HTMLTextAreaElement>('[name="production-additional-images"]')?.value
    ).toBe('test/worker\ntest/web');
    await edit('production-workflow', '42');
    await submit();
    expect(apply).toHaveBeenLastCalledWith({
      ...edited,
      deployment: { ...edited.deployment!, workflowId: 42 },
    });
    expect(apply).toHaveBeenCalledTimes(2);
  });

  it('rejects duplicate images and additional images without the primary image', async () => {
    await mount(configuration);
    await edit('production-additional-images', configuration.registry!.image);
    await submit();
    expect(apply).not.toHaveBeenCalled();
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('distinct GHCR images');
    await edit('production-image', '');
    await submit();
    expect(apply).not.toHaveBeenCalled();
  });
});
