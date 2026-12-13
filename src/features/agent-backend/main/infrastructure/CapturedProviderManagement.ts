import { BackendRoutingError, captureBackendPayload } from '../application/backendBinding';

import type { CapturedHostClient } from './CapturedHostClient';
import type { JsonValue } from '@agent-teams/legacy-agent-host/contracts';
import type {
  CapturedClaudeConnection,
  CapturedRuntimeTransport,
} from '@agent-teams/legacy-agent-host/runtime-sources';

const methods = [
  'skills.capture',
  'skills.read',
  'skills.preview',
  'skills.mutate',
  'skills.lookup',
  'skills.pending',
  'skills.trash.finish',
  'catalog',
  'codex.metadata',
  'claude.metadata',
  'claude.auth',
  'extension.capture',
  'extension.read',
  'extension.diagnose',
  'extension.mutate',
  'extension.lookup',
  'extension.pending',
  'credential',
  'credential.lookup',
  'credential.pending',
  'credential.resume',
  'oauth.start',
  'oauth.verify-original',
  'oauth.read',
  'oauth.authorization',
  'oauth.complete',
  'oauth.cancel',
  'probe.start',
  'probe.read',
  'probe.cancel',
] as const;
export type ProviderManagementOperation = (typeof methods)[number];
export interface CapturedProviderPreferencePaths {
  readonly projectRoot: string | null;
  readonly globalRoot: string;
}
export interface CapturedProviderManagement {
  /** Private Main-only read for the catalog; never serialized into renderer state. */
  readClaudeConnection?(): CapturedClaudeConnection;
  /** Private digest of the complete captured owner/profile selection; never a renderer selector. */
  readonly targetId: string;
  readonly targetIdentity?: Readonly<{ version: 1; kind: 'source-family' }>;
  readonly profileId: string;
  readonly configRevision: string;
  readonly preferences?: CapturedProviderPreferencePaths;
  /** Explicit Save/Refresh may publish new settings through this same original descriptor. */
  refreshConfiguration?(): Promise<CapturedProviderManagement>;
  isCurrent(): boolean;
  request(
    operation: ProviderManagementOperation,
    payload: Record<string, JsonValue>
  ): Promise<JsonValue>;
}

/** Private Main-only capture. Auth controls retain the original owner after a foreground switch. */
export function captureProviderManagement(options: {
  claudeConnection?: CapturedClaudeConnection;
  runtimeTransport?: CapturedRuntimeTransport;
  prepareRuntimeTransport?(): Promise<CapturedRuntimeTransport | undefined>;
  targetId: string;
  targetIdentity?: Readonly<{ version: 1; kind: 'source-family' }>;
  profileId: string;
  configRevision: string;
  preferences?: CapturedProviderPreferencePaths;
  refreshConfiguration?(): Promise<CapturedProviderManagement>;
  client: Pick<CapturedHostClient, 'request'>;
  start(): Promise<unknown>;
  ownerAvailable(): boolean;
  foregroundCurrent(): boolean;
}): CapturedProviderManagement {
  let targetIdentity: CapturedProviderManagement['targetIdentity'];
  if (Object.hasOwn(options, 'targetIdentity')) {
    const marker = options.targetIdentity;
    if (
      !marker ||
      typeof marker !== 'object' ||
      Array.isArray(marker) ||
      Reflect.ownKeys(marker).length !== 2 ||
      !Object.hasOwn(marker, 'version') ||
      !Object.hasOwn(marker, 'kind') ||
      marker.version !== 1 ||
      marker.kind !== 'source-family'
    )
      throw new BackendRoutingError('invalid-binding');
    targetIdentity = Object.freeze({ version: 1, kind: 'source-family' });
  }
  const { profileId, configRevision, client, start, ownerAvailable, foregroundCurrent } = options;
  const connection = options.claudeConnection;
  let runtimeTransport = options.runtimeTransport;
  const material = connection ? structuredClone(connection.material) : undefined;
  const current = () => {
    try {
      connection?.assertCurrent();
      runtimeTransport?.assertCurrent();
      return ownerAvailable() && foregroundCurrent();
    } catch {
      return false;
    }
  };
  const check = (retained: boolean, outcome: 'not-dispatched' | 'unknown') => {
    let owner = false,
      foreground = false;
    try {
      owner = ownerAvailable();
      foreground = retained || foregroundCurrent();
    } catch {
      /* Fail closed. */
    }
    if (!owner) throw new BackendRoutingError('unavailable', outcome);
    if (!foreground) throw new BackendRoutingError('forbidden', outcome);
    if (!retained) {
      connection?.assertCurrent();
      runtimeTransport?.assertCurrent();
    }
  };
  return Object.freeze({
    ...(connection && material
      ? {
          readClaudeConnection: () => {
            check(false, 'not-dispatched');
            return {
              material: structuredClone(material),
              assertCurrent: () => check(false, 'not-dispatched'),
            };
          },
        }
      : {}),
    targetId: options.targetId,
    ...(targetIdentity ? { targetIdentity } : {}),
    profileId,
    configRevision,
    ...(options.preferences ? { preferences: Object.freeze({ ...options.preferences }) } : {}),
    ...(options.refreshConfiguration
      ? {
          refreshConfiguration: async () => {
            check(false, 'not-dispatched');
            const target = await options.refreshConfiguration!();
            check(false, 'unknown');
            return target;
          },
        }
      : {}),
    isCurrent: current,
    async request(operation: ProviderManagementOperation, payload: Record<string, JsonValue>) {
      if (
        !methods.includes(operation) ||
        !payload ||
        typeof payload !== 'object' ||
        Array.isArray(payload) ||
        Object.hasOwn(payload, 'profileId') ||
        Object.hasOwn(payload, 'claudeConnection') ||
        Object.hasOwn(payload, 'runtimeTransport') ||
        Object.hasOwn(payload, 'configRevision')
      )
        throw new BackendRoutingError('invalid-binding');
      const captured = captureBackendPayload(payload, `management.${operation}`);
      if (
        !captured ||
        typeof captured !== 'object' ||
        Array.isArray(captured) ||
        Object.hasOwn(captured, 'profileId') ||
        Object.hasOwn(captured, 'claudeConnection') ||
        Object.hasOwn(captured, 'runtimeTransport') ||
        Object.hasOwn(captured, 'configRevision')
      )
        throw new BackendRoutingError('invalid-binding');
      const retained =
        operation === 'skills.lookup' ||
        operation === 'skills.pending' ||
        operation === 'skills.trash.finish' ||
        operation === 'extension.lookup' ||
        operation === 'extension.pending' ||
        operation === 'oauth.cancel' ||
        operation === 'oauth.read' ||
        operation === 'probe.read' ||
        operation === 'probe.cancel' ||
        operation === 'credential.lookup' ||
        operation === 'credential.pending' ||
        operation === 'credential.resume';
      check(retained, 'not-dispatched');
      await start();
      check(retained, 'not-dispatched');
      if (!retained && options.prepareRuntimeTransport) {
        runtimeTransport = await options.prepareRuntimeTransport();
        check(false, 'not-dispatched');
      }
      // The caller cannot substitute account/config selection in a payload.
      const result = await client.request(
        `management.${operation}`,
        { ...captured, profileId, configRevision },
        {
          control: ![
            'catalog',
            'codex.metadata',
            'claude.metadata',
            'claude.auth',
            'skills.capture',
            'skills.read',
            'skills.preview',
            'skills.mutate',
            'extension.capture',
            'extension.read',
            'extension.diagnose',
            'extension.mutate',
            'credential',
            'oauth.start',
            'oauth.verify-original',
            'probe.start',
          ].includes(operation),
        }
      );
      check(retained, 'unknown');
      return result;
    },
  });
}
