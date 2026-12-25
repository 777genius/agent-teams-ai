import type { ProviderCredentialFailure } from '../../management/contracts.js';

/** How far a credential attempt got; every field is an observation, never a guess. */
export interface CredentialAttemptProgress {
  /** The native server answered, so a later failure is not "OpenCode could not start". */
  hostStarted: boolean;
  /** The native catalog was being read for an enabled model when the attempt failed. */
  readingCatalog: boolean;
  probeStartedAt: number;
  /** Taken before any cleanup so that closing time never counts towards the probe's own deadline. */
  probeEndedAt: number;
  probeTimeoutMs: number;
}

/** Cause of a failure that did not already carry a qualified one. */
export function classifyCredentialFailure(input: CredentialAttemptProgress): ProviderCredentialFailure {
  if (input.probeStartedAt && input.probeEndedAt &&
      input.probeEndedAt - input.probeStartedAt >= input.probeTimeoutMs - 250) return 'verification-timeout';
  if (input.readingCatalog) return 'no-usable-model';
  return input.hostStarted ? 'provider-error' : 'runtime-unavailable';
}

export interface CredentialFailureCleanup {
  /** Deletes the retained native copy once its server is confirmed stopped. */
  discardNativeCopy(): Promise<boolean>;
  /** Deletes only the key this command published. True when nothing of it remains. */
  removeOwnKey(): boolean;
  /** Whether auth.json holds a key for the provider right now; undefined when unreadable. */
  fileHasKey(): boolean | undefined;
}

/**
 * A failure becomes final only when every copy of the new key is confirmed gone and the fate of the
 * earlier key is observed, not assumed. Anything else stays an unfinished, non-terminal outcome.
 */
export async function settleCredentialFailure(input: {
  failure: ProviderCredentialFailure;
  published: boolean;
  nativeConnected: boolean;
  earlierKey: boolean;
} & CredentialFailureCleanup): Promise<{ failure: ProviderCredentialFailure; previousKey: 'kept' | 'none' } | undefined> {
  const gone = async (): Promise<boolean> => !input.nativeConnected || (await input.discardNativeCopy());
  if (!input.published)
    return (await gone()) && input.fileHasKey() === input.earlierKey
      ? { failure: input.failure, previousKey: input.earlierKey ? 'kept' : 'none' }
      : undefined;
  // With an earlier key next to ours nothing is restored here: the outcome is not final and its
  // retained native record stays untouched. Otherwise the active file key goes first.
  if (input.earlierKey || !input.removeOwnKey() || !(await gone())) return undefined;
  return { failure: input.failure, previousKey: 'none' };
}
