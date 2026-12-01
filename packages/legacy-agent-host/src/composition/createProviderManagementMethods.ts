import { z } from 'zod';
import { OpenCodeManagementError } from '../adapters/providers/OpenCodeManagementHost.js';
import { OpenCodeConfigurationError } from '../adapters/providers/OpenCodeConfigurationSource.js';
import { ManagementCommandError } from '../management/commandRecords.js';
import type { ProviderManagementCoordinator } from './ProviderManagementCoordinator.js';
import type { HostHandlerContext, HostMethod } from '../index.js';
import type { JsonValue, RpcId } from '../contracts.js';

/** Finite private management methods; controls reconcile only the original journaled intent. */
export function createProviderManagementMethods(
  management: ProviderManagementCoordinator | undefined,
  isSealed: () => boolean
): Record<string, HostMethod> {
  const managementMethods: Record<string, HostMethod> = {};
  if (management) {
    const actions: Record<string, (raw: unknown, requestId?: RpcId) => unknown> = {
      'claude.metadata': (raw) => management!.claude.read(raw),
      'claude.auth': (raw) => management!.claudeAuth.read(raw),
      'skills.capture': (raw) => management!.skills.capture(raw),
      'skills.read': (raw) => management!.skills.read(raw),
      'skills.preview': (raw) => management!.skills.preview(raw),
      'skills.mutate': (raw) => management!.skills.mutate(raw),
      'skills.lookup': (raw) => management!.skills.lookup(raw),
      'skills.pending': (raw) => management!.skills.pending(raw),
      'skills.trash.finish': (raw) => management!.skills.finishTrash(raw),
      'extension.capture': (raw) => management!.extensions.capture(raw),
      'extension.read': (raw) => management!.extensions.read(raw),
      'extension.diagnose': (raw) => management!.extensions.diagnose(raw),
      'extension.mutate': (raw) => management!.extensions.mutations.execute(raw),
      'extension.lookup': (raw) => management!.extensions.mutations.lookup(raw),
      'extension.pending': (raw) => management!.extensions.mutations.pending(raw),
      'codex.metadata': (raw) => management!.codex.read(raw),
      catalog: (raw, requestId) => management!.catalog(raw, requestId),
      credential: (raw) => management!.credentials.execute(raw),
      'credential.lookup': async (raw) => {
        const assertOriginal = await management!.prepareCredentialRead(raw);
        assertOriginal();
        return management!.credentials.lookup(raw);
      },
      'credential.pending': async (raw) => {
        const assertOriginal = await management!.prepareCredentialRead(raw, true);
        assertOriginal();
        return management!.pendingCredential(raw);
      },
      'credential.resume': (raw) => management!.credentials.resume(raw),
      'oauth.start': (raw) => management!.oauth.start(raw),
      'oauth.read': (raw) => management!.oauth.read(raw),
      'oauth.authorization': (raw) => management!.oauth.authorization(raw),
      'oauth.complete': (raw) => management!.oauth.complete(raw),
      'oauth.cancel': (raw) => management!.oauth.cancel(raw),
      'probe.start': (raw) => management!.startProbe(raw),
      'probe.read': (raw) => management!.probes.read(raw),
      'probe.cancel': (raw) => management!.probes.cancel(raw),
    };
    for (const [operation, action] of Object.entries(actions)) {
      managementMethods[`management.${operation}`] = {
        lane:
          operation === 'skills.lookup' ||
          operation === 'skills.pending' ||
          operation === 'skills.trash.finish' ||
          operation === 'extension.lookup' ||
          operation === 'extension.pending' ||
          operation === 'credential.lookup' ||
          operation === 'credential.pending' ||
          operation === 'credential.resume' ||
          operation === 'probe.read' ||
          operation === 'probe.cancel' ||
          (operation.startsWith('oauth.') && operation !== 'oauth.start')
            ? 'control'
            : 'work',
        async handle(raw, context?: HostHandlerContext): Promise<JsonValue> {
          try {
            if (isSealed()) throw new OpenCodeManagementError('unavailable');
            // Pure original readbacks already project pending cold operations as held.
            if (operation.startsWith('skills.') && ['skills.lookup', 'skills.pending', 'skills.trash.finish'].includes(operation)) {
              const assertOriginal = await management.prepareCommandRead(raw, 'skill.mutation', operation === 'skills.pending');
              assertOriginal();
            }
            else if (operation === 'extension.lookup' || operation === 'extension.pending') {
              const assertOriginal = await management.prepareCommandRead(raw, 'extension.mutation', operation === 'extension.pending');
              assertOriginal();
            }
            else if (operation === 'skills.mutate' || operation === 'extension.mutate') {
              const assertCommandCurrent = await management.prepareCommandRead(raw,
                operation === 'skills.mutate' ? 'skill.mutation' : 'extension.mutation',
                false, 'fresh-if-absent');
              assertCommandCurrent();
            }
            else if (operation.startsWith('skills.') || operation.startsWith('extension.') ||
                operation === 'claude.auth' || operation === 'claude.metadata' || operation === 'codex.metadata') {
              const selected = z.object({ profileId: z.string(), configRevision: z.string() }).parse(raw);
              await management.prepareSelection(selected.profileId, selected.configRevision, () => {
                if (isSealed()) throw new OpenCodeManagementError('unavailable');
                management.assertTargetAvailable(raw);
              });
            }
            return { ok: true, value: JSON.parse(JSON.stringify(await action(raw, context?.requestId))) as JsonValue };
          } catch (error) {
            return {
              ok: false,
              ...(error instanceof OpenCodeConfigurationError ? { reason: error.reason } : {}),
              code:
                error instanceof OpenCodeManagementError || error instanceof ManagementCommandError
                  ? error.code
                  : error instanceof z.ZodError
                    ? 'invalid'
                    : 'held',
            };
          }
        },
      };
    }
  }

  return managementMethods;
}
