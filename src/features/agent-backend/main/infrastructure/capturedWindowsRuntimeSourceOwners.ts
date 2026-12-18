import type { CapturedWindowsRuntimeSources } from './CapturedWindowsRuntimeSources';
import type { RetainedWindowsCustody } from '@agent-teams/legacy-agent-host/owned-process';
import type {
  RuntimeConfigurationRefreshIntent,
  RuntimeSourceGrant,
  RuntimeSourcePublishIntent,
} from '@agent-teams/legacy-agent-host/runtime-sources';

function unavailable(): never {
  throw new Error('Captured Main source custody unavailable');
}
const owners = new WeakMap<RetainedWindowsCustody, CapturedWindowsRuntimeSources>();

/** Main-only lifetime sidecar; neither a renderer nor the replaceable Host can add an admission. */
export function bindMainWindowsRuntimeSources(
  owner: RetainedWindowsCustody,
  source: CapturedWindowsRuntimeSources
): void {
  if (owners.has(owner)) unavailable();
  owners.set(owner, source);
}
export function prepareMainWindowsRuntimeSource(
  owner: RetainedWindowsCustody,
  grant: RuntimeSourceGrant,
  input: RuntimeSourcePublishIntent,
  current: () => boolean
): () => void {
  return (owners.get(owner) ?? unavailable()).prepare(grant, input, current);
}
export async function prepareMainWindowsRuntimeSourceRecovery(
  owner: RetainedWindowsCustody,
  grant: RuntimeSourceGrant,
  current: () => boolean
): Promise<() => void> {
  return (owners.get(owner) ?? unavailable()).prepareRecovery(grant, current);
}
export async function prepareMainWindowsRuntimeConfiguration(
  owner: RetainedWindowsCustody,
  grant: RuntimeSourceGrant,
  input: RuntimeConfigurationRefreshIntent,
  current: () => boolean
): Promise<() => void> {
  return (owners.get(owner) ?? unavailable()).prepareConfiguration(grant, input, current);
}
