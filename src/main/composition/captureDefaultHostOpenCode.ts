import { runtimeSourceNativeSelectionSchema } from '@agent-teams/legacy-agent-host/runtime-sources';
import {
  classifyNativeVersion,
  getLatestQualifiedOpenCodeV2Version,
  getOpenCodeV2EngineVersion,
} from '@features/opencode-compatibility';
import { DEFAULT_HOST_OPENCODE_V1_VERSIONS } from '@features/opencode-runtime-installer';
import { OpenCodeV2SupportInstaller } from '@features/opencode-runtime-installer/main';

import type { HostSelectionInputs } from './prepareHostSelection';

type Selection = Pick<
  HostSelectionInputs,
  'opencodePath' | 'opencodeProtocolRevision' | 'opencodeV2'
>;

/** Only a qualified native V2 with missing or corrupt delivery permits support-only recovery. */
export class DefaultHostOpenCodeSupportUnavailable extends Error {}

/** The delivery owner verifies every support file; a native version alone cannot select V2. */
export async function captureDefaultHostOpenCode(
  binary: { path: string; version: string } | null | undefined,
  platform: NodeJS.Platform,
  arch: string,
  support: Pick<OpenCodeV2SupportInstaller, 'captureInstalled'> = new OpenCodeV2SupportInstaller({
    platform,
    arch,
  })
): Promise<Selection> {
  if (!binary) return {};
  // Preserve the exact historical V1 protocol selection, without widening its qualification.
  const v1 = DEFAULT_HOST_OPENCODE_V1_VERSIONS.find((version) => version === binary.version);
  if (v1) return { opencodePath: binary.path, opencodeProtocolRevision: v1 };
  const native = classifyNativeVersion(binary.version);
  if (native.kind !== 'recognized' || native.generation !== 'v2') return {};
  const engine = getOpenCodeV2EngineVersion(native.version);
  if (!native.productionEligible || !engine || !getLatestQualifiedOpenCodeV2Version(platform, arch))
    throw new Error('OpenCode V2 is not qualified for this platform');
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
  return {
    opencodePath: binary.path,
    opencodeProtocolRevision: embedded.version,
    opencodeV2: { ...embedded, externalDirectory: 'deny' },
  };
}
