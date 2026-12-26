import { runtimeDigest } from '../runtime/identity.js';
import { isDeepStrictEqual } from 'node:util';
import { sameProfileDigestPair, validProfileDigestPairs } from '../management/commandIdentity.js';
import { TeamLaunchError } from './contracts.js';
import { restoredRevision } from './restoreRecipe.js';
import type { LaunchPreparation, TeamLaunchRecord, TeamLaunchOptions } from './contracts.js';
import { memberActionBlocksSelection, memberActionBlocksStart } from './memberActions.js';
import type { ExpectedLaunchMember, LaunchAttempt, LaunchMemberRecord } from './contracts.js';
import type { RuntimeBinding, RuntimeLaunchPreparationEvidence } from '../runtime/contracts.js';
import type { RuntimeSessionPreparationFlight } from '../runtime/RuntimeOpenPreparation.js';

const identity = (value: unknown): value is string =>
  typeof value === 'string' && value.length > 0 && value.length <= 256 && !value.includes('\0');
const hash = (value: unknown): value is string =>
  typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);

export type LaunchPreparationIntent = Pick<LaunchPreparation, 'sourceRosterRevision'> & {
  members: readonly Pick<LaunchPreparation['members'][number], 'memberId' | 'configuration'>[];
};

/** Derived native digests are not part of caller intent, which survives selected restore. */
export function launchPreparationFingerprint(input: LaunchPreparationIntent): string {
  return runtimeDigest({
    sourceRosterRevision: input.sourceRosterRevision,
    members: input.members.map(({ memberId, configuration }) => ({ memberId, configuration })),
  });
}

/** The actual saved preparation selects its own comparison; no new pair is derived on replay. */
export function readLaunchPreparation(
  record: TeamLaunchRecord,
  commandId: string,
  intent: LaunchPreparationIntent
): LaunchPreparation | undefined {
  const original = record.preparation;
  if (original === undefined) return undefined;
  validateLaunchPreparation(record);
  if (
    original.commandId !== commandId ||
    original.fingerprint !== launchPreparationFingerprint(intent)
  )
    throw new TeamLaunchError('conflict', 'launch-configuration');
  return structuredClone(original);
}

/** Trusted in-memory adoption completes while the existing publication fence is still held. */
export function completeLaunchPublication(
  onPublished: ((created: boolean) => void) | undefined,
  created: boolean
): void {
  const result: unknown = onPublished?.(created);
  if (result !== undefined) {
    void Promise.resolve(result).catch(() => {});
    throw new TeamLaunchError('hold', 'publication-incomplete');
  }
}

/** Project a selected generation back to its immutable prepared origin.
 * The owning launch validator has already validated the complete selection graph.
 * Do not revalidate the final live graph against a historical preparation projection.
 */
function matchesPreparationOrigin(
  record: TeamLaunchRecord,
  selected: TeamLaunchRecord['definition']['members'][number],
  prepared: LaunchPreparation['members'][number]
): boolean {
  const actions = (record.memberActions ?? []).filter(
    (row) => row.phase === 'selected' && row.input.memberId === prepared.memberId
  );
  const restorations = (record.restorations ?? []).filter(
    (row) => row.member.memberId === prepared.memberId
  );
  const consumed = new Set<(typeof actions)[number]>();
  let current = selected;
  for (let step = 0; step <= actions.length; step++) {
    if (
      current.memberId !== prepared.memberId ||
      !validProfileDigestPairs(current) ||
      !sameProfileDigestPair(
        current.baseConfigurationDigest,
        current.baseConfigurationIdentity,
        prepared.baseConfigurationDigest,
        prepared.baseConfigurationIdentity
      ) ||
      (current.configRevision !== prepared.configRevision && !restoredRevision(record, current))
    )
      return false;
    const digest = runtimeDigest(current);
    const predecessors = actions.filter((row) => runtimeDigest(row.selected) === digest);
    if (predecessors.length > 1) return false;
    if (predecessors.length === 1) {
      const edge = predecessors[0]!;
      if (consumed.has(edge)) return false;
      consumed.add(edge);
      current = edge.source;
      continue;
    }
    const restored = restorations.filter((row) => runtimeDigest(row.member) === digest);
    if (restored.length > 1) return false;
    // Neither a fake root nor an apparent restore may borrow another retained
    // selection that ends at the same binding with different descriptor bytes.
    const sameBinding = (binding: typeof current.binding) =>
      binding !== null &&
      current.binding !== null &&
      runtimeDigest(binding) === runtimeDigest(current.binding);
    if (
      actions.some((row) => !consumed.has(row) && sameBinding(row.selected.binding)) ||
      restorations.some(
        (row) => sameBinding(row.member.binding) && runtimeDigest(row.member) !== digest
      )
    )
      return false;
    // An actual restore is an independently qualified historical boundary.
    if (current.restore) return restored.length === 1;
    if (restored.length) return false;
    return sameProfileDigestPair(
      current.configurationDigest,
      current.configurationIdentity,
      prepared.configurationDigest,
      prepared.configurationIdentity
    );
  }
  return false;
}

export function validateLaunchPreparation(record: TeamLaunchRecord): void {
  const input = record.preparation;
  if (input === undefined) return;
  try {
    if (
      !identity(input.commandId) ||
      !identity(input.sourceRosterRevision) ||
      !Array.isArray(input.members) ||
      input.members.length < 1 ||
      input.members.length > 256 ||
      Buffer.byteLength(JSON.stringify(input)) > 256 * 1024 ||
      new Set(input.members.map((member) => member.memberId)).size !== input.members.length ||
      input.fingerprint !== launchPreparationFingerprint(input)
    )
      throw new Error();
    for (const member of input.members) {
      const selected = record.definition.members.find((item) => item.memberId === member.memberId);
      if (selected?.skipped) {
        if (
          !(record.memberActions ?? []).some(
            (action) =>
              action.phase === 'selected' &&
              action.input.action === 'skip' &&
              action.input.memberId === member.memberId &&
              runtimeDigest(action.selected) === runtimeDigest(selected)
          )
        )
          throw new Error();
      }
      if (
        !identity(member.memberId) ||
        !identity(member.configRevision) ||
        !hash(member.configurationDigest) ||
        !hash(member.baseConfigurationDigest) ||
        !validProfileDigestPairs(member) ||
        !member.configuration ||
        typeof member.configuration !== 'object' ||
        Array.isArray(member.configuration) ||
        !selected?.binding ||
        (selected.configRevision !== member.configRevision && !restoredRevision(record, selected)) ||
        !validProfileDigestPairs(selected) ||
        !sameProfileDigestPair(
          selected.baseConfigurationDigest,
          selected.baseConfigurationIdentity,
          member.baseConfigurationDigest,
          member.baseConfigurationIdentity
        ) ||
        !matchesPreparationOrigin(record, selected, member)
      )
        throw new Error();
    }
    if (record.startCommandId && record.startCommandId !== input.commandId) throw new Error();
  } catch {
    throw new TeamLaunchError('hold', 'launch-preparation-corrupt');
  }
}

/** The original option-publication body, kept under the same Team/runtime fences. */
export function publishLaunchPreparation(options: {
  input: Omit<LaunchPreparation, 'fingerprint'>;
  authorized: TeamLaunchOptions['authorized'];
  runtime: TeamLaunchOptions['runtime'];
  load(): TeamLaunchRecord;
  commit(record: TeamLaunchRecord): void;
  onPublished?: ((created: boolean) => void) | undefined;
}): boolean {
  const { input } = options;
  const preparation = structuredClone({
    ...input,
    fingerprint: launchPreparationFingerprint(input),
  });
  const replay = () => {
    const record = options.load();
    if (!record.preparation) return false;
    if (
      record.preparation.commandId !== input.commandId ||
      record.preparation.fingerprint !== preparation.fingerprint
    )
      throw new TeamLaunchError('conflict', 'launch-configuration');
    return true;
  };
  if (
    options.authorized('control', () => {
      if (!replay()) return false;
      completeLaunchPublication(options.onPublished, false);
      return true;
    })
  )
    return false;
  // Runtime has its own fence. Observe outside Team's lock; the synchronous
  // publication below also rejects every claimed launch/open attempt.
  for (const member of input.members) {
    const observed = options.runtime.read(member.memberId);
    const source = observed.record;
    if (
      observed.attached ||
      (source &&
        (source.phase !== 'unopened' ||
          source.custody !== 'released' ||
          source.config !== null ||
          source.openFingerprint !== null ||
          source.sealed))
    )
      throw new TeamLaunchError('conflict', 'launch-already-allocated');
  }
  return options.authorized('control', () => {
    if (replay()) {
      completeLaunchPublication(options.onPublished, false);
      return false;
    }
    const record = options.load();
    if (
      input.sourceRosterRevision !== record.definition.rosterRevision ||
      record.startCommandId ||
      record.members.some((member) => member.attempts.some((attempt) => attempt.claimed))
    )
      throw new TeamLaunchError('conflict', 'launch-scope');
    if (preparation.members.some((m) => memberActionBlocksSelection(record, m.memberId)))
      throw new TeamLaunchError('hold', 'member-action-unresolved');
    for (const member of preparation.members) {
      const selected = record.definition.members.find((item) => item.memberId === member.memberId);
      if (
        !selected?.binding ||
        selected.skipped ||
        !validProfileDigestPairs(selected) ||
        !validProfileDigestPairs(member) ||
        !sameProfileDigestPair(
          selected.baseConfigurationDigest,
          selected.baseConfigurationIdentity,
          member.baseConfigurationDigest,
          member.baseConfigurationIdentity
        )
      )
        throw new TeamLaunchError('conflict', 'launch-member');
      selected.configurationDigest = member.configurationDigest;
      if (member.configurationIdentity === undefined) delete selected.configurationIdentity;
      else selected.configurationIdentity = structuredClone(member.configurationIdentity);
      selected.configRevision = member.configRevision;
    }
    record.preparation = preparation;
    validateLaunchPreparation(record);
    record.definition.rosterRevision = runtimeDigest({
      scope: record.definition.rosterScope ?? record.definition.launchId,
      members: record.definition.members,
    });
    record.fingerprint = runtimeDigest(record.definition);
    options.commit(record);
    completeLaunchPublication(options.onPublished, true);
    return true;
  });
}

/** Same active attempt owns public retirement and its real callback/finalizer independently. */
export interface LaunchOpening {
  readonly key: string;
  readonly memberId: string;
  readonly definition: TeamLaunchRecord['definition'];
  readonly member: LaunchMemberRecord;
  readonly source: RuntimeBinding | undefined;
  readonly authority: (() => void) | undefined;
  readonly commandId: string | undefined;
  readonly completion: ReturnType<typeof Promise.withResolvers<void>>;
  readonly settlement: ReturnType<typeof Promise.withResolvers<void>>;
  expected: LaunchMemberRecord;
  flight?: RuntimeSessionPreparationFlight;
  claimed: boolean;
  claimReady: boolean;
  consumed: boolean;
  lost: boolean;
  debt: boolean;
}
interface LaunchOpeningPorts {
  readonly launch: TeamLaunchOptions;
  readonly active: Map<string, LaunchOpening>;
  readonly deadlines: Map<string, ReturnType<typeof setTimeout>>;
  isSealed(): boolean;
  load(): TeamLaunchRecord;
  current(member: LaunchMemberRecord): LaunchAttempt;
  now(): number;
  write(record: TeamLaunchRecord): void;
  refresh(): void;
  readFreshMemberSource: typeof import('./launchReadiness.js').readFreshMemberSource;
  liveRosterStartAllowed: typeof import('./liveRosterMembership.js').liveRosterStartAllowed;
}

/** Complete preclaim state machine; mutable maps, journal and authority remain with the Owner. */
export function createLaunchOpeningOperations(ports: LaunchOpeningPorts) {
  const { launch, active, deadlines } = ports;
  function held(reason: string): never {
    throw new TeamLaunchError('hold', reason);
  }
  const source = (record: TeamLaunchRecord, selected: ExpectedLaunchMember) =>
    selected.binding ? ports.readFreshMemberSource(record, selected.binding) : undefined;
  function checkStart(
    record: TeamLaunchRecord,
    member: LaunchMemberRecord,
    commandId: string | undefined,
    authority: (() => void) | undefined
  ): void {
    const attempt = ports.current(member);
    const addition = record.nativeAdditions?.find((row) => row.member.memberId === member.memberId);
    if (
      addition &&
      member.currentAttemptId.startsWith('native-add-') &&
      !attempt.claimed &&
      (commandId !== addition.commandId || !authority)
    )
      held('native-add-original-required');
    const action = record.memberActions?.find(
      (row) =>
        row.phase === 'selected' &&
        row.input.action === 'restart' &&
        member.currentAttemptId === `action-${runtimeDigest(row.input.commandId)}`
    );
    if (action && !attempt.claimed && (commandId !== action.input.commandId || !authority))
      held('member-action-original-required');
    if (memberActionBlocksStart(record, member.memberId)) held('member-action-unresolved');
    if (!ports.liveRosterStartAllowed(record, member.memberId, commandId, !!authority))
      held('live-roster-original-required');
  }
  function checkRecord(opening: LaunchOpening, record: TeamLaunchRecord): LaunchMemberRecord {
    if (
      ports.isSealed() ||
      opening.lost ||
      active.get(opening.key) !== opening ||
      ports.now() >= ports.current(opening.member).deadlineMs
    )
      held('opening-original-lost');
    const member = record.members.find((row) => row.memberId === opening.memberId);
    const selected = record.definition.members.find((row) => row.memberId === opening.memberId);
    if (
      !member ||
      !selected ||
      !isDeepStrictEqual(record.definition, opening.definition) ||
      !isDeepStrictEqual(launch.definition, opening.definition) ||
      !isDeepStrictEqual(member, opening.expected) ||
      !isDeepStrictEqual(source(record, selected), opening.source)
    )
      held('opening-original-changed');
    checkStart(record, member, opening.commandId, opening.authority);
    return member;
  }
  function assertOpeningOriginal(opening: LaunchOpening): void {
    try {
      opening.authority?.();
      launch.store.fenced(() => checkRecord(opening, ports.load()));
      opening.authority?.();
    } catch (error) {
      opening.lost = true;
      throw error;
    }
  }
  function progress(): void {
    try {
      if (!ports.isSealed()) ports.refresh();
    } catch {
      /* Original unavailable journal remains held. */
    }
    launch.onProgress?.();
  }
  function abandonPreparation(memberId?: string): void {
    for (const opening of active.values()) {
      if (memberId !== undefined && opening.memberId !== memberId) continue;
      opening.lost = true;
      opening.flight?.abandon();
      if (!opening.consumed) opening.completion.resolve();
      if (!opening.claimed) {
        try {
          launch.store.fenced(() => {
            const record = ports.load(),
              member = record.members.find((row) => row.memberId === opening.memberId);
            if (
              !member ||
              !isDeepStrictEqual(member, opening.expected) ||
              !isDeepStrictEqual(record.definition, opening.definition)
            )
              return;
            const attempt = ports.current(member);
            attempt.status = 'failed';
            attempt.reason = 'preparation-unavailable';
            attempt.noAllocation = true;
            ports.write(record);
          });
        } catch {
          /* Actual pending value still retains cleanup and refuses late claim. */
        }
      }
    }
  }
  async function settlePreparations(): Promise<void> {
    while (active.size) {
      const originals = [...active.values()];
      await Promise.allSettled(originals.map((row) => row.settlement.promise));
      if (originals.some((row) => row.debt && active.get(row.key) === row))
        held('preparation-settlement-unconfirmed');
    }
  }
  function startMember(
    memberId: string,
    assertAuthority?: () => void,
    memberActionCommandId?: string,
    authorized?: TeamLaunchOptions['authorized']
  ): Promise<void> | undefined {
    if (ports.isSealed()) held('sealed');
    const selected = launch.definition.members.find((row) => row.memberId === memberId);
    if (!selected) throw new TeamLaunchError('invalid', 'member');
    const readNoOpening = () => {
      const record = ports.load(),
        member = record.members.find((row) => row.memberId === memberId)!,
        attempt = ports.current(member);
      if (!selected.skipped && !(attempt.status === 'failed' && !selected.restore)) return false;
      checkStart(record, member, memberActionCommandId, assertAuthority);
      return true;
    };
    let noOpening: boolean;
    if (assertAuthority) {
      assertAuthority();
      noOpening = launch.store.fenced(readNoOpening);
      assertAuthority();
    } else noOpening = (authorized ?? launch.authorized)('control', readNoOpening);
    if (noOpening) {
      assertAuthority?.();
      return undefined; // Preserve the actual failed/Skip state without selecting absent material.
    }
    if (selected.binding) assertAuthority ??= launch.runtime.captureAuthority?.(memberId);
    assertAuthority?.();
    const before = launch.store.fenced(() =>
      ports.current(ports.load().members.find((row) => row.memberId === memberId)!)
    );
    if (!selected.skipped && !before.claimed) launch.runtime.assertModelReadiness?.(memberId);
    const prepare = launch.runtime.prepareMember;
    const opening = launch.store.fenced<LaunchOpening | undefined>(() => {
      const record = ports.load(),
        member = record.members.find((row) => row.memberId === memberId)!;
      const attempt = ports.current(member),
        key = `${memberId}:${attempt.attemptId}`;
      checkStart(record, member, memberActionCommandId, assertAuthority);
      const existing = active.get(key);
      if (existing) return existing;
      if ([...active.values()].some((row) => row.memberId === memberId))
        held('preparation-unsettled');
      if (selected.skipped || (attempt.status === 'failed' && !selected.restore)) return undefined;
      if (attempt.claimed && !selected.restore) return undefined;
      if (!attempt.claimed) {
        if (attempt.startedAtMs <= 0) {
          attempt.startedAtMs = ports.now();
          attempt.deadlineMs = attempt.startedAtMs + selected.timeoutMs;
        }
        attempt.hostIncarnation = launch.hostIncarnation;
        attempt.status = 'pending-bootstrap';
        attempt.reason = prepare ? 'preparing' : 'opening';
        attempt.claimed = !prepare;
        attempt.noAllocation = !!prepare;
        ports.write(record);
      } else if (!prepare) {
        if (ports.now() >= attempt.deadlineMs) held('opening-original-lost');
        // The standalone synchronous route adopts a retained restore before Runtime opening.
        // Its existing claim clock remains the only allocation deadline.
        attempt.hostIncarnation = launch.hostIncarnation;
        attempt.status = 'pending-bootstrap';
        attempt.reason = 'opening';
        attempt.noAllocation = false;
        ports.write(record);
      }
      const original = structuredClone(member);
      return {
        key,
        memberId,
        definition: structuredClone(record.definition),
        member: original,
        expected: structuredClone(original),
        source: structuredClone(source(record, selected)),
        authority: assertAuthority,
        commandId: memberActionCommandId,
        completion: Promise.withResolvers<void>(),
        settlement: Promise.withResolvers<void>(),
        claimed: attempt.claimed,
        claimReady: !prepare,
        consumed: false,
        lost: false,
        debt: false,
      } satisfies LaunchOpening;
    });
    if (!opening) return undefined;
    if (active.get(opening.key) === opening) return opening.completion.promise;
    active.set(opening.key, opening);
    const originalAttempt = ports.current(opening.member);
    const evidence = Object.freeze<RuntimeLaunchPreparationEvidence>({
      deadlineMs: originalAttempt.deadlineMs,
      assertCurrent: () => assertOpeningOriginal(opening),
      assertClaimed() {
        assertOpeningOriginal(opening);
        if (!opening.claimed || !opening.claimReady) held('aggregate-claim-required');
      },
      assertAttempt(original, current) {
        assertOpeningOriginal(opening);
        if (
          !isDeepStrictEqual(original, originalAttempt) ||
          !isDeepStrictEqual(current, ports.current(opening.expected))
        )
          held('opening-attempt-changed');
        if (opening.claimReady) {
          if (!opening.claimed || !current.claimed) held('aggregate-claim-required');
          return 'claimed';
        }
        // An old claim is an original to qualify, never this flight's allocation witness.
        return originalAttempt.claimed ? 'retained' : 'preparing';
      },
    });
    const priorTimer = deadlines.get(opening.key);
    if (priorTimer) clearTimeout(priorTimer);
    const timer = setTimeout(
      () => {
        deadlines.delete(opening.key);
        if (!opening.consumed) abandonPreparation(memberId);
        progress();
      },
      Math.max(0, originalAttempt.deadlineMs - ports.now())
    );
    timer.unref();
    deadlines.set(opening.key, timer);
    // Registration above precedes even the synchronous capture inside the actual preparation hook.
    const run = async () => {
      try {
        if (prepare) {
          opening.flight = prepare.call(launch.runtime, memberId, assertAuthority, evidence);
          const [prepared, settlement] = await Promise.allSettled([
            opening.flight.result,
            opening.flight.settlement,
          ]);
          opening.debt = settlement.status !== 'fulfilled' || !settlement.value.confirmed;
          if (opening.debt) held('preparation-settlement-unconfirmed');
          if (prepared.status !== 'fulfilled') throw prepared.reason;
          assertOpeningOriginal(opening);
          prepared.value.assertCurrent();
          launch.runtime.assertModelReadiness?.(memberId, evidence);
          assertOpeningOriginal(opening);
          launch.store.fenced(() => {
            const record = ports.load(),
              member = checkRecord(opening, record),
              attempt = ports.current(member);
            attempt.claimed = true;
            attempt.noAllocation = false;
            attempt.status = 'pending-bootstrap';
            attempt.reason = 'opening';
            // A retained restore adopts this Host only after exact Runtime/source preparation.
            // Its original claim time and deadline never receive another budget.
            attempt.hostIncarnation = launch.hostIncarnation;
            if (!isDeepStrictEqual(member, opening.expected)) ports.write(record);
            opening.expected = structuredClone(member);
            opening.claimed = true;
            opening.claimReady = true;
          });
          evidence.assertClaimed();
          opening.consumed = true;
          await launch.runtime.open(memberId, assertAuthority, prepared.value);
        } else {
          await Promise.resolve();
          assertOpeningOriginal(opening);
          opening.consumed = true;
          await launch.runtime.open(memberId, assertAuthority);
        }
      } catch {
        if (!opening.consumed) abandonPreparation(memberId);
      } finally {
        opening.completion.resolve();
        if (!opening.debt && active.get(opening.key) === opening) active.delete(opening.key);
        opening.settlement.resolve();
        progress();
      }
    };
    void run();
    return opening.completion.promise;
  }
  return {
    startMember,
    settlePreparations,
    abandonPreparation,
    assertOpeningOriginal(memberId: string) {
      const rows = [...active.values()].filter((row) => row.memberId === memberId);
      if (rows.length !== 1) held('opening-original-unavailable');
      assertOpeningOriginal(rows[0]!);
    },
  };
}
