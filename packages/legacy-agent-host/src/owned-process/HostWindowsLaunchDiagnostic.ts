import { performance } from 'node:perf_hooks';
import { channel } from 'node:diagnostics_channel';
import type { LaunchPhase, LaunchRefusal, LaunchCheckSite } from './HostWindowsServices.js';

// HostWindowsLaunchDiagnostic.ts retains the first refusal of one captured
// launch. Its stderr projection contains only closed states, while the existing
// private channel preserves its original capability join for internal observers.
const refusalChannel = channel('agent-teams.legacy-host.first-refusal');
let stderrObserved = false;

/** Retain one original refusal without changing launch, cancellation or custody.
 * The snapshot is read only when the first refusal occurs. Later refusals do
 * not overwrite that observation or repeat publication.
 */
export function createWindowsLaunchRefusalDiagnostic(
  snapshot: () => {
    capability: string;
    phase: LaunchPhase;
    dispatched: boolean;
    staged: boolean;
    rootCaptured: boolean;
  }
) {
  let observed = false;
  return (
    reason: LaunchRefusal,
    deadlineExpired: true | null = null,
    checkSite: LaunchCheckSite = null,
    resumeBudgetMs?: readonly number[]
  ): void => {
    if (observed) return;
    observed = true;
    let captured: ReturnType<typeof snapshot>;
    try {
      captured = snapshot();
    } catch {
      return;
    }
    const { capability, ...fields } = captured;
    const record = { ...fields, reason, deadlineExpired, checkSite };
    // A broken diagnostic pipe cannot decide release of original process custody.
    try {
      if (!stderrObserved) {
        stderrObserved = true;
        process.stderr.on('error', () => {});
      }
      process.stderr.write(
        'legacy-agent-host: windows-launch-refusal ' +
          JSON.stringify(resumeBudgetMs ? { ...record, resumeBudgetMs } : record) + '\n',
        () => {}
      );
    } catch {
      /* The original refusal remains authoritative. */
    }
    if (refusalChannel.hasSubscribers)
      try {
        refusalChannel.publish({ kind: 'native', capability, ...record });
      } catch {
        /* Existing observers cannot replace the original refusal. */
      }
  };
}

/**
 * Original Main staging phases of one retained allocation, timed from that allocation. Each is
 * the moment the phase begins, so `remote-launch-chunk` is the allocate reply and `remote-post-commit`
 * the commit reply.
 */
export const windowsRemoteLaunchTimingPhases = [
  'remote-capture',
  'remote-staging',
  'remote-allocate',
  'remote-launch-chunk',
  'remote-launch-commit',
  'remote-post-commit',
  'remote-prepare',
  'remote-post-prepare',
] as const;
export type WindowsPreallocationPhase =
  | 'admitted'
  | 'broker-verified'
  | 'target-verified'
  | 'spec-created'
  | 'allocated'
  | 'prepare-entered'
  | 'prepare-verified'
  | 'process-prepared'
  | 'owner-installed'
  | (typeof windowsRemoteLaunchTimingPhases)[number];

/** Measure original synchronous launch phases without changing native admission. */
export function createWindowsPreallocationDiagnostic() {
  const start = performance.now();
  return (phase: WindowsPreallocationPhase): void => {
    try {
      if (!stderrObserved) {
        stderrObserved = true;
        process.stderr.on('error', () => {});
      }
      const elapsedMs = Math.round(performance.now() - start);
      if (!Number.isSafeInteger(elapsedMs) || elapsedMs < 0 || elapsedMs > 86_400_000) return;
      process.stderr.write(
        'legacy-agent-host: windows-preallocation ' + JSON.stringify({ phase, elapsedMs }) + '\n',
        () => {}
      );
    } catch {
      /* Timing cannot alter the original launch or cleanup result. */
    }
  };
}

/**
 * Numeric staging phases of one retained allocation, timed from its creation; no identity or
 * launch content. One row per phase entry (repeated chunks share theirs); resume is timed by its
 * owner. Returns the entered phase.
 */
export function createWindowsRemoteLaunchTiming() {
  const observe = createWindowsPreallocationDiagnostic();
  let entered = false;
  return (previous: LaunchPhase, value: LaunchPhase): LaunchPhase => {
    if ((!entered || value !== previous) && value !== 'resume') observe(`remote-${value}`);
    entered = true;
    return value;
  };
}
