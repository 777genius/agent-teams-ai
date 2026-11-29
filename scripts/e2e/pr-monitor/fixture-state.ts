import assert from 'node:assert/strict';

export type FixturePhase = 'queued' | 'passed' | 'pushed' | 'unauthorized' | 'limited' | 'offline';

export interface FixtureState {
  phase: FixturePhase;
  cliAuthenticated: boolean;
  oauthApproved: boolean;
}

export function parseFixtureState(contents: string): FixtureState {
  const value: unknown = JSON.parse(contents);
  assert(typeof value === 'object' && value !== null);
  assert('phase' in value && isFixturePhase(value.phase));
  assert('cliAuthenticated' in value && typeof value.cliAuthenticated === 'boolean');
  assert('oauthApproved' in value && typeof value.oauthApproved === 'boolean');
  return {
    phase: value.phase,
    cliAuthenticated: value.cliAuthenticated,
    oauthApproved: value.oauthApproved,
  };
}

function isFixturePhase(value: unknown): value is FixturePhase {
  return ['queued', 'passed', 'pushed', 'unauthorized', 'limited', 'offline'].some(
    (phase) => phase === value
  );
}
