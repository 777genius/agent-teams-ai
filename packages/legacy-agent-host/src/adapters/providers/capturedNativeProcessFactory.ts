import { CapturedProcess } from './CapturedProcess.js';

import type { CapturedProcessPort, CapturedProcessProfile } from './CapturedProcess.js';
import type {
  HostWindowsLaunch,
  PreparedHostLauncher,
  RetainedWindowsLaunchPort,
} from '../../owned-process/HostWindowsLaunch.js';
import type { NativeProcessProfile } from '../../composition/nativeProcessProfile.js';
import type { RegisteredProcessRootSource } from '../../process/registeredProcessContracts.js';
import { runtimeSourceProcessOriginSchema } from '../../composition/runtimeSourceProcessOrigin.js';
import type { RuntimeSourceProcessOrigin } from '../../composition/runtimeSourceProcessOrigin.js';

export type CapturedNativeProcessFactory = (
  profile: CapturedProcessProfile,
  current: () => boolean,
  custody?: RegisteredProcessRootSource
) => CapturedProcessPort;

/** The Main route requires its actual completed nominal; standalone native custody stays separate. */
export function capturedWindowsProcessPort(
  retainedWindowsLaunch: HostWindowsLaunch | undefined,
  profile: NativeProcessProfile,
  current: () => boolean,
  captureCurrent?: () => boolean,
  processOrigin?: RuntimeSourceProcessOrigin,
  preparedLauncher?: PreparedHostLauncher
): RetainedWindowsLaunchPort | undefined {
  return retainedWindowsLaunch?.port(
    profile,
    current,
    captureCurrent,
    processOrigin,
    preparedLauncher
  );
}

/** Finite operations retain the same Main owner without Team service-registration authority. */
export function capturedNativeProcessFactory(
  retainedWindowsLaunch?: HostWindowsLaunch,
  processOrigin?: RuntimeSourceProcessOrigin,
  preparedLauncher?: PreparedHostLauncher
): CapturedNativeProcessFactory {
  const origin =
    processOrigin === undefined
      ? undefined
      : runtimeSourceProcessOriginSchema.parse(structuredClone(processOrigin));
  return (profile, current, custody) =>
    new CapturedProcess(
      profile,
      current,
      custody,
      current,
      undefined,
      capturedWindowsProcessPort(
        retainedWindowsLaunch,
        profile,
        current,
        undefined,
        origin,
        preparedLauncher
      )
    );
}
