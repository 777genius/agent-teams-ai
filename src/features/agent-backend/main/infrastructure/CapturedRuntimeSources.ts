import { isDeepStrictEqual } from 'node:util';

import {
  claudeConnectionMaterialSchema,
  claudeConnectionReferenceSchema,
  refreshRuntimeConfigurationSchema,
  runtimeSourceCandidateSchema,
  runtimeSourceInputGrantSchema,
  runtimeSourceManagementOriginalResponseSchema,
  runtimeSourceNativeSelectionSchema,
  runtimeSourcePublicationSchema,
  runtimeSourceRefusalSchema,
  runtimeSourceSummarySchema,
} from '@agent-teams/legacy-agent-host/runtime-sources';

import { BackendRoutingError } from '../application/backendBinding';

import type { CapturedHostClient } from './CapturedHostClient';
import type { JsonValue } from '@agent-teams/legacy-agent-host/contracts';
import type {
  CapturedClaudeConnection,
  ClaudeConnectionReference,
  OpenCodeManagedPreferences,
  RuntimeConfigurationRefreshIntent,
  RuntimeSourceGrant,
  RuntimeSourceManagementOriginalResponse,
  RuntimeSourcePublication,
  RuntimeSourcePublishIntent,
  RuntimeSourceRefusal,
  RuntimeSourceSummary,
} from '@agent-teams/legacy-agent-host/runtime-sources';

export class CapturedRuntimeSourceError extends BackendRoutingError {
  constructor(readonly reason: RuntimeSourceRefusal) {
    super('hold', 'unknown');
    this.message = `Runtime source selection: ${reason}`;
  }
}

/** A well-formed protected Host current refusal, not a transport or binding failure. */
export class CapturedRuntimeSourceCurrentHeldError extends BackendRoutingError {
  constructor() {
    super('hold', 'unknown');
  }
}

/** Private Main port for an existing descriptor grant; it is never exposed through generic management invoke. */
export interface CapturedRuntimeSources {
  captureClaudeConnection?(): Promise<ClaudeConnectionReference | undefined>;
  readClaudeConnection?(): CapturedClaudeConnection | undefined;
  readonly sourceAuthority?: Readonly<{ version: 1; kind: 'desktop' | 'host-profile' }>;
  readonly capturedSourceId?: string;
  capturePreferences?(): Promise<OpenCodeManagedPreferences>;
  current(): Promise<RuntimeSourceSummary>;
  retained(): Promise<RuntimeSourceSummary[]>;
  publish(input: RuntimeSourcePublishIntent): Promise<RuntimeSourcePublication>;
  refreshConfiguration(input: RuntimeConfigurationRefreshIntent): Promise<RuntimeSourcePublication>;
  recover(): Promise<RuntimeSourcePublication | null>;
  lookup(commandId: string): Promise<RuntimeSourcePublication | null>;
  managementOriginal(
    operationId: string,
    purpose?: 'cancel'
  ): Promise<RuntimeSourceManagementOriginalResponse>;
}

export function captureRuntimeSources(options: {
  grant: RuntimeSourceGrant;
  client: Pick<CapturedHostClient, 'request'>;
  start(): Promise<unknown>;
  ownerAvailable(): boolean;
  foregroundCurrent(): boolean;
  capturePreferences?(): Promise<OpenCodeManagedPreferences>;
  captureClaudeConnection?(): Promise<CapturedClaudeConnection | undefined>;
  prepareNativePublication?(input: RuntimeSourcePublishIntent): () => void;
  prepareNativeRecovery?(): Promise<() => void> | (() => void);
  prepareNativeConfiguration?(
    input: RuntimeConfigurationRefreshIntent
  ): Promise<() => void> | (() => void);
}): CapturedRuntimeSources {
  const grant = runtimeSourceInputGrantSchema.parse(structuredClone(options.grant));
  let claudeConnection: CapturedClaudeConnection | undefined;
  const summary = (raw: unknown) => {
    const selected = runtimeSourceSummarySchema.parse(raw);
    if (
      (selected.sourceId !== grant.targetId &&
        (!('sourceAuthority' in grant) ||
          selected.profileId !== `runtime-source:${selected.revision}` ||
          selected.configRevision !== selected.profileId)) ||
      !(
        (selected.sourceKind === 'captured' &&
          selected.profileId === grant.profileId &&
          selected.configRevision === grant.configRevision) ||
        (selected.profileId === `runtime-source:${selected.revision}` &&
          selected.configRevision === `runtime-source:${selected.revision}`)
      )
    )
      throw new BackendRoutingError('hold', 'unknown');
    return selected;
  };
  const request = async (
    operation:
      | 'current'
      | 'retained'
      | 'publish'
      | 'lookup'
      | 'recover'
      | 'refreshConfiguration'
      | 'management-original',
    payload: object = {},
    beforeDispatch?: () => Promise<() => void> | (() => void) | undefined
  ) => {
    const retained = operation === 'lookup' || operation === 'retained';
    const check = (outcome: 'not-dispatched' | 'unknown') => {
      let owner = false,
        foreground = false;
      try {
        owner = options.ownerAvailable();
        foreground = retained || options.foregroundCurrent();
      } catch {
        /* A failing context predicate never grants dispatch. */
      }
      if (!owner) throw new BackendRoutingError('unavailable', outcome);
      if (!foreground) throw new BackendRoutingError('forbidden', outcome);
    };
    check('not-dispatched');
    await options.start();
    check('not-dispatched');
    const release = await beforeDispatch?.();
    try {
      check('not-dispatched');
      const reply = await options.client.request(
        `runtime.source.${operation}`,
        JSON.parse(JSON.stringify({ ...payload, grant })) as JsonValue,
        { control: !['publish', 'recover', 'refreshConfiguration'].includes(operation) }
      );
      check('unknown');
      if (
        !reply ||
        typeof reply !== 'object' ||
        Array.isArray(reply) ||
        reply.ok !== true ||
        !Object.hasOwn(reply, 'value')
      ) {
        const code =
          reply && typeof reply === 'object' && !Array.isArray(reply) ? reply.code : undefined;
        const reason = runtimeSourceRefusalSchema.safeParse(
          reply && typeof reply === 'object' && !Array.isArray(reply) ? reply.reason : undefined
        );
        if (reason.success) throw new CapturedRuntimeSourceError(reason.data);
        if (
          operation === 'current' &&
          'sourceAuthority' in grant &&
          reply &&
          typeof reply === 'object' &&
          !Array.isArray(reply) &&
          reply.ok === false &&
          code === 'held' &&
          Object.keys(reply).length === 2
        )
          throw new CapturedRuntimeSourceCurrentHeldError();
        throw new BackendRoutingError(code === 'conflict' ? 'binding-conflict' : 'hold', 'unknown');
      }
      return reply.value;
    } finally {
      release?.();
    }
  };
  return Object.freeze({
    ...(options.captureClaudeConnection
      ? {
          readClaudeConnection: () => claudeConnection,
          captureClaudeConnection: async () => {
            if (!options.ownerAvailable() || !options.foregroundCurrent())
              throw new BackendRoutingError('forbidden');
            const original = await options.captureClaudeConnection!();
            original?.assertCurrent();
            const material = original
              ? claudeConnectionMaterialSchema.parse(structuredClone(original.material))
              : undefined;
            if (material) {
              Object.freeze(material.configFile);
              Object.freeze(material.keyFile);
              Object.freeze(material.credential);
              Object.freeze(material);
            }
            const captured =
              original && material
                ? { material, assertCurrent: () => original.assertCurrent() }
                : undefined;
            if (!options.ownerAvailable() || !options.foregroundCurrent())
              throw new BackendRoutingError('forbidden');
            await options.start();
            captured?.assertCurrent();
            if (!options.ownerAvailable() || !options.foregroundCurrent())
              throw new BackendRoutingError('forbidden');
            if (!captured) {
              claudeConnection = undefined;
              return undefined;
            }
            const reply = await options.client.request(
              'management.claude.connection',
              {
                profileId: grant.profileId,
                configRevision: grant.configRevision,
                material: material as unknown as JsonValue,
              },
              { control: false }
            );
            captured.assertCurrent();
            if (!options.ownerAvailable() || !options.foregroundCurrent())
              throw new BackendRoutingError('forbidden', 'unknown');
            if (!reply || typeof reply !== 'object' || Array.isArray(reply) || reply.ok !== true)
              throw new BackendRoutingError('hold', 'unknown');
            const reference = claudeConnectionReferenceSchema.parse(reply.value);
            if (
              reference.projectPath !== material?.projectPath ||
              !isDeepStrictEqual(reference.credential, material?.credential)
            )
              throw new BackendRoutingError('hold', 'unknown');
            claudeConnection = captured;
            return reference;
          },
        }
      : {}),
    ...('sourceAuthority' in grant
      ? {
          sourceAuthority: Object.freeze({ ...grant.sourceAuthority }),
          capturedSourceId: grant.targetId,
        }
      : {}),
    ...(options.capturePreferences ? { capturePreferences: options.capturePreferences } : {}),
    current: async () => summary(await request('current')),
    managementOriginal: async (operationId: string, purpose?: 'cancel') => {
      const result = runtimeSourceManagementOriginalResponseSchema.parse(
        await request('management-original', {
          operationId,
          ...(purpose === undefined ? {} : { purpose }),
        })
      );
      if (
        result.operationId !== operationId ||
        result.profileId !== `runtime-source:${result.revision}` ||
        result.configRevision !== result.profileId
      )
        throw new BackendRoutingError('hold', 'unknown');
      return result;
    },
    retained: async () =>
      runtimeSourceSummarySchema
        .array()
        .max(1025)
        .parse(await request('retained'))
        .map(summary),
    publish: async (input: RuntimeSourcePublishIntent) => {
      const base = { commandId: input.commandId, expectedRevision: input.expectedRevision };
      const captured: RuntimeSourcePublishIntent =
        input.nativeSelection !== undefined
          ? {
              ...base,
              nativeSelection: runtimeSourceNativeSelectionSchema.parse(
                structuredClone(input.nativeSelection)
              ),
            }
          : {
              ...base,
              candidate: runtimeSourceCandidateSchema.parse(structuredClone(input.candidate)),
            };
      const result = runtimeSourcePublicationSchema.parse(
        await request('publish', captured, () => options.prepareNativePublication?.(captured))
      );
      if (result.selection) summary(result.selection);
      if (result.commandId !== captured.commandId) throw new BackendRoutingError('hold', 'unknown');
      return result;
    },
    lookup: async (commandId: string) => {
      const result = runtimeSourcePublicationSchema
        .nullable()
        .parse(await request('lookup', { commandId }));
      if (result?.selection) summary(result.selection);
      if (result && result.commandId !== commandId)
        throw new BackendRoutingError('hold', 'unknown');
      return result;
    },
    refreshConfiguration: async (input: RuntimeConfigurationRefreshIntent) => {
      const captured = refreshRuntimeConfigurationSchema
        .omit({ grant: true })
        .parse(structuredClone(input));
      const result = runtimeSourcePublicationSchema.parse(
        await request('refreshConfiguration', captured, () =>
          options.prepareNativeConfiguration?.(captured)
        )
      );
      if (result.selection) summary(result.selection);
      if (result.commandId !== captured.commandId) throw new BackendRoutingError('hold', 'unknown');
      return result;
    },
    recover: async () => {
      const result = runtimeSourcePublicationSchema
        .nullable()
        .parse(await request('recover', {}, options.prepareNativeRecovery));
      if (result?.selection) summary(result.selection);
      return result;
    },
  });
}
