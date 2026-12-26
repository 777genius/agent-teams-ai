import React, { act } from 'react';
import { createRoot } from 'react-dom/client';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { LaunchTeamPreparationStatus } from './LaunchTeamPreparationStatus';
import { isProviderAuthorityRefreshing, updateProviderCheck } from './provisioningProviderChecks';

import type { ProvisioningProviderCheck } from './provisioningProviderChecks';
import type { ComponentProps } from 'react';

vi.mock('@features/localization/renderer', () => ({
  useAppTranslation: () => ({ t: (key: string) => key }),
}));

const t = ((key: string) => key) as unknown as ComponentProps<
  typeof LaunchTeamPreparationStatus
>['t'];
const blockers = [
  { providerId: 'opencode' as const, providerStatus: null, detail: 'TEST status unavailable' },
];
const readyCheck: ProvisioningProviderCheck = {
  providerId: 'opencode',
  status: 'ready',
  details: ['TEST-model - verified'],
};

function renderStatus(checks: ProvisioningProviderCheck[]): string {
  const host = document.createElement('div');
  const root = createRoot(host);
  act(() =>
    root.render(
      <LaunchTeamPreparationStatus
        t={t}
        presentedPrepareState="ready"
        effectivePrepare={{ message: 'TEST ready' }}
        isRelaunch={false}
        prepareChecks={checks}
        prepareWarnings={[]}
        setProviderSettingsProviderId={() => undefined}
        teammateRuntimeCompatibility={
          { blocksSubmission: false, checking: false } as ComponentProps<
            typeof LaunchTeamPreparationStatus
          >['teammateRuntimeCompatibility']
        }
        launchAuthorityBlocked
        launchAuthorityBlockers={blockers}
        launchAuthorityBlockerId="TEST-blocker"
        launchAuthorityRefreshing={isProviderAuthorityRefreshing(blockers, checks)}
        experimentalLocalModelOverrideAvailable={false}
        allowExperimentalLocalModels={false}
        markLaunchEdited={() => undefined}
        setAllowExperimentalLocalModels={() => undefined}
        showCodexReconnectPrompt={false}
        codexAccount={{ snapshot: null, loading: false }}
        handleCodexReconnect={() => undefined}
        closeDialog={() => undefined}
        openDashboard={() => undefined}
      />
    )
  );
  const html = host.innerHTML;
  act(() => root.unmount());
  return html;
}

describe('LaunchTeamPreparationStatus proof renewal', () => {
  beforeEach(() => vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true));
  afterEach(() => vi.unstubAllGlobals());

  it('keeps the ready result with a spinner while a lapsed proof is re-verified', () => {
    const html = renderStatus([{ ...readyCheck, refreshing: true }]);
    expect(html).toContain('launch-authority-refreshing');
    expect(html).not.toContain('id="TEST-blocker"');
  });

  it('shows the blocker once the check is no longer being re-verified', () => {
    const html = renderStatus([readyCheck]);
    expect(html).not.toContain('launch-authority-refreshing');
    expect(html).toContain('id="TEST-blocker"');
  });

  it('keeps re-verifying through ready progress until the final result arrives', () => {
    const progress = updateProviderCheck([{ ...readyCheck, refreshing: true }], 'opencode', {
      status: 'ready',
      details: ['TEST-model - verified'],
    });
    expect(isProviderAuthorityRefreshing(blockers, progress)).toBe(true);
    const settled = updateProviderCheck(progress, 'opencode', {
      status: 'ready',
      details: ['TEST-model - verified'],
      capturedTeamReadiness: undefined,
    });
    expect(isProviderAuthorityRefreshing(blockers, settled)).toBe(false);
  });

  it('clears the refreshing mark with any settled outcome', () => {
    const next = updateProviderCheck([{ ...readyCheck, refreshing: true }], 'opencode', {
      status: 'failed',
      details: ['TEST failure'],
    });
    expect(next[0]?.refreshing).toBeUndefined();
    expect(isProviderAuthorityRefreshing(blockers, next)).toBe(false);
  });
});
