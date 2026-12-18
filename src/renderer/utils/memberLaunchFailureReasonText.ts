import { MEMBER_LAUNCH_GRACE_TIMEOUT_REASON } from '@shared/utils/teamLaunchFailureReason';

/**
 * Fixed renderer-side launch errors. They travel as plain English through the
 * store and dialogs (which have no translator), and are translated here, where
 * every launch error is shown.
 */
export const TEAM_LAUNCH_UNCONFIRMED_MESSAGE =
  "The team was saved, but its start wasn't confirmed. Open the team to check its status before launching it again.";
export const SAVED_TEAM_SETTINGS_UNAVAILABLE_MESSAGE =
  "Couldn't load this team's saved settings. Close this window and open Launch again.";

interface LaunchFailureReasonDisplayText {
  readonly key: string;
  readonly fallback: string;
}

/**
 * Launch failure reasons the main process writes as stable identifiers rather
 * than prose. The identifier is what every main-process reader compares, so it
 * has to survive untouched all the way to the renderer - and be turned into a
 * sentence here, at the last moment before a person reads it.
 */
const DISPLAY_TEXT_BY_REASON_IDENTIFIER: ReadonlyMap<string, LaunchFailureReasonDisplayText> =
  new Map([
    [
      'run_manual_permission_unsupported',
      {
        key: 'provisioning.presentation.failed.manualPermissionUnsupported',
        fallback:
          'This launch method does not support manual tool approval. Choose a launch method that supports approvals, then retry.',
      },
    ],
    [
      MEMBER_LAUNCH_GRACE_TIMEOUT_REASON,
      {
        key: 'members.launchFailure.graceTimeout',
        fallback: 'Teammate did not join within the launch grace window.',
      },
    ],
    [
      TEAM_LAUNCH_UNCONFIRMED_MESSAGE,
      { key: 'launch.errors.launchUnconfirmed', fallback: TEAM_LAUNCH_UNCONFIRMED_MESSAGE },
    ],
    [
      SAVED_TEAM_SETTINGS_UNAVAILABLE_MESSAGE,
      {
        key: 'launch.errors.savedSettingsUnavailable',
        fallback: SAVED_TEAM_SETTINGS_UNAVAILABLE_MESSAGE,
      },
    ],
  ]);

/**
 * Replace a known reason identifier with the text a person should read, and
 * leave every other reason exactly as it arrived - most failure reasons are
 * already prose written for the user, and rewriting them would lose detail.
 *
 * `t` is optional and untyped for the same reason `teamProvisioningPresentation`
 * takes it that way: callers outside a component tree have no translator, and
 * they still must not print the identifier.
 */
export function describeMemberLaunchFailureReason(
  reason: string | undefined,
  t?: unknown
): string | undefined {
  return describeKnownLaunchFailureReason(reason, t) ?? reason;
}

/** Only known machine codes have an explanation; callers keep their ordinary failure fallback. */
export function describeKnownLaunchFailureReason(
  reason: string | undefined,
  t?: unknown
): string | undefined {
  const identifier = reason?.trim();
  if (!identifier) return undefined;
  const displayText =
    DISPLAY_TEXT_BY_REASON_IDENTIFIER.get(identifier) ??
    (identifier.includes('run_manual_permission_unsupported')
      ? DISPLAY_TEXT_BY_REASON_IDENTIFIER.get('run_manual_permission_unsupported')
      : undefined);
  if (!displayText) return undefined;
  if (!t) return displayText.fallback;
  return (t as (translationKey: string, options?: Record<string, unknown>) => string)(
    displayText.key,
    { defaultValue: displayText.fallback }
  );
}
