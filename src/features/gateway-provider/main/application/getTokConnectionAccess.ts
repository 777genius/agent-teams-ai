import { assertToken } from './getTokConnectionState';
import { refreshGetTokToken } from './getTokTokenRefresh';

import type { GetTokManagedBinding, GetTokSnapshot } from '../../contracts';
import type { GetTokCredentialStore } from '../infrastructure/getTokCredentialStore';
import type { JsonGetTokConnectionStore } from '../infrastructure/JsonGetTokConnectionStore';
import type { createNativeClient, NativeTokenResult } from '@get-tok/native-client';

interface Dependencies {
  client: ReturnType<typeof createNativeClient>;
  store: JsonGetTokConnectionStore;
  credentials: GetTokCredentialStore;
  withCredentialLock<T>(work: () => Promise<T>): Promise<T>;
}
interface Options {
  deps: Dependencies;
  generation(): number;
  snapshot(): GetTokSnapshot;
  publish(update: Partial<GetTokSnapshot>): void;
  observeRefresh(value: { grantId: string; accountId: string; revision: number }): void;
  now(): number;
  serialize<T>(action: () => Promise<T>): Promise<T>;
  tokenRefreshes: Map<string, Promise<NativeTokenResult>>;
}
export function createGetTokConnectionAccess(options: Options) {
  const token = async (grantId: string): Promise<NativeTokenResult> => {
    const local = await options.deps.store.read();
    const connection = local.connections[grantId];
    if (!connection || connection.revoked || connection.revocationPending)
      throw new Error('Agent Teams AI sign-in is required.');
    const active = options.tokenRefreshes.get(grantId);
    if (active) return active;
    if (connection.refreshUnknown) throw new Error('Agent Teams AI sign-in is required.');
    const current = await options.deps.credentials.read(grantId);
    if (
      !current ||
      current.connection.accountId !== connection.accountId ||
      current.connection.revision !== connection.revision
    )
      throw new Error('Sign in again to Agent Teams AI.');
    if (Date.parse(current.expiresAt) > options.now() + 30_000) return current;
    const generation = options.generation();
    const work = options.serialize(async () => {
      try {
        return await refreshGetTokToken(options.deps, grantId, current, options.now, async () => {
          const latest = await options.deps.store.read();
          if (
            generation === options.generation() &&
            latest.currentGrantId === grantId &&
            latest.connections[grantId]?.accountId === current.connection.accountId &&
            !latest.enrollment
          )
            options.publish({
              phase: 'reauth_required',
              stale: true,
              message: 'Sign in again to restore the Agent Teams AI subscription connection.',
            });
        });
      } finally {
        options.tokenRefreshes.delete(grantId);
      }
    });
    options.tokenRefreshes.set(grantId, work);
    return work;
  };
  const current = async () => {
    const local = await options.deps.store.read();
    if (!local.currentGrantId || local.enrollment || options.snapshot().phase !== 'connected')
      throw new Error('Sign in to Agent Teams AI first.');
    const generation = options.generation();
    const value = await token(local.currentGrantId);
    return { token: value, grantId: local.currentGrantId, generation };
  };
  const assertCurrent = async (grantId: string, generation: number) => {
    const local = await options.deps.store.read();
    if (generation !== options.generation() || local.currentGrantId !== grantId || local.enrollment)
      throw new Error('Agent Teams AI account changed during setup.');
    const connection = local.connections[grantId];
    if (!connection || connection.revoked || connection.revocationPending)
      throw new Error('Agent Teams AI sign-in is required.');
    if (connection.refreshUnknown) {
      options.observeRefresh({
        grantId,
        accountId: connection.accountId,
        revision: connection.revision,
      });
      options.publish({ phase: 'reauth_required', stale: true });
      throw new Error('Agent Teams AI sign-in is required.');
    }
  };
  const assertGeneration = (accountId: string, generation: number): void => {
    const view = options.snapshot();
    if (
      generation !== options.generation() ||
      view.phase !== 'connected' ||
      view.accountId !== accountId
    )
      throw new Error('Agent Teams AI account changed during setup.');
  };
  const withCurrentGrant = <T>(
    grantId: string,
    accountId: string,
    generation: number,
    work: (credential: NativeTokenResult) => Promise<T>
  ): Promise<T> =>
    options.serialize(() =>
      options.deps.withCredentialLock(async () => {
        const local = await options.deps.store.read();
        const connection = local.connections[grantId];
        if (
          generation !== options.generation() ||
          options.snapshot().phase !== 'connected' ||
          options.snapshot().accountId !== accountId ||
          local.currentGrantId !== grantId ||
          local.enrollment ||
          !connection ||
          connection.accountId !== accountId ||
          connection.revoked ||
          connection.revocationPending ||
          connection.refreshUnknown
        )
          throw new Error('Agent Teams AI account changed during setup.');
        const credential = await options.deps.credentials.read(grantId);
        if (
          !credential ||
          credential.connection.grantId !== grantId ||
          credential.connection.accountId !== accountId ||
          credential.connection.revision !== connection.revision ||
          Date.parse(credential.expiresAt) <= options.now() + 30_000
        )
          throw new Error(
            'Agent Teams AI subscription credential changed during setup. Retry the participant setup.'
          );
        assertToken(credential, local.installationId);
        // Cancellation can advance the generation while the secure read is awaiting IO.
        assertGeneration(accountId, generation);
        return work(credential);
      })
    );
  const validateBinding = async (binding: GetTokManagedBinding): Promise<void> => {
    const local = await options.deps.store.read();
    const connection = local.connections[binding.grantId];
    if (
      local.currentGrantId !== binding.grantId ||
      local.enrollment ||
      connection?.accountId !== binding.accountId ||
      connection.revoked ||
      connection.revocationPending ||
      (connection.refreshUnknown && !options.tokenRefreshes.has(binding.grantId)) ||
      options.snapshot().accountId !== binding.accountId ||
      options.snapshot().phase !== 'connected'
    )
      throw new Error(
        'Reconnect this participant to the selected Agent Teams AI account before launching.'
      );
  };
  return { token, current, assertCurrent, assertGeneration, withCurrentGrant, validateBinding };
}
