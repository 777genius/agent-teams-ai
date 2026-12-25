import { HostTeamOperationError } from '@features/agent-backend/renderer';
import { describe, expect, it } from 'vitest';

import { describeHostTeamOperationError } from '@renderer/components/team/dialogs/hostTeamOperationErrorMessage';

const t = ((key: string) => key) as never;

describe('describeHostTeamOperationError', () => {
  it('maps Host refusal codes to translated texts, never to the raw message', () => {
    const cases: Record<string, string> = {
      hold: 'editTeam.hostErrors.hold',
      conflict: 'editTeam.hostErrors.conflict',
      'invalid-saved-member-edit': 'editTeam.hostErrors.invalid',
      'context-changed': 'editTeam.hostErrors.contextChanged',
      'saved-config-changed': 'editTeam.hostErrors.savedConfigChanged',
      'save-unresolved': 'editTeam.hostErrors.saveUnresolved',
      refused: 'editTeam.hostErrors.refused',
      'transport-unavailable': 'editTeam.hostErrors.unavailable',
    };
    for (const [code, key] of Object.entries(cases)) {
      expect(describeHostTeamOperationError(t, new HostTeamOperationError(code, 'unknown'))).toBe(
        key
      );
    }
  });

  it('falls back to the generic text for an unknown code', () => {
    expect(describeHostTeamOperationError(t, new HostTeamOperationError('weird', 'unknown'))).toBe(
      'editTeam.hostErrors.generic'
    );
  });

  it('ignores errors that are not Host operation errors', () => {
    expect(describeHostTeamOperationError(t, new Error('boom'))).toBeNull();
  });
});
