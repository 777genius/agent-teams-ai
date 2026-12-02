import { captureOriginalNativeInput } from './captureNativeInputAuthority.js';
import type { MemberEntry } from './MemberEntry.js';
import type { RuntimeOwner } from '../runtime/RuntimeOwner.js';
import type { TeamMcpConnection } from '../mcp/contracts.js';
import type { WorkSyncTeamProof } from '../work-sync/commandContracts.js';
import { TeamOwnerError } from '../team/contracts.js';
import { captureGoalCompletionEvidence } from './captureGoalCompletionEvidence.js';
import { reportGoalProposalHold } from '../diagnostics/goalProposalDiagnostic.js';
import { GoalProposalHold } from '../team/goalProposalHold.js';
import type { GoalProposalHoldReason } from '../team/goalProposalHold.js';
import type { RuntimeMemberProfile } from './runtimeProfile.js';

/** Goal-only authority never becomes native helper DO authority. Captured once per tool call. */
export function createNativeGoalConnection(options: {
  entry: MemberEntry;
  profileId: string;
  hostIncarnation: string;
  config: MemberEntry['config'];
  entries: ReadonlyMap<string, MemberEntry>;
  ownerStorageRoot: string;
  initialRuntimeMembers?: readonly RuntimeMemberProfile[];
  isCurrent(entry: MemberEntry): boolean;
  readRuntime: RuntimeOwner['readCapturedSession'];
  assertCurrent(): void;
  onProgress(): void;
  /** Composition diagnostics sink for refused proposals; defaults to the Host stderr line. */
  reportProposalHold?(reason: GoalProposalHoldReason | undefined): void;
}) {
  const { entry } = options, owner = entry.team.owner, principalId = entry.profile.principalId;
  const ordinary = owner.connect(principalId);
  const captureWorkSyncTeam = (raw: Parameters<typeof owner.captureNativeMcpAuthority>[2]) =>
    owner.goals.association(raw)
      ? owner.goals.captureWorkSyncProof(principalId, raw)
      : owner.captureNativeMcpAuthority(principalId, entry.delivery, raw, false);
  const captureWorkSync = () => captureOriginalNativeInput<WorkSyncTeamProof>({
    binding: entry.binding, profileId: options.profileId, hostIncarnation: options.hostIncarnation,
    config: options.config, readRuntime: () => options.readRuntime(entry.binding),
    captureTeam: captureWorkSyncTeam,
    assertCurrent: options.assertCurrent,
  });
  const captureGoal = () => {
    const captured = captureWorkSync();
    if (captured.team.mode !== 'goal') throw new TeamOwnerError('forbidden');
    captured.assertCurrent();
    const source = { binding: captured.team.source, inputId: captured.original.inputId,
      operationRef: captured.original.operationRef, inputFingerprint: captured.original.fingerprint };
    return { ...captured, source };
  };
  const activeGoal = () => {
    const record = options.readRuntime(entry.binding).record;
    const active = record?.inputs.filter(input => input.phase === 'claimed' || input.phase === 'consumed') ?? [];
    return active.length === 1 && owner.goals.association(active[0]!.intent) ? captureGoal() : undefined;
  };
  const execute: TeamMcpConnection['execute'] = (command, cost, nudge) => {
    options.assertCurrent();
    try {
      const captured = activeGoal();
      if (captured) return owner.executeGoalCommand(principalId, command, { source: captured.source });
      return ordinary.execute(command, cost, nudge);
    } finally { options.onProgress(); }
  };
  const prepared = ordinary.executePrepared?.bind(ordinary);
  const executePrepared: TeamMcpConnection['executePrepared'] = prepared ? async (command, context = {}) => {
    options.assertCurrent();
    try {
      const captured = activeGoal();
      const assertCurrent = () => {
        options.assertCurrent(); captured?.assertTeamCurrent();
        const result: unknown = context.assertCurrent?.();
        if (result !== undefined) { void Promise.resolve(result).catch(() => {}); throw new TeamOwnerError('forbidden'); }
        options.assertCurrent(); captured?.assertTeamCurrent();
      };
      captured?.assertCurrent();
      assertCurrent();
      const receipt = captured
        ? await owner.executePreparedGoalCommand(principalId, command, { source: captured.source },
            captured.assertCurrent, { ...context, assertCurrent })
        : await prepared(command, { ...context, assertCurrent });
      captured?.assertCurrent();
      assertCurrent();
      return receipt;
    } finally { options.onProgress(); }
  } : undefined;
  const goals: NonNullable<TeamMcpConnection['goals']> = {
    status: () => {
      options.assertCurrent();
      const status = owner.goals.publicStatus(principalId);
      return status ? { ...status, objective: owner.goals.objective() } : null;
    },
    propose: async request => {
      const captured = captureGoal();
      if (captured.team.role !== 'lead') throw new TeamOwnerError('forbidden');
      try {
        const evidence = await captureGoalCompletionEvidence({ team: entry.team, entries: () => options.entries.values(),
          readRuntime: options.readRuntime, ownerStorageRoot: options.ownerStorageRoot,
          ...(options.initialRuntimeMembers ? { initialRuntimeMembers: options.initialRuntimeMembers } : {}),
          isCurrent: options.isCurrent, assertCurrent: captured.assertCurrent });
        captured.assertCurrent();
        return owner.goals.propose(principalId, captured.source, request, evidence);
      } catch (error) {
        if (error instanceof TeamOwnerError && error.code === 'hold')
          (options.reportProposalHold ?? reportGoalProposalHold)(error instanceof GoalProposalHold ? error.reason : undefined);
        throw error;
      }
    },
  };
  return { execute, ...(executePrepared ? { executePrepared } : {}), goals, captureWorkSync, captureWorkSyncTeam };
}
