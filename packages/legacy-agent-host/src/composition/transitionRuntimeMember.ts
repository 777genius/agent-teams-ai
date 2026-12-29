import { runtimeDigest } from '../runtime/identity.js';
import type {
  LiveRosterFlight as Flight,
  LiveRosterTarget as Target,
  LiveRosterExecutionOptions,
} from './executeLiveRosterMembership.js';
import type { HostedTeam } from './MemberEntry.js';
import type { LiveRosterResponse } from '../team/liveRosterMembership.js';
import type { TeamOwnerErrorCode } from '../team/contracts.js';
import { runtimeDigest as digest } from '../runtime/identity.js';
import { RuntimeOwnerError } from '../runtime/contracts.js';
import type { RuntimeOwner } from '../runtime/RuntimeOwner.js';
import type { RuntimeBinding } from '../runtime/contracts.js';
import type { ExpectedLaunchMember } from '../team-launch/contracts.js';
import type { MemberActionInput, createLaunchMemberActions } from '../team-launch/memberActions.js';

type Actions = ReturnType<typeof createLaunchMemberActions>;
export interface MemberTransitionTarget {
  input: MemberActionInput;
  sourceBinding: RuntimeBinding;
  selected: ExpectedLaunchMember;
  actions: Actions;
  runtime: Pick<RuntimeOwner, 'stopSession' | 'readSession'>;
  /** Same captured Launch retires its public wait; actual preparation remains owned until settlement. */
  abandonPreparation?(): void;
  /** Captured operator grant + original Team/run/member identity, exact epoch across awaits. */
  assertOriginalAuthority(): void;
  /** TeamLifecycleTransitions guard; restart only, cleanup/read remain usable while trashed. */
  assertNewWorkAllowed(): void;
  verifyNewWorkAllowed?(): Promise<void>;
  /** Exact original action proof after source closure, before successor publication or claim. */
  prepareSelected?(): Promise<void>;
  /** Original provider cleanup/endpoint revoke only, not current-member lookup after await. */
  retireOriginal(): Promise<boolean>;
  /** SDK-free endpoint retirement only when no Runtime allocation was proved. */
  retireUnallocated?(): Promise<boolean>;
  /** Synchronous checked publication and rekey of this one captured member. */
  installSelected(publish: (adopt?: (created: boolean) => void) => void): void;
  /** Existing TeamLaunchOwner.startMember publishes its claim before Runtime native allocation. */
  startSelected(): Promise<void> | undefined;
}
const flights = new WeakMap<
  MemberTransitionTarget['runtime'],
  Map<string, { fingerprint: string; pending: Promise<ReturnType<Actions['lookup']>> }>
>();
/** No aggregate relaunch or checkpoint substitution. One original Stop, then one fresh selected entry. */
export function transitionRuntimeMember(target: MemberTransitionTarget) {
  const key = digest(target.sourceBinding),
    fingerprint = digest(target.input);
  let byMember = flights.get(target.runtime);
  if (!byMember) {
    byMember = new Map();
    flights.set(target.runtime, byMember);
  }
  const current = byMember.get(key);
  if (current)
    return current.fingerprint === fingerprint
      ? current.pending
      : Promise.reject(new RuntimeOwnerError('hold'));
  const pending = Promise.resolve().then(() => execute(target));
  byMember.set(key, { fingerprint, pending });
  const clear = () => {
    if (byMember.get(key)?.pending === pending) byMember.delete(key);
  };
  void pending.then(clear, clear);
  return pending;
}
/** Original captured-target closure only; callers retain admission and successor publication. */
export async function closeRuntimeMember(
  target: Pick<
    MemberTransitionTarget,
    | 'runtime'
    | 'sourceBinding'
    | 'assertOriginalAuthority'
    | 'retireOriginal'
    | 'abandonPreparation'
  >
): Promise<() => boolean> {
  const { runtime, sourceBinding } = target;
  target.assertOriginalAuthority();
  target.abandonPreparation?.();
  // stopSession synchronously seals only this original Runtime before its first cleanup await.
  await runtime.stopSession(sourceBinding, target.assertOriginalAuthority);
  target.assertOriginalAuthority();
  const closed = () => {
    const observed = runtime.readSession(sourceBinding);
    return (
      observed.record?.phase === 'closed' &&
      observed.record.custody === 'released' &&
      !observed.attached
    );
  };
  if (!closed()) throw new RuntimeOwnerError('hold');
  // D cleanup and endpoint closure may fail even after logical stop; publication must wait for both.
  if (!(await target.retireOriginal())) throw new RuntimeOwnerError('hold');
  target.assertOriginalAuthority();
  return closed;
}
async function execute(target: MemberTransitionTarget) {
  const { input, actions, runtime, sourceBinding } = target;
  target.assertOriginalAuthority();
  if (
    digest(sourceBinding) !== digest({ ...sourceBinding, generation: input.expectedGeneration }) ||
    sourceBinding.memberId !== input.memberId
  )
    throw new RuntimeOwnerError('conflict');
  // Reopened/lostACK calls are query-only. Never select a later generation or repeat native Stop/open.
  const known = actions.lookup(input.commandId);
  if (!known) throw new RuntimeOwnerError('conflict');
  if (digest(known.input) !== digest(input) || digest(known.selected) !== digest(target.selected))
    throw new RuntimeOwnerError('conflict');
  if (known.phase !== 'prepared') return known;
  if (input.action === 'restart') {
    target.assertNewWorkAllowed();
    await target.verifyNewWorkAllowed?.();
    target.assertOriginalAuthority();
  }
  if (known.noAllocation) {
    if (!actions.proveNoAllocation(input.commandId)) {
      actions.refusePrepared(input.commandId);
      throw new RuntimeOwnerError('hold');
    }
    const admitted = actions.request(input.commandId);
    if (!admitted.created) return admitted.record;
    target.abandonPreparation?.();
    // No original allocation exists: do not fabricate a Stop or physical closure.
    const metadata = runtime.readSession(sourceBinding);
    if (metadata.record?.phase === 'unopened')
      await runtime.stopSession(sourceBinding, target.assertOriginalAuthority);
    if (target.retireUnallocated && !(await target.retireUnallocated()))
      throw new RuntimeOwnerError('hold');
    target.assertOriginalAuthority();
    actions.unallocated(input.commandId);
    target.installSelected((adopt) => {
      actions.publish(input.commandId, adopt);
    });
    return actions.lookup(input.commandId);
  }
  const before = runtime.readSession(sourceBinding);
  const record = before.record;
  // Definitive preselection refusal must not become an eternal requested action.
  // Never join/reissue an unrelated closing or abandoned close claim.
  if (
    !record ||
    !(
      (record.phase === 'allocated' && record.custody === 'owned' && before.attached) ||
      ((record.phase === 'closed' || record.phase === 'unopened') &&
        record.custody === 'released' &&
        !before.attached)
    )
  ) {
    actions.refusePrepared(input.commandId);
    throw new RuntimeOwnerError('hold');
  }
  const admitted = actions.request(input.commandId);
  if (!admitted.created) return admitted.record;
  const closed = await closeRuntimeMember(target);
  if (input.action === 'restart') {
    target.assertNewWorkAllowed();
    await target.verifyNewWorkAllowed?.();
    target.assertOriginalAuthority();
    await target.prepareSelected?.();
    target.assertOriginalAuthority();
  }
  actions.closed(input.commandId, closed);
  target.installSelected((adopt) => {
    actions.publish(input.commandId, adopt);
  });
  if (input.action === 'restart') {
    target.assertNewWorkAllowed();
    await target.verifyNewWorkAllowed?.();
    target.assertNewWorkAllowed();
    const opening = target.startSelected();
    if (opening) await opening;
  }
  return actions.lookup(input.commandId);
}

/** Original target custody and compensation over the caller-owned flight. */
export function createLiveRosterCleanup(ports: {
  assertFlight(
    options: LiveRosterExecutionOptions,
    flight: Flight,
    fresh?: boolean,
    checkCapture?: boolean
  ): void;
  equal(left: unknown, right: unknown): boolean;
  code(error: unknown): TeamOwnerErrorCode;
  held(): never;
  readMemberProfilePairs: typeof import('./createMemberEntry.js').readMemberProfilePairs;
  sameProfileDigestPair: typeof import('../management/commandIdentity.js').sameProfileDigestPair;
}) {
  const { assertFlight, equal, code, held, readMemberProfilePairs, sameProfileDigestPair } = ports;

  /** Capture every actual original target wrapper, including older retained runs, before awaiting. */
  function targetEntries(
    options: LiveRosterExecutionOptions,
    team: HostedTeam,
    memberId: string
  ): Target[] {
    const rows: Target[] = [],
      bindings = new Set<string>();
    for (const entry of options.entries.values()) {
      if (
        entry.team.owner !== team.owner ||
        entry.binding.teamId !== team.definition.binding.teamId ||
        entry.binding.memberId !== memberId
      )
        continue;
      const retained = options.retainedLaunches.get(
        runtimeDigest({ teamId: entry.binding.teamId, launchId: entry.binding.runId })
      );
      if (!retained || retained.team.owner !== team.owner) return held();
      const journal = retained.launch.liveMembership((callback) =>
        team.owner.withLaunchAuthority(options.profile.principalId, 'read', () => callback())
      );
      const history = journal.inspect(memberId);
      // Earlier membership wrappers keep their own complete source selection, provider and endpoint.
      // Logical Runtime closure alone does not discard those remaining cleanup responsibilities.
      const expected = equal(history.member?.binding, entry.binding)
        ? history.member
        : history.history.find((row) => equal(row.intent.source?.binding, entry.binding))?.intent
            .source;
      if (!expected) return held();
      const pairs = readMemberProfilePairs(entry);
      if (
        !sameProfileDigestPair(
          expected.configurationDigest,
          expected.configurationIdentity,
          pairs.configurationDigest,
          pairs.configurationIdentity
        ) ||
        expected.runtimeGeneration !== entry.profile.generation
      )
        return held();
      const attempt = journal.attemptFor(entry.binding);
      if (!attempt || bindings.has(runtimeDigest(entry.binding))) return held();
      bindings.add(runtimeDigest(entry.binding));
      rows.push({
        entry,
        binding: structuredClone(entry.binding),
        retained,
        expected,
        claimed: attempt.claimed,
        provider: entry.provider,
        endpoint: entry.endpoint,
      });
    }
    return rows;
  }

  async function retireTargetReadiness(
    options: LiveRosterExecutionOptions,
    flight: Flight,
    target: Target
  ): Promise<void> {
    assertFlight(options, flight);
    target.retained.launch.retireModelReadiness(target.entry.profile.memberId);
    // Compensation already released this new flight's exact probe before reaching closeTarget.
    if (target.entry === flight.entry) return;
    const team = runtimeDigest(target.entry.team.definition.binding);
    const destination = runtimeDigest({
      launchId: target.binding.runId,
      memberId: target.binding.memberId,
    });
    const identity = runtimeDigest({ team, destination }),
      prior = flight.readinessCleanup.get(identity);
    if (prior) return prior;
    if (!options.modelReadiness) return held();
    const cleanup = options.modelReadiness.probes.cancelTeamPreparations(
      team,
      undefined,
      destination
    );
    flight.readinessCleanup.set(identity, cleanup);
    return cleanup;
  }

  /** Same original stop/provider/endpoint facts; no member lookup, new timeout, or second close admission. */
  function closeTarget(
    options: LiveRosterExecutionOptions,
    flight: Flight,
    target: Target
  ): Promise<boolean> {
    const identity = runtimeDigest(target.binding),
      prior = flight.closed.get(identity);
    if (prior) return prior;
    const pending = (async () => {
      assertFlight(options, flight);
      if (
        !equal(target.entry.binding, target.binding) ||
        target.entry.provider !== target.provider ||
        target.entry.endpoint !== target.endpoint
      )
        return false;
      target.retained.launch.abandonPreparation(target.binding.memberId);
      const readiness =
        target.entry.profile.provider === 'opencode'
          ? retireTargetReadiness(options, flight, target)
          : Promise.resolve();
      const stopping = (async () => {
        assertFlight(options, flight);
        const before = options.runtime.readCapturedSession(target.binding),
          record = before.record;
        if (!record) {
          if (target.claimed || before.attached || target.provider) return undefined;
          target.endpoint?.revoke();
          await target.endpoint?.close();
          assertFlight(options, flight);
          return () => {
            const after = options.runtime.readCapturedSession(target.binding);
            return !after.record && !after.attached;
          };
        }
        if (
          !(
            (record.phase === 'allocated' && record.custody === 'owned' && before.attached) ||
            ((record.phase === 'closed' || record.phase === 'unopened') &&
              record.custody === 'released' &&
              !before.attached)
          )
        )
          return undefined;
        // Same closure primitive as Restart/Skip, under the original captured admin authority.
        return closeRuntimeMember({
          sourceBinding: target.binding,
          runtime: {
            readSession: (binding) => options.runtime.readCapturedSession(binding),
            stopSession: (binding, assertAuthority) => {
              assertAuthority?.();
              return options.runtime.stopCapturedSession(binding);
            },
          },
          assertOriginalAuthority: () => assertFlight(options, flight),
          retireOriginal: async () => {
            if (target.provider && !(await target.provider.cleanup())) return false;
            target.endpoint?.revoke();
            await target.endpoint?.close();
            return true;
          },
        });
      })();
      const [preparations, stopped] = await Promise.allSettled([readiness, stopping]);
      assertFlight(options, flight);
      if (preparations.status === 'rejected') throw preparations.reason;
      if (stopped.status === 'rejected') throw stopped.reason;
      return stopped.value?.() ?? false;
    })();
    flight.closed.set(identity, pending);
    return pending;
  }

  async function closeOriginalTargets(
    options: LiveRosterExecutionOptions,
    flight: Flight
  ): Promise<void> {
    // Preserve capture order while starting every original Stop before joining cleanup debt.
    const closing = flight.targets.map((target) => closeTarget(options, flight, target));
    const results = await Promise.allSettled(closing);
    assertFlight(options, flight);
    for (const result of results) {
      if (result.status === 'rejected') throw result.reason;
      if (!result.value) return held();
    }
  }

  /** Original management owner cleanup only; an absent/unknown original row is never a release receipt. */
  async function releaseProbe(
    options: LiveRosterExecutionOptions,
    flight: Flight
  ): Promise<boolean> {
    if (!flight.probe) return true;
    if (!options.modelReadiness) return false;
    try {
      await options.modelReadiness.probes.cancelRetained(
        flight.probe.commandId,
        flight.probe.context
      );
      return true;
    } catch {
      return false;
    }
  }

  function hold(flight: Flight): LiveRosterResponse {
    try {
      flight.launch.hold(flight.original.commandId);
    } catch {
      /* Original persisted debt remains. */
    }
    try {
      return flight.owner.hold(flight.original);
    } catch {
      return { ok: false, code: 'hold', outcome: 'unknown' };
    }
  }

  async function rejectReleased(
    options: LiveRosterExecutionOptions,
    flight: Flight,
    error: unknown
  ): Promise<LiveRosterResponse> {
    if (!(await releaseProbe(options, flight))) return hold(flight);
    const cleanup = await Promise.allSettled([
      ...flight.readinessCleanup.values(),
      ...flight.closed.values(),
    ]);
    if (cleanup.some((result) => result.status === 'rejected' || result.value === false))
      return hold(flight);
    try {
      assertFlight(options, flight);
      const row = flight.owner.original(flight.original);
      if (row.liveMembership.publication) {
        const kind = row.liveMembership.delta.kind;
        if (kind === 'remove') return hold(flight);
        // Restart of an updated member needs its published launch selection and registered wrapper.
        if (
          kind === 'update' &&
          (!flight.entry ||
            options.entries.get(runtimeDigest(flight.entry.binding)) !== flight.entry ||
            flight.launch.read(flight.original.commandId).phase !== 'selected')
        )
          return hold(flight);
        if (flight.entry) {
          const summary = flight.retained.launch.read(),
            attempt = summary.members.find(
              (value) => value.memberId === flight.entry!.binding.memberId
            );
          if (!attempt || !equal(attempt.binding, flight.entry.binding)) return hold(flight);
          const target: Target = {
            entry: flight.entry,
            binding: structuredClone(flight.entry.binding),
            retained: flight.retained,
            expected: flight.captured!.expected,
            claimed: attempt.attempt.claimed,
            provider: flight.entry.provider,
            endpoint: flight.entry.endpoint,
          };
          if (!(await closeTarget(options, flight, target))) return hold(flight);
        } else {
          if (flight.openingInvoked || !flight.captured?.expected.binding) return hold(flight);
          const observed = options.runtime.readCapturedSession(flight.captured.expected.binding);
          if (observed.attached || observed.record) return hold(flight);
        }
        if (kind === 'update') {
          // The settings are saved and the previous generation is gone: keep the closed target as a
          // failed attempt that Restart can replace, never as a removed member.
          flight.launch.failUnclaimed(flight.original.commandId);
          const saved = flight.owner.complete(flight.original);
          options.onProgress();
          return saved;
        }
        flight.owner.compensating(flight.original);
        const result = flight.owner.rejectReleased(flight.original, code(error));
        const compensated = flight.owner.original(flight.original);
        const selected = flight.launch.read(flight.original.commandId).phase === 'selected';
        flight.launch.rejectReleased(
          flight.original.commandId,
          selected ? compensated.revision : undefined
        );
        // Its selected wrapper remains retained for custody/history, with no work authority.
        options.onProgress();
        return result;
      }
      // A completed immutable capture is the original finite preparation boundary. An update that
      // failed before any worktree, process or artifact also changed nothing; an interrupted
      // worktree/MCP capture has no equivalent release proof and deliberately remains held.
      if (!flight.captured && (flight.intent.kind !== 'update' || flight.unsettled)) return hold(flight);
      // Launch first, as settlement does: a Team refusal must never leave an open launch row.
      flight.launch.rejectReleased(flight.original.commandId);
      const result = flight.owner.rejectReleased(flight.original, code(error));
      options.onProgress();
      return result;
    } catch {
      return hold(flight);
    }
  }
  return { targetEntries, retireTargetReadiness, closeOriginalTargets, hold, rejectReleased };
}
