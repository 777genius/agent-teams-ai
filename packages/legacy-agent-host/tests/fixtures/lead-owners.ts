import type { TestContext } from 'node:test';
import { RuntimeTeamCoordinator } from '../../dist/composition/RuntimeTeamCoordinator.js';
import { restoreMemberSession } from '../../dist/composition/restoreMemberSession.js';
import { readEntryActivitySources } from '../../dist/composition/runtimeActivitySources.js';
import { runtimeDigest } from '../../dist/runtime/identity.js';
import type { RuntimeBinding } from '../../dist/runtime/contracts.js';
import type { TeamSavedSettings } from '../../dist/team/rosterContracts.js';
import type { HostedTeam, MemberEntry } from '../../dist/composition/MemberEntry.js';
import type { RuntimeOwner } from '../../dist/runtime/RuntimeOwner.js';
import type { TeamLaunchOwner } from '../../dist/team-launch/TeamLaunchOwner.js';

interface Owners {
  entries: Map<string, MemberEntry>;
  runtime: RuntimeOwner;
  operations: RuntimeTeamCoordinator['operations'];
  launches: Map<string, TeamLaunchOwner>;
  retainedLaunches: Parameters<typeof readEntryActivitySources>[1];
}
/** The one edit a lead-only restart accepts: its model or effort, with every current fingerprint. */
export function leadRuntimeEdit(team: HostedTeam, commandId: string, saved: { model?: string; effort?: string }) {
  const roster = team.connection.readRoster(), savedSettings = { ...roster.savedSettings!, ...saved } as TeamSavedSettings;
  const lead = roster.members.find(row => row.role === 'lead')!;
  return { commandId, expectedRevision: roster.revision, savedSettings,
    members: roster.members.filter(row => row !== lead).map(row => ({ name: row.name, ...row.settings })),
    memberSettingsRelaunch: { memberName: lead.name, targetKind: 'lead' as const,
      expectedFingerprint: lead.settingsFingerprint!, expectedTeamSettingsFingerprint: roster.revision,
      baseline: roster.members.map(row => ({ memberName: row.name, expectedFingerprint: row.settingsFingerprint! })),
      model: savedSettings.model ?? null, effort: savedSettings.effort ?? null } };
}

/** Records one lead-only restart, exactly as its executor does before the stop and after readiness. */
export function recordLeadRuntime(team: HostedTeam, source: RuntimeBinding, commandId: string,
  saved: { model?: string; effort?: string }): void {
  const transitions = team.owner.nativeRoster, principal = team.operatorPrincipalId ?? 'human';
  const input = leadRuntimeEdit(team, commandId, saved);
  transitions.beginLeadRuntime(principal, input, source);
  transitions.publishLeadRuntime(principal, input, source, { ...source, generation: `TEST-${commandId}` });
}

export const configuration = { model: 'TEST-next-model', effort: 'high' };

/** The real Host's private owners, observed on its own Runtime calls. */
export function leadOwners(t: TestContext, leadId = 'lead-id') {
  let owners: Owners | undefined;
  const execute = RuntimeTeamCoordinator.prototype.execute;
  t.mock.method(RuntimeTeamCoordinator.prototype, 'execute', function (
    this: RuntimeTeamCoordinator, ...args: Parameters<typeof execute>) {
    owners = this as unknown as Owners;
    return execute.apply(this, args);
  });
  const lead = () => [...owners!.entries.values()].find((entry) => entry.profile.memberId === leadId)!;
  return {
    lead,
    entries: () => [...owners!.entries.values()],
    runtime: () => owners!.runtime,
    coordinator: () => owners as unknown as RuntimeTeamCoordinator,
    launch: () => owners!.launches.get(lead().profile.teamId)!,
    /** What this running team does with an edit, exactly as a per-project definition asks it. */
    admission: (payload: unknown) => owners!.operations.liveRosterAdmission(lead().binding.teamId, 'TEST-admission', payload, 100000),
    generations: () => readEntryActivitySources(lead(), owners!.retainedLaunches).map((row) => row.binding.generation),
    /** The restore of one command with a new selection, or its return. */
    restore(commandId: string, reference: string, options: { configuration?: typeof configuration;
      returnFromFailed?: boolean; expectedGeneration?: string } = {}): Promise<{ binding: RuntimeBinding }> {
      const entry = lead();
      return restoreMemberSession({
        entry, runtime: owners!.runtime, launch: owners!.launches.get(entry.profile.teamId)!, commandId,
        reference, expectedGeneration: entry.binding.generation, ...options,
        rekey(previous, selected) {
          owners!.entries.delete(runtimeDigest(previous));
          owners!.entries.set(runtimeDigest(selected.binding), selected);
        },
      });
    },
  };
}
