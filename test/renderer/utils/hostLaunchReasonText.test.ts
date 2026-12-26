import { describe, expect, it } from 'vitest';

import {
  HOST_LAUNCH_MEMBER_REASONS,
  HOST_LAUNCH_PROGRESS_MESSAGES,
} from '../../../src/features/agent-backend/contracts';
import enTeam from '../../../src/features/localization/renderer/locales/en/team.json';
import ruTeam from '../../../src/features/localization/renderer/locales/ru/team.json';
import {
  describeMemberLaunchFailureReason,
  HOST_LAUNCH_REASON_GENERIC_TEXT,
  HOST_LAUNCH_REASON_TEXT,
} from '../../../src/renderer/utils/memberLaunchFailureReasonText';

type Locale = { members: { launchFailure: { host: Record<string, string> } } };
const en = (enTeam as unknown as Locale).members.launchFailure.host;
const ru = (ruTeam as unknown as Locale).members.launchFailure.host;

describe('Host launch reason wording', () => {
  it('explains every reason code the Host can report, in both shipped languages', () => {
    for (const code of HOST_LAUNCH_MEMBER_REASONS) {
      const text = describeMemberLaunchFailureReason(code);
      expect(text, code).toBeTruthy();
      expect(text, code).not.toBe(code);
      expect(en[code], `en ${code}`).toBe(HOST_LAUNCH_REASON_TEXT[code]);
      expect(ru[code], `ru ${code}`).toBeTruthy();
    }
    expect(en.generic).toBe(HOST_LAUNCH_REASON_GENERIC_TEXT);
    expect(ru.generic).toBeTruthy();
  });

  it('never shows an unknown hyphenated code raw, and leaves prose and lone words alone', () => {
    expect(describeMemberLaunchFailureReason('some-new-code')).toBe(
      HOST_LAUNCH_REASON_GENERIC_TEXT
    );
    expect(describeMemberLaunchFailureReason('Provider is not signed in.')).toBe(
      'Provider is not signed in.'
    );
    expect(describeMemberLaunchFailureReason('timeout')).toBe('timeout');
  });

  it('translates every launch progress message of the Host', () => {
    const progress = (locale: unknown) =>
      (locale as { provisioning: { presentation: { progress: Record<string, string> } } })
        .provisioning.presentation.progress;
    for (const [key, text] of Object.entries(HOST_LAUNCH_PROGRESS_MESSAGES)) {
      expect(progress(enTeam)[key], key).toBe(text);
      expect(progress(ruTeam)[key], key).toMatch(/[а-я]/i);
      expect(describeMemberLaunchFailureReason(text, (name: string) => name)).toBe(
        `provisioning.presentation.progress.${key}`
      );
    }
  });

  it('uses the translator with the code-specific key', () => {
    const t = (key: string) => `T:${key}`;
    expect(describeMemberLaunchFailureReason('bootstrap-timeout', t)).toBe(
      'T:members.launchFailure.host.bootstrap-timeout'
    );
    expect(describeMemberLaunchFailureReason('some-new-code', t)).toBe(
      'T:members.launchFailure.host.generic'
    );
  });
});
