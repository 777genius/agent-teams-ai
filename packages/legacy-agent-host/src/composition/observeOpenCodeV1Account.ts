import { verificationInterval } from '../adapters/fs/verificationPass.js';
import { ManagementCommandError } from '../management/commandRecords.js';
import type { PreparedManagementTarget } from '../management/PreparedManagementTarget.js';
import type { OpenCodeManagementProfile } from '../management/profile.js';

/** Main V1 account reads only; preparation, effects and asynchronous work stay outside. */
export function observeOpenCodeV1Account<T>(
  target: PreparedManagementTarget,
  profile: OpenCodeManagementProfile,
  current: () => boolean,
  read: () => T
): T {
  if (profile.nativeGeneration === 'v2' || !current())
    throw new ManagementCommandError('held');
  const result: { captured?: { value: T } } = {};
  let outcome: { ok: true; value: T } | { ok: false; error: unknown };
  try {
    const accepted = target.observeCurrent(profile, () => {
      const value = read();
      if (value !== null && (typeof value === 'object' || typeof value === 'function') &&
          typeof (value as { then?: unknown }).then === 'function')
        throw new ManagementCommandError('held');
      result.captured = { value };
      return true;
    });
    if (accepted !== true || !result.captured) throw new ManagementCommandError('held');
    outcome = { ok: true, value: result.captured.value };
  } catch (error) {
    outcome = { ok: false, error };
  }
  // The account read is foreign to the caller's verification pass: its closing check observes again.
  verificationInterval();
  if (!current()) throw new ManagementCommandError('held');
  if (!outcome.ok) throw outcome.error;
  return outcome.value;
}
