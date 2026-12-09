import { TeamLaunchError } from '../team-launch/contracts.js';
import { z } from 'zod';
import { RuntimeOwnerError } from '../runtime/contracts.js';
import { runtimeDigest } from '../runtime/identity.js';
import { sameProfileDigestPair } from '../management/commandIdentity.js';
import { managementValuesEqual } from '../management/identity.js';
import { selectRuntimeObservation } from './resolveRuntimeControlEntry.js';
import { readMemberProfilePairs } from './createMemberEntry.js';
import { assertCapturedRosterCurrent } from './teamRoster.js';
import { assertRuntimeWorktree } from './runtimeWorktreeCapture.js';
import { executeMemberAction, parseMemberAction } from './executeMemberAction.js';
import { executeUnconfiguredSkip, executeObservedMemberSkip } from './executeUnconfiguredSkip.js';
import { readMemberActionView } from './readMemberActions.js';
import { captureNativeMemberActionAdmission } from './nativeMemberActionAdmission.js';
import { assertNativeMemberAllocationAllowed } from './assertNativeMemberAllocationAllowed.js';
import type { NativeMemberAllocationGuard } from './assertNativeMemberAllocationAllowed.js';
import {
  prepareMemberModelReadiness,
  assertMemberModelReadinessFileHandoffsAvailable,
  assertPreparedMemberModelReadiness,
  installMemberModelReadinessFileKey,
  settleMemberModelReadinessFileHandoff,
} from './prepareTeamModelReadiness.js';
import type { captureNativeInputAuthority } from './captureNativeInputAuthority.js';
import type { HostedTeam, MemberEntry, RuntimeMemberObservation } from './MemberEntry.js';
import type { RuntimeOwner } from '../runtime/RuntimeOwner.js';
import type { TeamLaunchOwner } from '../team-launch/TeamLaunchOwner.js';
import type { NativeLaunchRetryAuthority } from '../team-launch/launchRetry.js';
import type { ReadinessManagement } from './PreparedModelReadinessSource.js';
import type { TeamProbeManagement } from './captureTeamProbePreparation.js';
import type { RuntimeLauncherSourceOriginal } from './captureRuntimeProcessOrigin.js';
const id = z
  .string()
  .min(1)
  .max(256)
  .refine((s) => !s.includes('\0'));
export type NativeMemberActionOperation = 'prepare' | 'execute' | 'read' | 'lookup' | 'retry';
export function parseNativeMemberActionRequest(
  operation: NativeMemberActionOperation,
  commandId: string,
  raw: unknown
) {
  return operation === 'prepare' || operation === 'execute'
    ? parseMemberAction(commandId, raw)
    : z
        .object({
          launchId: id,
          memberId: id,
          ...(operation === 'lookup' ? { originalCommandId: id } : {}),
          ...(operation === 'retry' ? { rosterRevision: id, attemptId: id } : {}),
        })
        .strict()
        .parse(raw);
}
/** Trusted native composition only. Same journal/transition as the human UI; no RPC accepts this source proof. */
export async function executeNativeMemberAction(
  options: {
    team: HostedTeam;
    launch: TeamLaunchOwner;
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
    source: ReturnType<typeof captureNativeInputAuthority>;
    modelReadiness?: TeamProbeManagement & ReadinessManagement;
    captureLauncherSource?(entry: MemberEntry): RuntimeLauncherSourceOriginal;
    assertCurrent(): void;
    isSealed(): boolean;
  },
  operation: NativeMemberActionOperation,
  commandId: string,
  raw: unknown
) {
  const admittedAt = Date.now();
  const parsed = parseNativeMemberActionRequest(operation, commandId, raw);
  if (parsed.launchId !== options.source.team.source.runId)
    throw new RuntimeOwnerError('forbidden');
  const { team, launch, source, runtime } = options;
  let admission = captureNativeMemberActionAdmission({ ...options, memberId: parsed.memberId });
  const actions = admission.actions,
    actor = admission.journalAuthority.captureActor();
  const own = (row: NonNullable<ReturnType<typeof actions.lookup>>) => {
    if (runtimeDigest(row.actor) !== runtimeDigest(actor)) throw new RuntimeOwnerError('forbidden');
    return row;
  };
  let entry: MemberEntry | undefined;
  let nativeAdmission: NativeMemberAllocationGuard | undefined;
  const captureNativeAdmission = (profile: MemberEntry['profile']) => {
    nativeAdmission ??= assertNativeMemberAllocationAllowed(profile);
    nativeAdmission(profile);
  };
  const target = () => {
    if (!entry) throw new RuntimeOwnerError('hold');
    return admission.captureTarget(entry);
  };
  const retryAuthority: NativeLaunchRetryAuthority = {
    ...admission.journalAuthority,
    assertCurrent: () => {
      admission.assertWorkCurrent(entry);
      if (entry) nativeAdmission?.(entry.profile);
    },
    captureTarget(memberId) {
      if (memberId !== parsed.memberId) throw new RuntimeOwnerError('forbidden');
      return target();
    },
  };
  const assertReadCurrent = () => {
    source.assertTeamCurrent();
    options.assertCurrent();
  };
  if (operation === 'lookup') {
    const original = (parsed as { originalCommandId: string }).originalCommandId;
    const row = actions.lookup(original);
    if (row && row.input.memberId !== parsed.memberId) throw new RuntimeOwnerError('conflict');
    const result = row
      ? readMemberActionView(actions.read(parsed.memberId), own(row), runtime)
      : launch.readNativeRetry(original, parsed.memberId, retryAuthority);
    assertReadCurrent();
    return result;
  }
  if (operation === 'read') {
    const view = actions.read(parsed.memberId);
    const result = {
      launchId: view.launchId,
      rosterRevision: view.rosterRevision,
      memberId: parsed.memberId,
      actions: view.actions
        .filter((row) => runtimeDigest(row.actor) === runtimeDigest(actor))
        .map((row) => readMemberActionView(view, row, runtime)),
      retries: view.retries.flatMap((row) => {
        try {
          const retained = launch.readNativeRetry(row.commandId, parsed.memberId, retryAuthority);
          return retained ? [retained] : [];
        } catch (error) {
          if (error instanceof TeamLaunchError && error.reason === 'retry-actor') return [];
          throw error;
        }
      }),
    };
    assertReadCurrent();
    return result;
  }
  const selected = actions.source(parsed.memberId);
  entry = selected.binding ? options.entries.get(runtimeDigest(selected.binding)) : undefined;
  const originalAction = operation === 'retry' ? undefined : actions.lookup(commandId);
  if (operation === 'execute' && !originalAction) throw new RuntimeOwnerError('conflict');
  if (operation === 'retry' && actions.lookup(commandId)) throw new RuntimeOwnerError('conflict');
  if (originalAction) {
    own(originalAction);
    if (!managementValuesEqual(originalAction.input, parseMemberAction(commandId, raw)))
      throw new RuntimeOwnerError('conflict');
    if (operation === 'prepare' || originalAction.phase !== 'prepared') {
      admission.assertCurrent();
      return readMemberActionView(actions.read(parsed.memberId), originalAction, runtime);
    }
  }
  const originalRetry = () => operation === 'retry'
    ? actions.read(parsed.memberId).retries.find((row) =>
        row.commandId === commandId || row.attemptId === (parsed as { attemptId: string }).attemptId)
    : undefined;
  if (
    !entry &&
    selected.binding &&
    options.prepareSelected &&
    (operation === 'retry' || ('action' in parsed && parsed.action === 'restart'))
  ) {
    const preparing = () => {
      admission.assertWorkCurrent();
      admission.assertRosterCurrent();
      if (
        !managementValuesEqual(actions.source(parsed.memberId), selected) ||
        (operation !== 'retry' && !managementValuesEqual(actions.lookup(commandId), originalAction))
      )
        throw new RuntimeOwnerError('hold');
    };
    preparing();
    await options.prepareSelected({
      teamId: team.definition.binding.teamId,
      launchId: parsed.launchId,
      memberIds: [parsed.memberId],
      assertPreparationCurrent: preparing,
      onPrepared(entries) {
        preparing();
        const target = entries.find((row) =>
          runtimeDigest(row.binding) === runtimeDigest(selected.binding));
        if (!target) throw new RuntimeOwnerError('hold');
        if (!originalRetry()) captureNativeAdmission(target.profile);
      },
    });
    preparing();
    entry = options.entries.get(runtimeDigest(selected.binding));
    if (!entry) throw new RuntimeOwnerError('hold');
  }
  if (entry) {
    const pairs = readMemberProfilePairs(entry);
    if (
      entry.team.owner !== team.owner ||
      runtimeDigest(entry.team.definition.binding) !== runtimeDigest(team.definition.binding) ||
      entry.binding.runId !== parsed.launchId ||
      entry.profile.memberId !== parsed.memberId ||
      !sameProfileDigestPair(
        selected.configurationDigest,
        selected.configurationIdentity,
        pairs.configurationDigest,
        pairs.configurationIdentity
      ) ||
      !sameProfileDigestPair(
        selected.baseConfigurationDigest,
        selected.baseConfigurationIdentity,
        pairs.baseConfigurationDigest,
        pairs.baseConfigurationIdentity
      )
    )
      throw new RuntimeOwnerError('forbidden');
    admission = captureNativeMemberActionAdmission({
      ...options,
      team: entry.team,
      memberId: parsed.memberId,
    });
  }
  admission.assertCurrent();
  assertCapturedRosterCurrent(entry?.team ?? team, source.team.principalId);
  if (entry && 'action' in parsed && parsed.action === 'restart')
    captureNativeAdmission(entry.profile);
  if (operation === 'retry') {
    if (actions.lookup(commandId)) throw new RuntimeOwnerError('conflict');
    const retry = parsed as {
      launchId: string;
      memberId: string;
      rosterRevision: string;
      attemptId: string;
    };
    if (!entry) throw new RuntimeOwnerError('hold');
    if (!originalRetry()) captureNativeAdmission(entry.profile);
    admission.assertWorkCurrent(entry);
    await assertRuntimeWorktree(entry);
    admission.assertWorkCurrent(entry);
    const retryEntry = entry;
    const assertCurrent = () => {
      admission.assertWorkCurrent(retryEntry);
      nativeAdmission?.(retryEntry.profile);
    };
    const isCurrent = () => {
      try {
        assertCurrent();
        return true;
      } catch {
        return false;
      }
    };
    const prior = originalRetry();
    if (!prior) captureNativeAdmission(retryEntry.profile);
    let handoff: ReturnType<typeof installMemberModelReadinessFileKey> = undefined;
    try {
      if (!prior && retryEntry.profile.provider === 'opencode') {
        assertMemberModelReadinessFileHandoffsAvailable([retryEntry]);
        const prepared = await prepareMemberModelReadiness({
          launch,
          entry: retryEntry,
          isCurrent,
          ...(options.modelReadiness ? { management: options.modelReadiness } : {}),
        });
        assertCurrent();
        assertMemberModelReadinessFileHandoffsAvailable([retryEntry]);
        if (prepared) {
          if (!options.modelReadiness) throw new RuntimeOwnerError('hold');
          assertPreparedMemberModelReadiness({
            management: options.modelReadiness,
            profile: retryEntry.profile,
            prepared,
            isCurrent,
          });
          handoff = installMemberModelReadinessFileKey({
            launch,
            entry: retryEntry,
            prepared,
            expectedAttemptId: retry.attemptId,
            hostIncarnation: source.runtime.hostIncarnation,
            assertCurrent,
          });
        }
      }
      launch.retry(
        {
          commandId,
          launchId: retry.launchId,
          rosterRevision: retry.rosterRevision,
          attemptId: retry.attemptId,
          memberIds: [retry.memberId],
        },
        retryAuthority
      );
    } finally {
      settleMemberModelReadinessFileHandoff({
        launch,
        entry: retryEntry,
        handoff,
        hostIncarnation: source.runtime.hostIncarnation,
        assertCurrent,
      });
    }
    source.assertCurrent();
    return launch.readNativeRetry(commandId, parsed.memberId, retryAuthority);
  }
  const input = parseMemberAction(commandId, raw);
  const known = actions.lookup(commandId);
  if (known) own(known);
  // A command already owned by the existing technical retry cannot change intent type.
  if (!known) {
    try {
      if (launch.readNativeRetry(commandId, parsed.memberId, retryAuthority))
        throw new RuntimeOwnerError('conflict');
    } catch (error) {
      if (error instanceof RuntimeOwnerError) throw error;
      if (error && typeof error === 'object' && 'code' in error && error.code === 'forbidden')
        throw new RuntimeOwnerError('conflict');
      throw error;
    }
  }
  if (!entry && selected.binding && input.action === 'skip' && options.readObservations) {
    const readObservation = () => {
      admission.assertCurrent();
      return selectRuntimeObservation(
        options.readObservations!(team.definition.binding.teamId, input.launchId),
        selected.binding!
      );
    };
    const result = await executeObservedMemberSkip(
      {
        observation: readObservation(),
        readObservation,
        actions,
        runtime,
        assertCurrent: admission.assertCurrent,
      },
      operation,
      input
    );
    source.assertCurrent();
    return result ? readMemberActionView(actions.read(parsed.memberId), result, runtime) : null;
  }
  const row = entry
    ? await executeMemberAction(
        {
          entry,
          launch,
          runtime,
          ...(options.modelReadiness ? { modelReadiness: options.modelReadiness } : {}),
          ...(options.captureLauncherSource
            ? { captureLauncherSource: options.captureLauncherSource }
            : {}),
          principalId: source.team.principalId,
          admittedAt,
          admission,
          assertWriter: options.assertCurrent,
          isSealed: options.isSealed,
          assertNewWorkAllowed: () => {
            admission.assertWorkCurrent(entry);
            if (entry) nativeAdmission?.(entry.profile);
          },
          verifyNewWorkAllowed: assertRuntimeWorktree,
          rekey(before, selected) {
            options.entries.delete(runtimeDigest(before));
            options.entries.set(runtimeDigest(selected.binding), selected);
          },
        },
        operation,
        commandId,
        raw
      )
    : executeUnconfiguredSkip(
        {
          actions,
          assertCurrent: admission.assertCurrent,
          installSkipped() {
            const member = team.definition.members.find((m) => m.memberId === parsed.memberId);
            if (!member) throw new RuntimeOwnerError('conflict');
            member.launchPolicy = 'skip';
          },
        },
        operation,
        input
      );
  source.assertCurrent();
  options.assertCurrent();
  return row ? readMemberActionView(actions.read(parsed.memberId), row, runtime) : null;
}
