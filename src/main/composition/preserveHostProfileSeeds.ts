import { isDeepStrictEqual } from 'node:util';

import type { TeamHostProfile } from '@agent-teams/legacy-agent-host/team-host';

type ManagementSeed = NonNullable<TeamHostProfile['management']>[number];
type Runtime = NonNullable<TeamHostProfile['runtime']>;
type RuntimeSeed = Runtime['members'][number];
type Seed = ManagementSeed | RuntimeSeed;

type SettingsChange =
  | 'namespace'
  | 'account-roots'
  | 'provider-route'
  | 'provider-set'
  | 'runtime-endpoint'
  | 'runtime-template'
  | 'ambiguous-seed'
  | 'invalid-configuration'
  | 'capacity'
  | 'seed-revision';

/** Retaining an old source cannot silently accept a different account or provider route. */
export class HostProfileSettingsChanged extends Error {
  constructor(readonly reason: SettingsChange) {
    super('Existing Host provider settings changed.');
    this.name = 'HostProfileSettingsChanged';
  }
}

function hold(reason: SettingsChange): never {
  throw new HostProfileSettingsChanged(reason);
}
function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}
const roots = [
  'HOME',
  'USERPROFILE',
  'HOMEDRIVE',
  'HOMEPATH',
  'APPDATA',
  'LOCALAPPDATA',
  'XDG_CONFIG_HOME',
  'XDG_DATA_HOME',
  'XDG_STATE_HOME',
  'XDG_CACHE_HOME',
  'CODEX_HOME',
  'CLAUDE_CONFIG_DIR',
  'OPENCODE_CONFIG',
  'OPENCODE_CONFIG_DIR',
  'OPENCODE_TEST_HOME',
  'npm_config_cache',
];

const modelMetadata = new Set([
  'name',
  'family',
  'attachment',
  'reasoning',
  'temperature',
  'tool_call',
  'modalities',
  'open_weights',
  'release_date',
  'last_updated',
  'cost',
  'limit',
  'knowledge',
  'experimental',
  'status',
  'interleaved',
  'capabilities',
]);
function providerRoute(value: unknown, publicCatalog: boolean): unknown {
  if (value === undefined) return {};
  if (!record(value)) return hold('invalid-configuration');
  const { models, name: _name, ...route } = value;
  if (models === undefined) return route;
  if (!record(models)) return hold('invalid-configuration');
  const aliases = Object.entries(models)
    .sort(([a], [b]) => a.localeCompare(b))
    .flatMap(([id, model]) => {
      if (!record(model)) return hold('invalid-configuration');
      const routing = Object.fromEntries(
        Object.entries(model).filter(
          ([key, entry]) =>
            !publicCatalog || (!modelMetadata.has(key) && !(key === 'id' && entry === id))
        )
      );
      return !publicCatalog || Object.keys(routing).length ? [[id, routing]] : [];
    });
  return aliases.length ? { ...route, models: aliases } : route;
}

interface OpenCodePolicy {
  ids: string[];
  routes: Record<string, unknown>;
  policy: Record<string, unknown>;
}
function openCodePolicy(
  environment: Record<string, string>,
  publicCatalog: boolean
): OpenCodePolicy {
  let config: unknown;
  try {
    config = JSON.parse(environment.OPENCODE_CONFIG_CONTENT ?? '{}');
  } catch {
    return hold('invalid-configuration');
  }
  if (!record(config)) return hold('invalid-configuration');
  const providers = config.provider ?? {};
  if (!record(providers)) return hold('invalid-configuration');
  const enabled = config.enabled_providers ?? Object.keys(providers);
  if (
    !Array.isArray(enabled) ||
    !enabled.every((value): value is string => typeof value === 'string')
  )
    return hold('invalid-configuration');
  const ids = [...new Set(enabled)].sort();
  const {
    provider: _provider,
    enabled_providers: _enabled,
    compaction: _compaction,
    ...policy
  } = config;
  return {
    ids,
    routes: Object.fromEntries(ids.map((id) => [id, providerRoute(providers[id], publicCatalog)])),
    policy: publicCatalog
      ? policy
      : {
          ...policy,
          ...(config.compaction === undefined ? {} : { compaction: config.compaction }),
        },
  };
}

function sameSeedSettings(prior: Seed, desired: Seed, publicCatalog: boolean): void {
  if (
    'profileId' in prior &&
    'profileId' in desired &&
    prior.configRevision !== desired.configRevision
  )
    hold('seed-revision');
  if (prior.provider !== desired.provider || prior.accountBinding !== desired.accountBinding)
    hold('account-roots');
  const priorRoots = roots.map((key) => prior.environment[key]);
  const desiredRoots = roots.map((key) => desired.environment[key]);
  if (!isDeepStrictEqual(priorRoots, desiredRoots)) {
    const codexHomeOnly =
      prior.provider === 'codex' &&
      desired.provider === 'codex' &&
      roots.every(
        (key) => key === 'CODEX_HOME' || prior.environment[key] === desired.environment[key]
      );
    hold(codexHomeOnly ? 'provider-route' : 'account-roots');
  }
  if (!isDeepStrictEqual(prior.executable, desired.executable)) hold('provider-route');
  if (prior.provider !== 'opencode' || desired.provider !== 'opencode') return;
  if (prior.endpoint !== desired.endpoint) hold('runtime-endpoint');
  if ((prior.nativeGeneration ?? 'v1') !== (desired.nativeGeneration ?? 'v1'))
    hold('provider-route');
  const before = openCodePolicy(prior.environment, publicCatalog),
    after = openCodePolicy(desired.environment, publicCatalog);
  const shared = before.ids.filter((id) => after.ids.includes(id));
  if (
    !isDeepStrictEqual(before.policy, after.policy) ||
    shared.some((id) => !isDeepStrictEqual(before.routes[id], after.routes[id]))
  )
    hold('provider-route');
  if (
    !isDeepStrictEqual(
      providerRoute(prior.embedded?.providerConfiguration, publicCatalog),
      providerRoute(desired.embedded?.providerConfiguration, publicCatalog)
    )
  )
    hold('provider-route');
  if (!isDeepStrictEqual(before.ids, after.ids)) hold('provider-set');
}

function appendOriginals<T>(
  prior: readonly T[],
  desired: readonly T[],
  key: (row: T) => string,
  compare?: (before: T, after: T) => void
): T[] {
  const old = new Map(prior.map((row) => [key(row), row]));
  if (old.size !== prior.length || new Set(desired.map(key)).size !== desired.length)
    hold('ambiguous-seed');
  for (const row of desired) {
    const original = old.get(key(row));
    if (original !== undefined) compare?.(original, row);
  }
  return structuredClone([...prior, ...desired.filter((row) => !old.has(key(row)))]);
}

export interface HostAccountSettingsChange {
  profileId: string;
  reason:
    | 'account-roots'
    | 'provider-route'
    | 'provider-set'
    | 'runtime-endpoint'
    | 'runtime-support';
  blocked: boolean;
}
function accountChange(
  reason: SettingsChange
): reason is Exclude<HostAccountSettingsChange['reason'], 'runtime-support'> {
  return (
    reason === 'account-roots' ||
    reason === 'provider-route' ||
    reason === 'provider-set' ||
    reason === 'runtime-endpoint'
  );
}

/** Inputs already passed the public Host schema; only new original slots may be appended. */
function mergeHostProfileSeeds(
  prior: TeamHostProfile,
  desired: TeamHostProfile,
  observe?: (seed: Seed, reason: HostAccountSettingsChange['reason']) => void
): TeamHostProfile {
  if (
    !isDeepStrictEqual(
      [
        prior.owner.ownerId,
        prior.owner.revision,
        prior.owner.profileId,
        prior.owner.storageRoot,
        prior.principalId,
      ],
      [
        desired.owner.ownerId,
        desired.owner.revision,
        desired.owner.profileId,
        desired.owner.storageRoot,
        desired.principalId,
      ]
    )
  )
    hold('namespace');
  const repairedSupportAccounts = new Set<string>();
  const repairedSupportProfiles = new Set<string>();
  const noteSupportRepair = (before: Seed, after: Seed, profileId?: string): void => {
    if (
      before.provider === 'opencode' &&
      after.provider === 'opencode' &&
      before.nativeGeneration === 'v2' &&
      after.nativeGeneration === 'v2' &&
      (before.embedded?.directory !== after.embedded?.directory ||
        before.embedded?.manifestSha256 !== after.embedded?.manifestSha256)
    ) {
      repairedSupportAccounts.add(before.accountBinding);
      if (profileId) repairedSupportProfiles.add(profileId);
    }
  };
  const compare = (before: Seed, after: Seed) => {
    const matches = (prior.management ?? []).filter(
      (seed) =>
        seed.provider === before.provider &&
        seed.accountBinding === before.accountBinding &&
        (!('profileId' in before) || seed.profileId === before.profileId)
    );
    const publicCatalog =
      matches.length === 1 &&
      matches[0]?.provider === 'opencode' &&
      matches[0].credentialSource === 'app-managed';
    if (before.provider !== after.provider) hold('ambiguous-seed');
    try {
      sameSeedSettings(before, after, publicCatalog);
    } catch (error) {
      if (!(error instanceof HostProfileSettingsChanged)) throw error;
      const recoverableOpenCodeChange =
        before.provider === 'opencode' &&
        (accountChange(error.reason) || error.reason === 'invalid-configuration');
      const recoverableCliUpdate =
        (before.provider === 'claude' || before.provider === 'codex') &&
        (error.reason === 'provider-route' || error.reason === 'seed-revision');
      if (!observe || (!recoverableOpenCodeChange && !recoverableCliUpdate)) throw error;
      // Keep the saved executable/session seed, but block only this provider account.
      // A supported CLI update must not make the entire Host unavailable.
      observe(
        before,
        error.reason === 'seed-revision' || error.reason === 'invalid-configuration'
          ? 'provider-route'
          : error.reason
      );
      return;
    }
    // A support receipt change is accepted only after all account roots, routes,
    // and provider settings have matched the original captured account.
    noteSupportRepair(before, after, 'profileId' in before ? before.profileId : undefined);
  };
  // A removed managed account must retain its historical seed, but cannot
  // authorize new operations just because its old captured profile still exists.
  for (const seed of prior.management ?? []) {
    if (
      seed.provider !== 'opencode' ||
      seed.credentialSource !== 'app-managed' ||
      desired.management?.some((row) => row.profileId === seed.profileId)
    )
      continue;
    if (!observe) hold('account-roots');
    observe(seed, 'account-roots');
  }
  const managementBase = appendOriginals(
    prior.management ?? [],
    desired.management ?? [],
    (row) => row.profileId,
    compare
  );
  const management = managementBase.map((row) =>
    repairedSupportProfiles.has(row.profileId)
      ? (desired.management?.find((candidate) => candidate.profileId === row.profileId) ?? row)
      : row
  );
  const providerTemplateBase = appendOriginals(
    prior.runtime?.providerTemplates ?? [],
    desired.runtime?.providerTemplates ?? [],
    (row) => row.provider,
    (before, after) => {
      // A new account may become the suggested provider without replacing the captured default slot.
      if (before.accountBinding === after.accountBinding) compare(before, after);
      else if (
        !management.some(
          (seed) =>
            seed.provider === before.provider && seed.accountBinding === before.accountBinding
        )
      )
        hold('account-roots');
    }
  );
  const providerTemplates = providerTemplateBase.map((row) =>
    repairedSupportAccounts.has(row.accountBinding)
      ? (desired.runtime?.providerTemplates?.find(
          (candidate) =>
            candidate.provider === row.provider && candidate.accountBinding === row.accountBinding
        ) ?? row)
      : row
  );
  const desiredAccounts = (desired.runtime?.accountTemplates ?? []).map((row) => {
    const oldSeed = prior.management?.find((seed) => seed.profileId === row.profileId);
    if (!oldSeed) return row;
    const original = prior.runtime?.accountTemplates?.find(
      (account) => account.profileId === row.profileId
    );
    if (original) {
      // compare records support repair only after the original account settings pass validation.
      compare(original.template, row.template);
      return original;
    }
    const templates = (prior.runtime?.providerTemplates ?? []).filter(
      (template) =>
        template.provider === 'opencode' &&
        template.accountBinding === oldSeed.accountBinding &&
        isDeepStrictEqual(template.environment, oldSeed.environment) &&
        isDeepStrictEqual(template.executable, oldSeed.executable)
    );
    if (templates.length !== 1 || templates[0]?.provider !== 'opencode')
      return hold('runtime-template');
    compare(templates[0], row.template);
    return { profileId: row.profileId, template: templates[0] };
  });
  const accountTemplateBase = appendOriginals(
    prior.runtime?.accountTemplates ?? [],
    desiredAccounts,
    (row) => row.profileId,
    (before, after) => compare(before.template, after.template)
  );
  const accountTemplates = accountTemplateBase.map((row) =>
    repairedSupportProfiles.has(row.profileId)
      ? (desired.runtime?.accountTemplates?.find(
          (candidate) => candidate.profileId === row.profileId
        ) ?? row)
      : row
  );
  const members = appendOriginals(
    prior.runtime?.members ?? [],
    desired.runtime?.members ?? [],
    (row) => JSON.stringify([row.teamId, row.memberId]),
    compare
  );
  const teams = appendOriginals(prior.teams, desired.teams, (row) => row.binding.teamId);
  if (
    teams.length > 256 ||
    management.length > 16 ||
    providerTemplates.length > 3 ||
    accountTemplates.length > 16 ||
    members.length > 256
  )
    hold('capacity');
  const result = structuredClone(desired);
  if (prior.management !== undefined || desired.management !== undefined)
    result.management = management;
  if (prior.runtime || desired.runtime)
    result.runtime = {
      ...desired.runtime,
      ...prior.runtime,
      members,
      ...(prior.runtime?.providerTemplates !== undefined ||
      desired.runtime?.providerTemplates !== undefined
        ? { providerTemplates }
        : {}),
      ...(prior.runtime?.accountTemplates !== undefined ||
      desired.runtime?.accountTemplates !== undefined
        ? { accountTemplates }
        : {}),
    };
  result.teams = teams;
  return result;
}

/** Strict callers require all existing provider settings to remain compatible. */
export function preserveHostProfileSeeds(
  prior: TeamHostProfile,
  desired: TeamHostProfile
): TeamHostProfile {
  return mergeHostProfileSeeds(prior, desired);
}

/** Account notices never retarget captured recipes or prevent another healthy provider from opening. */
export function preserveHostProfileSeedsWithAccountSettings(
  prior: TeamHostProfile,
  desired: TeamHostProfile
): {
  profile: TeamHostProfile;
  accountSettingsChanged: HostAccountSettingsChange[];
} {
  const changes = new Map<string, HostAccountSettingsChange>();
  const profile = mergeHostProfileSeeds(prior, desired, (seed, reason) => {
    const ids =
      'profileId' in seed
        ? [seed.profileId]
        : (prior.management ?? [])
            .filter(
              (row) => row.provider === seed.provider && row.accountBinding === seed.accountBinding
            )
            .map((row) => row.profileId);
    if (ids.length !== 1 || ids[0] === undefined) return hold('ambiguous-seed');
    const profileId = ids[0],
      blocked = reason !== 'provider-set',
      previous = changes.get(profileId);
    if (!previous || (!previous.blocked && blocked))
      changes.set(profileId, { profileId, reason, blocked });
  });
  return { profile, accountSettingsChanged: [...changes.values()] };
}
