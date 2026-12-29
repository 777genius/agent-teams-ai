import { runtimeSourceRefusalSchema } from '@agent-teams/legacy-agent-host/runtime-sources';

/** Retain only the original held result's finite, redacted reason. */
export function sourcePublicationFailure(image: 'A' | 'B', result: { phase: string; reason?: unknown }) {
  if (result.phase !== 'held') return undefined;
  const reason = runtimeSourceRefusalSchema.safeParse(result.reason);
  return { image, phase: 'held' as const, reason: reason.success ? reason.data : 'unknown' as const };
}
