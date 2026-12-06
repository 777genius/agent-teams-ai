import { managementValuesEqual } from '../management/identity.js';
import { TeamLaunchError } from '../team-launch/contracts.js';
import type { TeamHostProfile } from './teamHostProfile.js';
import type { RuntimeMemberProfile } from './runtimeProfile.js';
import type {
  RuntimeSourceRecipeSelection,
  RuntimeRecipeSources,
  RuntimeSourceReference,
} from './runtimeSourceContracts.js';

export interface RuntimeAccountTemplateView {
  readonly profile: TeamHostProfile;
  readonly templates: RuntimeMemberProfile[];
  assertCurrent(): void;
}
const origins = new WeakMap<RuntimeAccountTemplateView, TeamHostProfile>();
const views = new WeakMap<TeamHostProfile, Map<string, RuntimeAccountTemplateView>>();
const selections = new WeakMap<
  RuntimeMemberProfile[],
  { index: number; slot: RuntimeSourceRecipeSelection['slot']; view: RuntimeAccountTemplateView }
>();
const fail = (): never => {
  throw new TeamLaunchError('conflict', 'creation-source-changed');
};
function freeze<T>(value: T): T {
  if (value && typeof value === 'object') {
    Object.values(value).forEach(freeze);
    Object.freeze(value);
  }
  return value;
}

/** Select before any Header read. The immutable projection still owns its actual raw profile. */
export function captureRuntimeAccountTemplateView(
  profile: TeamHostProfile,
  managementProfileId?: string
): RuntimeAccountTemplateView {
  if (managementProfileId === undefined)
    return {
      profile,
      templates: profile.runtime?.providerTemplates ?? [],
      assertCurrent() {},
    };
  const existingView = selectedRuntimeAccountTemplateView(profile);
  if (existingView) {
    const selected = selections.get(existingView.templates)!;
    if (
      selected.slot.kind !== 'account-template' ||
      selected.slot.profileId !== managementProfileId
    )
      return fail();
    existingView.assertCurrent();
    return existingView;
  }
  const retained = views.get(profile)?.get(managementProfileId);
  if (retained) {
    retained.assertCurrent();
    return retained;
  }
  const rows = profile.runtime?.accountTemplates ?? [];
  if (rows.length === 0) {
    const matches =
      profile.management?.filter(
        (row) => row.profileId === managementProfileId && row.provider === 'opencode'
      ) ?? [];
    const template =
      profile.runtime?.providerTemplates?.filter((row) => row.provider === 'opencode') ?? [];
    if (
      matches.length !== 1 ||
      template.length !== 1 ||
      matches[0]!.accountBinding !== template[0]!.accountBinding ||
      !managementValuesEqual(matches[0]!.executable, template[0]!.executable) ||
      !managementValuesEqual(matches[0]!.environment, template[0]!.environment)
    )
      return fail();
    return captureRuntimeAccountTemplateView(profile);
  }
  const matches = rows.flatMap((row, index) =>
    row.profileId === managementProfileId ? [{ row, index }] : []
  );
  if (matches.length !== 1) return fail();
  const selected = matches[0]!;
  const baseline = structuredClone({ runtime: profile.runtime, management: profile.management });
  const templates = structuredClone(profile.runtime?.providerTemplates ?? []);
  const existing = templates.flatMap((row, index) => (row.provider === 'opencode' ? [index] : []));
  if (existing.length !== 1) return fail();
  const index = existing[0]!;
  templates[index] = structuredClone(selected.row.template);
  const projected = { ...profile, runtime: { ...profile.runtime!, providerTemplates: templates } };
  let lost = false;
  const view: RuntimeAccountTemplateView = Object.freeze({
    profile: projected,
    templates,
    assertCurrent() {
      if (lost) return fail();
      if (
        !managementValuesEqual(baseline, {
          runtime: profile.runtime,
          management: profile.management,
        })
      ) {
        lost = true;
        return fail();
      }
    },
  });
  freeze(templates);
  Object.freeze(projected.runtime);
  Object.freeze(projected);
  origins.set(view, profile);
  selections.set(templates, {
    index,
    slot: { kind: 'account-template', index: selected.index, profileId: managementProfileId },
    view,
  });
  const cache = views.get(profile) ?? new Map();
  cache.set(managementProfileId, view);
  views.set(profile, cache);
  return view;
}

/** Historical template indices keep their original meaning. Variants name their actual private slot. */
export function runtimeAccountTemplateSlot(
  templates: RuntimeMemberProfile[] | undefined,
  index: number
): RuntimeSourceRecipeSelection['slot'] {
  const selected = templates && selections.get(templates);
  selected?.view.assertCurrent();
  return selected?.index === index ? { ...selected.slot } : { kind: 'template', index };
}
export function selectedRuntimeAccountTemplateView(
  profile: TeamHostProfile
): RuntimeAccountTemplateView | undefined {
  const templates = profile.runtime?.providerTemplates;
  return templates ? selections.get(templates)?.view : undefined;
}

/** Retained source authority identifies the original account; no current pointer is consulted. */
export function runtimeAccountTemplateViewForReference(
  profile: TeamHostProfile,
  reference: RuntimeSourceReference | undefined,
  sources: RuntimeRecipeSources | undefined
): RuntimeAccountTemplateView | undefined {
  if (!reference || !profile.runtime?.accountTemplates?.length) return undefined;
  const profileId = sources?.accountTemplateProfileId?.({
    sourceId: reference.sourceId,
    revision: reference.revision,
  });
  if (
    profileId === undefined ||
    !profile.runtime.accountTemplates.some((row) => row.profileId === profileId)
  )
    return undefined;
  const matches = profile.runtime.accountTemplates.filter((row) => row.profileId === profileId);
  if (matches.length !== 1) return fail();
  const account = matches[0]!;
  // An existing captured template keeps its original raw slot when its bytes already match.
  if (
    !selectedRuntimeAccountTemplateView(profile) &&
    profile.runtime.providerTemplates?.some((template) =>
      managementValuesEqual(template, account.template)
    )
  )
    return undefined;
  return captureRuntimeAccountTemplateView(profile, profileId);
}

/** One new form uses one account; existing concrete member recipes retain independent bindings. */
export function runtimeAccountTemplateViewForCapture(
  profile: TeamHostProfile,
  references: readonly (RuntimeSourceReference & { memberId: string })[] | undefined,
  sources: RuntimeRecipeSources | undefined,
  teamId: string
): RuntimeAccountTemplateView | undefined {
  const selected = (references ?? []).flatMap((reference) => {
    if (
      profile.runtime?.members.some(
        (row) => row.teamId === teamId && row.memberId === reference.memberId
      )
    )
      return [];
    const view = runtimeAccountTemplateViewForReference(profile, reference, sources);
    return view ? [view] : [];
  });
  const view = selected[0] ?? selectedRuntimeAccountTemplateView(profile);
  if (selected.some((row) => row !== view)) return fail();
  return view;
}

/** Matching account bindings must identify one captured management seed, never the first match. */
export function runtimeAccountTemplateProfileIdForRecipe(
  profile: TeamHostProfile,
  recipe: RuntimeMemberProfile
): string | undefined {
  const matches =
    profile.runtime?.accountTemplates?.filter(
      (row) =>
        row.template.provider === recipe.provider &&
        row.template.accountBinding === recipe.accountBinding
    ) ?? [];
  if (matches.length > 1) return fail();
  return matches[0]?.profileId;
}

/** A structural copy cannot authorize a different raw profile or transfer its prepared templates. */
export function assertRuntimeAccountTemplateViewOriginal(
  view: RuntimeAccountTemplateView,
  profile: TeamHostProfile
): void {
  if (origins.get(view) !== profile) return fail();
  view.assertCurrent();
}

/** Private metadata locator over validated immutable records; absence and ambiguity both refuse. */
export function retainedRuntimeAccountTemplateProfileId(
  records: readonly import('../adapters/profile/FileRuntimeSourceIndex.js').RuntimeSourceRecord[],
  reference: RuntimeSourceReference
): string | undefined {
  const selected = records.filter(
    (row) => row.grant.targetId === reference.sourceId && row.revision === reference.revision
  );
  if (selected.length !== 1) return fail();
  return selected[0]!.grant.runtimeId === 'opencode' ? selected[0]!.grant.profileId : undefined;
}
