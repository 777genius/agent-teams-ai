import { getValidScheduleNextRuns } from '@shared/utils/scheduleTiming';

import { buildUpdatedSchedule } from './buildScheduleRecord';
import { assertScheduledTeamTarget } from './scheduledTeamTarget';

import type { Schedule, UpdateSchedulePatch } from '@shared/types';

/** Pure preparation; the scheduler retains admission, persistence and timer ownership. */
export function prepareScheduleUpdate(
  existing: Schedule,
  patch: UpdateSchedulePatch,
  hostTarget: Schedule['hostTarget'],
  supportsHost: boolean
): { updated: Schedule; cronChanged: boolean } {
  assertScheduledTeamTarget({ teamName: existing.teamName, hostTarget }, supportsHost);
  if (patch.reviewedSavedPrompt && !existing.taskFirst)
    throw new Error('Review requires task-first schedule');
  const cronChanged = patch.cronExpression !== undefined || patch.timezone !== undefined;
  const cronExpression = (patch.cronExpression ?? existing.cronExpression).trim();
  const timezone = (patch.timezone ?? existing.timezone).trim();
  if (cronChanged) getValidScheduleNextRuns(cronExpression, timezone);
  return {
    updated: buildUpdatedSchedule(
      existing,
      patch,
      hostTarget,
      cronChanged,
      cronExpression,
      timezone
    ),
    cronChanged,
  };
}
