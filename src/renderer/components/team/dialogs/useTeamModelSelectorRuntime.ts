import { useAccountOpenCodeRuntimeStatus } from '@features/runtime-provider-management/renderer';
import { useStore } from '@renderer/store';

/** Select runtime status and actions together for the team model selector. */
export function useTeamModelSelectorRuntime(projectPath: string) {
  const accountRuntime = useAccountOpenCodeRuntimeStatus({ projectPath });
  const cliStatusLoading = useStore((s) => s.cliStatusLoading);
  const cliProviderStatusLoading = useStore((s) => s.cliProviderStatusLoading ?? {});
  const cliProviderStatusScopeRevision = useStore((s) => s.cliProviderStatusScopeRevision);
  const invalidateCliProviderModelCatalog = useStore((s) => s.invalidateCliProviderModelCatalog);
  const fetchCliProviderStatus = useStore((s) => s.fetchCliProviderStatus);
  const openCodeRuntimeStatus = useStore((s) => s.openCodeRuntimeStatus);
  const openCodeRuntimeStatusLoading = useStore((s) => s.openCodeRuntimeStatusLoading);
  const openCodeRuntimeError = useStore((s) => s.openCodeRuntimeError);
  const fetchOpenCodeRuntimeStatus = useStore((s) => s.fetchOpenCodeRuntimeStatus);
  const codexRuntimeStatus = useStore((s) => s.codexRuntimeStatus);
  const codexRuntimeStatusLoading = useStore((s) => s.codexRuntimeStatusLoading);
  const codexRuntimeError = useStore((s) => s.codexRuntimeError);
  const fetchCodexRuntimeStatus = useStore((s) => s.fetchCodexRuntimeStatus);
  const installCodexRuntime = useStore((s) => s.installCodexRuntime);
  return {
    cliStatusLoading,
    cliProviderStatusLoading,
    cliProviderStatusScopeRevision,
    invalidateCliProviderModelCatalog,
    fetchCliProviderStatus,
    openCodeRuntimeStatus: accountRuntime.scoped ? accountRuntime.status : openCodeRuntimeStatus,
    openCodeRuntimeStatusLoading: accountRuntime.scoped
      ? accountRuntime.loading
      : openCodeRuntimeStatusLoading,
    openCodeRuntimeError: accountRuntime.scoped ? accountRuntime.error : openCodeRuntimeError,
    fetchOpenCodeRuntimeStatus: accountRuntime.scoped
      ? accountRuntime.refresh
      : fetchOpenCodeRuntimeStatus,
    codexRuntimeStatus,
    codexRuntimeStatusLoading,
    codexRuntimeError,
    fetchCodexRuntimeStatus,
    installCodexRuntime,
  };
}
