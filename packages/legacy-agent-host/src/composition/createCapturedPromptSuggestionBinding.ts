import { randomUUID } from 'node:crypto';
import { digest } from '../team/identity.js';
import { normalizeBinding } from '../runtime/identity.js';

import type { RuntimeOwner } from '../runtime/RuntimeOwner.js';
import type { HostServerOptions } from '../index.js';
import type { MemberEntry } from './MemberEntry.js';

export const PROMPT_SUGGESTION_PROVIDERS = ['claude', 'codex'] as const;
export type PromptSuggestionProvider = (typeof PROMPT_SUGGESTION_PROVIDERS)[number];

/** Startup preference from Main: a comma separated subset of the providers, or empty for none. */
export function parsePromptSuggestionProviders(value: string): PromptSuggestionProvider[] {
  const names = value === '' ? [] : value.split(',');
  const providers = names.filter((name): name is PromptSuggestionProvider =>
    (PROMPT_SUGGESTION_PROVIDERS as readonly string[]).includes(name)
  );
  if (providers.length !== names.length || new Set(providers).size !== providers.length)
    throw new Error('Invalid native suggestion providers');
  return providers;
}

/** Structural consumer port. The concrete native provider owns SDK/JSON-RPC types. */
export interface CapturedPromptSuggestion {
  readonly provider: 'claude' | 'codex';
  readonly sessionRef: string;
  readonly inputId: string;
  readonly operationRef: string;
  readonly nativeSessionRef: string;
  readonly nativeTurnRef?: string;
  readonly text: string;
}

export interface CapturedPromptSuggestionNotice {
  readonly provider: 'claude' | 'codex';
  readonly teamId: string;
  readonly runId: string;
  readonly memberId: string;
  readonly memberName: string;
  readonly generation: string;
  readonly suggestionId: string;
  readonly messageId: string;
  readonly operationRef: string;
  readonly inputId: string;
  /** Native Codex turn, or the original Host operation for Claude's SDK push event. */
  readonly completedTurnRef: string;
  readonly text: string;
}

// Never let an untrusted provider observation manufacture a native Codex turn
// from a Host operation ID. This boundary is deliberately stricter than TS types.
const invalidSuggestionControl = /[\u0000-\u001f\u007f]/u;
function boundedNativeReference(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length > 0 &&
    value.length <= 256 &&
    !invalidSuggestionControl.test(value)
  );
}
function validProviderCandidate(candidate: CapturedPromptSuggestion): boolean {
  return (
    boundedNativeReference(candidate.sessionRef) &&
    boundedNativeReference(candidate.inputId) &&
    boundedNativeReference(candidate.operationRef) &&
    boundedNativeReference(candidate.nativeSessionRef) &&
    (candidate.nativeTurnRef === undefined
      ? candidate.provider === 'claude'
      : boundedNativeReference(candidate.nativeTurnRef)) &&
    typeof candidate.text === 'string' &&
    candidate.text.trim().length > 0 &&
    !invalidSuggestionControl.test(candidate.text) &&
    Buffer.byteLength(candidate.text, 'utf8') <= 512
  );
}

/**
 * One member-owned, volatile projection. The Team proves original human DM
 * provenance, Runtime proves its terminal, provider proves native turn.
 * No new queue, authorization owner or Session SPI method.
 */
export function createCapturedPromptSuggestionBinding(input: {
  readonly entry: MemberEntry;
  readonly isCurrent: () => boolean;
  readonly readRuntime: RuntimeOwner['readCapturedSession'];
  readonly publish: (notice: CapturedPromptSuggestionNotice) => void;
}) {
  const { entry } = input;
  const binding = Object.freeze(normalizeBinding(entry.binding));
  const identity = digest(binding);
  // Native SDK output can arrive before Runtime has persisted its terminal.
  // Retain only one volatile candidate and retry on the existing event-drain callback.
  let pending: CapturedPromptSuggestion | undefined;
  let lastPublishedOperation: string | undefined;
  const current = () => input.isCurrent() && digest(normalizeBinding(entry.binding)) === identity;

  function locate(original: Readonly<{ inputId: string; operationRef: string }>) {
    if (!current()) return null;
    const snapshot = input.readRuntime(binding);
    const record = snapshot.record;
    if (
      !snapshot.attached ||
      !record ||
      !record.nativeReady ||
      record.sealed ||
      record.phase !== 'allocated' ||
      record.sessionRef !== entry.profile.sessionId ||
      digest(normalizeBinding(record.binding)) !== identity
    )
      return null;
    const selected = record.inputs.find(
      (row) => row.intent.inputId === original.inputId && row.operationRef === original.operationRef
    );
    if (!selected || !['claimed', 'consumed', 'terminal'].includes(selected.phase)) return null;
    if (!entry.team.owner.isOriginalHumanDirectDelivery(selected.intent)) return null;
    return { record, selected };
  }

  function publishCandidate(candidate: CapturedPromptSuggestion): void {
    if (
      !validProviderCandidate(candidate) ||
      candidate.sessionRef !== entry.profile.sessionId ||
      candidate.provider !== entry.profile.provider ||
      lastPublishedOperation === candidate.operationRef
    )
      return;
    const found = locate(candidate);
    if (!found) return;
    const index = found.record.inputs.indexOf(found.selected);
    if (
      found.record.inputs
        .slice(index + 1)
        .some((row) => !['admitted', 'cancelled', 'rejected', 'not-sent'].includes(row.phase))
    )
      return;
    // Provider result is known, but Runtime's result feed may not be settled yet.
    if (found.selected.phase === 'claimed' || found.selected.phase === 'consumed') {
      pending = Object.freeze({ ...candidate });
      return;
    }
    if (found.selected.phase !== 'terminal' || found.selected.terminal !== 'succeeded') return;
    if (!current()) return;
    const member = entry.team.definition.members.find((row) => row.memberId === binding.memberId);
    if (!member) return;
    input.publish(
      Object.freeze({
        provider: candidate.provider,
        teamId: binding.teamId,
        runId: binding.runId,
        memberId: binding.memberId,
        memberName: member.name,
        generation: binding.generation,
        suggestionId: randomUUID(),
        messageId: found.selected.intent.messageId,
        operationRef: candidate.operationRef,
        inputId: candidate.inputId,
        completedTurnRef: candidate.nativeTurnRef ?? candidate.operationRef,
        text: candidate.text,
      })
    );
    lastPublishedOperation = candidate.operationRef;
    pending = undefined;
  }

  return Object.freeze({
    eligible(original: Readonly<{ inputId: string; operationRef: string }>): boolean {
      try {
        return locate(original) !== null;
      } catch {
        return false;
      }
    },
    offer(candidate: CapturedPromptSuggestion): void {
      try {
        publishCandidate(candidate);
      } catch {
        pending = undefined; /* Auxiliary output must never change a native terminal. */
      }
    },
    /** One existing provider event-drain callback, never a new timer/poll. */
    flushPending(): void {
      const candidate = pending;
      if (!candidate) return;
      pending = undefined;
      try {
        publishCandidate(candidate);
      } catch {
        pending = undefined;
      }
    },
  });
}

/** Only the original process transport receives Main's captured startup preferences. */
export function captureTeamHostStartupOptions(
  streams: Pick<HostServerOptions, 'input' | 'output'>,
  env: NodeJS.ProcessEnv = process.env
) {
  if (streams.input !== process.stdin || streams.output !== process.stdout) return undefined;
  const providers = env.AGENT_TEAMS_NATIVE_NEXT_PROMPT_PROVIDERS;
  const directory = env.AGENT_TEAMS_REVIEW_FLOW_DEFAULTS_DIRECTORY;
  return {
    ...(providers === undefined
      ? {}
      : { promptSuggestionProviders: parsePromptSuggestionProviders(providers) }),
    ...(directory ? { reviewFlowDefaultsDirectory: directory } : {}),
  };
}
