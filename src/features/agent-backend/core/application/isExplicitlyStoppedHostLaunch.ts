import type { BackendLaunchSnapshot } from '../../contracts/launch';

/** Exact released member Stop is presentation evidence, never permission to allocate. */
export function isExplicitlyStoppedHostMember(
  member: BackendLaunchSnapshot['members'][number]
): boolean {
  return (
    member.status === 'failed' &&
    member.reason === 'explicit-stop' &&
    !member.noAllocation &&
    member.generation !== null &&
    !member.nativeReady &&
    !member.usable &&
    !member.controlAvailable
  );
}

/** A complete affirmative Stop requires every original non-skipped member. */
export function isExplicitlyStoppedHostLaunch(launch: BackendLaunchSnapshot): boolean {
  return (
    launch.ready === 0 &&
    launch.members.some((member) => member.status !== 'skipped') &&
    launch.members.every(
      (member) => member.status === 'skipped' || isExplicitlyStoppedHostMember(member)
    )
  );
}
