import type { RuntimeSessionRecord } from '../runtime/contracts.js';
import type { RuntimeOwner } from '../runtime/RuntimeOwner.js';
import type { MemberEntry, RuntimeMemberObservation } from './MemberEntry.js';

/**
 * A Stop that found the native open still pending leaves held custody. The provider's confirmed
 * exit settles it once that open attempt has ended. A member whose attempt ended without ever
 * creating its provider never spawned (the provider is installed immediately before its open),
 * while a cold observation has no provider to confirm anything and stays held.
 */
export async function releaseStopped(
  runtime: Pick<RuntimeOwner, 'stoppedOpens'>,
  entry: MemberEntry | RuntimeMemberObservation | undefined,
  record: RuntimeSessionRecord,
  assertWriter?: () => void
): Promise<RuntimeSessionRecord> {
  if (record.phase !== 'held' || record.custody !== 'unknown') return record;
  const live = entry && 'profileIdentity' in entry ? entry : undefined;
  const released = await runtime.stoppedOpens.release(
    record.binding,
    async () => (live ? (live.provider ? live.provider.cleanup() : true) : false),
    assertWriter
  );
  return released ?? record;
}
