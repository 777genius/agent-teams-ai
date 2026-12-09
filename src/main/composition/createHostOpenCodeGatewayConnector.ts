import { mkdirSync, realpathSync } from 'node:fs';
import { join } from 'node:path';

import { OpenCodeLocalProviderConnector } from '@features/runtime-provider-management/main';

import { hostOpenCodeArtifactPaths } from './hostOpenCodeArtifactPaths';

/** Generated artifacts use the existing writer's canonical layout, ownership and retirement. */
export function createHostOpenCodeGatewayConnector(userDataPath: string, fetchImpl?: typeof fetch) {
  const paths = hostOpenCodeArtifactPaths(userDataPath);
  let instance: OpenCodeLocalProviderConnector | undefined;
  let configHome: string | undefined;
  const ensureConnector = () => {
    if (!instance) {
      // Host-only artifacts are created on the first Host operation, never while
      // composing the desktop's ordinary Gateway/legacy runtime.
      mkdirSync(paths.homePath, { recursive: true, mode: 0o700 });
      const homePath = realpathSync(paths.homePath);
      configHome = join(homePath, '.config');
      // The ownership guard requires this exact directory before the first write.
      mkdirSync(configHome, { recursive: true, mode: 0o700 });
      instance = new OpenCodeLocalProviderConnector({
        homePath,
        environment: { HOME: homePath, XDG_CONFIG_HOME: configHome },
        ...(fetchImpl ? { fetchImpl } : {}),
      });
    }
    return instance;
  };
  return {
    get configHome() {
      ensureConnector();
      return configHome!;
    },
    connector: {
      configureGatewayProvider: (
        ...args: Parameters<OpenCodeLocalProviderConnector['configureGatewayProvider']>
      ) => {
        // This closes over the original Host profile, including its inline config.
        args[2]?.();
        return ensureConnector().configureGatewayProvider(...args);
      },
      retireGatewayProvider: (
        ...args: Parameters<OpenCodeLocalProviderConnector['retireGatewayProvider']>
      ) => ensureConnector().retireGatewayProvider(...args),
    },
  };
}
