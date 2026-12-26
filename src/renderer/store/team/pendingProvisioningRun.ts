import {
  HostTeamOperationError,
  hostTeamSelectionKey,
  isHostTeamRunId,
  parseHostTeamRunId,
} from '@features/agent-backend/contracts';
import { cloneHostProjectProgress } from '@features/agent-backend/renderer';
import {
  TEAM_LAUNCH_STARTING_MESSAGE,
  TEAM_LAUNCH_UNCONFIRMED_MESSAGE,
} from '@renderer/utils/memberLaunchFailureReasonText';
import { IpcError } from '@renderer/utils/unwrapIpc';

import {
  captureContextScopedRequestEpoch,
  isContextScopedRequestEpochCurrent,
} from '../utils/contextScopedRequestEpoch';

import { notifyHostLaunchFinished } from './hostLaunchNotifications';
import {
  getCurrentProvisioningProgressForTeam,
  restoreIgnoredTeamRun,
} from './teamProvisioningRunIdentity';
import {
  getProvisioningProgressError,
  isTerminalProvisioningState,
} from './teamProvisioningStateRules';

import type { IgnoredTeamRunOwners } from './teamProvisioningRunIdentity';
import type {
  AppConfig,
  MemberSpawnStatusEntry,
  MemberSpawnStatusesSnapshot,
  TeamAgentRuntimeSnapshot,
  TeamProvisioningProgress,
  TeamSummary,
} from '@shared/types';

interface PendingRunState {
  provisioningRuns: Record<string, TeamProvisioningProgress>;
  currentProvisioningRunIdByTeam: Record<string, string | null>;
  provisioningErrorByTeam?: Record<string, string | null>;
}

export function isPendingProvisioningRunId(runId: string): boolean {
  return runId.startsWith('pending:');
}

/** The card shown from the click until the owner reports the real run for the team. */
export function addPendingProvisioningRun(
  state: PendingRunState,
  teamName: string,
  pendingRunId: string,
  startedAt: string
): PendingRunState {
  // A failed run of the same id would otherwise reject every later state of the resumed team.
  const replaced = state.currentProvisioningRunIdByTeam[teamName];
  const provisioningRuns = { ...state.provisioningRuns };
  if (replaced && provisioningRuns[replaced]?.state === 'failed') delete provisioningRuns[replaced];
  return {
    provisioningRuns: {
      ...provisioningRuns,
      [pendingRunId]: {
        runId: pendingRunId,
        teamName,
        state: 'spawning',
        message: TEAM_LAUNCH_STARTING_MESSAGE,
        startedAt,
        updatedAt: startedAt,
      },
    },
    currentProvisioningRunIdByTeam: {
      ...state.currentProvisioningRunIdByTeam,
      [teamName]: pendingRunId,
    },
  };
}

interface ResumeCardState extends PendingRunState {
  provisioningStartedAtFloorByTeam: Record<string, string>;
  ignoredProvisioningRunIds: IgnoredTeamRunOwners;
  ignoredRuntimeRunIds: IgnoredTeamRunOwners;
  memberSpawnStatusesByTeam: Record<string, Record<string, MemberSpawnStatusEntry>>;
  memberSpawnSnapshotsByTeam: Record<string, MemberSpawnStatusesSnapshot>;
  provisioningErrorByTeam: Record<string, string | null>;
  teamAgentRuntimeByTeam: Record<string, TeamAgentRuntimeSnapshot>;
}

/** Why a resume did not bring the team back; `failed` when the owner confirmed it. */
export interface ResumeFailure {
  error: string;
  failed: boolean;
  /** The member the owner did not restore. */
  memberName?: string;
}

const withoutTeam = <T>(byTeam: Record<string, T>, teamName: string): Record<string, T> =>
  Object.fromEntries(Object.entries(byTeam).filter(([name]) => name !== teamName));

/**
 * The card of a Host resume. The resumed run is an earlier one, so what an ordinary launch attempt
 * set up to reject earlier runs is lifted for it, and members start over from "starting".
 */
function addResumeProvisioningRun(
  state: ResumeCardState,
  teamName: string,
  pendingRunId: string,
  startedAt: string,
  runId?: string
): ResumeCardState {
  const accept = (ignored: IgnoredTeamRunOwners) =>
    runId ? restoreIgnoredTeamRun(ignored, runId, teamName) : ignored;
  return {
    ...addPendingProvisioningRun(state, teamName, pendingRunId, startedAt),
    provisioningStartedAtFloorByTeam: withoutTeam(state.provisioningStartedAtFloorByTeam, teamName),
    ignoredProvisioningRunIds: accept(state.ignoredProvisioningRunIds),
    ignoredRuntimeRunIds: accept(state.ignoredRuntimeRunIds),
    memberSpawnStatusesByTeam: withoutTeam(state.memberSpawnStatusesByTeam, teamName),
    memberSpawnSnapshotsByTeam: withoutTeam(state.memberSpawnSnapshotsByTeam, teamName),
    provisioningErrorByTeam: withoutTeam(state.provisioningErrorByTeam, teamName),
    teamAgentRuntimeByTeam: withoutTeam(state.teamAgentRuntimeByTeam, teamName),
  };
}

/**
 * Keeps the reason on the team page when the settled owner state has none of its own. A confirmed
 * failure is shown on the launch card, which carries the diagnostics of every member.
 */
function addResumeFailure(
  state: ResumeCardState,
  teamName: string,
  { error, failed }: ResumeFailure
): Partial<ResumeCardState> {
  const runId = state.currentProvisioningRunIdByTeam[teamName];
  const run = runId ? state.provisioningRuns[runId] : undefined;
  if (run && run.state !== 'disconnected') return {};
  return {
    provisioningErrorByTeam: { ...state.provisioningErrorByTeam, [teamName]: error },
    ...(run && failed
      ? {
          provisioningRuns: {
            ...state.provisioningRuns,
            [run.runId]: { ...run, state: 'failed', error, messageSeverity: 'error' },
          },
        }
      : {}),
  };
}

/** The owner may still be running a launch whose result was lost; its own progress must stay accepted. */
export function isUnknownLaunchOutcome(error: unknown): boolean {
  const cause = error instanceof IpcError ? error.causeError : error;
  return (
    (cause instanceof HostTeamOperationError && cause.outcome === 'unknown') ||
    (cause instanceof Error && cause.message === TEAM_LAUNCH_UNCONFIRMED_MESSAGE)
  );
}

/**
 * Drops the card while it is still the team's current one. With nothing real in its place, the
 * failure that stood (else the run the click replaced) is written back as the current run, so the
 * team never loses its state. A real run that took the card's place keeps its own state, except
 * that a failure that stood for that same, still unfinished run is written onto it.
 */
export function removePendingProvisioningRun(
  state: PendingRunState,
  teamName: string,
  pendingRunId: string,
  held?: TeamProvisioningProgress,
  previous?: TeamProvisioningProgress
): Partial<PendingRunState> {
  const owns = state.currentProvisioningRunIdByTeam[teamName] === pendingRunId;
  const provisioningRuns = { ...state.provisioningRuns };
  const currentProvisioningRunIdByTeam = { ...state.currentProvisioningRunIdByTeam };
  if (owns) {
    delete provisioningRuns[pendingRunId];
    delete currentProvisioningRunIdByTeam[teamName];
  }
  const current = currentProvisioningRunIdByTeam[teamName];
  const unfinished =
    current != null && !isTerminalProvisioningState(provisioningRuns[current]?.state ?? 'failed');
  const fallback = owns
    ? (held ?? previous)
    : current === held?.runId && unfinished
      ? held
      : undefined;
  if (!owns && !fallback) return {};
  if (fallback) {
    provisioningRuns[fallback.runId] = fallback;
    currentProvisioningRunIdByTeam[teamName] = fallback.runId;
  }
  const error = fallback ? getProvisioningProgressError(fallback) : null;
  return {
    provisioningRuns,
    currentProvisioningRunIdByTeam,
    ...(error
      ? { provisioningErrorByTeam: { ...state.provisioningErrorByTeam, [teamName]: error } }
      : {}),
  };
}

/**
 * A Host resume restores its members one after another, so the owner's record reads as a failed
 * launch until the last one is back. Failures reported meanwhile are held and applied only if the
 * resume ends with them still standing.
 */
export interface ResumeHold {
  readonly teamName: string;
  held?: TeamProvisioningProgress;
  /** The run the owner last reported (or the one the click replaced): re-read at settle. */
  runId?: string;
  /** The run record the click replaced, written back if nothing real arrives. */
  previous?: TeamProvisioningProgress;
  /** The user stopped the team or launched it again: this resume may not restore anyone else. */
  stopped: boolean;
  /** A newer resume of the team took over the card and everything that was held. */
  superseded: boolean;
}
/** One entry per resume still running, oldest first; ending one never touches another. */
const resumeHolds = new Set<ResumeHold>();
/** A settled hold whose card is still up: a click in that window inherits it. */
const settlingHolds = new Map<string, ResumeHold>();

const currentHold = (teamName: string): ResumeHold | undefined =>
  [...resumeHolds].find((hold) => hold.teamName === teamName && !hold.superseded);

interface RunOwner {
  readonly teamName: string;
  readonly runId?: string;
}
/** A per-project launch is resumed under the logical team, its members live under the execution one. */
const isOwnedBy = (teamName: string, owner: RunOwner): boolean =>
  owner.teamName === teamName ||
  (owner.runId !== undefined &&
    isHostTeamRunId(owner.runId) &&
    hostTeamSelectionKey(parseHostTeamRunId(owner.runId).handleId) === teamName);

/**
 * Runs whose resume ended at a member the owner did not restore. The owner itself reports such a
 * member as stopped, possibly long after the resume ended, while the earlier ones still start.
 */
const failedResumes = new Map<string, RunOwner & { failure: ResumeFailure }>();

function forgetFailedResumes(teamName: string): void {
  for (const [runId, owner] of failedResumes)
    if (isOwnedBy(teamName, owner)) failedResumes.delete(runId);
}

/** The owner's "some members are stopped" with the reason why they did not come back. */
export function presentFailedResume(
  progress: TeamProvisioningProgress,
  members?: MemberSpawnStatusesSnapshot
): TeamProvisioningProgress {
  const failure = failedResumes.get(progress.runId)?.failure;
  if (!failure) return progress;
  const { error, memberName } = failure;
  // With a working lead the owner calls the run ready while this member is stopped.
  const stillMissing = progress.launchDiagnostics?.some(
    (item) => item.code === 'runtime_not_found' && item.memberName === memberName
  );
  if (progress.state === 'ready' && !stillMissing) failedResumes.delete(progress.runId);
  if (progress.state !== 'disconnected' && !(progress.state === 'ready' && stillMissing))
    return progress;
  // With the lead back, the launch finished with a teammate error rather than failed.
  const finished =
    memberName !== undefined &&
    members?.expectedMembers?.includes(memberName) === true &&
    progress.launchDiagnostics?.some((item) => item.code === 'bootstrap_confirmed') === true;
  return Object.assign(
    cloneHostProjectProgress(progress),
    finished
      ? { state: 'ready', message: error, messageSeverity: 'warning', warnings: [error] }
      : { state: 'failed', message: error, error, messageSeverity: 'error' }
  );
}

/** States that only say which members are not back yet; they count once the resume has ended. */
function isUnsettledResumeProgress(progress: TeamProvisioningProgress): boolean {
  return (
    progress.state === 'failed' ||
    progress.state === 'disconnected' ||
    (progress.state === 'ready' &&
      progress.launchDiagnostics?.some(
        (item) => item.severity === 'error' || item.code === 'runtime_not_found'
      ) === true)
  );
}

function resumeHoldsOf(teamName: string): ResumeHold[] {
  return [...resumeHolds].filter((hold) => isOwnedBy(teamName, hold));
}

/** Stop wins over a resume in flight, which restores its members one after another. */
export function stopHostResume(teamName: string): void {
  forgetFailedResumes(teamName);
  for (const hold of resumeHoldsOf(teamName)) hold.stopped = true;
}

/** Same for a Stop addressed to a run; returns the owner's run behind a card shown from the click. */
export function stopHostResumeRun(runId: string): string {
  if (!isPendingProvisioningRunId(runId)) {
    if (isHostTeamRunId(runId))
      stopHostResume(hostTeamSelectionKey(parseHostTeamRunId(runId).handleId));
    return runId;
  }
  const hold = [...resumeHolds].find(
    ({ teamName, superseded }) => !superseded && runId.startsWith(`pending:${teamName}:resume-`)
  );
  if (!hold) return runId;
  hold.stopped = true;
  return hold.runId ?? runId;
}

/** Members a resume has not brought back yet are starting, not stopped or failed. */
export function presentResumingMembers(
  teamName: string,
  snapshot: MemberSpawnStatusesSnapshot
): MemberSpawnStatusesSnapshot {
  if (!resumeHoldsOf(teamName).some((hold) => !hold.stopped)) {
    const failure = snapshot.runId ? failedResumes.get(snapshot.runId)?.failure : undefined;
    const entry = failure?.memberName ? snapshot.statuses[failure.memberName] : undefined;
    if (!failure?.memberName || entry?.status !== 'offline') return snapshot;
    return {
      ...snapshot,
      statuses: {
        ...snapshot.statuses,
        [failure.memberName]: {
          ...entry,
          status: 'error',
          launchState: 'failed_to_start',
          error: failure.error,
          hardFailureReason: failure.error,
        },
      },
    };
  }
  return {
    ...snapshot,
    statuses: Object.fromEntries(
      Object.entries(snapshot.statuses).map(([name, entry]) => [
        name,
        entry.status === 'error' || entry.status === 'offline'
          ? { status: 'spawning', launchState: 'starting', updatedAt: entry.updatedAt }
          : entry,
      ])
    ),
  };
}

export function beginHostResumeHold(
  teamName: string,
  previous?: TeamProvisioningProgress,
  runId?: string
): ResumeHold {
  const running = currentHold(teamName);
  const base = running ?? settlingHolds.get(teamName);
  // What this click saw wins; an earlier click's run, record and held failure carry over otherwise.
  const hold: ResumeHold = {
    teamName,
    runId: runId ?? previous?.runId ?? base?.runId,
    previous: previous ?? base?.previous,
    held: base?.held,
    stopped: false,
    superseded: false,
  };
  if (running) Object.assign(running, { stopped: true, superseded: true });
  forgetFailedResumes(teamName);
  resumeHolds.add(hold);
  return hold;
}

/** True when the progress is an unfinished or failed state held back for a resume in flight; any other progress supersedes it. */
export function holdFailedResumeProgress(progress: TeamProvisioningProgress): boolean {
  // A newer state of a settling resume supersedes the failure it was still going to write back.
  const unsettled = isUnsettledResumeProgress(progress);
  if (!unsettled) {
    const settling = settlingHolds.get(progress.teamName);
    if (settling) settling.held = undefined;
  }
  const hold = currentHold(progress.teamName);
  if (!hold || hold.stopped) return false;
  hold.runId = progress.runId;
  if (!unsettled) {
    hold.held = undefined;
    return false;
  }
  hold.held = progress;
  return true;
}

/** Ends the hold; the caller re-reads `runId` (the owner repeats no state) and settles the card. */
export function endHostResumeHold(hold: ResumeHold): void {
  resumeHolds.delete(hold);
  if (!hold.superseded) settlingHolds.set(hold.teamName, hold);
}

/**
 * Ends the resume's hold and settles its card. The owner repeats no state it already sent, so the
 * settled state is read back (a read raced by another one is tried once more). Only if nothing real
 * took the card's place, the failure that stood, else the run the click replaced, is written back.
 */
async function settleHostResumeCard(input: {
  hold: ResumeHold;
  keepCardMs: number;
  ownsCard: () => boolean;
  /** True only when the state it read was applied to the store. */
  reread: (runId: string) => Promise<boolean>;
  remove: (held?: TeamProvisioningProgress, previous?: TeamProvisioningProgress) => void;
}): Promise<void> {
  const { hold } = input;
  endHostResumeHold(hold);
  if (hold.superseded) return;
  // A failure that stood needs its read as much as a card that still stands.
  let read = false;
  for (
    let attempt = 0;
    hold.runId && !read && (input.ownsCard() || hold.held) && attempt < 2;
    attempt++
  ) {
    try {
      read = await input.reread(hold.runId);
    } catch {
      // The fallback keeps the last known state.
    }
  }
  const finish = (): void => {
    // A state that was read back is the truth; the held failure is only for a read that failed.
    input.remove(read ? undefined : hold.held, hold.previous);
    if (settlingHolds.get(hold.teamName) === hold) settlingHolds.delete(hold.teamName);
  };
  // A real run that replaced the card needs no waiting: the held failure is written right away.
  if (input.keepCardMs > 0 && input.ownsCard()) setTimeout(finish, input.keepCardMs);
  else finish();
}

/** One resume click: its launch card, and whether it may still restore members. */
export interface HostResumeCard {
  /** False once the team was stopped or launched again, or the app context changed. */
  isCurrent(): boolean;
  /** Ends the card, keeping it a while if wanted. */
  settle(keepCardMs?: number, failure?: ResumeFailure): void;
}

/** Shows the launch card at once for a Host resume. */
export function createHostResumeCardAction(
  get: () => ResumeCardState & {
    activeContextId: string;
    appConfig?: AppConfig | null;
    teamByName?: Record<string, TeamSummary>;
    getProvisioningStatus: (runId: string) => Promise<TeamProvisioningProgress>;
  },
  set: (update: (state: ResumeCardState) => Partial<ResumeCardState>) => void
) {
  return (teamName: string, runId?: string): HostResumeCard => {
    const pendingRunId = `pending:${teamName}:resume-${Date.now()}`;
    const contextId = get().activeContextId;
    const contextEpoch = captureContextScopedRequestEpoch();
    const inContext = () =>
      get().activeContextId === contextId && isContextScopedRequestEpochCurrent(contextEpoch);
    const current = get().currentProvisioningRunIdByTeam[teamName];
    const hold = beginHostResumeHold(
      teamName,
      current && !isPendingProvisioningRunId(current) ? get().provisioningRuns[current] : undefined,
      runId
    );
    const startedAt = new Date().toISOString();
    set((state) => addResumeProvisioningRun(state, teamName, pendingRunId, startedAt, runId));
    return {
      isCurrent: () => !hold.stopped && inContext(),
      settle(keepCardMs = 0, failure) {
        if (failure?.failed && !hold.stopped && hold.runId && inContext())
          failedResumes.set(hold.runId, { teamName, runId: hold.runId, failure });
        void settleHostResumeCard({
          hold,
          keepCardMs,
          ownsCard: () =>
            inContext() && get().currentProvisioningRunIdByTeam[teamName] === pendingRunId,
          reread: async (id) => {
            if (!inContext()) return false;
            const read = await get().getProvisioningStatus(id);
            const stored = get().provisioningRuns[id];
            return (
              stored?.updatedAt === read.updatedAt &&
              (stored.state === read.state || failedResumes.has(id))
            );
          },
          remove: (held, previous) => {
            // The store already belongs to another app context.
            if (!inContext()) return;
            set((state) => {
              const settled = removePendingProvisioningRun(
                state,
                teamName,
                pendingRunId,
                held,
                previous
              );
              return failure && !hold.stopped
                ? { ...settled, ...addResumeFailure({ ...state, ...settled }, teamName, failure) }
                : settled;
            });
            const run = getCurrentProvisioningProgressForTeam(get(), teamName);
            // The owner calls members that did not come back stopped, which alone notifies nobody.
            if (failure?.failed && !hold.stopped && run?.error === failure.error)
              notifyHostLaunchFinished(run, 'assembling', get());
          },
        });
      },
    };
  };
}
