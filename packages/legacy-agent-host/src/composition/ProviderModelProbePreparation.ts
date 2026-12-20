import { bindPreparedReadinessOrigin, preparedReadinessOrigin } from '../adapters/providers/PreparedOpenCodeReadinessOrigin.js';
import { withCheckBracket } from '../adapters/fs/verificationPass.js';
import type {
  ProviderProbeProcessSelection,
  PreparedProviderProcessSelection,
  ProviderProcessPreparation,
} from './createHostProviderManagementComposition.js';
export type {
  ProviderProbeProcessSelection,
  PreparedProviderProcessSelection,
  ProviderProcessPreparation,
  CaptureProviderProcessPreparation,
} from './createHostProviderManagementComposition.js';
import type {
  ProviderManagementLifecyclePorts,
  ProviderProcessPreparationPorts,
} from './createHostProviderManagementComposition.js';
export type {
  ProviderManagementLifecyclePorts,
  ProviderProcessPreparationPorts,
} from './createHostProviderManagementComposition.js';
import { ManagementCommandError } from '../management/commandRecords.js';
import { z } from 'zod';
import type { LocalModelReadinessOrigin } from '../management/commandRecords.js';
import { nativeLocalReadinessPurpose } from '../management/commandRecords.js';
import type {
  ModelProbeInput,
  ModelProbePreparation,
  NativeModelProbe,
  NativeModelProbePurpose,
} from '../management/ModelProbeOwner.js';
import type { OpenCodeManagementProfile } from '../management/profile.js';
import type { RegisteredProcessRootSource } from '../process/registeredProcessContracts.js';
import { OpenCodeManagementHost } from '../adapters/providers/OpenCodeManagementHost.js';
import { prepareOpenCodeOAuthConversation } from './prepareOpenCodeOAuthConversation.js';
import type { OAuthStart } from '../management/commandRecords.js';

import { withOpenCodeModelLimits } from '../adapters/providers/withOpenCodeModelLimits.js';
import { selectedOpenCodeManagedLimits } from './openCodeManagedPreferences.js';
import { readOpenCodeCatalog } from '../adapters/providers/readOpenCodeCatalog.js';
import { createOpenCodeV2ModelProbe } from '../adapters/providers/OpenCodeV2ModelProbe.js';
import { createV1CoordinationProbe } from '../adapters/providers/OpenCodeCoordinationProbe.js';
import type { OpenCodeV1Coordination } from '../adapters/providers/OpenCodeCoordinationProbe.js';
import { createOpenCodeLocalModelReadiness } from '../adapters/providers/OpenCodeLocalModelReadiness.js';
import type { NativeReadinessCoordination } from '../adapters/providers/OpenCodeLocalModelReadiness.js';
import { closeCoordinationByDeadline } from '../adapters/providers/OpenCodeCoordinationEndpoint.js';
import type { AcceptedOpenCodeV2FileKey } from '../adapters/providers/OpenCodeV2SelectedFileKey.js';
import { PreparedManagementTarget } from '../management/PreparedManagementTarget.js';
import { PreparedOpenCodeAccount } from '../adapters/providers/PreparedOpenCodeAccount.js';
import { managementDigest, managementValuesEqual } from '../management/identity.js';
import { prepareOpenCodeProbeAccount } from './openCodeProbeAccount.js';
import { observeOpenCodeV1Account } from './observeOpenCodeV1Account.js';
import { providerManagementProfileSchema } from '../management/profile.js';
import type { ProviderManagementProfile } from '../management/profile.js';
import { runtimeSourceProcessOriginSchema } from './runtimeSourceProcessOrigin.js';
import type { RuntimeSourceProcessOrigin } from './runtimeSourceProcessOrigin.js';

import { assertOpenCodeV2NativeModel } from './openCodeV2ModelSelection.js';
import type { RuntimeLauncherSourceOriginal } from './captureRuntimeProcessOrigin.js';

type ProcessSelection = ProviderProbeProcessSelection;

type PreparedProbeAdmission = Readonly<{
  account: PreparedOpenCodeAccount | undefined;
  prepare: ModelProbePreparation;
}>;

/** Capture the complete operation before delegating to the coordinator's existing owners. */
export async function prepareTeamModelProbeAdmission(
  raw: ProviderManagementProfile,
  input: ModelProbeInput,
  assertOperation: () => void,
  ports: {
    prepareProcess(
      profile: ProviderManagementProfile,
      current: () => void,
      source?: RuntimeSourceProcessOrigin,
      original?: RuntimeLauncherSourceOriginal
    ): Promise<PreparedProviderProcessSelection>;
    prepareAdmission(
      input: ModelProbeInput,
      current: () => void,
      purpose?: NativeModelProbePurpose,
      origin?: LocalModelReadinessOrigin,
      selection?: ProviderProbeProcessSelection
    ): Promise<PreparedProbeAdmission>;
  },
  source?: RuntimeSourceProcessOrigin,
  purpose?: NativeModelProbePurpose,
  origin?: LocalModelReadinessOrigin,
  launcherSource?: RuntimeLauncherSourceOriginal
): Promise<PreparedProbeAdmission> {
  const profile = providerManagementProfileSchema.parse(structuredClone(raw));
  const capturedSource =
    source === undefined
      ? undefined
      : runtimeSourceProcessOriginSchema.parse(structuredClone(source));
  const original = structuredClone({ input, purpose, origin });
  if (
    original.input.profileId !== profile.profileId ||
    original.input.configRevision !== profile.configRevision
  )
    throw new ManagementCommandError('conflict');
  if (profile.provider === 'opencode' && profile.nativeGeneration === 'v2')
    assertOpenCodeV2NativeModel(profile, original.input);
  const process = await ports.prepareProcess(
    profile,
    assertOperation,
    capturedSource,
    launcherSource
  );
  process.assertCurrent();
  assertOperation();
  const selected =
    profile.provider === 'opencode'
      ? { ...original.input, modelId: `${original.input.providerId}/${original.input.modelId}` }
      : original.input;
  const admitted = await ports.prepareAdmission(
    selected,
    assertOperation,
    original.purpose,
    original.origin,
    process
  );
  assertOperation();
  const prepare: ModelProbePreparation = (next, current, nextPurpose, nextOrigin) => {
    if (!managementValuesEqual({ input: next, purpose: nextPurpose, origin: nextOrigin }, original))
      throw new ManagementCommandError('conflict');
    process.assertCurrent();
    return admitted.prepare(selected, current, nextPurpose, nextOrigin);
  };
  return { ...admitted, prepare: bindPreparedReadinessOrigin(prepare, preparedReadinessOrigin(admitted.prepare)) };
}

export function createProviderModelProbePorts(
  profile: OpenCodeManagementProfile,
  input: ModelProbeInput,
  captureTarget: () => PreparedManagementTarget,
  ports: Omit<ProviderModelProbePreparationPorts, 'assertCurrent' | 'captureTargetCurrent'>
): ProviderModelProbePreparationPorts {
  if (
    input.modelContext !== undefined ||
    (profile.nativeGeneration !== 'v2' &&
      input.effort !== undefined &&
      input.effort !== profile.variant)
  )
    throw new ManagementCommandError('invalid');
  const target = captureTarget();
  return {
    ...ports,
    assertCurrent: () => target.assertMatches(profile),
    captureTargetCurrent: (current) => () => {
      try {
        if (
          input.profileId !== target.target.profileId ||
          input.configRevision !== target.target.configRevision
        )
          return false;
        return target.observeCurrent(profile, current);
      } catch {
        return false;
      }
    },
  };
}

export interface ProviderModelProbePreparationPorts {
  processCustody: RegisteredProcessRootSource | undefined;
  assertCurrent(): void;
  captureTargetCurrent(current: () => boolean): () => boolean;
  withHost(
    operation: { deadline: number; signal: AbortSignal; commandId: string; isCurrent(): boolean },
    action: (
      host: OpenCodeManagementHost,
      options: { signal: AbortSignal; timeoutMs: number }
    ) => Promise<boolean>
  ): Promise<boolean>;
  createHost(
    profile: OpenCodeManagementProfile,
    coordination?: OpenCodeV1Coordination
  ): OpenCodeManagementHost;
  retireHost(host: OpenCodeManagementHost): Promise<boolean>;
  beginReplacement(): void;
  publishHost(host: OpenCodeManagementHost): void;
  endReplacement(): void;
}

type PreparedProbeAccount = Readonly<{
  target: PreparedManagementTarget;
  account: PreparedOpenCodeAccount;
}>;

/** Known account material is prepared before the original owner attaches or durably admits work. */
export async function prepareOpenCodeModelProbeAdmission(
  profile: OpenCodeManagementProfile,
  input: ModelProbeInput,
  target: PreparedManagementTarget,
  ports: ProviderModelProbePreparationPorts,
  assertOperationOriginal: () => void,
  purpose?: NativeModelProbePurpose,
  origin?: LocalModelReadinessOrigin
): Promise<PreparedProbeAdmission> {
  const original = structuredClone({ input, purpose, origin });
  const current = () => {
    try {
      ports.assertCurrent();
      target.assertMatches(profile);
      return true;
    } catch {
      return false;
    }
  };
  const check = () => {
    assertOperationOriginal();
    if (!current() || !managementValuesEqual({ input, purpose, origin }, original))
      throw new ManagementCommandError('held');
  };
  check();
  const account = await prepareOpenCodeProbeAccount({
    profile,
    input,
    inputMode: 'probe',
    target,
    isCurrent: current,
    assertOperationOriginal: check,
    ...(profile.nativeGeneration !== 'v2' ? {
      withAccountRead: <T>(read: () => T) => observeOpenCodeV1Account(target, profile, current, read),
    } : {}),
    ...(origin ? { capturedOrigin: origin } : {}),
  });
  check();
  let consumed = false;
  const prepare: ModelProbePreparation = (next, ownerCurrent, nextPurpose, nextOrigin) => {
    if (
      consumed ||
      !target.observeCurrent(profile, () => {
        if (
          !current() ||
          !ownerCurrent() ||
          !managementValuesEqual(
            { input: next, purpose: nextPurpose, origin: nextOrigin },
            original
          )
        )
          return false;
        account.assertCurrent();
        return true;
      })
    )
      throw new ManagementCommandError('held');
    consumed = true;
    return prepareOpenCodeModelProbe(
      profile,
      next,
      ownerCurrent,
      ports,
      nextPurpose,
      undefined,
      nextOrigin,
      { target, account }
    );
  };
  check();
  return Object.freeze({ account: account.hasAccount() ? account : undefined,
    prepare: bindPreparedReadinessOrigin(prepare, account.readinessOrigin) });
}

/** Preparation only. The Coordinator retains the admitted process selection, queue and cache. */
export function prepareOpenCodeModelProbe(
  profile: OpenCodeManagementProfile,
  input: ModelProbeInput,
  isCurrent: () => boolean,
  ports: ProviderModelProbePreparationPorts,
  purpose?: NativeModelProbePurpose,
  observeProvider?: (provider: unknown, fileProof?: AcceptedOpenCodeV2FileKey) => boolean,
  origin?: LocalModelReadinessOrigin,
  prepared?: PreparedProbeAccount
): NativeModelProbe {
  if (
    !prepared ||
    !(prepared.target instanceof PreparedManagementTarget) ||
    !(prepared.account instanceof PreparedOpenCodeAccount)
  )
    throw new ManagementCommandError('held');
  const { target, account } = prepared;
  if (
    !target.observeCurrent(profile, () => {
      if (!isCurrent()) return false;
      account.assertTarget(target);
      return true;
    })
  )
    throw new ManagementCommandError('held');
  if (purpose === nativeLocalReadinessPurpose) {
    const model = input.modelId.startsWith(input.providerId + '/')
      ? input.modelId
      : input.providerId + '/' + input.modelId;
    const limits =
      profile.nativeGeneration === 'v2'
        ? undefined
        : (input.limits ?? selectedOpenCodeManagedLimits(profile.managedPreferences, model));
    const selected = { ...input, ...(limits ? { limits } : {}) };
    return createOpenCodeLocalModelReadiness(
      profile,
      selected,
      isCurrent,
      {
        ordinary: (observe, current) =>
          prepareOpenCodeModelProbe(
            profile,
            selected,
            current,
            ports,
            undefined,
            observe,
            undefined,
            prepared
          ),
        coordination: (provider, key, current) =>
          profile.nativeGeneration === 'v2'
            ? createOpenCodeV2ModelProbe(profile, selected, current, {
                target: prepared.target,
                account: prepared.account,
                ...(ports.processCustody ? { processCustody: ports.processCustody } : {}),
                coordination: true,
                readiness: { expectedProvider: provider },
              })
            : prepareCoordination(profile, selected, current, ports, {
                provider,
                ...(key === undefined ? {} : { key }),
              }),
      },
      origin,
      prepared
    );
  }
  if (profile.nativeGeneration === 'v2') {
    return createOpenCodeV2ModelProbe(profile, input, ports.captureTargetCurrent(isCurrent), {
      target: prepared.target,
      account: prepared.account,
      ...(ports.processCustody ? { processCustody: ports.processCustody } : {}),
      ...(purpose ? { coordination: true } : {}),
      ...(observeProvider ? { readiness: { observeProvider } } : {}),
    });
  }
  const timeoutMs = profile.modelProbeTimeoutMs ?? 90000;
  let deadline = Date.now() + timeoutMs;
  let host: OpenCodeManagementHost | undefined;
  const qualifiedModel = input.modelId.startsWith(input.providerId + '/')
    ? input.modelId
    : `${input.providerId}/${input.modelId}`;
  const limits =
    input.limits ?? selectedOpenCodeManagedLimits(profile.managedPreferences, qualifiedModel);
  if (purpose) {
    const coordination = prepareCoordination(
      profile,
      { ...input, ...(limits ? { limits } : {}) },
      isCurrent,
      ports
    );
    if (!coordination) throw new ManagementCommandError('held');
    return coordination;
  }
  if (!limits)
    return {
      timeoutMs,
      run: (signal, originalDeadline) => {
        if (observeProvider) {
          if (originalDeadline === undefined) throw new ManagementCommandError('invalid');
          deadline = originalDeadline;
        }
        return ports.withHost(
          { deadline, signal, commandId: input.commandId, isCurrent },
          (selected, options) => {
            host = selected;
            return selected.probeModel(
              {
                providerId: input.providerId,
                modelId: input.modelId,
                ...(profile.variant === undefined ? {} : { variant: profile.variant }),
              },
              options.signal,
              options.timeoutMs,
              isCurrent,
              observeProvider ? { deadline, observeProvider } : undefined
            );
          }
        );
      },
      close: () => {
        const work = host ? ports.retireHost(host) : Promise.resolve(true);
        return observeProvider ? closeCoordinationByDeadline(work, deadline) : work;
      },
    };
  // Construction allocates no process. Durable admission must precede native calls.
  const limited = ports.createHost(withOpenCodeModelLimits(profile, { ...input, limits }));
  return {
    timeoutMs,
    run: (signal, originalDeadline) => {
      if (observeProvider) {
        if (originalDeadline === undefined) throw new ManagementCommandError('invalid');
        deadline = originalDeadline;
      }
      return ports.withHost(
        { deadline, signal, commandId: input.commandId, isCurrent },
        async (selected, options) => {
          host = selected;
          ports.beginReplacement();
          const catalog = await selected.run(
            (client) => readOpenCodeCatalog(client, input, input.providerId),
            observeProvider ? { ...options, deadline } : options
          );
          if (!isCurrent()) throw new ManagementCommandError('held');
          const provider = catalog.providers.find((row) => row.providerId === input.providerId);
          const modelId = input.modelId.startsWith(input.providerId + '/')
            ? input.modelId.slice(input.providerId.length + 1)
            : input.modelId;
          if (
            !provider ||
            (input.limits && !provider.configuredAuthless) ||
            !provider.models.some((row) => row.modelId === modelId) ||
            !(await ports.retireHost(selected))
          )
            throw new ManagementCommandError('held');
          options.signal.throwIfAborted();
          ports.assertCurrent();
          if (!isCurrent() || Date.now() >= deadline) throw new ManagementCommandError('held');
          ports.publishHost(limited);
          return limited.probeModel(
            {
              providerId: input.providerId,
              modelId: input.modelId,
              limits,
              ...(profile.variant === undefined ? {} : { variant: profile.variant }),
            },
            options.signal,
            deadline - Date.now(),
            isCurrent,
            observeProvider ? { deadline, observeProvider } : undefined
          );
        }
      );
    },
    close: async () => {
      const closed = await Promise.all([
        host ? ports.retireHost(host) : Promise.resolve(true),
        ports.retireHost(limited),
      ]);
      if (closed.every(Boolean)) ports.endReplacement();
      return closed.every(Boolean);
    },
  };
}

function prepareCoordination(
  profile: OpenCodeManagementProfile,
  input: ModelProbeInput,
  isCurrent: () => boolean,
  ports: ProviderModelProbePreparationPorts,
  general?: { provider: Record<string, unknown>; key?: string }
): NativeReadinessCoordination | undefined {
  const current = ports.captureTargetCurrent(isCurrent);
  const selected = input.limits
    ? withOpenCodeModelLimits(profile, { ...input, limits: input.limits })
    : profile;
  return createV1CoordinationProbe(
    selected,
    input,
    current,
    {
      withHost: (operation, action) => ports.withHost(operation, action),
      create: (derived, coordination) => ports.createHost(derived, coordination),
      retire: (host) => ports.retireHost(host),
      begin: () => ports.beginReplacement(),
      publish: (host) => ports.publishHost(host),
      release: () => ports.endReplacement(),
    },
    general
  );
}

export function createProviderManagementHost(
  ports: ProviderManagementLifecyclePorts,
  profile: OpenCodeManagementProfile,
  selection: ProcessSelection,
  coordination?: OpenCodeV1Coordination
): OpenCodeManagementHost {
  const isCurrent = () => {
    if (ports.sealed) return false;
    try {
      ports.assertWriter();
      selection.assertCurrent();
      return true;
    } catch {
      return false;
    }
  };
  const host = new OpenCodeManagementHost(
    profile,
    {
      isCurrent,
      canAllocate: isCurrent,
    },
    {
      ...(selection.createProcess ? { createProcess: selection.createProcess } : {}),
      ...(coordination ? { coordination } : {}),
    }
  );
  ports.hostSelections.set(host, selection.identity);
  return host;
}

export async function retireProviderManagementHost(
  ports: ProviderManagementLifecyclePorts,
  profileId: string,
  host: OpenCodeManagementHost
): Promise<boolean> {
  let clean = false;
  try {
    clean = await host.close();
  } catch {
    /* Unconfirmed writer stays captured and held. */
  }
  if (clean && ports.hosts.get(profileId) === host) ports.hosts.delete(profileId);
  return clean;
}

export function prepareProviderManagementOAuth(
  ports: ProviderManagementLifecyclePorts,
  input: OAuthStart,
  selection?: ProcessSelection
) {
  if (ports.captureProcessPreparation && !selection) throw new ManagementCommandError('held');
  selection?.assertCurrent();
  if (ports.claude.has(input.profileId))
    return ports.claudeAuth.prepare(input, selection?.createProcess);
  if (ports.codex.has(input.profileId))
    return ports.codex.prepareLogin(input, selection?.createProcess);
  const profile = ports.select(input.profileId, input.configRevision);
  return prepareOpenCodeOAuthConversation(profile, input, {
    withHost: (operation, action) =>
      ports.withV1Host(
        profile,
        { ...operation, ...(selection ? { processSelection: selection } : {}) },
        action
      ),
    retireHost: (host) => ports.retireHost(profile.profileId, host),
  });
}

export function selectProviderProcess(
  ports: ProviderProcessPreparationPorts,
  profile: ProviderManagementProfile,
  origin?: RuntimeSourceProcessOrigin
): ProcessSelection {
  if (ports.captureProcessPreparation) throw new ManagementCommandError('held');
  if (origin && !ports.captureProcess) throw new ManagementCommandError('held');
  const original = structuredClone({ profile, origin });
  return {
    createProcess: ports.captureProcess?.(profile, origin) ?? ports.createProcess,
    identity: managementDigest(origin ?? null),
    assertCurrent: () => {
      ports.assertCurrent();
      if (!managementValuesEqual({ profile, origin }, original))
        throw new ManagementCommandError('held');
    },
  };
}

export function selectProviderProfile(
  ports: ProviderProcessPreparationPorts,
  input: {
    profileId: string;
    configRevision: string;
  }
): ProviderManagementProfile | undefined {
  ports.assertCurrent();
  if (ports.claude.has(input.profileId))
    return ports.claude.selectedProfile(input.profileId, input.configRevision);
  if (ports.codex.has(input.profileId))
    return ports.codex.selectedProfile(input.profileId, input.configRevision);
  const profile = ports.profiles.get(input.profileId);
  if (profile && profile.configRevision !== input.configRevision)
    throw new ManagementCommandError('conflict');
  return profile;
}

export function captureProviderNativeSelection(
  ports: ProviderProcessPreparationPorts,
  input: { profileId: string; configRevision: string },
  raw = ports.selectedProfile(input),
  source?: RuntimeLauncherSourceOriginal,
  expectedOrigin?: RuntimeSourceProcessOrigin
): ProviderProcessPreparation {
  ports.assertCurrent();
  if (ports.captureProcessPreparation)
    return ports.captureProcessPreparation(input, raw, source, expectedOrigin);
  if (!raw) throw new ManagementCommandError('held');
  const profile = providerManagementProfileSchema.parse(structuredClone(raw));
  const process: ProcessSelection =
    profile.provider === 'opencode' && profile.nativeGeneration === 'v2'
      ? {
          createProcess: undefined,
          identity: managementDigest(null),
          assertCurrent: () => ports.assertCurrent(),
        }
      : ports.selectProcess(profile, expectedOrigin);
  return {
    prepare: async (assertOperation, prepareTarget, parentDeadline) => {
      const cutoff =
        typeof parentDeadline === 'function' ? parentDeadline(profile) : parentDeadline;
      const check = () => {
        assertOperation();
        process.assertCurrent();
        if (cutoff !== undefined && Date.now() >= cutoff) throw new ManagementCommandError('held');
      };
      check();
      await prepareTarget(profile, check);
      check();
      return { ...process, profile };
    },
  };
}

export function prepareProviderNativeSelection(
  ports: ProviderProcessPreparationPorts,
  input: { profileId: string; configRevision: string },
  current: () => void,
  raw?: ProviderManagementProfile,
  source?: RuntimeLauncherSourceOriginal,
  expectedOrigin?: RuntimeSourceProcessOrigin,
  parentDeadlineMs?: number
): Promise<PreparedProviderProcessSelection> {
  const original = ports.captureNativeSelection(input, raw, source, expectedOrigin);
  return original.prepare(
    current,
    (profile, check, preparedSource) => ports.prepareProfileTarget(profile, check, preparedSource),
    parentDeadlineMs
  );
}

export function prepareProviderNativeProbe(
  ports: ProviderProcessPreparationPorts,
  input: ModelProbeInput,
  isCurrent: () => boolean,
  purpose?: NativeModelProbePurpose,
  selection?: ProcessSelection
): NativeModelProbe {
  if (purpose) throw new ManagementCommandError('invalid');
  if (ports.captureProcessPreparation && !selection) throw new ManagementCommandError('held');
  selection?.assertCurrent();
  // One check bracket: selection and operation guards share their draft and header checks.
  // Alone it returns false on any refusal; nested in a launch guard's bracket, a refusal in the
  // closing check throws from that guard instead, and the launch is refused either way.
  const current = () => {
    try {
      return withCheckBracket(() => { selection?.assertCurrent(); return isCurrent(); });
    } catch {
      return false;
    }
  };
  if (ports.claude.has(input.profileId))
    return ports.claude.prepareProbe(input, current, selection?.createProcess);
  if (ports.codex.has(input.profileId))
    return ports.codex.prepareProbe(input, current, selection?.createProcess);
  // OpenCode always supplies its preclaim account capability through an admitted factory.
  throw new ManagementCommandError('held');
}

export async function prepareProviderProbeAdmission(
  ports: ProviderProcessPreparationPorts,
  input: ModelProbeInput,
  assertOperation: () => void,
  purpose?: NativeModelProbePurpose,
  origin?: LocalModelReadinessOrigin,
  selection?: ProcessSelection
) {
  const process = selection ?? (await ports.prepareNativeSelection(input, assertOperation));
  process.assertCurrent();
  assertOperation();
  if (ports.claude.has(input.profileId) || ports.codex.has(input.profileId)) {
    let consumed = false;
    const original = structuredClone({ input, purpose, origin });
    const prepare: ModelProbePreparation = (next, current, nextPurpose, nextOrigin) => {
      if (
        consumed ||
        !current() ||
        !managementValuesEqual({ input: next, purpose: nextPurpose, origin: nextOrigin }, original)
      )
        throw new ManagementCommandError('held');
      consumed = true;
      process.assertCurrent();
      return ports.prepareProbe(next, current, nextPurpose, process);
    };
    return { prepare, account: undefined };
  }
  const profile = ports.select(input.profileId, input.configRevision);
  return prepareOpenCodeModelProbeAdmission(
    profile,
    input,
    ports.targets.current(profile),
    ports.probePorts(profile, input, profile.nativeGeneration === 'v2' ? undefined : process),
    assertOperation,
    purpose,
    origin
  );
}

export function readProviderNativeMetadata(
  ports: ProviderProcessPreparationPorts,
  operation: 'claude.metadata' | 'claude.auth' | 'codex.metadata',
  raw: unknown,
  assertOperation: () => void
) {
  return ports.retainPreparation(async () => {
    const captured = structuredClone(raw);
    const input = z.object({ profileId: z.string(), configRevision: z.string() }).parse(captured);
    const selection = await ports.prepareNativeSelection(input, assertOperation);
    const connection = operation === 'claude.auth' && selection.profile.provider === 'claude'
      ? ports.claude.captureConnection(selection.profile.claudeConnection) : undefined;
    selection.assertCurrent();
    assertOperation();
    const value =
      operation === 'claude.metadata'
        ? await ports.claude.read(captured, selection.createProcess)
        : operation === 'claude.auth'
          ? await ports.claudeAuth.read(captured, selection.createProcess, connection)
          : await ports.codex.read(captured, selection.createProcess);
    selection.assertCurrent();
    assertOperation();
    return value;
  });
}

export function createCapturedProviderProbePorts(
  ports: ProviderProcessPreparationPorts,
  profile: OpenCodeManagementProfile,
  input: ModelProbeInput,
  processSelection?: ProcessSelection
): ProviderModelProbePreparationPorts {
  return createProviderModelProbePorts(profile, input, () => ports.targets.current(profile), {
    processCustody: ports.processCustody,
    withHost: (operation, action) => {
      if (!processSelection) throw new ManagementCommandError('invalid');
      return ports.withV1Host(profile, { ...operation, processSelection }, action);
    },
    createHost: (derived, coordination) => {
      if (!processSelection) throw new ManagementCommandError('invalid');
      return ports.createHost(derived, processSelection, coordination);
    },
    retireHost: (host) => ports.retireHost(profile.profileId, host),
    beginReplacement: () => {
      ports.replacing.add(profile.profileId);
    },
    publishHost: (host) => {
      ports.hosts.set(profile.profileId, host);
    },
    endReplacement: () => {
      ports.replacing.delete(profile.profileId);
    },
  });
}

export function prepareCapturedTeamProbeAdmission(
  ports: ProviderProcessPreparationPorts,
  raw: ProviderManagementProfile,
  input: ModelProbeInput,
  assertOperation: () => void,
  source?: RuntimeSourceProcessOrigin,
  purpose?: NativeModelProbePurpose,
  origin?: LocalModelReadinessOrigin,
  launcherSource?: RuntimeLauncherSourceOriginal,
  parentDeadlineMs?: number
) {
  return ports.retainPreparation(() =>
    prepareTeamModelProbeAdmission(
      raw,
      input,
      assertOperation,
      {
        prepareProcess: (profile, current, origin, original) =>
          ports.prepareNativeSelection(
            profile,
            current,
            profile,
            original,
            origin,
            parentDeadlineMs
          ),
        prepareAdmission: (selected, current, kind, origin, process) =>
          ports.prepareProbeAdmission(selected, current, kind, origin, process),
      },
      source,
      purpose,
      origin,
      launcherSource
    )
  );
}
