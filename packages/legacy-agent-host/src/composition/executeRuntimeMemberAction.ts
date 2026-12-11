import { executeNativeRuntimeMemberAction } from './executeNativeRuntimeMemberAction.js';
import type { NativeMemberActionSource } from './nativeMemberActionAdmission.js';
import { z } from 'zod';
import { RuntimeOwnerError } from '../runtime/contracts.js';
import { runtimeDigest } from '../runtime/identity.js';
import { sameProfileDigestPair } from '../management/commandIdentity.js';
import { readMemberProfilePairs } from './createMemberEntry.js';
import { assertCapturedRosterCurrent } from './teamRoster.js';
import { assertRuntimeWorktree } from './runtimeWorktreeCapture.js';
import { executeMemberAction, parseMemberAction } from './executeMemberAction.js';
import { executeUnconfiguredSkip, executeObservedMemberSkip } from './executeUnconfiguredSkip.js';
import { managementValuesEqual } from '../management/identity.js';
import { selectRuntimeObservation } from './resolveRuntimeControlEntry.js';
import { readMemberActionView, readMemberActions } from './readMemberActions.js';
import type { RuntimeOwner } from '../runtime/RuntimeOwner.js';
import type { TeamLaunchOwner } from '../team-launch/TeamLaunchOwner.js';
import type { HostedTeam, MemberEntry, RuntimeMemberObservation } from './MemberEntry.js';
import type { ReadinessManagement } from './PreparedModelReadinessSource.js';
import type { TeamProbeManagement } from './captureTeamProbePreparation.js';
import type { LocalModelReadinessAction } from './prepareTeamModelReadiness.js';
import type { RuntimeLauncherSourceOriginal } from './captureRuntimeProcessOrigin.js';
const id = z
  .string()
  .min(1)
  .max(256)
  .refine((s) => !s.includes('\0'));
export type RuntimeMemberActionOperation = 'prepare' | 'execute' | 'read' | 'lookup';
/** Team/run exact lookup; an absent member never selects another member/default recipe. */
export async function executeRuntimeMemberAction(
  options: {
    retainedLaunches: ReadonlyMap<string, { team: HostedTeam; launch: TeamLaunchOwner }>;
    entries: Map<string, MemberEntry>;
    readObservations?(teamId: string, launchId: string): readonly RuntimeMemberObservation[];
    prepareSelected?(input: {
      teamId: string;
      launchId: string;
      memberIds: string[];
      assertPreparationCurrent(): void;
      onPrepared?(entries: readonly MemberEntry[]): void;
    }): Promise<unknown>;
    runtime: RuntimeOwner;
    principalId: string;
    nativeSource?: NativeMemberActionSource;
    modelReadiness?: TeamProbeManagement & ReadinessManagement;
    captureLauncherSource?(entry: MemberEntry): RuntimeLauncherSourceOriginal;
    assertCurrent(): void;
    isSealed(): boolean;
  },
  teamId: string,
  operation: RuntimeMemberActionOperation | 'retry',
  commandId: string,
  raw: unknown,
  readiness?: LocalModelReadinessAction
) {
  const admittedAt = Date.now();
  if (readiness && (operation !== 'execute' || options.nativeSource))
    throw new RuntimeOwnerError('invalid');
  if (options.nativeSource)
    return executeNativeRuntimeMemberAction(
      options,
      options.nativeSource,
      teamId,
      operation,
      commandId,
      raw
    );
  if (operation === 'retry') throw new RuntimeOwnerError('invalid');
  const parsed =
    operation === 'prepare' || operation === 'execute'
      ? parseMemberAction(commandId, raw)
      : z
          .object({
            launchId: id,
            memberId: id,
            ...(operation === 'lookup' ? { originalCommandId: id } : {}),
          })
          .strict()
          .parse(raw);
  options.assertCurrent();
  const retained = options.retainedLaunches.get(
    runtimeDigest({ teamId, launchId: parsed.launchId })
  );
  if (!retained || retained.team.definition.binding.teamId !== teamId)
    throw new RuntimeOwnerError('conflict');
  const { team, launch } = retained,
    actions = launch.memberActions();
  if (operation === 'read') return readMemberActions(actions, parsed.memberId, options.runtime);
  if (operation === 'lookup') {
    const view = actions.read(parsed.memberId),
      original = actions.lookup((parsed as { originalCommandId: string }).originalCommandId);
    return original && original.input.memberId === parsed.memberId
      ? readMemberActionView(view, original, options.runtime)
      : null;
  }
  const input = parseMemberAction(commandId, raw);
  if (options.isSealed()) throw new RuntimeOwnerError('hold');
  assertCapturedRosterCurrent(team);
  const selected = actions.source(input.memberId);
  const revision = team.owner.withLaunchAuthority(options.principalId, 'control', (value) => value);
  const current = () => {
    options.assertCurrent();
    if (
      options.isSealed() ||
      options.retainedLaunches.get(runtimeDigest({ teamId, launchId: input.launchId })) !== retained
    )
      throw new RuntimeOwnerError('hold');
    assertCapturedRosterCurrent(team);
    team.owner.withLaunchAuthority(options.principalId, 'control', (value) => {
      if (value !== revision) throw new RuntimeOwnerError('forbidden');
    });
  };
  current();
  const known = actions.lookup(commandId);
  if (known && !managementValuesEqual(known.input, input)) throw new RuntimeOwnerError('conflict');
  if (known && (operation === 'prepare' || known.phase !== 'prepared'))
    return readMemberActionView(actions.read(input.memberId), known, options.runtime);
  if (operation === 'execute' && !known) throw new RuntimeOwnerError('conflict');
  let entry = selected.binding ? options.entries.get(runtimeDigest(selected.binding)) : undefined;
  if (!entry && selected.binding && input.action === 'skip' && options.readObservations) {
    const readObservation = () => {
      current();
      return selectRuntimeObservation(
        options.readObservations!(teamId, input.launchId),
        selected.binding!
      );
    };
    const result = await executeObservedMemberSkip(
      {
        observation: readObservation(),
        readObservation,
        actions,
        runtime: options.runtime,
        assertCurrent: current,
      },
      operation,
      input
    );
    current();
    return result
      ? readMemberActionView(actions.read(input.memberId), result, options.runtime)
      : null;
  }
  if (!entry && selected.binding && options.prepareSelected) {
    const preparing = () => {
      current();
      if (
        !managementValuesEqual(actions.source(input.memberId), selected) ||
        !managementValuesEqual(actions.lookup(commandId), known)
      )
        throw new RuntimeOwnerError('hold');
      if (input.action === 'restart') team.owner.assertExecutionAllowed(options.principalId);
    };
    preparing();
    await options.prepareSelected({
      teamId,
      launchId: input.launchId,
      memberIds: [input.memberId],
      assertPreparationCurrent: preparing,
    });
    preparing();
    entry = options.entries.get(runtimeDigest(selected.binding));
    if (!entry) throw new RuntimeOwnerError('hold');
  }
  const pairs = entry ? readMemberProfilePairs(entry) : undefined;
  if (
    entry &&
    (entry.team.owner !== team.owner ||
      runtimeDigest(entry.team.definition.binding) !== runtimeDigest(team.definition.binding) ||
      entry.binding.runId !== input.launchId ||
      entry.profile.memberId !== input.memberId ||
      !sameProfileDigestPair(
        selected.configurationDigest,
        selected.configurationIdentity,
        pairs!.configurationDigest,
        pairs!.configurationIdentity
      ) ||
      !sameProfileDigestPair(
        selected.baseConfigurationDigest,
        selected.baseConfigurationIdentity,
        pairs!.baseConfigurationDigest,
        pairs!.baseConfigurationIdentity
      ))
  )
    throw new RuntimeOwnerError('conflict');
  if (entry) {
    const action = await executeMemberAction(
      {
        entry,
        launch,
        runtime: options.runtime,
        ...(options.modelReadiness ? { modelReadiness: options.modelReadiness } : {}),
        ...(options.captureLauncherSource
          ? { captureLauncherSource: options.captureLauncherSource }
          : {}),
        principalId: options.principalId,
        admittedAt,
        assertWriter: options.assertCurrent,
        isSealed: options.isSealed,
        rekey(before, selected) {
          options.entries.delete(runtimeDigest(before));
          options.entries.set(runtimeDigest(selected.binding), selected);
        },
        assertNewWorkAllowed() {
          team.owner.assertExecutionAllowed(options.principalId);
        },
        verifyNewWorkAllowed: assertRuntimeWorktree,
      },
      operation,
      input.commandId,
      raw,
      readiness
    );
    options.assertCurrent();
    return action
      ? readMemberActionView(actions.read(input.memberId), action, options.runtime)
      : null;
  }
  const action = executeUnconfiguredSkip(
    {
      actions,
      assertCurrent() {
        options.assertCurrent();
        if (options.isSealed()) throw new RuntimeOwnerError('hold');
        assertCapturedRosterCurrent(team);
        team.owner.withLaunchAuthority(options.principalId, 'control', (r) => {
          if (r !== revision) throw new RuntimeOwnerError('forbidden');
        });
      },
      installSkipped() {
        const member = team.definition.members.find((m) => m.memberId === input.memberId);
        if (!member) throw new RuntimeOwnerError('conflict');
        member.launchPolicy = 'skip';
      },
    },
    operation,
    input
  );
  options.assertCurrent();
  return action
    ? readMemberActionView(actions.read(input.memberId), action, options.runtime)
    : null;
}
