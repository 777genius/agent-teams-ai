import { normalizeBinding, runtimeDigest } from '../runtime/identity.js';
import type { JsonValue } from '../contracts.js';
import type { RuntimeBinding } from '../runtime/contracts.js';
import type { ExpectedLaunchMember, LaunchRestoration, TeamLaunchRecord } from './contracts.js';

const same = (a: RuntimeBinding | null | undefined, b: RuntimeBinding | null | undefined) =>
  !!a && !!b && runtimeDigest(normalizeBinding(a)) === runtimeDigest(normalizeBinding(b));

/** The generation this Restore follows in the selection chain. A return follows the failed
 * generation it replaces while its checkpoint still belongs to the earlier source. */
export function restorePredecessor(row: LaunchRestoration): RuntimeBinding | undefined {
  return row.replaces ?? row.member.restore?.sourceBinding;
}

/** Only a new selection, or the one return from it, may leave the predecessor's revision. */
export function restoreChangesRecipe(row: LaunchRestoration): boolean {
  return row.configuration !== undefined || row.replaces !== undefined;
}

/** The failed selection which this return undoes (a changed one, or a plain one that never opened):
 * same run, same checkpoint, never itself a return. */
export function replacedRestoration(
  rows: readonly LaunchRestoration[],
  row: LaunchRestoration
): LaunchRestoration | undefined {
  const restore = row.member.restore;
  const matches = rows.filter(
    (item) => item !== row && item.commandId !== row.commandId && same(item.member.binding, row.replaces)
  );
  const failed = matches[0];
  if (
    matches.length !== 1 ||
    !failed?.source ||
    failed.replaces !== undefined ||
    failed.member.memberId !== row.member.memberId ||
    failed.member.restore?.reference !== restore?.reference ||
    !same(failed.member.restore?.sourceBinding, restore?.sourceBinding)
  )
    return undefined;
  return failed;
}

/** One rule for publication and every later read of the revision a Restore may select. */
export function validRestoreRecipe(
  rows: readonly LaunchRestoration[],
  row: LaunchRestoration
): boolean {
  const { source, member, configuration } = row;
  if (!source) return !restoreChangesRecipe(row);
  if (row.replaces !== undefined) {
    const failed = replacedRestoration(rows, row);
    return (
      configuration === undefined &&
      !!failed &&
      runtimeDigest(failed.member) === runtimeDigest(source) &&
      failed.source!.configRevision === member.configRevision
    );
  }
  if (configuration === undefined) return source.configRevision === member.configRevision;
  return (
    !!configuration &&
    typeof configuration === 'object' &&
    !Array.isArray(configuration) &&
    source.configRevision !== member.configRevision
  );
}

/** A prepared launch recipe may only be left through an explicit Restore selection. */
export function restoredRevision(record: TeamLaunchRecord, member: ExpectedLaunchMember): boolean {
  return (record.restorations ?? []).some(
    (row) =>
      row.configuration !== undefined &&
      row.member.memberId === member.memberId &&
      row.member.configRevision === member.configRevision
  );
}

export interface RestoreRecipe {
  configuration?: JsonValue;
  replaces?: RuntimeBinding;
}
