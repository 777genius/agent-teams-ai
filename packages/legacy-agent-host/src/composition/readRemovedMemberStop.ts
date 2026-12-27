import { RuntimeOwnerError } from '../runtime/contracts.js';
import { normalizeBinding, runtimeDigest } from '../runtime/identity.js';
import type { JsonValue } from '../contracts.js';
import type { RuntimeBinding, RuntimeSessionRecord } from '../runtime/contracts.js';
import type { RuntimeOwner } from '../runtime/RuntimeOwner.js';
import type { TeamLaunchOwner } from '../team-launch/TeamLaunchOwner.js';
import type { HostedTeam, MemberEntry, RuntimeMemberObservation } from './MemberEntry.js';

type Entry = MemberEntry | RuntimeMemberObservation;
interface RemovedMemberStopOptions {
  entries: Iterable<Entry>;
  retainedLaunches: ReadonlyMap<string, { team: HostedTeam; launch: TeamLaunchOwner }>;
  runtime: Pick<RuntimeOwner, 'readCapturedSession'>;
  teamId: string;
  parsed: { memberId: string; expectedGeneration?: string | undefined };
  principalId: string;
  assertWriter(): void;
  projection(entry: Entry, record: RuntimeSessionRecord | undefined): JsonValue;
}

const sameBinding = (left: RuntimeBinding | null | undefined, right: RuntimeBinding) =>
  !!left && runtimeDigest(normalizeBinding(left)) === runtimeDigest(normalizeBinding(right));

/**
 * Stop of a generation that a published live roster removal already closed and released.
 *
 * The removed member keeps its exact old binding in the launch record as history, so a whole
 * Team Stop still names it, while Team control authority correctly refuses a non-member. A
 * removal is published only after its targets were closed and released, so this Stop returns the
 * same released receipt as `runtime.read`. Nothing is stopped or granted here: it needs current
 * Team admin authority, the exact removed generation in the original launch journal, no later
 * membership transition in flight, and a closed, released, detached Runtime record. Anything
 * else rethrows the original refusal.
 */
export function readRemovedMemberStop(
  options: RemovedMemberStopOptions,
  refusal: unknown
): JsonValue {
  if (
    !(refusal instanceof RuntimeOwnerError) ||
    refusal.code !== 'forbidden' ||
    options.parsed.expectedGeneration === undefined
  )
    throw refusal;
  options.assertWriter();
  const proven = proveReleasedRemoval(options, options.parsed.expectedGeneration);
  if (!proven) throw refusal;
  return options.projection(proven.entry, proven.record);
}

function proveReleasedRemoval(
  options: RemovedMemberStopOptions,
  generation: string
): { entry: Entry; record: RuntimeSessionRecord } | undefined {
  try {
    const memberId = options.parsed.memberId;
    const matches = [...options.entries].filter(
      (candidate) =>
        candidate.profile.teamId === options.teamId &&
        candidate.profile.memberId === memberId &&
        candidate.binding.generation === generation
    );
    const entry = matches[0];
    if (
      !entry ||
      matches.some(
        (row) => row.team.owner !== entry.team.owner || !sameBinding(row.binding, entry.binding)
      )
    )
      return undefined;
    const binding = normalizeBinding(entry.binding),
      owner = entry.team.owner;
    const retained = options.retainedLaunches.get(
      runtimeDigest({ teamId: options.teamId, launchId: binding.runId })
    );
    if (retained?.team.owner !== owner) return undefined;
    // The same admin grant an ordinary Team Stop needs reads the original launch journal.
    const removed = () => {
      const view = retained.launch
        .liveMembership((read) => owner.withLaunchAuthority(options.principalId, 'control', read))
        .inspect(memberId);
      const settled = view.history
        .filter((row) => ['selected', 'removed', 'compensated'].includes(row.phase))
        .at(-1);
      return (
        settled?.phase === 'removed' &&
        settled.intent.kind === 'remove' &&
        sameBinding(settled.intent.source?.binding, binding) &&
        sameBinding(view.member?.binding, binding) &&
        !view.history.some((row) => ['pending', 'captured', 'held'].includes(row.phase))
      );
    };
    if (!removed()) return undefined;
    // Custody inspection only, like the removal's own close check; the receipt is still the
    // ordinary authorized projection.
    const observed = options.runtime.readCapturedSession(binding),
      record = observed.record;
    if (
      observed.attached ||
      record?.phase !== 'closed' ||
      record.custody !== 'released' ||
      !sameBinding(record.binding, binding) ||
      !removed()
    )
      return undefined;
    return { entry, record };
  } catch {
    return undefined;
  }
}
