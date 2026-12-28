import { getBaseName } from '@renderer/utils/pathUtils';
import { IpcError } from '@renderer/utils/unwrapIpc';

import type { useAppTranslation } from '@features/localization/renderer';

export interface ProjectLaunchRefusal {
  projectPath: string;
  message: string;
}

export function getProjectLaunchRefusal(
  error: unknown,
  t: ReturnType<typeof useAppTranslation>['t']
): ProjectLaunchRefusal | null {
  const cause = error instanceof IpcError ? error.causeError : error;
  if (!cause || typeof cause !== 'object' || !('failure' in cause)) return null;
  const failure = cause.failure;
  if (!failure || typeof failure !== 'object' || !('code' in failure)) return null;
  if (failure.code !== 'TEAM_PROJECT_CONTEXT_RUNNING' || !('projectPath' in failure)) return null;
  const { projectPath } = failure;
  if (typeof projectPath !== 'string' || !projectPath.trim()) return null;
  const reason = 'reason' in failure ? failure.reason : undefined;
  const project = getBaseName(projectPath) || projectPath;
  const key =
    reason === 'running'
      ? 'projectContextView.launchBlockedRunning'
      : reason === 'launching'
        ? 'projectContextView.launchBlockedTransition'
        : 'projectContextView.launchBlockedUnresolved';
  return { projectPath, message: t(key, { project }) };
}
