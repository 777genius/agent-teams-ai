import assert from 'node:assert/strict';

export type FixturePhase = 'queued' | 'passed' | 'pushed' | 'unauthorized' | 'limited' | 'offline' | 'production' | 'rollback';

export interface FixtureState {
  phase: FixturePhase;
  cliAuthenticated: boolean;
  oauthApproved: boolean;
  productionAt?: string;
}

export function parseFixtureState(contents: string): FixtureState {
  const value: unknown = JSON.parse(contents);
  assert(typeof value === 'object' && value !== null);
  assert('phase' in value && isFixturePhase(value.phase));
  assert('cliAuthenticated' in value && typeof value.cliAuthenticated === 'boolean');
  assert('oauthApproved' in value && typeof value.oauthApproved === 'boolean');
  const productionAt = 'productionAt' in value && typeof value.productionAt === 'string' && Number.isFinite(Date.parse(value.productionAt)) ? value.productionAt : undefined;
  if (value.phase === 'production' || value.phase === 'rollback') assert(productionAt, 'Missing production fixture time');
  return {
    ...(productionAt ? { productionAt } : {}),
    phase: value.phase,
    cliAuthenticated: value.cliAuthenticated,
    oauthApproved: value.oauthApproved,
  };
}

function isFixturePhase(value: unknown): value is FixturePhase {
  return ['queued', 'passed', 'pushed', 'unauthorized', 'limited', 'offline', 'production', 'rollback'].some(
    (phase) => phase === value
  );
}
