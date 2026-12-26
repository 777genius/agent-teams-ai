import {
  HOST_LAUNCH_MEMBER_REASONS,
  HOST_LAUNCH_PROGRESS_MESSAGES,
} from '@features/agent-backend/contracts';
import { MEMBER_LAUNCH_GRACE_TIMEOUT_REASON } from '@shared/utils/teamLaunchFailureReason';

type HostLaunchMemberReasonCode = (typeof HOST_LAUNCH_MEMBER_REASONS)[number];

/** English wording of every Host member reason code; the same text ships in the locale files. */
export const HOST_LAUNCH_REASON_TEXT: Record<HostLaunchMemberReasonCode, string> = {
  preparing: 'Preparing the teammate to start.',
  'preparation-unsettled': "The teammate's model readiness is still being checked.",
  'preparation-unavailable':
    "The teammate's model readiness could not be checked. Check the provider connection and retry.",
  opening: "Opening the teammate's session.",
  'runtime-unconfigured':
    "The teammate's runtime is not set up. Check its provider and model in the team settings.",
  'observation-unavailable':
    "The teammate's state could not be read. Refresh the status and retry.",
  'no-allocation': 'The teammate was not started and nothing was allocated. Retry the teammate.',
  stopped: 'The teammate was stopped.',
  'explicit-stop': 'The teammate was stopped manually.',
  'binding-mismatch':
    "The teammate's saved settings no longer match its runtime. Relaunch the team.",
  'retained-interaction-unavailable':
    'A pending question or tool approval for this teammate is no longer available.',
  'custody-unresolved':
    'The previous session of this teammate has not been released yet. Wait a moment and retry.',
  'interaction-expired': 'A question or tool approval expired before it was answered.',
  'human-decision': 'Waiting for your decision on a tool approval or question.',
  'context-applied': 'The team context was received and the teammate is ready.',
  'bootstrap-timeout':
    'The teammate did not finish starting in time. Retry the teammate. If it repeats, check the provider connection.',
  'runtime-lost': "The teammate's process stopped unexpectedly. Retry the teammate.",
  'dependency-unavailable':
    'A service this teammate needs (provider, tools or the team service) is unavailable. Check the connection and retry.',
  'context-unconfirmed':
    'The teammate did not confirm that it received the team context. Retry the teammate.',
  'launch-policy':
    "The launch was blocked by the team's launch settings. Review the permission and provider settings.",
  'not-started': 'The teammate has not started yet.',
};
export const HOST_LAUNCH_REASON_GENERIC_TEXT =
  'The teammate could not be started. Retry the teammate.';

/**
 * Fixed renderer-side launch errors. They travel as plain English through the
 * store and dialogs (which have no translator), and are translated here, where
 * every launch error is shown.
 */
export const TEAM_LAUNCH_UNCONFIRMED_MESSAGE =
  "The team was saved, but its start wasn't confirmed. Open the team to check its status before launching it again.";
export const SAVED_TEAM_SETTINGS_UNAVAILABLE_MESSAGE =
  "Couldn't load this team's saved settings. Close this window and open Launch again.";

/** The launch card between the click and the owner's first progress. */
export const TEAM_LAUNCH_STARTING_MESSAGE = 'Starting agent runtime process...';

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
    ...Object.entries({
      ...HOST_LAUNCH_PROGRESS_MESSAGES,
      starting: TEAM_LAUNCH_STARTING_MESSAGE,
    }).map(([key, fallback]): [string, LaunchFailureReasonDisplayText] => [
      fallback,
      { key: `provisioning.presentation.progress.${key}`, fallback },
    ]),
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
  if (!displayText) return describeHostLaunchReason(identifier, t);
  if (!t) return displayText.fallback;
  return (t as (translationKey: string, options?: Record<string, unknown>) => string)(
    displayText.key,
    { defaultValue: displayText.fallback }
  );
}

// A lone lowercase word may be real prose, so only hyphenated codes get the generic sentence.
const HOST_REASON_CODE_SHAPE = /^[a-z]+(?:-[a-z]+)+$/;

/**
 * Host reports a closed set of kebab-case reason codes. A code outside the known set is still
 * a machine identifier, never prose, so it gets the generic sentence instead of being shown raw.
 */
function describeHostLaunchReason(identifier: string, t?: unknown): string | undefined {
  const known = (HOST_LAUNCH_MEMBER_REASONS as readonly string[]).includes(identifier);
  if (!known && !HOST_REASON_CODE_SHAPE.test(identifier)) return undefined;
  const fallback = known
    ? HOST_LAUNCH_REASON_TEXT[identifier as HostLaunchMemberReasonCode]
    : HOST_LAUNCH_REASON_GENERIC_TEXT;
  if (!t) return fallback;
  return (t as (translationKey: string, options?: Record<string, unknown>) => string)(
    `members.launchFailure.host.${known ? identifier : 'generic'}`,
    { defaultValue: fallback }
  );
}
