import { isAnthropicContextPolicyLaunchModelAvailable } from '@shared/utils/anthropicLaunchModel';
import { isAnthropicClaudeCodeRemovedModel } from '@shared/utils/providerModelVisibility';

import { TeamLaunchValidationError } from './TeamLaunchValidationError';

import type { RuntimeProviderLaunchFacts } from './TeamProvisioningRuntimeLaunchSelection';

export function hasAuthoritativeAnthropicLaunchCatalog(
  facts: Pick<RuntimeProviderLaunchFacts, 'modelIds' | 'modelCatalog'>
): boolean {
  const catalog = facts.modelCatalog;
  if (!catalog || catalog.providerId !== 'anthropic') {
    return facts.modelIds.size > 0;
  }

  const hasVisibleModels = catalog.models.some(
    (model) => !model.hidden && Boolean(model.launchModel.trim() || model.id.trim())
  );
  if (!hasVisibleModels || catalog.status === 'unavailable') {
    return false;
  }

  if (catalog.source === 'static-fallback') {
    return false;
  }

  if (catalog.source === 'anthropic-compatible-api') {
    return catalog.status === 'ready';
  }

  return true;
}

function isAllowedCustomAnthropicModel(
  model: string,
  facts: Pick<RuntimeProviderLaunchFacts, 'modelCatalog'>
): boolean {
  const catalog = facts.modelCatalog;
  if (!catalog || catalog.providerId !== 'anthropic') {
    return true;
  }
  if (catalog.source === 'anthropic-compatible-api') {
    return false;
  }
  const catalogModel = catalog.models.find(
    (item) => item.launchModel === model || item.id === model
  );
  return !catalogModel?.hidden;
}

function isAnthropicCompatibleEndpoint(
  facts: Pick<RuntimeProviderLaunchFacts, 'modelCatalog' | 'runtimeCapabilities'>
): boolean {
  return (
    facts.modelCatalog?.source === 'anthropic-compatible-api' ||
    facts.runtimeCapabilities?.modelCatalog?.source === 'anthropic-compatible-api'
  );
}

export function assertAnthropicLaunchModelAllowed(params: {
  actorLabel: string;
  resolvedLaunchModel: string;
  facts: Pick<RuntimeProviderLaunchFacts, 'modelIds' | 'modelCatalog' | 'runtimeCapabilities'>;
}): void {
  const { actorLabel, resolvedLaunchModel, facts } = params;
  if (
    !isAnthropicCompatibleEndpoint(facts) &&
    isAnthropicClaudeCodeRemovedModel(resolvedLaunchModel)
  ) {
    throw new TeamLaunchValidationError(
      `${actorLabel} resolves to Anthropic model "${resolvedLaunchModel}", which Claude Code no longer supports.`
    );
  }

  if (
    facts.modelIds.size > 0 &&
    hasAuthoritativeAnthropicLaunchCatalog(facts) &&
    !isAnthropicContextPolicyLaunchModelAvailable(facts.modelIds, resolvedLaunchModel) &&
    !isAllowedCustomAnthropicModel(resolvedLaunchModel, facts)
  ) {
    throw new TeamLaunchValidationError(
      `${actorLabel} resolves to Anthropic model "${resolvedLaunchModel}", but the current runtime does not list it as launchable.`
    );
  }
}
