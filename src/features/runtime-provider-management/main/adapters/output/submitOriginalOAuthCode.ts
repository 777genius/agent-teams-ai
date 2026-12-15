import {
  captureOAuthIntent,
  decodeOAuthSnapshot,
  failedOAuthControl,
  matchesOAuthRoute,
  sameOAuthIntent,
} from '../../infrastructure/FileProviderOAuthIntentStore';

import { managementValue } from './capturedManagementCatalog';

import type * as Dto from '../../../contracts';
import type {
  PendingOAuth,
  ProviderOAuthIntent,
  ProviderOAuthIntentStore,
} from '../../infrastructure/FileProviderOAuthIntentStore';
import type { CapturedProviderManagement } from '@features/agent-backend/main';

/** A live code completes its captured operation; cold restoration still verifies a durable original. */
export async function submitOriginalOAuthCode(
  input: Dto.RuntimeProviderManagementSubmitOAuthCodeInput,
  deps: {
    intents: ProviderOAuthIntentStore;
    restore(intent: ProviderOAuthIntent): Promise<CapturedProviderManagement>;
    pending: PendingOAuth | undefined;
    isOriginal(): boolean;
  }
): Promise<Dto.RuntimeProviderManagementOAuthControlResponse> {
  const { operationId, code } = input;
  try {
    if (typeof code !== 'string' || !code.trim() || code.length > 16384)
      return failedOAuthControl();
    const intent = captureOAuthIntent(await deps.intents.read(operationId));
    if (!intent || !deps.isOriginal()) return failedOAuthControl();
    const pending = deps.pending;
    if (pending && (!pending.startAttempted || !pending.target)) return failedOAuthControl();
    // A source-family restoration query is deliberately limited to completed OAuth.
    // The active operation already owns the exact live target required by this control.
    const target = pending?.target ?? (await deps.restore(intent));
    const profileId = target.profileId;
    const configRevision = target.configRevision;
    const assertCurrent = () => {
      if (
        !deps.isOriginal() ||
        !target.isCurrent() ||
        target.targetId !== intent.targetId ||
        target.profileId !== profileId ||
        target.configRevision !== configRevision
      )
        throw new Error('OAuth original unavailable');
      if (pending) {
        if (
          pending.cancelled ||
          pending.target !== target ||
          !pending.input ||
          !sameOAuthIntent(pending.candidate ?? null, intent) ||
          !matchesOAuthRoute(intent, target.targetId, pending.input, target.targetIdentity)
        )
          throw new Error('OAuth intent conflict');
        pending.assertContext?.();
      }
    };
    assertCurrent();
    if (!sameOAuthIntent(captureOAuthIntent(await deps.intents.read(operationId)), intent))
      return failedOAuthControl();
    assertCurrent();
    const snapshot = decodeOAuthSnapshot(
      managementValue(
        await target.request('oauth.complete', {
          operationId,
          commandId: `${operationId}:code`,
          code,
        })
      ),
      intent,
      target
    );
    return ['completing', 'completed'].includes(snapshot.phase)
      ? { ok: true }
      : failedOAuthControl();
  } catch {
    return failedOAuthControl();
  }
}
