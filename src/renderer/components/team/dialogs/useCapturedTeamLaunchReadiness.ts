import { useCallback, useEffect, useRef, useState } from 'react';

import { isHostTeamSelectionKey } from '@features/agent-backend/contracts';
import { useStore } from '@renderer/store';
import { capturedTeamSelectionSignature } from '@shared/utils/capturedTeamReadiness';

import { hasCapturedTeamLaunchReadiness } from './capturedTeamLaunchReadiness';
import { useHostProofRenewal } from './useHostProofRenewal';

import type { createProviderSubmissionFence } from './optionalProviderPreflight';
import type { ProviderPreparePlan } from './providerPreparePlans';
import type { ProvisioningProviderCheck } from './provisioningProviderChecks';
import type {
  CapturedTeamModelPreparation,
  TeamLaunchRequest,
  TeamProvisioningModelCheckRequest,
} from '@shared/types';

/** Owns only the current dialog observation, never a model cache or provider auth status. */
export function useCapturedTeamLaunchReadiness(input: {
  sourceRevision?: string;
  open: boolean;
  teamName: string;
  preparationId: string;
  cwd: string;
  selectedModelChecks: readonly TeamProvisioningModelCheckRequest[];
  limitContext: boolean;
  draft: unknown;
  checks: readonly ProvisioningProviderCheck[];
  fence: ReturnType<typeof createProviderSubmissionFence>;
}) {
  const sourceContext = useStore((state) =>
    JSON.stringify([
      state.activeContextId,
      state.targetContextId,
      state.isContextSwitching,
      state.connectionMode,
      state.connectedHost,
      state.appConfig?.general?.claudeRootPath,
    ])
  );
  const sourceRevision = input.sourceRevision;
  // The render snapshot only schedules refreshes; submission still reads the actual clock.
  const [observedAt, setObservedAt] = useState(() => Date.now());
  const selectionSignature = capturedTeamSelectionSignature(input);
  const capturedTeam = isHostTeamSelectionKey(input.teamName);
  const preparationScope = capturedTeam
    ? JSON.stringify([
        input.open,
        input.teamName,
        input.preparationId,
        sourceContext,
        sourceRevision,
        selectionSignature,
      ])
    : '';
  const draftScope = capturedTeam ? JSON.stringify([preparationScope, input.draft]) : '';
  // Returning to the same values does not revive a previously retired observation.
  const observation = useRef({ scope: draftScope, generation: 0 });
  if (observation.current.scope !== draftScope)
    observation.current = { scope: draftScope, generation: observation.current.generation + 1 };
  const draftSignature = capturedTeam
    ? JSON.stringify([draftScope, observation.current.generation])
    : '';
  const scope = { ...input, selectionSignature, draftSignature };
  const latest = useRef(draftSignature);
  latest.current = draftSignature;
  useEffect(() => {
    latest.current = draftSignature;
    return () => {
      latest.current = '';
    };
  }, [draftSignature]);
  const expiry = Math.min(
    ...input.checks.flatMap((check) =>
      check.capturedTeamDraftSignature === draftSignature &&
      check.capturedTeamReadiness &&
      check.capturedTeamReadiness.expiresAt > observedAt
        ? [check.capturedTeamReadiness.expiresAt]
        : []
    )
  );
  useEffect(() => {
    if (!Number.isFinite(expiry)) return;
    const timer = setTimeout(
      () => setObservedAt(Date.now()),
      Math.max(0, Math.min(2_147_483_647, expiry - Date.now() + 1))
    );
    return () => clearTimeout(timer);
  }, [expiry, observedAt]);
  const { count: renewal, renewIfExhausted } = useHostProofRenewal({
    active: Boolean(draftSignature) && input.open,
    expiresAt: expiry,
    resetKey: draftSignature,
  });
  // The Host keeps one check per preparation and never renews a completed one for the same ID
  // (it answers "previous check expired"), so a renewal is a new explicit preparation.
  const renewed = useRef({ key: '', id: '' });
  const renewalKey = JSON.stringify([input.preparationId, draftSignature, renewal]);
  if (renewal > 0 && renewed.current.key !== renewalKey)
    renewed.current = { key: renewalKey, id: crypto.randomUUID() };
  const preparationId = renewal > 0 ? renewed.current.id : input.preparationId;
  const qualifyPlan = useCallback(
    (plan: ProviderPreparePlan): ProviderPreparePlan =>
      draftSignature
        ? {
            ...plan,
            requestSignature: JSON.stringify([plan.requestSignature, draftSignature, renewal]),
          }
        : plan,
    [draftSignature, renewal]
  );
  const fence = input.fence;
  const runPreflight = useCallback(
    async (...args: Parameters<typeof fence.runPreflight>) => {
      const captured = draftSignature;
      const current = () => {
        if (captured && latest.current !== captured)
          throw new Error('Captured Team draft changed.');
      };
      current();
      const [identity, request] = args;
      const result = await fence.runPreflight(identity, {
        ...request,
        prepareProvisioning: async (...values) => {
          current();
          const result = await request.prepareProvisioning(...values);
          current();
          return result;
        },
      });
      return {
        ...result,
        capturedTeamReadiness:
          latest.current === captured ? result.capturedTeamReadiness : undefined,
        capturedTeamDraftSignature: captured,
      };
    },
    [draftSignature, fence]
  );
  const permits = (providerId: string, now: number): boolean =>
    latest.current === draftSignature &&
    Boolean(sourceRevision) &&
    hasCapturedTeamLaunchReadiness(
      {
        ...scope,
        preparationId,
        selectionSignature: capturedTeamSelectionSignature({
          cwd: input.cwd,
          limitContext: input.limitContext,
          selectedModelChecks: input.selectedModelChecks.filter(
            (check) => check.providerId === providerId
          ),
        }),
      },
      input.checks,
      providerId,
      now
    );
  return {
    // Prompt edits retire readiness, but must not cancel an unchanged active model check.
    queueKey: preparationScope,
    preparationId,
    draftSignature,
    qualifyPlan,
    runPreflight,
    renewIfExhausted,
    /** A Host proof of the OpenCode model check is mandatory: the check cannot be skipped. */
    allowsSkip: (skippable: boolean) =>
      skippable &&
      !(capturedTeam && input.selectedModelChecks.some((check) => check.providerId === 'opencode')),
    permits,
    captureForSubmit(request: TeamLaunchRequest): TeamLaunchRequest {
      if (
        !capturedTeam ||
        !input.selectedModelChecks.some((check) => check.providerId === 'opencode')
      )
        return request;
      const now = Date.now();
      if (
        latest.current !== draftSignature ||
        request.teamName !== input.teamName ||
        !permits('opencode', now)
      )
        throw new Error(
          'The selected model check changed. Check the current selection before launching.'
        );
      const selections: CapturedTeamModelPreparation['selections'] = [];
      const seen = new Set<string>();
      for (const check of input.checks) {
        if (!permits(check.providerId, now)) continue;
        const original = check.capturedTeamReadiness?.selections;
        if (!original?.length) {
          if (check.providerId === 'opencode')
            throw new Error('Check the selected model again before launching.');
          continue;
        }
        for (const selection of original) {
          const key = JSON.stringify(selection);
          if (!seen.has(key)) {
            seen.add(key);
            selections.push(structuredClone(selection));
          }
        }
      }
      if (!selections.length || selections.length > 256)
        throw new Error('The original model check selections are unavailable.');
      return { ...request, modelPreparation: { preparationId, selections } };
    },
  };
}
