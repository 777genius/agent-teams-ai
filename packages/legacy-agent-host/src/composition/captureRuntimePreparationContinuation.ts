import { RuntimeOwnerError } from '../runtime/contracts.js';
import { managementValuesEqual } from '../management/identity.js';
import { readMemberProfileOriginal, readMemberProfilePairs } from './createMemberEntry.js';
import { sameRuntimeTeam } from './sameRuntimeTeam.js';
import { selectedLaunchConfiguration } from './launchConfiguration.js';
import type { MemberEntry, RuntimeMemberObservation } from './MemberEntry.js';

/** Only this selected preparation may advance from absent pairs to its own published proof. */
export function captureRuntimePreparationContinuation(
  original: MemberEntry | RuntimeMemberObservation,
  assertAuthority: () => void
) {
  const team = original.team,
    owner = team.owner;
  const metadata = () => ({
    definition: team.definition,
    capture: team.capture,
    configurationRevision: team.configurationRevision,
    launchId: team.launchId,
    operatorPrincipalId: team.operatorPrincipalId,
    profile: original.profile,
    binding: original.binding,
    delivery: original.delivery,
    config: original.config,
    selection: original.selection,
    configuration: 'assertOriginal' in original ? original.configuration : undefined,
    pairs: 'assertOriginal' in original ? original.profilePairs : undefined,
  });
  const captured = structuredClone(metadata());
  const oldPairs = structuredClone(
    'assertOriginal' in original ? original.profilePairs : readMemberProfilePairs(original)
  );
  let prepared: MemberEntry | undefined,
    accepting = true,
    lost = false;
  function held(): never {
    lost = true;
    throw new RuntimeOwnerError('hold');
  }
  const assertCurrent = () => {
    if (lost) held();
    try {
      assertAuthority();
      if (
        original.team !== team ||
        team.owner !== owner ||
        !managementValuesEqual(metadata(), captured)
      )
        held();
      if (!prepared) {
        if ('assertOriginal' in original) original.assertOriginal();
        else readMemberProfilePairs(original);
        return;
      }
      const entry = prepared;
      if (
        !sameRuntimeTeam(entry.team, team, captured) ||
        !managementValuesEqual(entry.binding, captured.binding) ||
        !managementValuesEqual(entry.delivery, captured.delivery) ||
        !managementValuesEqual(entry.config, captured.config) ||
        Object.entries(captured.profile).some(
          ([key, value]) => !managementValuesEqual(Reflect.get(entry.profile, key), value)
        ) ||
        (captured.configuration !== undefined &&
          !managementValuesEqual(
            selectedLaunchConfiguration(entry.profile),
            captured.configuration
          ))
      )
        held();
      const pairs = readMemberProfilePairs(entry),
        current = readMemberProfileOriginal(entry);
      const skipped =
        captured.definition.members.find((member) => member.memberId === entry.profile.memberId)
          ?.launchPolicy === 'skip';
      const initialSelection = {
        binding: captured.binding,
        generation: entry.profile.generation,
        skipped,
        workAllowed: !skipped,
        ...pairs,
      };
      let selection = captured.selection;
      if (oldPairs === undefined && selection === undefined && current.pairs !== undefined)
        selection = initialSelection;
      if (
        (!managementValuesEqual(
          { selection: entry.selection },
          { selection: captured.selection }
        ) &&
          (entry.selection !== undefined ||
            !managementValuesEqual(
              { selection: captured.selection },
              { selection: initialSelection }
            ))) ||
        (oldPairs !== undefined && !managementValuesEqual(pairs, oldPairs)) ||
        !managementValuesEqual({ selection: current.selection }, { selection })
      )
        held();
    } catch (error) {
      lost = true;
      throw error;
    }
  };
  return {
    assertCurrent,
    onPrepared(entries: readonly MemberEntry[]) {
      if (!accepting || prepared) held();
      assertCurrent();
      const matches = entries.filter((entry) =>
        managementValuesEqual(entry.binding, captured.binding)
      );
      const selected = matches[0];
      if (
        matches.length !== 1 ||
        !selected ||
        (!('assertOriginal' in original) && selected !== original)
      )
        held();
      prepared = selected;
      assertCurrent();
    },
    close() {
      accepting = false;
    },
    assertInstalled(entry: MemberEntry | undefined) {
      assertCurrent();
      if (
        !prepared ||
        entry !== prepared ||
        readMemberProfileOriginal(prepared).pairs === undefined
      )
        held();
    },
  };
}
