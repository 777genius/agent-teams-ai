import { isCanonicalOpenCodeV1Version } from '@agent-teams/legacy-agent-host/runtime-compatibility';
import { runtimeSourceNativeSelectionSchema } from '@agent-teams/legacy-agent-host/runtime-sources';
import {
  classifyNativeVersion,
  getLatestQualifiedOpenCodeV2Version,
  getOpenCodeV2EngineVersion,
} from '@features/opencode-compatibility';
import { OpenCodeV2SupportInstaller } from '@features/opencode-runtime-installer/main';

import type { HostSelectionInputs } from './prepareHostSelection';

/**
 * captureDefaultHostOpenCode.ts selects the resources for normal OpenCode Host
 * startup. The measured CLI determines generation eligibility. V1 retains that
 * CLI, while V2 requires its verified engine graph and separate qualified Bun
 * executor. Missing delivery keeps explicit support repair available.
 */

/** Selection carries execution resources while provider accounts retain their original namespaces. */
type Selection = Pick<
  HostSelectionInputs,
  'opencodePath' | 'opencodeProtocolRevision' | 'opencodeV2'
>;

/** Only a qualified native V2 with missing or corrupt delivery permits support-only recovery. */
export class DefaultHostOpenCodeSupportUnavailable extends Error {}

/**
 * captureDefaultHostOpenCode captures execution resources for the measured native CLI.
 * V2 requires both the selected platform's engine graph and its pinned executor;
 * unavailable support refuses selection without substituting PATH or the CLI.
 */
export async function captureDefaultHostOpenCode(
  binary: { path: string; version: string } | null | undefined,
  platform: NodeJS.Platform,
  arch: string,
  support: Pick<
    OpenCodeV2SupportInstaller,
    'captureInstalled' | 'captureExecutor'
  > = new OpenCodeV2SupportInstaller({
    platform,
    arch,
  })
): Promise<Selection> {
  if (!binary) return {};
  if (isCanonicalOpenCodeV1Version(binary.version))
    return { opencodePath: binary.path, opencodeProtocolRevision: binary.version };
  const native = classifyNativeVersion(binary.version);
  if (native.kind !== 'recognized' || native.generation !== 'v2') return {};
  const engine = getOpenCodeV2EngineVersion(native.version);
  if (!native.productionEligible || !engine || !getLatestQualifiedOpenCodeV2Version(platform, arch))
    return {};
  const embedded = await support
    .captureInstalled(native.version, engine)
    .then((value) => runtimeSourceNativeSelectionSchema.shape.embedded.unwrap().parse(value))
    .catch(() => {
      throw new DefaultHostOpenCodeSupportUnavailable(
        'OpenCode V2 support must be installed or repaired'
      );
    });
  if (embedded.platform !== platform || embedded.arch !== arch || embedded.version !== engine)
    throw new DefaultHostOpenCodeSupportUnavailable(
      'OpenCode V2 support does not match the selected platform and engine'
    );
  // A CLI executable selects the generation but cannot execute the embedded engine.
  // Capture its separately delivered Bun only after the engine graph is verified.
  const executorPath = await support.captureExecutor(native.version).catch(() => {
    throw new DefaultHostOpenCodeSupportUnavailable(
      'OpenCode V2 executor must be installed or repaired'
    );
  });
  return {
    opencodePath: executorPath,
    opencodeProtocolRevision: embedded.version,
    opencodeV2: { ...embedded, externalDirectory: 'deny' },
  };
}
