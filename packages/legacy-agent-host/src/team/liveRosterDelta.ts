import { digest } from './identity.js';
import type { TeamMember } from './contracts.js';
import type { OwnerState } from './ownerState.js';
import type { LiveRosterDelta, ReplaceTeamRoster } from './rosterContracts.js';

/** Uses only the already parsed original members() result; it does not invent another UI normalization. */
export function deriveLiveRosterDelta(
  state: OwnerState,
  input: ReplaceTeamRoster,
  desired: TeamMember[]
): LiveRosterDelta | undefined {
  if (
    input.memberSettingsRelaunch ||
    digest(input.savedSettings ?? state.savedSettings ?? null) !==
      digest(state.savedSettings ?? null)
  )
    return undefined;
  const added = desired.filter(
    (row) => !state.members.some((old) => old.memberId === row.memberId)
  );
  const removed = state.members.filter(
    (row) => !desired.some((next) => next.memberId === row.memberId)
  );
  if (added.length + removed.length !== 1) return undefined;
  const target = added[0] ?? removed[0]!;
  const unchanged = (members: TeamMember[]) =>
    members
      .filter((row) => row.memberId !== target.memberId)
      .map((row) => ({ ...row, settings: row.settings ?? {} }));
  if (target.role !== 'member' || digest(unchanged(state.members)) !== digest(unchanged(desired)))
    return undefined;
  const position = (added.length ? desired : state.members).findIndex(
    (row) => row.memberId === target.memberId
  );
  if (position < 1) return undefined;
  if (removed.length)
    return {
      kind: 'remove',
      targetId: target.memberId,
      position,
      before: structuredClone(target),
      after: null,
    };
  if (target.delivery) return undefined;
  const retired = state.removedMembers?.find((row) => row.memberId === target.memberId);
  if (
    retired &&
    (retired.name !== target.name ||
      digest(retired.settings ?? {}) !== digest(target.settings ?? {}))
  )
    return undefined;
  return {
    kind: retired ? 'restore' : 'add',
    targetId: target.memberId,
    position,
    before: null,
    after: structuredClone(target),
    ...(retired
      ? {
          removedBefore: structuredClone(retired),
          removedPosition: state.removedMembers!.indexOf(retired),
        }
      : {}),
  };
}
