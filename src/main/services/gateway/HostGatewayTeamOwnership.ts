import { hostTeamSelectionKey, isHostTeamSelectionKey } from '@features/agent-backend/contracts';

import type { CapturedHostTeamReads } from '@features/agent-backend/main';

type HostReads = Pick<
  CapturedHostTeamReads,
  | 'bindings'
  | 'unavailableOwners'
  | 'assertCurrent'
  | 'connection'
  | 'logicalConnection'
  | 'product'
  | 'observeSavedConfiguration'
>;

/** Translate existing Host ownership into the gateway's authored team/member names. */
export function createHostGatewayTeamOwnership(
  capture: () => Promise<HostReads | undefined>,
  isLegacyMemberSaved?: (teamName: string, memberName: string) => Promise<boolean>
) {
  const requireReads = (reads: HostReads | undefined): HostReads => {
    if (!reads || reads.unavailableOwners.length)
      throw new Error('Host team ownership is unavailable. Refresh and retry.');
    reads.assertCurrent();
    return reads;
  };

  const logicalTeams = async (reads: HostReads) => {
    const selections = new Set(
      reads.bindings.map((binding) =>
        hostTeamSelectionKey(reads.logicalConnection(binding).handle.handleId)
      )
    );
    const teams = await Promise.all(
      [...selections].map(async (selection) => {
        const product = await reads.product(selection);
        product.assertCurrent();
        return { selection, name: product.data.teamName };
      })
    );
    reads.assertCurrent();
    return teams;
  };

  const find = async (reads: HostReads, name: string) => {
    const matches = (await logicalTeams(reads)).filter(
      (team) => team.name.toLowerCase() === name.toLowerCase()
    );
    if (matches.length > 1) throw new Error('Host team ownership is ambiguous.');
    return matches[0];
  };

  return {
    async resolveTeamName(selection: string) {
      const captured = await capture();
      const draftName = selection.trim();
      // Only an unconfigured Host permits the existing legacy name path.
      // An opaque Host selection must never become a legacy team name.
      if (!captured && !isHostTeamSelectionKey(selection))
        return { teamName: draftName, assertCurrent: () => undefined };
      const reads = requireReads(captured);
      // A new creation draft has no Host handle yet. Its authored name remains
      // the existing gateway owner; saved Host handles must be proved below.
      if (!isHostTeamSelectionKey(selection))
        return { teamName: draftName, assertCurrent: () => reads.assertCurrent() };
      const binding = reads.logicalConnection(reads.connection(selection));
      const logical = hostTeamSelectionKey(binding.handle.handleId);
      const product = await reads.product(logical);
      product.assertCurrent();
      const owner = await find(reads, product.data.teamName);
      if (!owner || owner.selection !== logical)
        throw new Error('Host team ownership changed. Refresh and retry.');
      return {
        teamName: owner.name,
        assertCurrent: () => {
          reads.assertCurrent();
          product.assertCurrent();
        },
      };
    },

    async readUsageAliases(): Promise<ReadonlyMap<string, string>> {
      const captured = await capture();
      if (!captured) return new Map();
      const reads = requireReads(captured);
      const aliases = new Map<string, string>();
      const names = new Set<string>();
      for (const team of await logicalTeams(reads)) {
        const name = team.name.toLowerCase();
        if (names.has(name)) throw new Error('Host team ownership is ambiguous.');
        names.add(name);
        aliases.set(team.name, team.selection);
      }
      reads.assertCurrent();
      return aliases;
    },

    async isMemberSaved(teamName: string, memberName: string): Promise<boolean> {
      const captured = await capture();
      if (!captured && !isHostTeamSelectionKey(teamName) && isLegacyMemberSaved)
        return isLegacyMemberSaved(teamName, memberName);
      const reads = requireReads(captured);
      const team = await find(reads, teamName.trim());
      if (!team) return false;
      // Registry members are the immutable creation intent. Only this existing
      // fenced reader knows the current roster after additions and removals.
      const saved = await reads.observeSavedConfiguration(team.selection);
      saved.assertCurrent();
      const member = memberName.trim().toLowerCase();
      return saved.configuration.members.some((row) => row.name.toLowerCase() === member);
    },
  };
}
