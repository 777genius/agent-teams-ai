import { ManagementCommandError } from '../management/commandRecords.js';
import type { OAuthNativeConversation } from '../management/OAuthOperationOwner.js';
import type { OpenCodeManagementProfile } from '../management/profile.js';
import type { OpenCodeManagementHost } from '../adapters/providers/OpenCodeManagementHost.js';

type Operation = { deadline: number; commandId: string; signal: AbortSignal; originalHost?: OpenCodeManagementHost };
type Options = { signal: AbortSignal; timeoutMs: number };

export function prepareOpenCodeOAuthConversation(
  profile: OpenCodeManagementProfile,
  input: { operationId: string; providerId: string; methodIndex: number },
  ports: {
    withHost<T>(operation: Operation, action: (host: OpenCodeManagementHost, options: Options) => Promise<T>): Promise<T>;
    retireHost(host: OpenCodeManagementHost): Promise<boolean>;
  }
): OAuthNativeConversation {
  if (profile.nativeGeneration === 'v2') throw new ManagementCommandError('invalid');
  const timeoutMs = profile.oauthTimeoutMs ?? 17 * 60_000;
  const deadline = Date.now() + timeoutMs;
  let host: OpenCodeManagementHost | undefined;
  return {
    timeoutMs,
    authorize: (fields, signal) => ports.withHost(
      { deadline, signal, commandId: input.operationId }, (selected, options) => {
        host = selected;
        return selected.run(async client => {
          const methods = (await client.getProviderAuth())[input.providerId];
          if (!Array.isArray(methods) || methods[input.methodIndex]?.type !== 'oauth')
            throw new ManagementCommandError('invalid');
          const value = await client.authorizeProviderOAuth(input.providerId, {
            method: input.methodIndex, ...(fields ? { inputs: fields } : {}),
          });
          return { authorizationUrl: value.url, completionMethod: value.method, instructions: value.instructions };
        }, options);
      }),
    complete: (code, signal) => {
      if (!host) throw new ManagementCommandError('held');
      return ports.withHost({ deadline, signal, commandId: input.operationId, originalHost: host },
        (selected, options) => selected.run(client => client.completeProviderOAuth(input.providerId, {
          method: input.methodIndex, ...(code === undefined ? {} : { code }),
        }), options));
    },
    close: () => host ? ports.retireHost(host) : Promise.resolve(true),
  };
}
