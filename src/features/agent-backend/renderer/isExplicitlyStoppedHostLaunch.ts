import type { BackendLaunchSnapshot } from '../contracts/launch';

/** A complete affirmative Stop is presentation evidence, never permission to allocate. */
export function isExplicitlyStoppedHostLaunch(launch: BackendLaunchSnapshot): boolean {
  return (
    launch.ready === 0 &&
    launch.members.some((member) => member.status !== 'skipped') &&
    launch.members.every(
      (member) =>
        member.status === 'skipped' ||
        (member.status === 'failed' &&
          member.reason === 'explicit-stop' &&
          !member.noAllocation &&
          member.generation !== null &&
          !member.nativeReady &&
          !member.usable &&
          !member.controlAvailable)
    )
  );
}
