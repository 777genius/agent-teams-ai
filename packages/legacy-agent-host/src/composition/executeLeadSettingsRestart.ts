import { setTimeout as delay } from 'node:timers/promises';
import { RuntimeOwnerError } from '../runtime/contracts.js';
import { normalizeBinding, runtimeDigest } from '../runtime/identity.js';
import { settledRuntimeWork } from '../runtime/settledRuntimeInput.js';
import { parseLiveRosterResponse } from '../team/liveRosterMembership.js';
import { liveRosterLaunchAdmits } from './createLiveRosterFlight.js';
import { applyLaunchConfiguration, selectedLaunchConfiguration } from './launchConfiguration.js';
import { restoreMemberSession } from './restoreMemberSession.js';
import { captureRuntimeControlAuthority } from './runtimeControlAuthority.js';
import { assertRuntimeWorktree } from './runtimeWorktreeCapture.js';
import { closeRuntimeMember } from './transitionRuntimeMember.js';
import type { JsonValue } from '../contracts.js';
import type { RuntimeBinding } from '../runtime/contracts.js';
import type { RuntimeOwner } from '../runtime/RuntimeOwner.js';
import type { TeamLaunchOwner } from '../team-launch/TeamLaunchOwner.js';
import type { LiveRosterResponse } from '../team/liveRosterMembership.js';
import type { ReplaceTeamRoster, TeamSavedSettings } from '../team/rosterContracts.js';
import type { RetainedNativeLaunch } from './createRuntimeNativeMemberCreation.js';
import type { LiveRosterExecutionOptions } from './executeLiveRosterMembership.js';
import type { HostedTeam, MemberEntry } from './MemberEntry.js';

type RefusalCode = Extract<LiveRosterResponse, { ok: false }>['code'];
const refused = (code: RefusalCode) => parseLiveRosterResponse({ ok: false, code, outcome: 'rejected' });
/** Teams whose restart this Host is running; every other pending intent has lost its executor. */
const running = new WeakMap<RuntimeOwner, Set<string>>();

/** The lead's current launch options with the new model and effort, or nothing when they cannot be selected in place. */
function selectedConfiguration(entry: MemberEntry, saved: TeamSavedSettings): JsonValue | undefined {
  const { model, effort } = saved, current = entry.selection?.configuration as Record<string, JsonValue> | undefined;
  if (entry.profile.provider === 'opencode' || !model) return undefined; // The native default is only known to a full launch.
  const { effort: _effort, ...rest } = current ?? {};
  const configuration = { ...rest, model, ...(effort ? { effort } : {}) };
  const profile = applyLaunchConfiguration(entry.baseProfile, configuration);
  if (selectedLaunchConfiguration(profile).effort !== (effort ?? undefined) ||
      profile.configRevision === entry.profile.configRevision) return undefined;
  return configuration;
}

/**
 * A new model or effort restarts only the lead, which continues its conversation from a checkpoint.
 * The durable pending intent also pauses the lead's input until it is published or rejected.
 */
export async function executeLeadSettingsRestart(
  options: LiveRosterExecutionOptions,
  team: HostedTeam,
  selected: { retained: RetainedNativeLaunch; lead: MemberEntry },
  input: ReplaceTeamRoster,
  cutoff: number
): Promise<LiveRosterResponse> {
  const { runtime } = options, { lead: entry, retained } = selected, { launch } = retained;
  const { teamId, memberId } = entry.binding, principalId = options.profile.principalId;
  const roster = team.owner.nativeRoster, source = normalizeBinding(entry.binding);
  const saved = roster.previewLeadRuntime(principalId, input, source);
  const configuration = saved && selectedConfiguration(entry, saved);
  if (!configuration) return refused('stop-required');
  // The change and its possible return each need a place in the launch history.
  const admission = liveRosterLaunchAdmits(options, retained, { delta: { kind: 'update', targetId: memberId } }, cutoff, 2);
  if (admission !== 'ok') return refused(admission === 'full' ? 'stop-required' : 'hold');
  const read = (binding: RuntimeBinding) => runtime.readSession(binding).record;
  if (!settledRuntimeWork(read(source)!)) return refused('lead-busy');
  const authority = captureRuntimeControlAuthority({
    entry, principalId, restore: true, isSealed: () => false, // The Host's own currentness check covers its seal.
    assertWriter: () => options.assertCurrent(teamId),
  });
  await assertRuntimeWorktree(entry);
  authority();
  const reject = () => roster.rejectLeadRuntime(principalId, input, source);
  const close = (binding: RuntimeBinding) => closeRuntimeMember({
    runtime, sourceBinding: binding, assertOriginalAuthority: authority,
    abandonPreparation: () => launch.abandonPreparation(memberId),
    retireOriginal: async () => !entry.provider || await entry.provider.cleanup(),
  });
  const teams = running.get(runtime) ?? new Set<string>();
  running.set(runtime, teams);
  if (teams.has(teamId)) return refused('hold');
  teams.add(teamId);
  let stopping = false;
  try {
    roster.beginLeadRuntime(principalId, input, source);
    const checkpoint = await runtime.captureCheckpoint(
      { binding: source, checkpointId: `lead-${runtimeDigest(input.commandId)}` }, authority);
    if (checkpoint.status !== 'published') {
      reject();
      return refused(checkpoint.status === 'unsupported' ? 'stop-required' : 'lead-busy');
    }
    authority();
    stopping = true;
    await close(source);
    const stopped = read(source)!;
    // The stop takes a newer checkpoint when the history moved after the first one.
    const reference = stopped.checkpoints!.filter((row) => row.status === 'published').at(-1)!.reference!;
    const restore = async (commandId: string, recipe: { configuration?: JsonValue; returnFromFailed?: boolean }, deadline = Infinity) => {
      await restoreMemberSession({
        entry, runtime, launch, commandId, reference, ...recipe,
        expectedGeneration: entry.binding.generation, assertAuthority: authority,
        rekey(previous, current) {
          options.entries.delete(runtimeDigest(normalizeBinding(previous)));
          options.entries.set(runtimeDigest(normalizeBinding(current.binding)), current);
        },
      });
      return ready(launch, memberId, authority, deadline);
    };
    // A user's own Stop during the change wins over it.
    // Half of the request's time is left for the return.
    const halfway = (Date.now() + cutoff) / 2;
    let userStop = stopped.explicitStop !== undefined;
    if (!userStop && await restore(input.commandId, { configuration }, halfway).catch(() => false)) {
      const receipt = roster.publishLeadRuntime(principalId, input, source, normalizeBinding(entry.binding));
      return parseLiveRosterResponse({ ok: true, value: receipt });
    }
    const failed = normalizeBinding(entry.binding), changed = failed.generation !== source.generation;
    if (changed) {
      const record = read(failed);
      userStop = record?.closeClaimed === true;
      if (record && !(record.phase === 'closed' && record.custody === 'released')) await close(failed);
    }
    if (!userStop)
      await restore(`return-${runtimeDigest(input.commandId)}`, changed ? { returnFromFailed: true } : {}).catch(() => false);
    reject();
    return refused('lead-restart-rolled-back');
  } catch (error) {
    // After the stop only confirmed facts settle the intent; settleLeadRestart reads them later.
    if (!stopping && roster.leadRuntime(input.commandId)?.phase === 'pending') reject();
    throw error;
  } finally {
    teams.delete(teamId);
    options.onProgress();
  }
}

/** The attempt's own deadline also ends this wait. */
async function ready(launch: TeamLaunchOwner, memberId: string, assertCurrent: () => void, deadline: number): Promise<boolean> {
  while (Date.now() < deadline) {
    assertCurrent();
    launch.refresh();
    const { attempt } = launch.read().members.find((member) => member.memberId === memberId)!;
    if (attempt.usable) return true;
    if (!['not-started', 'pending-bootstrap'].includes(attempt.status)) return false;
    await delay(50);
  }
  return false;
}

/**
 * Ends an intent whose executor is gone, from durable facts only: a generation that was ready is
 * published, anything else is rejected once its close is confirmed. It never opens a session.
 */
export function settleLeadRestart(runtime: RuntimeOwner, team: HostedTeam, launch: TeamLaunchOwner | undefined): void {
  const roster = team.owner.nativeRoster, pending = roster.pendingLeadRuntime();
  if (!pending || !launch || running.get(runtime)?.has(team.definition.binding.teamId)) return;
  const { principalId, input, source } = pending;
  const { launchId, member, recordRequired: wasReady } = launch.readActivityLineage(source.memberId);
  if (launchId === source.runId && member.restore?.commandId === input.commandId && member.binding) {
    if (wasReady) {
      roster.publishLeadRuntime(principalId, input, source, normalizeBinding(member.binding));
      return;
    }
    const { attached, record } = runtime.readCapturedSession(member.binding);
    if (attached || (record && !(record.phase === 'closed' && record.custody === 'released')))
      throw new RuntimeOwnerError('hold');
  }
  roster.rejectLeadRuntime(principalId, input, source);
}
