/**
 * Dev-only stage trace of the OpenCode runtime install chain, read by the Desktop E2E when a
 * gate times out. Names and monotonic offsets only: no data, paths or errors.
 */
type InstallStage =
  | 'install-requested'
  | 'install-returned'
  | 'invalidate-returned'
  | 'provider-refresh-started'
  | 'provider-refresh-returned'
  | 'provider-refresh-failed'
  | 'install-settled';

interface TraceWindow {
  __agentTeamsOpenCodeInstallTrace?: { stage: InstallStage; atMs: number }[];
}

const MAX_TRACE_ENTRIES = 64;

export function traceOpenCodeInstallStage(stage: InstallStage): void {
  if (!import.meta.env.DEV || typeof window === 'undefined') return;
  const target = window as unknown as TraceWindow;
  const trace = (target.__agentTeamsOpenCodeInstallTrace ??= []);
  if (trace.length < MAX_TRACE_ENTRIES) trace.push({ stage, atMs: Math.round(performance.now()) });
}
