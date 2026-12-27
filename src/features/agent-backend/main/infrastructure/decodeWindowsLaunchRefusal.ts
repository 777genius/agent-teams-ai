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
  /** Remaining budget after owner check, at resume builder entry, and at deadline refusal. */
  resumeBudgetMs?: [number, number, number];
}

/** Reject unknown fields before forwarding the existing native launch refusal. */
export function decodeWindowsLaunchRefusal(
  text: string
): WindowsLaunchRefusalDiagnostic | undefined {
  const prefix = 'legacy-agent-host: windows-launch-refusal ';
  if (!text.startsWith(prefix) || text.length > 512) return;
  try {
    const value: unknown = JSON.parse(text.slice(prefix.length));
    const keys = [
      'phase',
      'reason',
      'dispatched',
      'staged',
      'rootCaptured',
      'deadlineExpired',
      'checkSite',
    ];
    const timed = !!value && typeof value === 'object' && 'resumeBudgetMs' in value;
    if (
      !exact(value, timed ? [...keys, 'resumeBudgetMs'] : keys) ||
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
    if (timed) {
      const budget = value.resumeBudgetMs;
      if (
        value.phase !== 'resume' ||
        value.reason !== 'launch-deadline' ||
        value.deadlineExpired !== true ||
        value.checkSite !== 'request-builder' ||
        !Array.isArray(budget) ||
        budget.length !== 3 ||
        !budget.every((ms) => Number.isSafeInteger(ms) && ms >= -86_400_000 && ms <= 20_000) ||
        budget[0] < budget[1] || budget[1] < budget[2] || budget[2] > 0
      ) return;
    }
    return value as unknown as WindowsLaunchRefusalDiagnostic;
  } catch {
    /* Malformed diagnostics cannot establish native launch facts. */
  }
}

interface WindowsChunkWriteTiming {
  chunkRef: string;
  outputQueueMs: number;
}

function decodeWindowsChunkWriteTiming(text: string): WindowsChunkWriteTiming | undefined {
  const prefix = 'legacy-agent-host: windows-chunk-write ';
  if (!text.startsWith(prefix) || text.length > 128) return;
  try {
    const value = JSON.parse(text.slice(prefix.length));
    if (
      value &&
      Object.keys(value).sort().join(',') === 'chunkRef,outputQueueMs' &&
      typeof value.chunkRef === 'string' &&
      /^[0-9a-f]{24}$/.test(value.chunkRef) &&
      Number.isSafeInteger(value.outputQueueMs) &&
      value.outputQueueMs >= 0 &&
      value.outputQueueMs <= 86_400_000
    )
      return { chunkRef: value.chunkRef, outputQueueMs: value.outputQueueMs };
  } catch {
    /* Malformed diagnostics cannot establish output timing. */
  }
}

/** Forward one closed row while preserving the existing stderr decoder framing. */
export function createWindowsLaunchRefusalDecoder(
  retain?: (
    value: WindowsLaunchRefusalDiagnostic | WindowsPreallocationTimingDiagnostic | WindowsChunkWriteTiming
  ) => void
) {
  return (text: string): boolean => {
    const value =
      decodeWindowsLaunchRefusal(text) ??
      decodeWindowsPreallocationTiming(text) ??
      decodeWindowsChunkWriteTiming(text);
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
  if (!text.startsWith(prefix) || text.length > 256) return;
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
      ].includes(v.phase as string) ||
      !Number.isSafeInteger(v.elapsedMs) ||
      (v.elapsedMs as number) < 0 ||
      (v.elapsedMs as number) > 86_400_000
    )
      return;
    return v as unknown as WindowsPreallocationTimingDiagnostic;
  } catch {
    /* Malformed timing supplies no native launch evidence. */
  }
}
