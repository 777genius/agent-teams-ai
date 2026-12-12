import { useCallback, useEffect, useRef } from 'react';

import { isHostTeamSelectionKey } from '@features/agent-backend/contracts';
import { useRetainedLegacyLaunch } from '@features/agent-backend/renderer';
import { buildMemberSettingsRelaunchIntent } from '@features/team-provisioning/renderer';
import { useStore } from '@renderer/store';

import { isHostSavedRequest } from './launchDialogPrefill';

import type { LaunchTeamDialogProps } from './LaunchTeamDialog.types';
import type { TeamRelaunchContinuation } from './teamRelaunchFlow';
import type { TeamsAPI } from '@shared/types/api';
import type {
  ReplaceMembersRequest,
  TeamCreateRequest,
  TeamLaunchRequest,
} from '@shared/types/team';

type LaunchProps = Extract<LaunchTeamDialogProps, { mode: 'launch' | 'relaunch' }>;
type Metadata = Pick<ReplaceMembersRequest, 'command' | 'configuration'> & {
  relaunch?: TeamRelaunchContinuation;
};

/** Form-source metadata only. Team remains the sole configuration/receipt owner. */
export function useLaunchDialogRosterSubmission(
  teamName: string,
  open: boolean,
  preparationId: string
) {
  const retained = useRetainedLegacyLaunch();
  const source = useRef<TeamCreateRequest | null>(null);
  const submitted = useRef<{
    commandId: string;
    signature: string;
    intent: ReplaceMembersRequest['memberSettingsRelaunch'];
    relaunch?: TeamRelaunchContinuation;
    rosterSaved?: boolean;
    bindingsCommitted?: boolean;
  } | null>(null);
  useEffect(() => {
    if (!open || source.current?.teamName !== teamName) {
      source.current = null;
      submitted.current = null;
    }
  }, [teamName, open]);
  const captureSource = useCallback(
    (request: TeamCreateRequest | null) => {
      if (
        open &&
        request &&
        request.teamName === teamName &&
        isHostSavedRequest(request) &&
        !source.current
      )
        source.current = structuredClone(request);
    },
    [open, teamName]
  );

  async function submit(
    props: LaunchProps,
    request: TeamLaunchRequest,
    members: ReplaceMembersRequest['members'],
    configuredModel: string,
    replaceMembers: TeamsAPI['replaceMembers'],
    onMembersSaved?: (options?: { includeTeamLead?: boolean }) => void | Promise<void>
  ): Promise<void> {
    const intent = submitted.current
      ? submitted.current.intent
      : buildMemberSettingsRelaunchIntent(
          props.memberSettingsDraft,
          props.members,
          configuredModel || null,
          request.effort ?? null,
          members
        );
    if (props.rosterReadOnly) {
      if (retained) {
        await props.validateMemberSettings?.();
        const original = await retained.read();
        if (original.teamName !== teamName || original.projectContextMode !== 'per_project')
          throw new Error('Saved Team configuration unavailable. Close and reopen Launch.');
        await retained.replaceMembers(teamName, { members: original.members });
        await useStore.getState().launchTeam(request, retained.launch);
        return;
      }
      let launchRequest = request;
      let continuation: Metadata | undefined;
      if (isHostTeamSelectionKey(request.teamName)) {
        const captured = source.current;
        if (
          !captured ||
          captured.teamName !== request.teamName ||
          !captured.savedSettingsFingerprint
        )
          throw new Error('Saved team configuration unavailable. Close and reopen launch.');
        const commandId = submitted.current?.commandId ?? `launch:${preparationId}`;
        launchRequest = {
          ...request,
          savedSettingsFingerprint: captured.savedSettingsFingerprint,
          command: { commandId, idempotencyKey: commandId },
        };
        const signature = JSON.stringify({
          request: launchRequest,
          members,
          intent,
        });
        if (submitted.current && submitted.current.signature !== signature)
          throw new Error(
            'The previous launch intent changed. Close and reopen launch before submitting changes.'
          );
        const relaunch =
          props.mode === 'relaunch'
            ? (submitted.current?.relaunch ?? {
                originalRunId: props.runtimeRunId,
                stopConfirmed: false,
                replaceAttempted: false,
                replaceConfirmed: false,
              })
            : undefined;
        submitted.current = {
          ...submitted.current,
          commandId,
          signature,
          intent: structuredClone(intent),
          ...(relaunch ? { relaunch } : {}),
        };
        if (relaunch) continuation = { relaunch };
      }
      await props.validateMemberSettings?.();
      if (props.mode === 'relaunch')
        await props.onRelaunch(launchRequest, members, intent, continuation, onMembersSaved);
      else await props.onLaunch(launchRequest);
      await onMembersSaved?.();
      return;
    }
    if (retained) {
      await props.validateMemberSettings?.();
      await retained.replaceMembers(teamName, { members, memberSettingsRelaunch: intent });
      await onMembersSaved?.({ includeTeamLead: intent?.targetKind === 'lead' });
      await useStore.getState().launchTeam(request, retained.launch);
      await onMembersSaved?.();
      return;
    }
    let metadata: Metadata | undefined;
    // Selection qualification is checked independently of source availability.
    if (isHostTeamSelectionKey(request.teamName)) {
      const captured = source.current;
      if (!captured || captured.teamName !== request.teamName)
        throw new Error('Saved team configuration unavailable. Close and reopen launch.');
      const {
        teamName: _team,
        members: _members,
        savedSettingsFingerprint: _version,
        ...saved
      } = captured;
      const {
        teamName: _target,
        clearContext: _clear,
        command: _command,
        savedRosterCommandId: _sourceCommand,
        modelPreparation: _modelPreparation,
        ...choices
      } = request;
      // A renewed model preflight cannot replace an uncertain roster intent.
      const commandId = submitted.current?.commandId ?? `roster:${preparationId}`;
      metadata = {
        command: { commandId, idempotencyKey: commandId },
        configuration: {
          expectedRevision: captured.savedSettingsFingerprint!,
          savedSettings: {
            ...saved,
            ...choices,
            model: configuredModel || undefined,
            allowExperimentalLocalModels: request.allowExperimentalLocalModels ?? false,
          },
        },
      };
      const signature = JSON.stringify({ request, members, intent, metadata });
      if (submitted.current && submitted.current.signature !== signature)
        throw new Error(
          'The previous launch intent changed. Close and reopen launch before submitting changes.'
        );
      const relaunch =
        props.mode === 'relaunch'
          ? (submitted.current?.relaunch ?? {
              originalRunId: props.runtimeRunId,
              stopConfirmed: false,
              replaceAttempted: false,
              replaceConfirmed: false,
            })
          : undefined;
      submitted.current = {
        ...submitted.current,
        commandId,
        signature,
        intent: structuredClone(intent),
        ...(relaunch ? { relaunch } : {}),
      };
      if (relaunch) metadata.relaunch = relaunch;
    }
    const launchRequest: TeamLaunchRequest = metadata?.command
      ? {
          ...request,
          command: {
            commandId: `launch:${metadata.command.commandId}`,
            idempotencyKey: `launch:${metadata.command.commandId}`,
          },
          savedRosterCommandId: metadata.command.commandId,
          // A per-project launch proves its roster replaced exactly this edited revision.
          ...(metadata.configuration
            ? { savedSettingsFingerprint: metadata.configuration.expectedRevision }
            : {}),
        }
      : request;
    if (props.mode === 'relaunch') {
      if (metadata)
        await props.onRelaunch(launchRequest, members, intent, metadata, onMembersSaved);
      else if (onMembersSaved)
        await props.onRelaunch(request, members, intent, undefined, onMembersSaved);
      else await props.onRelaunch(request, members, intent);
    } else {
      const continuation = metadata?.command ? submitted.current : null;
      if (!continuation?.rosterSaved) {
        await props.validateMemberSettings?.();
        await replaceMembers(teamName, { members, memberSettingsRelaunch: intent, ...metadata });
        if (continuation) continuation.rosterSaved = true;
      }
      if (!continuation?.bindingsCommitted) {
        await onMembersSaved?.({
          includeTeamLead: !!metadata?.configuration || intent?.targetKind === 'lead',
        });
        if (continuation) continuation.bindingsCommitted = true;
      }
      await props.onLaunch(launchRequest);
    }
    await onMembersSaved?.();
  }
  return { captureSource, submit };
}
