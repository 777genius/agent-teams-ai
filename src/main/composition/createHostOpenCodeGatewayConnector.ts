import { lstatSync, mkdirSync, realpathSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';

import { OpenCodeLocalProviderConnector } from '@features/runtime-provider-management/main';

import { hostOpenCodeArtifactPaths } from './hostOpenCodeArtifactPaths';
import { hostRootDirectory } from './hostRootDirectory';

/** The existing writer owns generated artifacts in the original Host's private config namespace. */
export function createHostOpenCodeGatewayConnector(userDataPath: string, fetchImpl?: typeof fetch) {
  let instance: OpenCodeLocalProviderConnector | undefined;
  let configHome: string | undefined;
  const ensureConnector = () => {
    if (!instance) {
      const paths = hostOpenCodeArtifactPaths(hostRootDirectory(userDataPath));
      // Host-only artifacts are created on the first Host operation, never while
      // composing the desktop's ordinary Gateway/legacy runtime.
      mkdirSync(paths.homePath, { recursive: true, mode: 0o700 });
      const homePath = realpathSync(paths.homePath);
      configHome = join(realpathSync(dirname(paths.configHome)), basename(paths.configHome));
      // The ownership guard requires this exact directory before the first write.
      mkdirSync(configHome, { recursive: true, mode: 0o700 });
      if (lstatSync(configHome).isSymbolicLink() || realpathSync(configHome) !== configHome)
        throw new Error('The original Host OpenCode config directory changed.');
      instance = new OpenCodeLocalProviderConnector({
        homePath,
        ownedGlobalConfigHome: configHome,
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
