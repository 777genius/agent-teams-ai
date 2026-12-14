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
    checkSite: LaunchCheckSite = null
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
        'legacy-agent-host: windows-launch-refusal ' + JSON.stringify(record) + '\n',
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
