import assert from 'node:assert/strict';

const phases = [
  'queued',
  'passed',
  'head-running',
  'pushed',
  'unauthorized',
  'limited',
  'offline',
  'production',
  'rollback',
  'inventory',
  'queue-ready',
  'queue-queued',
  'queue-running',
  'queue-cancelled',
  'queue-ejected',
  'queue-requeued',
  'queue-succeeded',
  'queue-merged',
  'eta-ready',
  'eta-running',
  'eta-completed',
] as const;
export type FixturePhase = (typeof phases)[number];

export interface FixtureState {
  phase: FixturePhase;
  cliAuthenticated: boolean;
  oauthApproved: boolean;
  oauthSlowDown?: boolean;
  healthResponse?: 'healthy' | 'unhealthy' | 'unavailable';
  productionAt?: string;
  headSha?: string;
  baseSha?: string;
  secondaryHeadSha?: string;
  secondaryBaseSha?: string;
  etaStartedAt?: string;
  etaCompletedAt?: string;
  headRunStartedAt?: string;
  headPushedAt?: string;
  headCancelledAt?: string;
}

export function parseFixtureState(contents: string): FixtureState {
  const value: unknown = JSON.parse(contents);
  assert(typeof value === 'object' && value !== null);
  assert('phase' in value && isFixturePhase(value.phase));
  assert('cliAuthenticated' in value && typeof value.cliAuthenticated === 'boolean');
  assert('oauthApproved' in value && typeof value.oauthApproved === 'boolean');
  const oauthSlowDown = 'oauthSlowDown' in value ? value.oauthSlowDown : undefined;
  assert(oauthSlowDown === undefined || typeof oauthSlowDown === 'boolean');
  const healthResponse = 'healthResponse' in value ? value.healthResponse : undefined;
  assert(
    healthResponse === undefined ||
      healthResponse === 'healthy' ||
      healthResponse === 'unhealthy' ||
      healthResponse === 'unavailable'
  );
  const productionAt =
    'productionAt' in value &&
    typeof value.productionAt === 'string' &&
    Number.isFinite(Date.parse(value.productionAt))
      ? value.productionAt
      : undefined;
  if (value.phase === 'production' || value.phase === 'rollback')
    assert(productionAt, 'Missing production fixture time');
  const hashes: Partial<FixtureState> = {};
  for (const key of ['headSha', 'baseSha', 'secondaryHeadSha', 'secondaryBaseSha'] as const) {
    if (!(key in value)) continue;
    const sha = Reflect.get(value, key);
    assert(typeof sha === 'string' && /^[a-f0-9]{40}$/i.test(sha));
    hashes[key] = sha;
  }
  const times: Partial<FixtureState> = {};
  for (const key of [
    'etaStartedAt',
    'etaCompletedAt',
    'headRunStartedAt',
    'headPushedAt',
    'headCancelledAt',
  ] as const) {
    if (!(key in value)) continue;
    const time = Reflect.get(value, key);
    assert(typeof time === 'string' && Number.isFinite(Date.parse(time)));
    times[key] = time;
  }
  if (value.phase.startsWith('eta-')) assert(times.etaStartedAt, 'Missing actual ETA run start');
  if (value.phase === 'eta-completed')
    assert(times.etaCompletedAt, 'Missing actual ETA completion');
  return {
    ...(productionAt ? { productionAt } : {}),
    ...hashes,
    ...times,
    phase: value.phase,
    cliAuthenticated: value.cliAuthenticated,
    oauthApproved: value.oauthApproved,
    ...(oauthSlowDown !== undefined ? { oauthSlowDown } : {}),
    ...(healthResponse !== undefined ? { healthResponse } : {}),
  };
}

function isFixturePhase(value: unknown): value is FixturePhase {
  return phases.some((phase) => phase === value);
}
