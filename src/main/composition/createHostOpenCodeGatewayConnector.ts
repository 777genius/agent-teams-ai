import { mkdirSync, realpathSync } from 'node:fs';
import { join } from 'node:path';

import { OpenCodeLocalProviderConnector } from '@features/runtime-provider-management/main';

import { hostOpenCodeArtifactPaths } from './hostOpenCodeArtifactPaths';

/** Generated artifacts use the existing writer's canonical layout, ownership and retirement. */
export function createHostOpenCodeGatewayConnector(userDataPath: string, fetchImpl?: typeof fetch) {
  const paths = hostOpenCodeArtifactPaths(userDataPath);
  mkdirSync(paths.homePath, { recursive: true, mode: 0o700 });
  const homePath = realpathSync(paths.homePath);
  const configHome = join(homePath, '.config');
  return {
    configHome,
    connector: new OpenCodeLocalProviderConnector({
      homePath,
      environment: { HOME: homePath, XDG_CONFIG_HOME: configHome },
      ...(fetchImpl ? { fetchImpl } : {}),
    }),
  };
}
