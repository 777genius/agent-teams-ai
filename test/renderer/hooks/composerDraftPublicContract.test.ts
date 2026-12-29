import { describe, expectTypeOf, it } from 'vitest';

import type {
  AutonomousGoalControl,
  AutonomousGoalOptions,
  AutonomousGoalStatus,
} from '@features/agent-backend/contracts';
import type { UseComposerDraftResult } from '@renderer/hooks/useComposerDraft';
import type {
  ComposerAttemptRequest,
  ComposerBeginAttemptResult,
} from '@renderer/hooks/useComposerDraftAttempt';
import type {
  ComposerDraftAddress,
  ComposerDraftContent,
  ComposerEditorContext,
  ComposerPersistenceStatus,
  ComposerWorkingRecord,
  ComposerWorkingSummary,
  MessageRevisionContext,
  RestoreRecoveryResult,
} from '@renderer/types/composerDraft';
import type { InlineChip } from '@renderer/types/inlineChip';
import type { AgentActionMode, AttachmentPayload } from '@shared/types';
import type { ClipboardEvent, DragEvent } from 'react';

// Frozen public API before type consolidation; application code must not import this expectation.
interface PublishedComposerDraftResult {
  text: string;
  setText: (value: string) => void;
  chips: InlineChip[];
  addChip: (chip: InlineChip) => void;
  removeChip: (chipId: string) => void;
  attachments: AttachmentPayload[];
  attachmentError: string | null;
  canAddMore: boolean;
  addFiles: (files: FileList | File[]) => Promise<void>;
  removeAttachment: (id: string) => void;
  clearAttachments: () => void;
  clearAttachmentError: () => void;
  handlePaste: (event: ClipboardEvent) => void;
  handleDrop: (event: DragEvent) => void;
  autonomousGoal: AutonomousGoalOptions | undefined;
  setAutonomousGoal: (value: AutonomousGoalOptions | undefined) => void;
  actionMode: AgentActionMode;
  setActionMode: (mode: AgentActionMode) => void;
  editorContext: ComposerEditorContext;
  revisionContext: MessageRevisionContext | null;
  setRevision: (context: MessageRevisionContext, content: ComposerDraftContent) => boolean;
  clearRevision: () => void;
  isSaved: boolean;
  isLoaded: boolean;
  isRestoring: boolean;
  persistenceStatus: ComposerPersistenceStatus;
  readError: string | null;
  address: ComposerDraftAddress;
  addressKey: string;
  renderedAddressKey: string;
  workingRevision: string;
  localEditCounter: number;
  loadGeneration: number;
  canSubmit: boolean;
  snapshot: () => ComposerDraftContent;
  clearDraft: () => Promise<void>;
  flush: () => Promise<void>;
  beginAttempt: (
    attemptId: string,
    prepareRequest: ComposerAttemptRequest
  ) => Promise<ComposerBeginAttemptResult | null>;
  stashWorking: () => Promise<RestoreRecoveryResult>;
  restoreRecovery: (
    sourceContextId: string,
    sourceTeamName: string,
    id: string,
    options?: { readonly asNewMessage?: boolean }
  ) => Promise<RestoreRecoveryResult>;
  moveWorkingAsNew: (summary: ComposerWorkingSummary) => Promise<RestoreRecoveryResult>;
  adoptWorking: (
    working: ComposerWorkingRecord,
    expected?: {
      readonly addressKey: string;
      readonly loadGeneration: number;
      readonly localEditCounter: number;
    }
  ) => boolean;
}

interface PublishedGoalOptions {
  durationHours: number;
  maxAttempts: number;
}

interface PublishedGoalStatus {
  goalId: string;
  revision: number;
  disposition: 'active' | 'finalizing' | 'accepted' | 'stopped';
  startedAt: string;
  deadlineAt: string;
  attemptLimit: number;
  attemptsUsed: number;
  reason?: string;
  resultMessageId?: string;
  published?: boolean;
  canResume?: boolean;
  closed?: boolean;
}

interface PublishedGoalControl {
  goalId: string;
  expectedRevision: number;
  action: 'stop' | 'resume' | 'extend' | 'close';
  deadlineAt?: string;
  attemptLimit?: number;
}

describe('published Composer and Goal type contracts', () => {
  it('preserves all 42 Composer fields in both assignment directions', () => {
    expectTypeOf<UseComposerDraftResult>().toExtend<PublishedComposerDraftResult>();
    expectTypeOf<PublishedComposerDraftResult>().toExtend<UseComposerDraftResult>();
    expectTypeOf<keyof UseComposerDraftResult>().toEqualTypeOf<
      keyof PublishedComposerDraftResult
    >();
  });

  it('preserves the published Goal options shape', () => {
    expectTypeOf<AutonomousGoalOptions>().toExtend<PublishedGoalOptions>();
    expectTypeOf<PublishedGoalOptions>().toExtend<AutonomousGoalOptions>();
    expectTypeOf<keyof AutonomousGoalOptions>().toEqualTypeOf<keyof PublishedGoalOptions>();
  });

  it('preserves the published Goal status shape', () => {
    expectTypeOf<AutonomousGoalStatus>().toExtend<PublishedGoalStatus>();
    expectTypeOf<PublishedGoalStatus>().toExtend<AutonomousGoalStatus>();
    expectTypeOf<keyof AutonomousGoalStatus>().toEqualTypeOf<keyof PublishedGoalStatus>();
  });

  it('keeps command identity outside the published Goal control body', () => {
    expectTypeOf<AutonomousGoalControl>().toExtend<PublishedGoalControl>();
    expectTypeOf<PublishedGoalControl>().toExtend<AutonomousGoalControl>();
    expectTypeOf<keyof AutonomousGoalControl>().toEqualTypeOf<keyof PublishedGoalControl>();
    expectTypeOf<Extract<'commandId', keyof AutonomousGoalControl>>().toBeNever();
  });
});
