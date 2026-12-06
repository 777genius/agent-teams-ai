import { join } from 'node:path';

/** The default local Host and its existing gateway writer share one generated config namespace. */
export function hostOpenCodeArtifactPaths(userDataPath: string) {
  const homePath = join(userDataPath, 'agent-backend', 'host', 'opencode-home');
  return { homePath, configHome: join(homePath, '.config') };
}
