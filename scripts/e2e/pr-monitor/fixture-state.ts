import assert from 'node:assert/strict';
import { rename, writeFile } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';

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
  secondaryRegistryUnavailable?: boolean;
  actionsUnavailable?: boolean;
  delayOpenInventory?: boolean;
  holdOpenInventory?: string;
  releaseOpenInventory?: string;
  shippingEvidence?: 'unproven' | 'shared' | 'replacement-unproven' | 'replacement';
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
  const secondaryRegistryUnavailable =
    'secondaryRegistryUnavailable' in value ? value.secondaryRegistryUnavailable : undefined;
  assert(
    secondaryRegistryUnavailable === undefined || typeof secondaryRegistryUnavailable === 'boolean'
  );
  const actionsUnavailable = 'actionsUnavailable' in value ? value.actionsUnavailable : undefined;
  assert(actionsUnavailable === undefined || typeof actionsUnavailable === 'boolean');
  const delayOpenInventory = 'delayOpenInventory' in value ? value.delayOpenInventory : undefined;
  assert(delayOpenInventory === undefined || typeof delayOpenInventory === 'boolean');
  const heldInventory: Partial<FixtureState> = {};
  for (const key of ['holdOpenInventory', 'releaseOpenInventory'] as const) {
    if (!(key in value)) continue;
    const id = Reflect.get(value, key);
    assert(typeof id === 'string' && /^TEST-[a-zA-Z0-9-]{1,100}$/.test(id));
    heldInventory[key] = id;
  }
  assert(
    heldInventory.releaseOpenInventory === undefined ||
      heldInventory.releaseOpenInventory === heldInventory.holdOpenInventory,
    'A release must identify the currently held inventory request'
  );
  const shippingEvidence = 'shippingEvidence' in value ? value.shippingEvidence : undefined;
  assert(
    shippingEvidence === undefined ||
      shippingEvidence === 'unproven' ||
      shippingEvidence === 'shared' ||
      shippingEvidence === 'replacement-unproven' ||
      shippingEvidence === 'replacement'
  );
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
    ...heldInventory,
    phase: value.phase,
    cliAuthenticated: value.cliAuthenticated,
    oauthApproved: value.oauthApproved,
    ...(oauthSlowDown !== undefined ? { oauthSlowDown } : {}),
    ...(healthResponse !== undefined ? { healthResponse } : {}),
    ...(secondaryRegistryUnavailable !== undefined ? { secondaryRegistryUnavailable } : {}),
    ...(actionsUnavailable !== undefined ? { actionsUnavailable } : {}),
    ...(delayOpenInventory !== undefined ? { delayOpenInventory } : {}),
    ...(shippingEvidence !== undefined ? { shippingEvidence } : {}),
  };
}

/** The native process must never observe a partially written fixture state. */
export async function writeFixtureState(file: string, state: FixtureState): Promise<void> {
  const next = file + '.next';
  await writeFile(next, JSON.stringify(state), { mode: 0o600 });
  // Windows refuses to replace a file that a reader (or a scanner) briefly holds open; the
  // replacement stays atomic, so retry only that refusal within a bounded window.
  for (let attempt = 1; ; attempt++) {
    try {
      await rename(next, file);
      return;
    } catch (error) {
      const code: unknown =
        error && typeof error === 'object' && 'code' in error ? error.code : undefined;
      if (
        process.platform !== 'win32' ||
        attempt >= 40 ||
        (code !== 'EPERM' && code !== 'EACCES' && code !== 'EBUSY')
      )
        throw error;
      await delay(Math.min(25 * attempt, 200));
    }
  }
}

function isFixturePhase(value: unknown): value is FixturePhase {
  return phases.some((phase) => phase === value);
}
