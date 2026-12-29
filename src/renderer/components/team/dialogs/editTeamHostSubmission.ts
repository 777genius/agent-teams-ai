import { HostTeamOperationError } from '@features/agent-backend/renderer';
import {
  captureContextScopedRequestEpoch,
  isContextScopedRequestEpochCurrent,
} from '@renderer/store/utils/contextScopedRequestEpoch';

import {
  buildEditTeamMemberRosterSnapshot,
  getEditTeamConfiguredMember,
} from './editTeamRuntimeChanges';

import type { TeamsAPI } from '@shared/types/api';
import type {
  ReplaceMembersRequest,
  ResolvedTeamMember,
  TeamCreateRequest,
  TeamProvisioningMemberInput,
} from '@shared/types/team';

interface EditTeamValues {
  name: string;
  description: string;
  color: string;
  prompt?: string;
  members: TeamProvisioningMemberInput[];
}

/** Normalized roster identity shared by Edit's saved-source checks. */
export function hostRosterSnapshot(
  members: readonly (ResolvedTeamMember | TeamProvisioningMemberInput)[]
): string {
  return buildEditTeamMemberRosterSnapshot(
    members.map((member) => {
      const configured =
        'configuredRuntimeSettings' in member ? getEditTeamConfiguredMember(member) : member;
      // Product snapshots include canonical membership when no descriptive role was saved.
      return { ...configured, role: configured.role === 'member' ? undefined : configured.role };
    })
  );
}

/** One existing Edit dialog owns one source revision and one immutable save intent. */
export function createEditTeamHostSubmission(options: {
  teams: Pick<TeamsAPI, 'getSavedRequest' | 'replaceMembers'>;
  teamName: string;
  baseline: Omit<EditTeamValues, 'members'> & {
    savedDisplayName?: string | null;
    members: readonly ResolvedTeamMember[];
  };
  isCurrent(): boolean;
}) {
  const baseline = structuredClone(options.baseline);
  const epoch = captureContextScopedRequestEpoch();
  let source: Promise<TeamCreateRequest> | undefined;
  function readSource(): Promise<TeamCreateRequest> {
    if (source) return source;
    const pending = options.teams.getSavedRequest(options.teamName).then(
      (raw) => {
        const saved = raw && structuredClone(raw);
        if (
          !saved ||
          saved.teamName !== options.teamName ||
          !/^[a-f0-9]{64}$/.test(saved.savedSettingsFingerprint ?? '') ||
          (baseline.savedDisplayName !== undefined
            ? (saved.displayName ?? null) !== baseline.savedDisplayName
            : (saved.displayName ?? baseline.name).trim() !== baseline.name.trim()) ||
          (saved.description ?? '').trim() !== baseline.description.trim() ||
          (saved.color ?? '').trim() !== baseline.color.trim() ||
          (baseline.prompt !== undefined &&
            (saved.prompt ?? '').trim() !== baseline.prompt.trim()) ||
          hostRosterSnapshot(saved.members) !== hostRosterSnapshot(baseline.members)
        )
          throw new HostTeamOperationError('saved-config-changed', 'not-dispatched');
        return saved;
      },
      (error: unknown) => {
        // Only failed discovery may retry. A captured source or mismatch never silently rebases.
        if (source === pending) source = undefined;
        throw error;
      }
    );
    source = pending;
    return pending;
  }
  // Handle eager hydration failure; a later explicit Save may retry only that failed read.
  void readSource().catch(() => undefined);
  let submitted:
    | { signature: string; request: ReplaceMembersRequest; values: EditTeamValues }
    | undefined;
  const isCurrent = () => options.isCurrent() && isContextScopedRequestEpochCurrent(epoch);
  const current = () => {
    if (!isCurrent()) throw new HostTeamOperationError('context-changed', 'unknown');
  };
  return {
    assertCurrent: current,
    // Matching live props permit retry; they do not confirm the pending write.
    matchesSubmittedSource(
      values: Pick<EditTeamValues, 'name' | 'description' | 'color'> & {
        members: readonly ResolvedTeamMember[];
      }
    ): boolean {
      if (!submitted || !isCurrent()) return false;
      return (
        values.name.trim() === submitted.values.name.trim() &&
        values.description.trim() === submitted.values.description.trim() &&
        values.color.trim() === submitted.values.color.trim() &&
        hostRosterSnapshot(values.members) === hostRosterSnapshot(submitted.values.members)
      );
    },
    async submit(values: EditTeamValues): Promise<void> {
      const captured = structuredClone(values);
      current();
      const saved = await readSource();
      current();
      const {
        teamName: _team,
        members: _members,
        savedSettingsFingerprint: _revision,
        command: _command,
        createdTeamReadiness: _readiness,
        ...settings
      } = saved;
      const payload = {
        members: captured.members,
        configuration: {
          expectedRevision: saved.savedSettingsFingerprint!,
          savedSettings: {
            ...settings,
            displayName: captured.name.trim(),
            description: captured.description.trim(),
            color: captured.color.trim(),
            ...(captured.prompt !== undefined ? { prompt: captured.prompt.trim() } : {}),
          },
        },
      };
      const signature = JSON.stringify(payload);
      if (submitted && submitted.signature !== signature)
        throw new HostTeamOperationError('save-unresolved', 'not-dispatched');
      if (!submitted) {
        const commandId = crypto.randomUUID();
        submitted = {
          signature,
          values: captured,
          request: { ...payload, command: { commandId, idempotencyKey: commandId } },
        };
      }
      current();
      try {
        await options.teams.replaceMembers(options.teamName, structuredClone(submitted.request));
      } catch (error) {
        if (error instanceof HostTeamOperationError && error.outcome !== 'unknown')
          submitted = undefined;
        throw error;
      }
      current();
    },
  };
}
