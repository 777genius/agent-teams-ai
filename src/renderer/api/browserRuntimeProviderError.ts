import type { RuntimeProviderModelTestRuntimeId } from '@features/runtime-provider-management/contracts';

export function createBrowserRuntimeProviderError<T extends RuntimeProviderModelTestRuntimeId>(
  runtimeId: T,
  code: 'runtime-unhealthy' | 'unsupported-action'
) {
  return {
    schemaVersion: 1 as const,
    runtimeId,
    error: {
      code,
      message: 'Runtime provider management is not available in browser mode.',
      recoverable: true,
    },
  };
}
