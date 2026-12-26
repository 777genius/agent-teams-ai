import { CLAUDE_IMAGE_MIME_TYPES } from '../../attachments/mimeTypes.js';
import { capturedMcpSourceCurrent } from '../../mcp-catalog/capturedSource.js';
import { initialContextDigest } from '../../team-launch/context.js';
import { join } from 'node:path';
import { createClaudeDriverFactory } from '@agent-teams/provider-implementations/claude';

import { ClaudeSubagentLogProjection } from './ClaudeSubagentLogProjection.js';
import { CapturedProcess } from './CapturedProcess.js';
import { capturedWindowsProcessPort, capturedRuntimeTransportCurrent,
  capturedRuntimeTransportEnvironment } from './capturedNativeProcessFactory.js';
import { observeMemberProcessStderr } from './observeMemberProcessStderr.js';
import { createClaudeCloseDiagnostic } from './createClaudeCloseDiagnostic.js';
import { claudeSessionAbsent, claudeSessionExists } from './claudeSessionExists.js';
import { claudeMcpServers } from './claudeMcpServers.js';
import { claudeSessionCommands } from './claudeSessionCommands.js';
import { createTeamMcpTools } from '../../mcp/tools.js';
import { RuntimeOpenNotDispatchedError } from '../../runtime/contracts.js';

import type { ClaudeConfig } from '@agent-teams/provider-implementations/claude';
import type { OpenConfig, Session } from '@agent-teams/provider-session-contracts';
import type { MemberProvider, MemberProviderContext } from './MemberProvider.js';

/** Outer adapter builds one selected D configuration; all native protocol/SDK logic stays in D. */
export function createClaudeMemberProvider(context: MemberProviderContext): MemberProvider {
  const { profile } = context;
  const restored = context.restored?.profile;
  if (profile.provider !== 'claude' || restored && restored.provider !== 'claude')
    throw new Error('Invalid Claude profile');
  if (profile.claudeConnection ? !context.claudeConnection?.matches(profile.claudeConnection) : context.claudeConnection)
    throw new Error('Captured Claude connection unavailable');
  const profileCurrent = () => {
    try { context.claudeConnection?.assertCurrent();
      return capturedMcpSourceCurrent(profile) && capturedRuntimeTransportCurrent(profile, context.runtimeTransport); }
    catch { return false; }
  };
  if (!capturedMcpSourceCurrent(profile)) throw new Error('Captured MCP source changed');
  const selectedBinding = context.endpoint.binding;
  const childLogs = new ClaudeSubagentLogProjection({
    backendId: selectedBinding.backendId,
    teamId: selectedBinding.teamId,
    runId: selectedBinding.runId,
    memberId: selectedBinding.memberId,
    generation: selectedBinding.generation,
  });
  // Claude only emits next-prompt suggestions while its own account/time dependent rollout flag is on.
  // When the user's setting selected Claude for this Host, request them explicitly in the launch environment.
  const connectionEnvironment = context.claudeConnection?.environment(profile.environment) ?? profile.environment;
  const baseEnvironment = capturedRuntimeTransportEnvironment(
    { ...profile, environment: connectionEnvironment }, context.runtimeTransport);
  const environment = context.promptSuggestions
    ? { ...baseEnvironment, CLAUDE_CODE_ENABLE_PROMPT_SUGGESTION: 'true' }
    : { ...baseEnvironment };
  const launchProfile = Object.freeze({ ...profile, environment: Object.freeze(environment) });
  const custody = new CapturedProcess(
    launchProfile,
    () => context.canAllocate() && profileCurrent(),
    context.processCustody,
    () =>
      (context.canCaptureRegisteredProcess?.() ?? context.canAllocate()) &&
      profileCurrent(),
    undefined,
    capturedWindowsProcessPort(
      context.retainedWindowsLaunch,
      launchProfile,
      () => context.canAllocate() && profileCurrent(),
      context.canCaptureRegisteredProcess
        ? () => context.canCaptureRegisteredProcess!() && profileCurrent()
        : undefined,
      context.processOrigin,
      context.preparedLauncher
    )
  );
  let ready = false;
  let sealed = false;
  // Any launch request, even a refused one, ends the pre-allocation proof window.
  let launchAttempted = false;
  // The one request D may resolve: the original, or its proved turnless fresh form.
  let accepted: OpenConfig = context.request;
  const namespace = () => {
    const directory =
      profile.configNamespace === 'native-default'
        ? join(profile.environment.HOME!, '.claude')
        : profile.environment.CLAUDE_CONFIG_DIR;
    return directory?.normalize('NFC');
  };
  let commands: ReturnType<typeof claudeSessionCommands> = [];
  const required = createTeamMcpTools(context.connection)
    .list()
    .map((tool) => tool.name);
  const config: ClaudeConfig = {
    sessionRef: profile.sessionId,
    observeClose: createClaudeCloseDiagnostic(selectedBinding, profile.sessionId),
    observeCommands: (value) => {
      commands = claudeSessionCommands(value);
    },
    ...(context.toolEvidence ? { capture: context.toolEvidence } : {}),
    ...(context.attachments ? { attachments: context.attachments } : {}),
    ...(context.promptSuggestions ? { promptSuggestions: context.promptSuggestions } : {}),
    // Stable principal scope across technical generations; MCP and Runtime separately fence generation.
    trustedBinding: `${context.endpoint.binding.backendId}/${context.endpoint.binding.teamId}/${context.endpoint.binding.runId}/${profile.memberId}`,
    cwd: profile.cwd,
    executablePath: profile.executable.path,
    model: profile.model,
    accountBinding: profile.accountBinding,
    configRevision: profile.configRevision,
    environment: { ...environment },
    ...(profile.extraArgs ? { extraArgs: [...profile.extraArgs] } : {}),
    ...(profile.configNamespace ? { configNamespace: profile.configNamespace } : {}),
    nativeOptions: {
      ...(profile.nativeOptions?.permissionMode !== undefined
        ? { permissionMode: profile.nativeOptions.permissionMode }
        : {}),
      ...(profile.nativeOptions?.allowDangerouslySkipPermissions !== undefined
        ? { allowDangerouslySkipPermissions: profile.nativeOptions.allowDangerouslySkipPermissions }
        : {}),
      ...(profile.nativeOptions?.settingSources !== undefined
        ? { settingSources: profile.nativeOptions.settingSources }
        : {}),
      ...(profile.nativeOptions?.effort !== undefined
        ? { effort: profile.nativeOptions.effort }
        : {}),
      ...(profile.nativeOptions?.fastMode !== undefined
        ? { fastMode: profile.nativeOptions.fastMode }
        : {}),
      ...(profile.nativeOptions?.context !== undefined
        ? { context: profile.nativeOptions.context }
        : {}),
      projectInstructions: {
        append: [context.instructions, profile.nativeOptions?.projectInstructions?.append]
          .filter(Boolean)
          .join('\n\n'),
      },
    },
    ...(context.subagents ? { subagents: context.subagents } : {}),
    nativeTools: [...new Set([...profile.nativeTools, ...(context.subagents ? ['Agent'] : [])])],
    autoAllowedTools: [
      ...new Set([...profile.autoAllowedTools, ...required.map((name) => `mcp__team__${name}`)]),
    ],
    mcpServers: claudeMcpServers(profile, context.endpoint),
    // Recorded in every checkpoint, so a later Restore may prove the same servers behind a new URL.
    runtimeMcpServer: 'team',
    ...(restored
      ? {
          restoreSelection: {
            configRevision: restored.configRevision,
            model: restored.model,
            ...(restored.nativeOptions?.effort === undefined
              ? {}
              : { effort: restored.nativeOptions.effort }),
            ...(context.attachments ? { attachments: context.restored!.attachments } : {}),
          },
        }
      : {}),
    requiredTools: { team: required },
    probe: async () => !sealed && context.isCurrent() && profileCurrent(),
    limits: { ...profile.limits },
    sessionExists: async (nativeSession) => {
      const directory = namespace();
      if (!directory) return false;
      return claudeSessionExists(directory, profile.cwd, nativeSession);
    },
    custody: {
      launch: (request) => {
        launchAttempted = true;
        const child = custody.launch(request);
        observeMemberProcessStderr(child, context, request.args, launchProfile.environment);
        return child;
      },
      confirmStopped: () => custody.confirmStopped(),
    },
  };
  const native = createClaudeDriverFactory({
    capabilities: ['session.conversation', ...(context.subagents ? ['session.subagents'] : [])],
    resolveConfiguration: async (request) =>
      !sealed &&
      context.isCurrent() &&
      profileCurrent() &&
      JSON.stringify(request) === JSON.stringify(accepted)
        ? config
        : undefined,
    readCheckpoint: context.readCheckpoint,
    ...(context.readCheckpointSource ? { readCheckpointSource: context.readCheckpointSource } : {}),
  });
  /**
   * A checkpoint of a native session that never accepted a turn has no native history:
   * Claude persisted no transcript and the Host source recorded no input. Resuming it would
   * refuse forever, while a fresh native session is lossless. Both proofs are required.
   */
  async function turnlessFreshRequest(request: OpenConfig): Promise<OpenConfig> {
    const reference = request.checkpointRef;
    if (reference === undefined || !context.proveTurnlessCheckpoint) return request;
    const checkpoint = await context.readCheckpoint(reference, request);
    const nativeSession =
      checkpoint && typeof checkpoint === 'object'
        ? (checkpoint as { nativeSession?: unknown }).nativeSession
        : undefined;
    const directory = namespace();
    if (typeof nativeSession !== 'string' || !directory) return request;
    const lineage = context.proveTurnlessCheckpoint(reference, request);
    // Every link's native session must lack a transcript: a link resumed natively could carry
    // history even with no Host input, so one present transcript anywhere keeps --resume.
    if (
      !lineage?.length ||
      lineage[0] !== nativeSession ||
      !lineage.every((session) => claudeSessionAbsent(directory, session))
    )
      return request;
    const { checkpointRef: proved, ...fresh } = request;
    if (proved !== reference) return request;
    return Object.freeze({
      ...fresh,
      requiredCapabilities: Object.freeze([...request.requiredCapabilities]),
    });
  }
  return {
    factory: {
      async open(request) {
        let opened: Awaited<ReturnType<typeof native.open>>;
        try {
          const selected =
            JSON.stringify(request) === JSON.stringify(context.request)
              ? await turnlessFreshRequest(request)
              : request;
          accepted = selected === request ? context.request : selected;
          opened = await native.open(selected);
        } catch (error) {
          // A prepared Windows launcher is outside this captured custody: no release proof.
          if (launchAttempted || context.preparedLauncher) throw error;
          // Seal synchronously: no launch can begin afterwards, so "never attempted" is final.
          sealed = true;
          ready = false;
          custody.seal();
          throw new RuntimeOpenNotDispatchedError(error);
        }
        const source = opened.driver;
        const driver: Session = {
          sessionRef: source.sessionRef,
          submit: (input) => source.submit(input),
          async *observe() {
            for await (const event of source.observe()) {
              yield context.subagents ? childLogs.project(event) : event;
              context.onProgress(); // Runtime has persisted its event before scheduling another dispatch.
            }
          },
          respondToInteraction: (reference, reply) => source.respondToInteraction(reference, reply),
          interrupt: (operation) => source.interrupt(operation),
          async checkReadiness() {
            const proof = await source.checkReadiness();
            ready = proof.ok && !sealed && context.isCurrent();
            return proof;
          },
          checkpoint: () => source.checkpoint(),
          async close() {
            ready = false;
            return source.close();
          },
        };
        return { ...opened, driver };
      },
    },
    ...(context.attachments
      ? {
          attachmentCapabilities: {
            images: CLAUDE_IMAGE_MIME_TYPES.some(
              (mime) => context.attachments?.mimeTypes.includes(mime) === true
            ),
            documents: context.attachments.mimeTypes.includes('application/pdf'),
            textFiles:
              context.attachments.mimeTypes.includes('text/plain') ||
              context.attachments.mimeTypes.includes('text/*'),
          },
        }
      : {}),
    ...(custody.captureRegisteredProcess
      ? { captureRegisteredProcess: custody.captureRegisteredProcess.bind(custody) }
      : {}),
    ...(profile.windowsBroker?.capability === 'service-scopes-v1' && context.retainedWindowsLaunch
      ? { prepareRegisteredWindowsProcess: custody.prepareRegisteredWindowsProcess.bind(custody) }
      : {}),
    isReady: () => ready && !sealed && context.isCurrent() && profileCurrent(),
    sessionCommands: () =>
      ready && !sealed && context.isCurrent() && profileCurrent() ? commands : [],
    initialContextEvidence: () =>
      ready && !sealed && context.isCurrent() && profileCurrent()
        ? {
            kind: 'native-configuration',
            contextDigest: initialContextDigest(context.instructions),
            generation: context.endpoint.binding.generation,
            configRevision: context.request.configRevision,
          }
        : undefined,
    seal() {
      sealed = true;
      ready = false;
      context.toolEvidence?.seal();
      custody.seal();
    },
    cleanup: () => custody.confirmStopped(),
  };
}
