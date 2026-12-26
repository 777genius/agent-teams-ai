import { digest } from './identity.js';
import type { TeamMember } from './contracts.js';
import type { OwnerState } from './ownerState.js';
import type { LiveRosterDelta, ReplaceTeamRoster } from './rosterContracts.js';

/** Exactly the intended member changes its settings; identity, order, peers and Team settings stay. */
function deriveMemberUpdate(
  state: OwnerState,
  input: ReplaceTeamRoster,
  desired: TeamMember[]
): LiveRosterDelta | undefined {
  const intent = input.memberSettingsRelaunch!;
  const position = state.members.findIndex((row) => row.name === intent.memberName);
  const before = state.members[position],
    after = desired[position];
  if (intent.targetKind !== 'member' || position < 1 || !before || !after) return undefined;
  const identity = (row: TeamMember) => ({ ...row, settings: undefined });
  const others = (members: TeamMember[]) =>
    members
      .filter((_row, index) => index !== position)
      .map((row) => ({ ...row, settings: row.settings ?? {} }));
  if (
    before.role !== 'member' ||
    digest(identity(before)) !== digest(identity(after)) ||
    digest(others(state.members)) !== digest(others(desired)) ||
    digest(before.settings ?? {}) === digest(after.settings ?? {})
  )
    return undefined;
  const { delivery: _replaced, ...next } = after;
  return {
    kind: 'update',
    targetId: before.memberId,
    position,
    before: structuredClone(before),
    after: structuredClone(next),
  };
}

/** Uses only the already parsed original members() result; it does not invent another UI normalization. */
export function deriveLiveRosterDelta(
  state: OwnerState,
  input: ReplaceTeamRoster,
  desired: TeamMember[]
): LiveRosterDelta | undefined {
  if (
    digest(input.savedSettings ?? state.savedSettings ?? null) !==
      digest(state.savedSettings ?? null)
  )
    return undefined;
  if (input.memberSettingsRelaunch) return deriveMemberUpdate(state, input, desired);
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
