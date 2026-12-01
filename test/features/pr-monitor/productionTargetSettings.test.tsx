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

async function mount(config: ProductionTargetConfig) {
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
});
