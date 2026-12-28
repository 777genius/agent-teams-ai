import { useCallback, useMemo, useRef } from 'react';

import { resolvePersistedTeamModel } from './persistedTeamModel';

import type { CliProviderStatus, TeamCreateRequest } from '@shared/types';

/**
 * One Default resolution for what Create saves and what its preflight checks.
 * An inherited Anthropic Default is saved as the project's confirmed default model, so the
 * captured-Host check must verify that same model instead of the runtime's built-in default.
 */
export function useCreateTeamPersistedModel(input: {
  request: TeamCreateRequest;
  selectedModel: string;
  projectSelectionReady: boolean;
  cwd: string;
  limitContext: boolean;
  globalStatus: CliProviderStatus | null | undefined;
  scopedStatus: CliProviderStatus | null | undefined;
}): {
  preflightRequest: TeamCreateRequest;
  resolve(persistedCwd: string | undefined): string | undefined;
} {
  const {
    request,
    selectedModel,
    projectSelectionReady,
    cwd,
    limitContext,
    globalStatus,
    scopedStatus,
  } = input;
  const resolve = useCallback(
    (persistedCwd: string | undefined) =>
      resolvePersistedTeamModel({
        model: request.model,
        selectedModel,
        providerId: request.providerId,
        globalStatus,
        scopedStatus,
        projectSelectionReady,
        probedCwd: cwd,
        persistedCwd,
        limitContext,
      }),
    [
      request.model,
      request.providerId,
      selectedModel,
      globalStatus,
      scopedStatus,
      projectSelectionReady,
      cwd,
      limitContext,
    ]
  );
  // The confirmed default is visible only while its catalog is fresh. A refresh must not flip the
  // checked request back to the built-in default, so the last confirmation for this unchanged
  // selection is kept until the selection itself changes.
  const confirmed = useRef<{ key: string; model: string } | null>(null);
  const preflightRequest = useMemo(() => {
    const key = JSON.stringify([request, selectedModel, cwd, limitContext]);
    let model = resolve(cwd);
    if (model !== undefined && model !== request.model) confirmed.current = { key, model };
    else if (model === undefined && confirmed.current?.key === key) model = confirmed.current.model;
    else if (confirmed.current?.key !== key) confirmed.current = null;
    return model === undefined || model === request.model ? request : { ...request, model };
  }, [resolve, cwd, request, selectedModel, limitContext]);
  return { preflightRequest, resolve };
}
