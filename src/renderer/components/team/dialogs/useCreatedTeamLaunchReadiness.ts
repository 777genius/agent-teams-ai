import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { useStore } from '@renderer/store';
import {
  captureCreatedTeamDraft,
  createdTeamSelectionSignature,
} from '@shared/utils/createdTeamReadiness';

import { currentCreatedTeamReadiness } from './createdTeamLaunchReadiness';
import { useHostProofRenewal } from './useHostProofRenewal';

import type { createProviderSubmissionFence } from './optionalProviderPreflight';
import type { ProviderPreparePlan } from './providerPreparePlans';
import type { ProvisioningProviderCheck } from './provisioningProviderChecks';
import type { TeamCreateRequest, TeamProvisioningPrepareContext } from '@shared/types/team';

/** Exact Create draft observation; reusable model caches never grant Create authority. */
export function useCreatedTeamLaunchReadiness(input: {
  open: boolean;
  request: TeamCreateRequest;
  connectionContextToken?: string;
  checks: readonly ProvisioningProviderCheck[];
  fence: ReturnType<typeof createProviderSubmissionFence>;
  /** The Host refuses a Create without its current proof, so none may be submitted before it. */
  hostSelected?: boolean;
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
  const [observedAt, setObservedAt] = useState(Date.now);
  const selectionSignature = createdTeamSelectionSignature(input.request);
  const draftScope = JSON.stringify([
    input.open,
    input.fence.preparationId,
    sourceContext,
    input.connectionContextToken,
    selectionSignature,
  ]);
  // The Host grants a proof only for its own bounded window and never renews a completed one for
  // the same preparation. A lapsed proof on an unchanged draft therefore starts a new preparation.
  const [proofExpiry, setProofExpiry] = useState(Infinity);
  const { count: renewal, renewIfExhausted } = useHostProofRenewal({
    active: input.open,
    expiresAt: proofExpiry,
    resetKey: draftScope,
  });
  const preparationScope = JSON.stringify([draftScope, renewal]);
  const preparation = useRef({ scope: '', id: '' });
  if (preparation.current.scope !== preparationScope)
    preparation.current = { scope: preparationScope, id: crypto.randomUUID() };
  const preparationId = preparation.current.id;
  const draftSignature = JSON.stringify([
    input.open,
    sourceContext,
    preparationId,
    selectionSignature,
  ]);
  const latest = useRef(draftSignature);
  latest.current = draftSignature;
  useEffect(() => {
    latest.current = draftSignature;
    return () => {
      latest.current = '';
    };
  }, [draftSignature]);
  const context = useMemo<TeamProvisioningPrepareContext>(
    () => ({
      kind: 'create',
      preparationId,
      ...(input.connectionContextToken
        ? { connectionContextToken: input.connectionContextToken }
        : {}),
      draft: captureCreatedTeamDraft(input.request),
    }),
    [preparationId, input.request, input.connectionContextToken]
  );
  const scope = { open: input.open, preparationId, selectionSignature, draftSignature };
  const observedHost = useRef({ sourceContext, required: false });
  if (observedHost.current.sourceContext !== sourceContext)
    observedHost.current = { sourceContext, required: false };
  if (
    input.checks.some(
      (check) => check.createdTeamDraftSignature === draftSignature && check.createdTeamReadiness
    )
  )
    observedHost.current.required = true;
  const expiry = Math.min(
    ...input.checks.map(
      (check) => currentCreatedTeamReadiness(scope, [check], observedAt)?.expiresAt ?? Infinity
    )
  );
  useEffect(() => setProofExpiry(expiry), [expiry]);
  useEffect(() => {
    if (!Number.isFinite(expiry)) return;
    const timer = setTimeout(
      () => setObservedAt(Date.now()),
      Math.min(2_147_483_647, Math.max(0, expiry - Date.now() + 1))
    );
    return () => clearTimeout(timer);
  }, [expiry, observedAt]);
  const qualifyPlan = useCallback(
    (plan: ProviderPreparePlan): ProviderPreparePlan => ({
      ...plan,
      requestSignature: JSON.stringify([plan.requestSignature, draftSignature]),
    }),
    [draftSignature]
  );
  const fence = input.fence;
  const runPreflight = useCallback(
    async (...args: Parameters<typeof fence.runPreflight>) => {
      const captured = draftSignature;
      const current = () => {
        if (latest.current !== captured) throw new Error('Create Team draft changed.');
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
        createdTeamReadiness: latest.current === captured ? result.createdTeamReadiness : undefined,
        createdTeamDraftSignature: captured,
      };
    },
    [draftSignature, fence]
  );
  return {
    context,
    draftSignature,
    qualifyPlan,
    runPreflight,
    renewIfExhausted,
    get readiness() {
      return latest.current === draftSignature
        ? currentCreatedTeamReadiness(scope, input.checks, Date.now())
        : undefined;
    },
    get blocksSubmission() {
      return (
        input.open &&
        (latest.current !== draftSignature ||
          ((observedHost.current.required || input.hostSelected === true) &&
            !currentCreatedTeamReadiness(scope, input.checks, Date.now())))
      );
    },
    permits(providerId: string, now: number): boolean {
      return (
        latest.current === draftSignature &&
        Boolean(
          currentCreatedTeamReadiness(
            scope,
            input.checks.filter((check) => check.providerId === providerId),
            now
          )
        )
      );
    },
  };
}
