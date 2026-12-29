import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { isHostTeamSelectionKey } from '@features/agent-backend/contracts';
import { HostTeamOperationError } from '@features/agent-backend/renderer';
import { useGatewayMemberBindings } from '@features/gateway-provider/renderer';
import { useAppTranslation } from '@features/localization/renderer';
import { getNextSuggestedMemberName } from '@renderer/components/team/members/memberNameSets';
import {
  buildMembersFromDrafts,
  createMemberDraft,
  MembersEditorSection,
  validateMemberNameInline,
} from '@renderer/components/team/members/MembersEditorSection';
import { Button } from '@renderer/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@renderer/components/ui/dialog';
import { useOpenCodePassiveStatusPrefetch } from '@renderer/hooks/useOpenCodePassiveStatusPrefetch';
import { isGeminiUiFrozen } from '@renderer/utils/geminiUiFreeze';
import { Loader2 } from 'lucide-react';

import { describeHostTeamOperationError } from './hostTeamOperationErrorMessage';

import type { MemberDraft } from '@renderer/components/team/members/membersEditorTypes';
import type {
  EffortLevel,
  TeamFastMode,
  TeamMemberMcpPolicy,
  TeamProviderBackendId,
  TeamProviderId,
} from '@shared/types';

interface HostRefusal {
  code: string;
  outcome: string;
}

export interface AddMemberEntry {
  name: string;
  role?: string;
  workflow?: string;
  isolation?: 'worktree';
  providerId?: TeamProviderId;
  providerBackendId?: TeamProviderBackendId;
  model?: string;
  effort?: EffortLevel;
  fastMode?: TeamFastMode;
  mcpPolicy?: TeamMemberMcpPolicy;
}

interface AddMemberDialogProps {
  open: boolean;
  teamName: string;
  /** Shown instead of the internal name when the open copy is a project copy of a team. */
  displayName?: string;
  /** Human-readable team name for the dialog text; falls back to displayName, then teamName. */
  teamLabel?: string;
  existingNames: string[];
  onClose: () => void;
  /** Called with the list of new members to add. */
  onAdd: (
    members: AddMemberEntry[],
    onMemberAdded?: (name: string) => void | Promise<void>
  ) => void | Promise<void>;
  adding?: boolean;
  /** Project path for @file mentions in workflow field. */
  projectPath?: string | null;
  /** Existing team members with their colors — used so new drafts get the next available color */
  existingMembers?: readonly {
    name: string;
    color?: string;
    isolation?: 'worktree';
    removedAt?: number | string | null;
  }[];
}

const DIALOG_WIDTH = 'max-w-[52rem]';

function deriveExistingWorktreeDefault(
  existingMembers: AddMemberDialogProps['existingMembers']
): boolean {
  const activeTeammates =
    existingMembers?.filter(
      (member) => !member.removedAt && member.name.trim().toLowerCase() !== 'team-lead'
    ) ?? [];
  return (
    activeTeammates.length > 0 && activeTeammates.every((member) => member.isolation === 'worktree')
  );
}

function buildInitialDrafts(existingNames: string[], worktreeDefault = false): MemberDraft[] {
  const suggestedName = getNextSuggestedMemberName(existingNames);
  return [
    createMemberDraft({
      name: suggestedName,
      isolation: worktreeDefault ? 'worktree' : undefined,
    }),
  ];
}

export const AddMemberDialog = ({
  open,
  teamName,
  existingNames,
  onClose,
  onAdd,
  adding,
  projectPath,
  existingMembers,
  displayName,
  teamLabel,
}: AddMemberDialogProps): React.JSX.Element => {
  const { t } = useAppTranslation('team');
  useOpenCodePassiveStatusPrefetch({
    enabled: open && Boolean(projectPath?.trim()),
    projectPath,
  });
  const existingWorktreeDefault = deriveExistingWorktreeDefault(existingMembers);
  const [teammateWorktreeDefault, setTeammateWorktreeDefault] = useState(existingWorktreeDefault);
  const [members, setMembers] = useState<MemberDraft[]>(() =>
    buildInitialDrafts(existingNames, existingWorktreeDefault)
  );
  const [error, setError] = useState<string | null>(null);
  const [errorRefusal, setErrorRefusal] = useState<HostRefusal | null>(null);
  const showError = (message: string | null, refusal: HostRefusal | null = null): void => {
    setError(message);
    setErrorRefusal(refusal);
  };
  const [addedNames, setAddedNames] = useState<readonly string[]>([]);
  // Names of the in-flight submission: the refreshed roster may list them before Add resolves.
  const [submittedNames, setSubmittedNames] = useState<readonly string[]>([]);
  const gatewayBindings = useGatewayMemberBindings(
    open && (!displayName || isHostTeamSelectionKey(teamName)) ? teamName : undefined,
    { memberNames: members.map((member) => member.name), mode: 'addition' }
  );
  const wasOpenRef = useRef(open);

  const validateName = useCallback(
    (name: string): string | null => {
      const trimmed = name.trim().toLowerCase();
      if (!trimmed) return null;

      const inlineError = validateMemberNameInline(name);
      if (inlineError) return inlineError;

      if (trimmed === 'user' || trimmed === 'team-lead')
        return t('members.editor.nameReserved', { name: trimmed });

      // Check against existing team members
      if (
        !addedNames.includes(trimmed) &&
        !submittedNames.includes(trimmed) &&
        existingNames.some((n) => n.toLowerCase() === trimmed)
      )
        return existingMembers?.some(
          (member) => member.removedAt && member.name.trim().toLowerCase() === trimmed
        )
          ? t('members.editor.nameRemoved')
          : t('members.editor.nameTaken');

      // Check for duplicates within the draft list
      const draftOccurrences = members.filter(
        (m) => m.name.trim().toLowerCase() === trimmed
      ).length;
      if (draftOccurrences > 1) return t('members.editor.nameDuplicate');

      return null;
    },
    [existingNames, existingMembers, members, addedNames, submittedNames, t]
  );

  const hasValidMembers = useMemo(() => {
    const valid = members.filter((m) => {
      const name = m.name.trim();
      return name.length > 0 && !validateName(name);
    });
    return valid.length > 0;
  }, [members, validateName]);

  const handleSubmit = (): void => {
    if (gatewayBindings.pending) return;
    const built = buildMembersFromDrafts(members, { gatewayBindings });
    // Validate all entries
    const invalid = built.find((m) => validateName(m.name));
    if (invalid) {
      showError(validateName(invalid.name));
      return;
    }
    if (built.length === 0) {
      showError(t('memberDraft.addMembers.errorEmpty'));
      return;
    }
    showError(null);
    setSubmittedNames(built.map((m) => m.name.trim().toLowerCase()));
    void gatewayBindings
      .run(
        () =>
          onAdd(
            built.map((m) => ({
              name: m.name,
              role: m.role,
              workflow: m.workflow,
              isolation: m.isolation,
              providerId: m.providerId,
              providerBackendId: m.providerBackendId,
              model: m.model,
              effort: m.effort,
              fastMode: m.fastMode,
              mcpPolicy: m.mcpPolicy,
            })),
            async (name) => {
              const key = name.trim().toLowerCase();
              setAddedNames((current) => (current.includes(key) ? current : [...current, key]));
              await gatewayBindings.markSaved([name]);
            }
          ),
        []
      )
      .catch((error) => {
        setSubmittedNames([]);
        showError(
          describeHostTeamOperationError(t, error) ??
            (error instanceof Error ? error.message : String(error)),
          error instanceof HostTeamOperationError
            ? { code: error.code, outcome: error.outcome }
            : null
        );
      });
  };

  const handleOpenChange = (nextOpen: boolean): void => {
    if (!nextOpen) {
      setMembers(buildInitialDrafts(existingNames, teammateWorktreeDefault));
      setAddedNames([]);
      setSubmittedNames([]);
      showError(null);
      onClose();
    }
  };

  useEffect(() => {
    const wasOpen = wasOpenRef.current;
    if (open && !wasOpen) {
      setTeammateWorktreeDefault(existingWorktreeDefault);
      setMembers(buildInitialDrafts(existingNames, existingWorktreeDefault));
      setAddedNames([]);
      setSubmittedNames([]);
      showError(null);
    }
    wasOpenRef.current = open;
  }, [existingNames, existingWorktreeDefault, open]);

  const memberCount = members.filter((m) => m.name.trim() && !validateName(m.name)).length;

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className={DIALOG_WIDTH}>
        <DialogHeader>
          <DialogTitle>{t('memberDraft.addMembers.title')}</DialogTitle>
          <DialogDescription>
            {t('memberDraft.addMembers.description', {
              teamName: teamLabel ?? displayName ?? teamName,
            })}
          </DialogDescription>
        </DialogHeader>

        <div className="max-h-[60vh] overflow-y-auto py-2">
          {/* Host refusal behind the error text, read by automated checks. */}
          <div data-host-code={errorRefusal?.code} data-host-outcome={errorRefusal?.outcome}>
            <MembersEditorSection
              members={members}
              onChange={setMembers}
              teamName={teamName}
              gatewayBindings={gatewayBindings}
              fieldError={error ?? undefined}
              validateMemberName={validateName}
              showWorkflow
              showJsonEditor={false}
              draftKeyPrefix={`addMember:${teamName}`}
              projectPath={projectPath}
              existingMembers={existingMembers}
              showWorktreeIsolationControls
              teammateWorktreeDefault={teammateWorktreeDefault}
              onTeammateWorktreeDefaultChange={setTeammateWorktreeDefault}
              disableGeminiOption={isGeminiUiFrozen()}
            />
          </div>
        </div>

        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose} disabled={adding}>
            {t('dialogs.actions.cancel')}
          </Button>
          <Button
            type="button"
            data-testid="add-members-submit"
            disabled={adding || gatewayBindings.pending || !hasValidMembers}
            onClick={handleSubmit}
          >
            {adding ? <Loader2 className="mr-1.5 size-4 animate-spin" /> : null}
            {adding && submittedNames.length > 1
              ? t('memberDraft.addMembers.progress', {
                  current: Math.min(addedNames.length + 1, submittedNames.length),
                  count: submittedNames.length,
                })
              : memberCount > 1
                ? t('memberDraft.addMembers.submitMany', { count: memberCount })
                : t('memberDraft.addMembers.submitOne')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
