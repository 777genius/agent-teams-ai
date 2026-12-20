import { resolve } from 'node:path';

import { ownerKey } from './backendBinding';
import { refreshCapturedRuntimeConfiguration } from './refreshCapturedRuntimeConfiguration';

import type { CapturedRuntimeSources } from '../infrastructure/CapturedRuntimeSources';
import type { DesktopBackendDescriptor } from '../infrastructure/loadDesktopBackendDescriptor';
import type { BackendOwnerRef } from './backendBinding';

type Selection = NonNullable<DesktopBackendDescriptor['management']>[number];

/** Existing source refresh, restricted to providers requested by this captured preflight. */
export async function refreshRequestedRuntimeSources(options: {
  management: readonly Selection[];
  contextId: string;
  owner: BackendOwnerRef;
  projectPath: string;
  providerIds: readonly string[];
  managementProfileId?: string;
  capture(selection: Selection, projectPath: string): Promise<CapturedRuntimeSources | undefined>;
}): Promise<void> {
  const projectPath = resolve(options.projectPath);
  const available = options.management.filter(
    (row) =>
      row.contextId === options.contextId &&
      ownerKey(row.owner) === ownerKey(options.owner) &&
      options.providerIds.includes(row.runtimeId === 'claude' ? 'anthropic' : row.runtimeId)
  );
  for (const runtimeId of ['opencode', 'claude', 'codex']) {
    const rows = available.filter((row) => row.runtimeId === runtimeId);
    const exact = rows.filter((row) => row.projectPath === projectPath);
    const matches = (exact.length ? exact : rows.filter((row) => row.projectPath === null)).filter(
      (row) =>
        runtimeId !== 'opencode' ||
        !options.managementProfileId ||
        row.profileId === options.managementProfileId
    );
    const selected = matches.length === 1 ? matches[0] : undefined;
    if (!selected) continue;
    const sources = await options.capture(selected, projectPath);
    if (sources) await refreshCapturedRuntimeConfiguration(sources, selected);
  }
}
