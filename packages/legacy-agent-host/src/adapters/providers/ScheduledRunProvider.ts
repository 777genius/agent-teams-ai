import { createClaudeDriverFactory } from '@agent-teams/provider-implementations/claude';
import { isDeepStrictEqual } from 'node:util';
import {
  captureCodexExtraArgs,
  createCodexDriverFactory,
} from '@agent-teams/provider-implementations/codex';
import { capturedMcpSourceCurrent } from '../../mcp-catalog/capturedSource.js';
import { capturedMcpServersSchema } from '../../mcp-catalog/capturedServer.js';
import { capturedNativeProcessFactory, capturedRuntimeTransportCurrent, capturedRuntimeTransportEnvironment } from './capturedNativeProcessFactory.js';
import { ClaudeSubagentLogProjection } from './ClaudeSubagentLogProjection.js';
import { codexByteTransport } from './codexByteTransport.js';
import { codexExternalMcpPolicy, codexIsolatedMcpPolicyArgs } from './codexMcpPolicy.js';
import { observeMemberProcessStderr } from './observeMemberProcessStderr.js';
import { readCodexMcpCatalog } from './readCodexMcpCatalog.js';
import { captureRuntimeMcp } from '../../composition/captureRuntimeMcp.js';
import {
  loadCapturedRuntimeMcpRecipe,
  prepareCapturedRuntimeLauncher,
  prepareCapturedRuntimeMcpRecipes,
} from '../../composition/capturedRuntimeMcpRecipes.js';
import { PreparedRuntimeProfileIdentity } from '../../composition/PreparedRuntimeRecipeTemplates.js';
import { PreparedClaudeConnection } from '../../management/claudeConnection.js';
import { RuntimeOwnerError } from '../../runtime/contracts.js';
import type {
  ClaudeConfig,
  ClaudeSubagentPort,
} from '@agent-teams/provider-implementations/claude';
import type { DriverFactory, OpenConfig, Session } from '@agent-teams/provider-session-contracts';
import type { RuntimeMemberProfile } from '../../composition/runtimeProfile.js';
import type { ProcessCustody } from '../../composition/processCustody.js';
import type {
  RuntimeBinding,
  RuntimeOpenPreparationContext,
  RuntimePreparedOpen,
} from '../../runtime/contracts.js';
import type {
  HostWindowsLaunch,
  PreparedHostLauncher,
} from '../../owned-process/HostWindowsLaunch.js';
import type { RuntimeSourceProcessOrigin } from '../../composition/runtimeSourceProcessOrigin.js';
import type { RuntimeProcessOutput } from '../../runtime/providerActivityContracts.js';
import type {
  PreparedScheduledRun,
  ScheduledRunSelection,
} from '../../composition/scheduledRunCapture.js';

export interface ScheduledRunProviderContext {
  profile: RuntimeMemberProfile;
  request: OpenConfig;
  binding: RuntimeBinding;
  subagents?: ClaudeSubagentPort;
  disallowedTools?: readonly string[];
  processCustody?: ProcessCustody;
  retainedWindowsLaunch?: HostWindowsLaunch;
  preparedLauncher?: PreparedHostLauncher;
  processOrigin?: RuntimeSourceProcessOrigin;
  runtimeTransport?: import('../../management/runtimeTransport.js').PreparedRuntimeTransport;
  claudeConnection?: PreparedClaudeConnection;
  observeProcessOutput?: (observation: RuntimeProcessOutput) => void;
  isCurrent(): boolean;
  onProgress(): void;
}
export interface ScheduledRunProvider {
  factory: DriverFactory;
  seal(): void;
  cleanup(): Promise<boolean>;
}

function scheduledClaudeConnectionCurrent(
  profile: RuntimeMemberProfile, connection?: PreparedClaudeConnection
): boolean {
  try {
    if (profile.provider !== 'claude' || !profile.claudeConnection) return connection === undefined;
    if (!(connection instanceof PreparedClaudeConnection) || !connection.matches(profile.claudeConnection)) return false;
    connection.assertScope(profile.cwd);
    return true;
  } catch { return false; }
}

/** The same ActiveRun owns this whole callback before Runtime publishes its opening claim. */
export async function prepareScheduledRunProvider(options: {
  request: OpenConfig;
  context: RuntimeOpenPreparationContext;
  selection: ScheduledRunSelection;
  prepared: PreparedScheduledRun;
  assertCurrent(): void;
  assertObservationCurrent(): void;
  withAuthority<T>(action: () => T): T;
  subagents(profile: RuntimeMemberProfile): ClaudeSubagentPort | undefined;
  retainProvider(provider: ScheduledRunProvider): void;
  observeProcessOutput(observation: RuntimeProcessOutput, assertSourceCurrent: () => void): void;
  onProgress(): void;
  processCustody?: ProcessCustody;
  retainedWindowsLaunch?: HostWindowsLaunch;
  captureRuntimeTransport?: import('../../composition/scheduledRunCapture.js').ScheduledRunPreparationPorts['captureRuntimeTransport'];
  captureClaudeConnection?: import('../../composition/scheduledRunCapture.js').ScheduledRunPreparationPorts['captureClaudeConnection'];
  createProvider?(context: ScheduledRunProviderContext): ScheduledRunProvider;
}): Promise<RuntimePreparedOpen> {
  const { selection, prepared, context } = options;
  const request = structuredClone(options.request),
    binding = structuredClone(selection.binding);
  const checkOriginal = () => {
    options.assertCurrent();
    context.assertCurrent();
    if (
      !isDeepStrictEqual(options.request, request) ||
      !isDeepStrictEqual(context.binding, binding) ||
      !isDeepStrictEqual(selection.config, request)
    )
      throw new RuntimeOwnerError('hold');
    selection.assertOriginal();
    prepared.assertCurrent();
  };
  checkOriginal();
  const base = prepared.profile;
  const claudeConnection = base.provider === 'claude' && base.claudeConnection
    ? options.captureClaudeConnection?.(base.claudeConnection) : undefined;
  const check = () => {
    checkOriginal();
    if (!scheduledClaudeConnectionCurrent(base, claudeConnection)) throw new RuntimeOwnerError('hold');
  };
  check();
  const runtimeTransport = base.runtimeTransport
    ? options.captureRuntimeTransport?.(base.runtimeTransport) : undefined;
  if (!capturedRuntimeTransportCurrent(base, runtimeTransport)) throw new RuntimeOwnerError('hold');
  const baseIdentity = await PreparedRuntimeProfileIdentity.prepareDerived({
    profile: base,
    previous: prepared.recipeIdentity,
    assertCurrent: prepared.assertCurrent,
    assertPreparationCurrent: check,
  });
  check();
  const [selected] = captureRuntimeMcp({
    recipes: [base],
    savedCwd: base.cwd,
    members: [{ role: 'lead', settings: {} }],
  });
  if (!selected) throw new RuntimeOwnerError('hold');
  const assertMaterialOriginal = () => {
    selection.assertOriginal();
    prepared.assertCurrent();
    if (!capturedMcpSourceCurrent(selected) || !capturedRuntimeTransportCurrent(selected, runtimeTransport) ||
      !scheduledClaudeConnectionCurrent(selected, claudeConnection))
      throw new RuntimeOwnerError('hold');
  };
  const selectedIdentity = await PreparedRuntimeProfileIdentity.prepareDerived({
    profile: selected,
    previous: baseIdentity,
    assertCurrent: assertMaterialOriginal,
    assertPreparationCurrent: check,
  });
  check();
  let qualifiedLauncher: Awaited<ReturnType<typeof prepareCapturedRuntimeLauncher>> | undefined;
  const prepareLauncher = async () => {
    check();
    selectedIdentity.assertCurrent();
    if (!options.retainedWindowsLaunch) return;
    if (!qualifiedLauncher) {
      qualifiedLauncher = await prepareCapturedRuntimeLauncher({
        source: prepared.launcherSource,
        identity: prepared.identity,
        bridge: options.retainedWindowsLaunch,
        assertOriginal: () => {
          assertMaterialOriginal();
          selectedIdentity.assertCurrent();
        },
        assertPreparing: check,
        retainSettlement: (settlement) => context.retainSettlement(settlement),
      });
    }
    check();
    qualifiedLauncher.assertCurrent();
  };
  const [reference] = await prepareCapturedRuntimeMcpRecipes({
    store: selection.store,
    commandId: selection.capture.input.runId,
    baseRecipes: [base],
    selectedRecipes: [selected],
    profileIdentity: () => baseIdentity,
    templates: prepared.templates,
    ...(options.retainedWindowsLaunch
      ? { retainedWindowsLaunch: options.retainedWindowsLaunch }
      : {}),
    ...(options.retainedWindowsLaunch
      ? {
          prepareLauncher,
          preparedLauncher: () => {
            if (!qualifiedLauncher) throw new RuntimeOwnerError('hold');
            qualifiedLauncher.assertCurrent();
            return qualifiedLauncher.launcher;
          },
        }
      : {}),
    processOrigin: () => qualifiedLauncher?.processOrigin,
    ...(options.captureRuntimeTransport ? { captureRuntimeTransport: options.captureRuntimeTransport } : {}),
    assertCurrent: () => {
      check();
      selectedIdentity.assertCurrent();
    },
    withAuthority: options.withAuthority,
  });
  if (!reference) throw new RuntimeOwnerError('hold');
  check();
  const profile = loadCapturedRuntimeMcpRecipe(
    selection.store,
    selection.capture.input.runId,
    base,
    reference,
    false,
    baseIdentity
  );
  const originalProfile = structuredClone(profile);
  const assertNativeOriginal = () => {
    assertMaterialOriginal();
    if (
      !isDeepStrictEqual(request, selection.config) ||
      !isDeepStrictEqual(binding, selection.binding) ||
      !capturedMcpSourceCurrent(profile) ||
      !scheduledClaudeConnectionCurrent(profile, claudeConnection) ||
      !isDeepStrictEqual(profile, originalProfile) ||
      !isDeepStrictEqual(
        loadCapturedRuntimeMcpRecipe(
          selection.store,
          selection.capture.input.runId,
          base,
          reference,
          false,
          baseIdentity
        ),
        originalProfile
      )
    )
      throw new RuntimeOwnerError('hold');
  };
  const identity = await PreparedRuntimeProfileIdentity.prepareDerived({
    profile,
    previous: selectedIdentity,
    assertCurrent: assertNativeOriginal,
    assertPreparationCurrent: check,
  });
  check();
  // Existing artifacts skip catalog IO, but a fresh native open still qualifies before claim.
  await prepareLauncher();
  check();
  identity.assertCurrent();
  if (Buffer.byteLength(selection.capture.input.config.prompt) > profile.limits.inputBytes)
    throw new RuntimeOwnerError('invalid');
  let opened = false;
  return {
    assertCurrent() {
      check();
      identity.assertCurrent();
      qualifiedLauncher?.assertCurrent();
    },
    async open(value, assertAuthority) {
      if (opened || !isDeepStrictEqual(value, request)) throw new RuntimeOwnerError('hold');
      options.assertCurrent();
      assertAuthority?.();
      identity.assertCurrent();
      qualifiedLauncher?.assertCurrent();
      opened = true;
      const current = () => {
        try {
          options.assertCurrent();
          identity.assertCurrent();
          qualifiedLauncher?.assertCurrent();
          return true;
        } catch {
          return false;
        }
      };
      const assertProcessSource = () => {
        options.assertObservationCurrent();
        identity.assertCurrent();
        qualifiedLauncher?.assertCurrent();
        if (!isDeepStrictEqual(value, request)) throw new RuntimeOwnerError('hold');
      };
      const subagents = options.subagents(profile);
      const provider = (options.createProvider ?? createScheduledRunProvider)({
        profile,
        request,
        binding,
        ...(runtimeTransport ? { runtimeTransport } : {}),
        ...(claudeConnection ? { claudeConnection } : {}),
        ...(qualifiedLauncher?.processOrigin
          ? { processOrigin: qualifiedLauncher.processOrigin }
          : {}),
        ...(qualifiedLauncher ? { preparedLauncher: qualifiedLauncher.launcher } : {}),
        ...(subagents ? { subagents } : {}),
        ...(selection.capture.input.config.disallowedTools !== undefined
          ? { disallowedTools: [...selection.capture.input.config.disallowedTools] }
          : {}),
        ...(options.processCustody ? { processCustody: options.processCustody } : {}),
        ...(options.retainedWindowsLaunch
          ? { retainedWindowsLaunch: options.retainedWindowsLaunch }
          : {}),
        observeProcessOutput: (observation) => {
          try {
            assertProcessSource();
            options.observeProcessOutput(observation, assertProcessSource);
          } catch {
            /* Diagnostics never replace the original scheduled process outcome. */
          }
        },
        isCurrent: current,
        onProgress: options.onProgress,
      });
      options.retainProvider(provider);
      options.assertCurrent();
      identity.assertCurrent();
      qualifiedLauncher?.assertCurrent();
      assertAuthority?.();
      if (!isDeepStrictEqual(value, request)) throw new RuntimeOwnerError('hold');
      return provider.factory.open(value);
    },
  };
}

/** A finite standalone session: no Team MCP endpoint, hidden member, bootstrap or checkpoint. */
export function createScheduledRunProvider(
  context: ScheduledRunProviderContext
): ScheduledRunProvider {
  const { profile, request } = context;
  if (profile.provider === 'opencode') throw new Error('Scheduled standalone provider unsupported');
  if (!scheduledClaudeConnectionCurrent(profile, context.claudeConnection))
    throw new Error('Captured Claude connection unavailable');
  const launchProfile = context.claudeConnection
    ? { ...profile, environment: context.claudeConnection.environment(profile.environment) } : profile;
  let allocated = false;
  let sealed = false;
  const current = () => !sealed && context.isCurrent() && capturedMcpSourceCurrent(profile) &&
    capturedRuntimeTransportCurrent(profile, context.runtimeTransport) &&
    scheduledClaudeConnectionCurrent(profile, context.claudeConnection);
  const custody = capturedNativeProcessFactory(
    context.retainedWindowsLaunch,
    context.processOrigin,
    context.preparedLauncher,
    context.runtimeTransport
  )(launchProfile, current, context.processCustody);
  const launchEnvironment = capturedRuntimeTransportEnvironment(launchProfile, context.runtimeTransport);
  const childLogs = new ClaudeSubagentLogProjection(context.binding);
  const selected = (value: OpenConfig) =>
    current() &&
    JSON.stringify(value) === JSON.stringify(request) &&
    value.checkpointRef === undefined;
  const readCheckpoint = async () => undefined;
  let factory: DriverFactory;
  if (profile.provider === 'claude') {
    const externalMcp: ClaudeConfig['mcpServers'] = {};
    for (const [name, server] of Object.entries(
      capturedMcpServersSchema.parse(profile.capturedMcpServers ?? {})
    ))
      externalMcp[name] =
        server.type === 'stdio'
          ? {
              type: 'stdio',
              command: server.command,
              ...(server.args ? { args: [...server.args] } : {}),
              ...(server.env ? { env: { ...server.env } } : {}),
            }
          : {
              type: server.type,
              url: server.url,
              ...(server.headers ? { headers: { ...server.headers } } : {}),
            };
    const config: ClaudeConfig = {
      sessionRef: profile.sessionId,
      trustedBinding: `scheduled/${request.tenantId}/${request.projectId}/${request.sessionId}`,
      cwd: profile.cwd,
      model: profile.model,
      accountBinding: profile.accountBinding,
      executablePath: profile.executable.path,
      configRevision: profile.configRevision,
      environment: launchEnvironment,
      sessionPersistence: 'ephemeral',
      ...(profile.configNamespace ? { configNamespace: profile.configNamespace } : {}),
      ...(profile.extraArgs ? { extraArgs: [...profile.extraArgs] } : {}),
      nativeOptions: {
        ...(profile.nativeOptions?.permissionMode === undefined
          ? {}
          : { permissionMode: profile.nativeOptions.permissionMode }),
        ...(profile.nativeOptions?.allowDangerouslySkipPermissions === undefined
          ? {}
          : {
              allowDangerouslySkipPermissions:
                profile.nativeOptions.allowDangerouslySkipPermissions,
            }),
        ...(profile.nativeOptions?.settingSources === undefined
          ? {}
          : { settingSources: [...profile.nativeOptions.settingSources] }),
        ...(profile.nativeOptions?.effort === undefined
          ? {}
          : { effort: profile.nativeOptions.effort }),
        ...(profile.nativeOptions?.fastMode === undefined
          ? {}
          : { fastMode: profile.nativeOptions.fastMode }),
        ...(profile.nativeOptions?.context === undefined
          ? {}
          : { context: profile.nativeOptions.context }),
        ...(profile.nativeOptions?.projectInstructions?.append === undefined
          ? {}
          : { projectInstructions: { append: profile.nativeOptions.projectInstructions.append } }),
      },
      ...(context.subagents ? { subagents: context.subagents } : {}),
      nativeTools: [...new Set([...profile.nativeTools, ...(context.subagents ? ['Agent'] : [])])],
      autoAllowedTools: [...profile.autoAllowedTools],
      ...(context.disallowedTools !== undefined
        ? { disallowedTools: [...context.disallowedTools] }
        : {}),
      mcpServers: externalMcp,
      requiredTools: {},
      limits: { ...profile.limits },
      probe: async () => current(),
      sessionExists: async () => false,
      custody: {
        launch: (value) => {
          const child = custody.launch(value);
          observeMemberProcessStderr(child, context, value.args, launchEnvironment);
          return child;
        },
        confirmStopped: () => custody.confirmStopped(),
      },
    };
    factory = createClaudeDriverFactory({
      capabilities: ['session.conversation', ...(context.subagents ? ['session.subagents'] : [])],
      resolveConfiguration: async (value) => {
        if (allocated || !selected(value)) return undefined;
        allocated = true;
        return config;
      },
      readCheckpoint,
    });
  } else {
    const policy = codexExternalMcpPolicy(profile);
    const verifyMcpCatalog = async (signal?: AbortSignal) => {
      if (!policy) return current();
      const assertCurrent = () => {
        if (!current()) throw new Error('Scheduled source changed');
      };
      try {
        const observed = await readCodexMcpCatalog(
          profile,
          assertCurrent,
          signal,
          capturedNativeProcessFactory(
            context.retainedWindowsLaunch,
            context.processOrigin,
            context.preparedLauncher,
            context.runtimeTransport
          )
        );
        return current() && observed.digest === policy.catalog.digest;
      } catch {
        return false;
      }
    };
    factory = createCodexDriverFactory({
      capabilities: ['text', 'tools'],
      readCheckpoint,
      resolveConfiguration: async (value) => {
        if (allocated || !selected(value) || !(await verifyMcpCatalog())) return undefined;
        if (!selected(value)) return undefined;
        allocated = true;
        const args = [
          ...(policy ? codexIsolatedMcpPolicyArgs(policy) : []),
          'app-server',
          '--listen',
          'stdio://',
          ...captureCodexExtraArgs(profile.extraArgs),
        ];
        const child = custody.launch({ command: profile.executable.path, cwd: profile.cwd, args });
        observeMemberProcessStderr(child, context, args, launchEnvironment);
        return {
          binding: {
            tenantId: value.tenantId,
            projectId: value.projectId,
            sessionId: value.sessionId,
            generation: value.generation,
          },
          configRevision: profile.configRevision,
          protocolRevision: profile.protocolRevision,
          trustedBinding: `scheduled/${value.tenantId}/${value.projectId}/${value.sessionId}`,
          accountBinding: profile.accountBinding,
          transport: codexByteTransport(child),
          initialize: {
            clientInfo: { name: 'legacy-agent-host', version: '0.1.0' },
            capabilities: { experimentalApi: true },
          },
          threadParams: {
            ephemeral: true,
            cwd: profile.cwd,
            model: profile.model,
            approvalPolicy: profile.nativeOptions.approvalPolicy,
            sandbox: profile.nativeOptions.sandbox,
            ...(profile.nativeOptions.fastMode === true ? { serviceTier: 'fast' } : {}),
            ...(profile.nativeOptions.modelProvider
              ? { modelProvider: profile.nativeOptions.modelProvider }
              : {}),
            ...(profile.nativeOptions.developerInstructions
              ? { developerInstructions: profile.nativeOptions.developerInstructions }
              : {}),
          },
          ...(profile.nativeOptions.reasoningEffort
            ? { turnParams: { effort: profile.nativeOptions.reasoningEffort } }
            : {}),
          ...(policy ? { mcpPolicy: policy, verifyMcpCatalog } : {}),
          requiredMcpTools: {},
          limits: { ...profile.limits },
          probe: async () => current() && custody.isRunning(),
          confirmStopped: async () => {
            child.stdin.end();
            return custody.confirmStopped();
          },
        };
      },
    });
  }
  return {
    seal() {
      sealed = true;
    },
    cleanup: () => custody.confirmStopped(),
    factory: {
      async open(value) {
        try {
          const opened = await factory.open(value),
            source = opened.driver;
          const driver: Session = {
            sessionRef: source.sessionRef,
            submit: (input) => source.submit(input),
            async *observe() {
              try {
                for await (const event of source.observe()) {
                  yield context.subagents ? childLogs.project(event) : event;
                  context.onProgress();
                }
              } finally {
                context.onProgress();
              }
            },
            respondToInteraction: (ref, reply) => source.respondToInteraction(ref, reply),
            interrupt: (ref) => source.interrupt(ref),
            checkReadiness: () => source.checkReadiness(),
            checkpoint: () => ({ ok: false, code: 'unsupported' }),
            close: () => source.close(),
          };
          return {
            ...opened,
            driver,
            capabilities: opened.capabilities.filter((cap) => cap !== 'checkpoint'),
          };
        } catch {
          await custody.confirmStopped();
          throw new Error('Scheduled native session unavailable');
        }
      },
    },
  };
}
