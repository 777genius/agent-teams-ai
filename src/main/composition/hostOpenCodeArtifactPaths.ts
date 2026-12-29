import { join } from 'node:path';

/**
 * Keep the original generated Host namespace; saved profiles retain this exact XDG directory.
 * `hostRoot` is the resolved root from `hostRootDirectory`.
 */
export function hostOpenCodeArtifactPaths(hostRoot: string) {
  return {
    homePath: join(hostRoot, 'opencode-home'),
    configHome: join(hostRoot, 'opencode-config'),
  };
}
