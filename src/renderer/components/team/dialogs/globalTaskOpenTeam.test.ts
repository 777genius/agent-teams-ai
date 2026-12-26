import { describe, expect, it } from 'vitest';

import { openTeamFailureCode, readOpenTeamDestination } from './globalTaskOpenTeam';

describe('readOpenTeamDestination', () => {
  it('reports a refusal with its short code instead of dropping it', async () => {
    const refusal = Object.assign(new Error('Host team operation busy (not-dispatched)'), {
      code: 'busy',
    });
    await expect(
      readOpenTeamDestination(
        () => Promise.reject(refusal),
        () => true
      )
    ).resolves.toEqual({ kind: 'failed', code: 'busy' });
  });

  it('never exposes free text or user data as the code', () => {
    expect(
      openTeamFailureCode(Object.assign(new Error('x'), { code: 'Team "alice" at /home/u' }))
    ).toBe('unknown');
    expect(openTeamFailureCode(new Error('Host team unavailable'))).toBe('unknown');
    expect(openTeamFailureCode('boom')).toBe('unknown');
  });

  it('treats an empty answer as a failure and a changed task as stale', async () => {
    await expect(
      readOpenTeamDestination(
        async () => null,
        () => true
      )
    ).resolves.toEqual({
      kind: 'failed',
      code: 'empty',
    });
    await expect(
      readOpenTeamDestination(
        () => Promise.reject(new Error('late')),
        () => false
      )
    ).resolves.toEqual({ kind: 'stale' });
    await expect(
      readOpenTeamDestination(
        async () => ({ state: 'ok' }),
        () => true
      )
    ).resolves.toEqual({ kind: 'destination', destination: { state: 'ok' } });
  });
});
