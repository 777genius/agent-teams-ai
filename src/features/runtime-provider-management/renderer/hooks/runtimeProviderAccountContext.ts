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
  return useMemo(
    () =>
      originalManagement ??
      (token
        ? {
            ...api.runtimeProviderManagement,
            testModel: (input: Parameters<typeof api.runtimeProviderManagement.testModel>[0]) =>
              api.runtimeProviderManagement.testModel({ ...input, connectionContextToken: token }),
            configureModelLimits: (
              input: Parameters<typeof api.runtimeProviderManagement.configureModelLimits>[0]
            ) =>
              api.runtimeProviderManagement.configureModelLimits({
                ...input,
                connectionContextToken: token,
              }),
            loadModels: (input: Parameters<typeof api.runtimeProviderManagement.loadModels>[0]) =>
              api.runtimeProviderManagement.loadModels({ ...input, connectionContextToken: token }),
            loadProviderDirectory: (
              input: Parameters<typeof api.runtimeProviderManagement.loadProviderDirectory>[0]
            ) =>
              api.runtimeProviderManagement.loadProviderDirectory({
                ...input,
                connectionContextToken: token,
              }),
          }
        : api.runtimeProviderManagement),
    [token, originalManagement]
  );
}
