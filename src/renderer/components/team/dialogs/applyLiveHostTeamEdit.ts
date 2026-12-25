import { MEMBER_SETTINGS_REFUSAL_KEYS } from '@features/team-provisioning/renderer';
import { buildTeammateRemovedNotice } from '@shared/utils/teammateRemovedNotice';

import { hostRosterSnapshot } from './editTeamHostSubmission';

import type {
  EditableMemberSettings,
  MemberSettingsRefusalReason,
} from '@features/team-provisioning/contracts';
import type { TeamsAPI } from '@shared/types/api';
import type { ResolvedTeamMember, TeamProvisioningMemberInput } from '@shared/types/team';

type Member = ResolvedTeamMember | TeamProvisioningMemberInput;

interface TeamFields {
  name: string;
  description: string;
  color: string;
  /** Undefined when the saved lead prompt is not part of this edit. */
  prompt?: string;
}

export type LiveHostTeamEditFailure =
  | { kind: 'changed-elsewhere' }
  | { kind: 'relaunch-required'; memberName: string }
  | { kind: 'refused'; reason: MemberSettingsRefusalReason }
  | { kind: 'failed' };

/** A step of the chain was refused or interrupted; earlier steps stay saved. */
export class LiveHostTeamEditError extends Error {
  constructor(readonly failure: LiveHostTeamEditFailure) {
    super(`Live team edit stopped (${failure.kind})`);
    this.name = 'LiveHostTeamEditError';
  }
}

export interface LiveHostTeamEditStep {
  kind: 'config' | 'remove' | 'update';
  memberName?: string;
}

/** i18n key (and its values) for the person-facing text of a stopped chain. */
export function describeLiveHostTeamEditFailure(failure: LiveHostTeamEditFailure): {
  key: string;
  values?: Record<string, string>;
} {
  switch (failure.kind) {
    case 'changed-elsewhere':
      return { key: 'editTeam.errors.settingsChanged' };
    case 'relaunch-required':
      return {
        key: 'editTeam.errors.liveRelaunchRequired',
        values: { names: failure.memberName },
      };
    case 'refused':
      return { key: MEMBER_SETTINGS_REFUSAL_KEYS[failure.reason] };
    default:
      return { key: 'editTeam.errors.saveFailed' };
  }
}

const same = (left: string | undefined, right: string | undefined): boolean =>
  (left ?? '').trim() === (right ?? '').trim();
const key = (name: string): string => name.trim().toLowerCase();

function toSettings(member: TeamProvisioningMemberInput): EditableMemberSettings {
  return {
    role: member.role?.trim() || null,
    workflow: member.workflow?.trim() || null,
    isolation: member.isolation ?? null,
    providerId: member.providerId ?? null,
    providerBackendId: member.providerBackendId ?? null,
    model: member.model?.trim() || null,
    effort: (member.effort ?? null) as EditableMemberSettings['effort'],
    fastMode: member.fastMode ?? null,
    mcpPolicy: (member.mcpPolicy ?? null) as EditableMemberSettings['mcpPolicy'],
  };
}

/** Existing teammates whose change cannot be applied to a running Host team. */
export function getLiveRelaunchOnlyMemberNames(params: {
  previousMembers: readonly ResolvedTeamMember[];
  nextMembers: readonly TeamProvisioningMemberInput[];
  changedNames: readonly string[];
  leadProviderId?: string;
}): string[] {
  const previous = new Map(params.previousMembers.map((member) => [key(member.name), member]));
  const next = new Map(params.nextMembers.map((member) => [key(member.name), member]));
  return params.changedNames.filter((name) => {
    const before = previous.get(key(name));
    const after = next.get(key(name));
    if (!before || !after) return false;
    const beforeProvider = before.providerId ?? params.leadProviderId;
    const afterProvider = after.providerId ?? params.leadProviderId;
    return (
      params.leadProviderId === 'opencode' ||
      (beforeProvider === 'opencode') !== (afterProvider === 'opencode')
    );
  });
}

/**
 * Saves a compound edit of a running Host team the way Main applies it: team fields, then each removal, then each
 * changed teammate (which restarts it), one at a time. Before every step the saved team is read again and must still
 * equal the dialog baseline with the finished steps applied; any other difference stops the chain instead of
 * overwriting someone else's edit. The first failure stops the chain; finished steps stay saved.
 */
export async function applyLiveHostTeamEdit(input: {
  teams: Pick<
    TeamsAPI,
    | 'getSavedRequest'
    | 'getMemberSettingsTarget'
    | 'updateConfig'
    | 'removeMember'
    | 'updateMemberSettings'
    | 'processSend'
  >;
  teamName: string;
  baseline: TeamFields & { members: readonly ResolvedTeamMember[] };
  next: TeamFields & { members: readonly TeamProvisioningMemberInput[] };
  removed: readonly string[];
  changed: readonly string[];
  isCurrent(): boolean;
  onProgress?(done: number, total: number): void;
  /** Called after each saved step with the roster the team now has. */
  onStepSaved?(step: LiveHostTeamEditStep, members: readonly Member[]): void;
}): Promise<void> {
  const { teams, teamName, baseline, next } = input;
  const nextByName = new Map(next.members.map((member) => [key(member.name), member]));
  const roster = new Map<string, Member>(
    baseline.members.map((member) => [key(member.name), member])
  );
  const configChanged =
    !same(baseline.name, next.name) ||
    !same(baseline.description, next.description) ||
    !same(baseline.color, next.color) ||
    (next.prompt !== undefined && !same(baseline.prompt, next.prompt));
  const steps: LiveHostTeamEditStep[] = [
    ...(configChanged ? [{ kind: 'config' as const }] : []),
    ...input.removed.map((memberName) => ({ kind: 'remove' as const, memberName })),
    ...input.changed.map((memberName) => ({ kind: 'update' as const, memberName })),
  ];
  let fields: TeamFields = {
    name: baseline.name,
    description: baseline.description,
    color: baseline.color,
    prompt: baseline.prompt,
  };

  const current = (): void => {
    if (!input.isCurrent()) throw new Error('Team context changed. Save outcome is unavailable.');
  };
  async function assertUnchanged(): Promise<void> {
    const saved = await teams.getSavedRequest(teamName);
    current();
    if (
      !saved ||
      saved.teamName !== teamName ||
      !same(saved.displayName ?? fields.name, fields.name) ||
      !same(saved.description, fields.description) ||
      !same(saved.color, fields.color) ||
      (fields.prompt !== undefined && !same(saved.prompt, fields.prompt)) ||
      hostRosterSnapshot(saved.members) !== hostRosterSnapshot([...roster.values()])
    )
      throw new LiveHostTeamEditError({ kind: 'changed-elsewhere' });
  }
  async function run(step: LiveHostTeamEditStep): Promise<void> {
    const name = step.memberName ?? '';
    if (step.kind === 'config') {
      await teams.updateConfig(teamName, {
        name: next.name.trim(),
        description: next.description.trim(),
        color: next.color.trim(),
        ...(next.prompt !== undefined && !same(fields.prompt, next.prompt)
          ? { prompt: next.prompt.trim() }
          : {}),
      });
      fields = {
        name: next.name,
        description: next.description,
        color: next.color,
        prompt: next.prompt ?? fields.prompt,
      };
    } else if (step.kind === 'remove') {
      await teams.removeMember(teamName, name);
      roster.delete(key(name));
    } else {
      const target = await teams.getMemberSettingsTarget({ teamName, memberName: name });
      current();
      const member = nextByName.get(key(name));
      if (!target?.configuredSettingsFingerprint || !member)
        throw new LiveHostTeamEditError({ kind: 'changed-elsewhere' });
      const commandId = crypto.randomUUID();
      const result = await teams.updateMemberSettings({
        commandId,
        idempotencyKey: commandId,
        teamName,
        memberName: target.name,
        expectedFingerprint: target.configuredSettingsFingerprint,
        targetKind: 'member',
        settings: toSettings(member),
      });
      if (result.outcome === 'target_conflict')
        throw new LiveHostTeamEditError({ kind: 'changed-elsewhere' });
      if (result.outcome === 'refused')
        throw new LiveHostTeamEditError({ kind: 'refused', reason: result.reason });
      if (result.outcome !== 'completed') throw new LiveHostTeamEditError({ kind: 'failed' });
      if (result.effect === 'team_relaunch_required')
        throw new LiveHostTeamEditError({ kind: 'relaunch-required', memberName: name });
      if (result.effect === 'recovery_required' || result.effect === 'lead_restart_rolled_back')
        throw new LiveHostTeamEditError({ kind: 'failed' });
      roster.set(key(name), member);
    }
  }

  current();
  input.onProgress?.(0, steps.length);
  const removedNames: string[] = [];
  try {
    for (const [index, step] of steps.entries()) {
      await assertUnchanged();
      await run(step);
      if (step.kind === 'remove') removedNames.push(step.memberName ?? '');
      current();
      input.onStepSaved?.(step, [...roster.values()]);
      input.onProgress?.(index + 1, steps.length);
    }
  } finally {
    // One note for everyone removed, also when a later step stopped the chain. Never undoes a removal.
    if (removedNames.length > 0 && input.isCurrent())
      await teams
        .processSend(teamName, buildTeammateRemovedNotice(removedNames))
        .catch(() => undefined);
  }
}
