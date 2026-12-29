import { TeamOwnerError } from './contracts.js';
import { digest } from './identity.js';
import { replaceRosterSchema, teamRosterRevision } from './rosterSchema.js';
import type { RuntimeMemberBinding, TeamMember } from './contracts.js';
import type { OwnerState } from './ownerState.js';
import type { ReplaceTeamRoster, TeamSavedSettings } from './rosterContracts.js';

export interface AuthoredRosterChange {
  input: ReplaceTeamRoster;
  beforeVersion: number; afterVersion: number; beforeRevision: string; afterRevision: string;
  before: TeamMember[]; after: TeamMember[];
  beforeSettings?: TeamSavedSettings; afterSettings?: TeamSavedSettings;
}
/** A lead-only restart. The intent is durable before the lead stops and names that exact generation;
 * settings change only with its ready successor, through an edge where only model or effort differs. */
export type LeadRuntimeRecord =
  | { phase: 'pending' | 'rejected'; source: RuntimeMemberBinding; input: ReplaceTeamRoster }
  | { phase: 'published'; source: RuntimeMemberBinding; successor: RuntimeMemberBinding; change: AuthoredRosterChange };

/** Every published in-place edit; members keep their captured bindings across it. */
export const inPlaceChanges = (state: OwnerState): AuthoredRosterChange[] => (state.rosterCommands ?? []).flatMap(row =>
  row.authored ?? (row.leadRuntime?.phase === 'published' ? row.leadRuntime.change : []));

/** The Team settings of one roster revision, walked back to the captured ones a launch started from. */
export function savedSettingsAt(state: OwnerState, revision: string, captured?: TeamSavedSettings): TeamSavedSettings | undefined {
  const inPlace = inPlaceChanges(state);
  const membership = (state.rosterCommands ?? []).flatMap(row => [
    ...(row.nativeCreation ? [{ afterRevision: row.revision, beforeRevision: row.nativeCreation.expectedRosterRevision }] : []),
    ...[row.liveMembership?.publication, row.liveMembership?.compensation].filter(edge => edge !== undefined)]);
  for (let current = revision, remaining = membership.length; ; remaining--) {
    const changed = inPlace.filter(edge => edge.afterRevision === current);
    const moved = membership.filter(edge => edge.afterRevision === current);
    if (changed.length + moved.length > 1 || remaining < 0) throw new TeamOwnerError('hold');
    if (changed[0]) return structuredClone(changed[0].afterSettings);
    if (!moved[0]) return structuredClone(captured);
    current = moved[0].beforeRevision;
  }
}

export const authoredProduct = (members: readonly TeamMember[]) => members.map(({ memberId, name, role, settings }) =>
  ({ memberId, name, role, settings: settings ?? {} }));
function runtimeProduct(members: readonly TeamMember[], saved?: TeamSavedSettings) {
  const settings = { ...saved } as Record<string, unknown>;
  for (const key of ['displayName', 'description', 'color', 'language', 'prompt']) delete settings[key];
  return { saved: settings, members: members.map(member => {
    const { role: _role, workflow: _workflow, ...settings } = member.settings ?? {};
    return { memberId: member.memberId, name: member.name, role: member.role, settings, delivery: member.delivery ?? null };
  }) };
}
export function isAuthoredRosterChange(before: readonly TeamMember[], after: readonly TeamMember[],
  beforeSettings?: TeamSavedSettings, afterSettings?: TeamSavedSettings): boolean {
  return digest(runtimeProduct(before, beforeSettings)) === digest(runtimeProduct(after, afterSettings));
}
/** Only the live lead's model or effort differs; every member, identity and other Team setting stays. */
export function isLeadRuntimeChange(input: ReplaceTeamRoster, before: readonly TeamMember[], after: readonly TeamMember[],
  beforeSettings?: TeamSavedSettings, afterSettings?: TeamSavedSettings): boolean {
  if (input.memberSettingsRelaunch?.targetKind !== 'lead' || !beforeSettings || !afterSettings) return false;
  const rest = (settings: TeamSavedSettings) => ({ ...settings, model: null, effort: null });
  const members = (rows: readonly TeamMember[]) => rows.map(row => ({ ...row, settings: row.settings ?? {} }));
  return digest(members(before)) === digest(members(after)) && digest(rest(beforeSettings)) === digest(rest(afterSettings)) &&
    digest(beforeSettings) !== digest(afterSettings);
}
const sameRun = (a: RuntimeMemberBinding, b: RuntimeMemberBinding) =>
  digest({ ...a, generation: null }) === digest({ ...b, generation: null });
export function validateAuthoredRosterChanges(state: OwnerState): void {
  const held = (): never => { throw new TeamOwnerError('hold'); };
  for (const receipt of state.rosterCommands ?? []) {
    const { authored, leadRuntime: lead } = receipt;
    if (!authored && !lead) continue;
    if ((authored && lead) || receipt.liveMembership || receipt.nativeCreation) held();
    const edge = authored ?? (lead?.phase === 'published' ? lead.change : undefined);
    const input = replaceRosterSchema.safeParse(edge ? edge.input : lead && 'input' in lead ? lead.input : undefined);
    if (!input.success) return held();
    if (input.data.commandId !== receipt.commandId || receipt.fingerprint !== digest({ binding: state.binding,
      principalId: receipt.principalId, operation: 'roster.replace', input: input.data })) held();
    if (lead && (lead.source?.teamId !== state.binding.teamId || lead.source.backendId !== state.binding.backendId ||
        (lead.phase === 'published' ? !sameRun(lead.source, lead.successor) || lead.source.generation === lead.successor.generation
          : !['pending', 'rejected'].includes(lead.phase) || receipt.revision !== input.data.expectedRevision))) held();
    if (!edge) continue;
    if (edge.beforeRevision !== input.data.expectedRevision ||
        !Number.isSafeInteger(edge.beforeVersion) || edge.beforeVersion < 0 || edge.afterVersion !== edge.beforeVersion + 1 ||
        !(lead ? isLeadRuntimeChange(input.data, edge.before, edge.after, edge.beforeSettings, edge.afterSettings)
          : isAuthoredRosterChange(edge.before, edge.after, edge.beforeSettings, edge.afterSettings)) ||
        teamRosterRevision(edge.before, edge.beforeVersion, edge.beforeSettings) !== edge.beforeRevision ||
        teamRosterRevision(edge.after, edge.afterVersion, edge.afterSettings) !== edge.afterRevision ||
        receipt.revision !== edge.afterRevision) held();
    const intended = edge.after.filter(row => row.role !== 'lead').map(row => ({ name: row.name, ...row.settings }));
    if (digest(intended) !== digest(input.data.members) ||
        digest(edge.afterSettings ?? null) !== digest(input.data.savedSettings ?? edge.beforeSettings ?? null)) held();
  }
}
