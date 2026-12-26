import { CodexRuntimeUpdateNotice } from '@features/codex-runtime-installer/renderer';
import { HostRuntimeSetupNotice } from '@renderer/components/runtime/HostRuntimeSetupNotice';

import { CodexModelCatalogFallbackNotice } from './CodexModelCatalogFallbackNotice';

import type { CodexModelCatalogFallbackNoticeProps } from './CodexModelCatalogFallbackNotice';

/** Existing provider notices shared by Create, Launch and member model editors. */
export const TeamProviderRuntimeInstallNotice = ({
  providerId,
  fallbackActive,
  catalog,
  runtimeStatus,
  onUpdate,
}: CodexModelCatalogFallbackNoticeProps & { providerId: string; fallbackActive: boolean }) => {
  if (providerId === 'anthropic') return <HostRuntimeSetupNotice refreshKey="team-provider" />;
  if (providerId !== 'codex') return null;
  return (
    <>
      <CodexModelCatalogFallbackNotice
        catalog={catalog}
        runtimeStatus={runtimeStatus}
        onUpdate={onUpdate}
      />
      {!fallbackActive ? (
        <CodexRuntimeUpdateNotice status={runtimeStatus} onUpdate={onUpdate} />
      ) : null}
    </>
  );
};
