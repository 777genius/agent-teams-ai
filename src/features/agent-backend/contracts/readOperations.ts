import type { BackendOperation } from './operations';

const READ_OPERATIONS = [
  'group.list',
  'group.reaction.read',
  'group.lookup',
  'process.list',
  'process.pending.read',
  'crossTeam.outbox.read',
  'crossTeam.lookup',
  'team.lead.activity.read',
  'team.lead.context.read',
  'team.activity.stats.read',
  'team.activity.logs.read',
  'task.attachment.read',
  'message.attachments.read',
  'message.attachment.read',
  'review.getTaskChanges',
  'review.getTaskSummaries',
  'review.getAgentChanges',
  'review.getChangeStats',
  'review.authorizeWatch',
  'review.getGitFileLog',
  'review.lookup',
  'review.invalidateSummaries',
  'task.get',
  'tasks.list',
  'team.snapshot',
  'team.identity.read',
  'team.review-flow.read',
  'team.changes.read',
  'team.messages.page',
  'command.lookup',
  'team.lifecycle.read',
  'team.lifecycle.lookup',
  'team.queue.read',
  'team.queue.lookup',
  'team.project-context.read',
  'team.project-context.launch-source.read',
  'team.member.actions.read',
  'team.member.action.lookup',
  'team.launch.read',
  'team.launch.configuration.read',
  'team.launch.probe.status',
  'runtime.approval.settings.read',
  'runtime.interaction.preview.read',
  'runtime.read',
  'runtime.activity.snapshot',
  'runtime.activity.feed',
] as const satisfies readonly BackendOperation[];

export type BackendReadOperation = (typeof READ_OPERATIONS)[number];

/**
 * Operations whose own request changes nothing on Desktop Main or the Host: it starts, settles or
 * cancels no work, holds no lease past the call and leaves no state that a later read depends on.
 * Exceptions that stay reads on purpose:
 * - `review.authorizeWatch` returns the roots a review file watch may observe. The Host only checks
 *   the paths and keeps nothing. Main keeps the watch, and asks again on every event of a task or
 *   member scoped watch.
 * - `team.snapshot` and `team.changes.read` may publish a revision that changed outside the Host,
 *   a change that already happened rather than one the read makes.
 * - `team.launch.probe.status` holds its cleanup locator as a runtime opening only during the
 *   call, and that opening never competes with runtime control. It prepares no profile or target.
 * - Recovery of work an earlier effect left behind is not part of the read. Any Owner read first
 *   finishes a roster projection a crash interrupted (TeamOwner state), and Host-internal work sync
 *   can run the lazy lifecycle initialize, which finishes a pending permanent deletion. Neither
 *   ends coalesced discovery, so an overlapping discovery can still list a Team that this
 *   recovery retires.
 *
 * Every other operation is an effect: it ends any coalesced connection discovery that predates it
 * and, unless listed in `BACKEND_TEAM_READ_PRESERVING_EFFECTS`, invalidates renderer Team read
 * ordering. When an operation might change anything, it stays out of this list.
 */
export const BACKEND_READ_OPERATIONS: ReadonlySet<BackendOperation> = new Set<BackendOperation>(
  READ_OPERATIONS
);

/**
 * Effects that leave renderer Team read ordering intact; they still end coalesced connection reads.
 * - `runtime.approval.settings.update` changes only the private approval policy. Native effects
 *   that follow it arrive through the ordinary Team feed.
 * - `review.recovery.read` may finish an interrupted review decision write. That changes review
 *   state and project files, which no ordered Team read projects.
 * - `team.launch.model.configuration.read` may prepare model sources for a later check. It changes
 *   no Team product state.
 * - `team.roster.read` first finishes a roster replace Main retained as uncertain, then reads.
 *   Team reads call it inside their own read fence, so invalidating there would fail every one of
 *   them. The read itself returns the finished roster, and Team reads compare it with their
 *   snapshot.
 */
export const BACKEND_TEAM_READ_PRESERVING_EFFECTS: ReadonlySet<BackendOperation> =
  new Set<BackendOperation>([
    'runtime.approval.settings.update',
    'review.recovery.read',
    'team.launch.model.configuration.read',
    'team.roster.read',
  ]);
