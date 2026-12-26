import { isAbsolute, resolve } from 'node:path';
import { z } from 'zod';
import { TeamLaunchError } from '../team-launch/contracts.js';

/** Same canonical absolute form as runtime source selection and capture workspaces. */
export const savedModelProjectPathSchema = z
  .string()
  .min(1)
  .max(8192)
  .refine((value) => !/[\0\r\n]/u.test(value) && isAbsolute(value) && resolve(value) === value);

/**
 * A saved definition may await its project (an empty saved cwd). Only then does the
 * project selected in the Launch dialog complete the prospective model source, the
 * same way the launch itself applies it. A saved project stays authoritative; an
 * edited workspace remains an explicit draft destination.
 */
export function savedModelProjectPath(savedCwd: string, selected: string | undefined): string {
  if (savedCwd) return savedCwd;
  if (selected === undefined) throw new TeamLaunchError('invalid', 'saved-model-project');
  return selected;
}
