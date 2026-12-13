import { isDeepStrictEqual } from 'node:util';

import {
  projectRuntimeTransportEnvironment,
  RuntimeTransportError,
  runtimeTransportMaterialSchema,
} from '@agent-teams/legacy-agent-host/runtime-sources';
import { readOriginalRuntimeScope } from '@main/services/runtime/OriginalRuntimeScope';
import { getAmbientCachedShellEnv } from '@main/utils/shellEnv';

import type { CapturedRuntimeTransport } from '@agent-teams/legacy-agent-host/runtime-sources';

/** Main's existing process/shell source, captured privately without changing a durable seed. */
export function captureHostRuntimeTransport(): CapturedRuntimeTransport {
  const scope = readOriginalRuntimeScope();
  const platform = runtimeTransportMaterialSchema.shape.platform.parse(process.platform);
  const read = () => {
    scope?.assertCurrent();
    const environment = projectRuntimeTransportEnvironment(
      scope ? scope.processEnv : process.env,
      scope ? scope.shellEnv : getAmbientCachedShellEnv(),
      platform
    );
    scope?.assertCurrent();
    return environment;
  };
  const environment = Object.freeze(read());
  const material = Object.freeze({ version: 1 as const, platform, environment });
  let lost = false;
  const assertCurrent = () => {
    if (lost) throw new RuntimeTransportError();
    try {
      if (!isDeepStrictEqual(read(), environment)) throw new RuntimeTransportError();
    } catch (error) {
      lost = true;
      throw error;
    }
  };
  assertCurrent();
  return Object.freeze({ material, assertCurrent });
}
