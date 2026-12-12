import { useCallback, useEffect, useRef } from 'react';

import type { RuntimeProviderManagementRuntimeId } from '../../contracts';

interface ProjectContextSnapshot {
  path: string | null;
  runtimeId: RuntimeProviderManagementRuntimeId;
  runtimeRevision: string | null;
  connectionContextToken?: string;
  generation: number;
  runtimeGeneration: number;
}

/** Async operations retain their original project/runtime revision and cannot outlive this hook. */
export function useRuntimeProviderProjectContext(
  path: string | null,
  runtimeId: RuntimeProviderManagementRuntimeId,
  runtimeRevision: string | null = null,
  connectionContextToken?: string
) {
  const current = useRef<ProjectContextSnapshot>({
    path,
    runtimeId,
    runtimeRevision,
    connectionContextToken,
    generation: 0,
    runtimeGeneration: 0,
  });
  const runtimeChanged =
    current.current.runtimeId !== runtimeId ||
    current.current.runtimeRevision !== runtimeRevision ||
    current.current.connectionContextToken !== connectionContextToken;
  if (current.current.path !== path || runtimeChanged) {
    current.current = {
      path,
      runtimeId,
      runtimeRevision,
      connectionContextToken,
      generation: current.current.generation + 1,
      runtimeGeneration: current.current.runtimeGeneration + Number(runtimeChanged),
    };
  }
  useEffect(
    () => () => {
      current.current = {
        ...current.current,
        generation: current.current.generation + 1,
        runtimeGeneration: current.current.runtimeGeneration + 1,
      };
    },
    []
  );
  const getProjectContextSnapshot = useCallback(() => current.current, []);
  const isProjectContextCurrent = useCallback(
    (snapshot: ProjectContextSnapshot, scope: 'project' | 'runtime' = 'project'): boolean =>
      current.current.runtimeId === snapshot.runtimeId &&
      current.current.runtimeRevision === snapshot.runtimeRevision &&
      current.current.runtimeGeneration === snapshot.runtimeGeneration &&
      (scope === 'runtime' ||
        (current.current.path === snapshot.path &&
          current.current.generation === snapshot.generation)),
    []
  );
  return { getProjectContextSnapshot, isProjectContextCurrent };
}
