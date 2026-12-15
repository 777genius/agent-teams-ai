import { z } from 'zod';
import { runtimeDigest } from '../runtime/identity.js';
import { TeamLaunchError } from '../team-launch/contracts.js';
import { runtimeMemberProfileSchema } from './runtimeProfile.js';
import { selectOpenCodeV2LaunchModel } from './openCodeV2ModelSelection.js';
import { withOpenCodeSelectedProvider } from './withOpenCodeSelectedProvider.js';
import { withOpenCodeModelLimits } from '../adapters/providers/withOpenCodeModelLimits.js';
import {
  openCodeManagedPreferencesDigest,
  selectedOpenCodeManagedLimits,
} from './openCodeManagedPreferences.js';
import type { RuntimeMemberProfile } from './runtimeProfile.js';

const id = z
  .string()
  .min(1)
  .max(256)
  .refine((value) => !value.includes('\0'));
// A V2 catalog alias can contain two independently captured 256-character IDs
// plus a separator. Native components are validated separately below.
const launchModelId = z
  .string()
  .min(1)
  .max(513)
  .refine((value) => !value.includes('\0'));
const options = z
  .object({
    model: launchModelId.optional(),
    effort: z
      .enum(['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max', 'ultra'])
      .optional(),
    fastMode: z.boolean().optional(),
    permissions: z.enum(['manual', 'bypass']).optional(),
    context: z.enum(['model-default', 'one-million']).optional(),
  })
  .strict();

/** App choices only: executable/account/environment/native identity remain captured. */
export const launchConfigurationSchema = z
  .object({
    members: z
      .array(options.extend({ memberId: id }).strict())
      .min(1)
      .max(256),
  })
  .strict()
  .refine(
    (value) => new Set(value.members.map((member) => member.memberId)).size === value.members.length
  );

/** The same deterministic mapping is used before allocation and after Host restart. */
export function applyLaunchConfiguration(
  base: RuntimeMemberProfile,
  raw: unknown
): RuntimeMemberProfile {
  const selected = options.parse(raw);
  // Externally supplied old V2 sessions keep their captured pair. A new owned
  // embedded session may select a model; native catalog attestation precedes create.
  const v2 = base.provider === 'opencode' && base.nativeGeneration === 'v2';
  const embeddedV2 = v2 && base.protocolRevision === '2.1.4' && base.embedded !== undefined;
  // A slash inside a custom provider ID makes the flattened catalog alias
  // ambiguous with another provider's model path. Without structured catalog
  // provenance, an explicit choice cannot attest that captured native pair.
  const qualifiedCapturedModel =
    v2 && !base.nativeOptions.providerId.includes('/')
      ? `${base.nativeOptions.providerId}/${base.model}`
      : undefined;
  if (
    selected.model !== undefined &&
    selected.model.length > 256 &&
    !embeddedV2 &&
    (!v2 || selected.model !== qualifiedCapturedModel)
  )
    throw new TeamLaunchError('invalid', 'launch-option-unsupported');
  if (v2 && !embeddedV2) {
    // Only an exact provider-qualified catalog alias identifies the captured
    // model. A bare model ID, even when its spelling matches, has no provider
    // provenance and must not select another native session by accident.
    const modelMatches = selected.model === undefined || selected.model === qualifiedCapturedModel;
    if (selected.permissions !== undefined || selected.effort !== undefined || !modelMatches)
      throw new TeamLaunchError('invalid', 'launch-option-unsupported');
  }
  const profile = embeddedV2 ? selectOpenCodeV2LaunchModel(base, selected) : structuredClone(base);
  // V2 is already a structured native pair: either the captured external pair
  // or the fresh embedded candidate above. Never flatten it again here.
  if (
    selected.model !== undefined &&
    !(profile.provider === 'opencode' && profile.nativeGeneration === 'v2')
  ) {
    const prefix = profile.provider === 'opencode' ? `${profile.nativeOptions.providerId}/` : null;
    // App selections are qualified aliases; private OpenCode defaults omit model.
    // Native IDs may themselves contain slashes, so decode exactly one provider prefix.
    profile.model =
      prefix && selected.model.startsWith(prefix)
        ? selected.model.slice(prefix.length)
        : selected.model;
    if (
      profile.provider === 'opencode' &&
      selected.model.includes('/') &&
      !selected.model.startsWith(prefix!)
    ) {
      const separator = selected.model.indexOf('/');
      if (profile.nativeOptions.providerId.includes('/') || separator < 1)
        throw new TeamLaunchError('invalid', 'launch-option-unsupported');
      profile.nativeOptions.providerId = selected.model.slice(0, separator);
      profile.model = selected.model.slice(separator + 1);
      delete profile.nativeOptions.variant;
    }
  }
  if (profile.provider === 'claude') {
    if (selected.effort === 'none' || selected.effort === 'minimal' || selected.effort === 'ultra')
      throw new TeamLaunchError('invalid', 'launch-option-unsupported');
    profile.nativeOptions = {
      ...profile.nativeOptions,
      ...(selected.effort === undefined ? {} : { effort: selected.effort }),
      ...(selected.fastMode === undefined ? {} : { fastMode: selected.fastMode }),
      ...(selected.context === undefined ? {} : { context: selected.context }),
      ...(selected.permissions === undefined
        ? {}
        : {
            permissionMode: selected.permissions === 'bypass' ? 'bypassPermissions' : 'default',
            allowDangerouslySkipPermissions: selected.permissions === 'bypass',
          }),
    };
    // Required Team tools are composed separately; manual mode must not inherit
    // a prior allowlist that silently approves native Bash/Edit requests.
    if (selected.permissions === 'manual') profile.autoAllowedTools = [];
  } else {
    if (
      selected.context !== undefined ||
      (profile.provider === 'opencode' && selected.fastMode !== undefined)
    )
      throw new TeamLaunchError('invalid', 'launch-option-unsupported');
    if (profile.provider === 'codex')
      profile.nativeOptions = {
        ...profile.nativeOptions,
        ...(selected.effort === undefined ? {} : { reasoningEffort: selected.effort }),
        ...(selected.fastMode === undefined ? {} : { fastMode: selected.fastMode }),
        ...(selected.permissions === undefined
          ? {}
          : {
              approvalPolicy: selected.permissions === 'bypass' ? 'never' : 'on-request',
              sandbox: selected.permissions === 'bypass' ? 'danger-full-access' : 'workspace-write',
            }),
      };
    if (profile.provider === 'opencode')
      profile.nativeOptions = {
        ...profile.nativeOptions,
        ...(selected.effort === undefined ? {} : { variant: selected.effort }),
        ...(selected.permissions === undefined
          ? {}
          : { toolApprovalMode: selected.permissions === 'bypass' ? 'auto' : 'manual' }),
      };
  }

  const preferences = profile.provider === 'opencode' ? profile.managedPreferences : undefined;
  if (profile.provider === 'opencode' && profile.nativeGeneration !== 'v2') {
    profile.environment = withOpenCodeSelectedProvider(
      profile.environment,
      profile.nativeOptions.providerId
    );
    const limits = selectedOpenCodeManagedLimits(
      preferences,
      `${profile.nativeOptions.providerId}/${profile.model}`
    );
    if (limits)
      profile.environment = withOpenCodeModelLimits(profile, {
        providerId: profile.nativeOptions.providerId,
        modelId: `${profile.nativeOptions.providerId}/${profile.model}`,
        limits,
      }).environment;
  }
  profile.configRevision = `launch-${runtimeDigest({
    revision: base.configRevision,
    options: selected,
    ...(preferences ? { preferences: openCodeManagedPreferencesDigest(preferences) } : {}),
  })}`;
  return runtimeMemberProfileSchema.parse(profile);
}

export function selectedLaunchConfiguration(
  profile: RuntimeMemberProfile,
  workspaceInherited?: boolean
) {
  const permissions =
    profile.provider === 'claude'
      ? profile.nativeOptions?.permissionMode === 'bypassPermissions'
        ? 'bypass'
        : profile.nativeOptions?.permissionMode === 'default'
          ? 'manual'
          : undefined
      : profile.provider === 'codex'
        ? profile.nativeOptions.approvalPolicy === 'never' &&
          profile.nativeOptions.sandbox === 'danger-full-access'
          ? 'bypass'
          : profile.nativeOptions.approvalPolicy === 'on-request' &&
              profile.nativeOptions.sandbox === 'workspace-write'
            ? 'manual'
            : undefined
        : profile.nativeOptions.toolApprovalMode === 'auto'
          ? 'bypass'
          : profile.nativeOptions.toolApprovalMode === 'manual'
            ? 'manual'
            : undefined;
  const nativeEffort =
    profile.provider === 'codex'
      ? profile.nativeOptions.reasoningEffort
      : profile.provider === 'opencode'
        ? profile.nativeOptions.variant
        : undefined;
  // Native model IDs may contain slashes or repeat the provider prefix. Keep
  // the private selection untouched and qualify the original pair for display.
  const qualifiedModel =
    profile.provider === 'opencode' &&
    /^[a-z0-9._-]+$/i.test(profile.nativeOptions.providerId) &&
    !/\s/u.test(profile.model) &&
    profile.model.split('/').every(Boolean)
      ? `${profile.nativeOptions.providerId}/${profile.model}`
      : undefined;
  return {
    provider: profile.provider,
    workspace: profile.cwd,
    ...(workspaceInherited === undefined ? {} : { workspaceInherited }),
    model: profile.model,
    ...(qualifiedModel === undefined ? {} : { qualifiedModel }),
    capabilities:
      profile.provider === 'claude'
        ? ['model', 'effort', 'fastMode', 'permissions', 'context']
        : profile.provider === 'codex'
          ? ['model', 'effort', 'fastMode', 'permissions']
          : ['model', 'effort', 'permissions'],
    ...(profile.provider === 'claude'
      ? {
          ...(profile.nativeOptions?.effort === undefined
            ? {}
            : { effort: profile.nativeOptions.effort }),
          ...(profile.nativeOptions?.fastMode === undefined
            ? {}
            : { fastMode: profile.nativeOptions.fastMode }),
          ...(profile.nativeOptions?.context === undefined
            ? {}
            : { context: profile.nativeOptions.context }),
        }
      : {}),
    ...(nativeEffort === undefined ? {} : { effort: nativeEffort }),
    ...(profile.provider === 'codex' && profile.nativeOptions.fastMode !== undefined
      ? { fastMode: profile.nativeOptions.fastMode }
      : {}),
    ...(permissions === 'manual' || permissions === 'bypass' ? { permissions } : {}),
  };
}
