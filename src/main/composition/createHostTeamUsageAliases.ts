import { isHostTeamSelectionKey } from '@features/agent-backend/contracts';

import type { createTokenUsageFeature } from '@features/token-usage/main';

type UsageTeamAliasResolver = NonNullable<
  Parameters<typeof createTokenUsageFeature>[0]['budgetTeamNameAliases']
>;

/** Expand the existing Usage scope through proven Host ownership; retain original history. */
export function createHostTeamUsageAliases(
  readHostAliases: () => Promise<ReadonlyMap<string, string>>,
  resolveLegacy: UsageTeamAliasResolver
): UsageTeamAliasResolver {
  return async (names) => {
    let hostAliases: ReadonlyMap<string, string>;
    try {
      hostAliases = await readHostAliases();
    } catch {
      const legacy = await resolveLegacy(names.filter((name) => !isHostTeamSelectionKey(name)));
      const unresolvedNames = new Set(legacy.unresolvedNames);
      for (const name of names)
        if (isHostTeamSelectionKey(name)) unresolvedNames.add(name);
      return { aliases: new Map(legacy.aliases), unresolvedNames: [...unresolvedNames] };
    }
    const hostSelections = new Set(hostAliases.values());
    const legacy = await resolveLegacy(
      names.filter((name) => !isHostTeamSelectionKey(name) && !hostAliases.has(name))
    );
    const aliases = new Map(legacy.aliases);
    for (const [physical, logical] of aliases) {
      const hostSelection = hostAliases.get(logical);
      if (hostSelection) aliases.set(physical, hostSelection);
    }
    for (const name of names) {
      const hostSelection = hostAliases.get(name);
      if (hostSelection) aliases.set(name, hostSelection);
    }
    const unresolvedNames = new Set(legacy.unresolvedNames);
    for (const name of names) {
      if (isHostTeamSelectionKey(name) && !hostSelections.has(name)) unresolvedNames.add(name);
    }
    return { aliases, unresolvedNames: [...unresolvedNames] };
  };
}
