import { isDeepStrictEqual } from 'node:util';

import {
  hostTeamSelectionKey,
  isHostTeamSelectionKey,
  parseHostTeamSelectionKey,
} from '@features/agent-backend/contracts';

import type { HostScheduleTarget, Schedule } from '@shared/types';

export interface ScheduleTargetAdmission {
  target: HostScheduleTarget;
  isCurrent(): boolean;
  /** Main-captured original record for explicit Edit/Save after stopped import. */
  readonly stoppedImport?: { readonly original: Schedule };
}

export const HOST_SCHEDULE_UNSUPPORTED =
  'Schedules for Host-backed teams require owner-aware scheduling';

export function resolveScheduleUpdateTeam(
  current: Schedule,
  admission: ScheduleTargetAdmission | undefined,
  activeRun: boolean
): string {
  if (!admission?.stoppedImport) return current.teamName;
  const original = admission.stoppedImport.original;
  if (
    activeRun ||
    !admission.isCurrent() ||
    isHostTeamSelectionKey(original.teamName) ||
    original.hostTarget !== undefined ||
    !isDeepStrictEqual(current, original)
  )
    throw new Error('Scheduled team context changed');
  return hostTeamSelectionKey(admission.target.handleId);
}

export function hasScheduledTeamTarget(
  schedule: Pick<Schedule, 'teamName' | 'hostTarget'>,
  supportsHost: boolean
): boolean {
  if (!isHostTeamSelectionKey(schedule.teamName)) return schedule.hostTarget === undefined;
  const target = schedule.hostTarget;
  try {
    return (
      supportsHost &&
      target?.kind === 'host' &&
      target.handleId === parseHostTeamSelectionKey(schedule.teamName) &&
      [target.contextId, target.ownerResourceRef, target.teamResourceRef].every(
        (value) =>
          typeof value === 'string' &&
          value.length > 0 &&
          value.length <= 512 &&
          !value.includes('\0')
      )
    );
  } catch {
    return false;
  }
}

export function assertScheduledTeamTarget(
  schedule: Pick<Schedule, 'teamName' | 'hostTarget'>,
  supportsHost: boolean
): void {
  if (!hasScheduledTeamTarget(schedule, supportsHost)) throw new Error(HOST_SCHEDULE_UNSUPPORTED);
}
