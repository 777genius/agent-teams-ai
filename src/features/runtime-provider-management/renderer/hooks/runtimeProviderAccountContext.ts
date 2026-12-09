import { createContext, useContext, useMemo } from 'react';

import { api } from '@renderer/api';

import type { RuntimeProviderManagementApi } from '../../contracts';

/** Transient Create/Manage selection; a retained team API takes precedence over this context. */
export const RuntimeProviderAccountContext = createContext<string | undefined>(undefined);

export function useAccountScopedRuntimeProviderManagement(
  explicitToken?: string,
  originalManagement?: RuntimeProviderManagementApi
) {
  const inheritedToken = useContext(RuntimeProviderAccountContext);
  const token = explicitToken ?? inheritedToken;
  return useMemo(() => {
    if (originalManagement) return originalManagement;
    // Resolve the lazy HTTP client only when a management operation is actually used.
    // Rendering a stale/local model picker must not instantiate SSE in test or SSR contexts.
    return new Proxy({} as RuntimeProviderManagementApi, {
      get: (_target, property) => {
        const management = api.runtimeProviderManagement;
        const method = Reflect.get(management, property, management);
        if (typeof method !== 'function') return method;
        if (
          token &&
          (property === 'testModel' ||
            property === 'configureModelLimits' ||
            property === 'loadModels' ||
            property === 'loadProviderDirectory')
        )
          return (input: object) =>
            Reflect.apply(method, management, [{ ...input, connectionContextToken: token }]);
        return method.bind(management);
      },
    });
  }, [token, originalManagement]);
}
