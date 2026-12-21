// decodeWindowsLaunchRefusal.ts validates the closed native launch observation
// before Main retains it. Unknown fields and values are discarded so paths,
// credentials and process authority cannot cross through diagnostic records.
/** Reject arrays and unknown keys before reading untrusted diagnostic fields. */
function exact(value: unknown, keys: string[]): value is Record<string, unknown> {
  return (
    !!value &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    Object.keys(value).sort().join(',') === [...keys].sort().join(',')
  );
}

/** Closed profile-wide launch observations; these values grant no process authority. */
export interface WindowsLaunchRefusalDiagnostic {
  phase: string;
  reason: string;
  dispatched: boolean;
  staged: boolean;
  rootCaptured: boolean;
  deadlineExpired: true | null;
  checkSite: string | null;
}

/** Reject unknown fields before forwarding the existing native launch refusal. */
export function decodeWindowsLaunchRefusal(
  text: string
): WindowsLaunchRefusalDiagnostic | undefined {
  const prefix = 'legacy-agent-host: windows-launch-refusal ';
  if (!text.startsWith(prefix) || text.length > 512) return;
  try {
    const value: unknown = JSON.parse(text.slice(prefix.length));
    if (
      !exact(value, [
        'phase',
        'reason',
        'dispatched',
        'staged',
        'rootCaptured',
        'deadlineExpired',
        'checkSite',
      ]) ||
      ![
        'capture',
        'staging',
        'allocate',
        'launch-chunk',
        'launch-commit',
        'post-commit',
        'prepare',
        'post-prepare',
        'resume',
      ].includes(value.phase as string) ||
      ![
        'sealed',
        'current-false',
        'current-threw',
        'launch-deadline',
        'refused',
        'unknown',
        'result-mismatch',
        'preparation-failed',
      ].includes(value.reason as string) ||
      !['dispatched', 'staged', 'rootCaptured'].every((key) => typeof value[key] === 'boolean') ||
      !(value.deadlineExpired === true || value.deadlineExpired === null) ||
      !(
        value.checkSite === null ||
        ['before-owner', 'after-owner', 'request-builder', 'after-reply'].includes(
          value.checkSite as string
        )
      )
    )
      return;
    return value as unknown as WindowsLaunchRefusalDiagnostic;
  } catch {
    /* Malformed diagnostics cannot establish native launch facts. */
  }
}

/** Forward one closed row while preserving the existing stderr decoder framing. */
export function createWindowsLaunchRefusalDecoder(
  retain?: (value: WindowsLaunchRefusalDiagnostic | WindowsPreallocationTimingDiagnostic) => void
) {
  return (text: string): boolean => {
    const value = decodeWindowsLaunchRefusal(text) ?? decodeWindowsPreallocationTiming(text);
    if (!value) return false;
    retain?.(value);
    return true;
  };
}

/** Closed elapsed observations contain no selected executable or process identity. */
export interface WindowsPreallocationTimingDiagnostic {
  phase: string;
  elapsedMs: number;
}

/** Validate timing independently from launch refusals before retaining stderr evidence. */
export function decodeWindowsPreallocationTiming(
  text: string
): WindowsPreallocationTimingDiagnostic | undefined {
  const prefix = 'legacy-agent-host: windows-preallocation ';
  if (!text.startsWith(prefix) || text.length > 4096) return;
  try {
    const v: unknown = JSON.parse(text.slice(prefix.length));
    if (
      !exact(v, ['phase', 'elapsedMs']) ||
      ![
        'admitted',
        'broker-verified',
        'target-verified',
        'spec-created',
        'allocated',
        'prepare-entered',
        'prepare-verified',
        'process-prepared',
        'owner-installed',
        'remote-capture',
        'remote-staging',
        'remote-allocate',
        'remote-launch-chunk',
        'remote-launch-commit',
        'remote-post-commit',
        'remote-prepare',
        'remote-post-prepare',
      ].includes(v.phase as string) && !/^probe-(?:[1-9]|[1-9][0-9]|100)-(?:admit|dequeue|build-start|build-end|guard-start|guard-end|send-start|send-end|receive|reply|timeout|settled|after-await|lag-[0-9]{1,5}|fencat-(?:error|[0-9]{1,6}-(?:none|[rmgotuxz](?:\.[0-9]{1,12}){4}(?:_[rmgotuxz](?:\.[0-9]{1,12}){4})*))|attr-(?:none|error|[nc](?:[0-9]|10)[sa](?:\.[0-9]{1,12}){4}(?:_[nc](?:[0-9]|10)[sa](?:\.[0-9]{1,12}){4}|_[nc]11u(?:\.[0-9]{1,12}){4})*|[nc]11u(?:\.[0-9]{1,12}){4}(?:_[nc](?:[0-9]|10)[sa](?:\.[0-9]{1,12}){4}|_[nc]11u(?:\.[0-9]{1,12}){4})*)|thread-(?:error|unavailable|[0-9]{1,12}-[0-9]{1,12})|agg-(?:error|(?:verify|fence|observe|guard|rpc-(?:registry|retired|messages|capture|configuration|snapshot|changes|roster|identity|runtime|other))-[0-9]{1,12}-[0-9]{1,12}-[0-9]{1,12}-[0-9]{1,12})|refresh-(?:error|[0-9]{1,12}-[0-9]{1,12}-[0-9]{1,12}-[0-9]{1,12})|cpu-(?:error|overflow|[0-9]{1,12}-[0-9]{1,12}-[0-9]{1,12}-[0-9]{1,12}-[0-9]{1,12}))$/.test(v.phase as string) && !/^probe-main-(?:[1-9]|[1-9][0-9]|100)-(?:enter|exit)$/.test(v.phase as string) && !/^probe-sync-(?:rpc-(?:registry|retired|messages|capture|configuration|snapshot|changes|roster|identity|runtime|other)|verify|observe|guard|fence)-[0-9]{1,5}$/.test(v.phase as string) && !/^probe-lock-(?:controller|cross)-(?:acquired|timeout|error)-[0-9]{1,4}-[0-9]{1,5}$/.test(v.phase as string) && !/^probe-ring-(?:[0-9]{1,3})-(?:[0-9]{1,6})$/.test(v.phase as string) && !/^probe-lock-overflow-(?:controller|cross)$/.test(v.phase as string) ||
      !Number.isSafeInteger(v.elapsedMs) ||
      (v.elapsedMs as number) < 0 ||
      (!(v.phase as string).startsWith('probe-') && (v.elapsedMs as number) > 86_400_000)
    )
      return;
    return v as unknown as WindowsPreallocationTimingDiagnostic;
  } catch {
    /* Malformed timing supplies no native launch evidence. */
  }
}
