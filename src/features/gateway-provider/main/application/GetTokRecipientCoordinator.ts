import { randomUUID } from 'node:crypto';

import { normalizeGatewayBaseUrl } from '../../core/domain';

import type { GetTokRecipientRequest } from '../../contracts';
import type { GatewayProviderFeatureFacade } from '../composition/createGatewayProviderFeature';
import type {
  GetTokRecipientOperation,
  JsonGetTokConnectionStore,
} from '../infrastructure/JsonGetTokConnectionStore';
import type { GetTokConnectionController } from './GetTokConnectionController';
import type { createNativeClient, NativeRecipientResult } from '@get-tok/native-client';

interface Dependencies {
  resource: string;
  client: ReturnType<typeof createNativeClient>;
  store: JsonGetTokConnectionStore;
  connection: GetTokConnectionController;
  gateway: GatewayProviderFeatureFacade;
  canRetireSource(ref: string): Promise<boolean>;
  /** Shared lock covering the complete allocate/bind and retirement lifecycle across Desktop owners. */
  withLifecycleLock<T>(work: () => Promise<T>): Promise<T>;
}
function sameRequest(left: GetTokRecipientRequest, right: GetTokRecipientRequest) {
  return (
    left.teamName === right.teamName &&
    left.memberName === right.memberName &&
    left.modelId === right.modelId &&
    left.groupId === right.groupId &&
    left.subscriptionId === right.subscriptionId &&
    left.runtimeId === right.runtimeId
  );
}

/** Verify both foreground and lost-response replay before retaining remote authority. */
function verifiedRecipientEndpoint(
  result: NativeRecipientResult,
  operation: GetTokRecipientOperation,
  resource: string
): string {
  const endpoint = normalizeGatewayBaseUrl({ baseUrl: result.endpoint });
  const { request } = operation;
  if (
    result.bindingId !== operation.bindingId ||
    result.modelId !== request.modelId ||
    result.runtimeId !== request.runtimeId ||
    result.groupId !== request.groupId ||
    result.subscriptionId !== request.subscriptionId ||
    new URL(endpoint).origin !== resource
  )
    throw new Error('GetTok returned an incompatible participant binding.');
  return endpoint;
}

/** Reuses gateway ownership; the durable record is an operation receipt, never another allowance. */
export class GetTokRecipientCoordinator {
  private queue: Promise<unknown> = Promise.resolve();
  constructor(private readonly deps: Dependencies) {}
  private serialize<T>(work: () => Promise<T>) {
    const result = this.queue.then(() => this.deps.withLifecycleLock(work));
    this.queue = result.catch(() => undefined);
    return result;
  }

  ensure(request: GetTokRecipientRequest, draftOwner?: string, assertCurrent?: () => void) {
    return this.serialize(async () => {
      assertCurrent?.();
      const { grantId, token, generation } = await this.deps.connection.current();
      assertCurrent?.();
      const local = await this.deps.store.read();
      const bindings = await this.deps.gateway.listGatewayBindings(request.teamName);
      assertCurrent?.();
      const currentReceipt = bindings.find((item) => item.memberName === request.memberName);
      const currentBinding = currentReceipt?.managed;
      const candidates = Object.values(local.recipients).filter(
        (item) =>
          item.grantId === grantId &&
          item.request.teamName === request.teamName &&
          item.request.memberName === request.memberName
      );
      const prior =
        candidates.find((item) => item.phase === 'pending') ??
        candidates.find(
          (item) => item.bindingId === currentBinding?.bindingId && item.phase === 'bound'
        );
      if (
        candidates.some((item) => item.phase === 'revoking') ||
        (prior?.phase === 'pending' && !sameRequest(prior.request, request))
      )
        throw new Error(
          'Finish the pending GetTok participant operation before changing its model.'
        );
      if (!prior || !sameRequest(prior.request, request) || prior.phase === 'revoked') {
        const catalog = await this.deps.client.models(token.accessToken);
        assertCurrent?.();
        if (
          !catalog.models.some(
            (item) =>
              item.id === request.modelId &&
              item.groupId === request.groupId &&
              item.subscriptionId === request.subscriptionId &&
              item.runtimeId === request.runtimeId &&
              item.runtimeId === 'opencode' &&
              item.protocol === 'openai-chat' &&
              item.available
          )
        )
          throw new Error('This GetTok model is not available for the selected runtime.');
      }
      const admitted = await this.deps.connection.withCurrentGrant(
        grantId,
        token.connection.accountId,
        generation,
        async () => {
          const operation = await this.deps.store.mutate((stored) => {
            assertCurrent?.();
            const active = stored.connections[grantId];
            if (
              stored.currentGrantId !== grantId ||
              !active ||
              active.accountId !== token.connection.accountId ||
              active.revoked ||
              active.revocationPending
            )
              throw new Error('GetTok account changed during setup.');
            if (prior && sameRequest(prior.request, request) && prior.phase !== 'revoked')
              return structuredClone(prior);
            const next: GetTokRecipientOperation = {
              bindingId: randomUUID(),
              operationId: randomUUID(),
              expectedRevision: 0,
              grantId,
              accountId: token.connection.accountId,
              request: structuredClone(request),
              phase: 'pending',
              dispatchState: 'not_dispatched',
            };
            stored.recipients[next.bindingId] = next;
            return next;
          });
          assertCurrent?.();
          // Only this invocation may roll back a first transition. An existing
          // may_have_dispatched receipt represents a remote cleanup obligation.
          let firstDispatchTransition = false;
          try {
            // Persist the first dispatch boundary with the final synchronous owner check.
            // Retries reuse the same idempotency receipt after an uncertain dispatch or
            // an already-bound operation; they must not create a new remote allocation.
            await this.deps.store.mutate(
              (stored) => {
                const current = stored.recipients[operation.bindingId];
                if (
                  !current ||
                  current.bindingId !== operation.bindingId ||
                  current.operationId !== operation.operationId ||
                  current.grantId !== grantId ||
                  current.accountId !== token.connection.accountId ||
                  current.expectedRevision !== operation.expectedRevision ||
                  !sameRequest(current.request, operation.request) ||
                  current.phase === 'revoked' ||
                  current.phase === 'revoking'
                )
                  throw new Error('GetTok setup receipt changed before replay.');
                if (current.phase === 'pending' && current.dispatchState === 'not_dispatched') {
                  if (current.revision !== undefined)
                    throw new Error('GetTok setup receipt changed before dispatch.');
                  current.dispatchState = 'may_have_dispatched';
                  firstDispatchTransition = true;
                  return;
                }
                if (
                  (current.phase === 'pending' && current.dispatchState !== 'not_dispatched') ||
                  (current.phase === 'bound' &&
                    current.revision !== undefined &&
                    current.dispatchState !== 'not_dispatched')
                )
                  return;
                throw new Error('GetTok setup receipt changed before replay.');
              },
              { assertCurrent }
            );
            // A rename can publish the intent before directory sync completes.
            // Revalidate the owner after publication and before any network call.
            assertCurrent?.();
          } catch (error) {
            // A rejected marker write may have published its receipt. Only this
            // invocation's first transition can safely return to not_dispatched.
            if (firstDispatchTransition)
              await this.deps.store.mutate((stored) => {
                const current = stored.recipients[operation.bindingId];
                if (
                  current?.operationId === operation.operationId &&
                  current.phase === 'pending' &&
                  current.revision === undefined &&
                  current.dispatchState === 'may_have_dispatched'
                )
                  current.dispatchState = 'not_dispatched';
              });
            throw error;
          }
          // No await occurs between the post-publication owner check and dispatch.
          const response = this.deps.client.ensureRecipient(
            token.accessToken,
            operation.bindingId,
            {
              operationId: operation.operationId,
              expectedRevision: operation.expectedRevision,
              subscriptionId: request.subscriptionId,
              groupId: request.groupId,
              modelId: request.modelId,
              runtimeId: request.runtimeId,
            }
          );
          // Observe transport rejection immediately, even while the grant lock unwinds.
          void response.catch(() => undefined);
          return { operation, response };
        }
      );
      const { operation, response } = admitted;
      const key = operation.bindingId;
      const result = await response;
      // Reject a foreign response before recording any revision used by retirement.
      // A compatible remote commit must still be retained if Main loses its context.
      const endpoint = verifiedRecipientEndpoint(result, operation, this.deps.resource);
      await this.deps.store.mutate((stored) => {
        const pending = stored.recipients[key];
        if (
          !pending ||
          pending.operationId !== operation.operationId ||
          pending.phase === 'revoked'
        )
          throw new Error('GetTok setup receipt changed.');
        pending.keyId = result.keyId;
        pending.revision = result.revision;
      });
      assertCurrent?.();
      await this.deps.connection.assertCurrent(grantId, generation);
      assertCurrent?.();
      const profiles = await this.deps.gateway.listGatewayProfiles();
      assertCurrent?.();
      const profile =
        profiles.find((item) => item.displayName === 'GetTok' && item.baseUrl === endpoint) ??
        (await this.deps.gateway.saveGatewayProfile({ displayName: 'GetTok', baseUrl: endpoint }));
      assertCurrent?.();
      const assertBindingCurrent = () => {
        assertCurrent?.();
        this.deps.connection.assertGeneration(token.connection.accountId, generation);
      };
      const binding = await this.deps.connection.withCurrentGrant(
        grantId,
        token.connection.accountId,
        generation,
        () =>
          this.deps.gateway.bindManagedGetTokMember(
            {
              teamName: request.teamName,
              memberName: request.memberName,
              profileId: profile.id,
              apiKey: result.credential,
            },
            {
              kind: 'gettok',
              accountId: token.connection.accountId,
              grantId,
              bindingId: result.bindingId,
              keyId: result.keyId,
              revision: result.revision,
              runtimeId: request.runtimeId,
              modelId: result.modelId,
            },
            draftOwner,
            currentReceipt
              ? { gatewayUsageRef: currentReceipt.gatewayUsageRef, boundAt: currentReceipt.boundAt }
              : null,
            assertBindingCurrent,
            endpoint
          )
      );
      await this.deps.connection.assertCurrent(grantId, generation);
      await this.deps.store.mutate((stored) => {
        const current = stored.recipients[key];
        if (
          !current ||
          current.operationId !== operation.operationId ||
          current.phase === 'revoked'
        )
          throw new Error('GetTok setup receipt changed.');
        Object.assign(current, {
          phase: 'bound',
          revision: result.revision,
          keyId: result.keyId,
          gatewayUsageRef: binding.gatewayUsageRef,
        });
      });
      // Keep the committed receipt for recovery, but never acknowledge setup
      // after the account or original caller has withdrawn its authority.
      await this.deps.connection.assertCurrent(grantId, generation);
      assertCurrent?.();
      return binding;
    });
  }

  retireUnused() {
    return this.serialize(async () => {
      const local = await this.deps.store.read();
      const bindings = await this.deps.gateway.listGatewayBindings();
      const sources = await this.deps.gateway.listGatewayUsageSources();
      const failures: unknown[] = [];
      for (const [key, operation] of Object.entries(local.recipients)) {
        if (operation.phase === 'revoked') continue;
        try {
          const ownedBinding = bindings.find(
            (item) => item.managed?.bindingId === operation.bindingId
          );
          if (ownedBinding) {
            if (operation.phase === 'pending')
              await this.deps.store.mutate((stored) => {
                const current = stored.recipients[key];
                if (current?.operationId !== operation.operationId || current.phase !== 'pending')
                  return;
                Object.assign(current, {
                  phase: 'bound',
                  gatewayUsageRef: ownedBinding.gatewayUsageRef,
                  revision: ownedBinding.managed!.revision,
                  keyId: ownedBinding.managed!.keyId,
                });
              });
            continue;
          }
          const source = sources.find((item) => item.managed?.bindingId === operation.bindingId);
          const ref = operation.gatewayUsageRef ?? source?.gatewayUsageRef;
          if (ref && !(await this.deps.canRetireSource(ref))) continue;
          if (
            operation.phase === 'pending' &&
            operation.revision === undefined &&
            operation.dispatchState === 'not_dispatched'
          ) {
            // This operation was durably admitted but never crossed the network
            // dispatch boundary. Retire only its local receipt; never allocate remotely.
            await this.deps.store.mutate(
              (stored) => {
                const current = stored.recipients[key];
                if (
                  current?.operationId === operation.operationId &&
                  current.phase === 'pending' &&
                  current.revision === undefined &&
                  current.dispatchState === 'not_dispatched'
                )
                  delete stored.recipients[key];
              },
              { terminal: true }
            );
            continue;
          }
          const needsReplay =
            operation.phase === 'pending' &&
            operation.revision === undefined &&
            operation.dispatchState !== 'not_dispatched';
          const admission = needsReplay ? await this.deps.connection.current() : undefined;
          if (admission && admission.grantId !== operation.grantId)
            throw new Error('GetTok account changed during setup.');
          const token = admission?.token ?? (await this.deps.connection.token(operation.grantId));
          if (admission) {
            // A lost response may mean the original allocation never reached GetTok.
            // Order its replay against withdrawal just like the original dispatch.
            const { response } = await this.deps.connection.withCurrentGrant(
              operation.grantId,
              operation.accountId,
              admission.generation,
              async () => {
                const response = this.deps.client.ensureRecipient(
                  token.accessToken,
                  operation.bindingId,
                  {
                    operationId: operation.operationId,
                    expectedRevision: operation.expectedRevision,
                    subscriptionId: operation.request.subscriptionId,
                    groupId: operation.request.groupId,
                    modelId: operation.request.modelId,
                    runtimeId: operation.request.runtimeId,
                  }
                );
                void response.catch(() => undefined);
                return { response };
              }
            );
            const result = await response;
            verifiedRecipientEndpoint(result, operation, this.deps.resource);
            const recovered = await this.deps.store.mutate(
              (stored) => {
                const current = stored.recipients[key];
                if (current?.operationId !== operation.operationId || current.phase !== 'pending')
                  return false;
                current.revision = result.revision;
                current.keyId = result.keyId;
                return true;
              },
              { terminal: true }
            );
            if (!recovered) continue;
          }
          const pending = await this.deps.store.mutate(
            (stored) => {
              const current = stored.recipients[key];
              // Disconnect can complete while token acquisition or create recovery is in flight.
              if (current?.operationId !== operation.operationId || current.phase === 'revoked')
                return null;
              if (current.phase !== 'revoking') {
                if (!current.revision) throw new Error('GetTok cleanup revision is unknown.');
                current.phase = 'revoking';
                current.operationId = randomUUID();
                current.expectedRevision = current.revision;
              }
              return structuredClone(current);
            },
            { terminal: true }
          );
          if (!pending) continue;
          await this.deps.client.revokeRecipient(token.accessToken, pending.bindingId, {
            operationId: pending.operationId,
            expectedRevision: pending.expectedRevision,
          });
          await this.deps.store.mutate(
            (stored) => {
              const current = stored.recipients[key];
              if (current?.operationId === pending.operationId && current.phase === 'revoking')
                current.phase = 'revoked';
            },
            { terminal: true }
          );
        } catch (error) {
          // Retain this receipt for retry without starving independent abandoned recipients.
          failures.push(error);
        }
      }
      if (failures.length === 1) throw failures[0];
      if (failures.length > 1)
        throw new AggregateError(failures, 'GetTok participant cleanup could not finish.');
    });
  }
}
