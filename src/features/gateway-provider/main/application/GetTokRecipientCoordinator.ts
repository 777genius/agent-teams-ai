import { randomUUID } from 'node:crypto';

import { NativeClientError } from '@get-tok/native-client';

import { normalizeGatewayBaseUrl } from '../../core/domain';

import type { GetTokRecipientRequest } from '../../contracts';
import type { GatewayProviderFeatureFacade } from '../composition/createGatewayProviderFeature';
import type {
  GetTokLocalState,
  GetTokRecipientOperation,
  JsonGetTokConnectionStore,
} from '../infrastructure/JsonGetTokConnectionStore';
import type { GetTokConnectionController } from './GetTokConnectionController';
import type { createNativeClient, NativeRecipientResult } from '@get-tok/native-client';

/** Visible name of the managed gateway profile; earlier builds saved it as 'GetTok'. */
const MANAGED_PROFILE_NAME = 'Agent Teams AI subscription';
const MANAGED_PROFILE_NAMES: readonly string[] = [MANAGED_PROFILE_NAME, 'GetTok'];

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
    throw new Error('Agent Teams AI subscription returned an incompatible participant binding.');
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

  /** Retire a receipt only when this exact operation is proven not to have allocated. */
  private async retireUnallocated(operation: GetTokRecipientOperation): Promise<void> {
    await this.deps.store.mutate(
      (stored) => {
        const pending = stored.recipients[operation.bindingId];
        if (
          pending?.operationId === operation.operationId &&
          pending.phase === 'pending' &&
          pending.revision === undefined &&
          pending.keyId === undefined
        )
          delete stored.recipients[operation.bindingId];
      },
      { terminal: true }
    );
  }

  ensure(
    request: GetTokRecipientRequest,
    draftOwner?: string,
    assertCurrent?: () => void,
    ownershipSelection?: string
  ) {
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
          'Finish the pending Agent Teams AI subscription participant operation before changing its model. ' +
            'If the original model is unavailable, disconnect this Agent Teams AI account, wait for ' +
            'disconnect to finish, then sign in again and choose another model. ' +
            'Disconnecting affects all participants using this Desktop connection.'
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
          throw new Error(
            'This Agent Teams AI subscription model is not available for the selected runtime.'
          );
      }
      const admitted = await this.deps.connection.withCurrentGrant(
        grantId,
        token.connection.accountId,
        generation,
        async (credential) => {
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
              throw new Error('Agent Teams AI account changed during setup.');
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
          try {
            assertCurrent?.();
            // Replays retain their original immutable receipt and uncertainty.
            await this.deps.store.mutate(
              (stored) => {
                const active = stored.connections[grantId];
                if (
                  stored.currentGrantId !== grantId ||
                  !active ||
                  active.accountId !== token.connection.accountId ||
                  active.revoked ||
                  active.revocationPending
                )
                  throw new Error('Agent Teams AI account changed during setup.');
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
                  throw new Error(
                    'Agent Teams AI subscription setup receipt changed before replay.'
                  );
                if (current.phase === 'pending' && current.dispatchState === 'not_dispatched') {
                  if (current.revision !== undefined)
                    throw new Error(
                      'Agent Teams AI subscription setup receipt changed before dispatch.'
                    );
                  current.dispatchState = 'may_have_dispatched';
                  return;
                }
                if (
                  (current.phase === 'pending' && current.dispatchState !== 'not_dispatched') ||
                  (current.phase === 'bound' &&
                    current.revision !== undefined &&
                    current.dispatchState !== 'not_dispatched')
                )
                  return;
                throw new Error('Agent Teams AI subscription setup receipt changed before replay.');
              },
              { assertCurrent }
            );
            // Directory sync can finish after the renderer has navigated away.
            assertCurrent?.();
          } catch (error) {
            // This lifecycle-locked attempt has not called the server. Only a
            // known first dispatch can be removed after a failed durable write;
            // an ambiguous or already-bound replay still owns remote cleanup.
            if (operation.dispatchState === 'not_dispatched')
              await this.retireUnallocated(operation).catch(() => undefined);
            throw error;
          }
          // No await occurs between the post-publication owner check and dispatch.
          const response = this.deps.client.ensureRecipient(
            credential.accessToken,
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
      const result = await response.catch(async (error: unknown) => {
        // The explicit server category is meaningful only on a known first
        // dispatch. A replay may still have an earlier ambiguous remote claim.
        if (
          operation.dispatchState === 'not_dispatched' &&
          error instanceof NativeClientError &&
          error.status === 400 &&
          error.reason === 'NATIVE_RECIPIENT_UNAVAILABLE_BEFORE_ALLOCATION'
        )
          await this.retireUnallocated(operation).catch(() => undefined);
        throw error;
      });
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
          throw new Error('Agent Teams AI subscription setup receipt changed.');
        pending.keyId = result.keyId;
        pending.revision = result.revision;
      });
      assertCurrent?.();
      await this.deps.connection.assertCurrent(grantId, generation);
      assertCurrent?.();
      const profiles = await this.deps.gateway.listGatewayProfiles();
      assertCurrent?.();
      const profile =
        profiles.find(
          (item) => MANAGED_PROFILE_NAMES.includes(item.displayName) && item.baseUrl === endpoint
        ) ??
        (await this.deps.gateway.saveGatewayProfile({
          displayName: MANAGED_PROFILE_NAME,
          baseUrl: endpoint,
        }));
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
              groupId: request.groupId,
              subscriptionId: request.subscriptionId,
            },
            draftOwner,
            currentReceipt
              ? { gatewayUsageRef: currentReceipt.gatewayUsageRef, boundAt: currentReceipt.boundAt }
              : null,
            assertBindingCurrent,
            endpoint,
            ownershipSelection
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
          throw new Error('Agent Teams AI subscription setup receipt changed.');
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

  async retireUnused(): Promise<void> {
    const local = await this.deps.store.read();
    const failures: unknown[] = [];
    // Serialize each receipt independently. A slow remote cleanup must not hold
    // the coordinator's lifecycle fence across unrelated abandoned recipients.
    for (const [key, operation] of Object.entries(local.recipients)) {
      if (operation.phase === 'revoked') continue;
      try {
        await this.serialize(() => this.retireUnusedReceipt(key, operation));
      } catch (error) {
        failures.push(error);
      }
    }
    if (failures.length === 1) throw failures[0];
    if (failures.length > 1)
      throw new AggregateError(
        failures,
        'Agent Teams AI subscription participant cleanup could not finish.'
      );
  }

  private async retireUnusedReceipt(
    key: string,
    operation: GetTokLocalState['recipients'][string]
  ): Promise<void> {
    const bindings = await this.deps.gateway.listGatewayBindings();
    const sources = await this.deps.gateway.listGatewayUsageSources();
    const ownedBinding = bindings.find((item) => item.managed?.bindingId === operation.bindingId);
    if (ownedBinding) {
      if (operation.phase === 'pending')
        await this.deps.store.mutate((stored) => {
          const current = stored.recipients[key];
          if (current?.operationId !== operation.operationId || current.phase !== 'pending') return;
          Object.assign(current, {
            phase: 'bound',
            gatewayUsageRef: ownedBinding.gatewayUsageRef,
            revision: ownedBinding.managed!.revision,
            keyId: ownedBinding.managed!.keyId,
          });
        });
      return;
    }
    const source = sources.find((item) => item.managed?.bindingId === operation.bindingId);
    const ref = operation.gatewayUsageRef ?? source?.gatewayUsageRef;
    if (ref && !(await this.deps.canRetireSource(ref))) return;
    if (
      operation.phase === 'pending' &&
      operation.revision === undefined &&
      operation.dispatchState === 'not_dispatched' &&
      !source
    ) {
      await this.deps.store.mutate(
        (stored) => {
          const pending = stored.recipients[key];
          if (
            pending?.operationId === operation.operationId &&
            pending.phase === 'pending' &&
            pending.dispatchState === 'not_dispatched' &&
            pending.revision === undefined
          )
            delete stored.recipients[key];
        },
        { terminal: true }
      );
      return;
    }
    const needsReplay = operation.phase === 'pending' && operation.revision === undefined;
    const admission = needsReplay ? await this.deps.connection.current() : undefined;
    if (admission && admission.grantId !== operation.grantId)
      throw new Error('Agent Teams AI account changed during setup.');
    let token = admission?.token ?? (await this.deps.connection.token(operation.grantId));
    if (admission) {
      const { response } = await this.deps.connection.withCurrentGrant(
        operation.grantId,
        operation.accountId,
        admission.generation,
        async (credential) => {
          token = credential;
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
      if (!recovered) return;
    }
    const pending = await this.deps.store.mutate(
      (stored) => {
        const current = stored.recipients[key];
        if (current?.operationId !== operation.operationId || current.phase === 'revoked')
          return null;
        if (current.phase !== 'revoking') {
          if (!current.revision)
            throw new Error('Agent Teams AI subscription cleanup revision is unknown.');
          current.phase = 'revoking';
          current.operationId = randomUUID();
          current.expectedRevision = current.revision;
        }
        return structuredClone(current);
      },
      { terminal: true }
    );
    if (!pending) return;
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
  }
}
