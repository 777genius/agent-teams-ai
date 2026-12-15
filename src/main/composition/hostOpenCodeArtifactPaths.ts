import { join } from 'node:path';

/** Keep the original generated Host namespace; saved profiles retain this exact XDG directory. */
export function hostOpenCodeArtifactPaths(userDataPath: string) {
  const root = join(userDataPath, 'agent-backend', 'host');
  return { homePath: join(root, 'opencode-home'), configHome: join(root, 'opencode-config') };
}
