import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';

import { OpenCodeV2InstallAction } from '@features/opencode-runtime-installer/renderer';
import {
  getRuntimeInstallLabel,
  shouldShowOpenCodeInstallAction,
} from '@renderer/components/dashboard/runtimeInstallActionUi';
import { describe, expect, it, vi } from 'vitest';

import type { CliProviderStatus, OpenCodeRuntimeStatus } from '@shared/types';

vi.mock('@features/localization/renderer', () => ({
  useAppTranslation: () => ({ t: (key: string) => key }),
}));

function render(status: OpenCodeRuntimeStatus): string {
  return renderToStaticMarkup(
    <OpenCodeV2InstallAction status={status} busy={false} onInstall={() => undefined} />
  );
}

describe('V2 installation choice', () => {
  it('labels the first-time primary install as OpenCode V1', () => {
    const t = ((key: string) => key) as Parameters<typeof getRuntimeInstallLabel>[1];
    const label = getRuntimeInstallLabel(
      { installed: false, source: 'missing', state: 'idle', compatibleV2Version: '2.1.4' },
      t
    );
    expect(label).toBe('cliStatus.runtimeInstall.install OpenCode V1');
  });
  it('keeps the OpenCode V1 install beside a ready embedded V1 engine without a CLI', () => {
    const t = ((key: string) => key) as Parameters<typeof getRuntimeInstallLabel>[1];
    const provider = {
      providerId: 'opencode',
      supported: true,
      authenticated: true,
      verificationState: 'verified',
      capabilities: { teamLaunch: true },
    } as unknown as CliProviderStatus;
    const embedded: OpenCodeRuntimeStatus = {
      installed: true,
      source: 'captured-host',
      state: 'ready',
      nativeGeneration: 'v1',
      sourceRevision: 'TEST revision',
    };
    const missing: OpenCodeRuntimeStatus = {
      ...embedded,
      cliMaintenance: { generation: 'v1', kind: 'missing' },
    };
    expect(shouldShowOpenCodeInstallAction(provider, false, missing, false)).toBe(true);
    expect(getRuntimeInstallLabel(missing, t)).toBe('cliStatus.runtimeInstall.install OpenCode V1');
    expect(shouldShowOpenCodeInstallAction(provider, false, embedded, false)).toBe(false);
    expect(
      shouldShowOpenCodeInstallAction(
        provider,
        false,
        { ...missing, sourceRevision: undefined },
        false
      )
    ).toBe(false);
  });
  it('labels a failed first-time OpenCode installation as retry', () => {
    const t = ((key: string) => key) as Parameters<typeof getRuntimeInstallLabel>[1];
    expect(
      getRuntimeInstallLabel(
        { installed: false, source: 'missing', state: 'failed', compatibleV2Version: '2.1.4' },
        t
      )
    ).toBe('cliStatus.runtimeInstall.retryInstall');
  });
  it.each(['required', 'ready'] as const)(
    'exposes support-only install/repair for native V2 with %s availability',
    (v2Support) => {
      const markup = render({
        installed: true,
        source: 'override',
        state: 'ready',
        version: '2.9.0',
        v2Support,
        compatibleV2Version: '2.1.4',
      });
      expect(markup).toContain(v2Support === 'required' ? 'v2SupportInstall' : 'v2SupportRepair');
      expect(markup).toContain('<button');
    }
  );

  it('offers no V2 support action when the native platform has no qualified engine', () => {
    expect(
      render({
        installed: true,
        source: 'path',
        state: 'idle',
        version: '2.9.0',
        v2Support: 'required',
        compatibleV2Version: null,
      })
    ).toBe('');
  });

  it('offers the pinned V2 only for an unsupported installed runtime', () => {
    expect(
      render({
        installed: true,
        source: 'path',
        state: 'ready',
        version: '0.9.0',
        compatibleV2Version: '2.1.4',
      })
    ).toContain('V2 2.1.4');
  });
  it.each(['1.18.3', '2.9.0'])(
    'preserves supported version %s without a migration offer',
    (version) => {
      for (const source of ['path', 'override'] as const) {
        expect(
          render({ installed: true, source, state: 'ready', version, compatibleV2Version: '2.1.4' })
        ).toBe('');
      }
    }
  );
  it('explains override selection without promoting V2 for new installs', () => {
    const override = render({
      installed: true,
      source: 'override',
      state: 'ready',
      version: '0.9.0',
      compatibleV2Version: '2.1.4',
    });
    expect(override).toContain('overrideSelection');
    expect(override).not.toContain('<button');
    expect(
      render({ installed: false, source: 'override', state: 'failed', compatibleV2Version: null })
    ).toContain('overrideSelection');
    const unsupported = render({
      installed: false,
      source: 'missing',
      state: 'idle',
      compatibleV2Version: null,
    });
    expect(unsupported).toBe('');
  });

  it('offers an explicit qualified V2 choice beside the default fresh installation', () => {
    const markup = render({
      installed: false,
      source: 'missing',
      state: 'idle',
      compatibleV2Version: '2.1.4',
    });
    expect(markup).toContain('V2');
    expect(markup).toContain('2.1.4');
    expect(markup).toContain('type="button"');
  });

  it('uses the existing V2 install callback when the fresh choice is clicked', () => {
    const onInstall = vi.fn();
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    try {
      act(() => {
        root.render(
          <OpenCodeV2InstallAction
            status={{
              installed: false,
              source: 'missing',
              state: 'idle',
              compatibleV2Version: '2.1.4',
            }}
            busy={false}
            onInstall={onInstall}
          />
        );
      });
      const button = host.querySelector('button');
      expect(button).not.toBeNull();
      expect(button?.textContent).toContain('V2 2.1.4');
      expect(button?.disabled).toBe(false);
      act(() => button?.click());
      expect(onInstall).toHaveBeenCalledExactlyOnceWith({ generation: 'v2' });
    } finally {
      act(() => root.unmount());
      host.remove();
      vi.unstubAllGlobals();
    }
  });

  it('suppresses the fresh choice while the shared installer is busy', () => {
    const status: OpenCodeRuntimeStatus = {
      installed: false,
      source: 'missing',
      state: 'idle',
      compatibleV2Version: '2.1.4',
    };
    expect(
      renderToStaticMarkup(
        <OpenCodeV2InstallAction status={status} busy={true} onInstall={() => undefined} />
      )
    ).toBe('');
    for (const state of ['checking', 'downloading', 'installing'] as const)
      expect(render({ ...status, state })).toBe('');
  });

  it.each([
    {
      installed: false,
      source: 'captured-host' as const,
      state: 'failed' as const,
      version: '1.19.4',
      sourceRevision: 'a'.repeat(64),
    },
    {
      installed: false,
      source: 'missing' as const,
      state: 'failed' as const,
      sourceRevision: 'a'.repeat(64),
    },
    {
      installed: false,
      source: 'missing' as const,
      state: 'failed' as const,
      engineVersion: '2.1.4',
    },
  ])('does not turn missing captured-native evidence into a fresh V2 migration offer', (status) => {
    expect(render({ ...status, compatibleV2Version: '2.1.4' })).toBe('');
  });
});
