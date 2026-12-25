import { HostTeamOperationError } from '@features/agent-backend/renderer';
import { describe, expect, it } from 'vitest';

import { describeHostTeamOperationError } from '@renderer/components/team/dialogs/hostTeamOperationErrorMessage';

const t = ((key: string) => key) as never;
const ok = (code: string, outcome: string) =>
  describeHostTeamOperationError(t, new HostTeamOperationError(code, outcome));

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
      expect(ok(code, 'unknown')?.startsWith(key)).toBe(true);
    }
  });

  it('covers busy, budget, shutdown and invalid results with their own texts', () => {
    expect(ok('busy', 'not-dispatched')).toContain('editTeam.hostErrors.busy');
    expect(ok('budget-blocked', 'not-dispatched')).toContain('editTeam.hostErrors.budgetBlocked');
    expect(ok('shutting-down', 'unknown')).toContain('editTeam.hostErrors.outcomeUnknown');
    expect(ok('context-changed', 'not-dispatched')).toContain('editTeam.hostErrors.notApplied');
    expect(ok('invalid-result', 'unknown')).toContain('editTeam.hostErrors.invalidResult');
  });

  it('closes with the outcome: unknown asks to check, not dispatched says nothing changed', () => {
    expect(ok('hold', 'unknown')).toContain('editTeam.hostErrors.outcomeUnknown');
    expect(ok('hold', 'not-dispatched')).toContain('editTeam.hostErrors.notApplied');
    expect(ok('hold', 'rejected')).toContain('editTeam.hostErrors.notApplied');
    expect(ok('stop-required', 'rejected')).toContain('editTeam.hostErrors.stopRequired');
    expect(ok('hold', 'rejected')).not.toContain('editTeam.hostErrors.stopRequired');
  });

  it('lets one flow replace the text of a code and still closes with the outcome', () => {
    const text = describeHostTeamOperationError(
      t,
      new HostTeamOperationError('conflict', 'not-dispatched'),
      { conflict: 'flow text' }
    );
    expect(text).toBe('flow text editTeam.hostErrors.notApplied');
  });

  it('falls back to the generic text for an unknown code', () => {
    expect(ok('weird', 'unknown')).toContain('editTeam.hostErrors.generic');
  });

  it('recognizes a Host refusal that crossed IPC as a plain message', () => {
    const wrapped = new Error(
      "Error invoking remote method 'team:addMember': Error: Host team operation stop-required (rejected)"
    );
    const text = describeHostTeamOperationError(t, wrapped);
    expect(text).toContain('editTeam.hostErrors.stopRequired');
    expect(text).toContain('editTeam.hostErrors.notApplied');
  });

  it('ignores errors that are not Host operation errors', () => {
    expect(describeHostTeamOperationError(t, new Error('boom'))).toBeNull();
  });
});
