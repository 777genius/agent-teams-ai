import type { ProviderModelProbeLimits } from '../../management/contracts.js';
import type { OpenCodeClient } from '@agent-teams/provider-implementations/opencode';

export type OpenCodeProbeClient = Pick<
  OpenCodeClient,
  'getProviders' | 'getConfig' | 'listExperimentalToolIds' | 'createSession' | 'sendSessionMessage'
> &
  Partial<Pick<OpenCodeClient, 'getSessionStatus' | 'abortSession'>>;

const REFUSAL_POLL_MS = 500;
const ZEN_PROVIDER_ID = 'opencode';
const ZEN_PROBE_TOOLS = ['read', 'list', 'glob', 'grep'] as const;

/**
 * OpenCode Zen refuses free requests that carry no tools (free_tier_limit). Offer only
 * read-only tools there; the probe config still denies every permission, and any tool
 * call in the reply fails the probe.
 */
function probeTools(providerId: string, toolIds: string[]): Record<string, boolean> {
  const tools: Record<string, boolean> = Object.fromEntries(
    ['*', ...toolIds].map((id) => [id, false])
  );
  if (providerId === ZEN_PROVIDER_ID) for (const id of ZEN_PROBE_TOOLS) tools[id] = true;
  return tools;
}

/**
 * OpenCode keeps the message request open while it retries a provider refusal
 * (for example `free_tier_limit`). A retry carrying a provider `action` is an
 * explicit refusal, so the probe ends now instead of waiting for its window.
 */
function watchProviderRefusal(client: OpenCodeProbeClient, sessionId: string) {
  let stopped = false;
  const refused = (async () => {
    while (!stopped && client.getSessionStatus) {
      await new Promise((resolve) => setTimeout(resolve, REFUSAL_POLL_MS));
      if (stopped) break;
      const entry = await client.getSessionStatus().then(
        (all) => all[sessionId],
        () => undefined
      );
      if (
        entry &&
        typeof entry === 'object' &&
        entry.type === 'retry' &&
        'action' in entry &&
        entry.action
      )
        return true;
    }
    return false;
  })();
  return {
    refused,
    stop: () => {
      stopped = true;
    },
  };
}

/** The native reply, or null after an explicit refusal that aborted the owned session. */
async function sendUnlessRefused(
  client: OpenCodeProbeClient,
  sessionId: string,
  body: Parameters<OpenCodeProbeClient['sendSessionMessage']>[1]
): Promise<Awaited<ReturnType<OpenCodeProbeClient['sendSessionMessage']>> | null> {
  const sent = client.sendSessionMessage(sessionId, body);
  sent.catch(() => undefined); // An aborted request after a refusal has no further owner.
  const watch = watchProviderRefusal(client, sessionId);
  const outcome = await Promise.race([
    sent.then((value) => ({ value })),
    watch.refused.then((refused) => (refused ? null : new Promise<never>(() => undefined))),
  ]).finally(watch.stop);
  if (outcome) return outcome.value;
  await client.abortSession?.(sessionId).catch(() => false);
  return null;
}

/** Explicit no-tool model request. Auth/catalog presence alone cannot produce success. */
export async function runOpenCodeModelProbe(
  client: OpenCodeProbeClient,
  input: {
    providerId: string;
    modelId: string;
    cwd: string;
    variant?: string;
    limits?: ProviderModelProbeLimits;
    isCurrent?: () => boolean;
  }
): Promise<boolean> {
  const modelId = input.modelId.startsWith(input.providerId + '/')
    ? input.modelId.slice(input.providerId.length + 1)
    : input.modelId;
  const config = await client.getConfig();
  if (
    !config.permission ||
    Object.keys(config.permission).length !== 1 ||
    config.permission['*'] !== 'deny'
  )
    throw new Error('Model probe permission policy unavailable');
  const providers = await client.getProviders();
  if (
    !providers.all?.some(
      (provider) =>
        provider.id === input.providerId &&
        provider.models &&
        Object.hasOwn(provider.models, modelId)
    )
  )
    throw new Error('Model unavailable');
  if (input.variant !== undefined) {
    const model = providers.all?.find((row) => row.id === input.providerId)?.models?.[modelId];
    const variants =
      model && typeof model === 'object' ? (model as Record<string, unknown>).variants : null;
    if (
      !variants ||
      typeof variants !== 'object' ||
      Array.isArray(variants) ||
      !Object.hasOwn(variants, input.variant)
    )
      throw new Error('Model variant unavailable');
  }
  if (input.limits) {
    const provider = providers.all?.find((row) => row.id === input.providerId);
    const model = provider?.models?.[modelId];
    const limit =
      model && typeof model === 'object' ? (model as Record<string, unknown>).limit : null;
    if (
      !limit ||
      typeof limit !== 'object' ||
      (limit as Record<string, unknown>).context !== input.limits.contextTokens ||
      (limit as Record<string, unknown>).output !== input.limits.outputTokens ||
      (typeof (limit as Record<string, unknown>).input === 'number' &&
        Number((limit as Record<string, unknown>).input) > input.limits.contextTokens)
    )
      throw new Error('Native model limits were not applied');
  }
  const toolIds = await client.listExperimentalToolIds({ directory: input.cwd });
  if (
    !Array.isArray(toolIds) ||
    toolIds.length > 4096 ||
    toolIds.some((id) => typeof id !== 'string' || !id || id.length > 1024)
  )
    throw new Error('Tool policy unavailable');
  const tools = probeTools(input.providerId, toolIds);
  if (input.isCurrent && !input.isCurrent()) throw new Error('Model probe authority changed');
  const session = await client.createSession({ title: 'Agent Teams model connection test' });
  if (!session.id || typeof session.id !== 'string')
    throw new Error('Model probe session unavailable');
  if (input.isCurrent && !input.isCurrent()) throw new Error('Model probe authority changed');
  const message = await sendUnlessRefused(client, session.id, {
    model: { providerID: input.providerId, modelID: modelId },
    tools,
    ...(input.variant === undefined ? {} : { variant: input.variant }),
    parts: [
      { type: 'text', text: 'Reply only OK. Do not use tools, access files or run commands.' },
    ],
  });
  if (!message) return false;
  const info = message.info;
  const time =
    info.time && typeof info.time === 'object' ? (info.time as Record<string, unknown>) : {};
  return (
    (input.isCurrent?.() ?? true) &&
    info.sessionID === session.id &&
    info.role === 'assistant' &&
    info.providerID === input.providerId &&
    info.modelID === modelId &&
    !info.error &&
    typeof time.completed === 'number' &&
    Number.isFinite(time.completed) &&
    Array.isArray(message.parts) &&
    !message.parts.some((part) => part.type === 'tool') &&
    message.parts.some(
      (part) => part.type === 'text' && typeof part.text === 'string' && part.text.trim().length > 0
    )
  );
}
