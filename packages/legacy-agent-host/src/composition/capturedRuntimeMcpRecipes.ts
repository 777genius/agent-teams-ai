import { capturedRuntimeMcpReferencesSchema } from './capturedRuntimeMcpReferences.js';
import type { CapturedRuntimeMcpReference } from './capturedRuntimeMcpReferences.js';
export { capturedRuntimeMcpReferencesSchema } from './capturedRuntimeMcpReferences.js';
export type { CapturedRuntimeMcpReference } from './capturedRuntimeMcpReferences.js';
import { z } from 'zod';
import { join } from 'node:path';
import { lstatSync } from 'node:fs';
import { captureCodexConfiguredMcpCatalog } from '@agent-teams/provider-implementations/captured-configuration';
import { readCapturedMcpBytes } from '../mcp-catalog/capturedFile.js';
import { capturedMcpServersSchema } from '../mcp-catalog/capturedServer.js';
import { capturedMcpSourceSchema } from '../mcp-catalog/capturedSource.js';
import { runtimeMemberProfileSchema } from './runtimeProfile.js';
import { nativeProfilePathSchema } from './nativeProcessProfile.js';
import { TeamOwnerStore } from '../adapters/team/TeamOwnerStore.js';
import { readCodexMcpCatalog } from '../adapters/providers/readCodexMcpCatalog.js';
import { capturedNativeProcessFactory, capturedRuntimeTransportCurrent } from '../adapters/providers/capturedNativeProcessFactory.js';
import { openCodeV2CapturedMcp } from '../adapters/providers/OpenCodeV2CapturedMcp.js';
import {
  profileDigestIdentitySchema,
  sameProfileDigestPair,
  validProfileDigestPairs,
} from '../management/commandIdentity.js';
import { managementValuesEqual } from '../management/identity.js';
import { runtimeDigest } from '../runtime/identity.js';
import { TeamLaunchError } from '../team-launch/contracts.js';
import { RuntimeSourceUnavailable } from './runtimeSourceGrantAuthority.js';
import { PreparedRuntimeProfileIdentity } from './PreparedRuntimeRecipeTemplates.js';
import {
  assertRuntimeTemplateIdentity,
  captureRuntimeTemplateIdentity,
  runtimeTemplateIdentitySchema,
} from './runtimeTemplateIdentity.js';
import type { RuntimeRecipeTemplateIdentity } from './runtimeRecipe.js';
import type { RuntimeMemberProfile } from './runtimeProfile.js';
import type { RuntimeLauncherSourceOriginal } from './captureRuntimeProcessOrigin.js';
import type { CapturedHostFingerprintIdentity } from '../adapters/profile/FileHostFingerprintIdentity.js';
import type {
  HostWindowsLaunch,
  PreparedHostLauncher,
} from '../owned-process/HostWindowsLaunch.js';
import type { RuntimeSourceProcessOrigin } from './runtimeSourceProcessOrigin.js';
import { bracketedKeyedCheck, passObservation } from '../adapters/fs/verificationPass.js';

const hash = z.string().regex(/^[a-f0-9]{64}$/u);
const id = z
  .string()
  .min(1)
  .max(256)
  .refine((value) => !value.includes('\0'));
const overlaySchema = z
  .object({
    capturedMcpServers: capturedMcpServersSchema,
    capturedMcpSource: capturedMcpSourceSchema.optional(),
    mcpPolicyPlugin: z.object({ path: nativeProfilePathSchema, sha256: hash }).strict().optional(),
    capturedMcpCatalog: z.unknown().optional(),
  })
  .strict();
export const capturedRuntimeMcpRecipeArtifactSchema = z
  .object({
    schemaVersion: z.literal(1),
    templateIdentity: runtimeTemplateIdentitySchema.optional(),
    commandId: id,
    memberId: id,
    provider: z.enum(['claude', 'codex', 'opencode']),
    baseRecipeDigest: hash,
    baseRecipeIdentity: profileDigestIdentitySchema.optional(),
    cwd: z.string().min(1).max(8192),
    overlay: overlaySchema,
  })
  .strict()
  .refine(validProfileDigestPairs);
const MAX_ARTIFACT_BYTES = 2 * 1024 * 1024;
const held = (): never => {
  throw new TeamLaunchError('hold', 'capture-runtime-mcp-recipe');
};
function checkCurrent(guard: () => void): void {
  const result: unknown = guard();
  if (result !== undefined) {
    void Promise.resolve(result).catch(() => {});
    held();
  }
}
const locator = (commandId: string, memberId: string) =>
  `launches/mcp-recipes/${runtimeDigest([commandId, memberId])}.json`;

function withoutOverlay(profile: RuntimeMemberProfile) {
  const copy: Record<string, unknown> = { ...profile };
  for (const key of [
    'capturedMcpServers',
    'capturedMcpSource',
    'capturedMcpCatalog',
    'mcpPolicyPlugin',
  ])
    delete copy[key];
  return copy;
}
function reconstruct(
  base: RuntimeMemberProfile,
  overlay: z.infer<typeof overlaySchema>
): RuntimeMemberProfile {
  if (
    (base.provider !== 'codex' && overlay.capturedMcpCatalog !== undefined) ||
    (base.provider !== 'opencode' && overlay.mcpPolicyPlugin !== undefined)
  )
    return held();
  if (base.provider === 'opencode' && base.nativeGeneration === 'v2') {
    if (overlay.mcpPolicyPlugin !== undefined || base.mcpPolicyPlugin !== undefined) return held();
    const legacyEmpty =
      !Object.keys(overlay.capturedMcpServers).length &&
      overlay.capturedMcpSource === undefined &&
      base.capturedMcpServers === undefined &&
      base.capturedMcpSource === undefined &&
      base.mcpCatalogSource === undefined;
    if (legacyEmpty) return runtimeMemberProfileSchema.parse(base);
    if (base.protocolRevision !== '2.1.4' || !base.embedded) return held();
    try {
      openCodeV2CapturedMcp(overlay.capturedMcpServers);
    } catch {
      return held();
    }
  }
  const result = runtimeMemberProfileSchema.parse({ ...withoutOverlay(base), ...overlay });
  if (result.provider === 'codex') {
    if (!result.capturedMcpCatalog) return held();
    captureCodexConfiguredMcpCatalog(result.capturedMcpCatalog);
  }
  return result;
}
/** Strict retained artifact validation shared with the original Header history census. */
export function readCapturedRuntimeMcpRecipeArtifact(raw: unknown) {
  try {
    const artifact = capturedRuntimeMcpRecipeArtifactSchema.parse(raw);
    if (
      artifact.templateIdentity &&
      artifact.baseRecipeIdentity &&
      !managementValuesEqual(
        artifact.templateIdentity.fingerprintKdf,
        artifact.baseRecipeIdentity.fingerprintKdf
      )
    )
      return held();
    if (
      (artifact.provider !== 'codex' && artifact.overlay.capturedMcpCatalog !== undefined) ||
      (artifact.provider !== 'opencode' && artifact.overlay.mcpPolicyPlugin !== undefined)
    )
      return held();
    if (artifact.provider === 'codex') {
      if (!artifact.overlay.capturedMcpCatalog) return held();
      captureCodexConfiguredMcpCatalog(artifact.overlay.capturedMcpCatalog);
    }
    return artifact;
  } catch {
    return held();
  }
}

function readArtifact(
  store: TeamOwnerStore,
  commandId: string,
  memberId: string,
  expected?: string
) {
  for (const directory of ['launches', 'launches/mcp-recipes']) {
    try {
      const stat = lstatSync(join(store.directory, directory));
      if (!stat.isDirectory() || stat.isSymbolicLink()) return held();
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT' && expected === undefined)
        return undefined;
      return held();
    }
  }
  let bytes: Buffer | undefined;
  try {
    bytes = readCapturedMcpBytes(
      join(store.directory, locator(commandId, memberId)),
      MAX_ARTIFACT_BYTES
    );
  } catch {
    return held();
  }
  if (!bytes) {
    if (expected !== undefined) return held();
    return undefined;
  }
  try {
    const artifact = readCapturedRuntimeMcpRecipeArtifact(JSON.parse(bytes.toString('utf8')));
    if (
      artifact.commandId !== commandId ||
      artifact.memberId !== memberId ||
      (expected !== undefined && runtimeDigest(artifact) !== expected)
    )
      return held();
    return artifact;
  } catch {
    return held();
  }
}

function read(
  store: TeamOwnerStore,
  commandId: string,
  base: RuntimeMemberProfile,
  expected?: string,
  restoring = false,
  identity?: () => PreparedRuntimeProfileIdentity | undefined
) {
  const artifact = readArtifact(store, commandId, base.memberId, expected);
  if (!artifact) return undefined;
  if (artifact.baseRecipeIdentity === undefined) {
    if (restoring) throw new RuntimeSourceUnavailable();
    return held();
  }
  const pair = preparedBasePair(base, identity?.());
  if (
    artifact.provider !== base.provider ||
    artifact.cwd !== base.cwd ||
    !sameProfileDigestPair(
      artifact.baseRecipeDigest,
      artifact.baseRecipeIdentity,
      pair.baseRecipeDigest,
      pair.baseRecipeIdentity
    )
  ) {
    if (restoring) throw new RuntimeSourceUnavailable();
    return held();
  }
  try {
    return {
      artifact,
      recipe: reconstruct(base, artifact.overlay),
      reference: { memberId: base.memberId, digest: runtimeDigest(artifact) },
    };
  } catch {
    return held();
  }
}

function preparedBasePair(
  base: RuntimeMemberProfile,
  identity: PreparedRuntimeProfileIdentity | undefined
) {
  if (!PreparedRuntimeProfileIdentity.is(identity)) return held();
  return { baseRecipeDigest: identity.digest(base), baseRecipeIdentity: identity.identity };
}

const mcpArtifactReads = {};

/** Original artifact integrity only; this never supplies an executable recipe or current authority. */
export function validateCapturedRuntimeMcpRecipe(
  store: TeamOwnerStore,
  commandId: string,
  reference: CapturedRuntimeMcpReference,
  cwd: string
): void {
  const original = capturedRuntimeMcpReferencesSchema.element.parse(reference),
    selected = id.parse(commandId);
  // Inside a check bracket the first artifact observation is complete and physical, identical
  // repeats are skipped, and the closing phase reads the artifact again.
  bracketedKeyedCheck(
    store,
    JSON.stringify([selected, original.memberId, original.digest, cwd]),
    () => {
      // One artifact observation per verification pass for the same store, command, member and digest.
      const artifact = passObservation<ReturnType<typeof readArtifact>>(
        mcpArtifactReads,
        JSON.stringify([store.directory, selected, original.memberId, original.digest]),
        () => readArtifact(store, selected, original.memberId, original.digest)
      );
      if (!artifact || artifact.cwd !== cwd) return held();
    }
  );
}

/** The caller's existing preparation owns both selected material and the matching Main finalizer. */
export async function prepareCapturedRuntimeLauncher(options: {
  source: RuntimeLauncherSourceOriginal;
  identity: CapturedHostFingerprintIdentity;
  bridge: HostWindowsLaunch;
  assertOriginal(): void;
  assertPreparing(): void;
  parentDeadlineMs?: number;
  retainSettlement?(settlement: Promise<Readonly<{ confirmed: boolean }>>): void;
}) {
  const { source, identity, bridge, assertOriginal, assertPreparing, parentDeadlineMs } = options;
  const stable = () => {
    assertOriginal();
    identity.assertCurrent();
  };
  const preparing = () => {
    stable();
    source.assertCurrent();
    assertPreparing();
    if (
      parentDeadlineMs !== undefined &&
      (!Number.isFinite(parentDeadlineMs) || Date.now() >= parentDeadlineMs)
    )
      return held();
    stable();
    source.assertCurrent();
  };
  preparing();
  const local = source.prepare(identity, preparing);
  options.retainSettlement?.(local.settlement);
  const [material, materialSettlement] = await Promise.allSettled([local.result, local.settlement]);
  if (materialSettlement.status !== 'fulfilled' || !materialSettlement.value.confirmed)
    return held();
  if (material.status !== 'fulfilled') throw material.reason;
  preparing();
  material.value.assertCurrent();
  const original = () => {
    stable();
    material.value.assertCurrent();
  };
  const flight = bridge.prepareLauncher({
    identity,
    assertOriginal: original,
    assertPreparing: preparing,
    ...(source.selection === undefined ? {} : { selection: source.selection }),
    ...(parentDeadlineMs === undefined ? {} : { parentDeadlineMs }),
  });
  options.retainSettlement?.(flight.settlement);
  const [result, settlement] = await Promise.allSettled([flight.result, flight.settlement]);
  if (settlement.status !== 'fulfilled' || !settlement.value.confirmed) return held();
  if (result.status !== 'fulfilled') throw result.reason;
  preparing();
  original();
  const processOrigin = material.value.readProcessOrigin(),
    launcher = result.value;
  launcher.assertProcessOrigin(processOrigin);
  const assertCurrent = () => {
    original();
    launcher.assertProcessOrigin(processOrigin);
    if (!managementValuesEqual(material.value.readProcessOrigin(), processOrigin)) return held();
  };
  assertCurrent();
  return Object.freeze({ launcher, processOrigin, assertCurrent });
}

/** Existing launch-owned private recipe artifacts. Historical construction performs no catalog IO. */
export async function prepareCapturedRuntimeMcpRecipes(options: {
  store: TeamOwnerStore;
  commandId: string;
  baseRecipes: readonly RuntimeMemberProfile[];
  selectedRecipes: readonly RuntimeMemberProfile[];
  templates?: RuntimeRecipeTemplateIdentity | undefined;
  /** Completed proof for this exact base material under the original Host Header. */
  profileIdentity?(base: RuntimeMemberProfile): PreparedRuntimeProfileIdentity;
  assertCurrent(): void;
  withAuthority<T>(action: () => T): T;
  retainedWindowsLaunch?: HostWindowsLaunch;
  processOrigin?(profile: RuntimeMemberProfile): RuntimeSourceProcessOrigin | undefined;
  preparedLauncher?(profile: RuntimeMemberProfile): PreparedHostLauncher;
  prepareLauncher?(profile: RuntimeMemberProfile, assertPreparing: () => void): Promise<void>;
  captureRuntimeTransport?(reference: import('../management/runtimeTransport.js').RuntimeTransportReference | undefined):
    import('../management/runtimeTransport.js').PreparedRuntimeTransport | undefined;
  readCatalog?: typeof readCodexMcpCatalog;
  signal?: AbortSignal;
}): Promise<CapturedRuntimeMcpReference[]> {
  id.parse(options.commandId);
  if (
    options.baseRecipes.length !== options.selectedRecipes.length ||
    options.baseRecipes.length > 256 ||
    new Set(options.baseRecipes.map((row) => row.memberId)).size !== options.baseRecipes.length
  )
    return held();
  const templateIdentity = captureRuntimeTemplateIdentity(options.templates);
  const references: CapturedRuntimeMcpReference[] = [];
  for (const [index, base] of options.baseRecipes.entries()) {
    const selected = options.selectedRecipes[index];
    const nativeV2 = base.provider === 'opencode' && base.nativeGeneration === 'v2';
    if (
      !selected ||
      JSON.stringify(withoutOverlay(base)) !== JSON.stringify(withoutOverlay(selected)) ||
      (nativeV2
        ? (selected.provider === 'opencode' && selected.mcpPolicyPlugin !== undefined) ||
          ((base.protocolRevision !== '2.1.4' || !base.embedded) &&
            (selected.capturedMcpServers !== undefined ||
              selected.capturedMcpSource !== undefined)) ||
          ('capturedMcpCatalog' in selected && selected.capturedMcpCatalog !== undefined)
        : !selected.capturedMcpServers)
    )
      return held();
    checkCurrent(options.assertCurrent);
    let identity: PreparedRuntimeProfileIdentity | undefined,
      identityRead = false;
    const selectedIdentity = () => {
      if (!identityRead) {
        identity = options.profileIdentity?.(base);
        identityRead = true;
      }
      return identity;
    };
    const prior = options.withAuthority(() =>
      read(options.store, options.commandId, base, undefined, false, selectedIdentity)
    );
    if (prior) {
      assertRuntimeTemplateIdentity(prior.artifact.templateIdentity, options.templates);
      if (!!prior.artifact.templateIdentity !== !!templateIdentity) return held();
      checkCurrent(options.assertCurrent);
      references.push(prior.reference);
      continue;
    }
    const basePair = preparedBasePair(base, selectedIdentity());
    const assertSelectedCurrent = () => {
      checkCurrent(options.assertCurrent);
      assertRuntimeTemplateIdentity(templateIdentity, options.templates);
      const current = preparedBasePair(base, selectedIdentity());
      if (
        !sameProfileDigestPair(
          basePair.baseRecipeDigest,
          basePair.baseRecipeIdentity,
          current.baseRecipeDigest,
          current.baseRecipeIdentity
        ) ||
        (templateIdentity &&
          !managementValuesEqual(
            templateIdentity.fingerprintKdf,
            current.baseRecipeIdentity.fingerprintKdf
          ))
      )
        return held();
    };
    assertSelectedCurrent();
    const overlay: z.infer<typeof overlaySchema> = {
      capturedMcpServers: structuredClone(selected.capturedMcpServers ?? {}),
      ...(selected.capturedMcpSource
        ? { capturedMcpSource: structuredClone(selected.capturedMcpSource) }
        : {}),
      ...(selected.provider === 'opencode' && selected.mcpPolicyPlugin
        ? { mcpPolicyPlugin: structuredClone(selected.mcpPolicyPlugin) }
        : {}),
    };
    if (selected.provider === 'codex') {
      const runtimeTransport = selected.runtimeTransport
        ? options.captureRuntimeTransport?.(selected.runtimeTransport) : undefined;
      const assertCatalogCurrent = () => {
        assertSelectedCurrent();
        if (!capturedRuntimeTransportCurrent(selected, runtimeTransport)) return held();
      };
      assertCatalogCurrent();
      if (options.prepareLauncher) await options.prepareLauncher(selected, assertSelectedCurrent);
      assertSelectedCurrent();
      const launcher = options.preparedLauncher?.(selected);
      if (options.retainedWindowsLaunch && !launcher) return held();
      const processOrigin = options.processOrigin?.(selected);
      launcher?.assertProcessOrigin(processOrigin);
      overlay.capturedMcpCatalog = captureCodexConfiguredMcpCatalog(
        await (options.readCatalog ?? readCodexMcpCatalog)(
          selected,
          assertCatalogCurrent,
          options.signal,
          capturedNativeProcessFactory(options.retainedWindowsLaunch, processOrigin, launcher, runtimeTransport)
        )
      );
      launcher?.assertCurrent();
      assertCatalogCurrent();
    }
    assertSelectedCurrent();
    reconstruct(base, overlay);
    const artifact = {
      schemaVersion: 1 as const,
      ...(templateIdentity ? { templateIdentity } : {}),
      commandId: options.commandId,
      memberId: base.memberId,
      provider: base.provider,
      ...basePair,
      cwd: base.cwd,
      overlay,
    };
    if (Buffer.byteLength(JSON.stringify(artifact, null, 2)) + 1 > MAX_ARTIFACT_BYTES)
      return held();
    const reference = options.withAuthority(() => {
      assertSelectedCurrent();
      const existing = read(
        options.store,
        options.commandId,
        base,
        undefined,
        false,
        selectedIdentity
      );
      if (existing) {
        if (runtimeDigest(existing.artifact) !== runtimeDigest(artifact)) return held();
        return existing.reference;
      }
      options.store.write(locator(options.commandId, base.memberId), artifact);
      const published = read(
        options.store,
        options.commandId,
        base,
        runtimeDigest(artifact),
        false,
        selectedIdentity
      );
      assertSelectedCurrent();
      return published!.reference;
    });
    references.push(reference);
  }
  return capturedRuntimeMcpReferencesSchema.parse(references);
}

/** A missing/corrupt original is HOLD; a new launch command can capture new current configuration. */
export function loadCapturedRuntimeMcpRecipe(
  store: TeamOwnerStore,
  commandId: string,
  base: RuntimeMemberProfile,
  reference: CapturedRuntimeMcpReference,
  restoring = false,
  identity?: PreparedRuntimeProfileIdentity
): RuntimeMemberProfile {
  if (reference.memberId !== base.memberId) return held();
  return read(
    store,
    id.parse(commandId),
    base,
    hash.parse(reference.digest),
    restoring,
    () => identity
  )!.recipe;
}
