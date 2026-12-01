import {
  captureProfileOriginal,
  readCapturedProfile,
} from '../owned-process/readCapturedProfile.js';
import { teamHostProfileSchema } from './teamHostProfile.js';

import type { CapturedProfileOriginal } from '../owned-process/readCapturedProfile.js';
import type { TeamHostProfile } from './teamHostProfile.js';

/** Captured private file and digest are supplied by the trusted Desktop profile. */
export function readTeamHostProfile(path: string, sha256: string): TeamHostProfile {
  return teamHostProfileSchema.parse(readCapturedProfile(path, sha256));
}

/** Strict Host parsing with the independently observed file retained for its actual owner. */
export function captureTeamHostProfile(
  path: string,
  sha256: string
): Readonly<{
  profile: TeamHostProfile;
  original: CapturedProfileOriginal;
}> {
  const original = captureProfileOriginal({ path, sha256, role: 'host-profile' });
  return Object.freeze({ profile: teamHostProfileSchema.parse(original.value), original });
}
