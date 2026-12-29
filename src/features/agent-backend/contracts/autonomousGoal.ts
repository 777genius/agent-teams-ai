import {
  AUTONOMOUS_GOAL_MAX_ATTEMPTS,
  AUTONOMOUS_GOAL_MAX_HOURS,
} from '@agent-teams/legacy-agent-host/team/contracts';
import { z } from 'zod';

import type {
  AutonomousGoalOptions,
  GoalControl,
  GoalStatus as AutonomousGoalStatus,
} from '@agent-teams/legacy-agent-host/team/contracts';

/** Human opt-in only. The Host derives objective identity and authority from the original message. */
export type { AutonomousGoalOptions, AutonomousGoalStatus };
export { AUTONOMOUS_GOAL_MAX_ATTEMPTS, AUTONOMOUS_GOAL_MAX_HOURS };
export type AutonomousGoalControl = Omit<GoalControl, 'commandId'>;

export const DEFAULT_AUTONOMOUS_GOAL_OPTIONS: Readonly<AutonomousGoalOptions> = {
  durationHours: 12,
  maxAttempts: 100,
};

const integer = (min: number, max = Number.MAX_SAFE_INTEGER) => z.number().int().min(min).max(max);
const text = (max = 256) =>
  z.string().refine((value) => value.length <= max && !!value.trim() && !value.includes('\0'));
const date = text(64).refine((value) => Number.isFinite(Date.parse(value)));
const optionsSchema = z.object({
  durationHours: integer(1, AUTONOMOUS_GOAL_MAX_HOURS),
  maxAttempts: integer(1, AUTONOMOUS_GOAL_MAX_ATTEMPTS),
});
const controlSchema = z
  .object({
    goalId: text(),
    expectedRevision: integer(1),
    action: z.enum(['stop', 'resume', 'extend', 'close']),
    deadlineAt: date.optional(),
    attemptLimit: integer(1, AUTONOMOUS_GOAL_MAX_ATTEMPTS).optional(),
  })
  .refine(
    (value) => (value.action === 'extend') === Boolean(value.deadlineAt ?? value.attemptLimit),
    'Invalid goal extension'
  );
const statusSchema = z
  .object({
    goalId: text(),
    revision: integer(1),
    disposition: z.enum(['active', 'finalizing', 'accepted', 'stopped'], {
      error: 'Invalid goal disposition',
    }),
    startedAt: date,
    deadlineAt: date,
    attemptLimit: integer(1, AUTONOMOUS_GOAL_MAX_ATTEMPTS),
    attemptsUsed: integer(0, AUTONOMOUS_GOAL_MAX_ATTEMPTS),
    reason: text(512).optional(),
    resultMessageId: text().optional(),
    published: z.boolean().optional(),
    canResume: z.boolean().optional(),
    closed: z.boolean().optional(),
  })
  .refine((value) => value.attemptsUsed <= value.attemptLimit, 'Invalid goal limit');

function read<S extends z.ZodRawShape>(schema: z.ZodObject<S>, value: unknown, kind = '') {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid goal');
  if (kind && Object.keys(value).some((key) => !Object.hasOwn(schema.shape, key)))
    throw new Error(`Invalid goal ${kind}`);
  const result = schema.parse(value);
  for (const [key, item] of Object.entries(result))
    if (item === undefined) Reflect.deleteProperty(result, key);
  return result;
}

export function readAutonomousGoalOptions(value: unknown): AutonomousGoalOptions {
  return read(optionsSchema, value, 'options');
}

/** Shared advisory validation; the Host independently validates the accepted command. */
export function isAutonomousGoalOptions(value: unknown): value is AutonomousGoalOptions {
  try {
    readAutonomousGoalOptions(value);
    return true;
  } catch {
    return false;
  }
}

export function readAutonomousGoalControl(value: unknown): AutonomousGoalControl {
  return read(controlSchema, value, 'control');
}

/** Project a bounded public status. Private owner fields never cross the transport. */
export function readAutonomousGoalStatus(value: unknown): AutonomousGoalStatus {
  return read(statusSchema, value);
}
