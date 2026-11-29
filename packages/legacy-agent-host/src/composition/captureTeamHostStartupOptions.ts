import { parsePromptSuggestionProviders } from './createCapturedPromptSuggestionBinding.js';
import type { HostServerOptions } from '../index.js';

/** Only the original process transport receives Main's captured startup preferences. */
export function captureTeamHostStartupOptions(
  streams: Pick<HostServerOptions, 'input' | 'output'>,
  env: NodeJS.ProcessEnv = process.env
) {
  if (streams.input !== process.stdin || streams.output !== process.stdout) return undefined;
  const providers = env.AGENT_TEAMS_NATIVE_NEXT_PROMPT_PROVIDERS;
  const directory = env.AGENT_TEAMS_REVIEW_FLOW_DEFAULTS_DIRECTORY;
  return {
    ...(providers === undefined ? {} : { promptSuggestionProviders: parsePromptSuggestionProviders(providers) }),
    ...(directory ? { reviewFlowDefaultsDirectory: directory } : {}),
  };
}
