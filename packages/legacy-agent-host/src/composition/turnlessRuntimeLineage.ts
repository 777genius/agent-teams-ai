import { normalizeBinding, runtimeDigest } from '../runtime/identity.js';
import { historyDigest } from '../runtime/sessionState.js';
import type { RuntimeBinding, RuntimeSessionRecord } from '../runtime/contracts.js';

export const MAX_TURNLESS_LINEAGE = 64;

export interface TurnlessLineageLink {
  binding: RuntimeBinding;
  reference: string;
}

type ReadRuntime = (binding: RuntimeBinding) => {
  record?: RuntimeSessionRecord | undefined;
  attached: boolean;
};

/**
 * Proves that a released source and every restore ancestor behind it never admitted an input,
 * so the checkpoint `reference` published by `source` carries no conversation history at all.
 * Each link must be the exact released record whose single published checkpoint matches its
 * current history digest; any gap, cycle, live custody or bound overrun is not proof.
 * Returns every link (source first) so the caller can also prove each native session has
 * no transcript; `undefined` means not proven.
 */
export function turnlessRuntimeLineage(
  source: RuntimeSessionRecord,
  reference: string,
  readRuntime: ReadRuntime
): readonly TurnlessLineageLink[] | undefined {
  const seen = new Set<string>();
  const links: TurnlessLineageLink[] = [];
  let record = source,
    selected = reference;
  for (let depth = 0; depth < MAX_TURNLESS_LINEAGE; depth++) {
    const key = runtimeDigest(normalizeBinding(record.binding));
    if (seen.has(key)) return undefined;
    seen.add(key);
    links.push({ binding: normalizeBinding(record.binding), reference: selected });
    if (
      record.phase !== 'closed' ||
      record.custody !== 'released' ||
      record.inputs.length !== 0 ||
      (record.conversation?.sequence ?? 0) !== 0
    )
      return undefined;
    const published =
      record.checkpoints?.filter(
        (item) => item.status === 'published' && item.reference === selected
      ) ?? [];
    if (published.length !== 1 || published[0]!.historyDigest !== historyDigest(record))
      return undefined;
    const parent = record.restoredFrom;
    if (!parent) return links;
    if (
      ['backendId', 'teamId', 'runId', 'memberId'].some(
        (field) =>
          parent.sourceBinding[field as 'memberId'] !== record.binding[field as 'memberId']
      )
    )
      return undefined;
    const observed = readRuntime(parent.sourceBinding);
    if (
      observed.attached ||
      !observed.record ||
      runtimeDigest(normalizeBinding(observed.record.binding)) !==
        runtimeDigest(normalizeBinding(parent.sourceBinding))
    )
      return undefined;
    record = observed.record;
    selected = parent.reference;
  }
  return undefined;
}
