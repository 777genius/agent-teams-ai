import { join } from 'node:path';

import { hostRootDirectory } from './hostRootDirectory';

/** Keep the original generated Host namespace; saved profiles retain this exact XDG directory. */
export function hostOpenCodeArtifactPaths(userDataPath: string) {
  const root = hostRootDirectory(userDataPath);
  return { homePath: join(root, 'opencode-home'), configHome: join(root, 'opencode-config') };
}
