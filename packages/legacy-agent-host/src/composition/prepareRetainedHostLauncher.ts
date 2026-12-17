import { isDeepStrictEqual } from 'node:util';
import { RuntimeOwnerError } from '../runtime/contracts.js';
import type { RuntimeOpenPreparationContext } from '../runtime/contracts.js';
import type {
  HostWindowsLaunch,
  PreparedHostLauncher,
} from '../owned-process/HostWindowsLaunch.js';
import type { CapturedHostFingerprintIdentity } from '../adapters/profile/FileHostFingerprintIdentity.js';
import type { RuntimeLauncherSourceOriginal } from './captureRuntimeProcessOrigin.js';
import type { RuntimeSourceProcessOrigin } from './runtimeSourceProcessOrigin.js';
import type { MemberEntry } from './MemberEntry.js';
import { withPhysicalOriginalChecks } from './originalCheckRegion.js';

export interface PreparedRuntimeMemberLaunch {
  readonly entry: MemberEntry;
  readonly launcher: PreparedHostLauncher;
  readonly processOrigin: RuntimeSourceProcessOrigin | undefined;
  assertCurrent(): void;
}

/**
 * Prepare the retained Windows launcher of one member from its selected launcher source. The
 * member's preparation step runs here, and is handed to the source and to the launcher (which runs
 * it before qualify-launcher), only in a physical scope: each of those runs checks every load of a
 * retained launch, whatever the step shares elsewhere.
 */
export async function prepareRetainedHostLauncher(input: {
  readonly entry: MemberEntry;
  readonly windowsLaunch: Pick<HostWindowsLaunch, 'prepareLauncher'>;
  readonly source: RuntimeLauncherSourceOriginal;
  readonly deadlineMs?: number;
  captureIdentity(): CapturedHostFingerprintIdentity | undefined;
  retainSettlement: RuntimeOpenPreparationContext['retainSettlement'];
  /** The member's own original, checked with the source, its result and the identity. */
  assertCurrent(): void;
  assertPreparationCurrent(): void;
  /** Process-local step timing of the launcher source and qualification, when diagnostics run. */
  readonly timing?: {
    mark(stage: 'launcher-source' | 'launcher-qualify', edge: 'enter' | 'return'): void;
  };
}): Promise<PreparedRuntimeMemberLaunch> {
  const { entry, source, assertCurrent, timing } = input;
  const step = () => withPhysicalOriginalChecks(input.assertPreparationCurrent);
  step();
  source.assertCurrent();
  const identity = input.captureIdentity();
  if (!identity) throw new RuntimeOwnerError('hold');
  timing?.mark('launcher-source', 'enter');
  const selected = source.prepare(identity, step);
  input.retainSettlement(selected.settlement);
  const [result, settlement] = await Promise.allSettled([selected.result, selected.settlement]);
  timing?.mark('launcher-source', 'return');
  if (settlement.status !== 'fulfilled' || !settlement.value.confirmed)
    throw new RuntimeOwnerError('hold');
  if (result.status !== 'fulfilled') throw result.reason;
  step();
  result.value.assertCurrent();
  const stable = () => {
    assertCurrent();
    source.assertCurrent();
    result.value.assertCurrent();
    identity.assertCurrent();
  };
  timing?.mark('launcher-qualify', 'enter');
  const flight = input.windowsLaunch.prepareLauncher({
    identity,
    assertOriginal: stable,
    assertPreparing: step,
    ...(source.selection === undefined ? {} : { selection: source.selection }),
    ...(input.deadlineMs === undefined ? {} : { parentDeadlineMs: input.deadlineMs }),
  });
  input.retainSettlement(flight.settlement);
  const [prepared, settled] = await Promise.allSettled([flight.result, flight.settlement]);
  timing?.mark('launcher-qualify', 'return');
  if (settled.status !== 'fulfilled' || !settled.value.confirmed)
    throw new RuntimeOwnerError('hold');
  if (prepared.status !== 'fulfilled') throw prepared.reason;
  step();
  stable();
  const origin = result.value.readProcessOrigin();
  prepared.value.assertProcessOrigin(origin);
  const check = () => {
    stable();
    prepared.value.assertProcessOrigin(origin);
    if (!isDeepStrictEqual(result.value.readProcessOrigin(), origin))
      throw new RuntimeOwnerError('hold');
  };
  check();
  return Object.freeze({
    entry,
    launcher: prepared.value,
    processOrigin: origin,
    assertCurrent: check,
  });
}
