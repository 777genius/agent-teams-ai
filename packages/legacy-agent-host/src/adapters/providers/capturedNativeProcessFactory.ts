import { CapturedProcess } from './CapturedProcess.js';
import { PreparedRuntimeTransport } from '../../management/runtimeTransport.js';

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

/** Only an admitted private value can supply a reference-bearing process environment. */
export function capturedRuntimeTransportCurrent(
  profile: CapturedProcessProfile, transport?: PreparedRuntimeTransport
): boolean {
  try {
    if (profile.runtimeTransport === undefined) return transport === undefined;
    if (!(transport instanceof PreparedRuntimeTransport) || !transport.matches(profile.runtimeTransport)) return false;
    transport.assertProvider(profile.provider);
    return true;
  } catch { return false; }
}
export function capturedRuntimeTransportEnvironment(
  profile: CapturedProcessProfile, transport?: PreparedRuntimeTransport
): Record<string, string> {
  if (!capturedRuntimeTransportCurrent(profile, transport))
    throw new Error('Captured runtime transport unavailable');
  return transport ? transport.environment(profile.environment) : { ...profile.environment };
}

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
  preparedLauncher?: PreparedHostLauncher,
  runtimeTransport?: PreparedRuntimeTransport
): CapturedNativeProcessFactory {
  const origin =
    processOrigin === undefined
      ? undefined
      : runtimeSourceProcessOriginSchema.parse(structuredClone(processOrigin));
  return (profile, current, custody) => {
    const selected = { ...profile, environment: capturedRuntimeTransportEnvironment(profile, runtimeTransport) };
    const guarded = () => current() && capturedRuntimeTransportCurrent(profile, runtimeTransport);
    return new CapturedProcess(
      selected,
      guarded,
      custody,
      guarded,
      undefined,
      capturedWindowsProcessPort(
        retainedWindowsLaunch,
        selected,
        guarded,
        undefined,
        origin,
        preparedLauncher
      )
    );
  };
}
