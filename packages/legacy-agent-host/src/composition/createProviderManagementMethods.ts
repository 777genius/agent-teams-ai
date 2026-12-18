import type { PreparedOpenCodeReadinessOrigin } from '../adapters/providers/PreparedOpenCodeReadinessOrigin.js';
import type { ProviderManagementOperationPorts } from './createHostProviderManagementComposition.js';
export type { ProviderManagementOperationPorts } from './createHostProviderManagementComposition.js';
import { z } from 'zod';
import { OpenCodeManagementError } from '../adapters/providers/OpenCodeManagementHost.js';
import { OpenCodeConfigurationError } from '../adapters/providers/OpenCodeConfigurationSource.js';
import type { PreparedOpenCodeConfigurationSource } from '../adapters/providers/OpenCodeConfigurationSource.js';
import { ManagementCommandError, assertManagementTarget } from '../management/commandRecords.js';
import { managementValuesEqual } from '../management/identity.js';
import {
  OpenCodeV2CredentialScope,
  RetainedOpenCodeProbeOriginal,
} from '../adapters/providers/OpenCodeV2CredentialScope.js';
import { AcceptedOpenCodeV2FileKey } from '../adapters/providers/OpenCodeV2SelectedFileKey.js';
import { OpenCodeV2ManagementHost } from '../adapters/providers/OpenCodeV2ManagementHost.js';
import { readOpenCodeCatalog, readOpenCodeRuntimeCatalog } from '../adapters/providers/readOpenCodeCatalog.js';
import { createOpenCodeCatalogDiagnostic } from '../adapters/providers/createClaudeCloseDiagnostic.js';
import { createCatalogFailureDiagnostic, type CatalogFailurePhase } from '../diagnostics/catalogFailure.js';
import { captureOpenCodeManagementCoordinates } from './captureOpenCodeManagementCoordinates.js';
import type { ProviderManagementCoordinator } from './ProviderManagementCoordinator.js';
import type { HostHandlerContext, HostMethod } from '../index.js';
import type { JsonValue, RpcId } from '../contracts.js';
import type { OpenCodeManagementHost } from '../adapters/providers/OpenCodeManagementHost.js';
import type {
  OpenCodeManagementProfile,
  ProviderManagementProfile,
} from '../management/profile.js';
import type { ManagementTarget, StoredModelProbe } from '../management/commandRecords.js';
import type {
  CredentialCommand,
  CredentialTarget,
  CredentialProgressWriter,
} from '../management/CredentialCommandOwner.js';
import { passCheck } from '../adapters/fs/verificationPass.js';
import type { PreparedManagementTarget } from '../management/PreparedManagementTarget.js';

import type {
  PreparedModelFileKey,
  CaptureOpenCodeProbeAccountMaterial,
} from './openCodeProbeAccount.js';
import type { DeferredOpenCodeV2FileKey } from '../adapters/providers/OpenCodeV2SelectedFileKey.js';
import type { PreparedOpenCodeV2Credential } from '../adapters/providers/PreparedOpenCodeV2Credential.js';
import type { ProviderManagementCatalog } from '../management/contracts.js';
import type { ProviderProbeProcessSelection as ProcessSelection } from './ProviderModelProbePreparation.js';
import type { PreparedRuntimeSourceManagement } from './runtimeSourceContracts.js';

function providerAccountHeld(): never {
  throw new ManagementCommandError('held');
}

/** Finite private management methods; controls reconcile only the original journaled intent. */
export function createProviderManagementMethods(
  management: ProviderManagementCoordinator | undefined,
  isSealed: () => boolean
): Record<string, HostMethod> {
  const managementMethods: Record<string, HostMethod> = {};
  if (management) {
    const actions: Record<
      string,
      (raw: unknown, requestId: RpcId | undefined, current: () => void) => unknown
    > = {
      'claude.connection': (raw, _requestId, current) =>
        management!.trackPreparation(() => management!.claude.prepareConnection(
          raw, management!.captureFingerprintIdentity(), current)),
      'claude.metadata': (raw, _requestId, current) =>
        management!.readNativeMetadata('claude.metadata', raw, current),
      'claude.auth': (raw, _requestId, current) =>
        management!.readNativeMetadata('claude.auth', raw, current),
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
      'extension.mutate': (raw, _requestId, current) => management!.extensions.mutations.execute(raw, current),
      'extension.lookup': (raw) => management!.extensions.mutations.lookup(raw),
      'extension.pending': (raw, _requestId, current) => management!.extensions.mutations.pending(raw, current),
      'codex.metadata': (raw, _requestId, current) =>
        management!.readNativeMetadata('codex.metadata', raw, current),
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
      'oauth.verify-original': (raw) => management!.oauth.verifyOriginal(raw),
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
          (operation.startsWith('oauth.') &&
            operation !== 'oauth.start' &&
            operation !== 'oauth.verify-original')
            ? 'control'
            : 'work',
        async handle(raw, context?: HostHandlerContext): Promise<JsonValue> {
          try {
            if (isSealed()) throw new OpenCodeManagementError('unavailable');
            // Pure original readbacks already project pending cold operations as held.
            if (
              operation.startsWith('skills.') &&
              ['skills.lookup', 'skills.pending', 'skills.trash.finish'].includes(operation)
            ) {
              const assertOriginal = await management.prepareCommandRead(
                raw,
                'skill.mutation',
                operation === 'skills.pending'
              );
              assertOriginal();
            } else if (operation === 'extension.lookup' || operation === 'extension.pending') {
              const assertOriginal = await management.prepareCommandRead(
                raw,
                'extension.mutation',
                operation === 'extension.pending'
              );
              assertOriginal();
            } else if (operation === 'skills.mutate' || operation === 'extension.mutate') {
              const assertCommandCurrent = await management.prepareCommandRead(
                raw,
                operation === 'skills.mutate' ? 'skill.mutation' : 'extension.mutation',
                false,
                'fresh-if-absent'
              );
              assertCommandCurrent();
            } else if (operation.startsWith('skills.') || operation.startsWith('extension.')) {
              const original = structuredClone(raw);
              const selected = z
                .object({ profileId: z.string(), configRevision: z.string() })
                .parse(raw);
              await management.prepareSelection(selected.profileId, selected.configRevision, () => {
                if (isSealed()) throw new OpenCodeManagementError('unavailable');
                context?.signal.throwIfAborted();
                if (!managementValuesEqual(raw, original)) throw new ManagementCommandError('held');
              });
            }
            const current = () => {
              if (isSealed()) throw new OpenCodeManagementError('unavailable');
              context?.signal.throwIfAborted();
            };
            current();
            return {
              ok: true,
              value: JSON.parse(
                JSON.stringify(await action(raw, context?.requestId, current))
              ) as JsonValue,
            };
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

export async function validateProviderCredential(
  ports: ProviderManagementOperationPorts,
  command: CredentialCommand,
  assertOperation: () => void
): Promise<void> {
  if (ports.claude.has(command.profileId)) {
    if (command.providerId !== 'anthropic' || command.kind !== 'credential.forget')
      throw new ManagementCommandError('invalid');
    return;
  }
  if (!ports.profiles.has(command.profileId)) {
    if (command.providerId !== 'codex' || command.kind === 'credential.set')
      throw new ManagementCommandError('invalid');
    return;
  }
  const profile = ports.select(command.profileId, command.configRevision);
  if (
    command.kind === 'credential.refresh' ||
    (profile.nativeGeneration === 'v2' &&
      (command.kind !== 'credential.set' ||
        (command.metadata && Object.keys(command.metadata).length)))
  )
    throw new ManagementCommandError('invalid');
  if (profile.nativeGeneration !== 'v2' || command.kind !== 'credential.set') return;
  const pending = ports.credentials.pending({
    profileId: command.profileId,
    configRevision: command.configRevision,
    providerId: command.providerId,
  });
  if (pending && pending.commandId !== command.commandId)
    throw new ManagementCommandError('conflict');
  const target = ports.targets.current(profile);
  const current = () => {
    try {
      ports.assertCurrent();
      target.assertMatches(profile);
      return true;
    } catch {
      return false;
    }
  };
  const replaceAuth = await ports.credentialHistory.replacement(
    profile,
    command.providerId,
    assertOperation,
    command.commandId
  );
  assertOperation();
  const publication = new OpenCodeV2CredentialScope(profile, command.providerId, current).prepare(
    command.key,
    replaceAuth
  );
  const account = await ports.prepareAccount({
    profile,
    input: {
      providerId: command.providerId,
      modelId: profile.nativeModel!.modelId,
    },
    target,
    isCurrent: current,
    assertOperationOriginal: assertOperation,
    configurationPurpose: 'catalog',
  });
  assertOperation();
  if (!account.authCredential) throw new ManagementCommandError('held');
  account.authCredential.assertMatches(publication.before);
  ports.preparedCredentials.set(command, {
    target,
    account,
    ...(replaceAuth ? { replaceAuth } : {}),
  });
}

export async function performProviderCredential(
  ports: ProviderManagementOperationPorts,
  command: CredentialCommand,
  target: CredentialTarget,
  progress: CredentialProgressWriter,
  assertOriginal: () => void,
  selection?: ProcessSelection
): Promise<{ ok: boolean; settled: boolean; rejected?: boolean }> {
  if (ports.captureProcessPreparation && !selection) throw new ManagementCommandError('held');
  selection?.assertCurrent();
  if (ports.claude.has(command.profileId))
    return ports.claudeAuth.forget(command, target, selection?.createProcess);
  if (!ports.profiles.has(command.profileId)) {
    if (command.providerId !== 'codex' || command.kind === 'credential.set')
      throw new ManagementCommandError('invalid');
    return ports.codex.mutate(command, target, selection?.createProcess);
  }
  if (command.kind === 'credential.refresh') throw new ManagementCommandError('invalid');
  const profile = ports.select(command.profileId, command.configRevision);
  if (profile.nativeGeneration === 'v2') {
    if (command.kind !== 'credential.set') throw new ManagementCommandError('invalid');
    const catalog = ports.v2Hosts.get(profile.profileId);
    if (catalog) {
      if (!(await catalog.close())) return { ok: false, settled: false };
      if (ports.v2Hosts.get(profile.profileId) === catalog) ports.v2Hosts.delete(profile.profileId);
    }
    const current = () => {
      try {
        ports.assertCurrent();
        assertOriginal();
        assertManagementTarget(
          target,
          ports.credentialTarget(ports.select(command.profileId, command.configRevision))
        );
        return true;
      } catch {
        return false;
      }
    };
    if (!current()) throw new ManagementCommandError('held');
    const prepared = ports.preparedCredentials.get(command);
    if (!prepared || !current()) throw new ManagementCommandError('held');
    prepared.target.assertMatches(profile);
    prepared.account.assertTarget(prepared.target);
    const operation = ports.createCredentialOperation(profile, command, progress, current, {
      ...prepared,
      ...(ports.processCustody ? { processCustody: ports.processCustody } : {}),
    });
    ports.v2Keys.set(command.commandId, operation);
    const result = await operation.run();
    if (result.settled && ports.v2Keys.get(command.commandId) === operation)
      ports.v2Keys.delete(command.commandId);
    return result;
  }
  let host: OpenCodeManagementHost | undefined;
  try {
    const ok = await ports.withV1Host(
      profile,
      {
        deadline: Date.now() + profile.timeoutMs,
        commandId: command.commandId,
        ...(selection ? { processSelection: selection } : {}),
      },
      (selected, options) => {
        host = selected;
        return selected.run(
          (client) =>
            command.kind === 'credential.set'
              ? client.setProviderAuth(command.providerId, {
                  type: 'api',
                  key: command.key,
                  ...(command.metadata ? { metadata: command.metadata } : {}),
                })
              : client.deleteProviderAuth(command.providerId),
          options
        );
      }
    );
    return { ok: ok === true, settled: true };
  } catch {
    const settled = host ? await ports.retireHost(profile.profileId, host) : true;
    return { ok: false, settled };
  }
}

export async function withProviderV1Host<T>(
  ports: ProviderManagementOperationPorts,
  profile: OpenCodeManagementProfile,
  operation: {
    deadline: number;
    commandId?: string;
    signal?: AbortSignal;
    originalHost?: OpenCodeManagementHost;
    isCurrent?: () => boolean;
    processSelection?: ProcessSelection;
  },
  action: (
    host: OpenCodeManagementHost,
    options: { signal: AbortSignal; timeoutMs: number }
  ) => Promise<T>
): Promise<T> {
  const target = ports.credentialTarget(profile);
  let capturedProcess = operation.processSelection;
  const check = () => {
    operation.signal?.throwIfAborted();
    ports.assertCurrent();
    capturedProcess?.assertCurrent();
    assertManagementTarget(
      target,
      ports.credentialTarget(ports.select(profile.profileId, profile.configRevision))
    );
    if (
      Date.now() >= operation.deadline ||
      operation.isCurrent?.() === false ||
      (operation.originalHost && ports.hosts.get(profile.profileId) !== operation.originalHost)
    )
      throw new ManagementCommandError('held');
  };
  check();
  const selection = (capturedProcess ??= ports.selectProcess(profile));
  const queue = ports.v1EndpointOperations.get(profile.endpoint) ?? {
    tail: Promise.resolve(),
    pending: 0,
  };
  // Native probes return admission before work completes; retain the existing RPC-sized bound here too.
  if (queue.pending >= 32) throw new ManagementCommandError('busy');
  const pending = queue.tail
    .catch(() => {})
    .then(async () => {
      check();
      // Read-only callers must not race an active operation's out-of-queue cancellation/close.
      ports.fence.assertAvailable(target.resourceId, operation.commandId);
      for (const [profileId, host] of ports.hosts) {
        const previous = ports.profiles.get(profileId);
        if (profileId === profile.profileId || previous?.endpoint !== profile.endpoint) continue;
        // The occupied host's own namespace matters even if the new profile uses another auth root.
        ports.fence.assertAvailable(
          ports.credentialTarget(previous).resourceId,
          operation.commandId
        );
        if (!(await ports.retireHost(profileId, host))) throw new ManagementCommandError('held');
        check();
      }
      ports.fence.assertAvailable(target.resourceId, operation.commandId);
      const original = ports.hosts.get(profile.profileId);
      if (original && ports.hostSelections.get(original) !== selection.identity) {
        if (operation.originalHost || !(await ports.retireHost(profile.profileId, original)))
          throw new ManagementCommandError('held');
        check();
      }
      // Original cleanup may await; a newly reserved target cannot be borrowed afterward.
      ports.fence.assertAvailable(target.resourceId, operation.commandId);
      const timeoutMs = operation.deadline - Date.now();
      const timeout = AbortSignal.timeout(timeoutMs);
      const signal = operation.signal ? AbortSignal.any([operation.signal, timeout]) : timeout;
      const result = await action(ports.getHost(profile, selection), { signal, timeoutMs });
      check();
      return result;
    });
  queue.tail = pending;
  queue.pending++;
  ports.v1EndpointOperations.set(profile.endpoint, queue);
  try {
    return await pending;
  } finally {
    if (--queue.pending === 0 && ports.v1EndpointOperations.get(profile.endpoint) === queue)
      ports.v1EndpointOperations.delete(profile.endpoint);
  }
}

export async function readProviderCatalog(
  ports: ProviderManagementOperationPorts,
  raw: unknown,
  requestId?: string | number
): Promise<ProviderManagementCatalog> {
  const input = z
    .object({
      profileId: z.string().min(1).max(256),
      configRevision: z.string().min(1).max(256),
      providerId: z.string().min(1).max(256).optional(),
      includeModels: z.boolean().optional(),
      runtimeOnly: z.literal(true).optional(),
    })
    .strict()
    .refine((value) => !value.runtimeOnly || (value.providerId === undefined && value.includeModels === undefined))
    .parse(raw);
  const admittedAt = Date.now();
  const observeFailure = createCatalogFailureDiagnostic(requestId, input);
  let failurePhase: CatalogFailurePhase | undefined = 'capture-failed';
  try {
    ports.assertCurrent();
    const original = ports.captureNativeSelection(input);
    failurePhase = 'initialize-failed';
    if (ports.initializeProfiles) await ports.initializeProfiles();
    failurePhase = 'prepare-failed';
    const process = await original.prepare(
      () => ports.assertCurrent(),
      (selected, current, source) => {
        if (selected.provider !== 'opencode') throw new ManagementCommandError('invalid');
        return ports.prepareProfileTarget(selected, current, source);
      },
      (selected) => admittedAt + selected.timeoutMs,
      (phase) => { failurePhase = phase; }
    );
    failurePhase = 'admission-failed';
    process.assertCurrent();
    const profile = ports.select(input.profileId, input.configRevision);
    const deadline = admittedAt + profile.timeoutMs;
    if (Date.now() >= deadline) throw new ManagementCommandError('held');
    if (profile.nativeGeneration === 'v2') {
      failurePhase = undefined;
      const target = ports.credentialTarget(profile);
      const observe = createOpenCodeCatalogDiagnostic(requestId, input);
      // Status, directory and provider reads share this original metadata owner.
      // Complete the whole previous read before another mode can close its child.
      const previous = ports.v2CatalogReads.get(profile.profileId) ?? Promise.resolve();
      const pending = previous
        .catch(() => {})
        .then(async () => {
          observe('started');
          const current = ports.select(input.profileId, input.configRevision);
          assertManagementTarget(target, ports.credentialTarget(current));
          if (Date.now() >= deadline) throw new OpenCodeManagementError('held');
          return ports.readV2Catalog(current, input, deadline, observe);
        });
      ports.v2CatalogReads.set(profile.profileId, pending);
      observe('queued');
      try {
        const result = await pending;
        observe('returned');
        return result;
      } finally {
        if (ports.v2CatalogReads.get(profile.profileId) === pending)
          ports.v2CatalogReads.delete(profile.profileId);
      }
    }
    failurePhase = 'v1-read-failed';
    const result = await ports.withV1Host(
      profile,
      { deadline, processSelection: process },
      (host, options) =>
        host.run(
          (client) =>
            input.runtimeOnly
              ? readOpenCodeRuntimeCatalog(client, { profileId: input.profileId, configRevision: input.configRevision })
              : readOpenCodeCatalog(client, { profileId: input.profileId, configRevision: input.configRevision },
                input.providerId, input.includeModels),
          options
        )
    );
    failurePhase = 'v1-result-failed';
    ports.assertWriter();
    if (ports.sealed) throw new OpenCodeManagementError('unavailable');
    return { ...result, runtime: { generation: 'v1' } };
  } catch (error) { observeFailure(failurePhase); throw error; }
}

export async function readProviderV2Catalog(
  ports: ProviderManagementOperationPorts,
  profile: OpenCodeManagementProfile,
  input: {
    profileId: string;
    configRevision: string;
    providerId?: string | undefined;
    includeModels?: boolean | undefined;
  },
  deadline: number,
  observe?: ReturnType<typeof createOpenCodeCatalogDiagnostic>
): Promise<ProviderManagementCatalog> {
  if (ports.replacing.has(profile.profileId)) throw new OpenCodeManagementError('held');
  const target = ports.credentialTarget(profile);
  const selectedProvider =
    input.providerId ?? (input.includeModels ? profile.nativeModel?.providerId : undefined);
  let host = ports.v2Hosts.get(profile.profileId);
  if (host && !host.matchesCatalog(selectedProvider)) {
    ports.replacing.add(profile.profileId);
    const clean = await host.close().catch(() => false);
    if (!clean) throw new OpenCodeManagementError('held');
    if (ports.v2Hosts.get(profile.profileId) === host) ports.v2Hosts.delete(profile.profileId);
    ports.replacing.delete(profile.profileId);
    host = undefined;
  }
  if (!host) {
    assertManagementTarget(
      target,
      ports.credentialTarget(ports.select(input.profileId, input.configRevision))
    );
    if (Date.now() >= deadline) throw new OpenCodeManagementError('held');
    const preparedTarget = ports.targets.current(profile);
    const current = (): boolean => {
      try { // One owner verdict per verification pass: every nested V2 guard calls it.
        passCheck(current, () => { ports.assertCurrent();
          preparedTarget.assertMatches(ports.select(input.profileId, input.configRevision)); });
        return true;
      } catch {
        return false;
      }
    };
    const account = await ports.prepareAccount({
      profile,
      input: {
        providerId: selectedProvider ?? profile.nativeModel!.providerId,
        modelId: profile.nativeModel!.modelId,
      },
      target: preparedTarget,
      isCurrent: current,
      configurationPurpose: 'catalog',
      assertOperationOriginal: () => {
        if (!current() || Date.now() >= deadline) throw new ManagementCommandError('held');
      },
    });
    if (!current() || Date.now() >= deadline) throw new ManagementCommandError('held');
    host = new OpenCodeV2ManagementHost(profile, current, ports.processCustody, {
      target: preparedTarget,
      account,
      ...(selectedProvider ? { catalogProviderId: selectedProvider } : {}),
      connected: (providerId, source) =>
        ports.credentialHistory.connection(profile, providerId, source),
    });
    ports.v2Hosts.set(profile.profileId, host);
  }
  try {
    const result = await host.catalog(input.providerId, input.includeModels, deadline, observe);
    ports.assertCurrent();
    return result;
  } catch (error) {
    // Failed catalog reads seal their original child. Retire that exact
    // owner only after cleanup; an unknown child keeps the profile held.
    const clean = await host.close().catch(() => false);
    if (clean && ports.v2Hosts.get(profile.profileId) === host)
      ports.v2Hosts.delete(profile.profileId);
    throw error;
  }
}

async function prepareSelectedManagementSource(
  ports: ProviderManagementOperationPorts,
  selected: Pick<ProviderManagementProfile, 'profileId' | 'configRevision'>,
  assertOperation: () => void,
  supplied?: PreparedRuntimeSourceManagement
): Promise<PreparedRuntimeSourceManagement | undefined> {
  assertOperation();
  const original = supplied ? undefined : ports.captureRuntimeSourceSelection?.(selected);
  let source = supplied;
  const current = () => {
    ports.assertCurrent();
    assertOperation();
    original?.assertCurrent();
    source?.assertCurrent();
  };
  current();
  if (ports.initializeProfiles) await ports.initializeProfiles();
  current();
  if (original) {
    const flight = original.prepare(current);
    const [result, settlement] = await Promise.allSettled([flight.result, flight.settlement]);
    if (settlement.status !== 'fulfilled' || !settlement.value.confirmed)
      throw new ManagementCommandError('held');
    if (result.status !== 'fulfilled') throw result.reason;
    source = result.value;
  }
  current();
  if (
    source &&
    (source.profile.profileId !== selected.profileId ||
      source.profile.configRevision !== selected.configRevision)
  )
    throw new ManagementCommandError('held');
  return source;
}

export async function prepareProviderProfileTarget(
  ports: ProviderManagementOperationPorts,
  raw: ProviderManagementProfile,
  assertOperation: () => void,
  supplied?: PreparedRuntimeSourceManagement
): Promise<PreparedManagementTarget> {
  const captured = structuredClone(raw);
  let source = supplied;
  const stable = () => {
    ports.assertCurrent();
    source?.assertCurrent();
    if (!managementValuesEqual(raw, captured)) throw new ManagementCommandError('held');
  };
  const current = () => {
    stable();
    assertOperation();
    stable();
  };
  source = await prepareSelectedManagementSource(
    ports,
    { profileId: raw.profileId, configRevision: raw.configRevision },
    current,
    source
  );
  current();
  if (source) {
    if (!managementValuesEqual(source.profile, raw)) throw new ManagementCommandError('conflict');
    ports.admitRuntimeSourceProfile(source.profile);
  } else ports.admitTeamProbeProfile(raw);
  let target: PreparedManagementTarget;
  if (raw.provider === 'claude') target = await ports.claude.prepareTarget(raw, current);
  else if (raw.provider === 'codex') target = await ports.codex.prepareTarget(raw, current);
  else {
    const profile = ports.select(raw.profileId, raw.configRevision);
    target = await ports.targets.prepare(
      profile,
      () => captureOpenCodeManagementCoordinates(profile),
      () => {
        stable();
        ports.assertTargetAvailable(profile);
        const selected = ports.profiles.get(profile.profileId);
        if (!selected || selected.configRevision !== profile.configRevision)
          throw new OpenCodeManagementError('profile-changed');
        if (!managementValuesEqual(profile, selected)) throw new ManagementCommandError('conflict');
      },
      current
    );
  }
  current();
  if (source) target.retainSourceOriginal(source);
  target.assertMatches(raw);
  return target;
}

export async function prepareProviderSelection(
  ports: ProviderManagementOperationPorts,
  profileId: string,
  configRevision: string,
  assertOperation: () => void,
  original?: ManagementTarget
): Promise<void> {
  const source = await prepareSelectedManagementSource(
    ports,
    { profileId, configRevision },
    assertOperation
  );
  assertOperation();
  if (source) ports.admitRuntimeSourceProfile(source.profile);
  ports.assertTargetAvailable({ profileId, configRevision });
  if (original && original.selectionFingerprintKdf === undefined) {
    ports.target(profileId, configRevision, original);
  } else if (source) {
    await ports.prepareProfileTarget(source.profile, assertOperation, source);
  } else if (ports.claude.has(profileId))
    await ports.claude.prepareSelection(profileId, configRevision, assertOperation);
  else if (ports.codex.has(profileId))
    await ports.codex.prepareSelection(profileId, configRevision, assertOperation);
  else await ports.prepareProfileTarget(ports.select(profileId, configRevision), assertOperation);
  assertOperation();
  source?.assertCurrent();
  if (
    original &&
    !(
      'kind' in original &&
      (original.kind === 'skill.mutation' || original.kind === 'extension.mutation')
    )
  )
    assertManagementTarget(original, ports.target(profileId, configRevision, original));
}

export async function prepareProviderProbeFileKey(
  captureMaterial: CaptureOpenCodeProbeAccountMaterial,
  options: {
    profile: OpenCodeManagementProfile;
    original: Readonly<StoredModelProbe>;
    readOriginal(): Readonly<StoredModelProbe>;
    isCurrent(): boolean;
    withAccountRead?: <T>(read: () => T) => T;
    preparedAuth?: PreparedOpenCodeV2Credential;
    preparedConfiguration?: PreparedOpenCodeConfigurationSource;
    preparedOrigin?: PreparedOpenCodeReadinessOrigin;
    retained?: RetainedOpenCodeProbeOriginal;
    provenance?: RetainedOpenCodeProbeOriginal;
    assertOperationOriginal?(): void;
  }
): Promise<PreparedModelFileKey | undefined> {
  options.assertOperationOriginal?.();
  const original = structuredClone(options.original);
  const provenance = options.provenance;
  if (provenance) {
    if (!RetainedOpenCodeProbeOriginal.is(provenance)) providerAccountHeld();
    provenance.assertIdentity(options.profile, original);
    provenance.assertCurrent(options.readOriginal);
  }
  if (original.nativeFileKeyWitness === undefined) return undefined;
  const captured: { value?: { source: DeferredOpenCodeV2FileKey; assertOriginal(): void } } = {};
  const capture = () => {
    captureMaterial(
      options.profile,
      original,
      options.isCurrent,
      original,
      original.localModelReadinessOrigin,
      undefined,
      undefined,
      (source, assertOriginal) => {
        captured.value = { source, assertOriginal };
      },
      options.preparedAuth,
      'model',
      options.retained,
      options.preparedConfiguration,
      options.preparedOrigin
    );
  };
  if (options.withAccountRead) options.withAccountRead(capture);
  else capture();
  const selected = captured.value;
  if (!selected || !original.context) providerAccountHeld();
  const assertOriginal = () => {
    const check = () => {
      options.assertOperationOriginal?.();
      if (!options.isCurrent()) providerAccountHeld();
      if (provenance) provenance.assertCurrent(options.readOriginal);
      else if (!managementValuesEqual(original, options.readOriginal())) providerAccountHeld();
      selected.assertOriginal();
    };
    if (options.withAccountRead) options.withAccountRead(check);
    else check();
  };
  assertOriginal();
  const proof = await AcceptedOpenCodeV2FileKey.retained(
    selected.source,
    original.nativeFileKeyWitness,
    assertOriginal
  );
  assertOriginal();
  if (!AcceptedOpenCodeV2FileKey.matches(proof, selected.source) || !proof.filesCurrent())
    providerAccountHeld();
  return Object.freeze({ commandId: original.commandId, context: original.context, proof });
}
