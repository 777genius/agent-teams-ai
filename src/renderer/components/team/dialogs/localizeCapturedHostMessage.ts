import type { useAppTranslation } from '@features/localization/renderer';

type TeamTranslator = ReturnType<typeof useAppTranslation>['t'];

// The captured-Host readiness check returns fixed English sentences; recognise them by prefix.
export function localizeCapturedHostMessage(
  message: string | null,
  t: TeamTranslator
): string | null {
  if (!message) return message;
  if (message.startsWith('Captured Host model verification did not complete successfully')) {
    return t('create.prepare.capturedVerificationIncomplete');
  }
  if (message.startsWith('Captured Host model verification timed out')) {
    return t('create.prepare.capturedVerificationTimedOut');
  }
  return message;
}
