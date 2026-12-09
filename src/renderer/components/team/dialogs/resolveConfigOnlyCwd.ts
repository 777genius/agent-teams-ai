import type { ProjectFolderElectronApi } from '@features/project-folder/contracts';
import type { TeamCreateConfigRequest, TeamCreateRequest } from '@shared/types';

export async function resolveConfigOnlyCwd(input: {
  cwdMode: 'project' | 'custom';
  cwd: string;
  projectFolder: Pick<ProjectFolderElectronApi['projectFolder'], 'getState'> | undefined;
}): Promise<string | undefined> {
  const cwd = input.cwd.trim();
  if (!cwd) return undefined;
  if (input.cwdMode === 'project') return cwd;

  try {
    const folderState = await input.projectFolder?.getState({ path: cwd });
    if (!folderState || folderState.state === 'invalid' || folderState.state === 'not_directory') {
      return undefined;
    }
    return cwd;
  } catch {
    return undefined;
  }
}
/** Config-only persistence excludes launch-only admission options. */
export function toConfigOnlyTeamRequest(
  request: TeamCreateRequest,
  cwd: string | undefined,
  model: string | undefined
): TeamCreateConfigRequest {
  return {
    runtimeSelectionVersion: request.runtimeSelectionVersion,
    teamName: request.teamName,
    projectContextMode: request.projectContextMode,
    displayName: request.displayName,
    description: request.description,
    color: request.color,
    members: request.members,
    cwd,
    prompt: request.prompt,
    providerId: request.providerId,
    providerBackendId: request.providerBackendId,
    model,
    effort: request.effort,
    fastMode: request.fastMode,
    syncModelsWithLead: request.syncModelsWithLead,
    limitContext: request.limitContext,
    skipPermissions: request.skipPermissions,
    worktree: request.worktree,
    extraCliArgs: request.extraCliArgs,
  };
}
